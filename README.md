# AI Coding Usage

AI Coding Usage is an Electron desktop app that parses the local session logs written by Claude Code (`~/.claude/projects`) and the Codex CLI (`~/.codex/sessions`) and reports token use, estimated cost, working time and code output by project, session, model, day and hour. It reads the logs in place and makes no network requests of its own.

## What it measures

Every view can be filtered to All, Claude or Codex sessions, and scoped to this machine or to all machines.

| View | Contents |
|---|---|
| Overview | KPI tiers for volume, efficiency and week-over-week trend; a daily chart of cost, lines added, sessions or prompts with a 7-day moving average; hot spots (most expensive day and session, highest cost-per-prompt session, worst cache-ROI session, highest cost-per-prompt project, longest session); top projects and models |
| Economics | Cost split by token class; 7-day trends for cache ROI (with the 1x break-even line), cost per prompt, $/line, effective rate (against the cost-weighted list input rate) and output share of cost; cost by model; wasted cache writes over the last 30 days |
| Activity | Spend by local hour of day and by weekday |
| Projects, Sessions, Models | Sortable tables; hovering a session's cost shows its split by token class with a one-line diagnosis; the models table shows each model's list rate |
| Habits | A written assessment of the metrics, produced by the local `claude` or `codex` CLI |

Metrics, as computed in `src/shared/derive.ts`:

- **Fresh tokens**: new input plus generated output, `input + output`.
- **Fresh-work share**: the fresh share of all tokens, `(input + output) / (input + output + cache_write + cache_read)`.
- **Cache hit rate**: the share of input served from the prompt cache, `cache_read / (input + cache_write + cache_read)`.
- **Cache ROI**: how many times each cached token was read back, `cache_read / cache_write`; below 1x the cache writes did not recover their premium.
- **Cost density**: cost per 1,000 generated tokens after all input and cache cost, `cost / output_tokens * 1000`.
- **Cost per prompt**: cost per human turn, `cost / user_prompts`.
- **Output share of cost**: `cost_output / cost`.
- **Effective rate**: the blended price per million tokens across all four token classes, `cost / all_tokens * 1,000,000`.
- **$/line**: `cost / lines_added`.
- **Wasted cache writes**: over sessions active in the last 30 days with cache ROI below 1, the sum of `cache_write_cost * (1 - cache_roi)`.
- **Top project share**: the largest project's share of total cost.
- **Active time**: the sum of gaps of 5 minutes or less between consecutive events in a session. Wall-clock time is last event minus first.
- **Week over week**: the last 7 calendar days against the 7 before, as a fractional change, with days without activity counted as zero.

Two spend-concentration measures are computed for the Habits assessment and not charted: a Herfindahl index over project cost shares (`sum(share^2)`, 1 = a single project) and a Gini coefficient over daily cost (0 = even, 1 = all on one day).

Metric labels and table headers carry hover tips, and many carry an (i) card stating how the figure is built and where it misleads, for example that line counts are not a diff and that wall-clock time includes idle gaps. The Descriptions toggle (Normal, Advanced, None) shows those explanations inline under the daily chart and the long-horizon Economics cards, or hides them there.

## How it works

**Reading the logs.** The main process walks `~/.claude/projects/**/*.jsonl` and `~/.codex/sessions/**/*.jsonl` (roots overridable with `CLAUDE_HOME` and `CODEX_HOME`) and streams each file line by line. Both formats reduce to the same events (prompt, token sample, file edit, raw user record), and each event is applied to three aggregations at once (all, Claude, Codex), so switching the source filter never re-parses.

- Claude: the project is the `cwd` found in the first 64 KB of the file, falling back to the decoded folder name. A prompt is a `type: "user"` record that is not meta, not a sidechain (subagent) record and carries no `tool_result`; the unfiltered count is kept alongside it. Assistant messages are de-duplicated by `message.id` within a file. Lines come from `Edit`, `MultiEdit` and `Write` tool inputs.
- Codex: `token_count` events carry cumulative totals and repeat between turns, so each sample is the increase in `total_token_usage` since the previous one. Cached input is subtracted from input and priced as cache reads, reasoning tokens are priced as output, and cache writes are zero. Lines come from completed `apply_patch` calls.

**Pricing.** `src/main/pricing.ts` holds USD-per-million rates for input, output, cache write and cache read, matched to the model name by substring, most specific first. Claude cache writes are priced at the 5-minute cache tier. A `gpt-` model with no specific entry takes a flagship GPT rate; any other unmatched model falls back to Sonnet-tier rates and is logged once. Each message's cost is split by token class at parse time, so totals stay correct for projects that mix models. All figures are API list-price equivalents, not amounts billed: subscription plans charge differently, and Codex models without a published per-token price are priced at a reference GPT rate.

