import { SCALE, sourceFeature } from './constants.js';
import { equal, requireThat, samePoint } from './validation.js';

const ZERO = [0n, 1n], ONE = [1n, 1n];
const signOf = (a, b) => a[0] * b[1] - b[0] * a[1];
const keyOf = (...values) => values.join('/');

function fraction(text) {
  requireThat(typeof text === 'string' && /^-?(?:0|[1-9][0-9]*)(?:\/[1-9][0-9]*)?$/.test(text),
    'exact provenance rational with positive denominator');
  const [n, d = '1'] = text.split('/');
  return [BigInt(n), BigInt(d)];
}

function parameterPair(values, reversed) {
  requireThat(Array.isArray(values) && values.length === 2, 'source parameter tuple');
  const [a, b] = values.map(fraction);
  const [low, high] = reversed ? [b, a] : [a, b];
  requireThat(signOf(low, ZERO) >= 0n && signOf(low, high) < 0n && signOf(high, ONE) <= 0n,
    'source parameter interval range/direction');
  return [low, high];
}

function completeCoverage(pieces) {
  let cursor = ZERO;
  for (const { low, high } of pieces) {
    requireThat(signOf(cursor, low) === 0n, 'source parameter coverage gap/overlap');
    cursor = high;
  }
  requireThat(signOf(cursor, ONE) === 0n, 'source parameter must cover through one');
}

function verifyFields(fields, type) {
  requireThat(fields?.featurecla === type && Number.isFinite(fields.min_zoom) &&
    Number.isInteger(fields.scalerank), 'source record attributes');
}

function verifyCounts(counts, holeCount, minimum = 3) {
  requireThat(counts?.parts === 1 && counts.holes === holeCount && counts.paths === holeCount + 1 &&
    Number.isSafeInteger(counts.edges) && counts.edges >= counts.paths * minimum &&
    counts.positions === counts.edges + counts.paths, 'source record inventory');
}

function originalRecords(records, features) {
  requireThat(Array.isArray(records) && records.length === 127, 'land FID inventory');
  const lookup = new Map(features.map(({ id, parts }) => [id, parts]));
  const sourceEdges = new Map();
  const occupied = new Set();
  let mappedEdges = 0, retainedEdges = 0;
  for (const [fid, record] of records.entries()) {
    const [featureId, polygon] = sourceFeature(fid);
    equal([record.fid, record.featureId, record.polygon], [fid, featureId, polygon],
      'land FID/part mapping ' + fid);
    const rings = lookup.get(featureId)[polygon];
    const mapped = keyOf(featureId, polygon);
    requireThat(!occupied.has(mapped), 'duplicate output part mapping');
    occupied.add(mapped);
    verifyFields(record.fields, 'Land');
    verifyCounts(record.sourceCounts, rings.length - 1);
    requireThat(Array.isArray(record.rings) && record.rings.length === rings.length, 'source ring mapping');
    let originalEdgeCount = 0;
    for (const [r, { grid, roles }] of rings.entries()) {
      const tuples = record.rings[r];
      requireThat(Array.isArray(tuples) && tuples.length === roles.length, 'output edge parameter count');
      const grouped = new Map();
      for (const [i, tuple] of tuples.entries()) {
        requireThat(Array.isArray(tuple) && tuple.length === 3 &&
          Number.isSafeInteger(tuple[0]) && tuple[0] >= 0 && tuple[0] < record.sourceCounts.edges,
        'source edge index');
        const [e, a, b] = tuple;
        const [low, high] = parameterPair([a, b], true);
        if (!grouped.has(e)) grouped.set(e, []);
        grouped.get(e).push({ low, high, role: roles[i], start: grid[i], end: grid[i + 1] });
        mappedEdges++;
      }
      const first = fid === 78 ? 3 : 0;
      const last = first + grouped.size - 1;
      for (const [i, [edge]] of tuples.entries()) {
        const next = tuples[(i + 1) % tuples.length][0];
        requireThat(next === edge || next === (edge === first ? last : edge - 1),
          'source edge order against output ring');
      }
      for (let e = first; e <= last; e++) {
        const pieces = grouped.get(e);
        requireThat(pieces, 'missing retained source edge ' + keyOf(fid, r, e));
        pieces.reverse();
        completeCoverage(pieces);
        sourceEdges.set(keyOf(fid, 0, r, e), pieces);
        retainedEdges++;
      }
      originalEdgeCount += grouped.size + first;
    }
    equal(originalEdgeCount, record.sourceCounts.edges, 'complete source edge coverage for FID ' + fid);
  }
  equal([occupied.size, mappedEdges, retainedEdges], [127, 5015, 5012], 'source-to-output inventory');
  return sourceEdges;
}

