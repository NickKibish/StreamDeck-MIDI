/**
 * Settings persisted per placed action. These are exactly the keys the Property
 * Inspector binds to via `setting="..."`, so renaming one silently orphans a user's
 * configuration — treat them as a stable interface.
 */

import type { AccelerationProfile, DisplayStyle, RelativeEncoding } from "../midi/encoder.js";

/** Message types a key or dial binding can emit. */
export type MessageKind = "cc" | "noteOn" | "noteOff" | "programChange" | "pitchBend" | "channelAftertouch";

type CommonSettings = {
	/** CoreMIDI destination name, as shown in the PI dropdown. */
	portName?: string;
	/** 1–16, as MainStage's MIDI Learn displays it. */
	channel?: number;
	messageKind?: MessageKind;
	/** CC number, or note number for note messages, depending on `messageKind`. */
	number?: number;
	/**
	 * CoreMIDI *source* to watch for state coming back from the host, so a toggle shows what
	 * the host actually did rather than what was last pressed. Unset = fire-and-forget.
	 *
	 * MainStage echoes on the same CC number the control is assigned to, so no separate
	 * number is configured here — we match this binding's own channel and number.
	 */
	inPortName?: string;
};

/** How an incoming value is turned into on/off. */
export type MatchRule = "threshold" | "exact";

export type KeyMode = "momentary" | "toggle";

export type KeySettings = CommonSettings & {
	mode?: KeyMode;
	/** Momentary: sent on key down. */
	pressValue?: number;
	/** Momentary: sent on key up, when `sendOnRelease` is set. */
	releaseValue?: number;
	sendOnRelease?: boolean;
	/** Toggle: the two values alternated across presses. */
	onValue?: number;
	offValue?: number;

	/** `threshold` (default): >= 64 is on. `exact`: only `onValue` is on. */
	inMatch?: MatchRule;
};

export type DialMode = "relative" | "absolute" | "pulse";

export type DialSettings = CommonSettings & {
	mode?: DialMode;

	// relative
	encoding?: RelativeEncoding;

	// absolute
	min?: number;
	max?: number;
	/** Persisted so the dial's position survives a plugin restart. */
	value?: number;
	display?: DisplayStyle;
	/** For `display: "scaled"` — the host-side range this dial's 0–127 is mapped onto. */
	displayMin?: number;
	displayMax?: number;
	displayUnit?: string;
	displayDecimals?: number;
	/** Touch-strip layout. `large` drops the bar for a much bigger number. */
	readout?: "standard" | "large";

	// pulse-per-tick: a different CC per direction, fixed value
	cwNumber?: number;
	ccwNumber?: number;
	pulseValue?: number;
	/** Cap on messages emitted from one rotate event, so a hard flick can't spam. */
	maxPulsesPerEvent?: number;

	acceleration?: AccelerationProfile;

	// press and touch bindings
	pressNumber?: number;
	pressValue?: number;
	touchLeftNumber?: number;
	touchLeftValue?: number;
	touchRightNumber?: number;
	touchRightValue?: number;

	/** Label shown on the touch-strip readout. */
	title?: string;

	/**
	 * Shown in place of the value, in red, while the host reports the press target engaged
	 * — e.g. "MUTED". A dial press has no on/off image the way a key does, so the readout
	 * is the only place state can show. Requires `inPortName`.
	 */
	pressOnLabel?: string;
};

export const DEFAULT_CHANNEL = 16;
