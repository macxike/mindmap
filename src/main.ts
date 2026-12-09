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
//   Ctrl/⌘ + X/C/V cut, copy, paste a branch (pastes as text outline too)
//   Ctrl/⌘ + F     search
//   Ctrl/⌘ + D     make a task / tick it off
//   Ctrl/⌘ + I     show the details panel (note, link, image, connections)
//   ?              keyboard shortcut cheat sheet
//   Ctrl/⌘ + Shift + L   outline view      Ctrl/⌘ + Shift + F   focus on the selected branch

import './style.css';
import './help';
import './fullscreen';
import {
  addChild, addSibling, ancestors, clone, cloneWithNewIds, createMap, find, fromOutline,
  insertChildren, moveNode, remove, toOutline, type DropMode, type MapNode, type MindMap, type Side,
  addConnection, normalizeLink, removeConnection,
} from './model';
import { iconRects, IMAGE_GAP } from './layout';
import { THEMES, themeFor } from './theme';
import { importForeign, toMarkdown, toOPML, toPDF, toPNG } from './io';
import { getSettings, setSettings, syncNow, testSettings } from './sync';
import type { LayoutMode, NodeLook, Shape, TextSize, ThemeName } from './model';
import { computeLayout, fontFor, LINE_HEIGHT, type Layout, type LaidOutNode } from './layout';
import { drawMap, hitTest, setImageLoadHandler, type Camera, type Overlay } from './render';
import {
  deleteMap, FILE_EXTENSION, fromFileText, lastMapId, listMaps, loadMap, newMapId,
  requestPersistence, saveMap, toFileText,
} from './storage';

const canvas = document.getElementById('board') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const editor = document.getElementById('editor') as HTMLTextAreaElement;

let map: MindMap = createMap();
let mapId = newMapId();
let layout: Layout;
let selectedId: string | null = map.root.id;
let editingId: string | null = null;
let editOriginal = '';
const cam: Camera = { x: 0, y: 0, scale: 1 };
const overlay: Overlay = {};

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
  overlay.connections = map.connections;
  overlay.focusIds = focusRootId && find(map, focusRootId) ? focusSet(focusRootId) : null;
  const theme = themeFor(map.theme);
  if (overlay.theme !== theme) {
    overlay.theme = theme;
    document.body.classList.toggle('dark', theme.dark);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme.background);
  }
  drawMap(ctx, layout, cam, w, h, selectedId, editingId, overlay);
  positionEditor();
}

// ---------- Autosave ----------

let saveTimer: number | undefined;
let saveFailed = false;

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 300);
}

function saveNow(): void {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const ok = saveMap(mapId, map);
  scheduleSync();
  if (!ok && !saveFailed) {
    alertBar('Could not save: this device\'s storage is full. Export your maps to files.');
  }
  saveFailed = !ok;
}

// Save right away if the page is being closed or hidden (e.g. app switched on iOS).
window.addEventListener('pagehide', () => saveTimer !== undefined && saveNow());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimer !== undefined) saveNow();
});

