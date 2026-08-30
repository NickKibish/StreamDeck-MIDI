/**
 * Wire-level integration test: sends every message from the PROBLEM.md milestone-1 table
 * through the real port manager onto a real CoreMIDI bus, and reads the bytes back.
 *
 * Skips (rather than fails) when the IAC bus is absent, so `npm test` still works on a
 * machine without it. Set MIDI_TEST_PORT to use a different destination.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { Input } from "@julusian/midi";

import { encodeRelative } from "../src/midi/encoder.js";
import { controlChange } from "../src/midi/messages.js";
import { acquireOutput, closeAll, listDestinations, send } from "../src/midi/port-manager.js";

const PORT = process.env.MIDI_TEST_PORT ?? "IAC Driver StreamDeck2MainStage";
const available = listDestinations().includes(PORT);

const hex = (m: number[]): string => m.map((b) => b.toString(16).padStart(2, "0")).join(" ");
const sm = (delta: number): number => encodeRelative(delta, "signMagnitude");

/** Every row of the milestone-1 table, all on channel 16. */
const CASES: [string, number[], string][] = [
	["Dial 1 CW", controlChange(16, 20, 127), "bf 14 7f"],
	["Dial 1 CCW", controlChange(16, 21, 127), "bf 15 7f"],
	["Dial 1 press", controlChange(16, 22, 127), "bf 16 7f"],
	["Dial 2 CW", controlChange(16, 23, sm(1)), "bf 17 01"],
	["Dial 2 CCW", controlChange(16, 23, sm(-1)), "bf 17 41"],
	["Dial 3 CW", controlChange(16, 24, sm(1)), "bf 18 01"],
	["Dial 4 CCW", controlChange(16, 25, sm(-1)), "bf 19 41"],
	["Key 1 on", controlChange(16, 26, 127), "bf 1a 7f"],
	["Key 1 off", controlChange(16, 26, 0), "bf 1a 00"],
	["Key 2 on", controlChange(16, 27, 127), "bf 1b 7f"],
	["Key 3 press", controlChange(16, 28, 127), "bf 1c 7f"],
	["Key 4 on", controlChange(16, 29, 127), "bf 1d 7f"],
	["Key 5 on", controlChange(16, 30, 127), "bf 1e 7f"],
	["Key 6 on", controlChange(16, 31, 127), "bf 1f 7f"],
	["Key 7 on", controlChange(16, 102, 127), "bf 66 7f"],
	["Key 8 press", controlChange(16, 103, 127), "bf 67 7f"]
];

describe("milestone-1 messages on the wire", { skip: available ? false : `${PORT} not available` }, () => {
	const received: number[][] = [];
	let input: Input;

	before(async () => {
		input = new Input();
		input.on("message", (_deltaTime: number, message: number[]) => received.push(message));
		input.openPortByName(PORT);
		assert.ok(input.isPortOpen(), `could not open input ${PORT}`);
		assert.ok(acquireOutput(PORT), `could not open output ${PORT}`);

		for (const [, message] of CASES) {
			send(PORT, message);
			await new Promise((r) => setTimeout(r, 12));
		}
		await new Promise((r) => setTimeout(r, 250));
	});

	after(() => {
		input.closePort();
		input.destroy();
		closeAll();
	});

	for (const [index, [label, , expected]] of CASES.entries()) {
		it(`${label} arrives as ${expected}`, () => {
			const actual = received[index];
			assert.ok(actual, `${label}: nothing received`);
			assert.equal(hex(actual), expected);
		});
	}

	it("delivers exactly the messages sent, in order", () => {
		assert.equal(received.length, CASES.length);
	});
});
