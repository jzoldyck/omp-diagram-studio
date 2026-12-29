import { useState } from 'react';
import type { DiagramIR, GraphOp, MatrixCell, MatrixLevel } from '../core/ir';
import { uid } from '../core/ir';

interface Props {
  ir: DiagramIR;
  onChange: (ops: GraphOp[]) => void;
  onError: (message: string) => void;
  theme: 'light' | 'dark';
}

const LEVELS: MatrixLevel[] = ['full', 'rw', 'read', 'none'];
const inputStyle = (theme: 'light' | 'dark'): React.CSSProperties => ({
  minWidth: 0, width: '100%', boxSizing: 'border-box', fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 10,
  color: theme === 'dark' ? '#f5f5f5' : '#2d3142', background: theme === 'dark' ? '#2d3142' : '#ffffff',
  border: `1px solid ${theme === 'dark' ? 'rgba(245,245,245,0.14)' : 'rgba(45,49,66,0.14)'}`, borderRadius: 3, padding: '3px 4px',
});
const buttonStyle = (theme: 'light' | 'dark'): React.CSSProperties => ({
  fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 9, cursor: 'pointer', padding: '3px 6px',
  color: theme === 'dark' ? '#f5f5f5' : '#2d3142', background: 'transparent',
  border: `1px solid ${theme === 'dark' ? 'rgba(245,245,245,0.14)' : 'rgba(45,49,66,0.14)'}`, borderRadius: 3,
});

