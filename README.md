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

## Install on iPhone / iPad / PC

The app is published at **https://macxike.github.io/mindmap/** every time `main` changes.

- **iPhone / iPad:** open that link in Safari, tap the Share button, then **Add to Home Screen**.
- **Windows:** open it in Edge or Chrome and click the install icon in the address bar.

After the first visit it works offline. Maps are stored per app: the home-screen app and
Safari keep separate lists, so use Export / Open file to move maps between them.

## Sync between devices

Maps can sync through a **private** GitHub repository (for example `macxike/mindmap-data`):

1. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new):
   *Repository access* → *Only select repositories* → the data repo;
   *Permissions* → *Contents* → **Read and write**.
2. In the app, open **☰ Maps → Set up sync with GitHub…**, enter `owner/repo` and the token.
3. Repeat step 2 on each device (the same token works, or make one per device).

The app then syncs when it opens, a few seconds after each change, and when you tap **Sync now**.
Each map is a file in `maps/` in that repo, so GitHub keeps a full history. If the same map was
changed on two devices before syncing, the newest change wins and the other is kept as a copy.
The token is stored only on the device and is only ever sent to GitHub.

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
| Move or reorder a node | | Drag it onto a node (middle = make child, top/bottom edge = place before/after). On touch, press and hold first. |
| Cut / copy / paste a branch | Ctrl/⌘+X / C / V | |
| Paste an outline | Ctrl/⌘+V indented text or a bulleted list | |
| Search | Ctrl/⌘+F, then Enter / Shift+Enter for next/previous | Search button (top right) |
| Make a task / tick it off | Ctrl/⌘+D | Task, or click the checkbox |
| Note, link, image, connections | Ctrl/⌘+I | Details |
| Connect two nodes | | Details → Connect to another node…, then click the other node |
| Node color, shape, bold/italic, size | | Details → Style |
| Map theme (Classic, Dark, Pastel, Mono) and layout (both sides, right, top-down) | | ☰ Maps |
| Outline view (edit as an indented list) | Ctrl/⌘+Shift+L | Outline |
| Focus on one branch | Ctrl/⌘+Shift+F (Esc to leave) | Focus |
| Export PNG, PDF, Markdown, OPML | | ☰ Maps → Export this map |
| Import Markdown, OPML, FreeMind (.mm) | Ctrl/⌘+O | ☰ Maps → Open file… |
| Fit map to screen | Ctrl/⌘+0 | Fit |
| Pan | | Drag empty space, or two-finger scroll |
| Zoom | | Mouse wheel, trackpad pinch, or two-finger pinch |

| Export map to a file | Ctrl/⌘+S | ☰ Maps → Export… |
| Open a map file | Ctrl/⌘+O | ☰ Maps → Open file… |

Maps save automatically in the browser on each device, and the last map reopens on launch.
Use **☰ Maps** to switch between maps, start a new one, or delete one. To back up a map or
move it between your PC and iPhone, export it as a `.mindmap.json` file and open it on the
other device (on iPhone, Export opens the share sheet, so you can save to Files or AirDrop it).

## Roadmap

1. Project setup (done)
2. Map editor core: nodes, keyboard shortcuts, inline editing, pan/zoom, auto layout (done)
3. Save/open: autosave plus file export/import (done)
4. iOS: touch controls, free hosting, Add to Home Screen (done)
