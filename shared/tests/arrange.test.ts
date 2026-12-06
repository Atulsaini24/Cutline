import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyOp,
  initState,
  replay,
  seqDur,
  srcToTl,
  tlToSrc,
  keptIn,
  validateOp,
  type NewOp,
  type OpRecord,
} from '../timeline'

let n = 0
const rec = (o: any): OpRecord => ({
  author: 'user',
  runId: null,
  label: 'x',
  id: 'o' + ++n,
  version: n,
  at: 0,
  ...o,
})
const three = () => {
  const st = initState(30000)
  applyOp(st, rec({ type: 'cut', p: { s: 9000, e: 10000 } }))
  applyOp(st, rec({ type: 'cut', p: { s: 19000, e: 20000 } }))
  return st
}

test('moving a clip changes the play order and nothing else', () => {
  const st = three()
  assert.deepEqual(
    st.v1.map(x => x.s),
    [0, 10000, 20000],
  )
  const op = {
    type: 'moveClip',
    author: 'user',
    runId: null,
    label: 'm',
    p: { s: 20000, e: 30000, before: 0 },
  } as NewOp
  assert.equal(validateOp(st, op), null)
  applyOp(st, rec(op))
  assert.deepEqual(
    st.v1.map(x => x.s),
    [20000, 0, 10000],
  )
  assert.equal(seqDur(st.v1), 28000)
  // time maps follow the new order
  assert.equal(srcToTl(st.v1, 20000), 0)
  assert.equal(srcToTl(st.v1, 0), 10000)
  assert.equal(tlToSrc(st.v1, 10500), 500)
  assert.ok(keptIn(st.v1, 25000) && !keptIn(st.v1, 9500))
})

test('a moved clip keeps its place when later cut or split', () => {
  const st = three()
  applyOp(st, rec({ type: 'moveClip', p: { s: 20000, e: 30000, before: 0 } }))
  applyOp(st, rec({ type: 'cut', p: { s: 24000, e: 25000 } }))
  assert.deepEqual(
    st.v1.map(x => [x.s, x.e]),
    [
      [20000, 24000],
      [25000, 30000],
      [0, 9000],
      [10000, 19000],
    ],
  )
  applyOp(st, rec({ type: 'split', p: { at: 5000 } }))
  assert.deepEqual(
    st.v1.map(x => x.s),
    [20000, 25000, 0, 5000, 10000],
  )
  // a restore puts the cut piece back in its own order
  applyOp(st, rec({ type: 'restore', p: { s: 24000, e: 25000 } }))
  assert.equal(seqDur(st.v1), 28000)
})

test('speed changes how long a clip lasts and where later moments land', () => {
  const st = three()
  assert.ok(
    validateOp(st, {
      type: 'setSpeed',
      author: 'user',
      runId: null,
      label: 's',
      p: { s: 0, e: 9000, speed: 3 },
    } as NewOp),
  )
  applyOp(st, rec({ type: 'setSpeed', p: { s: 0, e: 9000, speed: 2 } }))
  assert.equal(seqDur(st.v1), 4500 + 9000 + 10000)
  assert.equal(srcToTl(st.v1, 4000), 2000)
  assert.equal(srcToTl(st.v1, 10000), 4500)
  assert.equal(tlToSrc(st.v1, 2000), 4000)
  // cutting inside a sped-up clip keeps the speed on both pieces
  applyOp(st, rec({ type: 'cut', p: { s: 3000, e: 4000 } }))
  assert.deepEqual(
    st.v1.slice(0, 2).map(x => x.speed),
    [2, 2],
  )
  applyOp(st, rec({ type: 'setSpeed', p: { s: 0, e: 3000, speed: 1 } }))
  assert.equal(st.v1[0].speed, undefined)
})

test('extra audio clips are added, moved, and validated', () => {
  const st = initState(30000)
  const add = {
    type: 'addAudio',
    author: 'user',
    runId: null,
    label: 'a',
    p: { id: 'ax1', asset: 'a_abcd1234', name: 'VO', anchor: 2000, dur: 5000, vol: 1 },
  } as NewOp
  assert.equal(validateOp(st, add), null)
  assert.ok(
    validateOp(st, { ...add, p: { ...add.p, asset: '../etc/passwd' } } as NewOp),
    'asset ids cannot be paths',
  )
  applyOp(st, rec(add))
  applyOp(st, rec({ type: 'updateAudio', p: { id: 'ax1', anchor: 4000, vol: 0.5 } }))
  assert.deepEqual(st.audioClips, [
    { id: 'ax1', asset: 'a_abcd1234', name: 'VO', anchor: 4000, dur: 5000, vol: 0.5 },
  ])
  // replay keeps it, and removing works
  const log = [rec(add), rec({ type: 'removeAudio', p: { id: 'ax1' } })]
  assert.equal(replay(log, 1, 30000).state.audioClips?.length, 1)
  assert.equal(replay(log, 2, 30000).state.audioClips?.length, 0)
})

import { arrangeOps } from '../arrange'
const run = (st: ReturnType<typeof initState>, ops: NewOp[]) => {
  for (const o of ops) {
    assert.equal(validateOp(st, o), null)
    applyOp(st, rec(o))
  }
}
test('a planned clip order becomes moves that land the clips in that order', () => {
  const st = three()
  const ops = arrangeOps(
    st,
    {
      order: [
        { s: 20000, e: 30000 },
        { s: 0, e: 9000 },
        { s: 10000, e: 19000 },
      ],
    },
    'r1',
  )
  run(st, ops)
  assert.deepEqual(
    st.v1.map(x => x.s),
    [20000, 0, 10000],
  )
  assert.ok(ops.every(o => o.runId === 'r1'))
})
test('a speed change inside a clip splits it first and only speeds up that stretch', () => {
  const st = three()
  run(st, arrangeOps(st, { speeds: [{ s: 3000, e: 6000, speed: 2 }] }, null))
  const sped = st.v1.filter(x => x.speed === 2)
  assert.deepEqual(
    sped.map(x => [x.s, x.e]),
    [[3000, 6000]],
  )
  assert.equal(seqDur(st.v1), 28000 - 1500)
})
test('order entries still match after cuts have trimmed the clips', () => {
  const st = three()
  applyOp(st, rec({ type: 'cut', p: { s: 0, e: 2000 } })) // the plan's cut lands first: clip 1 now starts at 2 s
  run(
    st,
    arrangeOps(
      st,
      {
        order: [
          { s: 10000, e: 19000 },
          { s: 0, e: 9000 },
        ],
      },
      null,
    ),
  )
  assert.deepEqual(
    st.v1.map(x => x.s),
    [10000, 2000, 20000],
  )
})
