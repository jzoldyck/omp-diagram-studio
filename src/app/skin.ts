/**
 * Editorial skin tokens from diagram-design style-guide.md — shared by canvas + chrome + export.
 * Includes semantic status treatments (retiring, target, proposed, active) built from the
 * diagram-design muted editorial palette so enterprise migration diagrams stay on-brand.
 */
import type { NodeStatus, ZoneStyle } from '../core/ir';

export interface Skin {
  paper: string; paper2: string;
  ink: string; muted: string; soft: string;
  rule: string; ruleSolid: string;
  accent: string; accentTint: string; link: string;
  dots: string;
  zoneFill: string; zoneStroke: string;
  fonts: { serif: string; sans: string; mono: string };
}

export const LIGHT_SKIN: Skin = {
  paper: '#f5f5f5', paper2: '#ececec',
  ink: '#2d3142', muted: '#4f5d75', soft: '#7a8399',
  rule: 'rgba(45,49,66,0.12)', ruleSolid: '#bfc0c0',
  accent: '#eb6c36', accentTint: 'rgba(235,108,54,0.08)', link: '#2e5aa8',
  dots: 'rgba(45,49,66,0.10)',
  zoneFill: 'rgba(45,49,66,0.02)', zoneStroke: 'rgba(45,49,66,0.18)',
  fonts: {
    serif: "'Instrument Serif', 'Noto Serif', serif",
    sans: "'Geist', 'Noto Sans Thai', 'Noto Sans KR', 'Noto Sans TC', system-ui, sans-serif",
    mono: "'Geist Mono', ui-monospace, monospace",
  },
};

export const DARK_SKIN: Skin = {
  paper: '#2d3142', paper2: '#393e53',
  ink: '#f5f5f5', muted: '#bfc0c0', soft: '#8e98ac',
  rule: 'rgba(245,245,245,0.12)', ruleSolid: 'rgba(191,192,192,0.25)',
  accent: '#f08a59', accentTint: 'rgba(240,138,89,0.10)', link: '#6a95d8',
  dots: 'rgba(245,245,245,0.10)',
  zoneFill: 'rgba(245,245,245,0.025)', zoneStroke: 'rgba(245,245,245,0.22)',
  fonts: LIGHT_SKIN.fonts,
};

export interface BoxTreatment {
  fill: string;
  stroke: string;
  dashed: boolean;
  strokeWidth?: number;
}

/** Node role → fill/stroke treatment (diagram-design SKILL.md §5). */
export function roleTreatment(skin: Skin, role: string): BoxTreatment {
  switch (role) {
    case 'focal': return { fill: skin.accentTint, stroke: skin.accent, dashed: false };
    case 'backend': return { fill: '#ffffff', stroke: skin.ink, dashed: false };
    case 'store': return { fill: 'rgba(45,49,66,0.05)', stroke: skin.muted, dashed: false };
    case 'external': return { fill: 'rgba(45,49,66,0.03)', stroke: 'rgba(45,49,66,0.30)', dashed: false };
    case 'input': return { fill: 'rgba(79,93,117,0.10)', stroke: skin.soft, dashed: false };
    case 'optional': return { fill: 'rgba(45,49,66,0.02)', stroke: 'rgba(45,49,66,0.20)', dashed: true };
    case 'security': return { fill: 'rgba(235,108,54,0.05)', stroke: 'rgba(235,108,54,0.50)', dashed: true };
    default: return { fill: '#ffffff', stroke: skin.ink, dashed: false };
  }
}

export function darkRoleTreatment(skin: Skin, role: string): BoxTreatment {
  switch (role) {
    case 'focal': return { fill: skin.accentTint, stroke: skin.accent, dashed: false };
    case 'backend': return { fill: 'rgba(245,245,245,0.06)', stroke: skin.ink, dashed: false };
    case 'store': return { fill: 'rgba(245,245,245,0.05)', stroke: skin.muted, dashed: false };
    case 'external': return { fill: 'rgba(245,245,245,0.03)', stroke: 'rgba(245,245,245,0.30)', dashed: false };
    case 'input': return { fill: 'rgba(191,192,192,0.10)', stroke: skin.soft, dashed: false };
    case 'optional': return { fill: 'rgba(245,245,245,0.02)', stroke: 'rgba(245,245,245,0.20)', dashed: true };
    case 'security': return { fill: 'rgba(240,138,89,0.05)', stroke: 'rgba(240,138,89,0.50)', dashed: true };
    default: return { fill: skin.paper, stroke: skin.ink, dashed: false };
  }
}

