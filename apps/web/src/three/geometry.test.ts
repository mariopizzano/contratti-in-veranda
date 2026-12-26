import { TREES, blocksView } from './home/layout';
import { DESK_SEAT_SLOTS, ENVELOPE_SLOTS, envelopeFootprint, panelFootprint } from './desk/layout';
import { describe, expect, it } from 'vitest';
import {
  BANK_POS,
  BOARD_SIZE,
  BOARD_TOP_Y,
  BORDER_H,
  BUILDING_BAND_OFFSET,
  CAMERA_CELEBRATE,
  CAMERA_DEFAULT,
  CAMERA_FOV,
  CELL,
  CHANCE_DECK_POS,
  COMMUNITY_DECK_POS,
  DICE_SPOTS,
  DIE_FACES,
  DYNAMIC_AZ_RANGE,
  DYNAMIC_EL_RANGE,
  FACE_NORMALS,
  FELT_RADIUS,
  GRID,
  JAIL_DICE_SPOTS,
  JAIL_SPACE,
  OVERVIEW_AZ,
  OVERVIEW_EL,
  POT_POS,
  READING_CARD_ASPECT,
  READING_CARD_DISTANCE,
  READING_CARD_HEIGHT,
  SEAT_OFFSETS,
  SLAB_HALF,
  SLAB_TOP_Y,
  TABLE_RADIUS,
  TOKEN_BASE_RADIUS,
  buildingSlot,
  cameraDistanceForPose,
  cameraFit,
  cameraPoseForDeck,
  cameraPoseForDice,
  cameraPoseForPlayer,
  cameraPoseForSpace,
  cameraPositionForPose,
  clampSpace,
  deckSpot,
  dynamicEmphasisAngles,
  dynamicPoseFor,
  isStreetSide,
  overviewElFor,
  onTable,
  panRangeFor,
  cameraLimitsFor,
  overviewPoseFor,
  overviewSafeInsets,
  projectNdc,
  readingSlotFor,
  seatOffset,
  sideInward,
  spaceCell,
  spaceAtPoint,
  spaceCenter,
  spaceSide,
  tokenSpot,
} from './geometry';
import { QUALITY_SETTINGS, detectQuality, resolveQuality } from './quality';

const CORNERS: Array<[number, number, number, number]> = [
  // index, col, row, expected sign of (x, z)
  [0, 10, 10, 1],
  [10, 0, 10, 1],
  [20, 0, 0, -1],
  [30, 10, 0, -1],
];

describe('board layout contract', () => {
  it('uses B=14, 11x11 grid and cell=B/11', () => {
    expect(BOARD_SIZE).toBe(14);
    expect(GRID).toBe(11);
    expect(CELL).toBeCloseTo(14 / 11, 12);
  });

  it('maps the four corners to the expected cells', () => {
    expect(spaceCell(0)).toEqual({ col: 10, row: 10 });
    expect(spaceCell(10)).toEqual({ col: 0, row: 10 });
    expect(spaceCell(20)).toEqual({ col: 0, row: 0 });
    expect(spaceCell(30)).toEqual({ col: 10, row: 0 });
    expect(spaceCell(39)).toEqual({ col: 10, row: 9 });
    expect(spaceCell(11)).toEqual({ col: 0, row: 9 });
    expect(spaceCell(21)).toEqual({ col: 1, row: 0 });
    expect(spaceCell(31)).toEqual({ col: 10, row: 1 });
  });

  it('follows the 0..10 / 10..20 / 20..30 / 30..39 perimeter formulas', () => {
    for (let i = 0; i <= 10; i++) expect(spaceCell(i)).toEqual({ col: 10 - i, row: 10 });
    for (let i = 10; i <= 20; i++) expect(spaceCell(i)).toEqual({ col: 0, row: 20 - i });
    for (let i = 20; i <= 30; i++) expect(spaceCell(i)).toEqual({ col: i - 20, row: 0 });
    for (let i = 30; i <= 39; i++) expect(spaceCell(i)).toEqual({ col: 10, row: i - 30 });
  });

  it('covers 40 unique perimeter cells', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const { col, row } = spaceCell(i);
      const onPerimeter = col === 0 || col === 10 || row === 0 || row === 10;
      expect(onPerimeter).toBe(true);
      seen.add(`${col},${row}`);
    }
    expect(seen.size).toBe(40);
  });

  it('places space 0 (GO) south-east (+X,+Z) and space 20 north-west (-X,-Z)', () => {
    for (const [index, col, row] of CORNERS) {
      const c = spaceCenter(index);
      expect(c.x).toBeCloseTo((col - 5) * CELL, 12);
      expect(c.z).toBeCloseTo((row - 5) * CELL, 12);
    }
    const go = spaceCenter(0);
    expect(go.x).toBeCloseTo(5 * CELL, 12); // east
    expect(go.z).toBeCloseTo(5 * CELL, 12); // south (+Z, near default camera)
    const jail = spaceCenter(10);
    expect(jail.x).toBeCloseTo(-5 * CELL, 12);
    expect(jail.z).toBeCloseTo(5 * CELL, 12);
    const free = spaceCenter(20);
    expect(free.x).toBeCloseTo(-5 * CELL, 12);
    expect(free.z).toBeCloseTo(-5 * CELL, 12); // north
    const goToJail = spaceCenter(30);
    expect(goToJail.x).toBeCloseTo(5 * CELL, 12);
    expect(goToJail.z).toBeCloseTo(-5 * CELL, 12);
    // Every tile lies inside the playable 14x14 area.
    for (let i = 0; i < 40; i++) {
      const c = spaceCenter(i);
      expect(Math.abs(c.x) + CELL / 2).toBeLessThanOrEqual(BOARD_SIZE / 2 + 1e-9);
      expect(Math.abs(c.z) + CELL / 2).toBeLessThanOrEqual(BOARD_SIZE / 2 + 1e-9);
    }
  });

  it('maps a point on the board back to its space (tile picking)', () => {
    for (let i = 0; i < 40; i++) {
      const c = spaceCenter(i);
      for (const [dx, dz] of [[0, 0], [0.45, -0.45], [-0.45, 0.45]] as const) {
        expect(spaceAtPoint(c.x + dx * CELL, c.z + dz * CELL)).toBe(i);
      }
    }
    expect(spaceAtPoint(0, 0)).toBeNull();
    expect(spaceAtPoint(99, 0)).toBeNull();
    expect(spaceAtPoint(Number.NaN, 0)).toBeNull();
  });

  it('wraps and clamps space indices', () => {
    expect(clampSpace(40)).toBe(0);
    expect(clampSpace(-1)).toBe(39);
    expect(clampSpace(12.9)).toBe(12);
    expect(clampSpace(Number.NaN)).toBe(0);
  });
});

