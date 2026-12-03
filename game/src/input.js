// Keyboard and pointer input. Held keys give the car's controls (steer,
// throttle, brake, handbrake); one-shot presses (start or restart, pause,
// mute) are queued as bit flags and taken once by the loop, so a press between
// two frames is never lost and never counted twice. The mouse confirms menus
// with a click and can hold the throttle down, so the game plays with
// keyboard and mouse together.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_MUTE = 4;

const STEER_LEFT = new Set(['ArrowLeft', 'KeyA']);
const STEER_RIGHT = new Set(['ArrowRight', 'KeyD']);
const THROTTLE = new Set(['ArrowUp', 'KeyW']);
const BRAKE = new Set(['ArrowDown', 'KeyS']);
const HANDBRAKE = new Set(['Space']);
const CONFIRM = new Set(['Enter', 'Space']);
const PAUSE = new Set(['KeyP', 'Escape']);
const MUTE = new Set(['KeyM']);

export function createInput(target) {
  const held = {
    left: false, right: false, up: false, down: false, handbrake: false,
  };
  let actions = 0;
  let pointerThrottle = false;

  function setHeld(code, isDown) {
    if (STEER_LEFT.has(code)) held.left = isDown;
    else if (STEER_RIGHT.has(code)) held.right = isDown;
    else if (THROTTLE.has(code)) held.up = isDown;
    else if (BRAKE.has(code)) held.down = isDown;
    else if (HANDBRAKE.has(code)) held.handbrake = isDown;
    else return false;
    return true;
  }

  window.addEventListener('keydown', (event) => {
    if (setHeld(event.code, true)) {
      event.preventDefault();
      return;
    }
    if (CONFIRM.has(event.code)) {
      if (!event.repeat) actions |= ACTION_CONFIRM;
      event.preventDefault();
    } else if (PAUSE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_PAUSE;
      event.preventDefault();
    } else if (MUTE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_MUTE;
    }
  });
  window.addEventListener('keyup', (event) => {
    if (setHeld(event.code, false)) event.preventDefault();
  });
  // A key released while the tab is hidden never sends keyup: let go of
  // everything on blur, so the car never drives itself.
  window.addEventListener('blur', () => {
    held.left = false;
    held.right = false;
    held.up = false;
    held.down = false;
    held.handbrake = false;
    pointerThrottle = false;
  });
  target.addEventListener('pointerdown', () => {
    actions |= ACTION_CONFIRM;
    pointerThrottle = true;
  });
  window.addEventListener('pointerup', () => {
    pointerThrottle = false;
  });

  return {
    /**
     * The car's controls right now: steer -1 (left) to 1 (right), throttle
     * and brake as booleans, handbrake held.
     */
    controls() {
      return {
        steer: (held.right ? 1 : 0) - (held.left ? 1 : 0),
        throttle: held.up || pointerThrottle,
        brake: held.down,
        handbrake: held.handbrake,
      };
    },
    /** The one-shot presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
  };
}
