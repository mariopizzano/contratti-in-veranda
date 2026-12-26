import type { Theme, ThemeId } from '@monopoly/protocol';
import { classicTheme } from './classic';
import { ccTheme } from './cc';

export { classicTheme } from './classic';
export { ccTheme } from './cc';

export const THEMES: Record<ThemeId, Theme> = {
  classic: classicTheme,
  cc: ccTheme,
};

export function getTheme(id: ThemeId): Theme {
  return THEMES[id];
}
