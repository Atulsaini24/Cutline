import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { retention } from '../retention'
import { applyOp, initState } from '../timeline'

const ix = buildIndex(buildSampleRaw())
const fresh = () => initState(ix.duration)

test('the curve starts at 100, never rises, and ends lower', () => {
  const r = retention(ix, fresh())
  assert.equal(r.points[0].pct, 100)
  for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i].pct <= r.points[i - 1].pct)
  assert.ok(r.end < 100 && r.end > 5, `end ${r.end}`)
  assert.ok(r.dips.length <= 4)
})

test('tightening the edit keeps more viewers to the end', () => {
  const raw = retention(ix, fresh())
  const st = fresh()
  // cut every pause over 0.8 s and every filler word
  for (let i = 1; i < ix.words.length; i++) { const a = ix.words[i - 1].e, b = ix.words[i].s; if (b - a > 800) applyOp(st, { type: 'cut', author: 'user', label: 'p', p: { s: a + 200, e: b - 200 } } as any) }
  for (const w of ix.words.filter(w => w.filler)) applyOp(st, { type: 'cut', author: 'user', label: 'f', p: { s: w.s, e: w.e } } as any)
  const tight = retention(ix, st)
  assert.ok(tight.end > raw.end, `${tight.end} > ${raw.end}`)
})

test('B-roll breaks up a stale stretch', () => {
  const st = fresh(); const a = retention(ix, st)
  for (let t = 20000; t < ix.duration - 5000; t += 12000) applyOp(st, { type: 'addBroll', author: 'user', label: 'b', p: { id: 'b' + t, asset: 'mic', anchor: t, dur: 2500 } } as any)
  const b = retention(ix, st)
  assert.ok(b.end >= a.end, `${b.end} >= ${a.end}`)
  assert.ok(!b.dips.some(d => d.reason === 'stale') || a.dips.filter(d => d.reason === 'stale').length >= b.dips.filter(d => d.reason === 'stale').length)
})

test('every dip has a reason and a fix to send', () => {
  for (const d of retention(ix, fresh()).dips) { assert.ok(d.b > d.a); assert.ok(d.why.length && d.fix.length) }
})
