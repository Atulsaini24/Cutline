// Types shared by the frontend and the backend.

export interface Word { i: number; text: string; s: number; e: number; sent: number; spk: string; filler: boolean }
export interface Sentence { i: number; spk: string; tag: 'preroll' | 'retake' | null; s: number; e: number; w: Word[] }
export interface Speaker { id: string; name: string; color: string }
/** A stretch of the source, in ms. On the timeline a clip can also play faster or slower (speed, 1 = normal). */
export interface Range { s: number; e: number; speed?: number }
export interface ShortHint { a: number; b: number; title: string; hook: string; score: number }

/** What the indexing workers produce. Small and JSON-friendly; rebuilt into a MediaIndex with buildIndex(). */
export interface RawIndex {
  id: string
  duration: number
  source: 'whisper' | 'sample' | 'segments'
  words: { text: string; s: number; e: number; spk?: string }[]
  speakers?: Speaker[]
  sentenceStarts?: number[]               // word indices where sentences begin (optional)
  tags?: Record<number, 'preroll' | 'retake'>
  scenes?: number[]                        // shot boundaries in ms
  silences?: Range[]
  frames?: { t: number; text: string }[]   // what's on screen, from the vision pass (see shared/visual.ts)
  frameStep?: number                       // ms between described frames
  /** set while processing continues: the editor is open early and words are known up to this time (ms) */
  partial?: { upto: number }
  peaks?: number[]                         // audio peak per 50 ms, 0..1
  focus?: number[]                         // where the action is, horizontally (0..1), every 500 ms: for reframing Shorts
  shortsHints?: ShortHint[]
  engine?: string                          // which transcriber produced the words
  note?: string                            // why the transcript is limited, if it is
}

export interface MediaIndex extends Omit<RawIndex, 'words'> {
  words: Word[]
  sentences: Sentence[]
  speakers: Speaker[]
  stats: { speakers: number; shots: number; fillers: number; retakes: number; pauses: number; words: number; lines: number }
}
