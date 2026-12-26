## Repo

- **Quality gate:** Run `./scripts/check.sh` (`--strict` requires `herdr-app` on `PATH`); pre-commit hook lives at `scripts/hooks/pre-commit` (`git config core.hooksPath scripts/hooks`).
- **Coding standards:** Read `CODING_STANDARDS.md` during code review for judgement-call rules.
- **Herdr platform:** Read `docs/research/cockpit-baseline.md` before changing layouts or mods; read `~/.config/herdr-app/{AGENTS.md,herdr.d.ts}` via `read_file` (sandboxed shells cannot access `~/.config/herdr-app/`). Read `~/.config/herdr-app/gpui-kit.d.ts` only by targeted line range (22k+ lines).

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at repo root). See `docs/agents/domain.md`.