describe('tokens', () => {
  it('provides 8 distinct deterministic seat offsets that fit inside a tile', () => {
    const seen = new Set<string>();
    for (let s = 0; s < 8; s++) {
      const o = seatOffset(s);
      seen.add(`${o.x},${o.z}`);
      expect(Math.abs(o.x) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
      expect(Math.abs(o.z) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
      expect(seatOffset(s + 8)).toEqual(o);
    }
    expect(seen.size).toBe(8);
    expect(SEAT_OFFSETS).toHaveLength(8);
  });

  it('positions tokens at tile centre + seat offset on the board surface', () => {
    const c = spaceCenter(5);
    const o = seatOffset(2);
    const spot = tokenSpot(5, 2, false);
    expect(spot.x).toBeCloseTo(c.x + o.x, 12);
    expect(spot.z).toBeCloseTo(c.z + o.z, 12);
    expect(spot.y).toBeCloseTo(BOARD_TOP_Y, 12);
  });

  it('places jailed tokens inside the jail cell (index 10)', () => {
    const jail = spaceCenter(JAIL_SPACE);
    for (let s = 0; s < 8; s++) {
      const spot = tokenSpot(4, s, true);
      // Every jailed token stays inside the jail tile (the bars enclose the inner corner of the cell).
      expect(Math.abs(spot.x - jail.x) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
      expect(Math.abs(spot.z - jail.z) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
    }
  });

  it('redesign-A tokens are ~1.4× larger and still fit their tile with the updated seat ring', () => {
    expect(TOKEN_BASE_RADIUS).toBeGreaterThanOrEqual(0.185 * 1.35);
    expect(TOKEN_BASE_RADIUS).toBeLessThanOrEqual(0.185 * 1.45);
    // Every seat offset keeps the token base inside the cell.
    for (let s = 0; s < 8; s++) {
      const o = seatOffset(s);
      expect(Math.abs(o.x) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
      expect(Math.abs(o.z) + TOKEN_BASE_RADIUS).toBeLessThan(CELL / 2);
      // Seats are spread on the ring (not collapsed onto one another).
      expect(Math.hypot(o.x, o.z)).toBeGreaterThan(0.3);
    }
  });
});

describe('buildings', () => {
  it('has 9 street tiles per side and 4 corners', () => {
    let streets = 0;
    let corners = 0;
    for (let i = 0; i < 40; i++) {
      if (isStreetSide(i)) streets++;
      else corners++;
      expect(buildingSlot(i, 'house', 0) === null).toBe(!isStreetSide(i));
    }
    expect(streets).toBe(36);
    expect(corners).toBe(4);
  });

  it('orients buildings inward and keeps them inside their tile', () => {
    const halfWidth = { house: 0.13, hotel: 0.325 } as const;
    const halfDepth = { house: 0.12, hotel: 0.185 } as const;
    for (let i = 0; i < 40; i++) {
      if (!isStreetSide(i)) continue;
      const c = spaceCenter(i);
      const side = spaceSide(i);
      const inward = sideInward(side);
      // The inward vector must point towards the board centre.
      expect(c.x * inward.x + c.z * inward.z).toBeLessThan(0);

      for (const kind of ['house', 'hotel'] as const) {
        const slots = kind === 'house' ? [0, 1, 2, 3] : [0];
        for (const slotIndex of slots) {
          const slot = buildingSlot(i, kind, slotIndex);
          expect(slot).not.toBeNull();
          if (!slot) continue;
          expect(slot.y).toBeGreaterThan(BOARD_TOP_Y);
          const dx = slot.x - c.x;
          const dz = slot.z - c.z;
          // local +Z (building front) points inward
          const frontX = Math.sin(slot.rotY);
          const frontZ = Math.cos(slot.rotY);
          expect(frontX).toBeCloseTo(inward.x, 10);
          expect(frontZ).toBeCloseTo(inward.z, 10);
          // local +X is tangent to the side
          const tx = Math.cos(slot.rotY);
          const tz = -Math.sin(slot.rotY);
          const alongIn = dx * inward.x + dz * inward.z;
          const alongTan = dx * tx + dz * tz;
          // On the inner half of the tile, toward the coloured band
          expect(alongIn).toBeGreaterThan(0);
          expect(alongIn).toBeCloseTo(CELL * BUILDING_BAND_OFFSET, 10);
          // Whole footprint fits inside the tile
          expect(alongIn + halfDepth[kind]).toBeLessThanOrEqual(CELL / 2);
          expect(Math.abs(alongTan) + halfWidth[kind]).toBeLessThanOrEqual(CELL / 2);
        }
      }
      // Houses and hotel do not share the same spot
      const h0 = buildingSlot(i, 'house', 0)!;
      const hot = buildingSlot(i, 'hotel', 0)!;
      expect(Math.hypot(h0.x - hot.x, h0.z - hot.z)).toBeGreaterThan(0.05);
    }
  });

  it('centres the hotel on the band and spreads houses symmetrically', () => {
    const c = spaceCenter(1);
    const h0 = buildingSlot(1, 'house', 0)!;
    const h3 = buildingSlot(1, 'house', 3)!;
    const mid = { x: (h0.x + h3.x) / 2, z: (h0.z + h3.z) / 2 };
    const hot = buildingSlot(1, 'hotel', 0)!;
    expect(mid.x).toBeCloseTo(hot.x, 10);
    expect(mid.z).toBeCloseTo(hot.z, 10);
    // bottom row → inward is north (-Z)
    expect(hot.z).toBeLessThan(c.z);
  });
});

describe('camera', () => {
  interface TestViewport {
    name: string;
    width: number;
    height: number;
    narrow: boolean;
  }
  const VIEWPORTS: TestViewport[] = [
    { name: '1440x900', width: 1440, height: 900, narrow: false },
    { name: '1280x720', width: 1280, height: 720, narrow: false },
    { name: '1920x1080', width: 1920, height: 1080, narrow: false },
    { name: '390x844', width: 390, height: 844, narrow: true },
  ];
  // Same 8 points as the overview fit (slab footprint incl. brass corner caps, low + raised border top).
  const E = SLAB_HALF + 0.06;
  const boardCorners: Array<[number, number, number]> = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const y of [SLAB_TOP_Y - 0.02, SLAB_TOP_Y + BORDER_H + 0.03]) boardCorners.push([sx * E, y, sz * E]);
    }
  }
  const projectPx = (
    pose: Parameters<typeof projectNdc>[0],
    vp: { width: number; height: number },
    pt: readonly [number, number, number],
  ): [number, number] => {
    const q = projectNdc(pose, vp.width / vp.height, pt);
    return [(q.x * 0.5 + 0.5) * vp.width, (1 - (q.y * 0.5 + 0.5)) * vp.height];
  };
  const bboxPx = (
    pose: Parameters<typeof projectNdc>[0],
    vp: { width: number; height: number },
    pts: ReadonlyArray<readonly [number, number, number]>,
  ): { minX: number; maxX: number; minY: number; maxY: number } => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of pts) {
      const [x, y] = projectPx(pose, vp, pt);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, maxX, minY, maxY };
  };
  // Confini HUD della preview (luxe-hud/hud-luxe.css): top bar fino a ~54px desktop (~98px con striscia mobile),
  // dock compatta su una riga con bordo superiore a H - 88 desktop, H - 140 mobile.
  const chipsBottom = (vp: TestViewport): number => (vp.narrow ? 98 : 54);
  const dockCardTop = (vp: TestViewport): number => vp.height - (vp.narrow ? 140 : 88);

  it('uses a frontal, tilted overview (names on the near side read straight)', () => {
    expect(CAMERA_DEFAULT.fitted).toBe(true);
    expect(CAMERA_DEFAULT.az).toBeCloseTo(OVERVIEW_AZ, 9);
    expect(CAMERA_DEFAULT.el).toBeCloseTo(OVERVIEW_EL, 9);
    const azDeg = (CAMERA_DEFAULT.az * 180) / Math.PI;
    const elDeg = (CAMERA_DEFAULT.el * 180) / Math.PI;
    expect(Math.abs(azDeg)).toBeLessThan(1);
    expect(elDeg).toBeGreaterThan(50);
    expect(elDeg).toBeLessThan(60);
    const [x, y, z] = cameraPositionForPose(CAMERA_DEFAULT, 16 / 9);
    expect(x).toBeCloseTo(0, 6); // centred
    expect(z).toBeGreaterThan(0); // south
    expect(y).toBeGreaterThan(16);
    // Fitted poses are used as-is by the rig (no extra aspect multiplication).
    expect(CAMERA_DEFAULT).toEqual(overviewPoseFor({ width: 1440, height: 900 }));
    expect(CAMERA_CELEBRATE.fitted).toBe(true);
    expect(CAMERA_CELEBRATE.dist).toBeGreaterThan(20);
  });

  it('fits the entire raised board inside the HUD safe area on desktop and mobile', () => {
    for (const vp of VIEWPORTS) {
      const pose = overviewPoseFor(vp);
      const insets = overviewSafeInsets(vp.width, vp.height);
      const safeW = vp.width - insets.left - insets.right;
      const safeH = vp.height - insets.top - insets.bottom;
      const bb = bboxPx(pose, vp, boardCorners);
      // 1) inside the safe rect (sub-pixel tolerance for rounding)
      expect(bb.minX, `${vp.name} left`).toBeGreaterThanOrEqual(insets.left - 0.75);
      expect(bb.maxX, `${vp.name} right`).toBeLessThanOrEqual(vp.width - insets.right + 0.75);
      expect(bb.minY, `${vp.name} top`).toBeGreaterThanOrEqual(insets.top - 0.75);
      expect(bb.maxY, `${vp.name} bottom`).toBeLessThanOrEqual(vp.height - insets.bottom + 0.75);
      // 2) centered in the usable area between top HUD and bottom dock
      expect((bb.minX + bb.maxX) / 2).toBeCloseTo(vp.width / 2, 0);
      expect((bb.minY + bb.maxY) / 2).toBeCloseTo(insets.top + safeH / 2, 0);
      // 3) fills the limiting dimension of the safe area
      const fill = Math.max((bb.maxX - bb.minX) / safeW, (bb.maxY - bb.minY) / safeH);
      expect(fill, `${vp.name} fill`).toBeGreaterThan(0.97);
      // 4) clear of the actual HUD pieces (player chips above, action dock card below)
      expect(bb.minY, `${vp.name} below chips`).toBeGreaterThan(chipsBottom(vp) + 8);
      expect(bb.maxY, `${vp.name} above dock`).toBeLessThan(dockCardTop(vp) - 6);
      // 5) inside the screen
      expect(bb.minY).toBeGreaterThan(0);
      expect(bb.maxY).toBeLessThan(vp.height);
    }
  });

  it('regression: re-aiming the camera at a fixed legacy orbit target pushes the board behind the action dock', () => {
    // CameraRig must never reset controls.target to a constant (e.g. the old [0, 0.35, 0]): doing so
    // after attachCamera() re-aims the camera while its position stays put, shifting the board down.
    const vp = { width: 1440, height: 900 };
    const pose = overviewPoseFor(vp);
    const cam = cameraPositionForPose(pose, vp.width / vp.height);
    const legacyTarget: [number, number, number] = [0, 0.35, 0];
    const f = [legacyTarget[0] - cam[0], legacyTarget[1] - cam[1], legacyTarget[2] - cam[2]];
    const fl = Math.hypot(f[0], f[1], f[2]);
    const fw = [f[0] / fl, f[1] / fl, f[2] / fl];
    const r0 = [fw[1] * 0 - fw[2] * 1, fw[2] * 0 - fw[0] * 0, fw[0] * 1 - fw[1] * 0];
    const rl = Math.hypot(r0[0], r0[1], r0[2]);
    const right = [r0[0] / rl, r0[1] / rl, r0[2] / rl];
    const up = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
    const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);
    const aspect = vp.width / vp.height;
    const project = (p: readonly [number, number, number]): [number, number] => {
      const v = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
      const depth = v[0] * fw[0] + v[1] * fw[1] + v[2] * fw[2];
      const x = (v[0] * right[0] + v[1] * right[1] + v[2] * right[2]) / (depth * tanHalf * aspect);
      const y = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / (depth * tanHalf);
      return [(x * 0.5 + 0.5) * vp.width, (1 - (y * 0.5 + 0.5)) * vp.height];
    };
    const maxY = Math.max(...boardCorners.map((p) => project(p)[1]));
    // Con il target legacy il bordo inferiore del tabellone scenderebbe sotto il bordo superiore della dock.
    expect(maxY).toBeGreaterThan(dockCardTop(VIEWPORTS[0]!));
    // The fitted pose looks at a point clearly different from the legacy target.
    expect(Math.hypot(pose.target[0], pose.target[1] - 0.35, pose.target[2])).toBeGreaterThan(0.8);
    // And with the fitted pose itself, the camera forward axis passes exactly through pose.target.
    expect(pose.fitted).toBe(true);
  });

  it('keeps the VIA corner and its tokens visible (and above the action dock) at game start', () => {
    for (const vp of VIEWPORTS) {
      const pose = overviewPoseFor(vp);
      const insets = overviewSafeInsets(vp.width, vp.height);
      // Space 0 tokens for all 8 seats (plus the top of the piece), which is the SE / bottom-right corner.
      const viaTokens: Array<[number, number, number]> = [];
      for (let seat = 0; seat < 8; seat++) {
        const spot = tokenSpot(0, seat, false);
        viaTokens.push([spot.x, spot.y + 0.45, spot.z], [spot.x, spot.y, spot.z]);
      }
      const bb = bboxPx(pose, vp, viaTokens);
      expect(bb.minX, `${vp.name} VIA tokens left`).toBeGreaterThan(insets.left);
      expect(bb.maxX, `${vp.name} VIA tokens right`).toBeLessThan(vp.width - insets.right);
      expect(bb.minY, `${vp.name} VIA tokens top`).toBeGreaterThan(chipsBottom(vp) + 8);
      expect(bb.maxY, `${vp.name} VIA tokens bottom`).toBeLessThanOrEqual(dockCardTop(vp) - 6);
      // Also the SE slab corner (GO tile border) is well inside the safe area.
      const seCorner = bboxPx(pose, vp, boardCorners.filter((p) => p[0] > 0 && p[2] > 0));
      expect(seCorner.maxY).toBeLessThanOrEqual(vp.height - insets.bottom + 0.75);
      expect(seCorner.maxY).toBeLessThan(dockCardTop(vp) - 6);
    }
  });

  it('dynamic mode: follows the action keeping it in the safe area, full board without a target', () => {
    const focusPoints: Array<{ x: number; z: number } | null> = [
      null,
      { x: 0, z: 0.4 },
      { x: 6.36, z: 6.36 },
      { x: -6.36, z: 6.36 },
      { x: 6.36, z: -6.36 },
      { x: -6.36, z: -6.36 },
      { x: DICE_SPOTS[0].x, z: DICE_SPOTS[0].z },
      { x: CHANCE_DECK_POS.x, z: CHANCE_DECK_POS.z },
      { x: COMMUNITY_DECK_POS.x, z: COMMUNITY_DECK_POS.z },
    ];
    for (const vp of VIEWPORTS) {
      const base = overviewPoseFor(vp);
      const insets = overviewSafeInsets(vp.width, vp.height);
      for (const pt of focusPoints) {
        const pose = dynamicPoseFor(vp, pt);
        expect(pose.fitted).toBe(true);
        // Small emphasis only.
        expect(Math.abs(pose.az - OVERVIEW_AZ)).toBeLessThanOrEqual(DYNAMIC_AZ_RANGE + 1e-9);
        expect(Math.abs(pose.el - overviewElFor(vp))).toBeLessThanOrEqual(DYNAMIC_EL_RANGE + 1e-9);
        if (!pt) {
          // Senza bersaglio è la panoramica: tabellone intero nell'area sicura.
          expect(pose).toEqual(base);
        } else {
          // Il punto dell'azione resta visibile, libero da barra superiore e comandi.
          const focus = bboxPx(pose, vp, [[pt.x, BOARD_TOP_Y, pt.z]]);
          expect(focus.minX, `${vp.name} ${JSON.stringify(pt)} left`).toBeGreaterThan(insets.left);
          expect(focus.maxX, `${vp.name} ${JSON.stringify(pt)} right`).toBeLessThan(vp.width - insets.right);
          expect(focus.minY, `${vp.name} ${JSON.stringify(pt)} top`).toBeGreaterThan(insets.top);
          expect(focus.maxY, `${vp.name} ${JSON.stringify(pt)} bottom`).toBeLessThan(vp.height - insets.bottom);
          expect(pose.dist, `${vp.name} never close-up`).toBeGreaterThan(base.dist * 0.5);
          expect(pose.dist).toBeLessThan(base.dist * 0.8);
        }
        // All corners are in front of the camera.
        for (const corner of boardCorners) {
          expect(projectNdc(pose, vp.width / vp.height, corner).depth).toBeGreaterThan(0);
        }
      }
    }
    // Emphasis is actually applied (not the standard pose) and symmetric around the overview.
    const east = dynamicEmphasisAngles({ x: SLAB_HALF, z: 0.4 });
    const west = dynamicEmphasisAngles({ x: -SLAB_HALF, z: 0.4 });
    expect(east.az - OVERVIEW_AZ).toBeCloseTo(DYNAMIC_AZ_RANGE, 9);
    expect(west.az - OVERVIEW_AZ).toBeCloseTo(-DYNAMIC_AZ_RANGE, 9);
    expect(east.el).toBeCloseTo(OVERVIEW_EL, 9);
    const north = dynamicEmphasisAngles({ x: 0, z: 0.4 - SLAB_HALF });
    expect(north.el - OVERVIEW_EL).toBeCloseTo(DYNAMIC_EL_RANGE, 9);
    // Focus points outside the board are clamped to the same bounded emphasis.
    const far = dynamicEmphasisAngles({ x: 999, z: 999 });
    expect(far.az - OVERVIEW_AZ).toBeCloseTo(DYNAMIC_AZ_RANGE, 9);
    expect(far.el - OVERVIEW_EL).toBeCloseTo(-DYNAMIC_EL_RANGE, 9);
    // focusCenter (null) = standard overview angles.
    expect(dynamicEmphasisAngles(null)).toEqual({ az: OVERVIEW_AZ, el: OVERVIEW_EL });
  });

  it('pulls back further on portrait/mobile and on short viewports', () => {
    const d1440 = overviewPoseFor({ width: 1440, height: 900 }).dist;
    const d1280 = overviewPoseFor({ width: 1280, height: 720 }).dist;
    const d1920 = overviewPoseFor({ width: 1920, height: 1080 }).dist;
    const dMobile = overviewPoseFor({ width: 390, height: 844 }).dist;
    expect(dMobile).toBeGreaterThan(d1440 * 1.4);
    expect(d1280).toBeGreaterThan(d1440); // HUD eats a bigger share of a 720px-tall screen
    expect(d1440).toBeGreaterThan(d1920);
    // Degenerate viewport falls back to a sane finite pose.
    const fallback = overviewPoseFor({ width: 0, height: 0 });
    expect(Number.isFinite(fallback.dist)).toBe(true);
    expect(fallback.dist).toBeCloseTo(d1440, 6);
    expect(fallback.target.every((v) => Number.isFinite(v))).toBe(true);
    // Safe insets never collapse the usable band even on very short viewports.
    const tiny = overviewSafeInsets(800, 380);
    expect(380 - tiny.top - tiny.bottom).toBeGreaterThanOrEqual(100);
  });

  it('fits focus poses on portrait screens via cameraFit, while fitted poses ignore it', () => {
    expect(cameraFit(16 / 9)).toBe(1);
    expect(cameraFit(4 / 3)).toBeCloseTo(1.125, 6);
    expect(cameraFit(0.5625)).toBeCloseTo(2.05, 6);
    // Fitted overview: distance does not depend on the aspect passed to cameraDistanceForPose.
    expect(cameraDistanceForPose(CAMERA_DEFAULT, 0.5625)).toBe(CAMERA_DEFAULT.dist);
    const [x, y, z] = cameraPositionForPose(CAMERA_DEFAULT, 0.5625);
    expect(Math.hypot(x - CAMERA_DEFAULT.target[0], y - CAMERA_DEFAULT.target[1], z - CAMERA_DEFAULT.target[2])).toBeCloseTo(
      CAMERA_DEFAULT.dist,
      6,
    );
    // Non-fitted focus pose: still aspect-fitted.
    const sp = cameraPoseForSpace(5);
    expect(cameraDistanceForPose(sp, 16 / 9)).toBeCloseTo(sp.dist, 6);
    expect(cameraDistanceForPose(sp, 0.5)).toBeCloseTo(sp.maxDist!, 6);
  });

  it('caps close-up distances after aspect fitting', () => {
    const pose = cameraPoseForSpace(5);
    expect(pose.maxDist).toBeDefined();
    const [x, y, z] = cameraPositionForPose(pose, 0.5);
    const dist = Math.hypot(x - pose.target[0], y - pose.target[1], z - pose.target[2]);
    expect(dist).toBeLessThanOrEqual(pose.maxDist! + 1e-9);
  });

  it('focus poses target the requested tile / token / deck', () => {
    const c = spaceCenter(24);
    const sp = cameraPoseForSpace(24);
    expect(sp.target[0]).toBeCloseTo(c.x, 12);
    expect(sp.target[2]).toBeCloseTo(c.z, 12);

    const pl = cameraPoseForPlayer(1.5, 0.4, -2.5);
    expect(pl.target[0]).toBe(1.5);
    expect(pl.target[2]).toBe(-2.5);
    expect(pl.dist).toBeLessThan(8.5);

    const dChance = cameraPoseForDeck('chance');
    expect(dChance.target[0]).toBeCloseTo(deckSpot('chance').x, 12);
    expect(dChance.target[2]).toBeCloseTo(deckSpot('chance').z, 12);
    const dComm = cameraPoseForDeck('community');
    expect(dComm.az).toBeLessThan(0);

    const dice = cameraPoseForDice(8.8, 0.4, 2.0);
    expect(dice.dist).toBeLessThan(6.5);

    // sanity: deck spots are inside the board's inner 9x9 area
    expect(Math.abs(CHANCE_DECK_POS.x)).toBeLessThan(4.5 * CELL);
    expect(Math.abs(COMMUNITY_DECK_POS.x)).toBeLessThan(4.5 * CELL);
    expect(CHANCE_DECK_POS.x).toBeGreaterThan(0);
    expect(COMMUNITY_DECK_POS.x).toBeLessThan(0);
    expect(spaceCenter(12).x).toBeLessThan(0);
  });
});

