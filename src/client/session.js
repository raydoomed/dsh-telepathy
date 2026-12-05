/**
 * Which session the composer currently belongs to.
 *
 * The overlay slot hands its entries the session *standard props* only; none of
 * them carries an id. The id lives on the session binding the slot runtime
 * renders under, which the client half of `@deepseek-ai/dsh-client-ui-session`
 * publishes as `uiSession.adapter.current`. That value is read defensively:
 * every step is optional, and a missing id only costs the model its context.
 */

/** @param {any} source a binding source (`{ value }`) or an observable (`{ getSnapshot }`) */
function bindingOf(source) {
  if (source === null || source === undefined) return undefined
  if (source.value !== undefined) return source.value
  if (typeof source.getSnapshot === 'function') return source.getSnapshot()
  return undefined
}

/**
 * @param {any} ctx the plugin's client context
 * @returns {string | undefined} the active session id, when there is one
 */
export function resolveSessionId(ctx) {
  try {
    const uiSession = typeof ctx?.get === 'function' ? ctx.get('uiSession') : undefined
    const binding = bindingOf(uiSession?.adapter?.current)
    const key = binding?.key
    return typeof key === 'string' && key !== '' ? key : undefined
  } catch {
    return undefined
  }
}
