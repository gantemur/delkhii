import { canonical, equal } from './validation.js';
import { directionToChart } from './direction.js';

const directory = '../data/relief/0.1.0/';
const manifest = {
  path: 'manifest.json',
  byteLength: 5467,
  sha256: 'ecb3e9af62d82d3060aed196524dd520625d745cc3c9bc576f25d879a448403b',
};
const links = [
  {
    path: 'NOTICE.txt',
    byteLength: 1077,
    sha256: '43f6408dfcb24a356bac57ad6df5c3279fc3ac957622b34911c7b77bb86571a4',
  },
  {
    path: 'relief.i16le',
    byteLength: 2073600,
    sha256: 'eb267da19b1f7ee69e60bab48860a65c297d584159586d2a4e24cbf8a0bc4034',
  },
];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const width = 1440,
  height = 720,
  missing = -32768;
function check(ok, what) {
  if (!ok) throw Error('Invalid relief: ' + what);
}

// The external digest fixes every byte, including the descriptive provenance.
// Check semantics separately before using any field.
function profile(text) {
  const m = JSON.parse(text);
  check(canonical(m) + '\n' === text, 'canonical JSON');
  const { source, statistics, processing, caveats, ...contract } = m;
  equal(
    contract,
    {
      schema: 'gazar.relief',
      schemaVersion: '0.1.0',
      datasetVersion: '0.1.0',
      datasetId: 'etopo2022-v1-60s-surface-quarter-degree',
      synthetic: false,
      reconstruction: 'piecewise-constant',
      grid: {
        width,
        height,
        stepDegrees: 0.25,
        extent: [-180, -90, 180, 90],
        registration: 'cell',
        layout: 'row-major',
        columnOrder: 'west-to-east',
        rowOrder: 'north-to-south',
        edgeOwnership: 'west-north-inclusive',
        longitudePeriodDegrees: 360,
        polePolicy: 'terminal-row-mean',
      },
      coordinates: {
        crs: 'OGC:CRS84',
        datum: 'WGS84',
        latitude: 'geodetic',
        order: ['longitude', 'latitude'],
        units: 'degrees',
      },
      vertical: {
        crs: 'EPSG:3855',
        datum: 'EGM2008',
        positive: 'up',
        quantity: 'surface-or-bathymetric-elevation',
        units: 'm',
        variant: 'ice-surface',
      },
      encoding: {
        byteOrder: 'little-endian',
        nodata: missing,
        offset: 0,
        scale: 1,
        type: 'int16',
        rounding: 'nearest-ties-away-from-zero',
      },
      reduction: {
        areaModel: 'unit-sphere',
        blockColumns: 15,
        blockRows: 15,
        method: 'spherical-area-weighted-mean',
        partialPolicy: 'invalidate',
        sourceReconstruction: 'pixel-constant',
        sourceStepArcseconds: 60,
      },
      coverage: {
        sourceInvalidCount: 0,
        sourceValidAreaSr: 12.56637061435917,
        sourceValidCount: 233280000,
        targetInvalidCount: 0,
        targetValidAreaSr: 12.566370614359172,
        targetValidCount: width * height,
      },
      files: links,
    },
    'relief profile',
  );
  const { publisherTags, retrievedUtc, url, ...input } = source;
  equal(
    input,
    {
      filename: 'ETOPO_2022_v1_60s_N90W180_surface.tif',
      sha256: '9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e',
      bytes: 465969062,
      publisher: 'NOAA National Centers for Environmental Information',
      version: 'ETOPO 2022 v1, 60 arc-second global ice surface',
      datasetDoi: '10.25921/fd45-gt74',
      articleDoi: '10.5194/essd-17-1835-2025',
      license: 'CC0-1.0',
      affine: [-180, 1 / 60, 0, 90, 0, -1 / 60],
      bands: 1,
      width: 21600,
      height: 10800,
      registration: 'Area',
      horizontalCrs: 'EPSG:4326',
      verticalCrs: 'EPSG:3855',
      compoundCrs: 'EPSG:9518',
      dataAxisMapping: [2, 1, 3],
      maskFlags: 8,
      nodata: -99999,
      offset: 0,
      scale: 1,
      positive: 'up',
      units: 'm',
      type: 'Float32',
    },
    'relief source',
  );
  check(
    publisherTags.AREA_OR_POINT === 'Area' &&
      retrievedUtc &&
      url.endsWith('/' + input.filename) &&
      caveats.length === 6 &&
      processing.algorithm === 'gazar-aligned-spherical-relief' &&
      processing.version === '1',
    'provenance',
  );
  equal(statistics.poleRowSums, [-6071640, 4072653], 'polar sums');
  return m;
}