export function MatrixEditor({ ir, onChange, onError, theme }: Props) {
  const [selected, setSelected] = useState<{ componentId: string; roleId: string } | null>(null);
  const matrix = ir.matrix;
  if (!matrix) return null;
  const cell = selected ? matrix.cells.find(c => c.componentId === selected.componentId && c.roleId === selected.roleId) : undefined;
  const current: MatrixCell = cell ?? {
    componentId: selected?.componentId ?? matrix.components[0]?.id ?? '', roleId: selected?.roleId ?? matrix.roles[0]?.id ?? '',
    value: '', level: 'none',
  };
  const update = (ops: GraphOp[], message?: string) => {
    onChange(ops);
    if (message) onError(message);
  };
  const editCell = (patch: Partial<MatrixCell>) => {
    if (!selected) return;
    update([{ op: 'upsert_matrix_cell', cell: { ...current, ...patch } }]);
  };
  const addEntity = (kind: 'role' | 'component') => {
    const entities = kind === 'role' ? matrix.roles : matrix.components;
    const limit = kind === 'role' ? 6 : 14;
    if (entities.length >= limit) { onError(`matrix allows at most ${limit} ${kind === 'role' ? 'roles' : 'components'}`); return; }
    const id = uid(kind === 'role' ? 'role' : 'component');
    const entity = { id, name: `New ${kind}`, ...(kind === 'role' ? { code: `ROLE-${entities.length + 1}` } : { hint: '' }) };
    update([kind === 'role' ? { op: 'add_matrix_role', entity } : { op: 'add_matrix_component', entity }]);
  };
  const removeEntity = (kind: 'role' | 'component', id: string) => {
    update([kind === 'role' ? { op: 'remove_matrix_role', id } : { op: 'remove_matrix_component', id }]);
    if (kind === 'role' && selected?.roleId === id) setSelected(null);
    if (kind === 'component' && selected?.componentId === id) setSelected(null);
  };
  const editEntity = (kind: 'role' | 'component', id: string, patch: { name?: string; code?: string; hint?: string; color?: string }) => {
    update([kind === 'role' ? { op: 'update_matrix_role', id, entity: patch } : { op: 'update_matrix_component', id, entity: patch }]);
  };
  const section = (title: string, kind: 'role' | 'component') => {
    const entities = kind === 'role' ? matrix.roles : matrix.components;
    return <section data-testid={`matrix-${kind}s`} style={{ borderTop: `1px solid ${theme === 'dark' ? '#454a5e' : '#d8d8d8'}`, paddingTop: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <strong style={{ fontFamily: "'Geist Mono', monospace", fontSize: 10 }}>{title.toUpperCase()} {entities.length}/{kind === 'role' ? 6 : 14}</strong>
        <button data-testid={`matrix-add-${kind}`} style={buttonStyle(theme)} onClick={() => addEntity(kind)}>+ ADD</button>
      </div>
      {entities.map(entity => <div key={entity.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 28px 28px', gap: 3, marginBottom: 3 }}>
        <input aria-label={`${kind} name ${entity.id}`} data-testid={`matrix-${kind}-name-${entity.id}`} style={inputStyle(theme)} value={entity.name} maxLength={80} onChange={e => editEntity(kind, entity.id, { name: e.target.value })} />
        <input aria-label={`${kind} ${kind === 'role' ? 'code' : 'hint'} ${entity.id}`} data-testid={`matrix-${kind}-${kind === 'role' ? 'code' : 'hint'}-${entity.id}`} style={inputStyle(theme)} value={kind === 'role' ? entity.code ?? '' : entity.hint ?? ''} maxLength={120} placeholder={kind === 'role' ? 'code' : 'hint'} onChange={e => editEntity(kind, entity.id, kind === 'role' ? { code: e.target.value } : { hint: e.target.value })} />
        <input aria-label={`${kind} color ${entity.id}`} data-testid={`matrix-${kind}-color-${entity.id}`} type="color" title="Optional color" style={{ width: 28, height: 24, padding: 0, border: 'none', background: 'transparent' }} value={entity.color ?? '#2d3142'} onChange={e => editEntity(kind, entity.id, { color: e.target.value })} />
        <button aria-label={`Remove ${kind} ${entity.id}`} data-testid={`matrix-remove-${kind}-${entity.id}`} style={buttonStyle(theme)} onClick={() => removeEntity(kind, entity.id)}>×</button>
      </div>)}
    </section>;
  };
  return <div data-testid="matrix-editor" style={{ maxHeight: 220, overflowY: 'auto', padding: '6px 16px', borderBottom: `1px solid ${theme === 'dark' ? '#454a5e' : '#d8d8d8'}`, display: 'grid', gridTemplateColumns: 'minmax(230px, 1fr) minmax(230px, 1fr) minmax(300px, 1.4fr)', gap: 12, background: theme === 'dark' ? '#24283a' : '#fafafa' }}>
    {section('Roles', 'role')}
    {section('Components', 'component')}
    <section data-testid="matrix-cell-editor" style={{ borderTop: `1px solid ${theme === 'dark' ? '#454a5e' : '#d8d8d8'}`, paddingTop: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <strong style={{ fontFamily: "'Geist Mono', monospace", fontSize: 10 }}>CELL EDITOR</strong>
        {cell && <button data-testid="matrix-remove-cell" style={buttonStyle(theme)} onClick={() => update([{ op: 'remove_matrix_cell', componentId: current.componentId, roleId: current.roleId }])}>REMOVE CELL</button>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, marginBottom: 4 }}>
        <select aria-label="Cell component" data-testid="matrix-cell-component" style={inputStyle(theme)} value={current.componentId} onChange={e => setSelected({ componentId: e.target.value, roleId: current.roleId })}>
          {matrix.components.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Cell role" data-testid="matrix-cell-role" style={inputStyle(theme)} value={current.roleId} onChange={e => setSelected({ componentId: current.componentId, roleId: e.target.value })}>
          {matrix.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3 }}>
        <input aria-label="Cell value" data-testid="matrix-cell-value" style={inputStyle(theme)} placeholder="Value" maxLength={80} value={current.value} onChange={e => editCell({ value: e.target.value })} />
        <select aria-label="Cell level" data-testid="matrix-cell-level" style={inputStyle(theme)} value={current.level} onChange={e => editCell({ level: e.target.value as MatrixLevel })}>
          {LEVELS.map(level => <option key={level} value={level}>{level}</option>)}
        </select>
        <input aria-label="Cell sublabel" data-testid="matrix-cell-sub" style={inputStyle(theme)} placeholder="Sub (optional)" maxLength={120} value={current.sub ?? ''} onChange={e => editCell({ sub: e.target.value })} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <input aria-label="Cell color" data-testid="matrix-cell-color" type="color" title="Optional cell color" style={{ width: 28, height: 24, padding: 0, border: 'none', background: 'transparent' }} value={current.color ?? '#2d3142'} onChange={e => editCell({ color: e.target.value })} />
          <label style={{ fontSize: 10, display: 'flex', alignItems: 'center', gap: 3 }}><input data-testid="matrix-cell-focal" type="checkbox" checked={!!current.focal} onChange={e => editCell({ focal: e.target.checked })} /> FOCAL</label>
          {cell && <button data-testid="matrix-clear-color" style={buttonStyle(theme)} onClick={() => editCell({ color: undefined })}>CLEAR COLOR</button>}
        </div>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 5, fontFamily: "'Geist Mono', monospace", fontSize: 9 }}>NONE LABEL
        <input data-testid="matrix-none-label" style={{ ...inputStyle(theme), width: 150 }} maxLength={80} value={matrix.none_label ?? ''} placeholder="No access" onChange={e => update([{ op: 'update_matrix', none_label: e.target.value }])} />
      </label>
    </section>
  </div>;
}
