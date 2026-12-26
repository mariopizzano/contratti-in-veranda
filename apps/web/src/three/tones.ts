/** Colori dell'ambiente attorno al tabellone (tabellone, carte e pedine non cambiano). */
export interface SceneTones {
  /** Foschia all'orizzonte e sfondo prima che la scena sia pronta. */
  background: string;
  skyTop: string;
  skyHorizon: string;
  cloud: string | null;
  /** Tinte che moltiplicano i colori dipinti di giardino e veranda. */
  garden: string;
  porch: string;
  deck: string;
  window: string;
  bulb: string;
  bulbGlow: number;
  /** Moltiplicatore della texture legno del tavolo. */
  wood: string;
  woodPlain: string;
  frame: string;
  /** Filetto in ottone della cornice. */
  inlay: string;
  edge: string;
  ambient: number;
  key: number;
  keyColor: string;
  environment: number;
}

/** Pomeriggio di sole. */
const LIGHT: SceneTones = {
  background: '#cfe3df',
  skyTop: '#6fb0dc',
  skyHorizon: '#e8f0e4',
  cloud: '#ffffff',
  garden: '#ffffff',
  porch: '#ffffff',
  deck: '#ffffff',
  window: '#9fb9c9',
  bulb: '#ffb65c',
  bulbGlow: 0,
  wood: '#ffffff',
  woodPlain: '#a9633d',
  frame: '#2a3945',
  inlay: '#d9ac5a',
  edge: '#ffffff',
  ambient: 0.75,
  key: 1.65,
  keyColor: '#fff3df',
  environment: 0.95,
};

/** Sera, con le lucine accese. */
const DARK: SceneTones = {
  background: '#1d2740',
  skyTop: '#0f1730',
  skyHorizon: '#3a4468',
  cloud: null,
  garden: '#6d7fae',
  porch: '#a58a7c',
  deck: '#8c7266',
  window: '#ffcf7d',
  bulb: '#ffd48a',
  bulbGlow: 0.6,
  wood: '#b39a88',
  woodPlain: '#5a3a28',
  frame: '#3a4a57',
  inlay: '#c89a4a',
  edge: '#64737f',
  ambient: 0.55,
  key: 1.4,
  keyColor: '#ffe3bd',
  environment: 0.7,
};

export function sceneTones(dark: boolean): SceneTones {
  return dark ? DARK : LIGHT;
}
