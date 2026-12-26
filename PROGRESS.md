# PROGRESS.md — omp-diagram-studio

> Original local-first web app for quick-draft editorial diagrams with human-in-the-loop layout control and OMP AI integration.
> Resume point: read this file first after any restart.

## Environment (preflight 2026-12-25)

| Tool | Status |
|---|---|
| Node | v24.14.1 ✅ |
| Bun | 1.3.14 ✅ |
| npm | 11.11.0 ✅ |
| Python | 3.12.3 ✅ |
| omp CLI | v19.8.9 at ~/.bun/bin/omp ✅ (`--print`, `--mode=json`, `--output-schema` supported) |
| Playwright | 1.66.1 (npx) ✅ — Chromium browsers installed? TBD in Phase 4 |
| Disk | 1.3T free ✅ |
| diagram-design skill | Installed at ~/.agents/skills/diagram-design (v2.6, 41 types, full style guide + type refs read) |

### omp CLI findings (verified from `omp --help`)
- Headless: `omp -p --mode json --output-schema <schema> "prompt"` — schema-constrained yield, exit 4 on violation.
- Session: `--session-id <uuid>`, `--session-dir`, `-c/--continue`, `--no-session`.
- Scope: `--cwd <dir>`, `--add-dir <dir>` (repeatable), `--no-lsp`, `--no-skills`, `--no-context-files`.
- Safety: `--no-tools` (no MCP/extensions/tools), `--tools <list>`, `--max-time`, `--max-cost`, `--offline`.
- Output modes: `text` (default) / `json` / `rpc` / `acp` / `rpc-ui`.

### Skill doctrine embedded in the app
- 6 mandatory connector rules (rounded orthogonal r=8, label mask gap 6–10px, no overlaps/bridge hop,
  fan-out attach ≥12px, reroute around non-endpoint boxes / dashed transit, label mask never under a later node).
- Editorial node roles: focal (1–2), backend, store, external, input, optional, security.
- Tokens: paper #f5f5f5, ink #2d3142, muted #4f5d75, soft #7a8399, accent #eb6c36, link #2e5aa8; dark skin inverted.
- Fonts: Instrument Serif (title), Geist (node names), Geist Mono (sublabels/eyebrow/arrow labels).
- Complexity budget: 9 nodes / 12 arrows / 2 focal; soft nudges only.
- Export: single self-contained HTML with inline SVG; accessible SVG contract (role=img, prefixed title/desc).

## Work plan
- Phase 1: DECISIONS.md, IR schema, Prototype A (router+drag+geometry checker), Prototype B (omp bridge). Verify.
- Phase 2: DESIGN.md + 3 chrome mockups, pick one.
- Phase 3: Build the app (Vite+React+TS, SVG canvas, local bridge server).
- Phase 4: unit tests, Playwright drive-through, screenshots, 5+ break-it rounds.
- Deliver: startup script, sample exports, README, ISSUES/NEEDS_HUMAN.

## Done (2026-12-25)
- Phase 1: DECISIONS.md (D1–D16), IR schema, Prototype A (router + 6-rule verifier, self-test green),
  Prototype B (omp bridge validated live against omp v19.8.9 — yield-patch extraction, fixture mode).
- Phase 2: DESIGN.md + 3 chrome mockups → direction A (quiet drafting table).
- Phase 3: full app (Vite+React+TS, custom SVG canvas, OMP drawer, Inspector pill, tidy, skins,
  HTML/SVG/PNG/JSON export, Mermaid/Excalidraw import, paste-bullets, starters, localhost server).
- Phase 4: 40 unit tests green; E2E drive-through PASS (screenshots 01–13); break-it rounds 1–5 PASS;
  live omp round-trip verified through the real server (/api/omp → omp → patch applied).
- Deliver: start.sh, samples/ (html+svg+png, self_check OK), README, ISSUES.md.

## Known issues
- See ISSUES.md (all findings fixed across rounds; cosmetic nits documented there).
- Live omp latency 25–90s (model-dependent) — covered by status pill + cancel.
