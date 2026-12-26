/** Sample starter diagrams (empty-canvas onboarding) + shared fixtures for tests. */
import type { DiagramIR } from '../core/ir';
import { snap4 } from '../core/ir';

export interface Starter { name: string; ir: DiagramIR }

function base(title: string, type: DiagramIR['type'], detail: DiagramIR['meta']['detail'] = 'balanced'): DiagramIR {
  return { version: 1, type, meta: { title, theme: 'light', skin: 'default', detail }, zones: [], nodes: [], edges: [] };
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
    name: 'Nested platform',
    ir: (() => {
      const ir = base('Cloud Commerce Platform', 'architecture', 'faithful');
      ir.meta.subtitle = 'Nested cloud topology with L-shaped compute mesh and active vs target migration states';
      ir.meta.legend = true;
      ir.zones.push(
        { id: 'z_edge', label: 'Edge & Routing', x: 320, y: 40, w: 340, h: 100 },
        { id: 'z_gateway', label: 'API & Events', x: 320, y: 168, w: 420, h: 112 },
        { id: 'z_bus', label: 'Event Mesh', parent: 'z_gateway', icon: 'queue', x: 488, y: 200, w: 236, h: 68 },
        { id: 'z_cloud', label: 'Cloud Region', icon: 'cloud', x: 320, y: 312, w: 820, h: 504 },
        { id: 'z_k8s', label: 'Kubernetes Cluster', parent: 'z_cloud', icon: 'kubernetes', x: 336, y: 348, w: 620, h: 348 },
        { id: 'z_core', label: 'Core Services', parent: 'z_k8s', meta: 'ns-core', x: 352, y: 384, w: 280, h: 296 },
        { id: 'z_legacy', label: 'Legacy Monolith', parent: 'z_core', style: 'retiring', x: 368, y: 420, w: 248, h: 164 },
        { id: 'z_mesh', label: 'Worker Compute Mesh', parent: 'z_cloud', style: 'tinted', align: 'right', x: 344, y: 384, w: 596, h: 416, cutout: { corner: 'top-left', w: 312, h: 320 } },
        { id: 'z_batch', label: 'Batch VMs (outside K8s)', parent: 'z_mesh', style: 'dashed', x: 356, y: 712, w: 288, h: 80 },
        { id: 'z_data', label: 'Managed Data', parent: 'z_cloud', x: 976, y: 348, w: 148, h: 452 },
      );
      ir.nodes.push(
        { id: 'shoppers', label: 'Web & Mobile Clients', sublabel: 'browse & checkout', role: 'input', icon: 'users', align: 'left', x: 40, y: 44, w: 224, h: 64, pinned: false, zone: null },
        { id: 'merchants', label: 'Merchant Portal', sublabel: 'manage catalog\nview analytics\nconfigure payouts', role: 'input', icon: 'users', align: 'left', x: 40, y: 132, w: 224, h: 220, pinned: false, zone: null },
        { id: 'sre', label: 'Platform SRE', sublabel: 'operates cluster', role: 'input', icon: 'admin', align: 'left', x: 40, y: 400, w: 224, h: 64, pinned: false, zone: null },
        { id: 'sec', label: 'Trust & Safety', sublabel: 'fraud rules · audit', role: 'security', icon: 'lock', align: 'left', x: 40, y: 488, w: 224, h: 64, pinned: false, zone: null },

        { id: 'cdn', label: 'Global CDN', sublabel: 'edge cache', role: 'backend', x: 336, y: 76, w: 144, h: 52, pinned: false, zone: 'z_edge' },
        { id: 'waf', label: 'Edge WAF', sublabel: 'rate limit · tls', role: 'backend', x: 500, y: 76, w: 144, h: 52, pinned: false, zone: 'z_edge' },

        { id: 'rest_v1', label: 'Legacy REST v1', sublabel: 'read-only sunset', role: 'backend', status: 'retiring', x: 336, y: 208, w: 136, h: 56, pinned: false, zone: 'z_gateway' },
        { id: 'gql', label: 'GraphQL API', sublabel: 'federated', role: 'backend', status: 'active', x: 500, y: 224, w: 100, h: 36, pinned: false, zone: 'z_bus' },
        { id: 'webhooks', label: 'Webhook Hub', sublabel: 'to be created', role: 'backend', status: 'target', x: 612, y: 224, w: 100, h: 36, pinned: false, zone: 'z_bus' },

        { id: 'orders_v1', label: 'Order Engine v1', sublabel: 'sync pipeline · retiring', role: 'backend', status: 'retiring', x: 384, y: 452, w: 216, h: 52, pinned: false, zone: 'z_legacy' },
        { id: 'billing_v1', label: 'Billing Cron', sublabel: 'nightly · to migrate', role: 'backend', status: 'retiring', x: 384, y: 520, w: 216, h: 52, pinned: false, zone: 'z_legacy' },
        { id: 'catalog', label: 'Catalog Service', sublabel: 'products · media', role: 'store', x: 368, y: 604, w: 116, h: 60, pinned: false, zone: 'z_core' },
        { id: 'search', label: 'Search Index', sublabel: 'full-text · vector', role: 'store', x: 500, y: 604, w: 116, h: 60, pinned: false, zone: 'z_core' },

        { id: 'legacy_w', label: 'Static Workers', sublabel: 'fixed pool · retiring', role: 'backend', status: 'retiring', x: 672, y: 420, w: 252, h: 64, pinned: false, zone: 'z_mesh' },
        { id: 'auto_w', label: 'Autoscaled Workers', sublabel: 'ephemeral · event-driven', role: 'backend', status: 'target', x: 672, y: 508, w: 252, h: 64, pinned: false, zone: 'z_mesh' },
        { id: 'ml_rank', label: 'Realtime Ranking', sublabel: 'feature pipeline · proposed', role: 'backend', status: 'proposed', x: 672, y: 596, w: 252, h: 68, pinned: false, zone: 'z_mesh' },
        { id: 'batch_eu', label: 'Batch · region-a', role: 'external', x: 368, y: 740, w: 124, h: 44, pinned: false, zone: 'z_batch' },
        { id: 'batch_us', label: 'Batch · region-b', role: 'external', x: 508, y: 740, w: 124, h: 44, pinned: false, zone: 'z_batch' },

        { id: 'obj_store', label: 'Object Store', role: 'external', x: 992, y: 392, w: 116, h: 52, pinned: false, zone: 'z_data' },
        { id: 'cache_db', label: 'Redis Cache', role: 'external', x: 992, y: 468, w: 116, h: 52, pinned: false, zone: 'z_data' },
        { id: 'vault', label: 'Secret Vault', role: 'security', status: 'target', x: 992, y: 544, w: 116, h: 52, pinned: false, zone: 'z_data' },
        { id: 'pg_db', label: 'Managed SQL', role: 'store', x: 992, y: 620, w: 116, h: 52, pinned: false, zone: 'z_data' },
      );
      ir.edges.push(
        { id: 'e_shop', source: 'shoppers', target: 'z_edge', label: 'https', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_merch', source: 'merchants', target: 'z_edge', label: 'portal', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_api', source: 'merchants', target: 'z_gateway', label: 'graphql', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_ops', source: 'sre', target: 'z_core', label: 'operate', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_sec', source: 'sec', target: 'z_core', label: 'policy', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_poll', source: 'z_mesh', target: 'z_bus', label: 'consume · ack', style: 'link', bidirectional: true, sourceDir: 'top', targetDir: 'bottom' },
        { id: 'e_waf', source: 'z_mesh', target: 'waf', label: 'telemetry', style: 'default', bidirectional: true, sourceDir: 'top', targetDir: 'right' },
        { id: 'e_queue', source: 'z_legacy', target: 'legacy_w', label: 'jobs', style: 'dashed', bidirectional: true, sourceDir: 'right', targetDir: 'left' },
        { id: 'e_write', source: 'z_mesh', target: 'z_data', label: 'write', style: 'default', sourceDir: 'right', targetDir: 'left' },
        { id: 'e_secrets', source: 'z_data', target: 'z_mesh', label: 'secrets', style: 'dashed', sourceDir: 'left', targetDir: 'right' },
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
