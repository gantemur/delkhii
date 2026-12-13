import {
  createHarmonicPlan, createHarmonicSeries,
  evaluateHarmonicSeries, harmonicDegreePower
} from '../vendor/bumbug-0.4.0/harmonics.js';
import {
  createRegularHarmonicGrid, evaluatePreparedHarmonicField,
  prepareHarmonicField
} from '../vendor/bumbug-0.4.0/harmonic-field.js';
import { prepareRelief } from '../geo/relief.js';
import { stops } from './elevation.js';

const manifestId = '861b1627c87becd73154cd7805333fc7911cefa828794f8fff4f3f2421d8f2ab';
const coefficientId = '0fbaace42ddaff266495a28eb8c75935118d3a78053882860ffcebb1f7fa26eb';
const sourceId = 'eb267da19b1f7ee69e60bab48860a65c297d584159586d2a4e24cbf8a0bc4034';
const area = 4 * Math.PI;
function requireValid(ok, part) {
  if (!ok) throw Error('Invalid relief spectrum · ' + part);
}

async function bytes(path, size, signal) {
  const url = new URL('../' + path, import.meta.url);
  const response = await fetch(url, { mode:'same-origin', credentials:'omit', redirect:'error', signal });
  requireValid(response.ok && response.url === url.href, path);
  const stream = response.body.getReader(), data = new Uint8Array(size);
  let n = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      requireValid(n + value.length <= size, 'overflow');
      data.set(value,n);
      n += value.length;
    }
    requireValid(n === size, 'length');
    return data;
  } finally {
    await stream.cancel();
  }
}

async function verify(data, id) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  requireValid(Array.from(hash,x => x.toString(16).padStart(2,'0')).join('') === id,'digest');
}

// The runtime identifier describes the display modules. Their bytes are checked at assembly.
const inventoryId = '9c2faec20cebfbc7bb19d94d7ea201f25ce228cedcc2dd90d52767b58cb43469';
const source = {
  coordinates: {'crs':'OGC:CRS84','datum':'WGS84','latitude':'geodetic','order':['longitude','latitude'],'units':'degrees'},
  dataset: 'etopo2022-v1-60s-surface-quarter-degree',
  encoding: {'byteOrder':'little-endian','nodata':-32768,'offset':0,'rounding':'nearest-ties-away-from-zero','scale':1,'type':'int16'},
  files: {'NOTICE.txt':{'byteLength':1077,'sha256':'43f6408dfcb24a356bac57ad6df5c3279fc3ac957622b34911c7b77bb86571a4'},'manifest.json':{'byteLength':5467,'sha256':'ecb3e9af62d82d3060aed196524dd520625d745cc3c9bc576f25d879a448403b'},'relief.i16le':{'byteLength':2073600,'sha256':sourceId}},
  grid: {'columnOrder':'west-to-east','edgeOwnership':'west-north-inclusive','extent':[-180,-90,180,90],'height':720,'layout':'row-major','longitudePeriodDegrees':360,'polePolicy':'terminal-row-mean','registration':'cell','rowOrder':'north-to-south','stepDegrees':0.25,'width':1440},
  model: 'decoded cell constants, spherical geodetic latitude',
  provenance: {'datasetDoi':'10.25921/fd45-gt74','license':'CC0-1.0','publisher':'NOAA National Centers for Environmental Information','version':'ETOPO 2022 v1, 60 arc-second global ice surface'},
  quantization: {'exactHalfCount':21,'maeM':0.2498893636782034,'maximumM':0.5,'rmseM':0.2886448080247571,'signedMeanM':-0.00010444965290230105,'within1e-7OfHalfCount':83},
  reduction: {'areaModel':'unit-sphere','blockColumns':15,'blockRows':15,'method':'spherical-area-weighted-mean','partialPolicy':'invalidate','sourceReconstruction':'pixel-constant','sourceStepArcseconds':60},
  version: '0.1.0',
  vertical: {'crs':'EPSG:3855','datum':'EGM2008','positive':'up','quantity':'surface-or-bathymetric-elevation','units':'m','variant':'ice-surface'},
};
const fields = ('schema version file sha256 byteLength length encoding completeDegrees cutoff convention ' +
  'packing negative positive phase units meanUnits powerUnits areaUnits method latitude longitude ' +
  'acceptedOrder degreePower cumulativePower moments input runtime').split(' ');

