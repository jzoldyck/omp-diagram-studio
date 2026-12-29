import type { DiagramIR, DiagramType, EdgeIR, NodeIR, NodeRole, NodeStatus, ZoneIR } from '../core/ir';

interface NodeOptions { role?: NodeRole; status?: NodeStatus; sublabel?: string; tag?: string; w?: number; h?: number; zone?: string | null }
const node = (id: string, label: string, x: number, y: number, o: NodeOptions = {}): NodeIR =>
  ({ id, label, x, y, w: o.w ?? 160, h: o.h ?? 72, role: o.role ?? 'backend', status: o.status, sublabel: o.sublabel, tag: o.tag, pinned: false, zone: o.zone ?? null });
const edge = (id: string, source: string, target: string, label?: string, style: EdgeIR['style'] = 'default'): EdgeIR =>
  ({ id, source, target, label, style, sourceDir: 'auto', targetDir: 'auto' });
const zone = (id: string, label: string, x: number, y: number, w: number, h: number, style?: ZoneIR['style']): ZoneIR =>
  ({ id, label, x, y, w, h, style });

function starter(type: DiagramType, title: string, items: Array<NodeIR | ZoneIR>, edges: EdgeIR[] = []): DiagramIR {
  return {
    version: 1, type, meta: { title, theme: 'light', skin: 'default', detail: 'balanced' },
    nodes: items.filter((item): item is NodeIR => 'role' in item),
    edges,
    zones: items.filter((item): item is ZoneIR => !('role' in item)),
  };
}

