# AGENTS.md — rules for every AI agent in this repo

Project, architecture and stack: see `alzheimer_s_cognitive_memory_engine_implementation_plan.md`.
Stack/run/test commands are decided there; once settled, fill in the **Project commands** section below.

## Project commands
Planned; ticket #1 creates them. Update this section if the scaffold differs. Backend uses a Python 3.11 venv in `backend/.venv` (the machine default `python` is 3.14; don't use it).
- Run: `cd backend && .venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
- ASR model (one-time download, then fully offline): `cd backend && .venv/Scripts/python -m app.asr download`. Choose the model with `CME_ASR_MODEL` (default `parakeet-tdt-0.6b-v2`); see README "Speech recognition".
- Test: `cd backend && .venv/Scripts/python -m pytest`   <- required to pass before any merge (includes the replay test over the recorded clip)
- Lint/format: _TBD_ (no linter added until a ticket says so)
- Extension: load `extension/` unpacked via `chrome://extensions` (no build step).

## Ownership
- `contracts/` — shared interfaces (API/WebSocket schema, data models). Changes need their own ticket.
- `backend/`, `scripts/` — team-a (Person A, backend).
- `extension/`, `dashboard/` — team-b (Person B, extension + caregiver dashboard).

## Tickets = GitHub Issues
Each issue has: Goal, Acceptance criteria, Scope (files it may touch), `Blocked by #N`.
Labels: `team-a`, `team-b`, `contracts`, `doing`, `blocked`.

1. **Pick** a ticket: `gh issue list --state open --label <your-team>`.
   Skip any ticket with a `Blocked by #N` where #N is still open, or that has the `doing` label.
2. **Claim** it before writing code:
   `gh issue edit N --add-assignee @me --add-label doing` and
   `gh issue comment N --body "Starting on branch t-N-short-name"`.
3. **Work** only inside the ticket's Scope. Do not refactor, reformat or edit anything outside it.
4. **Finish**: comment on the issue with a short summary (what changed, decisions, follow-ups) and remove `doing`.
   The `Closes #N` line in the final commit closes the issue on push.
5. **If blocked or unclear**: comment on the issue, add label `blocked`, stop. Do not guess.
6. Found new work? Open a new issue (with Scope and `Blocked by`) instead of expanding the current one.

## Branch & merge procedure (agents merge themselves)
```
git fetch origin
git switch -c t-N-short-name origin/main      # one branch per ticket
# ... commit small, message prefix "T-N: ..."; last commit includes "Closes #N"
git fetch origin && git rebase origin/main    # resolve conflicts only inside your Scope
# RUN THE TESTS (see Project commands). Merge ONLY if they pass.
git switch main && git pull --ff-only origin main
git merge --ff-only t-N-short-name
git push origin main
git push origin --delete t-N-short-name && git branch -d t-N-short-name
```
If `push` is rejected (someone merged first): fetch, rebase again, re-run tests, retry.

## Parallel agents on one machine
Use one git worktree per ticket so agents never share a working directory:
`git worktree add ../wt-N -b t-N-short-name origin/main`
Remove it after merging: `git worktree remove ../wt-N`.

## Hard rules
- Never merge with failing tests. If there are no tests for your change, add at least a smoke test or state clearly in the issue comment what you verified.
- Never force-push, never `git reset --hard` on `main`, never delete branches you did not create.
- Rebase conflicts in files outside your Scope: stop, abort the rebase, comment on the issue.
- Do not add dependencies or change lockfiles without a ticket that says so.
- Do not edit `contracts/` or another team's directory unless the ticket's Scope lists it. Contract changes: comment on the issue so the other team sees it.
- Never commit secrets, `.env` files, or personal data (see privacy principles in the plan). Photos and the DB live only in the gitignored `data/` folder; face photos are never kept at all.
- Keep commits small and `main` always runnable.

## Notes for the team
Decisions that affect others go in the issue comment (not in chat only), so they stay discoverable via `gh issue view N`.
