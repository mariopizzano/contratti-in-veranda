import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';
import * as THREE from 'three';
import type { BanknoteDef, Theme } from '@monopoly/protocol';
import type { ThemeArtBundle } from '../theme-art';
import type { StageController } from './controller';
import { BANK_POS, POT_POS } from './geometry';
import type { QualityLevel } from './quality';
import { QUALITY_SETTINGS } from './quality';
import { banknoteCanvasFor, textureFromCanvas } from './materials';
import type { MoneyNoteHandle } from './types';

const NOTE_POOL = 24;

const FALLBACK_NOTES: BanknoteDef[] = [
  { value: 500, color: '#7a4b8f', accent: '#f4e7c8' },
  { value: 100, color: '#2f6d8f', accent: '#f4e7c8' },
  { value: 50, color: '#2f7a52', accent: '#f4e7c8' },
  { value: 20, color: '#c98a2b', accent: '#2b1c0e' },
  { value: 10, color: '#b9524a', accent: '#f4e7c8' },
  { value: 1, color: '#8d9488', accent: '#2b2b2b' },
];

function bankStacks(theme: Theme): BanknoteDef[] {
  const list = [...(theme.banknotes ?? [])].sort((a, b) => b.value - a.value).slice(0, 6);
  return list.length > 0 ? list : FALLBACK_NOTES;
}

/* ------------------------------------------ Bank tray ------------------------------------------ */

