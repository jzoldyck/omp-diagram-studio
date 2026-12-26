/** Tidy layout: deterministic banded arrangement on the 4px grid. Preserves pinned nodes. */
import type { DiagramIR, NodeIR } from '../core/ir';
import { snap4 } from '../core/ir';

export interface TidyResult { ir: DiagramIR; moved: number }

const ROLE_ORDER: Record<string, number> = { input: 0, backend: 1, security: 2, focal: 2, store: 3, external: 4, optional: 4 };

/**
 * Band nodes by role into columns (left→right flow), stack within columns.
 * Pinned nodes stay exactly where they are; everything else flows around them.
 */
export function tidyLayout(ir: DiagramIR): TidyResult {
  if (!ir.nodes.length) return { ir, moved: 0 };
  const COL_W = 260, ROW_H = 200, X0 = 80, Y0 = 80;
  const pinned = ir.nodes.filter(n => n.pinned);
  const free = ir.nodes.filter(n => !n.pinned);

  // column = role order; free nodes queue per column, skipping occupied pinned cells
  const result = new Map<string, NodeIR>(ir.nodes.map(n => [n.id, n]));
  const byCol = new Map<number, NodeIR[]>();
  for (const n of free) {
    const col = ROLE_ORDER[n.role] ?? 1;
    if (!byCol.has(col)) byCol.set(col, []);
    byCol.get(col)!.push(n);
  }
  let moved = 0;
  for (const [col, nodes] of [...byCol.entries()].sort((a, b) => a[0] - b[0])) {
    let row = 0;
    for (const n of nodes) {
      // find slot not overlapping a pinned node in this column
      let x = X0 + col * COL_W, y = Y0 + row * ROW_H;
      let guard = 0;
      while (guard++ < 100 && pinned.some(p =>
        Math.abs(p.x - x) < COL_W - 80 && Math.abs(p.y - y) < ROW_H - 40)) {
        row++;
        x = X0 + col * COL_W; y = Y0 + row * ROW_H;
      }
      const cur = result.get(n.id)!;
      if (cur.x !== x || cur.y !== y) moved++;
      result.set(n.id, { ...cur, x: snap4(x), y: snap4(y) });
      row++;
    }
  }
  return { ir: { ...ir, nodes: [...result.values()] }, moved };
}

/** Fit-to-view: center content in the current viewport (zoom handled by canvas transform). */
export function contentBounds(ir: DiagramIR): { x: number; y: number; w: number; h: number } {
  const xs = ir.nodes.flatMap(n => [n.x, n.x + n.w]).concat(ir.zones.flatMap(z => [z.x, z.x + z.w]));
  const ys = ir.nodes.flatMap(n => [n.y, n.y + n.h]).concat(ir.zones.flatMap(z => [z.y, z.y + z.h]));
  if (!xs.length) return { x: 0, y: 0, w: 1200, h: 800 };
  const x = Math.min(...xs) - 80, y = Math.min(...ys) - 80;
  return { x, y, w: Math.max(...xs) + 80 - x, h: Math.max(...ys) + 80 - y };
}
