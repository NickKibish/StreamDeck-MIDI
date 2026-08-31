// Read-only listener on the persistent feedback bus. Opens an existing IAC source;
// creates nothing, so nothing vanishes if this process dies.
const { Input } = require("@julusian/midi");
const WANT = "IAC Driver MainStage2StreamDeck";
const input = new Input();
let idx = -1;
for (let i = 0; i < input.getPortCount(); i++) if (input.getPortName(i) === WANT) idx = i;
if (idx < 0) { console.error("source not found:", WANT); process.exit(1); }
let n = 0;
input.on("message", (_d, m) => {
  const [status, d1, d2] = m;
  const type = status & 0xf0, ch = (status & 0x0f) + 1;
  const kind = { 0x80:"noteOff", 0x90:"noteOn", 0xa0:"polyAT", 0xb0:"CC",
                 0xc0:"progChange", 0xd0:"chanAT", 0xe0:"pitchBend" }[type] ?? `status ${status.toString(16)}`;
  console.log(`#${String(++n).padStart(3)}  ch${String(ch).padStart(2)}  ${kind.padEnd(10)} num=${d1 ?? "-"} val=${d2 ?? "-"}   [${m.map(b=>b.toString(16).padStart(2,"0")).join(" ")}]`);
  if (n === 200) { console.log("\n*** 200 messages — looks like a loop, stopping ***"); input.closePort(); process.exit(0); }
});
input.openPort(idx);
console.log(`listening on "${WANT}" — toggle the Metronome in MainStage's UI\n`);
setTimeout(() => { input.closePort(); console.log(`\nstopped — ${n} messages`); }, 300000);
