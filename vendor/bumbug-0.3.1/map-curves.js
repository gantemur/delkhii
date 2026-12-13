import { chartEdge, CHART_TRACE_DEFAULTS } from './chart-curves.js';
import { copyMapFrame, mapProjectChart, mapProjections } from './map-projections.js';
import { isMapPort, mapPlaneToPixel } from './map-viewport.js';
import { findEvents, GUARD as G, prepareCurve, seamExtent } from './map-curve-events.js';

const { PI, SQRT2 } = Math;
const HALF = PI/2;
const K = 2*SQRT2/PI;
const canonical = { e0:[1,0,0], e1:[0,1,0], e2:[0,0,1] };
export const MAP_TRACE_DEFAULTS = Object.freeze({ ...CHART_TRACE_DEFAULTS });

function valid(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Reflect.ownKeys(options).some(k => !Object.hasOwn(MAP_TRACE_DEFAULTS,k))) return false;
  const { chordTolerance, endpointTolerance, maxDepth, maxEvaluations } = { ...MAP_TRACE_DEFAULTS,...options };
  return [chordTolerance,endpointTolerance].every(x => Number.isFinite(x) && x > 0 && x <= 1e8) &&
    Number.isInteger(maxDepth) && maxDepth >= 0 && maxDepth <= 48 &&
    Number.isInteger(maxEvaluations) && maxEvaluations >= 1 && maxEvaluations <= 65536;
}

function stateFor(port,options) {
  const { width,height,scale:S,projection } = port;
  const half = [projection.width*S/2,projection.height*S/2];
  const origin = mapPlaneToPixel(port,0,0);
  const pad = 4*G*Math.max(S,width,height,...origin.map(Math.abs),1);
  const s = {
    ...MAP_TRACE_DEFAULTS,...options, port,S,pad,
    moll:projection === mapProjections.mollweide,
    box: [width,height].map((size,i) => {
      const fit = port.centre[i] === 0 && S === size/(i ? projection.height : projection.width);
      return fit ? [0,size,0,size] : [0,size,origin[i]-half[i],origin[i]+half[i]];
    }),
    diameter:2*Math.hypot(...half)+2*pad,
    reconciled:0, boundaryProbes:0, evaluations:0, projections:0, nodes:0, depth:0, rootSteps:0, solves:0,
    fragments:[], contacts:[], gaps:[],
    stop(reason) { s.failure = reason; throw s; },
    visit(depth) {
      if (s.nodes >= 8*s.maxEvaluations+32) s.stop('work-limit');
      s.nodes++;
      s.depth = Math.max(s.depth,depth);
    },
    gap(lo,hi,reason,extent = s.diameter) {
      s.gaps.push({ interval:[lo,hi], extent, reasons:[reason] });
    },
  };
  return s;
}

function poleBearing(s,v,direction) {
  if (Math.hypot(v.dx,v.dy) <= G) s.stop('pole-tangent');
  const x = direction*v.dx, y = direction*v.dy;
  if (x < 0 && Math.abs(y) <= G) {
    // A parallel tangent to the seam plane leaves on the side of B''.
    if (!s.b && s.B[2] && s.start[1]) return Math.sign(s.B[2]*s.start[1])*PI;
    s.stop('pole-seam-precision');
  }
  return Math.atan2(y,x);
}

