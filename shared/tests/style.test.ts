import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { matchStyle, measureEdit, type StyleProfile } from '../style'
import { applyOp, initState, type OpRecord } from '../timeline'

const ix = buildIndex(buildSampleRaw())
const fast: StyleProfile = {
  name: 'Fast ref',
  duration: 60000,
  cutsPerMin: 20,
  medianShot: 2500,
  silentShare: 0.05,
  pauseP90: 350,
  lufs: -14,
  seen: { captions: true, capPos: 'middle', capUpper: true, capHighlight: true, look: 'vivid', notes: '' },
}
const slow: StyleProfile = {
  ...fast,
  name: 'Slow ref',
  cutsPerMin: 3,
  medianShot: 20000,
  pauseP90: 1200,
  lufs: -23,
  seen: { captions: false, capPos: null, capUpper: false, capHighlight: false, look: 'natural', notes: '' },
}
let n = 0
const apply = (st: any, ops: any[]) => {
  for (const o of ops) applyOp(st, { ...o, id: 'x' + ++n, version: n, at: 0 } as OpRecord)
}

test('measuring the edit gives sane numbers', () => {
  const m = measureEdit(ix, initState(ix.duration))
  assert.ok(m.pauseP90 > 0 && m.silentShare > 0 && m.silentShare < 1)
})

test('a fast reference tightens pauses, styles captions, sets the look and sound, as one run', () => {
  const st = initState(ix.duration)
  const before = measureEdit(ix, st)
  const m = matchStyle(fast, ix, st, 'style1')
  assert.ok(m.ops.length > 3 && m.ops.every(o => o.runId === 'style1' && o.author === 'agent'))
  apply(st, m.ops)
  const after = measureEdit(ix, st)
  assert.ok(after.pauseP90 < before.pauseP90, `pauses ${after.pauseP90} < ${before.pauseP90}`)
  assert.equal(st.cap.style, 'pop')
  assert.equal(st.fx.look, 'vivid')
  assert.equal(st.audio.studio, true)
  // matching again finds nothing more to do for pauses, captions and look
  const again = matchStyle(fast, ix, st, 'style2')
  assert.ok(
    !again.ops.some(o => o.type === 'captionStyle' || o.type === 'setLook' || o.type === 'cut'),
    JSON.stringify(again.ops.map(o => o.type)),
  )
})

test('a slow reference keeps longer pauses and adds dissolves', () => {
  const st = initState(ix.duration)
  apply(st, [{ type: 'cut', author: 'user', label: 'c', p: { s: 5000, e: 6000 } }])
  const m = matchStyle(slow, ix, st, 's')
  const cuts = m.ops.filter(o => o.type === 'cut')
  const fastCuts = matchStyle(fast, ix, st, 'f').ops.filter(o => o.type === 'cut')
  assert.ok(cuts.length < fastCuts.length)
  assert.ok(m.ops.some(o => o.type === 'setTransitionAll' && (o as any).p.kind === 'dissolve'))
  assert.ok(!m.ops.some(o => o.type === 'setAudio'))
})
