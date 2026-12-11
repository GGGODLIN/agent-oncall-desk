import { useState } from 'react'
import { Renderer, useRendererQuery, type OpenUIError } from '@openuidev/react-lang'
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

export function DeskAnswer({ response, isStreaming, tools }: { response: string; isStreaming: boolean; tools: DeskToolProvider }) {
  const [issues, setIssues] = useState<OpenUIError[]>([])
  const drawingIssues = issues.filter(isDrawingIssue)
  return (
    <Renderer.Root response={response} library={deskLibrary} toolProvider={tools} isStreaming={isStreaming} onError={setIssues}>
      <Renderer.QueryError>
        <QueryProblem />
      </Renderer.QueryError>
      <Renderer.DefaultContent />
      {!isStreaming && drawingIssues.length > 0 ? (
        <p className="draw-notice" role="status">
          Part of this answer could not be drawn ({drawingIssues.length} {drawingIssues.length === 1 ? 'line' : 'lines'} skipped).
        </p>
      ) : null}
    </Renderer.Root>
  )
}
