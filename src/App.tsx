import { useState } from 'react'
import { Renderer } from '@openuidev/react-lang'
import { readChatText } from './chat'
import { fixedQuestion, library, messages } from './library'

export default function App() {
  const [response, setResponse] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [error, setError] = useState('')

  async function ask() {
    setResponse('')
    setError('')
    setIsStreaming(true)
    try {
      const reply = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages }),
      })
      for await (const chunk of readChatText(reply)) {
        setResponse((previous) => previous + chunk)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not reach the model.')
    } finally {
      setIsStreaming(false)
    }
  }

  return (
    <main>
      <h1>Agent On-Call Desk</h1>
      <button type="button" onClick={ask} disabled={isStreaming}>{fixedQuestion}</button>
      {isStreaming && <p role="status">Waiting for model response…</p>}
      {error && <p role="alert">{error}</p>}
      {response && <Renderer response={response} library={library} isStreaming={isStreaming} />}
    </main>
  )
}
