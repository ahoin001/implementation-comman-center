import { flushSync } from 'react-dom'

/**
 * One source of truth for "a view transition is running right now".
 *
 * Every transition, whether React Router starts it for a `viewTransition` link or we start it
 * for an in-page morph, goes through `document.startViewTransition`. We wrap that once so we
 * always know when one is active and what kind it is:
 *
 * - `route` (default): a screen swap. The page area slides out and the next one rises in.
 * - `local`: an in-page change (layout toggle, comment drawer). Only the named element morphs;
 *   the rest of the page crossfades in place so nothing appears to move.
 *
 * The kind is written to `<html data-vt>` for the CSS in icc.css, and removed when the last
 * transition settles. This replaces the old module flag that was set on click and cleared by a
 * timer, which could stay stuck on and skip the next page's entrance.
 */
export type ViewTransitionKind = 'route' | 'local'

let active = 0
let nextKind: ViewTransitionKind = 'route'
let installed = false

function install() {
  if (installed || typeof document === 'undefined') return
  if (typeof document.startViewTransition !== 'function') return
  installed = true
  const native = document.startViewTransition.bind(document)
  const root = document.documentElement

  document.startViewTransition = ((arg?: Parameters<typeof native>[0]) => {
    const kind = nextKind
    nextKind = 'route'
    active += 1
    root.dataset.vt = kind
    const transition = native(arg)
    void transition.finished
      .catch(() => undefined)
      .finally(() => {
        active = Math.max(0, active - 1)
        if (active === 0) delete root.dataset.vt
      })
    return transition
  }) as typeof document.startViewTransition
}

install()

/** True while any view transition (router or in-page) is capturing or animating. */
export function isViewTransitionActive() {
  return active > 0
}

function canTransition(reduce?: boolean | null) {
  return !reduce && typeof document.startViewTransition === 'function'
}

function start(kind: ViewTransitionKind, update: () => void) {
  nextKind = kind
  return document.startViewTransition(() => {
    flushSync(update)
  })
}

/** Swap a large part of the screen (kickoff call open/close, step changes) like a page change. */
export function runViewTransition(
  update: () => void,
  reduce?: boolean | null,
  kind: ViewTransitionKind = 'route'
) {
  if (!canTransition(reduce)) {
    update()
    return
  }
  try {
    start(kind, update)
  } catch {
    nextKind = 'route'
    update()
  }
}

/** Arm a shared-element name, then morph old → new in place. */
export function runSharedElementTransition(
  arm: () => void,
  update: () => void,
  done: () => void,
  reduce?: boolean | null
) {
  if (!canTransition(reduce)) {
    update()
    return
  }
  flushSync(arm)
  try {
    const transition = start('local', update)
    void transition.finished.catch(() => undefined).finally(done)
  } catch {
    nextKind = 'route'
    update()
    done()
  }
}
