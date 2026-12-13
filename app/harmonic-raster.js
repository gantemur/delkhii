import { prepareReliefField } from './relief-spectrum.js';
import { rotateVector } from '../vendor/bumbug-0.3.1/index.js';
import { evaluateHarmonicSeries } from '../vendor/bumbug-0.4.0/harmonics.js';
import {
  copyPreparedHarmonicValues, copyRegularHarmonicGridNodes,
  createRegularHarmonicGrid, evaluatePreparedHarmonicField,
  prepareHarmonicField
} from '../vendor/bumbug-0.4.0/harmonic-field.js';
import { directionAt } from '../vendor/bumbug/index.js';
import { mapDirectionAt } from '../vendor/bumbug-0.3.1/index.js';
import { direction, portFor } from './geometry.js';
import { portForMap } from './map-view.js';
import { model, plan, transfer } from './harmonics.js';

const negative = [46, 112, 204], neutral = [247, 245, 235], positive = [200, 48, 49];
const masked = [95, 100, 110];
const cache = new Map();
let serial = 0;

function errors(field) {
  let sum = 0, maximum = 0, count = 0, missing = 0;
  return {
    add(d, v, probe = false) {
      const exact = field.direct(d);
      if (!Number.isFinite(v) || !Number.isFinite(exact)) { missing++; return; }
      const e = Math.abs(v-exact);
      maximum = Math.max(maximum, e);
      if (!probe) { sum += e*e; count++; }
    },
    finish() {
      const rms = count ? Math.sqrt(sum/count) : null;
      const relative = field.norm && count ? rms/field.norm : null;
      // Use the smaller extent on asymmetric ramps.
      const fraction = maximum / Math.min(-field.range[0], field.range[1]);
      const ok = count > 0 && !missing && (field.norm ? relative <= .01 && fraction <= .05 : maximum <= 1e-12);
      return { count, missing, rms, maximum, relative, fraction, ok };
    },
  };
}

function qualify(field, sample, grid, prepared) {
  const check = errors(field);
  const nodes = copyRegularHarmonicGridNodes(grid);
  const values = copyPreparedHarmonicValues(prepared);
  const N = grid.longitudes;
  let node = 0;
  for (const i of [0,1,Math.floor(N/4),N/2-1,N/2]) {
    for (const j of [0,1,Math.floor(N/3),N/2,N-1]) {
      const d = direction(nodes.longitudes[j], nodes.latitudes[i]);
      const exact = evaluateHarmonicSeries(field.full,d,field.cutoff);
      node = Number.isFinite(exact) ? Math.max(node, Math.abs(exact-values[i*N+j])) : Infinity;
    }
  }
  let high = -Infinity, low = Infinity, top, bottom;
  for (let i=0; i<4096; i++) {
    const d = direction((i+.37)*Math.PI*(3-Math.sqrt(5)), Math.asin(1-(2*i+1)/4096));
    const v = sample(d);
    check.add(d,v);
    if (Number.isFinite(v) && v > high) { high = v; top = d; }
    if (Number.isFinite(v) && v < low) { low = v; bottom = d; }
  }
  const probes = [top,bottom,field.axis,[1,0,0],[0,1,0],[0,0,1]];
  if (field.spec.real) {
    // Extrema of f and the largest archived centre sign reversal. Include
    // the west/north edges and both limits, without rounding the ray.
    for (const [r,c] of [[452,21],[218,1044],[282,97],[360,720],[0,0],[719,1439]]) {
      const lon = c/4-180, lat = 90-r/4;
      probes.push(direction((lon+.125)*Math.PI/180,(lat-.125)*Math.PI/180));
      for (const e of [-1e-9,0,1e-9]) {
        probes.push(direction((lon+e)*Math.PI/180,(lat-.125)*Math.PI/180));
        if (lat+e <= 90) probes.push(direction((lon+.125)*Math.PI/180,(lat+e)*Math.PI/180));
      }
    }
  }
  for (const sign of [-1,1]) {
    for (const d of probes) if (d) {
      const ray = d.map(x=>sign*x);
      check.add(ray,sample(ray),true);
    }
    for (const gap of [0,1e-13,1e-8,1e-4]) {
      for (const d of [direction(sign*(Math.PI-gap), .31), direction(.7,sign*(Math.PI/2-gap))]) {
        check.add(d,sample(d),true);
      }
    }
  }
  const metrics = check.finish();
  // Check roundoff in units of the smaller fixed metre extent for relief.
  // The original dimensionless and synthetic checks keep their absolute limit.
  const nodeScale = field.spec.real ? Math.min(-field.range[0],field.range[1]) : 1;
  return { ...metrics, node, high, low, ok: metrics.ok && node <= nodeScale*1e-12 };
}

