import * as THREE from 'three'
import { SHELF_Y } from './constants'
import { shelfFloorY } from './shelf'

/**
 * Stand-ins for the city: one pillar per district the review shots frame. Slices 4 and 5
 * replace them with architecture.
 */
const PILLARS = [
  { x: 0, z: 0, top: -7, color: 0xd9b45b }, // Astrolabe Spire
  { x: 10, z: 45, top: -22, color: 0xd96c5b }, // Processional Way, off the centre line
  { x: 0, z: 190, top: -20, color: 0x8fd95b }, // Threshold Gate
  { x: 0, z: -115, top: -16, color: 0x8f6bd9 }, // Cistern Basilica
  { x: -120, z: -10, top: -22, color: 0x5bd9c4 }, // Bathhouse Terraces
  { x: 130, z: 20, top: -18, color: 0xd95ba8 }, // Foundry Row
] as const

const PILLAR_RADIUS = 3.5

function createShelf(): THREE.Mesh {
  // 5 m cells from x -300..300 and z -260..320, past the swim volume on every side.
  const geometry = new THREE.PlaneGeometry(600, 580, 120, 116)
  geometry.rotateX(-Math.PI / 2)
  geometry.translate(0, 0, 30)
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    position.setY(i, shelfFloorY(position.getX(i), position.getZ(i)))
  }
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: 0xb8a87e }))
  mesh.name = 'shelf'
  return mesh
}

function createPillars(): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(PILLAR_RADIUS, PILLAR_RADIUS, 1, 16),
    new THREE.MeshLambertMaterial(),
    PILLARS.length
  )
  mesh.name = 'pillars'
  const matrix = new THREE.Matrix4()
  const color = new THREE.Color()
  PILLARS.forEach(({ x, z, top, color: hex }, i) => {
    const height = top - SHELF_Y
    matrix.makeScale(1, height, 1).setPosition(x, SHELF_Y + height / 2, z)
    mesh.setMatrixAt(i, matrix)
    mesh.setColorAt(i, color.setHex(hex))
  })
  return mesh
}

export function createPlaceholderWorld(): THREE.Group {
  const group = new THREE.Group()
  group.add(createShelf(), createPillars())
  return group
}
