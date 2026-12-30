import { Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { PixelMap } from '../garage/model';
import { engine } from '../sim/engine';
import { useApp } from '../state/store';
import type { Garage } from '../types';

/** One unit is one foot. Plan (x, y) becomes (x - width/2, height, depth/2 - y), so the doors face the viewer. */
const DOT = new THREE.SphereGeometry(0.085, 10, 8);
const m4 = new THREE.Matrix4();

function Leds({ map, garage }: { map: PixelMap; garage: Garage }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), []);
  // One soft light per half bay stands in for the glow the whole ceiling throws on the walls and floor.
  const cells = garage.bays * 2, glow = useRef<(THREE.PointLight | null)[]>([]), sums = useMemo(() => new Float32Array(cells * 4), [cells]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < map.total; i++) mesh.setMatrixAt(i, m4.makeTranslation(map.xy[i * 2]! - garage.widthFt / 2, garage.heightFt - 0.1, garage.depthFt / 2 - map.xy[i * 2 + 1]!));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(map.total * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }, [map, garage]);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh?.instanceColor) return;
    const f = engine.tick(performance.now()), c = mesh.instanceColor.array as Float32Array;
    sums.fill(0);
    for (let i = 0; i < map.total; i++) {
      const cell = (Math.min(garage.bays - 1, Math.floor(map.uv[i * 2]! * garage.bays)) * 2 + (map.uv[i * 2 + 1]! > 0.5 ? 1 : 0)) * 4;
      for (let k = 0; k < 3; k++) { const v = (f[i * 3 + k] ?? 0) / 255; c[i * 3 + k] = 0.03 + Math.sqrt(v) * 2.4; sums[cell + k]! += v; }
      sums[cell + 3]!++;
    }
    mesh.instanceColor.needsUpdate = true;
    glow.current.forEach((l, i) => { const n = sums[i * 4 + 3]! || 1; l?.color.setRGB(sums[i * 4]! / n, sums[i * 4 + 1]! / n, sums[i * 4 + 2]! / n); });
  });
  return (
    <>
      <instancedMesh key={map.total} ref={ref} args={[DOT, material, Math.max(map.total, 1)]} count={map.total} frustumCulled={false} />
      {Array.from({ length: cells }, (_, i) => (
        <pointLight key={i} ref={(l) => { glow.current[i] = l; }} color="#000000" intensity={420} distance={34} decay={2}
          position={[((Math.floor(i / 2) + 0.5) / garage.bays - 0.5) * garage.widthFt, garage.heightFt - 1.6, (i % 2 ? -0.25 : 0.25) * garage.depthFt]} />
      ))}
    </>
  );
}

function Room({ g }: { g: Garage }) {
  const { widthFt: w, depthFt: d, heightFt: h } = g, bay = w / g.bays, top = h - g.doorHeightFt;
  const wall = <meshStandardMaterial color="#8b8d94" roughness={0.95} />, frame = <meshBasicMaterial color="#7c8496" transparent opacity={0.13} depthWrite={false} />;
  // Walls are one-sided and face inward, so whichever wall is between you and the lights disappears.
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[w, d]} /><meshStandardMaterial color="#77797f" roughness={0.55} metalness={0.1} /></mesh>
      <mesh position={[0, -0.03, d / 2 + 20]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[w + 30, 40]} /><meshStandardMaterial color="#1b1d22" roughness={1} /></mesh>
      <mesh position={[0, h, 0]} rotation={[Math.PI / 2, 0, 0]}><planeGeometry args={[w, d]} /><meshBasicMaterial color="#121318" /></mesh>
      <mesh position={[0, h / 2, -d / 2]}><planeGeometry args={[w, h]} />{wall}</mesh>
      <mesh position={[-w / 2, h / 2, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[d, h]} />{wall}</mesh>
      <mesh position={[w / 2, h / 2, 0]} rotation={[0, -Math.PI / 2, 0]}><planeGeometry args={[d, h]} />{wall}</mesh>
      {/* front: header and posts between the open doors, see-through so the ceiling shows from the driveway */}
      <mesh position={[0, h - top / 2, d / 2 + 0.15]}><boxGeometry args={[w + 0.6, top, 0.3]} />{frame}</mesh>
      {Array.from({ length: g.bays + 1 }, (_, i) => {
        const pw = i === 0 || i === g.bays ? (bay - g.doorWidthFt) / 2 : bay - g.doorWidthFt;
        const x = -w / 2 + i * bay + (i === 0 ? pw / 2 : i === g.bays ? -pw / 2 : 0);
        return pw > 0 && <mesh key={i} position={[x, g.doorHeightFt / 2, d / 2 + 0.15]}><boxGeometry args={[pw, g.doorHeightFt, 0.3]} />{frame}</mesh>;
      })}
      <Line points={[[-w / 2, h, d / 2], [w / 2, h, d / 2], [w / 2, h, -d / 2], [-w / 2, h, -d / 2], [-w / 2, h, d / 2]]} color="#4b4d55" lineWidth={1} />
    </group>
  );
}

export type Shot = 'street' | 'floor' | 'above';
function CameraRig({ g, shot, token }: { g: Garage; shot: Shot; token: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera, controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const size = useThree((s) => s.size);
  useEffect(() => {
    const { widthFt: w, depthFt: d, heightFt: h } = g, half = Math.tan((camera.fov * Math.PI) / 360), aspect = size.width / Math.max(size.height, 1);
    const fit = (across: number, tall: number) => Math.max(tall / 2 / half, across / 2 / (half * aspect));
    const [p, t]: [THREE.Vector3Tuple, THREE.Vector3Tuple] =
      shot === 'street' ? [[0, 1.2, d / 2 + fit(w, h) * 0.62], [0, h * 0.72, 0]]
      : shot === 'floor' ? [[0, 0.8, d / 2 - 1], [0, h, -d * 0.12]]
      : [[0, h + fit(w + 3, d + 3), 0.01], [0, h, 0]];
    camera.position.set(...p);
    if (controls) { controls.target.set(...t); controls.update(); } else camera.lookAt(...t);
  }, [g.widthFt, g.depthFt, g.heightFt, shot, token, controls, size.width > 0]);
  return null;
}

export function GarageView({ shot, token }: { shot: Shot; token: number }) {
  const map = useApp((s) => s.map), garage = useApp((s) => s.project.garage);
  return (
    <Canvas camera={{ fov: 45, position: [0, 3, 50], near: 0.1, far: 400 }} dpr={[1, 2]} gl={{ antialias: true, powerPreference: 'high-performance' }}>
      <color attach="background" args={['#05060a']} />
      <hemisphereLight args={['#8fa0c8', '#101014', 0.22]} />
      <Room g={garage} />
      <Leds map={map} garage={garage} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} />
      <CameraRig g={garage} shot={shot} token={token} />
      <EffectComposer><Bloom mipmapBlur luminanceThreshold={0.6} luminanceSmoothing={0.2} intensity={0.9} radius={0.65} /></EffectComposer>
    </Canvas>
  );
}
