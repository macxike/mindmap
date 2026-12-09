// Saves maps in the browser's localStorage, so they survive reloads and work
// offline. Each map is stored under its own key; a small index lists them.

import { normalizeLink, pruneConnections, type Connection, type MindMap } from './model';

const INDEX_KEY = 'mindmap:index';
const MAP_PREFIX = 'mindmap:map:';
const LAST_KEY = 'mindmap:last';

export interface MapInfo {
  id: string;
  title: string;
  updated: number; // ms since epoch
}

export interface StoredMap {
  id: string;
  map: MindMap;
}

function readIndex(): MapInfo[] {
  try {
    const list = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]') as MapInfo[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeIndex(list: MapInfo[]): void {
  localStorage.setItem(INDEX_KEY, JSON.stringify(list));
}

/** All saved maps, most recently changed first. */
export function listMaps(): MapInfo[] {
  return readIndex().sort((a, b) => b.updated - a.updated);
}

export function loadMap(id: string): MindMap | null {
  try {
    const raw = localStorage.getItem(MAP_PREFIX + id);
    return raw ? validate(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/**
 * Saves a map. Returns false if storage is full or unavailable.
 * `updated` is only passed by sync, to keep the other device's timestamp.
 */
export function saveMap(id: string, map: MindMap, updated?: number): boolean {
  try {
    const raw = JSON.stringify(map);
    if (updated === undefined && localStorage.getItem(MAP_PREFIX + id) === raw) {
      localStorage.setItem(LAST_KEY, id);
      return true; // nothing changed, so keep its "last changed" time
    }
    localStorage.setItem(MAP_PREFIX + id, raw);
    const list = readIndex().filter((m) => m.id !== id);
    list.push({ id, title: map.root.text.trim() || 'Untitled', updated: updated ?? Date.now() });
    writeIndex(list);
    if (updated === undefined) localStorage.setItem(LAST_KEY, id);
    return true;
  } catch {
    return false;
  }
}

const DELETED_KEY = 'mindmap:deleted';

/** Ids deleted on this device that sync still has to delete remotely. */
export function deletedIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(DELETED_KEY) || '[]') as string[];
  } catch {
    return [];
  }
}

export function clearDeleted(id: string): void {
  localStorage.setItem(DELETED_KEY, JSON.stringify(deletedIds().filter((d) => d !== id)));
}

export function deleteMap(id: string, remember = true): void {
  localStorage.removeItem(MAP_PREFIX + id);
  writeIndex(readIndex().filter((m) => m.id !== id));
  if (remember) localStorage.setItem(DELETED_KEY, JSON.stringify([...new Set([...deletedIds(), id])]));
  if (localStorage.getItem(LAST_KEY) === id) localStorage.removeItem(LAST_KEY);
}

export function lastMapId(): string | null {
  return localStorage.getItem(LAST_KEY);
}

export function newMapId(): string {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Asks the browser not to clear our storage under storage pressure. */
export function requestPersistence(): void {
  navigator.storage?.persist?.().catch(() => undefined);
}

// ---------- Files ----------

const FILE_FORMAT = 'mindmap';
const FILE_VERSION = 1;
export const FILE_EXTENSION = '.mindmap.json';

export function toFileText(map: MindMap): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, map }, null, 2);
}

/** Parses a map file. Throws an Error with a readable message if it isn't one. */
export function fromFileText(text: string): MindMap {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a mind map (it is not valid JSON).');
  }
  const wrapped = data as { format?: string; map?: unknown };
  const map = validate(wrapped && wrapped.format === FILE_FORMAT ? wrapped.map : data);
  if (!map) throw new Error('That file is not a mind map.');
  return map;
}

/** Checks the shape of untrusted map data and returns a clean copy, or null. */
function validate(data: unknown): MindMap | null {
  const seen = new Set<string>();
  const node = (n: unknown, depth: number): MindMap['root'] | null => {
    if (!n || typeof n !== 'object' || depth > 200) return null;
    const o = n as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.text !== 'string' || !Array.isArray(o.children)) {
      return null;
    }
    let id = o.id;
    while (seen.has(id)) id += '_';
    seen.add(id);
    const children = [];
    for (const c of o.children) {
      const v = node(c, depth + 1);
      if (!v) return null;
      children.push(v);
    }
    const out: MindMap['root'] = { id, text: o.text, children };
    if (o.collapsed === true) out.collapsed = true;
    if (typeof o.note === 'string' && o.note) out.note = o.note;
    if (o.task === 'open' || o.task === 'done') out.task = o.task;
    if (typeof o.link === 'string') {
      const link = normalizeLink(o.link);
      if (link) out.link = link;
    }
    const img = o.image as Record<string, unknown> | undefined;
    if (
      img && typeof img.src === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(img.src) &&
      typeof img.w === 'number' && typeof img.h === 'number' && img.w > 0 && img.h > 0
    ) {
      out.image = { src: img.src, w: img.w, h: img.h };
    }
    const st = o.style as Record<string, unknown> | undefined;
    if (st && typeof st === 'object') {
      const look: NonNullable<MindMap['root']['style']> = {};
      if (typeof st.color === 'string' && /^#[0-9a-f]{6}$/i.test(st.color)) look.color = st.color;
      if (['rounded', 'rect', 'pill', 'underline', 'none'].includes(st.shape as string)) {
        look.shape = st.shape as NonNullable<typeof look.shape>;
      }
      if (st.bold === true) look.bold = true;
      if (st.italic === true) look.italic = true;
      if (['s', 'm', 'l', 'xl'].includes(st.size as string)) look.size = st.size as NonNullable<typeof look.size>;
      if (Object.keys(look).length) out.style = look;
    }
    if (o.side === 1 || o.side === -1) out.side = o.side;
    return out;
  };
  const root = node((data as { root?: unknown } | null)?.root, 0);
  if (!root) return null;
  const map: MindMap = { root };
  const d = data as { theme?: unknown; layout?: unknown };
  if (['classic', 'dark', 'pastel', 'mono'].includes(d.theme as string)) map.theme = d.theme as MindMap['theme'];
  if (['both', 'right', 'down'].includes(d.layout as string)) map.layout = d.layout as MindMap['layout'];
  const conns = (data as { connections?: unknown }).connections;
  if (Array.isArray(conns)) {
    map.connections = conns
      .filter((c): c is Connection =>
        !!c && typeof c.id === 'string' && typeof c.from === 'string' && typeof c.to === 'string')
      .map((c) => ({ id: c.id, from: c.from, to: c.to }));
    pruneConnections(map);
  }
  return map;
}
