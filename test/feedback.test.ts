import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchesBinding, parseIncoming, resolveState } from "../src/midi/feedback.js";

describe("parseIncoming", () => {
	it("parses the CC MainStage actually sends", () => {
		// bf 16 7f — CC 22 = 127 on channel 16, captured from MainStage 4.3.1
		assert.deepEqual(parseIncoming([0xbf, 0x16, 0x7f]), {
			type: 0xb0,
			channel: 16,
			number: 22,
			value: 127
		});
	});

	it("rejects system messages and short buffers", () => {
		assert.equal(parseIncoming([0xf8]), undefined);
		assert.equal(parseIncoming([0xf0, 0x7e, 0x00]), undefined);
		assert.equal(parseIncoming([0xbf, 0x16]), undefined);
	});
});

describe("matchesBinding", () => {
	const msg = parseIncoming([0xbf, 0x16, 0x7f])!;

	it("accepts only its own channel and number", () => {
		assert.equal(matchesBinding(msg, 16, 22), true);
		assert.equal(matchesBinding(msg, 16, 23), false, "different CC");
		assert.equal(matchesBinding(msg, 1, 22), false, "different channel");
	});

	it("ignores non-CC traffic on the same port", () => {
		const note = parseIncoming([0x9f, 0x16, 0x7f])!;
		assert.equal(matchesBinding(note, 16, 22), false);
	});
});

describe("resolveState", () => {
	it("threshold treats 64 and above as on", () => {
		assert.equal(resolveState(127, "threshold", 127), true);
		assert.equal(resolveState(64, "threshold", 127), true);
		assert.equal(resolveState(63, "threshold", 127), false);
		assert.equal(resolveState(0, "threshold", 127), false);
	});

	it("exact matches only the configured on value", () => {
		assert.equal(resolveState(127, "exact", 127), true);
		assert.equal(resolveState(126, "exact", 127), false);
		assert.equal(resolveState(64, "exact", 127), false);
	});
});
