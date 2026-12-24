# Contributing

Thanks for helping make quietloop better.

## Ground rules

- **No runtime dependencies.** quietloop uses Node.js built-ins only. This keeps installs fast and the supply chain small.
- **No AI inside.** quietloop is deterministic code. The agent decides; quietloop measures.
- **Nothing private leaves the machine.** Never add code that uploads source, logs, commands, file names or paths.
- **Never hide a failure.** A check may be skipped only when it passed on identical inputs, and every skip must be explainable with `quietloop why`.

## Development

```bash
git clone https://github.com/litsense-labs/quietloop.git
cd quietloop
npm test            # node --test, no install step needed
node bin/quietloop.mjs --help
```

Tests create temporary git repositories in your OS temp folder and clean them up.

## Pull requests

- One change per pull request, with a test that fails without it.
- Run `npm test` on your machine; CI runs the suite on Linux, Windows and macOS.
- Update `README.md` and `CHANGELOG.md` when behaviour changes.
- For new tamper-guard patterns, add both a case that must be found and a similar case that must **not** be found. False positives cost users trust.

## Releasing (maintainers)

1. Bump `version` in `package.json` and add a `## <version>` section to `CHANGELOG.md`.
2. Commit, push `master` and wait for CI to pass.
3. Push the tag: `git tag v<version> && git push origin v<version>`. The Publish workflow runs every CI job again on the tagged commit and publishes to npm only when all of them pass, and the Release workflow creates the GitHub release from the changelog section. No `npm publish` by hand.
4. On machines that use it, update both copies to that exact version: `claude plugin update quietloop@quietloop` and `npm install -g quietloop@<version>`. `quietloop doctor` warns when the command is older than the plugin.

The Publish workflow uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored. On npmjs.com, the package's trusted publisher must be GitHub Actions, `litsense-labs` / `quietloop`, workflow `publish.yml`, with `npm publish` allowed. npm expires a new publisher that hasn't published within 2 days, so add it just before a release.
