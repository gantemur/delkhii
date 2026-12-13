import {
  HARMONIC_CONVENTION, harmonicPlanDegree, harmonicSeriesDegree, copySeriesPrefix, fillLatitude,
} from './harmonics.js';

export const HARMONIC_GRID_LIMITS = Object.freeze({
  maxLatitudes:512, maxLongitudes:2048, maxSites:4000000,
  maxCacheBytes:128*2**20, maxEvaluationBytes:128*2**20, maxWork:2**30,
});

const kind = 'gauss-legendre-uniform-longitude';
const grids = new WeakMap();
const { PI, abs, sqrt, min, max } = Math;
const AREA = 4*PI, ROOT_AREA = sqrt(AREA);
const DOWN = 2**-480;
const STEPS = 16;
const typed = Object.getPrototypeOf(Float64Array.prototype);
const tag = Object.getOwnPropertyDescriptor(typed,Symbol.toStringTag).get;
const length = Object.getOwnPropertyDescriptor(typed,'length').get;

function state(grid) {
  const data = grids.get(grid);
  if (!data) throw new TypeError('Expected a Gaussian harmonic grid');
  return data;
}

function count(value,limit,minimum=0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > limit) {
    throw new RangeError('Harmonic grid dimension, cutoff or budget');
  }
  return value;
}

function record(o,keys) {
  if (!o || typeof o !== 'object' || Array.isArray(o) || ArrayBuffer.isView(o) ||
      Reflect.ownKeys(o).some(k=>!Object.hasOwn(keys,k))) {
    throw new TypeError('Expected harmonic grid options');
  }
}

function cost(n,N,L) {
  const F = 2*L+1, K = (L+1)**2, T = (L+1)*(L+2)/2, S = n*N;
  const transform = S*F+n*(K+T+2*F);
  const analysisWork = transform+6*S+4*K;
  const synthesisWork = transform+2*S+3*K;
  const analysisBytes = 8*(S+2*K+T);
  const synthesisBytes = 8*(S+K+T+F);
  return { F,K,T,analysisWork,synthesisWork,analysisBytes,synthesisBytes,
    metricsWork:analysisWork+synthesisWork+5*S+6*K,
    metricsBytes:analysisBytes+synthesisBytes };
}

// Bonnet's recurrence and its derivative, evaluated together.
function legendre(n,x) {
  let p = 1, prev = 0, d = 0, dp = 0;
  for (let l = 1; l <= n; l++) {
    const a = (2*l-1)*x;
    const next = (a*p-(l-1)*prev)/l;
    const derivative = ((2*l-1)*p+a*d-(l-1)*dp)/l;
    prev = p;
    p = next;
    dp = d;
    d = derivative;
  }
  return {p,d};
}

function rule(n,u,weights) {
  let iterations = 0, maxRootResidual = 0;
  for (let i = 0; i < Math.ceil(n/2); i++) {
    const j = n-1-i;
    let x = i===j ? 0 : Math.cos(PI*(i+.75)/(n+.5));
    let converged = false;
    for (let step = 0; step < STEPS; step++) {
      const {p,d} = legendre(n,x);
      iterations++;
      const delta = p/d;
      x -= delta;
      if (!(x>=0 && x<1)) return null;
      if (abs(delta)<=2*Number.EPSILON) { converged=true; break; }
    }
    if (!converged || (i!==j && x===0) || (i && x>=u[i-1])) return null;
    const {p,d} = legendre(n,x);
    const w = 2/((1-x)*(1+x)*d*d);
    maxRootResidual = max(maxRootResidual,abs(p));
    if (!(w>0 && Number.isFinite(w) && abs(p/d)<=4*Number.EPSILON &&
          abs(p)<=2e-11 && (i!==j || x===0))) return null;
    u[i] = x;
    u[j] = i===j ? 0 : -x;
    weights[i] = weights[j] = w;
  }

  // Mirror pairs cancel every odd moment. Check all even moments,
  // including the weight sum, before allowing the grid to escape.
  const moments = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const square = u[i]*u[i];
    let value = weights[i];
    for (let j = 0; j < n; j++) {
      moments[j] += value;
      value *= square;
    }
  }
  let maxMomentError = 0;
  for (let j = 0; j < n; j++) {
    maxMomentError = max(maxMomentError,abs(moments[j]-2/(2*j+1)));
  }
  if (!(maxMomentError<=2e-11)) return null;
  return {iterations,maxRootResidual,maxMomentError,weightSum:moments[0]};
}

