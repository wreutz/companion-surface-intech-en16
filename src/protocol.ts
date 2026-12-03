/**
 * Wire protocol between this module and the EN16 Lua config (grid/en16-companion.lua).
 *
 * Grid -> Companion (all on the "input channel", default MIDI ch 1):
 *   CC   0..15  value 64±n   encoder n turned (relative, binary offset: >64 right, <64 left)
 *   Note 0..15  vel >0 / 0  encoder push down / up (Note Off is also accepted as up)
 *   CC/Note 32..47 are accepted too (= encoder 0..15): that is the Grid factory layout,
 *   so the EN16 also works with its factory encoder events once they are set to relative mode.
 *   CC   100    value >0     side (utility) button -> next page
 *   CC   101    value >0     previous page (optional, e.g. long-press in Lua)
 *   CC   126    any          "hello": Grid (re)booted / config loaded -> resend all colours
 *
 * Companion -> Grid:
 *   CC n on the red / green / blue channels (default ch 14 / 15 / 16), value 0..127
 *   Blue is always sent last for an LED, the Lua applies the colour when blue arrives.
 */

export const ENCODER_COUNT = 16
export const CC_PAGE_NEXT = 100
export const CC_PAGE_PREV = 101
export const CC_HELLO = 126
/** Grid factory layout: CC/Note = 32 + element index */
export const FACTORY_OFFSET = 32

/** Map a CC/Note number to an encoder index (0..15), accepting 0..15 and the factory 32..47 */
export function encoderIndex(p1: number): number | null {
	if (p1 < ENCODER_COUNT) return p1
	if (p1 >= FACTORY_OFFSET && p1 < FACTORY_OFFSET + ENCODER_COUNT) return p1 - FACTORY_OFFSET
	return null
}

export interface ProtocolConfig {
	/** 0-based MIDI channel the EN16 sends on */
	inputChannel: number
	/** 0-based MIDI channels for red, green and blue */
	redChannel: number
	greenChannel: number
	blueChannel: number
}

export const DEFAULT_PROTOCOL: ProtocolConfig = {
	inputChannel: 0,
	redChannel: 13,
	greenChannel: 14,
	blueChannel: 15,
}

export type GridEvent =
	| { type: 'rotate'; index: number; delta: number }
	| { type: 'down'; index: number }
	| { type: 'up'; index: number }
	| { type: 'page'; forward: boolean }
	| { type: 'hello' }

/** Decode one incoming MIDI message. Returns null for anything we don't care about. */
export function decodeMessage(msg: readonly number[], cfg: ProtocolConfig): GridEvent | null {
	if (msg.length < 3) return null
	const status = msg[0] & 0xf0
	const channel = msg[0] & 0x0f
	const p1 = msg[1] & 0x7f
	const p2 = msg[2] & 0x7f
	if (channel !== cfg.inputChannel) return null

	switch (status) {
		case 0xb0: { // Control Change
			const index = encoderIndex(p1)
			if (index !== null) {
				const delta = p2 - 64
				if (delta === 0) return null
				return { type: 'rotate', index, delta }
			}
			if (p1 === CC_PAGE_NEXT && p2 > 0) return { type: 'page', forward: true }
			if (p1 === CC_PAGE_PREV && p2 > 0) return { type: 'page', forward: false }
			if (p1 === CC_HELLO) return { type: 'hello' }
			return null
		}
		case 0x90: { // Note On (velocity 0 == release)
			const index = encoderIndex(p1)
			if (index === null) return null
			return p2 > 0 ? { type: 'down', index } : { type: 'up', index }
		}
		case 0x80: { // Note Off
			const index = encoderIndex(p1)
			if (index === null) return null
			return { type: 'up', index }
		}
		default:
			return null
	}
}

export interface Rgb {
	r: number
	g: number
	b: number
}

export const BLACK: Rgb = { r: 0, g: 0, b: 0 }

/** Parse '#rrggbb', 'rrggbb', 'rgb(r,g,b)' or a packed number into 0..255 channels. */
export function parseColor(input: string | number | undefined | null): Rgb {
	if (input === undefined || input === null) return BLACK
	if (typeof input === 'number') {
		return { r: (input >> 16) & 0xff, g: (input >> 8) & 0xff, b: input & 0xff }
	}
	const s = input.trim()
	const hex = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s)
	if (hex) {
		const n = parseInt(hex[1], 16)
		return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff }
	}
	const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s)
	if (fn) {
		const c = (v: string) => Math.max(0, Math.min(255, parseInt(v, 10)))
		return { r: c(fn[1]), g: c(fn[2]), b: c(fn[3]) }
	}
	return BLACK
}

/**
 * Convert a 0..255 colour to the 0..127 values sent over MIDI, applying
 * surface brightness (0..100) and an optional gamma curve.
 */
export function toMidiColor(c: Rgb, brightnessPercent: number, gamma: number): Rgb {
	const k = Math.max(0, Math.min(100, brightnessPercent)) / 100
	const ch = (v: number) => {
		let x = (Math.max(0, Math.min(255, v)) / 255) * k
		if (gamma !== 1) x = Math.pow(x, gamma)
		return Math.round(x * 127)
	}
	return { r: ch(c.r), g: ch(c.g), b: ch(c.b) }
}

/** Build the three CC messages for one LED (red, green, then blue last). */
export function encodeColor(index: number, c: Rgb, cfg: ProtocolConfig): number[][] {
	return [
		[0xb0 | cfg.redChannel, index, c.r],
		[0xb0 | cfg.greenChannel, index, c.g],
		[0xb0 | cfg.blueChannel, index, c.b],
	]
}

/** Layout helpers: EN16 is 4x4, element n = row n/4, column n%4 */
export function controlIdForIndex(index: number): string {
	return `${Math.floor(index / 4)}/${index % 4}`
}

export function indexForControlId(controlId: string): number | null {
	const m = /^(\d+)\/(\d+)$/.exec(controlId)
	if (!m) return null
	const row = Number(m[1])
	const col = Number(m[2])
	if (row > 3 || col > 3) return null
	return row * 4 + col
}
