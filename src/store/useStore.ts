import { create } from 'zustand'
import type {
  Project,
  Activity,
  CalendarEvent,
  AppSettings,
  WaitingOn,
  ProjectFilter,
  ProjectLayout,
  ProjectLinks,
  Contact,
  IntegrationsConfig,
  ProjectTaskKey,
  ProjectTaskStatus,
  DeliverableKey,
  DeliverableItem,
  PathConfig,
  DataAssetKey,
  ImageAssetsStatus,
  NoteSeverity,
  LaunchTask,
  MemberFeatureDefinition,
  Profile,
  TaskComment,
} from '@/types'
import { DELIVERABLE_LABELS, PROJECT_TASK_LABELS } from '@/types'
import { defaultIntegrations, defaultSettings } from './seedData'
import { generateId } from '@/lib/utils'
import { buildEventTitle, suggestAbbreviation } from '@/lib/calendar'
import { createDefaultTasks } from '@/lib/migrate'
import { applyDeliverablePatch, createDefaultDeliverables } from '@/lib/deliverables'
import { createDefaultPathConfig, normalizePathConfig } from '@/lib/pathConfig'
import { normalizeMemberFeatures } from '@/lib/memberFeatures'
import { canCompleteLaunch } from '@/lib/progress'
import { isSupabaseConfigured, SOLO_USER_ID } from '@/lib/supabase'
import { getActorId } from '@/lib/session'
import { updateOwnProfile } from '@/lib/auth'
import { createDefaultLaunchTasks, type LaunchTaskStatus } from '@/lib/launchTemplate'
import { emptyKickoff, kickoffPrompt, normalizeKickoff, type KickoffRecord } from '@/lib/kickoffScript'
import type { ImportedTask } from '@/lib/sheetImport'
import * as api from '@/lib/supabaseApi'

interface StoreState {
  projects: Project[]
  activities: Activity[]
  calendarEvents: CalendarEvent[]
  settings: AppSettings
  memberFeatureDefinitions: MemberFeatureDefinition[]
  profiles: Profile[]
  favoriteIds: string[]
  currentUserId: string | null
  searchQuery: string
  activeFilter: ProjectFilter
  projectLayout: ProjectLayout
  projectListScroll: Record<string, number>
  hydrated: boolean
  syncing: boolean
  syncError: string | null

  hydrate: () => Promise<void>
  refresh: () => Promise<void>
  setSearchQuery: (query: string) => void
  setActiveFilter: (filter: ProjectFilter) => void
  setProjectLayout: (layout: ProjectLayout) => void
  setProjectListScroll: (key: string, y: number) => void
  updateSettings: (settings: Partial<AppSettings>) => void

