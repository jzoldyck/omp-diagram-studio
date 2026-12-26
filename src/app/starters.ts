/** Sample starter diagrams (empty-canvas onboarding) + shared fixtures for tests. */
import type { DiagramIR } from '../core/ir';
import { snap4 } from '../core/ir';

export interface Starter { name: string; ir: DiagramIR }

function base(title: string, type: DiagramIR['type']): DiagramIR {
  return { version: 1, type, meta: { title, theme: 'light', skin: 'default' }, zones: [], nodes: [], edges: [] };
}

export const STARTERS: Starter[] = [
  {
    name: 'Auth architecture',
    ir: (() => {
      const ir = base('Auth architecture', 'architecture');
      const node = (id: string, label: string, role: DiagramIR['nodes'][number]['role'], x: number, y: number, sublabel?: string, tag?: string) => {
        ir.nodes.push({ id, label, role, x: snap4(x), y: snap4(y), w: 160, h: 72, pinned: false, zone: null, sublabel, tag });
      };
      node('client', 'Client', 'input', 80, 160, 'browser · ui');
      node('gw', 'API Gateway', 'backend', 320, 160, ':443 · jwt', 'API');
      node('auth', 'Auth Service', 'focal', 560, 160, 'oauth2 · pkce');
      node('db', 'User Store', 'store', 320, 360, 'postgres :5432');
      node('cache', 'Token Cache', 'store', 560, 360, 'redis :6379');
      node('ext', 'Identity Provider', 'external', 800, 160, 'sso');
      ir.edges.push(
        { id: 'e1', source: 'client', target: 'gw', label: 'https', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e2', source: 'gw', target: 'auth', label: 'auth', style: 'accent', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e3', source: 'auth', target: 'db', label: 'lookup', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e4', source: 'auth', target: 'cache', label: 'cache', style: 'dashed', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e5', source: 'auth', target: 'ext', label: 'oidc', style: 'link', sourceDir: 'auto', targetDir: 'auto' },
      );
      return ir;
    })(),
  },
  {
    name: 'Deploy pipeline',
    ir: (() => {
      const ir = base('Deploy pipeline', 'flowchart');
      const node = (id: string, label: string, role: DiagramIR['nodes'][number]['role'], x: number, y: number, sublabel?: string, tag?: string) => {
        ir.nodes.push({ id, label, role, x: snap4(x), y: snap4(y), w: 160, h: 72, pinned: false, zone: null, sublabel, tag });
      };
      node('commit', 'Commit', 'input', 80, 200, 'git push');
      node('ci', 'CI Build', 'backend', 320, 200, 'tests · lint');
      node('gate', 'Checks Pass?', 'backend', 560, 200, 'quality gate', 'DECIDE');
      node('stage', 'Staging', 'optional', 800, 80, 'smoke tests');
      node('prod', 'Production', 'focal', 800, 320, 'canary 10%');
      ir.edges.push(
        { id: 'e1', source: 'commit', target: 'ci', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e2', source: 'ci', target: 'gate', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e3', source: 'gate', target: 'stage', label: 'yes', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
        { id: 'e4', source: 'gate', target: 'prod', label: 'ship', style: 'accent', sourceDir: 'auto', targetDir: 'auto' },
      );
      return ir;
    })(),
  },
  {
    name: 'Layer stack',
    ir: (() => {
      const ir = base('Layer stack', 'layer-stack');
      const layer = (id: string, label: string, sublabel: string, y: number, role: DiagramIR['nodes'][number]['role']) => {
        ir.nodes.push({ id, label, role, x: 120, y: snap4(y), w: 640, h: 72, pinned: false, zone: null, sublabel });
      };
      layer('l1', 'Application', 'product surface', 120, 'backend');
      layer('l2', 'API', 'http · graphql', 220, 'focal');
      layer('l3', 'Services', 'domain logic', 320, 'backend');
      layer('l4', 'Data', 'postgres · s3', 420, 'store');
      layer('l5', 'Infra', 'k8s · terraform', 520, 'external');
      return ir;
    })(),
  },
];
