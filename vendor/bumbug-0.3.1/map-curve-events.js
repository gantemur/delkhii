import { dot } from './vec3.js';

const { PI } = Math;
const HALF = PI/2;
export const GUARD = 128 * Number.EPSILON;
const G = GUARD;

function trig(x) {
  if (x === 0) return [1,0];
  if (Math.abs(x) === PI) return [-1,0];
  if (Math.abs(x) === HALF) return [0,Math.sign(x)];
  return [Math.cos(x),Math.sin(x)];
}

const same = (a,b,sign = 1) => a.every((v,i) => v === sign*b[i]);
const axes = f => [f.e0,f.e1,f.e2];

// Support, not just a rounded dot product. This bounds the magnitude
// involved in computing one entry, even if its signed sum cancels.
function support(u,v) {
  return Math.abs(u[0]*v[0])+Math.abs(u[1]*v[1])+Math.abs(u[2]*v[2]);
}

function permutation(rows) {
  return rows.every(row => row.every(x => x === 0 || Math.abs(x) === 1));
}

export function prepareCurve(state, {start,end}, source, target) {
  const a = end[0]-start[0], b = end[1]-start[1];
  const rows = axes(target), columns = axes(source);
  const [A,B,C] = rows.map(u => columns.map(v => dot(u,v)));
  const cardinal = permutation(columns) && permutation(rows);
  const k = C[2];
  // A signed coordinate pole separated from *both* transverse planes,
  // and a scaled rotation/reflection in the remaining two coordinates.
  const aligned = Math.abs(k) === 1 && !support(rows[0],columns[2]) &&
    !support(rows[1],columns[2]) && !support(rows[2],columns[0]) &&
    !support(rows[2],columns[1]) && A[0] === k*B[1] && A[1] === -k*B[0] ? k : 0;
  const shift = Math.atan2(B[0],A[0]);
  const cache = new Map();
  const cp0 = Math.abs(Math.cos(start[1]));
  // A parallel uses a fixed represented latitude. Its transverse
  // roundoff scales with cos(phi) plus any axial contribution, which
  // can be tiny in an axis-separated frame even near a pole.
  const maxCos = start[1]*end[1] <= 0 ? 1 : Math.max(cp0,Math.cos(end[1]));
  const round = G*Math.min(1,maxCos+Math.max(support(rows[0],columns[2]),
    support(rows[1],columns[2])));
  const axial = Math.hypot(A[2],B[2]);
  const speed = Math.hypot(a*maxCos,b);
  const acceleration = a*a*maxCos+2*Math.abs(a*b)+b*b;

  function sample(t) {
    if (cache.has(t)) return cache.get(t);
    if (state.evaluations >= state.maxEvaluations) state.stop('evaluation-limit');
    state.evaluations++;
    const l = t === 1 ? end[0] : start[0]+a*t;
    const p = t === 1 ? end[1] : start[1]+b*t;
    const [cl,sl] = trig(l), [cp,sp] = trig(p);
    const q = [cp*cl,cp*sl,sp];
    const dq = [-a*cp*sl-b*sp*cl,a*cp*cl-b*sp*sl,b*cp];
    // Evaluate in the point API's order. The raw relative matrix is
    // used for analytic coefficients and derivatives only.
    const world = [
      q[0]*columns[0][0]+q[1]*columns[1][0]+q[2]*columns[2][0],
      q[0]*columns[0][1]+q[1]*columns[1][1]+q[2]*columns[2][1],
      q[0]*columns[0][2]+q[1]*columns[1][2]+q[2]*columns[2][2],
    ];
    let x = dot(rows[0],world), y = dot(rows[1],world), z = dot(rows[2],world);
    let h = Math.hypot(x,y), witness = false;
    if (h <= 4*G && same(world,target.e2,Math.sign(z))) {
      // An axis override at a single point cannot justify extrapolating
      // the incoming bearing through a displaced transverse origin.
      if (Math.abs(x) > 2*Number.EPSILON*support(rows[0],world) ||
          Math.abs(y) > 2*Number.EPSILON*support(rows[1],world)) state.stop('pole-residual');
      witness = true;
    } else if (Math.abs(z) <= 4*G) {
      if (Math.abs(y) <= 4*G && same(world,target.e0,Math.sign(x))) {
        if (x < 0 && y !== 0) state.stop('axis-seam-residual');
        x = Math.sign(x); y = z = 0; h = 1;
      } else if (Math.abs(x) <= 4*G && same(world,target.e1,Math.sign(y))) {
        y = Math.sign(y); x = z = 0; h = 1;
      }
    }
    const value = { t,l,p,x:witness ? 0 : x,y:witness ? 0 : y,z,h,witness,dx:dot(A,dq),dy:dot(B,dq) };
    cache.set(t,value);
    return value;
  }
  Object.assign(state,{ a,b,start,end,A,B,C,aligned,shift,sample,cardinal,round,axial,rows,columns,
    V:speed*(1+1e-11), M:acceleration*(1+1e-11), events:[], turns:[] });
}

