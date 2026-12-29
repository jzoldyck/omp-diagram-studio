/** App shell: toolbar + contextual inspector + canvas + HTML ADR round-trip + omp drawer + palette. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiagramIR, GraphOp, DetailLevel } from '../core/ir';
import {
  applyOps, emptyIR, budgetWarnings, budgetLimits, snap4, DIAGRAM_TYPES, type DiagramType,
  zonePolygonPoints, deletePolygonVertex, deriveZoneIdForNode, MIN_ZONE_POLYGON_POINTS,
} from '../core/ir';
import { Canvas } from './Canvas';
import { InspectorBar } from './InspectorBar';
import { OmpPanel } from './OmpPanel';
import { tidyLayout, contentBounds } from './tidy';
import { verifyGeometry, routeAll, type Violation } from '../core/router';
import { mermaidToIR, excalidrawToIR } from './import';
import { extractIrFromHtml, patchHtmlWithDiagram } from './html-roundtrip';
import { renderSVG } from './export';
import { ChartPreview, isChartType } from './chart-render';
import { TypePreview, isGraphBackedType } from './type-render';
import { MatrixEditor } from './MatrixEditor';
import { normalizeDiagramIR } from '../core/ir';
import { typeStarter } from './type-starters';
import { alignSelection, autoFitSelection, type SelectionEntity } from './selection-layout';
import { autoFormatDiagram, formatSelection } from './auto-format';

const LS_KEY = 'omp-diagram-studio:ir';
const SAVE_DEBOUNCE_MS = 400;

interface HistoryEntry { before: DiagramIR; after: DiagramIR }
interface LinkedHtmlState {
  mode: 'server' | 'browser';
  path: string;
  diagramId?: string;
  diagramIndex?: number;
  originalHtml?: string; // only for browser-uploaded HTML files
}

export function App() {
  const [ir, setIr] = useState<DiagramIR>(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DiagramIR;
        if (parsed && parsed.version === 1) return normalizeDiagramIR(parsed);
      }
    } catch { /* fall through to empty */ }
    return emptyIR();
  });
  const [liveFile, setLiveFile] = useState<string | null>(null);
  const [linkedHtml, setLinkedHtml] = useState<LinkedHtmlState | null>(null);
  const serverSyncRef = useRef<string>('');
  const saveTimer = useRef<number | undefined>(undefined);
  const saveInFlight = useRef(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [editingPolygonId, setEditingPolygonId] = useState<string | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const [renameTrigger, setRenameTrigger] = useState<{ nodeId: string; nonce: number } | null>(null);
  const renameNonce = useRef(0);
  const [theme, setTheme] = useState<'light' | 'dark'>(ir.meta.theme);
  const [showOmp, setShowOmp] = useState(false);
  const [ompStatus, setOmpStatus] = useState<'idle' | 'thinking' | 'error' | 'done'>('idle');
  const [ompMsg, setOmpMsg] = useState('');
  const [pendingOps, setPendingOps] = useState<GraphOp[]>([]);
  const [sessionMode, setSessionMode] = useState<'fresh' | 'orca' | 'omp-fork'>('fresh');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [disabledOps, setDisabledOps] = useState<Set<number>>(new Set());
  const [elapsed, setElapsed] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [highlight, setHighlight] = useState<{ id: string; nonce: number } | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  const [ompPreset, setOmpPreset] = useState<string | null>(null);
  const [ompPresetNonce, setOmpPresetNonce] = useState(0);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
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
    if (liveFile === null) return; // '' = server default live file
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const serialized = JSON.stringify(irRef.current);
      if (serialized === serverSyncRef.current || saveInFlight.current) return;
      saveInFlight.current = true;
      fetch(`/api/ir?file=${encodeURIComponent(liveFile)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      })
        .then(() => { serverSyncRef.current = serialized; setLastSavedAt(Date.now()); })
        .catch(() => { /* offline */ })
        .finally(() => { saveInFlight.current = false; });
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(saveTimer.current);
  }, [ir, liveFile]);

  // initial load from ?new=1 (blank canvas), ?html=... (HTML ADR round-trip), and/or ?file= / ?open= (JSON live sync + SSE)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const newParam = params.get('new');
    const htmlParam = params.get('html');
    const diagramParam = params.get('diagram') ?? undefined;
    const fileParam = params.get('file') ?? params.get('open');
    let es: EventSource | null = null;

    const connectSSE = (fileQ: string) => {
      es = new EventSource(`/api/events${fileQ}`);
      es.addEventListener('ir_update', ev => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as { ir: DiagramIR };
          if (payload.ir && payload.ir.version === 1) {
            const normalized = normalizeDiagramIR(payload.ir);
            const serialized = JSON.stringify(normalized);
            if (serialized === serverSyncRef.current) return;
            serverSyncRef.current = serialized;
            setIr(normalized);
          }
        } catch { /* malformed event */ }
      });
      es.onerror = () => { /* auto-reconnect */ };
    };

    if (newParam === '1' || newParam === 'true') {
      let cancelled = false;
      const fileQ = fileParam ? `?file=${encodeURIComponent(fileParam)}` : '';
      const fresh = emptyIR();
      serverSyncRef.current = JSON.stringify(fresh);
      setIr(fresh);
      try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
      connectSSE(fileQ);
      (async () => {
        try {
          await fetch(`/api/ir/reset${fileQ}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        } catch { /* offline */ }
        if (!cancelled) setLiveFile(fileParam ?? '');
      })();
      return () => { cancelled = true; es?.close(); };
    }

    if (htmlParam) {
      (async () => {
        try {
          const res = await fetch('/api/html/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: htmlParam, diagramId: diagramParam, loadIntoLive: Boolean(fileParam), file: fileParam ?? undefined }),
          });
          if (res.ok) {
            const data = await res.json() as { path: string; ir: DiagramIR; diagramId: string; diagramIndex: number; source: string };
            serverSyncRef.current = JSON.stringify(data.ir);
            setIr(data.ir);
            setLinkedHtml({ mode: 'server', path: data.path, diagramId: data.diagramId, diagramIndex: data.diagramIndex });
            setToast(`opened HTML ADR (${data.source}): ${data.diagramId}`);
          } else {
            const err = await res.text();
            setToast(`open HTML failed: ${err.slice(0, 120)}`);
          }
        } catch (e) {
          setToast(`open HTML failed: ${(e as Error).message}`);
        }
      })();
    }

    if (fileParam) {
      setLiveFile(fileParam);
      (async () => {
        if (!htmlParam) {
          try {
            const res = await fetch(`/api/ir?file=${encodeURIComponent(fileParam)}`);
            if (res.ok) {
              const loaded = await res.json() as DiagramIR;
              if (loaded && loaded.version === 1) {
                const normalized = normalizeDiagramIR(loaded);
                serverSyncRef.current = JSON.stringify(normalized);
                setIr(normalized);
              }
            }
          } catch { /* offline */ }
        }
        connectSSE(`?file=${encodeURIComponent(fileParam)}`);
      })();
    } else if (!htmlParam) {
      // no ?file=: hydrate the default live file so API/AI co-edits (POST /api/ir/patch on
      // .studio-live.json) show up in the browser. Server content wins over the localStorage
      // backup; shortcut: no merge — offline local-only work is kept only when the server
      // file is empty. SSE always connects: the live file may be empty now but patched later,
      // and events between the GET and subscribe must not be dropped. cancelled guards the
      // unmount race (EventSource + setState after unmount).
      let cancelled = false;
      connectSSE('');
      (async () => {
        try {
          const res = await fetch('/api/ir');
          if (res.ok && !cancelled) {
            const loaded = await res.json() as DiagramIR;
            if (loaded && loaded.version === 1 &&
                (loaded.nodes.length > 0 || loaded.edges.length > 0 || loaded.zones.length > 0 || loaded.matrix)) {
              const normalized = normalizeDiagramIR(loaded);
              serverSyncRef.current = JSON.stringify(normalized);
              setIr(normalized);
            }
          }
        } catch { /* offline */ }
        if (!cancelled) setLiveFile('');
      })();
      return () => { cancelled = true; es?.close(); };
    }
    return () => { es?.close(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const newDiagram = useCallback(async () => {
    const fresh = emptyIR();
    const serialized = JSON.stringify(fresh);
    serverSyncRef.current = serialized;
    setIr(fresh);
    setHistory([]);
    setRedoStack([]);
    setSelection([]);
    setLinkedHtml(null);
    try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
    const fileQ = liveFile ? `?file=${encodeURIComponent(liveFile)}` : '';
    try {
      await fetch(`/api/ir/reset${fileQ}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    } catch { /* offline */ }
    setToast('new blank diagram');
  }, [liveFile]);

  const openJson = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = normalizeDiagramIR(JSON.parse(await file.text()));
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

  const openHtmlFile = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.html,.htm,text/html';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const rawHtml = await file.text();
        const extracted = extractIrFromHtml(rawHtml);
        const normalized = normalizeDiagramIR(extracted.ir);
        serverSyncRef.current = JSON.stringify(normalized);
        setIr(normalized);
        setLinkedHtml({
          mode: 'browser',
          path: file.name,
          diagramId: extracted.diagramId,
          diagramIndex: extracted.diagramIndex,
          originalHtml: rawHtml,
        });
        setToast(`opened ${file.name} (${extracted.source}: ${extracted.ir.zones.length} zones, ${extracted.ir.nodes.length} nodes)`);
      } catch (e) {
        setToast(`open HTML failed: ${(e as Error).message}`);
      }
    };
    input.click();
  }, []);

  const saveBackHtml = useCallback(async () => {
    if (!linkedHtml) return;
    if (linkedHtml.mode === 'server') {
      try {
        const res = await fetch('/api/html/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: linkedHtml.path,
            ir: irRef.current,
            diagramId: linkedHtml.diagramId,
            diagramIndex: linkedHtml.diagramIndex,
          }),
        });
        const data = await res.json() as { saved?: string; bytes?: number; error?: string };
        if (!res.ok) { setToast(`save HTML failed: ${data.error ?? res.status}`); return; }
        setLastSavedAt(Date.now());
        setToast(`saved back to ${data.saved} (${data.bytes} bytes)`);
      } catch (e) {
        setToast(`save HTML failed: ${(e as Error).message}`);
      }
    } else if (linkedHtml.originalHtml) {
      const { svg } = renderSVG(irRef.current, { forExport: true, slug: linkedHtml.diagramId });
      const patched = patchHtmlWithDiagram(linkedHtml.originalHtml, irRef.current, svg, {
        diagramId: linkedHtml.diagramId,
        diagramIndex: linkedHtml.diagramIndex,
      });
      setLinkedHtml(prev => prev ? { ...prev, originalHtml: patched.html } : prev);
      const blob = new Blob([patched.html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = linkedHtml.path;
      a.click();
      URL.revokeObjectURL(url);
      setToast(`downloaded patched ${linkedHtml.path}`);
    }
  }, [linkedHtml]);

  const mutate = useCallback((ops: GraphOp[]) => {
    const before = irRef.current;
    const { ir: next, applied, rejected } = applyOps(before, ops);
    if (applied.length && JSON.stringify(next) !== JSON.stringify(before)) {
      setHistory(h => [...h.slice(-49), { before, after: next }]);
      setRedoStack([]);
      setIr(next);
    }
    if (rejected.length) setToast(rejected[0]);
    return { applied, rejected, next };
  }, []);

  const convertNodeToZone = useCallback((nodeId: string) => {
    const zoneId = deriveZoneIdForNode(irRef.current, nodeId);
    const { applied } = mutate([{ op: 'convert_node_to_zone', id: nodeId, zoneId }]);
    if (applied.length) {
      setSelection([zoneId]);
      setEditingPolygonId(null);
      setSelectedVertex(null);
    }
  }, [mutate]);

  const undo = useCallback(() => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory(h => h.slice(0, -1));
    setRedoStack(r => [...r, last]);
    setIr(last.before);
  }, [history]);

  const redo = useCallback(() => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack(r => r.slice(0, -1));
    setHistory(h => [...h, last]);
    setIr(last.after);
  }, [redoStack]);

  const addZone = useCallback((parentId?: string) => {
    const parent = parentId ? irRef.current.zones.find(z => z.id === parentId) : undefined;
    const id = `z_${Date.now().toString(36)}${irRef.current.zones.length}`;
    const x = parent ? snap4(parent.x + 20) : 80;
    const y = parent ? snap4(parent.y + 36) : 80;
    const w = parent ? Math.max(160, snap4(parent.w - 40)) : 360;
    const h = parent ? Math.max(112, snap4(parent.h - 56)) : 240;
    mutate([{ op: 'add_zone', id, label: parent ? 'Nested group' : 'Container', parent: parent?.id ?? null, x, y, w, h }]);
    setSelection([id]);
  }, [mutate]);

  const toggleDetail = useCallback(() => {
    const next: DetailLevel = (irRef.current.meta.detail ?? 'balanced') === 'balanced' ? 'faithful' : 'balanced';
    mutate([{ op: 'update_meta', detail: next }]);
    setToast(`detail mode: ${next}`);
  }, [mutate]);

  const violations = useMemo<{ v: Violation[]; routesOK: boolean }>(() => {
    const { routes } = routeAll(ir);
    return { v: verifyGeometry(ir, routes), routesOK: true };
  }, [ir]);
  const budget = useMemo(() => budgetWarnings(ir), [ir]);

  // ---- omp flow ----
  const askOmp = useCallback(async (instruction: string, files: string[], mode?: 'fresh' | 'orca' | 'omp-fork', sid?: string | null) => {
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
      const ops: GraphOp[] = tidied.nodes.map(n => ({ op: 'move_node', id: n.id, x: n.x, y: n.y }));
      setIr(prev => {
        const { applied } = applyOps(prev, ops);
        if (applied.length) setHistory(h => [...h.slice(-49), { before: prev, after: tidied }]);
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
      const ops: GraphOp[] = [
        ...ir.nodes.map(n => ({ op: 'remove_node' as const, id: n.id })),
        ...ir.zones.map(z => ({ op: 'remove_zone' as const, id: z.id })),
        ...imported.zones.map(z => ({ op: 'add_zone' as const, id: z.id, label: z.label, x: z.x, y: z.y, w: z.w, h: z.h })),
        ...imported.nodes.map(n => ({ op: 'add_node' as const, id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag, role: n.role, x: n.x, y: n.y, zone: n.zone })),
        ...imported.edges.map(e => ({ op: 'add_edge' as const, id: e.id, source: e.source, target: e.target, label: e.label, style: e.style })),
        { op: 'update_meta', title: imported.meta.title },
      ];
      mutate(ops);
      setToast(`imported ${imported.nodes.length} nodes from ${format}`);
    };
    input.click();
  }, [ir.nodes, ir.zones, mutate]);

  // ---- paste bullets ----
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) return;
      e.preventDefault();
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
          label: label.slice(0, 80), sublabel: sub?.slice(0, 240),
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

  // ---- PNG / HTML / SVG / JSON export ----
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
    if (selection.length !== 1) return;
    renameNonce.current += 1;
    setRenameTrigger({ nodeId: selection[0], nonce: renameNonce.current });
  }, [selection]);

  const enterPolygonEdit = useCallback((zoneId: string) => {
    const z = irRef.current.zones.find(item => item.id === zoneId);
    if (!z) return;
    if (!z.points || z.points.length < MIN_ZONE_POLYGON_POINTS) {
      mutate([{ op: 'update_zone', id: z.id, points: zonePolygonPoints(z) }]);
    }
    setSelection([z.id]);
    setEditingPolygonId(z.id);
    setSelectedVertex(null);
  }, [mutate]);

  const exitPolygonEdit = useCallback(() => {
    setEditingPolygonId(null);
    setSelectedVertex(null);
  }, []);

  const deleteSelectedVertex = useCallback((zoneId: string, vertexIndex: number) => {
    const z = irRef.current.zones.find(item => item.id === zoneId);
    if (!z?.points) return;
    if (z.points.length <= MIN_ZONE_POLYGON_POINTS) {
      setToast(`polygon requires at least ${MIN_ZONE_POLYGON_POINTS} vertices`);
      return;
    }
    const nextPts = deletePolygonVertex(z.points, vertexIndex);
    if (!nextPts) {
      setToast('cannot delete vertex: remaining polygon would be invalid');
      return;
    }
    mutate([{ op: 'update_zone', id: z.id, points: nextPts }]);
    setSelectedVertex(prev => {
      if (prev === null) return null;
      if (prev === vertexIndex) return Math.min(vertexIndex, nextPts.length - 1);
      if (prev > vertexIndex) return prev - 1;
      return prev;
    });
  }, [mutate]);

  useEffect(() => {
    if (!editingPolygonId) return;
    if (selection.length !== 1 || selection[0] !== editingPolygonId) {
      setEditingPolygonId(null);
      setSelectedVertex(null);
      return;
    }
    const z = ir.zones.find(item => item.id === editingPolygonId);
    if (!z || !z.points || z.points.length < MIN_ZONE_POLYGON_POINTS) {
      setEditingPolygonId(null);
      setSelectedVertex(null);
      return;
    }
    if (selectedVertex !== null && selectedVertex >= z.points.length) {
      setSelectedVertex(z.points.length - 1);
    }
  }, [editingPolygonId, selection, ir.zones, selectedVertex]);

  const doAlign = useCallback((mode: Parameters<typeof alignSelection>[2]) => {
    const entities: SelectionEntity[] = [
      ...irRef.current.nodes.map(n => ({ id: n.id, kind: 'node' as const, x: n.x, y: n.y, w: n.w, h: n.h })),
      ...irRef.current.zones.map(z => ({ id: z.id, kind: 'zone' as const, x: z.x, y: z.y, w: z.w, h: z.h, parent: z.parent })),
    ];
    const ops = alignSelection(entities, selection, mode);
    if (ops.length) { mutate(ops); setToast(`aligned ${selection.length} selected items`); }
  }, [mutate, selection]);

  const doAutoFit = useCallback(() => {
    const ops = autoFitSelection(irRef.current, selection);
    if (ops.length) { mutate(ops); setToast('equalized selected nodes and fitted their parent zone'); }
  }, [mutate, selection]);

  const doAutoFormat = useCallback(() => {
    const result = autoFormatDiagram(irRef.current);
    if (result.changed) { mutate(result.ops); setToast(`auto format: ${result.ops.length} geometry updates`); }
    else setToast('already auto formatted');
  }, [mutate]);

  const doFormatSelection = useCallback(() => {
    if (!selection.length) { setToast('select elements to format'); return; }
    const result = formatSelection(irRef.current, selection);
    if (result.changed) { mutate(result.ops); setToast(`format selection: ${result.ops.length} geometry updates`); }
    else setToast('selection already formatted');
  }, [mutate, selection]);

  const detail = ir.meta.detail ?? 'balanced';
  const lim = budgetLimits(detail);
  const editableCanvas = ['architecture', 'flowchart', 'nested'].includes(ir.type);

  // REDRAW · DESIGN preset: one-tap omp instruction encoding the diagram-design editorial
  // output spec (zoning, roles/statuses, audience naming, degrade ladder, fidelity ledger).
  // Naming honors ir.meta.detail: faithful keeps technical sublabels; balanced applies the
  // degrade ladder before collapsing.
  const REDRAW_PROMPT = useMemo(() => [
    'Redraw this diagram to the diagram-design editorial spec (human-in-the-loop: I will review your proposed ops before applying).',
    'Keep every node/zone/edge id and pinned:true positions; never delete elements the story needs.',
    'Zoning: if more than 9 nodes, every node sits in a labeled zone (2-4 top-level zones, nesting up to depth 6); collapse leaf clusters that do not carry the story.',
    'Proportional sizing & typography: vary node w/h by role and container grid (tall anchor actors spanning target zones, full-width spanning nodes above 2-up/3-up sibling columns, compact 36-44px stacked service lists; min 64x32); set optional fontSize (8-24) or omit for smart auto-fit.',
    'Roles input/backend/store/external/focal/security (max 2 focal); statuses active/target/proposed/retiring only where true; tags <=8 chars.',
    `Audience=mixed naming: expand acronyms once; ${detail === 'faithful' ? 'keep technical sublabels/namespaces that change a decision' : 'drop ports/versions unless they change a decision'}; edge labels <=14 chars, plain verbs (verifies/writes/notifies).`,
    `Respect the ${detail} detail budget (${lim.nodes} nodes / ${lim.edges} arrows); if over, apply the degrade ladder: decorative -> exact duplicates -> leaf clusters -> degree-1 sinks -> split overview+detail.`,
    'Notes: report every cut as a fidelity ledger (merged/collapsed/dropped/kept-in-full).',
  ].join(' '), [detail, lim.nodes, lim.edges]);

  const openOmp = useCallback((preset?: string) => {
    setOmpPreset(preset ?? null);
    setOmpPresetNonce(n => n + 1); // re-clicking REDRAW · DESIGN re-applies even for the same text
    setShowOmp(true);
  }, []);

  // ---- global keys ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'k') { e.preventDefault(); setPaletteOpen(p => !p); return; }
      if (e.key === '?') { setHelpOpen(h => !h); return; }
      if (e.key === 'r' && !mod && !e.shiftKey && !e.altKey) { openOmp(REDRAW_PROMPT); return; }
      if (mod && e.altKey && e.key.toLowerCase() === 'r') { e.preventDefault(); openOmp(REDRAW_PROMPT); return; }
      if (mod && e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if (mod && (e.key === 'Z' && e.shiftKey || e.key === 'y')) { e.preventDefault(); redo(); return; }
      if (mod && e.key === 's' && linkedHtml) { e.preventDefault(); void saveBackHtml(); return; }
      if (mod && e.key === 'e') { e.preventDefault(); doExport('html'); return; }
      if (e.key === 't' && !mod) { doTidy(); return; }
      if (e.key === 'f' && !mod) { doFit(); return; }
      if (e.key === 'Escape') {
        if (editingPolygonId) { exitPolygonEdit(); return; }
        setPaletteOpen(false); setShowOmp(false); setFileMenuOpen(false); setHelpOpen(false); setSelection([]);
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, doExport, doTidy, doFit, linkedHtml, saveBackHtml, openOmp, REDRAW_PROMPT, editingPolygonId, exitPolygonEdit]);

  const changeType = useCallback((type: DiagramType) => {
    if (isGraphBackedType(type) && irRef.current.nodes.length === 0 && irRef.current.edges.length === 0 && irRef.current.zones.length === 0) {
      const starter = typeStarter(type);
      if (starter) {
        const before = irRef.current;
        const after = type === 'dp-security-matrix' ? starter : { ...starter, meta: { ...starter.meta, theme: before.meta.theme, skin: before.meta.skin } };
        if (type === 'dp-security-matrix') after.meta = { ...after.meta, theme: before.meta.theme, skin: before.meta.skin };
        setIr(after);
        setHistory(h => [...h.slice(-49), { before, after }]);
        setRedoStack([]);
        setToast(`loaded ${type} starter`);
        return;
      }
    }
    mutate([{ op: 'update_meta', type }]);
    setToast(`visual type: ${type}`);
  }, [mutate]);

  const setSeries = useCallback((values: number[]) => {
    const clean = values.map(v => Number.isFinite(v) ? v : 0);
    mutate([{ op: 'update_meta', series: [{ id: 'series-1', label: irRef.current.meta.title || 'Series', values: clean, color: 'accent' }] }]);
  }, [mutate]);

  const rule = theme === 'dark' ? 'rgba(245,245,245,0.12)' : 'rgba(45,49,66,0.12)';
  const paper = theme === 'dark' ? '#2d3142' : '#f5f5f5';
  const ink = theme === 'dark' ? '#f5f5f5' : '#2d3142';
  const muted = theme === 'dark' ? '#bfc0c0' : '#4f5d75';
  const accent = theme === 'dark' ? '#f08a59' : '#eb6c36';
  const mono = "'Geist Mono', ui-monospace, monospace";
  const sans = "'Geist', system-ui, sans-serif";

  const geoOK = violations.v.length === 0;
  const pill = geoOK
    ? `geometry: clean · ${detail}: ${ir.nodes.length}/${lim.nodes} nodes · ${ir.edges.length}/${lim.edges} arrows · ${ir.zones.length} zones`
    : `geometry: ${violations.v.map(x => `r${x.rule}${x.edgeId ? ':' + x.edgeId : ''}`).join(',')} · ${budget[0] ?? ''}`;

  const paletteCommands = useMemo(() => [
    { label: 'New blank diagram (clear canvas)', key: '', run: () => void newDiagram() },
    { label: 'Add zone / container', key: '', run: () => addZone(selection.length === 1 && ir.zones.some(z => z.id === selection[0]) ? selection[0] : undefined) },
    { label: 'Toggle detail mode (balanced/faithful)', key: '', run: toggleDetail },
    ...DIAGRAM_TYPES.map(type => ({ label: `Visual type: ${type}`, key: '', run: () => changeType(type) })),
    { label: 'Open HTML ADR…', key: '', run: openHtmlFile },
    ...(linkedHtml ? [{ label: 'Save back to HTML ADR', key: '⌘S', run: () => void saveBackHtml() }] : []),
    { label: 'Tidy layout', key: 'T', run: doTidy },
    { label: 'Auto format diagram', key: '', run: doAutoFormat },
    { label: 'Fit to view', key: 'F', run: doFit },
    { label: 'Ask omp…', key: '', run: () => openOmp() },
    { label: 'Redraw with diagram-design (omp)', key: 'R', run: () => openOmp(REDRAW_PROMPT) },
    { label: 'Keyboard & mouse cheatsheet', key: '?', run: () => setHelpOpen(true) },
    { label: 'Rename selected', key: '⏎', run: triggerRename },
    { label: 'Toggle dark drafting', key: '', run: () => setTheme(t => t === 'light' ? 'dark' : 'light') },
    { label: 'Export HTML', key: '⌘E', run: () => doExport('html') },
    { label: 'Export SVG', key: '', run: () => doExport('svg') },
    { label: 'Export PNG', key: '', run: () => doExport('png') },
    { label: 'Open JSON', key: '', run: openJson },
    { label: 'Import Mermaid', key: '', run: () => doImport('mermaid') },
    { label: 'Import Excalidraw', key: '', run: () => doImport('excalidraw') },
    { label: 'Save JSON', key: '', run: () => doExport('json') },
    { label: 'Undo', key: '⌘Z', run: undo },
    { label: 'Redo', key: '⇧⌘Z', run: redo },
  ], [newDiagram, addZone, selection, ir.zones, ir.type, ir.matrix, toggleDetail, changeType, openHtmlFile, linkedHtml, saveBackHtml, doTidy, doAutoFormat, doFit, doExport, undo, redo, doImport, triggerRename, openJson, openOmp, REDRAW_PROMPT]);

  const filteredCommands = paletteCommands.filter(c => c.label.toLowerCase().includes(paletteQuery.toLowerCase()));

  // palette element menu: jump to + highlight any node, zone, or edge
  const highlightElement = useCallback((id: string) => {
    setSelection([id]);
    const nonce = Date.now();
    setHighlight({ id, nonce });
    clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlight(h => (h?.nonce === nonce ? null : h)), 1600);
  }, []);
  const paletteElements = useMemo(() => [
    ...ir.nodes.map(n => ({ id: n.id, kind: 'node', label: n.label })),
    ...ir.zones.map(z => ({ id: z.id, kind: 'zone', label: z.label })),
    ...ir.edges.map(e => ({ id: e.id, kind: 'edge', label: e.label ? `${e.source} → ${e.target} · ${e.label}` : `${e.source} → ${e.target}` })),
  ], [ir.nodes, ir.zones, ir.edges]);
  const filteredElements = paletteElements.filter(el => `${el.label} ${el.id}`.toLowerCase().includes(paletteQuery.toLowerCase()));

  const applyTheme = useCallback(() => {
    setIr(prev => prev.meta.theme === theme ? prev : ({ ...prev, meta: { ...prev.meta, theme } }));
  }, [theme]);

  useEffect(() => { applyTheme(); }, [applyTheme]);

  // FILE menu: everything file-level (new/open/import/export) collapsed out of the toolbar
  const fileMenuItems: [string, () => void, string, string][] = [
    ['NEW DIAGRAM', () => void newDiagram(), 'new-diagram', ''],
    ['OPEN HTML', openHtmlFile, 'open-html', ''],
    ...(linkedHtml ? [['SAVE HTML', () => void saveBackHtml(), 'save-html', '⌘S'] as [string, () => void, string, string]] : []),
    ['OPEN JSON', openJson, 'open-json', ''],
    ['IMPORT MERMAID', () => doImport('mermaid'), 'import-mermaid', ''],
    ['IMPORT EXCALIDRAW', () => doImport('excalidraw'), 'import-excalidraw', ''],
    ['EXPORT HTML', () => doExport('html'), 'export-html', '⌘E'],
    ['EXPORT SVG', () => doExport('svg'), 'export-svg', ''],
    ['EXPORT PNG', () => doExport('png'), 'export-png', ''],
    ['SAVE JSON', () => doExport('json'), 'export-json', ''],
  ];
  const toolbarBtn = (label: string, fn: () => void, tid: string) => (
    <button key={tid} data-testid={tid} onClick={fn} style={{
      fontFamily: mono, fontSize: 10, letterSpacing: '0.06em', whiteSpace: 'nowrap',
      color: muted, background: 'transparent', border: '1px solid transparent',
      borderRadius: 4, padding: '4px 7px', cursor: 'pointer',
    }}>{label}</button>
  );
  const divider = <span style={{ width: 1, height: 18, background: rule, margin: '0 8px', flexShrink: 0 }} />;

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: paper, color: ink, fontFamily: sans }}>
      {/* toolbar: brand · edit · ai · view · file-menu · palette */}
      <div data-testid="toolbar" style={{ height: 44, borderBottom: `1px solid ${rule}`, display: 'flex', alignItems: 'center', gap: 4, padding: '0 16px', flexShrink: 0, overflowX: 'auto' }}>
        <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 15, whiteSpace: 'nowrap' }}>Drafting Table</span>
        <label style={{ fontFamily: mono, fontSize: 9, color: muted, marginLeft: 8, letterSpacing: '0.1em', whiteSpace: 'nowrap' }} htmlFor="diagram-type">TYPE</label>
        <select id="diagram-type" data-testid="diagram-type" value={ir.type} onChange={e => changeType(e.target.value as DiagramType)} style={{ fontFamily: mono, fontSize: 9, color: ink, background: paper, border: `1px solid ${rule}`, borderRadius: 4, padding: '3px 5px', maxWidth: 150 }}>
          {DIAGRAM_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
        </select>
        {lastSavedAt !== null && (
          <span data-testid="saved-at" title={`Last saved ${new Date(lastSavedAt).toLocaleString()}`} style={{ fontFamily: mono, fontSize: 9, color: muted, marginLeft: 8, whiteSpace: 'nowrap' }}>
            Saved {new Date(lastSavedAt).toLocaleTimeString()}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {editableCanvas && toolbarBtn('+ ZONE', () => addZone(selection.length === 1 && ir.zones.some(z => z.id === selection[0]) ? selection[0] : undefined), 'add-zone-btn')}
        {editableCanvas && toolbarBtn('TIDY', doTidy, 'tidy-btn')}
        {editableCanvas && toolbarBtn('AUTO FORMAT', doAutoFormat, 'auto-format-btn')}
        {editableCanvas && selection.length > 0 && toolbarBtn('FORMAT SELECTION', doFormatSelection, 'format-selection-btn')}
        {toolbarBtn('FIT', doFit, 'fit-btn')}
        {toolbarBtn('UNDO', undo, 'undo-btn')}
        {toolbarBtn('REDO', redo, 'redo-btn')}
        {selection.length === 1 && toolbarBtn('RENAME', triggerRename, 'rename-btn')}
        {editableCanvas && selection.length > 1 && toolbarBtn('AUTO FIT', doAutoFit, 'auto-fit-toolbar-btn')}
        {divider}
        {toolbarBtn('ASK OMP', () => openOmp(), 'omp-open')}
        {toolbarBtn('REDRAW · DESIGN', () => openOmp(REDRAW_PROMPT), 'omp-redraw')}
        {divider}
        {toolbarBtn(`DETAIL: ${detail.toUpperCase()}`, toggleDetail, 'detail-btn')}
        {toolbarBtn(`SKIN: ${theme.toUpperCase()}`, () => setTheme(t => t === 'light' ? 'dark' : 'light'), 'skin-btn')}
        {divider}
        <button data-testid="file-menu-btn" onClick={() => setFileMenuOpen(o => !o)} style={{ fontFamily: mono, fontSize: 10, letterSpacing: '0.06em', color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px', cursor: 'pointer', whiteSpace: 'nowrap' }}>FILE ⌄</button>
        <button data-testid="help-btn" onClick={() => setHelpOpen(h => !h)} style={{ fontFamily: mono, fontSize: 10, color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px', cursor: 'pointer' }}>?</button>
        <button data-testid="palette-btn" onClick={() => setPaletteOpen(p => !p)} style={{ fontFamily: mono, fontSize: 10, color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px', cursor: 'pointer' }}>⌘K</button>
      </div>

      {/* keyboard & mouse cheatsheet */}
      {helpOpen && (
        <>
          <div onClick={() => setHelpOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 55 }} />
          <div data-testid="help-sheet" style={{ position: 'absolute', left: '50%', top: 60, transform: 'translateX(-50%)', width: 580, maxHeight: 'calc(100vh - 130px)', overflowY: 'auto', background: paper, border: `1px solid ${rule}`, borderRadius: 8, padding: 14, zIndex: 58 }}>
            <div style={{ fontFamily: mono, fontSize: 9, color: muted, letterSpacing: '0.08em', marginBottom: 6 }}>KEYBOARD & MOUSE</div>
            {([
              ['GENERAL', [
                ['⌘/Ctrl+K', 'command palette (filter; click element = select + pulse highlight)'],
                ['R · ⌘/Ctrl+Alt+R', 'REDRAW · DESIGN preset in the omp drawer'],
                ['⌘/Ctrl+Z', 'undo'],
                ['⌘/Ctrl+Shift+Z · ⌘/Ctrl+Y', 'redo'],
                ['T', 'tidy layout (pinned nodes keep their position)'],
                ['F', 'fit to view'],
                ['H · hold Space', 'pan / hand mode (drag anywhere to pan)'],
                ['+ · − · 0', 'zoom in · zoom out · reset 100%'],
                ['⌘/Ctrl+E', 'export HTML'],
                ['⌘/Ctrl+S', 'save back to linked HTML ADR'],
                ['Shift/Cmd/Ctrl + click', 'add or remove an item from selection'],
                ['Esc', 'close palette / drawer / FILE menu / sheet, clear selection'],
              ]],
              ['NODE SELECTED', [
                ['Enter', 'inline rename'],
                ['←↑↓→', 'nudge 4px (grid)'],
                ['1–7', 'role: focal · backend · store · external · input · optional · security'],
                ['⌘/Ctrl+D', 'duplicate (+40,+40)'],
                ['Del / Backspace', 'delete node + its edges'],
              ]],
              ['ZONE SELECTED', [
                ['←↑↓→', 'move 4px (children move with it; nudges selected vertex in shape edit)'],
                ['Del / Backspace', 'delete zone (or delete selected vertex in shape edit)'],
                ['EDIT SHAPE', 'toggle custom polygon mode (+ on edge adds vertex; right-click/Alt+click deletes)'],
              ]],
              ['EDGE SELECTED', [
                ['Del / Backspace', 'delete edge'],
              ]],
              ['TYPING (inline editor)', [
                ['Enter', 'commit node (or rename)'],
                ['Tab', 'commit node + connect edge to parent'],
                ['Esc', 'cancel'],
              ]],
              ['MOUSE', [
                ['click empty + type', 'create node there'],
                ['drag empty · Space+drag', 'pan canvas (also 1-finger drag on touch)'],
                ['wheel · Shift+wheel', 'pan vertical · pan horizontal'],
                ['⌘/Ctrl+wheel · 2-finger pinch', 'zoom in / out'],
                ['drag node/zone', 'snap to hidden 16px grid + smart guides (hold Alt = fine 4px; drop auto-parents to zone)'],
                ['right port dot', 'drag edge port→port'],
                ['double-click', 'inline rename'],
                ['corners & edges (selected)', '8-handle resize (width/height/both + live px badge)'],
              ]],
            ] as [string, [string, string][]][]).map(([section, rows]) => (
              <div key={section} style={{ marginBottom: 10 }}>
                <div style={{ fontFamily: mono, fontSize: 9, color: muted, letterSpacing: '0.08em', borderTop: `1px solid ${rule}`, paddingTop: 8, marginBottom: 2 }}>{section}</div>
                {rows.map(([key, desc]) => (
                  <div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '2px 0', fontSize: 12 }}>
                    <span style={{ fontFamily: mono, fontSize: 10, color: ink, whiteSpace: 'nowrap' }}>{key}</span>
                    <span style={{ color: muted, textAlign: 'right' }}>{desc}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}

      {/* FILE dropdown (open/import/export) */}
      {fileMenuOpen && (
        <>
          <div onClick={() => setFileMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 55 }} />
          <div data-testid="file-menu" style={{ position: 'fixed', top: 42, right: 16, zIndex: 60, background: paper, border: `1px solid ${rule}`, borderRadius: 8, padding: 10, minWidth: 230, display: 'flex', flexDirection: 'column', gap: 2, boxShadow: '0 4px 16px rgba(0,0,0,0.14)' }}>
            {fileMenuItems.map(([label, fn, tid, key]) => (
              <button key={tid} data-testid={tid} onClick={() => { fn(); setFileMenuOpen(false); }} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%',
                background: 'transparent', border: 'none', color: tid === 'save-html' ? accent : ink,
                fontFamily: mono, fontSize: 10, letterSpacing: '0.06em', padding: '5px 4px', cursor: 'pointer', textAlign: 'left',
              }}>
                <span>{label}</span>
                {key && <span style={{ color: muted, fontSize: 9 }}>{key}</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {/* linked HTML ADR banner */}
      {linkedHtml && (
        <div data-testid="html-link-bar" style={{ fontFamily: mono, fontSize: 9, color: muted, padding: '4px 16px', borderBottom: `1px solid ${rule}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>HTML ADR: <strong style={{ color: ink }}>{linkedHtml.path}</strong>{linkedHtml.diagramId ? ` · #${linkedHtml.diagramId}` : ''}</span>
          <span style={{ opacity: 0.7 }}>({linkedHtml.mode === 'server' ? 'in-place patch on save' : 'downloads patched HTML'})</span>
        </div>
      )}

      {/* contextual inspector for selected node / zone / edge */}
        {isChartType(ir.type) && (
          <div data-testid="chart-data" style={{ padding: '6px 16px', borderBottom: `1px solid ${rule}`, display: 'flex', alignItems: 'center', gap: 8, fontFamily: mono, fontSize: 9, color: muted }}>
            <label htmlFor="chart-values">VALUES (comma-separated)</label>
            <input id="chart-values" data-testid="chart-values" defaultValue={(ir.meta.series?.[0]?.values ?? [12, 20, 16, 28]).join(', ')} onChange={e => setSeries(e.target.value.split(',').map(v => Number(v.trim())))} style={{ width: 280, fontFamily: mono, fontSize: 10, color: ink, background: paper, border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 6px' }} />
            <span>Used by SVG/HTML/PNG export and the canvas preview.</span>
          </div>
        )}
        {ir.type === 'dp-security-matrix' && <MatrixEditor ir={ir} onChange={mutate} onError={setToast} theme={theme} />}
        {editableCanvas && selection.length > 1 && <div data-testid="multi-selection-bar" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, padding: '6px 16px', borderBottom: `1px solid ${rule}`, fontFamily: mono, fontSize: 9, color: muted }}>
          <span>{selection.length} SELECTED</span>
          {(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const).map(mode => (
            <button key={mode} data-testid={`align-${mode}`} onClick={() => doAlign(mode)} style={{ fontFamily: mono, fontSize: 9, color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '3px 6px', cursor: 'pointer' }}>
              {{ left: 'LEFT', hcenter: 'H CENTER', right: 'RIGHT', top: 'TOP', vcenter: 'V CENTER', bottom: 'BOTTOM' }[mode]}
            </button>
          ))}
          <button data-testid="auto-fit-btn" onClick={doAutoFit} title="Compact selected siblings to equal one-line text size, arrange by zone direction, and fit parent zone" style={{ fontFamily: mono, fontSize: 9, color: muted, background: 'transparent', border: `1px solid ${rule}`, borderRadius: 4, padding: '3px 6px', cursor: 'pointer' }}>EQUAL SIZE + FIT ZONE</button>
        </div>}
        {editableCanvas && <InspectorBar
        ir={ir}
        selection={selection.length === 1 ? selection[0] : null}
        onChange={mutate}
        onAddChildZone={pid => addZone(pid)}
        onClearSelection={() => setSelection([])}
        onConvertNodeToZone={convertNodeToZone}
        editingPolygonId={editingPolygonId}
        selectedVertex={selectedVertex}
        onEnterPolygonEdit={enterPolygonEdit}
        onExitPolygonEdit={exitPolygonEdit}
        onDeleteVertex={deleteSelectedVertex}
        theme={theme}
      />}

      {/* budget nudge */}
      {budget.length > 0 && (
        <div data-testid="budget-nudge" style={{ fontFamily: mono, fontSize: 9, color: accent, padding: '4px 16px', borderBottom: `1px solid ${rule}` }}>
          {budget.join(' · ')} — switch to DETAIL: FAITHFUL or ask omp to split into Overview + Detail?
        </div>
      )}

      {/* canvas + drawer */}
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        {isChartType(ir.type) ? <ChartPreview ir={ir} /> : !editableCanvas && isGraphBackedType(ir.type) ? <TypePreview ir={ir} /> : (
          <Canvas ir={ir} slug={linkedHtml?.diagramId ?? 'canvas'} onChange={mutate} selection={selection} onSelect={setSelection} theme={theme}
            renameTrigger={renameTrigger} onRenameDone={() => setRenameTrigger(null)} highlight={highlight}
            editingPolygonId={editingPolygonId} selectedVertex={selectedVertex}
            onSelectVertex={setSelectedVertex} onDeleteVertex={deleteSelectedVertex} onPolygonError={setToast} />
        )}
        {showOmp && (
          <OmpPanel
            ir={ir} pendingOps={pendingOps} status={ompStatus} statusMsg={ompMsg} elapsed={elapsed}
            key={ompPresetNonce}
            initialInstruction={ompPreset}
            onPrompt={askOmp} onCancel={cancelOmp} onApply={applyPending} onDiscard={discardPending}
            onToggleOp={idx => setDisabledOps(prev => { const n = new Set(prev); if (n.has(idx)) n.delete(idx); else n.add(idx); return n; })}
            disabledOps={disabledOps} theme={theme}
            sessionMode={sessionMode} sessionId={sessionId}
            onSessionMode={setSessionMode} onSessionId={setSessionId}
          />
        )}

        {/* inspector pill */}
        {editableCanvas && <div data-testid="inspector-pill" style={{
          position: 'absolute', right: 16, bottom: 14, fontFamily: mono, fontSize: 10,
          color: geoOK ? muted : accent, background: paper, border: `1px solid ${geoOK ? rule : accent}`,
          borderRadius: 4, padding: '4px 8px', pointerEvents: 'none',
        }}>{pill}</div>}

        {/* toast (sits cleanly above bottom-left zoom controls) */}
        {toast && (
          <div data-testid="toast" style={{ position: 'absolute', left: 16, bottom: 50, fontFamily: mono, fontSize: 10, color: muted, background: paper, border: `1px solid ${rule}`, borderRadius: 4, padding: '4px 8px' }}>{toast}</div>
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
                else if (e.key === 'Enter' && filteredElements[0]) { highlightElement(filteredElements[0].id); setPaletteOpen(false); setPaletteQuery(''); }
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
              {filteredElements.length > 0 && (
                <div style={{ borderTop: `1px solid ${rule}`, marginTop: 8, paddingTop: 6, fontFamily: mono, fontSize: 9, color: muted, letterSpacing: '0.08em' }}>
                  HIGHLIGHT · JUMP TO ELEMENT
                </div>
              )}
              {filteredElements.map(el => (
                <div key={el.id} data-testid={`palette-el-${el.id}`}
                  onClick={() => { highlightElement(el.id); setPaletteOpen(false); setPaletteQuery(''); }}
                  style={{ padding: '3px 0', cursor: 'pointer', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                  <span>{el.label}</span><span style={{ fontFamily: mono, fontSize: 9, color: muted }}>{el.kind}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
