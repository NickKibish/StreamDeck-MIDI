import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	applyAcceleration,
	createAccelerationState,
	encodeRelative,
	formatValue,
	stepAbsolute
} from "../src/midi/encoder.js";

describe("encodeRelative", () => {
	it("sign-magnitude: 1 up, 65 down (what milestone 1 needs)", () => {
		assert.equal(encodeRelative(1, "signMagnitude"), 1);
		assert.equal(encodeRelative(-1, "signMagnitude"), 65);
		assert.equal(encodeRelative(3, "signMagnitude"), 3);
		assert.equal(encodeRelative(-3, "signMagnitude"), 67);
	});

	it("two's complement: 1-63 up, 127-65 down", () => {
		assert.equal(encodeRelative(1, "twosComplement"), 1);
		assert.equal(encodeRelative(63, "twosComplement"), 63);
		assert.equal(encodeRelative(-1, "twosComplement"), 127);
		assert.equal(encodeRelative(-63, "twosComplement"), 65);
	});

	it("binary offset centres on 64", () => {
		assert.equal(encodeRelative(0, "binaryOffset"), 64);
		assert.equal(encodeRelative(1, "binaryOffset"), 65);
		assert.equal(encodeRelative(-1, "binaryOffset"), 63);
	});

	it("never emits a byte outside 0-127 for any delta", () => {
		for (const enc of ["signMagnitude", "twosComplement", "binaryOffset"] as const) {
			for (let d = -500; d <= 500; d++) {
				const b = encodeRelative(d, enc);
				assert.ok(b >= 0 && b <= 127, `${enc} delta ${d} -> ${b}`);
				assert.ok(Number.isInteger(b));
			}
		}
	});

	it("saturates magnitude at 63 rather than wrapping into the sign bit", () => {
		assert.equal(encodeRelative(200, "signMagnitude"), 63);
		assert.equal(encodeRelative(-200, "signMagnitude"), 127);
		assert.equal(encodeRelative(-200, "twosComplement"), 65);
	});
});

describe("applyAcceleration", () => {
	it("is a no-op when the profile is off", () => {
		const s = createAccelerationState();
		assert.equal(applyAcceleration(1, "off", s, 1000), 1);
		assert.equal(applyAcceleration(1, "off", s, 1002), 1);
	});

	it("keeps slow rotation at 1 step per tick", () => {
		const s = createAccelerationState();
		let t = 1000;
		for (let i = 0; i < 5; i++) {
			t += 400; // well past DECAY_MS
			assert.equal(applyAcceleration(1, "medium", s, t), 1);
		}
	});

	it("accelerates a sustained fast spin above 1", () => {
		const s = createAccelerationState();
		let t = 1000;
		let last = 0;
		for (let i = 0; i < 12; i++) {
			t += 10; // faster than fastMs
			last = applyAcceleration(1, "medium", s, t);
		}
		assert.ok(last > 1, `expected acceleration, got ${last}`);
	});

	it("preserves direction and never returns a zero step for a nonzero tick", () => {
		const s = createAccelerationState();
		let t = 1000;
		for (let i = 0; i < 20; i++) {
			t += 12;
			const up = applyAcceleration(1, "high", s, t);
			assert.ok(up >= 1);
			const down = applyAcceleration(-1, "high", s, (t += 12));
			assert.ok(down <= -1);
		}
	});

	it("returns 0 for a 0 tick", () => {
		assert.equal(applyAcceleration(0, "medium", createAccelerationState(), 1000), 0);
	});

	it("resets to fine control after an idle pause", () => {
		const s = createAccelerationState();
		let t = 1000;
		for (let i = 0; i < 15; i++) applyAcceleration(1, "high", s, (t += 10));
		assert.ok(applyAcceleration(1, "high", s, t + 1000) === 1, "should be fine again after idling");
	});
});

describe("stepAbsolute", () => {
	it("clamps to min/max", () => {
		assert.equal(stepAbsolute(120, 20, 0, 127), 127);
		assert.equal(stepAbsolute(5, -20, 0, 127), 0);
		assert.equal(stepAbsolute(64, 10, 0, 100), 74);
		assert.equal(stepAbsolute(95, 10, 0, 100), 100);
	});

	it("tolerates min/max supplied the wrong way round", () => {
		assert.equal(stepAbsolute(50, 100, 100, 20), 100);
		assert.equal(stepAbsolute(50, -100, 100, 20), 20);
	});
});

describe("formatValue", () => {
	it("renders raw, percent and dB", () => {
		assert.equal(formatValue(64, "raw"), "64");
		assert.equal(formatValue(127, "percent"), "100%");
		assert.equal(formatValue(0, "percent"), "0%");
		assert.equal(formatValue(127, "db"), "0.0 dB");
		assert.equal(formatValue(0, "db"), "-∞ dB");
	});
});

describe("formatValue — scaled", () => {
	const bpm = { min: 40, max: 200, unit: "BPM" };

	it("maps the CC range onto the host range", () => {
		assert.equal(formatValue(0, "scaled", bpm), "40 BPM");
		assert.equal(formatValue(127, "scaled", bpm), "200 BPM");
		assert.equal(formatValue(64, "scaled", bpm), "121 BPM");
	});

	it("honours decimals", () => {
		assert.equal(formatValue(64, "scaled", { ...bpm, decimals: 1 }), "120.6 BPM");
	});

	it("omits the unit when none is given", () => {
		assert.equal(formatValue(127, "scaled", { min: 0, max: 10 }), "10");
	});

	it("falls back to the raw 0–127 span when no range is given", () => {
		assert.equal(formatValue(64, "scaled"), "64");
	});
});