function keys(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value,k));
}
function same(value, expected) {
  if (Array.isArray(expected)) return Array.isArray(value) && value.length === expected.length &&
    expected.every((x,i) => same(value[i],x));
  if (typeof expected !== 'object') return value === expected;
  return keys(value,Object.keys(expected)) && Object.keys(expected).every(k => same(value[k],expected[k]));
}

export function decode(m, raw) {
  const plan = createHarmonicPlan(64);
  requireValid(keys(m,fields) && keys(m.runtime,['version','inventorySha256']) &&
    keys(m.moments,['area','mean','squaredNorm','centeredSquaredNorm']) &&
    Object.values(m.moments).every(Number.isFinite) &&
    [m.degreePower,m.cumulativePower].every(a => Array.isArray(a) && a.length === 65 &&
      a.every(x => Number.isFinite(x) && x >= 0)), 'shape');
  requireValid(m.schema === 'delkhii.relief-harmonics' && m.version === '1.0.0' &&
    m.cutoff === 64 && m.completeDegrees === true && m.length === 4225 && m.encoding === 'Float64LE' &&
    m.file === 'coefficients.f64le' && m.byteLength === 33800 && raw.byteLength === m.byteLength &&
    m.sha256 === coefficientId && m.units === 'm' && m.meanUnits === 'm' && m.powerUnits === 'm^2 sr' &&
    m.convention === 'bumbug.real-orthonormal-phase-free-v1' && m.convention === plan.convention &&
    m.packing === 'l*(l+1)+m' && m.negative === 'sin' && m.positive === 'cos' && m.phase === 'none', 'contract');
  requireValid(m.areaUnits === 'sr' && m.method === 'cell-constant-phi-gauss-legendre' &&
    m.latitude === 'per-band Gauss-Legendre in latitude' && m.longitude === 'analytic cell integral' &&
    m.acceptedOrder === 16, 'integration');
  requireValid(m.runtime.version === '0.4.0' && m.runtime.inventorySha256 === inventoryId &&
    same(m.input,source), 'provenance');
  const view = new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  const coefficients = new Float64Array(m.length);
  for (let i=0; i<m.length; i++) {
    coefficients[i] = view.getFloat64(8*i,true);
    requireValid(Number.isFinite(coefficients[i]),'coefficient');
  }
  const full = createHarmonicSeries(plan,{ maxDegree:64, convention:m.convention, coefficients });
  const power = harmonicDegreePower(full);
  const moments = m.moments;
  requireValid(power.status === 'ok' && m.degreePower.length === 65 && m.cumulativePower.length === 65 &&
    Math.abs(moments.area-area) < 1e-12 && moments.centeredSquaredNorm > 0 &&
    Math.abs(power.mean-moments.mean) < 1e-9 &&
    Math.abs(moments.squaredNorm-power.degreePower[0]-moments.centeredSquaredNorm) < 1e-6,'moments');
  let total = 0;
  for (let i=0; i<=64; i++) {
    const e = power.degreePower[i];
    total += e;
    requireValid(e >= 0 && Math.abs(e-m.degreePower[i]) < 1e-7 &&
      Math.abs(total-m.cumulativePower[i]) < 1e-6 && total < moments.squaredNorm,'power');
  }
  return { full, plan, moments, powers:Array.from(power.degreePower,e => e/area),
    cumulative:m.cumulativePower, sourceId, coefficientId };
}

