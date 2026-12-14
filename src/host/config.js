/**
 * The plugin's whole configuration surface.
 *
 * Every tunable lives here — nothing behavioural is hard-coded in the modules
 * below. The same schema backs both the DSH settings form (fields marked
 * `volatile` are editable without remounting the plugin) and the defaults this
 * module resolves when the user has never opened that form.
 */
import z from '@deepseek-ai/schemastery'
import { DEFAULT_QUOTA, parseQuota } from '../shared/lexicon.js'
import { LIMITS } from '../shared/protocol.js'

/** Values used when the user has not configured a field. */
export const DEFAULT_CONFIG = {
  /** `provider/model`; empty means "the model the user configured in DSH". */
  model: '',
  /** Override the memory database path; empty means the conventional one. */
  memoryDb: '',
  /** Extra memory files or directories to read on top of the discovered ones. */
  memoryPaths: [],
  /** How many memory lines reach the prompt. */
  memoryLimit: 12,
  /** One memory line is one sentence of this length. */
  memoryLineChars: 200,
  /** How long the parsed memory pool is reused. */
  memoryCacheMs: 60000,
  /** Type quota, `type:lines` pairs separated by commas (see lexicon.js). */
  quota: DEFAULT_QUOTA,
  /** Recent messages of the live session that steer the continuation. */
  conversationMessages: 6,
  /** How much of one conversation message is kept. */
  conversationMessageChars: 400,
  /** Drafts shorter than this never reach the model. */
  minDraftChars: LIMITS.minDraft,
  /** A pasted draft is clipped to its tail of this length. */
  maxDraftChars: LIMITS.maxDraft,
  /** A hint longer than this is not a hint. */
  maxPredictionChars: LIMITS.maxPrediction,
  /** Earlier sentences the client saw the user finish on this page. */
  historyMessages: LIMITS.historyMessages,
  /** How much of one earlier sentence is kept. */
  historyChars: LIMITS.historyChars,
  /** One completion attempt never runs longer than this. */
  callTimeoutMs: LIMITS.callTimeoutMs,
  /** 0 means: derive it from maxPredictionChars, so nobody has to convert tokens by hand. */
  maxTokens: 0,
  /** Sampling temperature for the continuation. */
  temperature: 0.7,
  /** Debounce before the client asks the host, in milliseconds. */
  debounceMs: 2000,
}

/**
 * Config schema. `volatile` marks each field as live-editable through the
 * settings service; the fields that only matter before a reload keep their
 * plain form.
 */
export const Config = z.object({
  model: z.string().default(DEFAULT_CONFIG.model).description('provider/model；留空则使用 DSH 当前配置的模型').volatile(),
  memoryDb: z.string().default(DEFAULT_CONFIG.memoryDb).description('记忆库路径覆盖；留空读取 ~/.dsh/memory/memory.db').volatile(),
  memoryPaths: z.array(z.string()).default([...DEFAULT_CONFIG.memoryPaths]).description('额外记忆文件或目录').volatile(),
  memoryLimit: z.number().default(DEFAULT_CONFIG.memoryLimit).description('送进提示词的记忆行数').volatile(),
  memoryLineChars: z.number().default(DEFAULT_CONFIG.memoryLineChars).description('单条记忆保留的字数').volatile(),
  memoryCacheMs: z.number().default(DEFAULT_CONFIG.memoryCacheMs).description('记忆池缓存毫秒数').volatile(),
  quota: z.string().default(DEFAULT_CONFIG.quota).description('记忆类型配额，如 persona1,episodic2').volatile(),
  conversationMessages: z.number().default(DEFAULT_CONFIG.conversationMessages).description('最近会话消息条数').volatile(),
  conversationMessageChars: z.number().default(DEFAULT_CONFIG.conversationMessageChars).description('单条会话消息保留的字数').volatile(),
  minDraftChars: z.number().default(DEFAULT_CONFIG.minDraftChars).description('少于此字数的草稿不预测').volatile(),
  maxDraftChars: z.number().default(DEFAULT_CONFIG.maxDraftChars).description('草稿超过此长度只取尾部').volatile(),
  maxPredictionChars: z.number().default(DEFAULT_CONFIG.maxPredictionChars).description('续写最多字数').volatile(),
  historyMessages: z.number().default(DEFAULT_CONFIG.historyMessages).description('本页最近说完的句子条数').volatile(),
  historyChars: z.number().default(DEFAULT_CONFIG.historyChars).description('单句参考保留的字数').volatile(),
  callTimeoutMs: z.number().default(DEFAULT_CONFIG.callTimeoutMs).description('单次预测超时毫秒数').volatile(),
  maxTokens: z.number().default(DEFAULT_CONFIG.maxTokens).description('模型单次生成的 token 上限；0 = 按续写字数自动估算').volatile(),
  temperature: z.number().default(DEFAULT_CONFIG.temperature).description('采样温度').volatile(),
  debounceMs: z.number().default(DEFAULT_CONFIG.debounceMs).description('输入防抖毫秒数（最低 1000，旧的更小值会被抬到 1000）').volatile(),
})