function projector(s,lo,hi,side,events) {
  const centre = (lo+hi)/2;
  const midLift = s.shift+s.aligned*(s.start[0]+s.a*centre);
  const offset = 2*PI*Math.round(midLift/(2*PI));
  const cache = new Map();
  // A failed point on an already isolated lift is local evidence.
  // Work limits and errors from topology isolation still abort globally.
  function unavailable(t,reason) {
    const value = {t,reason};
    cache.set(t,value);
    return value;
  }
  function vertex(t,inward=false) {
    if (cache.has(t)) return cache.get(t);
    if (s.projections >= 2*s.maxEvaluations) s.stop('projection-limit');
    s.projections++;
    const v = s.sample(t), e = events.get(t);
    // An unnamed end next to a topology gap needs a reliable sign,
    // even if atan2 happens to round to a value just inside the map.
    if (!e && !s.aligned && !s.collinear && !s.signedMeridian &&
        (inward || (t===lo && lo>0) || (t===hi && hi<1)) && v.x<0 && Math.abs(v.y)<=G) {
      return unavailable(t,'seam-precision');
    }
    const pole = e?.kind === 'pole';
    const direction = t === lo ? 1 : -1;
    let delta,phi,limit;
    if (s.aligned) {
      delta = s.shift+s.aligned*v.l-offset;
      phi = s.aligned*v.p;
    } else {
      delta = Math.atan2(v.y,v.x);
      phi = Math.atan2(v.z,v.h);
    }
    if (s.collinear) delta = side*PI;
    if (pole) {
      phi = Math.sign(v.z)*HALF;
      if (!s.aligned && !s.collinear) delta = poleBearing(s,v,direction);
    } else if (e) {
      delta = PI*e.after*(e.kind === 'seam' ? direction : 1);
    } else if (Math.abs(phi) === HALF || (!s.aligned && v.h <= G)) {
      return unavailable(t,'polar-precision');
    } else if (!s.collinear && Math.abs(delta) >= PI) {
      if (!s.signedMeridian || !v.y) return unavailable(t,'seam-precision');
      limit = 'rounded seam';
    }
    if (s.moll && Math.abs(phi) !== HALF) s.solves++;
    let result = mapProjectChart(s.port.projection,delta,phi);
    if (result.reason === 'rounded seam' && s.signedMeridian && v.y && PI-Math.abs(delta) <= G) {
      // Use only the proven one-sided limit. Charge the projection and
      // represented half-width error to the same budgets as a named end.
      limit = result.reason;
      delta = Math.sign(v.y)*PI;
      if (s.projections >= 2*s.maxEvaluations) s.stop('projection-limit');
      s.projections++;
      s.solves++;
      result = mapProjectChart(s.port.projection,delta,phi);
    }
    if (result.status === 'precision-unknown') return unavailable(t,'projection-precision');
    if (result.status !== 'ok') s.stop('projection-precision');
    const plane = result.point;
    const point = mapPlaneToPixel(s.port,...plane);
    // The inverse operation of a centred fit can overshoot by one ulp.
    // Only adjust the CSS support. Preserve the actual plane witness.
    for (let i = 0; i < 2; i++) {
      const [,size,min,max] = s.box[i];
      if (min === 0 && point[i] < 0 && point[i] >= -s.pad) point[i] = 0;
      if (max === size && point[i] > size && point[i] <= size+s.pad) point[i] = size;
    }
    const value = {t,point,plane,delta,phi,side:Math.abs(delta) === PI ? Math.sign(delta) : 0};
    if (limit) value.limit = limit;
    cache.set(t,value);
    return value;
  }
  return vertex;
}

// For a polar cap, 2β-sin(2β) >= 16β³/(3π²), while the RHS is
// at most πτ²/2. This avoids subtracting nearly equal tip ordinates.
function cap(s,tau) {
  const beta = Math.min(HALF,Math.cbrt(3*PI**3/32*tau*tau));
  return [4*SQRT2*s.S*Math.sin(beta),2*SQRT2*s.S*Math.sin(beta/2)**2];
}

