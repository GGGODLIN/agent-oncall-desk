# Live model server

Start the local proxy and Vite in separate terminals. The following settings use the model selected by the live probe. The local gateway accepts localhost requests with an empty key.

```sh
OPENAI_BASE_URL=http://127.0.0.1:8000/v1 OPENAI_API_KEY= \
  OPENUI_MODEL=group/groq-qwen-3.8-27b npm run server
npm run dev
```

- `GET /api/config` reports `{live, model}`. If the upstream URL or model is unset, it returns `{live: false, model: null}`.
- `POST /api/chat` accepts JSON with a `messages` array and returns `text/event-stream`. `text` events carry JSON strings containing OpenUI Lang deltas, `done` carries JSON `null`, and `error` carries a JSON object with a displayable `error` string. Errors detected before streaming return a non-success status and a JSON error object.
- The proxy sets `max_tokens` to 2,000 and applies a 30-second deadline to the upstream request, including streaming. Keep `OPENAI_API_KEY` in the server environment.

Run `npx tsx scripts/probe-models.ts` to compare the candidates using the same prompt and proxy. Each JSON line includes text chunk arrival times, the time the first complete stat tile was parseable, and the final error count. Pass candidate IDs as arguments to override the list. Pass `--record` to replace the test fixture with the fastest passing result.
