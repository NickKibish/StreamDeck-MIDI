/** Maps a settings `messageKind` + number + value onto concrete MIDI bytes. */

import {
	channelAftertouch,
	controlChange,
	noteOff,
	noteOn,
	pitchBend,
	programChange,
	type MidiMessage
} from "./messages.js";
import type { MessageKind } from "../types/settings.js";

/**
 * `value` is 0–127 for everything except pitch bend, which is 0–16383.
 * `number` is the CC or note number; ignored by program change and pitch bend.
 */
export function buildMessage(kind: MessageKind, channel: number, number: number, value: number): MidiMessage {
	switch (kind) {
		case "cc":
			return controlChange(channel, number, value);
		case "noteOn":
			return noteOn(channel, number, value);
		case "noteOff":
			return noteOff(channel, number, value);
		case "programChange":
			return programChange(channel, value);
		case "pitchBend":
			// Widen a 0–127 setting onto the 14-bit range so the PI can stay 0–127.
			return pitchBend(channel, value <= 127 ? value * 129 : value);
		case "channelAftertouch":
			return channelAftertouch(channel, value);
	}
}
