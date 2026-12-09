/**
 * The route table. Every handler answers 200 with JSON: a failed prediction is
 * an empty hint, never an error the composer could stumble over.
 */
import { LIMITS, ROUTES, cleanPrediction, clipDraft, normalizeHistory, normalizeModel } from '../shared/protocol.js'
import { readJson, writeJson } from './http.js'

/**
 * When this copy of the host code started running. A reinstall loads a new
 * instance, so this stamp changes; it is reported on /status so a page that
 * needs to tell "same host" from "reloaded host" has something to compare.
 */
const HOST_BOOT = String(Date.now())

/**
 * Evaluation hook: only a `debug:true` request may replace the memory lines, so
 * the shipping path always reads memory from disk.
 * @param {object} body
 */
function memoryOverride(body) {
  if (body?.debug !== true || !Array.isArray(body?.memory)) return undefined
  return body.memory.filter((line) => typeof line === 'string' && line.trim() !== '').slice(0, 48)
}

/**
 * @param {{ name: string, version: string, config?: object, runner: import('./predictor.js').PredictionRunner, sessions?: { list?: () => Array<{ id?: string }> }, mounts: Array<object>, diagnostics: Array<object> }} state
 */
export function createRoutes(state) {
  return [
    /** Liveness, the model route in use, and whether a client entry ever mounted. */
    {
      kind: 'exact',
      path: ROUTES.status,
      handler: async (req, res) => {
        // A host without an agent model (fresh install, provider removed) must
        // not turn the status read into a 500: the chip only needs `null`.
        let route
        try {
          route = await state.runner.currentRoute()
        } catch {
          route = undefined
        }
        let memoryLines = 0
        try {
          memoryLines = state.runner.reader?.memory?.()?.length ?? 0
        } catch {
          memoryLines = 0
        }
        writeJson(res, 200, {
          ok: true,
          plugin: state.name,
          version: state.version,
          hostBoot: HOST_BOOT,
          model: route === undefined ? null : { provider: route.provider, model: route.model },
          pinnedModel: typeof state.config?.model === 'string' ? state.config.model : null,
          memoryLines,
          /** What the composer needs to behave like this config: the client reads it once per mount. */
          client: {
            debounceMs: state.config?.debounceMs,
            minDraftChars: state.config?.minDraftChars,
            maxPredictionChars: state.config?.maxPredictionChars,
          },
          clientMounts: state.mounts.length,
          lastMount: state.mounts.at(-1) ?? null,
          /** Sessions the host holds in memory right now — what the reader can see. */
          liveSessions: state.sessions?.list?.().map((session) => String(session.id)) ?? [],
        })
      },
    },

    /** Client-side diagnostics (key handling): last events, for remote triage. */
    {
      kind: 'exact',
      path: ROUTES.diag,
      handler: async (req, res) => {
        if (req.method === 'POST') {
          const body = await readJson(req)
          state.diagnostics.push({ at: Date.now(), ...(body && typeof body === 'object' ? body : {}) })
          if (state.diagnostics.length > 40) state.diagnostics.splice(0, state.diagnostics.length - 40)
          writeJson(res, 200, { ok: true, count: state.diagnostics.length })
          return
        }
        writeJson(res, 200, { ok: true, events: state.diagnostics })
      },
    },

    /** The client entry's mount heartbeat. */
    {
      kind: 'exact',
      path: ROUTES.ping,
      handler: async (req, res) => {
        const body = await readJson(req)
        state.mounts.push({
          at: Date.now(),
          sessionId: typeof body?.sessionId === 'string' ? body.sessionId : null,
        })
        if (state.mounts.length > 20) state.mounts.shift()
        writeJson(res, 200, { ok: true, mounts: state.mounts.length })
      },
    },

    /** One prediction for one draft, steered by the session's recent voice. */
    {
      kind: 'exact',
      path: ROUTES.predict,
      handler: async (req, res) => {
        try {
          const body = await readJson(req)
          const draft = clipDraft(body?.draft, {
            maxDraft: state.config?.maxDraftChars ?? LIMITS.maxDraft,
            minDraft: state.config?.minDraftChars ?? LIMITS.minDraft,
          })
          if (draft.trim().length < (state.config?.minDraftChars ?? LIMITS.minDraft)) {
            writeJson(res, 200, { prediction: '', ms: 0 })
            return
          }
          const result = await state.runner.run({
            draft,
            sessionId: typeof body?.sessionId === 'string' ? body.sessionId : undefined,
            model: normalizeModel(body?.model),
            history: normalizeHistory(body?.history),
            memory: memoryOverride(body),
            debug: body?.debug === true,
          })
          writeJson(res, 200, result)
        } catch (error) {
          writeJson(res, 200, { prediction: '', ms: 0, error: String(error?.message ?? error) })
        }
      },
    },

    /**
     * The same prediction as SSE: `delta` frames carry the partial text while
     * the model types, `done` carries the cleaned final result. The client
     * falls back to `/predict` when streaming is unavailable.
     */
    {
      kind: 'exact',
      path: ROUTES.stream,
      handler: async (req, res) => {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        let open = true
        const send = (event, data) => {
          if (!open) return
          try {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          } catch {
            open = false
          }
        }
        try {
          const body = await readJson(req)
          const draft = clipDraft(body?.draft, {
            maxDraft: state.config?.maxDraftChars ?? LIMITS.maxDraft,
            minDraft: state.config?.minDraftChars ?? LIMITS.minDraft,
          })
          if (draft.trim().length < (state.config?.minDraftChars ?? LIMITS.minDraft)) {
            send('done', { prediction: '', ms: 0 })
            return
          }
          let pending = ''
          let lastSentAt = 0
          const maxPrediction = state.config?.maxPredictionChars ?? LIMITS.maxPrediction
          const onDelta = (text) => {
            // Clean every partial frame: a half-written tag or a model
            // explaining itself must never flash in the pill, even briefly.
            pending = cleanPrediction(text, draft, { maxPrediction })
            const now = Date.now()
            // ~15 frames/s is plenty for a pill; the model is far slower.
            if (now - lastSentAt < 60) return
            lastSentAt = now
            send('delta', { text: pending })
          }
          const result = await state.runner.runStreaming({
            draft,
            sessionId: typeof body?.sessionId === 'string' ? body.sessionId : undefined,
            model: normalizeModel(body?.model),
            history: normalizeHistory(body?.history),
            memory: memoryOverride(body),
            onDelta,
          })
          if (pending !== '') send('delta', { text: pending })
          send('done', result)
        } catch (error) {
          send('done', { prediction: '', ms: 0, error: String(error?.message ?? error) })
        } finally {
          open = false
          try {
            res.end()
          } catch {
            // The socket may already be gone; a closed stream is not an error.
          }
        }
      },
    },
  ]
}
