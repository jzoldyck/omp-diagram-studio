# ISSUES.md — bugs found & fixed across break-it rounds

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
