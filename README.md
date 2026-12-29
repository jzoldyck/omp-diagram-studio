# omp-diagram-studio

**One-sentence idea:** a local-first web app for quick-draft editorial diagrams — you sketch structure (type, drag, pin), the app keeps every connector publication-ready (rounded orthogonal routing with label masks), and [`omp` (oh-my-pi)](https://github.com/can1357/oh-my-pi) AI co-edits via structured graph patches without ever destroying your manual layout.

![omp-diagram-studio canvas](screenshots/02-starter-loaded.png)

<details>
<summary>More screenshots (OMP patch review &amp; dark mode)</summary>

![OMP co-edit patch review](screenshots/10-omp-result.png)
![Dark skin](screenshots/07-dark-skin.png)

</details>

## Visual-type coverage (2026-12-29)

The toolbar `TYPE` selector exposes all 41 `diagram-design` visual-type names.

- Dedicated numeric SVG renderer: `bar`, `waterfall`, `line`, `scatter`, `heatmap`, `treemap`, `radar`, `polar`, `pyramid`, `venn`, and `sankey`.
- Dedicated structural SVG renderer: `it-current-state`, `sequence`, `state-machine`, `er`, `timeline`, `swimlane`, `quadrant`, `loop`, `tree`, `org-chart`, `layer-stack`, `gantt`, `high-level`, `process`, `medallion`, `data-flow`, `dp-integration`, `dp-security-matrix`, `fishbone`, `wardley`, `kanban`, `user-journey`, `deployment`, `dependency`, `uml-class`, `story-map`, and `db-schema`.
- Existing editable graph canvas retained for `architecture`, `flowchart`, and `nested`; their nodes, zones, edges, pins, routing, and exports remain available.
- Empty graph-backed diagrams load an explicit type-appropriate starter when the type is selected. Selecting a type never rewrites existing pinned content.
- All SVG exports include accessible `<title>`/`<desc>`. Structural renderers render saved IR content; predefined starter labels and values remain part of the starter example.
- Structural previews are read-only except `dp-security-matrix`, which has a dedicated per-cell editor. Full node/zone/edge editing, pinned dragging, tidy, and the graph inspector remain available on the existing graph canvas. Advanced parametric features from other type references (for example UML relationship marker vocabulary and full Wardley movement semantics) are not implemented.
+
+### DP security matrix editor
+
+Select `dp-security-matrix` on an empty diagram to load an explicit starter backed by optional top-level `matrix` IR data. The editor supports 2–6 ordered roles, 2–14 ordered components, stable IDs, role codes, component hints/colors, and cells keyed by `componentId`/`roleId`. Cell values use `full | rw | read | none`, with optional `sub`, `#RRGGBB` color, and at most one `focal` cell. Omitted cells render `none_label` (default `No access`). The renderer emits no connectors and shows a legend only for levels in use.
+
+Matrix edits use matrix-aware `GraphOp`s through the same undo/redo, autosave/localStorage, server IR, JSON/HTML/SVG export, and omp patch-validation paths as graph edits. Existing IR v1 diagrams remain valid; the legacy fixed matrix demo can be normalized without storing permissions in nodes or edges.

## Quick start

Requirements: Node.js 22+ (24+ recommended). Optional: [`omp`](https://github.com/can1357/oh-my-pi) CLI for live AI co-editing (all drafting, routing, tidy, theming, and export work 100% offline without `omp`).

### Option A — Install directly into `omp` (no `git clone` needed)

```bash
omp plugin marketplace add jzoldyck/omp-diagram-studio
omp plugin install omp-diagram-studio@omp-diagram-studio
```

Then in any `omp` session, ask it to open `omp-diagram-studio` and draw/edit a diagram — `omp` will build and start the local server on-demand (`http://127.0.0.1:4177`) directly from its plugin cache and sync live via SSE.

### Option B — Clone and run standalone

```bash
git clone https://github.com/jzoldyck/omp-diagram-studio.git
cd omp-diagram-studio
npm install
./start.sh          # builds (if needed) + serves http://127.0.0.1:4177
./start.sh build    # force rebuild
npm test            # 58 unit + integration tests
npx tsx tests/e2e/drive.spec.ts   # full E2E drive (needs the server running + playwright chromium)
```

By default the server binds `127.0.0.1` only (`HOST=127.0.0.1,<lan-ip>,<tailscale-ip> ./start.sh` is supported for trusted private interfaces; `0.0.0.0` and `::` are refused). It serves the built UI and these local endpoints: `/api/omp` (bridge), `/api/export` (html/svg/json/png handoff), `/api/files` (read-only directory browser), `/api/ir` + `/api/ir/patch` (server-backed Diagram IR files), `/api/events` (SSE live sync), `/api/sessions` (Orca/OMP session browser), and `/api/html/{inspect,open,save}` (in-place HTML ADR round-trip).

## Live-sync IR files (`.studio-live.json`)

The studio can keep the diagram in a server-backed JSON file so any client (browser, CLI, agent) edits the same IR live:

- Open the UI with `http://127.0.0.1:4177/?file=/path/to/diagram.json` (or `?open=`). The UI loads `GET /api/ir?file=…`, subscribes to `GET /api/events?file=…` (Server-Sent Events), saves local edits back via debounced `PUT /api/ir` (~400 ms), and keeps a `localStorage` backup for offline use. `OPEN JSON` in the toolbar loads a local `.json` Diagram IR file via the browser file picker.
- Without `?file=` the default file is `<project>/.studio-live.json`. A `?file=` path must end in `.json` and live under the project folder, `$HOME`, or `/tmp`.
- Every `PUT /api/ir` and `POST /api/ir/patch` writes atomically and broadcasts an `ir_update` SSE event; external writes to the file are also pushed (fs.watch, self-writes suppressed by content hash).
- Agents/CLIs edit via `POST /api/ir/patch` with `{ ops, notes }` — the same validated graph-op vocabulary as the omp bridge; pinned nodes stay put unless explicitly moved.

## Enterprise Nested Architecture & HTML ADR Round-Trip (`v1.2.0`)

Designed to pair directly with the **`diagram-design`** skill for human-in-the-loop editing of real architecture documents (e.g. multi-section HTML ADRs):

- **Multi-level nested & L-shaped containers (up to depth 6)** — `parent` hierarchy on zones, **seamless L-shaped containers** (`cutout: { corner: 'top-left'|'top-right'|'bottom-left'|'bottom-right', w, h }` → `┘ └ ┐ ┌` with rounded `r=8` corners and an interactive canvas elbow drag handle) plus arbitrary orthogonal polygon zones (`points`), right-aligned namespace/metadata tags (`meta`), monochrome `diagram-design` icons (`azure`, `kubernetes`, `github`, `users`, `lock`, …), drag a container header to move the container and all nested children together (skipping nodes outside the L-shape cutout!), or resize with the bottom-right handle.
- **Migration & lifecycle semantic statuses** — `active` (sage), `target` (dashed blue), `proposed` (warm amber), `retiring` (dashed red) on both nodes and zones, with an automatic horizontal bottom legend strip in export (`SKILL.md §6`).
- **Container-attached & bidirectional arrows** — connect edges to/from containers as well as leaf nodes, toggle bidirectional `<-->` arrows, and override source/target port sides (`auto|left|right|top|bottom`) from the contextual Inspector bar.
- **HTML ADR Round-Trip (passes `diagram-design/scripts/self_check.py`)** — open any `.html` file via `OPEN HTML` or `/?html=/path/to/Architecture-Design.html` (lossless if embedded `<!-- omp-diagram-ir:v1 ... -->` comment exists, or automatic SVG-to-IR heuristic extraction for existing `<svg>` files), refine layout visually, and click **`SAVE HTML`** (`⌘/Ctrl+S`) or run `npm run diagram -- save-html --html ...` to patch ONLY that diagram block back in-place without touching surrounding ADR prose or adding any `<script>` tags.
- **Detail budget modes** — toggle `DETAIL: BALANCED` (≤9 nodes) vs `DETAIL: FAITHFUL` (≤24 nodes, nested zoned enterprise topologies per `diagram-design/references/output-spec.md`).

### CLI

```bash
npm run diagram -- read --file /tmp/demo.json
npm run diagram -- reset --file /tmp/demo.json --title "Fresh diagram"
npm run diagram -- patch --file /tmp/demo.json --ops '[{"op":"add_node","id":"cli","label":"From CLI","x":400,"y":400}]'
npm run diagram -- export --file /tmp/demo.json --format html --out /tmp/demo.html
npm run diagram -- open-html --html /path/to/Architecture-Design.html
npm run diagram -- save-html --html /path/to/Architecture-Design.html
# add --url http://127.0.0.1:4177 to target a different local server instance
```

## REDRAW · DESIGN (diagram-design alignment)

Toolbar button **REDRAW · DESIGN** (palette: "Redraw with diagram-design (omp)", shortcut `R` / `⌘/Ctrl+Alt+R`) opens the OMP drawer pre-filled with an instruction that encodes the diagram-design editorial output spec: mandatory zoning above 9 nodes, role/status vocabularies, detail-aware naming, the detail-budget degrade ladder, and a fidelity ledger in `notes`. You still review every proposed op (APPLY/DISCARD) — nothing is applied automatically, and pinned nodes stay put. Pair it with the Session selector (Orca chat / OMP resume) to redraw with your chat-session and project context in mind.

## Linked sessions in ASK OMP

The OMP drawer has a Session selector: **Fresh** (spawn a new `omp -p` run, default), **Orca session** (send the prompt to a linked Orca chat via `orca agent send/wait/read`; the agent either returns a JSON patch or applies it live through `/api/ir/patch`, detected via SSE), and **OMP resume** (`omp -p --resume <sessionId>`). Sessions are listed from `orca agent list --json` and `~/.omp/agent/sessions/*/*.jsonl` (newest 30, 8 KiB preview each) by `GET /api/sessions`.

## How omp integration works

1. You open the OMP drawer (ASK OMP / `O` in the palette), type an instruction, optionally add `@file` or `/workspace/dir` context.
2. The local server spawns `omp -p --mode json --output-schema <patch-schema> --output-schema-mode permissive --max-time 120 --no-skills --no-extensions --no-lsp --thinking low` with a prompt that embeds the current IR, the op vocabulary, the editorial budget, a pinned-node preservation rule, and a no-overlap placement rule.
3. omp responds with a schema-constrained `yield` patch; the server extracts it from the NDJSON stream (`extractYieldData`), validates/repairs every op (`validatePatch`), and streams it back.
4. The UI shows the proposed ops as human-readable sentences with per-op accept/reject checkboxes. APPLY runs them through the same reducer as your manual edits (one undo entry). Pinned nodes never move unless you explicitly ask for a re-layout.
5. Offline / unauthenticated: a deterministic fixture mode (`runFixture`) drives the identical pipeline, so everything except live model calls works with zero network.

All drafting, auto-routing, tidy, theming, and exports work **100% offline**.

## Keyboard shortcuts

| Key | Action |
|---|---|
| type anywhere | inline node editor at pointer |
| Enter (on selection) / double-click / `RENAME` | rename selected node inline |
| Enter (new node) | commit node (selects it) |
| Tab | commit node + connect from the last added/selected node |
| Esc | cancel editor / close drawer / close palette |
| arrows | nudge selected node on the 4px grid |
| 1–7 | set role on selection (focal, backend, store, external, input, optional, security) |
| ⌘/Ctrl+D | duplicate node |
| Del / Backspace | delete node (+ its edges) |
| ⌘/Ctrl+K | command palette |
| ? | keyboard & mouse cheatsheet |
| R · ⌘/Ctrl+Alt+R | REDRAW · DESIGN preset (opens omp drawer pre-filled) |
| ⌘/Ctrl+Z / ⇧⌘Z | undo / redo |
| T | tidy layout (re-bands unpinned nodes; pins kept) |
| F | fit to view |
| ⌘/Ctrl+E | export standalone HTML |
| paste multiline | one node per line, `-` bullets stripped, `label: sublabel` split |

Mouse & touch: drag empty paper (or hold `Space` / toggle `PAN` / middle-click) to pan; `wheel` / `Shift+wheel` to scroll vertically & horizontally; `⌘/Ctrl+wheel`, 2-finger pinch, or bottom-left `− / 100% / +` buttons to zoom; drag nodes/zones to move (auto-pin ◉), drag right-edge dot to connect port-to-port. Use **FILE ⌄ → NEW DIAGRAM** (or `/?new=1` / `POST /api/ir/reset`) to clear `.studio-live.json` and start a blank diagram.

## Export formats

- **HTML** — self-contained editorial page (Instrument Serif title, inline SVG, accessible `role="img"` + prefixed `<title>/<desc>`), passes the diagram-design `self_check.py`.
- **SVG** — the bare diagram `<svg>` (export drops chrome by design).
- **PNG** — client-side render (2× scale).
- **JSON** — the canonical Diagram IR (v1 schema in `schemas/diagram-ir.schema.json`); loadable via `/api/open`.
- **Import** — Mermaid flowchart subset (`.mmd`) and Excalidraw JSON (rectangles/labels/arrows).

## Strengths (honest)

- The signature moment works end-to-end and is verified by E2E: sketch 6 nodes in seconds, drag while connectors re-fan with zero collisions, accept an omp patch without losing pins.
- The 6 connector rules are enforced by the same code in three places (live Inspector pill, unit tests, export render), not by screenshots.
- Local-first: no API keys, no accounts, no telemetry; server binds localhost only.
- omp bridge is schema-validated, repair-tolerant, cancellable, and has a replay/fixture mode for CI and offline use.

## Weaknesses (honest)

- The router is heuristic (candidate detours, channel offsets), not a full A*/visibility solver. Dense ad-hoc layouts (15+ crossing edges) can still fall back to the dashed-transit exception rather than finding a clever weave.
- omp live latency is model-dependent (25–90 s observed). The status pill and cancel button cover it, but it is not "instant".
- Tidy is role-banded, not force-directed; unusual role mixes produce sparse bands.
- Node boxes auto-grow visually but the stored IR width stays 160/480 — exported HTML recomputes the same way, so this is consistent, yet editing a wrapped label back to short text leaves the wider box until re-tidy.
- Thai/CJK labels use the style-guide width budget (1em/wide char) plus a fallback font; exact glyph metrics differ per platform, so very long labels rely on the two-line wrap.

## Files of interest

- `src/core/ir.ts` — Diagram IR + graph-op reducer + undo inversion
- `src/core/router.ts` — orthogonal router, fanning, hops, label masks, 6-rule verifier
- `src/core/omp-bridge.ts` — patch validation/repair, JSON salvage, fixtures, prompt builder
- `src/server/main.ts` + `src/server/omp-spawn.ts` — localhost server + omp spawn
- `src/app/` — Canvas, OmpPanel, App shell, MatrixEditor, skin, tidy, import, export, starters
- `schemas/` — IR + patch JSON Schema
- `samples/` — app-generated exports (html/svg/png)
- `screenshots/` — full E2E visual log of every state

## License

[MIT](LICENSE)
