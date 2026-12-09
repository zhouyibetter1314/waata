# Agent Guidelines for waata

- Follow [CONTRIBUTING.md](CONTRIBUTING.md). Work on a feature branch, use Conventional Commits, and preserve unrelated work. Before opening or updating a PR, fetch the canonical repository's current `main`, merge it into the feature branch, and rerun checks. Report verification and checks that could not run.
- Read the [OpenSpec capabilities](openspec/README.md), relevant specs, [verification](openspec/verification.md), and [interface reference](openspec/interfaces.md) before changing behavior. Reference stable requirement IDs and scenarios. Review change artifacts before implementation, and update specs, interfaces, source models, validation, examples, and checks together. Archive completed changes after verification.
- Keep Vue behind the preload IPC interface. Keep the TypeScript agent independent of Electron, Vue and SQLite. Preserve the distinction between run status and business verdict.
- Run the relevant npm checks and the pinned pre-commit command in CONTRIBUTING.md. Use the pinned formatter and follow the documented comment conventions.
- Test on authorized local fixtures or explicitly approved environments with dedicated accounts. Enforce target and action restrictions at the browser execution boundary. Keep test doubles in test-only paths and use real adapters at normal entry points.
- Keep credentials out of source, prompts, logs, reports, and traces. Redact evidence. Keep generated artifacts and IDE metadata local. Record external target versions for manual verification.
