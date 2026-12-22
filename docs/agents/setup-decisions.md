# Agent setup decisions

Context for future sessions. Written 2026-10-13 when the plan-ID pipeline was replaced by foreman + lanes. Update this file when a decision changes; don't duplicate it elsewhere.

## Environment

- Solo developer, Next.js 15 marketplace (~115k lines), macOS.
- Agents: Claude Code (lane default) and GitHub Copilot CLI (`copilot --no-remote`). Local only. No `--cloud`, `/handoff` or `/delegate`.
- Terminal: Rex + zsh. Rex panes are the only agent surface.
- Goal: parallel work with strict TDD and ~100k tokens of context per session.

## Decisions

1. **Foreman + crew.** The foreman picks issues, proposes 2-3 lanes, waits for approval, reports status, triggers reviews and cleans up. It never writes code. Crew: 1 issue = 1 worktree = 1 agent = 1 PR. See `docs/agents/foreman.md`, `docs/agents/lane.md`.
2. **Parallelism from separate issues**, never from splitting one feature across agents. Parallel subagents exist for review only (security/authz, tests vs criteria, Next.js server/client and caching, code reuse). Findings are merged, deduplicated, ranked blocking / should-fix / nit. See `docs/agents/review.md`.
3. **TDD per lane**: failing tests from acceptance criteria in a separate first commit, then implement, refactor, verify (`type-check`, `lint`, `vitest run`, `build`).
4. **Issues**: labels `P0`-`P3`, `ready`, `area:*`, plus the existing `type:*`. Only `ready` issues with acceptance criteria get a lane. Parallel lanes never share an `area:*`. Large issues are split into sub-issues first.
5. **Git rules**: work only inside your worktree; stage by explicit path; never commit `.env*`; push only your branch; never merge, push to `main`, or rebase unless asked. The owner merges, one PR at a time.
6. **Shared rules live in `AGENTS.md`** (under 16 KiB, most important first). Tool files (`.github/copilot-instructions.md`) only point to it.
7. **Prove one lane end to end** before running lanes in parallel.
8. **PR loop**: open a draft at first push with `Closes #N`, fix CI, answer reviews, stop after 3 failed fix attempts. See `docs/agents/pr-loop.md`.
9. **Foreman status** comes from the lane's `.lane-signal` (delivered to the foreman's Rex pane by the Stop hook), issue comments and `lane_status`.
10. **Worktree per lane** in `.worktrees/<issue>-<slug>/`, `.env.lane` contains `PORT`, `PLAYWRIGHT_BASE_URL`, `ISSUE` and the Rex coordinates (`REX_SESSION_ID`, `FOREMAN_BLOCK`, `LANE_BLOCK`), `node_modules` cloned with `cp -c`, `PORT=3000 + issue % 1000`. Tests and dev server run inside the worktree.
11. **Cleanup**: `lane_done <issue>` after merge closes the lane's Rex pane and removes the checkout and local branch. GitHub auto-deletes merged branches.
12. **Merge order**: branches must be up to date (ruleset enforces it). After each merge only the next PR in line is updated, via `gh pr update-branch`. Lanes never rebase.
13. **Resume** a lane from the main checkout (`lane <issue>` closes the old Rex pane and opens a new one in the existing worktree); never run `lane` inside `.worktrees/`.
14. **One learning file per issue.** Each lane adds `docs/ai/learnings/<issue>.md` in its PR and includes the one-sentence learning in the PR body and final issue comment. A shared `LEARNINGS.md` append would conflict on `gh pr update-branch` (#612); per-issue files mean no conflicts on update-branch, no bypass push, and no foreman writes.
15. **Auto-dispatch is off.** `scripts/agent-dispatch.sh` and `agent-monitor.sh` were removed; the foreman proposes and the owner approves.
16. **Rex is the only agent surface.** VS Code remains an editor for hand-edits, not an agent surface. The foreman runs in the main checkout; `lane start` opens each lane in a new Rex pane split from the foreman's. Lanes accept a per-invocation model, and Copilot also accepts a reasoning-effort value. *(Superseded 2026-12-21 by decision 20: lanes are Claude Code only.)*
17. **Permissions are scoped where possible.** Copilot lanes auto-approve only the required write, npm/npx, git, and selected GitHub issue/PR tools, with explicit denies for merge, rebase, `.env.local` writes, and PR merge. The CLI cannot deny force-push at subcommand granularity, so preventing it remains an `AGENTS.md` rule, not a permission mechanism. Never use `--allow-all-paths`, `--allow-all`, or `--yolo`: they remove path checks or grant permissions beyond the lane's needs. *(Superseded 2026-12-21 by decision 21: Copilot lanes no longer exist.)*
18. **Folder trust was checked against current CLI help.** Copilot has no per-launch trust flag; `trustedFolders` can grant a specific path persistently in settings, while `COPILOT_ALLOW_ALL=true` also suppresses the prompt but auto-approves every tool and is not used. No trust setting is changed automatically for a new worktree.
19. **Lane environment files.** `.env.lane` holds only ports, the issue number and Rex coordinates. Lane creation copies `.env.local` from the main checkout so the dev server boots; real secrets live in GitHub secrets, not in `.env.local`.
20. **2026-12-21: Copilot is an advisor, not a lane agent** (uflow #1215). A Copilot session worked on two issues outside the workflow: unlabelled comments, empty worktrees, no pane, no signal. Now `scripts/advisor start <issue> <job>` is the one way to run Copilot: foreman only, after an explicit PO yes, one at a time, scratch folder outside the repo, one labelled comment on the issue. Lanes refuse `copilot` and `opencode`. The handoff comes from the pane wrapper, not from the Stop hook, so lane signals are unchanged. See `docs/agents/advisor.md`.
21. **2026-12-21: the advisor gets no git, no gh and no credentials** (uflow #1215 review). Copilot matches command stems only, so allowed `git grep`, `git diff` and `gh issue comment` accepted flags that ran commands, wrote files and leaked `.env*`. The advisor reads a repo snapshot and an issue file the script prepares, runs under `env -i` with `HOME` and a fresh `COPILOT_HOME` inside the scratch folder and a `--available-tools` allowlist (view, rg, glob, web_fetch, create, apply_patch; no shell), and the script checks the final text for secrets, fences the note in a code block and posts it. Still never use a blanket-permission flag.
22. **2026-12-22: the advisor is headless and driven by the foreman** (uflow #1222). No pane: `scripts/advisor start` runs `copilot -p`, `ask` resumes the same session, `finish` posts the note after the PO has seen it. The PO talks only to the foreman. `copilot login` into an isolated home does not save a token, so the PAT (Copilot Requests only, company GHE host) lives in the macOS login keychain and goes to Copilot per run through the environment (`scripts/advisor token`). `web_fetch` allows all URLs by PO decision, with loopback and metadata hosts denied best-effort. See `docs/agents/advisor.md`.

## Repo facts the decisions rest on (verified 2026-10-13)

- Tests: Vitest (`node` env, forks pool, ~340 files, Supabase mocked in `src/__tests__/setup.ts`), Playwright smoke (8 specs, needs local Supabase, CI only), React Testing Library. No coverage threshold. 19 skipped tests.
- CI (`.github/workflows/ci.yml`, ~5 min): `Supply Chain IOC Scan` -> `Lint & Type Check`, `Run Tests`, `Build Verification`, `Security Audit`, `DB Tests`, `Playwright smoke suite`, then `CI Summary`, which passes only when every job above passed. `deploy-uat.yml` deploys on push to `main`; production deploy is manual.
- Package manager: npm, Node >= 22.12, `node_modules` ~840 MB (APFS clone is seconds, `npm ci` is minutes). `prepare: husky`, pre-commit runs eslint --fix and prettier on staged files only.
- Database: unit tests need none. Dev server needs `NEXT_PUBLIC_SUPABASE_URL` at boot and currently points at the shared remote project (issue #607 proposes local/UAT/prod tiers). Local Supabase (`supabase/config.toml`, `project_id = "uflow"`, ports 54321/54322) can run once per machine, so e2e is CI-only for lanes. Per-lane DB, when needed: copy `supabase/config.toml` with `project_id = uflow-<issue>` and offset ports, write the URL into the lane's `.env.local`. The hook for that is a commented line in `.env.lane`.
- Ports: Next dev honours `PORT`. Playwright honours `PLAYWRIGHT_BASE_URL` (must be `http://127.0.0.1:<port>` or `http://localhost:<port>`, anything else is refused). `webServer` defaults to 3000 and never reuses a running server unless `E2E_REUSE_SERVER=1` is set; otherwise a busy port fails loudly.
- `.worktrees/` is excluded from git, tsc, eslint, prettier and docker.

## GitHub settings (owner maintains)

- Ruleset "CI gates for main": blocks deletion and force-push; required checks `Lint & Type Check`, `Run Tests`, `Build Verification`, `Playwright smoke suite`; strict up-to-date policy on.
- "Automatically delete head branches": on.
- Default merge method: squash.
- Ruleset "rule1" (no target branches) deleted.

## Removed in this refactor

- `.github/agents/` (15 role profiles), `.github/prompts/`, five `.github/skills/` (document-lifecycle, memory-contract, release-procedures, cross-repo-contract, code-review-standards).
- The old orchestrator skill, its worker profiles and the foreman config (#981, #980).
- `.cursor/` and `.opencode/` (tools not in use).
- `docs/ai/parallel-sessions.md`, `agent-output/.next-id`, `START_HERE.md`, `docs/expert-roles.md`, `docs/guides/VSCODE_AGENTS_SETUP.md`.
- `scripts/agent-dispatch.sh`, `scripts/agent-monitor.sh` and `tests/scripts/agent-*.test.ts`.

Historical pipeline output stays under `agent-output/_archive/`.

## Notes kept from the old AGENTS.md

Context budget: sessions target 100k tokens by clearing at phase boundaries, not by compaction. Subagents are not capped; they're scoped by brief.

`gh` quirks seen on 2.67.0: `gh issue view --comments` and `gh pr edit` fail on a deprecated GraphQL field. Use `gh issue view N --json title,body,labels,comments` and `gh api -X PATCH repos/{owner}/{repo}/pulls/N`.
