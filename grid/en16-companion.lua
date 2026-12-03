--[[
  EN16 <-> Companion config  (stock Grid firmware 1.5.8+, paste with Grid Editor)

  SYSTEM-ONLY layout: the 16 encoders stay on FACTORY DEFAULTS (no stored files).
  All custom code lives in the System element, because storing custom code on more
  than ~6 encoders crashed the module ("LUA not OK! #stdoFull").

  Steps:
    1. Page 1: "Clear to firmware defaults", Store. Do NOT touch the 16 encoders afterwards.
    2. System element > Setup event: delete the factory code, add the SETUP code block below.
       (Colours are received via self.midirx_cb in Setup: not every Editor/firmware
        shows a separate MIDI RX event on the System element.)
    3. System element > Utility event: add the UTILITY code block below (side button -> page).
       Leave the Timer event as it is.
    4. Store.

  Wire protocol (must match src/protocol.ts):
    EN16 -> Companion, MIDI ch 1:  CC n = turn (64 +/- steps), Note n = push (127/0),
                                   CC 100 = next page, CC 126 = hello
      n = 0..15 when the handler override below works,
      n = 32..47 (factory layout) if it doesn't -- the module accepts both.
    Companion -> EN16:  CC n on MIDI ch 14/15/16 = red/green/blue 0..127 (blue last)
]]

------------------------------------------------------------------
-- SYSTEM element  >  Setup event   (EN16 / D51, firmware 1.5.8)
------------------------------------------------------------------
for i = 0, 15 do
  local e = ele[i]
  e:encoder_mode(1) -- relative, binary offset (63 left / 65 right)
  e.ec = function(s) midi_send(0, 176, s:element_index(), s:encoder_value()) end
  e.bc = function(s) midi_send(0, 144, s:element_index(), s:button_value() > 0 and 127 or 0) end
end
-- Pre-allocated state: the callback must not create new tables/closures per message,
-- otherwise the ~70 KB Lua heap fills up and the module freezes after a while.
C = {}
for i = 0, 15 do C[i] = {0, 0, 0} end
T = {{0, 0, 0, 1}}
local function apply(i, c)
  T[1][1], T[1][2], T[1][3] = c[1], c[2], c[3]
  ele[i]:led_color(1, T)
  led_value(i, 1, 255)
end
pcall(midirx_enabled, 1)
-- firmware calls midirx_cb(self, header, event); event = {channel, command, param1, param2}
self.midirx_cb = function(s, hdr, ev)
  local ch, cmd, p1, p2 = ev[1], ev[2], ev[3], ev[4]
  if cmd ~= 176 or p1 > 15 or ch < 13 then return end
  local c = C[p1]
  c[ch - 12] = p2 * 2 -- 13 = red, 14 = green, 15 = blue
  if ch ~= 15 then return end -- blue arrives last: apply
  local ok, err = pcall(apply, p1, c)
  if not ok and not E then E = 1 print(err) end -- report only the first error
  pcall(collectgarbage, 'step')
end
midi_send(0, 176, 126, 127) -- hello

------------------------------------------------------------------
-- SYSTEM element  >  Utility event  (side button)
------------------------------------------------------------------
midi_send(0, 176, 100, 127)
