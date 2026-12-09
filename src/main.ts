// The map editor: wires the model, layout and renderer to keyboard, mouse
// and touch input.
//
// Shortcuts (like MindNode):
//   Tab            add a child
//   Enter          add a sibling (on the root: a child)
//   Space / F2     edit the selected node (double-click or double-tap works too)
//   Enter / Esc    while editing: finish (Shift+Enter adds a new line)
//   Delete / ⌫     delete the selected node and its children
//   Arrow keys     move the selection
//   . (period)     fold or unfold the selected node's children
//   Ctrl/⌘ + Z     undo        Ctrl/⌘ + Shift + Z or Ctrl + Y   redo
//   Ctrl/⌘ + 0     fit the map to the screen

import './style.css';
import { addChild, addSibling, clone, createMap, find, remove, type MindMap } from './model';
import { computeLayout, fontFor, LINE_HEIGHT, type Layout, type LaidOutNode } from './layout';
import { drawMap, hitTest, type Camera } from './render';

const canvas = document.getElementById('board') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const editor = document.getElementById('editor') as HTMLTextAreaElement;

let map: MindMap = createMap();
let layout: Layout;
let selectedId: string | null = map.root.id;
let editingId: string | null = null;
let editOriginal = '';
const cam: Camera = { x: 0, y: 0, scale: 1 };

// ---------- Undo / redo (whole-map snapshots; maps are small) ----------

const undoStack: { map: MindMap; sel: string | null }[] = [];
const redoStack: { map: MindMap; sel: string | null }[] = [];

function checkpoint(): void {
  undoStack.push({ map: clone(map), sel: selectedId });
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
}

function undo(): void {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push({ map: clone(map), sel: selectedId });
  map = prev.map;
  selectedId = prev.sel;
  refresh();
}

function redo(): void {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push({ map: clone(map), sel: selectedId });
  map = next.map;
  selectedId = next.sel;
  refresh();
}

// ---------- Rendering ----------

function viewSize(): { w: number; h: number } {
  return { w: canvas.clientWidth, h: canvas.clientHeight };
}

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  const { w, h } = viewSize();
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function draw(): void {
  const { w, h } = viewSize();
  drawMap(ctx, layout, cam, w, h, selectedId, editingId);
  positionEditor();
}

function refresh(): void {
  layout = computeLayout(map, ctx);
  if (selectedId && !layout.byId.has(selectedId)) selectedId = map.root.id;
  draw();
  updateToolbar();
}

function screenToWorld(sx: number, sy: number): { x: number; y: number } {
  const { w, h } = viewSize();
  return { x: (sx - w / 2) / cam.scale + cam.x, y: (sy - h / 2) / cam.scale + cam.y };
}

function clampScale(s: number): number {
  return Math.min(3, Math.max(0.2, s));
}

/** Zooms by a factor while keeping the given screen point fixed. */
function zoomAt(sx: number, sy: number, factor: number): void {
  const before = screenToWorld(sx, sy);
  cam.scale = clampScale(cam.scale * factor);
  const after = screenToWorld(sx, sy);
  cam.x += before.x - after.x;
  cam.y += before.y - after.y;
  draw();
}

function fitToScreen(): void {
  const { w, h } = viewSize();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ln of layout.nodes) {
    minX = Math.min(minX, ln.x - ln.w / 2);
    maxX = Math.max(maxX, ln.x + ln.w / 2);
    minY = Math.min(minY, ln.y - ln.h / 2);
    maxY = Math.max(maxY, ln.y + ln.h / 2);
  }
  const margin = 60;
  cam.scale = clampScale(Math.min(1.2, (w - margin * 2) / (maxX - minX), (h - margin * 2) / (maxY - minY)));
  cam.x = (minX + maxX) / 2;
  cam.y = (minY + maxY) / 2;
  draw();
}

/** Pans just enough to keep a node on screen. */
function ensureVisible(ln: LaidOutNode): void {
  const { w, h } = viewSize();
  const margin = 40 / cam.scale;
  const halfW = w / 2 / cam.scale;
  const halfH = h / 2 / cam.scale;
  const left = ln.x - ln.w / 2 - margin, right = ln.x + ln.w / 2 + margin;
  const top = ln.y - ln.h / 2 - margin, bottom = ln.y + ln.h / 2 + margin;
  if (left < cam.x - halfW) cam.x = left + halfW;
  else if (right > cam.x + halfW) cam.x = right - halfW;
  if (top < cam.y - halfH) cam.y = top + halfH;
  else if (bottom > cam.y + halfH) cam.y = bottom - halfH;
}

// ---------- Inline text editing ----------

