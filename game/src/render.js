// The renderer: everything the player sees, drawn on one canvas.
//
// The circuit and its scenery are painted once into an offscreen layer the
// size of the world (turf, pond, trees, grandstand, the road with its kerbs
// and chequered start line), because none of it ever moves. Each frame then
// draws that layer through the camera, lays the skid marks, steps the
// particles and cars over it, and finishes with the HUD — lap counter, race
// clock, position and the big speed readout — which never sits on the road
// the player is reading.

import { CAR, FONT, PALETTE, RACE, ROAD, WORLD } from './config.js';
import { createRandom, clamp } from './random.js';
import { GRID_SLOTS, PHASE_FINISHED, PHASE_LIGHTS, PHASE_RACING, formatTime, speedKmh } from './world.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_RACE = 'race';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_FINISH = 'finish';

/** World units shown vertically by the race camera: close enough to feel fast. */
const RACE_VIEW_HEIGHT = 800;

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** Paint the whole circuit and scenery into an offscreen canvas, once. */
function paintTrackLayer(track) {
  const layer = document.createElement('canvas');
  layer.width = WORLD.width;
  layer.height = WORLD.height;
  const ctx = layer.getContext('2d');
  const random = createRandom(20261202);
  const samples = track.samples;

  // Turf: a base fill, soft patches of lighter and darker ground, speckles.
  ctx.fillStyle = PALETTE.turf;
  ctx.fillRect(0, 0, WORLD.width, WORLD.height);
  ctx.globalAlpha = 0.45;
  for (let i = 0; i < 64; i += 1) {
    const x = random() * WORLD.width;
    const y = random() * WORLD.height;
    const r = 90 + random() * 260;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = random() < 0.5 ? PALETTE.turfLight : PALETTE.turfDark;
    grad.addColorStop(0, tone);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.13)';
  for (let i = 0; i < 2600; i += 1) {
    ctx.fillRect(random() * WORLD.width, random() * WORLD.height, 3, 3);
  }
  ctx.fillStyle = 'rgba(255, 240, 200, 0.05)';
  for (let i = 0; i < 900; i += 1) {
    ctx.fillRect(random() * WORLD.width, random() * WORLD.height, 2, 2);
  }

  // The infield pond, west of the hairpin.
  ctx.fillStyle = PALETTE.pondRim;
  ctx.beginPath();
  ctx.ellipse(1500, 830, 300, 168, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.pond;
  ctx.beginPath();
  ctx.ellipse(1500, 830, 272, 146, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(190, 225, 255, 0.10)';
  ctx.beginPath();
  ctx.ellipse(1420, 790, 130, 52, 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Trees: clusters kept well clear of the road and out of the pond.
  for (let i = 0; i < 300; i += 1) {
    const x = 60 + random() * (WORLD.width - 120);
    const y = 60 + random() * (WORLD.height - 120);
    if (track.clearance(x, y) < ROAD.halfWidth + 74) continue;
    const pondDx = (x - 1500) / 340;
    const pondDy = (y - 830) / 210;
    if (pondDx * pondDx + pondDy * pondDy < 1) continue;
    const r = 10 + random() * 14;
    ctx.fillStyle = PALETTE.tree;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.treeTop;
    ctx.beginPath();
    ctx.arc(x - r * 0.22, y - r * 0.22, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // The road: a kerb band first (dashed red and white passes that peek out
  // on both edges), the asphalt over it, a worn centre, then the edge lines
  // and the dashed centre line the driver reads speed from.
  const roadPath = new Path2D();
  samples.forEach((p, i) => {
    if (i === 0) roadPath.moveTo(p.x, p.y);
    else roadPath.lineTo(p.x, p.y);
  });
  roadPath.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PALETTE.kerbRed;
  ctx.lineWidth = ROAD.halfWidth * 2 + 18;
  ctx.setLineDash([30, 30]);
  ctx.lineDashOffset = 0;
  ctx.stroke(roadPath);
  ctx.strokeStyle = PALETTE.kerbWhite;
  ctx.lineDashOffset = 30;
  ctx.stroke(roadPath);
  ctx.setLineDash([]);
  ctx.strokeStyle = PALETTE.asphalt;
  ctx.lineWidth = ROAD.halfWidth * 2;
  ctx.stroke(roadPath);
  ctx.strokeStyle = PALETTE.asphaltWear;
  ctx.lineWidth = ROAD.halfWidth * 1.15;
  ctx.globalAlpha = 0.5;
  ctx.stroke(roadPath);
  ctx.globalAlpha = 1;

  for (const side of [-1, 1]) {
    ctx.beginPath();
    samples.forEach((p, i) => {
      const off = (ROAD.halfWidth - 7) * side;
      const x = p.x - Math.sin(p.angle) * off;
      const y = p.y + Math.cos(p.angle) * off;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = PALETTE.edgeLine;
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.beginPath();
  samples.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.strokeStyle = PALETTE.centreDash;
  ctx.lineWidth = 5;
  ctx.setLineDash([34, 46]);
  ctx.stroke(roadPath);
  ctx.setLineDash([]);

  // Corner chevrons on the fast bends, pointing the way round.
  let lastChevronS = -200;
  for (const p of samples) {
    if (Math.abs(p.curvature) < 0.0026 || p.s - lastChevronS < 130) continue;
    lastChevronS = p.s;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.fillStyle = 'rgba(244, 239, 227, 0.20)';
    for (const dx of [-16, 8]) {
      ctx.beginPath();
      ctx.moveTo(dx, -17);
      ctx.lineTo(dx + 15, 0);
      ctx.lineTo(dx, 17);
      ctx.lineTo(dx + 6, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Tyre stacks guarding the outside of the corners.
  let lastStackS = -160;
  for (const p of samples) {
    if (Math.abs(p.curvature) < 0.0024 || p.s - lastStackS < 105) continue;
    lastStackS = p.s;
    const off = -Math.sign(p.curvature) * (ROAD.halfWidth + 36);
    const x = p.x - Math.sin(p.angle) * off;
    const y = p.y + Math.cos(p.angle) * off;
    for (const [dx, dy, r] of [[0, 0, 15], [-17, 7, 12], [16, 9, 12]]) {
      ctx.fillStyle = PALETTE.tyreStack;
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.tyreTop;
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Floodlight glows along the lap.
  for (let s = 120; s < track.length; s += 430) {
    const side = (Math.floor(s / 430) % 2 === 0) ? 1 : -1;
    const p = track.pointAt(s, side * (ROAD.halfWidth + 30));
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 190);
    grad.addColorStop(0, 'rgba(255, 196, 96, 0.16)');
    grad.addColorStop(1, 'rgba(255, 196, 96, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 190, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0d0f12';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd98c';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // The grandstand on the start straight: stepped rows of seats under a roof.
  const stand = { x: 1250, y: 1690, w: 560, h: 112 };
  ctx.fillStyle = 'rgba(10, 12, 15, 0.35)';
  ctx.fillRect(stand.x - 14, stand.y + stand.h - 6, stand.w + 28, 16);
  for (let row = 0; row < 5; row += 1) {
    const y = stand.y + 16 + row * 19;
    ctx.fillStyle = row % 2 === 0 ? '#2b3442' : '#232b37';
    ctx.fillRect(stand.x + row * 8, y, stand.w - row * 16, 14);
    for (let seat = 0; seat < 21; seat += 1) {
      ctx.fillStyle = ['#c8553d', '#588157', '#f2cc8f', '#7d8597', '#e07a5f'][(seat * 7 + row * 3) % 5];
      ctx.globalAlpha = 0.8;
      ctx.fillRect(stand.x + row * 8 + 14 + seat * 25, y + 3, 13, 8);
    }
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#11151b';
  ctx.fillRect(stand.x - 18, stand.y - 14, stand.w + 36, 16);
  ctx.fillStyle = PALETTE.amber;
  ctx.font = `700 30px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('DUSKLINE', stand.x + stand.w / 2, stand.y + 74);

  // Grid slots, faint boxes behind the start line.
  for (const slot of GRID_SLOTS) {
    const pose = track.pointAt(track.wrapS(-slot.back), slot.lateral);
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.strokeStyle = 'rgba(244, 239, 227, 0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(-CAR.length / 2 - 5, -CAR.width / 2 - 5, CAR.length + 10, CAR.width + 10);
    ctx.restore();
  }

  // The start gantry: a dark bar across the road with three lamp housings.
  const gantry = track.pointAt(4, 0);
  ctx.save();
  ctx.translate(gantry.x, gantry.y);
  ctx.rotate(gantry.angle);
  ctx.fillStyle = '#101318';
  ctx.fillRect(-7, -ROAD.halfWidth - 16, 14, ROAD.halfWidth * 2 + 32);
  ctx.fillStyle = '#1d222a';
  ctx.fillRect(-11, -30, 22, 60);
  for (const dy of [-18, 0, 18]) {
    ctx.fillStyle = '#05070a';
    ctx.beginPath();
    ctx.arc(0, dy, 7.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // The chequered start/finish line itself, two rows of squares across the road.
  const line = track.pointAt(0, 0);
  ctx.save();
  ctx.translate(line.x, line.y);
  ctx.rotate(line.angle);
  const cols = 8;
  const rows = 2;
  const cellW = 13;
  const cellH = (ROAD.halfWidth * 2) / cols;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      ctx.fillStyle = (r + c) % 2 === 0 ? PALETTE.chequerLight : PALETTE.chequerDark;
      ctx.fillRect(-cellW + r * cellW, -ROAD.halfWidth + c * cellH, cellW, cellH + 0.5);
    }
  }
  ctx.restore();

  return layer;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let layer = null;
  let camX = WORLD.width / 2;
  let camY = WORLD.height / 2;
  let camZoom = 0.4;
  let camReady = false;
  let lastNow = -1;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    return { w: canvas.width, h: canvas.height };
  }

  function drawCar(car, time) {
    ctx.save();
    ctx.translate(car.x, car.y);
    // Headlight beams, thrown ahead before the body so the body sits on top.
    ctx.save();
    ctx.rotate(car.angle);
    const beam = ctx.createLinearGradient(18, 0, 150, 0);
    beam.addColorStop(0, PALETTE.headlight);
    beam.addColorStop(1, 'rgba(255, 216, 140, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(18, -7);
    ctx.lineTo(150, -34);
    ctx.lineTo(150, 34);
    ctx.lineTo(18, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // Shadow.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    roundRectPath(ctx, -CAR.length / 2 + 4, -CAR.width / 2 + 6, CAR.length, CAR.width, 8);
    ctx.fill();
    ctx.rotate(car.angle);
    // Wheels; the fronts turn with the wheel.
    ctx.fillStyle = '#0b0d10';
    const wheelW = 10;
    const wheelH = 6.5;
    for (const [wx, wy, front] of [[14, -13.5, 1], [14, 13.5, 1], [-14, -13.5, 0], [-14, 13.5, 0]]) {
      ctx.save();
      ctx.translate(wx, wy);
      if (front) ctx.rotate(car.steerVis * 0.42);
      ctx.fillRect(-wheelW / 2, -wheelH / 2, wheelW, wheelH);
      ctx.restore();
    }
    // Body: a tapered nose over a rounded slab, a centre stripe, the canopy.
    const halfL = CAR.length / 2;
    const halfW = CAR.width / 2;
    const bodyPath = new Path2D();
    bodyPath.moveTo(halfL, 0);
    bodyPath.lineTo(halfL - 12, -halfW + 2);
    bodyPath.lineTo(-halfL + 3, -halfW);
    bodyPath.lineTo(-halfL, -halfW + 4);
    bodyPath.lineTo(-halfL, halfW - 4);
    bodyPath.lineTo(-halfL + 3, halfW);
    bodyPath.lineTo(halfL - 12, halfW - 2);
    bodyPath.closePath();
    ctx.fillStyle = car.body;
    ctx.fill(bodyPath);
    ctx.fillStyle = car.trim;
    ctx.fillRect(-halfL + 6, -3, CAR.length - 20, 6);
    ctx.fillStyle = PALETTE.canopy;
    roundRectPath(ctx, -8, -halfW + 5, 17, CAR.width - 10, 5);
    ctx.fill();
    // Tail lights and a nose dot, so direction reads at a glance.
    ctx.fillStyle = PALETTE.tailLight;
    ctx.fillRect(-halfL, -halfW + 3, 3.5, 6);
    ctx.fillRect(-halfL, halfW - 9, 3.5, 6);
    ctx.fillStyle = 'rgba(255, 244, 200, 0.95)';
    ctx.fillRect(halfL - 4, -halfW + 3, 3, 4.5);
    ctx.fillRect(halfL - 4, halfW - 7.5, 3, 4.5);
    // A scrape flashes the car's outline hot for a beat.
    if (car.scrapeT > 0) {
      ctx.strokeStyle = `rgba(255, 150, 60, ${clamp(car.scrapeT * 2.4, 0, 0.8)})`;
      ctx.lineWidth = 2.5;
      ctx.stroke(bodyPath);
    }
    ctx.restore();
    // The player's marker: a bobbing chevron, so your car is never lost.
    if (car.isPlayer) {
      const bob = Math.sin(time * 4) * 3;
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.moveTo(car.x, car.y - 34 + bob);
      ctx.lineTo(car.x - 8, car.y - 44 + bob);
      ctx.lineTo(car.x + 8, car.y - 44 + bob);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawParticles(state) {
    for (const p of state.particles) {
      const lifeRatio = p.life / p.maxLife;
      if (p.kind === 'spark') {
        ctx.strokeStyle = `rgba(255, ${150 + Math.floor(lifeRatio * 80)}, 60, ${lifeRatio})`;
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      } else {
        const radius = p.size * (1.6 - lifeRatio * 0.6);
        ctx.fillStyle = p.kind === 'dust'
          ? `rgba(168, 146, 104, ${lifeRatio * 0.4})`
          : `rgba(198, 200, 214, ${lifeRatio * 0.34})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function panel(x, y, w, h) {
    ctx.fillStyle = PALETTE.panel;
    roundRectPath(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function text(str, x, y, size, colour, align = 'left', weight = 700) {
    ctx.fillStyle = colour;
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
  }

  function drawMinimap(state, x, y, w, h) {
    panel(x, y, w, h);
    const track = state.track;
    const scale = Math.min((w - 18) / WORLD.width, (h - 18) / WORLD.height);
    const ox = x + (w - WORLD.width * scale) / 2;
    const oy = y + (h - WORLD.height * scale) / 2;
    ctx.beginPath();
    track.samples.forEach((p, i) => {
      if (i % 3 !== 0 && i !== 0) return;
      const px = ox + p.x * scale;
      const py = oy + p.y * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(244, 239, 227, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    for (const car of [...state.cars].reverse()) {
      const px = ox + car.x * scale;
      const py = oy + car.y * scale;
      ctx.fillStyle = car.body;
      ctx.beginPath();
      ctx.arc(px, py, car.isPlayer ? 4.4 : 3.4, 0, Math.PI * 2);
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
  }

  function drawLights(state) {
    const w = 252;
    const h = 74;
    const x = (canvas.width - w) / 2;
    const y = 26;
    panel(x, y, w, h);
    for (let i = 0; i < 3; i += 1) {
      const cx = x + w / 2 + (i - 1) * 62;
      const cy = y + h / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 21, 0, Math.PI * 2);
      ctx.fillStyle = i < state.lightsLit ? PALETTE.red : '#2a1214';
      ctx.fill();
      if (i < state.lightsLit) {
        ctx.strokeStyle = 'rgba(255, 81, 71, 0.5)';
        ctx.lineWidth = 5;
        ctx.stroke();
      }
    }
  }

  function drawHud(state, best) {
    const { player } = state;
    const pad = 20;
    // Lap and position, top left.
    panel(pad, pad, 196, 96);
    text(`LAP ${Math.min(player.lap, RACE.laps)}/${RACE.laps}`, pad + 16, pad + 42, 31, PALETTE.ink);
    text(`POS ${player.place}/${state.cars.length}`, pad + 16, pad + 78, 21, PALETTE.amber);
    // Clock, top right: race time, last lap, best lap.
    const clockW = 232;
    panel(canvas.width - pad - clockW, pad, clockW, 96);
    const rx = canvas.width - pad - 16;
    // Once the player is home the clock shows their total, not the still-
    // running race clock the late finishers are measured against.
    text(formatTime(player.finishTime ?? state.raceTime), rx, pad + 40, 28, PALETTE.ink, 'right');
    const last = player.lapTimes.length > 0 ? formatTime(player.lapTimes[player.lapTimes.length - 1]) : '--:--.---';
    text(`LAST ${last}`, rx, pad + 66, 15, PALETTE.inkDim, 'right', 600);
    text(`BEST ${formatTime(player.bestLap)}`, rx, pad + 86, 15, PALETTE.inkDim, 'right', 600);
    // Speed, bottom right: the big readout.
    const speedW = 208;
    const speedH = 104;
    panel(canvas.width - pad - speedW, canvas.height - pad - speedH, speedW, speedH);
    text(String(speedKmh(player)), canvas.width - pad - 16, canvas.height - pad - 34, 52, PALETTE.ink, 'right', 800);
    text('km/h', canvas.width - pad - 16, canvas.height - pad - 12, 16, PALETTE.amber, 'right');
    text(player.offroad ? 'ON THE GRASS' : player.slide > 0.25 ? 'DRIFTING' : 'SPEED',
      canvas.width - pad - speedW + 16, canvas.height - pad - 12, 14, PALETTE.inkDim, 'left', 600);
    // Minimap, bottom left.
    drawMinimap(state, pad, canvas.height - pad - 148, 208, 148);
    // The banner: GO, FINAL LAP, FINISH.
    if (state.bannerT > 0 && state.banner) {
      ctx.globalAlpha = clamp(state.bannerT, 0, 1);
      text(state.banner, canvas.width / 2, 148, 54, state.banner === 'GO!' ? PALETTE.green : PALETTE.amber, 'center', 800);
      ctx.globalAlpha = 1;
    }
  }

  function drawTitle(state, best) {
    // A soft shade at the top and bottom, so the words sit off the road.
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, 'rgba(6, 8, 11, 0.55)');
    grad.addColorStop(0.35, 'rgba(6, 8, 11, 0)');
    grad.addColorStop(0.72, 'rgba(6, 8, 11, 0)');
    grad.addColorStop(1, 'rgba(6, 8, 11, 0.62)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    text('DUSKLINE GP', 44, 92, 64, PALETTE.amber, 'left', 800);
    text('TWILIGHT CIRCUIT RACING', 47, 126, 20, PALETTE.ink, 'left', 600);
    panel(44, canvas.height - 178, 408, 134);
    text('DRIVE', 62, canvas.height - 146, 16, PALETTE.amber);
    text('Steer  ← →  or  A / D        Throttle  ↑  or  W  (or hold mouse)', 62, canvas.height - 118, 16.5, PALETTE.ink, 'left', 500);
    text('Brake / reverse  ↓  or  S     Handbrake  SPACE — drift the hairpin', 62, canvas.height - 92, 16.5, PALETTE.ink, 'left', 500);
    text('Pause  P        Mute  M', 62, canvas.height - 66, 16.5, PALETTE.ink, 'left', 500);
    const pulse = 0.65 + 0.35 * Math.sin(state.time * 3.2);
    ctx.globalAlpha = pulse;
    text('PRESS ENTER OR CLICK TO RACE', canvas.width - 44, canvas.height - 66, 25, PALETTE.ink, 'right', 800);
    ctx.globalAlpha = 1;
    text(`${RACE.laps} LAPS · 4 CARS · THE DUSKLINE CIRCUIT`, canvas.width - 44, canvas.height - 100, 17, PALETTE.inkDim, 'right', 600);
    if (best !== null) {
      text(`YOUR BEST TOTAL  ${formatTime(best)}`, canvas.width - 44, 60, 18, PALETTE.inkDim, 'right', 600);
    }
  }

  function placeWord(place) {
    return ['1ST', '2ND', '3RD', '4TH'][place - 1] ?? `${place}TH`;
  }

  function drawFinish(state, best) {
    ctx.fillStyle = 'rgba(6, 8, 11, 0.55)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const { player } = state;
    const w = 560;
    const h = 512;
    const x = (canvas.width - w) / 2;
    const y = (canvas.height - h) / 2;
    panel(x, y, w, h);
    text('FINISH', x + w / 2, y + 62, 40, PALETTE.amber, 'center', 800);
    text(`YOU PLACED ${placeWord(player.place)} OF ${state.cars.length}`, x + w / 2, y + 100, 24, PALETTE.ink, 'center');
    text(`TOTAL  ${formatTime(player.finishTime)}`, x + 44, y + 152, 23, PALETTE.ink);
    text(`BEST LAP  ${formatTime(player.bestLap)}`, x + w - 44, y + 152, 23, PALETTE.ink, 'right');
    let rowY = y + 192;
    text('YOUR LAPS', x + 44, rowY, 15, PALETTE.inkDim, 'left', 600);
    rowY += 8;
    player.lapTimes.forEach((lapTime, i) => {
      rowY += 26;
      text(`Lap ${i + 1}`, x + 44, rowY, 18, PALETTE.ink, 'left', 500);
      text(formatTime(lapTime), x + 220, rowY, 18, PALETTE.ink, 'left', 600);
    });
    rowY += 40;
    text('RESULTS', x + 44, rowY, 15, PALETTE.inkDim, 'left', 600);
    const order = [...state.cars].sort((a, b) => a.place - b.place);
    for (const car of order) {
      rowY += 26;
      ctx.fillStyle = car.body;
      ctx.fillRect(x + 44, rowY - 13, 14, 14);
      text(`${car.place}. ${car.name}`, x + 68, rowY, 18, car.isPlayer ? PALETTE.amber : PALETTE.ink, 'left', car.isPlayer ? 800 : 500);
      const detail = car.finishTime !== null
        ? formatTime(car.finishTime)
        : `+${Math.max(0, Math.round((player.raceProgress - car.raceProgress)))} m back`;
      text(detail, x + w - 44, rowY, 18, PALETTE.inkDim, 'right', 600);
    }
    if (best !== null) {
      text(`YOUR BEST TOTAL  ${formatTime(best)}`, x + w / 2, y + h - 52, 15, PALETTE.inkDim, 'center', 600);
    }
    const pulse = 0.65 + 0.35 * Math.sin(state.time * 3.2);
    ctx.globalAlpha = pulse;
    text('PRESS ENTER OR CLICK TO RACE AGAIN', x + w / 2, y + h - 20, 17, PALETTE.ink, 'center', 700);
    ctx.globalAlpha = 1;
  }

  function drawPaused() {
    ctx.fillStyle = 'rgba(6, 8, 11, 0.55)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    text('PAUSED', canvas.width / 2, canvas.height / 2 - 8, 46, PALETTE.ink, 'center', 800);
    text('P OR ESC TO RESUME', canvas.width / 2, canvas.height / 2 + 30, 18, PALETTE.inkDim, 'center', 600);
  }

  /**
   * Draw the world and the screen over it. `screen` is one of the SCREEN_*
   * constants; `best` is the player's best total time, or null.
   */
  function draw(state, screen, best, nowMs) {
    const { w, h } = resize();
    if (layer === null) layer = paintTrackLayer(state.track);
    const dt = lastNow < 0 ? 0 : Math.min(0.1, (nowMs - lastNow) / 1000);
    lastNow = nowMs;

    // Camera: the title takes in the whole circuit; a race follows the player.
    let targetX;
    let targetY;
    let targetZoom;
    if (screen === SCREEN_TITLE) {
      targetX = WORLD.width / 2;
      targetY = WORLD.height / 2;
      targetZoom = Math.min(w / (WORLD.width + 130), h / (WORLD.height + 130));
    } else {
      const player = state.player;
      targetX = player.x + player.vx * 0.34;
      targetY = player.y + player.vy * 0.34;
      targetZoom = h / RACE_VIEW_HEIGHT;
      const viewW = w / targetZoom;
      const viewH = h / targetZoom;
      targetX = clamp(targetX, viewW / 2 - 260, WORLD.width - viewW / 2 + 260);
      targetY = clamp(targetY, viewH / 2 - 260, WORLD.height - viewH / 2 + 260);
    }
    if (!camReady) {
      camX = targetX;
      camY = targetY;
      camZoom = targetZoom;
      camReady = true;
    } else {
      const ease = 1 - Math.exp(-dt * 5.5);
      camX += (targetX - camX) * ease;
      camY += (targetY - camY) * ease;
      camZoom += (targetZoom - camZoom) * (1 - Math.exp(-dt * 3));
    }

    ctx.fillStyle = PALETTE.letterbox;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-camX, -camY);
    ctx.drawImage(layer, 0, 0);
    // Skid marks, oldest first, under the cars.
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    for (const skid of state.skids) {
      ctx.strokeStyle = `rgba(16, 15, 14, ${skid.alpha})`;
      ctx.beginPath();
      ctx.moveTo(skid.x1, skid.y1);
      ctx.lineTo(skid.x2, skid.y2);
      ctx.stroke();
    }
    drawParticles(state);
    for (const car of state.cars) drawCar(car, state.time);
    ctx.restore();

    if (screen === SCREEN_TITLE) drawTitle(state, best);
    else {
      if (state.phase === PHASE_LIGHTS) drawLights(state);
      if (state.phase === PHASE_RACING || state.phase === PHASE_LIGHTS
        || state.phase === PHASE_FINISHED || screen === SCREEN_PAUSED) drawHud(state, best);
      if (screen === SCREEN_PAUSED) drawPaused();
      if (screen === SCREEN_FINISH) drawFinish(state, best);
    }
  }

  /** Jump the camera straight to its target (screenshot scenes). */
  function snap() {
    camReady = false;
  }

  return { draw, snap, resize };
}
