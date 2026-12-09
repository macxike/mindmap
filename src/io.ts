// Export to PNG, PDF, Markdown and OPML; import from Markdown, OPML and
// FreeMind. (The app's own .mindmap.json format lives in storage.ts.)

import { computeLayout, type Layout } from './layout';
import { createNode, normalizeLink, type MapNode, type MindMap } from './model';
import { drawMap } from './render';
import { themeFor } from './theme';

// ---------- Pictures ----------

/** Draws the whole map onto a new canvas, `scale` times the on-screen size. */
export function renderToCanvas(map: MindMap, scale = 2, margin = 48): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const layout: Layout = computeLayout(map, ctx);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ln of layout.nodes) {
    minX = Math.min(minX, ln.x - ln.w / 2);
    maxX = Math.max(maxX, ln.x + ln.w / 2);
    minY = Math.min(minY, ln.y - ln.h / 2);
    maxY = Math.max(maxY, ln.y + ln.h / 2);
  }
  // Leave room above for connection arcs.
  if (map.connections?.length) minY -= 60;
  const w = maxX - minX + margin * 2;
  const h = maxY - minY + margin * 2;
  // Browsers cap canvas size; shrink the scale for huge maps.
  const k = Math.min(scale, 16000 / w, 16000 / h, Math.sqrt(120e6 / (w * h)));
  canvas.width = Math.ceil(w * k);
  canvas.height = Math.ceil(h * k);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const cam = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, scale: 1 };
  drawMap(ctx, layout, cam, w, h, null, null, {
    connections: map.connections,
    theme: themeFor(map.theme),
  });
  return canvas;
}

export function toPNG(map: MindMap): Promise<Blob> {
  const canvas = renderToCanvas(map, 2);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png'),
  );
}

/**
 * A one-page PDF containing the map as a picture, sized to fit the map.
 * Written by hand (a JPEG inside a minimal PDF) so no library is needed.
 */
export async function toPDF(map: MindMap): Promise<Blob> {
  const canvas = renderToCanvas(map, 2);
  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PDF export failed'))), 'image/jpeg', 0.92),
  );
  const img = new Uint8Array(await jpeg.arrayBuffer());
  // Page size in points: the map at its on-screen size (1 px = 0.75 pt), within PDF limits.
  const pw = Math.min(14000, (canvas.width / 2) * 0.75);
  const ph = Math.min(14000, (canvas.height / 2) * 0.75);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const content = `q ${pw.toFixed(2)} 0 0 ${ph.toFixed(2)} 0 0 cm /Im0 Do Q`;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] ` +
    '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  offsets[4] = length;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} ` +
    `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`);
  push(img);
  push('\nendstream\nendobj\n');
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = length;
  let table = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

// ---------- Text formats ----------

function mdEscape(t: string): string {
  return t.replace(/\n/g, ' ').replace(/([\\[\]])/g, '\\$1');
}

/** Markdown: the root is a heading; everything else is a nested bullet list. */
export function toMarkdown(map: MindMap): string {
  const out: string[] = [`# ${mdEscape(map.root.text) || 'Untitled'}`, ''];
  if (map.root.note) out.push(map.root.note, '');
  const walk = (n: MapNode, depth: number) => {
    const indent = '  '.repeat(depth);
    const box = n.task === 'done' ? '[x] ' : n.task === 'open' ? '[ ] ' : '';
    const text = mdEscape(n.text) || ' ';
    out.push(`${indent}- ${box}${n.link ? `[${text}](${n.link})` : text}`);
    if (n.note) for (const line of n.note.split('\n')) out.push(`${indent}  > ${line}`);
    n.children.forEach((c) => walk(c, depth + 1));
  };
  map.root.children.forEach((c) => walk(c, 0));
  return out.join('\n') + '\n';
}