function refresh(): void {
  scheduleSave();
  layout = computeLayout(map, ctx);
  if (selectedId && !layout.byId.has(selectedId)) selectedId = map.root.id;
  draw();
  updateToolbar();
  if (outlineOpen() && !outlinePanel.contains(document.activeElement)) renderOutline();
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
    padding: `${(ln.style.padY + (ln.imgH ? ln.imgH + IMAGE_GAP : 0)) * s}px ${(ln.style.padX + ln.rightW) * s}px ${ln.style.padY * s}px ${(ln.style.padX + ln.leftW) * s}px`,
    color:
      ln.depth === 0 && !['underline', 'none'].includes(ln.node.style?.shape ?? '')
        ? themeFor(map.theme).rootText
        : themeFor(map.theme).text,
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
  scheduleSave();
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

type Command =
  | 'child' | 'sibling' | 'delete' | 'edit' | 'fold' | 'undo' | 'redo' | 'fit' | 'task' | 'details'
  | 'outline' | 'focus';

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
    case 'task': {
      const found = find(map, id);
      if (!found) return;
      checkpoint();
      // Plain node -> open task -> done task -> open task. Remove it in Details.
      found.node.task = found.node.task === 'open' ? 'done' : 'open';
      refresh();
      break;
    }
    case 'details':
      toggleDetails();
      break;
    case 'outline':
      toggleOutline();
      break;
    case 'focus':
      toggleFocus();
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
  if (layout.mode === 'down') {
    // Top-down tree: Down goes to the middle child, Up to the parent,
    // Left/Right to the nearest node in that direction on about the same row.
    if (key === 'ArrowDown') target = visibleKids[Math.floor((visibleKids.length - 1) / 2)] ?? null;
    else if (key === 'ArrowUp') target = cur.parent;
    else {
      const dir = key === 'ArrowRight' ? 1 : -1;
      let best = Infinity;
      for (const n of layout.nodes) {
        const dx = (n.x - cur.x) * dir;
        if (dx <= 0 || n === cur) continue;
        const score = dx + Math.abs(n.y - cur.y) * 3;
        if (score < best) {
          best = score;
          target = n;
        }
      }
    }
  } else if (key === 'ArrowUp' || key === 'ArrowDown') {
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
  if (isTyping()) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    command(e.shiftKey ? 'redo' : 'undo');
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    command('redo');
  } else if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    command('task');
  } else if (mod && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    command('details');
  } else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    command('focus');
  } else if (mod && e.shiftKey && e.key.toLowerCase() === 'l') {
    e.preventDefault();
    command('outline');
  } else if (e.key === 'Escape' && connectFrom) {
    endConnect();
  } else if (e.key === 'Escape' && focusRootId) {
    toggleFocus();
  } else if (mod && e.key === '0') {
    e.preventDefault();
    command('fit');
  } else if (mod) {
    return; // leave other shortcuts (copy, paste, find…) to their own handlers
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
//
// Drag empty space to pan. Drag a node to move it: with a mouse, just drag;
// on touch, press and hold the node for a moment, then drag.

const pointers = new Map<number, { x: number; y: number }>();
let panStart: { x: number; y: number; camX: number; camY: number } | null = null;
let pinchStart: { dist: number; scale: number } | null = null;
let moved = false;
let lastTap = { time: 0, id: '' as string | null };

/** A node pressed but not yet dragged; becomes `drag` once it moves (or after a long press on touch). */
let pressed: { id: string; x: number; y: number; touch: boolean; armed: boolean; timer: number } | null = null;
let drag: { id: string; ids: Set<string> } | null = null;
const LONG_PRESS_MS = 350;

function localPoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function subtreeIds(id: string): Set<string> {
  const ids = new Set<string>();
  const found = find(map, id);
  const stack = found ? [found.node] : [];
  while (stack.length) {
    const n = stack.pop()!;
    ids.add(n.id);
    stack.push(...n.children);
  }
  return ids;
}

function startDrag(id: string): void {
  drag = { id, ids: subtreeIds(id) };
  selectedId = id;
  overlay.dragIds = drag.ids;
  overlay.dragLabel = find(map, id)?.node.text ?? '';
  navigator.vibrate?.(10);
}

/** Works out where a dragged node would land for a pointer at world (wx, wy). */
function dropTargetAt(wx: number, wy: number): { id: string; mode: DropMode } | null {
  if (!drag) return null;
  const hit = hitTest(layout, wx, wy);
  if (!hit || drag.ids.has(hit.node.id)) return null;
  if (!hit.parent) return { id: hit.node.id, mode: 'child' };
  const rel =
    layout.mode === 'down'
      ? (wx - (hit.x - hit.w / 2)) / hit.w // 0 = left edge, 1 = right edge
      : (wy - (hit.y - hit.h / 2)) / hit.h; // 0 = top edge, 1 = bottom edge
  if (rel < 0.25) return { id: hit.node.id, mode: 'before' };
  if (rel > 0.75) return { id: hit.node.id, mode: 'after' };
  return { id: hit.node.id, mode: 'child' };
}

function cancelPress(): void {
  if (pressed) window.clearTimeout(pressed.timer);
  pressed = null;
}

function endDrag(commit: boolean): void {
  if (drag && commit && overlay.drop) {
    const target = overlay.drop;
    const side: Side = (overlay.dragPos?.x ?? 0) < (layout.byId.get(map.root.id)?.x ?? 0) ? -1 : 1;
    const before = clone(map);
    if (moveNode(map, drag.id, target.id, target.mode, side)) {
      undoStack.push({ map: before, sel: drag.id });
      redoStack.length = 0;
      selectedId = drag.id;
    }
  }
  drag = null;
  overlay.dragIds = undefined;
  overlay.dragLabel = undefined;
  overlay.dragPos = undefined;
  overlay.drop = null;
  refresh();
}

canvas.addEventListener('pointerdown', (e) => {
  if (editingId) stopEditing();
  canvas.setPointerCapture(e.pointerId);
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  moved = false;
  if (pointers.size === 1) {
    const w = screenToWorld(p.x, p.y);
    const hit = hitTest(layout, w.x, w.y);
    if (hit && hit.parent) {
      const touch = e.pointerType !== 'mouse';
      pressed = { id: hit.node.id, x: p.x, y: p.y, touch, armed: !touch, timer: 0 };
      if (touch) {
        pressed.timer = window.setTimeout(() => {
          if (pressed && !moved) {
            pressed.armed = true;
            startDrag(pressed.id);
            overlay.dragPos = screenToWorld(pressed.x, pressed.y);
            draw();
          }
        }, LONG_PRESS_MS);
      }
    }
    panStart = { x: p.x, y: p.y, camX: cam.x, camY: cam.y };
  } else if (pointers.size === 2) {
    cancelPress();
    if (drag) endDrag(false);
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
    return;
  }
  if (!panStart) return;
  const dx = p.x - panStart.x;
  const dy = p.y - panStart.y;
  if (Math.hypot(dx, dy) > 4) moved = true;
  if (!moved && !drag) return;

  if (pressed && pressed.armed && !drag) startDrag(pressed.id);
  if (drag) {
    const w = screenToWorld(p.x, p.y);
    overlay.dragPos = w;
    overlay.drop = dropTargetAt(w.x, w.y);
    draw();
    return;
  }
  cancelPress(); // moved before the long press fired: it's a pan
  cam.x = panStart.camX - dx / cam.scale;
  cam.y = panStart.camY - dy / cam.scale;
  draw();
});

function endPointer(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  const p = localPoint(e);
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) {
    panStart = null;
    const wasDrag = !!drag;
    cancelPress();
    if (wasDrag) endDrag(e.type === 'pointerup');
    else if (!moved && e.type === 'pointerup') handleTap(p.x, p.y);
  } else if (pointers.size === 1) {
    // Continue panning with the remaining finger.
    const [rest] = [...pointers.values()];
    panStart = { x: rest.x, y: rest.y, camX: cam.x, camY: cam.y };
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointermove', (e) => {
  if (!connectFrom) return;
  const p = localPoint(e);
  const w = screenToWorld(p.x, p.y);
  overlay.connectFrom = { id: connectFrom, x: w.x, y: w.y };
  draw();
});
canvas.addEventListener('pointercancel', endPointer);

