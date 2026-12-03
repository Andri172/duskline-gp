// The race itself: four cars on the Duskline circuit, stepped at a fixed
// 1/60 s. The player is driven by the controls main.js passes in; the three
// rivals are driven by the pure-pursuit driver below, which is also the
// autopilot the screenshot scenes use for the player's car.
//
// Car physics are the classic arcade split: velocity is kept in world space,
// then read each step as a forward speed and a sideways slide along the car's
// own axes. The slide decays fast on tarmac (grip) and slowly with the
// handbrake pulled or the wheel wound on at speed (drift), and the heading
// turns with the wheel — so a drifting car visibly travels one way while it
// points another, lays rubber, and throws smoke.

import { CAR, ENTRANTS, KMH, RACE, ROAD, STEP } from './config.js';
import { clamp, range, wrapAngle } from './random.js';
import { buildTrack } from './track.js';

export const EVENT_BEEP = 1;
export const EVENT_GO = 2;
export const EVENT_PLAYER_LAP = 4;
export const EVENT_PLAYER_FINISH = 8;
export const EVENT_SCRAPE = 16;

/** Race phases: on the grid (title), lights, racing, finished. */
export const PHASE_GRID = 'grid';
export const PHASE_LIGHTS = 'lights';
export const PHASE_RACING = 'racing';
export const PHASE_FINISHED = 'finished';

/** How hard the pursuit driver is willing to corner, as lateral acceleration. */
const AI_LAT_ACCEL = 305;
const AUTOPILOT_LAT_ACCEL = 330;

/** Grid slots: distance behind the start line and lateral offset, per car. */
export const GRID_SLOTS = [
  { back: 88, lateral: 44 },
  { back: 44, lateral: -44 },
  { back: 44, lateral: 44 },
  { back: 88, lateral: -44 },
];

const MAX_PARTICLES = 420;
const MAX_SKIDS = 5200;

function freshCar(entrant, index) {
  return {
    index,
    name: entrant.name,
    body: entrant.body,
    trim: entrant.trim,
    topSpeed: entrant.topSpeed,
    isPlayer: index === 0,
    // Kinematics.
    x: 0, y: 0, angle: 0, vx: 0, vy: 0,
    steerVis: 0,
    // Track standing: s is the wrapped arc position, u the unwrapped one;
    // raceProgress is u measured from the start line, so laps tick over
    // exactly on the chequered band and the grid's stagger stays honest.
    s: 0, u: 0, uStart: 0, gridBack: 0, lateral: 0, trackIndex: 0,
    raceProgress: 0, lap: 1, place: index + 1,
    lapStart: 0, lapTimes: [], bestLap: null,
    finished: false, finishTime: null,
    // Feel: how hard the car is sliding, whether it is off the road, and the
    // scrape flash timer after a touch with another car.
    slide: 0, offroad: false, scrapeT: 0,
    // The pursuit driver's memory: a preferred line offset and its phase.
    lineBase: (index - 1.5) * 26,
    linePhase: index * 1.7,
  };
}

