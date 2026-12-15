export type EmailMessage = { subject: string; text: string; html: string };
type AlertKind = 'backupFailed' | 'recoverySucceeded' | 'staleBackup';

function escape(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));
}
function appAddress(base: string, path = '/') {
  const url = new URL(path, base);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('Configure a secure Rivet URL.');
  return url.toString();
}
function shell({ preheader, eyebrow, title, lead, content, footer, baseUrl }: {
  preheader: string; eyebrow: string; title: string; lead: string; content: string; footer: string; baseUrl: string;
}) {
  const address = appAddress(baseUrl);
  const host = new URL(address).host;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(title)}</title>
<style>@media only screen and (max-width:600px){.outer{padding:20px 12px!important}.inside{padding:28px 22px!important}.hero{padding:32px 22px!important}.title{font-size:29px!important}.code{font-size:35px!important;letter-spacing:7px!important}.email-footer{padding:24px 22px!important}}</style></head>
<body style="margin:0;padding:0;background-color:#f1f0ec;font-family:Arial,Helvetica,sans-serif;color:#212123;-webkit-text-size-adjust:100%">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${escape(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f0ec"><tr><td align="center" class="outer" style="padding:44px 20px">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px">
<tr><td style="padding:0 4px 22px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="32" height="32" align="center" style="background-color:#ff5500;border-radius:9px;color:#fff;font-size:24px;font-weight:700;line-height:32px">r</td><td style="padding-left:9px;font-size:24px;letter-spacing:-1px;font-weight:700;color:#1b1b1d">rivet<span style="color:#ff5500">.</span></td></tr></table></td><td align="right" style="color:#747470;font-size:10px;letter-spacing:1.4px">YOUR CODE. YOUR WAY.</td></tr></table></td></tr>
<tr><td style="border:1px solid #dfded8;border-radius:18px;overflow:hidden;background-color:#ffffff">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
<tr><td class="hero" style="background-color:#141416;border-radius:17px 17px 0 0;border-top:4px solid #ff5500;padding:38px 38px 34px">
<p style="margin:0 0 20px;color:#ff985f;font-size:10px;letter-spacing:2px;font-weight:700">${escape(eyebrow)}</p>
<h1 class="title" style="margin:0 0 16px;color:#ffffff;font-size:36px;font-weight:600;line-height:1.18;letter-spacing:-1.2px">${escape(title)}</h1>
<p style="margin:0;color:#b9b9c0;font-size:14px;line-height:1.8">${escape(lead)}</p>
</td></tr><tr><td class="inside" style="padding:32px 38px 30px">${content}</td></tr>
<tr><td class="email-footer" style="padding:22px 38px;border-top:1px solid #eeede8;background-color:#faf9f6;border-radius:0 0 17px 17px">
<p style="margin:0;color:#777772;font-size:11px;line-height:1.8">${footer}</p>
</td></tr></table></td></tr>
<tr><td style="padding:22px 8px 0;text-align:center"><p style="margin:0 0 8px;color:#797973;font-size:11px;line-height:1.7">A home for your code. A way back when you need it.</p><a href="${escape(address)}" style="color:#777772;font-size:11px;text-decoration:underline;text-underline-offset:3px">${escape(host)}</a></td></tr>
</table></td></tr></table></body></html>`;
}

export function otpEmail(code: string, purpose: 'signin' | 'link', baseUrl: string): EmailMessage {
  if (!/^\d{6}$/.test(code)) throw new Error('Invalid verification code.');
  const linking = purpose === 'link';
  const title = linking ? 'Your code deserves a way back.' : 'Your code to get back in.';
  const instruction = linking ? 'Enter this code in Rivet Settings to verify your recovery email.' : 'Enter this code on the Rivet sign-in screen to continue.';
  const content = `<p style="margin:0 0 15px;color:#5f5f5b;font-size:13px;line-height:1.8">${escape(instruction)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:25px 12px 22px;border:1px solid #f2d4bd;border-radius:12px;background-color:#fff7f0"><p style="margin:0 0 12px;color:#8e6950;font-size:10px;font-weight:700;letter-spacing:1.8px">YOUR ONE-TIME CODE</p><p class="code" style="margin:0;color:#242326;font-family:Consolas,Menlo,monospace;font-size:42px;line-height:1.25;font-weight:700;letter-spacing:9px">${code}</p><p style="margin:14px 0 0;color:#8b7060;font-size:11px">Expires in 10 minutes · One use only</p></td></tr></table>
<p style="margin:23px 0 0;font-size:13px;color:#333332;font-weight:600">A small step. A safer workspace.</p><p style="margin:7px 0 0;color:#75756f;font-size:12px;line-height:1.85">${linking ? 'Once verified, this email signs you into the same Rivet account and its saved backups. Keep access to this inbox.' : 'Never share this code. Rivet will never ask you to send a sign-in code to someone else.'}</p>`;
  return { subject: linking ? 'Verify your Rivet recovery email' : 'Your Rivet sign-in code',
    text: `${instruction}\n\n${code}\n\nThis code expires in 10 minutes and works once. Never share it. If you didn’t request it, ignore this email.`,
    html: shell({ preheader: linking ? 'Verify an independent way back into your Rivet account.' : 'Your one-time code is ready. It expires in 10 minutes.', eyebrow: linking ? 'ACCOUNT RECOVERY' : 'WELCOME BACK', title,
      lead: linking ? 'Verify your email, and keep a way into Rivet that doesn’t depend on GitHub.' : 'Your workspace is waiting. No password to remember, just a quick check that it’s you.', content,
      footer: 'Didn’t request this code? You can safely ignore this email. Only enter codes in the Rivet app you intended to use.', baseUrl }) };
}

export function backupNotificationEmail(kind: AlertKind, repository: string | null, baseUrl: string): EmailMessage {
  const label = repository || 'your repository';
  const variants = {
    backupFailed: { subject: 'Rivet: backup interrupted', eyebrow: 'BACKUP UPDATE', title: 'Let’s get back on track.', lead: 'A backup was interrupted. Your next step is a quick check in your workspace.', detail: `A backup for ${label} was interrupted. Check its status before retrying.`, status: 'Needs your attention', color: '#ba562d' },
    recoverySucceeded: { subject: 'Rivet: recovery completed', eyebrow: 'RECOVERY UPDATE', title: 'Back in your hands.', lead: 'A completed recovery was reported to Rivet. Your code has a way forward.', detail: `A Rivet restore for ${label} was reported as completed.`, status: 'Recovery reported complete', color: '#26805c' },
    staleBackup: { subject: 'Rivet: backup reminder', eyebrow: 'A FRIENDLY REMINDER', title: 'A little backup check-in.', lead: 'It’s been a while since your last confirmed backup or check. A quick look can keep you up to date.', detail: `${label} has not had a confirmed backup or backup check in at least 30 days.`, status: 'Time to check your backup', color: '#947035' },
  };
  const message = variants[kind];
  const dashboard = appAddress(baseUrl, '/dashboard');
  const settings = appAddress(baseUrl, '/settings#notifications');
  const content = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:19px 20px;border:1px solid #e8e7e2;border-radius:11px;background-color:#faf9f6"><p style="margin:0 0 8px;color:#8b8b84;font-size:10px;font-weight:700;letter-spacing:1.4px">REPOSITORY</p><p style="margin:0 0 12px;color:#28282b;font-family:Consolas,Menlo,monospace;font-size:15px;font-weight:600;word-break:break-word">${escape(label)}</p><p style="margin:0;color:${message.color};font-size:11px;font-weight:600">● &nbsp; ${escape(message.status)}</p></td></tr></table>
<p style="margin:21px 0 23px;color:#6d6d67;font-size:13px;line-height:1.85">${escape(message.detail)}</p><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#ff5500" style="border-radius:8px;background-color:#ff5500"><a href="${escape(dashboard)}" style="display:inline-block;padding:14px 21px;color:#ffffff;font-size:12px;line-height:1.2;font-weight:700;text-decoration:none">Open your workspace &nbsp; ↗</a></td></tr></table><p style="margin:24px 0 0;color:#91918a;font-size:11px;line-height:1.8">Your recovery keys stay private. We never include them in notification emails.</p>`;
  return { subject: message.subject, text: `${message.detail}\n\nView your backups: ${dashboard}\nManage notifications: ${settings}`,
    html: shell({ preheader: message.detail, eyebrow: message.eyebrow, title: message.title, lead: message.lead, content, baseUrl,
      footer: `You’re receiving this because you chose backup email updates in Rivet.<br><a href="${escape(settings)}" style="color:#65655f;text-decoration:underline">Manage your notification preferences</a> whenever you like.` }) };
}
