import {
  HARMONIC_CONVENTION as convention, harmonicDirection, harmonicPlanDegree, zonalCoefficients,
} from './harmonics.js';

const families = new WeakMap();
const factorial = [1,1,2,6,24,120,720,5040,40320];
const { PI, abs, sqrt } = Math;
const byPower = (a,b) => b[0]-a[0] || b[1]-a[1];
const area = 4*PI;

// The coefficient of z^(j+2n) is (-1)^n j!/(j+2n)! times
// (d_x^2 + d_y^2)^n applied to x^a y^b. Here j! = 1.
function freeLayers(l) {
  const members = [];
  for (let j=0;j<=1;j++) {
    for (let b=0;b<=l-j;b++) {
      const a = l-j-b, terms = [];
      for (let i=0;2*i<=a;i++) {
        for (let h=0;2*h<=b;h++) {
          const n = i+h, x = a-2*i, y = b-2*h, z = j+2*n;
          const numerator = (-1)**n*factorial[n]*factorial[a]*factorial[b];
          const denominator = factorial[i]*factorial[h]*factorial[x]*factorial[y]*factorial[z];
          terms.push([x,y,z,numerator/denominator]);
        }
      }
      members.push(polynomial(l,terms));
    }
  }
  return members;
}

// Pairings in a sphere moment that contract two indices of a harmonic
// vanish by the trace identity. The surviving pairings match all indices
// across the two factors, with multiplicity x! y! z! for each monomial.
function polynomial(l,terms,axis=null) {
  let sum = 0;
  for (const [x,y,z,c] of terms) sum += factorial[x]*factorial[y]*factorial[z]*c*c;
  const rawSquaredNorm = area*sum/[1,3,15,105,945][l];
  return {terms:terms.sort(byPower),rawSquaredNorm,axis};
}

function cube(l) {
  if (l===4) return [polynomial(4,[
    [4,0,0,2/5],[0,4,0,2/5],[0,0,4,2/5],
    [2,2,0,-6/5],[2,0,2,-6/5],[0,2,2,-6/5],
  ])];
  const axial = [], mixed = [];
  for (let i=0;i<3;i++) {
    const axis = [0,0,0];
    axis[i] = 1;
    const term = (shift,c) => {
      const powers = axis.slice();
      powers[(i+shift)%3] += 2;
      return [...powers,c];
    };
    axial.push(polynomial(3,[term(0,2),term(1,-3),term(2,-3)],axis));
    mixed.push(polynomial(3,[term(1,1),term(2,-1)]));
  }
  return [...axial,...mixed,polynomial(3,[[1,1,1,1]])];
}

function icosahedral() {
  const t = (1+sqrt(5))/2, r = sqrt(1+t*t);
  return [[0,1,t],[0,-1,t],[1,t,0],[-1,t,0],[t,0,1],[t,0,-1]].map(v=>{
    const axis = v.map(x=>x/r), terms = [];
    for (let i=0;i<3;i++) {
      for (let j=i;j<3;j++) {
        const product = 3*axis[i]*axis[j];
        const c = i===j ? (product-1)/2 : product;
        const powers = [0,0,0];
        powers[i]++;
        powers[j]++;
        if (c) terms.push([...powers,c]);
      }
    }
    return {terms:terms.sort(byPower),rawSquaredNorm:area/5,axis};
  });
}

// Only the leading power of P_l^(k) contributes. Lower powers have
// degree below l and pair to zero. In the top power, expanding (x+iy)^k
// cancels the x! y! factors against the binomial denominator.
function column(l,{terms,rawSquaredNorm}) {
  const values = new Float64Array(2*l+1);
  for (const [x,y,,c] of terms) {
    const k = x+y, m = y%2 ? -k : k;
    values[l+m] += (y%4<2 ? c : -c);
  }
  for (let m=-l;m<=l;m++) {
    const k = abs(m);
    const scale = sqrt((k ? 2 : 1)*factorial[l-k]*area/
      ((2*l+1)*factorial[l+k]*rawSquaredNorm));
    values[l+m] *= factorial[k]*scale;
  }
  return values;
}

