# Burn The Chat submission — Agent On-Call Desk

## Form fields

- **Name:** Agent On-Call Desk
- **One-line description:** Ask about your coding agents (who is waiting on you, where this week's quota went, what is about to hit a limit) and get the clickable screen that answers it, built live with OpenUI.
- **Track:** Application
- **Repo:** https://github.com/GGGODLIN/agent-oncall-desk
- **Demo video:** https://youtu.be/B_oc5JF0tUs
- **Post:** https://x.com/GGGODLIN/status/2131303461287498225 (posted with the site's prefilled text and project link)
- **Submitted:** 2026-12-11 on burnthechat.com as Philip Lin; status "on the leaderboard, not verified yet" (posts are checked by hand)

## What it is

When you run several coding agents at once (Claude Code, Codex, pi), the questions are always the same: who is stuck waiting for me, where did this week's quota go, is anything about to hit a limit. A fixed dashboard buries the answer under panels you did not ask for; a chat reply is a wall of text you cannot click.

Agent On-Call Desk answers each question with the screen it needs. "Who is waiting on me?" gets a waiting list you can open and act on. "Where did my quota go?" gets usage bars with chips that regroup by model or agent. "Is anything about to hit a limit?" gets quota meters, riskiest first. Anything else you type gets a screen composed from the same parts.

## Who it's for

Developers who keep several AI coding agents running and need a fast "on-call" view: answer the agent that is blocked, snooze the one that can wait, and see which quota window will run out first.

## How OpenUI does the work

- A library of 10 components (desk, row, stat tile, session list, session detail, usage bars, filter chips, quota meters, callout, action button) generates the model's system prompt with `library.prompt()`.
- The model answers in OpenUI Lang. It is asked to write the wiring, not the data: `Query("list_sessions", {status: "waiting"}, [])`, `Mutation("snooze_session", {id: $selected, minutes: 30})`, `$groupBy` variables and `@First`/`@Count` built-ins.
- The `Renderer` streams the screen as it arrives and calls the tools through its `toolProvider`. Clicking a row, switching a chip or pressing Snooze runs a Query or Mutation without another model call.
- Numbers are meant to come from the tools: the prompt and tool specs steer the model to `Query` results, a simple check shows "—" when a stat tile's value is written straight in as a number or quoted digits, and Snooze / Mark handled only run from a button click.
- Honest labels: `LIVE · <model>` once text from a live model has arrived, `DETERMINISTIC_REPLAY` when a recorded answer is replayed (the app runs with no key), and `SEEDED_FIXTURE (synthetic)` because every session and quota number is made up.

## Screenshots

![Sessions waiting on you, with the detail panel open](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/waiting.jpg)
The waiting list, with one session opened in place and its Snooze / Mark handled actions.

![Usage by model with filter chips](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/usage.jpg)
Where the week's tokens went; the chips regroup the bars without asking the model again.

![Quota meters, riskiest first](https://raw.githubusercontent.com/GGGODLIN/agent-oncall-desk/main/docs/limits.jpg)
Quota windows sorted riskiest first, with the tightest one called out.

## Built during the contest

All code was written during the contest window (first commit 2026-12-11). Data shapes and the idea come from the author's earlier private project; that boundary is stated in the README.

## X post draft (posted from the author's account, under 280 characters)

> Agent On-Call Desk for #BurnTheChat: ask "who's waiting on me?" and @openuidev streams the screen that answers it. Clicks and filters run Query/Mutation tools, never another model call.
> https://github.com/GGGODLIN/agent-oncall-desk
> https://youtu.be/B_oc5JF0tUs
