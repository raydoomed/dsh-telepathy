/**
 * Resolve a call, stream a completion, return a hint the composer can paint.
 *
 * Three rules shape this module: nothing here throws past its own boundary (a
 * prediction is optional; a broken provider must not break typing), every
 * attempt has a deadline, because a late hint is worse than no hint, and the
 * model is the user's own configured one unless they pinned another.
 */
import { LIMITS, cleanPrediction, normalizeModel } from '../shared/protocol.js'
import { streamPrediction } from './predict.js'
import { CONTEXT_LIMITS } from './context.js'

/** Cheapest reasoning first: thinking is what makes a 1s hint take 2.5s. */
const EFFORT_CANDIDATES = ['minimal', 'low', undefined]

/** Mirrors DEFAULT_CONFIG.temperature in `config.js`: guessing intent needs
 *  sampling room, and 0.2 only ever reproduced the most literal next words. */
const CALL_CONFIG = { temperature: 0.7 }

/** Rough token budget for a continuation of `chars` characters: Chinese runs about two tokens a character, plus a little room for the model's own preamble. */
function tokenBudget(chars) {
  return Math.max(240, Math.ceil(chars * 2.4))
}

/** How the plugin is configured right now: every number comes from the user. */
function settingsOf(configured) {
  const source = configured && typeof configured === 'object' ? configured : {}
  return {
    model: typeof source.model === 'string' ? source.model : '',
    minDraft: Number.isFinite(source.minDraftChars) ? source.minDraftChars : undefined,
    maxDraft: Number.isFinite(source.maxDraftChars) ? source.maxDraftChars : undefined,
    maxPrediction: Number.isFinite(source.maxPredictionChars) ? source.maxPredictionChars : undefined,
    timeoutMs: Number.isFinite(source.callTimeoutMs) ? source.callTimeoutMs : undefined,
    maxTokens: Number.isFinite(source.maxTokens) && source.maxTokens > 0 ? source.maxTokens : undefined,
    temperature: Number.isFinite(source.temperature) ? source.temperature : CALL_CONFIG.temperature,
    memoryMessages: Number.isFinite(source.conversationMessages) ? source.conversationMessages : undefined,
    memoryLimit: Number.isFinite(source.memoryLimit) ? source.memoryLimit : undefined,
    messageChars: Number.isFinite(source.conversationMessageChars) ? source.conversationMessageChars : undefined,
  }
}

/**
 * Pick the model to ask: an explicit per-request override wins, then the
 * plugin config (`config.model`), then the model the user configured in DSH.
 */
export function resolveModel(selection, override, configured) {
  const preferred = normalizeModel(override) ?? normalizeModel(configured)
  if (preferred !== undefined) {
    const parts = preferred.split('/')
    return parts.length === 2
      ? { provider: parts[0], model: parts[1] }
      : { provider: selection?.provider ?? 'unknown', model: preferred }
  }
  if (selection && typeof selection.provider === 'string' && selection.provider !== '') {
    return { provider: selection.provider, model: selection.model }
  }
  return { provider: 'unknown', model: 'unknown' }
}

/** A cancelled or timed-out attempt is not something another effort can fix. */
function isAbort(error) {
  // Name, not instanceof: a DOMException from the fetch/stream abort is not an
  // Error in every realm, and a cross-realm error never is.
  const name = error && typeof error === 'object' ? error.name : undefined
  return name === 'AbortError' || name === 'TimeoutError'
}

function describe(error) {
  return String(error instanceof Error ? error.message : error)
}

/** The model route this plugin would use right now, for status/debug pages. */
export function currentRoute(ctx, override, configured) {
  return resolveModel(ctx.get('agentDefaultModel')?.currentSelection?.(), override, configured?.model)
}

/**
 * The route a prediction uses: the user's own configured model, unless the
 * request or `config.model` names one explicitly. No built-in model of its
 * own — picking a different model behind the user's back is not this plugin's
 * call to make.
 */
export async function pickRoute(ctx, override, configured) {
  return currentRoute(ctx, override, configured)
}

/** Facts about this feature that its own code already knows. */
export function pluginFacts(route, memoryUsed, configured) {
  const settings = settingsOf(configured)
  const model = route && route.provider && route.model ? `${route.provider}/${route.model}` : 'the model configured in this host'
  return [
    `名字：灵犀（dsh-telepathy），DSH 输入框里的续写预测。`,
    `长期记忆：最多 ${settings.memoryLimit ?? CONTEXT_LIMITS.memoryLines} 行，本次读到 ${memoryUsed} 行。`,
    `会话上下文：最近 ${settings.memoryMessages ?? CONTEXT_LIMITS.messages} 条消息，每条最多 ${settings.messageChars ?? CONTEXT_LIMITS.messageChars} 字。`,
    `记忆来源：SQLite 记忆库、*.memory.md、JSONL 三种。`,
    `续写上限 ${settings.maxPrediction ?? LIMITS.maxPrediction} 字；草稿少于 ${settings.minDraft ?? LIMITS.minDraft} 字不预测。`,
    `当前模型：${model}。`,
  ]
}

