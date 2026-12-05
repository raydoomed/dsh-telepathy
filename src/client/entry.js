/**
 * Client entry: takes a seat in `conversation.input.overlay`.
 *
 * That slot is a `list` slot with `scope: 'session'` and `replaceRisk: 'none'`
 * — the same seat the shipped slash-trigger menu uses. Entries receive the
 * session standard props (`useInput`, `inputActions`), which
 * is all this plugin needs: read the draft, insert the accepted continuation.
 *
 * `react` is the only module taken from the loader's `require`; the plugin's own
 * modules are bundled in, and no Harness client package is imported (plugins
 * must not require them).
 */
import { createStore } from './store.js'
import { createHint } from './hint.js'
import { installKeys } from './keys.js'
import { resolveSessionId } from './session.js'

window.__ModuleLoader__.load({
  id: 'dsh-telepathy',
  factory(require) {
    const React = require('react')
    const store = createStore()

    return {
      inject: ['slots'],
      apply(ctx) {
        const Hint = createHint(React, store, () => resolveSessionId(ctx))
        ctx.slots.inject('conversation.input.overlay', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.overlay',
              id: 'dsh-telepathy',
              order: 40,
            },
            Hint,
          ),
        )
        ctx.effect(() => installKeys(store))
      },
    }
  },
})
