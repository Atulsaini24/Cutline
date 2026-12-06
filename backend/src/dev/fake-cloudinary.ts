/* A stand-in for Cloudinary's upload, download and delete API, checking signatures like the real one. Used by
   src/tests/cloud.test.ts and src/dev/check-cloud.ts, so storage can be tested without an account. */
import http from 'node:http'
import crypto from 'node:crypto'
import path from 'node:path'

export async function fakeCloudinary(KEY = 'test-key', SECRET = 'test-secret', CLOUD = 'demo') {
  const store = new Map<string, { bytes: Buffer; format: string }>()
  const pieces = new Map<string, Buffer[]>()
  const stats = { uploads: 0, downloads: 0, deletes: 0 }
  const sign = (p: Record<string, string>) =>
    crypto
      .createHash('sha1')
      .update(
        Object.keys(p)
          .filter(k => p[k] !== '')
          .sort()
          .map(k => `${k}=${p[k]}`)
          .join('&') + SECRET,
      )
      .digest('hex')
  const base = `/v1_1/${CLOUD}`
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks)
    const url = new URL(req.url!, 'http://x')
    const reply = (status: number, j: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(j))
    }
    const route = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : ''
    let m = /^\/(video|image|raw)\/upload$/.exec(route)
    if (m && req.method === 'POST') {
      const form = await new Request('http://x', {
        method: 'POST',
        headers: req.headers as any,
        body,
      }).formData()
      const params: Record<string, string> = {}
      let file: File | null = null
      for (const [k, v] of form) {
        if (k === 'file') file = v as File
        else if (k !== 'api_key' && k !== 'signature') params[k] = String(v)
      }
      if (form.get('signature') !== sign(params) || form.get('api_key') !== KEY)
        return reply(401, { error: { message: 'Invalid Signature' } })
      if (params.type !== 'authenticated') return reply(400, { error: { message: 'expected authenticated' } })
      const bytes = Buffer.from(await file!.arrayBuffer())
      const format = m[1] === 'raw' ? '' : path.extname(file!.name).slice(1)
      const uid = req.headers['x-unique-upload-id'] as string | undefined
      let whole = bytes
      if (uid) {
        const [, a, b, total] = /bytes (\d+)-(\d+)\/(\d+)/
          .exec(String(req.headers['content-range']))!
          .map(Number)
        const got = [...(pieces.get(uid) ?? []), bytes]
        pieces.set(uid, got)
        if (b + 1 < total) return reply(200, { done: false, start: a })
        whole = Buffer.concat(got)
        pieces.delete(uid)
      }
      stats.uploads++
      store.set(`${m[1]}/${params.public_id}`, { bytes: whole, format })
      return reply(200, { public_id: params.public_id, format, bytes: whole.length, done: true })
    }
    m = /^\/(video|image|raw)\/download$/.exec(route)
    if (m && req.method === 'GET') {
      const params: Record<string, string> = {}
      for (const [k, v] of url.searchParams) if (k !== 'api_key' && k !== 'signature') params[k] = v
      if (url.searchParams.get('signature') !== sign(params))
        return reply(401, { error: { message: 'bad sig' } })
      if (Number(params.expires_at) < Date.now() / 1000) return reply(401, { error: { message: 'expired' } })
      const f = store.get(`${m[1]}/${params.public_id}`)
      if (!f) return reply(404, { error: { message: 'Resource not found' } })
      stats.downloads++
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end(f.bytes)
    }
    m = /^\/resources\/(video|image|raw)\/authenticated$/.exec(route)
    if (m && req.method === 'DELETE') {
      if (req.headers.authorization !== 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64'))
        return reply(401, { error: { message: 'bad auth' } })
      const ids = new URLSearchParams(body.toString()).getAll('public_ids[]')
      for (const x of ids) store.delete(`${m[1]}/${x}`)
      stats.deletes += ids.length
      return reply(200, { deleted: Object.fromEntries(ids.map(x => [x, 'deleted'])) })
    }
    reply(404, { error: { message: 'no route' } })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as any).port
  return {
    store,
    stats,
    close: () => server.close(),
    env: {
      CLOUDINARY_URL: `cloudinary://${KEY}:${SECRET}@${CLOUD}`,
      CLOUDINARY_API_BASE: `http://127.0.0.1:${port}/v1_1`,
    },
  }
}