**Process split.** The main process owns file access, pricing, git and the CLI subprocesses. The renderer (React, Zustand, Recharts) receives one report over IPC through a typed preload bridge, with context isolation on, Node integration off and a restrictive content security policy. Ratios come from the pure functions in `src/shared/derive.ts`, which the main process also uses to build the Habits summary.

**Habits.** The Habits view builds a summary of totals, derived ratios, week-over-week deltas, the top 8 projects and sessions, the model mix and the last 30 days, and passes it on stdin to `claude --print` with a fixed system prompt and `--json-schema`, or to `codex exec` with a read-only sandbox and `--output-schema`. Each CLI runs from a fresh temp directory, so instruction files in the launch directory are not loaded, and uses its own login. The prompt asks for 5 to 8 findings, each with a category, a severity (good, watch, concerning) and the metric values behind it; output that is not valid JSON is shown raw. The summary includes project paths and goes to whichever model provider the chosen CLI uses. Results are kept per source and provider until the app closes.

**Logs.** The app writes JSON lines to `logs/app.log` under Electron's user-data folder, and a startup trace to `ai-coding-usage-boot.log` in the system temp folder.

## Run it

Requirements: Node.js and npm; Claude Code or Codex session logs on the machine; git on PATH for All machines; a logged-in `claude` or `codex` CLI on PATH for Habits.

```sh
npm install
npm run dev         # development, with hot reload
npm run start       # electron-vite preview of the production build
npm run typecheck   # tsc over main/preload and renderer
npm run build       # compile to out/
npm run pack:win    # unpacked Windows x64 app in dist/win-unpacked
npm run dist:win    # Windows x64 NSIS installer in dist/
```

On Windows, `run.bat` installs and builds on first launch, then starts `dist\win-unpacked\AI Coding Usage.exe`. The npm scripts start Electron through `scripts/launch.mjs`, which removes `ELECTRON_RUN_AS_NODE` from the environment; a shell that leaves it set makes Electron run as plain Node. `node scripts/smoke-active.mjs` recomputes prompt counts and active time directly from `~/.claude/projects`, independent of the app's parser, and prints them.

## All machines

The scope toggle switches between **This machine**, parsed live from the local logs, and **All machines**, the merged total of every machine's snapshot. Snapshots live in a separate git checkout that you own, named by the environment variable `CLAUDE_USAGE_SNAPSHOT_REPO` (an absolute path). Keep that repository private: each snapshot is a machine's full report, including project paths, session times and estimated spend.

```
export CLAUDE_USAGE_SNAPSHOT_REPO="$HOME/code/usage-snapshots"      # bash
$env:CLAUDE_USAGE_SNAPSHOT_REPO = "$HOME\code\usage-snapshots"      # PowerShell
```

**Snapshot & Push** runs `git pull --rebase origin <branch>` in that checkout, re-parses the local logs, writes one JSON file named after the machine's sanitized hostname, commits it only if it changed, and pushes to `origin` on the current branch. Git needs push access to that remote. Launching the app with `--push-snapshot` does the same without opening a window and prints one JSON result line, for scheduled runs.

All machines reads every snapshot file in the checkout and merges them: token and cost totals add, projects and models merge by name, days active counts unique calendar days, and sessions are listed together. Snapshots written with a newer schema version are skipped.

When `CLAUDE_USAGE_SNAPSHOT_REPO` is unset or does not point at a git checkout, the All machines view shows how to set it, and Snapshot & Push reports the missing repository without writing anything.

## Status and limits

- Windows x64 is the only packaging target, and project paths are normalized to Windows form (backslashes, upper-case drive letter) on every platform.
- Costs are estimates from hand-maintained price tables. `src/shared/pricing-list.ts` repeats the Claude rates from `src/main/pricing.ts` for the Models rate column and the effective-rate reference line, and has no OpenAI entries.
- Claude line counts are the line totals of the replaced and replacement text, not a diff: a one-line change inside a 50-line block counts as 50 added and 50 removed, `Write` counts only additions, and failed edits are included. Codex counts are patch lines, so the two sources are not comparable.
- Codex does not meter cache writes, so Cache ROI reads 0x on Codex-only data.
- Daily buckets use the UTC date of each event; hour of day and weekday use local time.
- The 7-day comparison windows end on the last day with activity, not on today.
- Claude message de-duplication works within a single file.
- Every Refresh re-reads every log file; there is no incremental cache.
- Habits always assesses this machine's logs, including when the scope is All machines.
- The All machines merge does not de-duplicate a session that appears in two snapshots, and a merged project's or day's top model is a best-effort pick.
