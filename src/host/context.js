/**
 * What the plugin knows before the user finishes typing.
 *
 * Two sources, both local and read-only:
 *  - the conversation this session already has (the host's own derived
 *    message history), so the hint matches what is being talked about;
 *  - the long-term memory store, when a memory plugin keeps one on disk, so
 *    the hint leans on what the user is like instead of guessing.
 *
 * Every read is bounded and cached: a prediction must never wait on a slow
 * filesystem or a huge transcript.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { clipAtBoundary } from '../shared/protocol.js'
import { MEMORY_MAX_PER_TYPE, MEMORY_QUOTA } from '../shared/lexicon.js'

export const CONTEXT_LIMITS = {
  messages: 6,
  messageChars: 400,
  memoryLines: 12,
  memoryLineChars: 200,
  cacheMs: 60_000,
}

/** One memory file is read whole, so a runaway log must not be: bytes first. */
const MEMORY_FILE_MAX_BYTES = 256 * 1024
/** A single memory read may spend this much on file text, however many match. */
const MEMORY_READ_MAX_BYTES = 4 * 1024 * 1024

/**
 * Read a text file only when it fits the per-file cap and the read's remaining
 * byte budget. Memory files are other plugins' output: an unbounded sync read
 * would block every session on the host loop.
 */
function readMemoryText(file, budget) {
  try {
    const size = statSync(file).size
    if (size > MEMORY_FILE_MAX_BYTES || size > budget.left) return null
    const source = readFileSync(file, 'utf8')
    budget.left -= size
    return source
  } catch {
    return null
  }
}

/**
 * Slots reserved before anything else is considered. Without these a single
 * loud type (usually `instruction`, whose scores sit in the 90s) takes every
 * slot and the model never learns who it is talking to.
 */

/** Text blocks of one derived message, flattened. */


/**
 * Some hosts wrap their own injections in angle-bracket blocks inside a user
 * turn. Those blocks are envelope, whatever their wording; what is left is what
 * the person typed. Message-level injections are dropped earlier, by the
 * provenance the host records for each message.
 */
const ENVELOPE_TAG = /^<([a-z][a-z0-9_-]*)\b[^>]*>[\s\S]*?<\/\1>/i

function stripEnvelope(text) {
  let out = text.trim()
  for (;;) {
    const match = ENVELOPE_TAG.exec(out)
    if (!match) break
    out = out.slice(match[0].length).trim()
  }
  return out.trim()
}

function messageText(message) {
  const content = message?.content
  const raw = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
        .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n')
      : ''
  return stripEnvelope(raw).replace(/\s+/g, ' ').trim()
}

/**
 * Keep both ends of a long message: the last lines are where the person says
 * what they want next, and keeping only the opening line left the model
 * reading the assistant's introduction instead of the point.
 */

/** The session's own transcript, oldest first, bounded. */
export function readConversation(sessions, sessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return []
  if (typeof sessions?.get !== 'function') return []
  const session = sessions.get(sessionId)
  if (!session || typeof session.deriveMessages !== 'function') return []
  let messages = []
  try {
    messages = session.deriveMessages()
  } catch {
    return []
  }
  const max = options.messages ?? CONTEXT_LIMITS.messages
  const maxChars = options.messageChars ?? CONTEXT_LIMITS.messageChars
  // Walk backwards so injected records never take the six slots: only messages
  // that survive the provenance filter count toward the limit, and the line
  // still ends at the most recent exchange.
  const picked = []
  for (let index = messages.length - 1; index >= 0 && picked.length < max; index -= 1) {
    const message = messages[index]
    const role = message?.role
    // The dialogue line, both sides: a greeting answers something the assistant
    // said a minute ago, which no single user line can show. The assistant side
    // is background only, so it gets a shorter clip.
    if (role !== 'user' && role !== 'assistant') continue
    // The host records who produced a message. Anything it injected (clock
    // lines, recalled memory, skills, heartbeats) is not something this person
    // typed, so provenance — not its wording — decides what is dropped.
    const source = message?.source?.kind
    if (role === 'user' && typeof source === 'string' && source !== 'user') continue
    const text = messageText(message).trim()
    if (text === '') continue
    const clip = role === 'assistant' ? Math.min(maxChars, 200) : maxChars
    const turn = { role, text: clipAtBoundary(text, clip, 'middle') }
    if (typeof source === 'string') turn.source = source
    picked.push(turn)
  }
  picked.reverse()
  // One entry per speaker in a row: a turn the host split across steps is still
  // one turn, and the reader wants the exchange, not the bookkeeping.
  const merged = []
  for (const turn of picked) {
    const last = merged[merged.length - 1]
    if (last && last.role === turn.role) last.text = `${last.text}\n${turn.text}`
    else merged.push(turn)
  }
  // The line reads as the person speaking first and last: a leftover leading
  // assistant turn is background the next user line already answers.
  if (merged[0]?.role === 'assistant') merged.shift()
  return merged
}

