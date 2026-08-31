import streamDeck, {
	action,
	SingletonAction,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DialUpEvent,
	type DidReceiveSettingsEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent
} from "@elgato/streamdeck";

import { buildMessage } from "../midi/build.js";
import {
	applyAcceleration,
	createAccelerationState,
	encodeRelative,
	formatValue,
	stepAbsolute,
	type AccelerationState
} from "../midi/encoder.js";
import { matchesBinding, parseIncoming, resolveState } from "../midi/feedback.js";
import { acquireOutput, releaseOutput, send, subscribeInput } from "../midi/port-manager.js";
import { DEFAULT_CHANNEL, type DialSettings } from "../types/settings.js";

const logger = streamDeck.logger.createScope("Dial");

/** setFeedback is a websocket round trip; a hard spin would otherwise flood it. ~30Hz. */
const FEEDBACK_INTERVAL_MS = 33;
/** Persisting the absolute value on every tick would hammer disk. */
const SETTINGS_DEBOUNCE_MS = 400;
/** The touch strip is 200px wide per action. */
const TOUCH_STRIP_WIDTH = 200;
/** Dead zone either side of centre, so a thumb tap in the middle doesn't pick a side at random. */
const TOUCH_DEAD_ZONE = 20;

type DialRuntime = {
	portName: string | undefined;
	/** The live action handle. `WillDisappearEvent` only carries an `ActionContext`, which
	 *  has no `setSettings`, so we keep the last real one in order to flush the pending
	 *  absolute value on the way out. */
	handle: DialAction<DialSettings> | undefined;
	value: number;
	/** Free rotation and press-rotation get separate speed estimators — a press-and-turn
	 *  fine adjust should not inherit the speed built up by a preceding free spin. */
	accel: AccelerationState;
	accelPressed: AccelerationState;
	/** Set when a rotation happens during a press, so onDialUp can suppress the press message. */
	rotatedWhilePressed: boolean;
	/** Last layout pushed to the device, so we don't re-send it on every render. */
	layout: string | undefined;
	feedbackTimer: ReturnType<typeof setTimeout> | undefined;
	feedbackPending: boolean;
	saveTimer: ReturnType<typeof setTimeout> | undefined;
	/** Feedback source and its teardown. */
	inPortName: string | undefined;
	unsubscribe: (() => void) | undefined;
	/** Host-reported state of the press target (e.g. channel mute). */
	pressOn: boolean;
};

@action({ UUID: "com.nick-kibysh.midi.dial" })
export class MidiDial extends SingletonAction<DialSettings> {
	readonly #runtime = new Map<string, DialRuntime>();

	override onWillAppear(ev: WillAppearEvent<DialSettings>): void {
		if (!ev.action.isDial()) return;
		const rt = this.#ensure(ev.action.id, ev.payload.settings);
		rt.handle = ev.action;
		this.#bindPort(rt, ev.payload.settings);
		this.#bindFeedback(rt, ev.action, ev.payload.settings);
		void this.#render(ev.action, ev.payload.settings, rt);
	}

	override onWillDisappear(ev: WillDisappearEvent<DialSettings>): void {
		const rt = this.#runtime.get(ev.action.id);
		if (!rt) return;

		// Flush the debounced value before we lose the ability to write settings.
		if (rt.saveTimer) {
			clearTimeout(rt.saveTimer);
			// Flush through the retained handle; losing the final dial position on a page
			// flip would silently reset an absolute fader.
			void rt.handle?.setSettings({ ...ev.payload.settings, value: rt.value });
		}
		if (rt.feedbackTimer) clearTimeout(rt.feedbackTimer);
		rt.unsubscribe?.();
		if (rt.portName) releaseOutput(rt.portName);
		this.#runtime.delete(ev.action.id);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<DialSettings>): void {
		if (!ev.action.isDial()) return;
		const rt = this.#ensure(ev.action.id, ev.payload.settings);
		rt.handle = ev.action;
		this.#bindPort(rt, ev.payload.settings);
		this.#bindFeedback(rt, ev.action, ev.payload.settings);
		void this.#render(ev.action, ev.payload.settings, rt);
	}

	// --- interactions ------------------------------------------------------------

