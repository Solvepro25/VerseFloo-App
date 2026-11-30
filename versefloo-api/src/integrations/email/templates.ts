/**
 * Branded, responsive transactional emails. Every template has an HTML and a plain-text part,
 * a clear subject and a fallback link. All dynamic values are escaped.
 */
import { branding } from '../../config/branding.js';
import { env } from '../../config/env.js';
import { escapeHtml } from '../../lib/sanitize.js';

export type Email = { subject: string; html: string; text: string };

function layout(title: string, bodyHtml: string, cta?: { label: string; url: string }): string {
  const button = cta
    ? `<p style="margin:24px 0"><a href="${escapeHtml(cta.url)}" style="background:#1F3A8A;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">${escapeHtml(cta.label)}</a></p>
       <p style="font-size:13px;color:#5B6478">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${escapeHtml(cta.url)}</span></p>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#F4F6FB;font-family:'Plus Jakarta Sans',Segoe UI,Arial,sans-serif;color:#16213E">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px">
<tr><td>
<p style="margin:0 0 24px;font-weight:700;font-size:18px;color:#1F3A8A">${branding.product}</p>
<h1 style="font-size:22px;margin:0 0 16px">${escapeHtml(title)}</h1>
${bodyHtml}
${button}
<hr style="border:none;border-top:1px solid #E4E8F1;margin:28px 0 16px">
<p style="font-size:12px;color:#5B6478;margin:0">${branding.product} · <a href="${branding.siteUrl}" style="color:#5B6478">${branding.domain}</a> · Questions? <a href="mailto:${branding.supportEmail}" style="color:#5B6478">${branding.supportEmail}</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

const p = (s: string) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px">${s}</p>`;
const footerText = `\n\n— ${branding.product} · ${branding.domain} · ${branding.supportEmail}`;

export function otpEmail(code: string, purpose: 'SIGNUP' | 'LOGIN' | 'DEVICE_SWITCH' | 'ACCOUNT_DELETION'): Email {
  const what = {
    SIGNUP: 'finish setting up your account',
    LOGIN: 'sign in',
    DEVICE_SWITCH: 'switch your active device',
    ACCOUNT_DELETION: 'confirm deleting your data',
  }[purpose];
  const subject = `${code} is your ${branding.product} code`;
  const html = layout(
    'Your verification code',
    p(`Use this code to ${what}. It expires in 10 minutes.`) +
      `<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0">${escapeHtml(code)}</p>` +
      p('If you did not ask for this code, you can ignore this email.'),
  );
  return { subject, html, text: `Your ${branding.product} code is ${code}. Use it to ${what}. It expires in 10 minutes.${footerText}` };
}

export function welcomeEmail(churchName: string, trialDays: number): Email {
  const url = env().PUBLIC_CUSTOMER_APP_URL;
  return {
    subject: `Welcome to ${branding.product}: your ${trialDays}-day trial has started`,
    html: layout(`Welcome, ${churchName}`, p(`Your free trial has started. It includes ${trialDays} days and one talk hour with the King James Version.`) + p('Open the live console, tap "Speak now", and VerseFloo will put scriptures and lyrics on your screen.'), { label: 'Open the live console', url: `${url}/console` }),
    text: `Welcome to ${branding.product}, ${churchName}. Your ${trialDays}-day free trial has started. Open the console: ${url}/console${footerText}`,
  };
}

export function noticeEmail(subject: string, title: string, lines: string[], cta?: { label: string; url: string }): Email {
  return {
    subject,
    html: layout(title, lines.map((l) => p(escapeHtml(l))).join(''), cta),
    text: `${title}\n\n${lines.join('\n\n')}${cta ? `\n\n${cta.label}: ${cta.url}` : ''}${footerText}`,
  };
}

export const emails = {
  trialEnding: (daysLeft: number) =>
    noticeEmail(`Your ${branding.product} trial ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`, 'Your trial is ending soon', [`Your free trial ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Choose a plan to keep your church screen running.`], {
      label: 'Choose a plan',
      url: `${env().PUBLIC_CUSTOMER_APP_URL}/plan`,
    }),
  trialEnded: () =>
    noticeEmail(`Your ${branding.product} trial has ended`, 'Your trial has ended', ['Your free trial has ended. Choose a plan to continue using the live console.'], { label: 'Choose a plan', url: `${env().PUBLIC_CUSTOMER_APP_URL}/plan` }),
  paymentConfirmed: (planLabel: string, amount: string, nextRenewal: string | null) =>
    noticeEmail(`Payment received: ${planLabel}`, 'Thank you, your payment was received', [`Plan: ${planLabel}`, `Amount: ${amount}`, nextRenewal ? `Next renewal: ${nextRenewal}` : ''].filter(Boolean), {
      label: 'View billing',
      url: `${env().PUBLIC_CUSTOMER_APP_URL}/billing`,
    }),
  paymentFailed: (planLabel: string) =>
    noticeEmail(`Payment failed for ${planLabel}`, 'We could not take your payment', ['Your payment did not go through. Your access continues during the grace period; please update your payment method.'], {
      label: 'Update payment',
      url: `${env().PUBLIC_CUSTOMER_APP_URL}/billing`,
    }),
  receipt: (number: string, url: string) => noticeEmail(`Your ${branding.product} receipt ${number}`, 'Your receipt', [`Receipt ${number} is ready.`], { label: 'Download receipt', url }),
  renewalReminder: (planLabel: string, date: string, amount: string) =>
    noticeEmail(`${planLabel} renews on ${date}`, 'Upcoming renewal', [`Your ${planLabel} plan renews on ${date} for ${amount}.`, 'You can change or cancel your plan any time before then.'], {
      label: 'Manage plan',
      url: `${env().PUBLIC_CUSTOMER_APP_URL}/usage`,
    }),
  statusChanged: (status: string) =>
    noticeEmail(`Your ${branding.product} account status: ${status}`, 'Your account status changed', [`Your subscription is now: ${status}.`], { label: 'View account', url: `${env().PUBLIC_CUSTOMER_APP_URL}/account/status` }),
  emergencySwitch: (confirmUrl: string, readyAt: string) =>
    noticeEmail(`Emergency device switch requested`, 'Someone asked to switch your active device', [`An emergency device switch was requested. It completes automatically at ${readyAt} (UTC).`, 'If this was you, you can confirm now. If not, cancel it from your current device and contact support.'], {
      label: 'Confirm the switch now',
      url: confirmUrl,
    }),
  deviceSwitched: (label: string) => noticeEmail('Your active device changed', 'Active device changed', [`${label} is now your active device. The previous device was signed out.`]),
  adminInvite: (url: string, role: string) =>
    noticeEmail(`You have been invited to the ${branding.product} admin console`, 'Admin invitation', [`You were invited as ${role}. The link expires in 72 hours.`, 'You will set a password and an authenticator app.'], { label: 'Accept invitation', url }),
  supportReply: (body: string) => noticeEmail(`Re: your message to ${branding.product}`, 'Reply from VerseFloo support', body.split(/\n{2,}/)),
  exportReady: (url: string, days: number) =>
    noticeEmail(`Your ${branding.product} data export is ready`, 'Your data export is ready', [`Your export is ready to download. The link expires in ${days} days.`], { label: 'Download export', url }),
  deletionConfirmed: () =>
    noticeEmail(`Your ${branding.product} data has been deleted`, 'Your data has been deleted', ['Your account and personal data were deleted. Payment records are kept only as long as the law requires.']),
};