function event(s,t,kind,radius = 0,extra = {}) {
  const bracket = [Math.max(0,t-radius),Math.min(1,t+radius)];
  s.events.push({t,kind,bracket,...extra});
}

function alignedEvents(s) {
  const {aligned:k,shift,start,end,a,b} = s;
  const d = k*a, l = shift+k*start[0], r = shift+k*end[0];
  for (const t of [0,1]) {
    if (Math.abs((t ? end : start)[1]) === HALF) event(s,t,'pole');
    else if (!s.cardinal && Math.abs(Math.abs(t ? r : l)-PI) <= G) {
      const v = s.sample(t);
      if (v.y !== 0 || Math.abs(t ? r : l) !== PI) s.stop('shift-precision');
    }
  }
  // The closed input chart and relative shift put both lifts within ±2π.
  if (Math.abs(shift) === PI && s.B[0] !== 0) s.stop('shift-precision');
  for (const cut of [-PI,PI]) {
    if (cut < Math.min(l,r) || cut > Math.max(l,r)) continue;
    // Detect a displaced seam lost in addition to a large chart angle.
    for (const lambda of [start[0],end[0]]) {
      if (shift+k*lambda === cut && ((Math.abs(shift) < G && shift !== 0) ||
          (Math.abs(lambda) < G && lambda !== 0))) s.stop('shift-precision');
    }
    if (!d) {
      s.collinear = true;
      continue;
    }
    const t = cut === l ? 0 : cut === r ? 1 : (cut-l)/d;
    if (s.events.some(e => e.t === t)) continue;
    if (t < 0 || t > 1 || (t !== 0 && t !== 1 && Math.abs(d) <= G)) s.stop('seam-precision');
    event(s,t,'seam',t === 0 || t === 1 ? 0 : G/Math.abs(d),{ after:-Math.sign(d) });
  }
  if (b && start[1]*end[1] < 0) s.turns.push(-start[1]/b);
}

// B must vanish term by term. Testing the factors also excludes
// products that underflowed to zero and cancellation in a relative row.
function structuralPlane(s,c,d) {
  const active = s.b ? [c,d,1] : [c,c,d];
  return s.columns.every((column,j) => !active[j] ||
    column.every((x,i) => !x || !s.rows[1][i]));
}

// The analytic phase supplies a candidate, never a point witness.
// Enclose a unique transverse zero of (A,0) and keep C off zero.
// Four guards of travel leave room to check both signs independently.
function isolatePlanePole(s,v) {
  const {t,dx} = v;
  const radius = 4*G/Math.abs(dx);
  if (!(radius < 1 && Math.abs(dx) > G+s.M*radius &&
        Math.abs(v.z) > G+s.V*radius)) s.stop('pole-precision');
  const lo = Math.max(0,t-radius), hi = Math.min(1,t+radius);
  const sign = Math.sign(dx);
  const left = sign*s.sample(lo).x < -G;
  const right = sign*s.sample(hi).x > G;
  if (left && right) {
    event(s,t,'pole',radius);
  } else if ((left || lo === 0) && (right || hi === 1)) {
    // At an input end the root might be just outside the interval.
    s.gap(lo,hi,'pole-precision');
  } else s.stop('pole-precision');
}

