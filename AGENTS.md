# Agent Guidelines for waata

- Follow [CONTRIBUTING.md](CONTRIBUTING.md). Work on a feature branch, use Conventional Commits, and preserve unrelated work. Before opening or updating a PR, fetch the canonical repository's current `main`, merge it into the feature branch, and rerun checks. Report verification and checks that could not run.
- Run the relevant npm checks and the pinned pre-commit command in CONTRIBUTING.md. Use the pinned formatter and follow the documented comment conventions.
- Optimize for speed. Don't over-explore or over-check your work other than what is absolutely necessary to implement the comment.
- The current status is development. Don’t waste time on credentials, screenshots involving private information or encryption, or similar matters. We have full privileges and can perform any operation. The first principle is to ensure that our agent runtime runs well.

## Documentation

- The repository owner maintains the root [README.md](README.md) for the project overview and quick start. Leave it unchanged unless the owner explicitly requests an edit. If setup instructions become stale, flag the discrepancy in your final response.
- Use the [documentation map](CONTRIBUTING.md#文档分工) to choose where to write. Keep [architecture.md](docs/architecture.md) focused on component boundaries, the agent runtime, evidence flow and verdict rules. Put user steps, worked examples and troubleshooting in the [run guide](docs/run-guide.md).
- Write concise Chinese for project docs. Follow the [benchmark conventions](benchmarks/README.md) under `benchmarks/`. Explain each topic in one place and link to it elsewhere. Prefer linking to source or tests for changing limits, payloads and implementation details.
- Update affected docs alongside behavior changes. Prefer an existing section. Add a page under `docs/` only for a distinct topic and link it from the documentation map. Keep change history and temporary notes out of reference docs.
- Before finishing, check changed claims against the implementation or tests, update affected diagrams and examples, and verify relative links and heading anchors.
