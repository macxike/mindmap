// The keyboard shortcut cheat sheet, opened from the "?" button or the ? key.

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || navigator.userAgent.includes('Mac OS');
const MOD = isMac ? '⌘' : 'Ctrl';
const SHIFT = isMac ? '⇧' : 'Shift';

// Each shortcut is a list of alternatives; each alternative is a list of keys.
// Entries starting with "~" are gestures (shown in italics, not as key caps).
// `col` places the group in the left (0) or right (1) column.
const GROUPS: { title: string; col: 0 | 1; items: [string, string[][]][] }[] = [
  {
    title: 'Add and edit',
    col: 0,
    items: [
      ['Add child', [['Tab']]],
      ['Add sibling', [['Enter']]],
      ['Edit selected node', [['Space'], ['F2'], ['~double-click']]],
      ['Replace text', [['~start typing']]],
      ['Finish editing', [['Enter'], ['Esc']]],
      ['New line in a node', [[SHIFT, 'Enter']]],
      ['Delete node and children', [['Delete'], ['Backspace']]],
    ],
  },
  {
    title: 'Move around',
    col: 0,
    items: [
      ['Select next node', [['←'], ['→'], ['↑'], ['↓']]],
      ['Pan', [['~drag the background'], ['~two-finger scroll']]],
      ['Zoom', [['~mouse wheel'], ['~pinch']]],
      ['Fit map to screen', [[MOD, '0']]],
      ['Search', [[MOD, 'F']]],
      ['Next / previous match', [['Enter'], [SHIFT, 'Enter']]],
    ],
  },
  {
    title: 'Organize',
    col: 1,
    items: [
      ['Move or reorder a node', [['~drag onto another node']]],
      ['Fold / unfold branch', [['.']]],
      ['Cut branch', [[MOD, 'X']]],
      ['Copy branch', [[MOD, 'C']]],
      ['Paste branch or outline', [[MOD, 'V']]],
      ['Undo', [[MOD, 'Z']]],
      ['Redo', [[MOD, SHIFT, 'Z'], ...(isMac ? [] : [['Ctrl', 'Y']])]],
    ],
  },
  {
    title: 'Node details',
    col: 0,
    items: [
      ['Make task / tick it off', [[MOD, 'D']]],
      ['Note, link, image, style', [[MOD, 'I']]],
      ['Cancel connecting', [['Esc']]],
    ],
  },
  {
    title: 'Views and files',
    col: 1,
    items: [
      ['Outline view', [[MOD, SHIFT, 'L']]],
      ['Focus on branch', [[MOD, SHIFT, 'F']]],
      ['Leave focus', [['Esc']]],
      ['Export map file', [[MOD, 'S']]],
      ['Open a file', [[MOD, 'O']]],
      ['Full screen', [['~button at top right'], ['F11']]],
      ['This cheat sheet', [['?']]],
    ],
  },
  {
    title: 'In the outline',
    col: 1,
    items: [
      ['New row', [['Enter']]],
      ['Indent / outdent', [['Tab'], [SHIFT, 'Tab']]],
      ['Delete empty row', [['Backspace']]],
      ['Previous / next row', [['↑'], ['↓']]],
    ],
  },
];

const help = document.getElementById('help')!;
const body = document.getElementById('help-body')!;
let lastFocus: Element | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function build(): void {
  const cols = [el('div', 'help-col'), el('div', 'help-col')];
  body.append(...cols);
  for (const g of GROUPS) {
    const sec = el('section', 'help-group');
    sec.append(el('h3', undefined, g.title));
    for (const [label, alts] of g.items) {
      const row = el('div', 'help-row');
      row.append(el('span', 'help-label', label));
      const keys = el('span', 'help-keys');
      alts.forEach((combo, i) => {
        if (i) keys.append(el('span', 'help-or', 'or'));
        combo.forEach((k, j) => {
          if (j) keys.append(el('span', 'help-plus', '+'));
          // Words like "Drag onto a node" are gestures, shown without a key cap.
          keys.append(k.startsWith('~') ? el('span', 'help-gesture', k.slice(1)) : el('kbd', undefined, k));
        });
      });
      row.append(keys);
      sec.append(row);
    }
    cols[g.col].append(sec);
  }
}

export function openHelp(): void {
  lastFocus = document.activeElement;
  help.classList.add('open');
  (document.getElementById('help-close') as HTMLButtonElement).focus();
}

export function closeHelp(): void {
  help.classList.remove('open');
  if (lastFocus instanceof HTMLElement) lastFocus.focus();
}

export function helpOpen(): boolean {
  return help.classList.contains('open');
}

build();
document.getElementById('help-button')!.addEventListener('click', () => (helpOpen() ? closeHelp() : openHelp()));
document.getElementById('help-close')!.addEventListener('click', closeHelp);
help.addEventListener('click', (e) => {
  if (e.target === help) closeHelp(); // click outside the card
});
// Capture phase so Esc and ? are handled before the editor's own shortcuts.
window.addEventListener(
  'keydown',
  (e) => {
    if (helpOpen()) {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        closeHelp();
      }
      e.stopPropagation(); // don't edit the map behind the sheet
      return;
    }
    const t = document.activeElement;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      openHelp();
    }
  },
  true,
);
