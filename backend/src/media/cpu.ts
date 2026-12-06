/* How many threads each ffmpeg may use. A worker runs several jobs at once, and a render runs several segments
   at once, and ffmpeg by default takes every core for each: on one machine those fight, and everything slows.
   So the cores are shared out: cores / (encodes that can run at once on this machine, across all its workers).
   It's still one machine's CPU: this stops the processes thrashing each other; it can't make the machine faster.
   FFMPEG_THREADS fixes the number instead. */
import os from 'node:os'
import { config } from '../config'

export const cores = Math.max(1, (os as any).availableParallelism?.() ?? os.cpus().length)
let slots = config.jobConcurrency * config.renderWorkers
/** the queue tells us how many jobs all live workers on this machine may run at once */
export function setLocalJobs(jobs: number) {
  slots = Math.max(1, jobs) * config.renderWorkers
}
const fixed = () => {
  const n = Math.floor(Number(process.env.FFMPEG_THREADS))
  return n > 0 ? n : 0
}
export const ffThreads = () => fixed() || Math.max(1, Math.floor(cores / slots))
export const cpuInfo = () => ({ host: os.hostname(), cores, slots, threads: ffThreads(), fixed: fixed() > 0 })
