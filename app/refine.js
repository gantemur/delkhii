import { loadSpectrum } from './relief-spectrum.js';
let spectrum, transaction;
import { raster } from './harmonic-raster.js';
import { loadRelief } from '../geo/relief.js';
import { sample, gridCache } from './sampling.js';
import { load } from '../geo/earth.js';
import { prepareEdges, traceShores } from './renderer.js';
import { portFor } from './geometry.js';
import { sampleMap, mapCache } from './map-sampling.js';
import { prepareMapEdges, traceMap } from './map-traces.js';

const cache = gridCache(), flatCache = mapCache();
let bundle, edges, flatEdges, job, relief, tracedMap;
const channel = new MessageChannel();
function advance() {
  if (!job) return;
  const { generation, view, iterator, start, token } = job;
  try {
    if (!job.sample) {
      const result = iterator.next();
      if (!result.done) return channel.port2.postMessage(0);
      job.sample = result.value;
    }
    const { pixels, info } = job.sample;
    const transfers = pixels ? [pixels.buffer] : [];
    let commands;
    if (view.projection) {
      if (view.enabled.outline || view.enabled.grid || view.enabled.curves) {
        const { projection, longitude, latitude, centre, scale, width, height, dpr, enabled } = view;
        const key = JSON.stringify([projection, longitude, latitude, centre, scale, width, height, dpr, enabled]);
        if (tracedMap?.key !== key) {
          job.trace ??= traceMap(view, flatEdges);
          const traced = job.trace.next();
          if (!traced.done) return channel.port2.postMessage(0);
          tracedMap = { key, ...traced.value };
          info.trace = { ...tracedMap.summary, reused: false };
        } else {
          info.trace = { ...tracedMap.summary, traceMs: 0, packMs: 0, reused: true };
        }
        commands = tracedMap.commands.slice();
        transfers.push(commands.buffer);
      }
    } else if (view.enabled.outline) {
      const port = portFor(view.frame, view.width, view.height, view.radius);
      const traced = traceShores(edges, port);
      info.trace = traced.summary;
      commands = traced.commands;
      transfers.push(commands.buffer);
    }
    job = null;
    info.workerMs = performance.now() - start;
    self.postMessage({ generation, job:token, pixels, info, commands }, transfers);
  } catch (error) {
    job = null;
    self.postMessage({ generation, job:token, error: String(error) });
  }
}
channel.port1.onmessage = advance;
self.onmessage = async ({ data }) => {
  if (data.init) {
    try {
      let earthTimings;
      bundle = await load(timing => { earthTimings = timing; });
      const begin = performance.now();
      edges = prepareEdges(bundle.edges);
      flatEdges = prepareMapEdges(bundle.edges);
      self.postMessage({ ready: true, prepareEdgesMs: performance.now() - begin, earthTimings });
    } catch (error) {
      self.postMessage({ failed: String(error) });
    }
  } else if (data.spectrumLoad) {
    const token = data.spectrumLoad;
    transaction?.abort();
    const owner = transaction = new AbortController();
    spectrum = undefined;
    try {
      const next = await loadSpectrum(owner.signal);
      if (owner !== transaction) return;
      spectrum = next;
      self.postMessage({ spectrumReply:token, readyMs:next.loadMs,
        sourceId:next.sourceId, coefficientId:next.coefficientId });
    } catch (err) {
      if (owner === transaction) self.postMessage({ spectrumReply:token, error:String(err) });
    }
  } else if (data.spectrumAbort) {
    transaction?.abort();
    transaction = spectrum = undefined;
  } else if (data.loadRelief) {
    try {
      relief = await loadRelief();
      self.postMessage({ reliefReady: relief.timings });
    } catch (error) {
      self.postMessage({ reliefError: String(error) });
    }
  } else if (data.cancel) {
    if (job?.generation === data.cancel) job = null;
  } else {
    const { view, generation } = data;
    job = {
      view,
      generation,
      token: data.job,
      iterator: view.harmonic?.real ? raster(view,false,undefined,spectrum)
        : view.harmonic ? raster(view,false) : view.projection ? sampleMap(view, false, bundle, flatCache, relief) : sample(view, false, bundle, cache, undefined, relief),
      start: performance.now(),
    };
    advance();
  }
};