function validateShortEdges(verification, sourceEdges) {
  const expected = [
    [1, 5, 0, -8], [2, 17, 0, 8], [4, 4, 9, -8], [5, 9, 0, -8], [6, 12, 0, -8],
  ];
  const actual = verification.preservedPreviouslyCollapsedEdges;
  equal(actual, expected.map(([fid, edge, dx, dy]) => ({
    source: [fid, 0, 0, edge], parameter: ['0', '1'],
    outputDirectionGridDelta: [dx, dy], sourceDirectionGridDelta: [dx === 0 ? 0 : -dx, -dy],
  })), 'five short-edge witness records');
  for (const { source, outputDirectionGridDelta } of actual) {
    const pieces = sourceEdges.get(keyOf(...source));
    requireThat(pieces?.length === 1 && pieces[0].role === 'shore', 'retained ordinary short edge');
    const { start, end } = pieces[0];
    equal([end[0] - start[0], end[1] - start[1]], outputDirectionGridDelta, 'actual short-edge grid delta');
  }
}

function validateRepair(repairs, sourceEdges) {
  const [r] = repairs;
  requireThat(repairs.length === 1, 'single FID 78 repair');
  equal([r.sourceFid, r.landMembershipChange, r.sourceEdgesRemoved,
    r.retainedSourceEdges], [
    78, 'fills one tiny hole', [0, 1, 2].map(e => [78, 0, 0, e]),
    Array.from({ length: 10 }, (_, i) => i + 3),
  ], 'FID 78 omission and retention');
  requireThat(r.boundsPass === true && r.remainderContainsFace === true &&
    r.evenOddRawAtFace === false && r.nonzeroRawAtFace === false && r.sameRoundedPoint === true &&
    r.fid95DisjointExactAndGEOS === true && r.independentGEOSValidCycles === true &&
    r.absoluteSphericalAreaSr === 3.733760379264177e-18 &&
    r.symmetricDifferenceEachInterpretationSr === r.absoluteSphericalAreaSr &&
    r.loopExactVertices?.length === 3 && r.loopExactVertices.every(p => p.length === 2),
  'FID 78 review context');
  for (const point of r.loopExactVertices) for (const value of point) fraction(value);
  for (const e of [0, 1, 2]) requireThat(!sourceEdges.has(keyOf(78, 0, 0, e)), 'omitted FID 78 edge');
}

function numeric(rational) {
  return Number(rational[0]) / Number(rational[1]);
}

function roundedGrid([n, d]) {
  const abs = n < 0n ? -n : n;
  return Number((2n * abs * BigInt(SCALE) + d) / (2n * d)) * (n < 0n ? -1 : 1);
}

function readHexDouble(text) {
  const match = /^(-?)0x([01])\.([0-9a-f]{13})p([+-][0-9]+)$/.exec(text);
  requireThat(match, 'source anchor binary coordinate');
  const [, minus, whole, digits, exponent] = match;
  return (minus ? -1 : 1) * Number(BigInt('0x' + whole + digits)) * 2 ** (Number(exponent) - 52);
}

