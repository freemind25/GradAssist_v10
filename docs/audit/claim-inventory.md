# Claim-Level Inventory — Agent-Facing Text

One row per claim. Categories: R (restates code), E (mechanically enforceable), K (rationale/constraints/history, keep), G (irreducible agent guidance). Action: keep / convert / delete.

Source files (all under `.agents/skills/developing-genkit-js/`, deleted in this audit):

## SKILL.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 1 | Ensure the `genkit` CLI is available | G | delete (stack unused) |
| 2 | Run `genkit --version`; minimum CLI 1.29.0 | E | delete |
| 3 | Install/upgrade with `npm install -g genkit-cli@^1.29.0` if missing/old | G | delete |
| 4 | New projects: follow Setup Guide | G | delete |
| 5 | Hello World code example (Google AI, gemini-2.5-flash) | G | delete |
| 6 | Genkit went through major breaking API change; knowledge is outdated | K | delete (rationale, but stack unused) |
| 7 | MUST look up docs; recommended `genkit docs:read` | G | delete |
| 8 | ALWAYS verify via CLI or references | G | delete |
| 9 | Error troubleshooting: MANDATORY FIRST STEP read Common Errors | G | delete |
| 10 | Apply documented solution; consult other sources only if not found | G | delete |
| 11 | DO NOT: fixes from assumptions; skip reading; pre-1.0 patterns | G | delete |
| 12 | Protocol is non-negotiable | G | delete |
| 13 | Select provider; default Google AI | G | delete |
| 14 | Detect framework from package.json | G | delete |
| 15 | Follow Best Practices; be minimal | G | delete |
| 16 | Run type checks after changes; consult Common Errors first | G | delete |
| 17 | On any error: first read Common Errors | G | delete |
| 18 | Finding docs: search/list/read commands | G | delete |
| 19 | CLI is primary tool; see docs-and-cli.md | G | delete |
| 20 | References list (5 files) | G | delete |

## best-practices.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 21 | Organized layout: flows/tools in separate dirs | G | delete |
| 22 | Index exports via index.ts | G | delete |
| 23 | ALWAYS use latest Gemini (gemini-3-* or gemini-2.5-*) | E | delete (contradicts repo: uses gemini-2.0-flash) |
| 24 | NEVER use gemini-2.0-* or gemini-1.5-* | E | delete (contradicts repo) |
| 25 | Recommended models list | G | delete |
| 26 | Other providers: consult docs | G | delete |
| 27 | Use `z` from `genkit` | E | delete |
| 28 | Descriptive schemas with `.describe()` | G | delete |
| 29 | Modularize flows/tools | G | delete |
| 30 | Single responsibility for tools | G | delete |
| 31 | Env vars for keys, no hardcoding | E | delete |
| 32 | Use dev mode | G | delete |
| 33 | Configure watcher | G | delete |

## common-errors.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 34 | Check sections before searching source/docs | G | delete |
| 35 | v1.x imports: `z, genkit` from `genkit`; plugins from specific packages | E | delete |
| 36 | Do not import from `@genkit-ai/ai/core/flow` | E | delete |
| 37 | Model refs: plugin factory or string with plugin prefix | E | delete |
| 38 | Do not use imported model objects or unprefixed strings | E | delete |
| 39 | Prefer gemini-2.5-*; gemini-1.5-* deprecated | E | delete |
| 40 | Response access: `.text`/`.output`, not methods | E | delete |
| 41 | Streaming: do not await generateStream | E | delete |
| 42 | Init: `genkit()`, not `configureGenkit` | E | delete |
| 43 | Flows: `ai.defineFlow`, not imported defineFlow | E | delete |
| 44 | Never import `@genkit-ai/flow/ai/core` directly | E | delete |
| 45 | Zod: import `z` from `genkit` | E | delete |
| 46 | Supported types: basic only | G | delete |
| 47 | Descriptions on output schema fields | G | delete |
| 48 | Tool not found: register in tools array | G | delete |
| 49 | MCP tools format `ServerName:tool_name` | G | delete |
| 50 | Multimodal: must set responseModalities | E | delete |
| 51 | Audio: raw PCM vs MP3; do not assume | K | delete (constraint) |

## docs-and-cli.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 52 | CLI min version 1.29.0 | E | delete |
| 53 | Search/read/list docs commands | G | delete |
| 54 | Start dev mode command | G | delete |
| 55 | Run flow command | G | delete |
| 56 | Eval flow command | G | delete |
| 57 | Run evaluation command | G | delete |

## examples.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 58 | Disclaimer: Google AI models used; patterns apply to any provider | K | delete (attribution-ish) |
| 59 | Basic text generation example | G | delete |
| 60 | Structured output example | G | delete |
| 61 | Streaming example | G | delete |
| 62 | Thinking mode example | G | delete |
| 63 | Google search grounding example | G | delete |
| 64 | Image generation: must set responseModalities | E | delete |
| 65 | Speech generation: raw PCM, not MP3 | K | delete |

## setup.md

| # | Claim | Cat | Action |
|---|---|---|---|
| 66 | Tell user setup message | G | delete |
| 67 | Empty vs non-empty workspace goals | G | delete |
| 68 | Check provider plugin installed | G | delete |
| 69 | Search for `genkit(` string | G | delete |
| 70 | Create `ai` directory | G | delete |
| 71 | Create genkit.ts template | G | delete |
| 72 | Create tools/flows dirs | G | delete |
| 73 | Create index.ts | G | delete |
| 74 | Add genkit:ui script | G | delete |
| 75 | Tell user configured | G | delete |
| 76 | Next steps and troubleshooting | G | delete |

## Summary counts

| Category | Count |
|---|---|
| R (restates code) | 0 |
| E (mechanically enforceable) | 22 |
| K (rationale/constraints/history) | 5 |
| G (irreducible guidance) | 49 |
| **Total** | **76** |

Note: R = 0 because the codebase contains no Genkit usage for the claims to restate. The single Genkit import (`src/ai/genkit.ts`) contradicts the skill's own model-selection rule (gemini-2.0-flash), so no claim restates it.
Note: K claims (5) were deleted because the stack is unused; they contain no license/attribution blocks. The disclaimer in examples.md is the closest to attribution but is not a license.