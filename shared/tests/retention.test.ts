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
  for (let i = 1; i < ix.words.length; i++) {
    const a = ix.words[i - 1].e,
      b = ix.words[i].s
    if (b - a > 800)
      applyOp(st, { type: 'cut', author: 'user', label: 'p', p: { s: a + 200, e: b - 200 } } as any)
  }
  for (const w of ix.words.filter(w => w.filler))
    applyOp(st, { type: 'cut', author: 'user', label: 'f', p: { s: w.s, e: w.e } } as any)
  const tight = retention(ix, st)
  assert.ok(tight.end > raw.end, `${tight.end} > ${raw.end}`)
})

test('B-roll breaks up a stale stretch', () => {
  const st = fresh()
  const a = retention(ix, st)
  for (let t = 20000; t < ix.duration - 5000; t += 12000)
    applyOp(st, {
      type: 'addBroll',
      author: 'user',
      label: 'b',
      p: { id: 'b' + t, asset: 'mic', anchor: t, dur: 2500 },
    } as any)
  const b = retention(ix, st)
  assert.ok(b.end >= a.end, `${b.end} >= ${a.end}`)
  assert.ok(
    !b.dips.some(d => d.reason === 'stale') ||
      a.dips.filter(d => d.reason === 'stale').length >= b.dips.filter(d => d.reason === 'stale').length,
  )
})

test('every dip has a reason and a fix to send', () => {
  for (const d of retention(ix, fresh()).dips) {
    assert.ok(d.b > d.a)
    assert.ok(d.why.length && d.fix.length)
  }
})

import { calibrate, parseRetention, realAt } from '../retention'
test('a YouTube Studio retention export is read, whatever its units', () => {
  const pct = parseRetention(
    'Video position (%),Absolute audience retention (%),Relative audience retention (%)\n0,100,0.5\n50,60,0.5\n100,40,0.5',
  )
  assert.ok(!('error' in pct))
  if ('error' in pct) return
  assert.deepEqual(
    pct.points.map(p => [p.f, p.pct]),
    [
      [0, 100],
      [0.5, 60],
      [1, 40],
    ],
  )
  const ratio = parseRetention('position\tretention\n0\t1.05\n0.5\t0.6\n1\t0.3')
  assert.ok(!('error' in ratio) && ratio.points[2].pct === 30 && ratio.points[1].f === 0.5)
  const secs = parseRetention('0:00,100\n0:30,70\n1:00,50')
  assert.ok(!('error' in secs) && secs.points[1].f === 0.5 && realAt(secs, 0.75) === 60)
  assert.ok('error' in parseRetention('hello\nworld'))
})
test('calibrating finds a faster factor when real viewers leave faster than the model', () => {
  const st = fresh()
  const m = retention(ix, st, 2.2)
  const dur = m.points[m.points.length - 1].t
  const real = { points: m.points.map(p => ({ f: p.t / dur, pct: p.pct })), source: 'test' }
  const fit = calibrate(ix, st, real)
  assert.ok(Math.abs(fit.k - 2.2) <= 0.1, `k ${fit.k}`)
  assert.ok(fit.after < fit.before)
})
