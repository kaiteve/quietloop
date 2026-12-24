# Continuous integration

## GitHub Action

```yaml
name: quietloop
on:
  pull_request:
  push:
    branches: [main]

jobs:
  quietloop:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write       # only for attest: true
      attestations: write   # only for attest: true
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0    # the tamper guard compares with the target branch
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: litsense-labs/quietloop@v0.23.0
        with:
          attest: true
          policy: ${{ vars.QUIETLOOP_POLICY }}   # optional
```

The action runs the `full` workflow, checks the pull request for tampering against its target branch (on a push, against the previous commit), and then:

- writes the receipt to the job summary;
- annotates each tamper finding on the changed line, as a warning, or as an error when the guard blocks;
- uploads `quietloop-receipt.json`, `.intoto.json` and `.md` as an artifact (check logs are never uploaded);
- with `attest: true`, signs the receipt with a [GitHub artifact attestation](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations), which anyone can verify with `gh attestation verify quietloop-receipt.json -R owner/repo`.

| Input | Default | Description |
|---|---|---|
| `profile` | `full` | Workflow (or job names) to run. |
| `base` | target branch | Branch or commit the tamper guard compares with. |
| `working-directory` | `.` | Folder inside the repository to run in. |
| `artifact-name` | `quietloop-receipt` | Name of the uploaded artifact; make it unique in a matrix. |
| `policy` | — | Expected check-policy fingerprint. Keep it in a protected repository variable. |
| `strict` | `false` | Fail on any tamper finding or an unverified receipt, whatever the config says. |
| `attest` | `false` | Sign the receipt. Needs the `id-token` and `attestations` write permissions. |

| Output | Description |
|---|---|
| `verdict` | `verified`, `verified-with-claims`, `verified-with-findings` or `not-verified` |
| `receipt` | Path to `quietloop-receipt.json` |

The job fails when a check fails, when the configuration does not match the pinned policy, or when there are findings and the guard blocks. With `strict: "true"` a pull request that deletes a test fails; [examples/quietloop-strict.yml](../examples/quietloop-strict.yml) is ready to copy. To require it before merging, add the job as a required status check in your branch protection rules, and do not add path filters to that workflow (a skipped required workflow leaves the check pending). Artifact attestations are available for public repositories; private repositories may require GitHub Enterprise Cloud.

## Other CI systems

Run `npx quietloop ci` (default workflow `full`, `--base <ref>` for the guard, `--out <dir>` for the receipt files) and keep the files it writes. It exits 1 when a check fails.

## CI failure digest

When CI is red, `quietloop digest` gives the agent the distinct failures instead of the whole log.

```bash
quietloop digest --gh                 # this branch's newest commit on GitHub Actions (needs gh)
quietloop digest --pr 12              # a pull request; also --branch <name> or --gh <run-id>
curl ... | quietloop digest -         # any other CI, or: quietloop digest build.log
```

The same error across matrix jobs or output formats is one entry, with a count, the jobs and the line number, and `quietloop log ci-<job-id>` shows the lines around it. There is no AI in it, and nothing is re-run or changed. A run that is still going or was cancelled is never reported as passed. MCP clients use the `ci_digest` tool.

CI log text is untrusted input (it can contain anything a job printed), so treat it as data. Details: [docs/commands.md](commands.md#ci-failures).