// Parallel and meridian components have form x cos(u) + y sin(u) + z.
// Enumerate all equivalent roots on the directed interval (length <= π).
function circleEvents(s) {
  const {start,end,a,b,A,B,C} = s;
  const [c,d] = trig(start[b === 0 ? 1 : 0]);
  const from = start[b === 0 ? 0 : 1], to = end[b === 0 ? 0 : 1];
  const component = r => b === 0 ? [c*r[0],c*r[1],d*r[2]] : [c*r[0]+d*r[1],r[2],0];
  const X = component(A), Y = component(B), Z = component(C);
  // Only signed permutations preserve the norm identically here.
  // Otherwise C extrema are useful cuts, not monotonicity certificates.
  s.cardinalCircle = s.cardinal;
  s.collinear = Y.every(v => v === 0);
  s.great = !a || start[1] === 0;
  s.poleCircle = s.great && (s.collinear || X.every(v => v === 0));
  const weight = row => {
    const [u,v,w] = s.columns.map(col => support(row,col));
    return !b ? Math.abs(c)*(u+v)+Math.abs(d)*w : Math.abs(c)*u+Math.abs(d)*v+w;
  };
  // B = B2 sin(phi) with the other term structurally absent. Its sign
  // remains known even when a finite bearing rounds onto the cut.
  s.signedMeridian = !a && !((c && support(s.rows[1],s.columns[0])) ||
    (d && support(s.rows[1],s.columns[1]))) && Math.abs(B[2]) > G*support(s.rows[1],s.columns[2]);
  const cancelled = s.collinear && !structuralPlane(s,c,d);
  const guard = G*Math.min(1,weight(s.rows[s.collinear ? 0 : 1]));
  const coefficients = s.collinear ? X : Y;
  const [x,y,z] = coefficients;
  const amplitude = Math.hypot(x,y);
  const each = (u,visit) => {
    for (let i = -1; i <= 1; i++) {
      const t = (u+2*PI*i-from)/(to-from);
      if (t >= 0 && t <= 1) visit(t);
    }
  };
  if (Z[0] || Z[1]) {
    const phase = Math.atan2(Z[1],Z[0]);
    each(phase,t => s.turns.push(t));
    each(phase-PI,t => s.turns.push(t));
  }
  if (!cancelled && Math.abs(z) > amplitude+guard) return;
  if (cancelled || amplitude <= guard) {
    // A noisy B identity is harmless on the prime half. Check the
    // minimum of A, including the negative sinusoidal extremum.
    let min = Math.min(s.sample(0).x,s.sample(1).x);
    each(Math.atan2(X[1],X[0])+PI,() => { min = Math.min(min,X[2]-Math.hypot(X[0],X[1])); });
    if (min <= G) s.stop('seam-plane-precision');
    s.collinear = false;
    return;
  }
  const phase = Math.atan2(y,x);
  // Test represented axes at extrema and common exact parameters too.
  // Inverse trig and the seam equation can differ by several ulps here.
  const witnesses = [0,1,0.5,...s.turns].filter(t => s.sample(t).witness);
  const polePlane = s.cardinal && (b === 0 ? d === 0 : c*C[1] === d*C[0]);
  // A small circle through the map pole with e0 in the source equator
  // touches the seam plane there. Its first derivative has no B component.
  const poleTouch = !b && (witnesses.length || polePlane) && A[2] === 0 && Math.abs(amplitude-Math.abs(z)) <= guard;
  // Only a structural extremum gives a known tangency. Cancellation in
  // a general relative row can move a rounded double root to either side.
  const tangent = poleTouch || (Math.abs(z) === amplitude && (x === 0 || y === 0) &&
    permutation(s.columns));
  if (!tangent && Math.abs(amplitude-Math.abs(z)) <= guard) {
    // An extremum in the roundoff band can hide two distinct crossings.
    const u = phase+(z > 0 ? PI : 0);
    let possible = false;
    each(u,() => { possible = true; });
    if (possible || [0,1].some(t => Math.abs(s.sample(t)[s.collinear ? 'x':'y']) <= guard)) {
      s.stop('grazing-precision');
    }
    return;
  }

  const roots = new Set();
  const angle = tangent ? (z > 0 ? PI : 0) : Math.acos(-z/amplitude);
  for (const u of tangent ? [phase+angle] : [phase+angle,phase-angle]) {
    each(u,t => roots.add(t));
  }
  // atan2 and acos can place an exact endpoint just beyond the interval.
  for (const t of [0,1,...witnesses]) {
    const v = s.sample(t);
    const value = s.collinear ? v.x : v.y;
    if (!s.collinear && !v.witness && v.x < 0 && value !== 0 && Math.abs(value) <= guard) {
      // The analytic enumeration still covers the rest of the circle.
      // Extend past the noisy sign only if the derivative stays separated.
      const width = 4*guard/Math.abs(v.dy);
      if (!(width < 1 && Math.abs(v.dy) > 2*amplitude*(to-from)**2*width+guard)) {
        s.stop('seam-endpoint-precision');
      }
      s.gap(Math.max(0,t-width),Math.min(1,t+width),'seam-endpoint-precision');
    }
    // A phase just outside a structural arc can leave a noisy end.
    if (s.collinear && !polePlane && !v.witness && Math.abs(value) <= G &&
        ![...roots].some(u => Math.abs(u-t)*s.V <= 2*G)) roots.add(t);
    if (value === 0 || v.witness) {
      for (const root of roots) {
        if (Math.abs(t-root)*Math.abs(to-from) <= G) roots.delete(root);
      }
      roots.add(t);
    }
  }
  for (const t of roots) {
    const v = s.sample(t);
    const deriv = s.collinear ? v.dx : v.dy;
    const radius = tangent ? G/Math.abs(to-from) : guard/Math.abs(deriv);
    if (!Number.isFinite(radius)) s.stop('circle-root-precision');
    if (v.witness || (v.h <= 4*G && polePlane)) {
      event(s,t,'pole',radius);
      s.poleCircle = true;
    } else if (s.collinear && s.great) {
      isolatePlanePole(s,v);
    } else if (s.collinear || Math.abs(v.x) <= s.round+s.V*radius) {
      s.stop('pole-precision');
    } else if (v.x < 0) {
      event(s,t,tangent ? 'seam-tangent':'seam',radius,{ after:Math.sign(tangent ? z : v.dy) });
    }
  }
}

