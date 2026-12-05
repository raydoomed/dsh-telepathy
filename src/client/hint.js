/**
 * The hint itself: one pill floating in the composer card.
 *
 * It is not inline ghost text on purpose — inline rendering would mean writing
 * into the editor's own DOM, which DSH plugins are not allowed to leverage. The
 * pill uses theme tokens only, so every theme repaints it correctly, and it
 * fades in so a 2s prediction never feels like a jump-scare.
 */
export function createHint(React, store, resolveSessionId) {
  const h = React.createElement

  const anchorStyle = { position: 'relative', width: '100%', height: 0 }

  // The overlay anchor is a zero-height strip at the card's TOP edge; the card
  // itself is `position: relative` with no clipping, so this row floats just
  // over the composer instead of covering the draft or the toolbar.
  const rowStyle = {
    position: 'absolute',
    left: 8,
    maxWidth: 'calc(100% - 16px)',
    bottom: 'calc(100% + 6px)',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    pointerEvents: 'none',
  }

  const chipStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '1px 6px',
    borderRadius: 999,
    border: '1px solid var(--dsw-alias-border-l1)',
    background: 'var(--dsw-alias-bg-overlay)',
    color: 'var(--dsw-alias-label-secondary)',
    font: 'inherit',
    fontSize: 10,
    lineHeight: '14px',
    opacity: 0.72,
    pointerEvents: 'auto',
    cursor: 'default',
    userSelect: 'none',
  }

  const pillStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    maxWidth: 'min(72%, 420px)',
    padding: '3px 8px 3px 7px',
    borderRadius: 999,
    border: '1px solid var(--dsw-alias-border-l2)',
    background: 'var(--dsw-alias-bg-overlay)',
    color: 'var(--dsw-alias-label-secondary)',
    font: 'inherit',
    fontSize: 12,
    lineHeight: '18px',
    cursor: 'pointer',
    userSelect: 'none',
    pointerEvents: 'auto',
    zIndex: 2,
    transition: 'opacity 140ms ease, transform 140ms ease',
  }

  const arrowStyle = {
    fontSize: 11,
    opacity: 0.7,
    color: 'var(--dsw-alias-label-secondary)',
  }

  const textStyle = {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: 'var(--dsw-alias-label-primary)',
  }

  const keyStyle = {
    padding: '0 4px',
    borderRadius: 4,
    border: '1px solid var(--dsw-alias-border-l1)',
    fontSize: 10,
    lineHeight: '14px',
    color: 'var(--dsw-alias-label-secondary)',
  }

  return function Hint(props) {
    const { useInput, inputActions } = props ?? {}
    const draft = typeof useInput === 'function' ? useInput((state) => state?.draft ?? '') : ''

    const [, redraw] = React.useState(0)
    const [visible, setVisible] = React.useState(false)
    const [status, setStatus] = React.useState(null)

    React.useEffect(() => {
      return store.subscribe(() => redraw((value) => value + 1))
    }, [])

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
      // how many memory rules the host loaded). It never blocks anything.
      let alive = true
      fetch('/dsh-telepathy/status')
        .then((response) => (response.ok ? response.json() : null))
        .then((payload) => { if (alive) setStatus(payload) })
        .catch(() => {})
      return () => { alive = false }
    }, [])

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
    const chipTitle = status === null
      ? 'dsh-telepathy · 按 Tab 接受续写，Esc 忽略'
      : `dsh-telepathy ${status.version ?? ''} · ${status.model?.provider ?? ''}/${status.model?.model ?? ''} · 长期记忆 ${status.memoryLines ?? 0} 条 · 按 Tab 接受，Esc 忽略`

    const chipNode = h(
      'span',
      {
        style: chipStyle,
        title: chipTitle,
        'data-dsh-telepathy': 'status',
        'data-state': asking ? 'asking' : error ? 'error' : 'ready',
      },
      h('span', { 'aria-hidden': 'true', style: { color: chipDot, fontSize: 9, lineHeight: '12px' } }, '●'),
      h('span', {}, chipLabel),
    )

    return h(
      'div',
      { style: anchorStyle, 'data-dsh-telepathy': 'anchor' },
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
                style: {
                  ...pillStyle,
                  opacity: visible ? 1 : 0,
                  transform: visible ? 'translateY(0)' : 'translateY(2px)',
                },
                title: '按 Tab 接受这段续写，Esc 忽略',
                'aria-label': `续写：${prediction}。按 Tab 接受，Esc 忽略`,
                'data-dsh-telepathy': 'hint',
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => store.accept(),
              },
              h('span', { style: arrowStyle, 'aria-hidden': 'true' }, '↳'),
              h('span', { style: textStyle }, prediction),
              h('span', { style: keyStyle, 'aria-hidden': 'true' }, 'Tab'),
            ),
      ),
    )
  }
}
