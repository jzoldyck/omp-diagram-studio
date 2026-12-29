# ISSUES.md — bugs found & fixed across break-it rounds

## Follow-up 2026-12-29
- **[FIXED] `dp-security-matrix` was a fixed starter grid** — added optional top-level matrix IR, a parametric starter, per-cell/role/component editor, matrix-aware shared ops and patch validation, used-only legend, no connectors, and JSON/HTML/SVG round-trip coverage. Browser editing, undo/redo, persistence, validation, and export are verified separately.
- **[FIXED] Structural previews could overlap connectors and drop edge labels** — routed structural graphs through the existing `routeAll` geometry, preserved schema/ER/UML zones and column-level FK anchors, and added medallion promotion arcs with wrapped starter labels. Added regression coverage for geometry, z-order, vertical schema layouts, and visible labels.
- **[FIXED] `dp-security-matrix` is a fixed starter grid, not a general cell-data editor** — resolved by D21's optional matrix IR and matrix-aware editor/ops; permissions are not stored in nodes or edges.
- **[FIXED] Remaining non-chart types used a generic graph canvas** — added dedicated structural SVG rendering for 27 types and explicit starters for graph-backed types on empty diagrams. `architecture`, `flowchart`, and `nested` retain the editable graph canvas.
- **[VERIFIED] All 41 types have explicit coverage** — focused unit tests and Chromium verification passed. Other structural previews are read-only; advanced parametric features are not fully implemented.

## Autonomous review 2026-12-29
- **[FIXED] Type selector was not wired** — added all 41 type names to IR, toolbar, palette, schemas, omp metadata validation, undo/redo.
- **[FIXED] Chart preview duplicated inspector controls** — chart mode now owns its data bar and hides graph-only inspector/pill controls.
- **[FIXED] Generic chart geometry and missing accessibility** — dedicated numeric SVG geometry for 11 chart types; added `<title>`/`<desc>`, radar polygons, polar rings/rays, waterfall carry geometry, heatmap bindings, treemap shares, pyramid trapezoids, Sankey ribbons.
- **[CLOSED] Full 41-type renderer coverage** — dedicated structural rendering, explicit starters, focused tests, and browser verification completed. Remaining limits are documented in D20 and README.md.
- **[VERIFIED] Browser polish** — five rounds passed for type switching, chart values, undo/redo, Thai long labels, reduced motion, narrow/wide viewports, and console errors. Screenshots are in `screenshots/review-*.png`.

## Round 1 (drive-through)
- **[FIXED] Inline editor never opened on trusted click** — React 19 pointer delegation worked, but the
  following `click` event moved focus away and `onBlur` cancelled the new editor instantly.
  Fix: `e.preventDefault()` on empty-canvas pointerdown before opening the editor.
- **[FIXED] Undo/redo spam count assertion** — starter load is one history entry; 5 undos rewound the
  whole starter. Test fixed to single undo/redo steps.
- **[FIXED] omp applied a node that overlapped Queue** — omp's IR was sent from a stale closure
  (`askOmp` had no `ir` dependency). Fix: `irRef` mirrors live IR; omp prompt gained a placement rule;
  fixture `add_node` uses `findFreeSlot` (overlap-aware).
- **[FIXED] localStorage read too early after apply** — 400ms debounce; dump/assert moved past 800ms.
- **[FIXED] `e5 auth→ext` transited User Store as solid** — router had no above/below detour candidates
  for H–H routes. Fix: `detourH`/`detourV` obstacle-clear routes; verifier no longer flags dashed
  transit that the render layer honors.
- **[FIXED] Drag offset math** — pointer-offset drag produced inverted/garbled positions when pointer
  moved vertically. Fix: delta-based drag (`startX/curX`).

## Round 2 (edge cases)
- **[FIXED] Long Thai label overflowed its box** — style-guide width budget added
  (`textWidthBudget`: wide/full-width char = 1em, latin 0.6em); boxes auto-grow to 480 max and
  labels >380px wrap to two lines.
- **[FIXED] Paste bullets stacked on existing nodes** — pasted nodes now walk a free-slot cursor
  with overlap checks (24px clearance).

