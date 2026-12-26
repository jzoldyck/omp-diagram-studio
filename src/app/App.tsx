/** App shell: toolbar + canvas + inspector pill + omp drawer + palette + persistence. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiagramIR, GraphOp } from '../core/ir';
import { applyOps, invertOps, emptyIR, budgetWarnings, snap4 } from '../core/ir';
import { Canvas } from './Canvas';
import { OmpPanel } from './OmpPanel';
import { tidyLayout, contentBounds } from './tidy';
import { verifyGeometry, routeAll, type Violation } from '../core/router';
import { mermaidToIR, excalidrawToIR } from './import';

const LS_KEY = 'omp-diagram-studio:ir';
const SAVE_DEBOUNCE_MS = 400;

interface HistoryEntry { before: DiagramIR; forward: GraphOp[]; inverse: GraphOp[] }

export function App() {
  const [ir, setIr] = useState<DiagramIR>(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DiagramIR;
        if (parsed && parsed.version === 1) return parsed;
      }
    } catch { /* fall through to empty */ }
    return emptyIR();
  });
  const [liveFile, setLiveFile] = useState<string | null>(null);
  const serverSyncRef = useRef<string>(''); // serialized IR last applied from the server (echo suppression)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveInFlight = useRef(false);
  const [, setHistory] = useState<HistoryEntry[]>([]); // entries kept for undo; count not rendered
  const [, setRedoStack] = useState<HistoryEntry[]>([]);
  const [selection, setSelection] = useState<string | null>(null);
  const [renameTrigger, setRenameTrigger] = useState<{ nodeId: string; nonce: number } | null>(null);
  const renameNonce = useRef(0);
  const [theme, setTheme] = useState<'light' | 'dark'>(ir.meta.theme);
  const [showOmp, setShowOmp] = useState(false);
  const [ompStatus, setOmpStatus] = useState<'idle' | 'thinking' | 'error' | 'done'>('idle');
  const [ompMsg, setOmpMsg] = useState('');
  const [pendingOps, setPendingOps] = useState<GraphOp[]>([]);
  const [sessionMode, setSessionMode] = useState<'fresh' | 'orca' | 'omp-resume'>('fresh');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [disabledOps, setDisabledOps] = useState<Set<number>>(new Set());
  const [elapsed, setElapsed] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [toast, setToast] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const irRef = useRef<DiagramIR>(ir);
  irRef.current = ir;
  const startedAt = useRef(0);

  // persistence (debounced): localStorage backup + PUT to the server-backed live file
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(LS_KEY, JSON.stringify(ir)); } catch { /* quota */ }
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [ir]);

  useEffect(() => {
    if (!liveFile) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const serialized = JSON.stringify(irRef.current);
      if (serialized === serverSyncRef.current || saveInFlight.current) return; // no local delta / previous PUT pending
      saveInFlight.current = true;
      fetch(`/api/ir?file=${encodeURIComponent(liveFile)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      })
        .then(() => { serverSyncRef.current = serialized; })
        .catch(() => { /* offline — localStorage backup still holds */ })
        .finally(() => { saveInFlight.current = false; });
    }, SAVE_DEBOUNCE_MS);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [ir, liveFile]);

  // initial load from the server-backed file (?file= / ?open=), SSE subscription, echo suppression
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileParam = params.get('file') ?? params.get('open');
    if (!fileParam) return;
    setLiveFile(fileParam);
    let es: EventSource | null = null;
    (async () => {
      try {
        const res = await fetch(`/api/ir?file=${encodeURIComponent(fileParam)}`);
        if (res.ok) {
          const loaded = await res.json() as DiagramIR;
          if (loaded && loaded.version === 1) {
            serverSyncRef.current = JSON.stringify(loaded);
            setIr(loaded);
          }
        }
      } catch { /* offline: localStorage fallback already loaded */ }
      es = new EventSource(`/api/events?file=${encodeURIComponent(fileParam)}`);
      es.addEventListener('ir_update', ev => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as { ir: DiagramIR };
          if (payload.ir && payload.ir.version === 1) {
            const serialized = JSON.stringify(payload.ir);
            if (serialized === serverSyncRef.current) return; // echo of our own PUT
            serverSyncRef.current = serialized;
            setIr(payload.ir);
          }
        } catch { /* malformed event */ }
      });
      es.onerror = () => { /* server closed / restarts — EventSource auto-reconnects */ };
    })();
    return () => { es?.close(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openJson = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text()) as DiagramIR;
        if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          setToast('open: not a Diagram IR v1 JSON file');
          return;
        }
        serverSyncRef.current = JSON.stringify(parsed);
        setIr(parsed);
        setToast(`opened ${file.name} (${parsed.nodes.length} nodes)`);
      } catch (e) {
        setToast(`open failed: ${(e as Error).message}`);
      }
    };
    input.click();
  }, []);

  const mutate = useCallback((ops: GraphOp[]) => {
    setIr(prev => {
      const { ir: next, applied, rejected } = applyOps(prev, ops);
      if (applied.length) {
        setHistory(h => [...h.slice(-49), { before: prev, forward: applied, inverse: invertOps(prev, applied) }]);
        setRedoStack([]);
      }
      if (rejected.length) setToast(rejected[0]);
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setHistory(h => {
      if (!h.length) return h;
      const last = h[h.length - 1];
      setIr(prev => applyOps(prev, last.inverse).ir);
      setRedoStack(r => [...r, last]);
      return h.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setRedoStack(r => {
      if (!r.length) return r;
      const last = r[r.length - 1];
      setIr(prev => applyOps(prev, last.forward).ir);
      setHistory(h => [...h, last]);
      return r.slice(0, -1);
    });
  }, []);

  const violations = useMemo<{ v: Violation[]; routesOK: boolean }>(() => {
    const { routes } = routeAll(ir);
    return { v: verifyGeometry(ir, routes), routesOK: true };
  }, [ir]);
  const budget = useMemo(() => budgetWarnings(ir), [ir]);

  // ---- omp flow ----
  const askOmp = useCallback(async (instruction: string, files: string[], mode?: 'fresh' | 'orca' | 'omp-resume', sid?: string | null) => {
    const effMode = mode ?? sessionMode;
    const effSid = sid ?? sessionId;
    setOmpStatus('thinking');
    setOmpMsg('');
    setPendingOps([]);
    setDisabledOps(new Set());
    setElapsed(0);
    startedAt.current = Date.now();
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 1000);
    try {
      const res = await fetch('/api/omp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction, ir: irRef.current, files, file: liveFile ?? undefined, sessionMode: effMode, sessionId: effMode === 'fresh' ? undefined : (effSid ?? undefined) }),
        signal: ctrl.signal,
      });
      clearInterval(tick);
      if (!res.ok) {
        const bodyText = await res.text();
        setOmpStatus('error');
        setOmpMsg(`omp request failed (${res.status}): ${bodyText.slice(0, 200)}`);
        return;
      }
      const data = await res.json() as { ops: GraphOp[]; notes?: string; error?: string };
      if (data.error && !data.ops.length) {
        setOmpStatus('error');
        setOmpMsg(data.error);
        return;
      }
      setPendingOps(data.ops);
      setOmpMsg(data.error ?? data.notes ?? '');
      setOmpStatus('done');
    } catch (e) {
      clearInterval(tick);
      if ((e as Error).name === 'AbortError') { setOmpStatus('idle'); setOmpMsg('cancelled'); return; }
      setOmpStatus('error');
      setOmpMsg((e as Error).message);
    }
  }, [sessionMode, sessionId, liveFile]);

  const applyPending = useCallback(() => {
    const chosen = pendingOps.filter((_, i) => !disabledOps.has(i));
    if (chosen.length) mutate(chosen);
    setPendingOps([]);
    setOmpStatus('idle');
    setShowOmp(false);
  }, [pendingOps, disabledOps, mutate]);

  const discardPending = useCallback(() => {
    setPendingOps([]);
    setOmpStatus('idle');
    setShowOmp(false);
  }, []);

  const cancelOmp = useCallback(() => {
    abortRef.current?.abort();
    setOmpStatus('idle');
  }, []);

  // ---- tidy ----
  const doTidy = useCallback(() => {
    const { ir: tidied, moved } = tidyLayout(ir);
    if (moved) {
      // record as explicit move ops (pins everything the tidy touched)
      const ops: GraphOp[] = tidied.nodes.map(n => ({ op: 'move_node', id: n.id, x: n.x, y: n.y }));
      setIr(prev => {
        const { applied } = applyOps(prev, ops);
        if (applied.length) setHistory(h => [...h.slice(-49), { before: prev, forward: applied, inverse: invertOps(prev, applied) }]);
        return tidied;
      });
      setToast(`tidied: ${moved} node${moved > 1 ? 's' : ''} re-banded (pinned nodes kept)`);
    } else setToast('already tidy');
  }, [ir]);

  const doFit = useCallback(() => {
    const b = contentBounds(ir);
    (window as unknown as { __fit?: unknown }).__fit = { b };
    window.dispatchEvent(new CustomEvent('app-fit', { detail: b }));
  }, [ir]);

  // ---- import ----
  const doImport = useCallback(async (format: 'mermaid' | 'excalidraw') => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = format === 'mermaid' ? '.mmd,.mermaid,.md,text/*' : '.excalidraw,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      const imported = format === 'mermaid' ? mermaidToIR(text) : excalidrawToIR(text);
      if (!imported.nodes.length) { setToast('import: no nodes found in file'); return; }
      // replace current diagram content but keep meta/title editable — ops-based: remove all, add all
      const ops: GraphOp[] = [
        ...ir.nodes.map(n => ({ op: 'remove_node' as const, id: n.id })),
        ...imported.nodes.map(n => ({ op: 'add_node' as const, id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag, role: n.role, x: n.x, y: n.y, zone: n.zone })),
        ...imported.edges.map(e => ({ op: 'add_edge' as const, id: e.id, source: e.source, target: e.target, label: e.label, style: e.style })),
        ...imported.zones.map(z => ({ op: 'add_zone' as const, id: z.id, label: z.label, x: z.x, y: z.y, w: z.w, h: z.h })),
        { op: 'update_meta', title: imported.meta.title },
      ];
      mutate(ops);
      setToast(`imported ${imported.nodes.length} nodes from ${format}`);
    };
    input.click();
  }, [ir.nodes, mutate]);

  // ---- paste bullets (keyboard: Cmd/Ctrl+V on empty canvas) ----
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) return; // single lines are handled by the inline editor
      e.preventDefault();
      // place each pasted node in the first free grid slot (avoid stacking on existing nodes)
      const irNow = irRef.current;
      const nodeW = 160, nodeH = 72, gap = 24;
      const overlaps = (x: number, y: number) => irNow.nodes.some(n =>
        x < n.x + n.w + gap && x + nodeW + gap > n.x && y < n.y + n.h + gap && y + nodeH + gap > n.y);
      const cursor = { x: 80, y: 480 };
      const ops: GraphOp[] = lines.map((line, i) => {
        const cleaned = line.replace(/^[-*•]\s*/, '');
        const [label, sub] = cleaned.split(':').map(s => s.trim());
        while (overlaps(cursor.x, cursor.y)) cursor.x += nodeW + gap;
        if (cursor.x > 1400) { cursor.x = 80; cursor.y += nodeH + gap + 48; }
        const op = {
          op: 'add_node' as const, id: `p${Date.now().toString(36)}${i}`,
          label: label.slice(0, 60), sublabel: sub?.slice(0, 60),
          x: snap4(cursor.x), y: snap4(cursor.y),
        };
        cursor.x += nodeW + gap;
        return op;
      });
      mutate(ops);
      setToast(`pasted ${lines.length} nodes`);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mutate]);

  // ---- PNG export client-side (render SVG → canvas → blob) ----
  const doExportPng = useCallback(async () => {
    try {
      const res = await fetch('/api/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir, format: 'svg' }),
      });
      if (!res.ok) { setToast('png export: svg fetch failed'); return; }
      const svgText = await res.text();
      const blob = new Blob([svgText], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scale || 2000; canvas.height = img.height * scale || 1200;
        const ctx = canvas.getContext('2d');
        if (!ctx) { setToast('png export: no canvas context'); return; }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob(b => {
          if (!b) { setToast('png export: toBlob failed'); return; }
          const a = document.createElement('a');
          a.href = URL.createObjectURL(b); a.download = 'diagram.png'; a.click();
          setToast('exported diagram.png');
        }, 'image/png');
        URL.revokeObjectURL(url);
      };
      img.onerror = () => setToast('png export: image load failed');
      img.src = url;
    } catch (e) { setToast(`png export failed: ${(e as Error).message}`); }
  }, [ir]);

  const doExport = useCallback(async (format: 'html' | 'svg' | 'png' | 'json') => {
    if (format === 'png') return doExportPng();
    try {
      const res = await fetch('/api/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir, format }),
      });
      if (!res.ok) { setToast(`export failed: ${res.status}`); return; }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `diagram.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      URL.revokeObjectURL(url);
      setToast(`exported ${name}`);
    } catch (e) { setToast(`export failed: ${(e as Error).message}`); }
  }, [ir, doExportPng]);

  const triggerRename = useCallback(() => {
    if (!selection) return;
    renameNonce.current += 1;
    setRenameTrigger({ nodeId: selection, nonce: renameNonce.current });
  }, [selection]);

  // ---- global keys ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'k') { e.preventDefault(); setPaletteOpen(p => !p); return; }
      if (mod && e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if (mod && (e.key === 'Z' && e.shiftKey || e.key === 'y')) { e.preventDefault(); redo(); return; }
      if (mod && e.key === 'e') { e.preventDefault(); doExport('html'); return; }
      if (e.key === 't' && !mod) { doTidy(); return; }
      if (e.key === 'f' && !mod) { doFit(); return; }
      if (e.key === 'Escape') { setPaletteOpen(false); setShowOmp(false); setSelection(null); return; }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, doExport, doTidy, doFit]);

  const rule = theme === 'dark' ? 'rgba(245,245,245,0.12)' : 'rgba(45,49,66,0.12)';
  const paper = theme === 'dark' ? '#2d3142' : '#f5f5f5';
  const ink = theme === 'dark' ? '#f5f5f5' : '#2d3142';
  const muted = theme === 'dark' ? '#bfc0c0' : '#4f5d75';
  const accent = theme === 'dark' ? '#f08a59' : '#eb6c36';
  const mono = "'Geist Mono', ui-monospace, monospace";
  const sans = "'Geist', system-ui, sans-serif";

  const geoOK = violations.v.length === 0;
  const pill = geoOK
    ? `geometry: clean · budget: ${ir.nodes.length}/9 nodes · ${ir.edges.length}/12 arrows`
    : `geometry: ${violations.v.map(x => `r${x.rule}${x.edgeId ? ':' + x.edgeId : ''}`).join(',')} · ${budget[0] ?? ''}`;

  const paletteCommands = useMemo(() => [
    { label: 'Tidy layout', key: 'T', run: doTidy },
    { label: 'Fit to view', key: 'F', run: doFit },
    { label: 'Ask omp…', key: 'O', run: () => setShowOmp(true) },
    { label: 'Rename node', key: '', run: triggerRename },
    { label: 'Toggle dark drafting', key: 'D', run: () => setTheme(t => t === 'light' ? 'dark' : 'light') },
    { label: 'Export HTML', key: '⌘E', run: () => doExport('html') },
    { label: 'Export SVG', key: '', run: () => doExport('svg') },
    { label: 'Export PNG', key: '', run: () => doExport('png') },
    { label: 'Open JSON', key: '', run: openJson },
    { label: 'Import Mermaid', key: '', run: () => doImport('mermaid') },
    { label: 'Import Excalidraw', key: '', run: () => doImport('excalidraw') },
    { label: 'Save JSON', key: '', run: () => doExport('json') },
    { label: 'Undo', key: '⌘Z', run: undo },
    { label: 'Redo', key: '⇧⌘Z', run: redo },
  ], [doTidy, doFit, doExport, undo, redo, doImport, triggerRename, openJson]);

  const filteredCommands = paletteCommands.filter(c => c.label.toLowerCase().includes(paletteQuery.toLowerCase()));

  const applyTheme = useCallback(() => {
    mutate([{ op: 'update_meta', title: ir.meta.title, subtitle: ir.meta.subtitle }]);
    setIr(prev => ({ ...prev, meta: { ...prev.meta, theme: theme } }));
  }, [ir.meta, mutate, theme]);

  useEffect(() => { applyTheme(); }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: paper, color: ink, fontFamily: sans }}>
      {/* toolbar */}
      <div data-testid="toolbar" style={{ height: 44, borderBottom: `1px solid ${rule}`, display: 'flex', alignItems: 'center', gap: 4, padding: '0 16px', flexShrink: 0 }}>
        <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 15 }}>Drafting Table</span>
        <span style={{ fontFamily: mono, fontSize: 9, color: muted, marginLeft: 8, letterSpacing: '0.1em' }}>{ir.type.toUpperCase()}</span>
        <span style={{ flex: 1 }} />
        {([
          ['TIDY', doTidy, 'tidy-btn'], ['FIT', doFit, 'fit-btn'],
          ['UNDO', undo, 'undo-btn'], ['REDO', redo, 'redo-btn'],
          ['ASK OMP', () => setShowOmp(true), 'omp-open'],
          ...(selection ? [['RENAME', triggerRename, 'rename-btn'] as [string, () => void, string]] : []),
          [`SKIN: ${theme.toUpperCase()}`, () => setTheme(t => t === 'light' ? 'dark' : 'light'), 'skin-btn'],
          ['OPEN JSON', openJson, 'open-json'],
          ['MERMAID', () => doImport('mermaid'), 'import-mermaid'], ['EXCALIDRAW', () => doImport('excalidraw'), 'import-excalidraw'],
          ['HTML', () => doExport('html'), 'export-html'], ['SVG', () => doExport('svg'), 'export-svg'], ['PNG', () => doExport('png'), 'export-png'], ['JSON', () => doExport('json'), 'export-json'],
        ] as [string, () => void, string][]).map(([label, fn, tid]) => (
          <button key={tid} data-testid={tid} onClick={fn} style={{ fontFamily: mono, fontSize: 10, letterSpacing: '0.06em', color: muted, background: 'transparent', border: '1px solid transparent', borderRadius: 4, padding: '4px 8px', cursor: 'pointer' }}>{label}</button>
        ))}
        <button data-testid="palette-btn" onClick={() => setPaletteOpen(p => !p)} style={{ fontFamily: mono, fontSize: 10, color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px', cursor: 'pointer' }}>⌘K</button>
      </div>

      {/* budget nudge */}
      {budget.length > 0 && (
        <div data-testid="budget-nudge" style={{ fontFamily: mono, fontSize: 9, color: accent, padding: '4px 16px', borderBottom: `1px solid ${rule}` }}>
          {budget.join(' · ')} — ask omp to split into Overview + Detail?
        </div>
      )}

      {/* canvas + drawer */}
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        <Canvas ir={ir} onChange={mutate} selection={selection} onSelect={setSelection} theme={theme}
          renameTrigger={renameTrigger} onRenameDone={() => setRenameTrigger(null)} />
        {showOmp && (
          <OmpPanel
            ir={ir} pendingOps={pendingOps} status={ompStatus} statusMsg={ompMsg} elapsed={elapsed}
            onPrompt={askOmp} onCancel={cancelOmp} onApply={applyPending} onDiscard={discardPending}
            onToggleOp={idx => setDisabledOps(prev => { const n = new Set(prev); if (n.has(idx)) n.delete(idx); else n.add(idx); return n; })}
            disabledOps={disabledOps} theme={theme}
            sessionMode={sessionMode} sessionId={sessionId}
            onSessionMode={setSessionMode} onSessionId={setSessionId}
          />
        )}

        {/* inspector pill */}
        <div data-testid="inspector-pill" style={{
          position: 'absolute', right: 16, bottom: 14, fontFamily: mono, fontSize: 10,
          color: geoOK ? muted : accent, background: paper, border: `1px solid ${geoOK ? rule : accent}`,
          borderRadius: 4, padding: '4px 8px', pointerEvents: 'none',
        }}>{pill}</div>

        {/* toast */}
        {toast && (
          <div data-testid="toast" style={{ position: 'absolute', left: 16, bottom: 14, fontFamily: mono, fontSize: 10, color: muted, background: paper, border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px' }}>{toast}</div>
        )}

        {/* palette */}
        {paletteOpen && (
          <div data-testid="palette" style={{ position: 'absolute', left: '50%', top: 60, transform: 'translateX(-50%)', width: 420, background: paper, border: `1px solid ${rule}`, borderRadius: 8, padding: 12, zIndex: 50 }}>
            <input
              autoFocus data-testid="palette-input"
              placeholder="Type a command…"
              value={paletteQuery}
              onChange={e => setPaletteQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && filteredCommands[0]) { filteredCommands[0].run(); setPaletteOpen(false); setPaletteQuery(''); }
                else if (e.key === 'Escape') { setPaletteOpen(false); setPaletteQuery(''); }
              }}
              style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', color: ink, fontFamily: mono, fontSize: 12 }}
            />
            <div style={{ borderTop: `1px solid ${rule}`, marginTop: 8, paddingTop: 8 }}>
              {filteredCommands.map(c => (
                <div key={c.label} data-testid={`palette-cmd-${c.label.replace(/\W+/g, '-').toLowerCase()}`}
                  onClick={() => { c.run(); setPaletteOpen(false); setPaletteQuery(''); }}
                  style={{ padding: '4px 0', cursor: 'pointer', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                  <span>{c.label}</span><span style={{ fontFamily: mono, fontSize: 9, color: muted }}>{c.key}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
