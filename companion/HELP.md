# Intech Studio Grid EN16

Use the EN16 as a 4×4 Companion surface. Each encoder can be turned and pushed, and its RGB LED shows the Companion button's **background colour**. The EN16 has no display, so text and images are ignored.

The EN16 needs a small piece of Lua code, set up once with **Grid Editor**, before Companion can use it. It takes about 5 minutes.

## 1. Set up the EN16 (once)

### What you need

- **Grid Editor** 1.7 or newer (the desktop app).
- **EN16 firmware** 1.5.8 or newer. Grid Editor shows the version and offers updates.
- Companion **closed** while you work in Grid Editor.

### The one important rule

**Leave all 16 encoders on factory defaults. Put code only in the System element.**

Storing custom code in many encoders can crash the EN16 when you click Store: it disconnects and Grid Editor reports `LUA not OK! #stdoFull`. That's why the code below lives in the System element and takes over all 16 encoders from there when the EN16 starts.

### Steps

1. **Start clean.** Connect the EN16 and open Grid Editor. On **page 1**, choose **Clear to firmware defaults**, then click **Store**.
   - Optional: first save a backup of your current setup as a profile.
2. **Select the System element.** It holds the module-wide events and the side (utility) button. It has the events **Setup**, **Utility** and **Timer**.
3. **Setup event:**
   1. Delete the factory blocks.
   2. Add a **Code** block, paste the code below, then click **Commit**.

```lua
for i = 0, 15 do
  local e = ele[i]
  e:encoder_mode(1)
  e.ec = function(s) midi_send(0, 176, s:element_index(), s:encoder_value()) end
  e.bc = function(s) midi_send(0, 144, s:element_index(), s:button_value() > 0 and 127 or 0) end
end
C = {}
for i = 0, 15 do C[i] = {0, 0, 0} end
T = {{0, 0, 0, 1}}
local function apply(i, c)
  T[1][1], T[1][2], T[1][3] = c[1], c[2], c[3]
  ele[i]:led_color(1, T)
  led_value(i, 1, 255)
end
pcall(midirx_enabled, 1)
self.midirx_cb = function(s, hdr, ev)
  local ch, cmd, p1, p2 = ev[1], ev[2], ev[3], ev[4]
  if cmd ~= 176 or p1 > 15 or ch < 13 then return end
  local c = C[p1]
  c[ch - 12] = p2 * 2
  if ch ~= 15 then return end
  local ok, err = pcall(apply, p1, c)
  if not ok and not E then E = 1 print(err) end
  pcall(collectgarbage, 'step')
end
midi_send(0, 176, 126, 127)
```

4. **Utility event** (the side button):
   1. Delete the factory blocks.
   2. Add a **Code** block with this line, then click **Commit**.

```lua
midi_send(0, 176, 100, 127)
```

5. Leave the **Timer** event as it is.
6. Click **Store**.

### Check it (optional, recommended)

Open Grid Editor's **MIDI Monitor** and try the controls:

| Do this | You should see |
|---|---|
| Turn encoder 1 (top left) | CC 0, values 63 / 65 |
| Turn encoder 16 (bottom right) | CC 15 |
| Push encoder 1 | Note 0 (shown as **C-2**), 127 on press / 0 on release |
| Press the side button | CC 100 |

If turning encoder 1 shows **CC 32** instead of CC 0, the Setup code isn't running. The module still works, because it also accepts the factory numbers 32–47, but the LEDs may then behave differently. Check the Setup event and **Store** again.

**Close Grid Editor** before starting Companion. On Windows, only one program can use the EN16's MIDI port at a time.

### What the code does

- Sets every encoder to **relative** mode and replaces its turn and push handlers in memory, so encoder *n* sends CC *n* and Note *n*.
- Receives LED colours from Companion: CC *n* on MIDI channels 14/15/16 carries red/green/blue for encoder *n*.
- Sends a **hello** (CC 126) when the EN16 starts, so Companion knows to resend all colours.
- The colour handler deliberately creates **no new tables or functions per message**. The EN16 has very little memory for Lua, and a version that did slowly filled it until the module froze.

## 2. Companion

- The EN16 appears on the **Surfaces** page on its own. Controls map as `row/column`: top left is `0/0`, bottom right is `3/3` (the top-left 4×4 area of a page).
- **Turning:** put actions on the button's *Rotate left* / *Rotate right* steps. Enable "Rotary actions" in the button's options.
- **Pushing:** the normal *Press* / *Release* actions.
- **LED colour:** the button's background colour, including colours set by feedbacks.
- **Dimming:** darker colours make a dimmer LED. Black is off.
- **Brightness from a value:** set the background colour with an expression. For a value from 0 to 100 shown as green:
  `round($(conn:level) / 100 * 255) * 256`
  For red use `* 65536`, for blue `* 1`. You can add colours together, e.g. amber = red + half green. Set **LED gamma** to about 2.2 so the steps look even.
- **Brightness:** the surface brightness setting dims every LED.

### Surface settings

| Setting | Default | Notes |
|---|---|---|
| MIDI channel the EN16 sends on | 1 | Must match the Lua (`midi_send(0, ...)` = channel 1) |
| LED red channel | 14 | Green and blue use the next two channels |
| LED gamma | 1 | Try 2.2 if low values look too bright |
| Log MIDI traffic | off | Turn on for troubleshooting only |
| Wait after connect before sending LEDs | 2 s | Nothing is sent until the EN16 sends something (hello, a turn) or this time passes. MIDI arriving while it boots can freeze it. |
| Re-send all LED colours every N seconds | 0 (off) | Optional periodic refresh, e.g. 1–2 s, for faster recovery after glitches |
| Max rotation steps per MIDI message | 8 | Limits fast spins |

## 3. Pages

- **Side button:** sends "next page". In the EN16's surface settings, turn on page changing from the surface.
- **From a Stream Deck page button:** on the Stream Deck button that opens e.g. *Band A*, add the internal action **Surface: Set page**. Choose the EN16 surface and its Band A encoder page. Do the same for *Band B*. Buttons that shouldn't move the EN16 (e.g. *Utility*) just don't get that action.
- Keep the EN16 on one Grid page in Grid Editor; Companion handles all paging.

## Troubleshooting

- **The EN16 isn't detected:** check that its MIDI port name contains "grid" or "intech" (on macOS it's usually just "Grid"). If it doesn't, set the environment variable `COMPANION_GRID_MIDI_MATCH` to a regex that matches it and restart Companion.
- **The EN16 disconnects when you click Store in Grid Editor:** too many elements have custom code. Clear page 1 to firmware defaults and use the System-only setup above.
- **The EN16 stops responding after reconnecting:** increase **Wait after connect** to 5 s.
- **The EN16 freezes after a while of colour changes:** you are running an older version of the Setup code. Replace it with the code above and Store.
- **LEDs stay dark after reconnecting:** wait for the startup delay. If they still stay dark, set **Re-send all LED colours** to 1–2 s.
- **Turning works but LEDs never change:** turn on **Log MIDI traffic**. If `LED n -> rgb ...` lines appear, Companion is sending; open Grid Editor's **Debug Monitor** and look for an error line from the Setup code.
- **Local turning changes the LED:** an encoder still has its own LED blocks. Clear page 1 to firmware defaults and set it up again.
