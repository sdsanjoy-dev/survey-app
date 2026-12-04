import React, { useState } from 'react';
import { BRAND } from '../brand.js';
import { getTheme, applyTheme } from '../theme.js';

// The product mark and name, used in headers and on the login screen.
export function Brand() {
  return (
    <a href="/" className="brand">
      <span className="brand__mark" aria-hidden="true">{BRAND.mark}</span>
      <span>{BRAND.name}</span>
    </a>
  );
}

// Light / dark switch. Floating mode is used on pages without a header.
export function ThemeToggle({ floating = false }) {
  const [theme, setTheme] = useState(getTheme);
  const next = theme === 'dark' ? 'light' : 'dark';
  const toggle = () => {
    applyTheme(next);
    setTheme(next);
  };
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm theme-toggle${floating ? ' theme-toggle--floating' : ''}`}
      onClick={toggle}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      {theme === 'dark' ? '☀ Light' : '☾ Dark'}
    </button>
  );
}

// Sticky header for signed-in owner pages. Children render on the right.
export function Topbar({ children }) {
  return (
    <header className="topbar">
      <div className="topbar__inner">
        <Brand />
        <div className="topbar__end">
          {children}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

// Coloured message box. variant: info | success | error | warning.
export function Banner({ variant = 'info', role, children }) {
  return (
    <div className={`banner banner--${variant}`} role={role}>
      {children}
    </div>
  );
}
