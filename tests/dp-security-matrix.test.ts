import { describe, expect, it } from 'vitest';
import { applyOps, invertOps, normalizeDiagramIR, validateMatrix, type DiagramIR, type GraphOp } from '../src/core/ir';
import { validatePatch } from '../src/core/omp-bridge';
import { typeStarter } from '../src/app/type-starters';
import { renderTypeSvg } from '../src/app/type-render';
import { exportHTML, renderSVG } from '../src/app/export';
import { decodeIrComment } from '../src/app/html-roundtrip';

const starter = () => typeStarter('dp-security-matrix')!;
const apply = (ir: DiagramIR, ops: GraphOp[]) => applyOps(ir, ops);

describe('DP security matrix IR and editing', () => {
  it('keeps graph IR v1 compatible and migrates the legacy matrix demo', () => {
    const graph = normalizeDiagramIR({ version: 1, type: 'architecture', meta: { title: 'Graph', theme: 'light', skin: 'default' }, nodes: [], edges: [] });
    expect(graph.matrix).toBeUndefined();
    const legacy = starter();
    const old = { ...legacy, matrix: undefined };
    old.nodes = [
      { id: 'keycloak', label: 'Keycloak', x: 0, y: 0, w: 160, h: 72, role: 'backend', pinned: false, zone: null },
      { id: 'admins', label: 'Data Administrators', sublabel: 'DL-DataAdmins', x: 0, y: 0, w: 160, h: 72, role: 'security', pinned: false, zone: null },
      { id: 'engineers', label: 'Data Engineers', x: 0, y: 0, w: 160, h: 72, role: 'backend', pinned: false, zone: null },
      { id: 'consumers', label: 'Data Consumers', x: 0, y: 0, w: 160, h: 72, role: 'input', pinned: false, zone: null },
      { id: 'minio', label: 'MinIO', x: 0, y: 0, w: 160, h: 72, role: 'backend', pinned: false, zone: null },
      { id: 'trino', label: 'Trino', x: 0, y: 0, w: 160, h: 72, role: 'focal', pinned: false, zone: null },
    ];
    const migrated = normalizeDiagramIR(old);
    expect(migrated.matrix?.roles.map(r => r.id)).toEqual(['admins', 'engineers', 'consumers']);
    expect(migrated.nodes).toHaveLength(6);
  });

  it('edits roles, components, cells, colors, and none_label through shared ops', () => {
    const before = starter();
    const added = apply(before, [
      { op: 'add_matrix_role', entity: { id: 'auditors', name: 'Auditors', code: 'DL-Auditors' } },
      { op: 'add_matrix_component', entity: { id: 'nifi', name: 'NiFi', hint: 'ETL' } },
      { op: 'update_matrix_role', id: 'admins', entity: { name: 'Platform Admins', code: 'DL-Platform' } },
      { op: 'update_matrix_component', id: 'minio', entity: { hint: 'S3', color: '#5a7d9a' } },
      { op: 'upsert_matrix_cell', cell: { componentId: 'nifi', roleId: 'auditors', value: 'Read', level: 'read', sub: 'audit only', color: '#7a8c47' } },
      { op: 'update_matrix', none_label: 'Denied' },
    ]);
    expect(added.rejected).toEqual([]);
    expect(added.ir.matrix?.roles.at(-1)?.id).toBe('auditors');
    expect(added.ir.matrix?.components.at(-1)?.id).toBe('nifi');
    expect(added.ir.matrix?.cells.find(c => c.componentId === 'nifi')).toMatchObject({ value: 'Read', level: 'read', sub: 'audit only', color: '#7a8c47' });
    expect(added.ir.matrix?.none_label).toBe('Denied');
    const removed = apply(added.ir, [
      { op: 'remove_matrix_role', id: 'auditors' },
      { op: 'remove_matrix_component', id: 'nifi' },
      { op: 'remove_matrix_cell', componentId: 'minio', roleId: 'scientists' },
    ]);
    expect(removed.rejected).toEqual([]);
    expect(removed.ir.matrix?.cells.some(c => c.componentId === 'nifi' || c.roleId === 'auditors')).toBe(false);
    expect(removed.ir.matrix?.cells.some(c => c.componentId === 'minio' && c.roleId === 'scientists')).toBe(false);
    const inverted = invertOps(before, added.applied);
    const restored = applyOps(added.ir, inverted);
    expect(restored.rejected).toEqual([]);
    expect(restored.ir).toEqual(before);
  });

  it('enforces role/component budgets and one focal cell', () => {
    let ir = starter();
    for (let i = 0; i < 3; i++) ir = apply(ir, [{ op: 'add_matrix_role', entity: { id: `role${i}`, name: `Role ${i}` } }]).ir;
    expect(apply(ir, [{ op: 'add_matrix_role', entity: { id: 'overflow', name: 'Overflow' } }]).rejected[0]).toContain('max 6');
    expect(apply(ir, [{ op: 'remove_matrix_role', id: 'admins' }, { op: 'remove_matrix_role', id: 'engineers' }, { op: 'remove_matrix_role', id: 'scientists' }, { op: 'remove_matrix_role', id: 'consumers' }, { op: 'remove_matrix_role', id: 'role0' }]).rejected.join(' ')).toContain('at least 2');
    let components = starter();
    for (let i = 0; i < 12; i++) components = apply(components, [{ op: 'add_matrix_component', entity: { id: `component${i}`, name: `Component ${i}` } }]).ir;
    expect(apply(components, [{ op: 'add_matrix_component', entity: { id: 'overflow', name: 'Overflow' } }]).rejected[0]).toContain('max 14');
    const secondFocal = apply(starter(), [{ op: 'upsert_matrix_cell', cell: { componentId: 'minio', roleId: 'admins', value: 'Full', level: 'full', focal: true } }]);
    expect(secondFocal.rejected[0]).toContain('at most one focal');
    expect(() => validateMatrix({ ...starter().matrix!, cells: [...starter().matrix!.cells.filter(c => c.componentId !== 'minio' || c.roleId !== 'admins'), { componentId: 'minio', roleId: 'admins', value: 'Full', level: 'full', focal: true }] })).toThrow('at most one focal');
  });

  it('validates matrix ops at the AI patch trust boundary', () => {
    const valid = validatePatch({ ops: [{ op: 'upsert_matrix_cell', cell: { componentId: 'minio', roleId: 'admins', value: 'Full', level: 'full', focal: true } }] });
    expect(valid.errors).toEqual([]);
    expect(valid.ops).toHaveLength(1);
    const invalid = validatePatch({ ops: [{ op: 'upsert_matrix_cell', cell: { componentId: 'minio', roleId: 'admins', value: 'Full', level: 'owner' } }] });
    expect(invalid.errors.join(' ')).toContain('level');
    expect(invalid.ops).toHaveLength(0);
  });
});