  getProject: (id: string) => Project | undefined
  updateProject: (id: string, updates: Partial<Project>) => void
  answerKickoff: (projectId: string, promptId: string, value: string) => void
  updateKickoff: (projectId: string, updater: (current: KickoffRecord) => KickoffRecord) => void
  archiveProject: (id: string) => void
  unarchiveProject: (id: string) => void
  addNote: (
    projectId: string,
    content: string,
    options?: { pinned?: boolean; isMeetingSummary?: boolean; severity?: NoteSeverity }
  ) => void
  updateNote: (
    projectId: string,
    noteId: string,
    updates: Partial<{ content: string; severity: NoteSeverity }>
  ) => void
  deleteNote: (projectId: string, noteId: string) => void
  /** Kickoff call notes live as the project's one meeting-summary note. Creates, updates, or clears it. */
  saveCallNotes: (projectId: string, content: string) => void
  toggleNotePin: (projectId: string, noteId: string) => void
  setNoteSeverity: (projectId: string, noteId: string, severity: NoteSeverity) => void
  addActivity: (activity: Omit<Activity, 'id' | 'createdAt'>) => void
  updateProjectTask: (projectId: string, taskKey: ProjectTaskKey, status: ProjectTaskStatus, blockedReason?: string) => void
  updateLaunchTask: (
    projectId: string,
    taskId: string,
    patch: {
      status?: LaunchTaskStatus
      dueDate?: string | null
      assigneeId?: string | null
      description?: string
    }
  ) => void
  addTaskComment: (projectId: string, taskId: string, body: string) => void
  updateTaskComment: (projectId: string, taskId: string, commentId: string, body: string) => void
  deleteTaskComment: (projectId: string, taskId: string, commentId: string) => void
  toggleFavorite: (projectId: string) => void
  updateDeliverable: (projectId: string, key: DeliverableKey, patch: Partial<DeliverableItem>) => void
  updatePathConfig: (projectId: string, patch: Partial<PathConfig>) => void
  setSsoEnabled: (projectId: string, enabled: boolean) => void
  setHasResumeData: (projectId: string, enabled: boolean) => void
  setWeHandleSales: (projectId: string, enabled: boolean) => void
  setImageAssets: (projectId: string, status: ImageAssetsStatus) => void
  toggleDataAsset: (projectId: string, key: DataAssetKey, value: boolean) => void
  toggleMemberFeature: (projectId: string, featureId: string, enabled: boolean) => void
  addMemberFeatureDefinition: (label: string) => void
  deleteMemberFeatureDefinition: (id: string) => void
  updateWaitingOn: (projectId: string, waitingOn: WaitingOn) => void
  logOutreach: (projectId: string) => void
  undoOutreach: (projectId: string) => void
  updateProjectLinks: (projectId: string, links: Partial<ProjectLinks>) => void
  updateProjectContact: (projectId: string, contact: Partial<Contact>) => void
  updateIntegrations: (integrations: Partial<IntegrationsConfig>) => void
  createProject: (data: { name: string; abbreviation?: string; contactName?: string; contactEmail?: string; launchDate?: string }) => string
  createProjectFromChecklist: (data: {
    name: string
    abbreviation?: string
    launchDate?: string
    tasks: ImportedTask[]
    leftoverNote?: string
  }) => Promise<string>
  createProjects: (items: { name: string; abbreviation?: string }[]) => string[]
  deleteProjects: (ids: string[]) => void
  addCalendarEvent: (data: Omit<CalendarEvent, 'id' | 'title'> & { title?: string }) => string
  updateCalendarEvent: (id: string, updates: Partial<Omit<CalendarEvent, 'id'>>) => void
  deleteCalendarEvent: (id: string) => void
  exportData: () => string
  importData: (json: string) => boolean
  resetToSeed: () => void
}

/** Projects whose call-notes note is still being inserted, with the latest text typed meanwhile. */
const callNotesInFlight = new Map<string, string>()

function logSyncError(err: unknown) {
  console.error(err)
}

const PROJECT_LAYOUT_KEY = 'icc-project-layout'

function readProjectLayout(): ProjectLayout {
  if (typeof sessionStorage === 'undefined') return 'grid'
  try {
    return sessionStorage.getItem(PROJECT_LAYOUT_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

function applyLaunchPatch(
  task: LaunchTask,
  patch: {
    status?: LaunchTaskStatus
    dueDate?: string | null
    assigneeId?: string | null
    description?: string
  }
): LaunchTask {
  return {
    ...task,
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate ?? undefined } : {}),
    ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId ?? undefined } : {}),
  }
}

