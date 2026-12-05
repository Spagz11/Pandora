/** World units per tile. */
export const TILE = 32;
/** Map size in tiles (Phase 1; the design target is larger). */
export const MAP_W = 192;
export const MAP_H = 192;
/** Real seconds per in-game day at 1x speed (30 minutes). */
export const REAL_SECONDS_PER_DAY = 30 * 60;
/** Game minutes advanced per real second at 1x. */
export const GAME_MIN_PER_SEC = 1440 / REAL_SECONDS_PER_DAY;
export const START_HOUR = 7;
/** Base walking speed in tiles per game minute. */
export const WALK_SPEED = 4;
export const SAVE_KEY = 'pandora-save-v1';
export const SUPPLY_INTERVAL_DAYS = 15;
