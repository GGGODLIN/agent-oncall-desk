import { useMemo, useState } from 'react'
import { Renderer, useRendererQuery, type OpenUIError } from '@openuidev/react-lang'
import { hideTypedNumbers } from './guard'
import { deskLibrary } from './library'
import type { DeskToolProvider } from './tools'

function QueryProblem() {
  const { errors } = useRendererQuery()
  const tools = [...new Set(errors.map((error) => error.toolName).filter(Boolean))]
  return (
    <div className="query-problem" role="alert">
      <span>
        Couldn’t load {tools.length ? tools.join(', ') : 'part of this screen'}. {errors[0]?.message ?? ''}
      </span>
      <Renderer.Retry className="retry">Try again</Renderer.Retry>
    </div>
  )
}

// Query failures have their own retry strip; everything else the model wrote but the library could not draw.
const isDrawingIssue = (error: OpenUIError) => error.source !== 'query' && error.source !== 'mutation' && error.severity !== 'warning'
const isActionFailure = (error: OpenUIError) => error.source === 'mutation'

export function DeskAnswer({ response, isStreaming, tools }: { response: string; isStreaming: boolean; tools: DeskToolProvider }) {
  const [issues, setIssues] = useState<OpenUIError[]>([])
  const drawingIssues = issues.filter(isDrawingIssue)
  const actionFailures = issues.filter(isActionFailure)
  const guarded = useMemo(() => hideTypedNumbers(response), [response])
  return (
    <Renderer.Root response={guarded.text} library={deskLibrary} toolProvider={tools} isStreaming={isStreaming} onError={setIssues}>
      <Renderer.QueryError>
        <QueryProblem />
      </Renderer.QueryError>
      <Renderer.DefaultContent />
      {actionFailures.length > 0 ? (
        <div className="query-problem" role="alert">
          <span>
            Couldn’t {[...new Set(actionFailures.map((error) => error.toolName ?? 'run that action'))].join(', ')}. {actionFailures[0]?.message ?? ''}
          </span>
        </div>
      ) : null}
      {!isStreaming && guarded.hidden.length > 0 ? (
        <p className="draw-notice" role="status">
          A number the model typed in was hidden ({guarded.hidden.length} {guarded.hidden.length === 1 ? 'tile' : 'tiles'}); numbers on this desk should come from the tools.
        </p>
      ) : null}
      {!isStreaming && drawingIssues.length > 0 ? (
        <p className="draw-notice" role="status">
          Part of this answer could not be drawn ({drawingIssues.length} {drawingIssues.length === 1 ? 'line' : 'lines'} skipped).
        </p>
      ) : null}
    </Renderer.Root>
  )
}