export function createWorld(random) {
  const track = buildTrack();
  const cars = ENTRANTS.map((entrant, index) => freshCar(entrant, index));
  const particles = [];
  const skids = [];

  const state = {
    track,
    cars,
    player: cars[0],
    particles,
    skids,
    phase: PHASE_GRID,
    /** Seconds since the world was created: drives menu animation. */
    time: 0,
    /** The countdown clock while the lights are running. */
    lightsT: 0,
    /** How many red lights are lit (0..3); -1 once they go green. */
    lightsLit: 0,
    /** Seconds since the green light. */
    raceTime: 0,
    /** A banner message and how long it stays: GO, FINAL LAP, FINISH. */
    banner: '',
    bannerT: 0,
    winner: null,
  };

  /** Put every car on its grid slot, nose on the centreline's heading. */
  function reset() {
    for (const car of cars) {
      const slot = GRID_SLOTS[car.index];
      const startS = track.wrapS(-slot.back);
      const pose = track.pointAt(startS, slot.lateral);
      car.x = pose.x;
      car.y = pose.y;
      car.angle = pose.angle;
      car.vx = 0;
      car.vy = 0;
      car.steerVis = 0;
      car.s = startS;
      car.u = -slot.back;
      car.uStart = -slot.back;
      car.gridBack = slot.back;
      car._prevS = undefined;
      car._rear = undefined;
      car.lateral = slot.lateral;
      const near = track.nearest(car.x, car.y, 0);
      car.trackIndex = near.index;
      car.raceProgress = 0;
      car.lap = 1;
      car.place = car.index + 1;
      car.lapStart = 0;
      car.lapTimes = [];
      car.bestLap = null;
      car.finished = false;
      car.finishTime = null;
      car.slide = 0;
      car.offroad = false;
      car.scrapeT = 0;
    }
    particles.length = 0;
    skids.length = 0;
    state.phase = PHASE_GRID;
    state.lightsT = 0;
    state.lightsLit = 0;
    state.raceTime = 0;
    state.banner = '';
    state.bannerT = 0;
    state.winner = null;
  }

  /** Begin the start-light sequence from the grid. */
  function startLights() {
    if (state.phase !== PHASE_GRID && state.phase !== PHASE_FINISHED) return;
    reset();
    state.phase = PHASE_LIGHTS;
    state.lightsT = RACE.countdownSeconds;
    state.lightsLit = 0;
  }

  /** Skip the lights (screenshot scenes): the race is already running. */
  function forceStart() {
    state.phase = PHASE_RACING;
    state.lightsLit = -1;
  }

  // ---- particles and skid marks -------------------------------------------

  function spawn(kind, x, y, vx, vy, life, size) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push({ kind, x, y, vx, vy, life, maxLife: life, size });
  }

  function laySkid(car, prev) {
    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    const back = -CAR.length * 0.32;
    const side = CAR.width * 0.42;
    const left = {
      x: car.x + cos * back - sin * -side,
      y: car.y + sin * back + cos * -side,
    };
    const right = {
      x: car.x + cos * back - sin * side,
      y: car.y + sin * back + cos * side,
    };
    if (prev) {
      skids.push({ x1: prev.left.x, y1: prev.left.y, x2: left.x, y2: left.y, alpha: 0.5 });
      skids.push({ x1: prev.right.x, y1: prev.right.y, x2: right.x, y2: right.y, alpha: 0.5 });
      if (skids.length > MAX_SKIDS) skids.splice(0, skids.length - MAX_SKIDS);
    }
    return { left, right };
  }

  // ---- the pursuit driver (rivals and the screenshot autopilot) -----------

  /**
   * Drive `car` like a racing driver: aim at a point a lookahead ahead on
   * the centreline, shifted to the car's preferred line, and pick a target
   * speed from the curvature there — braking early for the hairpin is what
   * keeps the field honest. Returns a controls object like the player's.
   */
  function pursuitControls(car, latAccel) {
    const forwardSpeed = car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle);
    const look = clamp(56 + Math.abs(forwardSpeed) * 0.46, 70, 260);
    const line = car.lineBase + Math.sin(car.u * 0.0011 + car.linePhase) * 22;
    const target = track.pointAt(car.s + look, line);
    const desired = Math.atan2(target.y - car.y, target.x - car.x);
    const diff = wrapAngle(desired - car.angle);
    const steer = clamp(diff * 2.3, -1, 1);
    const ahead = track.pointAt(car.s + look * 1.35, 0);
    const curveSpeed = Math.sqrt(latAccel / Math.max(Math.abs(ahead.curvature), 0.00035));
    let targetSpeed = Math.min(car.topSpeed, curveSpeed);
    if (Math.abs(diff) > 0.55) targetSpeed = Math.min(targetSpeed, 210);
    // Traffic: a car close ahead caps the target speed to its pace (with a
    // small following gap) and earns a steering nudge toward the open side,
    // so the field strings out instead of knotting into a rolling roadblock.
    const cosA = Math.cos(car.angle);
    const sinA = Math.sin(car.angle);
    let steerBias = 0;
    for (const other of cars) {
      if (other === car) continue;
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const aheadDist = dx * cosA + dy * sinA;
      const sideDist = -dx * sinA + dy * cosA;
      if (aheadDist > 0 && aheadDist < 100 && Math.abs(sideDist) < 36) {
        const otherForward = other.vx * cosA + other.vy * sinA;
        targetSpeed = Math.min(targetSpeed, Math.max(60, otherForward + (aheadDist - 55) * 1.2));
        steerBias = sideDist > 0 ? -0.22 : 0.22;
      }
    }
    return {
      steer: clamp(steer + steerBias, -1, 1),
      throttle: forwardSpeed < targetSpeed - 6,
      brake: forwardSpeed > targetSpeed + 22,
      handbrake: forwardSpeed > targetSpeed + 55 && Math.abs(ahead.curvature) > 0.0035,
    };
  }

  // ---- one car, one step ----------------------------------------------------

  function stepCar(car, controls, dt) {
    // Steering first, its authority read from the speed the car already has.
    // The world-space velocity is NOT turned with the car: it is re-read
    // along the new heading below, and the sideways part that appears is the
    // slide — the whole feel of the game lives in that gap.
    const cos0 = Math.cos(car.angle);
    const sin0 = Math.sin(car.angle);
    const speedBefore = car.vx * cos0 + car.vy * sin0;
    const speedRatio = clamp(Math.abs(speedBefore) / CAR.steerSpeed, 0, 1)
      * (1 - 0.32 * clamp(Math.abs(speedBefore) / car.topSpeed, 0, 1));
    const direction = speedBefore < -1 ? -1 : 1;
    car.angle += controls.steer * CAR.turnRate * speedRatio * direction * dt;
    car.steerVis += (controls.steer - car.steerVis) * Math.min(1, dt * 10);

    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    let forward = car.vx * cos + car.vy * sin;
    let slide = -car.vx * sin + car.vy * cos;

    // Longitudinal: throttle, brake and reverse share the pedals like a real car.
    if (controls.throttle) {
      forward += (forward < 0 ? CAR.brake : CAR.accel) * dt;
    }
    if (controls.brake) {
      if (forward > 12) forward -= CAR.brake * dt;
      else forward -= CAR.accel * 0.62 * dt;
    }
    forward -= forward * CAR.drag * dt;
    if (forward > 0) forward = Math.max(0, forward - CAR.rollDrag * dt);
    else if (forward < 0) forward = Math.min(0, forward + CAR.rollDrag * dt);
    forward = clamp(forward, -CAR.maxReverse, car.topSpeed);

    // Off the road the grass caps the speed and churns up dust.
    const near = track.nearest(car.x, car.y, car.trackIndex);
    car.trackIndex = near.index;
    car.s = near.s;
    car.lateral = near.lateral;
    car.offroad = Math.abs(near.lateral) > ROAD.halfWidth - 8;
    if (car.offroad) {
      if (forward > CAR.grassMax) forward -= (forward - CAR.grassMax) * CAR.grassDrag * dt;
      if (Math.abs(forward) > 90 && random() < 0.5) {
        spawn('dust', car.x - cos * 18, car.y - sin * 18,
          -car.vx * 0.12 + range(random, -14, 14), -car.vy * 0.12 + range(random, -14, 14),
          range(random, 0.35, 0.7), range(random, 5, 10));
      }
    }

    // Grip: the tyres pull the slide back toward the heading — fast on
    // tarmac, slowly with the handbrake pulled or the wheel wound on hard at
    // speed, so a drift travels sideways long enough to read on screen, lay
    // rubber and cost speed.
    const drifting = controls.handbrake
      || (Math.abs(controls.steer) > 0.55 && Math.abs(forward) > CAR.driftSpeed);
    const grip = drifting ? CAR.driftGrip : CAR.grip;
    const slideBefore = slide;
    slide *= Math.exp(-grip * dt);
    if (drifting) forward -= Math.sign(forward) * Math.min(Math.abs(forward), Math.abs(slideBefore - slide) * 1.1);
    car.slide = clamp(Math.abs(slide) / 190, 0, 1);

    // Rubber and smoke while the rear is stepped out or the wheels spin.
    const rearBefore = car._rear;
    if ((car.slide > 0.16 && Math.abs(forward) > 120) || (controls.throttle && Math.abs(forward) < 40 && state.phase === PHASE_RACING)) {
      car._rear = laySkid(car, rearBefore);
      if (car.slide > 0.3 && random() < 0.65) {
        spawn('smoke', car.x - Math.cos(car.angle) * 16, car.y - Math.sin(car.angle) * 16,
          -car.vx * 0.08 + range(random, -10, 10), -car.vy * 0.08 + range(random, -10, 10),
          range(random, 0.4, 0.85), range(random, 6, 12));
      }
    } else {
      car._rear = undefined;
    }

    // Recompose along the heading and integrate.
    car.vx = forward * cos - slide * sin;
    car.vy = forward * sin + slide * cos;
    car.x += car.vx * dt;
    car.y += car.vy * dt;

    // Standing: unwrap the arc position so laps and places are simple.
    let delta = car.s - (car._prevS ?? car.s);
    if (delta < -track.length / 2) delta += track.length;
    else if (delta > track.length / 2) delta -= track.length;
    car.u += delta;
    car._prevS = car.s;
    car.raceProgress = car.u + car.gridBack;
    if (car.scrapeT > 0) car.scrapeT -= dt;
  }

  /** Bumpers: circles push apart, speeds bleed, sparks fly. Returns true on a new touch. */
  function collide() {
    let touched = false;
    for (let i = 0; i < cars.length; i += 1) {
      for (let j = i + 1; j < cars.length; j += 1) {
        const a = cars[i];
        const b = cars[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = CAR.radius * 2 - 4;
        if (dist === 0 || dist >= minDist) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const push = (minDist - dist) / 2;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        // Only the closing speed along the bumpers is cancelled, split
        // between the two cars; their sideways motion is untouched, so a
        // touch costs a scrape, not a standstill.
        const relN = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        const relSpeed = Math.abs(relN);
        if (relN < 0) {
          a.vx += nx * relN * 0.5;
          a.vy += ny * relN * 0.5;
          b.vx -= nx * relN * 0.5;
          b.vy -= ny * relN * 0.5;
          a.vx *= 0.99;
          a.vy *= 0.99;
          b.vx *= 0.99;
          b.vy *= 0.99;
        }
        if (a.scrapeT <= 0 && b.scrapeT <= 0 && relSpeed > 40) {
          touched = true;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          for (let k = 0; k < 7; k += 1) {
            spawn('spark', mx, my, range(random, -130, 130), range(random, -130, 130),
              range(random, 0.14, 0.3), range(random, 1.6, 2.6));
          }
        }
        a.scrapeT = Math.max(a.scrapeT, 0.25);
        b.scrapeT = Math.max(b.scrapeT, 0.25);
      }
    }
    return touched;
  }

  /** Lap bookkeeping for one car after a step; returns events it raised. */
  function bookkeep(car) {
    let events = 0;
    const lapNow = Math.floor(Math.max(0, car.raceProgress) / track.length) + 1;
    if (!car.finished && lapNow > car.lap) {
      const lapTime = state.raceTime - car.lapStart;
      car.lapTimes.push(lapTime);
      if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
      car.lapStart = state.raceTime;
      car.lap = lapNow;
      if (car.isPlayer) {
        events |= EVENT_PLAYER_LAP;
        if (car.lap === RACE.laps) {
          state.banner = 'FINAL LAP';
          state.bannerT = 2.2;
        }
      }
    }
    if (!car.finished && car.raceProgress >= RACE.laps * track.length) {
      car.finished = true;
      car.finishTime = state.raceTime;
      if (state.winner === null) state.winner = car;
      if (car.isPlayer) {
        events |= EVENT_PLAYER_FINISH;
        state.banner = 'FINISH';
        state.bannerT = 3;
      }
    }
    return events;
  }

  function updatePlaces() {
    const order = [...cars].sort((a, b) => b.raceProgress - a.raceProgress);
    order.forEach((car, i) => {
      car.place = i + 1;
    });
  }

  function stepParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-1.6 * dt);
      p.vy *= Math.exp(-1.6 * dt);
    }
  }

  /**
   * Advance the world one fixed step. `playerControls` drives the player's
   * car while racing; it is ignored on the grid and under the lights.
   * Returns EVENT_* flags for sounds and announcements.
   */
  function step(dt, playerControls) {
    let events = 0;
    state.time += dt;
    if (state.bannerT > 0) state.bannerT -= dt;

    if (state.phase === PHASE_LIGHTS) {
      const before = Math.ceil(state.lightsT);
      state.lightsT -= dt;
      const lit = clamp(Math.floor((RACE.countdownSeconds - state.lightsT) / 0.9) + 1, 0, 3);
      if (lit !== state.lightsLit) {
        state.lightsLit = lit;
        events |= EVENT_BEEP;
      }
      if (state.lightsT <= 0) {
        state.phase = PHASE_RACING;
        state.lightsLit = -1;
        state.banner = 'GO!';
        state.bannerT = 1.1;
        events |= EVENT_GO;
      }
      return events;
    }

    if (state.phase === PHASE_RACING || state.phase === PHASE_FINISHED) {
      state.raceTime += dt;
      for (const car of cars) {
        if (car.finished && state.phase === PHASE_FINISHED) {
          stepCar(car, { steer: 0, throttle: false, brake: true, handbrake: false }, dt);
        } else if (car.isPlayer) {
          const controls = state.phase === PHASE_RACING && !car.finished
            ? playerControls
            : pursuitControls(car, AUTOPILOT_LAT_ACCEL);
          stepCar(car, controls, dt);
        } else {
          stepCar(car, pursuitControls(car, AI_LAT_ACCEL), dt);
        }
        events |= bookkeep(car);
      }
      if (collide()) events |= EVENT_SCRAPE;
      updatePlaces();
      stepParticles(dt);
      if (state.player.finished && state.phase === PHASE_RACING) {
        state.phase = PHASE_FINISHED;
      }
    }
    return events;
  }

  reset();

  return {
    state,
    reset,
    startLights,
    forceStart,
    step,
    /** The screenshot scenes drive the player's car with this. */
    autopilot(car) {
      return pursuitControls(car, AUTOPILOT_LAT_ACCEL);
    },
  };
}

/** Format a race time as m:ss.mmm (or ss.mmm under a minute). */
export function formatTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--.---';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  const secText = rest.toFixed(3).padStart(6, '0');
  return minutes > 0 ? `${minutes}:${secText}` : secText;
}

/** The player's speed for the speedometer, in km/h. */
export function speedKmh(car) {
  return Math.round(Math.hypot(car.vx, car.vy) * KMH);
}

export { STEP };
