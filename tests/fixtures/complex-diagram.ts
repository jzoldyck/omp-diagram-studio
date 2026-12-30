/**
 * Deterministic complex DiagramIR fixture for auto-format tests.
 * 36 nodes across 3 root zones with nested sub-zones, varied labels/sublabels,
 * edges between zones, and pinned nodes. All coordinates/labels are synthetic mocks,
 * never copied from any screenshot.
 */
import type { DiagramIR, NodeIR, ZoneIR, EdgeIR, NodeRole } from '../../src/core/ir';

const ROLES: NodeRole[] = ['input', 'backend', 'store', 'external', 'security', 'optional', 'focal'];

function mockNode(
  id: string, label: string, x: number, y: number, zone: string | null,
  extra: Partial<NodeIR> = {},
): NodeIR {
  return {
    id, label, role: ROLES[id.charCodeAt(id.length - 1) % ROLES.length],
    x, y, w: 120 + (id.charCodeAt(0) % 5) * 24, h: 56 + (id.charCodeAt(1) % 3) * 16,
    pinned: false, zone, ...extra,
  };
}

function mockZone(
  id: string, label: string, x: number, y: number, w: number, h: number,
  extra: Partial<ZoneIR> = {},
): ZoneIR {
  return { id, label, x, y, w, h, layoutDirection: 'horizontal', ...extra };
}

function mockEdge(id: string, source: string, target: string, label?: string): EdgeIR {
  return { id, source, target, ...(label ? { label } : {}), style: 'default', sourceDir: 'auto', targetDir: 'auto' };
}