export const useStore = create<StoreState>()((set, get) => ({
  projects: [],
  activities: [],
  calendarEvents: [],
  settings: { ...defaultSettings, integrations: { ...defaultIntegrations } },
  memberFeatureDefinitions: [],
  profiles: [],
  favoriteIds: [],
  currentUserId: null,
  searchQuery: '',
  activeFilter: 'all',
  projectLayout: readProjectLayout(),
  projectListScroll: {},
  hydrated: false,
  syncing: false,
  syncError: null,

  hydrate: async () => {
    if (!isSupabaseConfigured()) {
      set({
        hydrated: true,
        currentUserId: SOLO_USER_ID,
        profiles: [{ id: SOLO_USER_ID, displayName: 'Alex' }],
        syncError: 'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY',
      })
      return
    }
    set({ syncing: true, syncError: null })
    try {
      const data = await api.fetchAllData()
      set({
        projects: data.projects,
        activities: data.activities,
        calendarEvents: data.calendarEvents,
        settings: data.settings,
        memberFeatureDefinitions: data.memberFeatureDefinitions,
        profiles: data.profiles,
        favoriteIds: data.favoriteIds,
        currentUserId: getActorId(),
        hydrated: true,
        syncing: false,
        syncError: null,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load from Supabase'
      set({ hydrated: true, syncing: false, syncError: message })
      logSyncError(err)
    }
  },

  refresh: async () => {
    if (!isSupabaseConfigured() || !get().hydrated) return
    try {
      const data = await api.fetchAllData()
      set({
        projects: data.projects,
        activities: data.activities,
        calendarEvents: data.calendarEvents,
        settings: data.settings,
        memberFeatureDefinitions: data.memberFeatureDefinitions,
        profiles: data.profiles,
        favoriteIds: data.favoriteIds,
        currentUserId: getActorId(),
        syncError: null,
      })
    } catch (err) {
      logSyncError(err)
    }
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setActiveFilter: (filter) => set({ activeFilter: filter }),
  setProjectLayout: (projectLayout) => {
    try {
      sessionStorage.setItem(PROJECT_LAYOUT_KEY, projectLayout)
    } catch {
      /* ignore private mode */
    }
    set({ projectLayout })
  },
  setProjectListScroll: (key, y) =>
    set((state) => ({
      projectListScroll: { ...state.projectListScroll, [key]: y },
    })),

  updateSettings: (updates) => {
    const settings = {
      ...get().settings,
      ...updates,
      integrations: {
        ...get().settings.integrations,
        ...(updates.integrations ?? {}),
      },
    }
    set({ settings })
    if (updates.userName !== undefined) {
      const userId = get().currentUserId
      set((state) => ({
        profiles: state.profiles.map((profile) =>
          profile.id === userId ? { ...profile, displayName: updates.userName ?? profile.displayName } : profile
        ),
      }))
      void updateOwnProfile(updates.userName).catch(logSyncError)
    }
    void api.upsertSettings(settings).catch(logSyncError)
  },

  getProject: (id) => get().projects.find((p) => p.id === id),

  answerKickoff: (projectId, promptId, value) => {
    const project = get().getProject(projectId)
    if (!project) return
    const kickoff = normalizeKickoff(project.kickoff)
    const next: KickoffRecord = {
      ...kickoff,
      answers: { ...kickoff.answers, [promptId]: value },
    }
    const prompt = kickoffPrompt(promptId)
    const updates: Partial<Project> = { kickoff: next }
    if (prompt?.sync === 'launchDate') updates.launchDate = value
    if (prompt?.sync === 'contactName') updates.contact = { ...project.contact, name: value }
    if (prompt?.sync === 'contactEmail') updates.contact = { ...project.contact, email: value }
    get().updateProject(projectId, updates)
    if (prompt?.sync === 'sso' && (value === 'yes' || value === 'no')) {
      get().setSsoEnabled(projectId, value === 'yes')
    }
  },

  updateKickoff: (projectId, updater) => {
    const project = get().getProject(projectId)
    if (!project) return
    get().updateProject(projectId, { kickoff: updater(normalizeKickoff(project.kickoff)) })
  },

  updateProject: (id, updates) => {
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === id ? { ...p, ...updates, updatedAt: new Date().toISOString() } : p
      ),
    }))
    void api
      .patchImplementation(id, {
        name: updates.name,
        abbreviation: updates.abbreviation,
        launchDate: updates.launchDate,
        waitingOn: updates.waitingOn,
        outreachCount: updates.outreachCount,
        lastOutreachAt: updates.lastOutreachAt,
        contact: updates.contact,
        links: updates.links,
        deliverables: updates.deliverables,
        pathConfig: updates.pathConfig,
        memberFeatures: updates.memberFeatures,
        archived: updates.archived,
        archivedAt: updates.archivedAt,
        kickoff: updates.kickoff,
      })
      .catch(logSyncError)
  },

  archiveProject: (id) => {
    const archivedAt = new Date().toISOString()
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === id ? { ...p, archived: true, archivedAt, updatedAt: archivedAt } : p
      ),
    }))
    void api.patchImplementation(id, { archived: true, archivedAt }).catch(logSyncError)
  },

  unarchiveProject: (id) => {
    const updatedAt = new Date().toISOString()
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === id
          ? { ...p, archived: false, archivedAt: undefined, updatedAt }
          : p
      ),
    }))
    void api
      .patchImplementation(id, { archived: false, archivedAt: undefined })
      .catch(logSyncError)
  },

  addNote: (projectId, content, options) => {
    const tempId = generateId()
    const note = {
      id: tempId,
      content,
      createdAt: new Date().toISOString(),
      authorId: get().currentUserId ?? undefined,
      severity: options?.severity ?? ('info' as NoteSeverity),
      ...options,
    }
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId ? { ...p, notes: [note, ...p.notes], updatedAt: new Date().toISOString() } : p
      ),
    }))
    void api
      .insertNote(projectId, content, options)
      .then((saved) => {
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? { ...p, notes: p.notes.map((n) => (n.id === tempId ? saved : n)) }
              : p
          ),
        }))
        get().addActivity({
          type: 'note',
          title: `Note added — ${get().getProject(projectId)?.abbreviation || get().getProject(projectId)?.name}`,
          projectId,
        })
      })
      .catch(logSyncError)
  },

  updateNote: (projectId, noteId, updates) => {
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              notes: p.notes.map((n) => (n.id === noteId ? { ...n, ...updates } : n)),
              updatedAt: new Date().toISOString(),
            }
          : p
      ),
    }))
    void api.updateNote(noteId, updates).catch(logSyncError)
  },

  deleteNote: (projectId, noteId) => {
    const userId = get().currentUserId
    const note = get().getProject(projectId)?.notes.find((item) => item.id === noteId)
    if (!userId || note?.authorId !== userId) return
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              notes: p.notes.filter((n) => n.id !== noteId),
              updatedAt: new Date().toISOString(),
            }
          : p
      ),
    }))
    void api.deleteNote(noteId).catch(logSyncError)
  },

  saveCallNotes: (projectId, content) => {
    const project = get().getProject(projectId)
    if (!project) return
    const existing = project.notes.find((note) => note.isMeetingSummary)

    if (callNotesInFlight.has(projectId)) {
      // Insert still running: show the text now, write it once the real id is back.
      callNotesInFlight.set(projectId, content)
      if (existing) {
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? { ...p, notes: p.notes.map((n) => (n.id === existing.id ? { ...n, content } : n)) }
              : p
          ),
        }))
      }
      return
    }

    if (existing) {
      if (content.trim()) {
        if (existing.content !== content) get().updateNote(projectId, existing.id, { content })
      } else {
        get().deleteNote(projectId, existing.id)
      }
      return
    }

    if (!content.trim()) return
    const tempId = generateId()
    const note = {
      id: tempId,
      content,
      createdAt: new Date().toISOString(),
      authorId: get().currentUserId ?? undefined,
      severity: 'info' as NoteSeverity,
      isMeetingSummary: true,
    }
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId ? { ...p, notes: [note, ...p.notes], updatedAt: new Date().toISOString() } : p
      ),
    }))
    callNotesInFlight.set(projectId, content)
    void api
      .insertNote(projectId, content, { isMeetingSummary: true })
      .then((saved) => {
        const latest = callNotesInFlight.get(projectId) ?? content
        callNotesInFlight.delete(projectId)
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? { ...p, notes: p.notes.map((n) => (n.id === tempId ? { ...saved, content: n.content } : n)) }
              : p
          ),
        }))
        if (latest !== saved.content) get().saveCallNotes(projectId, latest)
      })
      .catch((err) => {
        callNotesInFlight.delete(projectId)
        logSyncError(err)
      })
  },

  toggleNotePin: (projectId, noteId) => {
    const project = get().getProject(projectId)
    const note = project?.notes.find((n) => n.id === noteId)
    if (!note) return
    const pinned = !note.pinned
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              notes: p.notes.map((n) => (n.id === noteId ? { ...n, pinned } : n)),
              updatedAt: new Date().toISOString(),
            }
          : p
      ),
    }))
    void api.updateNote(noteId, { pinned }).catch(logSyncError)
  },

  setNoteSeverity: (projectId, noteId, severity) => {
    get().updateNote(projectId, noteId, { severity })
  },

  addActivity: (activity) => {
    const temp: Activity = {
      ...activity,
      id: generateId(),
      createdAt: new Date().toISOString(),
    }
    set((state) => ({ activities: [temp, ...state.activities].slice(0, 50) }))
    void api
      .insertActivity(activity)
      .then((saved) => {
        set((state) => ({
          activities: state.activities.map((a) => (a.id === temp.id ? saved : a)).slice(0, 50),
        }))
      })
      .catch(logSyncError)
  },

  updateProjectTask: (projectId, taskKey, status, blockedReason) => {
    const project = get().getProject(projectId)
    if (!project) return

    if (taskKey === 'launch') {
      if (status === 'not_needed') return
      if (status === 'done' && !canCompleteLaunch(project)) return
    }
    if (
      taskKey === 'salesforce_sync' &&
      status === 'done' &&
      project.tasks.launch?.status !== 'done'
    ) {
      return
    }

    const nextTask = {
      status,
      blockedReason:
        status === 'blocked' || status === 'pending' ? blockedReason || undefined : undefined,
      completedAt:
        status === 'done' || status === 'not_needed' ? new Date().toISOString() : undefined,
    }

    set((state) => ({
      projects: state.projects.map((p) => {
        if (p.id !== projectId) return p
        return {
          ...p,
          tasks: { ...p.tasks, [taskKey]: nextTask },
          updatedAt: new Date().toISOString(),
        }
      }),
    }))
    void api.upsertTask(projectId, taskKey, nextTask.status, nextTask.blockedReason).catch(logSyncError)
    get().addActivity({
      type: 'milestone',
      title: `${PROJECT_TASK_LABELS[taskKey]} → ${nextTask.status} — ${get().getProject(projectId)?.abbreviation || get().getProject(projectId)?.name}`,
      projectId,
    })
  },

  updateLaunchTask: (projectId, taskId, patch) => {
    set((state) => ({
      projects: state.projects.map((project) => {
        if (project.id !== projectId) return project
        return {
          ...project,
          launchTasks: (project.launchTasks ?? []).map((task) =>
            task.id === taskId ? applyLaunchPatch(task, patch) : task
          ),
          updatedAt: new Date().toISOString(),
        }
      }),
    }))
    void api.patchLaunchTask(taskId, patch).catch(logSyncError)
  },

  addTaskComment: (projectId, taskId, body) => {
    const trimmed = body.trim()
    if (!trimmed) return
    const userId = get().currentUserId
    if (!userId) return
    const optimistic: TaskComment = {
      id: generateId(),
      taskId,
      userId,
      body: trimmed,
      createdAt: new Date().toISOString(),
    }
    set((state) => ({
      projects: state.projects.map((project) => {
        if (project.id !== projectId) return project
        return {
          ...project,
          launchTasks: (project.launchTasks ?? []).map((task) =>
            task.id === taskId ? { ...task, comments: [...task.comments, optimistic] } : task
          ),
        }
      }),
    }))
    void api
      .insertTaskComment(taskId, trimmed)
      .then((saved) => {
        set((state) => ({
          projects: state.projects.map((project) => {
            if (project.id !== projectId) return project
            return {
              ...project,
              launchTasks: (project.launchTasks ?? []).map((task) =>
                task.id === taskId
                  ? {
                      ...task,
                      comments: task.comments.map((comment) =>
                        comment.id === optimistic.id ? saved : comment
                      ),
                    }
                  : task
              ),
            }
          }),
        }))
      })
      .catch(logSyncError)
  },

  updateTaskComment: (projectId, taskId, commentId, body) => {
    const trimmed = body.trim()
    if (!trimmed) return
    const userId = get().currentUserId
    const task = get().getProject(projectId)?.launchTasks?.find((item) => item.id === taskId)
    const comment = task?.comments.find((item) => item.id === commentId)
    if (!userId || comment?.userId !== userId) return
    set((state) => ({
      projects: state.projects.map((project) => {
        if (project.id !== projectId) return project
        return {
          ...project,
          launchTasks: (project.launchTasks ?? []).map((item) =>
            item.id === taskId
              ? {
                  ...item,
                  comments: item.comments.map((entry) =>
                    entry.id === commentId ? { ...entry, body: trimmed } : entry
                  ),
                }
              : item
          ),
        }
      }),
    }))
    void api.updateTaskComment(commentId, trimmed).catch(logSyncError)
  },

  deleteTaskComment: (projectId, taskId, commentId) => {
    const userId = get().currentUserId
    const task = get().getProject(projectId)?.launchTasks?.find((item) => item.id === taskId)
    const comment = task?.comments.find((item) => item.id === commentId)
    if (!userId || comment?.userId !== userId) return
    set((state) => ({
      projects: state.projects.map((project) => {
        if (project.id !== projectId) return project
        return {
          ...project,
          launchTasks: (project.launchTasks ?? []).map((item) =>
            item.id === taskId
              ? { ...item, comments: item.comments.filter((entry) => entry.id !== commentId) }
              : item
          ),
        }
      }),
    }))
    void api.deleteTaskComment(commentId).catch(logSyncError)
  },

  toggleFavorite: (projectId) => {
    const favorite = !get().favoriteIds.includes(projectId)
    set((state) => ({
      favoriteIds: favorite
        ? [...state.favoriteIds, projectId]
        : state.favoriteIds.filter((id) => id !== projectId),
    }))
    void api.setFavorite(projectId, favorite).catch(async (err) => {
      logSyncError(err)
      await get().refresh()
    })
  },

  updateDeliverable: (projectId, key, patch) => {
    const project = get().getProject(projectId)
    if (!project) return
    const deliverables = applyDeliverablePatch(project.deliverables, key, patch)
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? { ...p, deliverables, updatedAt: new Date().toISOString() }
          : p
      ),
    }))
    void api.patchImplementation(projectId, { deliverables }).catch(logSyncError)
    if (patch.received !== undefined) {
      get().addActivity({
        type: 'other',
        title: `${DELIVERABLE_LABELS[key]} ${patch.received ? 'received' : 'cleared'} — ${project.abbreviation || project.name}`,
        projectId,
      })
    }
  },

  updatePathConfig: (projectId, patch) => {
    const project = get().getProject(projectId)
    if (!project) return
    const pathConfig = normalizePathConfig({ ...project.pathConfig, ...patch })
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? { ...p, pathConfig, updatedAt: new Date().toISOString() }
          : p
      ),
    }))
    void api.patchImplementation(projectId, { pathConfig }).catch(logSyncError)
  },

  setSsoEnabled: (projectId, enabled) => {
    const project = get().getProject(projectId)
    if (!project) return
    get().updatePathConfig(projectId, { ssoEnabled: enabled })
    if (!enabled) {
      get().updateProjectTask(projectId, 'sso', 'not_needed')
    } else if (project.tasks.sso?.status === 'not_needed') {
      get().updateProjectTask(projectId, 'sso', 'pending')
    }
  },

  setHasResumeData: (projectId, enabled) => {
    const project = get().getProject(projectId)
    if (!project) return
    get().updatePathConfig(projectId, {
      hasResumeData: enabled,
      dataAssets: { ...project.pathConfig.dataAssets, resumes: enabled },
    })
  },

  setWeHandleSales: (projectId, enabled) => {
    get().updatePathConfig(projectId, { weHandleSales: enabled })
  },

  setImageAssets: (projectId, status) => {
    get().updatePathConfig(projectId, { imageAssets: status })
  },

  toggleDataAsset: (projectId, key, value) => {
    const project = get().getProject(projectId)
    if (!project) return
    if (key === 'resumes') {
      get().setHasResumeData(projectId, value)
      return
    }
    get().updatePathConfig(projectId, {
      dataAssets: { ...project.pathConfig.dataAssets, [key]: value },
    })
  },

  toggleMemberFeature: (projectId, featureId, enabled) => {
    const project = get().getProject(projectId)
    if (!project) return
    const memberFeatures = { ...normalizeMemberFeatures(project.memberFeatures) }
    if (enabled) memberFeatures[featureId] = true
    else delete memberFeatures[featureId]
    set((state) => ({
      projects: state.projects.map((p) =>
        p.id === projectId
          ? { ...p, memberFeatures, updatedAt: new Date().toISOString() }
          : p
      ),
    }))
    void api.patchImplementation(projectId, { memberFeatures }).catch(logSyncError)
  },

  addMemberFeatureDefinition: (label) => {
    const trimmed = label.trim()
    if (!trimmed) return
    const tempId = generateId()
    const temp: MemberFeatureDefinition = {
      id: tempId,
      label: trimmed,
      sortOrder: (get().memberFeatureDefinitions.at(-1)?.sortOrder ?? -1) + 1,
      createdAt: new Date().toISOString(),
    }
    set((state) => ({
      memberFeatureDefinitions: [...state.memberFeatureDefinitions, temp],
    }))
    void api
      .insertMemberFeatureDefinition(trimmed)
      .then((saved) => {
        set((state) => ({
          memberFeatureDefinitions: state.memberFeatureDefinitions.map((d) =>
            d.id === tempId ? saved : d
          ),
        }))
      })
      .catch((err) => {
        logSyncError(err)
        set((state) => ({
          memberFeatureDefinitions: state.memberFeatureDefinitions.filter((d) => d.id !== tempId),
        }))
      })
  },

  deleteMemberFeatureDefinition: (id) => {
    set((state) => ({
      memberFeatureDefinitions: state.memberFeatureDefinitions.filter((d) => d.id !== id),
      projects: state.projects.map((p) => {
        if (!p.memberFeatures?.[id]) return p
        const memberFeatures = { ...p.memberFeatures }
        delete memberFeatures[id]
        return { ...p, memberFeatures }
      }),
    }))
    void api.deleteMemberFeatureDefinition(id).catch(logSyncError)
  },

  updateWaitingOn: (projectId, waitingOn) => get().updateProject(projectId, { waitingOn }),

  logOutreach: (projectId) => {
    const project = get().getProject(projectId)
    if (!project) return
    const now = new Date().toISOString()
    get().updateProject(projectId, {
      outreachCount: (project.outreachCount ?? 0) + 1,
      lastOutreachAt: now,
    })
    get().addActivity({
      type: 'email',
      title: `Reached out — ${project.abbreviation || project.name}`,
      projectId,
    })
  },

  undoOutreach: (projectId) => {
    const project = get().getProject(projectId)
    if (!project || (project.outreachCount ?? 0) <= 0) return
    const next = (project.outreachCount ?? 0) - 1
    get().updateProject(projectId, {
      outreachCount: next,
      lastOutreachAt: next === 0 ? undefined : project.lastOutreachAt,
    })
  },

  updateProjectLinks: (projectId, links) => {
    const project = get().getProject(projectId)
    if (!project) return
    get().updateProject(projectId, { links: { ...project.links, ...links } })
  },

  updateProjectContact: (projectId, contact) => {
    const project = get().getProject(projectId)
    if (!project) return
    get().updateProject(projectId, { contact: { ...project.contact, ...contact } })
  },

  updateIntegrations: (integrations) =>
    get().updateSettings({
      integrations: { ...get().settings.integrations, ...integrations },
    }),

  createProject: (data) => {
    const id = generateId()
    const now = new Date().toISOString()
    const project: Project = {
      id,
      name: data.name,
      abbreviation: data.abbreviation?.trim() || suggestAbbreviation(data.name),
      launchDate: data.launchDate,
      tasks: createDefaultTasks(),
      deliverables: createDefaultDeliverables(),
      pathConfig: createDefaultPathConfig(),
      memberFeatures: {},
      waitingOn: 'none',
      outreachCount: 0,
      contact: {
        name: data.contactName ?? '',
        email: data.contactEmail ?? '',
      },
      links: {},
      notes: [],
      launchTasks: createDefaultLaunchTasks(),
      kickoff: emptyKickoff(),
      createdAt: now,
      updatedAt: now,
    }
    set((state) => ({ projects: [project, ...state.projects] }))

    if (!isSupabaseConfigured()) return id

    void api
      .insertImplementation({ ...data, id })
      .then((saved) => {
        set((state) => ({
          projects: state.projects.map((p) => (p.id === id ? saved : p)),
        }))
        get().addActivity({
          type: 'other',
          title: `Created project — ${saved.abbreviation}`,
          projectId: saved.id,
        })
      })
      .catch(async (err) => {
        logSyncError(err)
        set((state) => ({ projects: state.projects.filter((p) => p.id !== id) }))
        await get().refresh()
      })

    return id
  },

  createProjectFromChecklist: async (data) => {
    const saved = await api.insertImplementationFromChecklist({
      name: data.name,
      abbreviation: data.abbreviation,
      launchDate: data.launchDate,
      tasks: data.tasks.map((task) => ({
        taskKey: task.taskKey,
        status: task.status,
        note: task.note,
        dueDate: task.dueDate,
      })),
      leftoverNote: data.leftoverNote,
    })
    set((state) => ({
      projects: [saved, ...state.projects.filter((project) => project.id !== saved.id)],
    }))
    get().addActivity({
      type: 'other',
      title: `Imported checklist — ${saved.abbreviation || saved.name}`,
      projectId: saved.id,
    })
    return saved.id
  },

  createProjects: (items) => {
    const valid = items.filter((i) => i.name.trim())
    const ids: string[] = []
    for (const item of valid) {
      ids.push(
        get().createProject({
          name: item.name.trim(),
          abbreviation: item.abbreviation,
        })
      )
    }
    return ids
  },

  deleteProjects: (ids) => {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    set((state) => ({
      projects: state.projects.filter((p) => !idSet.has(p.id)),
      calendarEvents: state.calendarEvents.filter((e) => !idSet.has(e.projectId)),
    }))
    void api.deleteImplementations(ids).catch(logSyncError)
    get().addActivity({
      type: 'other',
      title: `Deleted ${ids.length} project${ids.length === 1 ? '' : 's'}`,
    })
  },

  addCalendarEvent: (data) => {
    const id = generateId()
    const project = get().getProject(data.projectId)
    const title = data.title ?? (project ? buildEventTitle(data.type, project) : 'Event')
    const event: CalendarEvent = { ...data, id, title }
    set((state) => ({ calendarEvents: [...state.calendarEvents, event] }))
    void api
      .insertCalendarEvent({
        ...data,
        title,
        project: project ? { abbreviation: project.abbreviation, name: project.name } : undefined,
      })
      .then((saved) => {
        set((state) => ({
          calendarEvents: state.calendarEvents.map((e) => (e.id === id ? saved : e)),
        }))
        get().addActivity({
          type: 'other',
          title: `Scheduled ${saved.title}`,
          projectId: saved.projectId,
        })
      })
      .catch(logSyncError)
    return id
  },

  updateCalendarEvent: (id, updates) => {
    set((state) => ({
      calendarEvents: state.calendarEvents.map((e) => {
        if (e.id !== id) return e
        const merged = { ...e, ...updates }
        if (updates.type || updates.projectId) {
          const project = get().getProject(merged.projectId)
          if (project) merged.title = buildEventTitle(merged.type, project)
        }
        return merged
      }),
    }))
    const current = get().calendarEvents.find((e) => e.id === id)
    void api
      .patchCalendarEvent(id, {
        ...updates,
        title: current?.title,
      })
      .catch(logSyncError)
  },

  deleteCalendarEvent: (id) => {
    set((state) => ({
      calendarEvents: state.calendarEvents.filter((e) => e.id !== id),
    }))
    void api.removeCalendarEvent(id).catch(logSyncError)
  },

  exportData: () => {
    const { projects, activities, calendarEvents, settings } = get()
    return JSON.stringify({ projects, activities, calendarEvents, settings }, null, 2)
  },

  importData: (json) => {
    try {
      const data = JSON.parse(json)
      if (!data.projects) return false
      // Import is local-only preview; push via bulk create is safer as a follow-up
      set({
        projects: data.projects,
        activities: data.activities ?? [],
        calendarEvents: data.calendarEvents ?? [],
        settings: {
          ...get().settings,
          ...data.settings,
          integrations: {
            ...defaultIntegrations,
            ...data.settings?.integrations,
          },
        },
      })
      return true
    } catch {
      return false
    }
  },

  resetToSeed: () => {
    // Clears local view; does not wipe Supabase. Use bulk delete for that.
    void get().refresh()
  },
}))
