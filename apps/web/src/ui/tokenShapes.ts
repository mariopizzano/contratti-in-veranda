import type { TokenId } from '@monopoly/protocol';

/** Tratto o ellisse in un riquadro 24×24: la stessa forma serve all'SVG dell'HUD e ai canvas del tavolo. */
export type TokenShape = { d: string } | { cx: number; cy: number; rx: number; ry: number; filled?: boolean };

export const TOKEN_SHAPES: Record<TokenId, readonly TokenShape[]> = {
  tophat: [
    { d: 'M8.3 13.9 7.3 4.9c-.05-.5.3-.9.8-.9h7.8c.5 0 .85.4.8.9l-1 9' },
    { d: 'M8.05 10.6h7.9' },
    { cx: 12, cy: 14.2, rx: 8.2, ry: 2.3 },
  ],
  car: [
    { d: 'M3.2 16v-3.2c0-.6.4-1 1-1.1l2-.4 2.1-3.5c.3-.5.8-.8 1.4-.8h4.5c.6 0 1.2.3 1.5.8l2.1 3.5 2 .4c.6.1 1 .5 1 1.1V16h-2M9.4 16h5.2M3.2 16h1.8' },
    { d: 'M8.6 11.3h6.8' },
    { cx: 7.3, cy: 16.2, rx: 2.2, ry: 2.2 },
    { cx: 16.7, cy: 16.2, rx: 2.2, ry: 2.2 },
  ],
  dog: [
    { d: 'M7.6 7.6C5.7 7.2 4.5 8.8 4.8 10.9c.2 1.4 1.2 2.3 2.6 2' },
    { d: 'M16.4 7.6c1.9-.4 3.1 1.2 2.8 3.3-.2 1.4-1.2 2.3-2.6 2' },
    { d: 'M7.6 10.2C7.6 7.8 9.4 6 12 6s4.4 1.8 4.4 4.2v2.6c0 2.7-2 4.9-4.4 4.9s-4.4-2.2-4.4-4.9z' },
    { cx: 10.1, cy: 11, rx: 0.9, ry: 0.9, filled: true },
    { cx: 13.9, cy: 11, rx: 0.9, ry: 0.9, filled: true },
    { cx: 12, cy: 14, rx: 1.5, ry: 1.1, filled: true },
    { d: 'M12 15.1v1.1' },
  ],
  ship: [
    { d: 'M4 15.6h16l-2.3 3.6H6.3z' },
    { d: 'M12 4v11.6' },
    { d: 'M12.9 5.6 18 13.6h-5.1z' },
    { d: 'M11.1 8.3 7.3 13.6h3.8z' },
  ],
  boot: [
    { d: 'M8.2 4h4.6v8.2l6.1 2.4c.7.3 1.1.8 1.1 1.5V19H6.8c-.5 0-.9-.4-.9-.9v-4.9c0-.6.4-.9.9-.9h1.4z' },
    { d: 'M6 17.2h14' },
  ],
  thimble: [
    { d: 'M7 15.2v-4.1C7 8.1 9.2 6 12 6s5 2.1 5 5.1v4.1' },
    { d: 'M6 15.2h12v2.6H6z' },
    { cx: 10, cy: 9.6, rx: 0.85, ry: 0.85, filled: true },
    { cx: 14, cy: 9.6, rx: 0.85, ry: 0.85, filled: true },
    { cx: 12, cy: 11.9, rx: 0.85, ry: 0.85, filled: true },
    { cx: 9.8, cy: 13.2, rx: 0.85, ry: 0.85, filled: true },
    { cx: 14.2, cy: 13.2, rx: 0.85, ry: 0.85, filled: true },
  ],
  iron: [
    { d: 'M4 16.6 5.4 11.7C6.1 9.3 8.2 7.8 10.6 7.8h5.2c2.5 0 4.5 1.8 4.8 4.2l.4 4.6z' },
    { d: 'M8.7 7.8V6.5c0-.8.6-1.4 1.4-1.4h5.5c.8 0 1.4.6 1.4 1.4v2.2' },
    { d: 'M4 16.6h17' },
    { cx: 16.8, cy: 12.7, rx: 0.8, ry: 0.8, filled: true },
    { cx: 13.6, cy: 12.7, rx: 0.8, ry: 0.8, filled: true },
  ],
  wheelbarrow: [
    { d: 'M4.4 8.4h12.8l-1.7 4.8H6.9z' },
    { d: 'M4.4 8.4 2.8 9.8' },
    { d: 'M6.9 13.2 6.3 17.6' },
    { d: 'M15.4 13.2 17.6 16.8' },
    { cx: 18.2, cy: 17.2, rx: 2.3, ry: 2.3 },
  ],
};
