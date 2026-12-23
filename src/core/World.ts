import { createWorld } from 'bitecs';
import { SpatialHashGrid, createDefaultSpatialGrid } from '../spatial/SpatialHashGrid';

/**
 * Extended world interface with custom properties
 */
export interface OceanWorld extends ReturnType<typeof createWorld> {
  time: {
    delta: number;
    elapsed: number;
    then: number;
  };
  config: {
    maxEntities: number;
    targetFPS: number;
    fixedTimestep: number;
  };
  spatialGrid: SpatialHashGrid;
  /** Current time of day (0 = midnight, 0.5 = noon, 1.0 = midnight). Updated by RenderingEngine. */
  timeOfDay: number;
  /** The visitor. Inactive during the scripted camera path. Speed is in m/s. */
  swimmer: { x: number; y: number; z: number; speed: number; active: boolean };
  /** Level direction the visitor is looking in, as a unit vector. */
  swimmerFacing: { x: number; z: number };
  /** Places where an animal broke the surface this frame. The renderer empties it. Strength is 0 to 1. */
  splashes: { x: number; z: number; strength: number }[];
}

/**
 * Creates and initializes the ECS world
 */
export function createOceanWorld(): OceanWorld {
  const world = createWorld() as OceanWorld;

  // Time tracking
  world.time = {
    delta: 0,
    elapsed: 0,
    then: performance.now(),
  };

  // Configuration
  world.config = {
    maxEntities: 100000,  // Support up to 100k entities (WebGPU target)
    targetFPS: 60,
    fixedTimestep: 1 / 60,
  };

  // Spatial partitioning for efficient neighbor queries
  // Reduces O(n²) neighbor search to O(n·k) where k ≈ 27 cells
  world.spatialGrid = createDefaultSpatialGrid();

  // Day/night cycle (updated by RenderingEngine from HDRIEnvironment)
  world.timeOfDay = 0.5; // Start at noon

  world.swimmer = { x: 0, y: 0, z: 0, speed: 0, active: false };
  world.swimmerFacing = { x: 0, z: -1 };
  world.splashes = [];

  return world;
}

/**
 * Updates world time
 */
// Longest step the simulation takes in one frame. A hidden tab pauses
// requestAnimationFrame, and without a cap the first frame back integrates the
// whole absence at once: creatures teleport, starve and die in a single step.
const MAX_FRAME_DELTA = 1 / 15;

export function updateWorldTime(world: OceanWorld): void {
  const now = performance.now();
  world.time.delta = Math.min((now - world.time.then) / 1000, MAX_FRAME_DELTA); // seconds
  world.time.elapsed += world.time.delta;
  world.time.then = now;
}
