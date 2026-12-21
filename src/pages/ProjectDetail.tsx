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
import { LaunchBoard, OPEN_TASK_EVENT } from '@/components/project/LaunchBoard'
import { KickoffCall } from '@/components/project/KickoffCall'
import { ClientDeliverablesPanel } from '@/components/project/ClientDeliverablesPanel'
import { QuickLinks } from '@/components/project/QuickLinks'
import { ProjectLinksEditor } from '@/components/project/ProjectLinksEditor'
import { ProjectHeroMeta } from '@/components/project/ProjectHeroMeta'
import { WaitingOnPanel } from '@/components/project/WaitingOnPanel'
import { NotesPanel } from '@/components/project/NotesPanel'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Panel } from '@/components/ui/Panel'
import { GlobalSearch } from '@/components/search/GlobalSearch'
import { EmptyState, LoadingState } from '@/components/ui/EmptyState'
import { StatusPill } from '@/components/ui/StatusPill'
import { ProgressRing } from '@/components/project/ProgressRing'
import { cn } from '@/lib/utils'
import { NumberFlip } from '@/components/ui/Motion'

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
  const profiles = useStore((s) => s.profiles)
  const currentUserId = useStore((s) => s.currentUserId)
  const updateLaunchTask = useStore((s) => s.updateLaunchTask)
  const addTaskComment = useStore((s) => s.addTaskComment)
  const updateTaskComment = useStore((s) => s.updateTaskComment)
  const deleteTaskComment = useStore((s) => s.deleteTaskComment)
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
  const inProgress = live.filter((task) => task.status === 'in_progress').length
  const notStarted = live.filter((task) => task.status === 'not_started').length
  const openTask = (taskId: string) => {
    window.dispatchEvent(new CustomEvent(OPEN_TASK_EVENT, { detail: { taskId } }))
  }

  const heroClass = cn('rise project-hero', heroTransition && 'vt-project')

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
      <>
        <Panel pad="none" className={heroClass}>
          <div className="pd-hero">
            <div className="pd-hero-top">
              <div className="min-w-0">
                <ProjectTitle
                  name={project.name}
                  abbreviation={project.abbreviation}
                  onAbbreviationChange={(abbreviation) => updateProject(project.id, { abbreviation })}
                  size="lg"
                />
                <p className="pd-hero-sub">
                  <span className="pd-stage">{stageLabel}</span>
                  {project.archived && <span className="tag">Archived</span>}
                  {launched && (
                    <StatusPill tone="success" icon={<Check className="h-3 w-3 shrink-0" strokeWidth={2.5} aria-hidden />}>
                      Launched
                    </StatusPill>
                  )}
                  <HealthBadge health={calculateHealth(project)} />
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" onClick={openCall}>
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

            <div className="pd-hero-grid">
              <div className="pd-progress">
                <ProgressRing progress={progress} size={64} strokeWidth={5} launched={progress === 100} />
                <div className="min-w-0">
                  <p className="pd-progress-num">
                    <NumberFlip value={completeCount} />
                    <span> / {tracked.length}</span>
                  </p>
                  <p className="pd-progress-label">tasks done</p>
                  <p className="pd-progress-sub">
                    <NumberFlip value={inProgress} /> in progress · <NumberFlip value={notStarted} /> not started
                  </p>
                </div>
              </div>
              <ProjectHeroMeta
                launchDate={project.launchDate}
                daysRemaining={daysRemaining}
                stagingUrl={project.links.stagingSite}
                contact={project.contact}
                onLaunchDateChange={(launchDate) => updateProject(project.id, { launchDate })}
                onContactSave={(contact) => updateProjectContact(project.id, contact)}
              />
            </div>

            <div className="pd-hero-links">
              <QuickLinks links={project.links} size="chips" />
              <ProjectLinksEditor
                compact
                links={project.links}
                onSave={(links) => updateProjectLinks(project.id, links)}
              />
            </div>
          </div>
        </Panel>

        <div className="pd-body">
          <div className="pd-main">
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
          </div>

          <aside className="pd-rail">
            <div className="rise" style={{ animationDelay: '40ms' }}>
              <NotesPanel
                projectId={project.id}
                notes={project.notes}
                tasks={live}
                names={new Map(profiles.map((profile) => [profile.id, profile.displayName]))}
                onOpenTask={openTask}
                currentUserId={currentUserId}
                onAdd={(content, severity) => addNote(project.id, content, { severity })}
                onUpdate={(noteId, updates) => updateNote(project.id, noteId, updates)}
                onDelete={(noteId) => deleteNote(project.id, noteId)}
                onTogglePin={(noteId) => toggleNotePin(project.id, noteId)}
              />
            </div>

            <Card className="rise" style={{ animationDelay: '80ms' }}>
              <CardHeader>
                <CardTitle>Waiting on</CardTitle>
              </CardHeader>
              <WaitingOnPanel
                project={project}
                onWaitingOnChange={(waitingOn) => updateWaitingOn(project.id, waitingOn)}
                onLogOutreach={() => logOutreach(project.id)}
                onUndoOutreach={() => undoOutreach(project.id)}
              />
            </Card>

            <div className="rise" style={{ animationDelay: '120ms' }}>
              <ClientDeliverablesPanel projectId={project.id} />
            </div>

            {project.archived ? (
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => {
                  unarchiveProject(project.id)
                  navigate('/projects', { viewTransition: true })
                }}
              >
                Unarchive project
              </Button>
            ) : (
              <Button
                variant="ghost"
                className="w-full text-[var(--ink-3)]"
                onClick={() => {
                  archiveProject(project.id)
                  navigate('/archive', { viewTransition: true })
                }}
              >
                Archive project
              </Button>
            )}
          </aside>
        </div>
      </>
      )}
    </div>
  )
}