	override onDialRotate(ev: DialRotateEvent<DialSettings>): void {
		const settings = ev.payload.settings;
		const rt = this.#ensure(ev.action.id, settings);
		rt.handle = ev.action;
		const pressed = ev.payload.pressed;
		if (pressed) rt.rotatedWhilePressed = true;

		const mode = settings.mode ?? "relative";

		// Acceleration is meaningless for pulse mode: every tick is one fixed-value pulse
		// by definition, so scaling it would just multiply the number of pulses.
		if (mode === "pulse") {
			this.#pulse(ev.action, settings, ev.payload.ticks);
			return;
		}

		// Press-and-rotate is the fine-adjust gesture, so it deliberately skips acceleration.
		const state = pressed ? rt.accelPressed : rt.accel;
		const profile = pressed ? "off" : (settings.acceleration ?? "medium");
		const delta = applyAcceleration(ev.payload.ticks, profile, state);
		if (delta === 0) return;

		if (mode === "relative") {
			const byte = encodeRelative(delta, settings.encoding ?? "signMagnitude");
			this.#send(ev.action, settings, settings.number ?? 0, byte);
		} else {
			const next = stepAbsolute(rt.value, delta, settings.min ?? 0, settings.max ?? 127);
			if (next === rt.value) return;
			rt.value = next;
			this.#send(ev.action, settings, settings.number ?? 0, next);
			this.#saveDebounced(ev.action, settings, rt);
		}

		this.#renderThrottled(ev.action, settings, rt);
	}

	override onDialDown(ev: DialDownEvent<DialSettings>): void {
		const rt = this.#ensure(ev.action.id, ev.payload.settings);
		rt.rotatedWhilePressed = false;
		rt.accelPressed = createAccelerationState();
	}

	override onDialUp(ev: DialUpEvent<DialSettings>): void {
		const settings = ev.payload.settings;
		const rt = this.#ensure(ev.action.id, settings);
		rt.accel = createAccelerationState();

		// A press that turned into a press-and-rotate was a modifier, not a press.
		if (rt.rotatedWhilePressed) {
			rt.rotatedWhilePressed = false;
			return;
		}

		if (settings.pressNumber === undefined) return;
		this.#send(ev.action, settings, settings.pressNumber, settings.pressValue ?? 127);
	}

	override onTouchTap(ev: TouchTapEvent<DialSettings>): void {
		const settings = ev.payload.settings;
		const [x] = ev.payload.tapPos;
		const mid = TOUCH_STRIP_WIDTH / 2;

		logger.trace(`touchTap x=${x} hold=${ev.payload.hold}`);

		// Centre taps fall through to the nearer side rather than doing nothing.
		const right = (x ?? mid) >= mid;
		const number = right ? settings.touchRightNumber : settings.touchLeftNumber;
		const value = right ? settings.touchRightValue : settings.touchLeftValue;
		if (number === undefined) return;

		void TOUCH_DEAD_ZONE;
		this.#send(ev.action, settings, number, value ?? 127);
	}

	// --- internals ---------------------------------------------------------------