function BankTray({ theme, art, anisotropy }: { theme: Theme; art: ThemeArtBundle | null; anisotropy: number }): JSX.Element {
  const defs = useMemo(() => bankStacks(theme), [theme]);
  const textures = useMemo(
    () => defs.map((d) => textureFromCanvas(banknoteCanvasFor(art, theme, d), anisotropy)),
    [art, theme, defs, anisotropy],
  );
  useEffect(
    () => () => {
      for (const t of textures) t?.dispose();
    },
    [textures],
  );

  return (
    <group position={[BANK_POS.x, BANK_POS.y, BANK_POS.z]} >
      {/* Tray base */}
      <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.4, 0.08, 1.4]} />
        <meshStandardMaterial color="#c9ad85" roughness={0.5} metalness={0.15} envMapIntensity={0.6} />
      </mesh>
      {/* Tray rims */}
      <mesh position={[0, 0.095, 0.67]} castShadow>
        <boxGeometry args={[2.46, 0.15, 0.06]} />
        <meshStandardMaterial color="#d8bf99" roughness={0.45} metalness={0.18} />
      </mesh>
      <mesh position={[0, 0.095, -0.67]} castShadow>
        <boxGeometry args={[2.46, 0.15, 0.06]} />
        <meshStandardMaterial color="#d8bf99" roughness={0.45} metalness={0.18} />
      </mesh>
      <mesh position={[1.2, 0.095, 0]} castShadow>
        <boxGeometry args={[0.06, 0.15, 1.28]} />
        <meshStandardMaterial color="#d8bf99" roughness={0.45} metalness={0.18} />
      </mesh>
      <mesh position={[-1.2, 0.095, 0]} castShadow>
        <boxGeometry args={[0.06, 0.15, 1.28]} />
        <meshStandardMaterial color="#d8bf99" roughness={0.45} metalness={0.18} />
      </mesh>
      {/* Brass corner studs */}
      {[
        [1.2, 0.67],
        [1.2, -0.67],
        [-1.2, 0.67],
        [-1.2, -0.67],
      ].map(([x, z], i) => (
        <mesh key={i} position={[x!, 0.18, z!]}>
          <cylinderGeometry args={[0.45 / 8, 0.45 / 8, 0.03, 14]} />
          <meshStandardMaterial color="#eef1f2" metalness={0.4} roughness={0.24} envMapIntensity={1.25} />
        </mesh>
      ))}
      {/* Stacks of banknotes */}
      {defs.map((def, i) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        const x = (col - 1) * 0.74;
        const z = (row - 0.5) * 0.6;
        const h = 0.075 + (i % 3) * 0.022 + (i >= 3 ? 0.018 : 0);
        const tex = textures[i];
        return (
          <group key={`${def.value}-${i}`} position={[x, 0.08, z]}>
            <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.66, h, 0.3]} />
              <meshStandardMaterial color={def.color || '#3c7a52'} roughness={0.72} metalness={0.04} />
            </mesh>
            <mesh position={[0, h + 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.66, 0.3]} />
              <meshBasicMaterial map={tex ?? undefined} color={tex ? '#ffffff' : def.accent || '#f2e6c8'} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/* --------------------------------------------- Pot --------------------------------------------- */

function Pot({ theme, art, anisotropy }: { theme: Theme; art: ThemeArtBundle | null; anisotropy: number }): JSX.Element {
  const noteTex = useMemo(() => {
    const defs = bankStacks(theme);
    const def = defs[0]!;
    return textureFromCanvas(banknoteCanvasFor(art, theme, def), anisotropy);
  }, [art, theme, anisotropy]);
  useEffect(() => () => noteTex?.dispose(), [noteTex]);

  return (
    <group position={[POT_POS.x, POT_POS.y, POT_POS.z]}>
      {/* Brass bowl */}
      <mesh position={[0, 0.12, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.72, 0.48, 0.24, 40, 1, true]} />
        <meshStandardMaterial color="#e9ecee" metalness={0.35} roughness={0.3} side={THREE.DoubleSide} envMapIntensity={1.2} />
      </mesh>
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <cylinderGeometry args={[0.5, 0.48, 0.04, 32]} />
        <meshStandardMaterial color="#cfd6da" metalness={0.3} roughness={0.36} />
      </mesh>
      <mesh position={[0, 0.245, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.72, 0.036, 12, 48]} />
        <meshStandardMaterial color="#f4f6f7" metalness={0.4} roughness={0.2} envMapIntensity={1.35} />
      </mesh>
      {/* Notes resting in the bowl */}
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          position={[(i - 1) * 0.05, 0.07 + i * 0.016, (i - 1) * 0.04]}
          rotation={[-Math.PI / 2 + (i - 1) * 0.1, 0.35 * i, 0]}
        >
          <planeGeometry args={[0.56, 0.26]} />
          <meshStandardMaterial map={noteTex ?? undefined} color={noteTex ? '#ffffff' : '#2f6d8f'} roughness={0.7} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------------------ Flying notes ------------------------------------------ */

function FlyingNotes({ controller }: { controller: StageController }): JSX.Element {
  const geo = useMemo(() => new THREE.PlaneGeometry(0.64, 0.3), []);
  const mats = useMemo(
    () =>
      Array.from(
        { length: NOTE_POOL },
        () =>
          new THREE.MeshBasicMaterial({
            color: '#ffffff',
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
      ),
    [],
  );
  const refs = useRef<Array<THREE.Mesh | null>>([]);

  useEffect(
    () => () => {
      geo.dispose();
      for (const m of mats) m.dispose();
    },
    [geo, mats],
  );

  useLayoutEffect(() => {
    const handles: MoneyNoteHandle[] = [];
    for (let i = 0; i < NOTE_POOL; i++) {
      const mesh = refs.current[i];
      if (mesh) handles.push({ mesh, mat: mats[i]! });
    }
    controller.attachMoney(handles);
    return () => controller.detachMoney(handles);
  }, [controller, mats]);

  return (
    <group>
      {mats.map((mat, i) => (
        <mesh
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          geometry={geo}
          material={mat}
          visible={false}
          position={[0, -50, 0]}
          frustumCulled={false}
          renderOrder={6}
        />
      ))}
    </group>
  );
}

export function Money({
  controller,
  theme,
  art,
  quality,
}: {
  controller: StageController;
  theme: Theme;
  art: ThemeArtBundle | null;
  quality: QualityLevel;
}): JSX.Element {
  const anisotropy = QUALITY_SETTINGS[quality].anisotropy;
  return (
    <group>
      <BankTray theme={theme} art={art} anisotropy={anisotropy} />
      <Pot theme={theme} art={art} anisotropy={anisotropy} />
      <FlyingNotes controller={controller} />
    </group>
  );
}