// Internal uniform-longitude table shared by both grid geometries.
export function longitudeTable(N,M) {
  const F = 2*M+1;
  const longitudes = new Float64Array(N);
  const trig = new Float64Array(N*F);
  for (let j = 0; j < N; j++) {
    longitudes[j] = -PI+2*PI*j/N;
    trig[M*N+j] = 1;
    for (let k = 1; k <= M; k++) {
      // Reduce in integer half-turn units. Preserve the cardinal zeros.
      let t = (k*(2*j-N))%(2*N);
      if (t>N) t -= 2*N;
      if (t< -N) t += 2*N;
      trig[(M+k)*N+j] = 2*abs(t)===N ? 0 : Math.cos(PI*t/N);
      trig[(M-k)*N+j] = t%N===0 ? 0 : Math.sin(PI*t/N);
    }
  }
  return {longitudes,trig};
}

export function createGaussLegendreGrid(plan,dimensions,budgets={}) {
  const degree = harmonicPlanDegree(plan);
  record(dimensions,{latitudes:0,longitudes:0});
  record(budgets,HARMONIC_GRID_LIMITS);
  const limits = {...HARMONIC_GRID_LIMITS};
  for (const key of Reflect.ownKeys(budgets)) limits[key] = count(budgets[key],limits[key]);
  const n = count(dimensions.latitudes,limits.maxLatitudes,1);
  const N = count(dimensions.longitudes,limits.maxLongitudes,1);
  const size = count(n*N,limits.maxSites);
  const M = min(degree,n-1,Math.floor((N-1)/2));
  const {F,metricsWork,metricsBytes} = cost(n,N,M);
  const cacheBytes = count(8*(2*n+N+N*F),limits.maxCacheBytes);
  const maxEvaluationBytes = count(metricsBytes,limits.maxEvaluationBytes);
  const constructionWork = Math.ceil(n/2)*((STEPS+1)*2*n+STEPS+4)+n*n+2*n+N*(1+F);
  const maxWork = count(max(metricsWork,constructionWork),limits.maxWork);

  const u = new Float64Array(n), weights = new Float64Array(n);
  const checks = rule(n,u,weights);
  if (!checks) return null;
  const {longitudes,trig} = longitudeTable(N,M);
  const grid = Object.freeze({convention:HARMONIC_CONVENTION,kind,
    latitudes:n,longitudes:N,size,maxDegree:M,cacheBytes,maxEvaluationBytes,
    maxWork,constructionWork,constructionScratchBytes:8*n,...checks});
  grids.set(grid,{plan,u,weights,longitudes,trig});
  return grid;
}

export function copyHarmonicGridNodes(grid) {
  const {u,weights,longitudes} = state(grid);
  return {u:u.slice(),weights:weights.slice(),longitudes:longitudes.slice()};
}

const unknown = reason => ({status:'precision-unknown',reason});
const supported = x => x===0 || (abs(x)>=2**-1022 && abs(x)<=2**400);

function snapshot(values,S) {
  const array = Array.isArray(values);
  if ((!array && tag.call(values)!=='Float64Array') || 'mask' in values) {
    throw new TypeError('Expected unmasked numeric samples');
  }
  if ((array ? values.length : length.call(values))!==S) throw new RangeError('Sample count');
  const samples = new Float64Array(S);
  let lo = Infinity, hi = -Infinity, valid = true;
  for (let i = 0; i < S; i++) {
    if (array && !Object.hasOwn(values,i)) throw new TypeError('Missing sample');
    const x = values[i];
    if (!Number.isFinite(x)) throw new TypeError('Expected finite samples');
    if (!supported(x)) valid = false;
    samples[i] = x;
    lo = min(lo,x);
    hi = max(hi,x);
  }
  // Sterbenz subtraction in a narrow, same-sign band. Keep the mean
  // offset separate so a fraction of an ulp at a large DC is retained.
  const shift = (lo>0 && hi<=2*lo) || (hi<0 && lo>=2*hi) ? lo : 0;
  return valid ? {samples,shift} : null;
}

