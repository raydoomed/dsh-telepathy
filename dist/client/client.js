(() => {
  // src/shared/lexicon.js
  var ASSISTANT_REQUEST = {
    englishOpeners: /^(please|can you|could you)\b/i,
    chineseOpeners: [
      "\u5E2E\u6211",
      "\u5E2E\u5FD9",
      "\u8BF7",
      "\u9EBB\u70E6",
      "\u80FD\u5426",
      "\u80FD\u4E0D\u80FD",
      "\u53EF\u4EE5\u5E2E\u6211",
      "\u7ED9\u6211",
      "\u4F60\u80FD",
      "\u60A8\u80FD",
      "\u4F60\u80FD\u4E0D\u80FD"
    ],
    /** Cue that a Chinese opener is aimed at the assistant. */
    addressedToAssistant: /[你您]|吗\s*$|[？?]\s*$/
  };
  var META_COMMENTARY = [
    "\u4E0D\u9700\u8981\u8865\u5168",
    "\u4E0D\u9700\u8981\u8865\u5145",
    "\u5B8C\u6574\u7684\u53E5\u5B50",
    "\u5DF2\u7ECF\u5B8C\u6574",
    "\u8FD4\u56DE\u7A7A",
    "\u7A7A\u5B57\u7B26\u4E32",
    "empty string",
    "nothing to add",
    "no completion",
    "reply with",
    "do not need",
    "does not need",
    "\u5B8C\u6574\u7684\u8BF7\u6C42",
    "\u5E94\u8F93\u51FA\u7A7A",
    "\u8F93\u51FA\u7A7A\u5B57\u7B26\u4E32",
    "\u6309\u89C4\u5219",
    "\u8FD9\u4E2Adraft",
    "draft \u662F"
  ];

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
    maxPrediction: 120,
    /** A single completion attempt never runs longer than this. */
    callTimeoutMs: 12e3,
    /** How many earlier messages steer the continuation. */
    historyMessages: 3,
    /** How much of one earlier message is kept. */
    historyChars: 200,
    profileLines: 8,
    profileChars: 120
  };
  function clipDraft(value, limit = LIMITS.maxDraft) {
    if (typeof value !== "string") return "";
    const text = value.trimEnd();
    if (text === "") return "";
    if (text.trimStart().startsWith("/")) return "";
    if (/\s\/\S*$/.test(text)) return "";
    if (text.trim().length < LIMITS.minDraft) return "";
    if (!text.includes("/") && text.trim().length >= 6) {
      const head = text.trimStart();
      const chineseRequest = ASSISTANT_REQUEST.chineseOpeners.some((opener) => head.startsWith(opener)) && ASSISTANT_REQUEST.addressedToAssistant.test(text);
      if (ASSISTANT_REQUEST.englishOpeners.test(head) || chineseRequest) return "";
    }
    if (/[。！？!?…]+\s*$/.test(text)) return "";
    return text.length <= limit ? text : text.slice(-limit);
  }
  function isMetaCommentary(text) {
    if (typeof text !== "string") return false;
    const lower = text.toLowerCase();
    return META_COMMENTARY.some((marker) => lower.includes(marker));
  }
  function withoutBrokenSurrogates(text) {
    return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "").replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").replace(/\uFFFD/g, "");
  }
  function cleanPrediction(raw, draft, limit = LIMITS.maxPrediction) {
    if (typeof raw !== "string") return "";
    const line = withoutBrokenSurrogates(raw).replace(/\s+/g, " ").trim().replace(/^["'“”‘’`「」『』]+|["'“”‘’`「」『』]+$/g, "").trim();
    if (line === "") return "";
    if (isMetaCommentary(line)) return "";
    const typed = typeof draft === "string" ? draft : "";
    if (typed.endsWith(line)) return "";
    for (let overlap = Math.min(line.length, typed.length); overlap > 0; overlap -= 1) {
      if (typed.endsWith(line.slice(0, overlap))) {
        const rest = line.slice(overlap);
        return rest.length > limit || rest === "" ? "" : rest;
      }
    }
    return line.length > limit ? "" : line;
  }

  // src/client/store.js
  var DEBOUNCE_MS = 280;
  function createStore(options = {}) {
    const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    const endpoint = options.endpoint ?? ROUTES.predict;
    const streamEndpoint = options.streamEndpoint ?? ROUTES.stream;
    const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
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
    function schedule(text) {
      const draft = clipDraft(text);
      if (draft === "") {
        clear();
        return;
      }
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
    function stillRelevant(draft) {
      const current = lastDraft.trimEnd();
      return current === draft || current.startsWith(draft);
    }
    function applyFrame(frame, draft, current) {
      if (controller !== current) return false;
      if (!stillRelevant(draft)) return false;
      const line = frame.split("\n").find((candidate) => candidate.startsWith("data: "));
      if (line === void 0) return true;
      let payload;
      try {
        payload = JSON.parse(line.slice(6));
      } catch {
        return true;
      }
      if (typeof payload?.text === "string") {
        prediction = cleanPrediction(payload.text, draft);
        emit();
      }
      if (typeof payload?.prediction === "string") {
        prediction = payload.prediction.length > LIMITS.maxPrediction ? "" : payload.prediction;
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
          applyFrame(frame, draft, current);
          if (controller !== current) {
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
      prediction = text.length > LIMITS.maxPrediction ? "" : text;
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
      /** Called on every draft change from the composer. */
      onDraft(text) {
        const raw = String(text ?? "");
        const trimmed = raw.trimEnd();
        if (trimmed === "" && lastDraft.trim().length >= 8) {
          const finished = lastDraft.trim().slice(0, LIMITS.historyChars);
          history = [...history, finished].slice(-LIMITS.historyMessages);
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
  function createHint(React, store, resolveSessionId2) {
    const h = React.createElement;
    const anchorStyle = { position: "relative", width: "100%", height: 0 };
    const rowStyle = {
      position: "absolute",
      left: 8,
      maxWidth: "calc(100% - 16px)",
      bottom: "calc(100% + 6px)",
      display: "flex",
      alignItems: "center",
      gap: 6,
      pointerEvents: "none"
    };
    const chipStyle = {
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      padding: "1px 6px",
      borderRadius: 999,
      border: "1px solid var(--dsw-alias-border-l1)",
      background: "var(--dsw-alias-bg-overlay)",
      color: "var(--dsw-alias-label-secondary)",
      font: "inherit",
      fontSize: 10,
      lineHeight: "14px",
      opacity: 0.72,
      pointerEvents: "auto",
      cursor: "default",
      userSelect: "none"
    };
    const pillStyle = {
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      maxWidth: "min(72%, 420px)",
      padding: "3px 8px 3px 7px",
      borderRadius: 999,
      border: "1px solid var(--dsw-alias-border-l2)",
      background: "var(--dsw-alias-bg-overlay)",
      color: "var(--dsw-alias-label-secondary)",
      font: "inherit",
      fontSize: 12,
      lineHeight: "18px",
      cursor: "pointer",
      userSelect: "none",
      pointerEvents: "auto",
      zIndex: 2,
      transition: "opacity 140ms ease, transform 140ms ease"
    };
    const arrowStyle = {
      fontSize: 11,
      opacity: 0.7,
      color: "var(--dsw-alias-label-secondary)"
    };
    const textStyle = {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      color: "var(--dsw-alias-label-primary)"
    };
    const keyStyle = {
      padding: "0 4px",
      borderRadius: 4,
      border: "1px solid var(--dsw-alias-border-l1)",
      fontSize: 10,
      lineHeight: "14px",
      color: "var(--dsw-alias-label-secondary)"
    };
    return function Hint(props) {
      const { useInput, inputActions } = props ?? {};
      const draft = typeof useInput === "function" ? useInput((state) => state?.draft ?? "") : "";
      const [, redraw] = React.useState(0);
      const [visible, setVisible] = React.useState(false);
      const [status, setStatus] = React.useState(null);
      React.useEffect(() => {
        return store.subscribe(() => redraw((value) => value + 1));
      }, []);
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
        fetch("/dsh-telepathy/status").then((response) => response.ok ? response.json() : null).then((payload) => {
          if (alive) setStatus(payload);
        }).catch(() => {
        });
        return () => {
          alive = false;
        };
      }, []);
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
      const chipTitle = status === null ? "dsh-telepathy \xB7 \u6309 Tab \u63A5\u53D7\u7EED\u5199\uFF0CEsc \u5FFD\u7565" : `dsh-telepathy ${status.version ?? ""} \xB7 ${status.model?.provider ?? ""}/${status.model?.model ?? ""} \xB7 \u957F\u671F\u8BB0\u5FC6 ${status.memoryLines ?? 0} \u6761 \xB7 \u6309 Tab \u63A5\u53D7\uFF0CEsc \u5FFD\u7565`;
      const chipNode = h(
        "span",
        {
          style: chipStyle,
          title: chipTitle,
          "data-dsh-telepathy": "status",
          "data-state": asking ? "asking" : error ? "error" : "ready"
        },
        h("span", { "aria-hidden": "true", style: { color: chipDot, fontSize: 9, lineHeight: "12px" } }, "\u25CF"),
        h("span", {}, chipLabel)
      );
      return h(
        "div",
        { style: anchorStyle, "data-dsh-telepathy": "anchor" },
        h(
          "div",
          { style: rowStyle },
          chipNode,
          prediction === "" ? null : h(
            "button",
            {
              type: "button",
              style: {
                ...pillStyle,
                opacity: visible ? 1 : 0,
                transform: visible ? "translateY(0)" : "translateY(2px)"
              },
              title: "\u6309 Tab \u63A5\u53D7\u8FD9\u6BB5\u7EED\u5199\uFF0CEsc \u5FFD\u7565",
              "aria-label": `\u7EED\u5199\uFF1A${prediction}\u3002\u6309 Tab \u63A5\u53D7\uFF0CEsc \u5FFD\u7565`,
              "data-dsh-telepathy": "hint",
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => store.accept()
            },
            h("span", { style: arrowStyle, "aria-hidden": "true" }, "\u21B3"),
            h("span", { style: textStyle }, prediction),
            h("span", { style: keyStyle, "aria-hidden": "true" }, "Tab")
          )
        )
      );
    };
  }

  // src/client/keys.js
  function installKeys(store, { cardSelector = "[data-composer-card]", targetWindow = globalThis.window } = {}) {
    function inCard(target) {
      return typeof target?.closest === "function" && target.closest(cardSelector) !== null;
    }
    function onKeyDown(event) {
      const { prediction } = store.snapshot();
      if (prediction === "") return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (!inCard(target)) return;
      if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const accepted = store.accept();
        store.report("tab", {
          accepted,
          target: typeof target?.tagName === "string" ? target.tagName.toLowerCase() : "unknown"
        });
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
        }
      };
    }
  });
})();
