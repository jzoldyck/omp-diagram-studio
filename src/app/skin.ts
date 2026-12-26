/**
 * Editorial skin tokens from diagram-design style-guide.md — shared by canvas + chrome.
 */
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
  zoneFill: 'rgba(45,49,66,0.02)', zoneStroke: 'rgba(45,49,66,0.10)',
  fonts: { serif: "'Instrument Serif', 'Noto Serif', serif", sans: "'Geist', system-ui, sans-serif", mono: "'Geist Mono', ui-monospace, monospace" },
};

export const DARK_SKIN: Skin = {
  paper: '#2d3142', paper2: '#393e53',
  ink: '#f5f5f5', muted: '#bfc0c0', soft: '#8e98ac',
  rule: 'rgba(245,245,245,0.12)', ruleSolid: 'rgba(191,192,192,0.25)',
  accent: '#f08a59', accentTint: 'rgba(240,138,89,0.10)', link: '#6a95d8',
  dots: 'rgba(245,245,245,0.10)',
  zoneFill: 'rgba(245,245,245,0.025)', zoneStroke: 'rgba(245,245,245,0.12)',
  fonts: LIGHT_SKIN.fonts,
};

/** Node role → fill/stroke treatment (skill §5). */
export function roleTreatment(skin: Skin, role: string): { fill: string; stroke: string; dashed: boolean } {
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

export function darkRoleTreatment(skin: Skin, role: string): { fill: string; stroke: string; dashed: boolean } {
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