function checkIndex(i, n) {
  if (!Number.isInteger(i) || i < 0 || i >= n) throw RangeError('Invalid cell index');
}
function cellAreaSr(row) {
  checkIndex(row, height);
  const step = Math.PI / height;
  return 2 * step * Math.sin(step / 2) * Math.sin((row + 0.5) * step);
}
function decode(bytes, statistics) {
  check(bytes.byteLength === links[1].byteLength, 'grid size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const codes = new Int16Array(width * height);
  const counts = [0, 0, 0],
    totals = [0, 0, 0, 0, 0],
    corrections = totals.slice();
  function add(i, x) {
    const y = x - corrections[i],
      next = totals[i] + y;
    corrections[i] = next - totals[i] - y;
    totals[i] = next;
  }
  let low = Infinity,
    high = -Infinity,
    minIndex,
    maxIndex;
  for (let r = 0; r < height; r++) {
    const a = cellAreaSr(r),
      signs = [0, 0, 0];
    let sum = 0;
    for (let c = 0; c < width; c++) {
      const i = r * width + c,
        v = view.getInt16(2 * i, true);
      check(v !== missing, 'incomplete coverage');
      codes[i] = v;
      sum += v;
      signs[Math.sign(v) + 1]++;
      if (v < low) {
        low = v;
        minIndex = i;
      }
      if (v > high) {
        high = v;
        maxIndex = i;
      }
    }
    if (r === 0 || r === height - 1) check(sum === statistics.poleRowSums[r === 0 ? 0 : 1], 'polar row');
    signs.forEach((n, i) => {
      counts[i] += n;
      add(i, n * a);
    });
    add(3, width * a);
    add(4, sum * a);
  }
  const area = totals[3],
    mean = totals[4] / area;
  check(Math.abs(area - 4 * Math.PI) < 1e-11 && Math.abs(mean + 2391.5289739498544) < 1e-7, 'integral');
  const s = statistics.encoded;
  for (const [i, name] of ['negative', 'zero', 'positive'].entries()) {
    check(
      counts[i] === s[name].count && Math.abs(totals[i] / area - s[name].areaFraction) < 1e-12,
      'sign distribution',
    );
  }
  equal(s.minimum, { value: -9677, location: [452, 21, -174.625, -23.125] }, 'minimum');
  equal(s.maximum, { value: 6164, location: [218, 1044, 81.125, 35.375] }, 'maximum');
  check(
    low === s.minimum.value &&
      high === s.maximum.value &&
      minIndex === 452 * width + 21 &&
      maxIndex === 218 * width + 1044,
    'extrema',
  );
  return codes;
}

// Correct possible cancellation in the estimate against exact quarter degrees.
function index(x, origin) {
  const i = Math.floor((x - origin) * 4);
  return x < origin + i / 4 ? i - 1 : x >= origin + (i + 1) / 4 ? i + 1 : i;
}
function chart(ray) {
  try {
    return directionToChart(ray);
  } catch (e) {
    if (
      e instanceof RangeError &&
      e.message === 'Direction cannot be resolved from the chart edge at Number precision'
    )
      return null;
    throw e;
  }
}
function reader(codes) {
  function cap(row) {
    let sum = 0;
    for (let i = row * width; i < (row + 1) * width; i++) {
      if (codes[i] === missing) return null;
      sum += codes[i];
    }
    return sum / width;
  }
  const north = cap(0),
    south = cap(height - 1);
  function cell(row, col) {
    checkIndex(row, height);
    checkIndex(col, width);
    const w = -180 + col / 4,
      n = 90 - row / 4,
      z = codes[row * width + col],
      valid = z !== missing;
    return {
      kind: 'cell',
      row,
      col,
      center: [w + 0.125, n - 0.125],
      bounds: [w, n - 0.25, w + 0.25, n],
      areaSr: cellAreaSr(row),
      valid,
      value: valid ? z : null,
    };
  }
  function read(lon, lat, detail) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)
      throw RangeError('Outside chart');
    if (Math.abs(lat) === 90) {
      const value = lat > 0 ? north : south;
      return detail ? { kind: 'pole', latitude: lat, value, valid: value !== null } : value;
    }
    const row = index(-lat, -90),
      col = lon === 180 ? 0 : index(lon, -180);
    if (detail) return cell(row, col);
    const z = codes[row * width + col];
    return z === missing ? null : z;
  }
  function fromRay(ray, detail) {
    const p = chart(ray);
    if (!p) return null;
    return read(p[0] === null && Math.abs(p[1]) === 90 ? 0 : p[0], p[1], detail);
  }
  return Object.freeze({
    cell,
    cellAreaSr,
    lookup: (lon, lat) => read(lon, lat, true),
    metres: (lon, lat) => read(lon, lat, false),
    select: (ray) => fromRay(ray, true),
    sample: (ray) => fromRay(ray, false),
  });
}

