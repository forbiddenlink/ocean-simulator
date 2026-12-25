import GUI from 'lil-gui'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mulberry32 } from '../atlantis/prng'
import { Velocity } from '../components/Transform'
import {
  createDolphin,
  createFish,
  createRay,
  createShark,
  createTurtle,
  createWhale,
} from '../core/EntityFactory'
import { createOceanWorld, type OceanWorld } from '../core/World'
import {
  CREATURE_MODEL_PATHS,
  CreatureModelLoader,
  SCHOOL_FISH_MODEL_PATHS,
} from '../creatures/CreatureModelLoader'
import { BatchedMeshPool, createBatchedRenderSystem } from '../rendering/BatchedMeshPool'
import { applyLook, LOOK_PRESETS } from '../rendering/lookPresets'
import { RenderingEngine } from '../rendering/RenderingEngine'
import { type LabParams, parseLabParams } from './params'
import { SUBJECTS, VIEWS } from './subjects'

const STEP = 1 / 60
/** Two seconds: long enough for the swim cycle, sway and focus to settle. */
const STILL_STEPS = 120
const PROPS_TIMEOUT_MS = 20_000

type Spawn = (world: OceanWorld, x: number, y: number, z: number) => number

const SPAWN: Record<string, Spawn> = {
  shark: createShark,
  dolphin: createDolphin,
  ray: createRay,
  turtle: createTurtle,
  whale: createWhale,
  ...Object.fromEntries(
    Object.keys(SCHOOL_FISH_MODEL_PATHS).map((key, bodyType): [string, Spawn] => [
      `fish-${key}`,
      (world, x, y, z) => createFish(world, x, y, z, bodyType),
    ])
  ),
}

/** Resolves once the scanned reef props have joined the scene; they load in the background. */
async function reefPropsLoaded(scene: THREE.Scene): Promise<void> {
  const deadline = performance.now() + PROPS_TIMEOUT_MS
  while (!scene.getObjectByName('reefProps')) {
    if (performance.now() > deadline) throw new Error('The reef props did not load')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The wave worker answers at times that vary from run to run, so stills compute waves inline. */
function createEngine(canvas: HTMLCanvasElement, still: boolean): RenderingEngine {
  if (!still) return new RenderingEngine(canvas)
  const { Worker } = window
  Reflect.set(window, 'Worker', undefined)
  try {
    return new RenderingEngine(canvas)
  } finally {
    window.Worker = Worker
  }
}

/** Loads the creature models, then returns what places one in the water. */
async function loadCreature(engine: RenderingEngine, key: string) {
  const [models, fish] = await Promise.all([
    CreatureModelLoader.preload(CREATURE_MODEL_PATHS),
    CreatureModelLoader.loadTemplates(SCHOOL_FISH_MODEL_PATHS),
  ])
  if (!models.has(key) && !fish.has(key.replace('fish-', ''))) {
    throw new Error(`The model for "${key}" did not load`)
  }
  return ([x, y, z]: readonly [number, number, number]): ((dt: number) => void) => {
    const pool = new BatchedMeshPool(engine)
    pool.setCreatureModels(models)
    pool.setSchoolFishModels(fish)
    const world = createOceanWorld()
    const eid = SPAWN[key](world, x, y, z)
    // Nothing moves it here; the velocity only sets which way it faces.
    Velocity.x[eid] = -1
    Velocity.y[eid] = 0
    Velocity.z[eid] = 0
    const renderSystem = createBatchedRenderSystem(pool)
    return (dt) => {
      world.time.delta = dt
      world.time.elapsed += dt
      renderSystem(world)
    }
  }
}

/** Leaves the lights, the sand and the subject; hides the rest of the reef. */
function isolate(scene: THREE.Scene, objects: readonly string[]): void {
  for (const child of scene.children) {
    if ((child as THREE.Light).isLight) continue
    if (child.name === 'oceanFloor') {
      for (const part of child.children) part.visible = part.name === 'sandFloor'
      continue
    }
    child.visible = objects.includes(child.name)
  }
}

function addPicker(params: LabParams): void {
  const gui = new GUI({ title: 'Look lab' })
  const choice = { subject: params.subject, view: params.view, look: params.look }
  const reload = () => {
    const query = new URLSearchParams({ mode: 'lab', ...choice, seed: String(params.seed) })
    window.location.search = query.toString()
  }
  gui.add(choice, 'subject', Object.keys(SUBJECTS)).onChange(reload)
  gui.add(choice, 'view', Object.keys(VIEWS)).onChange(reload)
  gui.add(choice, 'look', Object.keys(LOOK_PRESETS)).onChange(reload)
}

/**
 * One subject at a time, in the game's own water, light and post effects. `html[data-lab]`
 * becomes `ready` after a still is drawn, which is what tools/lab-shot.mjs waits for.
 */
export async function startLab(canvas: HTMLCanvasElement): Promise<void> {
  const params = parseLabParams(window.location.search)
  const subject = SUBJECTS[params.subject]
  document.getElementById('loading-screen')?.remove()

  Math.random = mulberry32(params.seed)
  const engine = createEngine(canvas, params.still)
  const [spawn] = await Promise.all([
    'creature' in subject ? loadCreature(engine, subject.creature) : null,
    reefPropsLoaded(engine.scene),
  ])
  isolate(engine.scene, 'objects' in subject ? subject.objects : [])
  // Files arrive in any order and draw random numbers as they do (three.js ids included), so
  // restart the sequence once they are in. A fish picks its colour from it.
  Math.random = mulberry32(params.seed)
  const updateCreature = spawn?.(subject.target)
  applyLook(engine, params.look)

  const target = new THREE.Vector3(...subject.target)
  engine.camera.position
    .set(...VIEWS[params.view])
    .setLength(subject.distance)
    .add(target)
  engine.camera.lookAt(target)

  const step = (dt: number) => {
    updateCreature?.(dt)
    engine.update(dt)
    engine.render(dt)
  }

  if (params.still) {
    for (let i = 0; i < STILL_STEPS; i++) step(STEP)
    document.documentElement.dataset.lab = 'ready'
    return
  }

  addPicker(params)
  const controls = new OrbitControls(engine.camera, canvas)
  controls.target.copy(target)
  let last = performance.now()
  engine.renderer.setAnimationLoop((now: number) => {
    step(Math.min(Math.max(0, (now - last) / 1000), 1 / 15))
    last = now
    controls.update()
  })
}
