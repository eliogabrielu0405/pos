import { uid } from './db.js';

/**
 * Servicio Transaccional de Correos Electrónicos (Facturas Fiscales, Recuperación de Clave y Alertas de Vencimiento)
 * Soporta:
 * - 'sandbox_outbox': Bandeja auditable integrada (sin requerir llaves externas para desarrollo/demo)
 * - 'resend': API HTTPS oficial de Resend (https://api.resend.com/emails)
 * - 'webhook': Webhook HTTPS personalizado (Make / Zapier / n8n / Puente SMTP)
 */
export async function sendTransactionalEmail(
  db,
  { to, subject, html, text, category = 'GENERAL', tenantId = null, meta = null }
) {
  const cfg = db.saasConfig?.emailConfig || {
    provider: 'sandbox_outbox',
    fromName: db.saasConfig?.platformName || 'FacturaVE Cloud SaaS',
    fromEmail: 'facturacion@facturave.cloud',
  };

  const entry = {
    id: uid('mail'),
    createdAt: new Date().toISOString(),
    tenantId,
    category, // 'PASSWORD_RESET' | 'FISCAL_INVOICE' | 'SUBSCRIPTION_ALERT'
    to: String(to || '').trim(),
    subject,
    text: text || '',
    html: html || '',
    provider: cfg.provider || 'sandbox_outbox',
    status: 'LOGGED_SANDBOX',
    error: null,
    meta,
  };

  if (!entry.to) {
    entry.status = 'SKIPPED_NO_RECIPIENT';
    return entry;
  }

  try {
    if (cfg.provider === 'resend' && cfg.resendApiKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${cfg.fromName || 'FacturaVE'} <${
            cfg.fromEmail || 'onboarding@resend.dev'
          }>`,
          to: [entry.to],
          subject,
          html: html || `<pre>${text}</pre>`,
          text,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `Resend HTTP ${res.status}`);
      }
      entry.status = 'SENT_RESEND_LIVE';
      entry.externalId = data.id || null;
    } else if (cfg.provider === 'webhook' && cfg.webhookUrl) {
      const res = await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromName: cfg.fromName,
          fromEmail: cfg.fromEmail,
          to: entry.to,
          subject,
          text,
          html,
          category,
        }),
      });
      if (!res.ok) {
        throw new Error(`Email Webhook HTTP ${res.status}`);
      }
      entry.status = 'SENT_WEBHOOK_LIVE';
    }
  } catch (err) {
    entry.status = 'FAILED';
    entry.error = err.message;
  }

  if (!Array.isArray(db.emailOutbox)) {
    db.emailOutbox = [];
  }
  db.emailOutbox.unshift(entry);
  if (db.emailOutbox.length > 200) {
    db.emailOutbox.length = 200;
  }

  return entry;
}
