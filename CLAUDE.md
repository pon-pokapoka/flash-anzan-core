# flash-anzan-core — notes for Claude Code

A framework-agnostic TypeScript core for flash mental-arithmetic games
(number generation, timing, session flow, answers, replays; no
rendering). Game variants live in their own repos and plug in through
the `Representation` interface. See CONTRIBUTING.md for the workflow and
design rules; they apply to Claude too.

## Workflow

- Work starts from a GitHub issue. Branch `issue-<N>-<short-name>`.
- Commit the failing tests first, push, then the source.
- Before opening the PR, and again after substantial changes, run both
  reviewer subagents on the branch diff (`git diff main...HEAD`):
  `code-reviewer` and `security-reviewer` (`.claude/agents/`). Fix their
  findings or note in the PR why one is rejected; summarise both reviews
  in the PR body.
- `npm run check` must pass locally; CI must be green before merging with
  `gh pr merge --merge`.

## Public-readiness

The repo is private for now but must be publishable at any moment:

- Nothing environment-specific in tracked files, issues or PRs:
  hostnames, IPs, home paths, registries, emails. Placeholders only.
- No legal, trademark or naming discussion anywhere in the repo, its
  issues or PRs; that is kept elsewhere.
- English only.
