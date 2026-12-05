import React, { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { GH_L } from "./types";

interface Props {
  sprinklerOn: boolean;
  heaterOn: boolean;
}

const NOZZLE_Z = [-2.55, -1.53, -0.51, 0.51, 1.53, 2.55];
const MIST_COUNT = 720;

// 3 industrial heat cannons positioned on 3 sides of the greenhouse (back, left, right),
// aimed inward across the crop canopy (local +Z is nozzle blast direction).
const HEAT_CANNONS: {
  id: string;
  pos: [number, number, number];
  rotY: number;
  dir: [number, number, number];
}[] = [
  { id: "back", pos: [0, 0.12, -3.22], rotY: 0, dir: [0, 0.14, 1] },
  { id: "left", pos: [-2.32, 0.12, 0.0], rotY: Math.PI / 2, dir: [1, 0.14, 0] },
  { id: "right", pos: [2.32, 0.12, 0.0], rotY: -Math.PI / 2, dir: [-1, 0.14, 0] },
];

const HEAT_PARTICLES_PER_CANNON = 110;
const TOTAL_HEAT_PARTICLES = HEAT_CANNONS.length * HEAT_PARTICLES_PER_CANNON;

function createSoftParticleTexture(
  inner: string,
  mid: string,
  outer: string
): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.45, mid);
  grad.addColorStop(1, outer);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export const Actuators3D: React.FC<Props> = ({ sprinklerOn, heaterOn }) => {
  const liveRef = useRef({ sprinklerOn, heaterOn });
  liveRef.current = { sprinklerOn, heaterOn };

  const mistPointsRef = useRef<THREE.Points>(null);
  const mistGlowRef = useRef<THREE.PointLight>(null);

  const heatPointsRef = useRef<THREE.Points>(null);
  const coilMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const ledMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const fanGroupRefs = useRef<(THREE.Group | null)[]>([]);
  const cannonLightRefs = useRef<(THREE.PointLight | null)[]>([]);
  const fanSpeedRef = useRef(0);

  const { mistGeo, mistVel, mistNozzleIdx, mistTexture } = useMemo(() => {
    const positions = new Float32Array(MIST_COUNT * 3);
    const vel = new Float32Array(MIST_COUNT * 3);
    const nozzleIdx = new Uint8Array(MIST_COUNT);

    for (let i = 0; i < MIST_COUNT; i++) {
      const nIdx = i % NOZZLE_Z.length;
      nozzleIdx[i] = nIdx;
      const nz = NOZZLE_Z[nIdx];
      positions[i * 3] = (Math.random() - 0.5) * 0.08;
      positions[i * 3 + 1] = 3.12 - Math.random() * 2.5;
      positions[i * 3 + 2] = nz + (Math.random() - 0.5) * 0.08;

      const angle = Math.random() * Math.PI * 2;
      const spread = 0.5 + Math.random() * 1.35;
      vel[i * 3] = Math.cos(angle) * spread;
      vel[i * 3 + 1] = -(1.4 + Math.random() * 1.1);
      vel[i * 3 + 2] = Math.sin(angle) * spread * 0.68;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    return {
      mistGeo: geo,
      mistVel: vel,
      mistNozzleIdx: nozzleIdx,
      mistTexture: createSoftParticleTexture(
        "rgba(225, 245, 255, 1)",
        "rgba(125, 195, 232, 0.75)",
        "rgba(30, 92, 132, 0)"
      ),
    };
  }, []);

  // Warm airflow particle system emitted from all 3 heat cannon nozzles
  const { heatGeo, heatLife, heatSpeed, heatSpread, heatTexture } = useMemo(() => {
    const positions = new Float32Array(TOTAL_HEAT_PARTICLES * 3);
    const life = new Float32Array(TOTAL_HEAT_PARTICLES);
    const speed = new Float32Array(TOTAL_HEAT_PARTICLES);
    const spread = new Float32Array(TOTAL_HEAT_PARTICLES * 2);

    for (let i = 0; i < TOTAL_HEAT_PARTICLES; i++) {
      const cIdx = Math.floor(i / HEAT_PARTICLES_PER_CANNON);
      const cannon = HEAT_CANNONS[cIdx];
      life[i] = Math.random();
      speed[i] = 0.65 + Math.random() * 0.55;
      spread[i * 2] = (Math.random() - 0.5) * 0.9;
      spread[i * 2 + 1] = (Math.random() - 0.35) * 0.65;

      const dist = life[i] * 2.35;
      positions[i * 3] = cannon.pos[0] + cannon.dir[0] * (0.34 + dist);
      positions[i * 3 + 1] = cannon.pos[1] + 0.42 + cannon.dir[1] * dist;
      positions[i * 3 + 2] = cannon.pos[2] + cannon.dir[2] * (0.34 + dist);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    return {
      heatGeo: geo,
      heatLife: life,
      heatSpeed: speed,
      heatSpread: spread,
      heatTexture: createSoftParticleTexture(
        "rgba(255, 220, 145, 0.95)",
        "rgba(255, 122, 36, 0.58)",
        "rgba(220, 62, 12, 0)"
      ),
    };
  }, []);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const elapsed = clock.getElapsedTime();
    const { sprinklerOn: mist, heaterOn: heat } = liveRef.current;

    // 1. Micro-sprinkler mist particles
    if (mistPointsRef.current) {
      mistPointsRef.current.visible = mist;
      if (mist) {
        const posAttr = mistGeo.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < MIST_COUNT; i++) {
          arr[i * 3] += mistVel[i * 3] * dt;
          arr[i * 3 + 1] += mistVel[i * 3 + 1] * dt;
          arr[i * 3 + 2] += mistVel[i * 3 + 2] * dt;
          if (arr[i * 3 + 1] < 0.45) {
            const nz = NOZZLE_Z[mistNozzleIdx[i]];
            arr[i * 3] = (Math.random() - 0.5) * 0.07;
            arr[i * 3 + 1] = 3.12;
            arr[i * 3 + 2] = nz + (Math.random() - 0.5) * 0.07;
          }
        }
        posAttr.needsUpdate = true;
      }
    }

    if (mistGlowRef.current) {
      mistGlowRef.current.intensity = mist ? 1.5 + Math.sin(elapsed * 5) * 0.2 : 0;
    }

    // 2. Heat cannons: glowing coils, power LEDs, spinning fans, warm lights
    const targetEmissive = heat ? 4.4 + Math.sin(elapsed * 7) * 0.35 : 0.0;
    for (const mat of coilMatRefs.current) {
      if (mat) {
        mat.emissiveIntensity += (targetEmissive - mat.emissiveIntensity) * 0.12;
      }
    }

    const targetLed = heat ? 3.2 : 0.1;
    for (const mat of ledMatRefs.current) {
      if (mat) {
        mat.emissiveIntensity += (targetLed - mat.emissiveIntensity) * 0.15;
      }
    }

    const targetFanSpeed = heat ? 20.0 : 0.0;
    fanSpeedRef.current += (targetFanSpeed - fanSpeedRef.current) * 0.08;
    if (fanSpeedRef.current > 0.02) {
      for (const fan of fanGroupRefs.current) {
        if (fan) {
          fan.rotation.z -= fanSpeedRef.current * dt;
        }
      }
    }

    for (const light of cannonLightRefs.current) {
      if (light) {
        const targetIntensity = heat ? 3.6 + Math.sin(elapsed * 6.5) * 0.28 : 0;
        light.intensity += (targetIntensity - light.intensity) * 0.12;
      }
    }

    // 3. Warm air blast particles from all 3 heat cannons
    if (heatPointsRef.current) {
      heatPointsRef.current.visible = heat;
      if (heat) {
        const posAttr = heatGeo.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < TOTAL_HEAT_PARTICLES; i++) {
          heatLife[i] += dt * heatSpeed[i];
          if (heatLife[i] >= 1) {
            heatLife[i] -= 1;
          }
          const t = heatLife[i];
          const cIdx = Math.floor(i / HEAT_PARTICLES_PER_CANNON);
          const cannon = HEAT_CANNONS[cIdx];
          const dist = 0.32 + t * 2.25;
          const cone = 0.1 + t * 0.62;
          const lateral = heatSpread[i * 2] * cone;
          const vertical = heatSpread[i * 2 + 1] * cone + t * t * 0.32;
          const swirl = Math.sin(elapsed * 5 + i) * 0.035 * t;

          // Perpendicular horizontal axis for cone spread
          const perpX = cannon.dir[2];
          const perpZ = -cannon.dir[0];

          arr[i * 3] = cannon.pos[0] + cannon.dir[0] * dist + perpX * (lateral + swirl);
          arr[i * 3 + 1] = cannon.pos[1] + 0.42 + cannon.dir[1] * dist + vertical;
          arr[i * 3 + 2] = cannon.pos[2] + cannon.dir[2] * dist + perpZ * (lateral + swirl);
        }
        posAttr.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      {/* Overhead Micro-Sprinkler Pipe & 6 Brass Nozzles */}
      <mesh position={[0, 3.25, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.03, 0.03, GH_L - 0.9, 8]} />
        <meshStandardMaterial color="#68726e" metalness={0.7} roughness={0.35} />
      </mesh>
      {NOZZLE_Z.map((nz) => (
        <mesh key={nz} position={[0, 3.17, nz]}>
          <cylinderGeometry args={[0.025, 0.045, 0.12, 8]} />
          <meshStandardMaterial color="#b8732a" metalness={0.85} roughness={0.25} />
        </mesh>
      ))}

      {/* 720 Water-Mist Droplet Particles */}
      <points ref={mistPointsRef} geometry={mistGeo} visible={false}>
        <pointsMaterial
          size={0.19}
          map={mistTexture}
          transparent
          opacity={0.85}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </points>
      <pointLight ref={mistGlowRef} position={[0, 2.3, 0]} color="#5ba8d8" intensity={0} distance={10} />

      {/* 3 Industrial 3D Heat Cannons (Теплопушки) on Back, Left & Right Sides */}
      {HEAT_CANNONS.map((cannon, idx) => (
        <group key={cannon.id} position={cannon.pos} rotation={[0, cannon.rotY, 0]}>
          {/* Tubular Steel Floor Stand (U-frame legs + crossbars) */}
          <mesh position={[-0.24, 0.03, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.018, 0.018, 0.56, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>
          <mesh position={[0.24, 0.03, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.018, 0.018, 0.56, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>
          {/* Front & rear horizontal stand skids */}
          <mesh position={[0, 0.03, 0.27]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.018, 0.018, 0.5, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>
          <mesh position={[0, 0.03, -0.27]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.018, 0.018, 0.5, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>
          {/* Side vertical trunnion uprights */}
          <mesh position={[-0.24, 0.22, 0]} castShadow>
            <cylinderGeometry args={[0.017, 0.017, 0.4, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>
          <mesh position={[0.24, 0.22, 0]} castShadow>
            <cylinderGeometry args={[0.017, 0.017, 0.4, 8]} />
            <meshStandardMaterial color="#1d2320" metalness={0.7} roughness={0.38} />
          </mesh>

          {/* Tilted Cylindrical Heat Cannon Barrel Assembly */}
          <group position={[0, 0.42, 0]} rotation={[-0.12, 0, 0]}>
            {/* Main Yellow-Amber Powder-Coated Steel Drum */}
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.215, 0.215, 0.56, 24, 1, true]} />
              <meshStandardMaterial
                color="#e59a16"
                metalness={0.35}
                roughness={0.36}
                side={THREE.DoubleSide}
              />
            </mesh>
            {/* Dark Inner Chamber Core */}
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.195, 0.195, 0.52, 20, 1, true]} />
              <meshStandardMaterial color="#1b1f1d" metalness={0.6} roughness={0.55} side={THREE.BackSide} />
            </mesh>
            {/* Front & Rear Heavy Black Steel Collar Rims */}
            <mesh position={[0, 0, 0.28]}>
              <torusGeometry args={[0.215, 0.018, 10, 24]} />
              <meshStandardMaterial color="#1f2522" metalness={0.75} roughness={0.32} />
            </mesh>
            <mesh position={[0, 0, -0.28]}>
              <torusGeometry args={[0.215, 0.018, 10, 24]} />
              <meshStandardMaterial color="#1f2522" metalness={0.75} roughness={0.32} />
            </mesh>
            {/* Rear Intake Mesh Cap */}
            <mesh position={[0, 0, -0.27]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.205, 0.205, 0.02, 20]} />
              <meshStandardMaterial color="#161b18" metalness={0.7} roughness={0.45} />
            </mesh>

            {/* Spinning 5-Blade Axial Fan Inside Barrel */}
            <group
              ref={(el) => {
                fanGroupRefs.current[idx] = el;
              }}
              position={[0, 0, -0.08]}
            >
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.045, 0.045, 0.06, 12]} />
                <meshStandardMaterial color="#2c3330" metalness={0.8} roughness={0.3} />
              </mesh>
              {[0, 1, 2, 3, 4].map((b) => (
                <mesh
                  key={b}
                  rotation={[0.35, 0, (b * Math.PI * 2) / 5]}
                  position={[
                    Math.cos((b * Math.PI * 2) / 5) * 0.095,
                    Math.sin((b * Math.PI * 2) / 5) * 0.095,
                    0,
                  ]}
                >
                  <boxGeometry args={[0.14, 0.048, 0.012]} />
                  <meshStandardMaterial color="#3c4540" metalness={0.75} roughness={0.35} />
                </mesh>
              ))}
            </group>

            {/* Glowing Concentric Heating Coils (ТЭНы) Behind Front Grille */}
            <mesh position={[0, 0, 0.18]}>
              <torusGeometry args={[0.135, 0.015, 10, 24]} />
              <meshStandardMaterial
                ref={(el) => {
                  coilMatRefs.current[idx * 2] = el;
                }}
                color="#3d1706"
                emissive="#ff4e14"
                emissiveIntensity={0}
                roughness={0.32}
                metalness={0.5}
              />
            </mesh>
            <mesh position={[0, 0, 0.195]}>
              <torusGeometry args={[0.072, 0.014, 10, 20]} />
              <meshStandardMaterial
                ref={(el) => {
                  coilMatRefs.current[idx * 2 + 1] = el;
                }}
                color="#3d1706"
                emissive="#ff681a"
                emissiveIntensity={0}
                roughness={0.32}
                metalness={0.5}
              />
            </mesh>

            {/* Front Protective Wire Grille Bars */}
            {[-0.12, -0.06, 0, 0.06, 0.12].map((gy) => (
              <mesh key={gy} position={[0, gy, 0.275]}>
                <boxGeometry args={[Math.sqrt(Math.max(0.01, 0.205 * 0.205 - gy * gy)) * 2, 0.009, 0.009]} />
                <meshStandardMaterial color="#181d1a" metalness={0.8} roughness={0.3} />
              </mesh>
            ))}
            <mesh position={[0, 0, 0.275]}>
              <boxGeometry args={[0.01, 0.4, 0.01]} />
              <meshStandardMaterial color="#181d1a" metalness={0.8} roughness={0.3} />
            </mesh>

            {/* Top Electrical Control Box + Thermostat Knobs + Status LED */}
            <mesh position={[0, 0.255, -0.02]} castShadow>
              <boxGeometry args={[0.19, 0.09, 0.24]} />
              <meshStandardMaterial color="#202623" metalness={0.55} roughness={0.42} />
            </mesh>
            <mesh position={[-0.045, 0.305, 0.03]}>
              <cylinderGeometry args={[0.022, 0.022, 0.024, 12]} />
              <meshStandardMaterial color="#111513" roughness={0.5} />
            </mesh>
            <mesh position={[0.045, 0.305, 0.03]}>
              <cylinderGeometry args={[0.022, 0.022, 0.024, 12]} />
              <meshStandardMaterial color="#111513" roughness={0.5} />
            </mesh>
            <mesh position={[0, 0.302, -0.055]}>
              <sphereGeometry args={[0.012, 10, 10]} />
              <meshStandardMaterial
                ref={(el) => {
                  ledMatRefs.current[idx] = el;
                }}
                color="#332211"
                emissive="#ff7b1c"
                emissiveIntensity={0.1}
              />
            </mesh>

            {/* Top Carry Handle */}
            <mesh position={[0, 0.34, -0.02]} rotation={[0, Math.PI / 2, 0]}>
              <boxGeometry args={[0.22, 0.018, 0.028]} />
              <meshStandardMaterial color="#1a201d" metalness={0.65} roughness={0.4} />
            </mesh>

            {/* Warm Dynamic Light Cast Forward When Active */}
            <pointLight
              ref={(el) => {
                cannonLightRefs.current[idx] = el;
              }}
              position={[0, 0.02, 0.48]}
              color="#ff7e26"
              intensity={0}
              distance={6.5}
            />
          </group>
        </group>
      ))}

      {/* Animated Warm Airflow Stream Particles From All 3 Heat Cannons */}
      <points ref={heatPointsRef} geometry={heatGeo} visible={false}>
        <pointsMaterial
          size={0.26}
          map={heatTexture}
          transparent
          opacity={0.78}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </points>
    </group>
  );
};
