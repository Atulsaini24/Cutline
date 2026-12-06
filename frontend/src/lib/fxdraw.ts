/* Drawing the creative layer on the preview canvas: caption looks, text on screen, colour looks and
   transitions. The export builds the same things with ffmpeg and ASS subtitles (backend/src/jobs/render.ts). */
import {
  lookInfo,
  type CaptionLook,
  type CapFont,
  type Cue,
  type TextOverlay,
  type TransitionKind,
} from '../../../shared/fx'

export const FONT: Record<CapFont, (px: number) => string> = {
  sans: px => `600 ${px}px Geist, system-ui, sans-serif`,
  display: px => `800 ${px}px "Bricolage Grotesque", Geist, sans-serif`,
  serif: px => `400 ${px}px "Instrument Serif", Georgia, serif`,
  mono: px => `500 ${px}px "Geist Mono", ui-monospace, monospace`,
  impact: px => `400 ${px}px Anton, Impact, "Arial Black", sans-serif`,
}
const SIZE = { S: 0.8, M: 1, L: 1.28 }
const easeOut = (x: number) => 1 - (1 - x) ** 3
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
const clamp01 = (x: number) => Math.max(0, Math.min(1, x))

/** One caption cue at timeline time t. */
export function drawCue(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  cue: Cue,
  t: number,
  L: CaptionLook,
  vertical: boolean,
) {
  const unit = (H / 540) * (vertical ? 0.62 : 1)
  const base = (L.chunk ? 40 : L.font === 'serif' ? 30 : 25) * SIZE[L.size] * unit * (vertical ? 1.45 : 1)
  let j = -1
  for (let k = 0; k < cue.words.length; k++) if (cue.words[k].a <= t) j = k
  const words = L.anim === 'pop' ? cue.words.slice(0, Math.max(1, j + 1)) : cue.words
  let px = Math.round(base)
  c.font = FONT[L.font](px)
  const maxW = W * (vertical ? 0.86 : 0.82)
  // wrap into lines (chunked looks shrink to one line instead)
  const space = () => c.measureText(' ').width
  let widths = words.map(w => c.measureText(w.text).width)
  if (L.chunk) {
    const tot = widths.reduce((a, b) => a + b, 0) + space() * (words.length - 1)
    if (tot > maxW) {
      px = Math.floor((px * maxW) / tot)
      c.font = FONT[L.font](px)
      widths = words.map(w => c.measureText(w.text).width)
    }
  }
  const lines: number[][] = [[]]
  let lw = 0
  words.forEach((_, k) => {
    const add = (lines[lines.length - 1].length ? space() : 0) + widths[k]
    if (lw + add > maxW && lines[lines.length - 1].length) {
      lines.push([k])
      lw = widths[k]
    } else {
      lines[lines.length - 1].push(k)
      lw += add
    }
  })
  const lh = px * (L.font === 'impact' ? 1.12 : 1.28)
  const anchorY =
    L.pos === 'top' ? H * 0.13 + px : L.pos === 'middle' ? H * 0.56 : H * (vertical ? 0.74 : 0.885)
  let y = L.pos === 'top' ? anchorY : anchorY - (lines.length - 1) * lh
  c.textBaseline = 'alphabetic'
  c.textAlign = 'left'
  c.lineJoin = 'round'
  const outline = L.font === 'display' || L.font === 'impact'
  for (const ln of lines) {
    const sp = space()
    const tot = ln.reduce((a, k) => a + widths[k], 0) + sp * (ln.length - 1)
    let x = (W - tot) / 2
    if (L.box) {
      const pad = px * 0.42
      c.fillStyle = 'rgba(0,0,0,.74)'
      c.beginPath()
      c.roundRect(x - pad, y - px * 0.98, tot + pad * 2, px * 1.38, px * 0.22)
      c.fill()
    }
    for (const k of ln) {
      const w = words[k]
      const active = k === j && t < w.b + 120
      let fill = L.color
      if (L.anim === 'highlight' && active) fill = L.accent
      if (L.anim === 'karaoke') fill = k <= j ? L.accent : L.color
      if (L.anim === 'pop' && k === j) fill = L.accent
      const cx = x + widths[k] / 2
      c.save()
      let s = 1
      if (L.anim === 'highlight' && active) s = 1.08
      if (L.anim === 'pop' && k === j) s = 1 + 0.32 * (1 - easeOut(clamp01((t - w.a) / 140)))
      if (s !== 1) {
        c.translate(cx, y - px * 0.35)
        c.scale(s, s)
        c.translate(-cx, -(y - px * 0.35))
      }
      if (L.anim === 'glow') {
        c.shadowColor = L.accent
        c.shadowBlur = px * (active ? 0.9 : 0.55)
        c.fillStyle = fill
        c.fillText(w.text, x, y)
        c.fillText(w.text, x, y)
      } else if (outline && !L.box) {
        c.lineWidth = px * 0.2
        c.strokeStyle = '#000'
        c.strokeText(w.text, x, y)
        c.fillStyle = fill
        c.fillText(w.text, x, y)
      } else {
        if (!L.box) {
          c.shadowColor = 'rgba(0,0,0,.85)'
          c.shadowBlur = px * 0.32
        }
        c.fillStyle = fill
        c.fillText(w.text, x, y)
      }
      c.restore()
      x += widths[k] + sp
    }
    y += lh
  }
}

