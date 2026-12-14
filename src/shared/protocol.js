/**
 * Pure helpers shared by the host and the browser bundle.
 *
 * `protocol.js` is imported by both halves and is covered by
 * `test/protocol.test.js`, so it must stay free of Node and DOM globals.
 */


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
  maxPrediction: 400,
  /** A single completion attempt never runs longer than this. */
  callTimeoutMs: 12000,
  /** How many earlier messages steer the continuation. */
  historyMessages: 3,
  /** How much of one earlier message is kept. */
  historyChars: 200,
  /** Largest request body the routes accept, in bytes. */
  bodyBytes: 256 * 1024,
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
  return text.length <= limit ? text : text.slice(-limit)
}

/** The one user message a continuation is asked to extend. The lead is what
 *  keeps the model on the draft: without it the conversation above (which is
 *  mostly the assistant talking about itself) reads like the text to finish,
 *  and the model continues its own last message instead of the user's. */
export const DRAFT_LEAD =
  '这个人此刻正在打的这句话：'

export function buildMessages(draft) {
  return [{ role: 'user', content: [{ type: 'text', text: `${DRAFT_LEAD}\n\n${draft}` }] }]
}

/**
 * Turn whatever came back into one short line that can be painted inline.
 * Returns an empty string when there is nothing worth showing.
 */

/**
 * Fit a prediction into the character budget.
 *
 * Guessing intent runs longer than completing a sentence, so a long answer is
 * cut at the last natural boundary instead of thrown away: dropping it would
 * look exactly like "the feature is broken" to the person typing.
 */
/** Clause ends: a cut lands after one of these, never inside the next clause. */
const PRIMARY_BREAKS = '。！？；!?;'
const SECONDARY_BREAKS = '，、：,'
const TRAILING_CLOSERS = '」』”’）)】》'

/**
 * Cut `text` down to `max` characters without splitting a word or a clause.
 *
 * One rule for every clip in the plugin: look back from the limit for a clause
 * end (a full stop first, then a comma), land right after it with any closing
 * quote or bracket, and only fall back to a hard cut when the window holds no
 * punctuation at all. `head` keeps the opening, `middle` keeps the opening and
 * the ending. The result never runs past `max + 1` (the ellipsis).
 */
export function clipAtBoundary(text, max, mode = 'head') {
  if (typeof text !== 'string' || text.length <= max) return text
  const floor = Math.floor(max * 0.6)
  const cutAfter = (limit, from) => {
    for (const breaks of [PRIMARY_BREAKS, SECONDARY_BREAKS]) {
      for (let i = Math.min(limit, text.length) - 1; i >= from; i -= 1) {
        const ch = text[i]
        const isBreak = breaks.includes(ch) || (ch === '.' && (i + 1 >= text.length || /\s/.test(text[i + 1])))
        if (!isBreak) continue
        let end = i + 1
        while (end < text.length && TRAILING_CLOSERS.includes(text[end])) end += 1
        return end
      }
    }
    return Math.min(limit, text.length)
  }
  if (mode === 'head') {
    const end = cutAfter(max, floor)
    return `${text.slice(0, end).trimEnd()}…`.slice(0, max + 1)
  }
  const tailWant = Math.floor(max * 0.6)
  const headEnd = cutAfter(max - tailWant - 1, Math.floor((max - tailWant - 1) * 0.6))
  // The tail starts on a fresh line or clause, never in the middle of a word.
  let tailStart = text.length - tailWant
  for (const breaks of [`\n${PRIMARY_BREAKS}`, SECONDARY_BREAKS]) {
    let found = -1
    for (let i = tailStart; i < text.length; i += 1) {
      if (breaks.includes(text[i])) {
        found = i + 1
        break
      }
    }
    if (found > 0) {
      tailStart = found
      break
    }
  }
  return `${text.slice(0, headEnd).trimEnd()}…${text.slice(tailStart).trimStart()}`.slice(0, max + 1)
}

export function fitToLimit(text, limit) {
  if (typeof text !== 'string' || text.length <= limit) return text
  return clipAtBoundary(text, limit, 'head').replace(/[，、：,;；]+…$/, '…')
}

/** Providers occasionally split a code point across chunks; drop the shards. */
function withoutBrokenSurrogates(text) {
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/\uFFFD/g, '')
}

/**
 * Cleaning here is structural only: shape decides what may be painted. Content
 * is the model's call, so nothing in this file matches a word, a topic or a
 * vocabulary list.
 */

/** Delimiter pairs: a whole line wrapped in one is a note, not a continuation. */
const DELIMITER_PAIRS = { '（': '）', '(': ')', '【': '】', '[': ']', '「': '」', '『': '』' }

/** A line that opens and closes with the same delimiter pair wraps a note. */
function isBracketAside(text) {
  if (text.length < 2) return false
  return DELIMITER_PAIRS[text[0]] === text[text.length - 1]
}

/** Punctuation that ends a sentence: a guess is one sentence, never a paragraph. */
const SENTENCE_END = /[。！？!?]/

/** Drop anything after the first sentence end, keeping the terminator out. */
function oneSentence(text) {
  const match = SENTENCE_END.exec(text)
  if (match === null) return text
  const at = match.index
  const after = text.slice(at + 1).replace(/[。！？!?\s]+/g, '')
  if (after === '') return text
  return text.slice(0, at).trim()
}

export function cleanPrediction(raw, draft, options = {}) {
  const limit = typeof options === 'number' ? options : options.maxPrediction ?? LIMITS.maxPrediction
  if (typeof raw !== 'string') return ''
  const body = withoutBrokenSurrogates(raw).replace(/\s+/g, ' ').trim()
  const line = body
    .replace(/^["'“”‘’`「」『』]+|["'“”‘’`「」『』]+$/g, '')
    .trim()
  if (line === '') return ''
  // Structure decides what may be painted; no vocabulary is consulted.
  if (isBracketAside(line)) return ''
  const typed = typeof draft === 'string' ? draft : ''
  // A continuation never restarts text the composer already holds.
  if (typed.endsWith(line)) return ''
  for (let overlap = Math.min(line.length, typed.length); overlap > 0; overlap -= 1) {
    if (typed.endsWith(line.slice(0, overlap))) {
      const rest = line.slice(overlap)
      if (rest === '') return ''
      return finish(rest, typed, limit)
    }
  }
  return finish(line, typed, limit)
}

function finish(text, typed, limit) {
  const single = oneSentence(text)
  if (single === '') return ''
  return fitToLimit(single, limit)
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