// Bracket an isolated zero of B. Prime meridian zeros are ordinary points.
// The derivative enclosure controls the additional parameter guard.
function crossing(s,left,right,slope) {
  let lo = left, hi = right;
  if (lo.y === 0) hi = lo;
  else if (hi.y === 0) lo = hi;
  else for (let i = 0; i < 52; i++) {
    const t = (lo.t+hi.t)/2;
    if (t === lo.t || t === hi.t) break;
    s.rootSteps++;
    const mid = s.sample(t);
    if (!mid.y) { lo = hi = mid; break; }
    if (Math.sign(mid.y) === Math.sign(lo.y)) lo = mid;
    else hi = mid;
  }
  const v = s.sample((lo.t+hi.t)/2);
  const radius = (hi.t-lo.t)/2+G/slope;
  if (Math.abs(v.x) <= G+s.V*radius) {
    if (v.witness) event(s,v.t,'pole',radius);
    else {
      const width = Math.max(2*radius,1e-8/s.V);
      s.gap(Math.max(left.t,v.t-width),Math.min(right.t,v.t+width),'pole-precision');
    }
  } else if (v.x < 0) {
    // A root indistinguishable from an input end may be outside the
    // edge. Keep a named exact endpoint, but do not infer a short lip.
    if (v.t > 0 && v.t < 1 && (v.t <= radius || 1-v.t <= radius)) {
      s.gap(Math.max(0,v.t-radius),Math.min(1,v.t+radius),'seam-endpoint-precision');
    } else event(s,v.t,'seam',radius,{ after:Math.sign(v.dy) });
  }
}

function isolate(s,left,right,depth) {
  s.visit(depth);
  const length = right.t-left.t;
  const pad = s.M*length*length/8+G;
  if (Math.min(left.x,right.x) > pad || Math.min(left.y,right.y) > pad ||
      Math.max(left.y,right.y) < -pad) return;
  const mid = s.sample((left.t+right.t)/2);
  const slope = Math.abs(mid.dy)-s.M*length/2-G;
  if (slope > 0) {
    if (left.y === 0 || right.y === 0 || Math.sign(left.y) !== Math.sign(right.y)) {
      crossing(s,left,right,slope);
    } else if (Math.min(Math.abs(left.y),Math.abs(right.y)) <= G) {
      // Localize a possible crossing without assigning a side on noisy signs.
      const radius = 2*G/slope;
      if (Math.abs(left.y) <= G) s.gap(left.t,Math.min(right.t,left.t+radius),'seam-precision');
      if (Math.abs(right.y) <= G) s.gap(Math.max(left.t,right.t-radius),right.t,'seam-precision');
    }
    return;
  }
  if (depth >= s.maxDepth || s.M*length*length <= G) {
    s.gap(left.t,right.t,depth >= s.maxDepth ? 'depth-limit':'grazing-precision');
    return;
  }
  isolate(s,left,mid,depth+1);
  isolate(s,mid,right,depth+1);
}

