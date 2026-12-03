# CLAUDE.md

Bitfocus Companion **surface module** (Companion 4.3+ / 5.x) for the **Intech Studio Grid EN16**: 16 endless encoders with push + one RGB LED each, no display. Two halves that must agree on a MIDI protocol:

1. **This Node/TypeScript plugin** (`src/`), loaded by Companion as a surface module.
2. **Lua code on the EN16** (`grid/en16-companion.lua`), pasted into the **System element** with Grid Editor.

Status: working end to end on a D51 EN16 (bootloader v1.26.10, firmware 1.5.8) with Companion 5 on macOS. Encoders, push, LED colour and brightness, side-button paging and reconnect are all verified on hardware.

## Commands

```sh
yarn                 # install (Node >= 22.18; Companion itself runs modules on its bundled node22)
yarn build           # rimraf dist && tsc -> dist/
yarn dev             # tsc --watch (Companion developer-modules folder)
yarn test            # tsx --test test/*.test.ts
yarn package         # build + companion-surface-build -> installable package
```

If the native addon fails to load in Companion with a `NODE_MODULE_VERSION` error, reinstall under Node 22 (`nvm use 22 && rm -rf node_modules && yarn`).

## Layout

```
src/main.ts      SurfacePlugin (default export): MIDI port scan, openSurface, layout, config fields
src/surface.ts   SurfaceInstance: draw -> LED, MIDI in -> key/rotate/page, startup gating, refresh
src/protocol.ts  Pure encode/decode of the wire protocol (unit tested, no I/O)
src/midi.ts      @julusian/midi (RtMidi) wrapper: lazy load, port pairing, paced send queue
src/log.ts       createModuleLogger wrapper (console.* does NOT reach the Companion log)
grid/en16-companion.lua   Lua for the EN16 System element (Setup + Utility events)
companion/manifest.json   type "surface", runtime node22, entrypoint ../dist/main.js, Grid usbIds
companion/HELP.md         User-facing help shown in Companion
test/protocol.test.ts     Protocol unit tests
```

## Wire protocol (keep `protocol.ts` and the Lua in sync)

| Direction | Message | Meaning |
|---|---|---|
| EN16 -> Companion, ch 1 | CC n (0-15), value 64 +/- steps | encoder n turned (relative binary offset) |
| | Note n (0-15), vel 127 / 0 | push / release |
| | CC/Note 32-47 | also accepted = encoder 0-15 (Grid factory layout fallback) |
| | CC 100 / CC 101 | next / previous page (`context.changePage`) |
| | CC 126 | hello: the EN16 booted, so do a full LED refresh |
| Companion -> EN16 | CC n on ch 14/15/16 | red/green/blue 0-127 for LED n; **blue is always sent last**, and the Lua applies the colour when blue arrives |

Channels are 1-based in the UI and 0-based in code and Lua (ch 14 = 13). Control ids are `row/col` on a 4x4 grid: encoder n = `${n/4|0}/${n%4}`.

## Companion surface API facts (`@companion-surface/base` ~1.3)

- The module **must be ESM** (`"type": "module"`) with **`export default plugin`**. A CommonJS build loads as a wrapper object and the process dies right after start ("Restart forced").
- `manifest.json` **must list `usbIds`**, even though the device is reached over MIDI. Companion only triggers `scanForSurfaces` for listed USB devices. Grid IDs (from intechstudio/grid-editor `configuration.json`): `03eb:ecac`, `03eb:ecad` (D51), `303a:8123` (ESP32-S3), `2e8a:1145` (RP2350).
- The style preset is `{ colors: 'hex' }` with no bitmap; `draw()` receives `drawProps.color`.
- Page button: `registerProps.canChangePage = { label }` + `context.changePage(forward)`. The user must enable it in the surface settings.
- `rotateById(id, delta)` only exists in base >= 1.4. The code feature-detects it and otherwise loops `rotateLeftById`/`rotateRightById`.
- Log through `createModuleLogger()`; plain `console.log` never shows up in Companion's log.
- `surfaceId` is built from the *normalised* port name (`baseName()` strips ALSA `24:0` suffixes and similar), so it stays stable across replugs.

## EN16 / Grid firmware facts (learned the hard way, do not regress)

