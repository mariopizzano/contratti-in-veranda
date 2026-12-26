/**
 * Audio sintetico (agente A8).
 *
 * Tutti gli effetti sono generati al volo con WebAudio (oscillatori + rumore
 * filtrato + envelope): nessun file audio esterno. Il contesto viene creato
 * solo su richiesta (dopo un gesto utente) e il modulo è sicuro in ambienti
 * senza `window`/`AudioContext` (SSR, test in Node).
 */

export type SfxName =
  | 'dice'
  | 'shake'
  | 'step'
  | 'cash'
  | 'card'
  | 'build'
  | 'sell'
  | 'jail'
  | 'win'
  | 'bankrupt'
  | 'click';

export interface AudioPlayOptions {
  /** Moltiplicatore di volume (default 1). */
  volume?: number;
  /** Panoramica stereo: -1 (sinistra) .. 1 (destra). */
  pan?: number;
}

interface AudioBundle {
  ctx: AudioContext;
  master: GainNode;
  noise: AudioBuffer;
}

const MASTER_GAIN = 0.5;

let bundle: AudioBundle | null = null;
let muted = false;
let unavailable = false;

/* -------------------------------------------------------------------------- */
/*                             Contesto e utility                             */
/* -------------------------------------------------------------------------- */

function getBundle(): AudioBundle | null {
  if (bundle) return bundle;
  if (unavailable) return null;
  if (typeof window === 'undefined') return null;

  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (typeof Ctor !== 'function') {
    unavailable = true;
    return null;
  }

  try {
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = MASTER_GAIN;

    if (typeof ctx.createDynamicsCompressor === 'function') {
      // Ammorbidisce i picchi quando più suoni si sovrappongono.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      master.connect(comp);
      comp.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }

    const length = Math.max(1, Math.floor(ctx.sampleRate * 1));
    const noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    bundle = { ctx, master, noise };
    return bundle;
  } catch {
    unavailable = true;
    return null;
  }
}

function makeOutput(b: AudioBundle, pan: number | undefined): AudioNode {
  if (pan === undefined || !Number.isFinite(pan) || typeof b.ctx.createStereoPanner !== 'function') {
    return b.master;
  }
  const panner = b.ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, pan));
  panner.connect(b.master);
  return panner;
}

interface ToneSpec {
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  /** Offset in secondi rispetto all'inizio del suono. */
  at?: number;
  duration: number;
  gain: number;
  attack?: number;
}

function tone(b: AudioBundle, dest: AudioNode, t0: number, spec: ToneSpec): void {
  const osc = b.ctx.createOscillator();
  const g = b.ctx.createGain();
  osc.type = spec.type ?? 'sine';

  const start = t0 + Math.max(0, spec.at ?? 0);
  const end = start + Math.max(0.01, spec.duration);
  const attack = Math.min(Math.max(0.002, spec.attack ?? 0.006), Math.max(0.003, spec.duration * 0.5));

  osc.frequency.setValueAtTime(Math.max(20, spec.freq), start);
  if (spec.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, spec.freqEnd), end);
  }

  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, spec.gain), start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(g);
  g.connect(dest);
  osc.start(start);
  osc.stop(end + 0.03);
}

interface NoiseSpec {
  at?: number;
  duration: number;
  gain: number;
  filter?: BiquadFilterType;
  freq?: number;
  freqEnd?: number;
  q?: number;
  attack?: number;
}

function noise(b: AudioBundle, dest: AudioNode, t0: number, spec: NoiseSpec): void {
  const src = b.ctx.createBufferSource();
  src.buffer = b.noise;
  src.loop = true;

  const filter = b.ctx.createBiquadFilter();
  filter.type = spec.filter ?? 'bandpass';
  filter.Q.value = spec.q ?? 1;

  const start = t0 + Math.max(0, spec.at ?? 0);
  const end = start + Math.max(0.01, spec.duration);
  const attack = Math.min(Math.max(0.002, spec.attack ?? 0.004), Math.max(0.003, spec.duration * 0.5));

  filter.frequency.setValueAtTime(Math.max(20, spec.freq ?? 1200), start);
  if (spec.freqEnd !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, spec.freqEnd), end);
  }

  const g = b.ctx.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, spec.gain), start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);

  src.connect(filter);
  filter.connect(g);
  g.connect(dest);
  src.start(start, Math.random() * 0.8);
  src.stop(end + 0.03);
}

