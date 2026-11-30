/** Single branding module for the API: names, domains and the only email addresses we use. */
export const branding = {
  product: 'VerseFloo',
  domain: 'versefloo.com',
  siteUrl: 'https://versefloo.com',
  supportEmail: 'support@versefloo.com',
  replyTo: 'support@versefloo.com',
  noReplyEmail: 'no-reply@versefloo.com',
  emailFrom: 'VerseFloo <no-reply@versefloo.com>',
  receiptPrefix: 'VF-R',
  paymentPrefix: 'VF',
  accountPrefix: 'VF',
  totpIssuer: 'VerseFloo Admin',
} as const;
