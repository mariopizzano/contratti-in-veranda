import { describe, expect, it } from 'vitest';
import { overviewPoseFor, overviewSafeInsets, projectNdc } from '../geometry';
import {
  BOARD_KEEPOUT_HALF,
  DESK_SEAT_SLOTS,
  DRAFT_TRAY,
  ENVELOPE,
  ENVELOPE_SLOTS,
  PANEL,
  RESERVED_CIRCLES,
  RESERVED_RECTS,
  TABLE_KEEPOUT_RADIUS,
  TRADE_TRAY,
  boardKeepout,
  draftCaptionZ,
  draftItemOffsets,
  draftRowMetrics,
  draftRowZ,
  envelopeFootprint,
  maxRadius,
  panelFootprint,
  polygonCircleOverlap,
  polygonsOverlap,
  reservedRectOverlap,
  slotForSeat,
  tradeSideCenterX,
  tradeSideMetrics,
} from './layout';
import {
  PANEL_CARD_FOOT,
  PANEL_CONTENT_DEPTH,
  panelCardLocal,
  panelStackLocalX,
  panelStackLocalZ,
} from './layout';

interface Vp {
  width: number;
  height: number;
}

function project(vp: Vp, x: number, y: number, z: number): { px: number; py: number } {
  const pose = overviewPoseFor(vp);
  const q = projectNdc(pose, vp.width / vp.height, [x, y, z]);
  return { px: (q.x * 0.5 + 0.5) * vp.width, py: (1 - (q.y * 0.5 + 0.5)) * vp.height };
}

function cardWorldCorners(slot: { x: number; z: number; yaw: number }, y = 0.06): Array<{ x: number; z: number; px?: number; py?: number }> {
  // Angoli della carta rialzata (bordo inferiore e superiore inclinato) in coordinate world XZ.
  const out: Array<{ x: number; z: number }> = [];
  const local = panelCardLocal();
  const footZ0 = local.z - (PANEL.cardH * Math.cos(PANEL.cardTilt)) / 2;
  const footZ1 = local.z + (PANEL.cardH * Math.cos(PANEL.cardTilt)) / 2;
  const c = Math.cos(slot.yaw);
  const s = Math.sin(slot.yaw);
  for (const lx of [-PANEL.cardW / 2, PANEL.cardW / 2]) {
    for (const lz of [footZ0, footZ1]) {
      out.push({ x: slot.x + lx * c + lz * s, z: slot.z - lx * s + lz * c });
    }
  }
  return out;
}

const BOARD_TILE_QUAD = [
  { x: -7, z: -7 },
  { x: 7, z: -7 },
  { x: 7, z: 7 },
  { x: -7, z: 7 },
];

