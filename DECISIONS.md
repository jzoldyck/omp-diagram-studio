# DECISIONS.md — omp-diagram-studio

Architecture decisions and tradeoffs. Newest entries at the top of each section.

## D21 — Parametric DP matrix uses optional matrix IR and matrix-aware ops

**Context (2026-12-29).** The DP security matrix reference requires explicit per-cell values, levels, focal state, colors, and a legend. Permissions must not be encoded as graph edges or connectors.

**Decision:** add optional top-level `DiagramIR.matrix` data with stable role/component IDs and cells keyed by `componentId`/`roleId`. Matrix editing uses matrix-aware `GraphOp`s in the existing reducer, undo/redo, persistence, export, and omp patch-validation paths. Legacy graph IR and other diagram types remain compatible; the old fixed matrix demo has a normalization fallback.

**Consequences:** the matrix starter and editor are parametric, with 2–6 roles, 2–14 components, one optional focal cell, used-only legend, and no connectors. Other structural previews remain read-only.

## D20 — Structural type coverage uses dedicated SVG plus explicit graph starters

**Context (2026-12-29 follow-up).** The remaining 30 non-chart types previously fell through to the generic graph canvas without type-specific visual grammar.

**Decision:** add dedicated structural SVG rendering for 27 types, retain the editable graph canvas for `architecture`, `flowchart`, and `nested`, and provide explicit starters for graph-backed types when selection occurs on an empty diagram. Existing content and pinned positions are never rewritten by type selection.

**Limits:** structural previews are read-only. The implementation covers the core visual grammar of each type but not every advanced parametric feature in the type references. All 41 types therefore have verified rendering or explicit starter coverage, not a claim of complete feature parity with every reference.

## D19 — Chart coverage is explicit, not a claim of 41 renderers

**Context (2026-12-29 review follow-up).** The first chart pass used generic shapes for 11 chart types and did not provide accessible chart descriptions. That was not sufficient for diagram-design fidelity.

**Decision:** `DIAGRAM_TYPES` declares all 41 visual types. The 11 numeric chart types use dedicated SVG rendering; the structural coverage is recorded in D20.

**Chart renderer requirements:** numeric values come only from `meta.series`; empty data shows an explicit message; SVG includes `<title>` and `<desc>`; radar uses polygon grid rings and polar uses circular rings with value rays/markers; waterfall uses signed running totals; heatmap uses row/column/value bindings; treemap includes `data-share`; pyramid uses proportional trapezoids; Sankey uses filled ribbons.

**Consequences:** chart and structural coverage are verified separately; advanced type-reference features remain documented limitations.

## D17 — 41-type coverage: extend the existing IR graph, do not build 41 renderers

**Context (2026-12-29 autonomous review).** The app declares only 7 DiagramType values and has 4 starters. The `diagram-design` skill defines 41 visual types. A full type-specific renderer for every type would duplicate the editorial graph editor and risk breaking pinned layouts.

**Options considered**
1. 41 dedicated renderers — rejected: too large, duplicates graph editing, violates smallest complete surface.
2. One generic renderer for all types — rejected: sequence lifelines, flowchart shapes and charts need different visual grammar.
3. Keep the current graph canvas and add purpose-built renderers for the numeric chart family plus a working type picker — chosen.

**Decision:** keep Diagram IR v1 compatible and use the existing nodes/zones/edges as the canonical editable model for graph diagrams. Declare all 41 visual types in the selector and IR schema, but implement dedicated SVG rendering only for the numeric chart family (`bar`, `waterfall`, `line`, `scatter`, `heatmap`, `treemap`, `radar`, `polar`, `pyramid`, `venn`, `sankey`). Other types remain selectable metadata and editable graph layouts, not claims of dedicated diagram-design renderer support.

**Consequences:** existing pinned node positions and omp graph patches remain valid. New type metadata is additive. Chart types need numeric fields and cannot be treated as ordinary graph nodes without a clear data shape.

## D18 — Diagram type selector: compact toolbar select

**Context.** Users need to choose a visual type without losing the canvas or discovering a hidden command.

