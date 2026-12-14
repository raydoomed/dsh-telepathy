(() => {
  // src/shared/protocol.js
  var PREFIX = "/dsh-telepathy";
  var ROUTES = {
    status: `${PREFIX}/status`,
    predict: `${PREFIX}/predict`,
    stream: `${PREFIX}/stream`,
    ping: `${PREFIX}/ping`,
    diag: `${PREFIX}/diag`
  };
  var LIMITS = {
    /** Shorter drafts are not worth a model call. */
    minDraft: 4,
    /** Longer drafts are clipped; the tail is what a continuation depends on. */
    maxDraft: 4e3,
    /** A hint longer than this is not a hint. */
    maxPrediction: 400,
    /** A single completion attempt never runs longer than this. */
    callTimeoutMs: 12e3,
    /** How many earlier messages steer the continuation. */
    historyMessages: 3,
    /** How much of one earlier message is kept. */
    historyChars: 200,
    /** Largest request body the routes accept, in bytes. */
    bodyBytes: 256 * 1024
  };
  function clipDraft(value, options = {}) {
    const resolved = typeof options === "number" ? { maxDraft: options } : options;
    const limit = resolved.maxDraft ?? LIMITS.maxDraft;
    const minDraft = resolved.minDraft ?? LIMITS.minDraft;
    if (typeof value !== "string") return "";
    const text = value.trimEnd();
    if (text === "") return "";
    if (text.trimStart().startsWith("/")) return "";
    if (/\s\/\S*$/.test(text)) return "";
    if (text.trim().length < minDraft) return "";
    return text.length <= limit ? text : text.slice(-limit);
  }
  var PRIMARY_BREAKS = "\u3002\uFF01\uFF1F\uFF1B!?;";
  var SECONDARY_BREAKS = "\uFF0C\u3001\uFF1A,";
  var TRAILING_CLOSERS = "\u300D\u300F\u201D\u2019\uFF09)\u3011\u300B";
  function clipAtBoundary(text, max, mode = "head") {
    if (typeof text !== "string" || text.length <= max) return text;
    const floor = Math.floor(max * 0.6);
    const cutAfter = (limit, from) => {
      for (const breaks of [PRIMARY_BREAKS, SECONDARY_BREAKS]) {
        for (let i = Math.min(limit, text.length) - 1; i >= from; i -= 1) {
          const ch = text[i];
          const isBreak = breaks.includes(ch) || ch === "." && (i + 1 >= text.length || /\s/.test(text[i + 1]));
          if (!isBreak) continue;
          let end = i + 1;
          while (end < text.length && TRAILING_CLOSERS.includes(text[end])) end += 1;
          return end;
        }
      }
      return Math.min(limit, text.length);
    };
    if (mode === "head") {
      const end = cutAfter(max, floor);
      return `${text.slice(0, end).trimEnd()}\u2026`.slice(0, max + 1);
    }
    const tailWant = Math.floor(max * 0.6);
    const headEnd = cutAfter(max - tailWant - 1, Math.floor((max - tailWant - 1) * 0.6));
    let tailStart = text.length - tailWant;
    for (const breaks of [`
${PRIMARY_BREAKS}`, SECONDARY_BREAKS]) {
      let found = -1;
      for (let i = tailStart; i < text.length; i += 1) {
        if (breaks.includes(text[i])) {
          found = i + 1;
          break;
        }
      }
      if (found > 0) {
        tailStart = found;
        break;
      }
    }
    return `${text.slice(0, headEnd).trimEnd()}\u2026${text.slice(tailStart).trimStart()}`.slice(0, max + 1);
  }
  function fitToLimit(text, limit) {
    if (typeof text !== "string" || text.length <= limit) return text;
    return clipAtBoundary(text, limit, "head").replace(/[，、：,;；]+…$/, "\u2026");
  }
  function withoutBrokenSurrogates(text) {
    return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "").replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").replace(/\uFFFD/g, "");
  }
  var DELIMITER_PAIRS = { "\uFF08": "\uFF09", "(": ")", "\u3010": "\u3011", "[": "]", "\u300C": "\u300D", "\u300E": "\u300F" };
  function isBracketAside(text) {
    if (text.length < 2) return false;
    return DELIMITER_PAIRS[text[0]] === text[text.length - 1];
  }
  var SENTENCE_END = /[。！？!?]/;
  function oneSentence(text) {
    const match = SENTENCE_END.exec(text);
    if (match === null) return text;
    const at = match.index;
    const after = text.slice(at + 1).replace(/[。！？!?\s]+/g, "");
    if (after === "") return text;
    return text.slice(0, at).trim();
  }
  function cleanPrediction(raw, draft, options = {}) {
    const limit = typeof options === "number" ? options : options.maxPrediction ?? LIMITS.maxPrediction;
    if (typeof raw !== "string") return "";
    const body = withoutBrokenSurrogates(raw).replace(/\s+/g, " ").trim();
    const line = body.replace(/^["'“”‘’`「」『』]+|["'“”‘’`「」『』]+$/g, "").trim();
    if (line === "") return "";
    if (isBracketAside(line)) return "";
    const typed = typeof draft === "string" ? draft : "";
    if (typed.endsWith(line)) return "";
    for (let overlap = Math.min(line.length, typed.length); overlap > 0; overlap -= 1) {
      if (typed.endsWith(line.slice(0, overlap))) {
        const rest = line.slice(overlap);
        if (rest === "") return "";
        return finish(rest, typed, limit);
      }
    }
    return finish(line, typed, limit);
  }
  function finish(text, typed, limit) {
    const single = oneSentence(text);
    if (single === "") return "";
    return fitToLimit(single, limit);
  }

  // src/client/store.js
  var DEBOUNCE_MS = 2e3;
  var MIN_DEBOUNCE_MS = 1e3;
  function createStore(options = {}) {
    const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    const endpoint = options.endpoint ?? ROUTES.predict;
    const streamEndpoint = options.streamEndpoint ?? ROUTES.stream;
    let debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    let minDraft = LIMITS.minDraft;
    let maxPrediction = LIMITS.maxPrediction;
    let historyMax = LIMITS.historyMessages;
    let historyChars = LIMITS.historyChars;
    const listeners = /* @__PURE__ */ new Set();
    let prediction = "";
    let draftAtRequest = "";
    let asking = false;
    let error = false;
    let timer = null;
    let controller = null;
    let queuedDraft = null;
    let accept = null;
    let announced = false;
    let sessionId = null;
    let history = [];
    let lastDraft = "";
    let composing = false;
    let phase = "plain";
    function emit() {
      for (const listener of listeners) listener();
    }
    function cancelRequest() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (controller !== null) {
        controller.abort();
        controller = null;
      }
      if (asking) {
        asking = false;
        emit();
      }
    }
    function clear() {
      cancelRequest();
      if (prediction === "" && draftAtRequest === "") return;
      prediction = "";
      draftAtRequest = "";
      emit();
    }
    function setComposing(next) {
      const value = next === true;
      if (value === composing) return;
      composing = value;
      if (composing) {
        cancelRequest();
        prediction = "";
        draftAtRequest = "";
        return;
      }
      schedule(lastDraft.trimEnd());
    }
    function schedule(text) {
      const draft = clipDraft(text, { minDraft });
      if (draft === "") {
        clear();
        return;
      }
      if (composing) return;
      if (draft === draftAtRequest) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void request(draft);
      }, debounceMs);
    }
    async function request(draft) {
      if (asking && controller !== null) {
        queuedDraft = draft;
        return;
      }
      const current = new AbortController();
      controller = current;
      draftAtRequest = draft;
      asking = true;
      emit();
      try {
        const response = await fetchImpl(streamEndpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ draft, history, sessionId }),
          signal: current.signal
        });
        if (controller !== current) return;
        if (!response.ok || !response.body || typeof response.body.getReader !== "function") {
          try {
            await response.body?.cancel?.();
          } catch {
          }
          await requestOnce(draft, current);
          return;
        }
        await readFrames(response.body, draft, current);
        if (controller === current) error = false;
      } catch (failure) {
        if (controller === current && failure?.name !== "AbortError") error = true;
      } finally {
        if (controller === current) {
          controller = null;
          asking = false;
          const next = queuedDraft;
          queuedDraft = null;
          if (next !== null && next === lastDraft.trimEnd()) {
            void request(next);
          } else {
            emit();
          }
        }
      }
    }
    function applySettings(settings) {
      if (!settings || typeof settings !== "object") return;
      if (Number.isFinite(settings.debounceMs) && settings.debounceMs >= 0) {
        debounceMs = Math.max(MIN_DEBOUNCE_MS, Math.trunc(settings.debounceMs));
      }
      if (Number.isFinite(settings.minDraftChars) && settings.minDraftChars >= 1) minDraft = settings.minDraftChars;
      if (Number.isFinite(settings.maxPredictionChars) && settings.maxPredictionChars >= 8) {
        maxPrediction = settings.maxPredictionChars;
      }
      if (Number.isFinite(settings.historyMessages) && settings.historyMessages >= 0) {
        historyMax = Math.trunc(settings.historyMessages);
      }
      if (Number.isFinite(settings.historyChars) && settings.historyChars >= 1) {
        historyChars = Math.trunc(settings.historyChars);
      }
    }
    function stillRelevant(draft) {
      const current = lastDraft.trimEnd();
      return current === draft || current.startsWith(draft) || current.endsWith(draft);
    }
    function applyFrame(frame, draft, current) {
      if (controller !== current) return false;
      if (!stillRelevant(draft)) return false;
      const live = lastDraft.trimEnd();
      const line = frame.split("\n").find((candidate) => candidate.startsWith("data: "));
      if (line === void 0) return true;
      let payload;
      try {
        payload = JSON.parse(line.slice(6));
      } catch {
        return true;
      }
      if (typeof payload?.text === "string") {
        prediction = cleanPrediction(payload.text, live, { maxPrediction });
        emit();
      }
      if (typeof payload?.prediction === "string") {
        prediction = cleanPrediction(payload.prediction, live, { maxPrediction });
        emit();
      }
      return true;
    }
    async function readFrames(stream, draft, current) {
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (; ; ) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf("\n\n");
        while (cut > -1) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          if (!applyFrame(frame, draft, current)) {
            void reader.cancel().catch(() => {
            });
            return;
          }
          cut = buffer.indexOf("\n\n");
        }
      }
    }
    async function requestOnce(draft, current) {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft, history, sessionId }),
        signal: current.signal
      });
      if (!response.ok) return;
      const payload = await response.json();
      if (controller !== current) return;
      const text = typeof payload?.prediction === "string" ? payload.prediction : "";
      prediction = fitToLimit(text, maxPrediction);
      emit();
    }
    return {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot() {
        return { prediction, pending: timer !== null, asking, error, draft: lastDraft };
      },
      /** The composer's phase, so a send can be told apart from a deletion. */
      setPhase(next) {
        if (typeof next === "string" && next !== "") phase = next;
      },
      /** Called on every draft change from the composer. */
      onDraft(text) {
        const raw = String(text ?? "");
        const trimmed = raw.trimEnd();
        const sending = phase === "submitting" || phase === "sending";
        if (trimmed === "" && sending && lastDraft.trim().length >= 8) {
          const finished = lastDraft.trim().slice(0, historyChars);
          history = historyMax === 0 ? [] : [...history, finished].slice(-historyMax);
        }
        lastDraft = raw;
        if (trimmed !== draftAtRequest) {
          prediction = "";
          draftAtRequest = "";
          emit();
        }
        schedule(trimmed);
      },
      /** Register the composer's write actions (the component owns them). */
      setAccept(actions) {
        const insertText = typeof actions?.insertText === "function" ? actions.insertText : null;
        const setDraft = typeof actions?.setDraft === "function" ? actions.setDraft : null;
        const capture = typeof actions?.capture === "function" ? actions.capture : null;
        accept = insertText === null && setDraft === null ? null : { insertText, setDraft, capture };
      },
      /** @param {boolean} next */
      setComposing,
      /** Bind the store to the session whose composer it serves. */
      setSessionId(next) {
        const value = typeof next === "string" && next !== "" ? next : null;
        if (value === sessionId) return;
        sessionId = value;
        history = [];
        lastDraft = "";
        clear();
      },
      /** Put the visible hint into the composer; reports what actually happened. */
      accept() {
        if (prediction === "" || accept === null) {
          report("accept", { ok: false, reason: prediction === "" ? "no-hint" : "no-actions" });
          return false;
        }
        const text = prediction;
        const base = lastDraft;
        prediction = "";
        draftAtRequest = "";
        emit();
        try {
          if (accept.insertText !== null) {
            const span = accept.capture === null ? void 0 : accept.capture();
            if (span !== void 0 && typeof span?.draftRev === "number") {
              const inserted = accept.insertText(text, span);
              report("accept", { ok: inserted !== false, via: "insertText", inserted: inserted !== false });
              if (inserted !== false) return true;
            }
          }
        } catch (error2) {
          report("accept", { ok: false, via: "insertText", error: String(error2 && error2.message ? error2.message : error2) });
        }
        try {
          if (accept.setDraft !== null) {
            accept.setDraft(base + text);
            report("accept", { ok: true, via: "setDraft" });
            return true;
          }
        } catch (error2) {
          report("accept", { ok: false, via: "setDraft", error: String(error2 && error2.message ? error2.message : error2) });
        }
        return false;
      },
      /** Ship one diagnostic event to the host (best effort, never throws). */
      report(kind, detail) {
        report(kind, detail);
      },
      /** Adopt host-configured limits (called once from the status read). */
      applySettings,
      dismiss: clear,
      /** One heartbeat per page, so the host can prove the entry is live. */
      announce(sessionKey) {
        if (announced) return;
        announced = true;
        const key = typeof sessionKey === "string" ? sessionKey : sessionId;
        fetchImpl(ROUTES.ping, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: typeof key === "string" ? key : null })
        }).catch(() => {
        });
      },
      dispose: cancelRequest
    };
    function report(kind, detail) {
      try {
        fetchImpl(ROUTES.diag, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind, ...detail })
        }).catch(() => {
        });
      } catch {
      }
    }
  }

  // src/client/hint.js
  var ROW_HEIGHT = 22;
  var ROW_SPACE = 36;
  function statusKey(payload) {
    return JSON.stringify([
      payload?.version ?? null,
      payload?.model?.provider ?? null,
      payload?.model?.model ?? null,
      payload?.memoryLines ?? null,
      payload?.client ?? null
    ]);
  }
  var SWEEP_CSS = `
/* Frosted glass (the chosen "deep matte" material): one translucent layer over
   the page, a hairline top catch-light, and a soft shadow underneath. It is
   neutral by construction \u2014 every colour comes from theme tokens, so the same
   rules read as dark smoke on a dark theme and as white frost on a light one. */
.dsh-tp-frost {
  /* Variant C of the design sheet, copied value for value: in a light theme it
     is white glass, in a dark theme a matte smoked pane. The palette follows
     the app theme because DSH mirrors html[data-ds-theme-source] into
     nativeTheme.themeSource, which drives prefers-color-scheme. */
  position: relative;
  background:
    linear-gradient(180deg, rgba(255,255,255,.92) 0%, rgba(255,255,255,.66) 40%, rgba(255,255,255,.58) 60%, rgba(255,255,255,.86) 100%);
  -webkit-backdrop-filter: blur(10px) saturate(1.2);
  backdrop-filter: blur(10px) saturate(1.2);
  border: 0;
  color: #5c6a79;
  box-shadow:
    -1px -1px 2px rgba(255,255,255,.95),
    1px 2px 3px rgba(97,102,107,.16),
    0 8px 16px -8px rgba(97,102,107,.28),
    0 10px 24px -8px rgba(80,100,130,.35),
    0 2px 5px rgba(80,100,130,.18);
}
/* Cut edge: bright at the top, a second sliver of light at the bottom. */
.dsh-tp-frost::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1px;
  background: linear-gradient(180deg,
    rgba(255,255,255,1) 0%,
    rgba(255,255,255,.6) 10%,
    rgba(140,160,185,.18) 30%,
    rgba(140,160,185,.10) 70%,
    rgba(255,255,255,.75) 92%,
    rgba(255,255,255,1) 100%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
}
/* Curved reflection just under the top edge. */
.dsh-tp-frost::after {
  content: "";
  position: absolute;
  left: 4%;
  right: 4%;
  top: 1px;
  height: 40%;
  border-radius: inherit;
  background: linear-gradient(180deg, rgba(255,255,255,.9), rgba(255,255,255,0));
  filter: blur(1.4px);
  pointer-events: none;
}
.dsh-tp-key {
  flex-shrink: 0;
  align-self: center;
  white-space: nowrap;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(120,140,165,.3);
  background: rgba(255,255,255,.5);
  color: #64717f;
  font-size: 9px;
  line-height: 14px;
  font-family: ui-monospace, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  .dsh-tp-frost {
    background:
      linear-gradient(180deg, rgba(255,255,255,.055) 0%, rgba(255,255,255,.02) 30%, rgba(255,255,255,.012) 62%, rgba(255,255,255,.045) 100%),
      color-mix(in srgb, var(--dsw-alias-bg-base) 97%, transparent);
    -webkit-backdrop-filter: blur(6px);
    backdrop-filter: blur(6px);
    color: #aebbc9;
    box-shadow:
      -1px -1px 2px rgba(255,255,255,.10),
      1px 2px 3px rgba(0,0,0,.35),
      0 10px 22px -10px rgba(0,0,0,.55);
  }
  .dsh-tp-frost::before {
    background: linear-gradient(180deg,
      rgba(255,255,255,.22) 0%,
      rgba(255,255,255,0) 30%,
      rgba(255,255,255,0) 76%,
      rgba(255,255,255,.12) 100%);
  }
  .dsh-tp-frost::after {
    opacity: .18;
    background: linear-gradient(180deg,
      rgba(255,255,255,.55) 0%,
      rgba(255,255,255,.20) 26%,
      rgba(255,255,255,.05) 58%,
      rgba(255,255,255,0) 100%);
  }
  .dsh-tp-key {
    color: #95a3b3;
    border-color: rgba(255,255,255,.18);
    background: rgba(255,255,255,.06);
  }
}
@keyframes dsh-tp-breathe {
  0%, 100% { opacity: .45; transform: scale(.92); }
  50% { opacity: 1; transform: scale(1.06); }
}
.dsh-tp-breathe { animation: dsh-tp-breathe 2.8s cubic-bezier(.45,0,.55,1) infinite; }
@keyframes dsh-tp-sweep { from { background-position: 130% 0; } to { background-position: -30% 0; } }
/* The label flows warm\u2192cool and back: the gradient is three labels wide, so a
   2.8s pass carries every colour across the two words exactly once. */
@keyframes dsh-tp-flow { from { background-position: 150% 0; } to { background-position: 0 0; } }
.dsh-tp-tag {
  background-image: linear-gradient(90deg, #f472b6, #a78bfa, #22d3ee, #fbbf24, #f472b6);
  background-size: 300% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
  animation: dsh-tp-flow 2.8s linear infinite;
}
.dsh-tp-sweep {
  position: absolute; inset: -1px; border-radius: 11px; pointer-events: none;
  padding: 1px;
  background-image: linear-gradient(100deg,
    transparent 0%, transparent 26%,
    color-mix(in srgb, var(--dsh-tp-ink, #5b6673) 45%, transparent) 40%,
    var(--dsh-tp-ink, #5b6673) 50%,
    color-mix(in srgb, var(--dsh-tp-ink, #5b6673) 45%, transparent) 60%,
    transparent 74%, transparent 100%);
  background-size: 260% 100%;
  background-repeat: no-repeat;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  animation: dsh-tp-sweep 2.8s linear infinite;
}
.dsh-tp-sweep-soft {
  position: absolute; inset: -1px; border-radius: 11px; pointer-events: none;
  padding: 2px;
  background-image: linear-gradient(100deg,
    transparent 0%, transparent 30%,
    color-mix(in srgb, var(--dsh-tp-ink, #5b6673) 30%, transparent) 44%,
    color-mix(in srgb, var(--dsh-tp-ink, #5b6673) 30%, transparent) 56%,
    transparent 70%, transparent 100%);
  background-size: 260% 100%;
  background-repeat: no-repeat;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  animation: dsh-tp-sweep 2.8s linear infinite;
}

/* The Claude-style theme flies a cloned ghost of the composer card into the
   transcript while sending; the chip must not ride along inside that clone.
   The clone shares the document, so one rule hides the row everywhere it is
   cloned to. */
[data-dsh-claude-send-ghost] [data-dsh-telepathy],
[data-dsh-claude-send-flight] [data-dsh-telepathy] { display: none !important; }
`;
  function createHint(React, store, resolveSessionId2) {
    const h = React.createElement;
    const anchorStyle = { position: "relative", width: "100%", height: 0 };
    const rowStyle = {
      position: "absolute",
      top: 6,
      left: 12,
      right: 12,
      height: ROW_HEIGHT,
      display: "flex",
      alignItems: "center",
      flexWrap: "nowrap",
      minWidth: 0,
      gap: 6,
      zIndex: 5,
      pointerEvents: "none"
    };
    const chipStyle = {
      display: "inline-flex",
      alignItems: "center",
      flexShrink: 0,
      whiteSpace: "nowrap",
      gap: 8,
      height: 24,
      padding: "0 11px 0 10px",
      borderRadius: 999,
      font: "inherit",
      fontSize: 10.5,
      lineHeight: 1,
      letterSpacing: ".4px",
      pointerEvents: "auto",
      cursor: "default",
      userSelect: "none"
    };
    const pillStyle = {
      position: "relative",
      display: "flex",
      alignItems: "center",
      gap: 8,
      minWidth: 0,
      flex: "0 1 auto",
      maxWidth: "100%",
      height: 30,
      padding: "0 12px",
      borderRadius: 999,
      font: "inherit",
      fontSize: 11.5,
      lineHeight: 1,
      cursor: "pointer",
      userSelect: "none",
      pointerEvents: "auto",
      zIndex: 2,
      transition: "opacity 140ms ease, transform 140ms ease"
    };
    const textStyle = {
      /* One line, ellipsis, full text on hover. A wrapping pill competes with the
         composer for the eye and pushes the Tab keycap far right; a single line
         keeps the height constant however long the continuation is. */
      flex: "1 1 auto",
      minWidth: 0,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      /* Same line box as the label (the pill is 30px): a 1-unit line-height
         centres an 11.5px line's box, but CJK ink inside that box sits about
         1.4px above its centre, so the text reads high. Give the box the pill's
         height and nudge the ink back down a pixel (measured in the live GUI). */
      lineHeight: "30px",
      position: "relative",
      top: 1,
      textAlign: "left",
      color: "inherit"
    };
    const labelStyle = {
      flexShrink: 0,
      whiteSpace: "nowrap",
      fontSize: 10.5,
      letterSpacing: ".4px",
      fontWeight: 600,
      /* The pill is 30px tall: give the label the same line box so both runs sit
         on one line, then push its ink one pixel further down than the
         prediction's own nudge. At 10.5px the label's glyphs land about a pixel
         higher on the shared baseline than 11.5px text does, and without this the
         two read as two separate lines (measured in the live GUI at 6x: bottoms
         1.17px apart, tops only 0.17px apart). */
      lineHeight: "30px",
      position: "relative",
      top: 2
    };
    const chipLabelStyle = {
      lineHeight: "24px",
      position: "relative",
      top: 1
    };
    const keyStyle = {
      flexShrink: 0,
      alignSelf: "center",
      whiteSpace: "nowrap"
    };
    return function Hint(props) {
      const { useInput, inputActions } = props ?? {};
      const hostRef = React.useRef(null);
      const draft = typeof useInput === "function" ? useInput((state) => state?.draft ?? "") : "";
      const phase = typeof useInput === "function" ? useInput((state) => state?.phase ?? "plain") : "plain";
      const [, redraw] = React.useState(0);
      const [visible, setVisible] = React.useState(false);
      const [status, setStatus] = React.useState(null);
      React.useEffect(() => {
        return store.subscribe(() => redraw((value) => value + 1));
      }, []);
      React.useEffect(() => {
        store.setPhase(phase);
      }, [phase]);
      React.useEffect(() => {
        store.setAccept({
          insertText: typeof inputActions?.insertText === "function" ? (text, span) => inputActions.insertText(text, span) : null,
          capture: typeof inputActions?.captureInsertion === "function" ? () => inputActions.captureInsertion() : null,
          setDraft: typeof inputActions?.setDraft === "function" ? (text) => inputActions.setDraft(text) : null
        });
        return () => store.setAccept(null);
      }, [inputActions]);
      React.useEffect(() => {
        store.onDraft(typeof draft === "string" ? draft : "");
      }, [draft]);
      React.useEffect(() => {
        let alive = true;
        let seen = "";
        const read = () => fetch("/dsh-telepathy/status").then((response) => response.ok ? response.json() : null).then((payload) => {
          if (!alive) return;
          const key = statusKey(payload);
          if (key === seen) return;
          seen = key;
          setStatus(payload);
          store.applySettings(payload?.client);
        }).catch(() => {
        });
        void read();
        const timer = setInterval(() => void read(), 3e3);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, []);
      React.useEffect(() => {
        let alive = true;
        let card = null;
        let restore = null;
        let tries = 0;
        let scheduled = false;
        const pad = (next) => {
          if (next === card) return;
          if (restore !== null) restore();
          card = next;
          restore = null;
          if (card === null) return;
          const before = card.style.getPropertyValue("padding-top");
          card.style.setProperty("padding-top", ROW_SPACE + "px", "important");
          restore = () => {
            if (before === "") card.style.removeProperty("padding-top");
            else card.style.setProperty("padding-top", before);
          };
        };
        const apply = () => {
          if (!alive) return;
          const next = hostRef.current === null ? null : hostRef.current.closest("[data-composer-card]");
          if (next === null) {
            if (tries++ < 20) setTimeout(apply, 100);
            return;
          }
          pad(next);
        };
        const schedule = () => {
          if (scheduled) return;
          if (card !== null && card.isConnected) {
            const hosted = hostRef.current === null ? null : hostRef.current.closest("[data-composer-card]");
            if (hosted === null || hosted === card) return;
          }
          scheduled = true;
          const run = () => {
            scheduled = false;
            apply();
          };
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
          else setTimeout(run, 16);
        };
        const observer = typeof MutationObserver === "function" && typeof document !== "undefined" ? new MutationObserver(schedule) : null;
        if (observer !== null) observer.observe(document.body, { childList: true, subtree: true });
        apply();
        return () => {
          alive = false;
          if (observer !== null) observer.disconnect();
          if (restore !== null) restore();
        };
      }, []);
      React.useEffect(() => {
        const start = () => store.setComposing(true);
        const end = () => store.setComposing(false);
        document.addEventListener("compositionstart", start, true);
        document.addEventListener("compositionend", end, true);
        return () => {
          document.removeEventListener("compositionstart", start, true);
          document.removeEventListener("compositionend", end, true);
        };
      }, [store]);
      React.useEffect(() => {
        const sessionId = typeof resolveSessionId2 === "function" ? resolveSessionId2() : void 0;
        store.setSessionId(sessionId);
        store.announce(sessionId);
      });
      const { prediction, asking, error } = store.snapshot();
      React.useEffect(() => {
        if (prediction === "") {
          setVisible(false);
          return void 0;
        }
        const timer = setTimeout(() => setVisible(true), 16);
        return () => clearTimeout(timer);
      }, [prediction]);
      const chipLabel = `\u5FC3\u6709\u7075\u7280 \xB7 ${asking ? "\u5728\u60F3" : error ? "\u79BB\u7EBF" : "\u5F85\u547D"}`;
      const chipDot = error ? "var(--dsw-alias-state-error-primary)" : asking ? "var(--dsw-alias-state-warn-primary)" : "var(--dsw-alias-state-success-primary)";
      const chipTitle = status === null ? "dsh-telepathy \xB7 \u72B6\u6001\u8BFB\u53D6\u4E2D" : `dsh-telepathy ${status.version ?? ""} \xB7 ${status.model?.provider ?? ""}/${status.model?.model ?? ""} \xB7 \u957F\u671F\u8BB0\u5FC6 ${status.memoryLines ?? 0} \u6761`;
      const chipNode = h(
        "span",
        {
          style: chipStyle,
          className: "dsh-tp-frost",
          title: chipTitle,
          "data-dsh-telepathy": "status",
          "data-state": asking ? "asking" : error ? "error" : "ready"
        },
        h("span", {
          "aria-hidden": "true",
          className: asking ? "dsh-tp-breathe" : void 0,
          style: {
            width: 7,
            height: 7,
            borderRadius: 999,
            background: chipDot,
            flex: "0 0 auto",
            boxShadow: asking ? "0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)" : "none"
          }
        }),
        h("span", { style: chipLabelStyle }, chipLabel)
      );
      const rowVisible = phase === "plain";
      return h(
        "div",
        { ref: hostRef, style: rowVisible ? anchorStyle : { ...anchorStyle, display: "none" }, "data-dsh-telepathy": "anchor" },
        h("style", { dangerouslySetInnerHTML: { __html: SWEEP_CSS } }),
        h(
          "div",
          { style: rowStyle },
          chipNode,
          prediction === "" ? null : h(
            "button",
            {
              type: "button",
              className: "dsh-tp-frost",
              style: {
                ...pillStyle,
                opacity: visible ? 1 : 0,
                transform: visible ? "translateY(0)" : "translateY(2px)",
                "--dsh-tp-ink": "color-mix(in srgb, var(--dsw-alias-label-primary) 42%, transparent)"
              },
              title: "\u52A9\u624B\u731C\u4F60\u63A5\u4E0B\u6765\u4F1A\u8FD9\u4E48\u8BF4\uFF0C\u6309 Tab \u63D2\u5165\u8F93\u5165\u6846\uFF0CEsc \u5FFD\u7565",
              "aria-label": `\u731C\u4F60\u8981\u8BF4\uFF1A${prediction}\u3002\u6309 Tab \u63D2\u5165\u8F93\u5165\u6846\uFF0CEsc \u5FFD\u7565`,
              "data-dsh-telepathy": "hint",
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => store.accept()
            },
            h("i", { className: "dsh-tp-sweep-soft", "aria-hidden": "true" }),
            h("i", { className: "dsh-tp-sweep", "aria-hidden": "true" }),
            h("span", { className: "dsh-tp-tag", style: labelStyle, "aria-hidden": "true" }, "\u731C\u4F60\u8981\u8BF4"),
            h("span", { style: textStyle, title: prediction }, prediction),
            h("span", { className: "dsh-tp-key", style: keyStyle, "aria-hidden": "true" }, "Tab")
          )
        )
      );
    };
  }

  // src/client/keys.js
  function installKeys(store, {
    cardSelector = "[data-composer-card]",
    editorSelector = '[contenteditable="true"], textarea, input',
    targetWindow = globalThis.window
  } = {}) {
    function inCard(target) {
      return typeof target?.closest === "function" && target.closest(cardSelector) !== null;
    }
    function inEditor(target) {
      if (typeof target?.closest !== "function") return false;
      if (target.isContentEditable === true) return true;
      return target.closest(editorSelector) !== null;
    }
    function onKeyDown(event) {
      const { prediction } = store.snapshot();
      if (prediction === "") return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.isComposing === true || event.keyCode === 229) return;
      const target = event.target;
      if (!inCard(target) || !inEditor(target)) return;
      if (event.key === "Tab" && !event.shiftKey) {
        const accepted = store.accept();
        store.report("tab", {
          accepted,
          target: typeof target?.tagName === "string" ? target.tagName.toLowerCase() : "unknown"
        });
        if (accepted) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (event.key === "Escape") {
        store.dismiss();
        store.report("escape", {});
      }
    }
    if (targetWindow?.addEventListener === void 0) return () => {
    };
    targetWindow.addEventListener("keydown", onKeyDown, true);
    return () => targetWindow.removeEventListener("keydown", onKeyDown, true);
  }

  // src/client/session.js
  function bindingOf(source) {
    if (source === null || source === void 0) return void 0;
    if (source.value !== void 0) return source.value;
    if (typeof source.getSnapshot === "function") return source.getSnapshot();
    return void 0;
  }
  function resolveSessionId(ctx) {
    try {
      const uiSession = typeof ctx?.get === "function" ? ctx.get("uiSession") : void 0;
      const binding = bindingOf(uiSession?.adapter?.current);
      const key = binding?.key;
      return typeof key === "string" && key !== "" ? key : void 0;
    } catch {
      return void 0;
    }
  }

  // src/client/settings.js
  var GROUPS = [
    {
      title: "\u6A21\u578B",
      hint: "\u7559\u7A7A\u5C31\u7528 DSH \u91CC\u5F53\u524D\u914D\u7F6E\u7684\u6A21\u578B\u3002",
      fields: [
        { key: "model", label: "\u6A21\u578B", kind: "text", placeholder: "\u4F8B\u5982 opencode-go/glm-5.3-flash" },
        { key: "temperature", label: "\u91C7\u6837\u6E29\u5EA6", kind: "number", step: 0.1 }
      ]
    },
    {
      title: "\u957F\u671F\u8BB0\u5FC6",
      hint: "\u4ECE\u8BB0\u5FC6\u63D2\u4EF6\u843D\u76D8\u7684\u6587\u4EF6\u6216\u6570\u636E\u5E93\u91CC\u6311\u51E0\u884C\uFF0C\u9001\u8FDB\u63D0\u793A\u8BCD\u3002",
      fields: [
        { key: "memoryLimit", label: "\u6761\u6570\u4E0A\u9650", kind: "number", suffix: "\u884C" },
        { key: "memoryLineChars", label: "\u5355\u6761\u957F\u5EA6", kind: "number", suffix: "\u5B57" },
        { key: "quota", label: "\u7C7B\u578B\u914D\u989D", kind: "text", placeholder: "persona1,episodic2,\u2026" },
        { key: "memoryCacheMs", label: "\u7F13\u5B58\u65F6\u957F", kind: "number", suffix: "ms" },
        { key: "memoryDb", label: "\u8BB0\u5FC6\u5E93\u8DEF\u5F84", kind: "text", placeholder: "\u7559\u7A7A\u8BFB\u53D6\u9ED8\u8BA4\u4F4D\u7F6E" },
        { key: "memoryPaths", label: "\u989D\u5916\u8BB0\u5FC6\u8DEF\u5F84", kind: "list", placeholder: "\u4E00\u884C\u4E00\u4E2A\u6587\u4EF6\u6216\u76EE\u5F55" }
      ]
    },
    {
      title: "\u672C\u4F1A\u8BDD",
      hint: "\u8BFB\u591A\u5C11\u6700\u8FD1\u7684\u5BF9\u8BDD\uFF0C\u4EE5\u53CA\u672C\u9875\u5DF2\u7ECF\u8BF4\u5B8C\u7684\u53E5\u5B50\u3002",
      fields: [
        { key: "conversationMessages", label: "\u4F1A\u8BDD\u6D88\u606F\u6761\u6570", kind: "number", suffix: "\u6761" },
        { key: "conversationMessageChars", label: "\u5355\u6761\u4F1A\u8BDD\u957F\u5EA6", kind: "number", suffix: "\u5B57" },
        { key: "historyMessages", label: "\u672C\u9875\u53E5\u5B50\u6761\u6570", kind: "number", suffix: "\u53E5" },
        { key: "historyChars", label: "\u5355\u53E5\u957F\u5EA6", kind: "number", suffix: "\u5B57" }
      ]
    },
    {
      title: "\u884C\u4E3A",
      hint: "\u4EC0\u4E48\u65F6\u5019\u4E0D\u731C\u3001\u731C\u591A\u957F\u3001\u7B49\u591A\u4E45\u3002",
      fields: [
        { key: "minDraftChars", label: "\u6700\u5C11\u5B57\u6570", kind: "number", suffix: "\u5B57" },
        { key: "maxDraftChars", label: "\u8349\u7A3F\u4E0A\u9650", kind: "number", suffix: "\u5B57" },
        { key: "maxPredictionChars", label: "\u7EED\u5199\u4E0A\u9650", kind: "number", suffix: "\u5B57" },
        { key: "callTimeoutMs", label: "\u8D85\u65F6", kind: "number", suffix: "ms" },
        { key: "debounceMs", label: "\u8F93\u5165\u9632\u6296", kind: "number", suffix: "ms\uFF08\u6700\u4F4E 1000\uFF09", min: 1e3 }
      ]
    }
  ];
  var FIELD_KEYS = GROUPS.flatMap((group) => group.fields.map((field) => field.key));
  function resolveEntryId(configForms) {
    try {
      const snapshot = configForms.describe().getSnapshot();
      const namespaces = snapshot?.view?.namespaces;
      if (Array.isArray(namespaces)) {
        for (const entry of namespaces) {
          const id = String(entry?.namespace ?? entry?.id ?? entry?.name ?? "");
          if (/telepathy/i.test(id)) return id;
        }
      }
    } catch {
    }
    return "dsh-telepathy";
  }
  function toInputValue(field, value) {
    if (field.kind === "list") return Array.isArray(value) ? value.join("\n") : "";
    return value === void 0 || value === null ? "" : String(value);
  }
  function fromInputValue(field, text) {
    if (field.kind === "list") {
      return String(text).split("\n").map((line) => line.trim()).filter((line) => line !== "");
    }
    if (field.kind === "number") {
      const trimmed = String(text).trim();
      if (trimmed === "") return void 0;
      const number = Number(trimmed);
      return Number.isFinite(number) ? number : void 0;
    }
    return String(text);
  }
  function createSettingsPage(React, configForms) {
    const h = React.createElement;
    const { useEffect, useMemo, useState } = React;
    const serviceOf = () => typeof configForms === "function" ? configForms() : configForms;
    const textStyle = {
      width: "100%",
      boxSizing: "border-box",
      padding: "5px 8px",
      borderRadius: 8,
      border: "1px solid var(--dsw-alias-border-l1)",
      background: "var(--dsw-alias-bg-overlay)",
      color: "var(--dsw-alias-label-primary)",
      font: "inherit",
      fontSize: 13
    };
    const labelStyle = { fontSize: 13, color: "var(--dsw-alias-label-primary)" };
    const hintStyle = { fontSize: 12, color: "var(--dsw-alias-label-secondary)", lineHeight: 1.5 };
    const rowStyle = {
      display: "grid",
      gridTemplateColumns: "150px minmax(0, 1fr)",
      gap: 12,
      alignItems: "center",
      padding: "8px 0",
      borderTop: "1px solid var(--dsw-alias-border-l2)"
    };
    function Field({ field, value, onChange }) {
      const input = field.kind === "list" ? h("textarea", {
        "data-field": field.key,
        value: toInputValue(field, value),
        placeholder: field.placeholder,
        rows: 3,
        style: { ...textStyle, resize: "vertical" },
        onChange: (event) => onChange(fromInputValue(field, event.target.value))
      }) : h("input", {
        "data-field": field.key,
        type: field.kind === "number" ? "number" : "text",
        value: toInputValue(field, value),
        placeholder: field.placeholder,
        step: field.step,
        min: field.min,
        style: textStyle,
        onChange: (event) => onChange(fromInputValue(field, event.target.value))
      });
      return h(
        "div",
        { style: rowStyle },
        h(
          "div",
          { style: { display: "flex", alignItems: "baseline", gap: 6 } },
          h("span", { style: labelStyle }, field.label),
          field.suffix ? h("span", { style: hintStyle }, field.suffix) : null
        ),
        input
      );
    }
    return function TelepathySettingsPage(props) {
      const injected = typeof props?.injected === "function" ? props.injected() : props;
      const service = injected?.configForms ?? serviceOf();
      const entryId = useMemo(() => resolveEntryId(service), [service]);
      const [snapshot, setSnapshot] = useState(() => {
        try {
          return service.get(entryId).getSnapshot();
        } catch {
          return { status: "loading", value: void 0 };
        }
      });
      const [edits, setEdits] = useState({});
      const [saving, setSaving] = useState(false);
      const [notice, setNotice] = useState(null);
      useEffect(() => {
        if (!service) return void 0;
        let form;
        try {
          form = service.get(entryId);
        } catch {
          return void 0;
        }
        const sync = () => setSnapshot(form.getSnapshot());
        sync();
        return form.subscribe(sync);
      }, [service, entryId]);
      const value = snapshot?.value && typeof snapshot.value === "object" ? snapshot.value : {};
      const writable = snapshot?.writable !== false;
      const dirty = Object.keys(edits).length > 0;
      const save = async () => {
        if (!service || !dirty) return;
        setSaving(true);
        setNotice(null);
        try {
          const form = service.get(entryId);
          const ops = Object.entries(edits).filter(([, next]) => next !== void 0).map(([key, next]) => {
            const value2 = key === "debounceMs" ? Math.max(1e3, Math.trunc(Number(next) || 0)) : next;
            return { op: "set", path: [key], value: value2 };
          });
          const ok = ops.length === 0 ? true : await form.mutate(ops, snapshot?.revision);
          setNotice(
            ok ? { kind: "ok", text: ops.length === 0 ? "\u6CA1\u6709\u53EF\u4FDD\u5B58\u7684\u6539\u52A8\u3002" : "\u5DF2\u4FDD\u5B58\uFF0C\u9A6C\u4E0A\u751F\u6548\uFF0C\u4E0D\u7528\u91CD\u542F\u3002" } : { kind: "error", text: "\u4FDD\u5B58\u88AB\u62D2\u7EDD\uFF0C\u8BF7\u91CD\u8BD5\u3002" }
          );
          if (ok) setEdits({});
        } catch (error) {
          setNotice({ kind: "error", text: String(error?.message ?? error) });
        } finally {
          setSaving(false);
        }
      };
      const header = h(
        "div",
        { style: { display: "flex", alignItems: "center", gap: 12, padding: "4px 0 10px" } },
        h(
          "div",
          { style: { flex: 1 } },
          h("div", { style: { fontSize: 15, fontWeight: 600, color: "var(--dsw-alias-label-primary)" } }, "\u5FC3\u6709\u7075\u7280"),
          h("div", { style: hintStyle }, "DSH \u8F93\u5165\u6846\u91CC\u7684\u7EED\u5199\u9884\u6D4B\uFF1A\u5168\u90E8\u53C2\u6570\u90FD\u5728\u8FD9\u91CC\uFF0C\u6539\u5B8C\u4FDD\u5B58\u5373\u53EF\u3002")
        ),
        h("button", {
          type: "button",
          onClick: save,
          disabled: saving || !dirty || !writable,
          style: {
            padding: "6px 14px",
            borderRadius: 8,
            border: "1px solid var(--dsw-alias-border-l1)",
            background: dirty ? "var(--dsw-alias-bg-overlay)" : "transparent",
            color: "var(--dsw-alias-label-primary)",
            font: "inherit",
            fontSize: 13,
            cursor: dirty && !saving ? "pointer" : "default",
            opacity: saving || !dirty ? 0.55 : 1
          }
        }, saving ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58")
      );
      const status = (() => {
        if (!service) return "\u8BBE\u7F6E\u670D\u52A1\u672A\u5C31\u7EEA";
        if (snapshot?.status === "loading") return "\u6B63\u5728\u8BFB\u53D6\u914D\u7F6E\u2026";
        if (snapshot?.status === "missing") return "\u8FD9\u53F0 DSH \u8FD8\u6CA1\u628A\u7075\u7280\u6CE8\u518C\u6210\u53EF\u914D\u7F6E\u9879\uFF0C\u5148\u91CD\u542F\u4E00\u6B21\u3002";
        if (writable === false) return "\u5F53\u524D\u914D\u7F6E\u53EA\u8BFB\u3002";
        return null;
      })();
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", padding: "4px 2px 24px" } },
        header,
        status ? h("div", { style: hintStyle }, status) : null,
        notice ? h("div", { style: { ...hintStyle, color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary)" : "var(--dsw-alias-state-error-primary)" } }, notice.text) : null,
        ...GROUPS.map(
          (group) => h(
            "section",
            { key: group.title, style: { marginTop: 14 } },
            h("div", { style: { fontSize: 13, fontWeight: 600, color: "var(--dsw-alias-label-primary)" } }, group.title),
            h("div", { style: { ...hintStyle, marginBottom: 2 } }, group.hint),
            ...group.fields.map(
              (field) => h(Field, {
                key: field.key,
                field,
                value: Object.prototype.hasOwnProperty.call(edits, field.key) ? edits[field.key] : value[field.key],
                onChange: (next) => setEdits((current) => ({ ...current, [field.key]: next }))
              })
            )
          )
        ),
        h(
          "div",
          { style: { ...hintStyle, marginTop: 16 } },
          "\u8FD9\u4E9B\u503C\u5199\u8FDB profile \u7684\u63D2\u4EF6\u914D\u7F6E\uFF1B\u4FDD\u5B58\u540E\u7075\u7280\u5F53\u573A\u6362\u7528\u65B0\u503C\uFF0C\u4E0D\u7528\u91CD\u542F\u3002"
        )
      );
    };
  }

  // src/client/entry.js
  window.__ModuleLoader__.load({
    id: "dsh-telepathy",
    factory(require2) {
      const React = require2("react");
      const store = createStore();
      return {
        inject: ["slots"],
        apply(ctx) {
          const Hint = createHint(React, store, () => resolveSessionId(ctx));
          ctx.slots.inject(
            "conversation.input.overlay",
            () => ctx.slots.register(
              {
                name: "conversation.input.overlay",
                id: "dsh-telepathy",
                order: 40
              },
              Hint
            )
          );
          ctx.effect(() => installKeys(store));
          const SettingsPage = createSettingsPage(React, () => ctx.get("configForms"));
          ctx.slots.inject(
            "settings.section",
            () => ctx.slots.register(
              {
                name: "settings.section",
                id: "dsh-telepathy",
                order: 45,
                label: () => "\u5FC3\u6709\u7075\u7280"
              },
              SettingsPage
            )
          );
        }
      };
    }
  });
})();
