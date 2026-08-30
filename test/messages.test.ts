import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	MidiRangeError,
	clampData,
	controlChange,
	formatMessage,
	noteOff,
	noteOn,
	pitchBend,
	programChange
} from "../src/midi/messages.js";

describe("controlChange", () => {
	it("puts channel 16 in the low nibble (0xBF), as MainStage expects", () => {
		assert.deepEqual(controlChange(16, 20, 127), [0xbf, 20, 127]);
	});

	it("uses 0xB0 for channel 1", () => {
		assert.deepEqual(controlChange(1, 0, 0), [0xb0, 0, 0]);
	});

	it("matches every row of the PROBLEM.md milestone-1 table", () => {
		// Dial 1 CW/CCW, Dial 1 press, Dials 2-4, Keys 1-8 — all channel 16.
		assert.deepEqual(controlChange(16, 20, 127), [0xbf, 0x14, 0x7f]);
		assert.deepEqual(controlChange(16, 21, 127), [0xbf, 0x15, 0x7f]);
		assert.deepEqual(controlChange(16, 22, 127), [0xbf, 0x16, 0x7f]);
		assert.deepEqual(controlChange(16, 23, 1), [0xbf, 0x17, 0x01]);
		assert.deepEqual(controlChange(16, 23, 65), [0xbf, 0x17, 0x41]);
		assert.deepEqual(controlChange(16, 102, 127), [0xbf, 0x66, 0x7f]);
		assert.deepEqual(controlChange(16, 103, 127), [0xbf, 0x67, 0x7f]);
	});

	it("rejects out-of-range channels and data bytes", () => {
		assert.throws(() => controlChange(0, 20, 0), MidiRangeError);
		assert.throws(() => controlChange(17, 20, 0), MidiRangeError);
		assert.throws(() => controlChange(16, 128, 0), MidiRangeError);
		assert.throws(() => controlChange(16, 20, -1), MidiRangeError);
		assert.throws(() => controlChange(1.5, 20, 0), MidiRangeError);
	});
});

describe("notes and program change", () => {
	it("builds note on/off", () => {
		assert.deepEqual(noteOn(1, 60, 100), [0x90, 60, 100]);
		assert.deepEqual(noteOff(1, 60), [0x80, 60, 0]);
	});

	it("makes program change a two-byte message", () => {
		assert.deepEqual(programChange(16, 5), [0xcf, 5]);
		assert.equal(programChange(16, 5).length, 2);
	});
});

describe("pitchBend", () => {
	it("splits 14-bit values LSB first", () => {
		assert.deepEqual(pitchBend(1, 0), [0xe0, 0, 0]);
		assert.deepEqual(pitchBend(1, 8192), [0xe0, 0, 64]); // centre
		assert.deepEqual(pitchBend(1, 16383), [0xe0, 127, 127]);
	});

	it("round-trips every value through the 7-bit pair", () => {
		for (let v = 0; v <= 16383; v += 37) {
			const [, lsb, msb] = pitchBend(1, v);
			assert.equal((msb! << 7) | lsb!, v);
		}
	});

	it("rejects values outside 0-16383", () => {
		assert.throws(() => pitchBend(1, 16384), MidiRangeError);
	});
});

describe("helpers", () => {
	it("clamps into the data-byte range", () => {
		assert.equal(clampData(-5), 0);
		assert.equal(clampData(200), 127);
		assert.equal(clampData(63.6), 64);
	});

	it("formats messages as hex for logs", () => {
		assert.equal(formatMessage([0xbf, 0x17, 0x01]), "bf 17 01");
	});
});
