/**
 * Pure MIDI message builders. No I/O — everything here is a function from settings to
 * bytes, so it can be unit-tested without a Stream Deck or a MIDI port.
 *
 * A channel voice message is `[(type << 4) | (channel - 1), data1, data2?]`.
 * Channel is 1–16 in the UI, 0–15 on the wire; MainStage's MIDI Learn shows 1–16.
 */

/** Status nibbles for the channel voice messages this plugin sends. */
export const MessageType = {
	NoteOff: 0x8,
	NoteOn: 0x9,
	PolyAftertouch: 0xa,
	ControlChange: 0xb,
	ProgramChange: 0xc,
	ChannelAftertouch: 0xd,
	PitchBend: 0xe
} as const;

export type MidiChannel = number; // 1–16
export type DataByte = number; // 0–127
export type MidiMessage = number[];

export class MidiRangeError extends RangeError {}

/** 1–16 → the 0–15 nibble that goes on the wire. */
function channelNibble(channel: MidiChannel): number {
	if (!Number.isInteger(channel) || channel < 1 || channel > 16) {
		throw new MidiRangeError(`MIDI channel must be an integer 1–16, got ${channel}`);
	}
	return channel - 1;
}

function assertDataByte(value: number, label: string): number {
	if (!Number.isInteger(value) || value < 0 || value > 127) {
		throw new MidiRangeError(`${label} must be an integer 0–127, got ${value}`);
	}
	return value;
}

function status(type: number, channel: MidiChannel): number {
	return (type << 4) | channelNibble(channel);
}

/** Clamp any number into the 0–127 data-byte range. Used by the dial value engine. */
export function clampData(value: number): DataByte {
	return Math.min(127, Math.max(0, Math.round(value)));
}

export function controlChange(channel: MidiChannel, controller: number, value: number): MidiMessage {
	return [
		status(MessageType.ControlChange, channel),
		assertDataByte(controller, "CC number"),
		assertDataByte(value, "CC value")
	];
}

export function noteOn(channel: MidiChannel, note: number, velocity: number): MidiMessage {
	return [status(MessageType.NoteOn, channel), assertDataByte(note, "Note"), assertDataByte(velocity, "Velocity")];
}

export function noteOff(channel: MidiChannel, note: number, velocity = 0): MidiMessage {
	return [status(MessageType.NoteOff, channel), assertDataByte(note, "Note"), assertDataByte(velocity, "Velocity")];
}

/** Program Change is a two-byte message — no second data byte. */
export function programChange(channel: MidiChannel, program: number): MidiMessage {
	return [status(MessageType.ProgramChange, channel), assertDataByte(program, "Program")];
}

export function channelAftertouch(channel: MidiChannel, pressure: number): MidiMessage {
	return [status(MessageType.ChannelAftertouch, channel), assertDataByte(pressure, "Pressure")];
}

export function polyAftertouch(channel: MidiChannel, note: number, pressure: number): MidiMessage {
	return [
		status(MessageType.PolyAftertouch, channel),
		assertDataByte(note, "Note"),
		assertDataByte(pressure, "Pressure")
	];
}

/**
 * Pitch bend is 14-bit, sent LSB first. Range 0–16383, centre 8192.
 */
export function pitchBend(channel: MidiChannel, value: number): MidiMessage {
	if (!Number.isInteger(value) || value < 0 || value > 16383) {
		throw new MidiRangeError(`Pitch bend must be an integer 0–16383, got ${value}`);
	}
	return [status(MessageType.PitchBend, channel), value & 0x7f, (value >> 7) & 0x7f];
}

/** Hex rendering for logs — `bf 17 01` reads far better than `[191,23,1]`. */
export function formatMessage(message: MidiMessage): string {
	return message.map((b) => b.toString(16).padStart(2, "0")).join(" ");
}
