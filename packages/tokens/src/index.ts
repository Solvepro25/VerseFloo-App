/** Design tokens extracted from the design source (see docs/AUDIT.md, "Tokens"). */
export const colors = {
  maroon: '#7A1F2B',
  navy: '#1B2340',
  deep: '#14284B',
  page: '#F7F5F1',
  line: '#E7E2DA',
  input: '#D9D3CA',
  active: '#F3EFE9',
  success: '#0B7A5E',
  muted: '#5B6280',
  muted2: '#4A5170',
  white: '#FFFFFF',
} as const;

export const radii = { sm: 8, md: 10, lg: 12, xl: 16, '2xl': 20, pill: 999 } as const;

/** Layout breakpoints. Source widths: phone 390, tablet 820, desktop 1280. */
export const breakpoints = { md: 700, admin: 1000, lg: 1100 } as const;
