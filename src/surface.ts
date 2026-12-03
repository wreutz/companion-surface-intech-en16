import type { SurfaceContext, SurfaceDrawProps, SurfaceInstance, CardGenerator } from '@companion-surface/base'
import { GridMidiConnection, type GridPortInfo } from './midi.js'
import {
	BLACK,
	DEFAULT_PROTOCOL,
	ENCODER_COUNT,
	controlIdForIndex,
	decodeMessage,
	encodeColor,
	indexForControlId,
	parseColor,
	toMidiColor,
	type ProtocolConfig,
	type Rgb,
} from './protocol.js'
import { hex, log } from './log.js'

export interface En16Config {
	inputChannel: number // 1..16 (user facing)
	redChannel: number // 1..16, green = red+1, blue = red+2
	gamma: number
	maxStepsPerTick: number
	logMidi: boolean
	refreshSeconds: number
	startupDelaySeconds: number
}

export const DEFAULT_CONFIG: En16Config = {
	inputChannel: 1,
	redChannel: 14,
	gamma: 1,
	maxStepsPerTick: 8,
	logMidi: false,
	refreshSeconds: 0,
	startupDelaySeconds: 2,
}

const PRESENCE_POLL_MS = 2000
/**
 * MIDI arriving while the EN16 is still booting can freeze it. So after opening, nothing is
 * sent until the EN16 has sent something itself (its hello / any input) or the startup delay
 * has passed. Colours requested meanwhile are only remembered.
 */

export class En16Surface implements SurfaceInstance {
	readonly productName = 'Intech Studio Grid EN16'

	readonly #context: SurfaceContext
	#conn!: GridMidiConnection
	#protocol: ProtocolConfig = { ...DEFAULT_PROTOCOL }
	#gamma = DEFAULT_CONFIG.gamma
	#maxSteps = DEFAULT_CONFIG.maxStepsPerTick
	#brightness = 100
	#logMidi = DEFAULT_CONFIG.logMidi
	#ready = false
	#pollTimer: NodeJS.Timeout | undefined
	#startupTimer: NodeJS.Timeout | undefined
	#startupDelaySeconds = DEFAULT_CONFIG.startupDelaySeconds
	/** True once the EN16 is known (or assumed) to be running its Lua */
	#alive = false
	#refreshTimer: NodeJS.Timeout | undefined
	#refreshSeconds = DEFAULT_CONFIG.refreshSeconds

	/** Colour Companion wants on each LED (0..255, before brightness) */
	readonly #wanted: Rgb[] = Array.from({ length: ENCODER_COUNT }, () => BLACK)
	/** Last MIDI values sent per LED, to skip duplicate sends */
	readonly #sent: (Rgb | null)[] = Array.from({ length: ENCODER_COUNT }, () => null)

	private constructor(
		readonly surfaceId: string,
		context: SurfaceContext,
	) {
		this.#context = context
	}

	static async create(surfaceId: string, ports: GridPortInfo, context: SurfaceContext): Promise<En16Surface> {
		const surface = new En16Surface(surfaceId, context)
		surface.#conn = await GridMidiConnection.create(ports, (msg) => surface.#onMidi(msg))
		return surface
	}