describe('slot plance giocatore', () => {
  it('8 slot distinti e stabili per posto (con wrap per posti fuori range)', () => {
    expect(DESK_SEAT_SLOTS.length).toBe(8);
    expect(new Set(DESK_SEAT_SLOTS.map((s) => s.id)).size).toBe(8);
    for (let seat = 0; seat < 8; seat++) {
      expect(slotForSeat(seat).seat).toBe(seat);
      expect(slotForSeat(seat + 8).id).toBe(slotForSeat(seat).id);
    }
    expect(slotForSeat(-1).id).toBe(DESK_SEAT_SLOTS[7]!.id);
    expect(slotForSeat(Number.NaN).id).toBe(DESK_SEAT_SLOTS[0]!.id);
    // solo ai lati del tabellone, in senso orario: est dall'alto in basso, ovest dal basso in alto
    expect(DESK_SEAT_SLOTS.map((s) => s.side)).toEqual(['E', 'E', 'E', 'E', 'W', 'W', 'W', 'W']);
    const z = DESK_SEAT_SLOTS.map((s) => s.z);
    expect(z.slice(0, 4)).toEqual([...z.slice(0, 4)].sort((a, b) => a - b));
    expect(z.slice(4)).toEqual([...z.slice(4)].sort((a, b) => b - a));
  });

  it('ogni plancia sta fuori dal tabellone, dentro il tavolo e lontana da dadi/piatto/pila banchiere', () => {
    const board = boardKeepout();
    for (const slot of DESK_SEAT_SLOTS) {
      const poly = panelFootprint(slot);
      expect(polygonsOverlap(poly, board), `${slot.id} copre il tabellone`).toBe(false);
      expect(maxRadius(poly), `${slot.id} esce dal tavolo`).toBeLessThanOrEqual(TABLE_KEEPOUT_RADIUS);
      for (const rect of RESERVED_RECTS) {
        expect(reservedRectOverlap(poly, rect), `${slot.id} copre ${rect.id}`).toBe(false);
      }
      for (const c of RESERVED_CIRCLES) {
        expect(polygonCircleOverlap(poly, c.x, c.z, c.r), `${slot.id} copre ${c.id}`).toBe(false);
      }
      // angoli del footprint fuori dalla lastra
      for (const p of poly) {
        expect(Math.abs(p.x) > BOARD_KEEPOUT_HALF - 0.2 || Math.abs(p.z) > BOARD_KEEPOUT_HALF - 0.2).toBe(true);
      }
    }
  });

  it('le 8 plance non si sovrappongono tra loro (con margine di sicurezza)', () => {
    for (let i = 0; i < DESK_SEAT_SLOTS.length; i++) {
      for (let j = i + 1; j < DESK_SEAT_SLOTS.length; j++) {
        const a = DESK_SEAT_SLOTS[i]!;
        const b = DESK_SEAT_SLOTS[j]!;
        expect(polygonsOverlap(panelFootprint(a), panelFootprint(b)), `${a.id}/${b.id}`).toBe(false);
        expect(polygonsOverlap(panelFootprint(a, 0.03), panelFootprint(b)), `${a.id}/${b.id} troppo vicine`).toBe(false);
      }
    }
  });

  it('geometria interna coerente: carta inclinata + fascia mazzette dentro il footprint', () => {
    const local = panelCardLocal();
    expect(PANEL_CARD_FOOT).toBeCloseTo(PANEL.cardH * Math.cos(PANEL.cardTilt), 10);
    expect(PANEL_CONTENT_DEPTH).toBeLessThanOrEqual(PANEL.depth);
    const cardBack = local.z - PANEL_CARD_FOOT / 2;
    const cardFront = local.z + PANEL_CARD_FOOT / 2;
    expect(cardBack).toBeGreaterThanOrEqual(-PANEL.depth / 2);
    expect(cardFront).toBeLessThan(panelStackLocalZ());
    expect(panelStackLocalZ() + PANEL.stackDepth / 2).toBeLessThanOrEqual(PANEL.depth / 2);
    expect(PANEL.cardW).toBeLessThanOrEqual(PANEL.width - 0.1);
    const xs = Array.from({ length: PANEL.maxStacks }, (_, i) => panelStackLocalX(i, PANEL.maxStacks));
    expect(Math.min(...xs) - PANEL.stackW / 2).toBeGreaterThan(-PANEL.width / 2);
    expect(Math.max(...xs) + PANEL.stackW / 2).toBeLessThan(PANEL.width / 2);
    expect(local.y + (PANEL.cardH / 2) * Math.sin(PANEL.cardTilt)).toBeLessThan(0.7);
  });

  it('in panoramica 1440×900 e 1280×720 le plance stanno nell’area sicura HUD e non coprono il tabellone', () => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      const insets = overviewSafeInsets(vp.width, vp.height);
      const boardPx = BOARD_TILE_QUAD.map((p) => {
        const q = project(vp, p.x, 0.354, p.z);
        return { x: q.px, z: q.py };
      });
      for (const slot of DESK_SEAT_SLOTS) {
        const corners = [...cardWorldCorners(slot), ...panelFootprint(slot).map((p) => ({ x: p.x, z: p.z }))];
        const pts = corners.map((p) => {
          const q = project(vp, p.x, 0.1, p.z);
          return { x: q.px, z: q.py };
        });
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.z);
        expect(Math.min(...xs), `${slot.id} @${vp.width} sx`).toBeGreaterThanOrEqual(insets.left - 2);
        expect(Math.max(...xs), `${slot.id} @${vp.width} dx`).toBeLessThanOrEqual(vp.width - insets.right + 2);
        expect(Math.min(...ys), `${slot.id} @${vp.width} top`).toBeGreaterThanOrEqual(insets.top - 2);
        expect(Math.max(...ys), `${slot.id} @${vp.width} bottom`).toBeLessThanOrEqual(vp.height - insets.bottom + 2);

        const cardPx = cardWorldCorners(slot, 0.25).map((p) => {
          const q = project(vp, p.x, 0.25, p.z);
          return { x: q.px, z: q.py };
        });
        expect(polygonsOverlap(cardPx, boardPx), `${slot.id} carta sopra il tabellone @${vp.width}`).toBe(false);
      }
    }
  });

  it('su mobile 390×844 il tabellone usa tutta la larghezza e nessuna plancia lo copre', () => {
    // Le plance restano fuori quadro ai lati: i saldi si leggono nella striscia giocatori dell'HUD.
    const vp = { width: 390, height: 844 };
    const H = BOARD_KEEPOUT_HALF;
    const near = [project(vp, -H, 0.3, H), project(vp, H, 0.3, H)];
    expect(near[1]!.px - near[0]!.px).toBeGreaterThan(vp.width * 0.9);
    for (const slot of DESK_SEAT_SLOTS) {
      for (const p of panelFootprint(slot)) {
        const edge = project(vp, Math.sign(slot.x) * H, 0.1, p.z).px;
        const px = project(vp, p.x, 0.1, p.z).px;
        if (slot.side === 'E') expect(px, slot.id).toBeGreaterThanOrEqual(edge - 1);
        else expect(px, slot.id).toBeLessThanOrEqual(edge + 1);
      }
    }
  });
});

