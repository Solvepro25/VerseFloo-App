import localFont from 'next/font/local';

/**
 * Plus Jakarta Sans (variable, 400–700), self-hosted with next/font from the exact files in the
 * design bundle (design/fonts). The bundle splits the font by unicode-range; here each subset is a
 * separate family and they are stacked in --font-sans so every glyph resolves to the right file
 * (no metric fallback in between, which would swallow Yoruba/Vietnamese glyphs).
 * Licence: SIL Open Font License 1.1 (see packages/tokens/fonts/OFL.txt).
 */
export const jakartaLatin = localFont({
  src: '../fonts/jakarta-latin.woff2',
  weight: '400 700',
  variable: '--font-jakarta',
  display: 'swap',
  fallback: [],
  adjustFontFallback: false,
});
export const jakartaLatinExt = localFont({
  src: '../fonts/jakarta-latin-ext.woff2',
  weight: '400 700',
  variable: '--font-jakarta-ext',
  display: 'swap',
  fallback: [],
  adjustFontFallback: false,
  preload: false,
});
export const jakartaVietnamese = localFont({
  src: '../fonts/jakarta-vietnamese.woff2',
  weight: '400 700',
  variable: '--font-jakarta-vi',
  display: 'swap',
  fallback: [],
  adjustFontFallback: false,
  preload: false,
});

/** Put on <html>: defines the three CSS variables used by --font-sans. */
export const fontVariables = [jakartaLatin.variable, jakartaLatinExt.variable, jakartaVietnamese.variable].join(' ');