/** Front matter of one `.memory.md` record: only the few keys we use. */
function parseRecord(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source)
  if (!match) return null
  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const key = /^(\w+):\s*(.*)$/.exec(line)
    if (!key) continue
    meta[key[1]] = key[2].replace(/^["']|["']$/g, '').trim()
  }
  const body = match[2].replace(/\s+/g, ' ').trim()
  if (body === '') return null
  return { meta, body }
}

/** A usable score, or zero: NaN would make the comparator return NaN. */
function scoreOf(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

/**
 * Deterministic order: score first, then type and body so equal scores never
 * depend on which directory the filesystem happened to list first.
 */
function compareRecords(a, b) {
  if (b.priority !== a.priority) return b.priority - a.priority
  if (a.type !== b.type) return a.type < b.type ? -1 : 1
  if (a.body === b.body) return 0
  return a.body < b.body ? -1 : 1
}

/** Where the SQLite-backed memory plugins keep their database. */
function memoryDbPath() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'memory', 'memory.db')
}

/**
 * Open a memory database read-only, without ever touching the host's copy.
 * `node:sqlite` is built in on Node 22+; if the runtime lacks it (Electron
 * builds without the flag) the hint simply does without database records.
 */
function openMemoryDb(dbPath) {
  if (!existsSync(dbPath)) return null
  const require = createRequire(import.meta.url)
  let DatabaseSync
  try {
    ;({ DatabaseSync } = require('node:sqlite'))
  } catch {
    return null
  }
  try {
    return new DatabaseSync(dbPath, { readOnly: true })
  } catch {
    return null
  }
}

/**
 * Records from a memory database, so a user of `dsh-memory` (SQLite) or of
 * `dsh-prime-memory` (which also keeps an indexed copy) is not left empty.
 *
 * Two known shapes, both read defensively: only the columns we need, and a
 * missing table is not an error. Unknown schemas are ignored rather than
 * guessed at.
 */
export function readMemoryDb(dbPath = memoryDbPath(), options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars
  const db = openMemoryDb(dbPath)
  if (db === null) return []
  const records = []
  try {
    const tables = new Set(
      db
        .prepare("select name from sqlite_master where type = 'table'")
        .all()
        .map((row) => row.name),
    )
    if (tables.has('memories')) {
      // dsh-memory: text, tags, pinned, updated_at
      for (const row of db
        .prepare('select text, tags, pinned from memories order by pinned desc, updated_at desc limit 500')
        .all()) {
        const body = clipAtBoundary(
          String(row.text ?? '')
            .replace(/\s+/g, ' ')
            .trim(),
          maxChars,
          'head',
        )
        if (body === '') continue
        const tag = String(row.tags ?? '').split(',')[0].trim()
        records.push({
          type: tag === '' ? 'memory' : tag.toLowerCase(),
          priority: row.pinned ? 96 : 60,
          body,
        })
      }
    }
    if (tables.has('l1_records')) {
      // dsh-prime-memory index: content, type, priority, validity window
      for (const row of db
        .prepare(
          "select content, type, priority from l1_records where valid_to is null or valid_to = '' order by priority desc limit 500",
        )
        .all()) {
        const body = clipAtBoundary(
          String(row.content ?? '')
            .replace(/\s+/g, ' ')
            .trim(),
          maxChars,
          'head',
        )
        if (body === '') continue
        records.push({
          type: String(row.type ?? '').toLowerCase() || 'memory',
          priority: scoreOf(row.priority),
          body,
        })
      }
    }
  } catch {
    // A locked or foreign database is not worth failing a prediction over.
  } finally {
    try {
      db.close()
    } catch {
      // ignore
    }
  }
  return records
}

/** Directories a memory plugin is known to write to, with a depth budget. */
function memoryFileRoots(rootDir, options) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const cwd = process.cwd()
  const roots = [
    { dir: rootDir, depth: 2 },
    { dir: join(home, 'memory'), depth: 2 },
    { dir: home, depth: 0 },
    { dir: join(cwd, '.dsh', 'memory'), depth: 3 },
    { dir: join(cwd, '.dsh-meow'), depth: 2 },
    { dir: join(cwd, '.plugins', 'memory'), depth: 3 },
  ]
  for (const extra of options.paths ?? []) {
    if (typeof extra === 'string' && extra !== '') roots.push({ dir: extra, depth: 3 })
  }
  const seen = new Set()
  return roots.filter((root) => {
    if (seen.has(root.dir)) return false
    seen.add(root.dir)
    return existsSync(root.dir)
  })
}

