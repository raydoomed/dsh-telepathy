/**
 * Word lists for the draft rules. Data only: the parsing lives in
 * `protocol.js`, the vocabulary lives here, so a rule and its vocabulary are
 * never edited in two places.
 */

/**
 * A draft addressed to the assistant ("帮我看看…", "please…") is a request to
 * send, not text to finish — predicting the assistant's answer would be
 * nonsense. English openers are unambiguous; Chinese openers are common inside
 * sentences written for someone else, so they only count when the draft also
 * addresses 你/您 or ends as a question.
 */
export const ASSISTANT_REQUEST = {
  englishOpeners: /^(please|can you|could you)\b/i,
  chineseOpeners: [
    '帮我',
    '帮忙',
    '请',
    '麻烦',
    '能否',
    '能不能',
    '可以帮我',
    '给我',
    '你能',
    '您能',
    '你能不能',
  ],
  /** Cue that a Chinese opener is aimed at the assistant. */
  addressedToAssistant: /[你您]|吗\s*$|[？?]\s*$/,
}

/**
 * Phrases a model uses when it talks about the task instead of finishing the
 * draft ("不需要补全", "nothing to add"). A continuation containing one is an
 * explanation, not a continuation.
 */
export const META_COMMENTARY = [
  '不需要补全',
  '不需要补充',
  '完整的句子',
  '已经完整',
  '返回空',
  '空字符串',
  'empty string',
  'nothing to add',
  'no completion',
  'reply with',
  'do not need',
  'does not need',
  '完整的请求',
  '应输出空',
  '输出空字符串',
  '按规则',
  '这个draft',
  'draft 是',
]

/**
 * Scaffolding the harness injects into what looks like a user turn. A
 * continuation trained on reminders instead of on the person's own words
 * learns nothing about the person, so the reader strips these first.
 */
export const HARNESS_INJECTION = {
  tags: [
    'system-reminder',
    'relevant-memories',
    'goal_round',
    'available_skills',
    'scene-navigation',
    'memory-tools-guide',
    'user-persona',
    'aegis_dsh_routing_bootstrap',
  ],
  lines: [
    /^Time sampled while[^\n]*/gm,
    /^Browser time zone for this request:[^\n]*/gm,
    /^Current local time:?[^\n]*/gm,
    /^当前本地时间：[^\n]*/gm,
    /^距本会话上一条消息已过去[^\n]*/gm,
    /^Elapsed since[^\n]*/gm,
    /^Current DSH file policy:[^\n]*/gm,
    /^Current working directory:[^\n]*/gm,
    /^Approval prompts are disabled[^\n]*/gm,
    /^You are the root agent[^\n]*/gm,
  ],
}

/**
 * How the memory lines are shared out. Without a floor per type, one loud type
 * (usually `instruction`, whose scores sit in the 90s) takes every slot and the
 * model never learns who it is talking to.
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
