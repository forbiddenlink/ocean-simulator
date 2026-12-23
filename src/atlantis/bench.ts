/** Room for two 60 s laps at 240 Hz. */
const CAPACITY = 2 * 60 * 240
const PATH_SECONDS = 60

/** Frame deltas and render counts of a flythrough, kept in preallocated buffers. */
export class FrameRecorder {
  public frames = 0
  private readonly times = new Float64Array(CAPACITY)
  private readonly calls = new Uint32Array(PATH_SECONDS)
  private readonly triangles = new Uint32Array(PATH_SECONDS)

  public reset(): void {
    this.frames = 0
    this.calls.fill(0)
    this.triangles.fill(0)
  }

  /** Records one frame; draw calls and triangles keep their worst value per second of path. */
  public record(ms: number, pathSecond: number, calls: number, triangles: number): void {
    if (this.frames < CAPACITY) this.times[this.frames++] = ms
    const second = Math.max(0, Math.min(PATH_SECONDS - 1, Math.floor(pathSecond)))
    if (calls > this.calls[second]) this.calls[second] = calls
    if (triangles > this.triangles[second]) this.triangles[second] = triangles
  }

  public copyTimesTo(target: number[]): void {
    target.length = 0
    for (let i = 0; i < this.frames; i++) target.push(this.times[i])
  }

  public summary() {
    const sorted = this.times.slice(0, this.frames).sort()
    const at = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0
    const total = sorted.reduce((sum, ms) => sum + ms, 0)
    return {
      frames: this.frames,
      average: this.frames ? total / this.frames : 0,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      max: at(1),
      drawCallsPerSecond: Array.from(this.calls),
      trianglesPerSecond: Array.from(this.triangles),
    }
  }
}