/** Click/tap selects; a second tap on the same node within 350 ms edits it. */
function handleTap(sx: number, sy: number): void {
  const w = screenToWorld(sx, sy);
  const hit = hitTest(layout, w.x, w.y);
  if (connectFrom) {
    if (hit && hit.node.id !== connectFrom) {
      checkpoint();
      if (!addConnection(map, connectFrom, hit.node.id)) undoStack.pop();
      selectedId = connectFrom;
    }
    endConnect();
    refresh();
    return;
  }
  if (hit) {
    const pad = 4;
    const icon = iconRects(hit).find(
      (r) => w.x >= r.x - pad && w.x <= r.x + r.s + pad && w.y >= r.y - pad && w.y <= r.y + r.s + pad,
    );
    if (icon) {
      selectedId = hit.node.id;
      if (icon.kind === 'task') command('task');
      else if (icon.kind === 'note') openDetails('note');
      else if (icon.kind === 'link' && hit.node.link) window.open(hit.node.link, '_blank', 'noopener');
      draw();
      updateToolbar();
      return;
    }
  }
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
  set('task', !!sel);
  toolbar.querySelector('[data-cmd=focus]')?.classList.toggle('on', !!focusRootId);
  toolbar.querySelector('[data-cmd=outline]')?.classList.toggle('on', outlineOpen());
  if (outlineOpen()) markOutlineSelection();
  renderDetails();
}

// ---------- Start ----------

window.addEventListener('resize', resize);
// Expose for automated tests and debugging in the browser console.
(window as unknown as { mindmap: unknown }).mindmap = {
  get map() { return map; },
  get layout() { return layout; },
  get selectedId() { return selectedId; },
  get mapId() { return mapId; },
  cam,
};
// ---------- Maps panel: switch, create, delete, export, import ----------

const panel = document.getElementById('maps-panel')!;
const mapList = document.getElementById('map-list')!;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const notice = document.getElementById('notice')!;

function alertBar(text: string): void {
  notice.textContent = text;
  notice.style.display = 'block';
  window.setTimeout(() => (notice.style.display = 'none'), 4000);
}

/** Replaces the open map. Saves the current one first. */
function showMap(id: string, m: MindMap): void {
  if (editingId) stopEditing();
  if (saveTimer !== undefined) saveNow();
  mapId = id;
  map = m;
  focusRootId = null;
  selectedId = map.root.id;
  undoStack.length = 0;
  redoStack.length = 0;
  refresh();
  fitToScreen();
}

function newMap(): void {
  showMap(newMapId(), createMap());
  closePanel();
  startEditing(map.root.id);
}

function renderPanel(): void {
  mapList.textContent = '';
  for (const info of listMaps()) {
    const row = document.createElement('div');
    row.className = 'map-row' + (info.id === mapId ? ' current' : '');
    const open = document.createElement('button');
    open.className = 'map-open';
    open.innerHTML = '<span class="map-title"></span><span class="map-date"></span>';
    open.querySelector('.map-title')!.textContent = info.title;
    open.querySelector('.map-date')!.textContent = new Date(info.updated).toLocaleString();
    open.addEventListener('click', () => {
      const m = loadMap(info.id);
      if (m) showMap(info.id, m);
      closePanel();
    });
    const del = document.createElement('button');
    del.className = 'map-delete';
    del.textContent = 'Delete';
    del.title = 'Delete this map';
    del.addEventListener('click', () => {
      if (!confirm(`Delete "${info.title}"? This can't be undone.`)) return;
      deleteMap(info.id);
      if (info.id === mapId) {
        const next = listMaps()[0];
        const m = next && loadMap(next.id);
        if (next && m) showMap(next.id, m);
        else showMap(newMapId(), createMap());
      }
      renderPanel();
    });
    row.append(open, del);
    mapList.append(row);
  }
}

function openPanel(): void {
  if (editingId) stopEditing();
  if (saveTimer !== undefined) saveNow();
  renderPanel();
  renderMapSettings();
  renderSync();
  panel.classList.add('open');
}

function closePanel(): void {
  panel.classList.remove('open');
}

function fileName(): string {
  const base = (map.root.text.trim() || 'Untitled').replace(/[\\/:*?"<>|\n\r]+/g, ' ').slice(0, 80);
  return base + FILE_EXTENSION;
}

type ExportFormat = 'mindmap' | 'png' | 'pdf' | 'md' | 'opml';

async function exportMap(format: ExportFormat = 'mindmap'): Promise<void> {
  if (editingId) stopEditing();
  const base = fileName().slice(0, -FILE_EXTENSION.length);
  let blob: Blob;
  let name: string;
  try {
    switch (format) {
      case 'png': blob = await toPNG(map); name = `${base}.png`; break;
      case 'pdf': blob = await toPDF(map); name = `${base}.pdf`; break;
      case 'md': blob = new Blob([toMarkdown(map)], { type: 'text/markdown' }); name = `${base}.md`; break;
      case 'opml': blob = new Blob([toOPML(map)], { type: 'text/x-opml' }); name = `${base}.opml`; break;
      default: blob = new Blob([toFileText(map)], { type: 'application/json' }); name = fileName();
    }
  } catch (err) {
    alertBar((err as Error).message);
    return;
  }
  await saveFile(blob, name);
}

async function saveFile(blob: Blob, name: string): Promise<void> {
  // On iPhone/iPad the share sheet is the way to "Save to Files", AirDrop, etc.
  const file = new File([blob], name, { type: blob.type });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const m = importForeign(file.name, text) ?? fromFileText(text);
    showMap(newMapId(), m); // imports become a new map, never overwrite
    closePanel();
    alertBar(`Opened "${m.root.text || 'Untitled'}".`);
  } catch (err) {
    alertBar((err as Error).message);
  }
});

