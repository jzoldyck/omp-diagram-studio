/** omp spawn helper shared by the server: async stream collect + availability probe. */
import { spawn } from 'node:child_process';

export const PATCH_SCHEMA = {
  type: 'object',
  required: ['ops'],
  properties: {
    ops: {
      type: 'array',
        items: {
          type: 'object', required: ['op'],
          properties: { op: { type: 'string' }, type: { type: 'string' }, series: { type: 'array' } },
        },
    },
    notes: { type: 'string' },
  },
} as const;

export interface SpawnResult { stdout: string; stderr: string; code: number | null }

export function spawnOmpStream(args: string[], timeoutMs: number): Promise<SpawnResult> {
  const { promise, resolve, reject } = Promise.withResolvers<SpawnResult>();
  const child = spawn('omp', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
  let stdout = '', stderr = '';
  child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  child.on('close', (code) => resolve({ stdout, stderr, code }));
  child.on('error', (e) => reject(e));
  return promise;
}

export async function ompAvailable(): Promise<boolean> {
  try {
    const { stdout, code } = await spawnOmpStream(['--version'], 8000);
    return code === 0 && stdout.includes('omp/');
  } catch {
    return false;
  }
}
