// The mind map data model: a tree of nodes. Kept plain and JSON-serializable
// so it can be saved, loaded and snapshotted for undo.

export type Side = 1 | -1; // 1 = right of the root, -1 = left of the root

export interface MapNode {
  id: string;
  text: string;
  children: MapNode[];
  collapsed?: boolean;
  /** Longer free-form text shown in the details panel. */
  note?: string;
  /** Present when the node is a task. */
  task?: 'open' | 'done';
  /** A web address opened from the node's link icon. */
  link?: string;
  /** An image shown above the text, stored inline as a data URL. */
  image?: NodeImage;
  /** Visual overrides. `color` also applies to the node's whole branch. */
  style?: NodeLook;
  /** Only meaningful on direct children of the root. */
  side?: Side;
}

export type Shape = 'rounded' | 'rect' | 'pill' | 'underline' | 'none';
export type TextSize = 's' | 'm' | 'l' | 'xl';

export interface NodeLook {
  color?: string; // #rrggbb
  shape?: Shape;
  bold?: boolean;
  italic?: boolean;
  size?: TextSize;
}

export type ThemeName = 'classic' | 'dark' | 'pastel' | 'mono';
export type LayoutMode = 'both' | 'right' | 'down';

export interface NodeImage {
  src: string;
  w: number; // natural size in px
  h: number;
}

/** A free line between any two nodes, drawn on top of the tree. */
export interface Connection {
  id: string;
  from: string;
  to: string;
}

export interface MindMap {
  root: MapNode;
  connections?: Connection[];
  theme?: ThemeName;
  layout?: LayoutMode;
}

let counter = 0;
export function newId(): string {
  counter += 1;
  return `n${Date.now().toString(36)}${counter.toString(36)}`;
}

export function createNode(text = ''): MapNode {
  return { id: newId(), text, children: [] };
}

export function createMap(): MindMap {
  return { root: createNode('Central Idea') };
}

/** Finds a node and its parent by id. Parent is null for the root. */
export function find(
  map: MindMap,
  id: string,
): { node: MapNode; parent: MapNode | null } | null {
  const stack: { node: MapNode; parent: MapNode | null }[] = [{ node: map.root, parent: null }];
  while (stack.length) {
    const entry = stack.pop()!;
    if (entry.node.id === id) return entry;
    for (const c of entry.node.children) stack.push({ node: c, parent: entry.node });
  }
  return null;
}

/** Picks the root side with fewer descendants, so the map stays balanced. */
function lighterSide(root: MapNode): Side {
  const count = (n: MapNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);
  let right = 0;
  let left = 0;
  for (const c of root.children) {
    if (c.side === -1) left += count(c);
    else right += count(c);
  }
  return left < right ? -1 : 1;
}

export function addChild(map: MindMap, parentId: string, text = ''): MapNode | null {
  const found = find(map, parentId);
  if (!found) return null;
  const child = createNode(text);
  if (found.node === map.root) child.side = lighterSide(map.root);
  found.node.collapsed = false;
  found.node.children.push(child);
  return child;
}

/** Adds a sibling right after the given node. On the root it adds a child instead. */
export function addSibling(map: MindMap, id: string, text = ''): MapNode | null {
  const found = find(map, id);
  if (!found) return null;
  if (!found.parent) return addChild(map, id, text);
  const sib = createNode(text);
  if (found.parent === map.root) sib.side = found.node.side ?? 1;
  const idx = found.parent.children.indexOf(found.node);
  found.parent.children.splice(idx + 1, 0, sib);
  return sib;
}

/** Removes a node and its subtree. Returns the id that should be selected next. */
export function remove(map: MindMap, id: string): string | null {
  const found = find(map, id);
  if (!found || !found.parent) return null; // the root can't be deleted
  const siblings = found.parent.children;
  const idx = siblings.indexOf(found.node);
  siblings.splice(idx, 1);
  const next = siblings[idx] ?? siblings[idx - 1] ?? found.parent;
  pruneConnections(map);
  return next.id;
}

export function clone(map: MindMap): MindMap {
  return JSON.parse(JSON.stringify(map)) as MindMap;
}

/** True if `id` is `ancestorId` or somewhere inside its subtree. */
export function isInSubtree(map: MindMap, ancestorId: string, id: string): boolean {
  const found = find(map, ancestorId);
  if (!found) return false;
  const stack = [found.node];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.id === id) return true;
    stack.push(...n.children);
  }
  return false;
}

export type DropMode = 'child' | 'before' | 'after';

/**
 * Moves a node (with its subtree) relative to a target node. `side` picks the
 * root side when the node ends up as a direct child of the root.
 * Returns false if the move is not allowed (e.g. into its own subtree).
 */