## Round 3 (imports + exports)
- mermaid/excalidraw import verified via file chooser (5/2 nodes); standalone HTML + SVG verified
  rendered from `file://`.
- **[FIXED] vitest config reference** — `vitest/config` types; tsc clean.

## Round 4 (pixel verification)
- PNG export verified by signature + size (>10KB); dark-skin export standalone renders inverted
  palette correctly; 30-add/30-undo churn leaves 0 nodes and a lean DOM (<300 svg children).

## Known cosmetic nits (accepted, logged)
- Edge-handle circles render on every node even when unused (subtle, editorial gray ring).
- Pasted rows beyond 1400px canvas width overflow to pan-space (pan works; acceptable).
- omp live latency ~25-90s (model-dependent); status pill + cancel button cover the wait.

## Round 5 (fresh-eyes)
- **[FIXED] Tab-branch lost its parent** — second editor's Tab branched from nothing because
  `onCanvasDown` cleared selection when opening the editor. Fix: `lastAddedRef` tracks the newest
  committed node; Enter-commit also selects it, so Tab branches correctly.
- **[VERIFIED] Tidy preserves dragged pins** — dragged node keeps its exact position (toast says
  "pinned nodes kept"); only unpinned nodes re-band.
- **[VERIFIED] Tight-corridor drag** — no crash, pill stays alive, routes re-fan cleanly.

## Round 6 (drag blank-page, owner report 2026-12-26)
- **[FIXED] Page went blank while dragging across nested zones** — when one edge was the hop edge
  for ≥2 crossing pairs, pass 3 re-walked `route.hops` per pair and pushed duplicate
  `segIndexHops` entries, desyncing it from `hops`; `pathWithHops` then read `hops[i]` out of range
  (`undefined.cx` TypeError) during render, so React unmounted the whole tree. Fix: compute
  `segIndexHops` once per route after all pairs, positionally aligned with `hops`
  (`src/core/router.ts`). Regression test: dashed edge hopping 3 crossings
  (`tests/router.test.ts`).
- **[FIXED] ctrl+wheel zoom logged a console error** — React attaches wheel passively, so
  `onWheel`'s `preventDefault()` warned and the browser scrolled alongside the zoom. Fix: native
  `wheel` listener with `{ passive: false }` on the svg (`src/app/Canvas.tsx`).
- **[VERIFIED] drag repro suite** — nested-zone node/zone/L-shape/resize/elbow/overlap/zoom drags
  all render with zero console or page errors (playwright, `tests/e2e/`).
- **[FLAKY, unrelated] omp live path** — one e2e run hit a browser network console error when the
  live omp call failed; fixture-fallback runs stay clean.
- **[FIXED] Browser blank on AI/API-built diagrams** — App boot only read localStorage; without
  `?file=` it never fetched the server's default live file, so a diagram built via
  `POST /api/ir/patch` (owner-as-user session) showed an empty canvas with starters. Fix: hydrate
  `/api/ir` + SSE on boot when the server live file is non-empty (server content wins; empty
  server file keeps offline localStorage work). E2E covered by `tests/e2e/user-journey.ts`
  phase 1 (no `?file=`, live content + no starters).
- **[FIXED] verifier rule 5 false "should render dashed"** — Canvas/export dash routes whose
  `dashedTransit` is set, but verifyGeometry still flagged them (`r5:e11,e12` on the migration
  diagram). Fix: drop the second rule-5 flag; render layer owns the dashed styling.
- **[FIXED] PNG export cropped to ~386×300** — exported SVG had only a `viewBox`; `<img>`-based
  rasterization fell back to the 300px intrinsic default. Fix: emit explicit `width`/`height`
  on the SVG root (`src/app/export.ts`); PNG now 2360×1832 for the same diagram.
- **[FIXED] drive.spec collided with the live canvas** — it drove the shared default live file;
  with hydration it now loads someone's real diagram. Fix: drive runs on its own scratch file
  (`/tmp/omp-drive-e2e.json`, deleted per run) via `?file=`; journey does the read-only default
  hydration check + a full editing round on its own scratch.