function accumulator() {
  return {sum:0,error:0,nonzero:false};
}

function add(acc,x) {
  const s = acc.sum, t = s+x;
  acc.error += abs(s)>=abs(x) ? (s-t)+x : (x-t)+s;
  acc.sum = t;
}

const total = acc => acc.sum+acc.error;

// All accepted inputs have magnitude <= 2^400. The 64-bit lift on
// each factor protects even a subnormal squared norm through summation.
const UP = 2**64;
function square(acc,x,w=1) {
  if (x!==0) acc.nonzero = true;
  const a = x*UP;
  add(acc,w*(a*a));
}

function energy(acc) {
  const value = total(acc)*2**-128;
  return value===0 && acc.nonzero ? NaN : value;
}

function measure(grid,{weights},{samples,shift}) {
  const N = grid.longitudes, step = 2*PI/N;
  const area = accumulator(), sum = accumulator(), norm = accumulator(), centered = accumulator();
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i]*step;
    add(area,N*w);
    for (let j = i*N; j < (i+1)*N; j++) {
      add(sum,w*((samples[j]-shift)*UP));
      square(norm,samples[j],w);
    }
  }
  const offset = total(sum)/total(area)/UP;
  for (let i = 0; i < weights.length; i++) {
    for (let j = i*N; j < (i+1)*N; j++) {
      square(centered,(samples[j]-shift)-offset,weights[i]*step);
    }
  }
  const moments = {area:total(area),mean:shift+offset,
    squaredNorm:energy(norm),centeredSquaredNorm:energy(centered)};
  return Object.values(moments).every(Number.isFinite) ? moments : null;
}

function diagnostics(grid,L,operation) {
  const {latitudes:n,longitudes:N} = grid;
  const c = cost(n,N,L);
  return {method:kind,cutoff:L,sites:grid.size,work:c[operation+'Work'],
    evaluationBytes:c[operation+'Bytes'],fourierTerms:grid.size*c.F,latitudeTerms:n*c.K};
}

// Longitude sums first. Subtracting a known constant leaves every
// non-DC integral unchanged by exactness of the rule on the basis.
function project(grid,data,{samples,shift},moments,L) {
  const {plan,u,weights,trig} = data;
  const {longitudes:N,maxDegree:M} = grid;
  const K = (L+1)**2;
  const out = new Float64Array(K), correction = new Float64Array(K);
  const row = new Float64Array((L+1)*(L+2)/2);
  const sum = accumulator();
  for (let i = 0; i < u.length; i++) {
    fillLatitude(plan,u[i],L,row);
    for (let m = -L; m <= L; m++) {
      const k = abs(m), base = (M+m)*N;
      sum.sum = sum.error = 0;
      for (let j = 0; j < N; j++) {
        add(sum,((samples[i*N+j]-shift)*UP)*trig[base+j]);
      }
      const g = total(sum)*(weights[i]*(2*PI/N));
      for (let l = k; l <= L; l++) {
        const a = l*(l+1)+m;
        const x = row[l*(l+1)/2+k]*g;
        const s = out[a], t = s+x;
        correction[a] += abs(s)>=abs(x) ? (s-t)+x : (x-t)+s;
        out[a] = t;
      }
    }
  }
  out[0] = moments.mean*ROOT_AREA;
  for (let j = 1; j < K; j++) {
    const coefficient = out[j]+correction[j];
    out[j] = coefficient*2**-544;
    if (!Number.isFinite(out[j]) || (coefficient!==0 && out[j]===0)) return null;
  }
  return out;
}