describe('reading slot (card / deed)', () => {
  const SLOT_VIEWPORTS = [
    { name: '1440x900', width: 1440, height: 900, narrow: false },
    { name: '1280x720', width: 1280, height: 720, narrow: false },
    { name: '1920x1080', width: 1920, height: 1080, narrow: false },
    { name: '390x844', width: 390, height: 844, narrow: true },
  ];
  const chipsBottom = (vp: { narrow: boolean }): number => (vp.narrow ? 112 : 116);
  const dockCardTop = (vp: { width: number; height: number; narrow: boolean }): number =>
    vp.height - (vp.narrow ? 175 : 205);

  it('desktop: ~65–70% of viewport height, centred in the safe band', () => {
    for (const vp of SLOT_VIEWPORTS.filter((v) => !v.narrow)) {
      const slot = readingSlotFor(vp);
      const frac = slot.heightFrac;
      if (vp.width === 1920) {
        expect(frac, vp.name).toBeGreaterThanOrEqual(0.65);
        expect(frac, vp.name).toBeLessThanOrEqual(0.7);
      } else {
        // 1440×900: 67% target clamped by the HUD safe band (≈63%); 1280×720 is short so the
        // safe band caps it further. Always a large, readable card.
        expect(frac, vp.name).toBeGreaterThanOrEqual(0.5);
        expect(frac, vp.name).toBeLessThanOrEqual(0.7);
      }
      expect(slot.centerXPx, vp.name).toBeCloseTo(vp.width / 2, 6);
      expect(slot.widthPx / slot.heightPx, vp.name).toBeCloseTo(READING_CARD_ASPECT, 6);
      const top = slot.centerYPx - slot.heightPx / 2;
      const bottom = slot.centerYPx + slot.heightPx / 2;
      // Never under the top HUD, always above the bottom command dock.
      expect(top, vp.name).toBeGreaterThan(chipsBottom(vp));
      expect(bottom, vp.name).toBeLessThanOrEqual(dockCardTop(vp));
      expect(top).toBeGreaterThan(0);
      expect(bottom).toBeLessThan(vp.height);
      expect(slot.distance).toBe(READING_CARD_DISTANCE);
      expect(READING_CARD_HEIGHT).toBeCloseTo(1.8, 9);
    }
    // The 1440×900 card is as tall as the HUD safe band allows (large reading slot).
    const s1440 = readingSlotFor({ width: 1440, height: 900 });
    expect(s1440.heightPx).toBeGreaterThan(540);
    const s1920 = readingSlotFor({ width: 1920, height: 1080 });
    expect(s1920.heightPx / 1080).toBeCloseTo(0.67, 2);
  });

  it('mobile: ~80% of viewport width, centred above the command dock, never under the top bar', () => {
    const vp = { width: 390, height: 844, narrow: true };
    const slot = readingSlotFor(vp);
    expect(slot.widthFrac).toBeCloseTo(0.8, 2);
    expect(slot.widthPx / slot.heightPx).toBeCloseTo(READING_CARD_ASPECT, 6);
    expect(slot.centerXPx).toBeCloseTo(195, 6);
    const top = slot.centerYPx - slot.heightPx / 2;
    const bottom = slot.centerYPx + slot.heightPx / 2;
    expect(top).toBeGreaterThan(chipsBottom(vp));
    expect(bottom).toBeLessThanOrEqual(dockCardTop(vp));
    // Centred in the band above the dock (which sits below the viewport centre).
    expect(slot.centerYPx).toBeLessThan(dockCardTop(vp));
    expect(slot.centerYPx).toBeGreaterThan(vp.height / 2 - 40);
    expect(slot.centerYPx).toBeLessThan(vp.height / 2 + 20);
    // Short portrait phones clamp the card height to the safe band instead of overflowing.
    const short = readingSlotFor({ width: 390, height: 560 });
    const sTop = short.centerYPx - short.heightPx / 2;
    const sBottom = short.centerYPx + short.heightPx / 2;
    expect(sTop).toBeGreaterThanOrEqual(118 - 1e-6);
    expect(sBottom).toBeLessThanOrEqual(560 - 175 - 4 + 1e-6);
    expect(short.widthPx).toBeLessThanOrEqual(390 * 0.8 + 1e-6);
  });

  it('projects the slot exactly where the pure slot says, for any camera pose (overview and free)', () => {
    const poses = [
      overviewPoseFor({ width: 1440, height: 900 }),
      { target: [2, 1, -1] as const, az: 1.2, el: 0.7, dist: 12, fitted: false },
    ];
    for (const vp of SLOT_VIEWPORTS) {
      const aspect = vp.width / vp.height;
      const slot = readingSlotFor(vp);
      const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);
      for (const rawPose of poses) {
        // projectNdc expects the effective camera distance (fitted poses are already final).
        const pose = { ...rawPose, dist: cameraDistanceForPose(rawPose, aspect) };
        const cosEl = Math.cos(pose.el);
        const dir = [Math.sin(pose.az) * cosEl, Math.sin(pose.el), Math.cos(pose.az) * cosEl] as const;
        const [cx, cy, cz] = [
          pose.target[0] + dir[0] * pose.dist,
          pose.target[1] + dir[1] * pose.dist,
          pose.target[2] + dir[2] * pose.dist,
        ];
        const fwd = [-dir[0], -dir[1], -dir[2]] as const;
        const right = [Math.cos(pose.az), 0, -Math.sin(pose.az)] as const;
        const up = [-Math.sin(pose.az) * Math.sin(pose.el), Math.cos(pose.el), -Math.cos(pose.az) * Math.sin(pose.el)] as const;
        const d = slot.distance;
        const ox = slot.ndcX * d * tanHalf * aspect;
        const oy = slot.ndcY * d * tanHalf;
        const center: [number, number, number] = [
          cx + fwd[0] * d + right[0] * ox + up[0] * oy,
          cy + fwd[1] * d + right[1] * ox + up[1] * oy,
          cz + fwd[2] * d + right[2] * ox + up[2] * oy,
        ];
        const halfW = d * tanHalf * slot.widthFrac * aspect;
        const halfH = d * tanHalf * slot.heightFrac;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const p: [number, number, number] = [
              center[0] + right[0] * halfW * sx + up[0] * halfH * sy,
              center[1] + right[1] * halfW * sx + up[1] * halfH * sy,
              center[2] + right[2] * halfW * sx + up[2] * halfH * sy,
            ];
            const q = projectNdc(pose, aspect, p);
            expect(q.depth).toBeGreaterThan(0);
            const px = (q.x * 0.5 + 0.5) * vp.width;
            const py = (1 - (q.y * 0.5 + 0.5)) * vp.height;
            minX = Math.min(minX, px);
            maxX = Math.max(maxX, px);
            minY = Math.min(minY, py);
            maxY = Math.max(maxY, py);
          }
        }
        expect(minX).toBeCloseTo(slot.centerXPx - slot.widthPx / 2, 3);
        expect(maxX).toBeCloseTo(slot.centerXPx + slot.widthPx / 2, 3);
        expect(minY).toBeCloseTo(slot.centerYPx - slot.heightPx / 2, 3);
        expect(maxY).toBeCloseTo(slot.centerYPx + slot.heightPx / 2, 3);
      }
    }
  });

  it('falls back to a sane finite slot for degenerate viewports', () => {
    const slot = readingSlotFor({ width: 0, height: 0 });
    expect(Number.isFinite(slot.widthPx)).toBe(true);
    expect(slot.widthPx).toBeGreaterThan(0);
    expect(slot.heightPx).toBeGreaterThan(0);
    expect(Number.isFinite(slot.ndcY)).toBe(true);
    expect(slot.centerXPx).toBeCloseTo(720, 6);
  });
});

