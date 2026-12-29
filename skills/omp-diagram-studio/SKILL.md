---
name: omp-diagram-studio
description: Co-edit local editorial and enterprise nested architecture diagrams live in omp-diagram-studio via structured JSON graph patches (/api/ir, /api/ir/patch, /api/export) and HTML ADR round-trips (/api/html/open, /api/html/save), fully compatible with the diagram-design skill while preserving human-pinned layouts. Use when the user asks to create, edit, sync, human-in-the-loop refine, or export a diagram in omp-diagram-studio or patch an SVG diagram inside an HTML ADR document.
license: MIT
metadata:
  version: "1.6.0"
---

# omp-diagram-studio

Co-edit diagrams live with the user inside a local **omp-diagram-studio** browser canvas without destroying their manual layout. Output is 100% compatible with the **`diagram-design`** skill (accessible `<svg>` with `<title>` first child, 4px grid, editorial skins, monochrome icons, orthogonal routing, bottom legend strip, zero extra `<script>` tags so `diagram-design/scripts/self_check.py` passes cleanly).

## 1. Check or start the local studio server (on-demand)

Default URL is `http://127.0.0.1:4177` (override with `$STUDIO_URL` if the user runs on another port or LAN IP).

```bash
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/health"
```

- If reachable, it returns `{"ok":true,"omp":...}` — reuse the running server.
- If unreachable (and the user asked to open, create, or edit a diagram in the studio), start it **on-demand** directly from this plugin's root folder (two directories above this `SKILL.md`, where `package.json` and `src/server/main.ts` live):
  - **macOS / Linux / WSL2**:
    ```bash
    cd "<plugin-root>"
    [ -f dist/index.html ] || ./node_modules/.bin/vite build
    nohup ./node_modules/.bin/tsx src/server/main.ts >/tmp/omp-diagram-studio.log 2>&1 &
    ```
  - **Windows (PowerShell)**:
    ```powershell
    Set-Location "<plugin-root>"
    if (!(Test-Path dist/index.html)) { npm run build }
    Start-Process -NoNewWindow npm -ArgumentList "run","serve"
    ```
  - Poll `GET http://127.0.0.1:4177/api/health` for a few seconds until ready, then tell the user to open `http://127.0.0.1:4177`.
- **Stopping**: The server is on-demand only (never auto-starts on boot). When the user asks to stop/close the studio, stop only the `src/server/main.ts` process listening on port 4177.

## 2. Human-in-the-loop HTML ADR round-trip (compatible with `diagram-design`)

When the user has an HTML document containing an inline `<svg>` diagram (for example, an Architecture Design / ADR doc generated with the **`diagram-design`** skill):

1. **Open the HTML diagram in the Studio**:
   ```bash
   # Via API (or CLI: npm run diagram -- open-html --html /path/to/Architecture-Design.html)
   curl -fsS -X POST "${STUDIO_URL:-http://127.0.0.1:4177}/api/html/open" \
     -H "Content-Type: application/json" \
     -d '{"path":"/path/to/Architecture-Design.html","loadIntoLive":true}'
   ```
   - Give the user the direct browser URL:
     `http://127.0.0.1:4177/?html=/path/to/Architecture-Design.html`
   - If the HTML already contains an embedded `<!-- omp-diagram-ir:v1 ... -->` comment, extraction is **lossless**.
   - If it is a raw `<svg>` without an IR comment, the server runs the SVG-to-IR extractor to reconstruct nested zones, nodes, semantic statuses, and edges so the user can drag, resize, rename, and adjust styles immediately.
2. **Save back into the HTML ADR in-place**:
   - The user clicks **`SAVE HTML`** (or `⌘/Ctrl+S`) in the Studio toolbar, **or** the agent runs:
     ```bash
     npm run diagram -- save-html --html /path/to/Architecture-Design.html
     ```
   - Only the selected diagram block (`<!-- omp-diagram-studio:begin ... --> ... <!-- omp-diagram-studio:end -->`) is replaced with the refreshed `<svg>` + lossless HTML-comment IR. All surrounding prose, CSS, and sections remain untouched, and no `<script>` tags are added (keeps `diagram-design/scripts/self_check.py` green).

## 3. Creating a NEW diagram vs editing an existing one

- **Starting a NEW diagram**: `.studio-live.json` persists the previous diagram across browser reloads and sessions. Whenever the user asks to create a **new** diagram, **ALWAYS** either:
  1. Reset the default live canvas first (`POST /api/ir/reset` — broadcasts a clean blank canvas via SSE):
     ```bash
     curl -fsS -X POST "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir/reset" \
       -H "Content-Type: application/json" \
       -d '{"title":"New Diagram Title"}'
     ```
  2. **Or** target a dedicated new file (`?file=/path/to/my-diagram.json`) and give the user `http://127.0.0.1:4177/?file=/path/to/my-diagram.json`.
- **Editing an existing diagram**: Always read the current Diagram IR first so you see existing node/zone IDs, coordinates, nesting, and **pinned nodes** (`"pinned": true`):

```bash
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir"
# Or a specific diagram JSON file:
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir?file=/path/to/diagram.json"
```

## 4. Apply structured graph patches (live SSE sync)

Send `GraphOp[]` to `POST /api/ir/patch` (the browser canvas updates immediately via SSE):

