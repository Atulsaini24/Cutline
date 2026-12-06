/* Cloudinary storage (cloud.ts) against a stand-in Cloudinary that checks the signatures like the real one: files are
   copied up (big ones in pieces), not copied twice, fetched back as they were, and deleted only on purpose. */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fakeCloudinary } from '../dev/fake-cloudinary'

const fake = await fakeCloudinary()
const { store } = fake
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-cloud-'))
Object.assign(process.env, {
  STORAGE_DIR: tmp,
  DATABASE_URL: '',
  ...fake.env,
  CLOUDINARY_CHUNK_BYTES: String(64 * 1024),
})
const { initDb, db } = await import('../db')
const cloud = await import('../cloud')
const { dirs } = await import('../storage')
await initDb()
after(async () => {
  fake.close()
  await db.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const pid = 'p_cloudtest01'
const root = dirs.project(pid)
const write = (rel: string, bytes: Buffer | string) => {
  const f = path.join(root, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, bytes)
  return f
}
const big = crypto.randomBytes(1_500_000) // over 1 MB and many 64 KB pieces
const proxy = write('proxy.mp4', big)
const poster = write('poster.jpg', crypto.randomBytes(5000))
const state = write('montage/montage.json', '{"files":[]}')
write('renders/r_1/out.mp4', 'export')
write('original.mp4.part-abc', 'half an upload')

test('copies up new files, in pieces when big, and skips exports and scratch files', async () => {
  assert.equal(cloud.cloudOn, true)
  assert.equal(await cloud.pushProject(pid), 3)
  assert.equal(store.size, 3)
  assert.deepEqual(store.get(`video/cutline/projects/${pid}/proxy_mp4`)?.bytes, big)
  assert.ok(store.has(`image/cutline/projects/${pid}/poster_jpg`))
  assert.ok(store.has(`raw/cutline/projects/${pid}/montage/montage.json`))
})

test('an unchanged file is not copied again; a changed one is', async () => {
  const before = fake.stats.uploads
  assert.equal(await cloud.pushProject(pid), 0)
  fs.writeFileSync(state, '{"files":[1]}')
  assert.equal(await cloud.pushProject(pid), 1)
  assert.equal(fake.stats.uploads, before + 1)
})

test('a wiped disk gets its files back: small ones on open, big ones when used', async () => {
  fs.rmSync(root, { recursive: true, force: true })
  assert.equal(await cloud.pullProject(pid, { small: true }), 2)
  assert.equal(fs.readFileSync(state, 'utf8'), '{"files":[1]}')
  assert.ok(fs.existsSync(poster))
  assert.equal(fs.existsSync(proxy), false)
  assert.equal(await cloud.pullFile(proxy), true)
  assert.deepEqual(fs.readFileSync(proxy), big)
  // fetched files keep their time, so nothing is copied back up
  assert.equal(await cloud.pushProject(pid), 0)
  assert.equal(await cloud.pullFile(path.join(root, 'nothing.mp4')), false)
})

test('a job gets every missing file', async () => {
  fs.rmSync(root, { recursive: true, force: true })
  assert.equal(await cloud.pullProject(pid), 3)
  assert.deepEqual(fs.readFileSync(proxy), big)
})

test('exports are copied on their own; deleting is only on purpose', async () => {
  const out = path.join(dirs.renders(pid), 'r_2', 'final.mp4')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, 'the export')
  await cloud.pushFile(out, pid)
  assert.ok(store.has(`video/cutline/projects/${pid}/renders/r_2/final_mp4`))
  // a job doesn't fetch exports
  fs.rmSync(path.dirname(out), { recursive: true })
  assert.equal(await cloud.pullProject(pid), 0)
  assert.equal(await cloud.pullFile(out), true)

  await cloud.forget(path.dirname(out))
  assert.equal(store.has(`video/cutline/projects/${pid}/renders/r_2/final_mp4`), false)
  await cloud.forget(state)
  assert.equal(store.has(`raw/cutline/projects/${pid}/montage/montage.json`), false)
  const s = await cloud.cloudSummary()
  assert.equal(s.on && s.files, 2)
  await cloud.forgetProject(pid)
  assert.equal(store.size, 0)
  assert.equal(((await cloud.cloudSummary()) as any).files, 0)
})
