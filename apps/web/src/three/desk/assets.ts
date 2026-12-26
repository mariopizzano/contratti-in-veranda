/**
 * A7d — Asset condivisi del tavolo: geometrie unitarie riusate, materiali condivisi e cache di
 * texture canvas (deed/banconote dal bundle theme-art con fallback locali).
 * Una istanza per tema, creata da `DeskLayer` e disposta allo smontaggio/cambio tema.
 */
import * as THREE from 'three';
import type { BanknoteDef, Theme, ThemeSpace } from '@monopoly/protocol';
import { getCachedThemeArt, type ThemeArtBundle } from '../../theme-art';
import { resolveBanknoteDefs, visibleBanknoteStacks, type BanknoteStack } from './banknotes';
import {
  drawBanknoteFallback,
  drawBuildingsTag,
  drawCashPlate,
  drawDeedFallback,
  drawDraftCenterPlate,
  drawDraftLabelPlate,
  drawEmptyPlate,
  drawEnvelope,
  drawGoldFrame,
  drawJailCard,
  drawItemPlate,
  drawPanelFrame,
  drawPropertyCaption,
  drawSideHeaderPlate,
  drawTradeTitlePlate,
  drawTrayBackground,
  drawWealthCard,
  type CashPlateModel,
  type DraftLabelModel,
  type EnvelopeModel,
  type HeaderPlateModel,
  type TrayKind,
  type WealthCardModel,
} from './textures';
import { currencyOf } from './wealth';

const DEFAULT_ANISOTROPY = 4;

function usableCanvas(c: unknown): c is HTMLCanvasElement {
  if (!c || typeof c !== 'object') return false;
  const cv = c as Partial<HTMLCanvasElement>;
  return typeof cv.width === 'number' && typeof cv.height === 'number' && cv.width > 0 && cv.height > 0;
}

