import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, ArrowRight, Check, ChevronUp, MessageSquareQuote, NotebookPen, Rows3, Square } from 'lucide-react'
import type { Project } from '@/types'
import { Button } from '@/components/ui/Button'
import { DatePicker } from '@/components/ui/DatePicker'
import { Input, Textarea } from '@/components/ui/Input'
import {
  KICKOFF,
  isPromptVisible,
  kickoffProgress,
  kickoffValue,
  normalizeKickoff,
  skippedKickoff,
  visibleSteps,
  type KickoffPrompt,
  type KickoffRecord,
  type KickoffSayLine,
  type KickoffStep,
} from '@/lib/kickoffScript'
import { cn } from '@/lib/utils'
import { useStore } from '@/store/useStore'

const ease = [0.2, 0.8, 0.2, 1] as const

type KickoffView = 'focus' | 'full'
const VIEW_KEY = 'icc:kickoff-view'
const NOTES_KEY = 'icc:kickoff-notes-open'

function readPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const value = window.localStorage.getItem(key) as T | null
    return value && allowed.includes(value) ? value : fallback
  } catch {
    return fallback
  }
}

function writePref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* private mode */
  }
}

export function KickoffCall({
  project,
  stepId,
  onStep,
  onClose,
  onAnswer,
  onKickoff,
}: {
  project: Project
  stepId: string
  onStep: (stepId: string) => void
  onClose: () => void
  onAnswer: (promptId: string, value: string) => void
  onKickoff: (updater: (current: KickoffRecord) => KickoffRecord) => void
}) {
  const reduce = useReducedMotion()
  const saveCallNotes = useStore((s) => s.saveCallNotes)
  const record = normalizeKickoff(project.kickoff)
  const places = visibleSteps(record)
  const index = Math.max(0, places.findIndex((place) => place.step.id === stepId))
  const place = places[index]
  const progress = kickoffProgress(project)
  const skipped = skippedKickoff(record)
  const [showSkipped, setShowSkipped] = useState(false)
  const [view, setView] = useState<KickoffView>(() => readPref(VIEW_KEY, 'focus', ['focus', 'full'] as const))
  const stageRef = useRef<HTMLDivElement>(null)
  const sectionRefs = useRef(new Map<string, HTMLElement>())
  /** Step a programmatic smooth scroll is heading to. Scroll-spy stays quiet until it lands. */
  const scrollTarget = useRef<string | null>(null)
  const settleTimer = useRef<number | undefined>(undefined)
  const placeId = place?.step.id

  useEffect(() => {
    if (!place || place.step.id === stepId) return
    onStep(place.step.id)
  }, [place, stepId, onStep])

  const scrollToStep = useCallback(
    (id: string, behavior: ScrollBehavior) => {
      const stage = stageRef.current
      const section = sectionRefs.current.get(id)
      if (!stage || !section) return
      const top = section.offsetTop - 12
      scrollTarget.current = id
      window.clearTimeout(settleTimer.current)
      stage.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : behavior })
      // Fallback release in case `scrollend` never fires (already in place, or older browsers).
      settleTimer.current = window.setTimeout(() => {
        scrollTarget.current = null
      }, behavior === 'smooth' && !reduce ? 900 : 60)
    },
    [reduce]
  )

  const goTo = useCallback(
    (id: string) => {
      if (view === 'full') scrollToStep(id, 'smooth')
      onStep(id)
    },
    [onStep, scrollToStep, view]
  )

  // Keep the current step visible in the agenda rail as scroll-spy moves it.
  const railRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const rail = railRef.current
    const item = rail?.querySelector<HTMLElement>('.kickoff-step.is-current')
    if (!rail || !item) return
    const top = item.offsetTop
    if (top < rail.scrollTop || top + item.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTo({ top: Math.max(0, top - rail.clientHeight / 3), behavior: reduce ? 'auto' : 'smooth' })
    }
  }, [placeId, reduce])

  // Focus view: each step starts at the top of the stage.
  useLayoutEffect(() => {
    if (view !== 'focus') return
    stageRef.current?.scrollTo({ top: 0 })
  }, [placeId, view])

  // Full view: land on the current step when switching in.
  useLayoutEffect(() => {
    if (view !== 'full' || !placeId) return
    scrollToStep(placeId, 'auto')
    // Only on entering full view; later step changes come from clicks or scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  // Full view scroll-spy: the section nearest the top of the stage is the current step.
  useEffect(() => {
    if (view !== 'full') return
    const stage = stageRef.current
    if (!stage) return
    let frame = 0
    const spy = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (scrollTarget.current) return
        const line = stage.getBoundingClientRect().top + stage.clientHeight * 0.3
        let current: string | null = null
        for (const { step } of places) {
          const section = sectionRefs.current.get(step.id)
          if (!section) continue
          if (section.getBoundingClientRect().top <= line) current = step.id
          else break
        }
        const atEnd = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4
        if (atEnd && places.length) current = places[places.length - 1].step.id
        if (current && current !== placeId) onStep(current)
      })
    }
    const settle = () => {
      window.clearTimeout(settleTimer.current)
      scrollTarget.current = null
    }
    stage.addEventListener('scroll', spy, { passive: true })
    stage.addEventListener('scrollend', settle)
    return () => {
      cancelAnimationFrame(frame)
      stage.removeEventListener('scroll', spy)
      stage.removeEventListener('scrollend', settle)
    }
  }, [view, places, placeId, onStep])

  const changeView = (next: KickoffView) => {
    if (next === view) return
    setView(next)
    writePref(VIEW_KEY, next)
  }

  const toggleId = (key: 'hiddenChapters' | 'hiddenSteps' | 'hiddenPrompts', id: string) => {
    onKickoff((current) => {
      const has = current[key].includes(id)
      return {
        ...current,
        [key]: has ? current[key].filter((item) => item !== id) : [...current[key], id],
      }
    })
  }

  const renderStep = (step: KickoffStep) => (
    <>
      {step.say && step.say.length > 0 && <SayCard lines={step.say} />}
      {step.blocks.map((block, blockIndex) => (
        <div key={blockIndex} className={cn('kickoff-lead', block.cue && !block.read && 'is-cue')}>
          {block.read && <p className="kickoff-read">{block.read}</p>}
          {block.cue && <p className="kickoff-cue">{block.cue}</p>}
        </div>
      ))}
      {step.prompts.map((prompt) => (
        <PromptRow
          key={prompt.id}
          prompt={prompt}
          open={isPromptVisible(record, prompt)}
          showCue={!prompt.cueWhen || prompt.cueWhen.is.includes(record.answers[prompt.cueWhen.prompt] ?? '')}
          value={kickoffValue(project, prompt)}
          onAnswer={onAnswer}
          onSkip={() => toggleId('hiddenPrompts', prompt.id)}
        />
      ))}
    </>
  )

  return (
    <section className={cn('kickoff float-panel', view === 'full' && 'is-full')} aria-label="Kickoff call">
      <header className="kickoff-top">
        <button type="button" className="kickoff-back press" onClick={onClose}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Board
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm text-[var(--ink-3)]">
            {project.abbreviation ? `(${project.abbreviation}) ` : ''}
            {project.name}
          </p>
          <h1 className="kickoff-title">{place?.step.title ?? 'Kickoff'}</h1>
        </div>
        <div className="kickoff-top-end">
          <div className="seg kickoff-view" role="group" aria-label="Script layout">
            {(
              [
                { value: 'focus', label: 'Focus', icon: <Square className="h-3.5 w-3.5" /> },
                { value: 'full', label: 'Full', icon: <Rows3 className="h-3.5 w-3.5" /> },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                data-pill
                aria-pressed={view === option.value}
                title={option.value === 'focus' ? 'One step at a time' : 'Every step in one scroll'}
                onClick={() => changeView(option.value)}
              >
                {view === option.value && (
                  <motion.span
                    layoutId="kickoff-view-pill"
                    className="seg-pill"
                    transition={reduce ? { duration: 0 } : { duration: 0.28, ease }}
                  />
                )}
                <span className="seg-label kickoff-view-label">
                  {option.icon}
                  {option.label}
                </span>
              </button>
            ))}
          </div>
          <p className="kickoff-progress">
            <span>{progress.answered}</span>
            <span> of {progress.total}</span>
          </p>
        </div>
      </header>

      <div className="kickoff-body">
        <nav className="kickoff-rail" aria-label="Agenda" ref={railRef}>
          {KICKOFF.map((chapter) => {
            if (record.hiddenChapters.includes(chapter.id)) return null
            const multi = chapter.steps.length > 1
            return (
              <div key={chapter.id} className="kickoff-group">
                {multi && (
                  <div className="kickoff-chapter">
                    <span>{chapter.title}</span>
                    <button type="button" className="kickoff-skip" aria-label={`Skip ${chapter.title}`} onClick={() => toggleId('hiddenChapters', chapter.id)}>
                      Skip
                    </button>
                  </div>
                )}
                {chapter.steps.map((step) => {
                  if (record.hiddenSteps.includes(step.id)) return null
                  const current = step.id === place?.step.id
                  const prompts = step.prompts.filter((prompt) => isPromptVisible(record, prompt))
                  const done = prompts.length > 0 && prompts.every((prompt) => kickoffValue(project, prompt).trim())
                  return (
                    <div key={step.id} className={cn('kickoff-step', current && 'is-current', multi && 'is-nested')}>
                      {current && (
                        <motion.span
                          layoutId="kickoff-rail-pill"
                          className="kickoff-step-pill"
                          transition={reduce ? { duration: 0 } : { duration: 0.3, ease }}
                        />
                      )}
                      <button
                        type="button"
                        className="kickoff-step-go"
                        aria-current={current ? 'step' : undefined}
                        onClick={() => goTo(step.id)}
                      >
                        <span className={cn('kickoff-mark', done && 'is-done', current && 'is-now')} aria-hidden>
                          {done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                        </span>
                        <span>{multi ? step.title : chapter.title}</span>
                      </button>
                      <button
                        type="button"
                        className="kickoff-skip"
                        aria-label={`Skip ${multi ? step.title : chapter.title}`}
                        onClick={() =>
                          toggleId(chapter.steps.length === 1 ? 'hiddenChapters' : 'hiddenSteps', chapter.steps.length === 1 ? chapter.id : step.id)
                        }
                      >
                        Skip
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}

          {skipped.length > 0 && (
            <div className="kickoff-skipped">
              <button
                type="button"
                className="kickoff-skip"
                aria-expanded={showSkipped}
                onClick={() => setShowSkipped((open) => !open)}
              >
                Not asking · {skipped.length}
              </button>
              {showSkipped && (
                <ul className="kickoff-restore">
                  {skipped.map((item) => (
                    <li key={`${item.kind}-${item.id}`}>
                      <span>{item.label}</span>
                      <button
                        type="button"
                        className="kickoff-skip"
                        onClick={() =>
                          toggleId(
                            item.kind === 'chapter' ? 'hiddenChapters' : item.kind === 'step' ? 'hiddenSteps' : 'hiddenPrompts',
                            item.id
                          )
                        }
                      >
                        Ask again
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </nav>

        <div className="kickoff-stage" ref={stageRef}>
          {view === 'focus' ? (
            place && (
              // Only the sheet's content changes between steps: no exit, no blur, so the
              // panel, rail and footer stay put and the new step simply settles in.
              <motion.div
                key={place.step.id}
                initial={reduce ? false : { opacity: 0, transform: 'translateY(6px)' }}
                animate={{ opacity: 1, transform: 'none' }}
                transition={{ duration: 0.22, ease }}
                className="kickoff-sheet"
              >
                {renderStep(place.step)}
              </motion.div>
            )
          ) : (
            <div className="kickoff-scroll">
              {places.map(({ chapter, step }) => (
                <section
                  key={step.id}
                  ref={(node) => {
                    if (node) sectionRefs.current.set(step.id, node)
                    else sectionRefs.current.delete(step.id)
                  }}
                  className={cn('kickoff-section', step.id === placeId && 'is-current')}
                  aria-labelledby={`kickoff-h-${step.id}`}
                >
                  <header className="kickoff-section-head">
                    {chapter.steps.length > 1 && <span className="kickoff-section-chapter">{chapter.title}</span>}
                    <h2 id={`kickoff-h-${step.id}`} className="kickoff-section-title">
                      {step.title}
                    </h2>
                  </header>
                  <div className="kickoff-sheet">{renderStep(step)}</div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      <CallNotes
        value={project.notes.find((note) => note.isMeetingSummary)?.content ?? ''}
        onCommit={(notes) => saveCallNotes(project.id, notes)}
      />

      <footer className="kickoff-foot">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={index <= 0}
          onClick={() => places[index - 1] && goTo(places[index - 1].step.id)}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {places[index - 1]?.step.title ?? 'Previous'}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={index >= places.length - 1}
          onClick={() => places[index + 1] && goTo(places[index + 1].step.id)}
        >
          {places[index + 1]?.step.title ?? 'Next'}
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </footer>
    </section>
  )
}

function SayCard({ lines }: { lines: KickoffSayLine[] }) {
  return (
    <div className="kickoff-say">
      <p className="kickoff-say-label">
        <MessageSquareQuote className="h-3.5 w-3.5" />
        What you can say
      </p>
      <div className="kickoff-say-lines">
        {lines.map((line, lineIndex) => {
          const depth = line.depth ?? 0
          if (line.kind === 'aside') {
            return (
              <div key={lineIndex} className="kickoff-say-aside" data-depth={depth}>
                {line.title && <p className="kickoff-say-aside-title">{line.title}</p>}
                <p>{line.text}</p>
              </div>
            )
          }
          return (
            <p key={lineIndex} className={cn('kickoff-say-line', `is-${line.kind}`)} data-depth={depth}>
              {line.text}
            </p>
          )
        })}
      </div>
    </div>
  )
}

function CallNotes({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(() => readPref(NOTES_KEY, 'closed', ['open', 'closed'] as const) === 'open')
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  useEffect(() => {
    if (!focused) setDraft(value)
  }, [focused, value])

  useEffect(() => {
    if (draft === value) return
    const timer = window.setTimeout(() => commitRef.current(draft), 500)
    return () => window.clearTimeout(timer)
  }, [draft, value])

  const toggle = () => {
    setOpen((was) => {
      const next = !was
      writePref(NOTES_KEY, next ? 'open' : 'closed')
      if (next) window.setTimeout(() => areaRef.current?.focus({ preventScroll: true }), reduce ? 0 : 160)
      return next
    })
  }

  const trimmed = draft.trim()
  const preview = trimmed.split('\n').filter(Boolean).pop() ?? ''

  return (
    <div className={cn('kickoff-notes', open && 'is-open')}>
      <button type="button" className="kickoff-notes-bar" aria-expanded={open} aria-controls="kickoff-call-notes" onClick={toggle}>
        <NotebookPen className="h-3.5 w-3.5 flex-none" />
        <span className="kickoff-notes-title">Call notes</span>
        {!open && preview && <span className="kickoff-notes-preview">{preview}</span>}
        {!open && !preview && <span className="kickoff-notes-preview">Anything extra said during the call</span>}
        <ChevronUp className="kickoff-notes-chev h-3.5 w-3.5 flex-none" />
      </button>
      <div className="kickoff-notes-drawer" id="kickoff-call-notes">
        <div>
          <textarea
            ref={areaRef}
            className="kickoff-notes-area"
            aria-label="Call notes"
            placeholder="Side notes, names, follow-ups, anything said that doesn't fit a question"
            value={draft}
            tabIndex={open ? 0 : -1}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false)
              if (draft !== value) commitRef.current(draft)
            }}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
      </div>
    </div>
  )
}

function PromptRow({
  prompt,
  open,
  showCue,
  value,
  onAnswer,
  onSkip,
}: {
  prompt: KickoffPrompt
  open: boolean
  showCue: boolean
  value: string
  onAnswer: (promptId: string, value: string) => void
  onSkip: () => void
}) {
  return (
    <div className={cn('kickoff-follow', open && 'is-open')}>
      <div>
        <div className="kickoff-row">
          <div className="kickoff-speak">
            {prompt.read && <p className="kickoff-read">{prompt.read}</p>}
            {prompt.cue && showCue && <p className="kickoff-cue">{prompt.cue}</p>}
          </div>
          <div className="kickoff-field">
            <div className="kickoff-field-head">
              <label className="kickoff-label" htmlFor={prompt.kind === 'choice' ? undefined : prompt.id}>
                {prompt.label}
              </label>
              <button type="button" className="kickoff-skip" aria-label={`Skip ${prompt.label}`} onClick={onSkip}>
                Skip
              </button>
            </div>
            <AnswerControl prompt={prompt} value={value} onAnswer={onAnswer} />
            {prompt.sync && (
              <p className="kickoff-sync">Saves to the project</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function AnswerControl({
  prompt,
  value,
  onAnswer,
}: {
  prompt: KickoffPrompt
  value: string
  onAnswer: (promptId: string, value: string) => void
}) {
  const commit = useCallback((next: string) => onAnswer(prompt.id, next), [onAnswer, prompt.id])

  if (prompt.kind === 'choice') {
    return (
      <div role="radiogroup" aria-label={prompt.label} className="kickoff-choices">
        {prompt.choices?.map((choice) => {
          const on = value === choice.value
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={on}
              className={cn('kickoff-choice press', on && 'is-on')}
              onClick={() => onAnswer(prompt.id, on ? '' : choice.value)}
            >
              {choice.label}
            </button>
          )
        })}
      </div>
    )
  }

  if (prompt.kind === 'date') {
    return (
      <DatePicker
        id={prompt.id}
        aria-label={prompt.label}
        value={value}
        onChange={(event) => commit(event.target.value)}
      />
    )
  }

  return (
    <DraftField
      id={prompt.id}
      long={prompt.kind === 'long'}
      label={prompt.label}
      placeholder={prompt.placeholder}
      value={value}
      onCommit={commit}
    />
  )
}

function DraftField({
  id,
  long,
  label,
  placeholder,
  value,
  onCommit,
}: {
  id: string
  long: boolean
  label: string
  placeholder?: string
  value: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(value)
  }, [focused, value])

  useEffect(() => {
    if (draft === value) return
    const timer = window.setTimeout(() => onCommit(draft), 400)
    return () => window.clearTimeout(timer)
  }, [draft, value, onCommit])

  const commitNow = () => {
    if (draft !== value) onCommit(draft)
  }

  if (long) {
    return (
      <Textarea
        id={id}
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        className="min-h-[96px] bg-[var(--surface)]"
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          commitNow()
        }}
        onChange={(event) => setDraft(event.target.value)}
      />
    )
  }

  return (
    <Input
      id={id}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      className="bg-[var(--surface)]"
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        commitNow()
      }}
      onChange={(event) => setDraft(event.target.value)}
    />
  )
}
