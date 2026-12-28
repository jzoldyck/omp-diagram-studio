import { describe, expect, it } from 'vitest';
import { DIAGRAM_TYPES, type DiagramType } from '../src/core/ir';
import { renderSVG } from '../src/app/export';
import { GRAPH_BACKED_TYPES, typeStarter } from '../src/app/type-starters';
import { isChartType } from '../src/app/chart-render';
import { isGraphBackedType, renderTypeSvg } from '../src/app/type-render';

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
        expect(starter.nodes.length + starter.zones.length).toBeGreaterThan(0);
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

  it('keeps the editable graph canvas for architecture, flowchart, and nested', () => {
    for (const type of ['architecture', 'flowchart', 'nested'] as DiagramType[]) {
      const starter = typeStarter(type);
      if (starter) expect(renderSVG(starter).svg).not.toContain('data-type-renderer');
    }
  });

  it('renders sequence lifelines and horizontal messages', () => {
    const svg = renderTypeSvg(typeStarter('sequence')!);
    expect(svg).toContain('data-sequence-actor="client"');
    expect(svg).toContain('data-sequence-message="request"');
    expect(svg).toContain('stroke-dasharray="3,3"');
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

  it('renders schema rows and matrix cells without connector arrows', () => {
    const schema = renderTypeSvg(typeStarter('db-schema')!);
    expect(schema).toContain('data-schema-table="orders"');
    expect(schema).toContain('customer_id uuid · FK');
    const matrix = renderTypeSvg(typeStarter('dp-security-matrix')!);
    expect(matrix).toContain('data-matrix-role="consumers"');
    expect(matrix).toContain('data-node-kind="matrix-cell"');
    expect(matrix).not.toContain('marker-end');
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
