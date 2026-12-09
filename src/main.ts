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

import './style.css';
import {
  addChild, addSibling, ancestors, clone, cloneWithNewIds, createMap, find, fromOutline,
  insertChildren, moveNode, remove, toOutline, type DropMode, type MapNode, type MindMap, type Side,
} from './model';
import { computeLayout, fontFor, LINE_HEIGHT, type Layout, type LaidOutNode } from './layout';
import { drawMap, hitTest, type Camera, type Overlay } from './render';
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
  if (isTyping()) return;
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
  const rel = (wy - (hit.y - hit.h / 2)) / hit.h; // 0 = top edge, 1 = bottom edge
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
  panel.classList.add('open');
}

function closePanel(): void {
  panel.classList.remove('open');
}

function fileName(): string {
  const base = (map.root.text.trim() || 'Untitled').replace(/[\\/:*?"<>|\n\r]+/g, ' ').slice(0, 80);
  return base + FILE_EXTENSION;
}

async function exportMap(): Promise<void> {
  if (editingId) stopEditing();
  const name = fileName();
  const blob = new Blob([toFileText(map)], { type: 'application/json' });
  // On iPhone/iPad the share sheet is the way to "Save to Files", AirDrop, etc.
  const file = new File([blob], name, { type: 'application/json' });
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
    const m = fromFileText(await file.text());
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
document.getElementById('export-map')!.addEventListener('click', () => void exportMap());
document.getElementById('import-map')!.addEventListener('click', () => fileInput.click());

// Ctrl/⌘+S exports, Ctrl/⌘+O imports, Ctrl/⌘+N would open a browser window so we leave it.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || editingId) return;
  const k = e.key.toLowerCase();
  if (k === 'f') {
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
  return !!editingId || (el instanceof HTMLInputElement && el.type !== 'file');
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