export function moveNode(
  map: MindMap, id: string, targetId: string, mode: DropMode, side?: Side,
): boolean {
  if (id === map.root.id || isInSubtree(map, id, targetId)) return false;
  const src = find(map, id);
  const dst = find(map, targetId);
  if (!src || !src.parent || !dst) return false;
  if (mode !== 'child' && !dst.parent) mode = 'child'; // can't be a sibling of the root

  src.parent.children.splice(src.parent.children.indexOf(src.node), 1);
  let newParent: MapNode;
  if (mode === 'child') {
    newParent = dst.node;
    newParent.collapsed = false;
    newParent.children.push(src.node);
  } else {
    newParent = dst.parent!;
    const idx = newParent.children.indexOf(dst.node) + (mode === 'after' ? 1 : 0);
    newParent.children.splice(idx, 0, src.node);
  }
  if (newParent === map.root) {
    src.node.side = mode === 'child' ? (side ?? lighterSide(map.root)) : (dst.node.side ?? 1);
  } else {
    delete src.node.side;
  }
  return true;
}

/** Deep-copies a subtree, giving every node a fresh id. */
export function cloneWithNewIds(node: MapNode): MapNode {
  const out: MapNode = { id: newId(), text: node.text, children: node.children.map(cloneWithNewIds) };
  if (node.collapsed) out.collapsed = true;
  if (node.note) out.note = node.note;
  if (node.task) out.task = node.task;
  if (node.link) out.link = node.link;
  if (node.image) out.image = { ...node.image };
  if (node.style) out.style = { ...node.style };
  return out;
}

/** Turns a subtree into an indented plain-text outline (tabs per level). */
export function toOutline(node: MapNode, depth = 0): string {
  const lines = [`${'\t'.repeat(depth)}${node.text.replace(/\n/g, ' ')}`];
  for (const c of node.children) lines.push(toOutline(c, depth + 1));
  return lines.join('\n');
}

/**
 * Parses indented text (tabs, spaces, or "- " / "* " bullets) into nodes.
 * Lines with less indentation than the first become siblings at the top level.
 */
export function fromOutline(text: string): MapNode[] {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const m = /^([ \t]*)(?:[-*+•]\s+|\d+[.)]\s+)?(.*)$/.exec(l)!;
      const indent = m[1].replace(/\t/g, '    ').length;
      return { indent, text: m[2].trim() };
    });
  const roots: MapNode[] = [];
  const stack: { indent: number; node: MapNode }[] = [];
  for (const r of rows) {
    const node = createNode(r.text);
    while (stack.length && stack[stack.length - 1].indent >= r.indent) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ indent: r.indent, node });
  }
  return roots;
}

/** Inserts nodes as children of a parent (assigning root sides if needed). */
export function insertChildren(map: MindMap, parentId: string, nodes: MapNode[]): void {
  const found = find(map, parentId);
  if (!found) return;
  found.node.collapsed = false;
  for (const n of nodes) {
    if (found.node === map.root) n.side = lighterSide(map.root);
    found.node.children.push(n);
  }
}

/** Ids of all ancestors of a node (closest first). */
export function ancestors(map: MindMap, id: string): MapNode[] {
  const path: MapNode[] = [];
  const walk = (n: MapNode): boolean => {
    if (n.id === id) return true;
    for (const c of n.children) {
      if (walk(c)) {
        path.push(n);
        return true;
      }
    }
    return false;
  };
  walk(map.root);
  return path;
}

/** Removes connections whose ends no longer exist. */
export function pruneConnections(map: MindMap): void {
  if (!map.connections?.length) return;
  const ids = new Set<string>();
  const walk = (n: MapNode) => {
    ids.add(n.id);
    n.children.forEach(walk);
  };
  walk(map.root);
  map.connections = map.connections.filter((c) => ids.has(c.from) && ids.has(c.to));
}

export function addConnection(map: MindMap, from: string, to: string): boolean {
  if (from === to) return false;
  map.connections ??= [];
  const exists = map.connections.some(
    (c) => (c.from === from && c.to === to) || (c.from === to && c.to === from),
  );
  if (exists) return false;
  map.connections.push({ id: newId(), from, to });
  return true;
}

export function removeConnection(map: MindMap, id: string): void {
  map.connections = (map.connections ?? []).filter((c) => c.id !== id);
}

/** Counts tasks below a node (not counting the node itself). */
export function taskProgress(node: MapNode): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const walk = (n: MapNode) => {
    for (const c of n.children) {
      if (c.task) {
        total += 1;
        if (c.task === 'done') done += 1;
      }
      walk(c);
    }
  };
  walk(node);
  return { done, total };
}

/** Only http(s) and mailto links are allowed; bare domains get https://. */
export function normalizeLink(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}
