import { useCallback, useLayoutEffect } from 'react'
import { useParams, Link, useNavigate, useLocation, useSearchParams, useViewTransitionState } from 'react-router-dom'
import { useReducedMotion } from 'framer-motion'
import { ArrowLeft, Check, Search } from 'lucide-react'
import { useStore } from '@/store/useStore'
import {
  careerCenterLaunchTask,
  currentLaunchStage,
  isLaunchDone,
  isLaunchTracked,
  launchBoardProgress,
} from '@/lib/launchTemplate'
import { calculateHealth, getDaysRemaining } from '@/lib/health'
import { projectListPath } from '@/lib/projectGlance'
import { runViewTransition } from '@/lib/viewTransition'
import { kickoffProgress, normalizeKickoff, visibleSteps } from '@/lib/kickoffScript'
import { ProjectTitle } from '@/components/project/ProjectIdentity'
import { HealthBadge } from '@/components/ui/HealthBadge'
import { LaunchBoard } from '@/components/project/LaunchBoard'
import { KickoffCall } from '@/components/project/KickoffCall'
import { KickoffNotes } from '@/components/project/KickoffNotes'
import { ClientDeliverablesPanel } from '@/components/project/ClientDeliverablesPanel'
import { MemberFeaturesPanel } from '@/components/project/MemberFeaturesPanel'
import { QuickLinks } from '@/components/project/QuickLinks'
import { ProjectLinksEditor } from '@/components/project/ProjectLinksEditor'
import { ProjectHeroMeta } from '@/components/project/ProjectHeroMeta'
import { WaitingOnPanel } from '@/components/project/WaitingOnPanel'
import { NotesPanel } from '@/components/project/NotesPanel'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Panel } from '@/components/ui/Panel'
import { GlobalSearch } from '@/components/search/GlobalSearch'
import { Avatar } from '@/components/ui/Avatar'
import { EmptyState, LoadingState } from '@/components/ui/EmptyState'
import { StatusPill } from '@/components/ui/StatusPill'

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const heroTransition = useViewTransitionState(id ? `/projects/${id}` : '/projects')

  useLayoutEffect(() => {
    const main = document.querySelector('main.main')
    if (main instanceof HTMLElement) main.scrollTop = 0
  }, [id])
  const hydrated = useStore((s) => s.hydrated)
  const project = useStore((s) => s.getProject(id ?? ''))
  const memberFeatureDefinitions = useStore((s) => s.memberFeatureDefinitions)
  const profiles = useStore((s) => s.profiles)
  const currentUserId = useStore((s) => s.currentUserId)
  const updateLaunchTask = useStore((s) => s.updateLaunchTask)
  const addTaskComment = useStore((s) => s.addTaskComment)
  const updateTaskComment = useStore((s) => s.updateTaskComment)
  const deleteTaskComment = useStore((s) => s.deleteTaskComment)
  const toggleMemberFeature = useStore((s) => s.toggleMemberFeature)
  const addMemberFeatureDefinition = useStore((s) => s.addMemberFeatureDefinition)
  const deleteMemberFeatureDefinition = useStore((s) => s.deleteMemberFeatureDefinition)
  const updateWaitingOn = useStore((s) => s.updateWaitingOn)
  const logOutreach = useStore((s) => s.logOutreach)
  const undoOutreach = useStore((s) => s.undoOutreach)
  const addNote = useStore((s) => s.addNote)
  const updateNote = useStore((s) => s.updateNote)
  const deleteNote = useStore((s) => s.deleteNote)
  const toggleNotePin = useStore((s) => s.toggleNotePin)
  const archiveProject = useStore((s) => s.archiveProject)
  const unarchiveProject = useStore((s) => s.unarchiveProject)
  const updateProjectLinks = useStore((s) => s.updateProjectLinks)
  const updateProjectContact = useStore((s) => s.updateProjectContact)
  const updateProject = useStore((s) => s.updateProject)
  const answerKickoff = useStore((s) => s.answerKickoff)
  const updateKickoff = useStore((s) => s.updateKickoff)
  const [params, setParams] = useSearchParams()
  const reduceMotion = useReducedMotion()
  const inCall = params.get('call') === 'kickoff'
  const stepId = params.get('step') ?? 'intro'

  const openCall = useCallback(() => {
    const current = useStore.getState().getProject(id ?? '')
    const first = current
      ? visibleSteps(normalizeKickoff(current.kickoff))[0]?.step.id ?? 'intro'
      : 'intro'
    runViewTransition(() => {
      setParams({ call: 'kickoff', step: first })
    }, reduceMotion)
  }, [id, reduceMotion, setParams])

  const closeCall = useCallback(() => {
    runViewTransition(() => {
      setParams({})
    }, reduceMotion)
  }, [reduceMotion, setParams])

  // Step changes stay inside the kickoff panel: no page-level view transition, so only the
  // script content moves and the panel itself never redraws.
  const goStep = useCallback(
    (step: string) => {
      setParams({ call: 'kickoff', step }, { replace: true })
    },
    [setParams]
  )

  const openCallAt = useCallback(
    (step: string) => {
      runViewTransition(() => {
        setParams({ call: 'kickoff', step })
      }, reduceMotion)
    },
    [reduceMotion, setParams]
  )

  if (!hydrated) {
    return <LoadingState label="Opening project" />
  }

  if (!project) {
    return (
      <EmptyState title="Project not found" icon={<Search className="h-5 w-5" />}>
        <p>That project is gone, or the link is out of date.</p>
        <div className="mt-5 flex justify-center">
          <Button onClick={() => navigate('/projects')}>Back to Projects</Button>
        </div>
      </EmptyState>
    )
  }

  const board = project.launchTasks ?? []
  const live = board.filter((task) => !task.legacy)
  const tracked = live.filter((task) => isLaunchTracked(task.status))
  const completeCount = tracked.filter((task) => isLaunchDone(task.status)).length
  const progress = live.length ? launchBoardProgress(live) : 0
  const stageLabel = live.length ? currentLaunchStage(live) : 'Launch board'
  const goLive = careerCenterLaunchTask(live)
  const launched = goLive?.status === 'complete'
  const daysRemaining = getDaysRemaining(project.launchDate)
  const commentCount = live.reduce((sum, task) => sum + task.comments.length, 0)
  const inProgress = live.filter((task) => task.status === 'in_progress').length
  const notStarted = live.filter((task) => task.status === 'not_started').length
  const crewCounts = new Map<string, number>()
  for (const task of live) {
    if (!task.assigneeId) continue
    crewCounts.set(task.assigneeId, (crewCounts.get(task.assigneeId) ?? 0) + 1)
  }
  const crew = [...crewCounts.entries()]
    .map(([personId, count]) => ({
      id: personId,
      name: profiles.find((profile) => profile.id === personId)?.displayName ?? 'Teammate',
      count,
    }))
    .sort((a, b) => b.count - a.count)

  return (
    <div className="screen">
      <div className="icc-chrome card-w flex flex-wrap items-center justify-between gap-3">
        <Link
          to={projectListPath(
            Boolean(project.archived),
            (location.state as { from?: string } | null)?.from
          )}
          viewTransition
          className="eyebrow text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {project.archived ? 'Archive' : 'Projects'}
        </Link>
        <GlobalSearch className="max-w-xs" />
      </div>

      {inCall ? (
        <KickoffCall
          project={project}
          stepId={stepId}
          onStep={goStep}
          onClose={closeCall}
          onAnswer={(promptId, value) => answerKickoff(project.id, promptId, value)}
          onKickoff={(updater) => updateKickoff(project.id, updater)}
        />
      ) : (
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel
          pad="md"
          className={
            heroTransition
              ? 'rise project-hero vt-project order-1 xl:col-start-1 xl:row-start-1'
              : 'rise project-hero order-1 xl:col-start-1 xl:row-start-1'
          }
        >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <ProjectTitle
                  name={project.name}
                  abbreviation={project.abbreviation}
                  onAbbreviationChange={(abbreviation) => updateProject(project.id, { abbreviation })}
                  size="lg"
                />
                <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
                  {stageLabel}
                  <span className="mx-1.5">·</span>
                  {tracked.length} tasks
                  <span className="mx-1.5">·</span>
                  {profiles.length} {profiles.length === 1 ? 'teammate' : 'teammates'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {project.archived && <span className="tag">Archived</span>}
                {launched && (
                  <StatusPill tone="success" icon={<Check className="h-3 w-3 shrink-0" strokeWidth={2.5} aria-hidden />}>
                    Launched
                  </StatusPill>
                )}
                <HealthBadge health={calculateHealth(project)} />
                <Button size="sm" onClick={openCall}>
                  Kickoff call
                  {kickoffProgress(project).answered > 0 && (
                    <span className="tabular-nums text-[var(--ink-3)]">{kickoffProgress(project).answered}</span>
                  )}
                </Button>
                {goLive && (
                  <Button
                    variant={launched ? 'ghost' : 'default'}
                    size="sm"
                    onClick={() =>
                      updateLaunchTask(project.id, goLive.id, {
                        status: launched ? 'not_started' : 'complete',
                      })
                    }
                  >
                    {launched ? 'Undo launch' : 'Mark launched'}
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="shrink-0 sm:w-28">
                <p className="text-[36px] font-semibold tracking-[-0.03em] tabular-nums text-[var(--ink)]">{progress}%</p>
                <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
                  {completeCount} of {tracked.length} complete
                </p>
              </div>
              <div className="min-w-0 flex-1">
                <div className="progress" data-value={progress}>
                  <i style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
                  {inProgress} in progress
                  <span className="mx-1.5">·</span>
                  {notStarted} not started
                  <span className="mx-1.5">·</span>
                  {commentCount} {commentCount === 1 ? 'comment' : 'comments'}
                </p>
              </div>
            </div>

            <div className="mt-5 border-t border-[var(--color-border)] pt-5">
              <ProjectHeroMeta
                launchDate={project.launchDate}
                daysRemaining={daysRemaining}
                stagingUrl={project.links.stagingSite}
                contact={project.contact}
                onLaunchDateChange={(launchDate) => updateProject(project.id, { launchDate })}
                onContactSave={(contact) => updateProjectContact(project.id, contact)}
              />
            </div>
          </Panel>

          <div className="order-3 space-y-4 xl:col-start-1 xl:row-start-2">
          <KickoffNotes project={project} onOpen={openCall} onOpenStep={openCallAt} />
          <LaunchBoard
            project={project}
            profiles={profiles}
            currentUserId={currentUserId}
            onUpdateTask={(taskId, patch) => updateLaunchTask(project.id, taskId, patch)}
            onAddComment={(taskId, body) => addTaskComment(project.id, taskId, body)}
            onUpdateComment={(taskId, commentId, body) =>
              updateTaskComment(project.id, taskId, commentId, body)
            }
            onDeleteComment={(taskId, commentId) => deleteTaskComment(project.id, taskId, commentId)}
          />

          <div className="rise" style={{ animationDelay: '80ms' }}>
          <MemberFeaturesPanel
            project={project}
            definitions={memberFeatureDefinitions}
            onToggle={(featureId, enabled) =>
              toggleMemberFeature(project.id, featureId, enabled)
            }
            onAddDefinition={addMemberFeatureDefinition}
            onDeleteDefinition={deleteMemberFeatureDefinition}
          />
          </div>
          </div>

        <div className="contents xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:flex xl:flex-col xl:gap-4 xl:self-start">
          <div className="rise order-2 xl:order-none" style={{ animationDelay: '40ms' }}>
            <ClientDeliverablesPanel projectId={project.id} />
          </div>
        <div className="rise order-4 space-y-4 xl:order-none" style={{ animationDelay: '120ms' }}>
          <Panel pad="md">
            <p className="text-sm font-semibold text-[var(--color-ink)]">Who&apos;s on it</p>
            {crew.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-soft)]">
                Assign a task and teammates show up here.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {crew.map((person) => (
                  <li key={person.id} className="flex items-center gap-2.5">
                    <Avatar name={person.name} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.name}</span>
                    <span className="text-xs tabular-nums text-[var(--color-ink-soft)]">
                      {person.count}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Card>
            <CardHeader>
              <CardTitle>Waiting On</CardTitle>
            </CardHeader>
            <WaitingOnPanel
              project={project}
              onWaitingOnChange={(waitingOn) => updateWaitingOn(project.id, waitingOn)}
              onLogOutreach={() => logOutreach(project.id)}
              onUndoOutreach={() => undoOutreach(project.id)}
            />
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Quick Links</CardTitle>
            </CardHeader>
            <QuickLinks links={project.links} />
            <ProjectLinksEditor
              links={project.links}
              onSave={(links) => updateProjectLinks(project.id, links)}
            />
          </Card>

          <NotesPanel
            notes={project.notes}
            currentUserId={currentUserId}
            onAdd={(content, severity) => addNote(project.id, content, { severity })}
            onUpdate={(noteId, updates) => updateNote(project.id, noteId, updates)}
            onDelete={(noteId) => deleteNote(project.id, noteId)}
            onTogglePin={(noteId) => toggleNotePin(project.id, noteId)}
          />

          {project.archived ? (
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                unarchiveProject(project.id)
                navigate('/projects', { viewTransition: true })
              }}
            >
              Unarchive Project
            </Button>
          ) : (
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                archiveProject(project.id)
                navigate('/archive', { viewTransition: true })
              }}
            >
              Archive Project
            </Button>
          )}
          </div>
        </div>
      </div>
      )}
    </div>
  )
}

