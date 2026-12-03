// Duskline GP — every tuning number and colour in one place.
//
// The world is a fixed 3000x2000 ground plane (the circuit and its infield);
// the renderer fits a camera into whatever window the browser gives it, so no
// rule below depends on the screen size. Distances are world units, speeds are
// units per second, and the speedometer converts with KMH below.

/** The simulation's fixed step, in seconds: 60 updates a second at any refresh rate. */
export const STEP = 1 / 60;

/** The ground plane the circuit sits on. */
export const WORLD = { width: 3000, height: 2000 };

export const RACE = {
  /** Laps in a grand prix. */
  laps: 3,
  /** Seconds the start lights take: three reds, a held beat, then green. */
  countdownSeconds: 3.4,
};

/** The road: half of its width, measured from the centreline out. */
export const ROAD = { halfWidth: 92 };

export const CAR = {
  length: 46,
  width: 23,
  /** Collision circle radius: cars are near enough this round at this size. */
  radius: 21,
  /** The player's top speed; rivals carry their own, a shade lower. */
  maxSpeed: 545,
  maxReverse: 120,
  accel: 345,
  brake: 640,
  /** Quadratic-ish drag and rolling drag on the forward speed. */
  drag: 0.32,
  rollDrag: 16,
  /** How fast the sideways slide dies on tarmac: high grip, planted rear. */
  grip: 7.6,
  /** The same with the handbrake pulled or the wheel wound on hard: the rear steps out. */
  driftGrip: 1.9,
  /** Steering authority, radians of heading per second at full lock and working speed. */
  turnRate: 2.85,
  /** Forward speed at which steering reaches full authority. */
  steerSpeed: 150,
  /** Above this forward speed a full-lock turn breaks the rear loose. */
  driftSpeed: 295,
  /** Fastest the car may run on the grass before drag hauls it back. */
  grassMax: 195,
  grassDrag: 2.6,
};

/** Display conversion: world units per second to the speedometer's km/h. */
export const KMH = 0.55;

export const PALETTE = {
  // The ground at dusk: deep green-teal, darker at the edges of the world.
  turf: '#1c2a23',
  turfDark: '#131e19',
  turfLight: '#24382d',
  infieldPatch: '#223529',
  pond: '#132630',
  pondRim: '#1d3a44',
  tree: '#15251c',
  treeTop: '#1e3627',
  // The road and its furniture.
  asphalt: '#33363d',
  asphaltWear: '#3a3e46',
  kerbRed: '#b3402f',
  kerbWhite: '#ddd6c4',
  edgeLine: 'rgba(238, 230, 205, 0.55)',
  centreDash: 'rgba(255, 216, 140, 0.15)',
  chequerDark: '#14161a',
  chequerLight: '#e8e4d8',
  tyreStack: '#20242a',
  tyreTop: '#454c55',
  // Cars.
  playerBody: '#ffb020',
  playerTrim: '#1d2733',
  canopy: '#10151d',
  tailLight: '#ff4b3e',
  headlight: 'rgba(255, 216, 140, 0.13)',
  // Interface.
  ink: '#f4efe3',
  inkDim: '#b9bfae',
  amber: '#ffb020',
  red: '#ff5147',
  green: '#52e07a',
  panel: 'rgba(13, 17, 22, 0.78)',
  panelEdge: 'rgba(255, 176, 32, 0.35)',
  letterbox: '#0a0e12',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best total time is kept between visits (this browser only). */
export const BEST_KEY = 'duskline-gp.best-total';

/** The four entrants: name, paint and top speed. The player is index 0. */
export const ENTRANTS = [
  { name: 'YOU', body: '#ffb020', trim: '#1d2733', topSpeed: 545 },
  { name: 'VEX', body: '#2ec4b6', trim: '#0f2a27', topSpeed: 512 },
  { name: 'MIRA', body: '#ef476f', trim: '#33101d', topSpeed: 498 },
  { name: 'ORO', body: '#8e7cf0', trim: '#1d1838', topSpeed: 486 },
];
