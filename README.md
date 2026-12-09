# Mind Map

A personal, MindNode-style mind map app. Built as a TypeScript web app so it runs on
Windows (browser or installed PWA) and iPhone/iPad (Add to Home Screen) from one codebase.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run dev
```

Then open the address it prints (usually http://localhost:5173).

## Using the editor

| Action | Keyboard | Mouse / touch |
| --- | --- | --- |
| Add a child | Tab | ＋ Child |
| Add a sibling | Enter | ＋ Sibling |
| Edit a node | Space, F2, or just start typing | Double-click / double-tap |
| Finish editing | Enter or Esc (Shift+Enter for a new line) | Click elsewhere |
| Delete a node and its children | Delete / Backspace | Delete |
| Move the selection | Arrow keys | Click / tap |
| Fold or unfold children | . (period) | Fold |
| Undo / redo | Ctrl/⌘+Z, Ctrl/⌘+Shift+Z or Ctrl+Y | Undo / Redo |
| Fit map to screen | Ctrl/⌘+0 | Fit |
| Pan | | Drag empty space, or two-finger scroll |
| Zoom | | Mouse wheel, trackpad pinch, or two-finger pinch |

Maps aren't saved yet: that's step 3.

## Roadmap

1. Project setup (done)
2. Map editor core: nodes, keyboard shortcuts, inline editing, pan/zoom, auto layout (done)
3. Save/open: autosave plus file export/import
4. iOS: touch controls, free hosting, Add to Home Screen
