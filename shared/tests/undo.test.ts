import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeUndo } from '../undo'
import { replay, type OpRecord } from '../timeline'

const D = 60000
let v = 0
const rec = (o: any): OpRecord => ({ id: 'o' + ++v, version: v, at: v, runId: null, author: 'user', ...o })
const log: OpRecord[] = [
  rec({ type: 'cut', label: 'Cut 0:05–0:07', p: { s: 5000, e: 7000 } }),
  rec({ type: 'cut', label: 'Earlier takes', author: 'agent', runId: 'run1', p: { s: 10000, e: 12000 } }),
  rec({ type: 'cut', label: 'Earlier takes', author: 'agent', runId: 'run1', p: { s: 20000, e: 21000 } }),
  rec({ type: 'setAudio', label: 'Music: Chill lo-fi', p: { music: 'lofi' } }),
  rec({ type: 'setTransitionAll', label: 'Transitions: Dissolve on every cut', p: { kind: 'dissolve' } }),
]
const apply = (ops: any[]) => {
  const l = [...log]
  ops.forEach(o => l.push(rec(o)))
  return replay(l, l.length, D).state
}

test('undo the music change but keep the cuts', () => {
  const r = describeUndo('undo the music change but keep the cuts', log, log.length)
  assert.ok(r && !('error' in r))
  assert.deepEqual(
    r.ops.map(o => o.type),
    ['revertOps'],
  )
  const st = apply(r.ops)
  assert.equal(st.audio?.music ?? null, null)
  assert.equal(st.fx?.transAll, 'dissolve')
  assert.equal(st.v1.length, 4) // all three cuts still in place
})

test('take off the transitions; undo all the cuts reverts the AI run and the manual cut', () => {
  const t = describeUndo('take off the transitions', log, log.length) as any
  assert.equal(apply(t.ops).fx?.transAll ?? null, null)
  const c = describeUndo('undo all the cuts', log, log.length) as any
  assert.deepEqual(c.ops.map((o: any) => o.type).sort(), ['revertOps', 'revertRun'])
  const st = apply(c.ops)
  assert.equal(st.v1.length, 1)
  assert.equal(st.audio?.music, 'lofi')
})

test('plain undo stays a normal undo; unknown changes are explained', () => {
  assert.equal(describeUndo('undo that', log, log.length), null)
  assert.equal(describeUndo('remove the ums', log, log.length), null)
  assert.ok('error' in (describeUndo('undo the confetti', log, log.length) as any))
})
