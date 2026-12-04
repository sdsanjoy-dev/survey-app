import React, { useEffect, useState } from 'react';
import { QUESTION_TYPES } from '../../../shared/schema.js';
import { Brand, Banner, Topbar, ThemeToggle } from './ui.jsx';
import { apiUrl, apiFetchOptions } from '../config.js';

// crypto.randomUUID only exists in secure contexts (https or localhost), so fall back on plain http.
const uid = () => (globalThis.crypto?.randomUUID
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36));

const TYPE_LABELS = {
  [QUESTION_TYPES.SINGLE_CHOICE]: 'Single choice',
  [QUESTION_TYPES.MULTI_CHOICE]: 'Multiple choice',
  [QUESTION_TYPES.LIKERT]: 'Likert scale',
  [QUESTION_TYPES.RATING]: 'Rating',
  [QUESTION_TYPES.TEXT]: 'Open text',
  [QUESTION_TYPES.NUMBER]: 'Number',
  [QUESTION_TYPES.DATE]: 'Date',
};

const CHOICE = [QUESTION_TYPES.SINGLE_CHOICE, QUESTION_TYPES.MULTI_CHOICE];
const SCALE = [QUESTION_TYPES.LIKERT, QUESTION_TYPES.RATING];

const newOption = (n) => ({ value: `option_${n}`, label: `Option ${n}` });

function newQuestion(type = QUESTION_TYPES.SINGLE_CHOICE) {
  const q = { id: uid(), type, text: '', required: false };
  if (CHOICE.includes(type)) q.options = [newOption(1)];
  if (SCALE.includes(type)) { q.min = 1; q.max = 5; }
  return q;
}

const apiFetch = (path, opts = {}) =>
  fetch(apiUrl(path), apiFetchOptions({
    credentials: 'same-origin',
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  })).then(async (res) => {
    const body = res.status === 204 ? null : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body?.error || 'Request failed.'), { status: res.status });
    return body;
  });

// Chooses the banner colour from the message wording.
function statusVariant(text) {
  if (/^(Error|Import failed|Could not|Restore failed)/.test(text)) return 'error';
  if (/^(Saved|Published|Imported|Restored|Survey and all)/.test(text)) return 'success';
  return 'info';
}

