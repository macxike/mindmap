// Step 1: a full-screen canvas that stays sharp on high-DPI screens
// and redraws on resize. The map editor is built on top of this in step 2.

const canvas = document.getElementById('board') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function draw(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  // Placeholder central node.
  const label = 'Central Idea';
  ctx.font = '600 20px -apple-system, "Segoe UI", Roboto, sans-serif';
  const pad = 18;
  const tw = ctx.measureText(label).width;
  const bw = tw + pad * 2;
  const bh = 48;
  const x = (w - bw) / 2;
  const y = (h - bh) / 2;

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#4a7cff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1d1d1f';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + pad, y + bh / 2);
}

window.addEventListener('resize', resize);
resize();
