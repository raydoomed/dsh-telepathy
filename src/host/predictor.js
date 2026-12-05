/**
 * Resolve a call, stream a completion, return a hint the composer can paint.
 *
 * Three rules shape this module: nothing here throws past its own boundary (a
 * prediction is optional; a broken provider must not break typing), every
 * attempt has a deadline, because a late hint is worse than no hint, and the
 * model is the user's own configured one unless they pinned another.
 */
import { LIMITS, cleanPrediction, normalizeModel, normalizeProfile } from '../shared/protocol.js'
import { streamPrediction } from './predict.js'
import { CONTEXT_LIMITS } from './context.js'

/** Cheapest reasoning first: thinking is what makes a 1s hint take 2.5s. */
const EFFORT_CANDIDATES = ['minimal', 'low', undefined]

const CALL_CONFIG = { maxTokens: 200, temperature: 0.2 }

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

/** Providers reject effort levels an adapter does not declare; try the next one. */
function isUnsupportedEffort(error) {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('does not support reasoning effort')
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
export function pluginFacts(route, memoryUsed) {
  const model = route && route.provider && route.model ? `${route.provider}/${route.model}` : 'the model configured in this host'
  return [
    `名字：灵犀（dsh-telepathy），DSH 输入框里的续写预测。`,
    `长期记忆：最多 ${CONTEXT_LIMITS.memoryLines} 行，本次读到 ${memoryUsed} 行。`,
    `会话上下文：最近 ${CONTEXT_LIMITS.messages} 条消息，每条最多 ${CONTEXT_LIMITS.messageChars} 字。`,
    `记忆来源：SQLite 记忆库、*.memory.md、JSONL 三种。`,
    `续写上限 ${LIMITS.maxPrediction} 字；草稿少于 ${LIMITS.minDraft} 字不预测。`,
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
export async function predict(ctx, { draft, model, history = [], conversation = [], memory = [], onDelta, debug: verbose = false }, configured) {
  const profile = normalizeProfile(configured?.profile)
  const started = Date.now()
  const route = await pickRoute(ctx, model, configured)
  const facts = pluginFacts(route, memory.length)
  const debug = {
    provider: route.provider,
    model: route.model,
    effort: undefined,
    finish: undefined,
    context: history.length,
    conversation: conversation.length,
    conversationRoles: conversation.map((message) => message.role),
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
    let prepared
    try {
      prepared = await ctx.llm.prepareCall({ ...CALL_CONFIG, ...route, reasoningEffort: effort })
    } catch (error) {
      if (isUnsupportedEffort(error)) continue
      return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: describe(error) } }
    }

    try {
      const { text, finish } = await streamPrediction(
        prepared,
        draft,
        undefined,
        { history, profile, conversation, memory, facts },
        onDelta,
      )
      debug.finish = finish && typeof finish === 'object' ? finish.kind : undefined
        const prediction = cleanPrediction(text, draft)
      return prediction === ''
        ? { prediction: '', ms: Date.now() - started, debug: { ...debug, reason: 'nothing to add' } }
        : { prediction, ms: Date.now() - started, debug }
    } catch (error) {
      if (isUnsupportedEffort(error)) continue
      return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: describe(error) } }
    }
  }

  return { prediction: '', ms: Date.now() - started, debug: { ...debug, error: 'no usable reasoning-effort level' } }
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
