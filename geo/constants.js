export const SELECTION = 'delkhii-earth-110m';
export const SCALE = 10_000_000;
export const COVERAGE = 'natural-earth-110m-land-selected-edition';
export const EXTENT = Object.freeze([-180, -90, 180, 83.64513]);
export const INVENTORY = Object.freeze(Object.fromEntries(Object.entries({
  'land.geojson': [179063, '80a5a52351a0e9ffda331163969952ae0ebca81c32bd832085985015f215c029'],
  'coastline.geojson': [153075, 'd37d4730ee965f54528a800aa77f5861c2a226e04fb7c8e225f883f2e6261d28'],
  'NOTICE.txt': [871, 'a0f309e5dbfa960feb0230e3335569b76e415773712337551a83e68d9adb9674'],
  'provenance.json': [102011, '9f7053fc407c84d9a8d6457fe8ca820a2a6212c64dae2c00c5c29b0204e63aa3'],
  'manifest.json': [4909, 'debe64c66cd80746b3da5e7b28a75a4d18b31d096b3d48b7323c3b7b321025a2'],
}).map(([path, [byteLength, sha256]]) => [path, Object.freeze({ path, byteLength, sha256 })])));
export const NAMES = Object.freeze(Object.keys(INVENTORY).sort());
export const LAND_COUNTS = Object.freeze({
  features: 124, parts: 127, rings: 128, positions: 5143, edges: 5015, shore: 5005, seam: 8, pole: 2,
});
export const OUTLINE_COUNTS = Object.freeze({
  features: 128, parts: 128, positions: 5133, edges: 5005, references: 128,
});
export const GROUPS = Object.freeze([[16, 17], [91, 112], [93, 94]].map(Object.freeze));
export const LAND_SOURCE = 'ne-110m-land';

export function sourceFeature(fid) {
  const group = GROUPS.find(pair => pair.includes(fid));
  return group ? ['ne-land-group-' + group.join('-'), group.indexOf(fid)] : ['ne-land-' + fid, 0];
}
