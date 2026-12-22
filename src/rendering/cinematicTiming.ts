/**
 * Maps elapsed time to a spline parameter so that keyframe i is reached at times[i].
 * Monotone cubic (Fritsch-Butland) with zero speed at both ends: the camera never runs
 * backwards and starts and stops softly. Sampling allocates nothing.
 */
export function createKeyframeTiming(times: readonly number[]): (elapsed: number) => number {
  const last = times.length - 1
  const step = 1 / last
  const secants = times.slice(1).map((t, i) => step / (t - times[i]))
  const slopes = times.map((_, i) =>
    i === 0 || i === last ? 0 : 2 / (1 / secants[i - 1] + 1 / secants[i])
  )

  return (elapsed) => {
    if (elapsed <= times[0]) return 0
    if (elapsed >= times[last]) return 1
    let i = 0
    while (elapsed > times[i + 1]) i++
    const span = times[i + 1] - times[i]
    const s = (elapsed - times[i]) / span
    const s2 = s * s
    const s3 = s2 * s
    return (
      (2 * s3 - 3 * s2 + 1) * i * step +
      (s3 - 2 * s2 + s) * span * slopes[i] +
      (-2 * s3 + 3 * s2) * (i + 1) * step +
      (s3 - s2) * span * slopes[i + 1]
    )
  }
}