/** Directories that never hold memories and can be huge. */
function skipDir(name) {
  return name === 'node_modules' || name === '.git' || name === 'dist' || name === 'snapshots'
}

/** Every file under `dir` within `depth` levels, bounded. */
function walkFiles(dir, depth, limit = 200) {
  const files = []
  const stack = [[dir, depth]]
  while (stack.length > 0 && files.length < limit) {
    const [current, left] = stack.pop()
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (files.length >= limit) break
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (left > 0 && !skipDir(entry.name)) stack.push([full, left - 1])
      } else if (entry.isFile()) {
        files.push(full)
      }
    }
  }
  return files
}

/** Only files a memory plugin would own are parsed as memory. */
function looksLikeMemoryFile(file) {
  const name = basename(file)
  if (name.endsWith('.memory.md')) return true
  if (/^(memory|MEMORY)\.md$/.test(name)) return true
  return /(^|[\\/])memory([\\/]|$)/i.test(file)
}

/**
 * A plain Markdown memory file: short blocks and bullet lists. Headings, code
 * fences and quotes are structure, not remembered facts.
 */
function markdownBlocks(source) {
  const out = []
  for (const raw of source.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const lines = raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    if (lines.length === 0) continue
    const first = lines[0]
    if (first.startsWith('#') || first.startsWith('```') || first.startsWith('>')) continue
    if (lines.every((line) => /^[-*+]\s+/.test(line))) {
      for (const line of lines) out.push(line.replace(/^[-*+]\s+/, ''))
      continue
    }
    out.push(lines.join(' '))
  }
  return out
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 8 && line.length <= 400)
}

/**
 * Markdown memories from every known layout:
 *  - `.memory.md` with front matter (prime-memory projection), score from the
 *    record, type from the folder it lives in;
 *  - plain `MEMORY.md` / `memory.md` / files inside a `memory` folder (jipika,
 *    icex, tide, longterm, jacklika vault), one record per block or bullet.
 */
export function readMemoryFiles(roots, options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars
  const records = []
  const visited = new Set()
  const budget = { left: MEMORY_READ_MAX_BYTES }
  for (const root of roots) {
    for (const file of walkFiles(root.dir, root.depth)) {
      if (visited.has(file)) continue
      visited.add(file)
      const name = basename(file)
      // `_index.md` is the per-type table of contents, not a memory itself.
      if (!file.endsWith('.md') || !looksLikeMemoryFile(file) || name.startsWith('_') || /readme|changelog|license/i.test(name)) continue
      const source = readMemoryText(file, budget)
      if (source === null) continue
      const type = basename(dirname(file)).toLowerCase() || 'memory'
      if (file.endsWith('.memory.md') || source.startsWith('---')) {
        const record = parseRecord(source)
        if (!record || record.meta.retired === 'true') continue
        const recordType = (record.meta.type || type).toLowerCase()
        records.push({
          type: recordType === '' ? 'memory' : recordType,
          priority: scoreOf(record.meta.priority),
          body: clipAtBoundary(record.body, maxChars, 'head'),
        })
        continue
      }
      // A plain file: the folder it lives in is the type when it has one,
      // otherwise the file stem (MEMORY.md → memory).
      const parent = basename(dirname(file)).toLowerCase()
      const stem = basename(file, '.md').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'memory'
      const plainType = parent === 'memory' || parent === 'memories' || parent.startsWith('.') ? stem : parent
      for (const body of markdownBlocks(source)) {
        records.push({ type: plainType === '' ? 'memory' : plainType, priority: 70, body: clipAtBoundary(body, maxChars, 'head') })
      }
    }
  }
  return records
}

/**
 * JSONL memories (@restregular/dsh-memory): one JSON object per line, with the
 * fact under one of the usual field names. Unknown lines are skipped, not
 * guessed at.
 */
