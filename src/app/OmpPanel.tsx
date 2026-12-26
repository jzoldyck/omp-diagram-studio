/** OMP panel: prompt input, live status, streaming ops diff with per-op accept/reject. */
import { useState, useRef, useCallback, useEffect } from 'react';
import type { DiagramIR, GraphOp } from '../core/ir';
import { humanOp } from '../core/ir';

export type SessionMode = 'fresh' | 'orca' | 'omp-resume';
export interface SessionInfo { id: string; label: string; agent: string; status: string; updatedAt?: number; workspace?: string; preview?: string }

export interface OmpPanelProps {
  ir: DiagramIR;
  pendingOps: GraphOp[];
  status: 'idle' | 'thinking' | 'error' | 'done';
  statusMsg: string;
  elapsed: number;
  onPrompt: (instruction: string, files: string[], mode?: SessionMode, sid?: string | null) => void;
  onCancel: () => void;
  onApply: () => void;
  onDiscard: () => void;
  onToggleOp: (idx: number) => void;
  disabledOps: Set<number>;
  theme: 'light' | 'dark';
  sessionMode: SessionMode;
  sessionId: string | null;
  onSessionMode: (m: SessionMode) => void;
  onSessionId: (id: string | null) => void;
  /** pre-filled prompt (e.g. REDRAW · DESIGN preset); read once at mount */
  initialInstruction?: string | null;
}

