import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { format, isBefore, parseISO, startOfDay } from 'date-fns'
import { ArrowUp, Check, ChevronDown, Rocket, Minus, MessageSquarePlus, Search, SlidersHorizontal } from 'lucide-react'
import { runSharedElementTransition } from '@/lib/viewTransition'
import { getActorEmail } from '@/lib/session'
import type { LaunchTask, Profile, Project } from '@/types'
import type { LaunchParty, LaunchTaskStatus } from '@/lib/launchTemplate'
import {
  LAUNCH_GROUPS,
  LAUNCH_PARTY_LABELS,
  LAUNCH_PHASES,
  LAUNCH_STATUS_LABELS,
  alexLaunchReadiness,
  isAlexTask,
  isLaunchDone,
  taskMatchesOwner,
  taskTeamRole,
} from '@/lib/launchTemplate'
import {
  GROUP_STATE_LABELS,
  rollupStatuses,
  segmentOrder,
  type GroupRollup,
  type GroupState,
} from '@/lib/taskRollup'
import { cn } from '@/lib/utils'
import { ease, motion as motionTokens } from '@/lib/motion'
import {
  Collapse,
  NumberFlip,
  PopSwap,
  collapseVariants,
  presenceProps,
  riseVariants,
  sizeTransition,
  useArrivedByTransition,
} from '@/components/ui/Motion'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/Input'
import { Panel } from '@/components/ui/Panel'
import { SectionLabel } from '@/components/ui/SectionLabel'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { StatusPill, type StatusTone } from '@/components/ui/StatusPill'
import { Select } from '@/components/ui/Select'
import { DatePicker } from '@/components/ui/DatePicker'
import { Avatar } from '@/components/ui/Avatar'
import { LaunchPlanSheet } from '@/components/project/LaunchPlanSheet'
import { TaskCommentThread } from '@/components/project/TaskCommentThread'

type TaskScope = 'all' | 'open' | 'mine'
type TaskOwner = 'any' | 'client' | 'webscribble'
type TaskRole = 'any' | 'implementation' | 'csm'
type BoardLayout = 'checklist' | 'plan' | 'alex'

/** Window event that opens a task on the board, e.g. from a note in the Notes rail. */
export const OPEN_TASK_EVENT = 'icc:open-task'

const IMPORT_KEYS = new Set(['import_initial_data', 'import_final_data'])

/** v2 so the Alex default applies once even if an older choice was saved. */
const LAYOUT_KEY = 'icc-task-layout-v2'

/** Signed-in account that opens on the Alex view by default. */
const ALEX_EMAIL = 'ahoin001@gmail.com'

const LAYOUTS: { id: BoardLayout; label: string }[] = [
  { id: 'alex', label: 'Alex' },
  { id: 'checklist', label: 'Checklist' },
  { id: 'plan', label: 'Plan' },
]

function defaultLayout(): BoardLayout {
  return getActorEmail() === ALEX_EMAIL ? 'alex' : 'checklist'
}

function readLayout(): BoardLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY)
    if (saved === 'checklist' || saved === 'plan' || saved === 'alex') return saved
  } catch {
    // Storage blocked: fall through to the default.
  }
  return defaultLayout()
}

const SCOPES: { id: TaskScope; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'mine', label: 'Mine' },
]

const OWNERS: { id: TaskOwner; label: string }[] = [
  { id: 'any', label: 'Anyone' },
  { id: 'client', label: 'Client' },
  { id: 'webscribble', label: 'Web Scribble' },
]

const ROLES: { id: TaskRole; label: string }[] = [
  { id: 'any', label: 'Anyone' },
  { id: 'implementation', label: 'Implementation' },
  { id: 'csm', label: 'CSM' },
]

const STATUS_TONE: Record<LaunchTaskStatus, StatusTone> = {
  not_started: 'neutral',
  in_progress: 'progress',
  complete: 'complete',
  na: 'muted',
  as_needed: 'warning',
}

const STATUS_ORDER: LaunchTaskStatus[] = ['not_started', 'in_progress', 'complete', 'na', 'as_needed']

function cycleStatus(status: LaunchTaskStatus): LaunchTaskStatus {
  if (status === 'not_started') return 'in_progress'
  if (status === 'in_progress') return 'complete'
  return 'not_started'
}

type TaskPatch = {
  status?: LaunchTaskStatus
  dueDate?: string | null
  assigneeId?: string | null
  description?: string
}

interface LaunchBoardProps {
  project: Project
  profiles: Profile[]
  currentUserId: string | null
  onUpdateTask: (taskId: string, patch: TaskPatch) => void
  onAddComment: (taskId: string, body: string) => void
  onUpdateComment: (taskId: string, commentId: string, body: string) => void
  onDeleteComment: (taskId: string, commentId: string) => void
}