export async function loadSpectrum(signal) {
  const t = performance.now();
  const metadata = await bytes('spectrum/manifest.json',5038,signal);
  await verify(metadata,manifestId);
  const text = new TextDecoder('utf-8',{fatal:true}).decode(metadata);
  const m = JSON.parse(text);
  requireValid(JSON.stringify(m)+'\n' === text,'canonical JSON');
  const raw = await bytes('spectrum/coefficients.f64le',33800,signal);
  await verify(raw,coefficientId);
  const model = decode(m,raw);
  const verified = performance.now();
  // Use the original verifier and reader, but a fresh input transaction for retry.
  const assets = await Promise.all(Object.entries(source.files).map(async ([name,file]) =>
    [name,await bytes('data/relief/0.1.0/'+name,file.byteLength,signal)]));
  const reader = await prepareRelief(new Map(assets));
  signal?.throwIfAborted();
  return { ...model, reader, loadMs:performance.now()-t, coefficientMs:verified-t };
}

export function prepareWorld(input,L,N) {
  const grid = createRegularHarmonicGrid(input.plan,{longitudes:N,latitudes:N/2+1},
    {maxLongitudes:2048,maxLatitudes:1025,maxSites:2099200,maxCacheBytes:2300000,
      maxEvaluationBytes:17000000,maxWork:300000000});
  const result = prepareHarmonicField(grid,input.full,L);
  if (result.status !== 'ok') throw Error(result.reason);
  return { grid, field:result.field, diagnostics:result.diagnostics };
}

// Only complete prefixes measured against the archived validation.
export const resolutions = new Map([[0,256],[8,256],[32,768],[64,1024]]);
export function reliefField(input,L,layer) {
  const which = ['source','fit','difference'].indexOf(layer);
  requireValid(input && resolutions.has(L) && which >= 0,'selection');
  const { reader, full, moments, powers, cumulative, sourceId, coefficientId, plan } = input;
  const spec = { real:true, sourceId, coefficientId, convention:plan.convention, L, layer };
  const retained = cumulative[L]-cumulative[0];
  const rms = Math.sqrt((moments.squaredNorm-cumulative[L])/area);
  const residual = which === 2;
  function point(ray) {
    const f = reader.sample(ray), g = evaluateHarmonicSeries(full,ray,L);
    return [f,g,Number.isFinite(f) && Number.isFinite(g) ? f-g : null];
  }
  function colour(ray,g) {
    if (which === 1) return g;
    const f = reader.sample(ray);
    if (which === 0) return f;
    return Number.isFinite(f) && Number.isFinite(g) ? f-g : null;
  }
  return { full, spec, L, cutoff:L, layer, residual, powers, mean:moments.mean, rms, point,
    explained:retained/moments.centeredSquaredNorm, colour, direct:which === 0 ? reader.sample : ray=>point(ray)[which],
    label:['f', 'g'+L, 'f − g'+L][which], stops, range:residual ? [-2500,2500] : [-10000,7000],
    norm:[Math.sqrt(moments.centeredSquaredNorm/area),Math.sqrt(retained/area),rms][which] };
}

let world, builds = 0;
export function prepareReliefField(input,spec,preview,qualify,N) {
  const field = reliefField(input,spec.L,spec.layer);
  requireValid(JSON.stringify(field.spec) === JSON.stringify(spec),'identity');
  const { sourceId, coefficientId, convention, L } = spec;
  N ??= preview ? 144 : resolutions.get(L);
  const key = JSON.stringify([sourceId,coefficientId,convention,L,N]);
  const start = performance.now();
  const reused = key === world?.key;
  if (!reused) {
    world = undefined;
    world = { key, ...prepareWorld(input,L,N), build:++builds, gates:new Map() };
  }
  const { field:prepared, grid, build, gates, diagnostics } = world;
  const sample = field.layer === 'source' ? input.reader.sample
    : d => field.colour(d,evaluatePreparedHarmonicField(prepared,d));
  const built = performance.now();
  if (!preview && !gates.has(spec.layer)) gates.set(spec.layer,qualify(field,sample,grid,prepared));
  return { field, sample, gate:preview ? null : gates.get(spec.layer), N, reused, build,
    bytes:diagnostics.fieldBytes+grid.cacheBytes, buildMs:built-start,checkMs:performance.now()-built };
}
