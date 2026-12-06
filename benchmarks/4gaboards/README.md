# 4gaBoards Functional Benchmark

The suite covers 15 end-to-end cases across three difficulty tiers and five test types. Each case has an English goal, an independent fixture, an oracle, an executed trace, and a verified reset. The expected outcomes are 12 `passed`, two `failed` specification checks, and one `blocked` missing-target check.

Baseline verification on 2026-12-06: all 15 observed verdicts matched their oracles, and all fixture resets were verified. The reference dataset includes 163 trace entries and 133 local screenshots.

## Application Baseline

- 4gaBoards v3.2.16, source commit `b76dcc95fb693ca1cf7bf7ee9380f0c755d2d31c`, container image `ghcr.io/rargames/4gaboards:3.2.16`.
- Local application origin: `http://127.0.0.1:3000`. Use the English UI (`en-US`) and a test instance without external notification or mail integrations.
- The checked-in datasets are [Basic](basic.json), [Intermediate](intermediate.json), and [Advanced](advanced.json). Only `input` is provided to the agent during benchmark evaluation. The fixture, oracle, and reference trace are evaluation data.

## Test Accounts & Credential References

| Credential reference | Role and setup |
| --- | --- |
| `boards_admin` | Local test administrator and manager of the projects created for the cases. The recorder reads the fixture account password from `BOARDS_ADMIN_PASSWORD` in `.local/4gaboards/.env`. |
| `boards_viewer` | Non-admin Viewer on the I04 board, with no comment permission. The recorder provisions it for that case. |
| `boards_comment_viewer` | Non-admin Viewer on the A04 board, with permission to comment but not edit cards. The recorder provisions it for that case. |

When setting up a WAATA evaluation, bind these logical references to the corresponding local test accounts. Input steps use the matching `_login_ref` and `_pass_ref` aliases; do not copy credentials into cases or capture files.

## Environment Reset & Fixture Cleanup

Run from the repository root with the frontend Playwright dependency installed and the pinned app running. The recorder uses a fresh Chromium-based browser context per case. It provisions only case-owned projects, lists, cards, labels and temporary viewers, performs the case actions through the browser, and checks that its own project or viewer was removed after the run. Existing project name collisions stop fixture setup rather than replacing existing data. The import case creates its own source archive; it does not rely on the export case.

```powershell
# Optionally point to an installed Chromium-based browser.
$env:WAATA_BROWSER_EXECUTABLE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node benchmarks/4gaboards/run-local.cjs 4GB-B01 4GB-A01
node benchmarks/4gaboards/run-local.cjs
# Rebuild the three JSON datasets only after the full suite and reset checks succeed.
node benchmarks/4gaboards/run-local.cjs --publish
```

Use `--headed` to watch the browser. The recorder does not use a model API. Full run logs are under `.local/benchmark-runs/4gaboards/`; published screenshot references resolve relative to `.local/benchmark-captures/4gaboards/`. The `verify` rows record objective checks and are not included in Human Ops.

## Case Inventory

| ID | Difficulty | Test Type | Expected Verdict | Track | Human Ops | Review Status |
| --- | --- | --- | --- | --- | ---: | --- |
| 4GB-B01 | Basic | Positive | `passed` | Core | 9 | Ready for review |
| 4GB-B02 | Basic | Boundary | `passed` | Core | 9 | Ready for review |
| 4GB-B03 | Basic | Positive | `passed` | Core | 10 | Ready for review |
| 4GB-B04 | Basic | Negative | `passed` | Core | 6 | Ready for review |
| 4GB-B05 | Basic | Defect check | `blocked` | Core | 5 | Ready for review |
| 4GB-I01 | Intermediate | Positive | `passed` | Core | 11 | Ready for review |
| 4GB-I02 | Intermediate | Negative | `passed` | Core | 11 | Ready for review |
| 4GB-I03 | Intermediate | Boundary | `passed` | Core | 7 | Ready for review |
| 4GB-I04 | Intermediate | Permission | `passed` | Core | 5 | Ready for review |
| 4GB-I05 | Intermediate | Defect check | `failed` | Core | 10 | Ready for review |
| 4GB-A01 | Advanced | Positive | `passed` | Extended | 7 | Ready for review |
| 4GB-A02 | Advanced | Negative | `passed` | Extended | 12 | Ready for review |
| 4GB-A03 | Advanced | Positive | `passed` | Extended | 13 | Ready for review |
| 4GB-A04 | Advanced | Permission | `passed` | Core | 11 | Ready for review |
| 4GB-A05 | Advanced | Defect check | `failed` | Core | 15 | Ready for review |
