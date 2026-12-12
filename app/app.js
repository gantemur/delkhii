import { loadRelief } from '../geo/relief.js';
import { ramp } from './elevation.js';
import { directionAt } from '../vendor/bumbug/index.js';
import { classifier, load } from '../geo/earth.js';
import { sample, membership, gridCache, colors } from './sampling.js';
import { DEG, portFor, frameAt, coordinates } from './geometry.js';
import { cameraAt, DEFAULT_CAMERA, MAX_SCALE, MIN_SCALE, rotate, zoom } from './camera.js';
import { syntheticLayers as layers } from './layers.js';
import { createRenderer } from './renderer.js';
import { translations } from './text.js';

const choice = document.querySelector('#base');
const reliefLegend = document.querySelector('#relief-legend');
reliefLegend.querySelector('.gradient').style.background = ramp;
let relief, reliefFailure, loadingRelief;
const canvas = document.querySelector('#globe');
const surface = document.querySelector('#surface');
const zoomIn = document.querySelector('#zoom-in');
const zoomOut = document.querySelector('#zoom-out');
const readout = {
  latitude: document.querySelector('#latitude'),
  longitude: document.querySelector('#longitude'),
  value: document.querySelector('#field-value'),
};

const render = createRenderer(canvas);
const enabled = { grid: true, curves: false, elevation: false, field: false, land: true, outline: true };
let camera = DEFAULT_CAMERA;
let selection = frameAt(0, 0).n;
let language = 'mn';
let labels = translations.mn;
let renderPending = false;
let renderedDpr = devicePixelRatio;

for (const [index, name] of ['negative', 'zero', 'positive'].entries()) {
  document.documentElement.style.setProperty(`--${name}`, `rgb(${colors[index].join(' ')})`);
}

function radiusFor(width, height) {
  return Math.max(1, (Math.min(width, height) / 2 - 16) * camera.scale);
}
const status = document.querySelector('#status');
const cache = gridCache();
const mode = 'cached';
let bundle,
  worker,
  timer,
  active = 0,
  revision = 0;
let phase = 'loading',
  partial = false;

function message(key) {
  phase = key;
  status.textContent =
    key === 'preview' && enabled.outline
      ? labels.pending
      : key === 'settled' && partial
        ? labels.incomplete
        : (labels[key] ?? '');
  status.hidden = !status.textContent;
}
function cancel() {
  clearTimeout(timer);
  if (active) {
    worker.postMessage({ cancel: active });
    active = 0;
  }
}
function fail(error) {
  cancel();
  worker?.terminate();
  worker = null;
  bundle = null;
  choice.disabled = true;
  canvas.width = canvas.width;
  document.querySelector('#source').hidden = true;
  document.querySelector('#unknown').hidden = true;
  message('error');
  status.title = String(error);
  updateReadout();
}
function paint(view, result, next) {
  render(view, result);
  partial = Boolean(result.info.trace?.gaps);
  document.querySelector('#unknown').hidden = !result.info.unknown;
  document.querySelector('#legend').hidden = !view.enabled.land && !result.info.unknown;
  message(next);
}

function settle(view, generation) {
  if (generation !== revision || !bundle) return;
  active = generation;
  worker.onmessage = ({ data }) => {
    if (data.generation !== revision || data.generation !== active) return;
    active = 0;
    try {
      if (data.error) throw new Error(data.error);
      paint(view, data, 'settled');
    } catch (error) {
      fail(error);
    }
  };
  worker.postMessage({ view, generation });
}
function invalidate() {
  revision++;
  cancel();
  if (!bundle || renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    if (!bundle || (enabled.elevation && !relief)) return;
    try {
      const { width, height } = canvas.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const radius = radiusFor(width, height);
      // Once the disc encloses the rectangle a larger hit target has no effect.
      surface.style.setProperty('--diameter', Math.min(2 * radius, Math.hypot(width, height) + 2) + 'px');
      renderedDpr = devicePixelRatio;
      const view = {
        width,
        height,
        radius,
        dpr: renderedDpr,
        k: 1,
        mode,
        frame: frameAt(camera.longitude, camera.latitude),
        enabled: { ...enabled },
        selection,
        labels,
      };
      const result = sample(view, true, bundle, cache, undefined, relief).next();
      if (!result.done) throw Error('Incomplete preview');
      paint(view, result.value, 'preview');
      const generation = revision;
      timer = setTimeout(() => settle(view, generation), 130);
    } catch (error) {
      fail(error);
    }
  });
}