/**
 * Run one prediction. Never throws: `prediction` is '' when there is nothing
 * worth painting, and `debug` says why.
 *
 * @param ctx     Root context (or an agent context) that exposes `llm`
 * @param params  { draft, model, history, conversation, memory, onDelta, debug }
 * @returns       { prediction, ms, debug }
 */
export async function predict(ctx, { draft, model, history = [], conversation = [], memory = [], onDelta, signal, debug: verbose = false }, configured) {
  const settings = settingsOf(configured)
  const started = Date.now()
  let lastError = ''
  const route = await pickRoute(ctx, model, settings)
  const facts = pluginFacts(route, memory.length, settings)
  const debug = {
    provider: route.provider,
    model: route.model,
    effort: undefined,
    finish: undefined,
    context: history.length,
    conversation: conversation.length,
    conversationRoles: conversation.map((message) => message.role),
    conversationSources: conversation.map((message) => message.source ?? null),
    conversationChars: conversation.reduce((total, message) => total + message.text.length, 0),
    // Only when a caller asks: the first characters of what the reader got.
    ...(verbose === true
      ? { conversationPreview: conversation.map((message) => `${message.role}:${message.text.slice(0, 24)}`) }
      : {}),
    facts: facts.length,
    memory: memory.length,
    memoryTypes: [...new Set(memory.map((line) => line.slice(1, line.indexOf(']'))))],
  }

  for (const effort of EFFORT_CANDIDATES) {
    debug.effort = effort
    const budget = settings.maxTokens ?? tokenBudget(settings.maxPrediction ?? LIMITS.maxPrediction)
    let prepared
    try {
      prepared = await ctx.llm.prepareCall({ maxTokens: budget, temperature: settings.temperature, ...route, reasoningEffort: effort })
    } catch (error) {
      if (!isAbort(error)) {
        lastError = describe(error)
        continue
      }
      return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: describe(error) } }
    }

    try {
      const { text, finish } = await streamPrediction(
        prepared,
        draft,
        signal,
        { history, facts, conversation, memory, maxPrediction: settings.maxPrediction },
        onDelta,
        { timeoutMs: settings.timeoutMs },
      )
      debug.finish = finish && typeof finish === 'object' ? finish.kind : undefined
      const prediction = cleanPrediction(text, draft, { maxPrediction: settings.maxPrediction })
      return prediction === ''
        ? { prediction: '', ms: Date.now() - started, debug: { ...debug, reason: 'nothing to add' } }
        : { prediction, ms: Date.now() - started, debug }
    } catch (error) {
      if (!isAbort(error)) {
        lastError = describe(error)
        continue
      }
      return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: describe(error) } }
    }
  }

  return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: lastError || 'no usable reasoning-effort level' } }
}

/** Small object the route table talks to; keeps the ctx and the route lookup. */
export class PredictionRunner {
  /**
   * @param ctx     Root context exposing `llm`, `agentDefaultModel`, `sessions`
   * @param config  Plugin config; `model` pins a model for predictions
   * @param reader  Optional context reader (transcript + long-term memory)
   */
  constructor(ctx, config = {}, reader) {
    this.ctx = ctx
    this.config = config && typeof config === 'object' ? config : {}
    this.reader = reader
  }

  /** The route `run` would take. */
  async currentRoute(override) {
    return pickRoute(this.ctx, override, this.config)
  }

  /** Everything the prompt knows about this session and this user. */
  context(sessionId) {
    return {
      conversation: this.reader?.conversation?.(sessionId) ?? [],
      memory: this.reader?.memory?.() ?? [],
    }
  }

  async run({ sessionId, memory, ...params }) {
    const context = this.context(sessionId)
    return predict(this.ctx, { ...params, ...context, ...(Array.isArray(memory) ? { memory } : {}) }, this.config)
  }

  /** Same prediction, but `onDelta(partialText)` fires while the model types. */
  async runStreaming({ sessionId, memory, ...params }) {
    const context = this.context(sessionId)
    return predict(this.ctx, { ...params, ...context, ...(Array.isArray(memory) ? { memory } : {}) }, this.config)
  }

  dispose() {
    this.config = {}
    this.reader = undefined
  }
}

export { LIMITS }
