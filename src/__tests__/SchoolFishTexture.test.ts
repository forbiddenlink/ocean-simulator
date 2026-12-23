import { describe, expect, it } from 'vitest'

const files = import.meta.glob('../../public/models/fish/*.glb', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

interface Gltf {
  accessors: { count: number }[]
  meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[]
}

/** The JSON chunk of a GLB is plain text between the `JSON` and `BIN\\0` chunk markers. */
function readGltf(glb: string): Gltf {
  const start = glb.indexOf('JSON') + 4
  return JSON.parse(glb.slice(start, glb.lastIndexOf('}', glb.indexOf('BIN\0', start)) + 1))
}

describe('school fish textures', () => {
  it('covers all four body shapes', () => {
    expect(Object.keys(files)).toHaveLength(4)
  })

  // Every texture seam duplicates vertices. A shattered texture has well over one vertex per
  // triangle, and shows as ragged wrong-coloured patches on the fish.
  it.each(Object.entries(files))('%s is not cut into tiny texture islands', (_path, glb) => {
    const gltf = readGltf(glb)
    let vertices = 0
    let triangles = 0
    for (const { attributes, indices } of gltf.meshes.flatMap((mesh) => mesh.primitives)) {
      vertices += gltf.accessors[attributes.POSITION].count
      triangles += gltf.accessors[indices].count / 3
    }
    expect(vertices / triangles).toBeLessThan(1.2)
  })
})
