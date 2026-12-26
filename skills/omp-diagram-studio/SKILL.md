---
name: omp-diagram-studio
description: Co-edit local editorial architecture, flowchart, data-flow, layer-stack, and swimlane diagrams live in omp-diagram-studio via structured JSON graph patches (/api/ir, /api/ir/patch, /api/export) while preserving human-pinned node layouts. Use when the user asks to create, update, sync, or export a diagram in omp-diagram-studio.
license: MIT
metadata:
  version: "1.0"
---

# omp-diagram-studio

Co-edit diagrams live with the user inside a local **omp-diagram-studio** browser canvas without destroying their manual layout.

## 1. Check the local studio server

Default URL is `http://127.0.0.1:4177` (override with `$STUDIO_URL` if the user runs on another port or LAN IP).

```bash
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/health"
```

- If reachable, it returns `{"ok":true,"omp":...}`.
- If unreachable, tell the user to start the studio from their checkout (`./start.sh`) or start it if they asked you to.

## 2. Always read the current Diagram IR first

Before proposing or applying edits, fetch the live IR so you see existing node IDs, coordinates, zones, and **pinned nodes** (`"pinned": true`):

```bash
# Default live canvas (.studio-live.json):
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir"

# Or a specific diagram JSON file (?file=<path>):
curl -fsS "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir?file=/path/to/diagram.json"
```

## 3. Apply structured graph patches (live SSE sync)

Send `GraphOp[]` to `POST /api/ir/patch` (the browser canvas updates immediately via SSE):

```bash
curl -fsS -X POST "${STUDIO_URL:-http://127.0.0.1:4177}/api/ir/patch" \
  -H "Content-Type: application/json" \
  -d '{
    "ops": [
      {"op":"add_node","id":"cache","label":"Redis Cache","sublabel":"TTL 60s","role":"store","x":360,"y":240},
      {"op":"add_edge","id":"e_api_cache","source":"api","target":"cache","label":"lookup","style":"default"}
    ],
    "notes": "Added Redis cache beside API"
  }'
```

*(Append `?file=/path/to/diagram.json` to target a specific diagram file, or run `npm run diagram -- patch --ops '[...]'` from the repo directory.)*

### Allowed `GraphOp` vocabulary

- `add_node`: `{ op, id, label, sublabel?, tag?, role?, x?, y?, zone? }`
- `update_node`: `{ op, id, label?, sublabel?, tag?, role?, zone? }`
- `move_node`: `{ op, id, x, y }`
- `remove_node`: `{ op, id }`
- `add_edge`: `{ op, id, source, target, label?, style? }`
- `update_edge`: `{ op, id, label?, style? }`
- `remove_edge`: `{ op, id }`
- `add_zone`: `{ op, id, label, x, y, w, h }`
- `remove_zone`: `{ op, id }`
- `update_meta`: `{ op, title?, subtitle? }`

### Roles, edge styles, and guardrails

- **Node `role`**: `focal` | `backend` | `store` | `external` | `input` | `optional` | `security`
- **Edge `style`**: `default` | `accent` | `link` | `dashed`
- **Preserve pins**: **NEVER** emit `move_node` for any node with `"pinned": true` unless the user explicitly asks to move or re-layout it.
- **No overlaps**: Place new nodes on a 4px grid (`x`, `y` multiples of 4) with clear spacing (~240px horizontal, ~140px vertical; default node size is `160x72`).
- **Editorial budget**: Aim for <= 9 nodes, <= 12 edges, <= 2 `focal` nodes, and <= 3 zones per diagram. Keep edge labels concise (<= 14 chars) and node `tag` <= 8 chars.

## 4. Export standalone HTML / SVG / JSON

```bash
npm run diagram -- export --format html --out /tmp/diagram.html
npm run diagram -- export --format svg  --out /tmp/diagram.svg
npm run diagram -- export --format json --out /tmp/diagram.json
```

Pass `--file /path/to/diagram.json` and/or `--url http://...` as needed.
