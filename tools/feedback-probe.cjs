// De-risk probe: publish a virtual MIDI destination and log anything MainStage sends to it.
const { Input } = require("@julusian/midi");
const NAME = "StreamDeck Feedback";
const input = new Input();
input.ignoreTypes(false, false, false);      // don't filter clock/sysex/active-sense
let n = 0;
input.on("message", (_d, m) => {
  const [status, d1, d2] = m;
  const type = status & 0xf0, ch = (status & 0x0f) + 1;
  const kind = { 0x80:"noteOff", 0x90:"noteOn", 0xa0:"polyAT", 0xb0:"CC",
                 0xc0:"progChange", 0xd0:"chanAT", 0xe0:"pitchBend" }[type] ?? `raw ${status.toString(16)}`;
  console.log(`#${++n}  ch${ch}  ${kind.padEnd(10)} ${d1 ?? ""} ${d2 ?? ""}   [${m.map(b=>b.toString(16).padStart(2,"0")).join(" ")}]`);
});
input.openVirtualPort(NAME);
console.log(`published virtual destination: "${NAME}"`);
console.log("In MainStage: Layout mode -> select a control -> Hardware Input -> Send Value to -> pick it.");
console.log("Then toggle that control and watch here.\n");
setTimeout(() => { input.closePort(); console.log(`\nprobe stopped — ${n} messages received`); }, 1800000);
