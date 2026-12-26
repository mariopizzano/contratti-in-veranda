import { randomInt } from 'node:crypto';

/** Alfabeto dei codici stanza: niente caratteri ambigui (0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 20;
export const NAME_ERROR_MESSAGE = 'Il nome deve avere tra 2 e 20 caratteri.';

export function normalizeRoomCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

function randomFromAlphabet(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return out;
}

/** Genera un codice stanza univoco (6 caratteri) usando `isTaken` come controllo. */
export function generateRoomCode(isTaken: (code: string) => boolean): string {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const code = randomFromAlphabet(ROOM_CODE_LENGTH);
    if (!isTaken(code)) return code;
  }
  throw new Error('Impossibile generare un codice stanza univoco');
}

/** Nome ospite di default: "Giocatore XXXX". */
export function defaultGuestName(): string {
  return `Giocatore ${randomFromAlphabet(4)}`;
}

/**
 * Sanitizza un nome: normalizza Unicode, rimuove caratteri di controllo,
 * zero-width, controlli bidi e parentesi angolari, compatta gli spazi.
 * Non tronca: la validazione di lunghezza è separata.
 */
export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFC');
  // Caratteri di controllo C0/C1, soft hyphen, zero-width, separatori di riga/paragrafo, bidi, invisibili.
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ');
  s = s.replace(/[<>]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/** Valida e sanitizza un nome (2..20 caratteri). Restituisce null se non valido. */
export function validateDisplayName(raw: unknown): string | null {
  const cleaned = sanitizeName(raw);
  const length = Array.from(cleaned).length;
  if (length < NAME_MIN_LENGTH || length > NAME_MAX_LENGTH) return null;
  return cleaned;
}

/** Confronto nomi case-insensitive. */
export function namesEqual(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