describe('table props', () => {
  it('rests the dice in the board centre, clear of tiles and decks; bank tray and pot stay off the slab', () => {
    const slabCornerRadius = SLAB_HALF * Math.SQRT2;
    for (const pair of [DICE_SPOTS, JAIL_DICE_SPOTS]) {
      for (const spot of pair) {
        // die half diagonal in plan 0.52: never over the perimeter tiles
        expect(Math.abs(spot.x) + 0.52).toBeLessThan(4.5 * CELL);
        expect(Math.abs(spot.z) + 0.52).toBeLessThan(4.5 * CELL);
        for (const deck of [CHANCE_DECK_POS, COMMUNITY_DECK_POS]) {
          expect(Math.hypot(spot.x - deck.x, spot.z - deck.z)).toBeGreaterThan(1.9);
        }
      }
      expect(Math.hypot(pair[0].x - pair[1].x, pair[0].z - pair[1].z)).toBeGreaterThan(1.04);
    }
    expect(Math.hypot(BANK_POS.x, BANK_POS.z)).toBeLessThan(TABLE_RADIUS);
    expect(Math.abs(BANK_POS.x) > SLAB_HALF).toBe(true);
    expect(Math.hypot(POT_POS.x, POT_POS.z) + 0.76).toBeLessThan(TABLE_RADIUS);
    expect(Math.abs(POT_POS.x) > SLAB_HALF || Math.abs(POT_POS.z) > SLAB_HALF).toBe(true);
    // Bank tray / pot never overlap the board slab footprint
    expect(slabCornerRadius).toBeLessThan(FELT_RADIUS);
    // Both decks are on the board, separated, and in front of the title area
    const dist = Math.hypot(CHANCE_DECK_POS.x - COMMUNITY_DECK_POS.x, CHANCE_DECK_POS.z - COMMUNITY_DECK_POS.z);
    expect(dist).toBeGreaterThan(2);
    expect(deckSpot('chance')).toEqual(CHANCE_DECK_POS);
    expect(deckSpot('community')).toEqual(COMMUNITY_DECK_POS);
  });
});