// Neumaier summation for short products, allowing strided rows.
function product(n,a,startA,strideA,b,startB,strideB) {
  let sum = 0, correction = 0;
  for (let i=0;i<n;i++) {
    const x = a[startA+i*strideA]*b[startB+i*strideB], next = sum+x;
    correction += abs(sum)>=abs(x) ? (sum-next)+x : (x-next)+sum;
    sum = next;
  }
  return sum+correction;
}

function transposeTimes(matrix,d,v) {
  const result = new Float64Array(matrix.length/d);
  for (let j=0;j<result.length;j++) result[j] = product(d,matrix,j*d,1,v,0,1);
  return result;
}

function times(matrix,d,v) {
  const result = new Float64Array(d);
  for (let i=0;i<d;i++) result[i] = product(v.length,matrix,i,d,v,0,1);
  return result;
}

// Twice-modified Gram-Schmidt. Free layer Gram spectra give a smallest
// singular value above 0.45 throughout. A small pivot is a failure.
function factor(matrix,d) {
  const q = matrix.slice(), r = new Float64Array(d*d);
  for (let j=0;j<d;j++) {
    const start = j*d;
    for (let pass=0;pass<2;pass++) {
      for (let i=0;i<j;i++) {
        const a = product(d,q,i*d,1,q,start,1);
        r[start+i] += a;
        for (let k=0;k<d;k++) q[start+k] -= a*q[i*d+k];
      }
    }
    const norm = Math.hypot(...q.subarray(start,start+d));
    if (!(norm>.4 && Number.isFinite(norm))) throw new Error('Invalid harmonic family pivot');
    r[start+j] = norm;
    for (let k=0;k<d;k++) q[start+k] /= norm;
  }
  return {q,r};
}

function solve({q,r},d,c) {
  const b = transposeTimes(q,d,c);
  for (let j=d-1;j>=0;j--) {
    const sum = product(d-1-j,r,(j+1)*d+j,d,b,j+1,1);
    b[j] = (b[j]-sum)/r[j*d+j];
  }
  return b;
}

// Extreme eigenvalues of the free layer Gram, by monomial parity blocks.
function condition(l) {
  if (l<2) return 1;
  const centre = l===4 ? 17/16 : 1;
  const radius = l===4 ? sqrt(22649)/176 : l===3 ? sqrt(3/8) : .5;
  return sqrt((centre+radius)/(centre-radius));
}

function state(family) {
  const data = families.get(family);
  if (!data) throw new TypeError('Expected a harmonic family');
  return data;
}

function record(obj,keys) {
  if (!obj || typeof obj!=='object' || Array.isArray(obj) || ArrayBuffer.isView(obj) ||
      Reflect.ownKeys(obj).length!==keys.length || keys.some(k=>!Object.hasOwn(obj,k))) {
    throw new TypeError('Expected exact harmonic record');
  }
}

export function createHarmonicFamily(plan,options) {
  const limit = Math.min(4,harmonicPlanDegree(plan));
  record(options,['name','degree']);
  const {name,degree:l} = options;
  if (!Number.isInteger(l) || l<0 || l>limit) throw new RangeError('Harmonic family degree');
  let kind, members;
  if (name==='free-layers') {
    kind = 'independent-basis';
    members = freeLayers(l);
  } else if (name==='cube') {
    if (l!==3 && l!==4) throw new RangeError('Cube degree');
    kind = l===3 ? 'orthonormal-basis' : 'distinguished-member';
    members = cube(l);
  } else if (name==='icosahedral') {
    if (l!==2) throw new RangeError('Icosahedral degree');
    kind = 'tight-frame';
    members = icosahedral();
  } else throw new TypeError('Unknown harmonic family');

  const d = 2*l+1, size = members.length;
  const matrix = new Float64Array(d*size), gram = new Float64Array(size*size);
  for (const [j,member] of members.entries()) {
    const values = member.axis ? zonalCoefficients(plan,l,member.axis).coefficients : column(l,member);
    matrix.set(values,j*d);
  }
  for (let j=0;j<size;j++) {
    gram.set(transposeTimes(matrix,d,matrix.subarray(j*d,(j+1)*d)),j*size);
  }
  const qr = name==='free-layers' ? factor(matrix,d) : null;
  const family = Object.freeze({convention,name,kind,degree:l,eigenvalue:l*(l+1),
    dimension:d,size,rank:Math.min(d,size),conditionNumber:qr ? condition(l) : 1});
  families.set(family,{matrix,gram,members,qr});
  return family;
}