document.getElementById('maps-button')!.addEventListener('click', () =>
  panel.classList.contains('open') ? closePanel() : openPanel(),
);
document.getElementById('panel-close')!.addEventListener('click', closePanel);
document.getElementById('new-map')!.addEventListener('click', newMap);
document.getElementById('export-row')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b?.dataset.format) void exportMap(b.dataset.format as ExportFormat);
});
document.getElementById('import-map')!.addEventListener('click', () => fileInput.click());

// Ctrl/⌘+S exports, Ctrl/⌘+O imports, Ctrl/⌘+N would open a browser window so we leave it.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || editingId) return;
  const k = e.key.toLowerCase();
  if (k === 'f' && !e.shiftKey) {
    e.preventDefault();
    openSearch();
  } else if (k === 's') {
    e.preventDefault();
    void exportMap();
  } else if (k === 'o') {
    e.preventDefault();
    fileInput.click();
  }
});

// ---------- Cut, copy and paste ----------
// Copies a branch as an indented text outline, so it also pastes nicely into
// notes or email. Pasting indented text (from anywhere) creates a branch.

let lastCopy: { text: string; node: MapNode } | null = null;

function copySelection(e: ClipboardEvent): boolean {
  const found = selectedId ? find(map, selectedId) : null;
  if (!found || !e.clipboardData) return false;
  const text = toOutline(found.node);
  lastCopy = { text, node: clone({ root: found.node }).root };
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
  return true;
}

function isTyping(): boolean {
  const el = document.activeElement;
  return (
    !!editingId ||
    (el instanceof HTMLInputElement && el.type !== 'file') ||
    el instanceof HTMLTextAreaElement
  );
}

document.addEventListener('copy', (e) => {
  if (!isTyping()) copySelection(e);
});

document.addEventListener('cut', (e) => {
  if (isTyping() || !selectedId || selectedId === map.root.id) return;
  if (copySelection(e)) command('delete');
});

document.addEventListener('paste', (e) => {
  if (isTyping()) return;
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!text.trim()) return;
  e.preventDefault();
  const nodes =
    lastCopy && text === lastCopy.text ? [cloneWithNewIds(lastCopy.node)] : fromOutline(text);
  if (!nodes.length) return;
  checkpoint();
  insertChildren(map, selectedId ?? map.root.id, nodes);
  selectedId = nodes[0].id;
  refresh();
  const ln = layout.byId.get(nodes[0].id);
  if (ln) ensureVisible(ln);
  draw();
});

// ---------- Search (Ctrl/⌘+F) ----------

const searchBox = document.getElementById('search')!;
const searchInput = document.getElementById('search-input') as HTMLInputElement;
const searchCount = document.getElementById('search-count')!;
let matchIds: string[] = [];
let matchIndex = -1;

function allNodes(): MapNode[] {
  const out: MapNode[] = [];
  const walk = (n: MapNode) => {
    out.push(n);
    n.children.forEach(walk);
  };
  walk(map.root);
  return out;
}

function runSearch(): void {
  const q = searchInput.value.trim().toLowerCase();
  matchIds = q ? allNodes().filter((n) => n.text.toLowerCase().includes(q)).map((n) => n.id) : [];
  matchIndex = matchIds.length ? 0 : -1;
  overlay.matches = new Set(matchIds);
  showMatch();
}

function showMatch(): void {
  searchCount.textContent = searchInput.value.trim()
    ? matchIds.length ? `${matchIndex + 1} of ${matchIds.length}` : 'No matches'
    : '';
  const id = matchIds[matchIndex];
  overlay.currentMatch = id ?? null;
  if (id) {
    // Unfold any folded branches so the match can be seen.
    let unfolded = false;
    for (const a of ancestors(map, id)) {
      if (a.collapsed) {
        a.collapsed = false;
        unfolded = true;
      }
    }
    selectedId = id;
    if (unfolded) refresh();
    const ln = layout.byId.get(id);
    if (ln) ensureVisible(ln);
  }
  draw();
}

function openSearch(): void {
  if (editingId) stopEditing();
  searchBox.classList.add('open');
  searchInput.focus();
  searchInput.select();
  runSearch();
}

function closeSearch(): void {
  searchBox.classList.remove('open');
  overlay.matches = undefined;
  overlay.currentMatch = null;
  searchInput.blur();
  draw();
  updateToolbar();
}

searchInput.addEventListener('input', runSearch);
searchInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    closeSearch();
  } else if (e.key === 'Enter' && matchIds.length) {
    e.preventDefault();
    matchIndex = (matchIndex + (e.shiftKey ? -1 : 1) + matchIds.length) % matchIds.length;
    showMatch();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchInput.select();
  }
});
document.getElementById('search-close')!.addEventListener('click', closeSearch);
document.getElementById('search-button')!.addEventListener('click', () =>
  searchBox.classList.contains('open') ? closeSearch() : openSearch(),
);

// ---------- Details panel: note, task, link, image, connections ----------

