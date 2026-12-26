import * as THREE from 'three';
import { box, cyl, merge, outline, slab } from './build';

/** Casa (tetto verde) e albergo (tetto rosso): una geometria per il corpo e una per le finestre accese. */
export interface BuildingGeometry {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
}

const C = {
  wall: '#fbf7ee',
  wall2: '#efe6d4',
  trim: '#ffffff',
  stone: '#a9afb3',
  green: '#1f9d63',
  greenDark: '#177a4c',
  red: '#d43a34',
  redDark: '#a82a28',
  brick: '#b4573f',
  door: '#6b4128',
  gold: '#e0b04e',
  leaf: '#3c9a55',
};

/** Tetto a due falde con spessore; colmo lungo X. */
function gable(length: number, half: number, rise: number, y: number, x = 0, z = 0): THREE.BufferGeometry {
  const t = 0.018;
  const g = slab(outline([[-half, 0], [-half, t], [0, rise + t], [half, t], [half, 0], [0, rise]]), length, 0.003);
  g.rotateY(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function gableWall(length: number, half: number, rise: number, y: number): THREE.BufferGeometry {
  const g = slab(outline([[-half, 0], [0, rise], [half, 0]]), length, 0);
  g.rotateY(Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function buildHouse(): BuildingGeometry {
  const W = 0.18;
  const D = 0.19;
  const H = 0.125;
  const front = D / 2 + 0.004;
  const body: Array<readonly [THREE.BufferGeometry, string]> = [
    [box(W + 0.05, 0.018, D + 0.07, { at: [0, 0.009, 0] }), C.stone],
    [box(W, H, D, { at: [0, 0.018 + H / 2, 0] }), C.wall],
    [gableWall(W, D / 2, 0.098, 0.018 + H), C.wall],
    [gable(W + 0.05, D / 2 + 0.032, 0.122, H - 0.004), C.green],
    [box(W + 0.054, 0.012, 0.02, { at: [0, H + 0.137, 0] }), C.greenDark],
    [box(0.036, 0.1, 0.036, { at: [0.05, H + 0.12, -0.046] }), C.brick],
    [box(0.046, 0.014, 0.046, { at: [0.05, H + 0.175, -0.046] }), C.trim],
  ];
  const glass: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    body.push([box(0.044, 0.078, 0.01, { at: [0, 0.057, s * front] }), C.door]);
    body.push([box(0.06, 0.012, 0.035, { at: [0, 0.104, s * (front + 0.012)] }), C.greenDark]);
    for (const x of [-0.058, 0.058]) {
      body.push([box(0.044, 0.05, 0.008, { at: [x, 0.09, s * front] }), C.trim]);
      glass.push(box(0.032, 0.038, 0.012, { at: [x, 0.09, s * front] }));
    }
  }
  return { body: merge(body), glass: merge(glass) };
}

function buildHotel(): BuildingGeometry {
  const W = 0.58;
  const D = 0.24;
  const H = 0.24;
  const wing = 0.215;
  const front = D / 2 + 0.004;
  const wingFront = front + 0.03;
  const body: Array<readonly [THREE.BufferGeometry, string]> = [
    [box(W + 0.08, 0.02, D + 0.11, { at: [0, 0.01, 0] }), C.stone],
    [box(W, H, D, { at: [0, 0.02 + H / 2, 0] }), C.wall],
    [box(W + 0.02, 0.014, D + 0.02, { at: [0, 0.135, 0] }), C.trim],
    [gable(W + 0.04, D / 2 + 0.03, 0.12, H + 0.012), C.red],
    [box(W + 0.045, 0.013, 0.022, { at: [0, H + 0.15, 0] }), C.redDark],
    // insegna e portone
    [box(0.18, 0.05, 0.014, { at: [0, 0.2, front + 0.004] }), C.gold],
    [box(0.18, 0.05, 0.014, { at: [0, 0.2, -front - 0.004] }), C.gold],
    // asta con bandiera sul colmo
    [cyl(0.005, 0.006, 0.17, { at: [0, H + 0.23, 0] }, 8), C.stone],
    [box(0.075, 0.044, 0.006, { at: [0.041, H + 0.288, 0] }), C.gold],
  ];
  const glass: THREE.BufferGeometry[] = [];
  for (const x of [-wing, wing]) {
    // ali laterali con tetto a padiglione
    body.push([box(0.155, H + 0.045, D + 0.06, { at: [x, 0.02 + (H + 0.045) / 2, 0] }), C.wall2]);
    body.push([box(0.18, 0.014, D + 0.086, { at: [x, H + 0.068, 0] }), C.trim]);
    const roof = new THREE.ConeGeometry(0.5, 0.115, 4).toNonIndexed();
    roof.rotateY(Math.PI / 4);
    roof.scale(0.25, 1, 0.44);
    roof.computeVertexNormals();
    roof.translate(x, H + 0.13, 0);
    body.push([roof, C.redDark]);
  }
  for (const s of [1, -1]) {
    body.push([box(0.085, 0.094, 0.012, { at: [0, 0.067, s * front] }), C.door]);
    body.push([box(0.16, 0.014, 0.07, { at: [0, 0.125, s * (front + 0.032)] }), C.red]);
    for (const x of [-0.105, 0.105]) {
      body.push([box(0.03, 0.036, 0.03, { at: [x * 0.92, 0.038, s * (front + 0.022)] }), C.leaf]);
      glass.push(box(0.04, 0.05, 0.012, { at: [x, 0.092, s * front] }), box(0.036, 0.046, 0.012, { at: [x + Math.sign(x) * 0.008, 0.196, s * front] }));
    }
    for (const x of [-wing, wing]) {
      for (const dx of [-0.036, 0.036]) {
        for (const y of [0.082, 0.165, 0.245]) glass.push(box(0.036, 0.046, 0.012, { at: [x + dx, y, s * wingFront] }));
      }
    }
  }
  return { body: merge(body), glass: merge(glass) };
}

let house: BuildingGeometry | null = null;
let hotel: BuildingGeometry | null = null;

export function buildingGeometry(kind: 'house' | 'hotel'): BuildingGeometry {
  if (kind === 'house') return (house ??= buildHouse());
  return (hotel ??= buildHotel());
}
