# Contributing

Every change follows **issue → test → source**:

1. **Issue.** Open an issue describing the behaviour and its acceptance
   criteria (use the Feature or Bug template).
2. **Branch** `issue-<N>-<short-name>` from `develop`.
3. **Tests first.** Commit tests that encode the acceptance criteria and
   fail. Push and open a draft PR, so CI shows them red.
4. **Source.** Commit the smallest implementation that makes them pass,
   then refactor with the tests green.
5. **Review.** Code and security review the branch diff, fix what they
   find (or say in the PR why a finding is rejected).
6. **Pull request** into `develop` with `Closes #<N>`. Merge with a merge
   commit once CI is green.

## Branches and releases

- `develop` is the default branch: all issue branches start from it and
  merge back into it. `main` holds releases only.
- Nobody pushes directly to `develop` or `main`; every change is a PR,
  merged with a merge commit.

**Release** `<version>`:

1. Open a release issue. On `issue-<N>-release-<version>`, bump
   `version` in `package.json`; PR it into `develop`.
2. Open a PR from `develop` into `main` (review range
   `git diff main...develop`) and merge it once CI is green.
3. Tag the merge commit with a signed, annotated tag:
   `git fetch origin && git tag -s v<version> -m v<version> origin/main && git push origin v<version>`.
4. Open a PR from `main` into `develop` and merge it, so `develop`
   carries the release merge commit and its tag.

**Stabilising a release** while `develop` moves on: cut
`release/<version>` from `develop`. Fixes are issue branches PR'd into
it; then PR it into `main` (steps 2–4 with `release/<version>` in place
of `develop`).

**Urgent fix to a release**: branch `issue-<N>-<name>` from `main`, fix
it and bump the patch version, PR it into `main`, tag as in step 3, then
PR `main` into `develop`.

## Design rules

- Zero runtime dependencies.
- No DOM, Node or platform APIs in `src/`: the core runs in browsers,
  mobile WebViews and desktop shells.
- Deterministic: randomness only from the seeded `Rng`, time only from
  the host's clock passed in.
- Untrusted input (replay codes, configs, player answers) is validated
  with explicit bounds before use.

Commits are signed.
