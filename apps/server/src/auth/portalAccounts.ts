import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AccountInfo } from '@monopoly/protocol';
import { ACCOUNT_COOKIE } from '../db/pure.js';
import { AccountsUnavailableError } from '../db/types.js';

const TIMEOUT_MS = 8000;

/**
 * Account tenuti dal portale (attivi con PORTAL_SECRET): Monopoly chiede chi è collegato e
 * inoltra accesso e uscita. Qui restano solo storico e statistiche, legati allo stesso id.
 */
export class PortalAccounts {
  constructor(private readonly options: { origin: string; secret: string; fetchImpl: typeof fetch }) {}

  private async call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.options.fetchImpl(`${this.options.origin}/lobby-api/${path}`, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new AccountsUnavailableError(err);
    }
  }

  /** Account collegato al cookie; lancia se il portale non risponde, che è diverso da "non collegato". */
  async find(token: string): Promise<AccountInfo | null> {
    const response = await this.call('identity', {
      headers: { authorization: `Bearer ${this.options.secret}`, cookie: `${ACCOUNT_COOKIE}=${token}` },
    });
    const body = (await response.json().catch(() => null)) as { account?: AccountInfo | null } | null;
    if (!response.ok || body?.account === undefined) throw new AccountsUnavailableError();
    return body.account;
  }

  /** Inoltra una richiesta del browser e ne riporta risposta e cookie (stesso dominio). */
  async forward(request: FastifyRequest, reply: FastifyReply, path: string, body: unknown): Promise<FastifyReply> {
    const response = await this.call(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: request.headers.cookie ?? '',
        // Il limite di richieste del portale vale per chi le fa, non per questo server.
        'x-forwarded-for': request.ip,
      },
      body: JSON.stringify(body),
    });
    const json = (await response.json().catch(() => null)) as { ok?: boolean; code?: string } | null;
    if (typeof json?.ok !== 'boolean') throw new AccountsUnavailableError();
    for (const cookie of response.headers.getSetCookie()) reply.header('set-cookie', cookie);
    return reply.code(response.status).send(json.code ? { ...json, code: json.code.toLowerCase() } : json);
  }
}