function validateAnchors(anchors, sourceEdges) {
  const sites = [[7, 379], [7, 380], [7, 381], [16, 5], [16, 6], [93, 0], [93, 3], [93, 4],
    [112, 54], [112, 55]];
  equal(anchors.map(({ fidPartRingPosition }) => fidPartRingPosition),
    sites.map(([fid, v]) => [fid, 0, 0, v]), 'reviewed source anchor sites');
  for (const a of anchors) {
    const [fid, , , pos] = a.fidPartRingPosition;
    const canonicalPos = fid === 93 && pos === 4 ? 0 : pos;
    const incoming = fid === 93 && canonicalPos === 0 ? 3 : canonicalPos - 1;
    equal(a.incidentSourceEdges, [incoming, canonicalPos], 'anchor source-edge incidence');
    requireThat(a.fromDoubleHex.length === 2 && a.to.length === 2 && Math.abs(a.to[0]) === 180,
      'anchor normalized chart position');
    const [originalX, originalY] = a.fromDoubleHex.map(readHexDouble);
    requireThat(Math.abs(a.to[0] - originalX) <= 2e-13 && Math.abs(a.to[1] - originalY) <= 2e-13 &&
      a.chartShiftDegrees > 0 && a.chartShiftDegrees <= 2e-13 &&
      a.sphericalShiftDegrees > 0 && a.sphericalShiftDegrees <= 2e-13, 'bounded chart-anchor shift');
    const target = a.to.map(value => Math.round(value * SCALE));
    const before = sourceEdges.get(keyOf(fid, 0, 0, incoming));
    const after = sourceEdges.get(keyOf(fid, 0, 0, canonicalPos));
    requireThat(before && after && samePoint(before.at(-1).start, target) &&
      samePoint(after[0].end, target), 'anchor coordinates correspond to output endpoints');
  }
}

function validateSpecialEdges(special, sourceEdges) {
  const keys = [...sourceEdges].filter(([, pieces]) => pieces.some(piece => piece.role !== 'shore'))
    .map(([key]) => key);
  equal(special.map(record => keyOf(...record.sourceEdge)).sort(), keys.sort(), 'special source cut inventory');
  for (const record of special) {
    const pieces = sourceEdges.get(keyOf(...record.sourceEdge));
    requireThat(record.pieces.length === pieces.length, 'special cut piece count');
    for (const [i, actual] of record.pieces.entries()) {
      const [low, high] = parameterPair(actual.parameterExact, false);
      requireThat(actual.role === pieces[i].role && signOf(low, pieces[i].low) === 0n &&
        signOf(high, pieces[i].high) === 0n, 'special cut piece correspondence');
    }
  }
}

