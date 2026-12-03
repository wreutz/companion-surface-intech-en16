import type MidiModule from '@julusian/midi'
import { log } from './log.js'

type Midi = typeof MidiModule
type MidiInput = InstanceType<Midi['Input']>
type MidiOutput = InstanceType<Midi['Output']>

/** 1 LED (3 CC) every 4 ms: a full 16-LED refresh takes ~64 ms (gentle on the D51) */
const MSGS_PER_TICK = 3
const TICK_MS = 4

export interface GridPortInfo {
	/** Name of the MIDI input port, used as the stable device handle */
	inputName: string
	/** Name of the matching MIDI output port */
	outputName: string
}

/**
 * The MIDI library is a native addon. Load it lazily so that a missing/broken
 * binary doesn't kill the module process at import time: the plugin still loads
 * and the real error is written to the Companion log.
 */
let midiPromise: Promise<Midi> | undefined
export async function loadMidi(): Promise<Midi> {
	if (!midiPromise) {
		midiPromise = import('@julusian/midi')
			.then((m: any) => (m.default ?? m) as Midi)
			.catch((e) => {
				midiPromise = undefined
				log.error(`Failed to load native MIDI library @julusian/midi: ${e?.stack ?? e}`)
				throw e
			})
	}
	return midiPromise
}

/** Strip OS-specific suffixes so input and output names can be paired. */
export function baseName(name: string): string {
	return name
		.replace(/\s+\d+:\d+$/, '') // ALSA "client:port"
		.replace(/\s*\[\d+\]$/, '')
		.replace(/^\d+-\s*/, '') // Windows "2- Grid"
		.replace(/\s+(in|out|input|output)$/i, '')
		.trim()
		.toLowerCase()
}

/**
 * One long-lived, never-opened Input/Output pair used only to list ports.
 * Creating new RtMidi objects for every scan/poll registers a new CoreMIDI client
 * each time on macOS, which can disturb the port that is actually open.
 */
let enumerator: { input: MidiInput; output: MidiOutput } | undefined
function getEnumerator(midi: Midi): { input: MidiInput; output: MidiOutput } {
	if (!enumerator) enumerator = { input: new midi.Input(), output: new midi.Output() }
	return enumerator
}

export function listPorts(midi: Midi): { inputs: string[]; outputs: string[] } {
	const { input, output } = getEnumerator(midi)
	const inputs: string[] = []
	const outputs: string[] = []
	for (let i = 0; i < input.getPortCount(); i++) inputs.push(input.getPortName(i))
	for (let i = 0; i < output.getPortCount(); i++) outputs.push(output.getPortName(i))
	return { inputs, outputs }
}

export interface ScanResult {
	ports: GridPortInfo[]
	inputs: string[]
	outputs: string[]
}

/** Find every Grid input port that has a matching output port. */
export async function findGridPorts(match: RegExp): Promise<ScanResult> {
	const midi = await loadMidi()
	const { inputs, outputs } = listPorts(midi)
	const result: GridPortInfo[] = []
	const usedOutputs = new Set<number>()
	for (const inputName of inputs) {
		if (!match.test(inputName)) continue
		const base = baseName(inputName)
		const outIdx = outputs.findIndex((o, i) => !usedOutputs.has(i) && baseName(o) === base)
		if (outIdx === -1) continue
		usedOutputs.add(outIdx)
		result.push({ inputName, outputName: outputs[outIdx] })
	}
	return { ports: result, inputs, outputs }
}

export class GridMidiConnection {
	readonly #midi: Midi
	readonly #input: MidiInput
	readonly #output: MidiOutput
	#open = false

	private constructor(
		midi: Midi,
		readonly ports: GridPortInfo,
		onMessage: (msg: number[]) => void,
	) {
		this.#midi = midi
		this.#input = new midi.Input()
		this.#output = new midi.Output()
		this.#input.ignoreTypes(true, true, true) // ignore sysex, timing, active sensing
		this.#input.on('message', (_delta: number, msg: number[]) => onMessage(msg))
	}

	static async create(ports: GridPortInfo, onMessage: (msg: number[]) => void): Promise<GridMidiConnection> {
		return new GridMidiConnection(await loadMidi(), ports, onMessage)
	}

	open(): void {
		const inIdx = indexOfPort(this.#input, this.ports.inputName)
		const outIdx = indexOfPort(this.#output, this.ports.outputName)
		if (inIdx === -1 || outIdx === -1) throw new Error(`Grid MIDI port not found: ${this.ports.inputName}`)
		this.#input.openPort(inIdx)
		this.#output.openPort(outIdx)
		this.#open = true
	}

	/**
	 * Outgoing messages are paced: at most MSGS_PER_TICK every TICK_MS, so a full
	 * refresh (48 messages) doesn't flood the Grid's input/Lua processing.
	 */
	readonly #queue: number[][] = []
	#budget = MSGS_PER_TICK
	#tickTimer: NodeJS.Timeout | undefined

	send(msg: number[]): void {
		if (!this.#open) return
		if (this.#budget > 0 && this.#queue.length === 0) {
			this.#budget--
			this.#output.sendMessage(msg)
		} else {
			this.#queue.push(msg)
		}
		this.#armTick()
	}

	#armTick(): void {
		if (!this.#tickTimer) this.#tickTimer = setTimeout(() => this.#tick(), TICK_MS)
	}

	#tick(): void {
		this.#tickTimer = undefined
		this.#budget = MSGS_PER_TICK
		while (this.#budget > 0 && this.#queue.length) {
			this.#budget--
			const m = this.#queue.shift()!
			if (this.#open) this.#output.sendMessage(m)
		}
		// Keep ticking while there is a backlog or the budget was used this tick
		if (this.#queue.length || this.#budget < MSGS_PER_TICK) this.#armTick()
	}

	/** Messages still waiting to be sent */
	get pending(): number {
		return this.#queue.length
	}

	/** True while the input port is still listed by the OS */
	stillPresent(): boolean {
		return indexOfPort(getEnumerator(this.#midi).input, this.ports.inputName) !== -1
	}

	close(): void {
		if (this.#tickTimer) clearTimeout(this.#tickTimer)
		this.#tickTimer = undefined
		// Send what's left (e.g. the final "all LEDs off") before closing
		while (this.#open && this.#queue.length) this.#output.sendMessage(this.#queue.shift()!)
		this.#queue.length = 0
		this.#open = false
		this.#input.removeAllListeners('message')
		try {
			this.#input.closePort()
		} catch {
			// ignore
		}
		try {
			this.#output.closePort()
		} catch {
			// ignore
		}
	}
}

function indexOfPort(port: MidiInput | MidiOutput, name: string): number {
	for (let i = 0; i < port.getPortCount(); i++) if (port.getPortName(i) === name) return i
	return -1
}
