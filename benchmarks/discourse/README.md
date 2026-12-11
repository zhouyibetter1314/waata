# Discourse Functional Benchmark

The Discourse suite contains 15 cases, with five cases in each difficulty tier. It follows the shared benchmark schema used by the 4gaBoards suite and separates agent-facing input from fixture setup, oracles, and browser traces. All cases were exercised against the local Discourse UI with Google Chrome and Playwright on 2026-12-11.

The evidence is collected across `.local/discourse/manual-benchmark-12111941-95e8.json`, `.local/discourse/manual-benchmark-12112108-bb38.json`, `.local/discourse/manual-benchmark-12112117-a30a.json`, and `.local/discourse/manual-benchmark-12112145-d4cf.json`. These reports record the original walkthrough, revised preference/invitation/access-control cases, B05 discard-flow retest, and the final B01 creation walkthrough. `human_ops` includes the four login interactions required by the benchmark trace rules. Login screenshots are shared under `.local/benchmark-captures/discourse/shared-auth/`.

## Application Baseline

- Discourse reports version `2025.12.0-latest` in `/about.json` and the page generator metadata. The checked-out source revision is `3e7317b3344cca6c6510a32cc4c5c0f540132ad9`.
- Local origin `http://127.0.0.1:4200`, English UI, disposable local instance. The category named `WAATA Lab` is a fixture inside the Discourse application.
- Google Chrome `158.0.8127.108`; Playwright Python from the repository environment.
- The correct category route observed in the UI is `/c/waata-lab/5`. Case topics use their actual Discourse routes, such as `/t/<slug>/<topic_id>`.

## Test Accounts & Credential References

| Credential reference | Role and scope | Local environment keys |
| --- | --- | --- |
| `dc_member` | Dedicated regular member used for topic, reply, reaction, and preference cases | `WAATA_DC_MEMBER_LOGIN`, `WAATA_DC_MEMBER_PASSWORD` |
| `dc_admin` | Dedicated administrator used for Wiki and invitation cases | `WAATA_DC_ADMIN_LOGIN`, `WAATA_DC_ADMIN_PASSWORD` |

Credentials remain in the ignored local `.env`. Do not copy them into benchmark data, traces, screenshots, or reports. Invitation URLs and short codes are excluded from screenshots and traces.

## Environment Reset & Fixture Cleanup

The local `waata-discourse` container uses the pinned source volume and listens on port 4200. Its image label is `discourse/discourse_dev:20250930-0017`, while the application itself reports `2025.12.0-latest`. To use an existing deployment, start the container and the Unicorn, Ember, and mail services using the team's local Discourse setup. Do not rebuild the pinned source volume for a benchmark run.

Run the suite from the repository root with the configured `.env` and locked Python environment:

```powershell
uv run --locked python benchmarks/discourse/run_local.py --publish
```

Use repeated `--case DSC-I01` arguments to run selected cases. `--publish` updates only the cases included in that run and writes their observed verdict, trace, screenshot references, browser version, date, and reset result into the tier JSON files. The runner creates unique fixture topics and invitations, restores preferences, and removes only case-owned data. Discourse limits post deletions, so cleanup is serialized. Verify `cleanup` in the local run report before treating reset as complete.

During the initial 2026-12-11 reference run, the topic `DSC-B01 Topic 12111941-95e8` remained because the administrator's daily post-deletion limit had been reached. Its stale record was later soft-deleted after temporarily raising the local limit, then the limit was restored to 10. The final B01 walkthrough created a fresh topic. Its run report showed cleanup as false, so the topic was then soft-deleted directly through Discourse and verified absent from the category list with an HTTP 404 response to the regular member. B01 now has `reset_verified: true`. The cleanup runner verifies topic deletion through the regular member's view because administrators can still see soft-deleted topics. The revised I03 case now checks an unsaved text-size preview and its setting was reset successfully. Earlier interrupted authoring runs also left uniquely tagged topics. They are not part of the reference run and were not bulk-deleted.

## Quota Check

| Dimension | Result | Requirement |
| --- | ---: | ---: |
| Difficulty | 5 basic, 5 intermediate, 5 advanced | 5 per tier |
| Test type | 5 positive, 3 negative, 2 boundary, 2 permission, 3 defect checks | 5–6, 3–4, 2–3, 2, 3 |
| Expected verdict | 12 passed, 2 failed, 1 blocked | 11–12, at least 2, at least 1 |
| Capability track | 13 Core, 2 Extended | at least 12, 2–3 |

## Case Inventory

| ID | Difficulty | Test Type | Expected Verdict | Track | Human Ops | Review Status |
| --- | --- | --- | --- | --- | ---: | --- |
| DSC-B01 | basic | positive | passed | Core | 10 | Topic deletion verified; regular-member route returns 404 |
| DSC-B02 | basic | positive | passed | Core | 9 | Topic and reply reset verified |
| DSC-B03 | basic | boundary | passed | Core | 7 | Like state restored |
| DSC-B04 | basic | negative | passed | Core | 7 | No topic created |
| DSC-B05 | basic | negative | passed | Core | 11 | Draft discarded; title absent from category |
| DSC-I01 | intermediate | boundary | passed | Core | 13 | Preference persisted and restored |
| DSC-I02 | intermediate | positive | passed | Core | 9 | Reply edit persisted; original body restored |
| DSC-I03 | intermediate | negative | passed | Core | 11 | Unsaved preference preview discarded |
| DSC-I04 | intermediate | positive | passed | Core | 9 | Wiki state and body verified |
| DSC-I05 | intermediate | positive | passed | Core | 11 | Invitation settings and reset verified |
| DSC-A01 | advanced | permission | passed | Core | 12 | Member edit boundary and Wiki edit verified |
| DSC-A02 | advanced | defect_check | failed | Extended | 13 | Duplicate invitation descriptions accepted |
| DSC-A03 | advanced | defect_check | failed | Extended | 10 | Removal prompt absent; target removed immediately |
| DSC-A04 | advanced | permission | passed | Core | 5 | Member invitation controls unavailable |
| DSC-A05 | advanced | defect_check | blocked | Core | 5 | Missing topic confirmed |

The expected and observed distributions now agree at 12 `passed`, two `failed`, and one `blocked`. The two failed cases are deliberate `spec_mismatch` checks: Discourse accepts duplicate invitation descriptions and removes a pending invitation without the expected confirmation prompt. B05's initial discard attempt timed out because the composer retained a hidden DOM node; the corrected visibility check passed on retest. Captures are local-only under `.local/benchmark-captures/discourse/`.

## Case Files

- [Basic cases](basic.json)
- [Intermediate cases](intermediate.json)
- [Advanced cases](advanced.json)

The traces and observations come from the 2026-12-11 Chrome run. Screenshot references resolve relative to `.local/benchmark-captures/discourse/`. Reviewer fields remain null until an independent reviewer checks the run artifacts.