const details = document.getElementById('details')!;
const dTitle = document.getElementById('d-title')!;
const dNote = document.getElementById('d-note') as HTMLTextAreaElement;
const dLink = document.getElementById('d-link') as HTMLInputElement;
const dLinkOpen = document.getElementById('d-link-open') as HTMLAnchorElement;
const dTask = document.getElementById('d-task')!;
const dImage = document.getElementById('d-image')!;
const dImageInput = document.getElementById('d-image-input') as HTMLInputElement;
const dConns = document.getElementById('d-conns')!;
let detailsFor: string | null = null;
let noteCheckpointed = false;

function selectedNode(): MapNode | null {
  return selectedId ? find(map, selectedId)?.node ?? null : null;
}

function openDetails(focus?: 'note'): void {
  details.classList.add('open');
  detailsFor = null; // force a rebuild
  renderDetails();
  if (focus === 'note') dNote.focus();
}

function toggleDetails(): void {
  if (details.classList.contains('open')) details.classList.remove('open');
  else openDetails();
}

function renderDetails(): void {
  if (!details.classList.contains('open')) return;
  const node = selectedNode();
  details.classList.toggle('empty', !node);
  if (!node) return;
  const same = detailsFor === node.id;
  detailsFor = node.id;
  dTitle.textContent = node.text.trim() || 'Untitled';
  // Don't overwrite fields the user is typing in.
  if (!same || document.activeElement !== dNote) dNote.value = node.note ?? '';
  if (!same || document.activeElement !== dLink) dLink.value = node.link ?? '';
  dLinkOpen.style.display = node.link ? '' : 'none';
  if (node.link) dLinkOpen.href = node.link;
  for (const b of dTask.querySelectorAll<HTMLButtonElement>('button')) {
    b.classList.toggle('on', (b.dataset.task || '') === (node.task ?? ''));
  }
  dImage.textContent = '';
  if (node.image) {
    const img = document.createElement('img');
    img.src = node.image.src;
    img.alt = '';
    const rm = document.createElement('button');
    rm.textContent = 'Remove image';
    rm.addEventListener('click', () => {
      checkpoint();
      delete node.image;
      refresh();
    });
    dImage.append(img, rm);
  } else {
    const add = document.createElement('button');
    add.textContent = 'Add image…';
    add.addEventListener('click', () => dImageInput.click());
    dImage.append(add);
  }
  renderStyleControls(node);
  dConns.textContent = '';
  for (const c of map.connections ?? []) {
    if (c.from !== node.id && c.to !== node.id) continue;
    const other = find(map, c.from === node.id ? c.to : c.from)?.node;
    const row = document.createElement('div');
    row.className = 'd-conn';
    const label = document.createElement('span');
    label.textContent = `${c.from === node.id ? '→' : '←'} ${other?.text.trim() || 'Untitled'}`;
    const rm = document.createElement('button');
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => {
      checkpoint();
      removeConnection(map, c.id);
      refresh();
    });
    row.append(label, rm);
    dConns.append(row);
  }
}

dNote.addEventListener('focus', () => (noteCheckpointed = false));
dNote.addEventListener('input', () => {
  const node = selectedNode();
  if (!node) return;
  if (!noteCheckpointed) {
    checkpoint();
    noteCheckpointed = true;
  }
  if (dNote.value.trim()) node.note = dNote.value;
  else delete node.note;
  refresh();
});
dNote.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') dNote.blur();
});

function commitLink(): void {
  const node = selectedNode();
  if (!node) return;
  const raw = dLink.value.trim();
  const link = raw ? normalizeLink(raw) : null;
  if (raw && !link) {
    alertBar('That link doesn\'t look like a web address.');
    return;
  }
  if ((link ?? undefined) === node.link) return;
  checkpoint();
  if (link) node.link = link;
  else delete node.link;
  dLink.value = link ?? '';
  refresh();
}
dLink.addEventListener('change', commitLink);
dLink.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    commitLink();
    dLink.blur();
  } else if (e.key === 'Escape') dLink.blur();
});

dTask.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  const node = selectedNode();
  if (!b || !node) return;
  const t = b.dataset.task as 'open' | 'done' | '';
  if ((node.task ?? '') === t) return;
  checkpoint();
  if (t) node.task = t;
  else delete node.task;
  refresh();
});

