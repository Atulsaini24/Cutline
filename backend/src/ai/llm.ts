// One small client for every free LLM option. Gemini, Groq, OpenRouter and custom servers all speak
// the OpenAI chat-completions dialect; Ollama uses its native API so we can raise the context size
// (its default window is too small for a transcript). We ask for JSON instead of tool calls because
// JSON mode works on far more free and local models than tool calling does.
import { config, llmBackups, type LlmProvider } from '../config'

export type LlmErrorKind =
  'rate_limit' | 'too_large' | 'auth' | 'unreachable' | 'model' | 'bad_output' | 'other'
export class LlmError extends Error {
  constructor(
    message: string,
    public kind: LlmErrorKind,
    public status?: number,
  ) {
    super(message)
  }
}
export type ChatPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export interface ChatMsg {
  role: 'system' | 'user' | 'assistant'
  content: string | ChatPart[]
}
export interface LlmResult {
  data: any
  text: string
  usage: { input: number; output: number } | null
  ms: number
  provider: { id: string; label: string; model: string }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/* Riding out free-tier limits:
   - a provider (or model) that says "slow down" is rested for as long as it asks, and requests go to the next
     one meanwhile instead of hitting it again;
   - Gemini's limits are per model, so a second Gemini model on the same key is a backup too;
   - the same question asked again within a few minutes (a retry, a second click) is answered from memory. */
const resting = new Map<string, number>()
const restKey = (p: LlmProvider) => `${p.id}:${p.model}`
export const restingFor = (p: LlmProvider) => Math.max(0, (resting.get(restKey(p)) ?? 0) - Date.now())
function rest(p: LlmProvider, ms: number) {
  resting.set(restKey(p), Date.now() + Math.min(ms, 3600_000))
  console.warn(`[llm] ${p.label} (${p.model}) is resting for ${Math.round(ms / 1000)} s`)
}
const GEMINI_SPARE = process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-flash-latest'
const cache = new Map<string, { at: number; r: LlmResult }>()
const CACHE_MS = 5 * 60_000

/** Pull a JSON object out of a model reply, tolerating ``` fences and chatter around it. */
export function parseJsonLoose(text: string): any {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim()
  try {
    return JSON.parse(t)
  } catch {
    /* fall through */
  }
  const a = t.indexOf('{'),
    b = t.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1))
    } catch {
      /* fall through */
    }
  }
  throw new LlmError('The model did not return valid JSON.', 'bad_output')
}

function classify(p: LlmProvider, status: number, body: string): LlmError {
  const msg = body.replace(/\s+/g, ' ').slice(0, 280)
  const low = msg.toLowerCase()
  if (status === 401 || status === 403)
    return new LlmError(
      `${p.label} rejected the API key (${status}). Check the key in backend/.env.`,
      'auth',
      status,
    )
  if (
    status === 413 ||
    /too large|context length|maximum context|tokens per minute|reduce the length|request too large/.test(low)
  )
    return new LlmError(`The transcript is too long for ${p.label}'s free limits.`, 'too_large', status)
  if (status === 429 || /rate limit|quota|resource_exhausted/.test(low))
    return new LlmError(
      `${p.label}'s free-tier limit was reached. Wait a minute and try again.`,
      'rate_limit',
      status,
    )
  if (status === 404 || /model .*not found|does not exist|unknown model/.test(low))
    return new LlmError(
      `Model "${p.model}" is not available on ${p.label}. ${p.id === 'ollama' ? `Run: ollama pull ${p.model}` : 'Set LLM_MODEL to a model your account can use.'}`,
      'model',
      status,
    )
  if (status >= 500) return new LlmError(`${p.label} is busy right now (${status}).`, 'other', status)
  return new LlmError(`${p.label} returned ${status}: ${msg}`, 'other', status)
}