describe('slot buste offerte', () => {
  it('le buste stanno su aree libere: fuori tabellone, dentro il tavolo, senza urtare plance o altri oggetti', () => {
    const board = boardKeepout();
    const envs = ENVELOPE_SLOTS.map((s) => envelopeFootprint(s));
    for (let i = 0; i < ENVELOPE_SLOTS.length; i++) {
      const poly = envs[i]!;
      expect(polygonsOverlap(poly, board), `busta ${i} sul tabellone`).toBe(false);
      expect(maxRadius(poly), `busta ${i} fuori dal tavolo`).toBeLessThanOrEqual(TABLE_KEEPOUT_RADIUS);
      for (const rect of RESERVED_RECTS) expect(reservedRectOverlap(poly, rect), `busta ${i} su ${rect.id}`).toBe(false);
      for (const c of RESERVED_CIRCLES) {
        expect(polygonCircleOverlap(poly, c.x, c.z, c.r), `busta ${i} su ${c.id}`).toBe(false);
      }
      for (const slot of DESK_SEAT_SLOTS) {
        expect(polygonsOverlap(poly, panelFootprint(slot)), `busta ${i} su plancia ${slot.id}`).toBe(false);
      }
      for (let j = i + 1; j < envs.length; j++) {
        expect(polygonsOverlap(poly, envs[j]!), `buste ${i}/${j} sovrapposte`).toBe(false);
      }
    }
    expect(ENVELOPE.width / ENVELOPE.depth).toBeGreaterThan(1.3);
  });

  it('a 1440×900 e 1280×720 le buste stanno nell’area sicura HUD', () => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      const insets = overviewSafeInsets(vp.width, vp.height);
      for (let i = 0; i < ENVELOPE_SLOTS.length; i++) {
        const pts = envelopeFootprint(ENVELOPE_SLOTS[i]!).map((p) => project(vp, p.x, 0.1, p.z));
        const xs = pts.map((p) => p.px);
        const ys = pts.map((p) => p.py);
        expect(Math.min(...xs), `busta ${i} sx @${vp.width}`).toBeGreaterThanOrEqual(insets.left - 2);
        expect(Math.max(...xs), `busta ${i} dx @${vp.width}`).toBeLessThanOrEqual(vp.width - insets.right + 2);
        expect(Math.min(...ys), `busta ${i} top @${vp.width}`).toBeGreaterThanOrEqual(insets.top - 2);
        expect(Math.max(...ys), `busta ${i} bottom @${vp.width}`).toBeLessThanOrEqual(vp.height - insets.bottom + 2);
      }
    }
  });
});