describe('DP security matrix rendering and round-trip', () => {
  it('renders every level, focal/sub/color, used-only legend, and no connectors', () => {
    const ir = starter();
    ir.matrix!.cells.find(c => c.componentId === 'keycloak' && c.roleId === 'admins')!.color = '#5a7d9a';
    const svg = renderTypeSvg(ir);
    expect(svg).toContain('data-matrix-cell="keycloak/admins"');
    expect(svg).toContain('data-level="full"');
    expect(svg).toContain('data-level="rw"');
    expect(svg).toContain('data-level="read"');
    expect(svg).toContain('data-level="none"');
    expect(svg).toContain('data-focal="true"');
    expect(svg).toContain('sole consumer access');
    expect(svg).toContain('rgba(90,125,154,0.08)');
    expect(svg).toContain('No access');
    expect(svg).toContain('Full / Admin');
    expect(svg).toContain('Read / Write');
    expect(svg).toContain('Read only');
    expect(svg).toContain('No access</text>');
    expect(svg).not.toContain('marker-end');
    expect(svg).not.toContain('<path');
    expect(svg).toContain('viewBox="0 0 920 320"');
    const sparse = structuredClone(starter());
    sparse.matrix!.cells = sparse.matrix!.cells.filter(c => c.level === 'read');
    const sparseSvg = renderTypeSvg(sparse);
    expect(sparseSvg).not.toContain('Full / Admin</text>');
    expect(sparseSvg).not.toContain('Read / Write</text>');
  });

  it('preserves matrix IR through JSON, HTML, and SVG export round-trips', () => {
    const ir = starter();
    const json = JSON.parse(JSON.stringify(ir));
    expect(normalizeDiagramIR(json)).toEqual(ir);
    const html = exportHTML(ir);
    const match = html.match(/<!-- omp-diagram-ir:v1\n([\s\S]*?)\n-->/);
    expect(match).not.toBeNull();
    expect(decodeIrComment(match![0])).toEqual(ir);
    const rendered = renderSVG(ir);
    expect(rendered.width).toBe(920);
    expect(rendered.height).toBe(320);
    expect(rendered.svg).toContain('data-type-renderer="dp-security-matrix"');
    expect(rendered.svg).not.toContain('marker-end');
  });
});
