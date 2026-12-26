/**
 * Regia animazioni e audio (agente A8).
 *
 * - `createDirector(options)` traduce i GameEvent in chiamate ordinate a StageApi.
 * - `humanizeEvent(event, theme, view)` produce la frase italiana per il registro.
 */

export { createDirector } from './director';
export { humanizeEvent } from './humanize';
