import { describe, it, expect } from 'vitest';
import {
  normalizeUserPath, isPathUnder, isBlockedSystemPath,
  resolveHtmlFile, resolveIrFile,
} from '../src/server/ir-store';
import {
  emptyIR, applyOps,
} from '../src/core/ir';
import {
  snapToGrid, computeSnapMove, computeSnapResize, finalizeNodeDrop,
} from '../src/core/snap';

describe('Cross-platform path handling (Windows, Git Bash, macOS, Linux/WSL)', () => {
  it('normalizes Windows, Git Bash /c/..., file:///... (%20), and ~ paths', () => {
    expect(normalizeUserPath('/c/workspace/projects/arch.html', { platform: 'win32', home: 'C:\\Users\\dev' }))
      .toBe('C:/workspace/projects/arch.html');
    expect(normalizeUserPath('file:///C:/workspace/02-Requirements%20&%20Design/Architecture-Design.html', { platform: 'win32', home: 'C:\\Users\\dev' }))
      .toBe('C:/workspace/02-Requirements & Design/Architecture-Design.html');
    expect(normalizeUserPath('~\\docs\\arch.html', { platform: 'win32', home: 'C:\\Users\\dev' }))
      .toBe('C:\\Users\\dev\\docs\\arch.html');
    expect(normalizeUserPath('"/mnt/c/workspace/arch.html"', { platform: 'win32', home: 'C:\\Users\\dev' }))
      .toBe('C:/workspace/arch.html');
    expect(normalizeUserPath('file:///Users/me/My%20Docs/arch.html', { platform: 'darwin', home: '/Users/me' }))
      .toBe('/Users/me/My Docs/arch.html');
  });

  it('resolves HTML and IR paths cleanly on Windows (including outside $HOME), macOS (/tmp), and Linux/WSL', () => {
    // Windows C:\workspace\... and Git Bash /c/workspace/...
    const winOpts = { platform: 'win32' as const, home: 'C:\\Users\\dev', tmp: 'C:\\Users\\dev\\AppData\\Local\\Temp' };
    expect(resolveHtmlFile('/c/workspace/projects/Architecture-Design.html', 'C:\\Users\\dev\\studio', winOpts))
      .toBe('C:\\workspace\\projects\\Architecture-Design.html');
    expect(resolveHtmlFile('file:///C:/workspace/02-Requirements%20&%20Design/Architecture-Design.html', 'C:\\Users\\dev\\studio', winOpts))
      .toBe('C:\\workspace\\02-Requirements & Design\\Architecture-Design.html');
    expect(resolveIrFile('C:\\Users\\dev\\diagram.json', 'C:\\Users\\dev\\studio', winOpts))
      .toBe('C:\\Users\\dev\\diagram.json');
    expect(isPathUnder('c:\\users\\dev\\docs\\a.html', 'C:\\Users\\Dev', 'win32')).toBe(true);

    // macOS /tmp and /Volumes
    const macOpts = { platform: 'darwin' as const, home: '/Users/dev', tmp: '/var/folders/xx/T' };
    expect(resolveHtmlFile('/tmp/arch.html', '/Users/dev/studio', macOpts)).toBe('/tmp/arch.html');
    expect(resolveHtmlFile('/Volumes/Work/arch.html', '/Users/dev/studio', macOpts)).toBe('/Volumes/Work/arch.html');
    expect(resolveHtmlFile('/tmp/arch.html', '/Users/dev/studio', { ...macOpts, allowedDirs: ['/Volumes/Work'] }))
      .toBe('/tmp/arch.html');

    // Linux / WSL
    const linOpts = { platform: 'linux' as const, home: '/home/dev', tmp: '/tmp' };
    expect(resolveHtmlFile('/mnt/c/workspace/arch.html', '/home/dev/studio', linOpts)).toBe('/mnt/c/workspace/arch.html');
    expect(resolveHtmlFile('/workspace/docs/arch.html', '/home/dev/studio', linOpts)).toBe('/workspace/docs/arch.html');
  });

  it('blocks system directories, roots, and wrong extensions on all OSes', () => {
    expect(isBlockedSystemPath('/', 'linux')).toBe(true);
    expect(isBlockedSystemPath('/etc/passwd', 'linux')).toBe(true);
    expect(isBlockedSystemPath('C:\\', 'win32')).toBe(true);
    expect(isBlockedSystemPath('C:\\Windows\\System32\\a.html', 'win32')).toBe(true);

    expect(() => resolveHtmlFile('/etc/test.html', '/home/dev/studio', { platform: 'linux', home: '/home/dev', tmp: '/tmp' }))
      .toThrow(/system directory/);
    expect(() => resolveHtmlFile('C:\\Windows\\test.html', 'C:\\Users\\dev\\studio', { platform: 'win32', home: 'C:\\Users\\dev', tmp: 'C:\\Temp' }))
      .toThrow(/system directory/);
    expect(() => resolveIrFile('/home/dev/notes.txt', '/home/dev/studio', { platform: 'linux', home: '/home/dev', tmp: '/tmp' }))
      .toThrow(/\.json/);
  });
});