export function OmpPanel({ ir, pendingOps, status, statusMsg, elapsed, onPrompt, onCancel, onApply, onDiscard, onToggleOp, disabledOps, theme, sessionMode, sessionId, onSessionMode, onSessionId, initialInstruction }: OmpPanelProps) {
  const [instruction, setInstruction] = useState(initialInstruction ?? '');
  // preset (REDRAW · DESIGN) must apply even when the drawer is already open
  useEffect(() => {
    if (initialInstruction) setInstruction(initialInstruction);
  }, [initialInstruction]);
  const [files, setFiles] = useState('');
  const [sessions, setSessions] = useState<{ orca: SessionInfo[]; omp: SessionInfo[] }>({ orca: [], omp: [] });
  const loadSessions = useCallback(() => {
    fetch('/api/sessions')
      .then(r => r.ok ? r.json() : { orca: [], omp: [] })
      .then((d: { orca: SessionInfo[]; omp: SessionInfo[] }) => setSessions({ orca: d.orca ?? [], omp: d.omp ?? [] }))
      .catch(() => setSessions({ orca: [], omp: [] }));
  }, []);
  useEffect(() => { if (sessionMode !== 'fresh') loadSessions(); }, [sessionMode, loadSessions]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [tick, setTick] = useState(0);
  void tick; // re-render trigger for the thinking timer

  if (status === 'thinking' && !timer.current) {
    timer.current = setInterval(() => setTick(t => t + 1), 1000);
  } else if (status !== 'thinking' && timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }

  const submit = useCallback(() => {
    const trimmed = instruction.trim();
    if (!trimmed || status === 'thinking') return;
    if (sessionMode !== 'fresh' && !sessionId) return;
    onPrompt(trimmed, files.split(',').map(s => s.trim()).filter(Boolean), sessionMode, sessionId);
    setInstruction('');
  }, [instruction, files, status, onPrompt, sessionMode, sessionId]);

  const accent = theme === 'dark' ? '#f08a59' : '#eb6c36';
  const ink = theme === 'dark' ? '#f5f5f5' : '#2d3142';
  const muted = theme === 'dark' ? '#bfc0c0' : '#4f5d75';
  const rule = theme === 'dark' ? 'rgba(245,245,245,0.12)' : 'rgba(45,49,66,0.12)';
  const paper = theme === 'dark' ? '#2d3142' : '#f5f5f5';
  const mono = "'Geist Mono', ui-monospace, monospace";

  return (
    <div data-testid="omp-panel" style={{
      position: 'absolute', right: 0, top: 0, bottom: 0, width: 340,
      background: paper, borderLeft: `1px solid ${rule}`, display: 'flex', flexDirection: 'column',
      fontFamily: "'Geist', sans-serif", fontSize: 12, zIndex: 30,
    }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${rule}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: '0.14em', color: muted }}>OMP CO-EDITOR</span>
        <button data-testid="omp-close" onClick={onDiscard} style={{ border: 'none', background: 'none', color: muted, cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>ESC</button>
      </div>

      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${rule}` }}>
        {/* session selector: fresh / linked Orca chat / resume an OMP session */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }} data-testid="session-selector">
          <select
            data-testid="session-mode"
            value={sessionMode}
            onChange={e => { onSessionMode(e.target.value as SessionMode); onSessionId(null); }}
            style={{ flex: 1, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 6px', color: ink, fontFamily: mono, fontSize: 10 }}
          >
            <option value="fresh">Fresh</option>
            <option value="orca">Orca session</option>
            <option value="omp-resume">OMP resume</option>
          </select>
          {sessionMode !== 'fresh' && (
            <>
              <button data-testid="sessions-refresh" onClick={loadSessions} style={{ border: 'none', background: 'none', color: muted, cursor: 'pointer', fontFamily: mono, fontSize: 12 }} title="refresh sessions">↻</button>
              <select
                data-testid="session-id"
                value={sessionId ?? ''}
                onChange={e => onSessionId(e.target.value || null)}
                style={{ flex: 2, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 6px', color: ink, fontFamily: mono, fontSize: 10 }}
              >
                <option value="">{sessions.orca.length || sessions.omp.length ? 'pick a session…' : 'loading…'}</option>
                {(sessionMode === 'orca' ? sessions.orca : sessions.omp).map(s => (
                  <option key={s.id} value={s.id}>{s.label.slice(0, 40)} · {s.status}</option>
                ))}
              </select>
            </>
          )}
        </div>
        <textarea
          data-testid="omp-prompt"
          value={instruction}
          placeholder={`Ask omp about this diagram… (${ir.nodes.length} nodes, ${ir.edges.length} arrows)`}
          onChange={e => setInstruction(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
          style={{ width: '100%', minHeight: 56, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 6, padding: 8, color: ink, fontFamily: "'Geist', sans-serif", fontSize: 12, resize: 'vertical' }}
        />
        <input
          data-testid="omp-files"
          value={files}
          placeholder="@file or /workspace/dir (comma-separated)"
          onChange={e => setFiles(e.target.value)}
          style={{ width: '100%', marginTop: 6, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 6, padding: 6, color: ink, fontFamily: mono, fontSize: 10 }}
        />
        {status === 'thinking'
          ? <button data-testid="omp-cancel" onClick={onCancel} style={{ marginTop: 8, width: '100%', border: `1px solid ${rule}`, background: 'transparent', color: muted, borderRadius: 6, padding: 8, cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>CANCEL · {elapsed}s</button>
          : <button data-testid="omp-send" onClick={submit} style={{ marginTop: 8, width: '100%', border: `1px solid ${accent}`, background: 'transparent', color: accent, borderRadius: 6, padding: 8, cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>ASK OMP ⌘⏎</button>
        }
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
        {status === 'thinking' && <div data-testid="omp-thinking" style={{ color: muted, fontFamily: mono, fontSize: 10 }}>omp: thinking… {elapsed}s</div>}
        {status === 'error' && <div data-testid="omp-error" style={{ color: accent, fontFamily: mono, fontSize: 10, whiteSpace: 'pre-wrap' }}>{statusMsg}</div>}
        {status === 'done' && pendingOps.length === 0 && <div style={{ color: muted, fontFamily: mono, fontSize: 10 }}>{statusMsg || 'no changes proposed'}</div>}
        {pendingOps.length > 0 && (
          <div>
            <div style={{ fontFamily: mono, fontSize: 10, color: muted, marginBottom: 8, letterSpacing: '0.1em' }}>PROPOSED CHANGES ({pendingOps.length})</div>
            {pendingOps.map((op, idx) => (
              <label key={idx} data-testid={`omp-op-${idx}`} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderBottom: `1px solid ${rule}`, cursor: 'pointer' }}>
                <input type="checkbox" checked={!disabledOps.has(idx)} onChange={() => onToggleOp(idx)} />
                <span style={{ color: ink }}>{humanOp(op)}</span>
              </label>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button data-testid="omp-apply" onClick={onApply} style={{ flex: 1, border: `1px solid ${accent}`, background: 'transparent', color: accent, borderRadius: 6, padding: 8, cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>APPLY</button>
              <button data-testid="omp-discard" onClick={onDiscard} style={{ flex: 1, border: `1px solid ${rule}`, background: 'transparent', color: muted, borderRadius: 6, padding: 8, cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>DISCARD</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
