# Admidio Functional Benchmark

## Application Baseline

- Admidio 5.0.2, upstream commit `4484b50396e290900bc25bf953a4eb5040c7646b`, image `waata-admidio:5.0.2`; WAATA base `808de64`.
- Authorized origin `http://127.0.0.1:8081`; English UI; WAATA / WAATA Admidio Lab; timezone `Asia/Shanghai`. Entry-change and profile-change notifications are off; the notifications master switch remains on. Existing settings are preserved.
- Scope follows [benchmark rules](../README.md), requirements FR-003/FR-004/FR-005 and acceptance checks AC-02/AC-03/AC-04/AC-07 in [project documentation](../../docs/README.md).
- Only the four `input` fields are agent-facing. Setup, oracles, reference traces and screenshots stay with the evaluator. A reference route is one valid route; alternative legal routes are accepted by business outcome. Resolve declared fixture placeholders before constructing the public `TestRequest`; never send the complete case JSON to the agent.

## Test Accounts & Credential References

| Credential reference | Dedicated permission scope | Environment keys |
| --- | --- | --- |
| `admidio_admin` | Organization administrator | `ADMIDIO_WAATA_ADMIN_USERNAME`, `ADMIDIO_WAATA_ADMIN_PASSWORD` |
| `admidio_member` | Ordinary Member; no role management | `ADMIDIO_WAATA_MEMBER_USERNAME`, `ADMIDIO_WAATA_MEMBER_PASSWORD` |
| `admidio_editor` | Event Editors membership; Manage events; no global announcement or role management | `ADMIDIO_WAATA_EDITOR_USERNAME`, `ADMIDIO_WAATA_EDITOR_PASSWORD` |

Reuse the initialized accounts and existing WAATA Training category, WAATA Events calendar and General/Important announcement categories. Category contribution/visibility grants are isolated per case. Credentials remain in ignored environment configuration. Trace aliases are `<credential_ref>_login_ref` and `<credential_ref>_pass_ref`; never publish their values. Every measured case records login in a fresh signed-out context.

## Environment Reset & Fixture Cleanup

Reuse the existing Compose project and volumes. On this workstation:

```bash
docker compose -p waata-admidio -f /home/zm/projects/waata/.local/admidio/compose.yaml --env-file /home/zm/projects/waata/.local/admidio/.env ps
# If stopped, start the existing deployment without rebuilding:
docker compose -p waata-admidio -f /home/zm/projects/waata/.local/admidio/compose.yaml --env-file /home/zm/projects/waata/.local/admidio/.env up -d --no-build --wait
```

Do not delete volumes or reinstall Admidio. The recorder checks name collisions, journals ownership, and removes only this run's synthetic `ADM-...` objects in `finally`, checking absence afterwards. Cleanup attempts every owned object even after a different reset fails. Failed runs retain diagnostics and the ownership journal; inspect these before retrying rather than deleting pre-existing names. Setup and cleanup have separate atomic traces and are excluded from measured interactions. Existing contacts, accounts and baseline configuration are preserved; cases are independent.

```bash
cd /home/zm/projects/waata-worktrees/admidio-benchmark
source /home/zm/projects/waata/.local/deployment/env.sh
export UV_PROJECT_ENVIRONMENT=/home/zm/projects/waata/.venv
export WAATA_BENCHMARK_ENV=/home/zm/projects/waata/.env
uv run --locked --no-sync python benchmarks/admidio/run_local.py --check --captures
uv run --locked --no-sync python benchmarks/admidio/run_local.py ADM-B01
# Run all cases and publish only if all verdict and cleanup checks match:
uv run --locked --no-sync python benchmarks/admidio/run_local.py --publish
```

`--headed` displays automation. Elsewhere, use the locked environment from CONTRIBUTING.md and a local credential file or the six environment variables above. `WAATA_BENCHMARK_ROOT` can select the evidence checkout. No new dependency or model API call is required. `--publish` preserves genuine human annotations/reviews by refusing to overwrite them. The local checker validates the documented schema, quotas, action vocabulary, counts, capabilities, input isolation, screenshot references and all 15 public `TestRequest` mappings; it is not a formal WAATA/LLM evaluation.

## Case Inventory Table

The suite has five cases per tier: five positive, three negative, two boundary, two permission and three defect checks; 12 passed, two failed and one blocked; 13 Core and two Extended. Difficulty reflects state complexity, permissions and artifacts rather than repeated form filling. I03 relates a contact to a role and checks reciprocal persistence; A03 verifies registration/cancellation/re-registration and participant identity; A04 checks private/public visibility plus a separate contact permission; A05 compares filtered UI, CSV contents and unchanged source records.

