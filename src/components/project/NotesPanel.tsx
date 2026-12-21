import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, Pencil, Pin, Trash2, X } from 'lucide-react'
import {
  differenceInCalendarDays,
  format,
  formatDistanceToNowStrict,
  isToday,
  isYesterday,
  parseISO,
} from 'date-fns'
import type { LaunchTask, Note, NoteSeverity } from '@/types'
import { NOTE_SEVERITIES, NOTE_SEVERITY_LABELS } from '@/types'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Input'
import { cn } from '@/lib/utils'
import { motion as motionTokens } from '@/lib/motion'
import { Collapse, ListItem } from '@/components/ui/Motion'

/**
 * Notes is the catch-up log for a project. It answers "what happened and what do I
 * need to remember" when Alex comes back to a project:
 * - Keep in mind: pinned, Warning and Urgent notes. These also surface on the Projects list.
 * - Timeline: project notes, call notes and every task note, newest first, by day.
 * - New since your last visit: items other people added after you last opened the project.
 */

interface NotesPanelProps {
  projectId: string
  notes: Note[]
  tasks?: LaunchTask[]
  names?: Map<string, string>
  currentUserId?: string | null
  onAdd: (content: string, severity: NoteSeverity) => void
  onUpdate: (noteId: string, updates: { content?: string; severity?: NoteSeverity }) => void
  onDelete: (noteId: string) => void
  onTogglePin: (noteId: string) => void
  onOpenTask?: (taskId: string) => void
}

type LogFilter = 'all' | 'project' | 'tasks'

type LogItem =
  | { kind: 'note'; id: string; at: string; note: Note }
  | { kind: 'task'; id: string; at: string; task: LaunchTask; body: string; userId: string }

const SEVERITY_RANK: Record<NoteSeverity, number> = { urgent: 0, warning: 1, info: 2 }

const SEEN_PREFIX = 'icc-notes-seen:'

function noteSeverity(note: Note): NoteSeverity {
  return note.severity ?? 'info'
}

/** Reads when this project was last opened, then marks it seen when the page closes. */
function useLastSeen(projectId: string) {
  const [baseline] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SEEN_PREFIX + projectId)
    } catch {
      return null
    }
  })

  useEffect(() => {
    const mark = () => {
      try {
        localStorage.setItem(SEEN_PREFIX + projectId, new Date().toISOString())
      } catch {
        // Storage blocked: every visit counts as the first.
      }
    }
    window.addEventListener('pagehide', mark)
    return () => {
      window.removeEventListener('pagehide', mark)
      mark()
    }
  }, [projectId])

  return baseline
}

function dayLabel(iso: string) {
  const date = parseISO(iso)
  if (isToday(date)) return 'Today'
  if (isYesterday(date)) return 'Yesterday'
  if (differenceInCalendarDays(new Date(), date) < 7) return format(date, 'EEEE')
  return format(date, 'MMM d, yyyy')
}

function whenLabel(iso: string) {
  const date = parseISO(iso)
  if (isToday(date)) return format(date, 'h:mm a')
  return format(date, 'MMM d')
}

function SeverityPicker({ value, onChange }: { value: NoteSeverity; onChange: (severity: NoteSeverity) => void }) {
  return (
    <div className="nl-sev" role="radiogroup" aria-label="Note priority">
      {NOTE_SEVERITIES.map((severity) => (
        <button
          key={severity}
          type="button"
          role="radio"
          aria-checked={value === severity}
          data-sev={severity}
          className={cn(value === severity && 'is-on')}
          onClick={() => onChange(severity)}
        >
          {NOTE_SEVERITY_LABELS[severity]}
        </button>
      ))}
    </div>
  )
}

