import streamDeck from "@elgato/streamdeck";

import { MidiDial } from "./actions/midi-dial.js";
import { MidiKey } from "./actions/midi-key.js";
import { closeAll, listDestinations } from "./midi/port-manager.js";
import { registerDataSources } from "./ui/datasources.js";

// TRACE logs every MIDI byte we emit and every frame exchanged with Stream Deck, which is
// what makes "did the message actually go out, and with what value" answerable from
// com.nick-kibysh.midi.sdPlugin/logs/. Drop to INFO once the rig is stable.
streamDeck.logger.setLevel("trace");

// Log the destinations visible at startup. Because RtMidi's CoreMIDI client never receives
// setup-changed notifications (see port-manager.ts), this list is effectively fixed for the
// session — so having it in the log is the first thing to check when a button does nothing.
streamDeck.logger.info(`MIDI destinations at startup: ${listDestinations().join(", ") || "(none)"}`);

registerDataSources();

streamDeck.actions.registerAction(new MidiKey());
streamDeck.actions.registerAction(new MidiDial());

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		closeAll();
		process.exit(0);
	});
}
process.on("exit", closeAll);

streamDeck.connect();
