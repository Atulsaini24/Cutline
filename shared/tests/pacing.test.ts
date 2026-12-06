import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { buildPlan, parseIntent } from '../planner'
import { applyOp, initState } from '../timeline'
import { pacing } from '../pacing'

test('pacing: cleaning up the demo episode raises the pace score and clears slow spots', () => {
  const ix = buildIndex(buildSampleRaw())
  const st = initState(ix.duration)
  const before = pacing(ix, st.v1)
  assert.ok(before.windows.length > 20, 'windows cover the episode')
  assert.ok(before.spots.length > 0, 'the raw recording has slow spots')
  assert.ok(
    before.spots.every(s => s.reasons.length > 0),
    'every slow spot says why',
  )
  const plan = buildPlan(
    ix,
    st,
    parseIntent('tighten the opening, remove retakes, fillers and long pauses'),
    {},
  )
  plan.items.forEach((it, i) =>
    applyOp(st, {
      type: 'cut',
      author: 'agent',
      label: 'x',
      p: { s: it.s, e: it.e },
      id: 'o' + i,
      version: i + 1,
      at: 0,
    }),
  )
  const after = pacing(ix, st.v1)
  console.log(
    `  pace ${before.score} -> ${after.score}, slow spots ${before.spots.length} -> ${after.spots.length}`,
  )
  assert.ok(after.score > before.score + 5, 'the score goes up after a cleanup')
  assert.ok(after.spots.length < before.spots.length, 'fewer slow spots after a cleanup')
})
