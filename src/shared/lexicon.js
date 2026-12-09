/**
 * Memory layout: how many lines each kind of memory may take. Data only — the
 * reader in `context.js` does the selecting.
 *
/**
 * Twelve seats, one bucket per kind of work a person brings to a composer.
 * Without a floor per type, one loud type (usually `instruction`, whose scores
 * sit in the 90s) takes every slot and the model never learns who it is
 * talking to. A bucket with no candidates gives its seats back to priority.
 */
/**
 * Twelve seats, one bucket per kind of work a person brings to a composer:
 * who they are, how they talk, how they decide, what they make, what they know
 * about their own projects, the tools they reach for, and what happened lately.
 * Chat is one bucket, not the whole table: office, code, writing, images and
 * video each keep a seat instead of losing to whichever type scores highest.
 * A bucket with no candidates gives its seats back to priority order.
 */
export const MEMORY_QUOTA = [
  { type: 'persona', lines: 1 }, // identity: name, role, relationship
  { type: 'user_communication', lines: 1 }, // how they want to be answered
  { type: 'user_behavior', lines: 1 }, // habits and decision style
  { type: 'user_hobby', lines: 1 }, // taste: writing, images, music, video
  { type: 'instruction', lines: 2 }, // standing rules and boundaries
  { type: 'work_fact', lines: 2 }, // project, stack, environment facts
  { type: 'work_method', lines: 1 }, // how this person gets work done
  { type: 'work_artifact', lines: 1 }, // documents, decks, files, formats
  { type: 'tool_experience', lines: 1 }, // the tools they actually reach for
  { type: 'episodic', lines: 1 }, // what happened, and when
]

/** One type may not take more than this many lines while others wait. */
export const MEMORY_MAX_PER_TYPE = 4

/** The quota as the settings field shows it: `type:lines` pairs, comma separated. */
export const DEFAULT_QUOTA = MEMORY_QUOTA.map((slot) => `${slot.type}${slot.lines}`).join(',')

/**
 * Parse the settings string back into slots. Accepts `persona1` or `persona:1`,
 * ignores junk, and falls back to the shipped quota when nothing parses.
 * @returns {{ type: string, lines: number }[]}
 */
export function parseQuota(text) {
  if (typeof text !== 'string' || text.trim() === '') return [...MEMORY_QUOTA]
  const slots = []
  for (const chunk of text.split(',')) {
    const match = /^\s*([a-z_]+)\s*[:=]?\s*(\d+)\s*$/i.exec(chunk)
    if (!match) continue
    const lines = Number(match[2])
    if (!Number.isFinite(lines) || lines < 0) continue
    slots.push({ type: match[1].toLowerCase(), lines: Math.trunc(lines) })
  }
  return slots.length > 0 ? slots : [...MEMORY_QUOTA]
}
