# Agent On-Call Desk

Ask about your AI coding agents and get the screen that answers it. When you run several agents at once (Claude Code, Codex, pi), the questions are always the same: who is stuck waiting for me, where did this week's quota go, is anything about to hit a limit. A fixed dashboard buries the answer; a chat reply is a wall of text you cannot click. Here a model picks the right screen for each question with [OpenUI](https://www.openui.com/), and wires it to tool calls that fetch the numbers from your data.

Built for the [Burn The Chat](https://www.burnthechat.com/) OpenUI buildathon, Application track.

![Sessions waiting on you, with the detail of the selected one](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/waiting.jpg)

| Where did my quota go? | Is anything about to hit a limit? |
| --- | --- |
| ![Usage by model with filter chips](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/usage.jpg) | ![Quota meters, riskiest first](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/limits.jpg) |

## What it does

- **Which sessions are waiting on me?** A list of waiting sessions, longest wait first. Click one to see why it is waiting and its last events; **Snooze 30m** or **Mark handled** and the list updates in place.
- **Where did my quota go this week?** Token usage by model or by agent, with filter chips that regroup the chart without asking the model again.
- **Is anything about to hit a limit?** Quota windows sorted by risk, with a callout naming the tightest one and when it resets.
- Ask anything else in the box ("Which codex sessions are still running?", "Show me token usage for the pi agent only") and the model composes a screen from the same parts.

## How OpenUI is used

1. **A purpose-built component library** ([src/desk/library.tsx](src/desk/library.tsx)): `Desk`, `Row`, `StatTile`, `SessionList`, `SessionDetail`, `UsageBars`, `ChipGroup`, `QuotaMeters`, `Callout`, `ActionButton`, defined with `defineComponent` and Zod. `library.prompt()` turns them, plus the tool specs and two example programs, into the system prompt ([src/desk/prompt.ts](src/desk/prompt.ts)).
2. **The model writes the wiring, not the data.** It answers in OpenUI Lang with `Query("list_sessions", {status: "waiting"}, [])`, `Mutation("snooze_session", {id: $selected, minutes: 30})` and `$variables`. The OpenUI runtime calls the tools through the Renderer's `toolProvider` ([src/desk/tools.ts](src/desk/tools.ts)); clicks, chips and mutations run without another model call. Snooze and mark handled only run from a button click, so a model that writes them as a `Query` gets an error instead of changing a session.
3. **Streaming render.** The answer is drawn while it streams; buttons stay disabled until it finishes.
4. **Honest labels.** The top-right badges say where the screen came from: `LIVE · <model>` once text from a live model has arrived (before that it reads `CONNECTED · <model>`), `DETERMINISTIC_REPLAY` when a recorded answer is replayed, and `SEEDED_FIXTURE (synthetic)` because every session, quota and token count here is made up.
5. **Failures stay contained.** A line the library cannot draw is skipped with a small notice; a failing query shows "Couldn't load <tool>" with **Try again** while the rest of the screen stays usable; a failing button action (Snooze, Mark handled) shows a short notice; if the model does not answer, a banner offers a one-click switch to replay.

## Run it

Requires Node.js 22.22.2+, 24.15+ or 26+ (the versions Vite, Vitest and jsdom support).

```sh
npm install
npm run dev
```

Open the URL Vite prints. With no model configured the app starts in replay mode: the three preset questions play back recorded model answers (badge `DETERMINISTIC_REPLAY`), and everything you click still runs against the synthetic data. The recordings are real outputs of the demo model, picked from a few runs of `scripts/record-replays.mts` for completeness (for example, the usage answer that opens grouped by model with a total and filter chips); live answers vary from run to run.

### Live mode

Any OpenAI-compatible chat completions endpoint that streams server-sent events (`stream: true`, ending with `data: [DONE]`) works. Set the variables listed in `.env.example` in your shell and run the small server next to Vite:

```sh
export OPENAI_BASE_URL=https://api.openai.com/v1   # or any compatible endpoint
export OPENAI_API_KEY=sk-...                        # stays on the server, never sent to the browser
export OPENUI_MODEL=your-model-id                   # any chat model that streams
export OPENUI_MODEL_LABEL=...                       # optional: name shown in the badge
npm run server   # http://127.0.0.1:8790, proxied by Vite under /api
npm run dev
```

The server streams the completion back as server-sent events, asks the model for at most 2,000 output tokens (`max_tokens`), and ends with an explicit error if the model has not finished 30 seconds after the request was accepted (or finishes without any text). It only accepts JSON requests up to 64 KB and refuses any request whose `Origin` is not localhost, so a page on another website cannot spend your key through it; requests with no `Origin` (curl and other local tools) are allowed. The demo recordings and screenshots were made with `deepseek-v4.1-flash` behind a local OpenAI-compatible gateway (the badge shows that name through `OPENUI_MODEL_LABEL`); it answers in about a second.

To re-record the replay answers with your model: `OPENAI_BASE_URL=... OPENUI_MODEL=... npx tsx scripts/record-replays.mts`. It makes one model call per preset (billed to your key, without the server's 30-second limit) and overwrites `src/replays/<preset>.oui` when the new answer is non-empty and parses without errors; pass preset ids (`waiting`, `usage`, `limits`) to record only those.

### Tests

```sh
npm test          # Vitest: store properties, tool adapter, recorded screens, interactions, app shell
npm run typecheck
```

The data store is checked with property-based tests (usage totals add up for any range and filter, snooze and mark handled are idempotent, list filters never miss or add a session).

## Known limitations

- The check for typed numbers is a simple text check on `StatTile` values ([src/desk/guard.ts](src/desk/guard.ts)). It catches a value written as a number, as quoted digits, as quoted pieces joined with `+`, or as a name assigned a single literal, and shows "—" with a notice. A number the model builds some other way (for example by joining strings into a variable first) is not caught, and digits inside callout or label text are not checked.
- Model wording can disagree with the data around it (for example a tile saying "no window over 80%" next to a 92% window); the meters and numbers themselves come from the tools.
- The SSE reader expects LF or CRLF line endings, which OpenAI-compatible servers use; bare CR is not supported.

## Provenance

The idea and the data shapes (sessions, quota windows, usage) come from the author's earlier private project agent-deck, a read-only local dashboard for coding agents (first commit 2026-05-30, before the buildathon opened). That project did not use OpenUI. Every file in this repository was written during the buildathon window, starting 2026-12-11; see the git history. All data shown is synthetic.

AI coding assistance was used to build this project.

## License

[MIT](LICENSE)
