import * as THREE from 'three';
import { createKeyframeTiming } from './cinematicTiming';
import { pushOutOfHeroRocks } from './heroReefLayout';
import { seabedY } from './RealisticOceanFloor';
import { glideDuration, glideMidpoint, type Viewpoint } from './viewpoints';

/** Half-width of the area the camera can swim in. */
const SWIM_BOUND = 60.0;
/** Camera clearance above the seabed. */
const SEABED_CLEARANCE = 2.0;
/** Highest the camera can rise, just above the surface at y = 0. */
const SURFACE_LIMIT = 2.0;

/** A box the camera swims in. The floor side is a height function, not a number. */
export interface SwimVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  ceiling: number;
  /** Least height above the floor. */
  clearance: number;
}

const DEFAULT_SWIM_VOLUME: SwimVolume = {
  minX: -SWIM_BOUND,
  maxX: SWIM_BOUND,
  minZ: -SWIM_BOUND,
  maxZ: SWIM_BOUND,
  ceiling: SURFACE_LIMIT,
  clearance: SEABED_CLEARANCE,
};

/**
 * Keeps a camera position inside the swim area and above the seabed. The floor has rock
 * pinnacles and basin walls that rise far above the -30 m datum, so a fixed depth limit
 * would let the camera pass into the rock.
 */
export function clampToSwimVolume(
  position: THREE.Vector3,
  volume: SwimVolume = DEFAULT_SWIM_VOLUME,
  floorY: (x: number, z: number) => number = seabedY
): void {
  position.x = Math.max(volume.minX, Math.min(volume.maxX, position.x));
  position.z = Math.max(volume.minZ, Math.min(volume.maxZ, position.z));
  const floor = floorY(position.x, position.z) + volume.clearance;
  position.y = Math.max(floor, Math.min(volume.ceiling, position.y));
}

/** Each keyframe's view as (heading, pitch, 0), with headings unwrapped to turn the short way. */
function headingKeys(
  keyframes: Array<{ pos: [number, number, number]; look: [number, number, number] }>
): THREE.Vector3[] {
  let previous = 0;
  return keyframes.map(({ pos, look }, i) => {
    const x = look[0] - pos[0];
    const y = look[1] - pos[1];
    const z = look[2] - pos[2];
    let yaw = Math.atan2(x, z);
    if (i > 0) yaw -= Math.round((yaw - previous) / (Math.PI * 2)) * Math.PI * 2;
    previous = yaw;
    return new THREE.Vector3(yaw, Math.atan2(y, Math.hypot(x, z)), 0);
  });
}

/** Finger travel, in CSS pixels, that gives full swim speed on a two-finger drag. */
const TOUCH_SWIM_RADIUS = 80;
/** Finger travel ignored around the start point so a resting hand does not drift. */
const TOUCH_DEADZONE = 0.15;

/**
 * Converts how far a two-finger drag has moved from where it started into a swim axis.
 * Dragging up swims forward, down swims back, sideways strafes. Each axis is in [-1, 1].
 */
export function touchSwimAxis(dx: number, dy: number): { forward: number; strafe: number } {
  const axis = (v: number): number => {
    const n = Math.max(-1, Math.min(1, v / TOUCH_SWIM_RADIUS));
    return Math.abs(n) < TOUCH_DEADZONE ? 0 : n;
  };
  return { forward: axis(-dy), strafe: axis(dx) };
}

/** Touches that start on a HUD panel or the debug GUI belong to the UI, not the camera. */
export function isUiTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('#ocean-ui, .lil-gui') !== null;
}

export class CameraController {
  private camera: THREE.PerspectiveCamera;
  private cruiseSpeed: number = 4.0; // Slow enough that fish stay calm
  private rushSpeed: number = 9.0;   // Shift, or a full two-finger drag; fish scatter
  private swim: THREE.Vector3 = new THREE.Vector3(); // Current velocity, eased so swimming has weight
  private rotateSpeed: number = 0.002;

  private keys: Set<string> = new Set();
  private mouseDown: boolean = false;
  private lastMouseX: number = 0;
  private lastMouseY: number = 0;

  private pitch: number = 0; // Rotation around X axis
  private yaw: number = 0;   // Rotation around Y axis

  // Camera sway for underwater immersion
  private swayTime: number = 0;
  private swayAmplitude: number = 0.002; // Very subtle sway
  private swaySpeed: number = 0.0008; // Slow sway speed

