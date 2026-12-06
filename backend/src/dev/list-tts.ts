// Dev check: list the speech models the configured Gemini key can use, and synthesise one short line
// (prints model names and the response shape only, never the key).  npx tsx src/dev/list-tts.ts [model]
import 'dotenv/config'
const key = process.env.GEMINI_API_KEY
if (!key) {
  console.log('no GEMINI_API_KEY')
  process.exit(0)
}
const H = { 'x-goog-api-key': key, 'Content-Type': 'application/json' }
const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: H })
const j = (await r.json()) as any
console.log(
  (j.models ?? [])
    .map((m: any) => m.name)
    .filter((n: string) => /tts/i.test(n))
    .join(', '),
)
const model = process.argv[2] ?? 'gemini-3.8-flash-lite-tts'
const t0 = Date.now()
const s = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({
    contents: [{ parts: [{ text: 'Hola, esto es una prueba corta.' }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
    },
  }),
})
const k = (await s.json()) as any
const part = k.candidates?.[0]?.content?.parts?.[0]?.inlineData
console.log(
  model,
  s.status,
  Date.now() - t0,
  'ms',
  part
    ? `${part.mimeType}, ${Buffer.from(part.data, 'base64').length} bytes`
    : JSON.stringify(k).slice(0, 300),
)
