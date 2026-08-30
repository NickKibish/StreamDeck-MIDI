import streamDeck, {
	action,
	SingletonAction,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type KeyUpEvent,
	type WillAppearEvent,
	type WillDisappearEvent
} from "@elgato/streamdeck";

import { buildMessage } from "../midi/build.js";
import { acquireOutput, releaseOutput, send } from "../midi/port-manager.js";
import { DEFAULT_CHANNEL, type KeySettings } from "../types/settings.js";

const logger = streamDeck.logger.createScope("Key");

/**
 * Transient per-button state.
 *
 * `SingletonAction` is a single object shared by every placed instance of this action, so
 * nothing mutable may live on `this` — two MIDI keys on the deck would trample each other.
 * Everything here is keyed by `ev.action.id` (the Stream Deck context string).
 */
type KeyRuntime = {
	/** Which port we currently hold a refcount on, so we only re-acquire on change. */
	portName: string | undefined;
	/** Toggle position. Mirrored into the action's state for the image. */
	on: boolean;
};

@action({ UUID: "com.nick-kibysh.midi.key" })
export class MidiKey extends SingletonAction<KeySettings> {
	readonly #runtime = new Map<string, KeyRuntime>();

	override onWillAppear(ev: WillAppearEvent<KeySettings>): void {
		if (!ev.action.isKey()) return;
		const rt = this.#ensure(ev.action.id, ev.payload.settings);
		this.#bindPort(rt, ev.payload.settings);
		void ev.action.setState(rt.on ? 1 : 0);
	}

	override onWillDisappear(ev: WillDisappearEvent<KeySettings>): void {
		const rt = this.#runtime.get(ev.action.id);
		if (!rt) return;
		// Releasing the refcount here is what stops a page flip leaking a CoreMIDI handle.
		if (rt.portName) releaseOutput(rt.portName);
		this.#runtime.delete(ev.action.id);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<KeySettings>): void {
		const rt = this.#ensure(ev.action.id, ev.payload.settings);
		this.#bindPort(rt, ev.payload.settings);
	}

	override onKeyDown(ev: KeyDownEvent<KeySettings>): void {
		const settings = ev.payload.settings;
		const rt = this.#ensure(ev.action.id, settings);

		if (settings.mode === "toggle") {
			const next = !rt.on;
			if (!this.#send(ev.action, settings, next ? (settings.onValue ?? 127) : (settings.offValue ?? 0))) {
				return; // send failed — don't flip state, the host never heard us
			}
			rt.on = next;
			void ev.action.setState(next ? 1 : 0);
			return;
		}

		this.#send(ev.action, settings, settings.pressValue ?? 127);
	}

	override onKeyUp(ev: KeyUpEvent<KeySettings>): void {
		const settings = ev.payload.settings;
		if (settings.mode === "toggle" || !settings.sendOnRelease) return;
		this.#send(ev.action, settings, settings.releaseValue ?? 0);
	}

	// --- internals ---------------------------------------------------------------

	#ensure(id: string, settings: KeySettings): KeyRuntime {
		let rt = this.#runtime.get(id);
		if (!rt) {
			// willAppear fires again on every page navigation, so this is get-or-create.
			rt = { portName: undefined, on: false };
			this.#runtime.set(id, rt);
		}
		void settings;
		return rt;
	}

	/** Re-acquire only when the configured port actually changed. */
	#bindPort(rt: KeyRuntime, settings: KeySettings): void {
		if (rt.portName === settings.portName) return;
		if (rt.portName) releaseOutput(rt.portName);
		rt.portName = settings.portName;
		if (rt.portName) acquireOutput(rt.portName);
	}

	#send(target: KeyAction<KeySettings>, settings: KeySettings, value: number): boolean {
		if (!settings.portName) {
			logger.warn("No MIDI destination configured");
			void target.showAlert();
			return false;
		}

		try {
			const message = buildMessage(
				settings.messageKind ?? "cc",
				settings.channel ?? DEFAULT_CHANNEL,
				settings.number ?? 0,
				value
			);
			const ok = send(settings.portName, message);
			if (!ok) void target.showAlert();
			return ok;
		} catch (err) {
			// A bad CC number or channel from the PI lands here rather than killing the plugin.
			logger.error("Could not build MIDI message", err);
			void target.showAlert();
			return false;
		}
	}
}
