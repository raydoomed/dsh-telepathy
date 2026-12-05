/**
 * Composer keys, caught in the capture phase and only while a hint is visible.
 *
 * The listener sits on `window`, not `document`: window capture is the first
 * stop in the propagation path, so neither the shipped keymap nor a later
 * capture listener can swallow `Tab` before we see it. `Tab` accepts,
 * `Escape` throws the hint away without consuming the key. Any other press, or
 * any press outside the composer card, passes through untouched.
 *
 * Every decision is reported to the host's `/diag` route (best effort) so the
 * accept path can be triaged from `curl` when nobody can watch the page.
 */
export function installKeys(store, { cardSelector = '[data-composer-card]', targetWindow = globalThis.window } = {}) {
  // `closest` is duck-typed on purpose: `instanceof Element` breaks across
  // realms (an iframe or a test sandbox), while `closest` never lies.
  function inCard(target) {
    return typeof target?.closest === 'function' && target.closest(cardSelector) !== null
  }

  function onKeyDown(event) {
    const { prediction } = store.snapshot()
    if (prediction === '') return
    if (event.altKey || event.ctrlKey || event.metaKey) return

    const target = event.target
    if (!inCard(target)) return

    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const accepted = store.accept()
      store.report('tab', {
        accepted,
        target: typeof target?.tagName === 'string' ? target.tagName.toLowerCase() : 'unknown',
      })
      return
    }
    if (event.key === 'Escape') {
      store.dismiss()
      store.report('escape', {})
    }
  }

  if (targetWindow?.addEventListener === undefined) return () => {}
  targetWindow.addEventListener('keydown', onKeyDown, true)
  return () => targetWindow.removeEventListener('keydown', onKeyDown, true)
}
