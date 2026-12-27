import { z } from 'zod';
import {
  REACTION_KINDS,
  TOKEN_IDS,
  type GameCommand,
  type RoomSettings,
  type TokenId,
} from '@monopoly/protocol';

/* -------------------------------------------------------------------------- */
/*                                  Messaggi                                  */
/* -------------------------------------------------------------------------- */

export const INVALID_TOKEN_MESSAGE = 'Pedina non valida.';
export const TOKEN_UNAVAILABLE_MESSAGE = 'Pedina non disponibile.';

/* -------------------------------------------------------------------------- */
/*                                Impostazioni                                */
/* -------------------------------------------------------------------------- */

const booleanField = z.boolean({ invalid_type_error: 'deve essere un booleano' });
const integerField = z
  .number({ invalid_type_error: 'deve essere un numero' })
  .int('deve essere un intero');

const settingsFields = {
  themeId: z.enum(['classic', 'cc'], { errorMap: () => ({ message: 'tema non valido (classic o cc)' }) }),
  startingCash: integerField
    .min(500, 'minimo 500')
    .max(5000, 'massimo 5000')
    .multipleOf(50, 'deve essere un multiplo di 50'),
  auction: booleanField,
  freeParkingJackpot: booleanField,
  doubleGoSalary: booleanField,
  unlimitedBuildings: booleanField,
  buildWithoutMonopoly: booleanField,
  turnTimerSeconds: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60), z.literal(120)], {
    errorMap: () => ({ message: 'valori ammessi: 0, 15, 30, 60, 120' }),
  }),
  auctionStartBid: integerField.min(1, 'minimo 1'),
  auctionMinIncrement: integerField.min(1, 'minimo 1'),
  timeLimitMinutes: z.union([z.literal(0), z.literal(30), z.literal(45), z.literal(60), z.literal(90)], {
    errorMap: () => ({ message: 'valori ammessi: 0, 30, 45, 60, 90' }),
  }),
  turnLimit: z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)], {
    errorMap: () => ({ message: 'valori ammessi: 0, 10, 20, 30' }),
  }),
  maxPlayers: integerField.min(2, 'minimo 2').max(8, 'massimo 8'),
};

/**
 * Impostazioni complete. `buildWithoutMonopoly` è opzionale in lettura con default false
 * per normalizzare stanze/partite persistite prima dell'introduzione del campo.
 */
export const roomSettingsSchema = z.object({
  ...settingsFields,
  buildWithoutMonopoly: booleanField.default(false),
  timeLimitMinutes: settingsFields.timeLimitMinutes.default(0),
  turnLimit: settingsFields.turnLimit.default(0),
});

/** Patch parziale delle impostazioni (campi sconosciuti scartati). */
export const roomSettingsPatchSchema = z.object(settingsFields).partial();

export type RoomSettingsPatch = z.infer<typeof roomSettingsPatchSchema>;

export function formatZodError(error: z.ZodError, prefix = 'Dati non validi'): string {
  const issue = error.issues[0];
  if (!issue) return `${prefix}.`;
  const path = issue.path
    .filter((segment): segment is string | number => typeof segment === 'string' || typeof segment === 'number')
    .join('.');
  return path ? `${prefix}: ${path} ${issue.message}.` : `${prefix}: ${issue.message}.`;
}

/**
 * Applica una patch alle impostazioni base e valida il risultato completo.
 * Restituisce un messaggio in italiano in caso di errore.
 */
export function mergeRoomSettings(
  base: RoomSettings,
  patch: unknown,
): { ok: true; settings: RoomSettings } | { ok: false; message: string } {
  if (patch !== undefined && (patch === null || typeof patch !== 'object' || Array.isArray(patch))) {
    return { ok: false, message: 'Impostazioni non valide.' };
  }
  const parsedPatch = roomSettingsPatchSchema.safeParse(patch ?? {});
  if (!parsedPatch.success) {
    return { ok: false, message: formatZodError(parsedPatch.error, 'Impostazioni non valide') };
  }
  const mergedInput: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(parsedPatch.data)) {
    if (value !== undefined) mergedInput[key] = value;
  }
  // Normalizza stanze legacy senza il campo (default false) e valida il risultato completo.
  const merged = roomSettingsSchema.safeParse(mergedInput);
  if (!merged.success) {
    return { ok: false, message: formatZodError(merged.error, 'Impostazioni non valide') };
  }
  return { ok: true, settings: merged.data };
}

