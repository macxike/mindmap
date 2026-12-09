// Full-screen toggle. Uses the standard Fullscreen API (with the webkit
// prefix for iPad Safari). The button is hidden where full screen isn't
// available (iPhone Safari) or isn't needed (the installed home-screen app).

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

const doc = document as FsDoc;
const root = document.documentElement as FsEl;
const button = document.getElementById('fullscreen-button')!;

function isFull(): boolean {
  return !!(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

function supported(): boolean {
  const standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !standalone && !!(root.requestFullscreen || root.webkitRequestFullscreen);
}

export async function toggleFullscreen(): Promise<void> {
  try {
    if (isFull()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else doc.webkitExitFullscreen?.();
    } else if (root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' });
    } else {
      root.webkitRequestFullscreen?.();
    }
  } catch {
    // The browser refused (e.g. not triggered by a click); nothing to do.
  }
}

function update(): void {
  const full = isFull();
  button.classList.toggle('on', full);
  button.title = full ? 'Exit full screen' : 'Full screen';
  button.setAttribute('aria-label', button.title);
}

if (supported()) {
  button.addEventListener('click', () => void toggleFullscreen());
  document.addEventListener('fullscreenchange', update);
  document.addEventListener('webkitfullscreenchange', update);
  update();
} else {
  button.remove();
  document.body.classList.add('no-fullscreen');
}
