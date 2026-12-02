import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import { Document, NodeIO } from '@gltf-transform/core'
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions'
import { MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'
import { Color, Matrix4, Mesh, MeshStandardMaterial, Object3D, Texture, TextureLoader, Vector3, type BufferGeometry } from 'three'
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js'

const [src, texDir, out] = process.argv.slice(2)
const MAX_TEX = 1024

;(globalThis as unknown as { DOMParser: unknown }).DOMParser = DOMParser
TextureLoader.prototype.load = function (url: string) {
  const t = new Texture()
  t.name = url
  return t
}

const dae = readFileSync(src, 'utf8')
const collada = new ColladaLoader().parse(dae, '')
const root = collada.scene as Object3D
root.updateMatrixWorld(true)


type Bucket = { mat: MeshStandardMaterial; pos: number[]; nor: number[]; uv: number[]; idx: number[]; count: number }
const buckets = new Map<string, Bucket>()
const key = (m: MeshStandardMaterial) => `${m.name}|${m.color.getHexString()}|${m.map?.name ?? ''}|${m.opacity}`

const p = new Vector3()
const n = new Vector3()
root.traverse((o) => {
  const mesh = o as Mesh
  if (!mesh.isMesh) return
  const geo = mesh.geometry as BufferGeometry
  const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as MeshStandardMaterial[]
  const world = mesh.matrixWorld.clone()
  const normalMat = world.clone().invert().transpose()
  const pa = geo.getAttribute('position')
  const na = geo.getAttribute('normal')
  const ua = geo.getAttribute('uv')
  const index = geo.index
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: index ? index.count : pa.count, materialIndex: 0 }]
  for (const g of groups) {
    const mat = mats[g.materialIndex ?? 0]
    if (!mat) continue
    const k = key(mat)
    let b = buckets.get(k)
    if (!b) buckets.set(k, (b = { mat, pos: [], nor: [], uv: [], idx: [], count: 0 }))
    const remap = new Map<number, number>()
    for (let i = g.start; i < g.start + g.count; i++) {
      const vi = index ? index.getX(i) : i
      let ni = remap.get(vi)
      if (ni === undefined) {
        ni = b.count++
        remap.set(vi, ni)
        p.fromBufferAttribute(pa, vi).applyMatrix4(world)
        b.pos.push(p.x, p.y, p.z)
        if (na) n.fromBufferAttribute(na, vi).applyNormalMatrix(normalMat.clone().setPosition(0, 0, 0) as never).normalize()
        else n.set(0, 1, 0)
        b.nor.push(n.x, n.y, n.z)
        b.uv.push(ua ? ua.getX(vi) : 0, ua ? 1 - ua.getY(vi) : 0)
      }
      b.idx.push(ni)
    }
  }
})

const area = new Map<number, number>()
for (const b of buckets.values())
  for (let t = 0; t < b.idx.length; t += 3) {
    const [i0, i1, i2] = [b.idx[t] * 3, b.idx[t + 1] * 3, b.idx[t + 2] * 3]
    const ax = b.pos[i1] - b.pos[i0], ay = b.pos[i1 + 1] - b.pos[i0 + 1], az = b.pos[i1 + 2] - b.pos[i0 + 2]
    const bx = b.pos[i2] - b.pos[i0], by = b.pos[i2 + 1] - b.pos[i0 + 1], bz = b.pos[i2 + 2] - b.pos[i0 + 2]
    const cy = az * bx - ax * bz
    const len = Math.hypot(ay * bz - az * by, cy, ax * by - ay * bx)
    if (len > 0 && Math.abs(cy) / len > 0.99) {
      const r = Math.round(b.pos[i0 + 1] * 100) / 100
      area.set(r, (area.get(r) ?? 0) + len / 2)
    }
  }