function errorBounds(s,l,r) {
  const dt = r.t-l.t, factor = dt*dt/8;
  const { V,M,S } = s;
  const p = Math.max(Math.abs(l.phi),Math.abs(r.phi));
  const atPole = p === HALF;
  const linear = s.aligned || (s.cardinal && s.great && s.poleCircle);
  // Near an E pole keep the measured transverse radius. Reconstructing
  // it from a rounded latitude would lose relative precision.
  const transverse = !s.moll && p > 1.56 && !linear ?
    Math.min(s.sample(l.t).h,s.sample(r.t).h)*(1-1e-12) : Math.cos(p);
  const noise = s.moll ? G : s.round+(s.b ? 4*Number.EPSILON : 0);
  const h = transverse - (linear || s.cardinalCircle ? 0 : V*dt/2) - 4*noise;
  // Angular conditioning of dot products, solver, represented seam width
  // and affine operations. Aligned angles need no transverse division.
  let pad = s.pad+S*4*G;
  if (!s.aligned && !atPole && !s.moll) {
    // The latitude interpolation error rotates the transverse direction
    // only through the axial offset. det(w,w_phi) = det(w_equator,w_axis).
    const floor = Math.max(noise,transverse-noise);
    const latitude = s.b ? 8*Number.EPSILON*Math.min(1,(s.axial+s.round)/floor) : 0;
    pad += S*(4*s.round+latitude)/floor;
  }
  if (s.moll && !atPole) {
    const c = Math.cbrt(Math.max(G,Math.cos(p)));
    // Ordinary forward sensitivity is O(h^(-1/3)). Only named seam
    // vertices reconstruct a width from a rounded ordinate.
    pad += S*(4*G/c+((s.signedMeridian || l.side || r.side) ? 16*Number.EPSILON/(c*c) : 0));
  }
  if (linear && !s.moll) return { errors:[pad,pad], pad };

  const tau = Math.min(HALF, HALF-p+V*dt+4*G);
  // In a small cap the whole box may already fit the chord budget, even
  // when an interior near miss makes the longitude derivatives large.
  if (s.moll && tau < 0.01) {
    const errors = cap(s,tau).map(e => e+pad);
    if (Math.hypot(...errors) <= s.chordTolerance) return { errors,pad };
  }
  if (h <= 0 || atPole) {
    let errors = [Infinity,Infinity];
    if (s.moll) errors = tau < HALF ? cap(s,tau) : [4*SQRT2*S,2*SQRT2*S];
    else if (atPole) {
      // Factor (t-tPole) out of (A,B). The derivative of the averaged
      // transverse velocity is bounded by M/2 on either side of the pole.
      const v = s.sample(Math.abs(l.phi) === HALF ? l.t : r.t);
      const min = Math.hypot(v.dx,v.dy)-M*dt/2-G;
      if (min > 0) errors = [S*M*dt/(2*min),S*V*dt];
    }
    return {errors:errors.map(e => e+pad), pad};
  }

  const L = linear ? (s.aligned ? Math.abs(s.a) : 0) : V/h;
  const P = s.aligned ? Math.abs(s.b) : V;
  const D2 = linear ? 0 : M/h+2*L*L;
  // For a non-unit image use phi = atan2(C,h). The transverse
  // norm contributes V²/h and the outer angle contributes 2V².
  const P2 = linear ? 0 : M+V*V*(2+1/h);
  let x = D2, y = P2;
  if (s.moll) {
    // β³ >= (3π/8) h² and cos θ >= cos φ. Bound both derivatives
    // over the full latitude range, including between the sampled points.
    const c = Math.max(h,2/PI*Math.cbrt(3*PI/8*h*h));
    const hMax = Math.min(1,Math.cos(p)+V*dt+4*G);
    const slope = PI*hMax/(4*c*c);
    const theta1 = slope*P;
    const theta2 = (PI/(4*c*c)+2*slope*slope/c)*P*P+slope*P2;
    const longitude = Math.min(PI,Math.max(Math.abs(l.delta),Math.abs(r.delta))+L*dt);
    const cMax = Math.min(1,Math.cbrt(3*PI**3/32*tau*tau));
    x = K*(D2*cMax+2*L*theta1+longitude*(cMax*theta1*theta1+theta2));
    y = SQRT2*(theta1*theta1+cMax*theta2);
  }
  return { errors:[x,y].map(v => S*factor*v*(1+1e-10)+pad), pad };
}

const inside = (s,v) => v.point.every((x,i) => x >= 0 && x <= s.box[i][1]);
const distance = (a,b) => Math.hypot(a.point[0]-b.point[0],a.point[1]-b.point[1]);

function endpoint(s,v,e) {
  if (!e) return { kind:'boundary',bracket:[v.t,v.t],extent:0 };
  const span = e.bracket[1]-e.bracket[0];
  const travel = s.V*span;
  let extent;
  if (e.kind === 'pole') {
    const {dx,dy} = s.sample(v.t);
    const min = Math.hypot(dx,dy)-s.M*span-G;
    extent = s.moll ? Math.hypot(...cap(s,travel)) :
      span === 0 ? 0 : min > 0 ? s.S*(travel+s.M*span/min) : s.diameter;
  } else {
    extent = seamExtent(s,travel,Math.cos(v.phi));
  }
  return { kind:e.kind,bracket:e.bracket,extent:extent+s.pad+(e.bearingExtent ?? 0),side:v.side,
    delta:v.delta,phi:v.phi,plane:v.plane };
}

