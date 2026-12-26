import nodemailer from 'nodemailer';

/* -------------------------------------------------------------------------- */
/*                              Configurazione SMTP                           */
/* -------------------------------------------------------------------------- */

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface EmailMessage {
  to: string;
  link: string;
  expiresMinutes: number;
}

/** Invio email iniettabile (nei test si passa un fake, in produzione nodemailer). */
export type EmailSender = (message: EmailMessage) => Promise<void>;

/**
 * Legge la configurazione SMTP dall'ambiente.
 * Richiede SMTP_HOST e SMTP_FROM; SMTP_PORT default 587 (STARTTLS; 465 = TLS implicito).
 * SMTP_USER / SMTP_PASS sono opzionali (auth solo se entrambi presenti).
 */
export function readSmtpConfig(env: Record<string, string | undefined>): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim() ?? '';
  const from = env.SMTP_FROM?.trim() ?? '';
  if (!host || !from) return null;
  const rawPort = env.SMTP_PORT?.trim() ?? '';
  const port = rawPort === '' ? 587 : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const user = env.SMTP_USER?.trim() || undefined;
  const pass = env.SMTP_PASS && env.SMTP_PASS.length > 0 ? env.SMTP_PASS : undefined;
  return {
    host,
    port,
    secure: port === 465,
    from,
    ...(user && pass ? { user, pass } : {}),
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Costruisce oggetto, testo e HTML dell'email con il magic link. */
export function buildMagicLinkEmail(message: EmailMessage): { subject: string; text: string; html: string } {
  const subject = 'Il tuo link di accesso a Monopoly 3D';
  const text = [
    'Ciao,',
    '',
    'usa questo link per accedere al tuo account Monopoly 3D:',
    message.link,
    '',
    `Il link è valido per ${message.expiresMinutes} minuti e può essere usato una sola volta.`,
    'Se non hai richiesto tu l\'accesso, ignora questa email: non verrà fatto alcun accesso.',
    '',
    '— Monopoly 3D',
  ].join('\n');

  const safeLink = escapeHtml(message.link);
  const html = `<!doctype html>
<html lang="it">
  <body style="margin:0;padding:24px;background:#0a1c15;color:#f5eedd;font-family:Inter,Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#102c21;border:1px solid #3d2f1c;border-radius:18px;">
      <tr>
        <td style="padding:28px 28px 8px;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:700;color:#ecd29a;letter-spacing:0.01em;">Monopoly 3D</div>
          <div style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#cfa14e;margin-top:4px;">Accesso al tuo account</div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px 8px;font-size:15px;line-height:1.6;color:#f5eedd;">
          <p style="margin:0 0 14px;">Ciao,</p>
          <p style="margin:0 0 22px;">usa il pulsante qui sotto per accedere al tuo account. Il link è valido per <strong>${message.expiresMinutes} minuti</strong> e può essere usato una sola volta.</p>
          <p style="margin:0 0 22px;text-align:center;">
            <a href="${safeLink}" style="display:inline-block;padding:13px 26px;border-radius:999px;background:#dfb86f;color:#1a1308;font-weight:700;font-size:15px;text-decoration:none;">Accedi a Monopoly 3D</a>
          </p>
          <p style="margin:0 0 8px;font-size:13px;color:#d4c4a0;">Se il pulsante non funziona, copia e incolla questo indirizzo nel browser:</p>
          <p style="margin:0 0 20px;font-size:12px;word-break:break-all;"><a href="${safeLink}" style="color:#ecd29a;">${safeLink}</a></p>
          <p style="margin:0 0 6px;font-size:13px;color:#d4c4a0;">Se non hai richiesto tu l'accesso, ignora questa email: non verrà fatto alcun accesso.</p>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 28px 24px;font-size:12px;color:#b3a17c;border-top:1px solid rgba(236,210,154,0.16);">
          Monopoly 3D — progetto fan privato non commerciale.
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

/** Crea il sender SMTP reale (nodemailer). Il trasporto viene creato una sola volta. */
export function createSmtpSender(smtp: SmtpConfig): EmailSender {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user && smtp.pass ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
  });
  return async (message: EmailMessage) => {
    const mail = buildMagicLinkEmail(message);
    await transport.sendMail({
      from: smtp.from,
      to: message.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  };
}