console.error([...area.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8))
const cams: unknown[] = []
root.traverse((o) => {
  if ((o as unknown as { isCamera?: boolean }).isCamera) {
    const q = o.getWorldPosition(new Vector3())
    const d = o.getWorldDirection(new Vector3())
    cams.push({ name: o.name, x: +q.x.toFixed(2), y: +q.y.toFixed(2), z: +q.z.toFixed(2), yaw: +Math.atan2(-d.x, -d.z).toFixed(2) })
  }
})
console.error(JSON.stringify(cams))
let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9
for (const b of buckets.values()) for (let i = 0; i < b.pos.length; i += 3) { bx0 = Math.min(bx0, b.pos[i]); bx1 = Math.max(bx1, b.pos[i]); bz0 = Math.min(bz0, b.pos[i + 2]); bz1 = Math.max(bz1, b.pos[i + 2]) }
console.error('bbox', bx0, bx1, bz0, bz1)
const floorY = Number(process.env.FLOOR_Y ?? 0)
for (const b of buckets.values()) for (let i = 1; i < b.pos.length; i += 3) b.pos[i] -= floorY

const doc = new Document()
doc.createBuffer()
const scene = doc.createScene('skp')
const texCache = new Map<string, ReturnType<Document['createTexture']>>()

const texture = async (name: string) => {
  const hit = texCache.get(name)
  if (hit) return hit
  const file = join(texDir, name.replace(/^.*\//, ''))
  if (!existsSync(file)) return null
  const buf = await sharp(file).resize(MAX_TEX, MAX_TEX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 68 }).toBuffer()
  const t = doc.createTexture(name).setImage(new Uint8Array(buf)).setMimeType('image/webp')
  texCache.set(name, t)
  return t
}

let i = 0
let tris = 0
for (const b of buckets.values()) {
  const m = b.mat
  const mat = doc
    .createMaterial(m.name || `m${i}`)
    .setBaseColorFactor([...new Color(m.color).convertLinearToSRGB().toArray(), m.opacity] as [number, number, number, number])
    .setRoughnessFactor(0.85)
    .setMetallicFactor(0)
    .setDoubleSided(true)
  if (m.opacity < 1) mat.setAlphaMode('BLEND')
  if (m.map) {
    const t = await texture(m.map.name)
    if (t) {
      mat.setBaseColorTexture(t)
      mat.setBaseColorFactor([1, 1, 1, m.opacity])
    }
  }
  const mk = (t: 'FLOAT', ty: 'VEC3' | 'VEC2', a: number[]) => doc.createAccessor().setType(ty).setArray(new Float32Array(a)).setBuffer(doc.getRoot().listBuffers()[0])
  const prim = doc
    .createPrimitive()
    .setMaterial(mat)
    .setAttribute('POSITION', mk('FLOAT', 'VEC3', b.pos))
    .setAttribute('TEXCOORD_0', mk('FLOAT', 'VEC2', b.uv))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(b.idx)).setBuffer(doc.getRoot().listBuffers()[0]))
  tris += b.idx.length / 3
  scene.addChild(doc.createNode(`m${i++}`).setMesh(doc.createMesh(`m${i}`).addPrimitive(prim)))
}
console.error({ materials: i, tris, textures: texCache.size })

await MeshoptEncoder.ready
const { reorder, quantize, dedup, prune, weld, simplify } = await import('@gltf-transform/functions')
const { MeshoptSimplifier } = await import('meshoptimizer')
await MeshoptSimplifier.ready
await doc.transform(dedup(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: Number(process.env.RATIO ?? 0.3), error: Number(process.env.ERR ?? 0.01), lockBorder: false }), prune(), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14 }))
doc.createExtension(EXTTextureWebP).setRequired(true)
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
const glb = await io.writeBinary(doc)
writeFileSync(out, glb)
console.error('tex MB', (doc.getRoot().listTextures().reduce((a, t) => a + (t.getImage()?.byteLength ?? 0), 0) / 1e6).toFixed(1), 'tris', doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0))
console.error('glb MB', (glb.byteLength / 1e6).toFixed(1))