export function readMemoryJsonl(roots, options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars
  const fields = ['text', 'content', 'body', 'memory', 'note', 'value', 'summary']
  const records = []
  const visited = new Set()
  const budget = { left: MEMORY_READ_MAX_BYTES }
  for (const root of roots) {
    for (const file of walkFiles(root.dir, root.depth)) {
      if (visited.has(file) || !file.endsWith('.jsonl')) continue
      visited.add(file)
      const source = readMemoryText(file, budget)
      if (source === null) continue
      for (const line of source.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        let parsed
        try {
          parsed = JSON.parse(trimmed)
        } catch {
          continue
        }
        if (parsed === null || typeof parsed !== 'object') continue
        const body = fields.map((field) => parsed[field]).find((value) => typeof value === 'string')
        if (typeof body !== 'string') continue
        const text = clipAtBoundary(body.replace(/\s+/g, ' ').trim(), maxChars, 'head')
        if (text === '') continue
        records.push({
          type: String(parsed.type ?? 'memory').toLowerCase() || 'memory',
          priority: scoreOf(parsed.priority ?? 65),
          body: text,
        })
      }
    }
  }
  return records
}

/** Every memory database the known plugins use on this host. */
export function memoryDbFiles(options = {}) {
  if (options.dbPath === null) return []
  if (typeof options.dbPath === 'string' && options.dbPath !== '') return [options.dbPath]
  const files = new Set([memoryDbPath()])
  const base = dirname(memoryDbPath())
  for (const file of walkFiles(base, 2, 40)) {
    if (file.endsWith('.db')) files.add(file)
  }
  const cwd = process.cwd()
  for (const dir of [join(cwd, '.dsh', 'memory'), join(cwd, '.dsh-meow')]) {
    for (const file of walkFiles(dir, 1, 20)) {
      if (file.endsWith('.db')) files.add(file)
    }
  }
  return [...files].filter((file) => existsSync(file))
}

/**
 * The long-term memory lines that go into the prompt.
 *
 * Two passes so the hint is not monolingual: first the reserved slots
 * (MEMORY_QUOTA), then the highest-priority leftovers, with a per-type cap so
 * one chatty type cannot drown the rest. Every line is tagged with its type,
 * because "the user said X about themselves" and "the assistant must do Y"
 * carry very different weight.
 */
