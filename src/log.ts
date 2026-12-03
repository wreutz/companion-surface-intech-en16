import { createModuleLogger, type ModuleLogger } from '@companion-surface/base'

/** Logger that ends up in the Companion log (plain console output is not shown there). */
let logger: ModuleLogger | undefined
function get(): ModuleLogger | undefined {
	if (!logger) {
		try {
			logger = createModuleLogger('intech-en16')
		} catch {
			logger = undefined
		}
	}
	return logger
}

export const log = {
	info: (msg: string): void => {
		const l = get()
		if (l) l.info(msg)
		else console.log(`[intech-en16] ${msg}`)
	},
	warn: (msg: string): void => {
		const l = get()
		if (l) l.warn(msg)
		else console.warn(`[intech-en16] ${msg}`)
	},
	error: (msg: string): void => {
		const l = get()
		if (l) l.error(msg)
		else console.error(`[intech-en16] ${msg}`)
	},
}

export function hex(msg: readonly number[]): string {
	return msg.map((b) => b.toString(16).padStart(2, '0')).join(' ')
}
