import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
	DEFAULT_PROTOCOL as P,
	controlIdForIndex,
	decodeMessage,
	encodeColor,
	indexForControlId,
	parseColor,
	toMidiColor,
} from '../src/protocol.js'

test('relative encoder decoding', () => {
	assert.deepEqual(decodeMessage([0xb0, 3, 65], P), { type: 'rotate', index: 3, delta: 1 })
	assert.deepEqual(decodeMessage([0xb0, 15, 60], P), { type: 'rotate', index: 15, delta: -4 })
	assert.equal(decodeMessage([0xb0, 3, 64], P), null)
	assert.equal(decodeMessage([0xb1, 3, 65], P), null, 'wrong channel ignored')
})

test('button decoding', () => {
	assert.deepEqual(decodeMessage([0x90, 7, 127], P), { type: 'down', index: 7 })
	assert.deepEqual(decodeMessage([0x90, 7, 0], P), { type: 'up', index: 7 })
	assert.deepEqual(decodeMessage([0x80, 7, 0], P), { type: 'up', index: 7 })
	assert.equal(decodeMessage([0x90, 16, 127], P), null)
})

test('page + hello', () => {
	assert.deepEqual(decodeMessage([0xb0, 100, 127], P), { type: 'page', forward: true })
	assert.deepEqual(decodeMessage([0xb0, 101, 127], P), { type: 'page', forward: false })
	assert.equal(decodeMessage([0xb0, 100, 0], P), null)
	assert.deepEqual(decodeMessage([0xb0, 126, 127], P), { type: 'hello' })
})

test('colour parsing and scaling', () => {
	assert.deepEqual(parseColor('#ff8000'), { r: 255, g: 128, b: 0 })
	assert.deepEqual(parseColor('rgb(10, 20, 30)'), { r: 10, g: 20, b: 30 })
	assert.deepEqual(parseColor(0x0000ff), { r: 0, g: 0, b: 255 })
	assert.deepEqual(parseColor(undefined), { r: 0, g: 0, b: 0 })
	assert.deepEqual(toMidiColor({ r: 255, g: 128, b: 0 }, 100, 1), { r: 127, g: 64, b: 0 })
	assert.deepEqual(toMidiColor({ r: 255, g: 255, b: 255 }, 50, 1), { r: 64, g: 64, b: 64 })
})

test('colour encoding sends blue last', () => {
	const msgs = encodeColor(5, { r: 1, g: 2, b: 3 }, P)
	assert.deepEqual(msgs, [
		[0xbd, 5, 1],
		[0xbe, 5, 2],
		[0xbf, 5, 3],
	])
})

test('control id mapping is 4x4 and round-trips', () => {
	assert.equal(controlIdForIndex(0), '0/0')
	assert.equal(controlIdForIndex(7), '1/3')
	assert.equal(controlIdForIndex(15), '3/3')
	for (let i = 0; i < 16; i++) assert.equal(indexForControlId(controlIdForIndex(i)), i)
	assert.equal(indexForControlId('4/0'), null)
})

test('factory layout CC/Note 32..47 maps to encoders 0..15', () => {
	assert.deepEqual(decodeMessage([0xb0, 32, 65], P), { type: 'rotate', index: 0, delta: 1 })
	assert.deepEqual(decodeMessage([0xb0, 47, 63], P), { type: 'rotate', index: 15, delta: -1 })
	assert.deepEqual(decodeMessage([0x90, 32, 127], P), { type: 'down', index: 0 })
	assert.deepEqual(decodeMessage([0x90, 47, 0], P), { type: 'up', index: 15 })
	assert.equal(decodeMessage([0xb0, 48, 65], P), null)
	assert.equal(decodeMessage([0xb0, 20, 65], P), null)
})
