# DESIGN.md — omp-diagram-studio

## The feeling

A quiet drafting table for systems thinking. You sketch structure; the app dresses it like a printed
engineering monograph. No sparkle, no glow, no purple gradient, no floating glass. The canvas is a page
of paper; the chrome is a thin steel ruler at the edge of the desk.

**Signature moment:** type six node names in ten seconds, drag one box — every connector reshapes into
clean rounded orthogonal elbows in real time, labels riding their masks, fanning out of shared edges —
then choose a visual grammar without losing a pinned position.

## Chrome direction (chosen after 3 original + 3 new mockups)

1. **Quiet editorial drafting table (chosen)** — canvas ≥85% viewport, single 44px hairline toolbar top,
   status pill bottom-right, command palette as the only floating layer. The new compact `TYPE` select
   sits in the toolbar next to the diagram type label.
2. *Split outline + canvas* — rejected: splits attention, doubles chrome, fights "canvas is the hero".
3. *Floating minimalist command palette only* — rejected: too spartan; discoverability of roles/inspector suffers.
4. *Left type rail* (`mockups/e-type-rail.html`) — rejected: consumes canvas width and adds another navigation surface.
5. *Type inside command palette only* (`mockups/f-type-palette.html`) — rejected as the only entry point: hidden behind a shortcut.
6. *Compact toolbar type select* (`mockups/d-type-picker.html`) — chosen: visible, keyboard accessible, minimal chrome.

## Interaction choreography

- **Type anywhere** → inline node editor opens at pointer (or focused node); Enter = commit+branch,
  Tab = commit+child, Esc = cancel. Paste multiline = one node per line.
- **Drag** → node follows 4px grid magnetically; routes recompute live (rAF-batched); drop = auto-pin
  with a subtle pin glyph fade-in. Unpin via node hover chip or `Re-tidy`.
- **Quick-connect** → hover a node's edge, drag from the edge handle to another node; release = edge.
- **Visual type** → toolbar select changes `ir.type` through the same undoable `update_meta` path.
  Existing nodes, zones, edges, and pins are preserved.
- **Keyboard:** Cmd/Ctrl+K palette · Cmd/Ctrl+Z undo · Cmd/Ctrl+Shift+Z redo · arrows nudge 4px ·
  Cmd/Ctrl+D duplicate · Del delete · T tidy · F fit · 1–7 set role on selection · Cmd/Ctrl+E export HTML.
- **OMP panel:** right-side slim drawer (opens on invoke only), streaming status, diff list with per-op
  accept/reject, Apply / Discard. Closable; canvas stays interactive while waiting.

## Motion

Magnetic snap on drop (2-frame settle), route transitions via 120ms path `d` tween only when topology
changes; drag-follows-pointer otherwise. All motion disabled under `prefers-reduced-motion`.

## Typography & color

App chrome and diagram share tokens: paper #f5f5f5, ink #2d3142, muted #4f5d75, soft #7a8399,
accent #eb6c36 (1–2 focal max), link #2e5aa8, hairline rgba(45,49,66,0.12). Title Instrument Serif;
UI text Geist; technical text Geist Mono. Dark drafting skin = inverted per skill inversion rule.

**Style-guide gate:** the installed `diagram-design` working copy still has shipped default tokens and
this project has no `.diagram-design` marker or saved profile. Per the skill gate, no new branded diagram
is generated. Existing app tokens remain unchanged; the owner can choose a profile later.

## Empty / loading / error states

- **Empty canvas:** centered drafting prompt "Type to sketch your first node" + sample starters.
- **OMP thinking:** status pill "omp: thinking…" with elapsed seconds; cancel button.
- **OMP error/timeout:** pill turns ink, message inline in drawer; diagram untouched.
- **Over budget:** soft amber-free nudge line under toolbar ("9 nodes — overview+detail split?"),
  never modal.
- **Malformed import:** toast explains the failure and leaves the current IR untouched.