/** Shrinks a picked photo so maps stay small enough to save on the device. */
async function loadImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const MAX = 800;
    const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const png = file.type === 'image/png' || file.type === 'image/gif';
    return { src: png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

dImageInput.addEventListener('change', async () => {
  const file = dImageInput.files?.[0];
  dImageInput.value = '';
  const node = selectedNode();
  if (!file || !node) return;
  try {
    const image = await loadImage(file);
    checkpoint();
    node.image = image;
    refresh();
  } catch {
    alertBar('Could not read that image.');
  }
});

// Connect mode: the next node clicked becomes the other end of the line.
let connectFrom: string | null = null;
let reopenDetails = false;
const connectHint = document.getElementById('connect-hint')!;

function startConnect(): void {
  if (!selectedId) return;
  connectFrom = selectedId;
  connectHint.style.display = 'block';
  canvas.style.cursor = 'crosshair';
  // Get the panel out of the way while picking; it comes back afterwards.
  reopenDetails = details.classList.contains('open');
  details.classList.remove('open');
}

function endConnect(): void {
  connectFrom = null;
  overlay.connectFrom = null;
  connectHint.style.display = 'none';
  canvas.style.cursor = '';
  draw();
  if (reopenDetails) openDetails();
  reopenDetails = false;
}

document.getElementById('d-connect')!.addEventListener('click', startConnect);
document.getElementById('connect-cancel')!.addEventListener('click', endConnect);
document.getElementById('d-close')!.addEventListener('click', () => details.classList.remove('open'));
setImageLoadHandler(() => draw());

// ---------- Node style (in the details panel) ----------

const dColors = document.getElementById('d-colors')!;
const dColorPick = document.getElementById('d-color-pick') as HTMLInputElement;
const dShape = document.getElementById('d-shape')!;
const dText = document.getElementById('d-text')!;
const dSize = document.getElementById('d-size')!;

function setLook(change: (look: NodeLook) => void): void {
  const node = selectedNode();
  if (!node) return;
  checkpoint();
  const look: NodeLook = { ...(node.style ?? {}) };
  change(look);
  for (const k of Object.keys(look) as (keyof NodeLook)[]) {
    if (look[k] === undefined || look[k] === false) delete look[k];
  }
  if (Object.keys(look).length) node.style = look;
  else delete node.style;
  refresh();
}

function buildSwatches(): void {
  dColors.querySelectorAll('.swatch').forEach((el) => el.remove());
  const auto = document.createElement('button');
  auto.className = 'swatch auto';
  auto.title = 'Automatic';
  auto.dataset.color = '';
  dColors.insertBefore(auto, dColorPick);
  for (const c of themeFor(map.theme).palette) {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = c;
    b.dataset.color = c;
    b.title = c;
    dColors.insertBefore(b, dColorPick);
  }
}

dColors.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('.swatch');
  if (!b) return;
  setLook((l) => (l.color = b.dataset.color || undefined));
});
dColorPick.addEventListener('change', () => setLook((l) => (l.color = dColorPick.value)));
dShape.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b) setLook((l) => (l.shape = (b.dataset.shape || undefined) as Shape | undefined));
});
dText.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b?.dataset.t === 'bold') setLook((l) => (l.bold = !l.bold));
  if (b?.dataset.t === 'italic') setLook((l) => (l.italic = !l.italic));
});
dSize.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (b) setLook((l) => (l.size = (b.dataset.size === 'm' ? undefined : b.dataset.size) as TextSize | undefined));
});

function renderStyleControls(node: MapNode): void {
  buildSwatches();
  const look = node.style ?? {};
  dColors.querySelectorAll<HTMLElement>('.swatch').forEach((b) =>
    b.classList.toggle('on', (b.dataset.color ?? '') === (look.color ?? '')),
  );
  if (look.color) dColorPick.value = look.color;
  dShape.querySelectorAll<HTMLElement>('button').forEach((b) =>
    b.classList.toggle('on', (b.dataset.shape ?? '') === (look.shape ?? '')),
  );
  dText.querySelector('[data-t=bold]')!.classList.toggle('on', !!look.bold);
  dText.querySelector('[data-t=italic]')!.classList.toggle('on', !!look.italic);
  dSize.querySelectorAll<HTMLElement>('button').forEach((b) =>
    b.classList.toggle('on', b.dataset.size === (look.size ?? 'm')),
  );
}

// ---------- Map theme and layout (in the maps panel) ----------

const mTheme = document.getElementById('m-theme')!;
const mLayout = document.getElementById('m-layout')!;
for (const t of Object.values(THEMES)) {
  const b = document.createElement('button');
  b.dataset.theme = t.name;
  b.innerHTML = `<span class="tchip" style="background:${t.background}"><i style="background:${t.palette[0]}"></i><i style="background:${t.palette[1]}"></i><i style="background:${t.palette[2]}"></i></span>`;
  b.append(t.label);
  mTheme.append(b);
}
function renderMapSettings(): void {
  mTheme.querySelectorAll<HTMLElement>('button').forEach((b) =>
    b.classList.toggle('on', b.dataset.theme === (map.theme ?? 'classic')),
  );
  mLayout.querySelectorAll<HTMLElement>('button').forEach((b) =>
    b.classList.toggle('on', b.dataset.layout === (map.layout ?? 'both')),
  );
}
mTheme.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  checkpoint();
  map.theme = b.dataset.theme === 'classic' ? undefined : (b.dataset.theme as ThemeName);
  if (!map.theme) delete map.theme;
  refresh();
  renderMapSettings();
});
mLayout.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  checkpoint();
  map.layout = b.dataset.layout === 'both' ? undefined : (b.dataset.layout as LayoutMode);
  if (!map.layout) delete map.layout;
  refresh();
  fitToScreen();
  renderMapSettings();
});

// ---------- Focus mode ----------

let focusRootId: string | null = null;

/** The focused branch plus the path back to the root stay fully visible. */
function focusSet(id: string): Set<string> {
  const ids = subtreeIds(id);
  for (const a of ancestors(map, id)) ids.add(a.id);
  return ids;
}

function toggleFocus(): void {
  if (focusRootId) {
    focusRootId = null;
    draw();
    updateToolbar();
    return;
  }
  if (!selectedId || selectedId === map.root.id) {
    alertBar('Select a branch to focus on.');
    return;
  }
  focusRootId = selectedId;
  // Zoom to the focused branch.
  const ids = subtreeIds(selectedId);
  const nodes = layout.nodes.filter((n) => ids.has(n.node.id));
  const { w, h } = viewSize();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ln of nodes) {
    minX = Math.min(minX, ln.x - ln.w / 2);
    maxX = Math.max(maxX, ln.x + ln.w / 2);
    minY = Math.min(minY, ln.y - ln.h / 2);
    maxY = Math.max(maxY, ln.y + ln.h / 2);
  }
  cam.scale = clampScale(Math.min(1.4, (w - 160) / (maxX - minX), (h - 200) / (maxY - minY)));
  cam.x = (minX + maxX) / 2;
  cam.y = (minY + maxY) / 2;
  draw();
  updateToolbar();
}