export function readMemory(rootDir = memoryRoot(), options = {}) {
  const limit = options.limit ?? CONTEXT_LIMITS.memoryLines
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars
  // Only the default store gets the database sidecar read automatically: a
  // caller that points at another directory gets exactly what it asked for.
  const dbPath = options.dbPath !== undefined ? options.dbPath : rootDir === memoryRoot() ? memoryDbPath() : null
  let types = []
  try {
    types = readdirSync(rootDir, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith('.'),
    )
  } catch {
    types = []
  }

  const records = []
  const seen = new Map()
  const budget = { left: MEMORY_READ_MAX_BYTES }
  const keyOf = (body) => body.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()
  const MERGE_PREFIX = 600
  // Same fact recorded twice: identical after stripping punctuation, or one
  // recording being an opening-length prefix of the other (a shorter copy of
  // the same note). The longer copy wins, because it carries more of the fact.
  const add = (record) => {
    const key = keyOf(record.body)
    // clipAtBoundary may keep one extra character for the ellipsis; the line
    // budget is a hard ceiling, so give the clip one seat less.
    const body = record.body.length <= maxChars ? record.body : clipAtBoundary(record.body, maxChars - 1, 'head')
    const hit = seen.get(key)
    if (hit !== undefined) {
      if (record.body.length > records[hit].body.length) records[hit] = { ...record, body }
      return
    }
    for (const [other, index] of seen) {
      if (!key.startsWith(other) && !other.startsWith(key)) continue
      if (record.body.length > records[index].body.length) {
        records[index] = { ...record, body }
        seen.delete(other)
        seen.set(key, index)
      }
      return
    }
    // A later distillation of the same note: same opening, extra tail.
    for (const [other, index] of seen) {
      if (records[index].type !== record.type) continue
      const shared = Math.min(other.length, key.length, MERGE_PREFIX)
      if (shared < MERGE_PREFIX || other.slice(0, shared) !== key.slice(0, shared)) continue
      if (record.body.length > records[index].body.length) {
        records[index] = { ...record, body }
        seen.delete(other)
        seen.set(key, index)
      }
      return
    }
    seen.set(key, records.length)
    records.push({ ...record, body })
  }
  for (const type of types) {
    let files
    try {
      files = readdirSync(join(rootDir, type.name))
    } catch {
      continue
    }
    for (const file of files) {
      if (!file.endsWith('.memory.md')) continue
      const source = readMemoryText(join(rootDir, type.name, file), budget)
      if (source === null) continue
      try {
        const record = parseRecord(source)
        if (!record || record.meta.retired === 'true') continue
        add({ type: type.name, priority: scoreOf(record.meta.priority), body: record.body })
      } catch {
        // One unreadable record must not cost the whole hint.
      }
    }
  }

  // Databases come last so the markdown files win a tie: they are the store
  // the file-based memory plugin treats as canonical, the database is the
  // derived index next to it.
  for (const record of dbPath === null ? [] : readMemoryDb(dbPath, { chars: Number.MAX_SAFE_INTEGER })) {
    add(record)
  }

  // The other memory plugins keep their facts somewhere else: plain Markdown
  // files, JSONL logs, or their own SQLite file. Whichever of them is installed,
  // the hint should read it — the user should not need to know the format.
  // A caller that points at its own directory gets exactly that directory.
  const customRoot = rootDir !== memoryRoot()
  const fileRoots = customRoot
    ? [{ dir: rootDir, depth: 2 }, ...(options.paths ?? []).map((dir) => ({ dir, depth: 3 }))]
    : memoryFileRoots(rootDir, options)
  for (const record of readMemoryFiles(fileRoots, { chars: maxChars })) add(record)
  for (const record of readMemoryJsonl(fileRoots, { chars: maxChars })) add(record)
  const dbFiles =
    options.dbPath !== undefined
      ? options.dbPath === null
        ? []
        : [options.dbPath]
      : customRoot
        ? [] // a caller with its own folder is not asking for the host's databases
        : memoryDbFiles(options)
  for (const path of dbFiles) {
    if (path === dbPath) continue
    for (const record of readMemoryDb(path, { chars: Number.MAX_SAFE_INTEGER })) add(record)
  }

  records.sort(compareRecords)
  const quota = Array.isArray(options.quota) && options.quota.length > 0 ? options.quota : MEMORY_QUOTA
  const maxPerType = options.maxPerType ?? MEMORY_MAX_PER_TYPE

  const picked = []
  const byType = new Map()
  const countOf = (type) => byType.get(type) ?? 0
  const take = (record) => {
    picked.push(`[${record.type}] ${record.body}`)
    byType.set(record.type, countOf(record.type) + 1)
  }
  const taken = new Set()

  for (const slot of quota) {
    for (const record of records) {
      if (countOf(slot.type) >= slot.lines) break
      if (record.type !== slot.type || taken.has(record)) continue
      taken.add(record)
      take(record)
    }
  }

  for (const record of records) {
    if (picked.length >= limit) break
    if (taken.has(record)) continue
    if (countOf(record.type) >= maxPerType) continue
    taken.add(record)
    take(record)
  }

  // Only one type is left unclaimed: the cap would leave slots empty for no
  // one's benefit, so relax it. With two or more types waiting, the cap is the
  // point and the empty slots stay empty.
  const leftTypes = new Set()
  for (const record of records) {
    if (taken.has(record)) continue
    leftTypes.add(record.type)
    if (leftTypes.size > 1) break
  }
  if (leftTypes.size <= 1) {
    for (const record of records) {
      if (picked.length >= limit) break
      if (taken.has(record)) continue
      taken.add(record)
      take(record)
    }
  }

  return picked.slice(0, limit)
}

/** Where the memory plugin keeps its records on this host. */
export function memoryRoot() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'memory', 'memories')
}

/**
 * A small facade the route table talks to: transcript + memory, both cached
 * for a minute so typing never pays for them on every keystroke.
 */
export function createContextReader({
  sessions,
  memoryDir = memoryRoot(),
  memoryDb = memoryDbPath(),
  memoryPaths = [],
  memoryLimit = CONTEXT_LIMITS.memoryLines,
  memoryChars = CONTEXT_LIMITS.memoryLineChars,
  quota = MEMORY_QUOTA,
  maxPerType = MEMORY_MAX_PER_TYPE,
  messages = CONTEXT_LIMITS.messages,
  messageChars = CONTEXT_LIMITS.messageChars,
  cacheMs = CONTEXT_LIMITS.cacheMs,
} = {}) {
  let memoryCache = { at: 0, lines: [] }
  return {
    conversation(sessionId) {
      return readConversation(sessions, sessionId, { messages, messageChars })
    },
    memory() {
      const now = Date.now()
      if (now - memoryCache.at < cacheMs) return memoryCache.lines
      memoryCache = {
        at: now,
        lines: readMemory(memoryDir, {
          dbPath: memoryDb,
          paths: memoryPaths,
          limit: memoryLimit,
          chars: memoryChars,
          quota,
          maxPerType,
        }),
      }
      return memoryCache.lines
    },
  }
}