async function verify(record, bytes) {
  check(bytes.length === record.byteLength, 'length');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  check(Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('') === record.sha256, 'digest');
}
async function prepare(get) {
  const start = performance.now();
  const raw = await get(manifest);
  const received = performance.now();
  await verify(manifest, raw);
  const metadata = profile(decoder.decode(raw));
  const parsed = performance.now();
  const [notice, binary] = await Promise.all(links.map(get));
  const fetched = performance.now();
  await Promise.all([verify(links[0], notice), verify(links[1], binary)]);
  const credit = decoder.decode(notice);
  const verified = performance.now();
  const grid = reader(decode(binary, metadata.statistics));
  return Object.freeze({
    ...grid,
    notice: credit,
    timings: Object.freeze({
      fetchMs: received - start + fetched - parsed,
      manifestMs: parsed - received,
      linkedHashMs: verified - fetched,
      decodeAuditMs: performance.now() - verified,
      totalMs: performance.now() - start,
      inputBytes: raw.length + notice.length + binary.length,
      decodedBytes: width * height * 2,
    }),
  });
}

// Snapshot caller-owned bytes synchronously, before the first digest yields.
export async function prepareRelief(files) {
  check(files instanceof Map && files.size === 3, 'inventory');
  const snapshot = new Map();
  for (const { path, byteLength } of [manifest, ...links]) {
    const b = files.get(path);
    check(
      b instanceof Uint8Array && b.buffer instanceof ArrayBuffer && b.length === byteLength,
      'input ' + path,
    );
    snapshot.set(path, new Uint8Array(b));
  }
  return prepare((record) => snapshot.get(record.path));
}

async function fetchRecord({ path, byteLength }) {
  const url = new URL(directory + path, import.meta.url);
  const response = await fetch(url, { credentials: 'omit', mode: 'same-origin', redirect: 'error' });
  check(response.ok && response.url === url.href, 'response ' + path);
  const stream = response.body.getReader(),
    bytes = new Uint8Array(byteLength);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      check(offset + value.length <= byteLength, 'oversized ' + path);
      bytes.set(value, offset);
      offset += value.length;
    }
    check(offset === byteLength, 'truncated ' + path);
    return bytes;
  } finally {
    await stream.cancel();
  }
}
let pending;
export function loadRelief() {
  return (pending ??= prepare(fetchRecord));
}