async function start() {
  try {
    worker = new Worker(new URL('./refine.js', import.meta.url), { type: 'module' });
    const ready = new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(Error(event.message));
      worker.onmessage = ({ data }) => (data.ready ? resolve() : reject(Error(data.failed)));
      worker.postMessage({ init: true });
    });
    const [earth] = await Promise.all([load(), ready]);
    worker.onerror = (event) => fail(event.message);
    bundle = earth;
    choice.disabled = false;
    document.querySelector('#source').hidden = false;
    document.querySelector('#source-info').textContent = earth.notice;
    updateReadout();
    invalidate();
  } catch (error) {
    fail(error);
  }
}

const dialog = document.querySelector('#metadata');
document.querySelector('#about').addEventListener('click', () => dialog.showModal());
for (const name of ['manifest', 'provenance']) {
  document.querySelector('#' + name).addEventListener('toggle', (event) => {
    const el = event.target;
    el.querySelector('pre').textContent = el.open && bundle ? JSON.stringify(bundle[name], null, 2) : '';
  });
}
function updateReadout() {
  const { longitude, latitude } = coordinates(selection);
  const angle = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const value = new Intl.NumberFormat(language, {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
    signDisplay: 'exceptZero',
  });
  const formatAngle = (radians) => `${angle.format(Math.abs(radians) < 0.005 * DEG ? 0 : radians / DEG)}°`;
  readout.latitude.textContent = formatAngle(latitude);
  readout.longitude.textContent = longitude === null ? labels.undefinedLongitude : formatAngle(longitude);
  document.querySelector('#value-label').textContent = enabled.field ? labels.value : labels.surface;
  readout.value.removeAttribute('title');
  const rawMean = document.querySelector('#raw-mean');
  rawMean.hidden = true;
  if (enabled.elevation) {
    const selected = relief?.select(selection);
    document.querySelector('#value-label').textContent =
      selected?.kind === 'pole' ? labels.polar : labels.mean;
    readout.value.textContent = selected?.valid
      ? new Intl.NumberFormat(language, { maximumFractionDigits: 2, useGrouping: false }).format(
          selected.value,
        ) + ' m'
      : relief || reliefFailure
        ? labels.unknown
        : '…';
    if (selected?.valid) {
      readout.value.title = String(selected.value) + ' m';
      rawMean.textContent = document.querySelector('#value-label').textContent + ' · ' + readout.value.title;
      rawMean.hidden = false;
    }
  } else if (enabled.field) readout.value.textContent = value.format(layers.field.sample(selection));
  else if (!bundle) readout.value.textContent = '…';
  else {
    const hit = membership(classifier(bundle, mode))(selection);
    readout.value.textContent = hit === null ? labels.unknown : hit ? labels.land : labels.water;
  }
}

function setCamera(next) {
  camera = next;
  zoomIn.disabled = camera.scale === MAX_SCALE;
  zoomOut.disabled = camera.scale === MIN_SCALE;
  invalidate();
}

function pick(point) {
  if (!point) return;
  selection = point;
  updateReadout();
  invalidate();
}

function pickAt(clientX, clientY) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const radius = radiusFor(width, height);
  const frame = frameAt(camera.longitude, camera.latitude);
  pick(directionAt(portFor(frame, width, height, radius), clientX - left, clientY - top));
}

function reset() {
  setCamera(DEFAULT_CAMERA);
  pick(frameAt(camera.longitude, camera.latitude).n);
}

function setLanguage(next) {
  language = next;
  labels = translations[next];
  message(phase);
  document.documentElement.lang = next;
  document.title = labels.title;
  for (const element of document.querySelectorAll('[data-text]')) {
    element.textContent = labels[element.dataset.text];
  }
  for (const element of document.querySelectorAll('[data-label]')) {
    element.setAttribute('aria-label', labels[element.dataset.label]);
  }
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === next));
  }
  updateReadout();
  invalidate();
}

