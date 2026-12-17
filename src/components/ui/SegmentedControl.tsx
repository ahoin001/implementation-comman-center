import { useId } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { motion as motionTokens } from '@/lib/motion'

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
  label,
}: {
  value: T
  onChange: (value: T) => void
  options: { id: T; label: string }[]
  className?: string
  label?: string
}) {
  const pillId = useId()
  const reduce = useReducedMotion()

  return (
    <div role="group" aria-label={label} className={cn('seg', className)}>
      {options.map((option) => {
        const on = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={on}
            data-pill=""
            onClick={() => {
              if (!on) onChange(option.id)
            }}
          >
            {on && (
              <motion.span
                layoutId={pillId}
                className="seg-pill"
                aria-hidden
                transition={reduce ? { duration: 0 } : motionTokens.lift}
              />
            )}
            <span className="seg-label">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
