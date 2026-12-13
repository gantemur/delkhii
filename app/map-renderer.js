import { mapPixelOf } from '../vendor/bumbug-0.3.1/index.js';
import { direction, DEG } from './geometry.js';
import { portForMap } from './map-view.js';

const styles = ['#c4f0d8', '#deedf454', '#e1edf3ac', '#ffda90'];

function stroke(ctx, commands) {
  let offset = 0, style = -1;
  const finish = () => { if (style !== -1) ctx.stroke(); };
  while (offset < commands.length) {
    const next = commands[offset++], count = commands[offset++];
    if (next !== style) {
      finish();
      style = next;
      ctx.beginPath();
      ctx.strokeStyle = styles[style];
      ctx.lineWidth = style === 1 ? 0.8 : 1.05;
      ctx.setLineDash(style === 3 ? [4, 5] : []);
      ctx.lineJoin = 'round';
    }
    ctx.moveTo(commands[offset++], commands[offset++]);
    for (let i = 1; i < count; i++) ctx.lineTo(commands[offset++], commands[offset++]);
  }
  finish();
  ctx.setLineDash([]);
}

function mark(ctx, port, ray, label, selected = false) {
  const result = mapPixelOf(port, ray);
  if (result.status !== 'ok') return;
  const [x, y] = result.point;
  if (x < 9 || x > port.width - 9 || y < 10 || y > port.height - 10) return;
  if (selected || label?.length === 1) {
    ctx.beginPath();
    ctx.arc(x, y, selected ? 5 : 3, 0, 2 * Math.PI);
    ctx.fillStyle = '#101820';
    ctx.fill();
    ctx.strokeStyle = selected ? '#ffdd95' : '#e1edf3';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  if (!label) return;
  ctx.font = '600 10px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#101820';
  ctx.fillStyle = '#fff';
  ctx.strokeText(label, x, y - 10);
  ctx.fillText(label, x, y - 10);
}

export function createMapRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const raster = document.createElement('canvas');
  const buffer = raster.getContext('2d');
  return (view, { pixels, info, commands }) => {
    const { width, height, dpr, enabled, selection, labels } = view;
    const bw = Math.max(1, Math.round(width * dpr)), bh = Math.max(1, Math.round(height * dpr));
    if (bw * bh > 16000000 || Math.max(bw, bh) > 8192) throw RangeError('Canvas backing limit');
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    ctx.setTransform(bw / width, 0, 0, bh / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const key = info.key;
    if (raster.width !== key.columns || raster.height !== key.rows) {
      raster.width = key.columns;
      raster.height = key.rows;
    }
    buffer.putImageData(new ImageData(pixels, key.columns, key.rows), 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(raster, (width - key.width) / 2, (height - key.height) / 2, key.width, key.height);
    const start = performance.now();
    if (commands) stroke(ctx, commands);
    const port = portForMap(view);
    if (enabled.grid && commands) {
      mark(ctx, port, [0, 0, 1], labels.north);
      mark(ctx, port, [0, 0, -1], labels.south);
      for (const lon of [-120, -60, 0, 60, 120]) mark(ctx, port, direction(lon * DEG, 0), lon + '°');
      for (const lat of [-60, -30, 30, 60]) mark(ctx, port, direction(0, lat * DEG), lat + '°');
    }
    mark(ctx, port, selection, null, true);
    info.strokeMs = performance.now() - start;
    info.backing = [bw, bh];
    info.ratios = [bw / width, bh / height];
  };
}