function textureFrom(canvas: HTMLCanvasElement | null, anisotropy: number): THREE.CanvasTexture | null {
  if (!usableCanvas(canvas)) return null;
  try {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

export type NoteMaterialPair = { side: THREE.MeshStandardMaterial; top: THREE.MeshBasicMaterial; band: THREE.MeshStandardMaterial };

export class DeskAssets {
  readonly theme: Theme;
  readonly currency: string;
  readonly banknoteDefs: BanknoteDef[];

  /* Geometrie unitarie riusate da tutte le mesh (scalate via `scale`). */
  readonly geoPlane = new THREE.PlaneGeometry(1, 1);
  readonly geoBox = new THREE.BoxGeometry(1, 1, 1);
  readonly geoDisc = new THREE.CylinderGeometry(1, 1, 1, 26);

  /* Materiali condivisi (nessuna luce nuova: usano quelle della scena). */
  readonly matBase = new THREE.MeshStandardMaterial({ color: '#7a4c2e', roughness: 0.7, metalness: 0, envMapIntensity: 0.6 });
  readonly matCardBack = new THREE.MeshStandardMaterial({ color: '#e9d8b8', roughness: 0.7, metalness: 0, envMapIntensity: 0.5 });
  readonly matGold = new THREE.MeshStandardMaterial({ color: '#8fa1af', roughness: 0.5, metalness: 0.1, envMapIntensity: 1.1 });
  readonly matGoldBright = new THREE.MeshStandardMaterial({
    color: '#f0cf7e',
    roughness: 0.22,
    metalness: 0.8,
    emissive: '#5a3f10',
    emissiveIntensity: 0.4,
    envMapIntensity: 1.1,
  });
  readonly matDimOverlay = new THREE.MeshBasicMaterial({
    color: '#07100c',
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
    toneMapped: false,
  });

  private art: ThemeArtBundle | null = null;
  private artResolved = false;
  private disposeTimer: ReturnType<typeof setTimeout> | null = null;
  private textures = new Map<string, { sig: string; tex: THREE.CanvasTexture | null }>();
  private noteMats = new Map<string, NoteMaterialPair>();
  private sealMats = new Map<string, THREE.MeshStandardMaterial>();

  constructor(theme: Theme) {
    this.theme = theme;
    this.currency = currencyOf(theme);
    this.banknoteDefs = resolveBanknoteDefs(theme);
  }

  /* ------------------------------ theme-art ------------------------------ */

  private ensureArt(): ThemeArtBundle | null {
    if (this.artResolved) return this.art;
    this.artResolved = true;
    try {
      this.art = getCachedThemeArt(this.theme);
    } catch {
      this.art = null;
    }
    return this.art;
  }

  private space(index: number): ThemeSpace | undefined {
    return this.theme.spaces?.[index];
  }

  /* ------------------------------ texture cache ------------------------------ */

  private tex(slot: string, sig: string, draw: () => HTMLCanvasElement | null, anisotropy = DEFAULT_ANISOTROPY): THREE.CanvasTexture | null {
    const hit = this.textures.get(slot);
    if (hit && hit.sig === sig) return hit.tex;
    if (hit) hit.tex?.dispose();
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = draw();
    } catch {
      canvas = null;
    }
    const tex = textureFrom(canvas, anisotropy);
    this.textures.set(slot, { sig, tex });
    return tex;
  }

  /** Contratto (600×900) dal bundle theme-art, con fallback locale se manca o non è valido. */
  deedTexture(spaceIndex: number): THREE.CanvasTexture | null {
    const space = this.space(spaceIndex);
    const sig = `${spaceIndex}|${space?.name ?? ''}|${space?.group ?? ''}|${space?.deed?.price ?? ''}|${this.theme.id}`;
    return this.tex(
      `deed:${spaceIndex}`,
      sig,
      () => {
        const art = this.ensureArt();
        if (art && typeof art.deedCard === 'function') {
          try {
            const c = art.deedCard(space);
            if (usableCanvas(c) && c.width >= 200 && c.height >= 200) return c;
          } catch {
            /* fallback sotto */
          }
        }
        return drawDeedFallback(this.theme, space);
      },
      8,
    );
  }

  /** Banconota (640×300) dal bundle theme-art, con fallback locale. */
  private banknoteCanvas(def: BanknoteDef): HTMLCanvasElement | null {
    const art = this.ensureArt();
    if (art && typeof art.banknote === 'function') {
      try {
        const c = art.banknote(def);
        if (usableCanvas(c) && c.width >= 128 && c.height >= 64) return c;
      } catch {
        /* fallback sotto */
      }
    }
    return drawBanknoteFallback(this.theme, def);
  }

  banknoteTexture(def: BanknoteDef): THREE.CanvasTexture | null {
    const sig = `${def.value}|${def.color ?? ''}|${def.accent ?? ''}|${this.theme.id}`;
    return this.tex(`note:${def.value}`, sig, () => this.banknoteCanvas(def), 4);
  }

  /** Materiali riusati per ogni taglio: fianchi colorati + fronte con texture banconota. */
  banknoteMaterials(def: { value: number; color: string; accent: string }): NoteMaterialPair {
    const key = `${def.value}|${def.color}|${def.accent}`;
    const hit = this.noteMats.get(key);
    if (hit) return hit;
    const full: BanknoteDef = { value: def.value, color: def.color, accent: def.accent };
    const map = this.banknoteTexture(full);
    const side = new THREE.MeshStandardMaterial({
      color: def.color || '#7a6a52',
      roughness: 0.78,
      metalness: 0.04,
      envMapIntensity: 0.45,
    });
    const top = new THREE.MeshBasicMaterial({
      color: map ? '#ffffff' : def.color || '#7a6a52',
      map: map ?? undefined,
      toneMapped: false,
    });
    // fascia/filo colore accento del taglio: rende riconoscibile la denominazione anche da lontano
    const band = new THREE.MeshStandardMaterial({
      color: def.accent || '#6d5433',
      roughness: 0.55,
      metalness: 0.12,
      emissive: def.accent || '#3a2a12',
      emissiveIntensity: 0.22,
      envMapIntensity: 0.5,
    });
    const pair = { side, top, band };
    this.noteMats.set(key, pair);
    return pair;
  }

  sealMaterial(color: string): THREE.MeshStandardMaterial {
    const c = color || '#b03a2e';
    const hit = this.sealMats.get(c);
    if (hit) return hit;
    const mat = new THREE.MeshStandardMaterial({
      color: c,
      roughness: 0.42,
      metalness: 0.3,
      emissive: c,
      emissiveIntensity: 0.14,
      envMapIntensity: 0.7,
    });
    this.sealMats.set(c, mat);
    return mat;
  }

  panelFrameTexture(playerId: string, color: string, isLocal: boolean): THREE.CanvasTexture | null {
    return this.tex(`frame:${playerId}`, `${color}|${isLocal ? 1 : 0}`, () => drawPanelFrame(color, isLocal), 6);
  }

  wealthTexture(playerId: string, model: WealthCardModel): THREE.CanvasTexture | null {
    const sig = [model.name, model.color, model.tokenId, model.cash, model.immovable, model.total, model.isLocal ? 1 : 0, model.currency].join('|');
    return this.tex(`wealth:${playerId}`, sig, () => drawWealthCard(model), 8);
  }

  captionTexture(spaceIndex: number): THREE.CanvasTexture | null {
    const space = this.space(spaceIndex);
    return this.tex(`caption:${spaceIndex}`, `${spaceIndex}|${space?.name ?? ''}|${space?.group ?? ''}|${this.theme.id}`, () => drawPropertyCaption(this.theme, space), 6);
  }

  trayTexture(kind: TrayKind): THREE.CanvasTexture | null {
    return this.tex(`tray:${kind}`, `${kind}|${this.theme.id}`, () => drawTrayBackground(kind), 8);
  }

  tradeTitleTexture(slot: string, text: string): THREE.CanvasTexture | null {
    return this.tex(slot, text, () => drawTradeTitlePlate(text), 6);
  }

  emptyPlateTexture(slot: string, text: string): THREE.CanvasTexture | null {
    return this.tex(slot, text, () => drawEmptyPlate(text), 4);
  }

  draftCenterTexture(slot: string, title: string, hint: string): THREE.CanvasTexture | null {
    return this.tex(slot, `${title}|${hint}`, () => drawDraftCenterPlate(title, hint), 6);
  }

  headerPlateTexture(slot: string, m: HeaderPlateModel): THREE.CanvasTexture | null {
    const sig = `${m.kicker}|${m.name}|${m.color}|${m.sub ?? ''}`;
    return this.tex(slot, sig, () => drawSideHeaderPlate(m), 8);
  }

  draftLabelTexture(slot: string, m: DraftLabelModel): THREE.CanvasTexture | null {
    return this.tex(slot, `${m.kicker}|${m.name}|${m.color}`, () => drawDraftLabelPlate(m), 8);
  }

  cashTexture(slot: string, m: CashPlateModel): THREE.CanvasTexture | null {
    return this.tex(slot, `${m.label ?? ''}|${m.amount}|${m.currency}|${m.active ? 1 : 0}|${m.width}|${m.height}`, () => drawCashPlate(m), 6);
  }

  envelopeTexture(slot: string, m: EnvelopeModel): THREE.CanvasTexture | null {
    return this.tex(slot, `${m.mode}|${m.badge}|${m.party}|${m.partyColor}|${m.fromColor}|${m.toColor}|${m.summary}`, () => drawEnvelope(m), 4);
  }

  jailCardTexture(slot: string, count: number): THREE.CanvasTexture | null {
    return this.tex(slot, `jail|${count}`, () => drawJailCard(count), 6);
  }

  goldFrameTexture(): THREE.CanvasTexture | null {
    return this.tex('frame:gold', 'gold', () => drawGoldFrame(), 4);
  }

  itemPlateTexture(): THREE.CanvasTexture | null {
    return this.tex('draft:itemplate', 'itemplate', () => drawItemPlate(), 4);
  }

  buildingsTagTexture(): THREE.CanvasTexture | null {
    return this.tex('tag:edifici', 'edifici', () => drawBuildingsTag(), 4);
  }

  /* ------------------------------ utility ------------------------------ */

  /** Stack di banconote (tagli visibili) per un importo, con limite pile. */
  visibleStacks(cash: number, maxStacks: number): BanknoteStack[] {
    return visibleBanknoteStacks(cash, this.banknoteDefs, maxStacks);
  }

  /**
   * Dispose differito: in React StrictMode (dev) l'effetto viene smontato e rimontato subito;
   * il timer a 0 ms viene annullato dal rimontaggio, evitando di liberare texture/geometrie in uso.
   */
  scheduleDispose(): void {
    this.cancelDispose();
    this.disposeTimer = setTimeout(() => {
      this.disposeTimer = null;
      this.dispose();
    }, 0);
  }

  cancelDispose(): void {
    if (this.disposeTimer !== null) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
  }

  dispose(): void {
    this.cancelDispose();
    for (const entry of this.textures.values()) entry.tex?.dispose();
    this.textures.clear();
    for (const pair of this.noteMats.values()) {
      pair.side.dispose();
      pair.top.dispose();
      pair.band.dispose();
    }
    this.noteMats.clear();
    for (const m of this.sealMats.values()) m.dispose();
    this.sealMats.clear();
    this.geoPlane.dispose();
    this.geoBox.dispose();
    this.geoDisc.dispose();
    this.matBase.dispose();
    this.matCardBack.dispose();
    this.matGold.dispose();
    this.matGoldBright.dispose();
    this.matDimOverlay.dispose();
  }
}

export function createDeskAssets(theme: Theme): DeskAssets {
  return new DeskAssets(theme);
}
