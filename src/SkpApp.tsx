import { Environment, Lightformer, PerformanceMonitor, Stats, useGLTF, useProgress } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { CuboidCollider, Physics, RigidBody, TrimeshCollider } from '@react-three/rapier'
import { Suspense, useMemo, useState } from 'react'
import { NoToneMapping, Vector3, type Mesh, type MeshStandardMaterial } from 'three'
import { Effects } from '@/scene/Effects'
import { Player, type Spawn } from '@/scene/Player'
import { TouchControls } from '@/TouchControls'
import { TOUCH, ui, useUi } from '@/store'

const SPAWN: Spawn = { x: 1.98, z: -8.73, yaw: -1.59 }
const MODEL = '/skp.glb'

function Model() {
  const { scene } = useGLTF(MODEL)
  const colliders = useMemo(() => {
    scene.updateMatrixWorld(true)
    const v = new Vector3()
    const out: { vertices: Float32Array; indices: Uint32Array }[] = []
    scene.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as MeshStandardMaterial
      m.flatShading = true
      m.needsUpdate = true
      const pos = mesh.geometry.getAttribute('position')
      const index = mesh.geometry.index
      if (!index) return
      const vertices = new Float32Array(pos.count * 3)
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
        vertices.set([v.x, v.y, v.z], i * 3)
      }
      out.push({ vertices, indices: Uint32Array.from(index.array) })
    })
    return out
  }, [scene])
  return (
    <>
      <primitive object={scene} />
      <RigidBody type="fixed" colliders={false}>
        {colliders.map((c, i) => (
          <TrimeshCollider key={i} args={[c.vertices, c.indices]} />
        ))}
        <CuboidCollider args={[200, 0.5, 200]} position={[0, -0.65, 0]} />
      </RigidBody>
    </>
  )
}

function Light() {
  return (
    <>
      <Environment files="/hdri/sky.hdr" background="only" backgroundIntensity={1.5} backgroundRotation={[0, Math.PI * 0.62, 0]} />
      <Environment resolution={256} frames={1}>
        <color attach="background" args={['#b9b2a8']} />
        <Lightformer form="rect" intensity={0.85} color="#eee3d4" position={[0, -6, 0]} rotation-x={-Math.PI / 2} scale={[40, 40, 1]} />
        <Lightformer form="rect" intensity={0.6} color="#f7f5f0" position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[40, 40, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#e5eefc" position={[-12, 1.5, -3]} rotation-y={Math.PI / 2} scale={[14, 2.4, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#e5eefc" position={[12, 1.5, 0]} rotation-y={-Math.PI / 2} scale={[6, 2.2, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#fff1df" position={[0, 1.5, -12]} scale={[10, 2.4, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#fff1df" position={[0, 1.5, 12]} rotation-y={Math.PI} scale={[10, 2.4, 1]} />
      </Environment>
      <directionalLight position={[-10, 14, -4]} intensity={2} color="#ffe6c7" />
    </>
  )
}

export function SkpApp() {
  const [dpr, setDpr] = useState(Math.min(window.devicePixelRatio, TOUCH ? 1 : 1.25))
  const [high, setHigh] = useState(!TOUCH)
  const { locked, started } = useUi()
  const { progress, active } = useProgress()
  const loading = active || progress < 100
  const max = Math.min(window.devicePixelRatio, TOUCH ? 1.25 : 1.5)

  return (
    <>
      <Canvas
        dpr={dpr}
        flat
        camera={{ fov: 68, near: 0.05, far: 300 }}
        gl={{ antialias: false, powerPreference: 'high-performance', stencil: false, toneMapping: NoToneMapping }}
      >
        <PerformanceMonitor
          bounds={(refresh) => (refresh > 90 ? [58, 100] : [50, 58])}
          onDecline={() => {
            setHigh(false)
            setDpr((d) => Math.max(0.75, d - 0.25))
          }}
          onIncline={() => setDpr((d) => Math.min(max, d + 0.25))}
          flipflops={4}
        />
        {new URLSearchParams(location.search).has('fps') && <Stats />}
        <Suspense fallback={null}>
          <Light />
          <Physics timeStep="vary" gravity={[0, -9.81, 0]}>
            <Model />
            <Player spawn={SPAWN} />
          </Physics>
          <Effects high={high} night={false} mobile={TOUCH} />
        </Suspense>
      </Canvas>
      <div className={`overlay ${locked ? 'hidden' : ''}`}>
        <div className="card">
          <p className="eyebrow">SketchUp model</p>
          <h1>Walkthrough</h1>
          {loading ? (
            <div className="bar" role="progressbar" aria-valuenow={Math.round(progress)}>
              <div style={{ width: `${progress}%` }} />
            </div>
          ) : null}
          {loading && <p className="loading">Loading {Math.round(progress)}%</p>}
          <button className="enter" disabled={loading} onClick={() => ui.set({ started: true, locked: TOUCH || ui.get().locked })}>
            {started ? 'Resume' : 'Enter'}
          </button>
          {!TOUCH && (
            <ul className="keys">
              <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move</li>
              <li><kbd>Shift</kbd> walk faster</li>
              <li><kbd>Esc</kbd> pause</li>
            </ul>
          )}
        </div>
      </div>
      {locked && <div className="crosshair" />}
      {locked && TOUCH && <TouchControls />}
    </>
  )
}
