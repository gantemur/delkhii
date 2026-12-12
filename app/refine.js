import { loadRelief } from '../geo/relief.js';
import { sample, gridCache } from './sampling.js';
import { load } from '../geo/earth.js';
import { prepareEdges, traceShores } from './renderer.js';
import { portFor } from './geometry.js';

const cache = gridCache();
let bundle, edges, job, relief;
const channel = new MessageChannel();
function advance() {
  if (!job) return;
  const { generation, view, iterator, start } = job;
  try {
    const result = iterator.next();
    if (!result.done) {
      channel.port2.postMessage(0);
      return;
    }
    const { pixels, info } = result.value;
    const transfers = pixels ? [pixels.buffer] : [];
    let commands;
    if (view.enabled.outline) {
      const port = portFor(view.frame, view.width, view.height, view.radius);
      const traced = traceShores(edges, port);
      info.trace = traced.summary;
      commands = traced.commands;
      transfers.push(commands.buffer);
    }
    job = null;
    info.workerMs = performance.now() - start;
    self.postMessage({ generation, pixels, info, commands }, transfers);
  } catch (error) {
    job = null;
    self.postMessage({ generation, error: String(error) });
  }
}
channel.port1.onmessage = advance;
self.onmessage = async ({ data }) => {
  if (data.init) {
    try {
      bundle = await load();
      edges = prepareEdges(bundle.edges);
      self.postMessage({ ready: true });
    } catch (error) {
      self.postMessage({ failed: String(error) });
    }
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
      iterator: sample(view, false, bundle, cache, undefined, relief),
      start: performance.now(),
    };
    advance();
  }
};
