# Contributing

Every change follows **issue → test → source**:

1. **Issue.** Open an issue describing the behaviour and its acceptance
   criteria (use the Feature or Bug template).
2. **Branch** `issue-<N>-<short-name>` from `develop`.
3. **Tests first.** Commit tests that encode the acceptance criteria and
   fail. Push, so CI shows them red.
4. **Source.** Commit the smallest implementation that makes them pass,
   then refactor with the tests green.
5. **Review.** Code and security review the branch diff, fix what they
   find (or say in the PR why a finding is rejected).
6. **Pull request** into `develop` with `Closes #<N>`. Merge with a merge
   commit once CI is green.

## Branches and releases

- `develop` is the default branch: all issue branches start from it and
  merge back into it.
- `main` holds releases only. To release, bump `version` in
  `package.json` on `develop`, open a PR from `develop` into `main`,
  merge it with a merge commit, and tag the merge commit `v<version>`.
- Nobody pushes directly to `develop` or `main`.
- A `release/<version>` branch is cut from `develop` only when a release
  needs fixes while `develop` moves on; it merges into `main` and back
  into `develop`. An urgent fix to a release is a `hotfix/<name>` branch
  from `main`, merged into both.

Run everything CI runs with:

```sh
npm ci            # install scripts are off (.npmrc)
npm run check   # lint, typecheck, tests with coverage, build
```

## Design rules

- Zero runtime dependencies.
- No DOM, Node or platform APIs in `src/`: the core runs in browsers,
  mobile WebViews and desktop shells.
- Deterministic: randomness only from the seeded `Rng`, time only from
  the host's clock passed in.
- Untrusted input (replay codes, configs, player answers) is validated
  with explicit bounds before use.

Commits are signed.
