# StreamDeck-MIDI

An Elgato Stream Deck plugin that sends (and receives) MIDI, written because the
established third-party option went paid. See `PROBLEM.md` for the full problem
statement and requirements — read it before proposing an architecture.

## Status

The architecture decision in `PROBLEM.md` is **settled: option 1**, a Node plugin with the
`@julusian/midi` native module. Proven end to end — the plugin loads and connects inside
Stream Deck's own runtime, with the addon initialising cleanly.

Why the ABI risk turned out to be small:

- `@julusian/midi` is **N-API** (`node-addon-api` + `pkg-prebuilds`), so one binary loads
  across Node majors. Verified under Elgato's Node **20.20.0** (ABI 115) and **24.13.1**
  (ABI 137), and system Node 26.7.0 (ABI 147).
- A prebuilt `darwin-arm64` binary ships inside the npm tarball, so no `node-gyp` build is
  needed and npm's blocked install scripts don't matter.
- Elgato's own plugins do the same thing — see
  `com.elgato.volume-controller.sdPlugin/bin/addons/*.node`.
- Do **not** use upstream `midi` (2.0.0): it is NAN-based, ABI-locked, and builds from source.

Built: MIDI core, both actions, both property inspectors, touch-strip layout, icons.
Remaining: end-to-end verification against MainStage (blocked on the IAC bus, below).

## Conventions

Follow the author's existing Stream Deck plugin, `../VPN-Toggle/vpn-toggle`, unless
`PROBLEM.md` gives a reason to diverge:

- **Plugin UUID:** `com.nick-kibysh.midi` (reverse-DNS, lowercase; must not contain
  `elgato` or `corsair`)
- **Bundle:** `com.nick-kibysh.midi.sdPlugin/`, with `CodePath` pointing into `bin/`
- **Language/tooling:** TypeScript, `type: module`, Rollup, `@elgato/streamdeck` **v2**,
  `@elgato/cli` for scaffolding and restarts. v2 rather than the v1 `VPN-Toggle` uses,
  for the datasource types the live MIDI-port dropdown depends on. Note v2 differences:
  `LogLevel` is a string union (`setLevel("trace")`, not an enum), `streamDeck.ui`
  replaces `streamDeck.ui.current?`, and the package is no longer pre-bundled.
- **Manifest:** `SDKVersion: 2`, `OS: [mac]`, `Nodejs.Version: "20"` — Stream Deck ships
  its own Node runtime, so the system Node version only affects build tooling
- **Dev install:** symlink the `.sdPlugin` bundle into
  `~/Library/Application Support/com.elgato.StreamDeck/Plugins/`, the way `vpn-toggle`
  already is

## Commands

```
npm run build     # rollup -c
npm run watch     # rollup -c -w, restarts the plugin on rebuild
npm test          # tsc -p tsconfig.test.json && node --test
npm run check     # tsc --noEmit
streamdeck validate com.nick-kibysh.midi.sdPlugin
```

## Dependencies

`.npmrc` sets `min-release-age=14` — a 14-day supply-chain cooldown, deliberately stricter
than the 1 day in the global `~/.npmrc` (a project `.npmrc` takes precedence). Range specs
resolve silently downward; an exact pin of a too-fresh version fails with `ETARGET`. Do not
lower the window to make an install pass.

## Environment

- Stream Deck software **7.4.2**; hardware is a **Stream Deck +** (4 dials, touch strip, 8 keys)
- Node **26.7.0** / npm **12.0.2** for tooling
- macOS 15.5 (Darwin 25.5.0), Apple Silicon

## Debugging

- Plugin log: `com.nick-kibysh.midi.sdPlugin/logs/`
- Stream Deck log: `~/Library/Logs/ElgatoStreamDeck/StreamDeck.log` (7.x naming)
- Quit Stream Deck properly (menu-bar icon → **Quit Stream Deck**) before reinstalling a
  bundle; closing the window is not enough
- New IAC MIDI ports are not visible to a running app — restart Stream Deck after adding one

## Gotchas specific to this project

- **CoreMIDI enumeration is frozen at startup.** RtMidi creates one process-wide CoreMIDI
  client via `MIDIClientCreate(name, NULL, NULL, &client)` — a NULL notify proc — and Node
  never pumps a CFRunLoop, so `kMIDIMsgSetupChanged` never arrives. A port created after
  Stream Deck started is invisible for the rest of the session, and `new Output()` does not
  help because the client is a singleton. `src/midi/port-manager.ts` works around this for
  the property inspector by shelling out to `bin/port-scan.cjs` in a child process, which
  gets a fresh client. This is why "restart Stream Deck after adding an IAC port" is real.
- **`openPortByName` fails silently** when the name is absent — always follow it with
  `isPortOpen()`, or you get a plugin that looks fine and sends nothing.
- **The native module must not be bundled.** `pkg-prebuilds` resolves the `.node` file
  relative to the package root on disk, so Rollup marks `@julusian/midi` external and the
  package is copied into `bin/node_modules/` instead.
- **`SingletonAction` is one instance for every placed button.** All mutable state must be
  keyed by `ev.action.id`. `VPN-Toggle` gets this wrong and breaks with two buttons placed.
- **A Stream Deck + dial is an endless encoder.** It has no physical position, so absolute
  CC desyncs the moment the DAW changes a value. Relative encoding is the default that
  should work; absolute is the special case.
- Test against **MainStage 4.3.1**, which is the actual target host. `PROBLEM.md` lists the
  exact message set the rig needs.
