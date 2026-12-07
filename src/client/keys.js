/**
 * Composer keys, caught in the capture phase and only while a hint is visible.
 *
 * The listener sits on `window`, not `document`: window capture is the first
 * stop in the propagation path, so neither the shipped keymap nor a later
 * capture listener can swallow `Tab` before we see it. `Tab` accepts,
 * `Escape` throws the hint away without consuming the key. Any other press, a
 * press outside the editor, or a key that belongs to an IME composition
 * passes through untouched.
 *
 * Tab is only taken from the text field itself. The composer card also holds
 * the model / permission / attach buttons; those keep their normal Tab
 * navigation even while a hint is showing.
 *
 * Every decision is reported to the host's `/diag` route (best effort) so the
 * accept path can be triaged from `curl` when nobody can watch the page.
 */
export function installKeys(store, {
  cardSelector = '[data-composer-card]',
  editorSelector = '[contenteditable="true"], textarea, input',
  targetWindow = globalThis.window,
} = {}) {
  // `closest` is duck-typed on purpose: `instanceof Element` breaks across
  // realms (an iframe or a test sandbox), while `closest` never lies.
  function inCard(target) {
    return typeof target?.closest === 'function' && target.closest(cardSelector) !== null
  }

  /** The text field, not a button that happens to live on the same card. */
  function inEditor(target) {
    if (typeof target?.closest !== 'function') return false
    if (target.isContentEditable === true) return true
    return target.closest(editorSelector) !== null
  }

  function onKeyDown(event) {
    const { prediction } = store.snapshot()
    if (prediction === '') return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    // A composing IME is still spelling one word: its keys belong to the input
    // method, never to Tab-to-accept.
    if (event.isComposing === true || event.keyCode === 229) return

    const target = event.target
    if (!inCard(target) || !inEditor(target)) return

    if (event.key === 'Tab' && !event.shiftKey) {
      const accepted = store.accept()
      store.report('tab', {
        accepted,
        target: typeof target?.tagName === 'string' ? target.tagName.toLowerCase() : 'unknown',
      })
      // A failed insert is not an accept: let the browser move the focus
      // instead of leaving the key pressed into nothing.
      if (accepted) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
      }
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
