import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { StageController } from './controller';
import { mulberry32 } from './materials';
import { Pulses } from './pulses';
import type { CelebrateLightHandle, EffectsHandle } from './types';

const DUST_MAX = 170;
const CONF_MAX = 260;

interface DustParticle {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
}

interface ConfParticle {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  ay: number;
  az: number;
  ang: number;
  angVel: number;
  phase: number;
  size: number;
}

const _axis = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _euler = new THREE.Euler();

/**
 * Particle effects (dust puffs, confetti), plus the celebratory point light.
 * Both systems are preallocated and update only when active.
 */
export function Effects({ controller }: { controller: StageController }): JSX.Element {
  const lightRef = useRef<THREE.PointLight>(null);

  const sys = useMemo(() => {
    const rnd = mulberry32(0x51f15e);

    /* ---- dust (GL points with soft round sprite) ---- */
    const dustPos = new Float32Array(DUST_MAX * 3);
    const dustSize = new Float32Array(DUST_MAX);
    const dustAlpha = new Float32Array(DUST_MAX);
    for (let i = 0; i < DUST_MAX; i++) dustPos[i * 3 + 1] = -100;
    const dustGeo = new THREE.BufferGeometry();
    const dustPosAttr = new THREE.BufferAttribute(dustPos, 3);
    const dustSizeAttr = new THREE.BufferAttribute(dustSize, 1);
    const dustAlphaAttr = new THREE.BufferAttribute(dustAlpha, 1);
    dustGeo.setAttribute('position', dustPosAttr);
    dustGeo.setAttribute('aSize', dustSizeAttr);
    dustGeo.setAttribute('aAlpha', dustAlphaAttr);
    const dustMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#e6d3b2') } },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (900.0 / max(0.1, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float a = smoothstep(0.5, 0.06, d) * vAlpha;
          if (a < 0.012) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.frustumCulled = false;
    dustPoints.renderOrder = 5;
    const dust: DustParticle[] = Array.from({ length: DUST_MAX }, () => ({
      active: false,
      age: 0,
      life: 0,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 0.3,
    }));

    /* ---- confetti (instanced quads) ---- */
    const confGeo = new THREE.PlaneGeometry(0.1, 0.17);
    const confMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    const confMesh = new THREE.InstancedMesh(confGeo, confMat, CONF_MAX);
    confMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    confMesh.frustumCulled = false;
    confMesh.renderOrder = 3;
    const dummy = new THREE.Object3D();
    dummy.position.set(0, -100, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < CONF_MAX; i++) {
      confMesh.setMatrixAt(i, dummy.matrix);
      confMesh.setColorAt(i, white);
    }
    confMesh.instanceMatrix.needsUpdate = true;
    if (confMesh.instanceColor) confMesh.instanceColor.needsUpdate = true;
    const conf: ConfParticle[] = Array.from({ length: CONF_MAX }, () => ({
      active: false,
      age: 0,
      life: 0,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      ang: 0,
      angVel: 0,
      phase: 0,
      size: 1,
    }));
    const palette = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#f78c6b', '#f4f1de', '#c77dff', '#ffb703', '#e9c46a'].map(
      (c) => new THREE.Color(c),
    );

    const state = {
      rnd,
      dustPos,
      dustSize,
      dustAlpha,
      dustPosAttr,
      dustSizeAttr,
      dustAlphaAttr,
      dustGeo,
      dustMat,
      dustPoints,
      dust,
      dustActive: 0,
      dustCursor: 0,
      confGeo,
      confMat,
      confMesh,
      conf,
      confActive: 0,
      confCursor: 0,
      confColorDirty: false,
      palette,
      dummy,
    };
    return state;
  }, []);

  useEffect(
    () => () => {
      sys.dustGeo.dispose();
      sys.dustMat.dispose();
      sys.confGeo.dispose();
      sys.confMat.dispose();
      sys.confMesh.dispose();
    },
    [sys],
  );

  const pulses = useMemo(() => new Pulses(), []);
  useEffect(() => () => pulses.dispose(), [pulses]);

  const handle = useMemo<EffectsHandle>(
    () => ({
      dust: (position, count) => {
        const n = Math.max(1, Math.min(DUST_MAX, Math.round(count)));
        const r = sys.rnd;
        for (let k = 0; k < n; k++) {
          const i = sys.dustCursor;
          sys.dustCursor = (sys.dustCursor + 1) % DUST_MAX;
          const p = sys.dust[i]!;
          if (!p.active) sys.dustActive++;
          const a = r() * Math.PI * 2;
          const sp = 0.32 + r() * 0.95;
          p.active = true;
          p.age = 0;
          p.life = 0.42 + r() * 0.45;
          p.x = position[0] + (r() - 0.5) * 0.22;
          p.y = position[1] + r() * 0.06;
          p.z = position[2] + (r() - 0.5) * 0.22;
          p.vx = Math.cos(a) * sp;
          p.vz = Math.sin(a) * sp;
          p.vy = 0.3 + r() * 0.8;
          p.size = 0.16 + r() * 0.26;
          sys.dustAlpha[i] = 0.01;
        }
      },
      confetti: (position, count, power = 1) => {
        const n = Math.max(1, Math.min(CONF_MAX, Math.round(count)));
        const r = sys.rnd;
        for (let k = 0; k < n; k++) {
          const i = sys.confCursor;
          sys.confCursor = (sys.confCursor + 1) % CONF_MAX;
          const p = sys.conf[i]!;
          if (!p.active) sys.confActive++;
          const a = r() * Math.PI * 2;
          const hs = (0.65 + r() * 2.9) * power;
          p.active = true;
          p.age = 0;
          p.life = 3.1 + r() * 2.2;
          p.x = position[0] + (r() - 0.5) * 1.3;
          p.y = position[1] + (r() - 0.5) * 0.4;
          p.z = position[2] + (r() - 0.5) * 1.3;
          p.vx = Math.cos(a) * hs;
          p.vz = Math.sin(a) * hs;
          p.vy = (2.5 + r() * 3.7) * power;
          let ax = r() * 2 - 1;
          let ay = r() * 2 - 1;
          let az = r() * 2 - 1;
          const l = Math.hypot(ax, ay, az) || 1;
          ax /= l;
          ay /= l;
          az /= l;
          p.ax = ax;
          p.ay = ay;
          p.az = az;
          p.ang = r() * Math.PI * 2;
          p.angVel = (3 + r() * 6) * (r() > 0.5 ? 1 : -1);
          p.phase = r() * Math.PI * 2;
          p.size = 0.75 + r() * 0.85;
          const c = sys.palette[Math.floor(r() * sys.palette.length) % sys.palette.length]!;
          sys.confMesh.setColorAt(i, c);
          sys.confColorDirty = true;
        }
      },
      shockwave: (position, radius) => pulses.wave(position, radius),
      amount: (at, text, gain, delay, duration) => pulses.amount(at, text, gain, delay, duration),
      clear: () => {
        pulses.clear();
        for (let i = 0; i < DUST_MAX; i++) {
          const p = sys.dust[i]!;
          p.active = false;
          sys.dustAlpha[i] = 0;
          sys.dustPos[i * 3 + 1] = -100;
        }
        sys.dustActive = 0;
        for (let i = 0; i < CONF_MAX; i++) {
          const p = sys.conf[i]!;
          p.active = false;
          sys.dummy.position.set(0, -100, 0);
          sys.dummy.quaternion.identity();
          sys.dummy.scale.set(0, 0, 0);
          sys.dummy.updateMatrix();
          sys.confMesh.setMatrixAt(i, sys.dummy.matrix);
        }
        sys.confActive = 0;
        sys.confMesh.instanceMatrix.needsUpdate = true;
        sys.dustPosAttr.needsUpdate = true;
        sys.dustAlphaAttr.needsUpdate = true;
      },
    }),
    [sys, pulses],
  );

  useLayoutEffect(() => {
    controller.attachEffects(handle);
    return () => controller.detachEffects(handle);
  }, [controller, handle]);

  useLayoutEffect(() => {
    const light = lightRef.current;
    if (!light) return;
    const lh: CelebrateLightHandle = { light };
    controller.attachCelebrateLight(lh);
    return () => controller.detachCelebrateLight(lh);
  }, [controller]);

  useFrame((_, delta) => {
    const dt = Math.min(0.05, Math.max(0.001, delta));

    pulses.update(dt);

    /* ---- dust ---- */
    if (sys.dustActive > 0) {
      let active = 0;
      for (let i = 0; i < DUST_MAX; i++) {
        const p = sys.dust[i]!;
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          sys.dustAlpha[i] = 0;
          sys.dustSize[i] = 0;
          continue;
        }
        active++;
        const drag = Math.max(0, 1 - 2.4 * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.vy = p.vy * drag - 1.5 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const t = p.age / p.life;
        sys.dustPos[i * 3] = p.x;
        sys.dustPos[i * 3 + 1] = p.y;
        sys.dustPos[i * 3 + 2] = p.z;
        sys.dustSize[i] = p.size * (0.7 + 0.9 * t);
        sys.dustAlpha[i] = (1 - t) * (1 - t) * 0.62;
      }
      sys.dustActive = active;
      sys.dustPosAttr.needsUpdate = true;
      sys.dustSizeAttr.needsUpdate = true;
      sys.dustAlphaAttr.needsUpdate = true;
    }

    /* ---- confetti ---- */
    if (sys.confActive > 0) {
      let active = 0;
      for (let i = 0; i < CONF_MAX; i++) {
        const p = sys.conf[i]!;
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          sys.dummy.position.set(0, -100, 0);
          sys.dummy.quaternion.identity();
          sys.dummy.scale.set(0, 0, 0);
          sys.dummy.updateMatrix();
          sys.confMesh.setMatrixAt(i, sys.dummy.matrix);
          continue;
        }
        active++;
        const drag = Math.exp(-0.85 * dt);
        p.vx = p.vx * drag + Math.sin(p.age * 4.4 + p.phase) * 0.7 * dt;
        p.vz = p.vz * drag + Math.cos(p.age * 3.6 + p.phase) * 0.55 * dt;
        p.vy = p.vy * drag - 6.2 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        _axis.set(p.ax, p.ay, p.az);
        _qa.setFromAxisAngle(_axis, p.ang + p.age * p.angVel);
        _euler.set(Math.sin(p.age * 4.8 + p.phase) * 0.9, p.ang * 0.6, Math.cos(p.age * 3.9 + p.phase) * 0.75);
        _qb.setFromEuler(_euler);
        sys.dummy.position.set(p.x, p.y, p.z);
        sys.dummy.quaternion.copy(_qa).multiply(_qb);
        const remain = p.life - p.age;
        const fade = remain < 0.55 ? remain / 0.55 : 1;
        const sc = p.size * fade;
        sys.dummy.scale.set(sc, sc, sc);
        sys.dummy.updateMatrix();
        sys.confMesh.setMatrixAt(i, sys.dummy.matrix);
      }
      sys.confActive = active;
      sys.confMesh.instanceMatrix.needsUpdate = true;
      if (sys.confColorDirty) {
        if (sys.confMesh.instanceColor) sys.confMesh.instanceColor.needsUpdate = true;
        sys.confColorDirty = false;
      }
    }
  });

  return (
    <group>
      <primitive object={sys.dustPoints} />
      <primitive object={sys.confMesh} />
      <primitive object={pulses.group} />
      <pointLight ref={lightRef} position={[0, 8.5, 2.5]} intensity={0} distance={42} decay={2} color="#ffd27a" />
    </group>
  );
}