export function prepare(spec, N, preview = false) {
  const key = JSON.stringify([plan.convention,spec,N,preview]);
  const prior = cache.get(key);
  if (prior) return { ...prior, reused: true, buildMs: 0, checkMs: 0 };
  const start = performance.now();
  const field = model(spec);
  const grid = createRegularHarmonicGrid(plan,{longitudes:N,latitudes:N/2+1});
  const result = prepareHarmonicField(grid,field.full,field.cutoff);
  if (result.status !== 'ok') throw Error(result.reason);
  const sample = d => {
    const ray = field.q ? rotateVector(field.q,d) : d;
    return field.colour(d,evaluatePreparedHarmonicField(result.field,ray));
  };
  const built = performance.now();
  const gate = preview ? null : qualify(field,sample,grid,result.field);
  const entry = { field, sample, gate, reused:false, build:++serial, bytes:grid.size*8,
    buildMs:built-start, checkMs:performance.now()-built };
  // One world field per context. No camera, language or projection in the key.
  cache.clear();
  cache.set(key,entry);
  return entry;
}

export function rgb(field, v) {
  if (!Number.isFinite(v)) return masked;
  if (field.layer === 'pure' || field.residual) {
    const end = v < 0 ? negative : positive, weight = Math.abs(v)/field.range[1];
    return neutral.map((x,j) => x + weight*(end[j]-x));
  }
  const stops = field.stops;
  let i = 1;
  while (stops[i][0] < v) i++;
  const [lo,a] = stops[i-1], [hi,b] = stops[i];
  return a.map((x,j) => x + (v-lo)/(hi-lo)*(b[j]-x));
}

export function* raster(view, preview, N, input) {
  if (!view.harmonic.real) N ??= preview ? 32 : 256;
  const { width,height,radius,frame,dpr } = view;
  const previewSide = view.harmonic.real ? (view.projection ? 80 : 100) : 132;
  const ratio = preview ? Math.min(1,previewSide/Math.max(width,height)) : dpr;
  const columns = Math.max(1,Math.round(width*ratio)), rows = Math.max(1,Math.round(height*ratio));
  if (columns*rows > 4000000 || Math.max(columns,rows) > 8192) throw RangeError('Raster budget');
  const key = { columns, rows, width, height, cx:width/2, cy:height/2 };
  const port = view.projection ? portForMap(view) : portFor(frame,width,height,radius);
  const real = view.harmonic.real;
  const prepared = real ? prepareReliefField(input,view.harmonic,preview,qualify,N)
    : prepare(view.harmonic,N,preview);
  if (real) N = prepared.N;
  const { field,sample,gate,reused,build,bytes,buildMs,checkMs } = prepared;
  const start = performance.now();
  const screen = errors(field);
  const pixels = new Uint8ClampedArray(columns*rows*4);
  const counts = { unresolved:0, missing:0, clipped:0, valid:0 };
  const off = field.residual && !gate?.ok;
  const stride = Math.max(1,Math.floor(columns*rows/2048));
  for (let row=0; row<rows; row++) {
    for (let col=0; col<columns; col++) {
      const x = width*(col+.5)/columns, y = height*(row+.5)/rows;
      const i = row*columns + col;
      let d;
      if (view.projection) {
        const result = mapDirectionAt(port,x,y);
        if (result.status === 'outside') continue;
        if (result.status === 'ok') d = result.direction;
        else counts.unresolved++;
      } else {
        d = directionAt(port,x,y);
        if (!d) continue;
      }
      const v = d ? sample(d) : null;
      if (d) {
        if (!preview && (i%stride === 0 || !counts.valid)) screen.add(d,v);
        counts.valid++;
        if (!Number.isFinite(v)) counts.missing++;
      }
      const { clamped,clip } = transfer(field,v);
      if (clip) counts.clipped++;
      pixels.set(off ? masked : rgb(field,clamped),4*i);
      pixels[4*i+3] = 255;
    }
    if (!preview && (row+1)%16 === 0 && row+1<rows) yield;
  }
  const measured = preview ? null : screen.finish();
  // At least four backing samples per cycle at the centre of the view,
  // and enough pixels to sample both dimensions. Still test the actual raster.
  const centreScale = view.projection === 'mollweide' ? 2*Math.SQRT2/Math.PI : 1;
  const span = (view.projection ? centreScale*view.scale : radius)*ratio;
  const resolved = !real || (Math.min(columns,rows) >= 2*field.L+1 && span*2*Math.PI >= 4*field.L);
  const qualified = !!(gate?.ok && measured?.ok && !counts.missing && resolved);
  const suppressed = field.residual && !qualified;
  // Do this before transfer to the display, even if only the screen check failed.
  if (suppressed && !off) {
    for (let i=0; i<pixels.length; i+=4) if (pixels[i+3]) pixels.set(masked,i);
  }
  const info = { key, counts, unknown:counts.missing+counts.unresolved, rgbaBytes:pixels.byteLength,
    harmonic: { spec:view.harmonic,N,gate,screen:measured,suppressed,qualified,build,reused,bytes,
      ...(real ? { resolved } : {}),buildMs,checkMs,rasterMs:performance.now()-start } };
  return { pixels,info };
}
