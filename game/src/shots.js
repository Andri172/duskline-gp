// The screenshot scenes behind ?shot=cover|race|drift|finish. Each one runs
// the real race forward from a fresh grid for a fixed number of steps, the
// player's car driven by the same pursuit driver the rivals use, so the
// frame is what a real race looks like — and the same seed always gives the
// same frame.

import { STEP } from './config.js';
import { SCREEN_FINISH, SCREEN_RACE, SCREEN_TITLE } from './render.js';

/** Cover: the whole circuit from above, four cars on the grid, title over it. */
function stageCover(world) {
  world.reset();
  return SCREEN_TITLE;
}

/** Run the race under the autopilot for `steps` fixed steps. */
function runRace(world, steps) {
  for (let i = 0; i < steps; i += 1) {
    world.step(STEP, world.autopilot(world.state.player));
  }
}

/** Race: lap one, the field strung out through the climbing right-hander. */
function stageRace(world) {
  world.reset();
  world.forceStart();
  runRace(world, 60 * 24);
  return SCREEN_RACE;
}

/**
 * Drift: run until the player's car is properly sideways at speed — the
 * pursuit driver pulls the handbrake for the hairpin — then a few steps more
 * so the smoke and rubber are down.
 */
function stageDrift(world) {
  world.reset();
  world.forceStart();
  const player = world.state.player;
  for (let i = 0; i < 60 * 75; i += 1) {
    world.step(STEP, world.autopilot(player));
    if (player.slide > 0.34 && Math.hypot(player.vx, player.vy) > 190) {
      runRace(world, 5);
      break;
    }
  }
  return SCREEN_RACE;
}

/** Finish: the whole grand prix run, then the results over the slowing field. */
function stageFinish(world) {
  world.reset();
  world.forceStart();
  const player = world.state.player;
  for (let i = 0; i < 60 * 240 && !player.finished; i += 1) {
    world.step(STEP, world.autopilot(player));
  }
  runRace(world, 50);
  return SCREEN_FINISH;
}

/**
 * Set `world` to the named scene (cover, race, drift or finish; any other
 * name is the cover) and return the screen to draw over it.
 */
export function stageShot(name, world) {
  if (name === 'race') return stageRace(world);
  if (name === 'drift') return stageDrift(world);
  if (name === 'finish') return stageFinish(world);
  return stageCover(world);
}