/* -------------------------------------------------------------------------- */
/*                                   Token                                    */
/* -------------------------------------------------------------------------- */

export function parseTokenId(raw: unknown): TokenId | null {
  if (typeof raw !== 'string') return null;
  return (TOKEN_IDS as readonly string[]).includes(raw) ? (raw as TokenId) : null;
}

/* -------------------------------------------------------------------------- */
/*                            Comandi di gioco                                */
/* -------------------------------------------------------------------------- */

const tradeBundleSchema = z.object({
  cash: integerField.min(0, 'minimo 0'),
  propertyIds: z.array(integerField.min(0, 'minimo 0').max(39, 'massimo 39')),
  jailCards: integerField.min(0, 'minimo 0'),
});

const spaceIndexField = integerField.min(0, 'minimo 0').max(39, 'massimo 39');

function simpleCommand<T extends GameCommand['type']>(type: T) {
  return z.object({ type: z.literal(type) });
}

/** Validazione strutturale di un GameCommand inviato dal client. */
export const gameCommandSchema: z.ZodType<GameCommand> = z.discriminatedUnion('type', [
  simpleCommand('ROLL_DICE'),
  simpleCommand('END_TURN'),
  simpleCommand('BUY_PROPERTY'),
  simpleCommand('DECLINE_PROPERTY'),
  z.object({ type: z.literal('PLACE_BID'), amount: integerField.min(0, 'minimo 0') }),
  simpleCommand('PASS_BID'),
  simpleCommand('RESOLVE_CARD'),
  simpleCommand('PAY_DEBT'),
  simpleCommand('DECLARE_BANKRUPTCY'),
  simpleCommand('PAY_JAIL_FINE'),
  z.object({ type: z.literal('USE_JAIL_CARD'), deck: z.enum(['chance', 'community']).optional() }),
  z.object({ type: z.literal('BUILD_HOUSE'), spaceIndex: spaceIndexField }),
  z.object({ type: z.literal('SELL_HOUSE'), spaceIndex: spaceIndexField }),
  z.object({ type: z.literal('MORTGAGE_PROPERTY'), spaceIndex: spaceIndexField }),
  z.object({ type: z.literal('UNMORTGAGE_PROPERTY'), spaceIndex: spaceIndexField }),
  z.object({
    type: z.literal('PROPOSE_TRADE'),
    toPlayerId: z.string().min(1, 'obbligatorio').max(64, 'troppo lungo'),
    give: tradeBundleSchema,
    receive: tradeBundleSchema,
  }),
  z.object({
    type: z.literal('RESPOND_TRADE'),
    tradeId: z.string().min(1, 'obbligatorio').max(64, 'troppo lungo'),
    accept: z.boolean({ invalid_type_error: 'deve essere un booleano' }),
  }),
  z.object({
    type: z.literal('CANCEL_TRADE'),
    tradeId: z.string().min(1, 'obbligatorio').max(64, 'troppo lungo'),
  }),
]);

export function parseGameCommand(raw: unknown): { ok: true; command: GameCommand } | { ok: false; message: string } {
  const parsed = gameCommandSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, message: formatZodError(parsed.error, 'Comando non valido') };
  }
  return { ok: true, command: parsed.data };
}

/* -------------------------------------------------------------------------- */
/*                             Payload degli eventi                           */
/* -------------------------------------------------------------------------- */

export const roomSetReadySchema = z.object({
  ready: z.boolean({ invalid_type_error: 'deve essere un booleano' }),
});

export const roomKickSchema = z.object({
  playerId: z.string().min(1, 'obbligatorio').max(64, 'troppo lungo'),
});

export const roomPauseSchema = z.object({
  paused: z.boolean({ invalid_type_error: 'deve essere un booleano' }),
});

export const roomReactSchema = z.object({
  kind: z.enum(REACTION_KINDS, { errorMap: () => ({ message: 'reazione sconosciuta' }) }),
  targetId: z.string().min(1, 'obbligatorio').max(64, 'troppo lungo').optional(),
});

export const sessionUpdateNameSchema = z.object({
  name: z.string({ invalid_type_error: 'deve essere una stringa' }),
});