function validateSeamRecords(records, sourceEdges) {
  const groups = [[7], [16, 17], [91, 112], [93, 94]];
  const westEast = [
    [[7, 0, 0, 381], [7, 0, 0, 379]], [[17, 0, 0, 1], [16, 0, 0, 5]],
    [[91, 0, 0, 19], [112, 0, 0, 54]], [[94, 0, 0, 1], [93, 0, 0, 3]],
  ];
  equal(records.map(record => record.sourceFids), groups, 'seam interval source groups');
  for (const [i, record] of records.entries()) {
    const fids = groups[i];
    equal(record.westEastSourceEdges, westEast[i], 'west/east source-cut identity');
    equal(record.intervals.map(interval => interval.role), i === 2 ? ['shore', 'seam', 'shore'] : ['seam'],
      'seam/residual role sequence');
    const [west, east] = record.westEastSourceEdges.map(edge => sourceEdges.get(keyOf(...edge)));
    const orderedEast = [...east].sort((a, b) => a.start[1] - b.start[1]);
    let previous;
    const endpoints = [];
    for (const [j, interval] of record.intervals.entries()) {
      const [a, b] = interval.latitudeRangeExact.map(fraction);
      requireThat(signOf(a, b) < 0n && (!previous || signOf(previous, a) === 0n), 'exact seam latitude coverage');
      if (j === 0) endpoints.push(a);
      endpoints.push(b);
      previous = b;
      equal(interval.latitudeRange, [numeric(a), numeric(b)], 'seam latitude representations');
      const [lo, hi] = [roundedGrid(a), roundedGrid(b)];
      const piece = orderedEast[j];
      requireThat(piece.role === interval.role && samePoint(piece.start, [180 * SCALE, lo]) &&
        samePoint(piece.end, [180 * SCALE, hi]), 'east seam/residual output correspondence');
      if (interval.role === 'seam') {
        requireThat(west.length === 1 && west[0].role === 'seam' &&
          samePoint(west[0].start, [-180 * SCALE, hi]) &&
          samePoint(west[0].end, [-180 * SCALE, lo]), 'west seam output correspondence');
      }
      const expectedSides = interval.role === 'seam' ? westEast[i].map(([fid]) => [fid]) : [[], [112]];
      requireThat(interval.localMembership.length === 3, 'seam neighborhood samples');
      for (const witness of interval.localMembership) {
        equal(witness.landFidsWestEast, expectedSides, 'source-side seam membership');
        requireThat(witness.latitude > numeric(a) && witness.latitude < numeric(b), 'seam neighborhood latitude');
      }
    }
    requireThat(record.endpointNeighborhoods.length === endpoints.length, 'seam endpoint inventory');
    for (const [j, endpoint] of record.endpointNeighborhoods.entries()) {
      const latitude = roundedGrid(endpoints[j]);
      requireThat(signOf(fraction(endpoint.latitudeExact), endpoints[j]) === 0n, 'seam endpoint identity');
      const polar = latitude === -90 * SCALE;
      equal(endpoint.classification, polar ? 'pole; tested separately' : 'shore boundary', 'seam endpoint class');
      equal(endpoint.adjacentIntervalRoles, record.intervals.slice(Math.max(j - 1, 0), j + 1)
        .map(interval => interval.role), 'seam endpoint adjacent roles');
      const incident = endpoint.incidentPhysicalSourceEdges;
      requireThat(incident.length === (polar ? 0 : i === 2 ? 1 : 2) &&
        new Set(incident.map(edge => keyOf(...edge))).size === incident.length,
      'source physical incidence at seam endpoint');
      for (const edge of incident) {
        requireThat(fids.includes(edge[0]) && sourceEdges.get(keyOf(...edge))?.some(({ role, start, end }) =>
          role === 'shore' && [start, end].some(([x, y]) => Math.abs(x) === 180 * SCALE && y === latitude)),
        'physical source endpoint correspondence');
      }
    }
  }
}

export function validateProvenance(provenance, features) {
  const { landRecords, verification, repairs, anchors, pole, specialEdgeParameters, seamIntervals } = provenance;
  const sourceEdges = originalRecords(landRecords, features);
  validateRepair(repairs, sourceEdges);
  validateShortEdges(verification, sourceEdges);
  validateAnchors(anchors, sourceEdges);
  validateSpecialEdges(specialEdgeParameters, sourceEdges);
  validateSeamRecords(seamIntervals, sourceEdges);
  equal([pole.fid, pole.poleEdge, pole.representationsAfter, pole.southPoleInterior,
    pole.noPhysicalPoleOrArtificialMeridianStroke], [7, [7, 0, 0, 380],
    [[180, -90], [0, -90], [-180, -90]], true, true], 'source pole-closure evidence');
  requireThat(pole.bandWitnessLatitude > -90 && pole.bandWitnessLatitude < pole.lowestPhysicalShoreLatitude &&
    Math.round(pole.lowestPhysicalShoreLatitude * SCALE) / SCALE === Math.min(...landRecords[7].rings[0].flatMap(([e]) =>
      sourceEdges.get(keyOf(7, 0, 0, e)).filter(piece => piece.role === 'shore')
        .flatMap(({ start, end }) => [start[1] / SCALE, end[1] / SCALE]))), 'polar band evidence');
  requireThat(verification.positions === 5143 && verification.rounding.decimalPlaces === 7 &&
    verification.rounding.collapses.length === 0 &&
    verification.sphericalArea.total.exportSr === 3.6278960260066677, 'verification inventory and area pin');
  return { landRecords: 127, retainedSourceEdges: sourceEdges.size, mappedChartEdges: 5015,
    anchors: 10, cutSourceEdges: 9,
    shortEdges: 5, repairedFid: 78, omittedSourceEdges: [0, 1, 2] };
}