describe('dice faces', () => {
  it('assigns all values 1..6 with opposite faces summing to 7', () => {
    expect([...DIE_FACES].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    // material order: +X, -X, +Y, -Y, +Z, -Z
    for (let pair = 0; pair < 3; pair++) {
      const a = DIE_FACES[pair * 2]!;
      const b = DIE_FACES[pair * 2 + 1]!;
      expect(a + b).toBe(7);
      const na = FACE_NORMALS[a]!;
      const nb = FACE_NORMALS[b]!;
      expect(na[0] + nb[0]).toBe(0);
      expect(na[1] + nb[1]).toBe(0);
      expect(na[2] + nb[2]).toBe(0);
    }
  });
});

describe('quality levels', () => {
  it('auto-detects low / medium / high from device hints', () => {
    expect(detectQuality({ cores: 8, width: 390, height: 844, dpr: 3, coarsePointer: true })).toBe('low');
    expect(detectQuality({ cores: 2, width: 1280, height: 720, dpr: 1, coarsePointer: false })).toBe('low');
    expect(detectQuality({ cores: 4, width: 1366, height: 768, dpr: 1, coarsePointer: false })).toBe('medium');
    expect(detectQuality({ cores: 8, width: 1920, height: 1080, dpr: 1, coarsePointer: false })).toBe('high');
    expect(detectQuality({ cores: 16, width: 2560, height: 1440, dpr: 2, coarsePointer: false })).toBe('high');
    // tablets: coarse pointer but large screen
    expect(detectQuality({ cores: 8, width: 1024, height: 768, dpr: 2, coarsePointer: true })).toBe('medium');
  });

  it('respects explicit overrides and defines consistent settings', () => {
    const env = { cores: 8, width: 1920, height: 1080, dpr: 1, coarsePointer: false };
    expect(resolveQuality('low', env)).toBe('low');
    expect(resolveQuality('auto', env)).toBe('high');

    expect(QUALITY_SETTINGS.low.boardTexture).toBe('sd');
    expect(QUALITY_SETTINGS.medium.boardTexture).toBe('sd');
    expect(QUALITY_SETTINGS.high.boardTexture).toBe('hd');
    expect(QUALITY_SETTINGS.low.shadows).toBe(false);
    expect(QUALITY_SETTINGS.high.shadows).toBe(true);
    expect(QUALITY_SETTINGS.high.dpr[1]).toBeGreaterThanOrEqual(QUALITY_SETTINGS.medium.dpr[1]);
    expect(QUALITY_SETTINGS.medium.dpr[1]).toBeGreaterThanOrEqual(QUALITY_SETTINGS.low.dpr[1]);
    expect(QUALITY_SETTINGS.high.particles).toBeGreaterThan(QUALITY_SETTINGS.low.particles);
    expect(QUALITY_SETTINGS.high.anisotropy).toBeGreaterThan(QUALITY_SETTINGS.low.anisotropy);
    expect(QUALITY_SETTINGS.low.shadowMapSize).toBeLessThan(QUALITY_SETTINGS.high.shadowMapSize);
  });
});

describe('tavolo e giardino', () => {
  it('plance, buste, banca e piatto poggiano tutti sul piano dagli angoli tondi', () => {
    const polys = [...DESK_SEAT_SLOTS.map((d) => panelFootprint(d)), ...ENVELOPE_SLOTS.map((e) => envelopeFootprint(e))];
    for (const pt of polys.flat()) expect(onTable(pt.x, pt.z, 0.3), JSON.stringify(pt)).toBe(true);
    for (const [c, hx, hz] of [[BANK_POS, 1.3, 0.8], [POT_POS, 0.8, 0.8]] as const) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) expect(onTable(c.x + sx * hx, c.z + sz * hz, 0.3)).toBe(true);
    }
    expect(onTable(0, 11)).toBe(false);
    expect(onTable(14, 10)).toBe(false);
  });

  it('nessun albero copre il tabellone, da qualunque lato lo si guardi', () => {
    const pose = overviewPoseFor({ width: 1440, height: 900 });
    const [x, y, z] = cameraPositionForPose(pose, 1.6);
    for (const t of TREES) expect(blocksView(t, { x, y, z }), t.id).toBe(false);
    for (const t of TREES) {
      // camera bassa appena oltre l'albero
      const k = 1 + (t.r + 2) / Math.hypot(t.x, t.z);
      expect(blocksView(t, { x: t.x * k, y: 12, z: t.z * k }), t.id).toBe(true);
    }
  });

  it('scorrimento: quasi fermo a tabellone intero, fino al bordo da vicino', () => {
    const d = 30;
    expect(panRangeFor(d, d)).toBeLessThan(3.1);
    expect(panRangeFor(d * 1.3, d)).toBe(1);
    expect(panRangeFor(d * 0.45, d)).toBeCloseTo(BOARD_SIZE / 2, 6);
    const { minDist, maxDist } = cameraLimitsFor(d);
    expect(minDist).toBeLessThan(d * 0.36);
    expect(maxDist).toBeGreaterThan(d);
  });
});

