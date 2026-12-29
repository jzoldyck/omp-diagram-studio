import { describe, expect, it } from 'vitest';
import { DIAGRAM_TYPES, applyOps, emptyIR, invertOps, type DiagramType } from '../src/core/ir';
import { renderSVG } from '../src/app/export';
import { GRAPH_BACKED_TYPES, typeStarter } from '../src/app/type-starters';
import { isChartType } from '../src/app/chart-render';
import { isGraphBackedType, renderTypeSvg } from '../src/app/type-render';
import { routeAll, verifyGeometry } from '../src/core/router';

const graphTypes = GRAPH_BACKED_TYPES.filter(type => !['architecture', 'flowchart', 'nested'].includes(type));

describe('remaining visual type coverage', () => {
  it('has an explicit renderer or starter for every declared non-chart type', () => {
    const nonCharts = DIAGRAM_TYPES.filter(type => !isChartType(type));
    expect(nonCharts).toHaveLength(30);
    for (const type of nonCharts) {
      expect(isGraphBackedType(type), type).toBe(true);
      const starter = typeStarter(type);
      if (starter) {
        expect(starter.type).toBe(type);
        expect(starter.nodes.length + starter.zones.length + (starter.matrix ? 1 : 0)).toBeGreaterThan(0);
      }
    }
  });

  it.each(graphTypes.filter(type => !['architecture', 'flowchart', 'nested'].includes(type)))('%s starter exports accessible type-specific SVG', type => {
    const starter = typeStarter(type as DiagramType);
    expect(starter).not.toBeNull();
    const svg = renderSVG(starter!).svg;
    expect(svg).toContain(`data-type-renderer="${type}"`);
    expect(svg).toContain('<title');
    expect(svg).toContain('<desc');
    expect(svg).not.toContain('canvas-svg');
  });

  it('restores complete starter content through graph-op history inversion', () => {
    const before = emptyIR('Blank', 'architecture');
    before.nodes.push({ id: 'old', label: 'Old', role: 'backend', x: 0, y: 0, w: 160, h: 72, pinned: false, zone: null });
    before.zones.push({ id: 'old-zone', label: 'Old zone', x: 0, y: 0, w: 300, h: 200 });
    const starter = typeStarter('swimlane')!;
    const { ir: changed, applied } = applyOps(before, [
      { op: 'remove_node', id: 'old' }, { op: 'remove_zone', id: 'old-zone' },
      ...starter.nodes.map(n => ({ op: 'add_node', ...n }) as const),
      ...starter.zones.map(z => ({ op: 'add_zone', ...z }) as const),
      ...starter.edges.map(e => ({ op: 'add_edge', ...e }) as const),
      { op: 'update_meta', title: starter.meta.title, type: starter.type },
    ]);
    expect(changed.nodes.map(n => n.label)).toContain('Write specification');
    expect(changed.zones.map(z => z.label)).toContain('Design');
    const undone = applyOps(changed, invertOps(before, applied)).ir;
    expect(undone.nodes).toEqual(before.nodes);
    expect(undone.edges).toEqual(before.edges);
    expect(undone.zones.map(z => ({ id: z.id, label: z.label, x: z.x, y: z.y, w: z.w, h: z.h }))).toEqual(before.zones.map(z => ({ id: z.id, label: z.label, x: z.x, y: z.y, w: z.w, h: z.h })));
    expect(undone.meta.title).toBe(before.meta.title);
    expect(undone.meta.theme).toBe(before.meta.theme);
    expect(undone.type).toBe(before.type);
  });

  it('verifies timeline, swimlane, and kanban starter content', () => {
    expect(typeStarter('timeline')?.nodes.map(n => n.label)).toEqual(['Alpha', 'Beta', 'General availability']);
    expect(typeStarter('swimlane')?.zones.map(z => z.label)).toEqual(['Design', 'Build', 'Ship']);
    expect(typeStarter('kanban')?.nodes.find(n => n.id === 'progress-1')?.status).toBe('retiring');
  });

  it('keeps the editable graph canvas for architecture, flowchart, and nested', () => {
    for (const type of ['architecture', 'flowchart', 'nested'] as DiagramType[]) {
      const starter = typeStarter(type);
      if (starter) expect(renderSVG(starter).svg).not.toContain('data-type-renderer');
    }
  });

  it('renders tree root and descendants with orthogonal connectors and no diagonals', () => {
    const svg = renderTypeSvg(typeStarter('tree')!);
    expect(svg).toContain('data-tree-root="true"');
    expect(svg).toContain('data-tree-node="root"');
    expect(svg).toContain('data-tree-node="api"');
    expect(svg).toContain('data-tree-node="data"');
    expect(svg).toContain('data-tree-node="edge"');
    expect(svg).toContain('data-tree-node="ledger"');
    expect(svg).toContain('data-tree-node="settlement"');
    expect(svg).toContain('data-tree-edge="api"');
    expect(svg).toContain('data-tree-edge="data"');
    expect(svg).toContain('data-tree-edge="edge"');
    expect(svg).toContain('data-tree-edge="ledger"');
    expect(svg).toContain('data-tree-edge="settlement"');
    // Orthogonal connectors use only H/V/Q commands, no diagonal L or straight line between off-axis points.
    const paths = svg.match(/<path d="[^"]*"/g) ?? [];
    for (const p of paths) {
      expect(p).not.toMatch(/L \d+(\.\d+)? \d+(\.\d+)?/);
    }
    expect(svg).toContain('data-type-renderer="tree"');
  });

  it('renders org-chart ownership tiers with labeled roles and orthogonal connectors', () => {
    const svg = renderTypeSvg(typeStarter('org-chart')!);
    expect(svg).toContain('data-org-root="true"');
    expect(svg).toContain('data-org-person="front-door"');
    expect(svg).toContain('data-org-person="tier1"');
    expect(svg).toContain('data-org-person="tier2"');
    expect(svg).toContain('data-org-person="sre"');
    expect(svg).toContain('data-org-edge="triage"');
    expect(svg).toContain('data-org-edge="escalate"');
    expect(svg).toContain('data-org-edge="infra"');
    expect(svg).toContain('LEADERSHIP');
    expect(svg).toContain('TIER 1');
    expect(svg).toContain('Support front door');
    expect(svg).toContain('Tier 1 team');
    expect(svg).toContain('Tier 2 specialists');
    expect(svg).toContain('Platform SRE');
    expect(svg).toContain('#support');
    expect(svg).toContain('#tier1');
    // No diagonal connectors: paths use only M/H/V/Q commands.
    const paths = svg.match(/<path d="[^"]*"/g) ?? [];
    for (const p of paths) {
      expect(p).not.toMatch(/L \d+(\.\d+)? \d+(\.\d+)?/);
    }
    expect(svg).toContain('data-type-renderer="org-chart"');
  });

  it('renders swimlane lanes with steps in owning lane and orthogonal cross-lane handoffs', () => {
    const svg = renderTypeSvg(typeStarter('swimlane')!);
    expect(svg).toContain('data-swimlane="design"');
    expect(svg).toContain('data-swimlane="build"');
    expect(svg).toContain('data-swimlane="ship"');
    expect(svg).toContain('>Design</text>');
    expect(svg).toContain('>Build</text>');
    expect(svg).toContain('>Ship</text>');
    expect(svg).toContain('data-node-kind="swimlane-step"');
    expect(svg).toContain('data-swimlane-handoff="approve" data-cross-lane="true"');
    expect(svg).toContain('data-swimlane-handoff="verify" data-cross-lane="true"');
    expect(svg).toContain('approved');
    expect(svg).toContain('passed');
    expect(svg).toContain('data-type-renderer="swimlane"');
  });

  it('renders state-machine start/end markers, states, labeled transitions, and a self-loop', () => {
    const starter = typeStarter('state-machine')!;
    // Add a self-loop transition on the paid state to exercise that grammar.
    starter.edges.push({ id: 'retry', source: 'paid', target: 'paid', label: 'retry payment', style: 'default', sourceDir: 'auto', targetDir: 'auto' });
    const svg = renderTypeSvg(starter);
    expect(svg).toContain('data-state-start="true"');
    expect(svg).toContain('data-state-node="draft"');
    expect(svg).toContain('data-state-node="paid"');
    expect(svg).toContain('data-state-node="shipped"');
    expect(svg).toContain('data-state-node="cancelled"');
    expect(svg).toContain('data-state-transition="create"');
    expect(svg).toContain('data-state-transition="dispatch"');
    expect(svg).toContain('data-state-transition="cancel"');
    expect(svg).toContain('data-state-transition="retry" data-self-loop="true"');
    expect(svg).toContain('payment captured');
    expect(svg).toContain('fulfill [in stock]');
    expect(svg).toContain('refund requested');
    expect(svg).toContain('retry payment');
    expect(svg).toContain('data-type-renderer="state-machine"');
  });

  it('renders sequence lifelines and horizontal messages', () => {
    const svg = renderTypeSvg(typeStarter('sequence')!);
    expect(svg).toContain('data-sequence-actor="client"');
    expect(svg).toContain('data-sequence-message="request"');
    expect(svg).toContain('stroke-dasharray="3,3"');
  });

  it('renders sequence messages without labels', () => {
    const starter = typeStarter('sequence')!;
    starter.edges[0].label = undefined;
    let svg = '';
    expect(() => { svg = renderTypeSvg(starter); }).not.toThrow();
    expect(svg).not.toContain('undefined');
  });

  it('renders timeline events, gantt tasks, and quadrant items', () => {
    expect(renderTypeSvg(typeStarter('timeline')!)).toContain('data-timeline-event="beta"');
    expect(renderTypeSvg(typeStarter('gantt')!)).toContain('data-gantt-task="build"');
    expect(renderTypeSvg(typeStarter('quadrant')!)).toContain('data-quadrant-item="quick"');
  });

  it('renders loop stations and hub, kanban columns and cards', () => {
    const loop = renderTypeSvg(typeStarter('loop')!);
    expect(loop).toContain('data-node-kind="loop-station"');
    expect(loop).toContain('data-node-kind="loop-hub"');
    const kanban = renderTypeSvg(typeStarter('kanban')!);
    expect(kanban).toContain('data-kanban-column="progress"');
    expect(kanban).toContain('data-node-kind="blocked"');
  });

  it('renders user journey sentiment and story map release cut', () => {
    expect(renderTypeSvg(typeStarter('user-journey')!)).toContain('data-journey-sentiment="limit"');
    const story = renderTypeSvg(typeStarter('story-map')!);
    expect(story).toContain('data-story-activity="find"');
    expect(story).toContain('RELEASE CUT');
  });

  it('renders it-current-state as legacy phases with labeled file handoffs and a shared-drive bottleneck', () => {
    const svg = renderTypeSvg(typeStarter('it-current-state')!);
    expect(svg).toContain('data-it-current-state="legacy-landscape"');
    expect(svg).toContain('data-it-handoff="csv" data-handoff-label="CSV"');
    expect(svg).toContain('data-it-handoff="copy" data-handoff-label="COPY"');
    expect(svg).toContain('data-it-handoff="excel" data-handoff-label="EXCEL"');
    expect(svg).toContain('data-it-bottleneck="shared-drive"');
    expect(svg).toContain('data-node-kind="shared-drive-bottleneck"');
    expect(svg).toContain('data-type-renderer="it-current-state"');
  });

  it.each(graphTypes.filter(type => !['architecture', 'flowchart', 'nested'].includes(type)))('%s scopes every SVG ID and marker reference by slug', type => {
    const first = renderSVG(typeStarter(type)!, { slug: 'a' }).svg;
    const second = renderSVG(typeStarter(type)!, { slug: 'b' }).svg;
    const firstIds = [...first.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    const secondIds = [...second.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    expect(new Set(secondIds).size).toBe(secondIds.length);
    expect(firstIds.filter(id => id !== 'a-title' && id !== 'a-desc')).toEqual(secondIds.filter(id => id !== 'b-title' && id !== 'b-desc').map(id => id.replace(/^b-/, 'a-')));
    expect(firstIds.every(id => id.startsWith('a-'))).toBe(true);
    expect(secondIds.every(id => id.startsWith('b-'))).toBe(true);
    for (const reference of first.matchAll(/(?:marker-end|marker-start)="url\(#([^)]+)\)"/g)) {
      expect(firstIds).toContain(reference[1]);
    }
    for (const reference of second.matchAll(/(?:marker-end|marker-start)="url\(#([^)]+)\)"/g)) {
      expect(secondIds).toContain(reference[1]);
    }
  });

  it.each([
    ['chart', 'line'],
    ['structural', 'db-schema'],
    ['matrix', 'dp-security-matrix'],
  ] as const)('prefixes accessible IDs for %s renderers and exports', (_kind, type) => {
    const starter = type === 'line'
      ? { ...emptyIR('Line chart', type), meta: { ...emptyIR('Line chart', type).meta, series: [{ id: 'values', label: 'Values', values: [1, 2] }] } }
      : typeStarter(type)!;
    const first = renderSVG(starter, { slug: 'first-diagram' }).svg;
    const second = renderSVG(starter, { slug: 'second-diagram' }).svg;
    const firstIds = [...first.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    const secondIds = [...second.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    expect(new Set(secondIds).size).toBe(secondIds.length);
    expect(firstIds.every(id => id.startsWith('first-diagram-'))).toBe(true);
    expect(secondIds.every(id => id.startsWith('second-diagram-'))).toBe(true);
    expect(firstIds).toEqual(expect.arrayContaining(['first-diagram-title', 'first-diagram-desc']));
    expect(second).toContain('<title id="second-diagram-title">');
    expect(second).toContain('aria-labelledby="second-diagram-title second-diagram-desc"');
    expect(second).not.toContain('id="first-diagram-title"');
    for (const reference of first.matchAll(/(?:marker-end|marker-start)="url\(#([^)]+)\)"/g)) {
      expect(firstIds).toContain(reference[1]);
    }
    for (const reference of second.matchAll(/(?:marker-end|marker-start)="url\(#([^)]+)\)"/g)) {
      expect(secondIds).toContain(reference[1]);
    }
    expect(first.indexOf('<title')).toBe(first.indexOf('<svg') + first.slice(first.indexOf('<svg')).indexOf('>') + 1);
    expect(renderSVG(starter).svg).toContain('<title id="');
    if (type !== 'line') expect(renderTypeSvg(typeStarter(type)!)).toContain('<title id="diagram-title">');
  });

  it('renders schema rows and matrix cells without connector arrows', () => {
    const schema = renderTypeSvg(typeStarter('db-schema')!);
    expect(schema).toContain('data-schema-table="orders"');
    expect(schema).toContain('customer_id uuid · FK');
    const matrix = renderTypeSvg(typeStarter('dp-security-matrix')!);
    expect(matrix).toContain('data-matrix-role="consumers"');
    expect(matrix).toContain('data-node-kind="matrix-cell"');
    expect(matrix).not.toContain('marker-end');
  });

  it('renders high-level as an ordered analytics data-stack with explicit labeled connections and orchestration context', () => {
    const svg = renderTypeSvg(typeStarter('high-level')!);
    // Type-specific branch marker.
    expect(svg).toContain('data-high-level="analytics-data-stack"');
    expect(svg).toContain('data-type-renderer="high-level"');
    // Ordered data-stack chevron stages.
    expect(svg).toContain('data-high-level-stage="database" data-stage-order="0"');
    expect(svg).toContain('data-high-level-stage="ingestion" data-stage-order="1"');
    expect(svg).toContain('data-high-level-stage="storage" data-stage-order="2"');
    expect(svg).toContain('data-high-level-stage="query" data-stage-order="3"');
    expect(svg).toContain('data-high-level-stage="dashboard" data-stage-order="4"');
    // Explicit labeled connections: JDBC/write/federated/publish.
    expect(svg).toContain('data-high-level-connection="ingest" data-connection-label="JDBC"');
    expect(svg).toContain('data-high-level-connection="write" data-connection-label="WRITE"');
    expect(svg).toContain('data-high-level-connection="query" data-connection-label="FEDERATED"');
    expect(svg).toContain('data-high-level-connection="publish" data-connection-label="PUBLISH"');
    // Deployment/orchestration context.
    expect(svg).toContain('data-high-level-context="sources"');
    expect(svg).toContain('data-high-level-context="cluster"');
    expect(svg).toContain('data-high-level-orchestration="orchestration"');
    expect(svg).toContain('>Orchestration</text>');
    expect(svg).toContain('>Airflow</text>');
    // No diagonal connectors in the high-level paths.
    const paths = svg.match(/<path d="[^"]*"/g) ?? [];
    for (const p of paths) {
      expect(p).not.toMatch(/L \d+(\.\d+)? \d+(\.\d+)?/);
    }
  });

  it('renders remaining structural grammar without generic fallback', () => {
    const expectations: Record<string, string> = {
      process: 'data-process-grammar',
      medallion: 'data-medallion=',
      'data-flow': 'data-data-flow-grammar',
      'dp-integration': 'data-dp-integration=',
      deployment: 'data-deployment=',
      dependency: 'data-dependency=',
    };
    for (const [type, marker] of Object.entries(expectations)) {
      const svg = renderTypeSvg(typeStarter(type as DiagramType)!);
      expect(svg).toContain(marker);
    }
    const schema = renderTypeSvg(typeStarter('db-schema')!);
    expect(schema).toContain('data-schema-edge="customer-fk"');
  });

  it('routes structural connectors orthogonally between node edges', () => {
    for (const type of ['deployment', 'dp-integration', 'dependency'] as DiagramType[]) {
      const ir = typeStarter(type)!;
      const { routes } = routeAll(ir);
      expect(verifyGeometry(ir, routes), type).toEqual([]);
      expect(renderTypeSvg(ir)).toContain(`data-type-renderer="${type}"`);
    }
    const schema = typeStarter('db-schema')!;
    const schemaSvg = renderTypeSvg(schema);
    let verticalSvg: string;
    expect(schemaSvg).toContain('data-schema-edge="customer-fk"');
    expect(schemaSvg).not.toContain(' L ');
    expect(schemaSvg).toContain('data-diagram-zone="public"');
    const vertical = typeStarter('db-schema')!;
    const customers = vertical.nodes.find(n => n.id === 'customers')!;
    const orders = vertical.nodes.find(n => n.id === 'orders')!;
    orders.x = customers.x;
    orders.y = 360;
    orders.sublabel = 'id uuid · PK\ncustomer_id uuid · FK\ncreated_at timestamptz';
    customers.sublabel = 'id uuid · PK\nname text · NN';
    vertical.nodes = [orders, customers];
    verticalSvg = renderTypeSvg(vertical);
    const edge = /<g data-schema-edge="customer-fk"><path d="([^"]+)"/.exec(verticalSvg)?.[1];
    expect(edge).toMatch(new RegExp(`^M ${orders.x + orders.w / 2} ${orders.y + 82} V`));
    expect(edge).toMatch(new RegExp(` ${customers.y + 58}$`));
    expect(verticalSvg).not.toContain('NaN');
    expect(verticalSvg).not.toContain('undefined');
    expect(verticalSvg).not.toContain(' L ');
    expect(verticalSvg).toContain('data-diagram-zone="public"');
    expect(verticalSvg.indexOf('data-schema-edge="customer-fk"')).toBeLessThan(verticalSvg.indexOf('data-schema-table="customers"'));
    const ordersTable = /<g data-schema-table="orders">(.*?)<text/.exec(verticalSvg)?.[1];
    expect(ordersTable?.match(/<rect/g)).toHaveLength(2);
    expect(ordersTable?.match(/fill="([^"]+)"/g)).toEqual(['fill="#f5f5f5"', 'fill="#f5f5f5"']);
    for (const type of ['er', 'uml-class'] as const) {
      const tableSvg = renderTypeSvg(typeStarter(type)!);
      expect(tableSvg).not.toMatch(/data-(?:er-entity|uml-class)="[^"]+"><rect[^>]*fill="rgba/);
    }
    const deployment = renderTypeSvg(typeStarter('deployment')!);
    expect(deployment.indexOf('data-deployment-links')).toBeLessThan(deployment.indexOf('data-diagram-node="api-pod"'));
    const integration = renderTypeSvg(typeStarter('dp-integration')!);
    expect(integration.indexOf('data-dp-integration-links')).toBeLessThan(integration.indexOf('data-diagram-node="database"'));
  });

  it('keeps structural edge labels visible and renders medallion promotion arcs', () => {
    const integration = typeStarter('dp-integration')!;
    expect(routeAll(integration).violations).toEqual([]);
    const integrationSvg = renderTypeSvg(integration);
    for (const edge of integration.edges) {
      if (edge.label) expect(integrationSvg).toContain(`>${edge.label.toUpperCase()}</text>`);
    }
    const medallionSvg = renderTypeSvg(typeStarter('medallion')!);
    expect(medallionSvg).toContain('data-medallion-promotion="remove"');
    expect(medallionSvg).toContain('>PII REMOVE</text>');
    expect(medallionSvg).toContain('>AGGREGATE</text>');
    expect(medallionSvg).toContain('>LIFECYCLE</text>');
    expect(medallionSvg).toContain('>CSV · Parquet</tspan>');
    expect(medallionSvg).toContain('>business indicators</tspan>');
  });

  it('handles empty and malformed relationship data without fake nodes', () => {
    const empty = typeStarter('er')!;
    empty.nodes = [];
    empty.edges = [{ id: 'bad', source: 'missing', target: 'also-missing', style: 'default', sourceDir: 'auto', targetDir: 'auto' }];
    const svg = renderTypeSvg(empty);
    expect(svg).toContain('Load or create the');
    expect(svg).not.toContain('data-diagram-node=');
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('undefined');
  });
});
