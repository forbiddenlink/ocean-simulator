import * as THREE from 'three'

const DEG = 180 / Math.PI

/** Running peak speed and yaw rate of a camera. Sampling allocates nothing. */
export class PathMetrics {
  public peakSpeed = 0
  public peakYawRate = 0
  private readonly last = new THREE.Vector3()
  private readonly direction = new THREE.Vector3()
  private lastYaw = 0
  private primed = false

  public reset(): void {
    this.peakSpeed = 0
    this.peakYawRate = 0
    this.primed = false
  }

  public sample(camera: THREE.Camera, dt: number): void {
    camera.getWorldDirection(this.direction)
    const yaw = Math.atan2(this.direction.x, this.direction.z)
    if (this.primed && dt > 0) {
      const turn = Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw))
      this.peakYawRate = Math.max(this.peakYawRate, (Math.abs(turn) * DEG) / dt)
      this.peakSpeed = Math.max(this.peakSpeed, this.last.distanceTo(camera.position) / dt)
    }
    this.last.copy(camera.position)
    this.lastYaw = yaw
    this.primed = true
  }
}