describe('tavolo scambio — offerta selezionata', () => {
  it('le due metà (proponente a sinistra, destinatario a destra) stanno nel vassoio', () => {
    expect(tradeSideCenterX('left')).toBeLessThan(0);
    expect(tradeSideCenterX('right')).toBeGreaterThan(0);
    expect(TRADE_TRAY.sideCenter + TRADE_TRAY.headerW / 2).toBeLessThan(TRADE_TRAY.width / 2);
    expect(TRADE_TRAY.titleZ - TRADE_TRAY.titleH / 2).toBeGreaterThan(-TRADE_TRAY.depth / 2);
    expect(TRADE_TRAY.cardZ - TRADE_TRAY.maxCardH / 2).toBeGreaterThan(TRADE_TRAY.headerZ + TRADE_TRAY.headerH / 2);
    expect(TRADE_TRAY.stripZ + TRADE_TRAY.cashH / 2).toBeLessThan(TRADE_TRAY.depth / 2);
    for (const lx of TRADE_TRAY.stackLocalXs) {
      expect(lx - TRADE_TRAY.stackW / 2).toBeGreaterThan(TRADE_TRAY.cashLocalX + TRADE_TRAY.cashW / 2);
      expect(lx + TRADE_TRAY.stackW / 2).toBeLessThan(TRADE_TRAY.jailLocalX - TRADE_TRAY.jailW / 2);
      expect(TRADE_TRAY.sideCenter + lx + TRADE_TRAY.stackW / 2).toBeLessThan(TRADE_TRAY.width / 2);
    }
    expect(TRADE_TRAY.sideCenter + TRADE_TRAY.jailLocalX + TRADE_TRAY.jailW / 2).toBeLessThan(TRADE_TRAY.width / 2);
  });

  it('i contratti di un lato restano dentro la metà di competenza per 1..28 proprietà', () => {
    for (let n = 1; n <= 28; n++) {
      const m = tradeSideMetrics(n);
      expect(m.xs.length).toBe(n);
      expect(m.cardH / m.cardW).toBeCloseTo(TRADE_TRAY.cardAspect, 6);
      expect(m.cardH).toBeLessThanOrEqual(TRADE_TRAY.maxCardH + 1e-9);
      expect(m.cardW).toBeGreaterThan(0.085);
      expect(m.totalW).toBeLessThanOrEqual(TRADE_TRAY.maxSideW + 1e-9);
      // nessun contratto invade la colonna centrale né l'altro lato
      for (const x of m.xs) {
        expect(TRADE_TRAY.sideCenter + x - m.cardW / 2).toBeGreaterThan(0.15);
        expect(TRADE_TRAY.sideCenter + x + m.cardW / 2).toBeLessThan(TRADE_TRAY.width / 2);
      }
      // i centri sono ordinati da sinistra a destra
      for (let i = 1; i < n; i++) expect(m.xs[i]!).toBeGreaterThan(m.xs[i - 1]!);
    }
    expect(tradeSideMetrics(0).xs).toEqual([]);
  });
});

