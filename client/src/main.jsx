import React from 'react';
import './styles.css';
import { applyBrand } from './brand.js';
import { ThemeToggle } from './components/ui.jsx';

applyBrand();
import { createRoot } from 'react-dom/client';
import Builder from './components/Builder.jsx';
import RespondentForm from './components/RespondentForm.jsx';
import Report from './components/Report.jsx';
import ResetPassword from './components/ResetPassword.jsx';

// Minimal routing: /surveys/:id/respond is public; everything else is the builder.
function App() {
  const match = window.location.pathname.match(/^\/surveys\/([^/]+)\/respond$/);
  if (match) return <><ThemeToggle floating /><RespondentForm surveyId={match[1]} /></>;
  if (window.location.pathname === '/reset') {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    return <><ThemeToggle floating /><ResetPassword token={token} /></>;
  }
  const report = window.location.pathname.match(/^\/surveys\/([^/]+)\/report$/);
  if (report) {
    return <Report surveyId={report[1]} onBack={() => { window.location.href = '/'; }} />;
  }
  return <Builder />;
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