export function analyzeHarmonicGrid(grid,values,L) {
  const data = state(grid);
  L = L===undefined ? grid.maxDegree : count(L,grid.maxDegree);
  const source = snapshot(values,grid.size);
  if (!source) return unknown('sample range');
  const moments = measure(grid,data,source);
  if (!moments) return unknown('source norm range');
  const coefficients = project(grid,data,source,moments,L);
  if (!coefficients) return unknown('coefficient range');
  return {status:'ok',method:kind,record:{convention:HARMONIC_CONVENTION,maxDegree:L,coefficients},
    moments,diagnostics:diagnostics(grid,L,'analysis')};
}

// The inverse pass keeps the latitude lift until the final site sum.
// One signed amplitude per order is sufficient, independent of row count.
// The regular grid includes the two poles. Gaussian nodes remain strictly
// interior, with the original complement computed from their abscissae.
export function reconstruct(grid,{plan,u,trig,latitudes},coefficients,L,unscale=1) {
  const {longitudes:N,maxDegree:M} = grid;
  const row = new Float64Array((L+1)*(L+2)/2);
  const amplitude = new Float64Array(2*L+1), out = new Float64Array(grid.size);
  const sum = accumulator();
  const last = grid.latitudes-1;
  for (let i = 0; i <= last; i++) {
    if (latitudes && (i===0 || i===last)) {
      sum.sum = sum.error = 0;
      for (let l = 0; l <= L; l++) {
        const axial = (i && l%2 ? -1 : 1)*sqrt((2*l+1)/AREA);
        add(sum,coefficients[l*(l+1)]*(axial*2**480));
      }
      const lifted = total(sum), value = lifted*DOWN*unscale;
      if (!Number.isFinite(value) || (lifted!==0 && value===0)) return null;
      out.fill(value,i*N,(i+1)*N);
      continue;
    }
    if (latitudes) {
      const h = 2*i===last ? 1 : Math.sin(PI*min(i,last-i)/last);
      fillLatitude(plan,Math.sin(latitudes[i]),L,row,h);
    } else {
      fillLatitude(plan,u[i],L,row);
    }
    for (let m = -L; m <= L; m++) {
      const k = abs(m);
      sum.sum = sum.error = 0;
      for (let l = k; l <= L; l++) {
        add(sum,row[l*(l+1)/2+k]*coefficients[l*(l+1)+m]);
      }
      amplitude[L+m] = total(sum);
    }
    for (let j = 0; j < N; j++) {
      sum.sum = sum.error = 0;
      for (let m = -L; m <= L; m++) add(sum,amplitude[L+m]*trig[(M+m)*N+j]);
      const lifted = total(sum), value = lifted*DOWN*unscale;
      if (!Number.isFinite(value) || (lifted!==0 && value===0)) return null;
      out[i*N+j] = value;
    }
  }
  return out;
}

function cutoff(grid,series,L) {
  const limit = min(grid.maxDegree,harmonicSeriesDegree(series));
  return L===undefined ? limit : count(L,limit);
}

export function synthesizeHarmonicGrid(grid,series,L) {
  const data = state(grid);
  L = cutoff(grid,series,L);
  const coefficients = copySeriesPrefix(series,L);
  if (!coefficients.every(supported)) return unknown('coefficient range');
  const values = reconstruct(grid,data,coefficients,L);
  if (!values) return unknown('field range');
  return {status:'ok',values,diagnostics:diagnostics(grid,L,'synthesis')};
}

