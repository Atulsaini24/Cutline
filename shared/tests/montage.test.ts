import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanPlan,
  guessAspect,
  montageOps,
  pieceStarts,
  readPrompt,
  rulePlan,
  type MontageFile,
} from '../montage'
import { applyOp, initState, validateOp, type OpRecord } from '../timeline'

const vid = (id: string, dur: number, w = 1920, h = 1080, speech = 0.1): MontageFile => ({
  id,
  name: id + '.mp4',
  kind: 'video',
  dur,
  w,
  h,
  hasAudio: true,
  speech,
  desc: [],
  scenes: [2000, 5000],
})
const pic = (id: string, w = 4000, h = 3000): MontageFile => ({
  id,
  name: id + '.jpg',
  kind: 'photo',
  dur: 0,
  w,
  h,
  hasAudio: false,
  speech: 0,
  desc: [],
  scenes: [],
})
const files = [
  vid('m_v1', 20000),
  pic('m_p1'),
  vid('m_v2', 8000, 1920, 1080, 0.8),
  pic('m_p2', 1080, 1920),
  vid('m_v3', 60000),
]

test('the prompt sets length, format, mood, title and music', () => {
  const r = readPrompt('A 30 second upbeat vertical reel titled "Goa 2026", no music')
  assert.equal(r.target, 30000)
  assert.equal(r.aspect, '9:16')
  assert.ok(r.energetic)
  assert.equal(r.title, 'Goa 2026')
  assert.ok(r.noMusic)
})
test('the rules plan uses every file, keeps windows inside clips and hits the length', () => {
  const p = rulePlan(files, 'a 30 second video')
  assert.equal(p.pieces.length, 5)
  for (const x of p.pieces) {
    const f = files.find(y => y.id === x.file)!
    if (f.kind === 'video') assert.ok(x.s >= 0 && x.e <= f.dur && x.e > x.s)
  }
  const { total } = pieceStarts(p)
  assert.ok(Math.abs(total - 30000) < 3000, `total ${total}`)
  assert.ok(p.pieces.find(x => x.file === 'm_v2')!.audio, 'the clip with talking keeps its sound')
  assert.ok(!p.pieces.find(x => x.file === 'm_v1')!.audio)
})
test('an AI plan is checked: unknown files dropped, windows clamped, bad looks replaced', () => {
  const p = cleanPlan(
    {
      pieces: [
        { file: 'm_v1', s: -500, e: 999999 },
        { file: 'nope' },
        { file: 'm_p1', dur: 50, motion: 'spin' },
      ],
      transition: 'teleport',
      look: 'neon',
      aspect: '9:16',
      title: 'Hi',
    },
    files,
    'warm',
  )
  assert.equal(p.pieces.length, 2)
  assert.deepEqual([p.pieces[0].s, p.pieces[0].e], [0, 20000])
  assert.equal(p.pieces[1].e, 1000)
  assert.equal(p.pieces[1].motion, 'in')
  assert.equal(p.transition, 'dissolve')
  assert.equal(p.look, 'warm')
  assert.equal(p.aspect, '9:16')
  assert.equal(p.title, 'Hi')
})
test('mostly portrait files make a vertical video', () => {
  assert.equal(guessAspect([pic('a', 1080, 1920), pic('b', 1080, 1920), vid('c', 1000)]), '9:16')
  assert.equal(guessAspect(files), '16:9')
})
test('the plan becomes valid edits: one clip per piece, transitions at the joins, a title', () => {
  const p = rulePlan(files, 'calm memories titled "Summer"')
  const { starts, total } = pieceStarts(p)
  const st = initState(total)
  let n = 0
  for (const o of montageOps(p, 'run1', starts, total)) {
    assert.equal(validateOp(st, o), null, `${o.type} ${o.label}`)
    applyOp(st, { ...o, id: 'o' + ++n, version: n, at: 0 } as OpRecord)
  }
  assert.equal(st.v1.length, p.pieces.length)
  assert.equal(Object.keys(st.fx.trans).length, p.pieces.length - 1)
  assert.equal(st.texts[0].text, 'Summer')
  assert.equal(st.audio.music, 'ambient')
})
