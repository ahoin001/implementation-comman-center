import {
  ExternalLink,
  Cloud,
  FolderOpen,
  Globe,
  Monitor,
  Link2,
} from 'lucide-react'
import type { ProjectLinks } from '@/types'
import { cn } from '@/lib/utils'

const linkConfig: { key: keyof ProjectLinks; label: string; icon: typeof ExternalLink; color: string }[] = [
  { key: 'associationWebsite', label: 'Association Website', icon: Globe, color: 'text-[var(--color-muted-foreground)]' },
  { key: 'googleDrive', label: 'Google Drive', icon: FolderOpen, color: 'text-[#4285F4]' },
  { key: 'jira', label: 'Jira', icon: Link2, color: 'text-[#0052CC]' },
  { key: 'salesforce', label: 'Salesforce', icon: Cloud, color: 'text-[#00A1E0]' },
  { key: 'stagingSite', label: 'Staging', icon: Monitor, color: 'text-[var(--color-accent)]' },
]

interface QuickLinksProps {
  links: ProjectLinks
  size?: 'sm' | 'lg' | 'chips'
}

export function QuickLinks({ links, size = 'lg' }: QuickLinksProps) {
  const available = linkConfig.filter((l) => links[l.key])

  if (available.length === 0) {
    return <p className="text-sm text-[var(--color-muted-foreground)]">No links configured</p>
  }

  if (size === 'chips') {
    return (
      <div className="flex flex-wrap gap-1.5">
        {available.map(({ key, label, icon: Icon, color }) => (
          <a key={key} href={links[key]} target="_blank" rel="noopener noreferrer" className="hero-link press">
            <Icon className={cn('h-3.5 w-3.5', color)} />
            {label}
          </a>
        ))}
      </div>
    )
  }

  return (
    <div className={cn('grid gap-3', size === 'lg' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-4 sm:grid-cols-8')}>
      {available.map(({ key, label, icon: Icon, color }) => (
        <a
          key={key}
          href={links[key]}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'flex flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--color-field)] p-4',
            'transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
            'hover:bg-[var(--color-wash)] group'
          )}
        >
          <Icon className={cn('h-5 w-5', color)} />
          <span className="text-xs font-medium text-[var(--color-muted-foreground)] group-hover:text-[var(--color-foreground)] transition-colors">
            {label}
          </span>
          <ExternalLink className="h-3 w-3 text-[var(--color-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
        </a>
      ))}
    </div>
  )
}
