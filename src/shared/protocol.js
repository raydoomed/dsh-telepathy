/**
 * Pure helpers shared by the host and the browser bundle.
 *
 * `protocol.js` is imported by both halves and is covered by
 * `test/protocol.test.js`, so it must stay free of Node and DOM globals.
 */

import { ASSISTANT_REQUEST, META_COMMENTARY } from './lexicon.js'

const PREFIX = '/dsh-telepathy'

export const ROUTES = {
  status: `${PREFIX}/status`,
  predict: `${PREFIX}/predict`,
  stream: `${PREFIX}/stream`,
  ping: `${PREFIX}/ping`,
  diag: `${PREFIX}/diag`,
}

export const LIMITS = {
  /** Shorter drafts are not worth a model call. */
  minDraft: 4,
  /** Longer drafts are clipped; the tail is what a continuation depends on. */
  maxDraft: 4000,
  /** A hint longer than this is not a hint. */
  maxPrediction: 120,
  /** A single completion attempt never runs longer than this. */
  callTimeoutMs: 12000,
  /** How many earlier messages steer the continuation. */
  historyMessages: 3,
  /** How much of one earlier message is kept. */
  historyChars: 200,
  profileLines: 8,
  profileChars: 120,
}

/**
 * Normalise the draft: drop the browser's trailing whitespace, refuse the
 * drafts that are not worth a model round trip (too short, or a slash command
 * owned by the composer's own menu), and keep only the tail of a long paste.
 * Returns '' when no prediction should be requested.
 */
export function clipDraft(value, options = {}) {
  const resolved = typeof options === 'number' ? { maxDraft: options } : options
  const limit = resolved.maxDraft ?? LIMITS.maxDraft
  const minDraft = resolved.minDraft ?? LIMITS.minDraft
  if (typeof value !== 'string') return ''
  const text = value.trimEnd()
  if (text === '') return ''
  if (text.trimStart().startsWith('/')) return ''
  // A slash command can also be opened mid-sentence ("… 然后 /comm"); while its
  // menu owns Tab we must not predict, or Tab would accept a hint instead.
  if (/\s\/\S*$/.test(text)) return ''
  if (text.trim().length < minDraft) return ''
  // A line addressed to the assistant ("帮我看看…") is a request to send, not
  // text to finish: predicting the assistant's answer here would be nonsense.
  // Only a request that is also complete (or explicitly addresses 你/您) is
  // being sent to the assistant. Chinese openers ("帮我…") are common inside
  // sentences the user writes for someone else, so they need the completeness
  // cue; English request openers are unambiguous.
  if (!text.includes('/') && text.trim().length >= 6) {
    const head = text.trimStart()
    const chineseRequest =
      ASSISTANT_REQUEST.chineseOpeners.some((opener) => head.startsWith(opener)) &&
      ASSISTANT_REQUEST.addressedToAssistant.test(text)
    if (ASSISTANT_REQUEST.englishOpeners.test(head) || chineseRequest) return ''
  }
  // A finished sentence is not something to continue: the next thought starts
  // after it, and guessing that thought is noise, not a completion.
  if (/[。！？!?…]+\s*$/.test(text)) return ''
  return text.length <= limit ? text : text.slice(-limit)
}

/** The one user message a continuation is asked to extend. */
export function buildMessages(draft) {
  return [{ role: 'user', content: [{ type: 'text', text: draft }] }]
}

/**
 * Turn whatever came back into one short line that can be painted inline.
 * Returns an empty string when there is nothing worth showing.
 */
/**
 * Markers a model uses when it decides to answer "nothing to add" in prose
 * instead of with the empty string the instruction asked for. They never
 * appear inside a phrase a person is mid-way through typing.
 */

/** Is this a model explaining itself instead of continuing the draft? */
function isMetaCommentary(text) {
  if (typeof text !== 'string') return false
  const lower = text.toLowerCase()
  return META_COMMENTARY.some((marker) => lower.includes(marker))
}

/** Providers occasionally split a code point across chunks; drop the shards. */
function withoutBrokenSurrogates(text) {
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/\uFFFD/g, '')
}

export function cleanPrediction(raw, draft, options = {}) {
  const limit = typeof options === 'number' ? options : options.maxPrediction ?? LIMITS.maxPrediction
  if (typeof raw !== 'string') return ''
  const line = withoutBrokenSurrogates(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”‘’`「」『』]+|["'“”‘’`「」『』]+$/g, '')
    .trim()
  if (line === '') return ''
  // "Nothing to add" sometimes comes back as an explanation; that is not text.
  if (isMetaCommentary(line)) return ''
  // A continuation never restarts text the composer already holds.
  const typed = typeof draft === 'string' ? draft : ''
  if (typed.endsWith(line)) return ''
  for (let overlap = Math.min(line.length, typed.length); overlap > 0; overlap -= 1) {
    if (typed.endsWith(line.slice(0, overlap))) {
      const rest = line.slice(overlap)
      return rest.length > limit || rest === '' ? '' : rest
    }
  }
  return line.length > limit ? '' : line
}

/**
 * `"provider/model"` or `"model"`; anything else is not a model id.
 * The provider is optional: without it the host uses the default provider.
 */
export function normalizeModel(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '' || text.length > 120) return undefined
  const parts = text.split('/')
  if (parts.length > 2) return undefined
  const id = parts.length === 2 ? parts[1] : parts[0]
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) return undefined
  return text
}

/**
 * The browser sends the sentences it saw the user finish recently; nothing
 * about this leaves the local process unless a prediction is requested.
 */
/**
 * The user's standing notes about themselves, turned into prompt lines.
 *
 * A fresh DSH has no memory plugin, so the plugin cannot read a profile from
 * anywhere: these lines are configured by the user and stand in for one.
 */
export function normalizeProfile(value, { max = LIMITS.profileLines, chars = LIMITS.profileChars } = {}) {
  return normalizeHistory(value, { max, chars })
}

export function normalizeHistory(value, { max = LIMITS.historyMessages, chars = LIMITS.historyChars } = {}) {
  if (!Array.isArray(value)) return []
  const kept = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const text = entry.replace(/\s+/g, ' ').trim()
    if (text === '') continue
    kept.push(text.length > chars ? text.slice(0, chars) : text)
    if (kept.length === max) break
  }
  return kept
}