/** Build the complex fixture with fully deterministic geometry and text. */
export function complexDiagramFixture(): DiagramIR {
  const zones: ZoneIR[] = [
    mockZone('z-ingest', 'Ingestion Pipeline', 40, 40, 1200, 700, { layoutDirection: 'horizontal' }),
    mockZone('z-ingest-api', 'API Gateway Layer', 60, 100, 500, 400, { parent: 'z-ingest', layoutDirection: 'vertical' }),
    mockZone('z-ingest-worker', 'Background Workers', 600, 100, 560, 560, { parent: 'z-ingest', layoutDirection: 'horizontal' }),
    mockZone('z-ingest-queue', 'Message Queue', 60, 520, 500, 180, { parent: 'z-ingest', layoutDirection: 'horizontal' }),
    mockZone('z-core', 'Core Services', 1300, 40, 1100, 900, { layoutDirection: 'vertical' }),
    mockZone('z-core-auth', 'Authentication', 1320, 100, 500, 380, { parent: 'z-core', layoutDirection: 'horizontal' }),
    mockZone('z-core-billing', 'Billing & Payments', 1320, 520, 500, 380, { parent: 'z-core', layoutDirection: 'horizontal' }),
    mockZone('z-core-search', 'Search Index', 1860, 100, 520, 800, { parent: 'z-core', layoutDirection: 'vertical' }),
    mockZone('z-data', 'Data Platform', 2448, 40, 900, 700, { layoutDirection: 'horizontal' }),
    mockZone('z-data-warehouse', 'Data Warehouse', 2468, 100, 400, 560, { parent: 'z-data', layoutDirection: 'vertical' }),
    mockZone('z-data-stream', 'Stream Processing', 2900, 100, 420, 560, { parent: 'z-data', layoutDirection: 'vertical' }),
  ];

  const nodes: NodeIR[] = [
    // z-ingest-api (vertical zone, 6 nodes)
    mockNode('ing-api-1', 'API Gateway', 80, 140, 'z-ingest-api', { sublabel: 'request routing' }),
    mockNode('ing-api-2', 'Rate Limiter', 80, 260, 'z-ingest-api', { sublabel: 'token bucket\nper-client quotas' }),
    mockNode('ing-api-3', 'Auth Middleware', 80, 380, 'z-ingest-api', { sublabel: 'JWT validation' }),
    mockNode('ing-api-4', 'Request Validator', 80, 500, 'z-ingest-api', { sublabel: 'schema enforcement\nwith detailed error messages' }),
    mockNode('ing-api-5', 'Response Cache', 80, 620, 'z-ingest-api'),
    mockNode('ing-api-6', 'Audit Logger', 80, 740, 'z-ingest-api', { sublabel: 'immutable audit trail' }),
    // z-ingest-worker (horizontal zone, 6 nodes)
    mockNode('ing-worker-1', 'Image Processor', 620, 140, 'z-ingest-worker', { sublabel: 'resize and convert' }),
    mockNode('ing-worker-2', 'Email Sender', 800, 140, 'z-ingest-worker', { sublabel: 'transactional mail\nwith template rendering' }),
    mockNode('ing-worker-3', 'Webhook Dispatcher', 980, 140, 'z-ingest-worker'),
    mockNode('ing-worker-4', 'Report Generator', 620, 320, 'z-ingest-worker', { sublabel: 'PDF and CSV exports\nwith scheduled delivery' }),
    mockNode('ing-worker-5', 'Cleanup Job', 800, 320, 'z-ingest-worker'),
    mockNode('ing-worker-6', 'Metrics Collector', 980, 320, 'z-ingest-worker', { sublabel: 'prometheus pushgateway' }),
    // z-ingest-queue (horizontal zone, 4 nodes)
    mockNode('ing-queue-1', 'Event Bus', 80, 560, 'z-ingest-queue'),
    mockNode('ing-queue-2', 'Dead Letter Queue', 280, 560, 'z-ingest-queue', { sublabel: 'failed message retention' }),
    mockNode('ing-queue-3', 'Priority Queue', 480, 560, 'z-ingest-queue'),
    mockNode('ing-queue-4', 'Replay Tool', 680, 560, 'z-ingest-queue', { sublabel: 'manual message replay' }),
    // z-core-auth (horizontal zone, 6 nodes)
    mockNode('core-auth-1', 'Identity Provider', 1340, 140, 'z-core-auth', { sublabel: 'OAuth2 / OIDC' }),
    mockNode('core-auth-2', 'Session Store', 1520, 140, 'z-core-auth'),
    mockNode('core-auth-3', 'Permission Engine', 1700, 140, 'z-core-auth', { sublabel: 'RBAC and ABAC policies\nwith rule evaluation' }),
    mockNode('core-auth-4', 'Token Issuer', 1340, 300, 'z-core-auth'),
    mockNode('core-auth-5', 'Key Rotation', 1520, 300, 'z-core-auth', { sublabel: 'automated key lifecycle' }),
    mockNode('core-auth-6', 'Login Audit', 1700, 300, 'z-core-auth'),
    // z-core-billing (horizontal zone, 6 nodes)
    mockNode('core-bill-1', 'Invoice Generator', 1340, 560, 'z-core-billing', { sublabel: 'PDF invoice rendering\nwith localization support' }),
    mockNode('core-bill-2', 'Payment Gateway', 1520, 560, 'z-core-billing'),
    mockNode('core-bill-3', 'Refund Processor', 1700, 560, 'z-core-billing', { sublabel: 'partial and full refunds' }),
    mockNode('core-bill-4', 'Tax Calculator', 1340, 720, 'z-core-billing'),
    mockNode('core-bill-5', 'Subscription Manager', 1520, 720, 'z-core-billing', { sublabel: 'plan upgrades and downgrades' }),
    mockNode('core-bill-6', 'Dunning Manager', 1700, 720, 'z-core-billing'),
    // z-core-search (vertical zone, 6 nodes)
    mockNode('core-search-1', 'Search Indexer', 1880, 140, 'z-core-search', { sublabel: 'full-text indexing' }),
    mockNode('core-search-2', 'Query Parser', 1880, 260, 'z-core-search'),
    mockNode('core-search-3', 'Facet Builder', 1880, 380, 'z-core-search', { sublabel: 'aggregation facets\nwith nested filters' }),
    mockNode('core-search-4', 'Suggest Service', 1880, 500, 'z-core-search'),
    mockNode('core-search-5', 'Synonym Manager', 1880, 620, 'z-core-search', { sublabel: 'language-aware synonyms' }),
    mockNode('core-search-6', 'Search Analytics', 1880, 740, 'z-core-search'),
    // z-data-warehouse (vertical zone, 6 nodes)
    mockNode('data-wh-1', 'ETL Orchestrator', 2488, 140, 'z-data-warehouse', { sublabel: 'DAG-based pipeline scheduling' }),
    mockNode('data-wh-2', 'Raw Loader', 2488, 260, 'z-data-warehouse'),
    mockNode('data-wh-3', 'Transform Engine', 2488, 380, 'z-data-warehouse', { sublabel: 'SQL and Python transforms\nwith data quality checks' }),
    mockNode('data-wh-4', 'Fact Table Writer', 2488, 500, 'z-data-warehouse'),
    mockNode('data-wh-5', 'Dimension Manager', 2488, 620, 'z-data-warehouse', { sublabel: 'SCD type 2 handling' }),
    mockNode('data-wh-6', 'Data Catalog', 2488, 740, 'z-data-warehouse'),
    // z-data-stream (vertical zone, 6 nodes)
    mockNode('data-stream-1', 'Stream Ingest', 2920, 140, 'z-data-stream', { sublabel: 'Kafka consumer group' }),
    mockNode('data-stream-2', 'Event Router', 2920, 260, 'z-data-stream'),
    mockNode('data-stream-3', 'Window Aggregator', 2920, 380, 'z-data-stream', { sublabel: 'tumbling and sliding windows\nwith watermark tracking' }),
    mockNode('data-stream-4', 'State Store', 2920, 500, 'z-data-stream'),
    mockNode('data-stream-5', 'Checkpoint Manager', 2920, 620, 'z-data-stream', { sublabel: 'exactly-once semantics' }),
    mockNode('data-stream-6', 'Stream Monitor', 2920, 740, 'z-data-stream'),
  ];

  // Pin two nodes at fixed positions to verify pinned behavior is preserved.
  nodes.find(n => n.id === 'ing-api-1')!.pinned = true;
  nodes.find(n => n.id === 'core-search-1')!.pinned = true;

  const edges: EdgeIR[] = [
    mockEdge('e-api-worker', 'ing-api-1', 'ing-worker-1', 'dispatches'),
    mockEdge('e-worker-queue', 'ing-worker-2', 'ing-queue-1', 'enqueues'),
    mockEdge('e-queue-core', 'ing-queue-2', 'core-auth-1', 'routes to'),
    mockEdge('e-auth-billing', 'core-auth-3', 'core-bill-2', 'authorizes'),
    mockEdge('e-billing-search', 'core-bill-1', 'core-search-1', 'indexes'),
    mockEdge('e-search-warehouse', 'core-search-3', 'data-wh-3', 'feeds'),
    mockEdge('e-warehouse-stream', 'data-wh-1', 'data-stream-1', 'publishes to'),
    mockEdge('e-stream-core', 'data-stream-3', 'core-bill-4', 'updates'),
    mockEdge('e-cross-zone', 'ing-api-4', 'data-stream-2', 'forwards'),
    mockEdge('e-internal', 'core-auth-4', 'core-auth-5'),
  ];

  return {
    version: 1,
    type: 'architecture',
    meta: { title: 'Complex mock diagram', theme: 'light', skin: 'default', detail: 'balanced' },
    zones, nodes, edges,
  };
}
