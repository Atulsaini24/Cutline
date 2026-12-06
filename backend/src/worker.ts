// A job worker on its own: no web server, it only works the queue (ingest, vision, renders).
// Run as many as you like, on this machine or others sharing the same DATABASE_URL and STORAGE_DIR:
//   npm run worker
// Set RUN_JOBS=false on the web process to leave all the work to workers.
// Stop with Ctrl+C or SIGTERM: running jobs go back to the queue and another worker resumes them.
import { config } from './config'
import { db, initDb, isPostgres } from './db'
import { startQueue, stopQueue, WORKER_ID } from './jobs/queue'
import './jobs/ingest'
import './jobs/render'
import './jobs/style'
import './jobs/angle'
import './jobs/montage'

await initDb()
await startQueue('worker')
console.log(
  `Cutline worker ${WORKER_ID}: ${config.jobConcurrency} jobs at a time, ${config.renderWorkers} render segments each, ${isPostgres ? 'PostgreSQL' : 'SQLite'}`,
)

let stopping = false
const shutdown = async (sig: string) => {
  if (stopping) return
  stopping = true
  const n = await stopQueue().catch(() => 0)
  console.log(`${sig}: handed ${n} running job(s) back to the queue`)
  await db.close().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
