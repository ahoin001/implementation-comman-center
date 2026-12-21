import { useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion, type Transition, type Variants } from 'framer-motion'
import { ease } from '@/lib/motion'
import { isViewTransitionActive } from '@/lib/viewTransition'
import { cn } from '@/lib/utils'

/**
 * Shared motion for things that come, go, or change size inside a screen.
 * Follows MOTION.md: one ease, blur-rise for arrivals, stagger capped at 240ms,
 * and nothing moves under reduced motion.
 */

export const STAGGER_STEP = 0.05
export const STAGGER_CAP = 0.24

export function staggerAt(index: number) {
  return Math.min(index * STAGGER_STEP, STAGGER_CAP)
}

const instant: Transition = { duration: 0 }
export const sizeTransition: Transition = { duration: 0.32, ease }
const fadeOut: Transition = { duration: 0.18, ease }

/**
 * True when this screen arrived through a view transition. The transition already moved the
 * page, so first-mount entrances stay still (same rule as `.page-settled` in icc.css).
 */
export function useArrivedByTransition() {
  const [arrived] = useState(isViewTransitionActive)
  return arrived
}

/**
 * Rows and blocks that join or leave a list. They open and close their own height, so the
 * list grows and shrinks smoothly instead of snapping. `custom` is the stagger index.
 */
export const collapseVariants: Variants = {
  hidden: { opacity: 0, height: 0, overflow: 'hidden' },
  shown: (index: number = 0) => ({
    opacity: 1,
    height: 'auto',
    transition: {
      height: { ...sizeTransition, delay: staggerAt(index) },
      opacity: { duration: 0.28, ease, delay: staggerAt(index) + 0.06 },
    },
    transitionEnd: { overflow: 'visible' },
  }),
  gone: {
    opacity: 0,
    height: 0,
    overflow: 'hidden',
    transition: { height: sizeTransition, opacity: fadeOut },
  },
}

/** Blur-rise for cards and tiles. Exits shrink back slightly and fade. */
export const riseVariants: Variants = {
  hidden: { opacity: 0, y: 10, filter: 'blur(6px)' },
  shown: (index: number = 0) => ({
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.5, ease, delay: staggerAt(index) },
    transitionEnd: { filter: 'none' },
  }),
  gone: { opacity: 0, scale: 0.97, filter: 'blur(4px)', transition: fadeOut },
}

/** Props that make a motion element use one of the variant sets above. */
export function presenceProps(reduce: boolean | null, index = 0, enter = true) {
  return {
    custom: index,
    initial: reduce || !enter ? false : ('hidden' as const),
    animate: 'shown' as const,
    exit: reduce ? undefined : ('gone' as const),
    transition: reduce ? instant : undefined,
  }
}

/** A block that appears and disappears by opening its height, with a fade. */
export function Collapse({
  show,
  children,
  className,
  enterOnMount = false,
}: {
  show: boolean
  children: ReactNode
  className?: string
  /** Animate in on first render too (default: only later changes animate). */
  enterOnMount?: boolean
}) {
  const reduce = useReducedMotion()
  return (
    <AnimatePresence initial={enterOnMount}>
      {show && (
        <motion.div
          key="collapse"
          variants={collapseVariants}
          {...presenceProps(reduce)}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Swaps one child for another (keyed by `id`) with a quick crossfade, no layout snap. */
export function Swap({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={id}
        className={className}
        initial={reduce ? false : { opacity: 0, y: 4, filter: 'blur(3px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } }}
        exit={reduce ? undefined : { opacity: 0, y: -3, filter: 'blur(3px)' }}
        transition={reduce ? instant : { duration: 0.18, ease }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

/**
 * A number that rolls to its new value: up when it grows, down when it shrinks.
 * The first render shows the value as is.
 */
export function NumberFlip({ value, className }: { value: number | string; className?: string }) {
  const reduce = useReducedMotion()
  const previous = useRef(value)
  const direction = typeof value === 'number' && typeof previous.current === 'number' && value < previous.current ? -1 : 1
  if (previous.current !== value) previous.current = value

  if (reduce) return <span className={cn('tabular-nums', className)}>{value}</span>

  return (
    <span className={cn('inline-grid tabular-nums', className)}>
      <AnimatePresence initial={false} custom={direction}>
        <motion.span
          key={String(value)}
          custom={direction}
          variants={{
            enter: (dir: number) => ({ opacity: 0, y: dir * 9, filter: 'blur(2px)' }),
            still: { opacity: 1, y: 0, filter: 'blur(0px)' },
            leave: (dir: number) => ({ opacity: 0, y: dir * -9, filter: 'blur(2px)' }),
          }}
          initial="enter"
          animate="still"
          exit="leave"
          transition={{ duration: 0.3, ease }}
          className="inline-block"
          style={{ gridArea: '1 / 1' }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/** Small spring-in for an icon or mark that changes with state. Skips the first render. */
export function PopSwap({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion()
  return (
    <span className={cn('inline-grid place-items-center', className)}>
    <AnimatePresence initial={false}>
      <motion.span
        key={id}
        className="inline-grid place-items-center"
        style={{ gridArea: '1 / 1' }}
        initial={reduce ? false : { opacity: 0, scale: 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={reduce ? undefined : { opacity: 0, scale: 0.6 }}
        transition={reduce ? instant : { type: 'spring', stiffness: 520, damping: 26, mass: 0.6 }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
    </span>
  )
}

const ITEM_TAGS = { li: motion.li, div: motion.div, section: motion.section } as const

/**
 * One entry in a list that can gain or lose entries. Put it directly inside an
 * `AnimatePresence`. Spacing goes on `gapClassName` (bottom padding inside the item),
 * not on the list, so the gap closes with the height instead of snapping afterwards.
 */
export function ListItem({
  as = 'li',
  index = 0,
  className,
  gapClassName,
  children,
}: {
  as?: keyof typeof ITEM_TAGS
  index?: number
  className?: string
  gapClassName?: string
  children: ReactNode
}) {
  const reduce = useReducedMotion()
  const Tag = ITEM_TAGS[as]
  return (
    <Tag variants={collapseVariants} {...presenceProps(reduce, index)} className={className}>
      <div className={gapClassName}>{children}</div>
    </Tag>
  )
}
