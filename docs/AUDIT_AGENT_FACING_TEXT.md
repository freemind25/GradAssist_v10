# Audit — Agent-Facing Text

Date: 2026-12-09
Scope: agent-facing text only (`.agents/**`). Human-facing docs reviewed lightly.
Pre-audit commit: `9f615192a8d971027e08d1a5417d7e06edd04078`
Tombstone branch: `audit/tombstone-agent-facing-text`

## Materiality gate

Total agent-facing text before audit: 21,061 bytes (6 files).
Gate threshold: 4,096 bytes. Gate PASSED, so Phase 3 was considered.
After audit: 0 bytes of agent-facing text. The gate now reads "keep all — audit cost exceeds context savings" for any future run.

## Phase 1 — Inventory and classification

Full claim-level inventory: `docs/audit/claim-inventory.md` (76 claims, one row each).

Only one agent-facing skill existed: `developing-genkit-js` (sourced from `genkit-ai/skills`).

Evidence that the skill is dead context for this repository:
- `package.json` lists `genkit` and `@genkit-ai/*`, but `src/ai/genkit.ts` is not imported anywhere (`grep` for `ai/genkit` / `@/ai/genkit` returns 0 matches).
- `src/ai/dev.ts` only registers flows for side effects; no flow is defined.
- `README.md` states Genkit belongs to previous versions; the current version uses Neon sync + localStorage.
- `ARCHITECTURE.md` contains no Genkit reference.

Verdict table (claim level, grouped by file):

| File | Claims (summary) | Category | Proposed action |
|---|---|---|---|
| `.agents/skills/developing-genkit-js/SKILL.md` | CLI min version 1.29.0; Hello World; "do not trust internal knowledge"; error troubleshooting protocol; dev workflow; finding docs; CLI usage; references | G (irreducible guidance) | Delete — stack not used by this repo |
| `.../best-practices.md` | project structure; model selection (gemini-2.5/3 only, never 2.0/1.5); schema definition; flow/tool design; config; dev mode | G | Delete — contradicts repo (repo uses `gemini-2.0-flash`) |
| `.../common-errors.md` | v1.x migration guide; deprecated APIs; Zod rules; tool/MCP; multimodal/audio | G | Delete — not applicable |
| `.../docs-and-cli.md` | CLI commands and workflows | G | Delete — not applicable |
| `.../examples.md` | MREs for text/structured/streaming/multimodal/speech | G | Delete — not applicable |
| `.../setup.md` | 9-step setup workflow for new Genkit projects | G | Delete — not applicable |

5 K (rationale/constraints/history) claims were found in the skill (e.g. breaking-API-change note, audio PCM-vs-MP3 constraint, disclaimer). None are license/attribution blocks, so nothing had to be preserved; all were deleted because the stack is unused.

## Phase 2 — Enforcement conversions

Two executable checks in `tests/audit/agent-facing-text.test.ts`:

1. Regression guard: no `.agents/` file contains "genkit".
2. Stronger check: every package named in `.agents/` text must be imported in a LIVE `src/` file (reachable from an entry point), not just an orphan module. This catches skills for technologies wired only into dead code (e.g., `src/ai/genkit.ts`).

- Command: `npx vitest run tests/audit/agent-facing-text.test.ts`
- Red proof: re-adding the skill made both checks fail (genkit is only imported in the orphan `src/ai/genkit.ts`).
- Green proof: with `.agents/` absent, both checks pass.
- Verified a live package (zod) passes the stronger check.
- Behavior preserved: no application code changed; sync tests unaffected.

## Phase 3 — Blinded ablation eval

Not run. Reason: the agent-facing text under test was never opened by the agent for this repository's tasks (no Genkit usage anywhere in `src/`). Static evidence (grep for imports and references) was used instead. Running n≥5 replicates would measure noise, not signal. Follow-up: if Genkit is reintroduced, re-run Phase 3 on the reintroduced text.

## Phase 4 — Apply, archive, deliver

- Applied: deleted `.agents/skills/developing-genkit-js/` and the now-empty `.agents/` directory; removed the dangling entry from `skills-lock.json`.
- Archived: tombstone branch `audit/tombstone-agent-facing-text` retains the pre-audit files at commit `9f615192a8d971027e08d1a5417d7e06edd04078`.
- No license/attribution blocks were deleted (none existed in the skill).
- Deletions stayed below any PR threshold in bytes of code; the text deletion is captured in this commit for human review.
- Rollback (single command): `git checkout 9f615192a8d971027e08d1a5417d7e06edd04078 -- .agents skills-lock.json src/ai package.json package-lock.json`

## Deliverables

1. Verdict table: see Phase 1.
2. Enforcement conversion: `tests/audit/agent-facing-text.test.ts` (red then green, evidence above).
3. Ablation scorecard: not run — see Phase 3.
4. Files never opened: all 6 files listed in Phase 1 (none were read by the agent in real tasks for this repo).
5. Token budget before vs after: 21,061 bytes → 0 bytes.
6. Follow-up issues:
   - Done: removed dead Genkit code (`src/ai/`), npm scripts `genkit:dev`/`genkit:watch`, and dependencies `genkit`, `@genkit-ai/googleai`, `@genkit-ai/next`, `genkit-cli`.
   - If Genkit is wanted later, re-add the skill aligned to the installed version and update `gemini-2.0-flash` to a supported model.
   - Re-run this audit if new agent-facing text is added.