/** Titles, lower thirds and callouts. t and a are timeline ms. */
export function drawText(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  o: TextOverlay,
  a: number,
  t: number,
  still = false,
  accent = '#F7BE4A',
) {
  // paused, the text is shown settled so it can be checked; playing, it animates in and out
  const u = H / 540,
    life = still ? 1e6 : t - a,
    left = still ? 1e6 : a + o.dur - t
  const fin = easeOut(clamp01(life / 350)),
    fout = clamp01(left / 300),
    alpha = Math.min(fin, fout)
  if (alpha <= 0) return
  const col = o.color ?? accent
  c.save()
  c.globalAlpha = alpha
  c.textBaseline = 'alphabetic'
  if (o.kind === 'title') {
    const g = c.createLinearGradient(0, H * 0.3, 0, H * 0.7)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(0.5, 'rgba(0,0,0,.45)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    c.fillStyle = g
    c.fillRect(0, H * 0.3, W, H * 0.4)
    let px = 46 * u
    c.font = FONT.display(px)
    const tw = c.measureText(o.text).width
    if (tw > W * 0.86) {
      px *= (W * 0.86) / tw
      c.font = FONT.display(px)
    }
    c.textAlign = 'center'
    const sc = 0.92 + 0.08 * fin
    c.translate(W / 2, H / 2)
    c.scale(sc, sc)
    c.shadowColor = 'rgba(0,0,0,.6)'
    c.shadowBlur = 18 * u
    c.fillStyle = '#fff'
    c.fillText(o.text, 0, o.sub ? -4 * u : px * 0.35)
    c.shadowBlur = 0
    c.fillStyle = col
    c.fillRect(-30 * u * fin, (o.sub ? 8 : px * 0.35 + 12) * u, 60 * u * fin, 3 * u)
    if (o.sub) {
      c.font = FONT.sans(17 * u)
      c.fillStyle = 'rgba(255,255,255,.86)'
      c.fillText(o.sub, 0, 38 * u)
    }
  } else if (o.kind === 'lower') {
    const x0 = W * 0.055,
      y0 = H * 0.79,
      slide = (1 - fin) * -40 * u
    c.font = FONT.display(24 * u)
    const tw = c.measureText(o.text).width
    c.font = FONT.sans(14 * u)
    const sw = o.sub ? c.measureText(o.sub).width : 0
    const bw = Math.max(tw, sw) + 34 * u,
      bh = (o.sub ? 62 : 42) * u
    c.translate(slide, 0)
    c.fillStyle = 'rgba(8,10,12,.78)'
    c.beginPath()
    c.roundRect(x0, y0 - bh, bw * fin, bh, 6 * u)
    c.fill()
    c.fillStyle = col
    c.fillRect(x0, y0 - bh, 4 * u, bh)
    c.save()
    c.beginPath()
    c.rect(x0, y0 - bh, bw * fin, bh)
    c.clip()
    c.font = FONT.display(24 * u)
    c.fillStyle = '#fff'
    c.textAlign = 'left'
    c.fillText(o.text, x0 + 17 * u, y0 - bh + 31 * u)
    if (o.sub) {
      c.font = FONT.sans(14 * u)
      c.fillStyle = 'rgba(255,255,255,.75)'
      c.fillText(o.sub, x0 + 17 * u, y0 - bh + 51 * u)
    }
    c.restore()
  } else {
    const px = 19 * u
    c.font = FONT.sans(px)
    const tw = c.measureText(o.text).width
    const bw = tw + 36 * u,
      bh = 40 * u,
      x = (W - bw) / 2,
      y = H * 0.08
    const pop = 1 + 0.18 * (1 - easeOut(clamp01(life / 260)))
    c.translate(W / 2, y + bh / 2)
    c.scale(pop, pop)
    c.translate(-W / 2, -(y + bh / 2))
    c.fillStyle = col
    c.beginPath()
    c.roundRect(x, y, bw, bh, bh / 2)
    c.fill()
    c.fillStyle = '#0B0C0E'
    c.textAlign = 'center'
    c.fillText(o.text, W / 2, y + bh / 2 + px * 0.36)
  }
  c.restore()
}

/** Paint a frame through a colour look: call before drawing the picture, then finish after it. */
export function lookFilter(id: string | null | undefined) {
  return lookInfo(id)?.css ?? 'none'
}
export function finishLook(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  id: string | null | undefined,
  vertical: boolean,
) {
  const l = lookInfo(id)
  if (!l) return
  if (l.tint) {
    c.save()
    c.globalCompositeOperation = 'soft-light'
    c.fillStyle = l.tint
    c.fillRect(0, 0, W, H)
    c.restore()
  }
  if ('bars' in l && l.bars && !vertical) {
    const b = Math.round(H * 0.1)
    c.fillStyle = '#000'
    c.fillRect(0, 0, W, b)
    c.fillRect(0, H - b, W, b)
  }
}

let tmp: HTMLCanvasElement | null = null
/** Blend the outgoing frame (from) over the incoming frame already on the canvas, p from 0 to 1. */
export function drawTransition(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  from: HTMLCanvasElement,
  kind: TransitionKind,
  p: number,
) {
  const e = ease(clamp01(p))
  c.save()
  switch (kind) {
    case 'dissolve':
      c.globalAlpha = 1 - e
      c.drawImage(from, 0, 0, W, H)
      break
    case 'dip':
      if (p < 0.5) {
        c.drawImage(from, 0, 0, W, H)
        c.fillStyle = `rgba(0,0,0,${clamp01(p * 2)})`
        c.fillRect(0, 0, W, H)
      } else {
        c.fillStyle = `rgba(0,0,0,${clamp01((1 - p) * 2)})`
        c.fillRect(0, 0, W, H)
      }
      break
    case 'flash':
      c.globalAlpha = clamp01(1 - p * 2.2)
      c.drawImage(from, 0, 0, W, H)
      c.globalAlpha = clamp01(1 - p * 1.25) * 0.95
      c.fillStyle = '#fff'
      c.fillRect(0, 0, W, H)
      break
    case 'zoom': {
      const s = 1 + e * 0.7
      c.globalAlpha = 1 - e
      c.translate(W / 2, H / 2)
      c.scale(s, s)
      c.drawImage(from, -W / 2, -H / 2, W, H)
      break
    }
    case 'blur':
      c.filter = `blur(${Math.round(e * 18 * (W / 960))}px)`
      c.globalAlpha = 1 - e
      c.drawImage(from, 0, 0, W, H)
      break
    case 'wipe': {
      const x = W * e
      c.beginPath()
      c.rect(0, 0, W - x, H)
      c.clip()
      c.drawImage(from, 0, 0, W, H)
      c.restore()
      c.save()
      c.fillStyle = 'rgba(255,255,255,.85)'
      c.fillRect(W - x - 2, 0, 3, H)
      break
    }
    case 'slide': {
      tmp ??= document.createElement('canvas')
      if (tmp.width !== W || tmp.height !== H) {
        tmp.width = W
        tmp.height = H
      }
      const t = tmp.getContext('2d')!
      t.drawImage(c.canvas, 0, 0)
      c.fillStyle = '#000'
      c.fillRect(0, 0, W, H)
      c.drawImage(from, -W * e, 0, W, H)
      c.drawImage(tmp, W * (1 - e), 0, W, H)
      break
    }
  }
  c.restore()
}
