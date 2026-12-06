// Render check for reorder, speed and the extra audio track.  npx tsx src/dev/check-arrange.ts
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { cluster, sleep } from './cluster'
const c = cluster(8795)
try {
  await c.web()
  c.worker('w')
  await sleep(1200)
  const p = await c.project(c.clip(30), 'Arrange')
  const vo = path.join(c.dir, 'vo.m4a')
  execFileSync(ffmpegPath as any, [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=660:d=5',
    '-c:a',
    'aac',
    vo,
  ])
  const res = await fetch(`http://localhost:8795/api/projects/${p.id}/audio?name=Voice%20over`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.token()}`, 'Content-Type': 'application/octet-stream' },
    body: fs.readFileSync(vo),
  })
  const a = (await res.json()) as any
  console.log('audio upload', res.status, a.asset, a.dur, 'ms')
  const head = (await c.call('GET', `/projects/${p.id}`)).head
  const op = (type: string, label: string, pp: any) => ({ type, author: 'user', runId: null, label, p: pp })
  const r1 = await c.call('POST', `/projects/${p.id}/ops`, {
    baseHead: head,
    ops: [
      op('cut', 'cut', { s: 9000, e: 10000 }),
      op('cut', 'cut', { s: 19000, e: 20000 }),
      op('moveClip', 'move last first', { s: 20000, e: 30000, before: 0 }),
      op('setSpeed', 'first clip 2x', { s: 0, e: 9000, speed: 2 }),
      op('addAudio', 'vo', {
        id: 'ax1',
        asset: a.asset,
        name: 'Voice over',
        anchor: 1000,
        dur: a.dur,
        vol: 1,
      }),
    ],
  })
  console.log('ops head', r1.head)
  const rid = await c.render(p.id)
  for (;;) {
    const r = (await c.renders()).find(x => x.id === rid)
    if (r.status === 'ready') {
      console.log('render', r.duration, 'ms (expected', 10000 + 4500 + 9000, ')', '|', r.note)
      if (Math.abs(r.duration - 23500) > 400) throw new Error('wrong length')
      if (!/extra audio/.test(r.note) || !/speed/.test(r.note)) throw new Error('note missing')
      break
    }
    if (r.status === 'failed') throw new Error(r.error)
    await sleep(300)
  }
  if (process.env.FRAMES_TO) {
    const f = path.join(c.dir, 'out.mp4')
    fs.writeFileSync(
      f,
      Buffer.from(
        await (await fetch(`http://localhost:8795/api/renders/${rid}/file?token=${c.token()}`)).arrayBuffer(),
      ),
    )
    for (const t of [0.5, 10.5, 13])
      execFileSync(ffmpegPath as any, [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        String(t),
        '-i',
        f,
        '-frames:v',
        '1',
        '-vf',
        'scale=480:-2',
        path.join(process.env.FRAMES_TO, `arrange-${t}.jpg`),
      ])
  }
  console.log('PASS')
} catch (e) {
  console.error('FAIL', e)
  process.exitCode = 1
} finally {
  c.stop()
}
