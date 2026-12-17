import { LAUNCH_GROUPS, isLaunchDone, type LaunchGroup, type LaunchTaskStatus } from '@/lib/launchTemplate'

/**
 * Group state at a glance.
 * done: every tracked task is Complete or N/A.
 * active: some work started or finished, some left.
 * todo: nothing started yet.
 * optional: only "As needed" tasks, so nothing to finish.
 */
export type GroupState = 'done' | 'active' | 'todo' | 'optional'

export interface GroupRollup {
  done: number
  total: number
  complete: number
  na: number
  inProgress: number
  notStarted: number
  asNeeded: number
  state: GroupState
  /** Status of every task, in board order, for segmented bars. */
  statuses: LaunchTaskStatus[]
}

export function rollupStatuses(statuses: LaunchTaskStatus[]): GroupRollup {
  const count = (status: LaunchTaskStatus) => statuses.filter((value) => value === status).length
  const complete = count('complete')
  const na = count('na')
  const inProgress = count('in_progress')
  const notStarted = count('not_started')
  const asNeeded = count('as_needed')
  const total = statuses.length - asNeeded
  const done = statuses.filter(isLaunchDone).length

  let state: GroupState
  if (total === 0) state = 'optional'
  else if (done === total) state = 'done'
  else if (done > 0 || inProgress > 0) state = 'active'
  else state = 'todo'

  return { done, total, complete, na, inProgress, notStarted, asNeeded, state, statuses }
}

export const GROUP_STATE_LABELS: Record<GroupState, string> = {
  done: 'Done',
  active: 'In progress',
  todo: 'Not started',
  optional: 'As needed',
}

/** Sort weight for a status inside a segmented bar: finished first, then active, then open. */
const SEGMENT_ORDER: Record<LaunchTaskStatus, number> = {
  complete: 0,
  na: 1,
  in_progress: 2,
  not_started: 3,
  as_needed: 4,
}

export function segmentOrder(statuses: LaunchTaskStatus[]) {
  return [...statuses].sort((a, b) => SEGMENT_ORDER[a] - SEGMENT_ORDER[b])
}

/** Every launch group that has tasks, with its rollup. Used by project cards. */
export function groupRollups(
  tasks: { groupKey: string; status: LaunchTaskStatus; legacy?: boolean; sort: number }[]
): { group: LaunchGroup; rollup: GroupRollup }[] {
  return LAUNCH_GROUPS.flatMap((group) => {
    const rows = tasks
      .filter((task) => !task.legacy && task.groupKey === group.key)
      .sort((a, b) => a.sort - b.sort)
    if (rows.length === 0) return []
    return [{ group, rollup: rollupStatuses(rows.map((task) => task.status)) }]
  })
}
