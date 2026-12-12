// The chart endpoints and all supported dyadic boundaries are exactly
// representable. Closed ranges include both cells at an interior line.
export function locate(value, origin, scale, count) {
  let bin = Math.min(count - 1, Math.max(0, Math.floor((value - origin) * scale)));
  if (value < origin + bin / scale) bin--;
  else if (bin + 1 < count && value >= origin + (bin + 1) / scale) bin++;
  return bin;
}

export function closedStart(value, origin, scale, count) {
  const bin = locate(value, origin, scale, count);
  return bin > 0 && value === origin + bin / scale ? bin - 1 : bin;
}
