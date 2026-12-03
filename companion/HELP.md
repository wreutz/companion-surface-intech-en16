# Intech Studio Grid EN16

Use the EN16 as a 4×4 Companion surface. Each encoder can be turned and pushed, and its RGB LED shows the Companion button's **background colour**. The EN16 has no display, so text and images are ignored.

## 1. Prepare the EN16 (once)

Use Grid Editor 1.7+ and firmware 1.5.8+. Leave the 16 encoders on **factory defaults** and put the three code blocks from `grid/en16-companion.lua` into the **System** element only: Setup, MIDI RX and Utility. Then click **Store**. Quit Grid Editor before starting Companion.

The module accepts encoder messages on CC/Note 0–15 and on the factory layout's 32–47.

## 2. Companion

- The EN16 appears on the **Surfaces** page on its own. Controls map as `row/column`, top-left is `0/0`, bottom-right is `3/3`.
- **Turning:** put actions on the button's *Rotate left* / *Rotate right* steps. Enable "Rotary actions" in the button's options.
- **Pushing:** the normal *Press* / *Release* actions.
- **LED colour:** the button's background colour, including colours set by feedbacks.
- **Intensity from a value:** set the background colour with an expression. For a value from 0 to 100 shown as green:
  `round($(conn:level) / 100 * 255) * 256`
  For red use `* 65536`, for blue `* 1`. You can add colours together, e.g. amber = red + half green.
- **Brightness:** the surface brightness setting dims every LED.

### Surface settings

| Setting | Default | Notes |
|---|---|---|
| MIDI channel the EN16 sends on | 1 | Must match `IN` in the Lua |
| LED red channel | 14 | Green and blue use the next two channels |
| LED gamma | 1 | Try 2.2 if low values look too bright |
| Max rotation steps per MIDI message | 8 | Limits fast spins |
| Wait after connect before sending LEDs | 5 s | Nothing is sent until the EN16 sends something (hello, a turn) or this time passes. MIDI arriving while it boots can freeze it. |
| Re-send all LED colours every N seconds | 0 (off) | Optional periodic refresh. Keep it off unless needed: every message costs the EN16 some work. |

## 3. Pages

- **Side button:** sends "next page". In the EN16's surface settings, turn on page changing from the surface.
- **From a Stream Deck page button:** on the Stream Deck button that opens e.g. *Band A*, add the internal action **Surface: Set page**. Choose the EN16 surface and its Band A encoder page. Do the same for *Band B*. Buttons that shouldn't move the EN16 (e.g. *Utility*) just don't get that action.
- Keep the EN16 on one Grid page in the Grid Editor; Companion handles all paging.

## Troubleshooting

- **The EN16 isn't detected:** check that the MIDI port name contains "grid" or "intech". If it doesn't, set the environment variable `COMPANION_GRID_MIDI_MATCH` to a regex that matches it and restart Companion.
- **LEDs are wrong after the EN16 is unplugged:** the Lua sends a "hello" on boot and the module then resends every colour. If that doesn't happen, check the System element Setup code.
- **Local turning changes the LED:** remove the factory LED blocks from the encoder and button events.
