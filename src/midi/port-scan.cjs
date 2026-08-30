// Out-of-process CoreMIDI enumerator. Deliberately CommonJS and standalone: it is run
// via `process.execPath` so it gets a *fresh* MIDIServer connection. See port-manager.ts
// for why the plugin's own in-process view can be permanently stale.
const midi = require("@julusian/midi");
process.stdout.write(
	JSON.stringify({ destinations: midi.Output.getPortNames(), sources: midi.Input.getPortNames() })
);