for (const button of document.querySelectorAll('[data-language]')) {
  button.addEventListener('click', () => setLanguage(button.dataset.language));
}
function beginRelief() {
  const ready = new Promise((resolve, reject) => {
    const receive = ({ data }) => {
      if (!data.reliefReady && !data.reliefError) return;
      worker.removeEventListener('message', receive);
      if (data.reliefReady) resolve();
      else reject(Error(data.reliefError));
    };
    worker.addEventListener('message', receive);
    worker.postMessage({ loadRelief: true });
  });
  return Promise.all([loadRelief(), ready])
    .then(
      ([grid]) => {
        relief = grid;
        document.querySelector('#relief-info').textContent = grid.notice;
      },
      (error) => {
        reliefFailure = error;
      },
    )
    .then(() => {
      if (bundle && enabled.elevation) changeBase();
    });
}
function changeBase() {
  enabled.land = choice.value === 'geography';
  enabled.field = choice.value === 'analytic';
  enabled.elevation = choice.value === 'elevation';
  document.querySelector('.scale').hidden = !enabled.field;
  reliefLegend.hidden = !enabled.elevation;
  document.querySelector('#relief-credit').hidden = !enabled.elevation;
  document.querySelector('#legend').hidden = !enabled.land;
  document.querySelector('#unknown').hidden = true;
  for (const el of document.querySelectorAll('.key span:not(#unknown)')) el.hidden = !enabled.land;
  canvas.width = canvas.width;
  status.title = '';
  message('loading');
  updateReadout();
  invalidate();
  if (enabled.elevation && !relief) {
    if (reliefFailure) {
      status.title = String(reliefFailure);
      message('reliefError');
    } else loadingRelief ??= beginRelief();
  }
}
choice.addEventListener('change', changeBase);
for (const layer of ['grid', 'outline', 'curves']) {
  const control = document.querySelector('#' + layer);
  control.addEventListener('change', () => {
    enabled[layer] = control.checked;
    invalidate();
  });
}
document.querySelector('#reset').addEventListener('click', reset);
zoomIn.addEventListener('click', () => setCamera(zoom(camera, 1.25)));
zoomOut.addEventListener('click', () => setCamera(zoom(camera, 1 / 1.25)));

// Preserve exact integral-degree steps when starting on that lattice.
// Dragged angles off the lattice keep their original fractional offset.
function keyStep(angle, delta, wrap) {
  const degrees = Math.round(angle / DEG);
  if (angle !== degrees * DEG) return angle + delta * DEG;
  const next = degrees + delta;
  return (wrap ? ((next + 540) % 360) - 180 : next) * DEG;
}

function step(east, north) {
  setCamera(
    cameraAt(keyStep(camera.longitude, east, true), keyStep(camera.latitude, north, false), camera.scale),
  );
}

const keys = {
  ArrowLeft: () => step(-10, 0),
  ArrowRight: () => step(10, 0),
  ArrowUp: () => step(0, 10),
  ArrowDown: () => step(0, -10),
  '+': () => zoomIn.click(),
  '=': () => zoomIn.click(),
  '-': () => zoomOut.click(),
  Home: reset,
  Enter: () => pick(frameAt(camera.longitude, camera.latitude).n),
};
surface.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || !Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  keys[event.key]();
});

surface.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
    const delta = Math.max(-500, Math.min(500, event.deltaY * unit));
    setCamera(zoom(camera, Math.exp(-delta * 0.0015)));
  },
  { passive: false },
);

const pointers = new Map();
let moved = false;

function distance() {
  const [a, b] = pointers.values();
  return Math.hypot(a.x - b.x, a.y - b.y);
}

surface.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || pointers.size === 2) return;
  moved = pointers.size > 0;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  surface.setPointerCapture(event.pointerId);
});

surface.addEventListener('pointermove', (event) => {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const current = { x: event.clientX, y: event.clientY };
  if (pointers.size === 2) {
    const before = distance();
    pointers.set(event.pointerId, current);
    const after = distance();
    if (before > 0 && after > 0) setCamera(zoom(camera, after / before));
    return;
  }

  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  if (!moved && Math.hypot(dx, dy) < 4) return;
  moved = true;
  pointers.set(event.pointerId, current);
  const { width, height } = canvas.getBoundingClientRect();
  const radiansPerPixel = 1 / radiusFor(width, height);
  setCamera(rotate(camera, -dx * radiansPerPixel, dy * radiansPerPixel));
});

surface.addEventListener('pointerup', (event) => {
  if (!pointers.delete(event.pointerId)) return;
  if (!moved) pickAt(event.clientX, event.clientY);
});

function cancelGesture(event) {
  if (!pointers.has(event.pointerId)) return;
  const active = [...pointers.keys()];
  pointers.clear();
  for (const id of active) {
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }
}

surface.addEventListener('pointercancel', cancelGesture);
surface.addEventListener('lostpointercapture', cancelGesture);

new ResizeObserver(invalidate).observe(canvas);
function watchDpr() {
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
    'change',
    () => {
      invalidate();
      watchDpr();
    },
    { once: true },
  );
}
watchDpr();
// Some display changes update devicePixelRatio before emitting a media-query event.
setInterval(() => {
  if (!document.hidden && devicePixelRatio !== renderedDpr) invalidate();
}, 500);
setLanguage('mn');
start();
