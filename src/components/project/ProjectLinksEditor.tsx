import { useState } from 'react'
import type { ProjectLinks } from '@/types'
import { EDITABLE_LINK_KEYS, LINK_FIELD_LABELS } from '@/types'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'

interface ProjectLinksEditorProps {
  links: ProjectLinks
  onSave: (links: Partial<ProjectLinks>) => void
  /** Small ghost trigger and a two-column form, for the project hero. */
  compact?: boolean
}

export function ProjectLinksEditor({ links, onSave, compact = false }: ProjectLinksEditorProps) {
  const [draft, setDraft] = useState<ProjectLinks>({ ...links })
  const [editing, setEditing] = useState(false)

  const handleSave = () => {
    const cleaned = Object.fromEntries(
      EDITABLE_LINK_KEYS.map((key) => [key, draft[key]?.trim() || undefined])
    ) as Partial<ProjectLinks>
    onSave(cleaned)
    setEditing(false)
  }

  if (!editing) {
    return (
      <Button variant={compact ? 'ghost' : 'secondary'} size="sm" className={compact ? undefined : 'mt-4'} onClick={() => { setDraft({ ...links }); setEditing(true) }}>
        Edit Links
      </Button>
    )
  }

  return (
    <div className={compact ? 'grid w-full gap-3 pt-2 sm:grid-cols-2' : 'space-y-3 mt-4 pt-4 border-t border-[var(--color-border)]'}>
      {EDITABLE_LINK_KEYS.map((key) => (
        <div key={key}>
          <label className="text-xs font-medium text-[var(--color-muted-foreground)] mb-1 block">
            {LINK_FIELD_LABELS[key]}
          </label>
          <Input
            type="url"
            placeholder="https://…"
            value={draft[key] ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
          />
        </div>
      ))}
      <div className={compact ? 'flex gap-2 sm:col-span-2' : 'flex gap-2 pt-2'}>
        <Button size="sm" onClick={handleSave}>Save Links</Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
    </div>
  )
}
