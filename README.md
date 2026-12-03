# companion-surface-intech-en16

A Bitfocus Companion **surface module** (Companion 4.3 and later, including 5.x) for the **Intech Studio Grid EN16**. It runs on the EN16's stock firmware, uses a Lua config loaded with Grid Editor, and talks over USB MIDI.

- 16 encoders → Companion controls `0/0` … `3/3`: rotate left/right, press/release
- RGB LED per encoder = the Companion button's background colour (scaled by surface brightness and an optional gamma)
- Side (utility) button → Companion page change (`canChangePage`)
- Lock screen: encoders 1–10 are digits 0–9, and the LEDs count entered digits
- Hot-plug: the module scans MIDI ports, notices when the port disappears, and resends every colour when the EN16 reboots

## Layout

```
src/main.ts       SurfacePlugin: MIDI port scan, openSurface, layout/registerProps
src/surface.ts    SurfaceInstance: draw → LED, MIDI in → key/rotate/page events
src/protocol.ts   pure encode/decode of the MIDI protocol (unit tested)
src/midi.ts       @julusian/midi (RtMidi) wrapper, in/out port pairing
grid/en16-companion.lua   code to paste into the EN16 with Grid Editor
companion/manifest.json, companion/HELP.md
```

## MIDI protocol

| Direction | Message | Meaning |
|---|---|---|
| EN16 → Companion (ch 1) | CC 0–15, value 64 ± n | encoder turned n steps (relative, binary offset) |
| | Note 0–15, velocity > 0 / 0 | encoder pushed / released |
| | CC 100 / CC 101 | next / previous page |
| | CC 126 | hello (boot) → module resends all LEDs |
| Companion → EN16 | CC n on ch 14 / 15 / 16 | red / green / blue 0–127 for LED n (blue last = apply) |

## Develop

```sh
yarn            # or npm install
yarn build      # tsc → dist/
yarn test
```

Set up a Companion developer-modules folder and put this repo inside it, following the "Setting up a dev folder" section of the Companion docs. `companion/manifest.json` points at `../dist/main.js`. Then `yarn dev` rebuilds on every save.

## Before first release, check

This module was written against the published API reference. It hasn't been run against a real Companion install or a real EN16 yet, so check these:

1. **Module format:** like the official surface modules (e.g. `companion-surface-loupedeck`) this is an ES module (`"type": "module"`) with `export default plugin`, built against `@companion-surface/base ~1.3`. `yarn package` (`companion-surface-build`) produces the installable package.
2. **Native MIDI addon:** `@julusian/midi` must load on your machine (`yarn` must have installed/compiled its binary). If it can't, the module still loads but logs `[intech-en16] Failed to load native MIDI library ...` in the Companion log. For `yarn package`, its prebuilds must be shipped with the package (`build-config.cjs`).
3. **Grid Lua names:** `encoder_mode`, `led_color_min/mid/max`, `led_value`, `midi_send` and `midirx_cb` follow the Grid reference manual. Check them against your firmware version, and keep each event within the Editor's character limit.
4. **MIDI port name** on your OS. Override detection with `COMPANION_GRID_MIDI_MATCH`.

## Releasing

Bump `version` in **both** `package.json` and `companion/manifest.json`, commit, then:

```sh
git tag v0.5.0 && git push --tags
```

GitHub Actions (`.github/workflows/release.yml`) checks that the tag matches both files, then builds, tests and packages the module, and publishes a GitHub Release. The release has the `.tgz` attached and the EN16 setup in its notes. Users install it with **Modules → Import module package** in Companion. Tags with a suffix, such as `v1.0.0-beta.1`, become pre-releases.

## Possible extensions

- Several chained Grid modules on one USB port: give each module its own input/colour channels and declare one surface per module, or a bigger layout.
- Use `pageNumber` from `draw()` to flash the page number on the LEDs when the page changes.
- Use SysEx instead of 3×CC for 8-bit colour and fewer messages.