export function NotesPanel({
  projectId,
  notes,
  tasks = [],
  names = new Map(),
  currentUserId,
  onAdd,
  onUpdate,
  onDelete,
  onTogglePin,
  onOpenTask,
}: NotesPanelProps) {
  const [draft, setDraft] = useState('')
  const [draftSeverity, setDraftSeverity] = useState<NoteSeverity>('info')
  const [filter, setFilter] = useState<LogFilter>('all')
  const filterPillId = useId()
  const reduce = useReducedMotion()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editSeverity, setEditSeverity] = useState<NoteSeverity>('info')
  const lastSeen = useLastSeen(projectId)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  const keepInMind = useMemo(
    () =>
      notes
        .filter((note) => note.pinned || noteSeverity(note) !== 'info')
        .sort((a, b) => {
          const sev = SEVERITY_RANK[noteSeverity(a)] - SEVERITY_RANK[noteSeverity(b)]
          if (sev !== 0) return sev
          return b.createdAt.localeCompare(a.createdAt)
        }),
    [notes]
  )
  const keepIds = new Set(keepInMind.map((note) => note.id))

  const items = useMemo<LogItem[]>(() => {
    const list: LogItem[] = []
    for (const note of notes) list.push({ kind: 'note', id: note.id, at: note.createdAt, note })
    for (const task of tasks) {
      if (task.legacy) continue
      for (const comment of task.comments) {
        list.push({ kind: 'task', id: comment.id, at: comment.createdAt, task, body: comment.body, userId: comment.userId })
      }
    }
    return list.sort((a, b) => b.at.localeCompare(a.at))
  }, [notes, tasks])

  const isNew = (item: LogItem) => {
    if (!lastSeen || item.at <= lastSeen) return false
    const author = item.kind === 'note' ? item.note.authorId : item.userId
    return !currentUserId || author !== currentUserId
  }

  const newCount = items.filter(isNew).length
  const shown = items.filter((item) => {
    if (filter === 'project') return item.kind === 'note' && !keepIds.has(item.id)
    if (filter === 'tasks') return item.kind === 'task'
    return !(item.kind === 'note' && keepIds.has(item.id))
  })
  const taskNoteCount = items.filter((item) => item.kind === 'task').length

  const days: { label: string; items: LogItem[] }[] = []
  for (const item of shown) {
    const label = dayLabel(item.at)
    const last = days[days.length - 1]
    if (last && last.label === label) last.items.push(item)
    else days.push({ label, items: [item] })
  }

  const latest = items[0]

  const handleAdd = () => {
    if (!draft.trim()) return
    onAdd(draft.trim(), draftSeverity)
    setDraft('')
    setDraftSeverity('info')
  }

  const startEdit = (note: Note) => {
    setEditingId(note.id)
    setEditDraft(note.content)
    setEditSeverity(noteSeverity(note))
  }

  const saveEdit = () => {
    if (!editingId || !editDraft.trim()) return
    onUpdate(editingId, { content: editDraft.trim(), severity: editSeverity })
    setEditingId(null)
  }

  const noteProps = (note: Note) => ({
    note,
    mine: Boolean(currentUserId) && note.authorId === currentUserId,
    author: note.authorId ? names.get(note.authorId) : undefined,
    editing: editingId === note.id,
    editDraft,
    editSeverity,
    onEditDraft: setEditDraft,
    onEditSeverity: setEditSeverity,
    onStartEdit: () => startEdit(note),
    onCancelEdit: () => setEditingId(null),
    onSaveEdit: saveEdit,
    onDelete: () => onDelete(note.id),
    onTogglePin: () => onTogglePin(note.id),
    onSeverity: (severity: NoteSeverity) => onUpdate(note.id, { severity }),
  })

  return (
    <Card className="nl">
      <div className="nl-head">
        <div className="min-w-0">
          <h2 className="nl-title">Notes</h2>
          <p className="nl-sub">
            {latest
              ? `Last update ${formatDistanceToNowStrict(parseISO(latest.at), { addSuffix: true })}`
              : 'Your catch-up log for this project'}
          </p>
        </div>
        {newCount > 0 && <span className="nl-new-badge">{newCount} new since your last visit</span>}
      </div>

      <div className={cn('nl-composer', draft.trim() && 'is-active')}>
        <Textarea
          ref={composerRef}
          placeholder="What happened? Decisions, blockers, next steps…"
          value={draft}
          rows={2}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              handleAdd()
            }
          }}
          className="text-sm"
          style={{ minHeight: 60 }}
          aria-label="Add a project note"
        />
        <Collapse show={Boolean(draft.trim())} className="-mt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <SeverityPicker value={draftSeverity} onChange={setDraftSeverity} />
            <Button size="sm" onClick={handleAdd}>
              Add note
            </Button>
          </div>
        </Collapse>
      </div>

      <Collapse show={keepInMind.length > 0} className="-mt-3.5">
        <section className="nl-keep pt-3.5" aria-label="Keep in mind">
          <p className="nl-section">Keep in mind</p>
          <ul className="-mb-2">
            <AnimatePresence initial={false}>
              {keepInMind.map((note) => (
                <ListItem key={note.id} gapClassName="pb-2">
                  <NoteEntry {...noteProps(note)} isNew={isNew({ kind: 'note', id: note.id, at: note.createdAt, note })} pinnedCard />
                </ListItem>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      </Collapse>

      <Collapse show={items.length > 0} className="-mt-3.5 self-start">
        <div className="pt-3.5">
        <div className="nl-filter" role="tablist" aria-label="Which notes">
          {(
            [
              ['all', 'Everything'],
              ['project', 'Project'],
              ['tasks', `Tasks${taskNoteCount ? ` · ${taskNoteCount}` : ''}`],
            ] as [LogFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={cn(filter === id && 'is-on')}
              onClick={() => setFilter(id)}
            >
              {filter === id && (
                <motion.span
                  layoutId={filterPillId}
                  className="nl-filter-pill"
                  aria-hidden
                  transition={reduce ? { duration: 0 } : motionTokens.lift}
                />
              )}
              <span className="relative">{label}</span>
            </button>
          ))}
        </div>
        </div>
      </Collapse>

      <div className="nl-timeline">
        <Collapse show={items.length === 0}>
          <p className="nl-empty pb-3.5">
            Nothing logged yet. Add what you learn on calls, decisions the client makes, and what to do next.
            Notes on tasks show up here too.
          </p>
        </Collapse>
        <Collapse show={items.length > 0 && shown.length === 0}>
          <p className="nl-empty pb-3.5">Nothing here yet.</p>
        </Collapse>
        <AnimatePresence initial={false}>
        {days.map((day) => (
          <ListItem as="section" key={day.label} className="nl-day" gapClassName="pb-3.5">
            <p className="nl-day-label">{day.label}</p>
            <ul className="-mb-1.5">
              <AnimatePresence initial={false}>
              {day.items.map((item, index) =>
                item.kind === 'note' ? (
                  <ListItem key={item.id} index={index} gapClassName="pb-1.5">
                    <NoteEntry {...noteProps(item.note)} isNew={isNew(item)} />
                  </ListItem>
                ) : (
                  <ListItem key={item.id} index={index} gapClassName="pb-1.5">
                    <div className={cn('nl-item is-task', isNew(item) && 'is-new')}>
                      <button
                        type="button"
                        className="nl-task-chip"
                        onClick={() => onOpenTask?.(item.task.id)}
                        title="Open this task"
                      >
                        {item.task.title}
                      </button>
                      <p className="nl-body">{item.body}</p>
                      <p className="nl-meta">
                        {names.get(item.userId) ?? 'Teammate'} · {whenLabel(item.at)}
                      </p>
                    </div>
                  </ListItem>
                )
              )}
              </AnimatePresence>
            </ul>
          </ListItem>
        ))}
        </AnimatePresence>
      </div>
    </Card>
  )
}

function NoteEntry({
  note,
  mine,
  author,
  isNew,
  pinnedCard = false,
  editing,
  editDraft,
  editSeverity,
  onEditDraft,
  onEditSeverity,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onTogglePin,
  onSeverity,
}: {
  note: Note
  mine: boolean
  author?: string
  isNew: boolean
  pinnedCard?: boolean
  editing: boolean
  editDraft: string
  editSeverity: NoteSeverity
  onEditDraft: (value: string) => void
  onEditSeverity: (value: NoteSeverity) => void
  onStartEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onDelete: () => void
  onTogglePin: () => void
  onSeverity: (severity: NoteSeverity) => void
}) {
  const severity = noteSeverity(note)

  return (
    <div
      className={cn('nl-item group', pinnedCard && 'is-keep', isNew && 'is-new')}
      data-sev={severity}
    >
      <div className="nl-item-top">
        {severity !== 'info' && <span className="nl-tag" data-sev={severity}>{NOTE_SEVERITY_LABELS[severity]}</span>}
        {note.isMeetingSummary && <span className="nl-tag is-call">Call notes</span>}
        {note.pinned && <Pin className="h-3 w-3 text-[var(--ink-3)]" aria-label="Pinned" />}
        <span className="nl-meta flex-1">
          {author ? `${author} · ` : ''}
          {pinnedCard ? format(parseISO(note.createdAt), 'MMM d') : whenLabel(note.createdAt)}
        </span>
        <span className="nl-actions">
          <button type="button" title={note.pinned ? 'Unpin' : 'Pin to Keep in mind'} onClick={onTogglePin}>
            <Pin className="h-3 w-3" />
          </button>
          {!editing && (
            <button type="button" title="Edit" onClick={onStartEdit}>
              <Pencil className="h-3 w-3" />
            </button>
          )}
          {mine && (
            <button
              type="button"
              title="Delete note"
              className="is-danger"
              onClick={() => {
                if (window.confirm('Delete this note?')) onDelete()
              }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </span>
      </div>

      {editing ? (
        <div className="mt-1.5 space-y-2">
          <Textarea
            value={editDraft}
            onChange={(e) => onEditDraft(e.target.value)}
            autoFocus
            className="text-sm"
            style={{ minHeight: 72 }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SeverityPicker value={editSeverity} onChange={onEditSeverity} />
            <div className="flex gap-1">
              <button type="button" onClick={onCancelEdit} className="nl-icon-btn" aria-label="Cancel edit">
                <X className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onSaveEdit}
                disabled={!editDraft.trim()}
                className="nl-icon-btn"
                aria-label="Save note"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <p className="nl-body">{note.content}</p>
          <div className="nl-hover-sev">
            <SeverityPicker value={severity} onChange={onSeverity} />
          </div>
        </>
      )}
    </div>
  )
}
