/**
 * Dial value engine: turning signed rotation ticks into MIDI data bytes.
 *
 * A Stream Deck + dial is an endless encoder — it has no physical position, so absolute
 * mode desyncs the moment the DAW changes a value elsewhere. Relative is the default.
 */

import { clampData, type DataByte } from "./messages.js";

/**
 * How a signed delta is encoded into a single 0–127 data byte.
 *
 * DAWs differ in which convention they detect, so both matter:
 *  - `signMagnitude`: bit 6 is the sign. 1 = +1, 65 (0x41) = -1. What MainStage wants.
 *  - `twosComplement`: 1–63 counts up, 127 down to 65 counts down.
 *  - `binaryOffset`: 64 is zero, 65 = +1, 63 = -1.
 */
export type RelativeEncoding = "signMagnitude" | "twosComplement" | "binaryOffset";

/** Encode a signed delta into one data byte. Delta is clamped to the encoding's range. */
export function encodeRelative(delta: number, encoding: RelativeEncoding): DataByte {
	const magnitude = Math.min(63, Math.abs(Math.round(delta)));
	if (magnitude === 0) return encoding === "binaryOffset" ? 64 : 0;
	const up = delta > 0;

	switch (encoding) {
		case "signMagnitude":
			// 0x00 | magnitude for up, 0x40 | magnitude for down.
			return up ? magnitude : 0x40 | magnitude;
		case "twosComplement":
			// Up counts 1..63; down wraps 127..65 (i.e. 128 - magnitude).
			return up ? magnitude : 128 - magnitude;
		case "binaryOffset":
			return clampData(64 + (up ? magnitude : -magnitude));
	}
}

// --- Acceleration ------------------------------------------------------------------
//
// Without this, riding a fader across its full range is unusable: 127 discrete clicks.
// Step size scales with rotation speed, derived from the interval between rotate events
// rather than from the tick count, so it doesn't depend on the event rate being fixed.

export type AccelerationProfile = "off" | "low" | "medium" | "high";

type AccelParams = { maxMultiplier: number; fastMs: number; slowMs: number };

const PROFILES: Record<AccelerationProfile, AccelParams> = {
	off: { maxMultiplier: 1, fastMs: 20, slowMs: 200 },
	low: { maxMultiplier: 3, fastMs: 20, slowMs: 200 },
	medium: { maxMultiplier: 8, fastMs: 20, slowMs: 200 },
	high: { maxMultiplier: 16, fastMs: 25, slowMs: 250 }
};

/** Idle longer than this and the dial is treated as starting from rest. */
const DECAY_MS = 300;
/** Weight of the newest sample in the speed EMA. Lower = smoother, slower to respond. */
const EMA_ALPHA = 0.4;

/** Per-dial rotation speed, carried across events. Owned by the action's instance state. */
export type AccelerationState = { speed: number; lastRotateAt: number };

export function createAccelerationState(): AccelerationState {
	return { speed: 0, lastRotateAt: 0 };
}

/**
 * Scale `ticks` by the current rotation speed and update `state` in place.
 *
 * Speed is normalised into 0–1 from the gap since the previous event, smoothed with an
 * EMA so the multiplier doesn't jitter, then squared — that keeps slow rotation genuinely
 * fine (multiplier near 1) while a fast spin reaches the profile's maximum.
 *
 * Returns a signed step of at least 1 in the direction of rotation.
 */
export function applyAcceleration(
	ticks: number,
	profile: AccelerationProfile,
	state: AccelerationState,
	now: number = Date.now()
): number {
	const direction = Math.sign(ticks);
	if (direction === 0) return 0;

	const { maxMultiplier, fastMs, slowMs } = PROFILES[profile];
	const elapsed = now - state.lastRotateAt;
	state.lastRotateAt = now;

	if (profile === "off") return ticks;

	if (elapsed > DECAY_MS) {
		state.speed = 0;
	} else {
		const instant = clamp01((slowMs - elapsed) / (slowMs - fastMs));
		state.speed = state.speed * (1 - EMA_ALPHA) + instant * EMA_ALPHA;
	}

	const multiplier = 1 + (maxMultiplier - 1) * state.speed ** 2;
	return direction * Math.max(1, Math.round(Math.abs(ticks) * multiplier));
}

function clamp01(n: number): number {
	return Math.min(1, Math.max(0, n));
}

/** Move an absolute value by `delta`, clamped to [min, max]. */
export function stepAbsolute(current: number, delta: number, min: number, max: number): DataByte {
	const lo = clampData(Math.min(min, max));
	const hi = clampData(Math.max(min, max));
	return Math.min(hi, Math.max(lo, Math.round(current + delta)));
}

/** Render a 0–127 value for the touch-strip readout. */
/** How the touch-strip readout renders the dial's position. */
export type DisplayStyle = "raw" | "percent" | "db" | "scaled";

/**
 * Range and unit for `scaled`.
 *
 * The host maps our 0–127 onto its own span — MainStage's Tempo knob, for instance, is
 * scaled to 40–200 BPM in its Attributes tab. Nothing reports that value back over MIDI,
 * so the only way to show it is to mirror the same arithmetic locally. That makes the
 * readout open-loop: correct while this dial is the only thing moving the parameter, and
 * stale the moment something else does.
 */
export type ScaleOptions = { min?: number; max?: number; unit?: string; decimals?: number };

export function formatValue(value: DataByte, style: DisplayStyle, scale?: ScaleOptions): string {
	switch (style) {
		case "raw":
			return String(value);
		case "percent":
			return `${Math.round((value / 127) * 100)}%`;
		case "db":
			// 0 is silence; above that map 1–127 onto a -60..0 dB taper.
			if (value <= 0) return "-∞ dB";
			return `${(20 * Math.log10(value / 127)).toFixed(1)} dB`;
		case "scaled": {
			const { min = 0, max = 127, unit = "", decimals = 0 } = scale ?? {};
			const scaled = min + (value / 127) * (max - min);
			return `${scaled.toFixed(decimals)}${unit ? ` ${unit}` : ""}`;
		}
	}
}
