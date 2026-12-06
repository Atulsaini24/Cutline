/* The live sound of the preview, matching what the export does.
   voice/program audio -> [dry | Studio sound chain] -> speakers
   music bed (looped)  -> ducking gain                 -> speakers
   Studio sound: rumble cut, less boxiness, more presence and air, gentle compression and make-up gain.
   The music dips whenever someone is speaking. The transcript says exactly when, so it dips on time
   rather than after the fact. Nothing is created until the first play, because browsers only allow
   audio to start after a click. */
const base = (((import.meta as any).env?.BASE_URL as string) ?? '/') + 'media/'
export const musicSrc = (id: string) => `${base}music-${id}.m4a`

let ctx: AudioContext | null = null
let input: GainNode, dry: GainNode, wet: GainNode, musicGain: GainNode
const routed = new WeakSet<HTMLMediaElement>()
let music: HTMLAudioElement | null = null,
  musicId: string | null = null
let studioOn = false

function build(c: AudioContext) {
  input = c.createGain()
  dry = c.createGain()
  wet = c.createGain()
  wet.gain.value = 0
  const hp = c.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 80
  const mud = c.createBiquadFilter()
  mud.type = 'peaking'
  mud.frequency.value = 250
  mud.Q.value = 1
  mud.gain.value = -2.5
  const presence = c.createBiquadFilter()
  presence.type = 'peaking'
  presence.frequency.value = 3500
  presence.Q.value = 1.2
  presence.gain.value = 3
  const air = c.createBiquadFilter()
  air.type = 'highshelf'
  air.frequency.value = 10000
  air.gain.value = 2
  const comp = c.createDynamicsCompressor()
  comp.threshold.value = -24
  comp.ratio.value = 3
  comp.attack.value = 0.005
  comp.release.value = 0.15
  comp.knee.value = 6
  const makeup = c.createGain()
  makeup.gain.value = 1.45
  input.connect(dry).connect(c.destination)
  input
    .connect(hp)
    .connect(mud)
    .connect(presence)
    .connect(air)
    .connect(comp)
    .connect(makeup)
    .connect(wet)
    .connect(c.destination)
  musicGain = c.createGain()
  musicGain.gain.value = 0
  musicGain.connect(c.destination)
}

/** Start the engine (call from a click or keypress) and send a media element's sound through it. */
export function route(el: HTMLMediaElement) {
  if (!ctx) {
    try {
      ctx = new AudioContext()
      build(ctx)
    } catch {
      return
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  if (routed.has(el)) return
  try {
    ctx.createMediaElementSource(el).connect(input)
    routed.add(el)
  } catch {
    /* already routed elsewhere */
  }
}
export const audioReady = () => !!ctx

export function setStudio(on: boolean) {
  if (!ctx || on === studioOn) {
    studioOn = on
    return
  }
  studioOn = on
  const t = ctx.currentTime
  dry.gain.setTargetAtTime(on ? 0 : 1, t, 0.04)
  wet.gain.setTargetAtTime(on ? 1 : 0, t, 0.04)
}

/** Keep the music bed in step with the timeline: t in timeline ms, speaking from the transcript. */
export function syncMusic(
  id: string | null,
  t: number,
  playing: boolean,
  speaking: boolean,
  vol: number,
  rate: number,
) {
  if (!ctx) return
  if (id !== musicId) {
    music?.pause()
    music = null
    musicId = id
    if (id) {
      music = new Audio()
      music.crossOrigin = 'anonymous'
      music.loop = true
      music.preload = 'auto'
      music.src = musicSrc(id)
      ctx.createMediaElementSource(music).connect(musicGain)
    }
  }
  if (!music) {
    musicGain.gain.setTargetAtTime(0, ctx.currentTime, 0.1)
    return
  }
  const want = music.duration ? (t / 1000) % music.duration : 0
  if (playing) {
    music.playbackRate = rate
    if (music.paused) {
      if (Math.abs(music.currentTime - want) > 0.05) music.currentTime = want
      music.play().catch(() => {})
    } else if (Math.abs(music.currentTime - want) > 0.4) music.currentTime = want
  } else if (!music.paused) music.pause()
  // about 12 dB down under speech, quick to dip and slow to come back, like the export's sidechain
  const level = 0.5 * vol * (speaking ? 0.25 : 1)
  musicGain.gain.setTargetAtTime(playing ? level : 0, ctx.currentTime, speaking ? 0.06 : 0.4)
}

/** Play a few seconds of a music bed on its own, for choosing one. */
let previewEl: HTMLAudioElement | null = null
export function previewMusic(id: string | null) {
  previewEl?.pause()
  previewEl = null
  if (!id) return
  previewEl = new Audio(musicSrc(id))
  previewEl.volume = 0.6
  previewEl.play().catch(() => {})
  const el = previewEl
  setTimeout(() => {
    if (previewEl === el) {
      el.pause()
      previewEl = null
    }
  }, 6000)
}

/** The extra audio track: each clip plays from its place on the timeline (t and at in timeline ms). */
const extras = new Map<string, HTMLAudioElement>()
export function syncExtras(
  clips: { id: string; url: string; at: number; dur: number; vol: number }[],
  t: number,
  playing: boolean,
  rate: number,
) {
  const want = new Set(clips.map(c => c.id))
  for (const [id, el] of extras)
    if (!want.has(id)) {
      el.pause()
      extras.delete(id)
    }
  for (const c of clips) {
    let el = extras.get(c.id)
    if (!el) {
      el = new Audio()
      el.preload = 'auto'
      el.src = c.url
      extras.set(c.id, el)
    }
    el.volume = Math.min(1, c.vol)
    const pos = (t - c.at) / 1000,
      inside = pos >= 0 && pos * 1000 < c.dur
    if (playing && inside) {
      el.playbackRate = rate
      if (el.paused) {
        if (Math.abs(el.currentTime - pos) > 0.05) el.currentTime = pos
        el.play().catch(() => {})
      } else if (Math.abs(el.currentTime - pos) > 0.35) el.currentTime = pos
    } else if (!el.paused) el.pause()
  }
}

/** Silence everything (leaving the editor). */
export function stopAll() {
  music?.pause()
  previewEl?.pause()
  previewEl = null
  extras.forEach(e => e.pause())
  extras.clear()
}