	async init(): Promise<void> {
		this.#conn.open()
		log.info(`${this.surfaceId}: MIDI ports opened, waiting for Companion`)
		let misses = 0
		this.#pollTimer = setInterval(() => {
			if (this.#conn.stillPresent()) {
				misses = 0
				return
			}
			misses++
			log.warn(`${this.surfaceId}: MIDI port "${this.#conn.ports.inputName}" not listed (${misses}/2)`)
			if (misses >= 2) {
				if (this.#pollTimer) clearInterval(this.#pollTimer)
				this.#pollTimer = undefined
				this.#context.disconnect(new Error('Grid MIDI port disappeared'))
			}
		}, PRESENCE_POLL_MS)
	}

	async close(): Promise<void> {
		if (this.#startupTimer) clearTimeout(this.#startupTimer)
		this.#startupTimer = undefined
		if (this.#refreshTimer) clearInterval(this.#refreshTimer)
		this.#refreshTimer = undefined
		if (this.#pollTimer) clearInterval(this.#pollTimer)
		this.#pollTimer = undefined
		try {
			this.#sendAll(true, true)
		} catch {
			// device may already be gone
		}
		this.#conn.close()
	}

	async updateConfig(config: Record<string, any>): Promise<void> {
		const ch = (v: unknown, def: number) => {
			const n = Math.round(Number(v))
			return Number.isFinite(n) && n >= 1 && n <= 16 ? n : def
		}
		const input = ch(config.inputChannel, DEFAULT_CONFIG.inputChannel)
		const red = Math.min(ch(config.redChannel, DEFAULT_CONFIG.redChannel), 14)
		this.#protocol = {
			inputChannel: input - 1,
			redChannel: red - 1,
			greenChannel: red,
			blueChannel: red + 1,
		}
		const gamma = Number(config.gamma)
		this.#gamma = Number.isFinite(gamma) && gamma > 0 ? gamma : DEFAULT_CONFIG.gamma
		const steps = Math.round(Number(config.maxStepsPerTick))
		this.#maxSteps = Number.isFinite(steps) && steps >= 1 ? steps : DEFAULT_CONFIG.maxStepsPerTick
		this.#logMidi = config.logMidi === undefined ? DEFAULT_CONFIG.logMidi : !!config.logMidi
		const refresh = Number(config.refreshSeconds)
		this.#refreshSeconds = Number.isFinite(refresh) && refresh >= 0 ? refresh : DEFAULT_CONFIG.refreshSeconds
		const delay = Number(config.startupDelaySeconds)
		this.#startupDelaySeconds = Number.isFinite(delay) && delay >= 0 ? delay : DEFAULT_CONFIG.startupDelaySeconds
		if (this.#ready) this.#startRefresh()
		log.info(
			`${this.surfaceId}: config input ch ${input}, LED ch ${red}/${red + 1}/${red + 2}, gamma ${this.#gamma}, log MIDI ${this.#logMidi}`,
		)
		this.#sendAll(true)
	}

	async ready(): Promise<void> {
		this.#ready = true
		this.#startRefresh()
		if (this.#alive) {
			this.#sendAll(true)
			return
		}
		if (this.#startupDelaySeconds <= 0) {
			this.#markAlive('no startup delay configured')
			return
		}
		log.info(
			`${this.surfaceId}: ready, waiting for the EN16 (or ${this.#startupDelaySeconds} s) before sending LED colours`,
		)
		this.#startupTimer = setTimeout(() => {
			this.#startupTimer = undefined
			this.#markAlive(`${this.#startupDelaySeconds} s startup delay passed`)
		}, this.#startupDelaySeconds * 1000)
	}

	#markAlive(reason: string): void {
		if (this.#alive) return
		this.#alive = true
		if (this.#startupTimer) clearTimeout(this.#startupTimer)
		this.#startupTimer = undefined
		log.info(`${this.surfaceId}: EN16 ready (${reason}), sending all LED colours`)
		if (this.#ready) this.#sendAll(true)
	}

	async setBrightness(percent: number): Promise<void> {
		this.#brightness = percent
		this.#sendAll(false)
	}

	async blank(): Promise<void> {
		for (let i = 0; i < ENCODER_COUNT; i++) this.#wanted[i] = BLACK
		this.#sendAll(true)
	}

	async draw(_signal: AbortSignal, drawProps: SurfaceDrawProps): Promise<void> {
		const index = indexForControlId(drawProps.controlId)
		if (index === null) {
			if (this.#logMidi) log.warn(`${this.surfaceId}: draw for unknown control ${drawProps.controlId}`)
			return
		}
		this.#wanted[index] = parseColor(drawProps.color)
		this.#sendLed(index, false)
	}

	async showStatus(_signal: AbortSignal, _cards: CardGenerator, _statusMessage: string): Promise<void> {
		// No display: show a dim blue "waiting" pattern instead of a status card
		for (let i = 0; i < ENCODER_COUNT; i++) this.#wanted[i] = i % 5 === 0 ? { r: 0, g: 0, b: 90 } : BLACK
		this.#sendAll(true)
	}

	showLockedStatus(locked: boolean, characterCount: number): void {
		if (!locked) return
		// Light one LED per entered pincode digit (amber), rest dim
		for (let i = 0; i < ENCODER_COUNT; i++) {
			this.#wanted[i] = i < characterCount ? { r: 255, g: 140, b: 0 } : { r: 20, g: 20, b: 20 }
		}
		this.#sendAll(true)
	}

	// ---- internals ----

	#gotAnyMidi = false

	#onMidi(msg: number[]): void {
		const wasAlive = this.#alive
		if (!this.#gotAnyMidi) {
			this.#gotAnyMidi = true
			log.info(`${this.surfaceId}: first MIDI message received from the EN16 (${hex(msg)})`)
			// The EN16 is running its Lua now: safe to send (does a full refresh if not done yet)
			this.#markAlive('it sent MIDI')
		}
		const ev = decodeMessage(msg, this.#protocol)
		if (this.#logMidi) {
			if (ev) log.info(`${this.surfaceId}: MIDI in ${hex(msg)} -> ${JSON.stringify(ev)}`)
			else
				log.info(
					`${this.surfaceId}: MIDI in ${hex(msg)} ignored (channel ${(msg[0] & 0x0f) + 1}, expected ${this.#protocol.inputChannel + 1})`,
				)
		}
		if (!ev) return
		switch (ev.type) {
			case 'rotate':
				this.#rotate(controlIdForIndex(ev.index), ev.delta)
				break
			case 'down':
				this.#context.keyDownById(controlIdForIndex(ev.index))
				break
			case 'up':
				this.#context.keyUpById(controlIdForIndex(ev.index))
				break
			case 'page':
				// Ignored by Companion unless page changing is enabled in the surface settings
				this.#context.changePage(ev.forward)
				break
			case 'hello':
				// Grid rebooted or config reloaded: it lost our colours
				// (skip if this very message just unlocked sending: that already did a full refresh)
				if (wasAlive) this.#sendAll(true)
				else this.#markAlive('hello received')
				break
		}
	}

	#rotate(controlId: string, delta: number): void {
		const steps = Math.max(-this.#maxSteps, Math.min(this.#maxSteps, delta))
		// Newer @companion-surface/base (>=1.4) has rotateById(id, delta); fall back otherwise
		const ctx = this.#context as SurfaceContext & { rotateById?: (id: string, delta: number) => void }
		if (typeof ctx.rotateById === 'function') {
			ctx.rotateById(controlId, steps)
			return
		}
		const n = Math.abs(steps)
		for (let i = 0; i < n; i++) {
			if (steps > 0) this.#context.rotateRightById(controlId)
			else this.#context.rotateLeftById(controlId)
		}
	}

	/** Periodic quiet full refresh: restores LEDs whenever the EN16 lost them (boot, glitches) */
	#startRefresh(): void {
		if (this.#refreshTimer) clearInterval(this.#refreshTimer)
		this.#refreshTimer = undefined
		if (this.#refreshSeconds > 0) {
			this.#refreshTimer = setInterval(() => {
				if (this.#ready && this.#alive) this.#sendAll(true, false, true)
			}, this.#refreshSeconds * 1000)
		}
	}

	#sendAll(force: boolean, black = false, quiet = false): void {
		if (!quiet && this.#alive && this.#logMidi && (this.#ready || force)) {
			log.info(`${this.surfaceId}: sending all 16 LEDs${black ? ' (black)' : ''}`)
		}
		for (let i = 0; i < ENCODER_COUNT; i++) {
			if (black) this.#wanted[i] = BLACK
			this.#sendLed(i, force, true)
		}
	}

	#sendLed(index: number, force: boolean, quiet = false): void {
		if (!this.#alive) return // EN16 may still be booting: only remember the colour
		if (!this.#ready && !force) return
		const midiColor = toMidiColor(this.#wanted[index], this.#brightness, this.#gamma)
		const prev = this.#sent[index]
		if (!force && prev && prev.r === midiColor.r && prev.g === midiColor.g && prev.b === midiColor.b) return
		if (this.#logMidi && !quiet) {
			log.info(
				`${this.surfaceId}: LED ${index} (${controlIdForIndex(index)}) -> rgb ${midiColor.r},${midiColor.g},${midiColor.b} (0-127)`,
			)
		}
		for (const m of encodeColor(index, midiColor, this.#protocol)) this.#conn.send(m)
		this.#sent[index] = midiColor
	}
}
