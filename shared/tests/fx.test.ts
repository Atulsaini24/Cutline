import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../analysis'
import { buildSampleRaw } from '../sample'
import { applyOp, initState, replay, validateOp, type NewOp, type OpRecord } from '../timeline'
import { captionCues, resolveLook, seamTransitions } from '../fx'
import { quickPlan } from '../quick'

const ix = buildIndex(buildSampleRaw())
let n = 0
const rec = (o: NewOp): OpRecord => ({ ...o, id: 'o' + ++n, version: n, at: 0 }) as OpRecord
const user = <T extends NewOp['type']>(type: T, p: any): NewOp =>
  ({ type, p, author: 'user', label: type }) as NewOp

test('fx: transitions land on real cuts; one cut can opt out of "all cuts"', () => {
  const st = initState(ix.duration)
  applyOp(st, rec(user('cut', { s: 10000, e: 12000 })))
  applyOp(st, rec(user('cut', { s: 30000, e: 31000 })))
  applyOp(st, rec(user('split', { at: 50000 })))
  applyOp(st, rec(user('setTransitionAll', { kind: 'dissolve' })))
  let seams = seamTransitions(st.v1, st.fx)
  assert.equal(seams.length, 2, 'the split stays seamless under "all cuts"')
  assert.deepEqual(
    seams.map(s => s.kind),
    ['dissolve', 'dissolve'],
  )
  assert.equal(seams[0].at, 10000)
  applyOp(st, rec(user('setTransition', { at: 31000, kind: null })))
  applyOp(st, rec(user('setTransition', { at: 50000, kind: 'flash' })))
  seams = seamTransitions(st.v1, st.fx)
  assert.deepEqual(
    seams.map(s => s.kind),
    ['dissolve', 'flash'],
  )
  assert.ok(validateOp(st, user('setTransitionAll', { kind: 'spin' })))
  assert.equal(validateOp(st, user('setTransitionAll', { kind: null })), null)
})

test('fx: caption looks, text and colour looks are validated and undoable', () => {
  const st = initState(ix.duration)
  assert.ok(validateOp(st, user('captionLook', { color: 'red' })), 'colour must be hex')
  assert.ok(validateOp(st, user('captionLook', { chunk: 40 })))
  assert.ok(validateOp(st, user('setLook', { look: 'sepia-ish' })))
  assert.ok(validateOp(st, user('addText', { id: 't1', kind: 'title', text: '', at: 0, dur: 2000 })))
  const log = [
    rec(user('captionStyle', { style: 'pop' })),
    rec(user('captionLook', { accent: '#FF5C93', pos: 'top' })),
    rec(user('setLook', { look: 'cinematic' })),
    rec(user('addText', { id: 't1', kind: 'lower', text: 'Maya Chen', sub: 'Host', at: 4000, dur: 3000 })),
    rec(user('updateText', { id: 't1', text: 'Maya' })),
  ]
  const { state } = replay(log, log.length, ix.duration)
  assert.equal(state.cap.style, 'pop')
  assert.equal(state.cap.look?.pos, 'top')
  assert.equal(state.fx.look, 'cinematic')
  assert.equal(state.texts[0].text, 'Maya')
  assert.equal(state.texts[0].sub, 'Host')
  const undone = replay(log, 3, ix.duration).state
  assert.equal(undone.texts.length, 0)
  assert.equal(undone.fx.look, 'cinematic')
  // choosing a preset again clears the custom changes
  const reset = replay([...log, rec(user('captionStyle', { style: 'neon' }))], 6, ix.duration).state
  assert.deepEqual(reset.cap.look, {})
})

test('fx: caption cues follow cuts, chunking and edits', () => {
  const st = initState(ix.duration)
  const pop = resolveLook('pop')
  const cues = captionCues(ix, st.v1, pop)
  assert.ok(cues.every(c => c.words.length <= 3 && c.words.every(w => w.text === w.text.toUpperCase())))
  for (let k = 1; k < cues.length; k++) assert.ok(cues[k].a >= cues[k - 1].b - 1, 'cues never overlap')
  const s = ix.sentences.find(x => x.w.length > 4)!
  const edited = captionCues(ix, st.v1, resolveLook('clean'), { [s.i]: 'Totally new words here' })
  assert.equal(
    edited
      .find(c => c.sent === s.i)!
      .words.map(w => w.text)
      .join(' '),
    'Totally new words here',
  )
  const hidden = captionCues(ix, st.v1, resolveLook('clean'), { [s.i]: '' })
  assert.ok(!hidden.some(c => c.sent === s.i), 'an empty edit hides the caption')
  // vertical Shorts never get full-sentence captions
  assert.ok(resolveLook('clean', {}, true).chunk > 0)
})

test('quick: style and sound requests are understood instantly; anything else goes to the AI', () => {
  const st = initState(ix.duration)
  assert.deepEqual(quickPlan('Add dissolve transitions between the cuts', st)?.extras, {
    transitions: { kind: 'dissolve' },
  })
  assert.deepEqual(quickPlan('use zoom transitions', st)?.extras, { transitions: { kind: 'zoom' } })
  assert.deepEqual(quickPlan('remove the transitions', st)?.extras, { transitions: { kind: null } })
  assert.deepEqual(quickPlan('make it cinematic', st)?.extras, { look: { look: 'cinematic' } })
  assert.deepEqual(quickPlan('black and white please', st)?.extras, { look: { look: 'mono' } })
  const cap = quickPlan('pop captions in yellow and at the top', st)!.extras
  assert.equal(cap.captions?.style, 'pop')
  assert.equal(cap.captionLook?.color, '#FFE14D')
  assert.equal(quickPlan('pop captions with a yellow highlight', st)?.extras.captionLook?.accent, '#FFE14D')
  assert.equal(cap.captionLook?.pos, 'top')
  assert.deepEqual(quickPlan('turn off captions', st)?.extras, { captions: { on: false } })
  assert.deepEqual(quickPlan('add chill lofi music and studio sound', st)?.extras, {
    audio: { music: 'lofi', studio: true },
  })
  const t = quickPlan('Add a title "Sleep, explained" at the start', st)!.extras.texts!
  assert.equal(t[0].kind, 'title')
  assert.equal(t[0].text, 'Sleep, explained')
  const lower = quickPlan('add a lower third for Maya as the host', st, { ix })!.extras.texts![0]
  assert.equal(lower.kind, 'lower')
  assert.match(lower.text, /Maya/)
  assert.equal(lower.sub, 'Host')
  for (const hard of [
    'remove the filler words and add dissolves',
    'where do they talk about the mic?',
    'make three Shorts',
    'add a title',
    'cut the boring part',
  ])
    assert.equal(quickPlan(hard, st), null, hard)
})

test('quick: "cut that" removes the sentence that was just playing', () => {
  const st = initState(ix.duration)
  const S = ix.sentences[6]
  const mid = quickPlan('cut that', st, { ix, playheadSrc: S.s + 1200 })!
  assert.equal(mid.cuts?.[0].s, S.s, 'a second into a line: that line')
  const early = quickPlan('Cut that', st, { ix, playheadSrc: S.s + 200 })!
  assert.equal(early.cuts?.[0].s, ix.sentences[5].s, 'just after a new line starts: the one before')
  assert.equal(quickPlan('cut that', st), null, 'needs to know where the playhead is')
})