- **Do not store custom code per encoder.** On this D51 EN16, storing changed events on more than about 6-7 elements crashed the module on Store (`LUA not OK! #stdoFull`, then a disconnect). Even an empty event or one with only a comment counts as changed. Instead, the **16 encoders stay on factory defaults**, and the System Setup **overrides their handlers at runtime**: `ele[i].ec` (turn) and `ele[i].bc` (push), plus `ele[i]:encoder_mode(1)`. Verified: encoder 0 then sends CC 0, not the factory CC 32.
- **MIDI RX callback signature is `self.midirx_cb(self, header, event)`**: `header = {13, 0, 0}` (13 = from USB), `event = {channel, command, param1, param2}`. Earlier guesses (`(self, event, header)`, a global `midi` object) were wrong on firmware 1.5.8. The System element here has **no separate MIDI RX event** in the Editor (only Setup, Utility, Timer).
- LED call that works: `ele[i]:led_color(layer, {{r, g, b, 1}})` plus `led_value(i, layer, 255)`, on layer 1. Brightness = the RGB values themselves (darker colour = dimmer).
- **The Lua heap is about 70 KB and the MIDI callback must not allocate.** Creating closures or tables per message (e.g. `pcall(function() ... end)`) leaked until the EN16 froze after some minutes of colour traffic. Use pre-allocated tables (`C[i]`, `T`) and a named function with `pcall(apply, i, c)`, then `pcall(collectgarbage, 'step')`. It survived a stress test with a full refresh every 1 s.
- Lots of LED calls or `print`s at boot overflow the output buffer (`#stdoFull`, `CDC TX dropped`). Keep Setup light, print at most once, and never let Lua errors escape (wrap in `pcall`).
- MIDI arriving while the EN16 boots froze it, and its hello is often sent before Companion has opened the port. The module therefore **gates all sending** until the EN16 sends any MIDI or `startupDelaySeconds` has passed (default 2).
- `Grid Editor` shows note 0 as "C-2" and note 32 as "G#0". MIDI Monitor shows CC 0 as "Bank Select".
- `INFO_UF2.TXT` on the bootloader drive (hold the side button while plugging in) gives the chip. This unit: `SAMD51N20A-GRID`, bootloader `v1.26.10`. The firmware `.uf2` must match the chip.

## Module behaviour worth knowing

- **Send pacing** (`midi.ts`): at most 3 messages (one LED) every 4 ms, so a full 16-LED refresh takes about 64 ms. A single long-lived, never-opened Input/Output pair is reused for port listing and presence polling. Creating new RtMidi objects per scan registers new CoreMIDI clients on macOS.
- **Presence**: polls every 2 s and disconnects only after **2 consecutive misses**.
- **Dedup**: `#sent` per LED skips unchanged colours; forced full refreshes bypass it.
- The native MIDI lib is loaded lazily (`loadMidi()`), so a broken binary logs an error instead of killing the process.

Surface settings (defaults in `DEFAULT_CONFIG`, fields in `main.ts`):

| id | default | notes |
|---|---|---|
| inputChannel | 1 | channel the EN16 sends on |
| redChannel | 14 | green = +1, blue = +2 |
| gamma | 1 | 2.2 recommended when dimming via expressions |
| logMidi | false | logs every MIDI message; for troubleshooting |
| startupDelaySeconds | 2 | wait before the first send unless the EN16 speaks first; raise to 5 if reconnects freeze the EN16 |
| refreshSeconds | 0 | optional periodic full refresh; 1-2 s is safe since the Lua memory fix |
| maxStepsPerTick | 8 | clamp for fast spins |

## Testing

- `test/protocol.test.ts` is pure and runs anywhere.
- A fuller simulation test (scan, open, input, LED output, pacing, startup gating, refresh, presence debounce) was developed **outside this repo**. It needs fake `node_modules/@julusian/midi` (an EventEmitter-based Input/Output that records `sendMessage`) and a fake `@companion-surface/base` exporting `createModuleLogger`. Typechecking offline used hand-written `.d.ts` stubs transcribed from the API reference. If you recreate it, put the fakes under `test/` and never ship them.
- Timing-based tests must account for the paced queue: wait about 100 ms or more after any full refresh before asserting.

## Release / CI

- `.github/workflows/ci.yml`: build + test on pushes and pull requests.
- `.github/workflows/release.yml`: on a pushed tag `vX.Y.Z`, it checks that the tag matches `package.json` and `companion/manifest.json`, then builds, tests, runs `yarn package`, and attaches the `.tgz` to a GitHub Release. The release notes include the EN16 Lua setup.
- To release: bump `version` in **both** `package.json` and `companion/manifest.json`, commit, then `git tag v0.5.0 && git push --tags`.
- `yarn.lock` must be committed (CI uses `--frozen-lockfile`).
- The packaged `.tgz` is built on Linux. Check once that it imports and loads the native MIDI addon on macOS and Windows (prebuilds must be included by `companion-surface-build`).
- Official listing later: request the repo on the Bitfocus Slack, then submit tags through the Bitfocus Developer Portal.

## Conventions

- TypeScript strict, ESM (`Node16` module resolution), private fields with `#`.
- Keep `protocol.ts` free of I/O so it stays unit-testable.
- Any change to the wire protocol must update **`protocol.ts`, `grid/en16-companion.lua`, `companion/HELP.md` and this file** together.
- User-facing docs in HELP.md are for Companion users. Hardware investigation notes belong here.