// Latitude travel and represented half-width error on one named lip.
export function seamExtent(s,travel,h) {
  const c = Math.cbrt(Math.max(G,h-travel));
  return s.S*(s.moll ? (8*travel+4*G)/c+16*Number.EPSILON/(c*c) : travel);
}

// The guard on either end must be strict. A derivative bound alone
// proves at most one zero, and says nothing about the prime half.
function uniqueSeam(s,lo,hi,root) {
  const {after} = root;
  const l = s.sample(lo), r = s.sample(hi);
  if (!(after*l.y < -G && after*r.y > G)) return false;
  const dt = hi-lo;
  const floor = -Math.max(l.x,r.x)-s.M*dt*dt/8-G;
  if (floor <= 0 || after*s.sample((lo+hi)/2).dy <= G+s.M*dt/2) return false;
  // Also charge same-lip longitude travel over the enlarged bracket.
  // The Mollweide x coefficient is at most 2 sqrt(2)/pi < 1.
  root.bearingExtent = s.S*s.V*dt/floor;
  return root.bearingExtent+seamExtent(s,s.V*dt,floor-4*G)+s.pad <= s.endpointTolerance;
}

// Closed intervals form connected components in one sorted sweep.
// Only the original isolated root supplies a centre and a lift. Never
// promote two distinct roots, a pole or a grazing gap into one crossing.
function reconcile(s) {
  const events = new Map();
  if (!s.gaps.length && s.events.length < 2) {
    if (s.events.length) events.set(s.events[0].t,s.events[0]);
    return events;
  }
  const items = [...s.events,...s.gaps];
  const span = item => item.bracket ?? item.interval;
  items.sort((a,b) => span(a)[0]-span(b)[0]);
  s.gaps = [];
  for (let i = 0; i < items.length;) {
    const lo = span(items[i])[0];
    let hi = lo, root, conflict = false;
    const reasons = new Set();
    do {
      const item = items[i++];
      hi = Math.max(hi,span(item)[1]);
      if (item.reasons) {
        for (const reason of item.reasons) reasons.add(reason);
      } else if (!root) root = item;
      else if (item.t !== root.t || item.kind !== root.kind || item.after !== root.after) conflict = true;
    } while (i < items.length && span(items[i])[0] <= hi);

    if (root && !conflict) {
      const proven = reasons.size === 1 && reasons.has('seam-precision') &&
        root.kind === 'seam' && uniqueSeam(s,lo,hi,root);
      if (!reasons.size || proven) {
        if (proven) s.reconciled++;
        root.bracket = [lo,hi];
        events.set(root.t,root);
        continue;
      }
    }
    if (root) reasons.add(conflict ? 'event-order' : 'event-overlap');
    s.gaps.push({interval:[lo,hi],extent:s.diameter,reasons:[...reasons]});
  }
  return events;
}

export function findEvents(s) {
  if (s.aligned) alignedEvents(s);
  else if (!s.a || !s.b) circleEvents(s);
  else isolate(s,s.sample(0),s.sample(1),0);
  const events = reconcile(s);
  // The phase extremum of C and the seam-plane root can differ by an
  // ulp at an analytic pole. They describe the same vertical turn.
  s.turns = s.turns.filter(t => !s.events.some(e => e.kind === 'pole' &&
    Math.abs(e.t-t)*s.V <= 4*G));
  // A noncardinal C extremum is only a subdivision hint. Inside a
  // reported seam bracket its raw B sign is unreliable and can put a
  // vertex on the opposite lip immediately after the named cut.
  if (!s.cardinal && s.turns.length) {
    for (const e of events.values()) if (e.kind === 'seam') {
      s.turns = s.turns.filter(t => t < e.bracket[0] || t > e.bracket[1]);
    }
  }
  return events;
}
