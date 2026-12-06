import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusFor, motionFocus } from '../reframe'

// a bright square that moves around in the right quarter of the frame
function frames(n: number, w: number, h: number, x0: number) {
  return Array.from({ length: n }, (_, f) => {
    const a = new Uint8Array(w * h)
    const x = x0 + (f % 2) * 4
    for (let y = 10; y < 26; y++) for (let k = x; k < x + 8; k++) a[y * w + k] = 220
    return a
  })
}

test('motion focus follows the action to the side', () => {
  const track = motionFocus(frames(12, 64, 36, 46), 64, 36)
  assert.equal(track.length, 12)
  assert.ok(track[track.length - 1] > 0.7, `expected right side, got ${track[track.length - 1]}`)
})

test('a still frame keeps the crop centred, and focusFor ignores small offsets', () => {
  const still = Array.from({ length: 6 }, () => new Uint8Array(64 * 36).fill(90))
  assert.deepEqual(motionFocus(still, 64, 36), [0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
  assert.equal(focusFor([0.52, 0.53, 0.54], 0, 1500), 0.5)
  assert.equal(focusFor([0.8, 0.8, 0.2, 0.8, 0.8], 0, 2000), 0.8)
  assert.equal(focusFor(undefined, 0, 1000), 0.5)
})
