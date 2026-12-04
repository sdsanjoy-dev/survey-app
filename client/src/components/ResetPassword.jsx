import React, { useState } from 'react';
import { Brand, Banner } from './ui.jsx';
import { apiUrl, apiFetchOptions } from '../config.js';

// Opened from the link in the reset email: /reset?token=...
export default function ResetPassword({ token }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const res = await fetch(apiUrl('/api/auth/reset'), apiFetchOptions({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      }));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body.error || 'Could not reset the password.');
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div style={{ marginBottom: 18 }}><Brand /></div>
        {done ? (
          <>
            <h1>Password updated</h1>
            <p>Your password has been reset.</p>
            <div style={{ marginTop: 18 }}>
              <Banner variant="success">You can now log in with your new password.</Banner>
            </div>
            <a className="btn btn--primary btn--block" href="/" style={{ marginTop: 18 }}>Go to log in</a>
          </>
        ) : (
          <>
            <h1>Choose a new password</h1>
            <p>Use at least 8 characters. Setting a new password signs out all of your other sessions.</p>
            <form onSubmit={submit} className="auth-form">
              <div className="field">
                <span className="label">New password</span>
                <input type="password" placeholder="New password (8+ characters)" value={password} required minLength={8}
                  autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <span className="label">Confirm password</span>
                <input type="password" placeholder="Confirm new password" value={confirm} required minLength={8}
                  autoComplete="new-password" onChange={(e) => setConfirm(e.target.value)} />
              </div>
              <button type="submit" className="btn btn--primary btn--block" style={{ marginTop: 18 }} disabled={busy}>
                {busy ? 'Saving…' : 'Set password'}
              </button>
            </form>
            {error && <div style={{ marginTop: 14 }}><Banner variant="error">{error}</Banner></div>}
          </>
        )}
      </div>
    </div>
  );
}
