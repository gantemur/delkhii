// Fixed metre stops. Interpolate sRGB components, then quantize only once.
export const stops = [
  [-10000, [10, 20, 59]],
  [-6000, [23, 60, 119]],
  [-3500, [34, 112, 163]],
  [-750, [69, 173, 196]],
  [-1, [153, 221, 226]],
  [0, [100, 163, 112]],
  [400, [154, 185, 106]],
  [1000, [216, 198, 126]],
  [2200, [194, 134, 82]],
  [3500, [146, 86, 63]],
  [5000, [216, 194, 178]],
  [7000, [252, 251, 247]],
];
export const ramp =
  'linear-gradient(90deg,' +
  stops.map(([m, rgb]) => 'rgb(' + rgb.join(' ') + ') ' + (100 * (m + 10000)) / 17000 + '%').join(',') +
  ')';

export function elevationPixels({ disc, known, mean, samplesPerCell }, neutral) {
  const pixels = new Uint8ClampedArray(disc.length * 4);
  for (let i = 0; i < disc.length; i++) {
    const n = disc[i],
      valid = known[i];
    if (!n) continue;
    const z = valid ? Math.max(-10000, Math.min(7000, mean[i])) : 0;
    let j = 1;
    while (stops[j][0] < z) j++;
    const [lo, a] = stops[j - 1],
      [hi, b] = stops[j],
      t = (z - lo) / (hi - lo);
    for (let c = 0; c < 3; c++) {
      const color = a[c] + t * (b[c] - a[c]);
      pixels[4 * i + c] = (color * valid + neutral[c] * (n - valid)) / n;
    }
    pixels[4 * i + 3] = (255 * n) / samplesPerCell;
  }
  return pixels;
}