/** Semantic status override for migration / lifecycle states (retiring, target, proposed, active). */
export function statusTreatment(skin: Skin, role: string, status: NodeStatus | undefined, dark: boolean): BoxTreatment {
  if (!status || status === 'default') return dark ? darkRoleTreatment(skin, role) : roleTreatment(skin, role);
  switch (status) {
    case 'retiring':
      return dark
        ? { fill: 'rgba(208,96,96,0.08)', stroke: '#d87070', dashed: true, strokeWidth: 1.1 }
        : { fill: 'rgba(168,58,58,0.04)', stroke: '#a83a3a', dashed: true, strokeWidth: 1.1 };
    case 'target':
      return dark
        ? { fill: 'rgba(106,149,216,0.10)', stroke: '#6a95d8', dashed: true, strokeWidth: 1.1 }
        : { fill: 'rgba(46,90,168,0.05)', stroke: '#2e5aa8', dashed: true, strokeWidth: 1.1 };
    case 'proposed':
      return dark
        ? { fill: 'rgba(211,173,122,0.20)', stroke: '#d3ad7a', dashed: false, strokeWidth: 1.1 }
        : { fill: 'rgba(184,145,90,0.22)', stroke: '#9c7840', dashed: false, strokeWidth: 1.1 };
    case 'active':
      return dark
        ? { fill: 'rgba(156,175,143,0.20)', stroke: '#9caf8f', dashed: false, strokeWidth: 1.1 }
        : { fill: 'rgba(124,143,111,0.20)', stroke: '#5a724d', dashed: false, strokeWidth: 1.1 };
  }
}

/** Nested container / zone treatment stepped gently by nesting depth (type-nested.md). */
export function zoneTreatment(_skin: Skin, style: ZoneStyle | undefined, depth: number, dark: boolean): BoxTreatment {
  const baseOpacity = Math.min(0.08, (dark ? 0.025 : 0.018) + depth * 0.012);
  const neutralFill = dark ? `rgba(245,245,245,${baseOpacity})` : `rgba(45,49,66,${baseOpacity})`;
  const neutralStroke = dark ? 'rgba(245,245,245,0.22)' : 'rgba(45,49,66,0.22)';
  switch (style) {
    case 'dashed':
      return { fill: neutralFill, stroke: neutralStroke, dashed: true, strokeWidth: 1 };
    case 'tinted':
      return dark
        ? { fill: 'rgba(106,149,216,0.10)', stroke: 'rgba(106,149,216,0.45)', dashed: true, strokeWidth: 1 }
        : { fill: 'rgba(46,90,168,0.07)', stroke: 'rgba(46,90,168,0.40)', dashed: true, strokeWidth: 1 };
    case 'retiring':
      return dark
        ? { fill: 'rgba(208,96,96,0.06)', stroke: '#d87070', dashed: true, strokeWidth: 1.1 }
        : { fill: 'rgba(168,58,58,0.03)', stroke: '#a83a3a', dashed: true, strokeWidth: 1.1 };
    case 'target':
      return dark
        ? { fill: 'rgba(106,149,216,0.08)', stroke: '#6a95d8', dashed: true, strokeWidth: 1.1 }
        : { fill: 'rgba(46,90,168,0.05)', stroke: '#2e5aa8', dashed: true, strokeWidth: 1.1 };
    case 'proposed':
      return dark
        ? { fill: 'rgba(211,173,122,0.14)', stroke: '#d3ad7a', dashed: false, strokeWidth: 1 }
        : { fill: 'rgba(184,145,90,0.14)', stroke: '#9c7840', dashed: false, strokeWidth: 1 };
    case 'active':
      return dark
        ? { fill: 'rgba(156,175,143,0.14)', stroke: '#9caf8f', dashed: false, strokeWidth: 1 }
        : { fill: 'rgba(124,143,111,0.14)', stroke: '#5a724d', dashed: false, strokeWidth: 1 };
    default:
      return { fill: neutralFill, stroke: neutralStroke, dashed: false, strokeWidth: 0.9 };
  }
}

export const STATUS_LEGEND: { status: Exclude<NodeStatus, 'default'>; label: string }[] = [
  { status: 'active', label: 'Active / Existing' },
  { status: 'target', label: 'Target / To-Be' },
  { status: 'proposed', label: 'Proposed' },
  { status: 'retiring', label: 'Retiring / Legacy' },
];
