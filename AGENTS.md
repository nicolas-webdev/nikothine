# AGENTS.md

nikothine manages the skills, MCP servers and instructions of coding agents. Read `docs/architecture.md` for the layout and `CONTRIBUTING.md` for the workflow.

## Safety rules

`scan` is read-only and may only launch agent version checks. Agent proposals require a user action, receive no settings or write access, and are validated locally. Commands run only after a click in the user’s terminal.

Agent file edits go through `crates/core/src/repair/` and `change.rs` for undo. Preview every change except reversible single-skill toggles. Private undo copies are the only place to retain original prompts, skills or settings. Keep their contents out of logs and the database.

Do not add telemetry. Document any new network request in `docs/privacy.md`.

## Layout

- `crates/core`: the engine. `crates/cli`: the `nikothine` command.
- `apps/desktop`: Tauri and React app. Follow `docs/design.md` for interface work.
- `apps/gateway`: optional self-hosted gateway. Keep `apps/gateway/CONTRACT.md` in step with `crates/core/src/gateway/`.
- `apps/site`: website, built from `docs/`.

## Conventions

- Regenerate TypeScript types with `UPDATE_TYPES=1 cargo test -p nikothine-desktop`. Never edit `apps/desktop/src/types.ts` by hand.
- Add new Tauri commands to `src-tauri/src/main.rs`, `src-tauri/build.rs` and `src-tauri/capabilities/main.json`.
- Store durable frontend data through `apps/desktop/src/storage.ts`.
- When agent behavior changes, update the sources in `docs/architecture.md`.
- Update `docs/` and `CHANGELOG.md` for user-visible changes. Write "nikothine" in lowercase.

## Verify

```bash
scripts/check.sh
```

Never test writes against the real home folder, real repositories or real hosts. Use a temporary `HOME` or the harness in `.cursor/skills/verify-nikothine/SKILL.md`.

See `docs/releasing.md` for releases, Linux helpers and rollback.
