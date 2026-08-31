// Send raw 14-bit pitch bend on ch16 to the IAC bus. Usage:
//   node pb-send.cjs sweep        -> slow full sweep, for MainStage MIDI Learn
//   node pb-send.cjs <0..16383>   -> one exact value
const { Output } = require("@julusian/midi");
const out = new Output();
const want = "IAC Driver StreamDeck2MainStage";
let idx = -1;
for (let i = 0; i < out.getPortCount(); i++) if (out.getPortName(i) === want) idx = i;
if (idx < 0) { console.error("port not found"); process.exit(1); }
out.openPort(idx);
const send = (v) => { out.sendMessage([0xef, v & 0x7f, (v >> 7) & 0x7f]); };  // 0xEF = pitch bend, ch16
const arg = process.argv[2];
if (arg === "sweep") {
  let v = 0; const step = 256;
  const t = setInterval(() => {
    send(v); v += step;
    if (v > 16383) { send(16383); clearInterval(t); out.closePort(); console.log("sweep done"); }
  }, 25);
} else {
  const v = Math.max(0, Math.min(16383, parseInt(arg, 10)));
  send(v); console.log(`sent pitch bend ${v}  (${(v/16383*100).toFixed(1)}%)`);
  setTimeout(() => out.closePort(), 100);
}
