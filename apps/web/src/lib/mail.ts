import { createTransport } from 'nodemailer';

export function mailConfig() {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass, SMTP_SECURE: secure, EMAIL_FROM: from } = process.env;
  const port = Number(process.env.SMTP_PORT);
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535 || !['true', 'false'].includes(secure || '')) return null;
  return { host, port, secure: secure === 'true', requireTLS: true, auth: { user, pass }, from };
}

export async function sendTransactionalEmail(to: string, message: { subject: string; text: string; html: string }) {
  const config = mailConfig();
  if (!config) throw new Error('Email delivery is not configured.');
  const { from, ...options } = config;
  const transport = createTransport({ ...options, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
  await transport.sendMail({ from, to, ...message });
}
