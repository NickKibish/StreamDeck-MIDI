const { Input } = require("@julusian/midi");
const NAMES = { 20:"Tempo CW", 21:"Tempo CCW", 22:"Tempo press", 23:"Guitar", 24:"Mic",
                25:"Output", 26:"Amp Cln/Crn", 27:"Metronome", 28:"Tuner", 29:"Drive",
                30:"Delay", 31:"Reverb", 102:"Mute", 103:"Panic" };
const input = new Input();
const want = "IAC Driver StreamDeck2MainStage";
let idx = -1;
for (let i = 0; i < input.getPortCount(); i++) if (input.getPortName(i) === want) idx = i;
if (idx < 0) { console.error("port not found:", want); process.exit(1); }
input.on("message", (_d, m) => {
  const [status, data1, data2] = m;
  const ch = (status & 0x0f) + 1, type = status & 0xf0;
  if (type !== 0xb0) { console.log(`raw ${m.map(b=>b.toString(16).padStart(2,"0")).join(" ")}`); return; }
  const label = NAMES[data1] ?? "?";
  let extra = "";
  if (data1 >= 23 && data1 <= 25) extra = data2 < 64 ? `  +${data2}` : `  -${data2 & 0x3f}`;
  console.log(`ch${ch}  CC ${String(data1).padEnd(3)} = ${String(data2).padEnd(3)}  ${label}${extra}`);
});
input.openPort(idx);
console.log(`listening on "${want}" — press keys / turn dials`);
setTimeout(() => { input.closePort(); console.log("monitor stopped"); }, 900000);