/** Explicit starters for graph-backed types; selecting a type never rewrites existing content. */
export function typeStarter(type: DiagramType): DiagramIR | null {
  switch (type) {
    case 'it-current-state': return starter(type, 'Current IT landscape', [
      node('collection', 'Survey collection', 80, 160, { role: 'input', sublabel: 'CAPI · PostgreSQL' }),
      node('shared-drive', 'Shared drive', 400, 160, { role: 'focal', sublabel: 'no version control', tag: 'BOTTLENECK' }),
      node('analysis', 'Analyst machines', 720, 160, { sublabel: 'Excel · SPSS' }),
      node('portal', 'Legacy portal', 400, 360, { role: 'optional', sublabel: 'manual bottleneck' }),
    ], [edge('csv', 'collection', 'shared-drive', 'CSV', 'link'), edge('copy', 'shared-drive', 'analysis', 'COPY', 'accent'), edge('excel', 'analysis', 'portal', 'EXCEL', 'accent')]);
    case 'sequence': return starter(type, 'Token refresh', [
      node('client', 'Client', 80, 80, { role: 'input', sublabel: 'browser', tag: 'ACTOR' }),
      node('auth', 'Auth service', 400, 80, { sublabel: 'OIDC', tag: 'ACTOR' }),
      node('identity', 'Identity provider', 720, 80, { role: 'external', sublabel: 'SSO', tag: 'ACTOR' }),
    ], [edge('request', 'client', 'auth', 'access token', 'link'), edge('refresh', 'auth', 'identity', 'refresh token'), edge('response', 'identity', 'auth', 'new token', 'dashed'), edge('reply', 'auth', 'client', 'new access token', 'accent')]);
    case 'state-machine': return starter(type, 'Order lifecycle', [
      node('draft', 'Draft', 80, 240), node('paid', 'Paid', 320, 240, { role: 'focal' }),
      node('shipped', 'Shipped', 560, 240), node('cancelled', 'Cancelled', 320, 400, { role: 'optional' }),
    ], [edge('create', 'draft', 'paid', 'payment captured'), edge('dispatch', 'paid', 'shipped', 'fulfill [in stock]'), edge('cancel', 'paid', 'cancelled', 'refund requested', 'dashed')]);
    case 'er': return starter(type, 'Reporting domain', [
      node('customers', 'Customer', 80, 120, { role: 'focal', sublabel: '#id uuid\nname text', tag: 'ENTITY', w: 200, h: 120 }),
      node('orders', 'Order', 400, 120, { sublabel: '#id uuid\n→ customer_id uuid', tag: 'ENTITY', w: 200, h: 120 }),
      node('payments', 'Payment', 400, 320, { sublabel: '#id uuid\n→ order_id uuid', tag: 'ENTITY', w: 200, h: 120 }),
    ], [edge('orders_customer', 'orders', 'customers', '1..* : 1'), edge('payments_order', 'payments', 'orders', '1..* : 1')]);
    case 'timeline': return starter(type, 'Product milestones', [
      node('alpha', 'Alpha', 100, 220, { sublabel: 'Jan 2027', w: 140, h: 56 }),
      node('beta', 'Beta', 400, 120, { role: 'focal', sublabel: 'Mar 2027', tag: 'MILESTONE', w: 140, h: 56 }),
      node('ga', 'General availability', 700, 220, { sublabel: 'Jun 2027', w: 160, h: 56 }),
    ]);
    case 'swimlane': return starter(type, 'Release handoffs', [
      zone('design', 'Design', 80, 80, 840, 160), zone('build', 'Build', 80, 260, 840, 160), zone('ship', 'Ship', 80, 440, 840, 160),
      node('spec', 'Write specification', 120, 120, { role: 'input', sublabel: 'Design', w: 220, h: 64, zone: 'design' }),
      node('review', 'Review specification', 400, 120, { sublabel: 'Design', w: 220, h: 64, zone: 'design' }),
      node('implement', 'Implement feature', 120, 300, { sublabel: 'Build', w: 220, h: 64, zone: 'build' }),
      node('test', 'Run acceptance tests', 400, 300, { sublabel: 'Build', w: 220, h: 64, zone: 'build' }),
      node('deploy', 'Deploy release', 120, 480, { role: 'focal', sublabel: 'Ship', w: 220, h: 64, zone: 'ship' }),
    ], [edge('approve', 'review', 'implement', 'approved'), edge('verify', 'test', 'deploy', 'passed')]);
    case 'quadrant': return starter(type, 'Delivery priorities', [
      node('quick', 'Quick win', 680, 120, { role: 'focal', sublabel: 'high impact · low effort', w: 180, h: 64 }),
      node('plan', 'Plan carefully', 120, 120, { w: 180, h: 64 }), node('later', 'Later', 680, 400, { w: 180, h: 64 }),
      node('questions', 'Clarify scope', 120, 400, { w: 180, h: 64 }),
    ]);
    case 'loop': return starter(type, 'Learning loop', [
      node('capture', 'Capture', 440, 80, { sublabel: 'signals in' }), node('decide', 'Decide', 760, 280, { role: 'focal', sublabel: 'human approves' }),
      node('act', 'Act', 440, 480, { sublabel: 'work ships' }), node('learn', 'Learn', 120, 280, { sublabel: 'playbook updated' }),
      node('memory', 'Shared memory', 400, 260, { role: 'store', sublabel: 'one durable record', w: 200, h: 88 }),
    ], [edge('d', 'capture', 'decide', 'research'), edge('a', 'decide', 'act', 'outcomes'), edge('l', 'act', 'learn', 'measure'), edge('c', 'learn', 'capture', 'signals')]);
    case 'tree': return starter(type, 'Service decomposition', [
      node('root', 'Payments platform', 440, 80, { role: 'focal' }),
      node('api', 'API services', 160, 280), node('data', 'Data services', 440, 280), node('edge', 'Edge services', 720, 280),
      node('ledger', 'Ledger', 320, 480, { sublabel: 'domain' }), node('settlement', 'Settlement', 560, 480, { sublabel: 'domain' }),
    ], [edge('api', 'root', 'api'), edge('data', 'root', 'data'), edge('edge', 'root', 'edge'), edge('ledger', 'data', 'ledger'), edge('settlement', 'data', 'settlement')]);
    case 'org-chart': return starter(type, 'Support ownership', [
      node('front-door', 'Support front door', 440, 80, { role: 'focal', sublabel: '#support', tag: 'COMMAND CENTER' }),
      node('tier1', 'Tier 1 team', 160, 280, { sublabel: '#tier1 · triage' }), node('tier2', 'Tier 2 specialists', 440, 280, { sublabel: '#escalations' }),
      node('sre', 'Platform SRE', 720, 280, { role: 'optional', sublabel: '#oncall · not wired' }),
    ], [edge('triage', 'front-door', 'tier1'), edge('escalate', 'front-door', 'tier2'), edge('infra', 'front-door', 'sre', 'infra', 'dashed')]);
    case 'layer-stack': return starter(type, 'Application layers', [
      node('presentation', 'Presentation', 120, 80, { sublabel: 'web · mobile', tag: 'L1', w: 640 }),
      node('api', 'API', 120, 180, { role: 'focal', sublabel: 'HTTP · GraphQL', tag: 'L2', w: 640 }),
      node('services', 'Services', 120, 280, { sublabel: 'domain logic', tag: 'L3', w: 640 }),
      node('data', 'Data', 120, 380, { role: 'store', sublabel: 'PostgreSQL · S3', tag: 'L4', w: 640 }),
      node('infrastructure', 'Infrastructure', 120, 480, { role: 'external', sublabel: 'Kubernetes · Terraform', tag: 'L5', w: 640 }),
    ]);
    case 'gantt': return starter(type, 'Release plan', [
      node('discovery', 'Discovery', 80, 120, { sublabel: 'Week 1–2', tag: 'TASK', w: 240, h: 56 }),
      node('build', 'Build reporting', 360, 120, { role: 'focal', sublabel: 'Week 2–5', tag: 'KEY TASK', w: 360, h: 56 }),
      node('review', 'Security review', 560, 240, { sublabel: 'Week 4–5', tag: 'TASK', w: 240, h: 56 }),
      node('launch', 'Launch', 800, 240, { sublabel: 'Week 6', tag: 'TASK', w: 160, h: 56 }),
    ]);
    case 'high-level': return starter(type, 'Analytics data stack', [
      zone('sources', 'External sources', 40, 80, 200, 360, 'dashed'), zone('cluster', 'Container cluster', 280, 80, 680, 360),
      node('database', 'PostgreSQL', 60, 120, { role: 'external', sublabel: 'SQL', tag: 'EXT', w: 160, h: 64, zone: 'sources' }),
      node('ingestion', 'Ingestion', 320, 120, { sublabel: 'NiFi', tag: 'COLL', w: 160, h: 80, zone: 'cluster' }),
      node('storage', 'Object storage', 520, 120, { role: 'focal', sublabel: 'MinIO', tag: 'STORE', w: 160, h: 80, zone: 'cluster' }),
      node('query', 'Federated query', 720, 120, { sublabel: 'Trino', tag: 'VIRT', w: 160, h: 80, zone: 'cluster' }),
      node('dashboard', 'Dashboards', 520, 280, { sublabel: 'Superset', tag: 'DASH', w: 160, h: 80, zone: 'cluster' }),
      node('orchestration', 'Orchestration', 320, 360, { sublabel: 'Airflow', w: 560, h: 56, zone: 'cluster' }),
    ], [edge('ingest', 'database', 'ingestion', 'JDBC', 'link'), edge('write', 'ingestion', 'storage', 'write'), edge('query', 'storage', 'query', 'federated', 'dashed'), edge('publish', 'query', 'dashboard', 'publish')]);
    case 'process': return starter(type, 'Data quality process', [
      zone('engineering', 'Engineering', 160, 80, 800, 120), zone('science', 'Science', 160, 220, 800, 120),
      node('collect', 'Collect raw data', 200, 100, { sublabel: 'CSV → DB', tag: 'RAW', w: 180, zone: 'engineering' }),
      node('validate', 'Validate quality', 480, 100, { sublabel: 'DB → TB', tag: 'QUALITY', w: 180, zone: 'engineering' }),
      node('model', 'Explore and model', 480, 240, { role: 'focal', sublabel: 'TB → FL', tag: 'ANALYZE', w: 180, zone: 'science' }),
      node('publish', 'Publish findings', 760, 240, { sublabel: 'FL → FL', tag: 'PUBLISH', w: 180, zone: 'science' }),
    ], [edge('raw', 'collect', 'validate', 'raw data'), edge('model', 'validate', 'model', 'validated table'), edge('publish', 'model', 'publish', 'findings')]);
    case 'medallion': return starter(type, 'Medallion storage', [
      node('raw', 'Raw', 60, 160, { sublabel: 'raw-bucket\nCSV · Parquet', tag: 'OUTER', w: 200, h: 220 }),
      node('clean', 'Cleaned', 320, 160, { sublabel: 'staging-bucket\nIceberg', tag: 'DEFAULT', w: 200, h: 220 }),
      node('aggregated', 'Aggregated', 580, 160, { role: 'focal', sublabel: 'aggregated-bucket\nbusiness indicators', tag: 'FOCAL', w: 200, h: 220 }),
      node('archive', 'Archive', 840, 160, { role: 'external', sublabel: 'archive-bucket\ncold · immutable', tag: 'COLD', w: 200, h: 220 }),
    ], [edge('remove', 'raw', 'clean', 'PII REMOVE'), edge('weight', 'clean', 'aggregated', 'AGGREGATE', 'accent'), edge('retain', 'aggregated', 'archive', 'LIFECYCLE', 'dashed')]);
    case 'data-flow': return starter(type, 'Role-scoped data flow', [
      zone('engineering', 'Data Engineering', 160, 80, 800, 120), zone('science', 'Data Science', 160, 220, 800, 120), zone('consumers', 'Consumers', 160, 360, 800, 120),
      node('ingest', 'Source ingest', 200, 100, { sublabel: 'external → raw', tag: 'WB → DB', w: 180, zone: 'engineering' }),
      node('stage', 'Clean and stage', 480, 100, { sublabel: 'raw → staging', tag: 'DB → TB', w: 180, zone: 'engineering' }),
      node('model', 'Explore and model', 480, 240, { role: 'focal', sublabel: 'anon data → insights', tag: 'TB → FL', w: 180, zone: 'science' }),
      node('query', 'Query insights', 760, 360, { sublabel: 'aggregated views', tag: 'TB → TB', w: 180, zone: 'consumers' }),
    ], [edge('clean', 'ingest', 'stage', 'raw data'), edge('insights', 'stage', 'model', 'anonymized data', 'accent'), edge('serve', 'model', 'query', 'published table', 'link')]);
    case 'dp-integration': return starter(type, 'Data platform integration', [
      node('database', 'Databases', 40, 120, { role: 'external', sublabel: 'SQL · MariaDB' }), node('sftp', 'SFTP drops', 40, 240, { role: 'external', sublabel: 'scheduled pulls' }),
      zone('platform', 'Data platform', 260, 80, 680, 360),
      node('query', 'Trino', 300, 100, { role: 'focal', sublabel: 'federated query', tag: 'SQL', w: 180, h: 56, zone: 'platform' }),
      node('ingest', 'Apache NiFi', 300, 200, { sublabel: 'flow-based ETL', tag: 'INGEST', w: 180, zone: 'platform' }),
      node('store', 'MinIO', 520, 200, { role: 'focal', sublabel: 'S3 object store', tag: 'STORE', w: 180, zone: 'platform' }),
      node('notebook', 'JupyterLab', 740, 200, { sublabel: 'Python · R', tag: 'NOTEBOOK', w: 180, zone: 'platform' }),
      node('bi', 'BI and reports', 1000, 120, { role: 'input', sublabel: 'Tableau · Power BI' }), node('website', 'Public website', 1000, 240, { role: 'input', sublabel: 'HTTPS portal' }),
    ], [edge('jdbc', 'database', 'ingest', 'JDBC', 'link'), edge('sftp', 'sftp', 'ingest', 'SFTP', 'link'), edge('write', 'ingest', 'store', 'WRITE'), edge('read', 'store', 'notebook', 'READ'), edge('serve-bi', 'query', 'bi', 'JDBC', 'accent'), edge('serve-web', 'query', 'website', 'HTTPS', 'accent')]);
    case 'dp-security-matrix': {
      const ir = starter(type, 'Platform access matrix', []);
      ir.meta.subtitle = 'Data roles × platform components';
      ir.matrix = {
        roles: [
          { id: 'admins', name: 'Data Administrators', code: 'DL-DataAdmins' },
          { id: 'engineers', name: 'Data Engineers', code: 'DL-DataEngineers' },
          { id: 'scientists', name: 'Data Scientists', code: 'DL-DataScientists' },
          { id: 'consumers', name: 'Data Consumers', code: 'DL-DataConsumers' },
        ],
        components: [
          { id: 'keycloak', name: 'Keycloak', hint: 'SSO' },
          { id: 'minio', name: 'MinIO · raw bucket', hint: 'S3 API' },
          { id: 'trino', name: 'Trino · aggregated', hint: 'SQL catalog' },
        ],
        cells: [
          { componentId: 'keycloak', roleId: 'admins', value: 'Admin', level: 'full' },
          { componentId: 'keycloak', roleId: 'engineers', value: 'Login', level: 'read' },
          { componentId: 'keycloak', roleId: 'scientists', value: 'Login', level: 'read' },
          { componentId: 'keycloak', roleId: 'consumers', value: 'Login', level: 'read' },
          { componentId: 'minio', roleId: 'admins', value: 'Full', level: 'full' },
          { componentId: 'minio', roleId: 'engineers', value: 'R/W', level: 'rw' },
          { componentId: 'minio', roleId: 'scientists', value: 'Read', level: 'read' },
          { componentId: 'trino', roleId: 'admins', value: 'Full', level: 'full' },
          { componentId: 'trino', roleId: 'engineers', value: 'R/W', level: 'rw' },
          { componentId: 'trino', roleId: 'scientists', value: 'SELECT', level: 'read' },
          { componentId: 'trino', roleId: 'consumers', value: 'SELECT only', level: 'read', focal: true, sub: 'sole consumer access' },
        ],
        none_label: 'No access',
      };
      return ir;
    }
    case 'fishbone': return starter(type, 'Checkout latency incident', [
      node('effect', 'Checkout p99 latency increased', 920, 260, { role: 'focal', sublabel: 'observed effect', tag: 'EFFECT', w: 240, h: 88 }),
      node('data', 'Data', 80, 80, { role: 'focal', sublabel: 'confirmed root cause', tag: 'ROOT CAUSE', w: 180, h: 64 }),
      node('deploy', 'Deployment', 320, 400, { sublabel: 'release pipeline', tag: 'CATEGORY', w: 180, h: 64 }),
      node('infra', 'Infrastructure', 560, 80, { sublabel: 'compute capacity', tag: 'CATEGORY', w: 180, h: 64 }),
      node('queries', 'Slow queries', 200, 200, { sublabel: 'missing index', w: 160, h: 56 }), node('cache', 'Cache misses', 440, 200, { sublabel: 'cold cache', w: 160, h: 56 }),
    ], [edge('spine', 'data', 'effect'), edge('deploy-bone', 'deploy', 'effect'), edge('infra-bone', 'infra', 'effect')]);
    case 'wardley': return starter(type, 'AI assistant value chain', [
      node('assistant', 'AI assistant', 240, 120, { role: 'focal', sublabel: 'evolving' }), node('orchestration', 'Agent orchestration', 480, 200),
      node('models', 'Foundation models', 720, 280), node('identity', 'Identity', 720, 400, { role: 'external', sublabel: 'commodity' }),
    ], [edge('depends-models', 'assistant', 'models'), edge('depends-orchestration', 'assistant', 'orchestration'), edge('depends-models-2', 'orchestration', 'models'), edge('depends-identity', 'orchestration', 'identity')]);
    case 'kanban': return starter(type, 'Platform team board', [
      zone('backlog', 'Backlog', 40, 80, 240, 360), zone('progress', 'In progress · 4/3', 304, 80, 240, 360), zone('review', 'Review · 2/3', 568, 80, 240, 360), zone('done', 'Done', 832, 80, 240, 360),
      node('backlog-1', 'Usage export', 56, 140, { sublabel: 'PLAT-101 · nadia', w: 208, h: 64, zone: 'backlog' }),
      node('backlog-2', 'Audit log', 56, 224, { sublabel: 'PLAT-114 · omar', w: 208, h: 64, zone: 'backlog' }),
      node('progress-1', 'Reporting API', 320, 140, { role: 'security', status: 'retiring', sublabel: 'PLAT-120 · aisha', tag: 'BLOCKED', w: 208, h: 64, zone: 'progress' }),
      node('progress-2', 'Permissions', 320, 224, { sublabel: 'PLAT-121 · noah', w: 208, h: 64, zone: 'progress' }),
      node('review-1', 'Row security', 584, 140, { role: 'optional', sublabel: 'PLAT-122 · external', w: 208, h: 64, zone: 'review' }),
      node('done-1', 'Data catalog', 848, 140, { role: 'store', sublabel: 'PLAT-098 · done', w: 208, h: 64, zone: 'done' }),
    ]);
    case 'user-journey': return starter(type, 'Trial to paid: first week', [
      node('discover', 'Discover', 80, 80, { tag: 'STAGE 1', w: 200, h: 64 }), node('trial', 'Start trial', 320, 80, { tag: 'STAGE 2', w: 200, h: 64 }),
      node('limit', 'Hit the limit', 560, 80, { role: 'focal', tag: 'STAGE 3', w: 200, h: 64 }), node('upgrade', 'Upgrade', 800, 80, { tag: 'STAGE 4', w: 200, h: 64 }),
      node('adopt', 'Adopt', 1040, 80, { tag: 'STAGE 5', w: 200, h: 64 }),
      node('discover-action', 'Open website', 80, 460, { sublabel: 'email', tag: 'ACTIONS', w: 200, h: 64 }),
      node('trial-action', 'Create workspace', 320, 460, { sublabel: 'app', tag: 'ACTIONS', w: 200, h: 64 }),
      node('limit-action', 'Compare plans', 560, 460, { role: 'focal', sublabel: 'pricing page', tag: 'PAIN', w: 200, h: 64 }),
      node('upgrade-action', 'Choose plan', 800, 460, { sublabel: 'checkout', tag: 'ACTIONS', w: 200, h: 64 }),
      node('adopt-action', 'Invite team', 1040, 460, { sublabel: 'app', tag: 'ACTIONS', w: 200, h: 64 }),
    ]);
    case 'deployment': return starter(type, 'Production deployment', [
      zone('prod', 'prod / eu-west-1', 80, 80, 840, 440, 'dashed'),
      node('api-pod', 'API pods', 120, 140, { sublabel: 'api-gateway', tag: 'POD', w: 240, h: 100, zone: 'prod' }),
      node('db-primary', 'RDS primary', 480, 140, { role: 'focal', sublabel: 'orders', tag: 'MANAGED', w: 240, h: 100, zone: 'prod' }),
      node('db-standby', 'RDS standby', 480, 320, { sublabel: 'orders-replica', tag: 'MANAGED', w: 240, h: 100, zone: 'prod' }),
      node('cdn', 'Global CDN', 120, 320, { role: 'external', sublabel: 'static assets', tag: 'CDN', w: 200, h: 100, zone: 'prod' }),
    ], [edge('https', 'cdn', 'api-pod', 'HTTPS:443', 'link'), edge('sql', 'api-pod', 'db-primary', 'TLS:5432'), edge('replicate', 'db-primary', 'db-standby', 'REPLICATION', 'accent')]);
    case 'dependency': return starter(type, 'Package dependencies', [
      node('app', 'Web application', 400, 80, { role: 'focal' }), node('api', 'API package', 160, 260),
      node('domain', 'Domain package', 400, 260), node('shared', 'Shared utilities', 640, 260), node('legacy', 'Legacy adapter', 400, 440, { role: 'optional' }),
    ], [edge('app-api', 'app', 'api'), edge('app-domain', 'app', 'domain'), edge('api-domain', 'api', 'domain'), edge('domain-shared', 'domain', 'shared'), edge('cycle', 'legacy', 'api', 'CYCLE', 'dashed')]);
    case 'uml-class': return starter(type, 'Order domain model', [
      node('order', 'Order', 80, 120, { role: 'focal', sublabel: '+ id: UUID\n+ customerId: UUID\n+ total: Money\n+ submit(): Receipt', tag: 'CLASS', w: 240, h: 160 }),
      node('customer', 'Customer', 400, 80, { sublabel: '+ id: UUID\n+ name: Text\n+ orders(): Order[]', tag: 'CLASS', w: 240, h: 144 }),
      node('payment', 'Payment', 400, 320, { sublabel: '- id: UUID\n- status: Status\n+ capture(): Receipt', tag: 'CLASS', w: 240, h: 144 }),
    ], [edge('owns', 'customer', 'order', '1 : 0..*'), edge('pays', 'payment', 'order', '1 : 1')]);
    case 'story-map': return starter(type, 'Reporting: first release', [
      node('find', 'Find the data', 160, 80, { tag: 'ACTIVITY 1', w: 200, h: 72 }), node('build', 'Build the report', 400, 80, { tag: 'ACTIVITY 2', w: 200, h: 72 }),
      node('share', 'Share it', 640, 80, { tag: 'ACTIVITY 3', w: 200, h: 72 }), node('trust', 'Trust it', 880, 80, { tag: 'ACTIVITY 4', w: 200, h: 72 }),
      node('mvp', 'MVP', 40, 200, { role: 'focal', sublabel: 'RELEASE CUT', w: 96, h: 64 }),
      node('permissions', 'Row-level permissions', 400, 200, { role: 'security', sublabel: 'RPT-114 · 3pt', tag: 'RISK', w: 200, h: 64 }),
      node('export', 'CSV export', 640, 200, { sublabel: 'RPT-118 · 2pt', w: 200, h: 64 }),
      node('later', 'Later', 40, 300, { sublabel: 'RELEASE 2', w: 96, h: 64 }),
      node('schedule', 'Scheduled reports', 880, 300, { sublabel: 'RPT-130 · 5pt', w: 200, h: 64 }),
    ]);
    case 'db-schema': return starter(type, 'Reporting schema', [
      zone('public', 'public', 40, 60, 880, 440, 'dashed'),
      node('customers', 'public.customers', 80, 120, { sublabel: 'id uuid · PK\nname text · NN', tag: 'TABLE', w: 280, h: 160, zone: 'public' }),
      node('orders', 'public.orders', 480, 120, { role: 'focal', sublabel: 'id uuid · PK\ncustomer_id uuid · FK\ncreated_at timestamptz', tag: 'TABLE', w: 320, h: 208, zone: 'public' }),
    ], [edge('customer-fk', 'orders', 'customers', 'ON DELETE RESTRICT', 'accent')]);
    default: return null;
  }
}

export const GRAPH_BACKED_TYPES: DiagramType[] = [
  'architecture', 'it-current-state', 'flowchart', 'sequence', 'state-machine', 'er', 'timeline', 'swimlane',
  'quadrant', 'loop', 'nested', 'tree', 'org-chart', 'layer-stack', 'gantt', 'high-level', 'process', 'medallion',
  'data-flow', 'dp-integration', 'dp-security-matrix', 'fishbone', 'wardley', 'kanban', 'user-journey', 'deployment',
  'dependency', 'uml-class', 'story-map', 'db-schema',
];