describe('Hidden snap grid, smart magnetic guides, and post-drop auto-adjust', () => {
  it('snaps to hidden 16px grid by default and fine 4px with altBypass', () => {
    expect(snapToGrid(39, 16)).toBe(32);
    expect(snapToGrid(41, 16)).toBe(48);

    const { ir } = applyOps(emptyIR('Snap'), [
      { op: 'add_node', id: 'a', label: 'Alpha', x: 80, y: 80, w: 160, h: 64 },
    ]);
    const snapped = computeSnapMove({ ir, kind: 'node', id: 'a', rawX: 103, rawY: 135, w: 160, h: 64, gridSize: 16 });
    expect(snapped.x).toBe(96);
    expect(snapped.y).toBe(128);
    expect(snapped.guides).toEqual([]);

    const fine = computeSnapMove({ ir, kind: 'node', id: 'a', rawX: 103, rawY: 135, w: 160, h: 64, gridSize: 16, altBypass: true });
    expect(fine.x).toBe(104);
    expect(fine.y).toBe(136);
  });

  it('magnetically snaps to sibling edges/centers and emits alignment guides', () => {
    const { ir } = applyOps(emptyIR('Guides'), [
      { op: 'add_node', id: 'a', label: 'Alpha', x: 80, y: 80, w: 160, h: 64 },
      { op: 'add_node', id: 'b', label: 'Beta', x: 300, y: 200, w: 160, h: 64 },
    ]);
    // Drag B near A's left edge (80) and near Y=220
    const snapped = computeSnapMove({ ir, kind: 'node', id: 'b', rawX: 85, rawY: 220, w: 160, h: 64, gridSize: 16 });
    expect(snapped.x).toBe(80);
    expect(snapped.guides.some(g => g.axis === 'x' && g.pos === 80)).toBe(true);

    // Resize B's right edge near A's right edge (240)
    const resized = computeSnapResize({
      ir, kind: 'node', id: 'b',
      origX: 80, origY: 200, origW: 120, origH: 64,
      dx: 38, dy: 0, handle: 'e', minW: 64, minH: 32, gridSize: 16,
    });
    expect(resized.w).toBe(160);
    expect(resized.guides.some(g => g.axis === 'x' && g.pos === 240)).toBe(true);
  });

  it('resize is not trapped when the edge already coincides with another object edge', () => {
    const { ir } = applyOps(emptyIR('Coincident'), [
      { op: 'add_node', id: 'a', label: 'Alpha', x: 80, y: 80, w: 160, h: 64 },
      // B's left edge already coincides with A's right edge (240)
      { op: 'add_node', id: 'b', label: 'Beta', x: 240, y: 200, w: 160, h: 64 },
    ]);
    // Drag B's left edge 10px right (away from the shared edge): must move, not snap back to 240
    const resized = computeSnapResize({
      ir, kind: 'node', id: 'b',
      origX: 240, origY: 200, origW: 160, origH: 64,
      dx: 10, dy: 0, handle: 'w', minW: 64, minH: 32, gridSize: 16,
    });
    expect(resized.x).toBe(256);
    expect(resized.w).toBe(144);
  });

  it('moving/resizing a zone is not pulled back to its own original edges', () => {
    const { ir } = applyOps(emptyIR('Zone Self Anchor'), [
      { op: 'add_zone', id: 'z1', label: 'Cluster', x: 80, y: 80, w: 320, h: 200 },
    ]);
    const moved = computeSnapMove({ ir, kind: 'zone', id: 'z1', rawX: 90, rawY: 80, w: 320, h: 200, gridSize: 16 });
    expect(moved.x).toBe(96);
    const resized = computeSnapResize({
      ir, kind: 'zone', id: 'z1',
      origX: 80, origY: 80, origW: 320, origH: 200,
      dx: 10, dy: 0, handle: 'e', minW: 120, minH: 40, gridSize: 16,
    });
    expect(resized.w).toBe(336);
  });

  it('finalizeNodeDrop auto-parents into enclosing zone, enforces header/padding clearance, and avoids collisions on grid', () => {
    const { ir } = applyOps(emptyIR('Drop'), [
      { op: 'add_zone', id: 'z1', label: 'Cluster', x: 100, y: 100, w: 400, h: 240 },
      { op: 'add_node', id: 'fixed', label: 'Fixed', x: 128, y: 144, w: 120, h: 48, zone: 'z1' },
      { op: 'add_node', id: 'mover', label: 'Mover', x: 560, y: 144, w: 120, h: 48, zone: null },
    ]);
    const mover = ir.nodes.find(n => n.id === 'mover')!;

    // Drop mover near top-left header of z1 -> auto-parents to z1 and clears header (y >= 132) + left pad (x >= 112)
    const drop1 = finalizeNodeDrop(ir, mover, 104, 108, 16);
    expect(drop1.zone).toBe('z1');
    expect(drop1.x).toBeGreaterThanOrEqual(112);
    expect(drop1.y).toBeGreaterThanOrEqual(132);
    expect(drop1.ops.some(op => op.op === 'update_node' && op.zone === 'z1')).toBe(true);

    // Drop mover right on top of fixed node -> resolves collision cleanly onto a free grid slot inside z1
    const drop2 = finalizeNodeDrop(ir, mover, 128, 144, 16);
    expect(drop2.zone).toBe('z1');
    const collides = drop2.x < 128 + 120 + 8 && drop2.x + 120 + 8 > 128 && drop2.y < 144 + 48 + 8 && drop2.y + 48 + 8 > 144;
    expect(collides).toBe(false);
  });
});
