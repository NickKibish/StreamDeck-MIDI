/**
 * Owns every CoreMIDI handle in the plugin.
 *
 * Ports are addressed by **name**, never by index: CoreMIDI indices shift whenever a
 * device is added or removed, so an index cached at configuration time silently starts
 * pointing at the wrong destination. Names are what the user picked in the Property
 * Inspector anyway.
 *
 * Handles are shared and refcounted — eight keys on the same IAC bus open one `Output`
 * between them, and it closes when the last action using it disappears.
 *
 * ## Why enumeration is harder than it looks
 *
 * RtMidi creates ONE process-wide CoreMIDI client (`CoreMidiClientSingleton` in
 * `vendor/rtmidi/RtMidi.cpp`) via `MIDIClientCreate(name, NULL, NULL, &client)` — note the
 * NULL notify proc. CoreMIDI delivers `kMIDIMsgSetupChanged` to that proc on the creating
 * thread's CFRunLoop, and Node never pumps a CFRunLoop. So this process's view of the MIDI
 * setup graph is captured once and **never refreshes**, and constructing another
 * `new Output()` does not help — it shares the same singleton client.
 *
 * Consequence: a port created after Stream Deck started is invisible to us for the rest of
 * the session, exactly as `CLAUDE.md` already warns. `listDestinationsFresh()` works around
 * it for the Property Inspector by shelling out to a child process, which gets its own
 * client and therefore the truth.
 */

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import streamDeck from "@elgato/streamdeck";
import { Input, Output } from "@julusian/midi";

import { formatMessage, type MidiMessage } from "./messages.js";

const logger = streamDeck.logger.createScope("MIDI");

/** Backoff before retrying a port that failed to open, so a dead port can't spin. */
const REOPEN_BACKOFF_MS = 1500;

type OutputEntry = { port: Output; refs: number; healthy: boolean; nextRetryAt: number };
type InputEntry = { port: Input; refs: number; listeners: Set<MidiListener> };

export type MidiListener = (message: number[]) => void;

const outputs = new Map<string, OutputEntry>();
const inputs = new Map<string, InputEntry>();

/**
 * Destinations as *this process* sees them. Cheap, but see the staleness note above:
 * this reflects the MIDI setup as of when the plugin started.
 */
export function listDestinations(): string[] {
	try {
		return Output.getPortNames();
	} catch (err) {
		logger.error("Failed to enumerate MIDI destinations", err);
		return [];
	}
}

/** Sources as this process sees them. Same staleness caveat. */
export function listSources(): string[] {
	try {
		return Input.getPortNames();
	} catch (err) {
		logger.error("Failed to enumerate MIDI sources", err);
		return [];
	}
}

/**
 * Authoritative enumeration, via a short-lived child process that gets its own CoreMIDI
 * client. Costs ~80ms, which is fine for a user-initiated refresh in the Property
 * Inspector and is the only way to see ports added since startup.
 */
export async function listDestinationsFresh(): Promise<{ destinations: string[]; sources: string[] }> {
	const script = fileURLToPath(new URL("./port-scan.cjs", import.meta.url));
	try {
		return await new Promise((resolve, reject) => {
			execFile(process.execPath, [script], { timeout: 5000 }, (err, stdout) => {
				if (err) return reject(err);
				try {
					resolve(JSON.parse(stdout));
				} catch (parseErr) {
					reject(parseErr);
				}
			});
		});
	} catch (err) {
		logger.warn("Out-of-process MIDI scan failed; falling back to the in-process list", err);
		return { destinations: listDestinations(), sources: listSources() };
	}
}

/**
 * True when a child process can see a destination this process cannot — i.e. the user
 * added a port after Stream Deck started and needs to restart it.
 */
export function isStaleRelativeTo(fresh: string[]): boolean {
	const local = new Set(listDestinations());
	return fresh.some((name) => !local.has(name));
}

/** Open (or join) the named destination. Returns false if it isn't present. */
export function acquireOutput(name: string): boolean {
	const existing = outputs.get(name);
	if (existing) {
		existing.refs++;
		return existing.healthy;
	}

	const entry = openOutput(name);
	entry.refs = 1;
	outputs.set(name, entry);
	return entry.healthy;
}