export function copyHarmonicFamilyData(family) {
  const {matrix,gram,members} = state(family);
  return {matrix:matrix.slice(),gram:gram.slice(),members:members.map(({terms,rawSquaredNorm,axis})=>
    ({terms:terms.map(term=>term.slice()),rawSquaredNorm,axis:axis && axis.slice()}))};
}

export function evaluateHarmonicMember(family,index,direction) {
  const {members} = state(family);
  if (!Number.isInteger(index) || index<0 || index>=members.length) throw new RangeError('Member index');
  const v = harmonicDirection(direction);
  if (!v) return null;
  const [x,y,z] = v, {terms,rawSquaredNorm} = members[index];
  let value = 0;
  for (const [a,b,c,f] of terms) value += f*x**a*y**b*z**c;
  return value/sqrt(rawSquaredNorm);
}

const typed = Object.getPrototypeOf(Float64Array.prototype);
const tag = Object.getOwnPropertyDescriptor(typed,Symbol.toStringTag).get;
const length = Object.getOwnPropertyDescriptor(typed,'length').get;
const lift = 2**128;
const unknown = reason => ({status:'precision-unknown',reason});
const block = (degree,coefficients) => ({convention,degree,coefficients});

function snapshot(v,n) {
  const ordinary = Array.isArray(v);
  if (!ordinary && tag.call(v)!=='Float64Array') throw new TypeError('Expected family vector');
  if ((ordinary ? v.length : length.call(v))!==n) throw new RangeError('Family vector length');
  if (Reflect.ownKeys(v).length!==n+Number(ordinary)) throw new TypeError('Unexpected vector keys');
  const values = new Float64Array(n);
  let supported = true;
  for (let i=0;i<n;i++) {
    if (!Object.hasOwn(v,i)) throw new TypeError('Missing family vector entry');
    const x = v[i];
    if (!Number.isFinite(x)) throw new TypeError('Expected finite family vector');
    if (x!==0 && (abs(x)<2**-1022 || abs(x)>2**400)) supported = false;
    values[i] = x*lift;
  }
  return supported ? values : null;
}

// Preserve the full input exponent span with a fixed binary lift. Round
// only at the output and flag any detected total loss of a component.
function lower(v) {
  for (let i=0;i<v.length;i++) {
    const x = v[i]/lift;
    if (!Number.isFinite(x) || (x===0 && v[i]!==0)) return false;
    v[i] = x;
  }
  return true;
}

export function synthesizeHarmonicFamily(family,weights) {
  const {matrix} = state(family);
  const b = snapshot(weights,family.size);
  if (!b) return unknown('Weight range');
  const c = times(matrix,family.dimension,b);
  if (!lower(c)) return unknown('Degree block range');
  return {status:'ok',block:block(family.degree,c)};
}

export function analyzeHarmonicFamily(family,input) {
  const {matrix,qr} = state(family);
  record(input,['convention','degree','coefficients']);
  if (input.convention!==convention) throw new TypeError('Harmonic convention');
  if (input.degree!==family.degree) throw new RangeError('Mismatched harmonic degree');
  const d = family.dimension, c = snapshot(input.coefficients,d);
  if (!c) return unknown('Degree block range');
  const innerProducts = transposeTimes(matrix,d,c);
  const coordinates = qr ? solve(qr,d,c) : innerProducts.slice();
  if (family.kind==='tight-frame') {
    for (let j=0;j<coordinates.length;j++) coordinates[j] *= 5/6;
  }
  const p = times(matrix,d,coordinates);
  if (!lower(innerProducts) || !lower(coordinates) || !lower(p)) return unknown('Projection range');
  // Use the actual returned projection, including any subnormal rounding.
  for (let i=0;i<d;i++) c[i] = c[i]/lift-p[i];
  const residualNorm = Math.hypot(...c);
  if (!Number.isFinite(residualNorm)) return unknown('Residual range');
  return {status:'ok',innerProducts,coordinates,projection:block(family.degree,p),residualNorm};
}
