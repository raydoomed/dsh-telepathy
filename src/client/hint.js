/**
 * The hint itself: one pill floating in the composer card.
 *
 * It is not inline ghost text on purpose — inline rendering would mean writing
 * into the editor's own DOM, which DSH plugins are not allowed to leverage. The
 * pill uses theme tokens only, so every theme repaints it correctly, and it
 * fades in so a 2s prediction never feels like a jump-scare.
 */
/**
 * The border light: one soft band of light sweeps along the pill's own 1px
 * border like a reflection on glass.
 *
 * The band is a linear gradient whose edges fade to transparent, painted on a
 * masked ring (padding-box minus border-box), and only `background-position` is
 * animated — no blur filter and no mask animation, so a frame costs one small
 * gradient repaint instead of compositing a blurred layer. That was the cause
 * of the stutter in the earlier sweep.
 */
/** Card-header row: the chip's height, and the space the card reserves for it.
 *  The space is written as an inline `padding-top: !important` on the closest
 *  `[data-composer-card]` at mount time (see the padding effect below), because
 *  stylesheet rules lose against theme plugins that repaint the same card with
 *  more specific selectors - inline important is the one lever no theme wins. */
export const ROW_HEIGHT = 22
export const ROW_SPACE = 36

/** The status fields the UI consumes, as a comparable string. A poll that
 *  returns the same values must not cause a repaint. */
export function statusKey(payload) {
  return JSON.stringify([
    payload?.version ?? null,
    payload?.model?.provider ?? null,
    payload?.model?.model ?? null,
    payload?.memoryLines ?? null,
    payload?.client ?? null,
  ])
}

const SWEEP_CSS = `
/* Frosted glass (the chosen "deep matte" material): one translucent layer over
   the page, a hairline top catch-light, and a soft shadow underneath. It is
   neutral by construction — every colour comes from theme tokens, so the same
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
/* The label flows warm→cool and back: the gradient is three labels wide, so a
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
`

