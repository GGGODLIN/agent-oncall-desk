import { serve } from '@hono/node-server'
import { createApp } from './app'

serve({ fetch: createApp().fetch, hostname: '127.0.0.1', port: 8790 }, () => {
  console.log('Chat server listening on http://127.0.0.1:8790')
})