// Intersect the parameter interval with all four constraints. An active
// coordinate must be monotone here. Keep the endpoint on the inside.
function clip(s,l,r,vertex,errors,pad) {
  let left = l, right = r, start, end;
  for (let i = 0; i < 2; i++) for (const upper of [false,true]) {
    const margin = v => upper ? s.box[i][1]-v.point[i] : v.point[i];
    if (margin(l) >= 0 && margin(r) >= 0) continue;
    const entering = margin(l) < 0;
    let outside = entering ? l : r, within = entering ? r : l;
    if (margin(within) < 0) return null;
    if (margin(within) === 0) outside = within;
    else for (let j = 0; j < 52; j++) {
      const t = (outside.t+within.t)/2;
      if (t === outside.t || t === within.t) break;
      const mid = vertex(t);
      s.rootSteps++;
      if (mid.reason) return mid;
      if (margin(mid) === 0) { within = outside = mid; break; }
      if (margin(mid) > 0) within = mid;
      else outside = mid;
    }
    const dt = r.t-l.t;
    const min = Math.abs(r.point[i]-l.point[i])-4*errors[i];
    // Near a stationary boundary there may be no positive derivative
    // floor. Bracket the entire numerical margin on the monotone piece.
    if (min <= 0 && within !== l && within !== r) {
      const limit = (a,b,level) => {
        if (margin(a) >= level) return a;
        if (margin(b) <= level) return b;
        for (let j = 0; j < 52; j++) {
          const t = (a.t+b.t)/2;
          if (t === a.t || t === b.t) break;
          s.rootSteps++;
          const mid = vertex(t);
          if (mid.reason) return mid;
          if (margin(mid) < level) a = mid;
          else b = mid;
        }
        return level < 0 ? a : b;
      };
      const a = limit(entering ? l : r,within,-2*pad);
      if (a.reason) return a;
      const b = limit(within,entering ? r : l,2*pad);
      if (b.reason) return b;
      const [lo,hi] = entering ? [a,b] : [b,a];
      const extent = distance(lo,hi)+2*Math.hypot(...errorBounds(s,lo,hi).errors);
      const root = { kind:'viewport',bracket:[lo.t,hi.t],extent };
      if (entering && within.t >= left.t) { left = within; start = root; }
      if (!entering && within.t <= right.t) { right = within; end = root; }
      continue;
    }
    const guard = min > 0 ? 2*pad*dt/min : 0;
    const bracket = [Math.max(l.t,Math.min(within.t,outside.t)-guard),
      Math.min(r.t,Math.max(within.t,outside.t)+guard)];
    const extent = distance(outside,within)+2*pad+
      (guard ? 2*guard/dt*(distance(l,r)+4*Math.hypot(...errors)) : 0);
    const root = { kind:'viewport',bracket,extent };
    if (entering && within.t >= left.t) { left = within; start = root; }
    if (!entering && within.t <= right.t) { right = within; end = root; }
  }
  if (left.t > right.t) {
    if (start && end && start.bracket[0] <= end.bracket[1]) s.gap(l.t,r.t,'corner-precision');
    return null;
  }
  if (!inside(s,left) || !inside(s,right)) { s.gap(l.t,r.t,'clip-precision'); return null; }
  return {left,right,start,end};
}

function contact(s,v,kind) {
  if (v.reason || !inside(s,v)) return;
  s.seen ??= new Set();
  const key = [v.t,v.side,kind].join('/');
  if (!s.seen.has(key)) {
    s.seen.add(key);
    s.contacts.push({ ...v,kind });
  }
}