// ---------- Login, registration, forgot password ----------
function AuthPanel({ onAuthed, config }) {
  const [mode, setMode] = useState('login'); // login | register | forgot
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const body = await apiFetch('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });
        setNotice(body.message);
        return;
      }
      const user = await apiFetch(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password }) });
      onAuthed(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const heading = { login: 'Welcome back', register: 'Create your account', forgot: 'Reset your password' }[mode];
  const intro = {
    login: 'Log in to build surveys and read their reports.',
    register: 'This account becomes the owner of the surveys you create.',
    forgot: 'Enter your email and we will send you a link to choose a new password.',
  }[mode];
  const submitLabel = { login: 'Log in', register: 'Create account', forgot: 'Send reset link' }[mode];

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div style={{ marginBottom: 18 }}><Brand /></div>
        <h1>{heading}</h1>
        <p>{intro}</p>
        <form onSubmit={submit} className="auth-form">
          <div className="field">
            <label className="label" htmlFor="auth-email">Email</label>
            <input id="auth-email" name="email" type="email" placeholder="Email" value={email} required autoComplete="email"
              onChange={(e) => setEmail(e.target.value)} />
          </div>
          {mode !== 'forgot' && (
            <div className="field" style={{ marginTop: 12 }}>
              <label className="label" htmlFor="auth-password">Password</label>
              <input id="auth-password" name="password" type="password" placeholder="Password (8+ characters)" value={password} required minLength={8}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          <button type="submit" className="btn btn--primary btn--block" style={{ marginTop: 18 }} disabled={busy}>
            {busy ? 'Please wait…' : submitLabel}
          </button>
        </form>
        {error && <div style={{ marginTop: 14 }}><Banner variant="error">{error}</Banner></div>}
        {notice && <div style={{ marginTop: 14 }}><Banner variant="success">{notice}</Banner></div>}
        <div className="auth-foot">
          {mode === 'login' && <button className="link-btn" onClick={() => setMode('forgot')}>Forgot password?</button>}
          {mode === 'login' && config.registrationOpen && (
            <button className="link-btn" onClick={() => setMode('register')}>Create account</button>
          )}
          {mode !== 'login' && <button className="link-btn" onClick={() => setMode('login')}>Back to log in</button>}
        </div>
      </div>
    </div>
  );
}


function SettingsPanel({ user, onUser }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwStatus, setPwStatus] = useState('');
  const [users, setUsers] = useState([]);
  const [uStatus, setUStatus] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newUserPw, setNewUserPw] = useState('');
  const [newRole, setNewRole] = useState('user');

  const loadUsers = async () => {
    if (user.role !== 'admin') return;
    try { setUsers(await apiFetch('/api/admin/users')); }
    catch (err) { setUStatus(`Error: ${err.message}`); }
  };
  useEffect(() => { loadUsers(); }, [user.role]);

  const changePassword = async (e) => {
    e.preventDefault();
    setPwStatus('Saving...');
    try {
      await apiFetch('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
      setCurrentPassword(''); setNewPassword(''); setPwStatus('Password updated.');
    } catch (err) { setPwStatus(`Error: ${err.message}`); }
  };

  const createUser = async (e) => {
    e.preventDefault();
    setUStatus('Creating...');
    try {
      await apiFetch('/api/admin/users', { method: 'POST', body: JSON.stringify({ email: newEmail, password: newUserPw, role: newRole }) });
      setNewEmail(''); setNewUserPw(''); setNewRole('user'); setUStatus('User created.');
      loadUsers();
    } catch (err) { setUStatus(`Error: ${err.message}`); }
  };

  const patchUser = async (id, body) => {
    setUStatus('Saving...');
    try {
      const updated = await apiFetch(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setUsers((us) => us.map((u) => (u.id === id ? updated : u)));
      if (id === user.id) onUser((prev) => ({ ...prev, ...updated }));
      setUStatus('Updated.');
    } catch (err) { setUStatus(`Error: ${err.message}`); }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Account settings</h1>
          <p>Manage your password{user.role === 'admin' ? ' and user accounts' : ''}.</p>
        </div>
      </div>

      <section className="card">
        <div className="card__head"><div><h2>Change password</h2><p>Changing your password signs out other sessions.</p></div></div>
        <form onSubmit={changePassword} className="stack" style={{ gap: 12 }}>
          <label className="field"><span className="label" htmlFor="cur-pw">Current password</span>
            <input id="cur-pw" name="currentPassword" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required autoComplete="current-password" /></label>
          <label className="field"><span className="label" htmlFor="new-pw">New password</span>
            <input id="new-pw" name="newPassword" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} autoComplete="new-password" /></label>
          <div><button className="btn btn--primary" type="submit">Update password</button></div>
          {pwStatus && <Banner variant={statusVariant(pwStatus)} role="status">{pwStatus}</Banner>}
        </form>
      </section>

      {user.role === 'admin' && (
        <>
          <section className="card">
            <div className="card__head"><div><h2>Add user</h2><p>Create an account for another person. They can sign in and create their own surveys.</p></div></div>
            <form onSubmit={createUser} className="stack" style={{ gap: 12 }}>
              <label className="field"><span className="label" htmlFor="new-user-email">Email</span>
                <input id="new-user-email" name="email" type="email" autoComplete="off" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required /></label>
              <label className="field"><span className="label" htmlFor="new-user-pw">Temporary password</span>
                <input id="new-user-pw" name="password" type="password" value={newUserPw} onChange={(e) => setNewUserPw(e.target.value)} required minLength={8} autoComplete="new-password" /></label>
              <label className="field"><span className="label" htmlFor="new-user-role">Role</span>
                <select id="new-user-role" name="role" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                  <option value="user">User</option><option value="admin">Admin</option>
                </select></label>
              <div><button className="btn btn--primary" type="submit">Create user</button></div>
            </form>
          </section>

          <section className="card">
            <div className="card__head"><div><h2>Users</h2><p>Admins can manage all surveys. Disabled users cannot log in.</p></div></div>
            {uStatus && <div style={{ marginBottom: 12 }}><Banner variant={statusVariant(uStatus)} role="status">{uStatus}</Banner></div>}
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead><tr><th>Email</th><th>Role</th><th>Surveys</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.email}{u.id === user.id ? ' (you)' : ''}</td>
                      <td>{u.role}</td>
                      <td>{u.surveyCount}</td>
                      <td>{u.disabledAt ? 'Disabled' : 'Active'}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button className="btn btn--ghost btn--sm" onClick={() => patchUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' })} disabled={u.id === user.id}>{u.role === 'admin' ? 'Make user' : 'Make admin'}</button>
                          <button className="btn btn--ghost btn--sm" onClick={() => patchUser(u.id, { disabled: !u.disabledAt })} disabled={u.id === user.id}>{u.disabledAt ? 'Enable' : 'Disable'}</button>
                          <button className="btn btn--ghost btn--sm" onClick={() => { const pw = window.prompt(`New password for ${u.email}`); if (pw) patchUser(u.id, { password: pw }); }}>Reset password</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
// ---------- Builder ----------
export default function Builder() {
  const [user, setUser] = useState(null);
  const [checked, setChecked] = useState(false);
  const [title, setTitle] = useState('Untitled survey');
  const [questions, setQuestions] = useState([newQuestion()]);
  const [surveyId, setSurveyId] = useState(null);
  const [status, setStatus] = useState('');
  const [importWarnings, setImportWarnings] = useState([]);
  const [consentText, setConsentText] = useState('');
  const [retentionDays, setRetentionDays] = useState(365);
  const [config, setConfig] = useState({ registrationOpen: false });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [tab, setTab] = useState('builder'); // builder | settings
  const [mySurveys, setMySurveys] = useState([]);

  const loadMySurveys = async () => {
    try { setMySurveys(await apiFetch('/api/surveys')); } catch {}
  };
  useEffect(() => {
    apiFetch('/api/auth/me').then((u) => { setUser(u); }).catch(() => setUser(null)).finally(() => setChecked(true));
    fetch(apiUrl('/api/config'), apiFetchOptions()).then((r) => r.json()).then(setConfig).catch(() => {});
  }, []);
  useEffect(() => { if (user) loadMySurveys(); }, [user]);

  const update = (id, changes) =>
    setQuestions((qs) => qs.map((q) => (q.id === id ? { ...q, ...changes } : q)));

  const changeType = (id, type) =>
    setQuestions((qs) => qs.map((q) => {
      if (q.id !== id) return q;
      const next = { ...q, type };
      if (CHOICE.includes(type) && !q.options?.length) next.options = [newOption(1)];
      if (SCALE.includes(type) && q.min === undefined) { next.min = 1; next.max = 5; }
      return next;
    }));

  const move = (id, dir) =>
    setQuestions((qs) => {
      const i = qs.findIndex((q) => q.id === id);
      const j = i + dir;
      if (j < 0 || j >= qs.length) return qs;
      const copy = [...qs];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });

  const addOption = (id) =>
    setQuestions((qs) => qs.map((q) =>
      q.id === id ? { ...q, options: [...q.options, newOption(q.options.length + 1)] } : q
    ));

  const updateOption = (id, idx, label) =>
    setQuestions((qs) => qs.map((q) =>
      q.id === id ? { ...q, options: q.options.map((o, i) => (i === idx ? { ...o, label } : o)) } : q
    ));

  const removeOption = (id, idx) =>
    setQuestions((qs) => qs.map((q) =>
      q.id === id && q.options.length > 1 ? { ...q, options: q.options.filter((_, i) => i !== idx) } : q
    ));

  const removeQuestion = (id) => setQuestions((qs) => qs.filter((q) => q.id !== id));

  const loadImport = async (file) => {
    if (!file) return;
    setStatus('Reading file...');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(apiUrl('/api/import'), apiFetchOptions({ method: 'POST', body: form }));
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setQuestions(body.questions.length ? body.questions : [newQuestion()]);
      if (body.title) setTitle(body.title);
      setImportWarnings(body.warnings || []);
      setSurveyId(null);
      setStatus(`Imported ${body.questions.length} questions. Review them below, then save or publish.`);
    } catch (err) {
      setStatus(`Import failed: ${err.message}`);
    }
  };

  const save = async (publish = false) => {
    setStatus('Saving...');
    try {
      let id = surveyId;
      if (!id) {
        const created = await apiFetch('/api/surveys', {
          method: 'POST', body: JSON.stringify({ title, questions, consentText, retentionDays }),
        });
        id = created.id;
        setSurveyId(id);
      } else {
        await apiFetch(`/api/surveys/${id}`, {
          method: 'PUT', body: JSON.stringify({ title, questions, consentText, retentionDays }),
        });
      }
      if (publish) {
        await apiFetch(`/api/surveys/${id}/publish`, { method: 'POST' });
        setStatus(`Published. Share this link: ${window.location.origin}/surveys/${id}/respond`); loadMySurveys();
      } else {
        setStatus('Saved as draft.'); loadMySurveys();
      }
    } catch (err) {
      setStatus(`Error: ${err.message}`);
    }
  };

  const deleteSurvey = async () => {
    try {
      await apiFetch(`/api/surveys/${surveyId}`, { method: 'DELETE' });
      setSurveyId(null);
      setDeleteOpen(false);
      setDeleteConfirm('');
      setStatus('Survey and all its responses were deleted.'); loadMySurveys();
    } catch (err) {
      setStatus(`Could not delete: ${err.message}`);
    }
  };

  const restoreBackup = async (file) => {
    if (!file) return;
    setStatus('Restoring backup...');
    try {
      const backup = JSON.parse(await file.text());
      const restored = await apiFetch('/api/restore', { method: 'POST', body: JSON.stringify(backup) });
      setSurveyId(restored.id);
      setTitle(restored.title);
      setQuestions(restored.questions);
      setConsentText(restored.consentText || '');
      setRetentionDays(restored.retentionDays);
      setImportWarnings([]);
      setStatus(`Restored as a new draft with ${restored.restoredResponses} responses. The original survey was not changed.`); loadMySurveys();
    } catch (err) {
      setStatus(`Restore failed: ${err.message}`);
    }
  };

  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  if (!checked) return <div className="centered-state">Loading…</div>;
  if (!user) return <><ThemeToggle floating /><AuthPanel onAuthed={setUser} config={config} /></>;

  const questionCount = questions.length;

  return (
    <>
      <Topbar>
        <span className="topbar__user">
          <button className={`btn btn--ghost btn--sm${tab === 'builder' ? ' btn--active' : ''}`} onClick={() => setTab('builder')}>Builder</button>
          <button className={`btn btn--ghost btn--sm${tab === 'settings' ? ' btn--active' : ''}`} onClick={() => setTab('settings')}>Settings</button>
          <span>{user.email}{user.role === 'admin' ? ' (admin)' : ''}</span>
          <button className="btn btn--ghost btn--sm" onClick={logout}>Log out</button>
        </span>
      </Topbar>

      <main className="page">
        {tab === 'settings' ? (
          <SettingsPanel user={user} onUser={setUser} />
        ) : (
        <>
        <div className="page-head">
          <div>
            <h1>Survey builder</h1>
            <p>Create a survey, publish it, then read the results.</p>
          </div>
          {surveyId && (
            <a className="btn" href={`/surveys/${surveyId}/report`}>View report</a>
          )}
        </div>

        {status && (
          <div style={{ marginBottom: 18 }}>
            <Banner variant={statusVariant(status)} role="status">{status}</Banner>
          </div>
        )}

        <div className="stack">
          <section className="card">
            <div className="card__head">
              <div>
                <h2>Your surveys</h2>
                <p>{user.role === 'admin' ? 'All surveys in this workspace.' : 'Surveys you created.'}</p>
              </div>
              <button className="btn btn--sm" onClick={loadMySurveys}>Refresh</button>
            </div>
            {mySurveys.length === 0 ? <p className="muted small">No surveys yet.</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Title</th><th>Status</th><th>Responses</th>{user.role === 'admin' ? <th>Owner</th> : null}<th>Actions</th></tr></thead>
                  <tbody>
                    {mySurveys.map((s) => (
                      <tr key={s.id}>
                        <td>{s.title}</td><td>{s.status}</td><td>{s.responseCount ?? 0}</td>{user.role === 'admin' ? <td>{s.ownerEmail}</td> : null}
                        <td><div className="row" style={{ gap: 6 }}>
                          <button className="btn btn--ghost btn--sm" onClick={async () => {
                            const full = await apiFetch(`/api/surveys/${s.id}`);
                            setSurveyId(full.id); setTitle(full.title); setQuestions(full.questions); setConsentText(full.consentText || ''); setRetentionDays(full.retentionDays || 365); setStatus('Loaded survey.'); setTab('builder');
                          }}>Load</button>
                          <a className="btn btn--ghost btn--sm" href={`/surveys/${s.id}/report`}>Report</a>
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="card">
            <div className="card__head">
              <div>
                <h2>Survey details</h2>
                <p>The title is shown to respondents at the top of the survey.</p>
              </div>
            </div>
            <label className="field">
              <span className="label" htmlFor="survey-title">Survey title</span>
              <input id="survey-title" name="survey-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
          </section>

          <section className="card">
            <div className="card__head">
              <div>
                <h2>Privacy</h2>
                <p>Shown to respondents before they submit. Leave the statement blank if you don't need consent.</p>
              </div>
            </div>
            <div className="form-grid">
              <label className="field">
                <span className="label" htmlFor="consent-text">Consent statement</span>
                <textarea id="consent-text" name="consent-text" value={consentText} onChange={(e) => setConsentText(e.target.value)} rows={3} maxLength={1000}
                  placeholder="Example: Your answers are anonymous and will be used to improve our service. We delete them after the retention period." />
              </label>
              <div className="scale-range">
                <label style={{ display: 'flex', alignItems: 'center', gap: 10 }} htmlFor="retention-days">
                  <span>Keep responses for</span>
                  <select id="retention-days" name="retention-days" className="inline-select" value={retentionDays} onChange={(e) => setRetentionDays(Number(e.target.value))}>
                    <option value={30}>30 days</option>
                    <option value={90}>90 days</option>
                    <option value={180}>180 days</option>
                    <option value={365}>1 year</option>
                    <option value={730}>2 years</option>
                  </select>
                </label>
                <span>then delete automatically</span>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card__head">
              <div>
                <h2>Import a questionnaire</h2>
                <p>Download a template with example data and all question types, fill it in, then import it for review.</p>
              </div>
            </div>
            <div className="row" style={{ marginBottom: 14 }}>
              <a className="btn btn--sm" href={apiUrl("/api/import/template.csv")}>Download CSV template</a>
              <a className="btn btn--sm" href={apiUrl("/api/import/template.txt")}>Download text template</a>
              <a className="btn btn--sm" href={apiUrl("/api/import/template.json")}>Download JSON template</a>
            </div>
            <p className="small muted" style={{ marginBottom: 12 }}>Templates include: single choice, multiple choice, Likert, rating, number, date, open text, and a report-filter example.</p>
            <label className="label" htmlFor="import-file">Import file</label>
            <input id="import-file" name="import-file" type="file" accept=".xlsx,.xls,.csv,.docx,.txt,.json"
              onChange={(e) => loadImport(e.target.files?.[0])} />
            {importWarnings.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <Banner variant="warning">
                  <div>
                    <strong>Check these before saving</strong>
                    <ul>{importWarnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </div>
                </Banner>
              </div>
            )}
          </section>

          <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
            <h2>Questions <span className="badge badge--muted" style={{ marginLeft: 6 }}>{questionCount}</span></h2>
          </div>

          <div className="question-list">
            {questions.map((q, qi) => (
              <fieldset key={q.id} className={`question${q.isAttribute ? ' question--attribute' : ''}`}>
                <legend className="small muted" style={{ padding: 0 }}>Question {qi + 1}</legend>

                <div className="question__top">
                  <input id={`q-${q.id}-text`} name={`q-${q.id}-text`} type="text" placeholder="Question text" value={q.text} aria-label={`Question ${qi + 1} text`}
                    onChange={(e) => update(q.id, { text: e.target.value })}
                    style={{ fontSize: 16, fontWeight: 600 }} />
                </div>

                <div className="question__controls">
                  <select id={`q-${q.id}-type`} name={`q-${q.id}-type`} className="inline-select" value={q.type} aria-label={`Question ${qi + 1} type`}
                    onChange={(e) => changeType(q.id, e.target.value)}>
                    {Object.entries(TYPE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <label className="check" htmlFor={`q-${q.id}-required`}>
                    <input id={`q-${q.id}-required`} name={`q-${q.id}-required`} type="checkbox" checked={q.required}
                      onChange={(e) => update(q.id, { required: e.target.checked })} /> Required
                  </label>
                  <label className="check" htmlFor={`q-${q.id}-attr`} title="Shows this question as a filter on reports, for example department or age group.">
                    <input id={`q-${q.id}-attr`} name={`q-${q.id}-attr`} type="checkbox" checked={!!q.isAttribute}
                      onChange={(e) => update(q.id, { isAttribute: e.target.checked })} /> Use as report filter
                  </label>
                  <span className="spacer" />
                  <div className="question__actions">
                    <button className="btn btn--ghost btn--sm" onClick={() => move(q.id, -1)} disabled={qi === 0}>↑ Up</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => move(q.id, 1)} disabled={qi === questions.length - 1}>↓ Down</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => removeQuestion(q.id)} disabled={questions.length === 1}>Remove</button>
                  </div>
                </div>

                {SCALE.includes(q.type) && (
                  <div className="scale-range">
                    <span>Scale from</span>
                    <input id={`q-${q.id}-min`} name={`q-${q.id}-min`} type="number" value={q.min ?? 1} aria-label="Scale minimum"
                      onChange={(e) => update(q.id, { min: Number(e.target.value) })} />
                    <span>to</span>
                    <input id={`q-${q.id}-max`} name={`q-${q.id}-max`} type="number" value={q.max ?? 5} aria-label="Scale maximum"
                      onChange={(e) => update(q.id, { max: Number(e.target.value) })} />
                  </div>
                )}

                {CHOICE.includes(q.type) && (
                  <div className="options">
                    {q.options.map((o, idx) => (
                      <div key={o.value + idx} className="option-row">
                        <input type="text" value={o.label} aria-label={`Option ${idx + 1}`}
                          onChange={(e) => updateOption(q.id, idx, e.target.value)} />
                        <button className="btn btn--ghost btn--sm" onClick={() => removeOption(q.id, idx)}
                          disabled={q.options.length === 1} aria-label={`Delete option ${idx + 1}`}>
                          Delete
                        </button>
                      </div>
                    ))}
                    <div>
                      <button className="btn btn--sm" onClick={() => addOption(q.id)}>+ Add option</button>
                    </div>
                  </div>
                )}
              </fieldset>
            ))}
          </div>

          <div>
            <button className="btn" onClick={() => setQuestions((qs) => [...qs, newQuestion()])}>+ Add question</button>
          </div>

          <div className="card" style={{ position: 'sticky', bottom: 16, zIndex: 5, boxShadow: 'var(--shadow-md)' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="hint">
                {surveyId ? 'Changes are saved to this survey.' : 'Not saved yet.'}
              </span>
              <div className="row">
                <button className="btn" onClick={() => save(false)}>Save draft</button>
                <button className="btn btn--primary" onClick={() => save(true)}>Publish</button>
              </div>
            </div>
          </div>

          <section className="card">
            <div className="card__head">
              <div>
                <h2>Restore from a backup</h2>
                <p>Creates a new draft from a backup file. It never overwrites an existing survey.</p>
              </div>
            </div>
            <input type="file" accept=".json" onChange={(e) => restoreBackup(e.target.files?.[0])} />
          </section>

          {surveyId && (
            <section className="card card--danger">
              <div className="card__head">
                <div>
                  <h2>Backup and delete</h2>
                  <p>Deleting a survey permanently removes it and all of its responses. Download a backup first if you may need the data later.</p>
                </div>
              </div>
              <div className="row">
                <a href={apiUrl(`/api/surveys/${surveyId}/backup`)}><button className="btn">Download backup</button></a>
                {!deleteOpen && (
                  <button className="btn btn--danger-outline" onClick={() => setDeleteOpen(true)}>Delete survey…</button>
                )}
              </div>
              {deleteOpen && (
                <div className="stack" style={{ marginTop: 16, gap: 10 }}>
                  <span className="label">To confirm, type the survey title exactly: <strong>{title}</strong></span>
                  <input type="text" value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} />
                  <div className="row">
                    <button className="btn btn--danger" onClick={deleteSurvey} disabled={deleteConfirm !== title}>
                      Permanently delete
                    </button>
                    <button className="btn btn--ghost" onClick={() => { setDeleteOpen(false); setDeleteConfirm(''); }}>Cancel</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
        </>
        )}
      </main>
    </>
  );
}