describe('tavolo scambio — bozza', () => {
  it('le file (ricevi in alto, dai in basso) restano dentro il vassoio senza invadere centro e caption', () => {
    expect(draftRowZ('receive')).toBeLessThan(0);
    expect(draftRowZ('give')).toBeGreaterThan(0);
    expect(draftCaptionZ('receive')).toBeLessThan(0);
    expect(draftCaptionZ('give')).toBeGreaterThan(0);
    for (let n = 0; n <= 28; n++) {
      const m = draftRowMetrics(n);
      expect(m.xs.length).toBe(n);
      if (n === 0) continue;
      expect(m.totalW).toBeLessThanOrEqual(DRAFT_TRAY.innerW + 1e-9);
      for (const x of m.xs) {
        expect(Math.abs(x) + m.cardW / 2).toBeLessThanOrEqual(DRAFT_TRAY.innerW / 2 + 1e-9);
      }
      expect(m.itemH).toBeLessThanOrEqual(2 * DRAFT_TRAY.rowZ - DRAFT_TRAY.centerH / 2);
      // la fila non tocca il piatto centrale né la fascia caption
      expect(DRAFT_TRAY.rowZ - m.itemH / 2).toBeGreaterThan(DRAFT_TRAY.centerH / 2);
      expect(DRAFT_TRAY.rowZ + m.itemH / 2).toBeLessThan(DRAFT_TRAY.captionZ - DRAFT_TRAY.jailH / 2);
      const off = draftItemOffsets(m);
      expect(off.cardZ).toBeLessThan(off.captionZ);
      expect(m.captionH).toBe(DRAFT_TRAY.captionH);
      // la targhetta nome sta sotto la carta e dentro l'item
      expect(off.captionZ + m.captionH / 2).toBeLessThanOrEqual(m.itemH / 2 + 1e-9);
    }
  });

  it('la fascia caption della bozza sta nel vassoio (etichetta, contanti, pile, carta prigione)', () => {
    const halfW = DRAFT_TRAY.width / 2;
    const left = DRAFT_TRAY.labelX - DRAFT_TRAY.labelW / 2;
    const labelRight = DRAFT_TRAY.labelX + DRAFT_TRAY.labelW / 2;
    const cashLeft = DRAFT_TRAY.cashX - DRAFT_TRAY.cashW / 2;
    const cashRight = DRAFT_TRAY.cashX + DRAFT_TRAY.cashW / 2;
    expect(left).toBeGreaterThan(-halfW + 0.2);
    expect(labelRight).toBeLessThan(cashLeft);
    expect(cashRight).toBeLessThan(DRAFT_TRAY.stackXs[0]! - DRAFT_TRAY.stackW / 2);
    for (let i = 1; i < DRAFT_TRAY.stackXs.length; i++) {
      expect(DRAFT_TRAY.stackXs[i]! - DRAFT_TRAY.stackXs[i - 1]!).toBeGreaterThanOrEqual(DRAFT_TRAY.stackW);
    }
    const lastStackRight = DRAFT_TRAY.stackXs[DRAFT_TRAY.stackXs.length - 1]! + DRAFT_TRAY.stackW / 2;
    expect(lastStackRight).toBeLessThan(DRAFT_TRAY.jailX - DRAFT_TRAY.jailW / 2);
    expect(DRAFT_TRAY.jailX + DRAFT_TRAY.jailW / 2).toBeLessThan(halfW - 0.2);
    expect(DRAFT_TRAY.captionZ + DRAFT_TRAY.jailH / 2).toBeLessThan(DRAFT_TRAY.depth / 2);
    expect(DRAFT_TRAY.captionZ - DRAFT_TRAY.jailH / 2).toBeGreaterThan(DRAFT_TRAY.rowZ);
    expect(DRAFT_TRAY.stackD).toBeLessThanOrEqual(DRAFT_TRAY.plateH);
  });

  it('il vassoio della bozza e quello dell’offerta sono sopra il tabellone ma non lo coprono tutto', () => {
    // il vassoio copre una fascia centrale: ai bordi nord/sud del tabellone restano caselle visibili
    const halfDepthPx = DRAFT_TRAY.depth / 2;
    expect(DRAFT_TRAY.y).toBeGreaterThan(0.354 + 0.3);
    expect(TRADE_TRAY.y).toBe(0.8);
    expect(halfDepthPx).toBeLessThan(7);
    expect(DRAFT_TRAY.width).toBeLessThan(14);
    expect(TRADE_TRAY.width).toBeLessThan(14);
    expect(TRADE_TRAY.depth).toBeLessThan(7);
  });
});