	#ensure(id: string, settings: DialSettings): DialRuntime {
		let rt = this.#runtime.get(id);
		if (!rt) {
			rt = {
				portName: undefined,
				handle: undefined,
				value: settings.value ?? settings.min ?? 0,
				accel: createAccelerationState(),
				accelPressed: createAccelerationState(),
				rotatedWhilePressed: false,
				layout: undefined,
				feedbackTimer: undefined,
				feedbackPending: false,
				inPortName: undefined,
				unsubscribe: undefined,
				pressOn: false,
				saveTimer: undefined
			};
			this.#runtime.set(id, rt);
		}
		return rt;
	}

	#bindPort(rt: DialRuntime, settings: DialSettings): void {
		if (rt.portName === settings.portName) return;
		if (rt.portName) releaseOutput(rt.portName);
		rt.portName = settings.portName;
		if (rt.portName) acquireOutput(rt.portName);
	}

	/** One message per raw tick, capped so a hard flick can't emit a burst. */
	#pulse(target: DialAction<DialSettings>, settings: DialSettings, ticks: number): void {
		const clockwise = ticks > 0;
		const number = clockwise ? settings.cwNumber : settings.ccwNumber;
		if (number === undefined) return;

		const count = Math.min(settings.maxPulsesPerEvent ?? 8, Math.abs(ticks));
		for (let i = 0; i < count; i++) {
			this.#send(target, settings, number, settings.pulseValue ?? 127);
		}
	}

	#send(target: DialAction<DialSettings>, settings: DialSettings, number: number, value: number): boolean {
		if (!settings.portName) {
			logger.warn("No MIDI destination configured");
			void target.showAlert();
			return false;
		}
		try {
			const message = buildMessage(
				settings.messageKind ?? "cc",
				settings.channel ?? DEFAULT_CHANNEL,
				number,
				value
			);
			const ok = send(settings.portName, message);
			if (!ok) void target.showAlert();
			return ok;
		} catch (err) {
			logger.error("Could not build MIDI message", err);
			void target.showAlert();
			return false;
		}
	}

	// --- touch-strip feedback ----------------------------------------------------

	/**
	 * Watch the host for this dial's own CCs.
	 *
	 * Two independent things arrive on the same port: the rotation CC carries the
	 * parameter's real value — which is what turns the readout from an open-loop guess into
	 * the truth — and the press CC carries the press target's on/off state.
	 */
	#bindFeedback(rt: DialRuntime, target: DialAction<DialSettings>, settings: DialSettings): void {
		if (rt.inPortName === settings.inPortName) return;
		rt.unsubscribe?.();
		rt.unsubscribe = undefined;
		rt.inPortName = settings.inPortName;
		if (!rt.inPortName) return;

		const channel = settings.channel ?? DEFAULT_CHANNEL;
		rt.unsubscribe = subscribeInput(rt.inPortName, (bytes) => {
			const msg = parseIncoming(bytes);
			if (!msg) return;
			let dirty = false;

			if (matchesBinding(msg, channel, settings.number ?? 0) && (settings.mode ?? "relative") === "absolute") {
				if (msg.value !== rt.value) {
					rt.value = msg.value;
					dirty = true;
				}
			}
			if (settings.pressNumber !== undefined && matchesBinding(msg, channel, settings.pressNumber)) {
				const on = resolveState(msg.value, "threshold", settings.pressValue ?? 127);
				if (on !== rt.pressOn) {
					rt.pressOn = on;
					dirty = true;
				}
			}
			if (dirty) this.#renderThrottled(target, settings, rt);
		});
	}

	/** Coalesces a burst of dial ticks into ~30Hz of setFeedback traffic. */
	#renderThrottled(target: DialAction<DialSettings>, settings: DialSettings, rt: DialRuntime): void {
		if (rt.feedbackTimer) {
			rt.feedbackPending = true;
			return;
		}
		void this.#render(target, settings, rt);
		rt.feedbackTimer = setTimeout(() => {
			rt.feedbackTimer = undefined;
			if (rt.feedbackPending) {
				rt.feedbackPending = false;
				this.#renderThrottled(target, settings, rt);
			}
		}, FEEDBACK_INTERVAL_MS);
	}

	async #render(target: DialAction<DialSettings>, settings: DialSettings, rt: DialRuntime): Promise<void> {
		const absolute = (settings.mode ?? "relative") === "absolute";
		const engaged = rt.pressOn && !!settings.pressOnLabel;

		// The engaged state gets the large layout whatever the normal preference is: a mute
		// has to be readable at a glance, and dropping the bar frees the whole strip for it.
		const layout =
			engaged || settings.readout === "large" ? "layouts/dial-large.json" : "layouts/dial-value.json";

		// Layout item properties are sticky — once a colour is set it persists until it is
		// set again. So the colour is always sent explicitly, never left to default, or the
		// readout stays red after an unmute.
		const colour = engaged ? "#ff3b30" : "#ffffff";
		const text = engaged
			? (settings.pressOnLabel as string)
			: absolute
				? formatValue(rt.value, settings.display ?? "raw", {
						min: settings.displayMin,
						max: settings.displayMax,
						unit: settings.displayUnit,
						decimals: settings.displayDecimals
					})
				// A relative dial has no known position — say so rather than showing a lie.
				: "—";

		try {
			if (rt.layout !== layout) {
				await target.setFeedbackLayout(layout);
				rt.layout = layout;
			}
			await target.setFeedback({
				title: settings.title ?? `CC ${settings.number ?? 0}`,
				value: { value: text, color: colour },
				indicator: absolute && !engaged ? { value: rt.value, enabled: true } : { value: 0, enabled: false }
			});
		} catch (err) {
			logger.warn("setFeedback failed", err);
		}
	}

	#saveDebounced(target: DialAction<DialSettings>, settings: DialSettings, rt: DialRuntime): void {
		if (rt.saveTimer) clearTimeout(rt.saveTimer);
		rt.saveTimer = setTimeout(() => {
			rt.saveTimer = undefined;
			void target.setSettings({ ...settings, value: rt.value });
		}, SETTINGS_DEBOUNCE_MS);
	}
}
