# Problem statement — a MIDI plugin for the Stream Deck +

## Why this exists

The goal is to control **Apple MainStage 4.3.1** from an **Elgato Stream Deck +** during
guitar lessons and streams: toggle the metronome, nudge tempo, ride guitar and mic levels
on dials, and switch amp channels.

MainStage has no useful AppleScript or OSC surface, but it has a deep **MIDI Learn** system —
nearly every parameter and global action can be bound to an incoming MIDI message. The
Stream Deck has no MIDI output of its own. So the job is to bridge the two.

The established third-party option — the **"Midi" plugin by Trevliga Spel** — does this well,
but **it is now a paid plugin**. Hence: build our own.

## What the plugin has to do

### Core

1. **Send MIDI from Stream Deck keys and dials** to a MIDI destination on macOS, primarily a
   **virtual port** (the macOS **IAC Driver**) so another app on the same Mac receives it.
2. **Let the user pick the output port** per action, from the live list of CoreMIDI
   destinations. New ports appear without restarting the plugin, ideally.
3. **Message types**, in rough priority order:
   - Control Change (the workhorse)
   - Note On/Off
   - Program Change
   - Pitch Bend / Aftertouch (nice to have)
4. **Configurable channel (1–16), CC number, and value** per action.

### Keys

- **Momentary** — send a value on press; optionally a different value on release.
- **Toggle** — alternate between two values across presses, with distinct key images per state.

### Dials (the part that makes this worth building)

- **Relative / endless-encoder mode.** A Stream Deck dial has no physical position, so this is
  the default: send a fixed increment value on CW and a different one on CCW. Both common
  conventions matter — *2's complement* (`1–63` up, `127–65` down) and *sign magnitude*
  (`1` up, `65` down) — because DAWs differ in which they detect.
- **Absolute mode.** Maintain an internal 0–127 (or 0–16383 NRPN) value and sweep it, with
  configurable min/max.
- **Acceleration.** Step size should scale with rotation speed — fine at slow speed, coarse
  when spun. Without this, riding a fader across its range is unusable.
- **Five interactions per dial:** rotate, rotate-while-pressed, press, left touch-strip tap,
  right touch-strip tap.
- **Touch-strip readout** of the current value — as a fader/bar, shown as raw MIDI value,
  percentage, or dB.

### Feedback (MIDI in) — the differentiator

Without this, a toggle key shows *what you last pressed*, which desyncs the moment the
parameter is changed anywhere else.

- Optional **MIDI input port** per action.
- Incoming values update the key's state and image, with configurable matching:
  at-or-above threshold, exact match, or explicit on/off value pairs.
- A **push** button that never sets its own state and only lights on confirmation from the
  host is the purest form of this and should be supported.

## Concrete first milestone

The rig this is being built for needs exactly these messages, all on **MIDI channel 16**,
out to an IAC bus named `StreamDeck2MainStage`. If the plugin can emit this set correctly,
it is already more useful than the paid alternative for this use case.

| Control | Message | Mode |
|---|---|---|
| Dial 1 CW / CCW | CC 20 / CC 21 = 127 | momentary pulse per tick |
| Dial 1 press | CC 22 = 127 | momentary |
| Dial 2 | CC 23 | relative, CW=1 / CCW=65 |
| Dial 3 | CC 24 | relative, CW=1 / CCW=65 |
| Dial 4 | CC 25 | relative, CW=1 / CCW=65 |
| Key 1 | CC 26 | toggle 127/0 |
| Key 2 | CC 27 | toggle 127/0 |
| Key 3 | CC 28 = 127 | momentary |
| Keys 4–6 | CC 29 / 30 / 31 | toggle 127/0 |
| Key 7 | CC 102 | toggle 127/0 |
| Key 8 | CC 103 = 127 | momentary |

CC numbers are drawn from ranges left undefined by the MIDI spec (20–31, 102–119) so they
don't collide with a guitar or keyboard controller on the same input.

## The open architecture question — settle this first

**How does the plugin talk to CoreMIDI?** Everything else depends on the answer, and each
route has a real failure mode:

1. **Node plugin + native MIDI module** (`midi`/node-midi → RtMidi, or `easymidi` over it).
   Matches the existing `VPN-Toggle` tooling. **Risk:** it is a native addon that must load in
   the Node runtime *Elgato ships*, not the system Node — ABI mismatch, and a prebuilt binary
   per architecture has to be bundled. Prove this loads before building anything on top.
2. **Node plugin + a small Swift/C++ CoreMIDI helper process** that the plugin spawns and
   pipes commands to. Sidesteps the ABI problem entirely and keeps the familiar TS/Rollup
   front end. Costs a process boundary and an IPC protocol. (Correction: `VPN-Toggle` does
   *not* spawn a helper — it connects over WebSocket to a server the user installs as a
   launchd agent, and has no `child_process` call at all. Spawning, locating a bundled
   binary, stdio framing and codesigning would all be new ground.)
3. **A pure Swift plugin** speaking the Stream Deck WebSocket protocol directly. CoreMIDI is
   native, no bridging at all, and this is macOS-only anyway. Costs: no `@elgato/streamdeck`
   conveniences, and the property-inspector UI is still HTML/JS regardless.

Spike option 1 first, since it's cheapest if it works; fall back to 2 or 3 if the native
module won't load.

## Non-goals

- Windows support. The target is macOS and CoreMIDI.
- Mackie Control / HUI emulation, MIDI Show Control, SysEx, scripting engines. The paid plugin
  does all of this; we do not need it.
- Marketplace distribution. This is a personal tool first.
- Replacing the Stream Deck software (the Bitfocus Companion approach). Normal Stream Deck
  actions must keep working alongside this plugin.

## Prior art worth reading

- **Trevliga Spel "Midi"** — <https://trevligaspel.se/streamdeck/midi/index.php> — the plugin
  being replaced. Its docs are the best available specification of what good looks like,
  especially the dial and feedback pages.
- **`tsbkelly/Streamdeck-Midibutton`** — <https://github.com/tsbkelly/Streamdeck-Midibutton> —
  MIT, C++/RtMidi, macOS. Abandoned in 2022 and predates the Stream Deck + (so no dial
  support), but it is a working reference for the CoreMIDI half.
- **Elgato SDK docs** — <https://docs.elgato.com/streamdeck/sdk/> — in particular the
  `Encoder` controller type and the dial/touch-strip event model.
- **IAC Driver setup** — Audio MIDI Setup → Window → Show MIDI Studio → IAC Driver →
  "Device is online". Ports must be created under the existing IAC Driver device.