async function post(
  p: LlmProvider,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal: AbortSignal,
) {
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError')
      throw new LlmError(`${p.label} took too long to answer.`, 'unreachable')
    throw new LlmError(
      p.id === 'ollama'
        ? `Can't reach Ollama at ${p.baseUrl}. Is "ollama serve" running?`
        : `Can't reach ${p.label}: ${(e as Error).message}`,
      'unreachable',
    )
  }
}

async function openaiCompatible(p: LlmProvider, messages: ChatMsg[], maxTokens: number, signal: AbortSignal) {
  const url = p.baseUrl.replace(/\/+$/, '') + '/chat/completions'
  const headers: Record<string, string> = {}
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`
  if (p.id === 'openrouter') {
    headers['HTTP-Referer'] = config.publicUrl || 'http://localhost'
    headers['X-Title'] = 'Cutline'
  }
  let jsonMode = true
  for (let attempt = 0; attempt < 3; attempt++) {
    const body: Record<string, unknown> = {
      model: p.model,
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
    }
    if (jsonMode) body.response_format = { type: 'json_object' }
    // reasoning models (gpt-oss on Groq) answer several times faster with light reasoning; edits don't need more
    if (/gpt-oss/.test(p.model)) body.reasoning_effort = 'low'
    const res = await post(p, url, body, headers, signal)
    const raw = await res.text()
    if (res.ok) {
      let j: any
      try {
        j = JSON.parse(raw)
      } catch {
        throw new LlmError(`${p.label} sent an unreadable response.`, 'bad_output')
      }
      const text: string = j.choices?.[0]?.message?.content ?? ''
      if (!text) throw new LlmError(`${p.label} returned an empty answer.`, 'bad_output')
      return {
        text,
        usage: j.usage ? { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 } : null,
      }
    }
    // some models/providers don't support JSON mode: retry once without it, the prompt still asks for JSON
    if (res.status === 400 && jsonMode && /response_format|json_object|json mode|not supported/i.test(raw)) {
      jsonMode = false
      continue
    }
    // short rate-limit waits are worth sitting out once
    const retryAfter =
      Number(res.headers.get('retry-after')) || Number(/"retryDelay":\s*"(\d+)/.exec(raw)?.[1])
    if (
      res.status === 429 &&
      attempt === 0 &&
      Number.isFinite(retryAfter) &&
      retryAfter > 0 &&
      retryAfter <= 20
    ) {
      await sleep(retryAfter * 1000)
      continue
    }
    if (res.status === 429)
      rest(p, /per ?day|PerDay|daily/i.test(raw) ? 30 * 60_000 : (retryAfter > 0 ? retryAfter : 60) * 1000)
    throw classify(p, res.status, raw)
  }
  throw new LlmError(`${p.label} could not complete the request.`, 'other')
}

async function ollama(p: LlmProvider, messages: ChatMsg[], maxTokens: number, signal: AbortSignal) {
  const url = p.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '') + '/api/chat'
  // ~1.4 tokens per transcript word plus the instructions; Ollama silently truncates beyond num_ctx
  const numCtx = Math.min(32768, Math.max(8192, Math.ceil((p.contextWords * 1.5 + 2500) / 1024) * 1024))
  const res = await post(
    p,
    url,
    {
      model: p.model,
      messages,
      stream: false,
      format: 'json',
      options: { temperature: 0.2, num_ctx: numCtx, num_predict: maxTokens },
    },
    {},
    signal,
  )
  const raw = await res.text()
  if (!res.ok) throw classify(p, res.status, raw)
  const j = JSON.parse(raw)
  return {
    text: String(j.message?.content ?? ''),
    usage: { input: j.prompt_eval_count ?? 0, output: j.eval_count ?? 0 },
  }
}

/** Send a chat and parse the reply as JSON. When the main provider is busy, rate-limited or down, waits
 *  once briefly and then tries the other free providers that have a key. Throws the main provider's error. */
export async function chatJSON(
  messages: ChatMsg[],
  opts: { maxTokens?: number; vision?: boolean } = {},
): Promise<LlmResult> {
  if (config.llm.id === 'none') throw new LlmError('No AI provider is configured.', 'auth')
  let first: unknown = null
  const key = JSON.stringify([messages, opts.maxTokens ?? 0, !!opts.vision])
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.r, ms: 0 }
  // pictures go only to providers whose default model can see them (Gemini)
  const gem = [config.llm, ...llmBackups].find(p => p.id === 'gemini')
  const spare = gem && GEMINI_SPARE && GEMINI_SPARE !== gem.model ? [{ ...gem, model: GEMINI_SPARE }] : []
  const all = [config.llm, config.llm, ...llmBackups, ...spare]
  const usable = opts.vision ? all.filter(p => p.id === 'gemini') : all
  if (!usable.length) throw new LlmError('Looking at video frames needs a GEMINI_API_KEY.', 'auth')
  // resting providers go last; if every one is resting, say how long rather than queueing up refusals
  const chain = [...usable.filter(p => !restingFor(p)), ...usable.filter(p => restingFor(p))]
  if (usable.every(p => restingFor(p))) {
    const wait = Math.min(...usable.map(restingFor))
    throw new LlmError(
      `Every AI provider set up here has hit its free limit. The first is free again in about ${Math.ceil(wait / 60000)} min${wait > 90000 ? 'utes' : 'ute'}. Adding another free key (GROQ_API_KEY or OPENROUTER_API_KEY) in backend/.env gives it somewhere else to go.`,
      'rate_limit',
      429,
    )
  }
  for (let k = 0; k < chain.length; k++) {
    const p = chain[k]
    if (restingFor(p) && k > 0) continue
    // a busy provider (5xx) gets one more try after a short wait; anything else moves straight on
    if (k > 0 && p === chain[k - 1]) {
      if (!(first instanceof LlmError) || (first.status ?? 0) < 500) continue
      await sleep(1200)
    }
    try {
      const r = await chatOnce(p, messages, opts)
      cache.set(key, { at: Date.now(), r })
      if (cache.size > 60) cache.delete(cache.keys().next().value!)
      return r
    } catch (e) {
      if (!first) first = e
      if (!(e instanceof LlmError)) throw e
      console.warn(
        `[llm] ${p.label} (${p.model}) failed: ${e.message}${k + 1 < chain.length ? ' Trying the next provider.' : ''}`,
      )
    }
  }
  throw first
}

async function chatOnce(
  p: LlmProvider,
  messages: ChatMsg[],
  opts: { maxTokens?: number; vision?: boolean },
): Promise<LlmResult> {
  if (p.id !== 'ollama' && p.id !== 'custom' && !p.apiKey)
    throw new LlmError(`Set ${p.id.toUpperCase()}_API_KEY in backend/.env.`, 'auth')
  if (!p.baseUrl || !p.model) throw new LlmError('Set LLM_BASE_URL and LLM_MODEL in backend/.env.', 'auth')
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), p.timeoutMs)
  const t0 = Date.now()
  try {
    const maxTokens = opts.maxTokens ?? (p.id === 'gemini' ? 8192 : 3000)
    const r =
      p.id === 'ollama'
        ? await ollama(p, messages, maxTokens, ctl.signal)
        : await openaiCompatible(p, messages, maxTokens, ctl.signal)
    return {
      data: parseJsonLoose(r.text),
      text: r.text,
      usage: r.usage,
      ms: Date.now() - t0,
      provider: { id: p.id, label: p.label, model: p.model },
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Tiny round trip used by the Settings page "Test connection" button. */
export async function pingLlm() {
  const r = await chatJSON(
    [
      { role: 'system', content: 'You reply with JSON only.' },
      { role: 'user', content: 'Reply with this exact JSON: {"ok": true}' },
    ],
    { maxTokens: config.llm.id === 'gemini' ? 1024 : 50 },
  )
  return { ok: r.data?.ok === true, ms: r.ms, model: r.provider.model, provider: r.provider.label }
}