  // Pre-allocated temp vectors to avoid GC pressure in update()
  private _forward: THREE.Vector3 = new THREE.Vector3();
  private _right: THREE.Vector3 = new THREE.Vector3();
  private _up: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private _velocity: THREE.Vector3 = new THREE.Vector3();
  private _target: THREE.Vector3 = new THREE.Vector3();
  private _worldUp: THREE.Vector3 = new THREE.Vector3(0, 1, 0);

  // Cinematic path playback (intro reveal + hero-video flythrough)
  private cinematicActive = false;
  private cinematicElapsed = 0;
  private cinematicDuration = 0;
  private cinematicLoop = false;
  private cinematicPosCurve?: THREE.CatmullRomCurve3;
  private cinematicLookCurve?: THREE.CatmullRomCurve3;
  private cinematicTiming?: (elapsed: number) => number;
  private _look: THREE.Vector3 = new THREE.Vector3();

  // Touch: one finger looks, two fingers swim.
  private touchLookId: number | null = null;
  private touchSwimStart: { x: number; y: number } | null = null;
  private touchSwim = { forward: 0, strafe: 0 };

  // Bound event handlers for proper cleanup
  private boundOnKeyDown: (e: KeyboardEvent) => void;
  private boundOnKeyUp: (e: KeyboardEvent) => void;
  private boundOnMouseDown: (e: MouseEvent) => void;
  private boundOnMouseUp: () => void;
  private boundOnMouseMove: (e: MouseEvent) => void;
  private boundOnTouchStart: (e: TouchEvent) => void;
  private boundOnTouchMove: (e: TouchEvent) => void;
  private boundOnTouchEnd: (e: TouchEvent) => void;

  /** A mode with its own controls passes attachInput: false and only uses the flythrough. */
  constructor(camera: THREE.PerspectiveCamera, { attachInput = true } = {}) {
    this.camera = camera;

    // Initialize angles from camera
    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    this.yaw = Math.atan2(direction.x, direction.z);
    this.pitch = Math.asin(-direction.y);

    // Create bound handlers
    this.boundOnKeyDown = (e: KeyboardEvent) => {
      // Any movement input hands control back to the user mid-flythrough.
      if (this.cinematicActive && 'wasdqe'.includes(e.key.toLowerCase())) this.stopCinematic();
      this.keys.add(e.key.toLowerCase());
    };
    this.boundOnKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
    this.boundOnMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !isUiTarget(e.target)) {
        if (this.cinematicActive) this.stopCinematic();
        this.mouseDown = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    };
    this.boundOnMouseUp = () => { this.mouseDown = false; };
    this.boundOnMouseMove = (e: MouseEvent) => {
      if (this.mouseDown) {
        const deltaX = e.clientX - this.lastMouseX;
        const deltaY = e.clientY - this.lastMouseY;
        this.yaw += deltaX * this.rotateSpeed;
        this.pitch -= deltaY * this.rotateSpeed;
        this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    };

    this.boundOnTouchStart = (e: TouchEvent) => this.onTouchStart(e);
    this.boundOnTouchMove = (e: TouchEvent) => this.onTouchMove(e);
    this.boundOnTouchEnd = (e: TouchEvent) => this.onTouchEnd(e);

    if (attachInput) this.setupEventListeners();
  }

  private centroid(touches: TouchList): { x: number; y: number } {
    let x = 0;
    let y = 0;
    for (let i = 0; i < touches.length; i++) {
      x += touches[i].clientX;
      y += touches[i].clientY;
    }
    return { x: x / touches.length, y: y / touches.length };
  }

  private onTouchStart(e: TouchEvent): void {
    if (isUiTarget(e.target)) return;
    if (this.cinematicActive) this.stopCinematic();
    if (e.touches.length >= 2) {
      this.touchLookId = null;
      this.touchSwimStart = this.centroid(e.touches);
      this.touchSwim = { forward: 0, strafe: 0 };
    } else {
      const t = e.touches[0];
      this.touchLookId = t.identifier;
      this.lastMouseX = t.clientX;
      this.lastMouseY = t.clientY;
    }
    e.preventDefault();
  }

