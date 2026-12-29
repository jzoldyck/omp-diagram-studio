# PROGRESS.md — omp-diagram-studio

> Original local-first web app for quick-draft editorial diagrams with human-in-the-loop layout control and OMP AI integration.
> Resume point: read this file first after any restart.

## 2026-12-29 per-cell DP security matrix

- Implemented optional top-level `matrix` IR with backward-compatible normalization and matrix-aware shared ops.
- Replaced the fixed matrix starter with an explicit parametric example and added a dedicated editor for roles, components, cells, colors, focal state, and `none_label`.
- Added focused IR/edit/validation/renderer/export tests and updated D21/README/ISSUES.
- Verified typecheck, 53 focused tests, production build, and Chromium matrix editing/persistence/export.

## Environment (preflight 2026-12-29)

| Tool | Status |
|---|---|
| Node | v24.14.1 ✅ |
| npm | 11.11.0 ✅ |
| Playwright | 1.66.1 ✅; Chromium 161 cached ✅ |
| Disk | 2.4T free ✅ |
| Git | main @ a0da20d; pre-existing `src/app/App.tsx` modification preserved ✅ |
| diagram-design | v2.6.33 installed; default style tokens + no project marker/profile detected |
| omp CLI | previously verified v19.8.9; not invoked during this review |

Baseline before edits: `npm run typecheck` passed; `npm test` passed 9 files / 81 tests; `npm run build` passed.

## 2026-12-29 visual-type follow-up

- Added dedicated structural SVG rendering for 27 non-chart types and explicit starters for graph-backed types on empty diagrams.
- Retained the editable graph canvas for `architecture`, `flowchart`, and `nested`; existing pinned content is preserved when switching types.
- Added focused type-family tests and Chromium coverage for all 41 types.
- Verified: typecheck, 38 focused tests, production build, and Chromium type rendering/accessibility/undo-redo checks passed.
- Remaining limits: structural previews are read-only; advanced parametric features from individual type references are not fully implemented.

## 2026-12-29 autonomous review plan

- [x] Preflight and source/reference review
- [x] Architecture/risk review and D17/D18 decisions
- [x] Three genuinely different type-picker mockups and selection rationale
- [x] Implement smallest complete type/render/interaction/export gaps
- [x] Focused tests + typecheck + build
- [x] Five browser polish rounds with screenshots and edge cases
- [ ] Documentation, selective commit, process cleanup

## 2026-12-29 verified result
- `npm run typecheck`: passed.
- `npm test`: 10 files / 85 tests passed.
- `npm run build`: passed.
- `npx tsx tests/e2e/review-polish.ts`: five rounds passed; Thai labels, reduced motion, viewports, keyboard undo/redo, and console checks passed.
- All 11 chart types rendered in headless Chromium with `<title>` and `<desc>`; screenshots saved.
- Follow-up completed: all 41 types have verified rendering or explicit starter coverage; advanced type-reference feature parity remains limited as documented in D20.

## Existing completed work (2026-12-25)

- Phase 1: DECISIONS.md, IR schema, router + geometry verifier, omp bridge.
- Phase 2: original three chrome mockups; direction A chosen.
- Phase 3: Vite+React+TS app, SVG canvas, OMP drawer, inspector, tidy, skins, exports, imports, starters, localhost server.
- Phase 4: unit/integration tests and E2E drive-through; prior rounds recorded in ISSUES.md.