function xmlEscape(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

/** OPML 2.0 outline, which most outliners and mind map apps can open. */
export function toOPML(map: MindMap): string {
  const walk = (n: MapNode, depth: number): string => {
    const pad = '  '.repeat(depth + 2);
    let attrs = `text="${xmlEscape(n.text)}"`;
    if (n.note) attrs += ` _note="${xmlEscape(n.note)}"`;
    if (n.task) attrs += ` _status="${n.task === 'done' ? 'checked' : 'unchecked'}"`;
    if (n.link) attrs += ` type="link" url="${xmlEscape(n.link)}"`;
    if (!n.children.length) return `${pad}<outline ${attrs}/>`;
    return `${pad}<outline ${attrs}>\n${n.children.map((c) => walk(c, depth + 1)).join('\n')}\n${pad}</outline>`;
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    `  <head><title>${xmlEscape(map.root.text)}</title></head>`,
    '  <body>',
    walk(map.root, 0),
    '  </body>',
    '</opml>',
    '',
  ].join('\n');
}

// ---------- Import ----------

/** Wraps several top-level nodes under one root, or uses the single one as root. */
function asMap(tops: MapNode[], fallbackTitle: string): MindMap {
  if (tops.length === 1) return { root: tops[0] };
  const root = createNode(fallbackTitle);
  root.children = tops;
  return { root };
}

function assignSides(map: MindMap): MindMap {
  map.root.children.forEach((c, i) => (c.side = i % 2 === 0 ? 1 : -1));
  return map;
}

/** Parses a bullet line's task box and [text](link). */
function parseItem(raw: string): MapNode {
  let text = raw.trim();
  const node = createNode('');
  const box = /^\[([ xX])\]\s+/.exec(text);
  if (box) {
    node.task = box[1] === ' ' ? 'open' : 'done';
    text = text.slice(box[0].length);
  }
  const link = /^\[(.*)\]\((\S+?)\)$/.exec(text);
  if (link) {
    const url = normalizeLink(link[2]);
    if (url) {
      node.link = url;
      text = link[1];
    }
  }
  node.text = text.replace(/\\([\\[\]])/g, '$1').replace(/^\*\*(.*)\*\*$/, '$1');
  return node;
}

/**
 * Markdown or plain indented text. Headings set the level (# is the top),
 * bullets and indented lines nest under the nearest heading, and "> " lines
 * become the note of the item above.
 */
export function fromMarkdown(text: string, title: string): MindMap {
  const tops: MapNode[] = [];
  const stack: { level: number; node: MapNode }[] = [];
  let headingLevel = 0; // level of the last heading (0 = none yet)
  let last: MapNode | null = null;

  const place = (level: number, node: MapNode) => {
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else tops.push(node);
    stack.push({ level, node });
    last = node;
  };

  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!rawLine.trim() || /^\s*(---|\*\*\*|```)/.test(rawLine)) continue;
    const heading = /^(#{1,6})\s+(.*)$/.exec(rawLine);
    if (heading) {
      headingLevel = heading[1].length;
      place(headingLevel * 100, parseItem(heading[2]));
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(rawLine);
    if (quote && last) {
      const n = last as MapNode;
      n.note = n.note ? `${n.note}\n${quote[1]}` : quote[1];
      continue;
    }
    const m = /^([ \t]*)(?:[-*+•]\s+|\d+[.)]\s+)?(.*)$/.exec(rawLine)!;
    const indent = m[1].replace(/\t/g, '    ').length;
    place(headingLevel * 100 + 1 + indent, parseItem(m[2]));
  }
  return assignSides(asMap(tops, title));
}

function outlineToNode(el: Element): MapNode {
  const node = createNode(el.getAttribute('text') ?? el.getAttribute('title') ?? '');
  const note = el.getAttribute('_note');
  if (note) node.note = note;
  const status = el.getAttribute('_status');
  if (status === 'checked') node.task = 'done';
  else if (status === 'unchecked') node.task = 'open';
  const url = el.getAttribute('url') ?? el.getAttribute('htmlUrl');
  const link = url ? normalizeLink(url) : null;
  if (link) node.link = link;
  for (const c of Array.from(el.children)) {
    if (c.tagName.toLowerCase() === 'outline') node.children.push(outlineToNode(c));
  }
  return node;
}

export function fromOPML(xml: string, title: string): MindMap {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const body = doc.querySelector('body');
  if (!body || doc.querySelector('parsererror')) throw new Error('That OPML file could not be read.');
  const tops = Array.from(body.children)
    .filter((c) => c.tagName.toLowerCase() === 'outline')
    .map(outlineToNode);
  if (!tops.length) throw new Error('That OPML file has no outline in it.');
  const docTitle = doc.querySelector('head > title')?.textContent?.trim();
  return assignSides(asMap(tops, docTitle || title));
}

/** FreeMind / Freeplane .mm files. */
export function fromFreeMind(xml: string, title: string): MindMap {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const top = doc.querySelector('map > node');
  if (!top || doc.querySelector('parsererror')) throw new Error('That FreeMind file could not be read.');
  const conv = (el: Element): MapNode => {
    let text = el.getAttribute('TEXT') ?? '';
    if (!text) {
      const rich = Array.from(el.children).find(
        (c) => c.tagName === 'richcontent' && (c.getAttribute('TYPE') ?? 'NODE') === 'NODE',
      );
      text = rich?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    }
    const node = createNode(text);
    const link = el.getAttribute('LINK');
    const url = link ? normalizeLink(link) : null;
    if (url) node.link = url;
    const note = Array.from(el.children).find(
      (c) => c.tagName === 'richcontent' && c.getAttribute('TYPE') === 'NOTE',
    );
    const noteText = note?.textContent?.replace(/[ \t]+/g, ' ').trim();
    if (noteText) node.note = noteText;
    if (el.getAttribute('FOLDED') === 'true') node.collapsed = true;
    const pos = el.getAttribute('POSITION');
    if (pos === 'left') node.side = -1;
    else if (pos === 'right') node.side = 1;
    for (const c of Array.from(el.children)) if (c.tagName === 'node') node.children.push(conv(c));
    return node;
  };
  const map: MindMap = { root: conv(top) };
  if (!map.root.text) map.root.text = title;
  if (map.root.children.some((c) => !c.side)) assignSides(map);
  return map;
}

/** Picks the right importer from the file name and contents. Returns null for our own format. */
export function importForeign(name: string, text: string): MindMap | null {
  const lower = name.toLowerCase();
  const title = name.replace(/\.[^.]+$/, '') || 'Imported';
  const head = text.slice(0, 500).trimStart();
  if (lower.endsWith('.opml') || /<opml[\s>]/i.test(head)) return fromOPML(text, title);
  if (lower.endsWith('.mm') || /^(<\?xml[^>]*>\s*)?<map[\s>]/i.test(head)) return fromFreeMind(text, title);
  if (lower.endsWith('.json') || head.startsWith('{')) return null;
  return fromMarkdown(text, title);
}
