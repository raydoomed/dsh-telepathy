/**
 * The version this bundle was built from.
 *
 * Resolved from package.json at load time so `status` can never drift from the
 * thing that is actually installed (a hardcoded string already lied once).
 * esbuild inlines the JSON import in the dist bundle; running from `src/` hits
 * the same file two directories up.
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
