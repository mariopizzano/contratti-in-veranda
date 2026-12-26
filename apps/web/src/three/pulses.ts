import * as THREE from 'three';
import { createCanvas2D } from './materials';

/** Anelli d'urto e cifre fluttuanti: pochi oggetti preallocati, aggiornati solo quando servono. */

const WAVES = 6;
const LABELS = 6;
const LABEL_W = 384;
const LABEL_H = 112;

interface Wave {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  age: number;
  radius: number;
}

interface Label {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  tex: THREE.CanvasTexture;
  age: number;
  duration: number;
  y: number;
}

const WAVE_LIFE = 0.5;

export class Pulses {
  readonly group = new THREE.Group();
  private waves: Wave[] = [];
  private labels: Label[] = [];
  private nextWave = 0;
  private nextLabel = 0;
  private readonly ringGeo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);

  constructor() {
    for (let i = 0; i < WAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.waves.push({ mesh, age: Infinity, radius: 1 });
    }
    for (let i = 0; i < LABELS; i++) {
      const { canvas, ctx } = createCanvas2D(LABEL_W, LABEL_H);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      sprite.visible = false;
      sprite.renderOrder = 20;
      this.group.add(sprite);
      this.labels.push({ sprite, canvas, ctx, tex, age: Infinity, duration: 1, y: 0 });
    }
  }

  wave(position: [number, number, number], radius: number): void {
    const w = this.waves[this.nextWave++ % WAVES]!;
    w.age = 0;
    w.radius = radius;
    w.mesh.position.set(position[0], position[1], position[2]);
    w.mesh.visible = true;
  }

  amount(at: { x: number; y: number; z: number }, text: string, gain: boolean, delay: number, duration: number): void {
    const l = this.labels[this.nextLabel++ % LABELS]!;
    const { ctx } = l;
    if (!ctx) return;
    ctx.clearRect(0, 0, LABEL_W, LABEL_H);
    ctx.font = '800 60px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.min(LABEL_W - 8, ctx.measureText(text).width + 56);
    ctx.fillStyle = gain ? '#0d7a52' : '#c2323a';
    ctx.beginPath();
    ctx.roundRect((LABEL_W - w) / 2, 10, w, LABEL_H - 20, (LABEL_H - 20) / 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, LABEL_W / 2, LABEL_H / 2 + 4, w - 36);
    l.tex.needsUpdate = true;
    l.age = -delay;
    l.duration = Math.max(0.2, duration);
    l.y = at.y;
    l.sprite.position.set(at.x, at.y, at.z);
    l.sprite.visible = false;
  }

  update(dt: number): void {
    for (const w of this.waves) {
      if (!w.mesh.visible) continue;
      w.age += dt;
      const t = w.age / WAVE_LIFE;
      if (t >= 1) {
        w.mesh.visible = false;
        continue;
      }
      const grow = 1 - Math.pow(1 - t, 3);
      const r = w.radius * (0.25 + 0.75 * grow);
      w.mesh.scale.set(r, 1, r);
      w.mesh.material.opacity = 0.42 * (1 - t);
    }
    for (const l of this.labels) {
      if (l.age === Infinity) continue;
      l.age += dt;
      if (l.age < 0) continue;
      const t = l.age / l.duration;
      if (t >= 1) {
        l.age = Infinity;
        l.sprite.visible = false;
        continue;
      }
      l.sprite.visible = true;
      const pop = Math.min(1, t / 0.12);
      const size = 1.75 * (0.6 + 0.4 * pop * (2 - pop));
      l.sprite.scale.set(size, (size * LABEL_H) / LABEL_W, 1);
      l.sprite.position.y = l.y + 0.25 + 0.85 * (1 - Math.pow(1 - t, 2));
      l.sprite.material.opacity = t > 0.72 ? 1 - (t - 0.72) / 0.28 : pop;
    }
  }

  clear(): void {
    for (const w of this.waves) w.mesh.visible = false;
    for (const l of this.labels) {
      l.age = Infinity;
      l.sprite.visible = false;
    }
  }

  dispose(): void {
    this.ringGeo.dispose();
    for (const w of this.waves) w.mesh.material.dispose();
    for (const l of this.labels) {
      l.tex.dispose();
      l.sprite.material.dispose();
    }
  }
}
