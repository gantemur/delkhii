// Phase-free real spherical harmonics, orthonormal in surface area.
export const HARMONIC_CONVENTION = 'bumbug.real-orthonormal-phase-free-v1';
export const HARMONIC_LIMITS = Object.freeze({
  maxDegree: 128, maxPlanBytes: 8 * 1024 * 1024,
  maxEvaluationBytes: 256 * 1024, maxWork: 100000,
});

const typed = Object.getPrototypeOf(Float64Array.prototype);
const arrayType = Object.getOwnPropertyDescriptor(typed,Symbol.toStringTag).get;
const arrayLength = Object.getOwnPropertyDescriptor(typed,'length').get;
const plans = new WeakMap();
const seriesData = new WeakMap();
const UP = 2 ** 800, DOWN = 2 ** -800;
const norm = l => Math.sqrt((2*l+1)/(4*Math.PI));
const row = l => l*(l+1)/2;

function degree(l, max) {
  if (!Number.isInteger(l) || l < 0 || l > max) throw new RangeError('Harmonic degree');
  return l;
}

export function harmonicIndex(l, m) {
  degree(l, HARMONIC_LIMITS.maxDegree);
  if (!Number.isInteger(m) || Math.abs(m) > l) throw new RangeError('Harmonic order');
  return l*(l+1)+m;
}

function getPlan(plan) {
  const data = plans.get(plan);
  if (!data) throw new TypeError('Expected a harmonic plan');
  return data;
}

export function createHarmonicPlan(L, budgets = {}) {
  degree(L, HARMONIC_LIMITS.maxDegree);
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets) ||
      ArrayBuffer.isView(budgets)) throw new TypeError('Expected harmonic budgets');
  const limits = { ...HARMONIC_LIMITS };
  for (const key of Reflect.ownKeys(budgets)) {
    if (!Object.hasOwn(limits,key)) throw new TypeError('Unknown harmonic budget');
    const value = budgets[key];
    if (!Number.isSafeInteger(value) || value < 0 || value > limits[key]) throw new RangeError(key);
    limits[key] = value;
  }
  const size = (L+1)**2, latitudeTerms = row(L+1);
  const planBytes = 16*latitudeTerms;
  const maxEvaluationBytes = 8*Math.max(size,2*(L+1));
  const maxWork = Math.max(latitudeTerms+size,2*size+L+1);
  if (L > limits.maxDegree || planBytes > limits.maxPlanBytes ||
      maxEvaluationBytes > limits.maxEvaluationBytes || maxWork > limits.maxWork) {
    throw new RangeError('Harmonic plan exceeds budget');
  }

  const alpha = new Float64Array(latitudeTerms);
  const beta = new Float64Array(latitudeTerms);
  for (let l = 1; l <= L; l++) {
    const start = row(l);
    alpha[start+l] = Math.sqrt((2*l+1)/(2*l));
    alpha[start+l-1] = Math.sqrt(2*l+1);
    for (let k = 0; k < l-1; k++) {
      const den = l*l-k*k;
      alpha[start+k] = Math.sqrt((4*l*l-1)/den);
      beta[start+k] = Math.sqrt((2*l+1)*((l-1)**2-k*k)/((2*l-3)*den));
    }
  }
  const plan = Object.freeze({ convention:HARMONIC_CONVENTION, maxDegree:L, size,
    latitudeTerms, planBytes, maxEvaluationBytes, maxWork });
  plans.set(plan,{alpha,beta});
  return plan;
}

