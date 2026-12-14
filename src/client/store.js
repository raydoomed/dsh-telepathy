/**
 * The prediction store: one per page, framework free.
 *
 * The React entry may remount freely (a session switch remounts the overlay);
 * the store survives so the debounce timer, the in-flight request and the
 * accepted hint are never duplicated per session.
 */
import { LIMITS, ROUTES, cleanPrediction, clipDraft, fitToLimit } from '../shared/protocol.js'

const DEBOUNCE_MS = 2000
/** The settings page never accepts a stop shorter than this. */
export const MIN_DEBOUNCE_MS = 1000

/**
 * @param {{
 *   fetchImpl?: (input: string, init?: object) => Promise<any>,
 *   endpoint?: string,
 *   debounceMs?: number,
 * }} [options]
 */
export function createStore(options = {}) {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const endpoint = options.endpoint ?? ROUTES.predict
  const streamEndpoint = options.streamEndpoint ?? ROUTES.stream
  let debounceMs = options.debounceMs ?? DEBOUNCE_MS
  /** Draft gate, mirrored from the host config through /status. */
  let minDraft = LIMITS.minDraft
  let maxPrediction = LIMITS.maxPrediction
  /** How many finished sentences steer the next hint, and how much of each. */
  let historyMax = LIMITS.historyMessages
  let historyChars = LIMITS.historyChars

  const listeners = new Set()
  let prediction = ''
  let draftAtRequest = ''
  let asking = false
  let error = false
  let timer = null
  let controller = null
  /** The newest draft that arrived while a request was in flight. */
  let queuedDraft = null
  let accept = null // { insertText?, setDraft? }
  let announced = false
  /** Session the composer belongs to; only used for the mount heartbeat. */
  let sessionId = null
  /** Sentences the user finished in this window, newest last. */
  let history = []
  let lastDraft = ''
  // While an IME is composing, the editor is still spelling one word: no
  // pause inside a composition is a finished thought.
  let composing = false
  /** Composer phase as reported by the host (`plain`, `submitting`, `sending`, …). */
  let phase = 'plain'

  function emit() {
    for (const listener of listeners) listener()
  }

  function cancelRequest() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (controller !== null) {
      controller.abort()
      controller = null
    }
    // `request`'s finally cannot see this request as current any more, so the
    // thinking state has to be dropped here or it would stay on forever.
    if (asking) {
      asking = false
      emit()
    }
  }

  function clear() {
    cancelRequest()
    if (prediction === '' && draftAtRequest === '') return
    prediction = ''
    draftAtRequest = ''
    emit()
  }

  /** Track IME composition; nothing is asked until the word is committed. */
  function setComposing(next) {
    const value = next === true
    if (value === composing) return
    composing = value
    if (composing) {
      // A composition is a new thought in progress; the hint asked for the
      // text before it is about to be rewritten, so drop both the waiting
      // timer and any request already in flight.
      cancelRequest()
      prediction = ''
      draftAtRequest = ''
      return
    }
    schedule(lastDraft.trimEnd())
  }

  function schedule(text) {
    const draft = clipDraft(text, { minDraft })
    if (draft === '') {
      clear()
      return
    }
    if (composing) return
    if (draft === draftAtRequest) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void request(draft)
    }, debounceMs)
  }

  async function request(draft) {
    if (asking && controller !== null) {
      // Typing during a prediction must not throw the answer away: the finish
      // is often one keystroke from done. Queue the newest draft instead and
      // let the in-flight request finish; it only paints if the draft still
      // begins with what it was asked about.
      queuedDraft = draft
      return
    }
    const current = new AbortController()
    controller = current
    draftAtRequest = draft
    asking = true
    emit()
    try {
      const response = await fetchImpl(streamEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ draft, history, sessionId }),
        signal: current.signal,
      })
      if (controller !== current) return
      // Older hosts, proxies that buffer, or a body-less response: one shot.
      // The unused body is cancelled first; an unread stream holds its socket.
      if (!response.ok || !response.body || typeof response.body.getReader !== 'function') {
        try {
          await response.body?.cancel?.()
        } catch {
          // Nothing to release.
        }
        await requestOnce(draft, current)
        return
      }
      await readFrames(response.body, draft, current)
      if (controller === current) error = false
    } catch (failure) {
      // A cancelled prediction is not a failure; anything else means the
      // plugin could not reach its host, which the status chip says plainly.
      if (controller === current && failure?.name !== 'AbortError') error = true
    } finally {
      if (controller === current) {
        controller = null
        asking = false
        const next = queuedDraft
        queuedDraft = null
        if (next !== null && next === lastDraft.trimEnd()) {
          void request(next)
        } else {
          emit()
        }
      }
    }
  }

  /**
   * Adopt the host's configured behaviour: debounce and gate come from the
   * settings page, the client never invents its own numbers.
   * @param {{ debounceMs?: number, minDraftChars?: number, maxPredictionChars?: number } | undefined} settings
   */
  function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return
    // A sub-second stop is a per-keystroke call; the floor is enforced here
    // too so an older patch file cannot quietly restore the storms.
    if (Number.isFinite(settings.debounceMs) && settings.debounceMs >= 0) {
      debounceMs = Math.max(MIN_DEBOUNCE_MS, Math.trunc(settings.debounceMs))
    }
    if (Number.isFinite(settings.minDraftChars) && settings.minDraftChars >= 1) minDraft = settings.minDraftChars
    if (Number.isFinite(settings.maxPredictionChars) && settings.maxPredictionChars >= 8) {
      maxPrediction = settings.maxPredictionChars
    }
    if (Number.isFinite(settings.historyMessages) && settings.historyMessages >= 0) {
      historyMax = Math.trunc(settings.historyMessages)
    }
    if (Number.isFinite(settings.historyChars) && settings.historyChars >= 1) {
      historyChars = Math.trunc(settings.historyChars)
    }
  }

  /** Is the answer still about what the user is typing right now? */
  function stillRelevant(draft) {
    const current = lastDraft.trimEnd()
    // A long draft is clipped to its tail before it is sent, so the current
    // text can also END with the requested draft, not only start with it.
    return current === draft || current.startsWith(draft) || current.endsWith(draft)
  }

  /** Apply one SSE frame; returns false when the stream should stop. */
  function applyFrame(frame, draft, current) {
    if (controller !== current) return false
    if (!stillRelevant(draft)) return false
    // The user may have typed past the draft this request was made for. The
    // guess is still useful, but only the part not already on screen: clean it
    // against the live draft, not against the one it was asked about.
    const live = lastDraft.trimEnd()
    const line = frame.split('\n').find((candidate) => candidate.startsWith('data: '))
    if (line === undefined) return true
    let payload
    try {
      payload = JSON.parse(line.slice(6))
    } catch {
      return true
    }
    if (typeof payload?.text === 'string') {
      // Partial text is cleaned the same way as the final answer, so a frame
      // can never paint quotes or a repeated prefix.
      prediction = cleanPrediction(payload.text, live, { maxPrediction })
      emit()
    }
    if (typeof payload?.prediction === 'string') {
      prediction = cleanPrediction(payload.prediction, live, { maxPrediction })
      emit()
    }
    return true
  }

  async function readFrames(stream, draft, current) {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n\n')
      while (cut > -1) {
        const frame = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        if (!applyFrame(frame, draft, current)) {
          void reader.cancel().catch(() => {})
          return
        }
        cut = buffer.indexOf('\n\n')
      }
    }
  }

  async function requestOnce(draft, current) {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ draft, history, sessionId }),
      signal: current.signal,
    })
    if (!response.ok) return
    const payload = await response.json()
    if (controller !== current) return
    const text = typeof payload?.prediction === 'string' ? payload.prediction : ''
    // The one-shot path honours the same ceiling as the streaming path: the
    // user's configured length, not the protocol default.
    prediction = fitToLimit(text, maxPrediction)
    emit()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    snapshot() {
      return { prediction, pending: timer !== null, asking, error, draft: lastDraft }
    },

    /** The composer's phase, so a send can be told apart from a deletion. */
    setPhase(next) {
      if (typeof next === 'string' && next !== '') phase = next
    },

    /** Called on every draft change from the composer. */
    onDraft(text) {
      const raw = String(text ?? '')
      const trimmed = raw.trimEnd()
      // A sent message is voice worth keeping; text the user merely deleted is
      // not something they said, so it must never reach the prompt.
      const sending = phase === 'submitting' || phase === 'sending'
      if (trimmed === '' && sending && lastDraft.trim().length >= 8) {
        const finished = lastDraft.trim().slice(0, historyChars)
        history = historyMax === 0 ? [] : [...history, finished].slice(-historyMax)
      }
      lastDraft = raw
      if (trimmed !== draftAtRequest) {
        prediction = ''
        draftAtRequest = ''
        emit()
      }
      schedule(trimmed)
    },

    /** Register the composer's write actions (the component owns them). */
    setAccept(actions) {
      const insertText = typeof actions?.insertText === 'function' ? actions.insertText : null
      const setDraft = typeof actions?.setDraft === 'function' ? actions.setDraft : null
      const capture = typeof actions?.capture === 'function' ? actions.capture : null
      accept = insertText === null && setDraft === null ? null : { insertText, setDraft, capture }
    },

    /** @param {boolean} next */
    setComposing,

    /** Bind the store to the session whose composer it serves. */
    setSessionId(next) {
      const value = typeof next === 'string' && next !== '' ? next : null
      if (value === sessionId) return
      sessionId = value
      history = []
      lastDraft = ''
      clear()
    },

    /** Put the visible hint into the composer; reports what actually happened. */
    accept() {
      if (prediction === '' || accept === null) {
        report('accept', { ok: false, reason: prediction === '' ? 'no-hint' : 'no-actions' })
        return false
      }
      const text = prediction
      const base = lastDraft
      prediction = ''
      draftAtRequest = ''
      emit()
      try {
        if (accept.insertText !== null) {
          // insertText is revision-CAS: it needs the span captured from the
          // live editor. Without a usable span it would throw, so fall through
          // to the setDraft fallback instead of swallowing an exception.
          const span = accept.capture === null ? undefined : accept.capture()
          if (span !== undefined && typeof span?.draftRev === 'number') {
            const inserted = accept.insertText(text, span)
            report('accept', { ok: inserted !== false, via: 'insertText', inserted: inserted !== false })
            if (inserted !== false) return true
          }
        }
      } catch (error) {
        report('accept', { ok: false, via: 'insertText', error: String(error && error.message ? error.message : error) })
      }
      try {
        if (accept.setDraft !== null) {
          accept.setDraft(base + text)
          report('accept', { ok: true, via: 'setDraft' })
          return true
        }
      } catch (error) {
        report('accept', { ok: false, via: 'setDraft', error: String(error && error.message ? error.message : error) })
      }
      return false
    },

    /** Ship one diagnostic event to the host (best effort, never throws). */
    report(kind, detail) {
      report(kind, detail)
    },

    /** Adopt host-configured limits (called once from the status read). */
    applySettings,

    dismiss: clear,

    /** One heartbeat per page, so the host can prove the entry is live. */
    announce(sessionKey) {
      if (announced) return
      announced = true
      const key = typeof sessionKey === 'string' ? sessionKey : sessionId
      fetchImpl(ROUTES.ping, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: typeof key === 'string' ? key : null }),
      }).catch(() => {})
    },

    dispose: cancelRequest,
  }

  function report(kind, detail) {
    try {
      fetchImpl(ROUTES.diag, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, ...detail }),
      }).catch(() => {})
    } catch {
      // Diagnostics must never break typing.
    }
  }
}
