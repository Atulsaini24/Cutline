import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { reviewEdit } from '../review'
import { applyOp, initState } from '../timeline'

const ix = buildIndex(buildSampleRaw())
const fresh = () => initState(ix.duration)
const cut = (st: any, s: number, e: number) =>
  applyOp(st, { type: 'cut', author: 'user', label: 'c', p: { s, e } } as any)
const kinds = (st: any) => reviewEdit(ix, st).map(i => i.kind)

test('a cut inside a word is caught and the fix trims to the word edge', () => {
  const st = fresh()
  const w = ix.words.find(x => x.e - x.s > 300)!
  const mid = Math.round((w.s + w.e) / 2)
  cut(st, mid, w.e + 2000)
  const found = reviewEdit(ix, st).filter(i => i.kind === 'midword')
  assert.ok(found.length, 'midword found')
  for (const i of found) for (const o of i.fix!.ops) applyOp(st, { ...o, id: 'x' } as any)
  assert.ok(!kinds(st).includes('midword'))
})

test('flash frames and B-roll over the opening are caught', () => {
  const st = fresh()
  cut(st, 10000, 20000)
  cut(st, 20300, 30000)
  applyOp(st, {
    type: 'addBroll',
    author: 'user',
    label: 'b',
    p: { id: 'b1', asset: 'mic', anchor: 500, dur: 2000 },
  } as any)
  const k = kinds(st)
  assert.ok(k.includes('sliver'))
  assert.ok(k.includes('broll'))
})

test('captions on the bottom collide with a lower third; a clean timeline has no issues', () => {
  const st = fresh()
  applyOp(st, {
    type: 'addText',
    author: 'user',
    label: 't',
    p: { id: 't1', kind: 'lower', text: 'Maya', at: 5000, dur: 3000 },
  } as any)
  assert.ok(kinds(st).includes('overlap'))
  const clean = fresh()
  assert.deepEqual(
    kinds(clean).filter(x => x !== 'silence'),
    [],
  )
})
