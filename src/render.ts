// Draws a laid-out map onto the canvas.

import { fontFor, iconRects, IMAGE_GAP, LINE_HEIGHT, shapeFor, type Layout, type LaidOutNode } from './layout';
import { THEMES, type Theme } from './theme';
import type { Connection } from './model';

// Decoded images, keyed by data URL. Drawing waits for them to load.
const images = new Map<string, HTMLImageElement>();
let onImageLoad: () => void = () => undefined;
export function setImageLoadHandler(fn: () => void): void {
  onImageLoad = fn;
}
function imageFor(src: string): HTMLImageElement | null {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = () => onImageLoad();
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

export interface Camera {
  x: number; // world point shown at the screen center
  y: number;
  scale: number;
}

export function branchColor(ln: LaidOutNode, theme: Theme): string {
  if (ln.color) return ln.color;
  if (ln.branch < 0) return theme.rootFill;
  return theme.palette[ln.branch % theme.palette.length];
}

/** Transient things drawn on top of the map: dragging and search. */
export interface Overlay {
  dragIds?: Set<string>; // the dragged node and its subtree (drawn faded)
  dragLabel?: string;
  dragPos?: { x: number; y: number }; // world coordinates
  drop?: { id: string; mode: 'child' | 'before' | 'after' } | null;
  matches?: Set<string>;
  currentMatch?: string | null;
  connections?: Connection[];
  /** While picking the far end of a new connection: line from this node to the pointer. */
  connectFrom?: { id: string; x: number; y: number } | null;
  theme?: Theme;
  /** Focus mode: everything outside this set is drawn very faint. */
  focusIds?: Set<string> | null;
}

function drawConnection(
  ctx: CanvasRenderingContext2D, color: string, a: LaidOutNode, bx: number, by: number, bw = 0, bh = 0,
): void {
  // Leave from the side of each node that faces the other, with an arrow at the end.
  const dx = bx - a.x;
  const ax = a.x + Math.sign(dx || 1) * (a.w / 2);
  const ex = bw ? bx - Math.sign(dx || 1) * (bw / 2) : bx;
  const ay = a.y;
  const ey = by;
  const lift = Math.min(160, 40 + Math.abs(ex - ax) * 0.25 + Math.abs(ey - ay) * 0.1);
  const c1x = ax + (ex - ax) * 0.25, c1y = Math.min(ay, ey) - lift;
  const c2x = ax + (ex - ax) * 0.75, c2y = Math.min(ay, ey) - lift;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
  ctx.stroke();
  ctx.setLineDash([]);
  const ang = Math.atan2(ey - c2y, ex - c2x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - 11 * Math.cos(ang - 0.4), ey - 11 * Math.sin(ang - 0.4));
  ctx.lineTo(ex - 11 * Math.cos(ang + 0.4), ey - 11 * Math.sin(ang + 0.4));
  ctx.closePath();
  ctx.fill();
  void bh;
}

function drawIcons(ctx: CanvasRenderingContext2D, ln: LaidOutNode, color: string, theme: Theme): void {
  const onRoot = ln.depth === 0;
  const ink = onRoot ? theme.rootText : theme.muted;
  const fill = onRoot ? theme.rootFill : theme.nodeFill;
  for (const r of iconRects(ln)) {
    const { x, y, s } = r;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (r.kind === 'task') {
      const done = ln.node.task === 'done';
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, s - 2, s - 2, 5);
      ctx.fillStyle = done ? color : fill;
      ctx.fill();
      ctx.strokeStyle = done ? color : ink;
      ctx.stroke();
      if (done) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x + 5, y + s / 2);
        ctx.lineTo(x + s / 2 - 1, y + s - 5.5);
        ctx.lineTo(x + s - 4.5, y + 5);
        ctx.stroke();
      }
    } else if (r.kind === 'note') {
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.roundRect(x + 3, y + 1.5, s - 6, s - 3, 2.5);
      ctx.moveTo(x + 6, y + 6.5); ctx.lineTo(x + s - 6, y + 6.5);
      ctx.moveTo(x + 6, y + 10); ctx.lineTo(x + s - 6, y + 10);
      ctx.moveTo(x + 6, y + 13.5); ctx.lineTo(x + s - 9, y + 13.5);
      ctx.stroke();
    } else {
      ctx.strokeStyle = onRoot ? theme.rootText : color;
      ctx.beginPath();
      ctx.roundRect(x + 1.5, y + 6.5, 9, 5, 2.5);
      ctx.roundRect(x + 7.5, y + 6.5, 9, 5, 2.5);
      ctx.stroke();
    }
  }
  // Progress pie for nodes that have tasks below them.
  if (!ln.node.task && ln.progress.total) {
    const cx = ln.x - ln.w / 2 + ln.style.padX + 9;
    const textTop = ln.y - ln.h / 2 + ln.style.padY + (ln.imgH ? ln.imgH + IMAGE_GAP : 0);
    const cy = textTop + (ln.style.fontSize * LINE_HEIGHT) / 2;
    const frac = ln.progress.done / ln.progress.total;
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.strokeStyle = onRoot ? theme.rootText : color;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    if (frac > 0) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, 5.5, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = onRoot ? theme.rootText : color;
      ctx.fill();
    }
  }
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
  const alphaFor = (id: string) =>
    overlay.dragIds?.has(id) ? 0.25 : overlay.focusIds && !overlay.focusIds.has(id) ? 0.12 : 1;
  const theme = overlay.theme ?? THEMES.classic;
  const down = layout.mode === 'down';
  ctx.save();
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, viewW, viewH);
  ctx.translate(viewW / 2, viewH / 2);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-cam.x, -cam.y);

  // Branch lines first, so nodes sit on top of them.
  for (const ln of layout.nodes) {
    if (!ln.parent) continue;
    const p = ln.parent;
    ctx.globalAlpha = alphaFor(ln.node.id);
    ctx.strokeStyle = branchColor(ln, theme);
    ctx.lineWidth = Math.max(1.5, 5 - ln.depth);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (down) {
      // Spread the start points along the parent's bottom edge so lines don't cross.
      const spread = Math.max(0, p.w / 2 - 12);
      const x1 = p.x + Math.max(-spread, Math.min(spread, (ln.x - p.x) * 0.35));
      const y1 = p.y + p.h / 2, x2 = ln.x, y2 = ln.y - ln.h / 2;
      const mid = (y1 + y2) / 2;
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(x1, mid, x2, mid, x2, y2);
    } else {
      // Underlined nodes connect at their underline, like MindNode.
      const pUnder = p.depth > 0 && shapeFor(p) === 'underline';
      const x1 = p.x + ln.side * (p.w / 2);
      const y1 = pUnder ? p.y + p.h / 2 : p.y;
      const x2 = ln.x - ln.side * (ln.w / 2);
      const y2 = shapeFor(ln) === 'underline' ? ln.y + ln.h / 2 : ln.y;
      const mid = (x1 + x2) / 2;
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(mid, y1, mid, y2, x2, y2);
    }
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  for (const c of overlay.connections ?? []) {
    const a = layout.byId.get(c.from);
    const b = layout.byId.get(c.to);
    if (a && b) drawConnection(ctx, theme.connection, a, b.x, b.y, b.w, b.h);
  }
  if (overlay.connectFrom) {
    const a = layout.byId.get(overlay.connectFrom.id);
    if (a) drawConnection(ctx, theme.connection, a, overlay.connectFrom.x, overlay.connectFrom.y);
  }

  for (const ln of layout.nodes) {
    const left = ln.x - ln.w / 2;
    const top = ln.y - ln.h / 2;
    const color = branchColor(ln, theme);
    const shape = shapeFor(ln);
    const radius =
      shape === 'pill' ? ln.h / 2 : shape === 'rect' ? 3 : ln.depth === 0 ? 16 : 10;
    ctx.globalAlpha = alphaFor(ln.node.id);
    const isMatch = overlay.matches?.has(ln.node.id);
    const matchFill = overlay.currentMatch === ln.node.id ? theme.highlightCurrent : isMatch ? theme.highlight : null;

    ctx.beginPath();
    ctx.roundRect(left, top, ln.w, ln.h, radius);
    if (ln.depth === 0 && shape !== 'underline' && shape !== 'none') {
      ctx.fillStyle = ln.color ?? theme.rootFill;
      ctx.fill();
    } else if (shape === 'underline' || shape === 'none') {
      if (matchFill) {
        ctx.fillStyle = matchFill;
        ctx.fill();
      }
      if (shape === 'underline') {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, 4 - ln.depth * 0.5);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(left, top + ln.h);
        ctx.lineTo(left + ln.w, top + ln.h);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = matchFill ?? theme.nodeFill;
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
      const bx = down ? ln.x : ln.x + ln.side * (ln.w / 2 + 12);
      const by = down ? ln.y + ln.h / 2 + 12 : ln.y;
      ctx.beginPath();
      ctx.arc(bx, by, 10, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = theme.dark ? '#1c1c1e' : '#fff';
      ctx.font = `600 11px ${'sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ln.node.children.length), bx, by + 0.5);
      ctx.textAlign = 'left';
    }

    if (ln.node.image && ln.imgW) {
      const img = imageFor(ln.node.image.src);
      const ix = ln.x - ln.imgW / 2;
      const iy = top + ln.style.padY;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(ix, iy, ln.imgW, ln.imgH, 6);
      ctx.clip();
      if (img) ctx.drawImage(img, ix, iy, ln.imgW, ln.imgH);
      else {
        ctx.fillStyle = '#eceef2';
        ctx.fill();
      }
      ctx.restore();
    }

    drawIcons(ctx, ln, color, theme);

    if (ln.node.id === editingId) continue; // the text box draws the text
    ctx.font = fontFor(ln.style);
    const done = ln.node.task === 'done';
    const onRootBox = ln.depth === 0 && shape !== 'underline' && shape !== 'none';
    ctx.fillStyle = onRootBox ? theme.rootText : done ? theme.muted : theme.text;
    ctx.textBaseline = 'middle';
    const lineH = ln.style.fontSize * LINE_HEIGHT;
    const textTop = top + ln.style.padY + (ln.imgH ? ln.imgH + IMAGE_GAP : 0);
    const textLeft = left + ln.style.padX + ln.leftW;
    ln.lines.forEach((line, i) => {
      const ty = textTop + lineH * (i + 0.5);
      ctx.fillText(line, textLeft, ty);
      if (done && line) {
        ctx.fillRect(textLeft, ty, ctx.measureText(line).width, 1.5);
      }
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