// ---------- Outline view ----------
// The same map as an indented list. Enter adds a row, Tab / Shift+Tab indent
// and outdent, Backspace on an empty row deletes it, arrows move between rows.

const outlinePanel = document.getElementById('outline')!;
const outlineList = document.getElementById('outline-list')!;
let outlineCheckpointed = false;

function outlineOpen(): boolean {
  return outlinePanel.classList.contains('open');
}

function toggleOutline(): void {
  if (outlineOpen()) {
    outlinePanel.classList.remove('open');
    document.body.classList.remove('outline-open');
  } else {
    if (editingId) stopEditing();
    outlinePanel.classList.add('open');
    document.body.classList.add('outline-open');
    renderOutline();
    focusOutlineRow(selectedId ?? map.root.id);
  }
  updateToolbar();
}

function outlineRows(): HTMLInputElement[] {
  return Array.from(outlineList.querySelectorAll<HTMLInputElement>('input.o-text'));
}

function focusOutlineRow(id: string, caret: 'end' | 'all' = 'end'): void {
  const input = outlineList.querySelector<HTMLInputElement>(`input[data-id="${id}"]`);
  if (!input) return;
  input.focus();
  if (caret === 'all') input.select();
  else input.setSelectionRange(input.value.length, input.value.length);
}

function markOutlineSelection(): void {
  outlineList.querySelectorAll('.o-row').forEach((r) =>
    r.classList.toggle('sel', (r as HTMLElement).dataset.id === selectedId),
  );
}

function renderOutline(): void {
  outlineList.textContent = '';
  const walk = (n: MapNode, depth: number) => {
    const row = document.createElement('div');
    row.className = 'o-row' + (depth === 0 ? ' o-root' : '');
    row.dataset.id = n.id;
    row.style.paddingLeft = `${8 + depth * 20}px`;
    const fold = document.createElement('button');
    fold.className = 'o-fold';
    fold.tabIndex = -1;
    if (n.children.length) {
      fold.textContent = n.collapsed ? '▸' : '▾';
      fold.addEventListener('click', () => {
        checkpoint();
        n.collapsed = !n.collapsed;
        refresh();
        renderOutline();
      });
    } else fold.textContent = '•';
    const input = document.createElement('input');
    input.className = 'o-text';
    input.value = n.text;
    input.dataset.id = n.id;
    input.placeholder = depth === 0 ? 'Central idea' : '';
    if (n.task === 'done') input.classList.add('done');
    row.append(fold, input);
    if (n.task) {
      const box = document.createElement('span');
      box.className = 'o-task';
      box.textContent = n.task === 'done' ? '☑' : '☐';
      row.insertBefore(box, input);
    }
    outlineList.append(row);
    if (!n.collapsed) n.children.forEach((c) => walk(c, depth + 1));
  };
  walk(map.root, 0);
  markOutlineSelection();
}

outlineList.addEventListener('focusin', (e) => {
  const input = e.target as HTMLInputElement;
  if (!input.dataset.id) return;
  outlineCheckpointed = false;
  selectedId = input.dataset.id;
  const ln = layout.byId.get(selectedId);
  if (ln) ensureVisible(ln);
  draw();
  updateToolbar();
});

outlineList.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  const found = input.dataset.id ? find(map, input.dataset.id) : null;
  if (!found) return;
  if (!outlineCheckpointed) {
    checkpoint();
    outlineCheckpointed = true;
  }
  found.node.text = input.value;
  scheduleSave();
  layout = computeLayout(map, ctx);
  draw();
});

outlineList.addEventListener('keydown', (e) => {
  const input = e.target as HTMLInputElement;
  const id = input.dataset.id;
  if (!id) return;
  e.stopPropagation();
  const mod = e.ctrlKey || e.metaKey;
  const found = find(map, id);
  if (!found) return;
  const rows = outlineRows();
  const idx = rows.indexOf(input);
  const structural = (fn: () => string | null | undefined, caret: 'end' | 'all' = 'end') => {
    e.preventDefault();
    checkpoint();
    const focusId = fn();
    if (!focusId) {
      undoStack.pop();
      return;
    }
    selectedId = focusId;
    refresh();
    renderOutline();
    focusOutlineRow(focusId, caret);
  };
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    input.blur();
    command(e.shiftKey ? 'redo' : 'undo');
    renderOutline();
    if (selectedId) focusOutlineRow(selectedId);
  } else if (e.key === 'Enter') {
    structural(() => (found.parent ? addSibling(map, id) : addChild(map, id))?.id);
  } else if (e.key === 'Tab' && !e.shiftKey) {
    // Indent: become the last child of the row above (the previous sibling).
    structural(() => {
      if (!found.parent) return null;
      const sibs = found.parent.children;
      const prev = sibs[sibs.indexOf(found.node) - 1];
      return prev && moveNode(map, id, prev.id, 'child') ? id : null;
    });
  } else if (e.key === 'Tab' && e.shiftKey) {
    // Outdent: move after the parent.
    structural(() =>
      found.parent && found.parent !== map.root && moveNode(map, id, found.parent.id, 'after') ? id : null,
    );
  } else if (e.key === 'Backspace' && input.value === '' && found.parent) {
    const prevId = rows[idx - 1]?.dataset.id ?? found.parent.id;
    structural(() => {
      remove(map, id);
      return prevId;
    });
  } else if (e.key === 'ArrowUp' && idx > 0) {
    e.preventDefault();
    rows[idx - 1].focus();
  } else if (e.key === 'ArrowDown' && idx < rows.length - 1) {
    e.preventDefault();
    rows[idx + 1].focus();
  } else if (e.key === 'Escape') {
    input.blur();
  }
});

