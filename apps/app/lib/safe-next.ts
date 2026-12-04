/**
 * The page to open after sign-in. Only a page in this app is allowed: an outside address could send
 * someone who has just signed in to a fake site. Returns '' for anything else.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith('/')) return '';
  try {
    // resolve it the way a browser would ("/\\evil" and "/<tab>/evil" are outside addresses too)
    const base = 'https://app.invalid';
    const url = new URL(value, base);
    return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : '';
  } catch {
    return '';
  }
}