/* -------------------------------------------------------------------------- */
/*                              Ricette dei suoni                             */
/* -------------------------------------------------------------------------- */

function render(b: AudioBundle, dest: AudioNode, name: SfxName, vol: number): void {
  const t0 = b.ctx.currentTime + 0.02;
  const v = (g: number) => g * vol;

  switch (name) {
    case 'dice': {
      // Tre contatti di dado sul tavolo: rumore filtrato + corpo risonante.
      noise(b, dest, t0, { at: 0, duration: 0.04, gain: v(0.3), filter: 'bandpass', freq: 2300, q: 1.3 });
      tone(b, dest, t0, { type: 'triangle', freq: 520, freqEnd: 360, at: 0, duration: 0.045, gain: v(0.09) });
      noise(b, dest, t0, { at: 0.065, duration: 0.035, gain: v(0.24), filter: 'bandpass', freq: 2900, q: 1.5 });
      tone(b, dest, t0, { type: 'triangle', freq: 470, freqEnd: 330, at: 0.065, duration: 0.04, gain: v(0.07) });
      noise(b, dest, t0, { at: 0.14, duration: 0.05, gain: v(0.26), filter: 'bandpass', freq: 1900, q: 1.2 });
      tone(b, dest, t0, { type: 'triangle', freq: 190, freqEnd: 95, at: 0.14, duration: 0.08, gain: v(0.16) });
      break;
    }

    case 'shake': {
      // Dadi che si urtano fra le mani: due colpetti secchi, mai identici.
      const f = 2100 + Math.random() * 1300;
      noise(b, dest, t0, { at: 0, duration: 0.028, gain: v(0.15), filter: 'bandpass', freq: f, q: 1.8 });
      noise(b, dest, t0, { at: 0.075 + Math.random() * 0.03, duration: 0.026, gain: v(0.11), filter: 'bandpass', freq: f * 1.25, q: 1.8 });
      break;
    }

    case 'step': {
      // Passo morbido: tonfo basso e brevissimo fruscio.
      tone(b, dest, t0, { type: 'triangle', freq: 175, freqEnd: 105, at: 0, duration: 0.08, gain: v(0.17) });
      noise(b, dest, t0, { at: 0, duration: 0.035, gain: v(0.06), filter: 'lowpass', freq: 900, q: 0.7 });
      break;
    }

    case 'cash': {
      // Tintinnio di monete/banconote: arpeggio acuto e breve shimmer.
      tone(b, dest, t0, { type: 'triangle', freq: 1568, at: 0, duration: 0.09, gain: v(0.13) });
      tone(b, dest, t0, { type: 'sine', freq: 2093, at: 0.055, duration: 0.11, gain: v(0.13) });
      tone(b, dest, t0, { type: 'sine', freq: 2637, at: 0.11, duration: 0.17, gain: v(0.1) });
      noise(b, dest, t0, { at: 0.02, duration: 0.14, gain: v(0.04), filter: 'highpass', freq: 5200, q: 0.7 });
      break;
    }

    case 'card': {
      // Fruscio della carta che scivola.
      noise(b, dest, t0, { at: 0, duration: 0.17, gain: v(0.2), filter: 'bandpass', freq: 700, freqEnd: 2800, q: 1.1, attack: 0.025 });
      tone(b, dest, t0, { type: 'sine', freq: 880, freqEnd: 1320, at: 0.01, duration: 0.07, gain: v(0.035) });
      break;
    }

    case 'build': {
      // Doppio colpo di martello sul legno.
      noise(b, dest, t0, { at: 0, duration: 0.045, gain: v(0.26), filter: 'bandpass', freq: 430, q: 2 });
      tone(b, dest, t0, { type: 'triangle', freq: 155, freqEnd: 78, at: 0, duration: 0.11, gain: v(0.26) });
      noise(b, dest, t0, { at: 0.09, duration: 0.04, gain: v(0.2), filter: 'bandpass', freq: 370, q: 2 });
      tone(b, dest, t0, { type: 'triangle', freq: 132, freqEnd: 70, at: 0.09, duration: 0.1, gain: v(0.2) });
      break;
    }

    case 'sell': {
      // Vendita: colpo più leggero e nota discendente.
      noise(b, dest, t0, { at: 0, duration: 0.04, gain: v(0.16), filter: 'bandpass', freq: 540, q: 1.6 });
      tone(b, dest, t0, { type: 'triangle', freq: 270, freqEnd: 140, at: 0, duration: 0.13, gain: v(0.17) });
      tone(b, dest, t0, { type: 'sine', freq: 880, freqEnd: 660, at: 0.04, duration: 0.07, gain: v(0.05) });
      break;
    }

    case 'jail': {
      // Cellula che si chiude: tonfo, clang metallico e due note basse.
      tone(b, dest, t0, { type: 'sine', freq: 95, freqEnd: 55, at: 0, duration: 0.17, gain: v(0.24) });
      tone(b, dest, t0, { type: 'triangle', freq: 196, freqEnd: 130, at: 0.03, duration: 0.3, gain: v(0.2) });
      tone(b, dest, t0, { type: 'sawtooth', freq: 98, freqEnd: 72, at: 0.03, duration: 0.32, gain: v(0.055) });
      noise(b, dest, t0, { at: 0.01, duration: 0.2, gain: v(0.08), filter: 'bandpass', freq: 1800, q: 5 });
      break;
    }

    case 'win': {
      // Fanfara breve: arpeggio maggiore + accordo finale.
      const notes: Array<[number, number, number]> = [
        [523.25, 0, 0.16],
        [659.25, 0.11, 0.16],
        [783.99, 0.22, 0.16],
        [1046.5, 0.34, 0.48],
      ];
      for (const [freq, at, duration] of notes) {
        tone(b, dest, t0, { type: 'triangle', freq, at, duration, gain: v(0.15) });
        tone(b, dest, t0, { type: 'sine', freq: freq * 2, at, duration: duration * 0.8, gain: v(0.04) });
      }
      tone(b, dest, t0, { type: 'triangle', freq: 523.25, at: 0.34, duration: 0.5, gain: v(0.07) });
      tone(b, dest, t0, { type: 'triangle', freq: 659.25, at: 0.34, duration: 0.5, gain: v(0.07) });
      tone(b, dest, t0, { type: 'triangle', freq: 783.99, at: 0.34, duration: 0.5, gain: v(0.07) });
      noise(b, dest, t0, { at: 0.34, duration: 0.35, gain: v(0.035), filter: 'highpass', freq: 6000, q: 0.6, attack: 0.08 });
      break;
    }

    case 'bankrupt': {
      // Discesa malinconica in quattro note.
      const notes: Array<[number, number, number, number]> = [
        [392, 0, 0.18, 0.14],
        [329.63, 0.14, 0.18, 0.13],
        [261.63, 0.28, 0.2, 0.13],
        [196, 0.42, 0.46, 0.15],
      ];
      for (const [freq, at, duration, gain] of notes) {
        tone(b, dest, t0, { type: 'triangle', freq, at, duration, gain: v(gain) });
      }
      tone(b, dest, t0, { type: 'sine', freq: 98, at: 0.42, duration: 0.48, gain: v(0.1) });
      break;
    }

    case 'click': {
      // Click discreto per l'interfaccia e i rilasci di prigione.
      tone(b, dest, t0, { type: 'sine', freq: 880, freqEnd: 700, at: 0, duration: 0.045, gain: v(0.13) });
      noise(b, dest, t0, { at: 0, duration: 0.015, gain: v(0.05), filter: 'bandpass', freq: 2500, q: 1.5 });
      break;
    }

    default:
      break;
  }
}

/* -------------------------------------------------------------------------- */
/*                                  API                                       */
/* -------------------------------------------------------------------------- */

export const audio = {
  /** Riproduce un effetto sintetico. Non fa nulla se mutato o senza WebAudio. */
  play(name: SfxName, opts?: AudioPlayOptions): void {
    if (muted) return;
    const b = getBundle();
    if (!b) return;
    try {
      if (b.ctx.state === 'suspended') {
        void b.ctx.resume().catch(() => undefined);
      }
      const vol = Math.max(0, Math.min(2, opts?.volume ?? 1));
      if (vol <= 0) return;
      const dest = makeOutput(b, opts?.pan);
      render(b, dest, name, vol);
    } catch {
      // L'audio non deve mai compromettere il gioco.
    }
  },

  setMuted(m: boolean): void {
    muted = Boolean(m);
  },

  /** Da chiamare su un gesto utente (click/tap) per sbloccare l'AudioContext. */
  unlock(): void {
    const b = getBundle();
    if (!b) return;
    try {
      if (b.ctx.state === 'suspended') {
        void b.ctx.resume().catch(() => undefined);
      }
    } catch {
      // ignora
    }
  },
};
