import { COVERAGE, INVENTORY, LAND_COUNTS, NAMES, OUTLINE_COUNTS, SELECTION } from './constants.js';
import { compileExact } from './membership.js';
import { validateDocuments } from './profile.js';
import { canonical, equal, freezeTree, requireThat } from './validation.js';

import { chartRecords, compileIndex } from './index.js';
import { compileCellCache, RETAINED_LIMIT, TEMPORARY_LIMIT } from './cache.js';
export { SELECTION } from './constants.js';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function requiredNames(selection) {
  if (selection !== SELECTION) throw new RangeError('Unknown Earth dataset');
  return NAMES;
}

export function decodeDocument(bytes, path) {
  const source = decoder.decode(bytes);
  if (path === 'NOTICE.txt') return source;
  const document = JSON.parse(source);
  requireThat(source === canonical(document) + '\n', 'canonical UTF-8 JSON for ' + path);
  return document;
}

async function verify(bytes, name) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  requireThat(hex === INVENTORY[name].sha256, 'trusted SHA-256 mismatch for ' + name);
}

export async function prepareBytes(selection, files) {
  const names = requiredNames(selection);
  requireThat(files instanceof Map, 'expected a file map');
  equal([...files.keys()].sort(), names, 'exact file map inventory');
  requireThat(globalThis.crypto?.subtle, 'Web Crypto required');
  const bytes = Object.fromEntries(names.map(name => {
    const input = files.get(name);
    requireThat(input instanceof Uint8Array && input.byteLength === INVENTORY[name].byteLength,
      'trusted byte length mismatch for ' + name);
    return [name, new Uint8Array(input)];
  }));
  await verify(bytes['manifest.json'], 'manifest.json');
  await Promise.all(names.filter(name => name !== 'manifest.json').map(name => verify(bytes[name], name)));

  const documents = Object.fromEntries(names.map(name => [name, decodeDocument(bytes[name], name)]));
  const { features, edges, audit } = validateDocuments(documents);
  const exact = compileExact(features);
  // Reuse the verified parsed snapshot for both classification paths.
  const records = chartRecords(documents['land.geojson']);
  const cache = compileCellCache(records.allEdges, 0.5, exact);
  const index = compileIndex(records, features.map(f => f.id), exact, cache);
  if (index.indexWork.retainedBytes + cache.summary.retainedBytes > RETAINED_LIMIT ||
      Math.max(index.indexWork.temporaryPeakBytes, cache.summary.temporaryPeakBytes) > TEMPORARY_LIMIT) {
    throw new RangeError('Combined geography memory budget');
  }
  return freezeTree({
    manifest: documents['manifest.json'], notice: documents['NOTICE.txt'], provenance: documents['provenance.json'],
    coverage: COVERAGE, landCounts: LAND_COUNTS, outlineCounts: OUTLINE_COUNTS, audit, edges,
    classifyExact: (point, featureId) => exact(point, featureId),
    classifyIndexed: index.classifyIndexed, classifyCached: index.classifyCached,
    cache: cache.summary,
  });
}
