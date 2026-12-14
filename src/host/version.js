/**
 * The version this bundle was built from.
 *
 * Resolved from package.json at load time so `status` can never drift from the
 * thing that is actually installed (a hardcoded string already lied once).
 * `createRequire` resolves it relative to this module, so the same two-up path
 * works from `src/host/` and from the bundled `dist/host/index.js`.
 */
import { createRequire } from 'node:module'

const source = createRequire(import.meta.url)

function readVersion() {
  try {
    const pkg = source('../../package.json')
    return typeof pkg?.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

export const PACKAGE_VERSION = readVersion()
