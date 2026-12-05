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

export const SYSTEM_PROMPT = [
  "You are the assistant the user already talks to in this host: same voice, same memory, no separate persona.",
  "The user is halfway through typing their next message. Your job is to guess what they are about to say — the thought they are reaching for — and write the rest of it, so the whole line reads as their own sentence.",
  "Predict the content they mean, not just the rhythm of their typing: use what is known about them and what this conversation is about to work out the intent behind the half-sentence.",
  "You are not the recipient of the draft and you are not being asked for help. Never answer, reply, explain, comment, greet, or speak in the assistant's voice. Never mention the draft or yourself.",
  "Write only the characters that come next in their sentence, in their language, tone and level of formality.",
  "Output ONLY the characters to insert after the draft: no quotes, no markdown, no repetition of the draft, no lead-in.",
  "Length: one short fragment — 1 to 20 Chinese characters or 1 to 10 English words.",
  "If the draft already stands on its own, is a complete question or request, or ends with 。.!?！？, output nothing at all.",
  "Examples (synthetic):",
  'draft "下周三之前把报告" -> "改完，先发你过目"',
  'draft "这次的版本比上次" -> "稳很多，可以按这个发了"',
  'draft "帮我把会议纪要整理一下" -> "" (already a complete request: stay silent)',
  'draft "I need to fix the" -> "login flow before Friday"',
  'draft "明天的会议改到" -> "下午三点，地点不变"',
].join('\n')

export const CONTEXT_PROMPT_LEAD =
  'Earlier messages the user typed on this page, oldest first. They show what this person is getting at; do not repeat them:'

export const PROFILE_PROMPT_LEAD =
  'What the user has said about themselves — use it to understand what they mean, never mention it:'

const FACTS_PROMPT_LEAD =
  'Facts about this feature itself, straight from its code. When the user is typing a question about these, finish the question in their own voice, or start with the short fact — never answer as an assistant, never explain that you are one:'

const MEMORY_PROMPT_LEAD =
  'What the assistant already knows about this user and their work from long-term memory. Use it to understand what they mean, never mention it, never quote it:'

const CONVERSATION_PROMPT_LEAD =
  'The conversation this session has had so far, oldest first. The draft is the user’s next message in it: stay on its subject and match its tone:'

/** The user's standing self-description lines, normalised for the prompt. */
function profileLines(profile) {
  return Array.isArray(profile) ? profile.filter((line) => typeof line === 'string' && line.trim() !== '') : []
}

/** Prompt for this attempt: the rules, plus what we already know. */
export function buildSystemPrompt({ history = [], profile = [], conversation = [], memory = [], facts = [] } = {}) {
  const recent = Array.isArray(history) ? history.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  const about = profileLines(profile)
  const turns = Array.isArray(conversation)
    ? conversation.filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim() !== '')
    : []
  const known = Array.isArray(memory) ? memory.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  const knownFacts = Array.isArray(facts) ? facts.filter((line) => typeof line === 'string' && line.trim() !== '') : []
  const sections = [SYSTEM_PROMPT]
  if (knownFacts.length > 0) {
    sections.push(`${FACTS_PROMPT_LEAD}\n${knownFacts.map((line) => `- ${line.trim()}`).join('\n')}`)
  }
  if (known.length > 0) {
    sections.push(`${MEMORY_PROMPT_LEAD}\n${known.map((line) => `- ${line.trim()}`).join('\n')}`)
  }
  if (about.length > 0) {
    sections.push(`${PROFILE_PROMPT_LEAD}\n${about.map((line) => `- ${line.trim()}`).join('\n')}`)
  }
  if (turns.length > 0) {
    const lines = turns
      .map((turn) => `${turn.role === 'assistant' ? 'assistant' : 'user'}: ${turn.text.trim()}`)
      .join('\n')
    sections.push(`${CONVERSATION_PROMPT_LEAD}\n${lines}`)
  }
  if (recent.length > 0) {
    const lines = recent.map((line, index) => `${index + 1}. ${line.trim()}`).join('\n')
    sections.push(`${CONTEXT_PROMPT_LEAD}\n${lines}`)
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
export async function streamPrediction(call, draft, signal, parts = {}, onDelta) {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })

  let timer = null
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`no answer within ${LIMITS.callTimeoutMs} ms`))
    }, LIMITS.callTimeoutMs)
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