/** A volatile field parses to a reference wrapper; plain values pass through. */
function unwrap(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
}

function finiteNumber(value, fallback, { min = 0, max = Number.POSITIVE_INFINITY } = {}) {
  const number = Number(unwrap(value))
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback
}

/**
 * Turn whatever the loader handed `apply()` into plain values with defaults.
 * Accepts both a parsed config (volatile wrappers) and a raw patch object.
 */
export function resolveConfig(config) {
  const source = config && typeof config === 'object' ? config : {}
  const pick = (key) => (Object.prototype.hasOwnProperty.call(source, key) ? unwrap(source[key]) : undefined)

  const paths = pick('memoryPaths')
  const model = pick('model')
  const memoryDb = pick('memoryDb')
  const quota = pick('quota')

  return {
    model: typeof model === 'string' ? model : DEFAULT_CONFIG.model,
    memoryDb: typeof memoryDb === 'string' ? memoryDb : DEFAULT_CONFIG.memoryDb,
    memoryPaths: Array.isArray(paths) ? paths.filter((path) => typeof path === 'string' && path !== '') : [],
    memoryLimit: Math.trunc(finiteNumber(pick('memoryLimit'), DEFAULT_CONFIG.memoryLimit, { min: 1, max: 200 })),
    memoryLineChars: Math.trunc(finiteNumber(pick('memoryLineChars'), DEFAULT_CONFIG.memoryLineChars, { min: 20, max: 2000 })),
    memoryCacheMs: Math.trunc(finiteNumber(pick('memoryCacheMs'), DEFAULT_CONFIG.memoryCacheMs, { min: 0, max: 3_600_000 })),
    quota: parseQuota(typeof quota === 'string' ? quota : DEFAULT_CONFIG.quota),
    conversationMessages: Math.trunc(
      finiteNumber(pick('conversationMessages'), DEFAULT_CONFIG.conversationMessages, { min: 0, max: 100 }),
    ),
    conversationMessageChars: Math.trunc(
      finiteNumber(pick('conversationMessageChars'), DEFAULT_CONFIG.conversationMessageChars, { min: 20, max: 4000 }),
    ),
    minDraftChars: Math.trunc(finiteNumber(pick('minDraftChars'), DEFAULT_CONFIG.minDraftChars, { min: 1, max: 1000 })),
    maxDraftChars: Math.trunc(finiteNumber(pick('maxDraftChars'), DEFAULT_CONFIG.maxDraftChars, { min: 20, max: 100_000 })),
    maxPredictionChars: Math.trunc(
      finiteNumber(pick('maxPredictionChars'), DEFAULT_CONFIG.maxPredictionChars, { min: 8, max: 1000 }),
    ),
    historyMessages: Math.trunc(finiteNumber(pick('historyMessages'), DEFAULT_CONFIG.historyMessages, { min: 0, max: 50 })),
    historyChars: Math.trunc(finiteNumber(pick('historyChars'), DEFAULT_CONFIG.historyChars, { min: 20, max: 2000 })),
    callTimeoutMs: Math.trunc(finiteNumber(pick('callTimeoutMs'), DEFAULT_CONFIG.callTimeoutMs, { min: 500, max: 120_000 })),
    maxTokens: Math.trunc(finiteNumber(pick('maxTokens'), DEFAULT_CONFIG.maxTokens, { min: 0, max: 100_000 })),
    temperature: finiteNumber(pick('temperature'), DEFAULT_CONFIG.temperature, { min: 0, max: 2 }),
    // Old patches may still say 280: lift them instead of rejecting the boot.
    debounceMs: Math.max(
      1000,
      Math.trunc(finiteNumber(pick('debounceMs'), DEFAULT_CONFIG.debounceMs, { min: 0, max: 60_000 })),
    ),
  }
}
