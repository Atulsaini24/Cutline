import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { alignEnvelopes, autoCams, camAt, camBreaks, type Cams } from '../multicam'
import { applyOp, initState, validateOp, type OpRecord } from '../timeline'

// a loudness envelope with an irregular rhythm (100 values a second)
const env = (secs: number, seed: number) => {
  const x = new Float32Array(secs * 100)
  let s = seed
  for (let i = 0; i < x.length; i++) {
    if (i % 37 === 0) s = (s * 9301 + 49297) % 233280
    x[i] = (s / 233280 > 0.5 ? 1 : 0) + Math.sin(i / 7 + seed) * 0.1
  }
  return x
}

test('an angle is lined up by its sound to within 10 ms, and confidently', () => {
  const main = env(300, 1)
  const ang = main.slice(4210, 4210 + 9000).map((v, i) => v * 0.7 + Math.sin(i) * 0.05) // starts 42.1 s in, quieter, a little noise
  const r = alignEnvelopes(main, ang)
  assert.ok(Math.abs(r.offset - 42100) <= 10, `offset ${r.offset}`)
  assert.ok(r.conf >= 0.6, `conf ${r.conf}`)
})
test('an unrelated recording gets a low confidence', () => {
  const r = alignEnvelopes(env(300, 1), env(60, 77))
  assert.ok(r.conf < 0.35, `conf ${r.conf}`)
})
test('the camera on screen follows the switches, and falls back to main outside an angle’s footage', () => {
  const cams: Cams = {
    angles: [{ id: 'ang_aaaaa', name: 'B', offset: 5000, dur: 20000, conf: 1 }],
    cuts: [
      { at: 8000, cam: 'ang_aaaaa' },
      { at: 15000, cam: 'main' },
      { at: 18000, cam: 'ang_aaaaa' },
    ],
  }
  assert.equal(camAt(cams, 7000), null)
  assert.equal(camAt(cams, 9000)?.id, 'ang_aaaaa')
  assert.equal(camAt(cams, 16000), null)
  assert.equal(camAt(cams, 26000), null) // the angle stopped at 25 s
  assert.deepEqual(camBreaks(cams), [5000, 8000, 15000, 18000, 25000])
})
test('angle ops validate, apply, and removing an angle drops its switches', () => {
  const st = initState(60000)
  let n = 0
  const ap = (o: any) => {
    assert.equal(validateOp(st, o), null)
    applyOp(st, { ...o, id: 'o' + ++n, version: n, at: 0 } as OpRecord)
  }
  assert.ok(validateOp(st, { type: 'camCut', author: 'user', label: 'x', p: { at: 100, cam: 'main' } }))
  ap({
    type: 'addAngle',
    author: 'user',
    label: 'a',
    p: { angle: { id: 'ang_bbbbb', name: 'Wide', offset: 0, dur: 60000, conf: 0.9 } },
  })
  ap({ type: 'camCut', author: 'user', label: 'c', p: { at: 3000, cam: 'ang_bbbbb' } })
  ap({ type: 'camCut', author: 'user', label: 'c', p: { at: 9000, cam: 'main' } })
  assert.equal(st.cams!.cuts.length, 2)
  assert.ok(validateOp(st, { type: 'camCut', author: 'user', label: 'x', p: { at: 100, cam: 'ang_nope1' } }))
  ap({ type: 'updateAngle', author: 'user', label: 'n', p: { id: 'ang_bbbbb', offset: 33 } })
  assert.equal(st.cams!.angles[0].offset, 33)
  ap({ type: 'removeAngle', author: 'user', label: 'r', p: { id: 'ang_bbbbb' } })
  assert.equal(st.cams!.angles.length, 0)
  assert.equal(st.cams!.cuts.length, 0)
})
test('switching by speaker gives each speaker a camera and holds shots long enough', () => {
  const ix = buildIndex(buildSampleRaw())
  const cams: Cams = {
    angles: [
      { id: 'ang_ccccc', name: 'A', offset: 0, dur: ix.duration, conf: 1 },
      { id: 'ang_ddddd', name: 'B', offset: 0, dur: ix.duration, conf: 1 },
    ],
    cuts: [],
  }
  const cuts = autoCams(ix, cams)
  assert.ok(cuts.length >= 3, `${cuts.length} switches`)
  for (let i = 1; i < cuts.length; i++)
    assert.ok(cuts[i].at - cuts[i - 1].at >= 2500 - 1, 'shots last at least 2.5 s')
  for (let i = 1; i < cuts.length; i++) assert.notEqual(cuts[i].cam, cuts[i - 1].cam)
})
import { silent } from '../multicam'
test('a silent recording is recognised, so it is not "lined up" by noise', () => {
  assert.equal(silent(new Float32Array(3000).fill(-4)), true)
  assert.equal(silent(env(30, 3).map(v => v - 2)), false)
})