function openOutput(name: string): OutputEntry {
	const entry: OutputEntry = { port: new Output(), refs: 0, healthy: false, nextRetryAt: 0 };
	try {
		// openPortByName is a linear scan that *silently no-ops* when the name is absent.
		// isPortOpen() is the only way to find out whether it actually worked.
		entry.port.openPortByName(name);
		entry.healthy = entry.port.isPortOpen();
		if (entry.healthy) {
			logger.info(`Opened MIDI destination "${name}"`);
		} else {
			logger.warn(
				`MIDI destination "${name}" is not visible to this process. ` +
					`Available: ${listDestinations().join(", ") || "(none)"}. ` +
					`If it was created after Stream Deck started, restart Stream Deck.`
			);
		}
	} catch (err) {
		logger.error(`Failed to open MIDI destination "${name}"`, err);
	}
	if (!entry.healthy) entry.nextRetryAt = Date.now() + REOPEN_BACKOFF_MS;
	return entry;
}

export function releaseOutput(name: string): void {
	const entry = outputs.get(name);
	if (!entry) return;
	if (--entry.refs > 0) return;
	outputs.delete(name);
	destroyOutput(entry, name);
}

function destroyOutput(entry: OutputEntry, name: string): void {
	try {
		entry.port.closePort();
		entry.port.destroy();
	} catch (err) {
		logger.warn(`Error closing MIDI destination "${name}"`, err);
	}
	logger.info(`Closed MIDI destination "${name}"`);
}

/**
 * Send a message to the named destination.
 *
 * A port that failed to open (or died mid-session) is rebuilt on a backoff rather than
 * throwing into a Stream Deck event handler — a dead port should make a button inert,
 * not crash the plugin.
 */
export function send(name: string, message: MidiMessage): boolean {
	let entry = outputs.get(name);
	if (!entry) {
		logger.warn(`send to "${name}" with no open port`);
		return false;
	}

	if (!entry.healthy) {
		if (Date.now() < entry.nextRetryAt) return false;
		// An Output whose openPort failed is not reusable — rebuild it outright.
		const refs = entry.refs;
		destroyOutput(entry, name);
		entry = openOutput(name);
		entry.refs = refs;
		outputs.set(name, entry);
		if (!entry.healthy) return false;
	}

	try {
		entry.port.sendMessage(message);
		logger.trace(`${name} <- ${formatMessage(message)}`);
		return true;
	} catch (err) {
		logger.error(`Failed to send ${formatMessage(message)} to "${name}"`, err);
		entry.healthy = false;
		entry.nextRetryAt = Date.now() + REOPEN_BACKOFF_MS;
		return false;
	}
}

/** Open (or join) the named source and subscribe. Returns an unsubscribe function. */
export function subscribeInput(name: string, listener: MidiListener): () => void {
	let entry = inputs.get(name);

	if (!entry) {
		const port = new Input();
		const listeners = new Set<MidiListener>();
		port.on("message", (_deltaTime: number, message: number[]) => {
			for (const l of listeners) {
				try {
					l(message);
				} catch (err) {
					logger.error("MIDI input listener threw", err);
				}
			}
		});

		try {
			port.openPortByName(name);
		} catch (err) {
			logger.error(`Failed to open MIDI source "${name}"`, err);
		}

		if (!port.isPortOpen()) {
			logger.warn(`MIDI source "${name}" is not visible to this process`);
			try {
				port.destroy();
			} catch {
				/* nothing to clean up */
			}
			return () => {};
		}

		entry = { port, refs: 0, listeners };
		inputs.set(name, entry);
		logger.info(`Opened MIDI source "${name}"`);
	}

	entry.refs++;
	entry.listeners.add(listener);

	let released = false;
	return () => {
		if (released) return; // guard against double-unsubscribe on disappear + dispose
		released = true;
		const current = inputs.get(name);
		if (!current) return;
		current.listeners.delete(listener);
		if (--current.refs > 0) return;
		inputs.delete(name);
		try {
			current.port.closePort();
			current.port.destroy();
		} catch (err) {
			logger.warn(`Error closing MIDI source "${name}"`, err);
		}
		logger.info(`Closed MIDI source "${name}"`);
	};
}

/** Close everything. Called when the plugin shuts down. */
export function closeAll(): void {
	for (const [name, entry] of outputs) destroyOutput(entry, name);
	outputs.clear();
	for (const [name, entry] of inputs) {
		try {
			entry.port.closePort();
			entry.port.destroy();
		} catch {
			/* already gone */
		}
		logger.info(`Closed MIDI source "${name}"`);
	}
	inputs.clear();
}
