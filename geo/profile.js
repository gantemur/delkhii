import { COVERAGE, EXTENT, INVENTORY, LAND_COUNTS,
  LAND_SOURCE, OUTLINE_COUNTS, SELECTION } from './constants.js';
import { validateGeometry } from './geometry.js';
import { validateProvenance } from './provenance.js';
import { SOURCES } from './source-identities.js';
import { equal, requireThat } from './validation.js';

const COORDINATES = {
  crs: 'OGC:CRS84', datum: 'WGS84', order: ['longitude', 'latitude'],
  units: 'degrees', latitude: 'geodetic', interpolation: 'chart-linear',
};

const PROJECTION = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.017453292519943295]]';
const TERMS = 'https://www.naturalearthdata.com/about/terms-of-use/';

function checkSources(sources) {
  requireThat(Array.isArray(sources) && sources.length === SOURCES.length, 'source inventory');
  for (const [i, { members, ...identity }] of SOURCES.entries()) {
    const actual = sources[i];
    equal(actual, {
      ...identity, encoding: 'UTF-8', originalCrs: 'EPSG:4326', originalProjectionDeclaration: PROJECTION,
      sourceDataAxisMapping: [2, 1], terms: TERMS,
      members: members.map(([path, byteLength, sha256]) => ({path, byteLength, sha256})),
    }, 'archive and member identity for ' + identity.id);
  }
}

function layer(id, path, geometryTypes, counts) {
  return { ...INVENTORY[path], id, geometryTypes, counts, sourceIds: [LAND_SOURCE],
    coverage: COVERAGE, mediaType: 'application/geo+json', required: true };
}

function checkManifest(manifest, notice) {
  const { schema, schemaVersion, datasetId, datasetVersion, synthetic, coverage, scale } = manifest;
  equal([schema, schemaVersion, datasetId, datasetVersion, synthetic, coverage, scale],
    ['delkhii.earth', '1.0.0', SELECTION, '1.0.0', false, COVERAGE, 110_000_000], 'real version/selection');
  equal(manifest.sourceSemantics,
    'Natural Earth land polygon union, selective representation of inland water. Matching outline is derived here.',
    'real land source semantics');
  equal(manifest.extent, EXTENT, 'manifest extent');
  equal(manifest.coordinates, COORDINATES, 'geodetic coordinate contract');
  equal(manifest.precision, { decimalPlaces: 7, tieRule: 'half-away-from-zero' }, 'storage precision');
  equal(manifest.layers, [
    layer('land', 'land.geojson', ['Polygon', 'MultiPolygon'], LAND_COUNTS),
    layer('coastline', 'coastline.geojson', ['LineString'], OUTLINE_COUNTS),
  ], 'required layer order, roles and artifact identities');
  equal(manifest.notices, INVENTORY['NOTICE.txt'], 'notice reference');
  equal(manifest.provenance, INVENTORY['provenance.json'], 'provenance reference');
  checkSources(manifest.sources);
  equal(manifest.processing, {
    simplification: 'none',
    repairs: [{ fid: 78, omittedSourceEdges: [0, 1, 2], operation: 'fill invalid touching hole' }],
  }, 'processing and repair');
  requireThat(typeof notice === 'string' && notice.endsWith('\n') && [
    'Made with Natural Earth.', TERMS, 'land 4.0.0', 'VERSION.txt reads 4.1.0',
    '4.1.0 comparison coastline is excluded', 'feature 78',
  ].every(phrase => notice.includes(phrase)), 'source attribution');
}

export function validateDocuments(documents) {
  const manifest = documents['manifest.json'];
  checkManifest(manifest, documents['NOTICE.txt']);
  const geometry = validateGeometry(documents['land.geojson'], documents['coastline.geojson']);
  const audit = validateProvenance(documents['provenance.json'], geometry.features);
  return { ...geometry, audit };
}