  private onTouchMove(e: TouchEvent): void {
    if (this.touchSwimStart && e.touches.length >= 2) {
      const c = this.centroid(e.touches);
      this.touchSwim = touchSwimAxis(c.x - this.touchSwimStart.x, c.y - this.touchSwimStart.y);
      e.preventDefault();
      return;
    }
    if (this.touchLookId === null) return;
    for (let i = 0; i < e.touches.length; i++) {
      const t = e.touches[i];
      if (t.identifier !== this.touchLookId) continue;
      this.yaw -= (t.clientX - this.lastMouseX) * this.rotateSpeed * 1.5;
      this.pitch += (t.clientY - this.lastMouseY) * this.rotateSpeed * 1.5;
      this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
      this.lastMouseX = t.clientX;
      this.lastMouseY = t.clientY;
      e.preventDefault();
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    if (e.touches.length < 2) {
      this.touchSwimStart = null;
      this.touchSwim = { forward: 0, strafe: 0 };
    }
    if (e.touches.length === 0) this.touchLookId = null;
  }

  private setupEventListeners(): void {
    window.addEventListener('keydown', this.boundOnKeyDown);
    window.addEventListener('keyup', this.boundOnKeyUp);
    window.addEventListener('mousedown', this.boundOnMouseDown);
    window.addEventListener('mouseup', this.boundOnMouseUp);
    window.addEventListener('mousemove', this.boundOnMouseMove);
    // passive: false so preventDefault stops the page from scrolling or zooming.
    window.addEventListener('touchstart', this.boundOnTouchStart, { passive: false });
    window.addEventListener('touchmove', this.boundOnTouchMove, { passive: false });
    window.addEventListener('touchend', this.boundOnTouchEnd);
    window.addEventListener('touchcancel', this.boundOnTouchEnd);
  }

  /**
   * Play a scripted camera flythrough. Keyframes are {pos, look} world-space triples.
   * Uses Catmull-Rom curves for buttery motion; input is ignored while playing.
   * With `times` (seconds, one per keyframe) each keyframe is reached at its time and
   * `duration` should equal the last one; otherwise the whole path is eased in and out.
   * A timed path turns by heading and pitch between keyframes: a spline through the look
   * points swings the camera round whenever it passes close to one.
   */
  public playCinematic(
    keyframes: Array<{ pos: [number, number, number]; look: [number, number, number] }>,
    duration: number,
    loop = false,
    times?: readonly number[]
  ): void {
    if (keyframes.length < 2) return;
    this.cinematicPosCurve = new THREE.CatmullRomCurve3(
      keyframes.map((k) => new THREE.Vector3(...k.pos)),
      loop,
      'catmullrom',
      0.5
    );
    this.cinematicLookCurve = new THREE.CatmullRomCurve3(
      times ? headingKeys(keyframes) : keyframes.map((k) => new THREE.Vector3(...k.look)),
      loop,
      'catmullrom',
      0.5
    );
    this.cinematicTiming = times ? createKeyframeTiming(times) : undefined;
    this.cinematicDuration = duration;
    this.cinematicElapsed = 0;
    this.cinematicLoop = loop;
    this.cinematicActive = true;
  }

  public stopCinematic(): void {
    this.cinematicActive = false;
    this.swim.set(0, 0, 0);
    // Re-derive yaw/pitch from current orientation so manual control resumes cleanly.
    const dir = this._look;
    this.camera.getWorldDirection(dir);
    this.yaw = Math.atan2(dir.x, dir.z);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, -dir.y)));
  }

  /** Swim the camera from where it is to a view, over any rock in between. */
  public glideTo(view: Viewpoint): void {
    const from = this.camera.position.toArray();
    this.camera.getWorldDirection(this._look).add(this.camera.position);
    const mid = glideMidpoint(from, view.pos);
    const duration = glideDuration(from, view.pos);
    const look: [number, number, number] = [
      mid[0] + view.look[0] - view.pos[0],
      mid[1] + view.look[1] - view.pos[1],
      mid[2] + view.look[2] - view.pos[2],
    ];
    this.playCinematic(
      [{ pos: from, look: this._look.toArray() }, { pos: mid, look }, view],
      duration,
      false,
      [0, duration / 2, duration]
    );
  }

  /** Put the camera at a view at once. */
  public jumpTo(view: Viewpoint): void {
    this.camera.position.set(...view.pos);
    this.camera.lookAt(...view.look);
    this.stopCinematic();
  }

  /** Swimming speed in m/s. */
  public getSpeed(): number {
    return this.cinematicActive ? 0 : this.swim.length();
  }

  public isCinematic(): boolean {
    return this.cinematicActive;
  }

  public update(deltaTime: number): void {
    if (this.cinematicActive && this.cinematicPosCurve && this.cinematicLookCurve) {
      this.cinematicElapsed += deltaTime;
      let t = this.cinematicElapsed / this.cinematicDuration;
      if (t >= 1) {
        if (this.cinematicLoop) {
          this.cinematicElapsed %= this.cinematicDuration;
          t = this.cinematicElapsed / this.cinematicDuration;
        } else {
          t = 1;
        }
      }
      // Gentle ease-in-out across the whole path so start/stop are soft.
      const eased = this.cinematicTiming
        ? this.cinematicTiming(this.cinematicElapsed)
        : this.cinematicLoop
          ? t
          : t * t * (3 - 2 * t);
      this.cinematicPosCurve.getPoint(eased, this.camera.position);
      this.cinematicLookCurve.getPoint(eased, this._look);
      if (this.cinematicTiming) {
        const { x: yaw, y: pitch } = this._look;
        this._look
          .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
          .add(this.camera.position);
      }
      this.camera.lookAt(this._look);
      // The end of the path hands control back facing the same way.
      if (t === 1 && !this.cinematicLoop) this.stopCinematic();
      return;
    }

    // Update sway time
    this.swayTime += deltaTime * this.swaySpeed;

    // Calculate sway offsets for subtle underwater movement
    const swayX = Math.sin(this.swayTime * 1.3) * this.swayAmplitude;
    const swayY = Math.cos(this.swayTime * 0.9) * this.swayAmplitude;

    // Calculate forward, right, and up vectors (reusing pre-allocated vectors)
    this._forward.set(
      Math.sin(this.yaw + swayY) * Math.cos(this.pitch + swayX),
      -Math.sin(this.pitch + swayX),
      Math.cos(this.yaw + swayY) * Math.cos(this.pitch + swayX)
    );

    this._right.crossVectors(this._forward, this._worldUp).normalize();

    this._up.set(0, 1, 0);

    // Movement (reusing pre-allocated velocity vector)
    this._velocity.set(0, 0, 0);

    if (this.keys.has('w')) this._velocity.add(this._forward);
    if (this.keys.has('s')) this._velocity.sub(this._forward);
    if (this.keys.has('d')) this._velocity.add(this._right);
    if (this.keys.has('a')) this._velocity.sub(this._right);
    if (this.keys.has('e')) this._velocity.add(this._up);
    if (this.keys.has('q')) this._velocity.sub(this._up);
    this._velocity.normalize().multiplyScalar(this.keys.has('shift') ? this.rushSpeed : this.cruiseSpeed);
    // A short two-finger drag drifts, a full one rushes.
    const drag = Math.min(1, Math.hypot(this.touchSwim.forward, this.touchSwim.strafe)) * this.rushSpeed;
    if (this.touchSwim.forward) this._velocity.addScaledVector(this._forward, this.touchSwim.forward * drag);
    if (this.touchSwim.strafe) this._velocity.addScaledVector(this._right, this.touchSwim.strafe * drag);

    this._velocity.clampLength(0, this.rushSpeed);
    this.swim.lerp(this._velocity, 1 - Math.exp(-5 * deltaTime));

    if (this.swim.lengthSq() > 1e-4) {
      this.camera.position.addScaledVector(this.swim, deltaTime);

      pushOutOfHeroRocks(this.camera.position, 0.8);
      clampToSwimVolume(this.camera.position);
    }

    // Update camera rotation (reusing pre-allocated target vector)
    this._target.copy(this.camera.position).add(this._forward);
    this.camera.lookAt(this._target);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.boundOnKeyDown);
    window.removeEventListener('keyup', this.boundOnKeyUp);
    window.removeEventListener('mousedown', this.boundOnMouseDown);
    window.removeEventListener('mouseup', this.boundOnMouseUp);
    window.removeEventListener('mousemove', this.boundOnMouseMove);
    window.removeEventListener('touchstart', this.boundOnTouchStart);
    window.removeEventListener('touchmove', this.boundOnTouchMove);
    window.removeEventListener('touchend', this.boundOnTouchEnd);
    window.removeEventListener('touchcancel', this.boundOnTouchEnd);
  }
}
