/**
 * Linked-session dispatch for ASK OMP:
 *  - 'orca': send the prompt to a linked Orca chat session, wait for its turn, read its reply.
 *  - 'omp-fork': run `omp -p --fork <id> ...` (borrows context safely without mutating the source session).
 */
import { spawn } from 'node:child_process';
import { validSessionId } from './sessions';
import { buildPrompt, validatePatch, extractJson } from '../core/omp-bridge';
import type { OmpRequest } from '../core/omp-bridge';
import { extractYieldData } from '../core/omp-server';

export interface OrcaLinkResult {
  ops: unknown[];
  notes: string;
  mode: 'orca';
  synced?: boolean;
  error?: string;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string; code: number | null; error?: string }> {
  const { promise, resolve } = Promise.withResolvers<{ stdout: string; stderr: string; code: number | null; error?: string }>();
  let stdout = '', stderr = '';
  try {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('close', code => resolve({ stdout, stderr, code }));
    child.on('error', e => resolve({ stdout, stderr, code: null, error: e.message }));
  } catch (e) {
    resolve({ stdout, stderr, code: null, error: (e as Error).message });
  }
  return promise;
}

export function spawnOmpFork(req: OmpRequest, sessionId: string, schemaPath: string): Promise<{ stdout: string; stderr: string; code: number | null; error?: string }> {
  const prompt = buildPrompt(req);
  return run('omp', [
    '-p', '--mode', 'json', '--output-schema', schemaPath, '--output-schema-mode', 'permissive',
    '--max-time', '120', '--no-skills', '--no-extensions', '--no-lsp', '--thinking', 'low',
    '--fork', sessionId,
    prompt,
  ], 130_000);
}

/** @deprecated Kept as alias for backwards compatibility; delegates safely to spawnOmpFork. */
export const spawnOmpResume = spawnOmpFork;

/**
 * Send the structured prompt to a linked Orca session, wait for the turn (bounded),
 * and read back the reply. Returns ops parsed from the reply JSON, or a live-sync
 * marker if the Orca agent applied the patch itself via /api/ir/patch.
 */
export async function dispatchOrca(req: OmpRequest, sessionId: string, opts: { liveFile?: string; apiBase: string }): Promise<OrcaLinkResult> {
  if (!validSessionId(sessionId)) return { ops: [], notes: '', mode: 'orca', error: 'invalid session id' };
  const prompt = buildPrompt(req) +
    `\nLINKED DIAGRAM SESSION: you may reply with a JSON patch {"ops":[...],"notes":"..."} ONLY, or apply the patch directly via POST ${opts.apiBase}/api/ir/patch${opts.liveFile ? `?file=${encodeURIComponent(opts.liveFile)}` : ''} with body {"ops":[...],"notes":"..."} (then reply just {"applied":true}).`;

  const send = await run('orca', ['agent', 'send', sessionId, prompt, '--json'], 15_000);
  if (send.error) return { ops: [], notes: '', mode: 'orca', error: `orca send failed: ${send.error}` };
  if (send.code !== 0) return { ops: [], notes: '', mode: 'orca', error: `orca send exit ${send.code}: ${send.stderr.slice(0, 200)}` };
  const sendParsed = extractJson(send.stdout) as { requestId?: string; result?: { requestId?: string }; ok?: boolean } | null;
  const requestId = sendParsed?.result?.requestId ?? sendParsed?.requestId;
  if (!requestId) return { ops: [], notes: '', mode: 'orca', error: `orca send gave no request id: ${send.stdout.slice(0, 200)}` };

  const wait = await run('orca', ['agent', 'wait', requestId, '--timeout', '110', '--json'], 120_000);
  const waitParsed = extractJson(wait.stdout) as { status?: string; outcome?: string; result?: { status?: string } } | null;
  const status = waitParsed?.result?.status ?? waitParsed?.status ?? waitParsed?.outcome;
  if (status !== 'done') {
    return { ops: [], notes: '', mode: 'orca', error: `orca turn did not finish (status: ${status ?? 'unknown'}, exit ${wait.code})` };
  }

  const read = await run('orca', ['agent', 'read', sessionId, '--limit', '5', '--json'], 15_000);
  const readParsed = extractJson(read.stdout) as { result?: { entries?: { role?: string; text?: string }[] }; entries?: { role?: string; text?: string }[] } | null;
  const entries = readParsed?.result?.entries ?? readParsed?.entries ?? [];
  const lastAssistant = [...(entries as { role?: string; text?: string }[])].reverse().find(e => e.role !== 'user')?.text ?? '';

  const parsed = extractYieldData(lastAssistant) ?? extractJson(lastAssistant);
  if (parsed && typeof parsed === 'object') {
    const o = parsed as { ops?: unknown; notes?: unknown; applied?: unknown };
    if (o.applied === true) return { ops: [], notes: 'applied live via linked Orca session', mode: 'orca', synced: true };
    const v = validatePatch(parsed);
    if (v.ops.length) return { ops: v.ops as unknown[], notes: v.notes ?? '', mode: 'orca' };
  }
  return { ops: [], notes: lastAssistant.slice(0, 500) || 'no readable reply from Orca session', mode: 'orca' };
}
