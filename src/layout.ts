// Automatic layout. The root sits at (0, 0). In the default "both" mode its
// children fan out to the right or left (by their `side`) and every subtree
// is stacked vertically and centered on its parent, like MindNode. "right"
// puts every branch on the right; "down" grows the tree downward.

import {
  taskProgress, type LayoutMode, type MapNode, type MindMap, type Shape, type Side,
} from './model';

export const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const LINE_HEIGHT = 1.3;
const H_GAP = 48; // horizontal gap between a parent and its children
const V_GAP = 14; // vertical gap between sibling subtrees
const MAX_TEXT_WIDTH = 240;

const V_GAP_DOWN = 56; // vertical gap between levels in "down" mode
const H_GAP_DOWN = 18; // horizontal gap between sibling subtrees in "down" mode

export interface NodeStyle {
  fontSize: number;
  fontWeight: number;
  italic?: boolean;
  padX: number;
  padY: number;
}

const SIZE_SCALE = { s: 0.85, m: 1, l: 1.25, xl: 1.55 } as const;

export function styleFor(depth: number, node?: MapNode): NodeStyle {
  const base =
    depth === 0 ? { fontSize: 22, fontWeight: 700, padX: 22, padY: 14 }
    : depth === 1 ? { fontSize: 17, fontWeight: 600, padX: 14, padY: 9 }
    : { fontSize: 15, fontWeight: 400, padX: 10, padY: 6 };
  const look = node?.style;
  if (!look) return base;
  const k = SIZE_SCALE[look.size ?? 'm'];
  return {
    fontSize: Math.round(base.fontSize * k),
    fontWeight: look.bold ? 700 : base.fontWeight,
    italic: look.italic,
    padX: Math.round(base.padX * Math.sqrt(k)),
    padY: Math.round(base.padY * Math.sqrt(k)),
  };
}

export function fontFor(style: NodeStyle): string {
  return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${style.fontSize}px ${FONT_FAMILY}`;
}

/** Default shape by depth when the node doesn't set one. */
export function shapeFor(ln: { depth: number; node: MapNode }): Shape {
  return ln.node.style?.shape ?? (ln.depth >= 3 ? 'underline' : 'rounded');
}

export const ICON = 18; // size of checkbox / note / link icons
const ICON_GAP = 6;
const IMAGE_MAX_W = 220;
const IMAGE_MAX_H = 220;
const IMAGE_GAP = 8;

export interface LaidOutNode {
  node: MapNode;
  parent: LaidOutNode | null;
  depth: number;
  side: Side; // 1 for the root
  branch: number; // index of the root branch this node belongs to (for color)
  style: NodeStyle;
  lines: string[];
  /** Space reserved left of the text (checkbox or progress pie) and right of it (note/link icons). */
  leftW: number;
  rightW: number;
  /** Drawn image size (0 if none). */
  imgW: number;
  imgH: number;
  progress: { done: number; total: number };
  /** Branch color set on this node or an ancestor, if any. */
  color?: string;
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
  mode: LayoutMode;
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
  const mode: LayoutMode = map.layout ?? 'both';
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
    const style = styleFor(depth, node);
    ctx.font = fontFor(style);
    const lines = wrap(ctx, node.text, MAX_TEXT_WIDTH);
    const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), depth === 0 ? 60 : 24);
    const progress = taskProgress(node);
    const leftW = node.task || progress.total ? ICON + ICON_GAP : 0;
    const rightIcons = (node.note ? 1 : 0) + (node.link ? 1 : 0);
    const rightW = rightIcons ? rightIcons * (ICON + ICON_GAP) : 0;
    let imgW = 0;
    let imgH = 0;
    if (node.image) {
      const k = Math.min(1, IMAGE_MAX_W / node.image.w, IMAGE_MAX_H / node.image.h);
      imgW = Math.round(node.image.w * k);
      imgH = Math.round(node.image.h * k);
    }
    const contentW = Math.max(leftW + textW + rightW, imgW);
    const w = Math.ceil(contentW + style.padX * 2);
    const textH = lines.length * style.fontSize * LINE_HEIGHT;
    const h = Math.ceil(textH + style.padY * 2 + (imgH ? imgH + IMAGE_GAP : 0));
    const ln: LaidOutNode = {
      node, parent, depth, side, branch, style, lines, leftW, rightW, imgW, imgH, progress,
      x: 0, y: 0, w, h, subtreeH: h,
      color: node.style?.color ?? parent?.color,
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
        const side: Side = ln.depth === 0 ? (mode === 'both' ? (child.side ?? 1) : 1) : ln.side;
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

  if (mode === 'down') {
    // Top-down tree: widths instead of heights.
    const widths = new Map<LaidOutNode, number>();
    const measureW = (ln: LaidOutNode): number => {
      const ch = kids.get(ln)!;
      const total = ch.reduce((s, c) => s + measureW(c), 0) + H_GAP_DOWN * Math.max(0, ch.length - 1);
      const w = Math.max(ln.w, total);
      widths.set(ln, w);
      return w;
    };
    const placeDown = (ln: LaidOutNode): void => {
      const ch = kids.get(ln)!;
      const total = ch.reduce((s, c) => s + widths.get(c)!, 0) + H_GAP_DOWN * Math.max(0, ch.length - 1);
      let left = ln.x - total / 2;
      const rowTop = ln.y + ln.h / 2 + V_GAP_DOWN;
      for (const c of ch) {
        const cw = widths.get(c)!;
        c.x = left + cw / 2;
        c.y = rowTop + c.h / 2;
        left += cw + H_GAP_DOWN;
        placeDown(c);
      }
    };
    measureW(rootLn);
    placeDown(rootLn);
    return { nodes, byId, mode };
  }

  const rootKids = kids.get(rootLn)!;
  for (const side of [1, -1] as Side[]) {
    const group = rootKids.filter((c) => c.side === side);
    group.forEach((c) => measure(c, kids.get(c)!));
    place(rootLn, group);
  }

  return { nodes, byId, mode };
}

export { IMAGE_GAP };

/** Where a node's clickable icons are, in world coordinates. */
export function iconRects(ln: LaidOutNode): { kind: 'task' | 'note' | 'link'; x: number; y: number; s: number }[] {
  const out: { kind: 'task' | 'note' | 'link'; x: number; y: number; s: number }[] = [];
  const left = ln.x - ln.w / 2 + ln.style.padX;
  const textTop = ln.y - ln.h / 2 + ln.style.padY + (ln.imgH ? ln.imgH + IMAGE_GAP : 0);
  const firstLineMid = textTop + (ln.style.fontSize * LINE_HEIGHT) / 2;
  const iy = firstLineMid - ICON / 2;
  if (ln.node.task) out.push({ kind: 'task', x: left, y: iy, s: ICON });
  let rx = ln.x + ln.w / 2 - ln.style.padX - ln.rightW + ICON_GAP;
  if (ln.node.note) {
    out.push({ kind: 'note', x: rx, y: iy, s: ICON });
    rx += ICON + ICON_GAP;
  }
  if (ln.node.link) out.push({ kind: 'link', x: rx, y: iy, s: ICON });
  return out;
}