**Options considered:** compact toolbar select; left type rail; command-palette-only. Mockups are in `mockups/d-type-picker.html`, `mockups/e-type-rail.html`, and `mockups/f-type-palette.html`.

**Decision:** compact toolbar select, with the existing command palette also exposing type changes. It is the smallest working interaction and preserves the canvas-first layout.

**Consequences:** changing type updates metadata and may apply a deterministic layout only when the user explicitly chooses a layout action. It never silently moves pinned nodes.

## D1 — Canvas & rendering: custom pure-SVG renderer (no canvas lib)

**Options considered**
1. **ELKjs / dagre for layout** — excellent automatic layered layouts, but they *own* positions. Our product's core value is human-dragged, position-pinned layouts with AI patches that preserve pins. Forcing positions back into ELK would fight the product (and ELK ignores editorial pinning entirely). Also no support for our 6-rule connector masks/fanning.
2. **Excalidraw / tldraw embed** — generic freeform drawing; explicitly in DO NOT BUILD. Their connector routing is diagonal/bezier, not editorial orthogonal with label masks.
3. **React Flow** — good pan/zoom + node drag primitives, but its default edge routing is bezier; implementing the 6-rule router inside React Flow's edge model is harder than owning the SVG layer ourselves. Also heavyweight chrome.
4. **Custom SVG canvas (chosen)** — full control over routing, masks, attach-point fanning, z-order (arrows → nodes → labels), and 60fps drag reroute via requestAnimationFrame + memoized route cache. Pan/zoom via viewBox transform on a `<g>` wrapper.

**Decision:** custom SVG scene graph in React. Layout *suggestions* (Tidy) come from our own deterministic tidy algorithm (banded columns by role/zone, 4px grid) — not a graph lib.

## D2 — Router: channel-based Manhattan router with bridge hops (custom)

The 6 rules demand more than A*/visibility-graph give out of the box (attach-point fanning ≥12px, label masks with 6–10px gap, dashed transit exception). Algorithm:

1. **Port selection:** per edge, choose source/target sides by relative direction (vertical-dominant → top/bottom ports; horizontal-dominant → left/right).
2. **Attach-point fanning:** per node side, N connectors get evenly spaced points at `L·k/(N+1)` (≥12px apart, 8px floor for small boxes).
3. **Routing:** Manhattan path with r=8 rounded bends (`Q` curves). Primary channel: midline between nodes, offset per parallel edge ≥12px (per-edge channel index × 12).
4. **Obstacle avoidance:** nodes are obstacles; route around via simple detour search (3 candidate routes: midline, above, below / left, right — pick first collision-free; fallback = dashed transit when geometrically unavoidable, per rule 5).
5. **Bridge hop:** unavoidable crossing between two edges → the *less important* edge (dashed/secondary) gets an `a 8,8` arc hop at the crossing.
6. **Label placement:** center of the longest straight segment, mask rect 6–10px above the stroke (never touching), never overlapping a node.

Verifier re-checks all 6 rules after every render (unit tests + live Inspector).

## D3 — State model: immutable IR + undoable graph ops

Single source of truth = Diagram IR (JSON). All mutations (human or AI) are typed graph ops (`add_node`, `update_node`, `move_node`, `add_edge`, …) applied through one reducer → trivial undo/redo, trivial AI diff preview, trivial persistence. AI patches = arrays of the same ops, validated against the schema, then applied. Pinned coordinates only move via explicit `move_node` ops.

## D4 — OMP bridge: spawn `omp -p --mode json --output-schema <file>` per request

