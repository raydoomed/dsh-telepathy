/**
 * One completion attempt: build the instruction, stream the model, keep the text.
 *
 * Kept behind a tiny seam so `test/predict.test.js` can drive it with a fake
 * prepared call and a fake stream, and so `predictor.js` never touches the
 * `llm` service directly.
 */
import { clearTimeout, setTimeout } from 'node:timers'

import { LIMITS, buildMessages } from '../shared/protocol.js'

export { buildMessages }

const PROMPT_LINES = [
  '你了解这个人：他的记忆、他手头的事、你们这段对话。',
  '他在输入框里有一句话，还没说完。',
  '判断他真正想表达什么，把那个意思写成这句话后面的文字：他要说的事、要提的需要、要做的决定，不是你的回答、解释或评论。他写的是问句时也不要回答它，只续写他接下来会打的字（补充的条件、追问的原因、要贴的报错）。',
  '只写缺的那部分文字，不复述他已经写过的，不加引号、不解释，最多 __MAX_PREDICTION__ 字。这句话已经完整，就什么都不输出。',
]

/** The rules above with the configured length limit baked in. */
function renderPrompt(maxPrediction) {
  return PROMPT_LINES.map((line) => line.replace('__MAX_PREDICTION__', String(maxPrediction))).join('\n')
}

export const SYSTEM_PROMPT = renderPrompt(LIMITS.maxPrediction)

export const CONTEXT_PROMPT_LEAD = '这段对话（你只用来理解他在回应什么，不要接着你自己那句往下写）：'

const MEMORY_PROMPT_LEAD = '你对这个人的了解：'

/** The feature's own numbers, so a question about the plugin has an answer. */
const FACTS_PROMPT_LEAD = '这个插件自己的参数：'

/** Prompt for this attempt: who they are, what they said before, and the line. */
export function buildSystemPrompt({ history = [], facts = [], conversation = [], memory = [], maxPrediction = LIMITS.maxPrediction } = {}) {
  const recent = Array.isArray(history) ? history.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  const aboutPlugin = Array.isArray(facts) ? facts.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  // The dialogue line, both sides, in order: their turns and the assistant's.
  // A greeting is a reply to something said a minute ago; without the assistant
  // side the guess reads as a continuation of yesterday's work.
  const turns = Array.isArray(conversation)
    ? conversation.filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim() !== '' && (turn.role === undefined || turn.role === 'user' || turn.role === 'assistant'))
    : []
  const known = Array.isArray(memory) ? memory.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  const sections = [renderPrompt(maxPrediction)]
  if (aboutPlugin.length > 0) {
    sections.push(`${FACTS_PROMPT_LEAD}\n${aboutPlugin.map((line) => `- ${line.trim()}`).join('\n')}`)
  }
  if (known.length > 0) {
    sections.push(`${MEMORY_PROMPT_LEAD}\n${known.map((line) => `- ${line.trim()}`).join('\n')}`)
  }
  // One voice only: the host's transcript already holds what they said. The
  // browser's short history is the fallback for when that read came back empty,
  // never a second copy of the same sentences.
  // Numbered by real order, speaker named on every line: the model should see
  // who said what and which turn, never a vague "your last turn".
  const fromTurns = turns.map((turn, index) => `${index + 1}. ${turn.role === 'assistant' ? '助手' : '用户'}：${turn.text.trim()}`)
  const said = fromTurns.length > 0 ? fromTurns : recent.map((line, index) => `${index + 1}. 用户：${line.trim()}`)
  if (said.length > 0) {
    sections.push(`${CONTEXT_PROMPT_LEAD}\n${said.join('\n')}`)
  }
  return sections.join('\n\n')
}

/** The request handed to `PreparedLlmCall.stream`. */
export function buildOptions(call, draft, signal, parts = {}) {
  return {
    ...call.config,
    messages: buildMessages(draft),
    system: buildSystemPrompt(parts),
    signal,
  }
}

export function isUsableFinish(finish) {
  const kind = finish && typeof finish === 'object' ? finish.kind : undefined
  return kind === 'stop' || kind === 'tool-calls' || kind === 'max-tokens'
}

function collectText(events) {
  const parts = []
  for (const chunk of events) {
    if (!chunk || chunk.type !== 'text-delta' || typeof chunk.text !== 'string') continue
    parts.push(chunk.text)
  }
  return parts.join('')
}

/**
 * Stream one completion.
 *
 * @param call     Prepared call from `ctx.llm.prepareCall`
 * @param draft    What the user has typed so far
 * @param signal   Abort signal; the caller also applies its own deadline
 * @param history  Earlier user messages from this session
 * @throws when the provider fails, the call times out, or no text arrives
 */
export async function streamPrediction(call, draft, signal, parts = {}, onDelta, budget = {}) {
  const timeoutMs = Number.isFinite(budget.timeoutMs) && budget.timeoutMs > 0 ? budget.timeoutMs : LIMITS.callTimeoutMs
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  // A listener added to an already-aborted signal never fires.
  if (signal?.aborted) controller.abort()

  let timer = null
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      const error = new Error(`no answer within ${timeoutMs} ms`)
      // A deadline is a final answer, not a provider failure: the caller must
      // not spend another effort level's deadline on it (see isAbort).
      error.name = 'TimeoutError'
      reject(error)
    }, timeoutMs)
  })

  const chunks = []
  const acc = []
  const consume = (async () => {
    for await (const chunk of call.stream(buildOptions(call, draft, controller.signal, parts))) {
      chunks.push(chunk)
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        acc.push(chunk.text)
        // Live text for the streaming route; the plain route passes no hook.
        if (typeof onDelta === 'function') onDelta(acc.join(''))
      }
    }
    return chunks
  })()

  try {
    const events = await Promise.race([consume, expired])
    const finish = events.find((chunk) => chunk.type === 'finish')?.reason
    if (isUsableFinish(finish) === false) {
      const kind = finish && typeof finish === 'object' ? finish.kind : undefined
      const detail = kind === 'aborted' ? 'the request was aborted' : `the provider reported ${String(kind)}`
      throw new Error(`the model call did not finish: ${detail}`)
    }
    const text = collectText(events)
    if (text === '') throw new Error('the model returned no text')
    return { text, finish }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