export function harmonicProjectionMetrics(grid,values,series,L) {
  const data = state(grid);
  L = cutoff(grid,series,L);
  const source = snapshot(values,grid.size);
  if (!source) return unknown('sample range');
  const coefficients = copySeriesPrefix(series,L);
  if (!coefficients.every(supported)) return unknown('coefficient range');
  const moments = measure(grid,data,source);
  if (!moments) return unknown('source norm range');
  const projected = project(grid,data,source,moments,L);
  if (!projected) return unknown('projection range');
  const field = reconstruct(grid,data,coefficients,L);
  if (!field) return unknown('field range');

  const norm = accumulator(), cross = accumulator(), residual = accumulator();
  const N = grid.longitudes;
  for (let i = 0; i < grid.latitudes; i++) {
    const w = data.weights[i]*(2*PI/N);
    for (let j = i*N; j < (i+1)*N; j++) {
      const x = source.samples[j], y = field[j];
      square(norm,y,w);
      add(cross,w*((x*UP)*(y*UP)));
      square(residual,x-y,w);
    }
  }
  const all = accumulator(), ac = accumulator();
  let acError = 0;
  for (let i = 0; i < coefficients.length; i++) {
    square(all,coefficients[i]);
    if (i) {
      square(ac,coefficients[i]);
      acError = Math.hypot(acError,coefficients[i]-projected[i]);
    }
  }
  const dcError = abs(coefficients[0]-projected[0]);
  const projectionCoefficientError = Math.hypot(dcError,acError);
  const coefficientPower = energy(all), nonconstantPower = energy(ac);
  const reconstructionSquaredNorm = energy(norm), residualSquaredNorm = energy(residual);
  const crossTerm = total(cross)*2**-128;
  if (![coefficientPower,nonconstantPower,reconstructionSquaredNorm,residualSquaredNorm,
    crossTerm,projectionCoefficientError].every(Number.isFinite)) return unknown('metric range');

  // Check the centered part separately. DC can otherwise overwhelm both
  // the coefficient and energy tests on a nearly constant field.
  const tolerance = L<=64 ? 1e-10 : 1e-9;
  const scale = max(moments.squaredNorm,coefficientPower,reconstructionSquaredNorm);
  const coefficientTolerance = tolerance*sqrt(scale);
  const centeredTolerance = tolerance*sqrt(max(moments.centeredSquaredNorm,nonconstantPower));
  const dcTolerance = 32*Number.EPSILON*max(abs(coefficients[0]),abs(projected[0])) +
    tolerance*sqrt(moments.centeredSquaredNorm);
  const energyTolerance = 4*tolerance*scale;
  const predicted = moments.squaredNorm-coefficientPower;
  const normError = reconstructionSquaredNorm-coefficientPower;
  const crossError = crossTerm-coefficientPower;
  const residualError = residualSquaredNorm-predicted;
  const projectionConsistent = projectionCoefficientError<=coefficientTolerance &&
    dcError<=dcTolerance && acError<=centeredTolerance && abs(normError)<=energyTolerance &&
    abs(crossError)<=energyTolerance && abs(residualError)<=energyTolerance &&
    predicted>=-energyTolerance;
  const roundedNegative = projectionConsistent && predicted<0;
  const parsevalResidualSquaredNorm = projectionConsistent ? max(0,predicted) : null;
  const varianceStatus = !projectionConsistent ? 'nonprojection' :
    moments.centeredSquaredNorm===0 ? 'constant' :
    moments.centeredSquaredNorm<=max(2**-1022,1e-24*moments.squaredNorm) ? 'uncertain' : 'ok';
  const varianceExplained = varianceStatus==='ok' ? nonconstantPower/moments.centeredSquaredNorm : null;
  if (varianceExplained!==null && !Number.isFinite(varianceExplained)) return unknown('variance range');
  return {status:'ok',moments,reconstructionSquaredNorm,crossTerm,residualSquaredNorm,
    residualRMS:sqrt(residualSquaredNorm)/ROOT_AREA,coefficientPower,parsevalResidualSquaredNorm,
    projectionConsistent,projectionCoefficientError,varianceExplained,
    diagnostics:{...diagnostics(grid,L,'metrics'),tolerance,coefficientTolerance,centeredTolerance,
      dcError,dcTolerance,energyTolerance,meanError:coefficients[0]/ROOT_AREA-moments.mean,acError,nonconstantPower,
      normError,crossError,residualError,roundedNegative,varianceStatus}};
}

// Internal checks, quadrature and summation shared by the grid and cell modules.
export {count,record,cutoff,supported,unknown,rule,accumulator,add,total,square,energy};
