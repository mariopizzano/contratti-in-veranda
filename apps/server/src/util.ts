/** Piccole utility condivise dal server. */

/** Payload massimo accettato (HTTP body e messaggi socket): 16 KB. */
export const MAX_PAYLOAD_BYTES = 16 * 1024;

/**
 * Estrae solo informazioni sicure da un errore (mai stack, mai segreti).
 * Usato per il logging pino.
 */
export function describeError(err: unknown): { name?: string; message?: string; code?: string } {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      name: err.name,
      message: err.message,
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  if (typeof err === 'string') return { message: err };
  return {};
}

/** True se la connessione arriva dalla stessa macchina (indirizzo reale, non X-Forwarded-For). */
export function isLoopback(request: { socket: { remoteAddress?: string } }): boolean {
  const remote = request.socket.remoteAddress ?? '';
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

/** Restituisce l'oggetto come record semplice, oppure null se non è un oggetto "plain". */
export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Dimensione in byte della serializzazione JSON di un valore (Infinity se non serializzabile). */
export function jsonByteLength(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : Buffer.byteLength(json, 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** True se il valore supera il limite di payload consentito. */
export function exceedsPayloadLimit(value: unknown): boolean {
  return jsonByteLength(value) > MAX_PAYLOAD_BYTES;
}