document.getElementById('outline-close')!.addEventListener('click', toggleOutline);

// ---------- Sync with a private GitHub repository ----------

const syncStatus = document.getElementById('sync-status')!;
const syncForm = document.getElementById('sync-form')!;
const syncOn = document.getElementById('sync-on')!;
const syncRepo = document.getElementById('sync-repo') as HTMLInputElement;
const syncToken = document.getElementById('sync-token') as HTMLInputElement;
let syncTimer: number | undefined;
let lastSync = 0;

function setSyncStatus(text: string): void {
  syncStatus.textContent = text;
}

function renderSync(): void {
  const s = getSettings();
  syncOn.style.display = s ? '' : 'none';
  syncForm.style.display = s ? 'none' : '';
  document.getElementById('sync-setup')!.style.display = 'none';
  if (s) {
    document.getElementById('sync-repo-label')!.textContent = s.repo;
    if (!syncStatus.textContent) {
      setSyncStatus(lastSync ? `Last synced ${new Date(lastSync).toLocaleTimeString()}` : 'Not synced yet');
    }
  } else {
    syncForm.style.display = 'none';
    document.getElementById('sync-setup')!.style.display = '';
  }
}

/** Syncs a few seconds after the last change, so typing doesn't trigger many uploads. */
function scheduleSync(): void {
  if (!getSettings()) return;
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void runSync(), 8000);
}

async function runSync(manual = false): Promise<void> {
  if (!getSettings()) return;
  if (!navigator.onLine) {
    if (manual) setSyncStatus('Offline. Will sync when you are back online.');
    return;
  }
  window.clearTimeout(syncTimer);
  if (saveTimer !== undefined) saveNow();
  setSyncStatus('Syncing…');
  try {
    const r = await syncNow();
    lastSync = Date.now();
    const parts = [];
    if (r.uploaded) parts.push(`${r.uploaded} sent`);
    if (r.downloaded) parts.push(`${r.downloaded} received`);
    if (r.deleted) parts.push(`${r.deleted} deleted`);
    setSyncStatus(`Synced ${new Date(lastSync).toLocaleTimeString()}${parts.length ? ` (${parts.join(', ')})` : ''}`);
    if (r.conflicts) alertBar('A map was changed on two devices. The older version was kept as a copy.');
    reloadAfterSync();
  } catch (err) {
    setSyncStatus(`Sync failed: ${(err as Error).message}`);
    if (manual) alertBar((err as Error).message);
  }
}

/** If sync changed or removed the open map, show the new version. */
function reloadAfterSync(): void {
  if (editingId || outlinePanel.contains(document.activeElement)) return;
  const fresh = loadMap(mapId);
  if (!fresh) {
    const next = listMaps()[0];
    const m = next && loadMap(next.id);
    if (next && m) showMap(next.id, m);
    else showMap(newMapId(), createMap());
  } else if (JSON.stringify(fresh) !== JSON.stringify(map)) {
    const sel = selectedId;
    map = fresh;
    undoStack.length = 0;
    redoStack.length = 0;
    selectedId = sel && find(map, sel) ? sel : map.root.id;
    layout = computeLayout(map, ctx);
    draw();
    updateToolbar();
  }
  if (panel.classList.contains('open')) renderPanel();
}

document.getElementById('sync-setup')!.addEventListener('click', () => {
  syncForm.style.display = '';
  document.getElementById('sync-setup')!.style.display = 'none';
  syncRepo.focus();
});
document.getElementById('sync-save')!.addEventListener('click', async () => {
  const settings = { repo: syncRepo.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), token: syncToken.value.trim() };
  setSyncStatus('Checking…');
  try {
    await testSettings(settings);
  } catch (err) {
    setSyncStatus((err as Error).message);
    return;
  }
  setSettings(settings);
  syncToken.value = '';
  renderSync();
  await runSync(true);
});
document.getElementById('sync-now')!.addEventListener('click', () => void runSync(true));
document.getElementById('sync-off')!.addEventListener('click', () => {
  if (!confirm('Turn off sync on this device? Your maps stay here and on GitHub.')) return;
  setSettings(null);
  setSyncStatus('');
  renderSync();
});
for (const el of [syncRepo, syncToken]) el.addEventListener('keydown', (e) => e.stopPropagation());

// Sync when the app opens, comes back to the foreground, or reconnects.
window.addEventListener('online', () => void runSync());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastSync > 30000) void runSync();
});

// ---------- Start: reopen the last map, or start a fresh one ----------

requestPersistence();

// Offline support (only in the built app, so it never caches the dev server).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}

// When the on-screen keyboard opens (iPhone/iPad), keep the node being
// edited in the part of the screen that's still visible.
window.visualViewport?.addEventListener('resize', () => {
  const vv = window.visualViewport!;
  if (!editingId) return;
  const ln = layout.byId.get(editingId);
  if (!ln) return;
  const { h } = viewSize();
  const targetY = vv.offsetTop + vv.height / 2;
  cam.y = ln.y - (targetY - h / 2) / cam.scale;
  draw();
});
{
  const last = lastMapId() ?? listMaps()[0]?.id;
  const saved = last ? loadMap(last) : null;
  if (last && saved) {
    mapId = last;
    map = saved;
    selectedId = map.root.id;
  }
}
layout = computeLayout(map, ctx);
resize();
updateToolbar();
if (layout.nodes.length > 1) fitToScreen();
void runSync();