export function createHint(React, store, resolveSessionId) {
  const h = React.createElement

  const anchorStyle = { position: 'relative', width: '100%', height: 0 }

  // The overlay anchor is a zero-height strip at the card's TOP edge; the card
  // itself is `position: relative` with no clipping, so this row floats just
  // over the composer instead of covering the draft or the toolbar.
  const rowStyle = {
    position: 'absolute',
    top: 6,
    left: 12,
    right: 12,
    height: ROW_HEIGHT,
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'nowrap',
    minWidth: 0,
    gap: 6,
    zIndex: 5,
    pointerEvents: 'none',
  }

  const chipStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
    whiteSpace: 'nowrap',
    gap: 8,
    height: 24,
    padding: '0 11px 0 10px',
    borderRadius: 999,
    font: 'inherit',
    fontSize: 10.5,
    lineHeight: 1,
    letterSpacing: '.4px',
    pointerEvents: 'auto',
    cursor: 'default',
    userSelect: 'none',
  }

  const pillStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    flex: '0 1 auto',
    maxWidth: '100%',
    height: 30,
    padding: '0 12px',
    borderRadius: 999,
    font: 'inherit',
    fontSize: 11.5,
    lineHeight: 1,
    cursor: 'pointer',
    userSelect: 'none',
    pointerEvents: 'auto',
    zIndex: 2,
    transition: 'opacity 140ms ease, transform 140ms ease',
  }

  const textStyle = {
    /* One line, ellipsis, full text on hover. A wrapping pill competes with the
       composer for the eye and pushes the Tab keycap far right; a single line
       keeps the height constant however long the continuation is. */
    flex: '1 1 auto',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    /* Same line box as the label (the pill is 30px): a 1-unit line-height
       centres an 11.5px line's box, but CJK ink inside that box sits about
       1.4px above its centre, so the text reads high. Give the box the pill's
       height and nudge the ink back down a pixel (measured in the live GUI). */
    lineHeight: '30px',
    position: 'relative',
    top: 1,
    textAlign: 'left',
    color: 'inherit',
  }

  /* The label says whose guess this is: the pill is the assistant's reading of
     the sentence, not more of the user's own typing. Small and bold, painted by
     a slow colour flow (`.dsh-tp-tag`) so it reads as "someone is guessing for
     you" without pulling the eye off the prediction itself. */
  const labelStyle = {
    flexShrink: 0,
    whiteSpace: 'nowrap',
    fontSize: 10.5,
    letterSpacing: '.4px',
    fontWeight: 600,
    /* The pill is 30px tall: give the label the same line box so both runs sit
       on one line, then push its ink one pixel further down than the
       prediction's own nudge. At 10.5px the label's glyphs land about a pixel
       higher on the shared baseline than 11.5px text does, and without this the
       two read as two separate lines (measured in the live GUI at 6x: bottoms
       1.17px apart, tops only 0.17px apart). */
    lineHeight: '30px',
    position: 'relative',
    top: 2,
  }

  /* Same centring for the status chip, whose label has no tag styling. */
  const chipLabelStyle = {
    lineHeight: '24px',
    position: 'relative',
    top: 1,
  }

  const keyStyle = {
    flexShrink: 0,
    alignSelf: 'center',
    whiteSpace: 'nowrap',
  }

  return function Hint(props) {
    const { useInput, inputActions } = props ?? {}
    const hostRef = React.useRef(null)
    const draft = typeof useInput === 'function' ? useInput((state) => state?.draft ?? '') : ''
    const phase = typeof useInput === 'function' ? useInput((state) => state?.phase ?? 'plain') : 'plain'

    const [, redraw] = React.useState(0)
    const [visible, setVisible] = React.useState(false)
    const [status, setStatus] = React.useState(null)

    React.useEffect(() => {
      return store.subscribe(() => redraw((value) => value + 1))
    }, [])

    React.useEffect(() => {
      store.setPhase(phase)
    }, [phase])

    React.useEffect(() => {
      store.setAccept({
        insertText: typeof inputActions?.insertText === 'function' ? (text, span) => inputActions.insertText(text, span) : null,
        capture: typeof inputActions?.captureInsertion === 'function' ? () => inputActions.captureInsertion() : null,
        setDraft: typeof inputActions?.setDraft === 'function' ? (text) => inputActions.setDraft(text) : null,
      })
      return () => store.setAccept(null)
    }, [inputActions])

    React.useEffect(() => {
      store.onDraft(typeof draft === 'string' ? draft : '')
    }, [draft])

    React.useEffect(() => {
      // One status read per mount powers the chip tooltip (version, model,
      // how many memory rules the host loaded); a slow re-read keeps the
      // composer's timing in step with the settings page, so tuning a value
      // never needs a restart.
      let alive = true
      // Only the fields the chip and the composer actually read take part in
      // the comparison; a status ping that carries nothing new (same version,
      // model, memory count, settings) must not repaint the row every 3s.
      let seen = ''
      const read = () =>
        fetch('/dsh-telepathy/status')
          .then((response) => (response.ok ? response.json() : null))
          .then((payload) => {
            if (!alive) return
            const key = statusKey(payload)
            if (key === seen) return
            seen = key
            setStatus(payload)
            store.applySettings(payload?.client)
          })
          .catch(() => {})
      void read()
      const timer = setInterval(() => void read(), 3000)
      return () => {
        alive = false
        clearInterval(timer)
      }
    }, [])

    React.useEffect(() => {
      // Reserve the header row by growing the card itself: an inline
      // `padding-top` beats every stylesheet a theme can throw at it. The card
      // node can be replaced at any time — a theme switch, a hot reload, a
      // session change — so the reservation follows whatever card hosts this
      // row now instead of trusting the one seen on first mount.
      let alive = true
      let card = null
      let restore = null
      let tries = 0
      let scheduled = false

      const pad = (next) => {
        if (next === card) return
        if (restore !== null) restore()
        card = next
        restore = null
        if (card === null) return
        const before = card.style.getPropertyValue('padding-top')
        card.style.setProperty('padding-top', ROW_SPACE + 'px', 'important')
        restore = () => {
          if (before === '') card.style.removeProperty('padding-top')
          else card.style.setProperty('padding-top', before)
        }
      }

      const apply = () => {
        if (!alive) return
        const next = hostRef.current === null ? null : hostRef.current.closest('[data-composer-card]')
        if (next === null) {
          // The overlay can be mounted before its card on first paint.
          if (tries++ < 20) setTimeout(apply, 100)
          return
        }
        pad(next)
      }

      const schedule = () => {
        if (scheduled) return
        // Steady state: the row is still hosted by the card this effect padded.
        // A different card means the row moved, and only re-running apply can
        // follow it; the old card may stay connected while that happens.
        if (card !== null && card.isConnected) {
          const hosted = hostRef.current === null ? null : hostRef.current.closest('[data-composer-card]')
          if (hosted === null || hosted === card) return
        }
        scheduled = true
        const run = () => {
          scheduled = false
          apply()
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
        else setTimeout(run, 16)
      }

      const observer = typeof MutationObserver === 'function' && typeof document !== 'undefined'
        ? new MutationObserver(schedule)
        : null
      if (observer !== null) observer.observe(document.body, { childList: true, subtree: true })

      apply()
      return () => {
        alive = false
        if (observer !== null) observer.disconnect()
        if (restore !== null) restore()
      }
    }, [])

    React.useEffect(() => {
      // A composing IME is still spelling one word; the store must not treat
      // those pauses as finished sentences. Listen on the document because the
      // composer's editor node can be replaced by a theme or by re-render.
      const start = () => store.setComposing(true)
      const end = () => store.setComposing(false)
      document.addEventListener('compositionstart', start, true)
      document.addEventListener('compositionend', end, true)
      return () => {
        document.removeEventListener('compositionstart', start, true)
        document.removeEventListener('compositionend', end, true)
      }
    }, [store])

    React.useEffect(() => {
      // Re-check on every render: the overlay entry is reused when the user
      // switches sessions inside the same page, and a stale id would feed the
      // previous session's history into the next session's prediction.
      const sessionId = typeof resolveSessionId === 'function' ? resolveSessionId() : undefined
      store.setSessionId(sessionId)
      store.announce(sessionId)
    })

    const { prediction, asking, error } = store.snapshot()

    // Fade the pill in on the next frame so the first paint is never a sudden
    // rectangle; reset when the hint changes so each new hint animates.
    React.useEffect(() => {
      if (prediction === '') {
        setVisible(false)
        return undefined
      }
      const timer = setTimeout(() => setVisible(true), 16)
      return () => clearTimeout(timer)
    }, [prediction])

    // The product name carries the identity; the state word carries the state.
    const chipLabel = `心有灵犀 · ${asking ? '在想' : error ? '离线' : '待命'}`
    const chipDot = error
      ? 'var(--dsw-alias-state-error-primary)'
      : asking
        ? 'var(--dsw-alias-state-warn-primary)'
        : 'var(--dsw-alias-state-success-primary)'
    // The chip speaks about the plugin's health only; the key hints belong to
    // the suggestion pill, which is where they can actually be followed.
    const chipTitle = status === null
      ? 'dsh-telepathy · 状态读取中'
      : `dsh-telepathy ${status.version ?? ''} · ${status.model?.provider ?? ''}/${status.model?.model ?? ''} · 长期记忆 ${status.memoryLines ?? 0} 条`

    const chipNode = h(
      'span',
      {
        style: chipStyle,
        className: 'dsh-tp-frost',
        title: chipTitle,
        'data-dsh-telepathy': 'status',
        'data-state': asking ? 'asking' : error ? 'error' : 'ready',
      },
      h('span', {
        'aria-hidden': 'true',
        className: asking ? 'dsh-tp-breathe' : undefined,
        style: {
          width: 7,
          height: 7,
          borderRadius: 999,
          background: chipDot,
          flex: '0 0 auto',
          boxShadow: asking ? '0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)' : 'none',
        },
      }),
      h('span', { style: chipLabelStyle }, chipLabel),
    )

    // While the composer is submitting, the theme may animate the card into
    // the transcript; the row must not travel with it. Keep the anchor mounted
    // (it owns the card padding) and hide only what is painted.
    const rowVisible = phase === 'plain'

    return h(
      'div',
      { ref: hostRef, style: rowVisible ? anchorStyle : { ...anchorStyle, display: 'none' }, 'data-dsh-telepathy': 'anchor' },
      h('style', { dangerouslySetInnerHTML: { __html: SWEEP_CSS } }),
      h(
        'div',
        { style: rowStyle },
        chipNode,
        prediction === ''
          ? null
          : h(
              'button',
              {
                type: 'button',
                className: 'dsh-tp-frost',
                style: {
                  ...pillStyle,
                  opacity: visible ? 1 : 0,
                  transform: visible ? 'translateY(0)' : 'translateY(2px)',
                  '--dsh-tp-ink': 'color-mix(in srgb, var(--dsw-alias-label-primary) 42%, transparent)',
                },
                title: '助手猜你接下来会这么说，按 Tab 插入输入框，Esc 忽略',
                'aria-label': `猜你要说：${prediction}。按 Tab 插入输入框，Esc 忽略`,
                'data-dsh-telepathy': 'hint',
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => store.accept(),
              },
              h('i', { className: 'dsh-tp-sweep-soft', 'aria-hidden': 'true' }),
              h('i', { className: 'dsh-tp-sweep', 'aria-hidden': 'true' }),
              h('span', { className: 'dsh-tp-tag', style: labelStyle, 'aria-hidden': 'true' }, '猜你要说'),
              h('span', { style: textStyle, title: prediction }, prediction),
              h('span', { className: 'dsh-tp-key', style: keyStyle, 'aria-hidden': 'true' }, 'Tab'),
            ),
      ),
    )
  }
}