- Local Node server (also serves the built app + static assets) spawns `omp` as child process.
- Flags: `-p --mode json --output-schema <tmpfile> --output-schema-mode permissive --max-time <n> --no-skills --no-extensions --cwd <workspace>`.
- Prompt embeds: current IR + instruction + (optional) `@file` refs. Response must be `{ops: [...], notes?: string}` per schema.
- Validate/repair: JSON.parse → schema-lite validator → coerce/repair → reject unknown fields → apply as graph ops with undo. Timeout via `--max-time` + server-side kill; cancel via child.kill().
- Fixture/replay mode when `omp` is unauthenticated: deterministic canned responses keyed by prompt intent, so the whole pipeline is testable offline. Live smoke test only if `omp -p "hi"` succeeds cheaply.
- Read-only guarantee: we never pass tools (`--no-tools` if the user hasn't opted into tool use), never ask omp to write to the workspace; context comes from `--cwd` + `--add-dir` + `@file` reads the model can do in print mode. `--max-cost` capped at small value.

## D5 — Offline-first: everything except OMP runs local

No network fonts required at runtime (system fallbacks; optional Google Fonts link in exported HTML per skill template). Exports work without omp. All state in localStorage + project JSON files via server file dialogs (local only).

## D6 — Build stack: Vite + React 19 + TypeScript (strict)

Boring, fastest tooling, zero-warning build. Tests: Vitest (unit) + Playwright (E2E). Bun available but npm/Vite is the default path for ecosystem stability. Server: plain Node http + `tsx` — no framework (tiny surface: static files, /api/omp, /api/files).

## D7 — Typography & theme: load skill tokens as CSS vars, dual skin

Light default from style-guide.md; dark drafting skin via inversion rule (rgba ink↔paper swap, brighter accent). Fonts: bundle via Google Fonts link with local fallbacks (Instrument Serif / Geist / Geist Mono). No shadows anywhere; hairline rules only.

## D8 — Persistence: localStorage autosave + explicit JSON save/load via server

Autosave debounced 400ms. File ops (open/save) through local server endpoints with default dir = project folder /workspaces — keeps "local-first" honest.

## D9 — Geometry verifier: our own `verifyGeometry` module (skill ships no verify-geometry.py)

The skill directory has no `scripts/verify-geometry.py` (checked). We implement the 6-rule checker in TS (shared by unit tests, live Inspector, and export-time gate) and reuse the skill's `self_check.py` for exported HTML sanity in Deliver.

## D10 — Zones: max 3 per diagram (skill rule), rendered pre-arrows

Zone = dashed hairline rect + eyebrow label on paper mask. Z-order fixed: paper → dots → zones → arrows → nodes → labels-on-top.

## D11 — AI patch preview: diff list + per-op accept/reject

Preview panel lists ops as human-readable sentences; Accept All / Reject All / per-op toggle. Applying constructs undo entry. Pinned nodes keep coordinates unless op says `move_node`.

## D12 — Quick-draft input: type-to-add + bullet paste + Tab/Enter branching

Canvas is keyboard-first: typing opens inline node editor at mouse position (or focused node); Enter commits + branches; Tab commits + child; paste multiline → one node per line (with `-` bullets stripped, `:` sublabels split).

## D14 — OMP output parsing: NDJSON yield extraction (verified live)

`omp -p --mode json --output-schema <file>` streams NDJSON session events; the patch arrives inside the
`yield` tool event (`tool_execution_end.result.details.data`). Verified live against omp v19.8.9:
prompt → schema-constrained yield → `extractYieldData()` → validatePatch → applyOps — 1 op applied,
0 rejected, ~33s round trip with `--thinking low`. Fallback `extractJson()` still handles fenced/plain
JSON for other output shapes. Live auth confirmed; fixture mode remains for offline/unauthenticated runs.

## D15 — `ompAvailable()` must await child close

`spawn(...).exitCode` read synchronously is `null` before close — first version silently returned false
while omp was authenticated. Fixed with `spawnCollect()` Promise. Lesson: any spawn-based availability
probe must wait for `close`.

## D13 — Mermaid/Excalidraw import: minimal, offline, in-app

Mermaid flowchart subset parser (nodes `A[...]`, edges `-->|label|`) + `.excalidraw` JSON subset (rectangles, arrows, text). No web fetch. SKILL scripts are Python and reference-only; we implement tiny TS parsers.

## D16 — Chrome direction chosen (mockups in mockups/)

Mockup A (quiet drafting table, canvas ≥85%, 44px hairline toolbar + status pill) > B (split outline+canvas —
splits attention, fights canvas-as-hero) > C (palette-only — too spartan, roles/inspector undiscoverable).
A is the build target; palette remains the floating layer inside A.
