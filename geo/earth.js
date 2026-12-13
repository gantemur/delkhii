import { prepareBytes, requiredNames, SELECTION } from './bundle.js';

export async function load(observe) {
  const start = performance.now();
  if (!globalThis.isSecureContext) throw new Error('Earth data requires HTTPS or loopback');
  const files = await Promise.all(requiredNames(SELECTION).map(async name => {
    const url = new URL('../data/' + name, import.meta.url);
    const response = await fetch(url, {
      mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) throw new Error('Cannot load ' + name + ' (' + response.status + ')');
    return [name, new Uint8Array(await response.arrayBuffer())];
  }));
  const read = performance.now();
  const earth = await prepareBytes(SELECTION, new Map(files));
  observe?.({ readMs: read - start, verifyParsePrepareMs: performance.now() - read });
  return earth;
}

export function classifier(bundle, mode) {
  if (mode === 'cached') return bundle.classifyCached;
  if (mode === 'indexed') return bundle.classifyIndexed;
  if (mode === 'exact') return bundle.classifyExact;
  throw new RangeError('Unsupported classification mode');
}
