// Automatic layout: the root sits at (0, 0). Its children fan out to the
// right or left (by their `side`), and every subtree is stacked vertically
// and centered on its parent, like MindNode's default layout.

import type { MapNode, MindMap, Side } from './model';

export const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const LINE_HEIGHT = 1.3;
const H_GAP = 48; // horizontal gap between a parent and its children
const V_GAP = 14; // vertical gap between sibling subtrees
const MAX_TEXT_WIDTH = 240;

export interface NodeStyle {
  fontSize: number;
  fontWeight: number;
  padX: number;
  padY: number;
}

export function styleFor(depth: number): NodeStyle {
  if (depth === 0) return { fontSize: 22, fontWeight: 700, padX: 22, padY: 14 };
  if (depth === 1) return { fontSize: 17, fontWeight: 600, padX: 14, padY: 9 };
  return { fontSize: 15, fontWeight: 400, padX: 10, padY: 6 };
}

export function fontFor(style: NodeStyle): string {
  return `${style.fontWeight} ${style.fontSize}px ${FONT_FAMILY}`;
}

export interface LaidOutNode {
  node: MapNode;
  parent: LaidOutNode | null;
  depth: number;
  side: Side; // 1 for the root
  branch: number; // index of the root branch this node belongs to (for color)
  style: NodeStyle;
  lines: string[];
  /** Center position and size, in world coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
  subtreeH: number;
}

export interface Layout {
  nodes: LaidOutNode[];
  byId: Map<string, LaidOutNode>;
}

/** Word-wraps text to a max width. Long words are broken by character. */
export function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of (text || ' ').split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const candidate = line + word;
      if (ctx.measureText(candidate).width <= maxWidth || line === '') {
        if (ctx.measureText(candidate).width > maxWidth) {
          // Single long word: break it by character.
          let chunk = '';
          for (const ch of candidate) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              out.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        } else line = candidate;
      } else {
        out.push(line.trimEnd());
        line = word.trimStart();
      }
    }
    out.push(line);
  }
  return out;
}

export function computeLayout(map: MindMap, ctx: CanvasRenderingContext2D): Layout {
  const nodes: LaidOutNode[] = [];
  const byId = new Map<string, LaidOutNode>();

  // Pass 1: build the tree of laid-out nodes and measure each one.
  const build = (
    node: MapNode,
    parent: LaidOutNode | null,
    depth: number,
    side: Side,
    branch: number,
  ): LaidOutNode => {
    const style = styleFor(depth);
    ctx.font = fontFor(style);
    const lines = wrap(ctx, node.text, MAX_TEXT_WIDTH);
    const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), depth === 0 ? 60 : 24);
    const w = Math.ceil(textW + style.padX * 2);
    const h = Math.ceil(lines.length * style.fontSize * LINE_HEIGHT + style.padY * 2);
    const ln: LaidOutNode = {
      node, parent, depth, side, branch, style, lines, x: 0, y: 0, w, h, subtreeH: h,
    };
    nodes.push(ln);
    byId.set(node.id, ln);
    return ln;
  };

  const kids = new Map<LaidOutNode, LaidOutNode[]>();
  const rootLn = build(map.root, null, 0, 1, -1);
  const walk = (ln: LaidOutNode): void => {
    const list: LaidOutNode[] = [];
    if (!ln.node.collapsed) {
      ln.node.children.forEach((child, i) => {
        const side: Side = ln.depth === 0 ? (child.side ?? 1) : ln.side;
        const branch = ln.depth === 0 ? i : ln.branch;
        const c = build(child, ln, ln.depth + 1, side, branch);
        list.push(c);
        walk(c);
      });
    }
    kids.set(ln, list);
  };
  walk(rootLn);

  // Pass 2: subtree heights, bottom up.
  const measure = (ln: LaidOutNode, children: LaidOutNode[]): number => {
    if (!children.length) return (ln.subtreeH = ln.h);
    const total =
      children.reduce((s, c) => s + measure(c, kids.get(c)!), 0) + V_GAP * (children.length - 1);
    return (ln.subtreeH = Math.max(ln.h, total));
  };

  // Pass 3: positions, top down.
  const place = (ln: LaidOutNode, children: LaidOutNode[]): void => {
    const total =
      children.reduce((s, c) => s + c.subtreeH, 0) + V_GAP * Math.max(0, children.length - 1);
    let top = ln.y - total / 2;
    for (const c of children) {
      c.x = ln.x + c.side * (ln.w / 2 + H_GAP + c.w / 2);
      c.y = top + c.subtreeH / 2;
      top += c.subtreeH + V_GAP;
      place(c, kids.get(c)!);
    }
  };

  const rootKids = kids.get(rootLn)!;
  for (const side of [1, -1] as Side[]) {
    const group = rootKids.filter((c) => c.side === side);
    group.forEach((c) => measure(c, kids.get(c)!));
    place(rootLn, group);
  }

  return { nodes, byId };
}