function draw(s,lo,hi,side,events,turns) {
  const vertex = projector(s,lo,hi,side,events);
  let last;
  // Search inward only on this continuous lift. Charge the entire
  // skipped span, including any failed named endpoint's root bracket.
  function retreat(bad,good,depth) {
    const dt = good.t-bad.t;
    const bracket = events.get(bad.t)?.bracket;
    const edge = bracket ? bracket[dt > 0 ? 1 : 0] : bad.t;
    const steps = Math.min(40,s.maxDepth-depth);
    for (let i = steps; i >= 1; i--) {
      const t = edge+(good.t-edge)*2**(-i);
      if ((t-edge)*dt <= 0 || (good.t-t)*dt <= 0) continue;
      s.boundaryProbes++;
      const v = vertex(t,true);
      if (v.reason) continue;
      s.gap(Math.min(bad.t,t),Math.max(bad.t,t),bad.reason);
      return v;
    }
    s.gap(Math.min(bad.t,good.t),Math.max(bad.t,good.t),bad.reason);
    return null;
  }
  function split(l,mid,r,depth) {
    if (depth >= s.maxDepth || mid.t <= l.t || mid.t >= r.t) {
      s.gap(l.t,r.t,mid.reason ?? 'depth-limit');
      return;
    }
    trace(l,mid,depth+1);
    trace(mid,r,depth+1);
  }
  function trace(l,r,depth) {
    s.visit(depth);
    if (l.reason && r.reason) {
      const mid = vertex((l.t+r.t)/2);
      if (!mid.reason) return split(l,mid,r,depth);
      s.gap(l.t,r.t,l.reason);
      if (r.reason !== l.reason) s.gap(l.t,r.t,r.reason);
      return;
    }
    if (l.reason) l = retreat(l,r,depth);
    else if (r.reason) r = retreat(r,l,depth);
    if (!l || !r) return;
    const { errors,pad } = errorBounds(s,l,r);
    let uncertain = false, needsClip = false;
    for (let i = 0; i < 2; i++) {
      const [,size,domainLo,domainHi] = s.box[i];
      const low = Math.min(l.point[i],r.point[i]), high = Math.max(l.point[i],r.point[i]);
      const monotone = high-low > 4*errors[i] ||
        (i === 1 && (s.cardinalCircle || s.aligned)) ||
        (i === 0 && s.aligned && (!s.moll || !s.a || !s.b)) ||
        (i === 0 && !s.moll && (s.collinear || (s.cardinal && s.great && s.poleCircle)));
      const slack = monotone ? (s.cardinal ? 0 : pad) : errors[i];
      if (high+slack < 0 || low-slack > size) return;
      if (low < 0 || high > size) needsClip = true;
      if (high < 0 || low > size) uncertain = true;
      if (!monotone && ((low-slack < 0 && domainLo < 0) || (high+slack > size && domainHi > size))) {
        uncertain = true;
      }
    }
    const bound = Math.hypot(...errors);
    if (uncertain || bound > s.chordTolerance) {
      const t = (l.t+r.t)/2;
      // A noisy polar endpoint need not invalidate its entire lift.
      // Bisect toward it while the opposite endpoint can meet the budget.
      const bothNoisy = SQRT2*pad > s.chordTolerance &&
        SQRT2*Math.min(errorBounds(s,l,l).pad,errorBounds(s,r,r).pad) > s.chordTolerance;
      if (depth >= s.maxDepth || t === l.t || t === r.t || bothNoisy) {
        s.gap(l.t,r.t,depth >= s.maxDepth ? 'depth-limit':'roundoff',
          Math.min(s.diameter,distance(l,r)+2*bound));
        return;
      }
      return split(l,vertex(t),r,depth);
    }
    const part = needsClip ? clip(s,l,r,vertex,errors,pad) : {left:l,right:r};
    if (!part) return;
    if (part.reason) return split(l,part,r,depth);
    const {left,right} = part;
    if (left.t === right.t) { contact(s,left,'viewport'); return; }
    const start = part.start ?? endpoint(s,left,events.get(left.t));
    const end = part.end ?? endpoint(s,right,events.get(right.t));
    if (Math.max(start.extent,end.extent) > s.endpointTolerance) {
      s.gap(l.t,r.t,'endpoint-precision');
      return;
    }
    if (last && last.interval[1] === left.t) {
      last.interval[1] = right.t;
      last.end = end;
      last.vertices.push(right);
      last.chordErrorBound = Math.max(last.chordErrorBound,bound);
    } else {
      last = { interval:[left.t,right.t],start,end,side,vertices:[left,right],chordErrorBound:bound };
      s.fragments.push(last);
    }
  }
  const ts = [lo,...turns.filter(t => t > lo && t < hi),hi];
  for (const t of [lo,hi]) {
    if (events.get(t)?.kind === 'seam-tangent') contact(s,vertex(t),'seam-tangent');
  }
  for (let i = 1; i < ts.length; i++) trace(vertex(ts[i-1]),vertex(ts[i]),0);
}

