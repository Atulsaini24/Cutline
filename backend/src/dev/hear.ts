// Dev: transcribe a media file's audio with the configured cloud STT (to check what a render says).
//   npx tsx src/dev/hear.ts <file>
import 'dotenv/config'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { transcribeCommand } from '../ai/transcribe'
const out = process.argv[2] + '.m4a'
execFileSync(ffmpegPath as any, [
  '-y',
  '-loglevel',
  'error',
  '-i',
  process.argv[2],
  '-vn',
  '-c:a',
  'aac',
  out,
])
console.log(await transcribeCommand(fs.readFileSync(out), 'audio/mp4'))
fs.rmSync(out)