function positionEditor(): void {
  if (!editingId) return;
  const ln = layout.byId.get(editingId);
  if (!ln) return;
  const { w, h } = viewSize();
  const s = cam.scale;
  const left = (ln.x - ln.w / 2 - cam.x) * s + w / 2;
  const top = (ln.y - ln.h / 2 - cam.y) * s + h / 2;
  Object.assign(editor.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${Math.max(ln.w, 120) * s}px`,
    height: `${ln.h * s}px`,
    font: fontFor({ ...ln.style, fontSize: ln.style.fontSize * s }),
    lineHeight: String(LINE_HEIGHT),
    padding: `${ln.style.padY * s}px ${ln.style.padX * s}px`,
    color: ln.depth === 0 ? '#fff' : '#1d1d1f',
  });
}

function startEditing(id: string, selectAll = true): void {
  const found = find(map, id);
  if (!found) return;
  editingId = id;
  selectedId = id;
  editOriginal = found.node.text;
  editor.value = found.node.text;
  editor.style.display = 'block';
  const ln = layout.byId.get(id);
  if (ln) ensureVisible(ln);
  draw();
  editor.focus();
  if (selectAll) editor.select();
}

/** Ends editing. `cancel` restores the original text. */
function stopEditing(cancel = false): void {
  if (!editingId) return;
  const found = find(map, editingId);
  if (found) {
    const text = cancel ? editOriginal : editor.value;
    if (text !== editOriginal) {
      // Record the pre-edit state so undo restores the old text.
      found.node.text = editOriginal;
      checkpoint();
    }
    found.node.text = text;
  }
  editingId = null;
  editor.style.display = 'none';
  editor.blur();
  refresh();
}

// Live relayout while typing, so the node grows with its text.
editor.addEventListener('input', () => {
  if (!editingId) return;
  const found = find(map, editingId);
  if (found) found.node.text = editor.value;
  layout = computeLayout(map, ctx);
  draw();
});

editor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    // Like MindNode, Escape finishes editing and keeps the text (Ctrl/⌘+Z undoes it).
    e.preventDefault();
    stopEditing();
  } else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    stopEditing();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    stopEditing();
    command(e.shiftKey ? 'sibling' : 'child');
  }
});

editor.addEventListener('blur', () => {
  if (editingId) stopEditing();
});

// ---------- Commands ----------

type Command = 'child' | 'sibling' | 'delete' | 'edit' | 'fold' | 'undo' | 'redo' | 'fit';

function command(cmd: Command): void {
  if (editingId && cmd !== 'undo' && cmd !== 'redo') stopEditing();
  const id = selectedId ?? map.root.id;
  switch (cmd) {
    case 'child':
    case 'sibling': {
      checkpoint();
      const n = cmd === 'child' ? addChild(map, id) : addSibling(map, id);
      if (!n) return;
      refresh();
      startEditing(n.id);
      break;
    }
    case 'delete': {
      if (id === map.root.id) return;
      checkpoint();
      selectedId = remove(map, id);
      refresh();
      break;
    }
    case 'edit':
      startEditing(id, false);
      break;
    case 'fold': {
      const found = find(map, id);
      if (!found || !found.node.children.length) return;
      checkpoint();
      found.node.collapsed = !found.node.collapsed;
      refresh();
      break;
    }
    case 'undo':
      undo();
      break;
    case 'redo':
      redo();
      break;
    case 'fit':
      fitToScreen();
      break;
  }
}

/** Moves the selection with the arrow keys, following the visual layout. */
function moveSelection(key: string): void {
  const cur = selectedId ? layout.byId.get(selectedId) : null;
  if (!cur) {
    selectedId = map.root.id;
    draw();
    return;
  }
  let target: LaidOutNode | null = null;
  const visibleKids = layout.nodes.filter((n) => n.parent === cur);
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    // Nearest node above/below in roughly the same column.
    const dir = key === 'ArrowUp' ? -1 : 1;
    let best = Infinity;
    for (const n of layout.nodes) {
      const dy = (n.y - cur.y) * dir;
      if (dy <= 0 || n === cur) continue;
      const score = dy + Math.abs(n.x - cur.x) * 3;
      if (score < best) {
        best = score;
        target = n;
      }
    }
  } else {
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (cur.depth === 0) {
      const side = visibleKids.filter((k) => k.side === dir);
      target = side[Math.floor((side.length - 1) / 2)] ?? null;
    } else if (cur.side === dir) {
      // Moving outward: go to the middle child.
      target = visibleKids[Math.floor((visibleKids.length - 1) / 2)] ?? null;
    } else {
      target = cur.parent; // moving inward
    }
  }
  if (target) {
    selectedId = target.node.id;
    ensureVisible(target);
    draw();
    updateToolbar();
  }
}

window.addEventListener('keydown', (e) => {
  if (editingId) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    command(e.shiftKey ? 'redo' : 'undo');
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    command('redo');
  } else if (mod && e.key === '0') {
    e.preventDefault();
    command('fit');
  } else if (mod) {
    return;
  } else if (e.key === 'Tab') {
    e.preventDefault();
    command('child');
  } else if (e.key === 'Enter') {
    e.preventDefault();
    command('sibling');
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    command('delete');
  } else if (e.key === ' ' || e.key === 'F2') {
    e.preventDefault();
    command('edit');
  } else if (e.key === '.') {
    e.preventDefault();
    command('fold');
  } else if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    moveSelection(e.key);
  } else if (e.key.length === 1 && selectedId) {
    // Typing a character starts editing and replaces the text, like a spreadsheet cell.
    startEditing(selectedId);
  }
});

// ---------- Mouse, trackpad and touch ----------

const pointers = new Map<number, { x: number; y: number }>();
let panStart: { x: number; y: number; camX: number; camY: number } | null = null;
let pinchStart: { dist: number; scale: number } | null = null;
let moved = false;
let lastTap = { time: 0, id: '' as string | null };

function localPoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener('pointerdown', (e) => {
  if (editingId) stopEditing();
  canvas.setPointerCapture(e.pointerId);
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  moved = false;
  if (pointers.size === 1) {
    panStart = { x: p.x, y: p.y, camX: cam.x, camY: cam.y };
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: cam.scale };
    panStart = null;
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const target = clampScale((pinchStart.scale * dist) / pinchStart.dist);
    zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, target / cam.scale);
    moved = true;
  } else if (panStart) {
    const dx = p.x - panStart.x;
    const dy = p.y - panStart.y;
    if (Math.hypot(dx, dy) > 4) moved = true;
    if (moved) {
      cam.x = panStart.camX - dx / cam.scale;
      cam.y = panStart.camY - dy / cam.scale;
      draw();
    }
  }
});

function endPointer(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  const p = localPoint(e);
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) {
    panStart = null;
    if (!moved && e.type === 'pointerup') handleTap(p.x, p.y);
  } else if (pointers.size === 1) {
    // Continue panning with the remaining finger.
    const [rest] = [...pointers.values()];
    panStart = { x: rest.x, y: rest.y, camX: cam.x, camY: cam.y };
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

/** Click/tap selects; a second tap on the same node within 350 ms edits it. */
function handleTap(sx: number, sy: number): void {
  const w = screenToWorld(sx, sy);
  const hit = hitTest(layout, w.x, w.y);
  const now = performance.now();
  const id = hit ? hit.node.id : null;
  if (id && lastTap.id === id && now - lastTap.time < 350) {
    startEditing(id, false);
    lastTap = { time: 0, id: null };
    return;
  }
  lastTap = { time: now, id };
  selectedId = id;
  draw();
  updateToolbar();
}

// Mouse wheel zooms; two-finger trackpad scroll pans; trackpad pinch (ctrlKey) zooms.
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const p = localPoint(e);
    const isMouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50);
    if (e.ctrlKey || isMouseWheel) {
      zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    } else {
      cam.x += e.deltaX / cam.scale;
      cam.y += e.deltaY / cam.scale;
      draw();
    }
  },
  { passive: false },
);

// Stop Safari's own page pinch-zoom from fighting ours.
document.addEventListener('gesturestart', (e) => e.preventDefault());

// ---------- Toolbar (for touch devices without a keyboard) ----------

const toolbar = document.getElementById('toolbar')!;
toolbar.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus/editing intact
toolbar.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (btn?.dataset.cmd) command(btn.dataset.cmd as Command);
});

function updateToolbar(): void {
  const set = (cmd: string, enabled: boolean) => {
    const b = toolbar.querySelector<HTMLButtonElement>(`[data-cmd="${cmd}"]`);
    if (b) b.disabled = !enabled;
  };
  const sel = selectedId ? find(map, selectedId) : null;
  set('delete', !!sel?.parent);
  set('fold', !!sel?.node.children.length);
  set('edit', !!sel);
  set('undo', undoStack.length > 0);
  set('redo', redoStack.length > 0);
}

// ---------- Start ----------

window.addEventListener('resize', resize);
// Expose for automated tests and debugging in the browser console.
(window as unknown as { mindmap: unknown }).mindmap = {
  get map() { return map; },
  get layout() { return layout; },
  get selectedId() { return selectedId; },
  cam,
};
layout = computeLayout(map, ctx);
resize();
updateToolbar();
