/**
 * Settings persisted per placed action. These are exactly the keys the Property
 * Inspector binds to via `setting="..."`, so renaming one silently orphans a user's
 * configuration — treat them as a stable interface.
 */

import type { AccelerationProfile, RelativeEncoding } from "../midi/encoder.js";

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
};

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
	display?: "raw" | "percent" | "db";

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
};

export const DEFAULT_CHANNEL = 16;