describe('telefono in orizzontale', () => {
  it('il tabellone sta tra le due colonne HUD e usa quasi tutta l’altezza', () => {
    for (const vp of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 932, height: 430 }]) {
      const ins = overviewSafeInsets(vp.width, vp.height);
      const pose = overviewPoseFor(vp);
      const e = SLAB_HALF + 0.06;
      const pts = [-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => projectNdc(pose, vp.width / vp.height, [sx * e, SLAB_TOP_Y + BORDER_H + 0.03, sz * e])),
      );
      const xs = pts.map((q) => (q.x * 0.5 + 0.5) * vp.width);
      const ys = pts.map((q) => (0.5 - q.y * 0.5) * vp.height);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(ins.left - 1);
      expect(Math.max(...xs)).toBeLessThanOrEqual(vp.width - ins.right + 1);
      expect(Math.max(...ys) - Math.min(...ys), `${vp.width}`).toBeGreaterThan(vp.height * 0.68);
      const slot = readingSlotFor(vp);
      expect(slot.heightPx).toBeGreaterThan(vp.height * 0.85);
      expect(slot.centerXPx + slot.widthPx / 2).toBeLessThan(vp.width - ins.right);
    }
  });

  it('una finestra desktop bassa non prende il layout da telefono', () => {
    const ins = overviewSafeInsets(1440, 520);
    expect(ins.left).toBe(ins.right);
  });
});