// Read each component once, including for arrays with accessors.
function ray(d) {
  if (Array.isArray(d) ? d.length !== 3 : !arrayType.call(d) || arrayLength.call(d) !== 3) return null;
  const x = d[0], y = d[1], z = d[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const r = Math.hypot(x,y,z);
  if (Math.abs(r-1) > 64*Number.EPSILON) return null;
  return {x,y,z,r};
}

// Stream one latitude column at a time. Keeping 800 exponent bits in
// reserve protects tiny sectorals during subsequent degree recurrence.
// Both members of a real pair share each latitude value.
function walk({alpha,beta}, {x,y,z,r}, L, onlyOrder, lastDegree, emit) {
  const scale = Math.max(Math.abs(x),Math.abs(y));
  if (!scale) {
    for (let l = lastDegree ? L : 0; l <= L; l++) {
      if (onlyOrder <= 0) emit(l*(l+1), (z < 0 && l%2 ? -1 : 1)*norm(l)*UP);
    }
    return;
  }
  // h = scale * rho/r. Multiply scale last, even for subnormal x,y.
  const a = x/scale, b = y/scale, rho = Math.hypot(a,b);
  const c = a/rho, s = b/rho, u = z/r;
  let co = 1, si = 0, diagonal = norm(0)*UP;
  for (let k = 0; k <= (onlyOrder < 0 ? L : onlyOrder); k++) {
    if (k) {
      diagonal *= alpha[row(k)+k]*(rho/r);
      diagonal *= scale;
      const next = co*c-si*s;
      si = si*c+co*s;
      co = next;
    }
    if (onlyOrder >= 0 && k !== onlyOrder) continue;
    let previous = 0, p = diagonal;
    for (let l = k; l <= L; l++) {
      if (l > k) {
        const j = row(l)+k;
        const next = alpha[j]*u*p-beta[j]*previous;
        previous = p;
        p = next;
      }
      if (lastDegree && l !== L) continue;
      const i = l*(l+1);
      if (!k) emit(i,p);
      else {
        emit(i-k,Math.SQRT2*p*si);
        emit(i+k,Math.SQRT2*p*co);
      }
    }
  }
}

export function harmonicValue(plan,l,m,d) {
  const data = getPlan(plan);
  degree(l,plan.maxDegree);
  const index = harmonicIndex(l,m), v = ray(d);
  if (!v) return null;
  let result = 0;
  walk(data,v,l,Math.abs(m),true,(i,p) => { if (i === index) result = p*DOWN; });
  return Number.isFinite(result) ? result : null;
}

export function harmonicBasis(plan,d,L) {
  const data = getPlan(plan);
  L = degree(L === undefined ? plan.maxDegree : L,plan.maxDegree);
  const v = ray(d);
  if (!v) return null;
  const result = new Float64Array((L+1)**2);
  walk(data,v,L,-1,false,(i,p) => { result[i] = p*DOWN; });
  return result;
}

export function createHarmonicSeries(plan,record) {
  const data = getPlan(plan);
  if (!record || typeof record !== 'object' || record.convention !== HARMONIC_CONVENTION ||
      !('maxDegree' in record)) {
    throw new TypeError('Expected canonical harmonic coefficients');
  }
  const L = degree(record.maxDegree,plan.maxDegree);
  const size = (L+1)**2, input = record.coefficients;
  const array = Array.isArray(input);
  if (!array && arrayType.call(input) !== 'Float64Array') {
    throw new TypeError('Expected an array or Float64Array');
  }
  if ((array ? input.length : arrayLength.call(input)) !== size) throw new RangeError('Harmonic coefficient count');
  const values = new Float64Array(size);
  let firstLarge = size;
  for (let i = 0; i < size; i++) {
    const a = input[i];
    if (!Number.isFinite(a)) throw new TypeError('Expected finite harmonic coefficients');
    values[i] = a;
    if (Math.abs(a) > 2**200 && firstLarge === size) firstLarge = i;
  }
  const series = Object.freeze({ convention:HARMONIC_CONVENTION, maxDegree:L, size });
  seriesData.set(series,{data,values,firstLarge});
  return series;
}

function getSeries(series) {
  const data = seriesData.get(series);
  if (!data) throw new TypeError('Expected a harmonic series');
  return data;
}

export function copyHarmonicCoefficients(series) {
  return getSeries(series).values.slice();
}

// Neumaier compensation retains small terms when the partial sum changes sign.
function add(acc,x) {
  const s = acc.sum, t = s+x;
  acc.error += Math.abs(s) >= Math.abs(x) ? (s-t)+x : (x-t)+s;
  acc.sum = t;
}

// A normalized mode can underflow even when its weighted term is normal.
// Split before multiplying. log2 may round to an adjacent exponent at a
// power of two (including 1024 at MAX_VALUE), so cap the divisor exponent.
// The quotient stays near [1,2] and the scale change itself is exact.
function exponent(x) {
  return Math.min(1023,Math.floor(Math.log2(Math.abs(x))));
}

function weightedSeries({alpha,beta},values,{x,y,z,r},L) {
  const high = {sum:0,error:0}, low = {sum:0,error:0};
  function term(i,p,t,shift,common) {
    const a = values[i];
    if (a === 0 || p === 0 || t === 0) return;
    // A normal column scale can be reused for well-separated top-bin
    // products. Never use an underflowed trial value to rule out a term.
    const scaled = p*t*common;
    if (Math.abs(scaled) >= 2**-150 && Math.abs(a) > 2**200) {
      add(high,scaled*a);
      return;
    }
    const ae = exponent(a), pe = exponent(p), te = exponent(t);
    const m = (a/2**ae)*(p/2**pe)*(t/2**te);
    const e = shift+ae+pe+te;
    // Separate scales leave room for all K products to add, yet keep
    // subnormal outputs normal internally until the final rounding.
    if (e > 0) add(high,m*2**(e-20));
    // Below -1200 even 2^15 aligned terms sum to < 2^-1181.
    else if (e >= -1200) add(low,m*2**(e+800));
  }

  const scale = Math.max(Math.abs(x),Math.abs(y));
  if (!scale) {
    for (let l = 0; l <= L; l++) {
      term(l*(l+1),(z < 0 && l%2 ? -1 : 1)*norm(l),1,0,2**-20);
    }
  } else {
    // Rotate by -pi/2 if Y dominates. Now the small component is always
    // the sine. Apply i^k to undo the rotation on emission.
    const swap = Math.abs(y) > Math.abs(x);
    const major = swap ? y : x, minor = swap ? -x : y;
    const rho = Math.hypot(1,minor/scale);
    const hExp = exponent(scale);
    const h = (scale/2**hExp)*(rho/r);
    const c = (major/scale)/rho;
    // Lift the small member of each parity pair by 600 bits. A product
    // feeding back into the unlifted member then needs the inverse lift.
    // Below this threshold that multiplier is < 2^-1200.
    const liftSin = Math.abs(minor/scale) < 2**-600;
    const s = ((liftSin ? minor*2**600 : minor)/scale)/rho;
    const liftZ = Math.abs(z) < 2**-600;
    const u = (liftZ ? z*2**600 : z)/r;
    let co = 1, si = 0, diagonal = norm(0);
    for (let k = 0; k <= L; k++) {
      if (k) {
        diagonal *= alpha[row(k)+k]*h;
        const next = co*c-si*(liftSin ? 0 : s);
        si = si*c+co*s;
        co = next;
      }
      const column = k*hExp;
      const common = column < -1000 ? 0 : 2**(column-20);
      const phase = swap ? k%4 : 0;
      const cosine = phase === 0 ? co : phase === 1 ? -si : phase === 2 ? -co : si;
      const sine = phase === 0 ? si : phase === 1 ? co : phase === 2 ? -si : -co;
      const cosShift = liftSin && phase%2 ? -600 : 0;
      const sinShift = liftSin && !(phase%2) ? -600 : 0;
      let previous = 0, p = diagonal;
      for (let l = k; l <= L; l++) {
        const lifted = liftZ && (l-k)%2;
        if (l > k) {
          const j = row(l)+k;
          const next = alpha[j]*(liftZ && !lifted ? 0 : u)*p-beta[j]*previous;
          previous = p;
          p = next;
        }
        const shift = column-(lifted ? 600 : 0);
        const i = l*(l+1);
        if (!k) term(i,p,1,shift,lifted ? 0 : common);
        else {
          term(i-k,Math.SQRT2*p,sine,shift+sinShift,lifted || sinShift ? 0 : common);
          term(i+k,Math.SQRT2*p,cosine,shift+cosShift,lifted || cosShift ? 0 : common);
        }
      }
    }
  }

  // Combine at the finer scale when cancellation leaves room for it.
  // At the coarser scale the entire low bin is below one ulp.
  const top = high.sum+high.error;
  if (Math.abs(top) >= 2**180) return top*2**20;
  add(low,top*2**820);
  return (low.sum+low.error)*DOWN;
}

function tiny(x) {
  // Leave guard bits for normalization of a nearly subnormal component.
  return x !== 0 && Math.abs(x) < 2**-1000;
}

export function evaluateHarmonicSeries(series,d,L) {
  const {data,values,firstLarge} = getSeries(series);
  L = degree(L === undefined ? series.maxDegree : L,series.maxDegree);
  const v = ray(d);
  if (!v) return null;
  if (firstLarge < (L+1)**2 || tiny(v.x) || tiny(v.y) || tiny(v.z)) {
    const value = weightedSeries(data,values,v,L);
    return Number.isFinite(value) ? value : null;
  }
  const acc = {sum:0,error:0};
  walk(data,v,L,-1,false,(i,p) => add(acc,p*values[i]));
  const value = (acc.sum+acc.error)*DOWN;
  return Number.isFinite(value) ? value : null;
}

// Use exact binary changes of scale. Both the individual degree and
// the prefix accumulate squares, so a rounded block never feeds the prefix.
function squares() {
  return {sum:0,error:0,scale:2**-512};
}

function square(acc,x) {
  if (!x) return;
  const a = Math.abs(x);
  const scale = a > 2**480 ? 2**512 : a > 2**-64 ? 1 : 2**-512;
  if (scale > acc.scale) {
    const q = acc.scale/scale;
    acc.sum = acc.sum*q*q;
    acc.error = acc.error*q*q;
    acc.scale = scale;
  }
  const y = x/acc.scale;
  const product = y*y;
  add(acc,product);
  if (acc.scale === 2**512 && a < 2**512) {
    // Recover the low part of the square near the overflow boundary
    // (Dekker split). A rounded square alone can hide excess energy.
    const t = (2**27+1)*y, hi = t-(t-y), lo = y-hi;
    add(acc,((hi*hi-product)+2*hi*lo)+lo*lo);
  }
}

function power(acc) {
  // MAX_VALUE / 2^1024 = 1 - 2^-53. Leave a conservative guard
  // for rounding of the correction over at most 16641 positive terms.
  if (acc.scale === 2**512 && (1-2**-53-acc.sum)-acc.error < 2**-70) return NaN;
  return (acc.sum+acc.error)*acc.scale*acc.scale;
}

export function harmonicDegreePower(series) {
  const {values} = getSeries(series);
  const n = series.maxDegree+1;
  const degreePower = new Float64Array(n), cumulativePower = new Float64Array(n);
  const prefix = squares();
  for (let l = 0; l < n; l++) {
    const block = squares();
    let nonzero = false;
    for (let i = l*l; i < (l+1)**2; i++) {
      const x = values[i];
      if (x) nonzero = true;
      square(block,x);
      square(prefix,x);
    }
    degreePower[l] = power(block);
    cumulativePower[l] = power(prefix);
    if (!Number.isFinite(cumulativePower[l]) || !Number.isFinite(degreePower[l])) {
      return {status:'precision-unknown',reason:'power overflow'};
    }
    if (nonzero && degreePower[l] === 0) {
      return {status:'precision-unknown',reason:'power underflow'};
    }
  }
  return {status:'ok',mean:values[0]/Math.sqrt(4*Math.PI),degreePower,cumulativePower};
}

export function zonalValue(plan,l,axis,d) {
  getPlan(plan);
  degree(l,plan.maxDegree);
  const a = ray(axis), b = ray(d);
  if (!a || !b) return null;
  const dot = (a.x/a.r)*(b.x/b.r)+(a.y/a.r)*(b.y/b.r)+(a.z/a.r)*(b.z/b.r);
  if (Math.abs(dot) > 1+8*Number.EPSILON) return null;
  const u = Math.min(1,Math.max(-1,dot));
  if (Math.abs(u) === 1) return u < 0 && l%2 ? -norm(l) : norm(l);
  let previous = 0, p = 1;
  for (let j = 1; j <= l; j++) {
    const next = ((2*j-1)*u*p-(j-1)*previous)/j;
    previous = p;
    p = next;
  }
  return norm(l)*p;
}

export function zonalCoefficients(plan,l,axis) {
  const data = getPlan(plan);
  degree(l,plan.maxDegree);
  const v = ray(axis);
  if (!v) return null;
  const coefficients = new Float64Array(2*l+1), factor = DOWN/norm(l);
  walk(data,v,l,-1,true,(i,p) => { coefficients[i-l*l] = p*factor; });
  return {convention:HARMONIC_CONVENTION,degree:l,coefficients};
}

// Internal grid operations. Keep the private factor and coefficient tables
// inside this module. Only the requested prefix leaves as a defensive copy.
export function harmonicPlanDegree(plan) {
  getPlan(plan);
  return plan.maxDegree;
}

export function harmonicSeriesDegree(series) {
  getSeries(series);
  return series.maxDegree;
}

export function copySeriesPrefix(series,L) {
  return getSeries(series).values.slice(0,(L+1)**2);
}

// One north-to-south grid row, triangular by degree and unsigned order.
// Keep 480 bits of headroom for tiny sectorals until after weighting.
export function fillLatitude(plan,u,L,out,h=Math.sqrt((1-u)*(1+u))) {
  const {alpha,beta} = getPlan(plan);
  let diagonal = norm(0)*2**480;
  for (let k = 0; k <= L; k++) {
    if (k) diagonal *= alpha[row(k)+k]*h;
    let p = diagonal, previous = 0;
    for (let l = k; l <= L; l++) {
      const j = row(l)+k;
      if (l > k) {
        const next = alpha[j]*u*p-beta[j]*previous;
        previous = p;
        p = next;
      }
      out[j] = k ? Math.SQRT2*p : p;
    }
  }
}

// Internal direction validation shared with the low degree families.
export function harmonicDirection(d) {
  const v = ray(d);
  return v && [v.x/v.r,v.y/v.r,v.z/v.r];
}
