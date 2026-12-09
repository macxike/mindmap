// The mind map data model: a tree of nodes. Kept plain and JSON-serializable
// so it can be saved, loaded and snapshotted for undo.

export type Side = 1 | -1; // 1 = right of the root, -1 = left of the root

export interface MapNode {
  id: string;
  text: string;
  children: MapNode[];
  collapsed?: boolean;
  /** Only meaningful on direct children of the root. */
  side?: Side;
}

export interface MindMap {
  root: MapNode;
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
  return next.id;
}

export function clone(map: MindMap): MindMap {
  return JSON.parse(JSON.stringify(map)) as MindMap;
}
