// Brand settings. Change these values to rebrand the whole app.
// accent: main colour for buttons and highlights (light theme).
// darkAccent: the same colour lightened or adjusted for dark theme, so text on it stays readable.
export const BRAND = {
  name: 'Surveys',
  mark: 'S',
  accent: '#4f46e5',
  darkAccent: '#6366f1',
};

// Apply brand colours and title at start-up.
export function applyBrand() {
  const root = document.documentElement;
  root.style.setProperty('--accent', BRAND.accent);
  root.style.setProperty('--brand-dark', BRAND.darkAccent);
  document.title = BRAND.name;
}