```bash
curl -fsS -X POST "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir/patch" \
  -H "Content-Type: application/json" \
  -d '{
    "ops": [
      {"op":"update_meta","detail":"faithful","legend":true},
      {"op":"add_zone","id":"z_cloud","label":"Cloud Region","icon":"cloud","x":320,"y":280,"w":760,"h":380},
      {"op":"add_zone","id":"z_cluster","label":"App Cluster","parent":"z_cloud","icon":"kubernetes","meta":"ns-prod","x":340,"y":316,"w":520,"h":320},
      {"op":"add_node","id":"worker","label":"Async Worker","sublabel":"autoscaled pool\nreplaces legacy cron","role":"backend","status":"target","x":364,"y":360,"w":220,"h":76,"zone":"z_cluster"},
      {"op":"add_edge","id":"e_poll","source":"z_cluster","target":"worker","label":"dispatch · ack","style":"link","bidirectional":true}
    ],
    "notes": "Added nested cluster container and target worker pool"
  }'
```

### Allowed `GraphOp` vocabulary

- `add_node`: `{ op, id, label, sublabel?, tag?, role?, status?, icon?, align?, fontSize?, x?, y?, w?, h?, zone? }`
- `update_node`: `{ op, id, label?, sublabel?, tag?, role?, status?, icon?, align?, fontSize?, w?, h?, zone? }` (`fontSize`: 8–24 px, or `null` for smart auto-fit)
- `move_node`: `{ op, id, x, y }`
- `resize_node`: `{ op, id, w, h, x?, y? }` (min 64×32, 4px grid)
- `remove_node`: `{ op, id }`
- `convert_node_to_zone`: `{ op, id, zoneId? }` (converts a node to a zone, contains enclosed children, and reconnects incident edges)
- `add_edge`: `{ op, id, source, target, label?, style?, bidirectional?, sourceDir?, targetDir? }` (`source`/`target` can be a node ID **or** a zone ID)
- `update_edge`: `{ op, id, label?, style?, bidirectional?, sourceDir?, targetDir? }`
- `remove_edge`: `{ op, id }`
- `add_zone`: `{ op, id, label, x, y, w, h, parent?, meta?, icon?, style?, align?, fontSize?, cutout?, points? }` (nested containers up to depth 6; use `cutout: { corner: "top-left"|"top-right"|"bottom-left"|"bottom-right", w, h }` for seamless L-shaped containers `┘ └ ┐ ┌`, or `points: [[x,y],...]` for arbitrary closed orthogonal polygons)
- `update_zone`: `{ op, id, label?, meta?, parent?, icon?, style?, align?, fontSize?, cutout?, points?, x?, y?, w?, h? }`
- `move_zone`: `{ op, id, dx, dy }` (moves zone + all nested child zones and nodes together)
- `resize_zone`: `{ op, id, w, h, x?, y? }`
- `remove_zone`: `{ op, id }`
- `update_meta`: `{ op, title?, subtitle?, detail?, legend? }`

### Vocabulary & `diagram-design` guardrails

- **Node `role`**: `focal` | `backend` | `store` | `external` | `input` | `optional` | `security`
- **Node `status`** (migration / lifecycle semantics): `default` | `active` (sage green) | `target` (dashed blue) | `proposed` (warm amber) | `retiring` (dashed red)
- **Zone `style`**: `default` | `dashed` | `tinted` | `active` | `target` | `proposed` | `retiring`
- **Edge `style`**: `default` | `accent` | `link` | `dashed`; set `bidirectional: true` for `<-->`
- **Icons** (monochrome `diagram-design` set): `user`, `users`, `admin`, `robot`, `lock`, `shield`, `key`, `cloud`, `server`, `vm`, `container`, `pod`, `database`, `queue`, `cache`, `gateway`, `firewall`, `api`, `pipeline`, `git-branch`, `monitoring`, `azure`, `aws`, `github`, `docker`, `kubernetes`, `directory`
- **Detail budget (`meta.detail`)**: `balanced` (≤9 nodes, ≤12 edges, ≤3 zones), `faithful` (≤24 nodes, ≤32 edges, nested zoned enterprise architectures per `diagram-design/references/output-spec.md`), `simplified` (≤7 nodes, ≤9 edges)
- **Preserve pins**: **NEVER** emit `move_node` for any node with `"pinned": true` unless the user explicitly asks to move or re-layout it.
- **4px grid & proportional sizing**: Keep all `x`, `y`, `w`, `h` multiples of 4 and leave ≥32px header room at the top of any zone for its title/meta. Size boxes proportionally to the diagram's hierarchy and container grid (e.g. tall left-column anchor actors spanning target zones `h=160..300`, full-width spanning nodes inside a zone above 2-up/3-up sibling columns, compact stacked service rows `h=36..44`; minimum node `64×32`, minimum zone `120×28`). Omit `fontSize` for automatic box-aware font scaling, or set `fontSize` (8–24 px) explicitly for visual emphasis.

## 5. Export standalone HTML / SVG / JSON

```bash
npm run diagram -- export --format html --out /tmp/diagram.html
npm run diagram -- export --format svg  --out /tmp/diagram.svg
npm run diagram -- export --format json --out /tmp/diagram.json
```

Exported standalone HTML embeds the lossless IR in an HTML comment and passes `diagram-design/scripts/self_check.py`.
