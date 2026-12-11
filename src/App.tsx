import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { readChatText } from './chat'
import { DeskAnswer } from './desk/answer'
import { presets, systemPrompt, type PresetId } from './desk/prompt'
import { recordings, replayChunks } from './desk/replay'
import { createDeskTools } from './desk/tools'
import './styles.css'

type Config = { live: boolean; model: string | null }
type Source = 'live' | 'replay'
type Answer = { id: number; question: string; text: string; streaming: boolean; source: Source; model: string | null }
type Failure = { message: string; question: string; presetId?: PresetId }

const REPLAY_ONLY_NOTICE = 'Replay mode only knows the three preset questions. Connect a model to ask anything else.'

async function* liveChunks(question: string, signal: AbortSignal) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: question },
      ],
    }),
    signal,
  })
  yield* readChatText(response)
}

export default function App({ replayDelayMs = 30 }: { replayDelayMs?: number }) {
  const [config, setConfig] = useState<Config | null>(null)
  const [forceReplay, setForceReplay] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  // One store per page load: mutations made from one answer stay visible in the next one.
  const tools = useMemo(() => createDeskTools(), [])
  const current = useRef<{ id: number; controller: AbortController } | null>(null)

  useEffect(() => {
    fetch('/api/config')
      .then((response) => (response.ok ? (response.json() as Promise<Config>) : { live: false, model: null }))
      .catch(() => ({ live: false, model: null }))
      .then(setConfig)
  }, [])

  const mode: Source = config?.live && !forceReplay ? 'live' : 'replay'

  async function ask(question: string, presetId: PresetId | undefined, source: Source = mode) {
    current.current?.controller.abort()
    const id = (current.current?.id ?? 0) + 1
    const controller = new AbortController()
    current.current = { id, controller }
    const isCurrent = () => current.current?.id === id
    setFailure(null)
    setNotice(null)

    if (source === 'replay' && !presetId) {
      setAnswer(null)
      setNotice(REPLAY_ONLY_NOTICE)
      return
    }

    const model = source === 'live' ? config?.model ?? null : null
    setAnswer({ id, question, text: '', streaming: true, source, model })
    try {
      const pieces =
        source === 'replay' ? replayChunks(recordings[presetId!], replayDelayMs, controller.signal) : liveChunks(question, controller.signal)
      for await (const piece of pieces) {
        if (!isCurrent()) return
        setAnswer((previous) => (previous?.id === id ? { ...previous, text: previous.text + piece } : previous))
      }
      if (isCurrent()) setAnswer((previous) => (previous?.id === id ? { ...previous, streaming: false } : previous))
    } catch (error) {
      if (!isCurrent()) return
      setAnswer(null)
      setFailure({ message: error instanceof Error ? error.message : 'Could not reach the model.', question, presetId })
    }
  }

  function askPreset(presetId: PresetId) {
    const preset = presets.find((item) => item.id === presetId)!
    setDraft(preset.question)
    void ask(preset.question, presetId)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const question = draft.trim()
    if (!question || !config) return
    const presetId = presets.find((item) => item.question.toLowerCase() === question.toLowerCase())?.id
    void ask(question, presetId)
  }

  function useReplay() {
    setForceReplay(true)
    if (failure) void ask(failure.question, failure.presetId, 'replay')
  }

  // LIVE only labels a screen a live call produced; with no such screen the badge just names the connected model.
  const liveScreen = answer?.source === 'live' && answer.text.length > 0
  const sourceLabel = answer && (answer.source !== 'live' || liveScreen)
    ? answer.source === 'live'
      ? `LIVE · ${answer.model ?? 'model'}`
      : 'DETERMINISTIC_REPLAY'
    : mode === 'live'
      ? `CONNECTED · ${config?.model ?? 'model'}`
      : 'DETERMINISTIC_REPLAY'

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>Agent On-Call Desk</h1>
            <p>Ask about your coding agents. Get the screen that answers it.</p>
          </div>
        </div>
        <div className="badges">
          <span className={`badge ${liveScreen ? 'badge-live' : 'badge-replay'}`} data-testid="source-badge">
            {sourceLabel}
          </span>
          <span className="badge badge-data">SEEDED_FIXTURE (synthetic)</span>
        </div>
      </header>

      <form className="composer" onSubmit={submit}>
        <input
          aria-label="Ask the desk"
          placeholder="Ask about your agents…"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="ask" disabled={!config || !draft.trim()}>
          Ask
        </button>
      </form>
      <nav className="presets" aria-label="Preset questions">
        {presets.map((preset) => (
          <button key={preset.id} type="button" className="preset" disabled={!config} onClick={() => askPreset(preset.id)}>
            {preset.question}
          </button>
        ))}
      </nav>

      {failure ? (
        <div className="banner" role="alert">
          <span>
            <strong>The live model did not answer.</strong> {failure.message}
          </span>
          <button type="button" onClick={useReplay}>
            Use replay
          </button>
        </div>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}

      <main className="answer" aria-live="polite">
        {answer ? (
          <>
            <p className="asked">
              {answer.question}
              {answer.streaming ? <span className="streaming"> · building screen…</span> : null}
            </p>
            {answer.streaming && !answer.text ? (
              <div className="skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            ) : null}
            <DeskAnswer key={answer.id} response={answer.text} tools={tools} isStreaming={answer.streaming} />
          </>
        ) : !failure && !notice ? (
          <p className="placeholder">Pick a question above. The model picks the screen; the numbers come from your agents.</p>
        ) : null}
      </main>
    </div>
  )
}