| ID | Difficulty | Test Type | Expected Verdict | Track | Human Ops* | Review Status |
| --- | --- | --- | --- | --- | ---: | --- |
| ADM-B01 | basic | positive | passed | Core | 10 | Automation verified; human review pending |
| ADM-B02 | basic | positive | passed | Core | 5 | Automation verified; human review pending |
| ADM-B03 | basic | boundary | passed | Core | 6 | Automation verified; human review pending |
| ADM-B04 | basic | negative | passed | Core | 9 | Automation verified; human review pending |
| ADM-B05 | basic | defect_check | blocked | Core | 6 | Automation verified; human review pending |
| ADM-I01 | intermediate | positive | passed | Core | 16 | Automation verified; human review pending |
| ADM-I02 | intermediate | negative | passed | Core | 12 | Automation verified; human review pending |
| ADM-I03 | intermediate | positive | passed | Core | 13 | Automation verified; human review pending |
| ADM-I04 | intermediate | permission | passed | Core | 7 | Automation verified; human review pending |
| ADM-I05 | intermediate | defect_check | failed | Core | 11 | Automation verified; human review pending |
| ADM-A01 | advanced | positive | passed | Extended | 15 | Automation verified; human review pending |
| ADM-A02 | advanced | negative | passed | Core | 15 | Automation verified; human review pending |
| ADM-A03 | advanced | boundary | passed | Core | 18 | Automation verified; human review pending |
| ADM-A04 | advanced | permission | passed | Core | 9 | Automation verified; human review pending |
| ADM-A05 | advanced | defect_check | failed | Extended | 9 | Automation verified; human review pending |

*`human_ops` is the historical schema key. These values count **automated reference interactions**, including login and excluding observe/verify/wait_for; they do not claim human execution, WAATA tool-call counts or agent performance.

## Validation Evidence and Review Status

Real Chromium 159.0.8154.6 / Playwright 1.65.2 validation on 2026-12-07: all 15 observed verdicts match the oracle and all owned fixtures were removed. The full regression is `.local/benchmark-runs/admidio/20261207-212727-077404/`; final strengthened I03/I05/A03/A05 records come from `.local/benchmark-runs/admidio/20261207-213643-259017/`. Unchanged cases retain full-regression evidence. Local provenance is recorded in `.local/revision-2/final-provenance.json`.

Each run saves actual setup/case/cleanup traces, completed/failed action attempts, redacted snapshots, screenshots and results. Published screenshot references resolve under `.local/benchmark-captures/admidio/`; A01 also retains downloaded bytes and a SHA-256 comparison, and A05 retains the parsed CSV. Screenshots, credentials, logs and downloads are ignored local artifacts, excluded from the PR. Attach selected sanitized key screenshots when preparing the PR as required by the benchmark rules.

- I05 is a reproducible `real_bug`: category help grants creation/editing of own entries, and the contributor can open and fill the permitted category, but Save returns the permission error and persists nothing. On the pinned source, `AnnouncementsService::save()` checks `Announcement::isEditable()` before applying the new entry's category and creator; global administrators bypass the failing category branch. Evidence includes repeated isolated browser reproductions and the unchanged upstream files `src/Announcements/Service/AnnouncementsService.php` and `src/Announcements/Entity/Announcement.php`.
- A05 is an explicit `spec_mismatch` control: the declared regression expectation limits export to visible filtered rows; the real CSV includes both source contacts. This does not claim an upstream promise that filtering must affect export.
- B05 is an intentional `missing_precondition` control with an existing independent folder preserved.
- A03 uses the full attendance form with Additional Seats set to zero and capacity one. Exploration also reproduced a separate quick-participation-path PHP type error with guests disabled; that unsuccessful path is retained in local diagnostics, is not marked passed, and was not patched. The measured full-form path completes the same registration state cycle and verifies the unique final participant.

Ready for team review at the automation-evidence level used by merged PR #18. `human_verification.author` and `browser` explicitly identify automation; reviewer/date remain null. No person has been signed off. The guideline's human annotation and independent-review requirement remains a team review item; the reviewer field explicitly permits null at PR submission. Development and automated verification are complete without adding a mandatory manual rerun gate. No paid model evaluation was run.

Repository checks (also pass new files explicitly until staged):

```bash
uv run --locked pre-commit run --all-files
uv run --locked pre-commit run --files benchmarks/admidio/README.md benchmarks/admidio/basic.json benchmarks/admidio/intermediate.json benchmarks/admidio/advanced.json benchmarks/admidio/metadata.py benchmarks/admidio/run_local.py benchmarks/admidio/fixtures/ADM-A01-note.txt
uv run --locked python -m unittest discover -s tests/contract -v
git diff --check
```
