// The Duskline circuit: a closed loop drawn through control points with a
// Catmull-Rom spline, resampled into a dense polyline with arc lengths and a
// smoothed curvature at every sample. Everything else — physics, AI, the
// renderer, the minimap — reads the track through this one module.
//
// Distances along the track are called s. A point's lateral offset is its
// signed distance from the centreline along the left-hand normal
// (-sin(angle), cos(angle)): positive is to the left of the direction of
// travel. nearest() and pointAt() use the same convention, so they agree.

import { clamp, lerp, wrapAngle } from './random.js';

/**
 * The circuit's control points, in the order the cars travel them: a long
 * bottom straight past the grandstand, a climbing right-hander, a tight
 * hairpin at the top right, esses across the top, and a falling left side
 * back to the start. Chosen so the shape reads at a glance.
 */
export const CONTROL_POINTS = [
  [420, 1420], [1050, 1500], [1700, 1460], [2260, 1300],
  [2560, 980], [2470, 640], [2080, 520], [1900, 240],
  [1400, 200], [1050, 420], [760, 330], [430, 560],
  [300, 950], [330, 1200],
];

/** Samples taken per control-point span; the polyline ends up near 16 units a step. */
const SAMPLES_PER_SPAN = 26;

/** One point on a closed Catmull-Rom spline through points p0..p3 at t in [0, 1]. */
function splinePoint(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/**
 * Build the track: samples with position, heading, cumulative arc length and
 * curvature, plus the two lookups the game runs on.
 */
export function buildTrack() {
  const points = CONTROL_POINTS;
  const count = points.length;
  const raw = [];
  for (let i = 0; i < count; i += 1) {
    const p0 = points[(i + count - 1) % count];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    for (let j = 0; j < SAMPLES_PER_SPAN; j += 1) {
      raw.push(splinePoint(p0, p1, p2, p3, j / SAMPLES_PER_SPAN));
    }
  }
  const n = raw.length;
  const samples = new Array(n);
  let length = 0;
  for (let i = 0; i < n; i += 1) {
    const [x, y] = raw[i];
    const [nx, ny] = raw[(i + 1) % n];
    if (i > 0) length += Math.hypot(x - raw[i - 1][0], y - raw[i - 1][1]);
    samples[i] = {
      x, y,
      angle: Math.atan2(ny - y, nx - x),
      s: length,
      curvature: 0,
    };
  }
  const totalLength = length + Math.hypot(raw[0][0] - raw[n - 1][0], raw[0][1] - raw[n - 1][1]);

  // Curvature: heading change per unit of arc, averaged over a short window so
  // single-sample noise never reaches the AI's braking decisions.
  for (let i = 0; i < n; i += 1) {
    let turn = 0;
    let span = 0;
    for (let k = -3; k < 3; k += 1) {
      const a = samples[(i + k + n) % n];
      const b = samples[(i + k + 1 + n) % n];
      turn += wrapAngle(b.angle - a.angle);
      span += Math.hypot(b.x - a.x, b.y - a.y);
    }
    samples[i].curvature = span > 0 ? turn / span : 0;
  }

  /** The sample index whose arc range holds s (s already wrapped into [0, length)). */
  function indexAt(s) {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Wrap any distance along the track into [0, length). */
  function wrapS(s) {
    let wrapped = s % totalLength;
    if (wrapped < 0) wrapped += totalLength;
    return wrapped;
  }

  /**
   * The centreline at distance s, slid sideways by `lateral` along the left
   * normal: { x, y, angle, curvature }.
   */
  function pointAt(s, lateral = 0) {
    const wrapped = wrapS(s);
    const i = indexAt(wrapped);
    const a = samples[i];
    const b = samples[(i + 1) % n];
    const segLength = (i + 1 < n ? samples[i + 1].s : totalLength) - a.s;
    const t = segLength > 0 ? clamp((wrapped - a.s) / segLength, 0, 1) : 0;
    const angle = a.angle + wrapAngle(b.angle - a.angle) * t;
    const cx = lerp(a.x, b.x, t);
    const cy = lerp(a.y, b.y, t);
    return {
      x: cx - Math.sin(angle) * lateral,
      y: cy + Math.cos(angle) * lateral,
      angle,
      curvature: lerp(a.curvature, b.curvature, t),
    };
  }

  /**
   * The closest centreline point to (x, y), searching a window of samples
   * around `hint` (a sample index from the last call; cars move continuously,
   * so the closest point is never far from it). Returns the arc distance s of
   * the closest point, the signed lateral offset, and the sample index to
   * keep as the next hint.
   */
  function nearest(x, y, hint) {
    let best = null;
    for (let k = -40; k < 40; k += 1) {
      const i = (hint + k + n * 2) % n;
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const segLen2 = abx * abx + aby * aby;
      const t = segLen2 > 0 ? clamp(((x - a.x) * abx + (y - a.y) * aby) / segLen2, 0, 1) : 0;
      const cx = a.x + abx * t;
      const cy = a.y + aby * t;
      const dx = x - cx;
      const dy = y - cy;
      const dist2 = dx * dx + dy * dy;
      if (best === null || dist2 < best.dist2) {
        const segLength = (i + 1 < n ? samples[i + 1].s : totalLength) - a.s;
        best = {
          dist2,
          s: a.s + segLength * t,
          lateral: dx * -Math.sin(a.angle) + dy * Math.cos(a.angle),
          index: i,
        };
      }
    }
    return best;
  }

  /** The distance from (x, y) to the centreline, by a full scan: for placing scenery. */
  function clearance(x, y) {
    let min = Infinity;
    for (let i = 0; i < n; i += 4) {
      const dx = x - samples[i].x;
      const dy = y - samples[i].y;
      const d = dx * dx + dy * dy;
      if (d < min) min = d;
    }
    return Math.sqrt(min);
  }

  return { samples, length: totalLength, pointAt, nearest, wrapS, clearance };
}