export function LaunchBoard({
  project,
  profiles,
  currentUserId,
  onUpdateTask,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: LaunchBoardProps) {
  const tasks = project.launchTasks ?? []
  const [phaseKey, setPhaseKey] = useState<string | null>(null)
  const [layout, setLayout] = useState<BoardLayout>(readLayout)
  const [scope, setScope] = useState<TaskScope>('all')
  const [owner, setOwner] = useState<TaskOwner>('any')
  const [role, setRole] = useState<TaskRole>('any')
  const [query, setQuery] = useState('')
  const [moreFilters, setMoreFilters] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [noteFocusId, setNoteFocusId] = useState<string | null>(null)
  const [openGroupKeys, setOpenGroupKeys] = useState<string[] | null>(null)

  const reduceMotion = useReducedMotion()
  const arrived = useArrivedByTransition()
  const chipPillId = useId()
  const [boardVt, setBoardVt] = useState(false)
  const names = useMemo(() => new Map(profiles.map((profile) => [profile.id, profile.displayName])), [profiles])
  const toggleOpen = useCallback((id: string) => {
    setNoteFocusId(null)
    setOpenId((current) => (current === id ? null : id))
  }, [])
  const openNote = useCallback((id: string) => {
    setNoteFocusId(id)
    setOpenId(id)
  }, [])

  const inLayout = (task: LaunchTask) => !task.legacy && (layout !== 'alex' || isAlexTask(task))

  const matches = (task: LaunchTask) => {
    if (!inLayout(task)) return false
    if (phaseKey && task.phaseKey !== phaseKey) return false
    if (query && !task.title.toLowerCase().includes(query.trim().toLowerCase())) return false
    if (scope === 'open' && task.status !== 'not_started' && task.status !== 'in_progress') return false
    if (scope === 'mine' && task.assigneeId !== currentUserId) return false
    if (owner !== 'any' && !taskMatchesOwner(task, owner)) return false
    if (layout !== 'alex' && role !== 'any' && taskTeamRole(task) !== role) return false
    return true
  }

  const visible = tasks.filter(matches)
  const earlier = tasks.filter((task) => task.legacy)
  const extraFilters = owner !== 'any' || (layout !== 'alex' && role !== 'any')
  const filtering = scope !== 'all' || extraFilters || phaseKey !== null || query.trim().length > 0

  const phaseTitle = (key: string) => LAUNCH_PHASES.find((phase) => phase.key === key)?.title

  /** Rollups use the whole group in this layout, so filters never fake a "done". */
  const groupSummaries = LAUNCH_GROUPS.flatMap((group) => {
    const all = tasks.filter((task) => inLayout(task) && task.groupKey === group.key).sort((a, b) => a.sort - b.sort)
    if (all.length === 0) return []
    return [{ group, all, rollup: rollupStatuses(all.map((task) => task.status)) }]
  })

  const shownGroups = groupSummaries.flatMap(({ group, rollup }) => {
    if (phaseKey && group.phaseKey !== phaseKey) return []
    const rows = visible.filter((task) => task.groupKey === group.key).sort((a, b) => a.sort - b.sort)
    if (rows.length === 0) return []
    return [{ group, rows, rollup, done: rollup.done, total: rollup.total }]
  })

  const defaultOpen = (state: GroupState) => state === 'active' || state === 'todo'

  const isGroupOpen = (key: string, state: GroupState) => {
    if (openGroupKeys === null) return filtering || defaultOpen(state)
    return openGroupKeys.includes(key)
  }

  const currentOpenKeys = () =>
    openGroupKeys ??
    shownGroups.filter(({ rollup }) => filtering || defaultOpen(rollup.state)).map(({ group }) => group.key)

  const toggleGroup = (key: string) => {
    const base = currentOpenKeys()
    setOpenGroupKeys(base.includes(key) ? base.filter((id) => id !== key) : [...base, key])
  }

  const jumpToGroup = (key: string) => {
    const base = currentOpenKeys()
    if (!base.includes(key)) setOpenGroupKeys([...base, key])
    if (phaseKey && LAUNCH_GROUPS.find((group) => group.key === key)?.phaseKey !== phaseKey) setPhaseKey(null)
    requestAnimationFrame(() => {
      document
        .getElementById(`task-group-${key}`)
        ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
    })
  }

  const setAllGroups = (open: boolean) =>
    setOpenGroupKeys(open ? shownGroups.map(({ group }) => group.key) : [])

  const openTaskRef = useRef<(taskId: string) => void>(() => {})
  openTaskRef.current = (taskId: string) => {
    const task = tasks.find((item) => item.id === taskId)
    if (!task || task.legacy) return
    if (!matches(task)) {
      setScope('all')
      setOwner('any')
      setRole('any')
      setQuery('')
      setPhaseKey(null)
      if (layout === 'alex' && !isAlexTask(task)) setLayout('checklist')
      if (layout === 'plan') setLayout('checklist')
    } else if (layout === 'plan') {
      setLayout('checklist')
    }
    const base = currentOpenKeys()
    if (!base.includes(task.groupKey)) setOpenGroupKeys([...base, task.groupKey])
    const rowId = IMPORT_KEYS.has(task.key) ? 'import-data' : task.id
    setNoteFocusId(null)
    setOpenId(rowId)
    window.setTimeout(() => {
      document
        .getElementById(`task-row-${rowId}`)
        ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
    }, 60)
  }

  useEffect(() => {
    const onOpen = (event: Event) => {
      const taskId = (event as CustomEvent<{ taskId: string }>).detail?.taskId
      if (taskId) openTaskRef.current(taskId)
    }
    window.addEventListener(OPEN_TASK_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_TASK_EVENT, onOpen)
  }, [])

  const overall = rollupStatuses(groupSummaries.flatMap(({ all }) => all.map((task) => task.status)))
  const groupsDone = groupSummaries.filter(({ rollup }) => rollup.state === 'done').length
  const groupsTracked = groupSummaries.filter(({ rollup }) => rollup.state !== 'optional').length

  return (
    <section className="tk-board space-y-3">
      <Panel pad="none" className="tk-head">
        <div className="tk-head-top">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h2 className="tk-head-title">Tasks</h2>
            <SegmentedControl
              value={layout}
              onChange={(next) => {
                runSharedElementTransition(
                  () => setBoardVt(true),
                  () => {
                    setLayout(next)
                    setOpenGroupKeys(null)
                    try {
                      localStorage.setItem(LAYOUT_KEY, next)
                    } catch {
                      // Preference stays for this visit if storage is blocked.
                    }
                  },
                  () => setBoardVt(false),
                  reduceMotion
                )
              }}
              options={LAYOUTS}
              label="Task layout"
            />
          </div>
          <div className="relative min-w-[11rem] flex-1 sm:max-w-[16rem]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-muted)]" />
            <Input
              shape="pill"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tasks"
              aria-label="Search tasks"
              className="h-9 w-full pl-8"
            />
          </div>
        </div>

        <TaskTally rollup={overall} groupsDone={groupsDone} groupsTracked={groupsTracked} />

        {layout !== 'plan' && groupSummaries.length > 0 && (
          <GroupMap
            groups={groupSummaries.filter(({ group }) => !phaseKey || group.phaseKey === phaseKey)}
            onJump={jumpToGroup}
          />
        )}

        <div className="tk-filters">
          <SegmentedControl value={scope} onChange={setScope} options={SCOPES} label="Which tasks" />
          <div className="tk-phase-chips">
            <PhaseChip
              pillId={chipPillId}
              label="Every phase"
              selected={phaseKey === null}
              onClick={() => setPhaseKey(null)}
            />
            {LAUNCH_PHASES.map((phase) => (
              <PhaseChip
                key={phase.key}
                pillId={chipPillId}
                label={phase.title}
                selected={phaseKey === phase.key}
                onClick={() => setPhaseKey(phaseKey === phase.key ? null : phase.key)}
              />
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {layout !== 'plan' && shownGroups.length > 1 && (
              <>
                <button type="button" className="tk-link-btn" onClick={() => setAllGroups(true)}>
                  Expand all
                </button>
                <button type="button" className="tk-link-btn" onClick={() => setAllGroups(false)}>
                  Collapse
                </button>
              </>
            )}
            <button
              type="button"
              className={cn('tk-link-btn', (moreFilters || extraFilters) && 'is-on')}
              aria-expanded={moreFilters}
              onClick={() => setMoreFilters((value) => !value)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filters
              {extraFilters && <span className="tk-dot" aria-label="Filters on" />}
            </button>
          </div>
        </div>

        <Collapse show={moreFilters} className="-mt-3.5">
          <div className="tk-more-filters pt-3.5">
            <FilterCluster label="Lead">
              <SegmentedControl value={owner} onChange={setOwner} options={OWNERS} label="Who owns the task" />
            </FilterCluster>
            {layout !== 'alex' && (
              <FilterCluster label="Team">
                <SegmentedControl value={role} onChange={setRole} options={ROLES} label="Web Scribble role" />
              </FilterCluster>
            )}
          </div>
        </Collapse>
      </Panel>

      <TaskJumpBar
        groups={layout === 'plan' ? [] : shownGroups}
        onJump={jumpToGroup}
        reduce={Boolean(reduceMotion)}
      />

      <div className={boardVt ? 'vt-launch-board' : undefined}>
      {layout === 'plan' && shownGroups.length > 0 ? (
        <LaunchPlanSheet
          groups={shownGroups}
          profiles={profiles}
          names={names}
          currentUserId={currentUserId}
          onUpdateTask={onUpdateTask}
          onAddComment={onAddComment}
          onUpdateComment={onUpdateComment}
          onDeleteComment={onDeleteComment}
        />
      ) : layout === 'checklist' || layout === 'alex' ? (
        <div key={`${project.id}:${layout}`} className="tk-groups">
          <AnimatePresence initial={!arrived} mode="popLayout">
          {shownGroups.map(({ group, rows, rollup }, index) => (
            <motion.div
              key={group.key}
              id={`task-group-${group.key}`}
              className="tk-anchor"
              layout={reduceMotion ? false : 'position'}
              variants={riseVariants}
              {...presenceProps(reduceMotion, index)}
              transition={reduceMotion ? { duration: 0 } : { layout: sizeTransition }}
            >
            <GroupPanel
              title={group.title}
              phase={phaseKey === null ? phaseTitle(group.phaseKey) : undefined}
              rollup={rollup}
              open={isGroupOpen(group.key, rollup.state)}
              onToggle={() => toggleGroup(group.key)}
            >
              <AnimatePresence initial={false}>
              {checklistItems(rows).map((item) =>
                item.type === 'imports' ? (
                  <ImportDataRow
                    key="import-data"
                    initial={item.initial}
                    final={item.final}
                    names={names}
                    profiles={profiles}
                    currentUserId={currentUserId}
                    open={openId === 'import-data'}
                    focusNote={noteFocusId === 'import-data'}
                    onToggle={toggleOpen}
                    onNote={openNote}
                    onUpdate={onUpdateTask}
                    onAddComment={onAddComment}
                    onUpdateComment={onUpdateComment}
                    onDeleteComment={onDeleteComment}
                  />
                ) : (
                  <TaskRow
                    key={item.task.id}
                    task={item.task}
                    names={names}
                    profiles={profiles}
                    currentUserId={currentUserId}
                    open={openId === item.task.id}
                    focusNote={noteFocusId === item.task.id}
                    onToggle={toggleOpen}
                    onNote={openNote}
                    onUpdate={onUpdateTask}
                    onAddComment={onAddComment}
                    onUpdateComment={onUpdateComment}
                    onDeleteComment={onDeleteComment}
                  />
                )
              )}
              </AnimatePresence>
            </GroupPanel>
            </motion.div>
          ))}
          </AnimatePresence>
        </div>
      ) : null}

      {layout === 'alex' && (
        <AlexLaunchBar
          tasks={tasks}
          onOpenTask={(taskId) => openTaskRef.current(taskId)}
          onSetLaunched={(launchTaskId, launched) =>
            onUpdateTask(launchTaskId, { status: launched ? 'complete' : 'not_started' })
          }
        />
      )}

      <Collapse show={visible.length === 0} enterOnMount>
        <p className="px-2 py-8 text-center text-sm text-[var(--color-muted-foreground)]">
          {filtering ? 'Nothing matches. Clear a filter to see the rest of the board.' : 'No launch tasks yet.'}
        </p>
      </Collapse>
      </div>

      {earlier.length > 0 && !filtering && layout !== 'alex' && (
        <details className="mt-4 rounded-2xl bg-[var(--color-field)] px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-[var(--color-ink-soft)]">
            Earlier tasks ({earlier.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {earlier.map((task) => (
              <li key={task.id} className="flex items-center justify-between gap-3 py-1 text-sm">
                <span>{task.title}</span>
                <StatusPill tone={STATUS_TONE[task.status]}>{LAUNCH_STATUS_LABELS[task.status]}</StatusPill>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function scroller(): HTMLElement | null {
  const main = document.querySelector('main.main')
  return main instanceof HTMLElement ? main : null
}

/** Groups in view need at least this many before the jump bar earns its space. */
const JUMP_BAR_MIN_GROUPS = 3

/**
 * Sticky navigator for long boards. Appears once the board header scrolls away: one chip per
 * group (badge + count) that jumps to it, the group you are reading highlighted, and a way
 * back to the top of the page.
 */
function TaskJumpBar({
  groups,
  onJump,
  reduce,
}: {
  groups: { group: { key: string; title: string }; rollup: GroupRollup }[]
  onJump: (key: string) => void
  reduce: boolean
}) {
  const sentinelRef = useRef<HTMLDivElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const [show, setShow] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const pillId = useId()
  const keys = groups.map(({ group }) => group.key).join('|')

  // Show once the header (everything above this sentinel) has left the top of the scroller,
  // and spy which group sits under the bar.
  useEffect(() => {
    const main = scroller()
    const sentinel = sentinelRef.current
    if (!main || !sentinel) return
    let frame = 0
    const measure = () => {
      frame = 0
      const top = main.getBoundingClientRect().top
      const board = sentinel.closest('.tk-board')
      const boardBottom = board?.getBoundingClientRect().bottom ?? Infinity
      setShow(sentinel.getBoundingClientRect().top < top + 8 && boardBottom > top + 160)
      const line = top + 120
      let current: string | null = null
      for (const key of keys ? keys.split('|') : []) {
        const el = document.getElementById(`task-group-${key}`)
        if (el && el.getBoundingClientRect().top <= line) current = key
      }
      setActive(current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    main.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      main.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [keys])

  // Keep the highlighted chip visible inside the bar's own horizontal scroll.
  useEffect(() => {
    const row = chipsRef.current
    if (!row || !active) return
    const chip = row.querySelector<HTMLElement>(`[data-key="${active}"]`)
    if (!chip) return
    const left = chip.offsetLeft - row.offsetLeft
    if (left < row.scrollLeft || left + chip.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - 24), behavior: reduce ? 'auto' : 'smooth' })
    }
  }, [active, reduce, show])

  const toTop = () => scroller()?.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  const enough = groups.length >= JUMP_BAR_MIN_GROUPS

  return (
    <>
      <div ref={sentinelRef} aria-hidden className="tk-jump-sentinel" />
      <div className="tk-jump-dock">
        <AnimatePresence>
          {show && (
            <motion.nav
              key="jump"
              className="tk-jump"
              aria-label="Jump to a task group"
              initial={reduce ? false : { opacity: 0, y: -14, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } }}
              exit={reduce ? undefined : { opacity: 0, y: -10, filter: 'blur(4px)' }}
              transition={reduce ? { duration: 0 } : { duration: 0.32, ease }}
            >
              {enough ? (
                <div ref={chipsRef} className="tk-jump-chips">
                  {groups.map(({ group, rollup }) => {
                    const on = active === group.key
                    return (
                      <button
                        key={group.key}
                        type="button"
                        data-key={group.key}
                        data-state={rollup.state}
                        className={cn('tk-jump-chip', on && 'is-on')}
                        aria-current={on ? 'true' : undefined}
                        onClick={() => onJump(group.key)}
                        title={`${group.title}: ${GROUP_STATE_LABELS[rollup.state]}`}
                      >
                        {on && (
                          <motion.span
                            layoutId={pillId}
                            className="tk-jump-pill"
                            aria-hidden
                            transition={reduce ? { duration: 0 } : motionTokens.lift}
                          />
                        )}
                        <span className="tk-jump-chip-in">
                          <GroupBadge rollup={rollup} size={14} />
                          <span className="tk-jump-title">{group.title}</span>
                          {rollup.state !== 'done' && rollup.state !== 'optional' && (
                            <span className="tk-jump-count">
                              {rollup.done}/{rollup.total}
                            </span>
                          )}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <span className="tk-jump-label">Tasks</span>
              )}
              <button type="button" className="tk-jump-top" onClick={toTop} title="Back to top of the page">
                <ArrowUp className="h-3.5 w-3.5" />
                Top
              </button>
            </motion.nav>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}

function FilterCluster({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-[var(--color-ink-soft)]">{label}</span>
      {children}
    </div>
  )
}

/** One line that says where the board stands, with a stacked status bar. */
function TaskTally({
  rollup,
  groupsDone,
  groupsTracked,
}: {
  rollup: GroupRollup
  groupsDone: number
  groupsTracked: number
}) {
  const total = rollup.total || 1
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div className="tk-tally">
      <div className="tk-tally-bar" aria-hidden>
        <i className="is-complete" style={{ width: pct(rollup.complete) }} />
        <i className="is-na" style={{ width: pct(rollup.na) }} />
        <i className="is-progress" style={{ width: pct(rollup.inProgress) }} />
      </div>
      <p className="tk-tally-text">
        <strong>
          <NumberFlip value={rollup.done} /> of {rollup.total}
        </strong>{' '}
        tasks done
        <span className="tk-sep" />
        <span className="tk-legend is-complete">
          <span><NumberFlip value={rollup.complete} /> complete</span>
        </span>
        {rollup.na > 0 && (
          <span className="tk-legend is-na">
            <span><NumberFlip value={rollup.na} /> N/A</span>
          </span>
        )}
        <span className="tk-legend is-progress">
          <span><NumberFlip value={rollup.inProgress} /> in progress</span>
        </span>
        <span className="tk-legend is-todo">
          <span><NumberFlip value={rollup.notStarted} /> not started</span>
        </span>
        <span className="tk-sep" />
        <span>
          <NumberFlip value={groupsDone} /> of {groupsTracked} groups done
        </span>
      </p>
    </div>
  )
}

/** Tile per task group. Answers "is this group finished?" without opening anything. */
function GroupMap({
  groups,
  onJump,
}: {
  groups: { group: { key: string; title: string }; rollup: GroupRollup }[]
  onJump: (key: string) => void
}) {
  const reduce = useReducedMotion()
  return (
    <div className="tg-map" role="list" aria-label="Task groups">
      <AnimatePresence initial={false} mode="popLayout">
      {groups.map(({ group, rollup }, index) => (
        <motion.div
          key={group.key}
          className="tg-tile-slot"
          layout={reduce ? false : 'position'}
          variants={riseVariants}
          {...presenceProps(reduce, index)}
          transition={reduce ? { duration: 0 } : { layout: sizeTransition }}
        >
        <button
          type="button"
          role="listitem"
          className="tg-tile"
          data-state={rollup.state}
          onClick={() => onJump(group.key)}
          title={`${group.title}: ${GROUP_STATE_LABELS[rollup.state]}${rollup.total ? ` (${rollup.done} of ${rollup.total})` : ''}`}
        >
          <span className="tg-tile-top">
            <GroupBadge rollup={rollup} size={18} />
            <span className="tg-tile-title">{group.title}</span>
          </span>
          <SegBar statuses={rollup.statuses} />
          <span className="tg-tile-foot">
            {rollup.state === 'done'
              ? rollup.na === rollup.total
                ? 'All N/A'
                : rollup.na > 0
                  ? `Done · ${rollup.na} N/A`
                  : 'Done'
              : rollup.state === 'optional'
                ? 'As needed'
                : `${rollup.done} of ${rollup.total}`}
          </span>
        </button>
        </motion.div>
      ))}
      </AnimatePresence>
    </div>
  )
}

function SegBar({ statuses, className }: { statuses: LaunchTaskStatus[]; className?: string }) {
  return (
    <span className={cn('tg-seg', className)} aria-hidden>
      {segmentOrder(statuses).map((status, index) => (
        <i key={index} data-status={status} />
      ))}
    </span>
  )
}

/** Mint check when the group is finished, a progress ring otherwise. */
function GroupBadge({ rollup, size = 22 }: { rollup: GroupRollup; size?: number }) {
  const done = rollup.state === 'done'
  return (
    <PopSwap id={done ? 'done' : 'ring'} className="flex-none">
      {done ? (
        <span className="tg-badge is-done" style={{ width: size, height: size }}>
          <Check style={{ width: size * 0.6, height: size * 0.6 }} strokeWidth={3} />
        </span>
      ) : (
        <GroupRing rollup={rollup} size={size} />
      )}
    </PopSwap>
  )
}

function GroupRing({ rollup, size }: { rollup: GroupRollup; size: number }) {
  const stroke = 2.5
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const doneShare = rollup.total ? rollup.done / rollup.total : 0
  const activeShare = rollup.total ? rollup.inProgress / rollup.total : 0
  return (
    <span className="tg-badge" data-state={rollup.state} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="tg-ring-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="tg-ring-progress"
          style={{ strokeDasharray: `${c * (doneShare + activeShare)} ${c}` }}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="tg-ring-done"
          style={{ strokeDasharray: `${c * doneShare} ${c}` }}
        />
      </svg>
    </span>
  )
}

function checklistItems(rows: LaunchTask[]): Array<
  { type: 'task'; task: LaunchTask } | { type: 'imports'; initial: LaunchTask; final: LaunchTask }
> {
  const initial = rows.find((task) => task.key === 'import_initial_data')
  const finalTask = rows.find((task) => task.key === 'import_final_data')
  if (!initial || !finalTask) return rows.map((task) => ({ type: 'task' as const, task }))
  const items: Array<
    { type: 'task'; task: LaunchTask } | { type: 'imports'; initial: LaunchTask; final: LaunchTask }
  > = []
  let placed = false
  for (const task of rows) {
    if (task.key === 'import_initial_data' || task.key === 'import_final_data') {
      if (!placed) {
        items.push({ type: 'imports', initial, final: finalTask })
        placed = true
      }
      continue
    }
    items.push({ type: 'task', task })
  }
  return items
}

const EXPAND_MS = 280

function Expand({
  open,
  reduce,
  children,
}: {
  open: boolean
  reduce: boolean
  children: ReactNode
}) {
  const innerRef = useRef<HTMLDivElement>(null)
  const skipEnter = useRef(open)
  const [shown, setShown] = useState(open)
  const [height, setHeight] = useState<number | 'auto'>(open ? 'auto' : 0)
  const [instant, setInstant] = useState(false)

  useLayoutEffect(() => {
    if (reduce) {
      setShown(open)
      setHeight(open ? 'auto' : 0)
      setInstant(true)
      return
    }

    if (open) {
      setShown(true)
      return
    }

    const el = innerRef.current
    if (!el) {
      setShown(false)
      setHeight(0)
      return
    }

    setInstant(true)
    setHeight(el.scrollHeight)
    let innerFrame = 0
    const frame = requestAnimationFrame(() => {
      setInstant(false)
      innerFrame = requestAnimationFrame(() => setHeight(0))
    })
    const timer = window.setTimeout(() => {
      setShown(false)
      setHeight(0)
    }, EXPAND_MS)
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(innerFrame)
      window.clearTimeout(timer)
    }
  }, [open, reduce])

  useLayoutEffect(() => {
    if (!open || reduce || !shown) return
    if (skipEnter.current) {
      skipEnter.current = false
      setHeight('auto')
      return
    }
    const el = innerRef.current
    if (!el) return
    setInstant(true)
    setHeight(0)
    let innerFrame = 0
    const frame = requestAnimationFrame(() => {
      const measured = innerRef.current?.scrollHeight ?? 0
      setInstant(false)
      innerFrame = requestAnimationFrame(() => setHeight(measured))
    })
    const timer = window.setTimeout(() => setHeight('auto'), EXPAND_MS)
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(innerFrame)
      window.clearTimeout(timer)
    }
  }, [open, reduce, shown])

  if (!shown) return null

  return (
    <div
      className={cn('overflow-hidden', !open && 'pointer-events-none', !instant && !reduce && 'expand-panel')}
      style={{ height: height === 'auto' ? 'auto' : height }}
    >
      <motion.div
        ref={innerRef}
        initial={reduce || skipEnter.current ? false : { opacity: 0, y: -6 }}
        animate={open ? { opacity: 1, y: 0 } : { opacity: 0, y: -6 }}
        transition={reduce ? { duration: 0 } : { duration: 0.24, ease }}
      >
        {children}
      </motion.div>
    </div>
  )
}

function GroupPanel({
  title,
  phase,
  rollup,
  open,
  onToggle,
  children,
}: {
  title: string
  phase?: string
  rollup: GroupRollup
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const reduce = useReducedMotion()

  return (
    <Panel className="tg-panel overflow-hidden" data-state={rollup.state}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="tg-head">
        <GroupBadge rollup={rollup} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="tg-title">{title}</span>
            {phase && <span className="tg-phase">{phase}</span>}
          </span>
        </span>
        <SegBar statuses={rollup.statuses} className="tg-head-seg" />
        <span className="tg-count" data-state={rollup.state}>
          <NumberFlip
            value={
              rollup.state === 'done'
                ? rollup.na > 0 && rollup.na === rollup.total
                  ? 'All N/A'
                  : 'All done'
                : rollup.state === 'optional'
                  ? 'As needed'
                  : `${rollup.done}/${rollup.total}`
            }
          />
        </span>
        <ChevronDown className={cn('tg-chevron', open && 'is-open')} />
      </button>

      <Expand open={open} reduce={Boolean(reduce)}>
        <div className="tk-rows">{children}</div>
      </Expand>
    </Panel>
  )
}

function PhaseChip({
  pillId,
  label,
  selected,
  onClick,
}: {
  pillId: string
  label: string
  selected: boolean
  onClick: () => void
}) {
  const reduce = useReducedMotion()
  return (
    <button type="button" onClick={onClick} className={cn('tk-phase-chip', selected && 'is-on')} aria-pressed={selected}>
      {selected && (
        <motion.span
          layoutId={pillId}
          className="tk-chip-pill"
          aria-hidden
          transition={reduce ? { duration: 0 } : motionTokens.lift}
        />
      )}
      <span className="relative">{label}</span>
    </button>
  )
}

/** Round mark that cycles Not started → In progress → Complete. */
function StatusMark({ status, title, onCycle }: { status: LaunchTaskStatus; title: string; onCycle: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Mark ${title} ${LAUNCH_STATUS_LABELS[cycleStatus(status)].toLowerCase()}`}
      title={`${LAUNCH_STATUS_LABELS[status]}. Click for ${LAUNCH_STATUS_LABELS[cycleStatus(status)].toLowerCase()}.`}
      onClick={onCycle}
      className="tk-mark press"
      data-status={status}
    >
      <PopSwap id={status}>
        {status === 'complete' && <Check className="h-3 w-3" strokeWidth={3.25} />}
        {status === 'na' && <Minus className="h-3 w-3" strokeWidth={3.25} />}
        {status === 'in_progress' && <span className="tk-mark-half" />}
      </PopSwap>
    </button>
  )
}

const STATUS_OPTIONS = STATUS_ORDER.map((status) => ({ value: status, label: LAUNCH_STATUS_LABELS[status] }))

function StatusMenu({
  task,
  onChange,
  className,
}: {
  task: LaunchTask
  onChange: (status: LaunchTaskStatus) => void
  className?: string
}) {
  return (
    <Select
      ariaLabel={`Status for ${task.title}`}
      size="sm"
      value={task.status}
      options={STATUS_OPTIONS}
      className={cn('tk-status', className)}
      triggerClassName={cn('tk-status-trigger', `is-${task.status}`)}
      onChange={(value) => onChange(value as LaunchTaskStatus)}
    />
  )
}

function DueChip({ dueDate, status }: { dueDate?: string | null; status: LaunchTaskStatus }) {
  if (!dueDate) return null
  const date = parseISO(dueDate.slice(0, 10))
  if (Number.isNaN(date.getTime())) return null
  const late = !isLaunchDone(status) && status !== 'as_needed' && isBefore(date, startOfDay(new Date()))
  return (
    <span className={cn('tk-due', late && 'is-late')} title={late ? 'Past due' : 'Due date'}>
      {format(date, 'MMM d')}
    </span>
  )
}

function NoteButton({ count, title, onClick }: { count: number; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn('tk-note-btn', count > 0 && 'has-notes')}
      onClick={onClick}
      aria-label={count > 0 ? `${count} notes on ${title}. Add a note` : `Add a note to ${title}`}
      title="Add a note"
    >
      <MessageSquarePlus className="h-3.5 w-3.5" />
      {count > 0 && <span>{count}</span>}
    </button>
  )
}

function TaskFields({
  task,
  profiles,
  onUpdate,
}: {
  task: LaunchTask
  profiles: Profile[]
  onUpdate: (patch: TaskPatch) => void
}) {
  const assigneeOptions = [
    { value: '', label: 'Unassigned' },
    ...profiles.map((profile) => ({ value: profile.id, label: profile.displayName })),
  ]

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="flex min-w-0 flex-col gap-1.5">
        <SectionLabel>Due</SectionLabel>
        <DatePicker
          aria-label={`Due date for ${task.title}`}
          value={task.dueDate?.slice(0, 10) ?? ''}
          placeholder="No date"
          onChange={(event) => onUpdate({ dueDate: event.target.value || null })}
          className="h-9"
        />
      </label>
      <label className="flex min-w-0 flex-col gap-1.5">
        <SectionLabel>Assignee</SectionLabel>
        <Select
          ariaLabel={`Assignee for ${task.title}`}
          size="sm"
          value={task.assigneeId ?? ''}
          options={assigneeOptions}
          onChange={(value) => onUpdate({ assigneeId: value || null })}
        />
      </label>
    </div>
  )
}

function TaskDetails({
  task,
  names,
  profiles,
  currentUserId,
  focusNote,
  label,
  onUpdate,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: {
  task: LaunchTask
  names: Map<string, string>
  profiles: Profile[]
  currentUserId: string | null
  focusNote: boolean
  label?: string
  onUpdate: LaunchBoardProps['onUpdateTask']
  onAddComment: LaunchBoardProps['onAddComment']
  onUpdateComment: LaunchBoardProps['onUpdateComment']
  onDeleteComment: LaunchBoardProps['onDeleteComment']
}) {
  const [guidance, setGuidance] = useState(task.description)
  useEffect(() => {
    setGuidance(task.description)
  }, [task.description])

  return (
    <div className="tk-details">
      {label && <p className="tk-details-label">{label}</p>}
      <div className="tk-details-grid">
        <div className="min-w-0 space-y-3">
          <TaskFields task={task} profiles={profiles} onUpdate={(patch) => onUpdate(task.id, patch)} />
          <label className="flex flex-col gap-1.5">
            <SectionLabel>Guidance</SectionLabel>
            <Textarea
              value={guidance}
              rows={3}
              onChange={(event) => setGuidance(event.target.value)}
              onBlur={() => {
                if (guidance !== task.description) onUpdate(task.id, { description: guidance })
              }}
              className="bg-[var(--color-panel)] text-[13px]"
              style={{ minHeight: 76 }}
            />
          </label>
        </div>
        <TaskCommentThread
          comments={task.comments}
          names={names}
          currentUserId={currentUserId}
          onAdd={(body) => onAddComment(task.id, body)}
          onUpdate={(commentId, body) => onUpdateComment(task.id, commentId, body)}
          onDelete={(commentId) => onDeleteComment(task.id, commentId)}
          collapsible={false}
          label="Notes"
          autoFocus={focusNote}
        />
      </div>
    </div>
  )
}

type RowProps = {
  names: Map<string, string>
  profiles: Profile[]
  currentUserId: string | null
  open: boolean
  focusNote: boolean
  onToggle: (id: string) => void
  onNote: (id: string) => void
  onUpdate: LaunchBoardProps['onUpdateTask']
  onAddComment: LaunchBoardProps['onAddComment']
  onUpdateComment: LaunchBoardProps['onUpdateComment']
  onDeleteComment: LaunchBoardProps['onDeleteComment']
}

const TaskRow = memo(function TaskRow({
  task,
  names,
  profiles,
  currentUserId,
  open,
  focusNote,
  onToggle,
  onNote,
  onUpdate,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: RowProps & { task: LaunchTask }) {
  const reduce = useReducedMotion()
  const latest = task.comments[task.comments.length - 1]
  const assignee = task.assigneeId ? names.get(task.assigneeId) : undefined

  return (
    <motion.div
      id={`task-row-${task.id}`}
      className={cn('tk-row', open && 'is-open')}
      data-status={task.status}
      variants={collapseVariants}
      {...presenceProps(reduce)}
    >
      <div className="tk-line">
        <StatusMark
          status={task.status}
          title={task.title}
          onCycle={() => onUpdate(task.id, { status: cycleStatus(task.status) })}
        />
        <button type="button" onClick={() => onToggle(task.id)} aria-expanded={open} className="tk-main">
          <span className="tk-title">{task.title}</span>
          {latest ? (
            <span className="tk-sub is-note">
              <span className="tk-sub-who">{names.get(latest.userId) ?? 'Note'}:</span> {latest.body}
            </span>
          ) : (
            !isLaunchDone(task.status) &&
            task.description && <span className="tk-sub">{task.description}</span>
          )}
        </button>
        <span className="tk-meta">
          <DueChip dueDate={task.dueDate} status={task.status} />
          {assignee && <Avatar name={assignee} size="xs" className="tk-assignee" />}
          <PartyChip party={task.party} />
          <NoteButton count={task.comments.length} title={task.title} onClick={() => onNote(task.id)} />
          <StatusMenu task={task} onChange={(status) => onUpdate(task.id, { status })} />
        </span>
      </div>

      <Expand open={open} reduce={Boolean(reduce)}>
        <TaskDetails
          task={task}
          names={names}
          profiles={profiles}
          currentUserId={currentUserId}
          focusNote={focusNote}
          onUpdate={onUpdate}
          onAddComment={onAddComment}
          onUpdateComment={onUpdateComment}
          onDeleteComment={onDeleteComment}
        />
      </Expand>
    </motion.div>
  )
})

/** Initial and final import share one row with a sub-line each. */
const ImportDataRow = memo(function ImportDataRow({
  initial,
  final: finalTask,
  names,
  profiles,
  currentUserId,
  open,
  focusNote,
  onToggle,
  onNote,
  onUpdate,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: RowProps & { initial: LaunchTask; final: LaunchTask }) {
  const reduce = useReducedMotion()
  const steps = [
    { label: 'Initial import', task: initial },
    { label: 'Final import', task: finalTask },
  ]
  const rollup = rollupStatuses(steps.map(({ task }) => task.status))
  const rowStatus: LaunchTaskStatus =
    rollup.state === 'done' ? 'complete' : rollup.state === 'active' ? 'in_progress' : 'not_started'
  const noteCount = initial.comments.length + finalTask.comments.length

  return (
    <motion.div
      id="task-row-import-data"
      className={cn('tk-row', open && 'is-open')}
      data-status={rowStatus}
      variants={collapseVariants}
      {...presenceProps(reduce)}
    >
      <div className="tk-line">
        <GroupBadge rollup={rollup} size={20} />
        <button type="button" onClick={() => onToggle('import-data')} aria-expanded={open} className="tk-main">
          <span className="tk-title">Import data</span>
          <span className="tk-sub">
            {rollup.done} of {rollup.total} imports done
          </span>
        </button>
        <span className="tk-meta">
          <PartyChip party="webscribble" />
          <NoteButton count={noteCount} title="Import data" onClick={() => onNote('import-data')} />
        </span>
      </div>
      <div className="tk-substeps">
        {steps.map(({ label, task }) => (
          <div key={task.id} className="tk-substep" data-status={task.status}>
            <StatusMark
              status={task.status}
              title={label}
              onCycle={() => onUpdate(task.id, { status: cycleStatus(task.status) })}
            />
            <span className="tk-title">{label}</span>
            <span className="tk-meta">
              <DueChip dueDate={task.dueDate} status={task.status} />
              <StatusMenu task={task} onChange={(status) => onUpdate(task.id, { status })} />
            </span>
          </div>
        ))}
      </div>
      <Expand open={open} reduce={Boolean(reduce)}>
        <div className="space-y-1">
          {steps.map(({ label, task }, index) => (
            <TaskDetails
              key={task.id}
              task={task}
              label={label}
              names={names}
              profiles={profiles}
              currentUserId={currentUserId}
              focusNote={focusNote && index === 0}
              onUpdate={onUpdate}
              onAddComment={onAddComment}
              onUpdateComment={onUpdateComment}
              onDeleteComment={onDeleteComment}
            />
          ))}
        </div>
      </Expand>
    </motion.div>
  )
})

function PartyChip({ party }: { party: LaunchParty }) {
  return (
    <span className="tk-party" data-party={party}>
      {LAUNCH_PARTY_LABELS[party]}
    </span>
  )
}

/** Bottom of the Alex view: mark the project launched once every Alex task is done. */
function AlexLaunchBar({
  tasks,
  onOpenTask,
  onSetLaunched,
}: {
  tasks: LaunchTask[]
  onOpenTask: (taskId: string) => void
  onSetLaunched: (launchTaskId: string, launched: boolean) => void
}) {
  const { launchTask, remaining, total, ready, launched } = alexLaunchReadiness(tasks)
  if (!launchTask) return null
  const state = launched ? 'launched' : ready ? 'ready' : 'waiting'
  const preview = remaining.slice(0, 3)

  return (
    <section className="tk-launch" data-state={state} aria-label="Launch">
      <span className="tk-launch-icon" aria-hidden>
        {launched ? <Check className="h-4 w-4" strokeWidth={2.5} /> : <Rocket className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="tk-launch-title">
          {launched
            ? 'Launched'
            : ready
              ? 'All your tasks are done'
              : `${remaining.length} of ${total} tasks left before launch`}
        </p>
        <p className="tk-launch-sub">
          {launched ? (
            'The career center is live. Undo if this was marked by mistake.'
          ) : ready ? (
            'Mark the project launched when the career center is live.'
          ) : (
            <>
              {preview.map((task, index) => (
                <span key={task.id}>
                  {index > 0 && ', '}
                  <button type="button" className="tk-launch-link" onClick={() => onOpenTask(task.id)}>
                    {task.title}
                  </button>
                </span>
              ))}
              {remaining.length > preview.length && ` and ${remaining.length - preview.length} more`}
            </>
          )}
        </p>
      </div>
      <Button
        size="sm"
        variant={launched ? 'ghost' : 'default'}
        disabled={!launched && !ready}
        title={!launched && !ready ? 'Finish or mark N/A the tasks above first' : undefined}
        onClick={() => onSetLaunched(launchTask.id, !launched)}
      >
        {launched ? 'Undo launch' : 'Mark launched'}
      </Button>
    </section>
  )
}
