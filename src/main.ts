import type {
	DetectionSurfaceInfo,
	OpenSurfaceResult,
	SomeCompanionInputField,
	SurfaceContext,
	SurfacePlugin,
	SurfaceRegisterProps,
	SurfaceSchemaLayoutDefinition,
} from '@companion-surface/base'
import { baseName, findGridPorts, loadMidi, type GridPortInfo } from './midi.js'
import { ENCODER_COUNT, controlIdForIndex } from './protocol.js'
import { log } from './log.js'
import { DEFAULT_CONFIG, En16Surface } from './surface.js'

/**
 * Which MIDI ports count as a Grid. Override with the env var
 * COMPANION_GRID_MIDI_MATCH (a case-insensitive regex) if your OS names the port differently.
 */
const PORT_MATCH = new RegExp(process.env.COMPANION_GRID_MIDI_MATCH || 'grid|intech', 'i')

function buildLayout(): SurfaceSchemaLayoutDefinition {
	const controls: SurfaceSchemaLayoutDefinition['controls'] = {}
	for (let i = 0; i < ENCODER_COUNT; i++) {
		controls[controlIdForIndex(i)] = { row: Math.floor(i / 4), column: i % 4 }
	}
	return {
		// No bitmap: each encoder only has an RGB LED, so ask Companion for the background colour
		stylePresets: { default: { colors: 'hex' } },
		controls,
	}
}

const CONFIG_FIELDS: SomeCompanionInputField[] = [
	{
		type: 'number',
		id: 'inputChannel',
		label: 'MIDI channel the EN16 sends on',
		default: DEFAULT_CONFIG.inputChannel,
		min: 1,
		max: 16,
	},
	{
		type: 'number',
		id: 'redChannel',
		label: 'LED red channel (green = +1, blue = +2)',
		default: DEFAULT_CONFIG.redChannel,
		min: 1,
		max: 14,
	},
	{
		type: 'number',
		id: 'gamma',
		label: 'LED gamma (1 = linear, 2.2 = perceptual)',
		default: DEFAULT_CONFIG.gamma,
		min: 0.2,
		max: 4,
		step: 0.1,
	},
	{
		type: 'checkbox',
		id: 'logMidi',
		label: 'Log MIDI traffic (for troubleshooting)',
		default: DEFAULT_CONFIG.logMidi,
	},
	{
		type: 'number',
		id: 'startupDelaySeconds',
		label: 'Wait after connect before sending LEDs (s), unless the EN16 sends first',
		default: DEFAULT_CONFIG.startupDelaySeconds,
		min: 0,
		max: 30,
	},
	{
		type: 'number',
		id: 'refreshSeconds',
		label: 'Re-send all LED colours every N seconds (0 = off)',
		default: DEFAULT_CONFIG.refreshSeconds,
		min: 0,
		max: 60,
	},
	{
		type: 'number',
		id: 'maxStepsPerTick',
		label: 'Max rotation steps per MIDI message',
		default: DEFAULT_CONFIG.maxStepsPerTick,
		min: 1,
		max: 63,
	},
] as SomeCompanionInputField[]

function slug(s: string): string {
	return s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
}

let lastScanSummary = ''

const plugin: SurfacePlugin<GridPortInfo> = {
	async init() {
		// Load the native MIDI library early only to log a clear error if it's broken.
		// Don't throw: the module should still load so Companion shows it.
		log.info('surface plugin loaded')
		await loadMidi()
			.then(() => log.info('native MIDI library loaded'))
			.catch(() => undefined)
	},

	async destroy() {
		// Surfaces are closed individually by the host
	},

	async scanForSurfaces(): Promise<DetectionSurfaceInfo<GridPortInfo>[]> {
		let ports: GridPortInfo[]
		try {
			const scan = await findGridPorts(PORT_MATCH)
			ports = scan.ports
			// Log the port list whenever it changes, so detection problems are visible
			const summary = `MIDI inputs: [${scan.inputs.join(', ')}] outputs: [${scan.outputs.join(', ')}] -> Grid ports matched (${PORT_MATCH}): ${
				ports.length ? ports.map((p) => `"${p.inputName}" / "${p.outputName}"`).join(', ') : 'NONE'
			}`
			if (summary !== lastScanSummary) {
				lastScanSummary = summary
				if (ports.length) log.info(summary)
				else log.warn(summary)
			}
		} catch (e: any) {
			log.error(`MIDI scan failed: ${e?.message ?? e}`)
			return []
		}
		return ports.map((p, i) => ({
			// MIDI gives us no serial number; the host adds a suffix on collisions
			surfaceId: `intech-en16-${slug(baseName(p.inputName)) || i}`,
			surfaceIdIsNotUnique: ports.length > 1,
			deviceHandle: p.inputName,
			description: 'Intech Studio Grid EN16',
			pluginInfo: p,
		}))
	},

	async openSurface(surfaceId: string, pluginInfo: GridPortInfo, context: SurfaceContext): Promise<OpenSurfaceResult> {
		log.info(`opening surface ${surfaceId} on MIDI in "${pluginInfo.inputName}" / out "${pluginInfo.outputName}"`)
		const surface = await En16Surface.create(surfaceId, pluginInfo, context)

		const registerProps: SurfaceRegisterProps = {
			brightness: true,
			surfaceLayout: buildLayout(),
			// Encoders 1-10 (top-left first) act as digits 0-9 on the lock screen
			pincodeMap: {
				type: 'single-page',
				pincode: null,
				0: controlIdForIndex(0),
				1: controlIdForIndex(1),
				2: controlIdForIndex(2),
				3: controlIdForIndex(3),
				4: controlIdForIndex(4),
				5: controlIdForIndex(5),
				6: controlIdForIndex(6),
				7: controlIdForIndex(7),
				8: controlIdForIndex(8),
				9: controlIdForIndex(9),
			},
			location: pluginInfo.inputName,
			configFields: CONFIG_FIELDS,
			// Lets the EN16 side (utility) button change page; enable it in the surface settings
			canChangePage: { label: 'EN16 side button' },
		}

		return { surface, registerProps }
	},
}

export default plugin
