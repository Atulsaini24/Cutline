import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { similarTo } from '../similar'

const ix = buildIndex(buildSampleRaw())
const all = [{ s: 0, e: ix.duration }]
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

test('cutting a word finds every other time it is said', () => {
  const counts = new Map<string, number[]>()
  ix.words.forEach((w, i) => {
    const k = norm(w.text)
    if (k.length > 3) counts.set(k, [...(counts.get(k) ?? []), i])
  })
  const [word, idx] = [...counts].sort((a, b) => b[1].length - a[1].length)[0]
  const w = ix.words[idx[0]]
  const r = similarTo({ s: w.s, e: w.e }, ix, all)
  assert.equal(r?.kind, 'phrase')
  assert.equal(r!.ranges.length, idx.length - 1, `“${word}” is said ${idx.length} times`)
  // ranges never overlap the neighbouring words
  for (const x of r!.ranges)
    assert.ok(ix.words.every(o => norm(o.text) === word || o.e <= x.s + 1 || o.s >= x.e - 1))
})

test('shortening a pause finds the other long pauses', () => {
  const gaps = ix.words
    .slice(1)
    .map((w, k) => ({ a: ix.words[k].e, b: w.s }))
    .filter(g => g.b - g.a > 900)
    .sort((x, y) => y.b - y.a - (x.b - x.a))
  assert.ok(gaps.length >= 2)
  const g = gaps[0]
  const left = 400
  const r = similarTo({ s: g.a + left / 2, e: g.b - left / 2 }, ix, all)
  assert.equal(r?.kind, 'pause')
  for (const x of r!.ranges) assert.ok(x.e - x.s >= 150)
})

test('cutting a false start finds the other false starts', () => {
  const retakes = ix.sentences.filter(s => s.tag === 'retake')
  assert.ok(retakes.length >= 2)
  const r = similarTo({ s: retakes[0].s, e: retakes[0].e }, ix, all)
  assert.equal(r?.kind, 'tag')
  assert.equal(r!.ranges.length, retakes.length - 1)
})
