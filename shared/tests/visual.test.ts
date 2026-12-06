import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchFrames } from '../visual'

const F = [
  { t: 0, text: 'A woman wearing headphones looks away in a studio.' },
  { t: 4000, text: 'A close-up of an audio mixing console with buttons.' },
  { t: 8000, text: 'A close-up of an audio mixing console with sliders.' },
  { t: 12000, text: 'A vintage microphone in a studio.' },
  { t: 16000, text: 'The mixing console again, lit up.' },
]

test('frame search merges neighbouring hits into moments', () => {
  const hits = searchFrames(F, 'mixing console', 4000)
  assert.deepEqual(
    hits.map(h => [h.a, h.b]),
    [
      [4000, 12000],
      [16000, 20000],
    ],
  )
})

test('frame search ignores filler words and plurals, and needs every word for short queries', () => {
  assert.equal(searchFrames(F, 'show me the microphones', 4000).length, 1)
  assert.equal(searchFrames(F, 'laptop', 4000).length, 0)
  assert.equal(searchFrames(F, 'woman laptop', 4000).length, 0)
  assert.equal(searchFrames(F, 'woman looking away studio', 4000).length, 1)
})
