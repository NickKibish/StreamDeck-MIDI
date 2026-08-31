/**
 * Turning host feedback into a button state.
 *
 * Hosts echo a control's value back on the same channel and CC number it was assigned to
 * — verified against MainStage 4.3.1, which emits `127` for on and `0` for off. We only
 * care about messages matching this binding, so everything else on the port is ignored.
 */

/** A parsed channel-voice message, or `undefined` when the bytes aren't one we handle. */
export type Incoming = { type: number; channel: number; number: number; value: number };

export function parseIncoming(bytes: readonly number[]): Incoming | undefined {
	if (bytes.length < 3) return undefined;
	const [status, number, value] = bytes as [number, number, number];
	if (status < 0x80 || status >= 0xf0) return undefined; // system message, not channel voice
	return { type: status & 0xf0, channel: (status & 0x0f) + 1, number, value };
}

/** Does this message concern the binding listening on `channel`/`number`? */
export function matchesBinding(msg: Incoming, channel: number, number: number): boolean {
	return msg.type === 0xb0 && msg.channel === channel && msg.number === number;
}

/** Resolve an incoming value to a toggle position. */
export function resolveState(value: number, rule: "threshold" | "exact", onValue: number): boolean {
	return rule === "exact" ? value === onValue : value >= 64;
}
