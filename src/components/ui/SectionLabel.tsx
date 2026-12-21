import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

/** Label above a form field. Same style as the other field and column labels in panels. */
export function SectionLabel({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('field-label', className)} {...props} />
}