function mergeGaps(s) {
  const result = [];
  for (const gap of s.gaps.sort((a,b) => a.interval[0]-b.interval[0])) {
    const last = result.at(-1);
    if (last && last.interval[1] >= gap.interval[0]) {
      last.interval[1] = Math.max(last.interval[1],gap.interval[1]);
      // Two touching parameter spans need not touch in the plane.
      last.extent = s.cuts?.has(gap.interval[0]) ? s.diameter :
        Math.min(s.diameter,last.extent+gap.extent);
      for (const r of gap.reasons) if (!last.reasons.includes(r)) last.reasons.push(r);
    } else result.push(gap);
  }
  return result;
}

function run(s) {
  const events = findEvents(s);
  s.cuts = events;
  const gaps = s.gaps.slice();
  const cuts = [...new Set([0,1,...events.keys(),...gaps.flatMap(g => g.interval)])].sort((a,b) => a-b);
  const turns = [...new Set(s.turns)].sort((a,b) => a-b);
  let j = 0;
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i-1], hi = cuts[i];
    while (j < gaps.length && gaps[j].interval[1] <= lo) j++;
    if (j < gaps.length && gaps[j].interval[0] <= lo) continue;
    const duplicate = s.collinear && (s.aligned || s.sample((lo+hi)/2).x < 0);
    const before = s.gaps.length, first = s.fragments.length, contacts = s.contacts.length;
    draw(s,lo,hi,duplicate ? -1 : 0,events,turns);
    const second = s.gaps.length;
    if (duplicate) draw(s,lo,hi,1,events,turns);
    const after = s.gaps.length;
    for (let k = first; k < s.fragments.length; k++) {
      const f = s.fragments[k];
      if (f.vertices.every(v => distance(v,f.vertices[0]) === 0)) {
        s.gap(...f.interval,'display-precision');
        s.fragments[k] = null;
      }
    }
    // Both copies share an interior. Never retain the other copy over
    // an unresolved interval or invalidate unrelated intervals.
    if (duplicate && s.gaps.length > before) {
      // Identical ordered omissions leave both copies independently
      // classified elsewhere. Charge both lips even for a short gap.
      if (s.gaps.length === after && second-before === after-second &&
          s.gaps.slice(before,second).every(({interval:[a,b]},i) => {
            const [u,v] = s.gaps[second+i].interval;
            return a === u && b === v;
          })) {
        for (let k = before; k < after; k++) s.gaps[k].extent = s.diameter;
        continue;
      }
      s.fragments.length = first;
      s.contacts.length = contacts;
      s.gap(lo,hi,'seam-copies');
    }
  }
}

export function traceMapChartEdge(edge,port,sourceChartFrame = canonical,options = {}) {
  const source = copyMapFrame(sourceChartFrame);
  const input = chartEdge(edge?.start,edge?.end);
  if (!source || !input || !isMapPort(port) || !valid(options)) return null;
  const s = stateFor(port,options);
  prepareCurve(s,input,source,port.frame);
  const degenerate = !s.b && (!s.a || Math.abs(input.start[1]) === HALF);
  try {
    if (!degenerate) run(s);
    if (s.fragments.includes(null)) s.fragments = s.fragments.filter(Boolean);
  } catch (cause) {
    if (cause !== s) throw cause;
    s.fragments = [];
    s.contacts = [];
    s.gaps = [];
    s.gap(0,1,s.failure);
  }
  const unresolved = mergeGaps(s);
  const fragments = s.fragments.sort((a,b) => a.interval[0]-b.interval[0] || a.side-b.side);
  if (s.contacts.length) {
    const ends = new Set();
    for (const f of fragments) for (const v of [f.vertices[0],f.vertices.at(-1)]) {
      ends.add([v.t,v.side].join('/'));
    }
    s.contacts = s.contacts.filter(c => c.kind !== 'viewport' || !ends.has([c.t,c.side].join('/')));
  }
  const contacts = s.contacts.sort((a,b) => a.t-b.t);
  const status = unresolved.length ? 'incomplete' : degenerate ? 'degenerate' :
    fragments.length ? 'visible' : contacts.length ? 'tangent' : 'hidden';
  return { status,fragments,contacts,unresolved,unresolvedExtent:unresolved.reduce((sum,g) => sum+g.extent,0),
    evaluations:s.evaluations, diagnostics:{ reconciled:s.reconciled, boundaryProbes:s.boundaryProbes, projections:s.projections, mollweideSolves:s.solves, rootSteps:s.rootSteps,
      nodes:s.nodes, depth:s.depth, vertices:fragments.reduce((sum,f) => sum+f.vertices.length,0) } };
}
