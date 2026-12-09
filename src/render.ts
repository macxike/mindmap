// Draws a laid-out map onto the canvas.

import { fontFor, LINE_HEIGHT, type Layout, type LaidOutNode } from './layout';

export interface Camera {
  x: number; // world point shown at the screen center
  y: number;
  scale: number;
}

const BRANCH_COLORS = [
  '#4a7cff', '#f0883e', '#2fb67a', '#d94f8a', '#8b5cf6', '#e0b400', '#13a8c2', '#e5534b',
];

export function branchColor(ln: LaidOutNode): string {
  if (ln.branch < 0) return '#1d1d1f';
  return BRANCH_COLORS[ln.branch % BRANCH_COLORS.length];
}

/** Transient things drawn on top of the map: dragging and search. */
export interface Overlay {
  dragIds?: Set<string>; // the dragged node and its subtree (drawn faded)
  dragLabel?: string;
  dragPos?: { x: number; y: number }; // world coordinates
  drop?: { id: string; mode: 'child' | 'before' | 'after' } | null;
  matches?: Set<string>;
  currentMatch?: string | null;
}

export function drawMap(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  cam: Camera,
  viewW: number,
  viewH: number,
  selectedId: string | null,
  editingId: string | null,
  overlay: Overlay = {},
): void {
  const faded = (id: string) => overlay.dragIds?.has(id) ?? false;
  ctx.save();
  ctx.clearRect(0, 0, viewW, viewH);
  ctx.translate(viewW / 2, viewH / 2);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-cam.x, -cam.y);

  // Branch lines first, so nodes sit on top of them.
  for (const ln of layout.nodes) {
    if (!ln.parent) continue;
    const p = ln.parent;
    const x1 = p.x + ln.side * (p.w / 2);
    const y1 = p.y;
    const x2 = ln.x - ln.side * (ln.w / 2);
    const y2 = ln.y;
    const mid = (x1 + x2) / 2;
    ctx.globalAlpha = faded(ln.node.id) ? 0.25 : 1;
    ctx.strokeStyle = branchColor(ln);
    ctx.lineWidth = Math.max(1.5, 5 - ln.depth);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(mid, y1, mid, y2, x2, y2);
    ctx.stroke();
  }

  for (const ln of layout.nodes) {
    const left = ln.x - ln.w / 2;
    const top = ln.y - ln.h / 2;
    const color = branchColor(ln);
    const radius = ln.depth === 0 ? 16 : 10;
    ctx.globalAlpha = faded(ln.node.id) ? 0.25 : 1;

    ctx.beginPath();
    ctx.roundRect(left, top, ln.w, ln.h, radius);
    if (ln.depth === 0) {
      ctx.fillStyle = '#1d1d1f';
      ctx.fill();
    } else {
      const isMatch = overlay.matches?.has(ln.node.id);
      ctx.fillStyle = overlay.currentMatch === ln.node.id ? '#ffd54a' : isMatch ? '#fff3c2' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = ln.depth === 1 ? 2.5 : 1.5;
      ctx.stroke();
    }

    if (ln.node.id === selectedId) {
      ctx.beginPath();
      ctx.roundRect(left - 4, top - 4, ln.w + 8, ln.h + 8, radius + 4);
      ctx.strokeStyle = 'rgba(74, 124, 255, 0.55)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Collapsed nodes show a small badge with the hidden child count.
    if (ln.node.collapsed && ln.node.children.length) {
      const bx = ln.x + ln.side * (ln.w / 2 + 12);
      ctx.beginPath();
      ctx.arc(bx, ln.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `600 11px ${'sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ln.node.children.length), bx, ln.y + 0.5);
      ctx.textAlign = 'left';
    }

    if (ln.node.id === editingId) continue; // the text box draws the text
    ctx.font = fontFor(ln.style);
    ctx.fillStyle = ln.depth === 0 ? '#ffffff' : '#1d1d1f';
    ctx.textBaseline = 'middle';
    const lineH = ln.style.fontSize * LINE_HEIGHT;
    const textTop = top + ln.style.padY;
    ln.lines.forEach((line, i) => {
      ctx.fillText(line, left + ln.style.padX, textTop + lineH * (i + 0.5));
    });
  }
  ctx.globalAlpha = 1;

  // Drop indicator: a highlighted box for "make child", a bar for "insert before/after".
  const target = overlay.drop ? layout.byId.get(overlay.drop.id) : null;
  if (target && overlay.drop) {
    ctx.strokeStyle = '#4a7cff';
    ctx.fillStyle = '#4a7cff';
    if (overlay.drop.mode === 'child') {
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.roundRect(target.x - target.w / 2 - 6, target.y - target.h / 2 - 6, target.w + 12, target.h + 12, 14);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      const y = overlay.drop.mode === 'before' ? target.y - target.h / 2 - 7 : target.y + target.h / 2 + 7;
      ctx.beginPath();
      ctx.roundRect(target.x - target.w / 2, y - 2, target.w, 4, 2);
      ctx.fill();
    }
  }

  // Ghost label following the pointer while dragging.
  if (overlay.dragPos && overlay.dragLabel !== undefined) {
    ctx.font = `500 15px ${'-apple-system, "Segoe UI", Roboto, sans-serif'}`;
    const text = overlay.dragLabel.split('\n')[0].slice(0, 40) || ' ';
    const w = ctx.measureText(text).width + 20;
    const { x, y } = overlay.dragPos;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.2)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.roundRect(x + 10, y - 16, w, 32, 9);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#4a7cff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#1d1d1f';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 20, y);
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

/** Returns the topmost node under a world-space point. */
export function hitTest(layout: Layout, wx: number, wy: number): LaidOutNode | null {
  for (let i = layout.nodes.length - 1; i >= 0; i--) {
    const ln = layout.nodes[i];
    if (Math.abs(wx - ln.x) <= ln.w / 2 + 4 && Math.abs(wy - ln.y) <= ln.h / 2 + 4) return ln;
  }
  return null;
}
