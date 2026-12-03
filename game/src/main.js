// Boot and the one loop: input is read every frame, the world advances in
// fixed 1/60 s steps (several in a slow frame, none in a fast one), and the
// renderer paints what is there. The game moves between four screens:
// title, race (with the start lights and the pause inside it), paused and
// the finish results.
//
// ?seed=N fixes the race's random seed. ?shot=cover|race|drift|finish (with
// &seed=N) stages that scene instead of running the loop, paints it twice
// and sets window.__shotReady for a screenshot.

import { BEST_KEY, RACE, STEP } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld, EVENT_BEEP, EVENT_GO, EVENT_PLAYER_FINISH, EVENT_PLAYER_LAP,
  PHASE_FINISHED, PHASE_LIGHTS, PHASE_RACING,
} from './world.js';
import { ACTION_CONFIRM, ACTION_MUTE, ACTION_PAUSE, createInput } from './input.js';
import { createAudio } from './audio.js';
import {
  createRenderer, SCREEN_FINISH, SCREEN_PAUSED, SCREEN_RACE, SCREEN_TITLE,
} from './render.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall is dropped, not replayed. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const world = createWorld(createRandom(seed));
const renderer = createRenderer(canvas);

// A small handle for local play-testing tools: the world, and (in game mode)
// the current screen. The game itself never reads it.
window.__duskline = { world, getScreen: () => null };

function readBest() {
  try {
    const value = Number.parseFloat(window.localStorage.getItem(BEST_KEY) ?? '');
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off (private windows): the best time then lasts this visit only.
  }
}

function runShot(name) {
  const screen = stageShot(name, world);
  renderer.snap();
  let painted = 0;
  function paint() {
    renderer.draw(world.state, screen, null, painted * 16.7);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  const audio = createAudio();
  let screen = SCREEN_TITLE;
  window.__duskline.getScreen = () => screen;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();

  function announce(message) {
    status.textContent = message;
  }

  function startRace() {
    world.startLights();
    screen = SCREEN_RACE;
    announce('On the grid. Lights out soon.');
  }

  function handleEvents(events) {
    if (events & EVENT_BEEP) audio.beep(392, 0.14, 0.22);
    if (events & EVENT_GO) {
      audio.beep(784, 0.42, 0.26);
      announce('Go!');
    }
    if (events & EVENT_PLAYER_LAP) {
      audio.beep(587, 0.1, 0.14, 'triangle');
      announce(`Lap ${Math.min(world.state.player.lap, RACE.laps)} of ${RACE.laps}.`);
    }
    if (events & EVENT_PLAYER_FINISH) {
      audio.jingle();
      const total = world.state.player.finishTime;
      if (total !== null && (best === null || total < best)) {
        best = total;
        saveBest(best);
      }
      announce(`Finished. Place ${world.state.player.place} of 4.`);
    }
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_MUTE) {
      audio.start();
      announce(audio.toggleMute() ? 'Sound off.' : 'Sound on.');
    }
    if (actions & ACTION_CONFIRM) {
      audio.start();
      if (screen === SCREEN_TITLE || screen === SCREEN_FINISH) startRace();
      else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_RACE;
        announce('Racing.');
      }
    } else if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_RACE
        && (world.state.phase === PHASE_RACING || world.state.phase === PHASE_LIGHTS)) {
        screen = SCREEN_PAUSED;
        audio.hush();
        announce('Paused.');
      } else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_RACE;
        announce('Racing.');
      }
    }
  }

  function stepWorld() {
    if (screen === SCREEN_TITLE || screen === SCREEN_FINISH) {
      handleEvents(world.step(STEP, { steer: 0, throttle: false, brake: false, handbrake: false }));
      return;
    }
    handleEvents(world.step(STEP, input.controls()));
    if (world.state.phase === PHASE_FINISHED && screen === SCREEN_RACE) {
      screen = SCREEN_FINISH;
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen !== SCREEN_PAUSED) {
      while (accumulator >= STEP) {
        stepWorld();
        accumulator -= STEP;
        if (screen === SCREEN_PAUSED) break;
      }
    } else {
      accumulator = 0;
    }
    const player = world.state.player;
    const speedRatio = Math.hypot(player.vx, player.vy) / player.topSpeed;
    const slide = Math.max(player.slide, player.offroad && Math.hypot(player.vx, player.vy) > 90 ? 0.45 : 0);
    audio.update(speedRatio, slide, screen === SCREEN_RACE && world.state.phase === PHASE_RACING);
    renderer.draw(world.state, screen, best, now);
  }

  // Leaving the tab pauses a running race rather than letting it run unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_RACE) {
      screen = SCREEN_PAUSED;
      audio.hush();
      announce('Paused.');
    }
  });

  announce('Duskline GP. Press Enter or click to race.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
