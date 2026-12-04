import React, { useCallback, useEffect, useState } from 'react';
import { QUESTION_TYPES, CHOICE_TYPES } from '../../../shared/schema.js';
import { Topbar, Banner } from './ui.jsx';
import { apiUrl, apiFetchOptions } from '../config.js';

const SCALE_TYPES = [QUESTION_TYPES.LIKERT, QUESTION_TYPES.RATING];
const CROSSTAB_TYPES = [...CHOICE_TYPES, ...SCALE_TYPES];

const getJson = async (path) => {
  const res = await fetch(apiUrl(path), apiFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Request failed.');
  return body;
};

// A labelled horizontal bar: label, track with fill, and "count (percent)".
function BarRow({ label, percent, count, tone = 'blue' }) {
  return (
    <div className="bar-row">
      <div className="bar-row__label" title={label}>{label}</div>
      <div className="bar-track">
        <div className={`bar-fill${tone === 'green' ? ' bar-fill--green' : ''}`} style={{ width: `${percent}%` }} />
      </div>
      <div className="bar-row__value">{count} <span className="muted">({percent}%)</span></div>
    </div>
  );
}

function ThemePanel({ surveyId, question, filterQuery }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const run = (refresh) => {
    setLoading(true);
    setError('');
    getJson(`/api/surveys/${surveyId}/themes?question=${question.id}${refresh ? '&refresh=1' : ''}${filterQuery}`)
      .then(setResult)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  return (
    <div className="no-print" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
      {!result && (
        <button className="btn btn--sm" onClick={() => run(false)} disabled={loading}>
          {loading ? 'Grouping with AI…' : 'Group into themes with AI'}
        </button>
      )}
      {error && <div style={{ marginTop: 10 }}><Banner variant="error">{error}</Banner></div>}
      {result && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row small muted">
            <span>Analysed {result.analysed} answers{result.truncated ? ' (first 300 only)' : ''}{result.cached ? ' · from cache' : ''}</span>
            <button className="btn btn--ghost btn--sm" onClick={() => run(true)}>Re-run</button>
          </div>
          {result.themes.length === 0 && <p className="muted small">No clear themes found.</p>}
          {result.themes.map((t) => (
            <div key={t.name} className="theme">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="theme__name">{t.name}</span>
                <span className="badge">{t.count}</span>
              </div>
              <div className="small muted" style={{ marginTop: 2 }}>{t.description}</div>
              {t.examples.map((ex, i) => <div key={i} className="quote">“{ex}”</div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionSummary({ q, surveyId, filterQuery }) {
  const heading = <h2 className="q-summary__title">{q.text || 'Untitled question'}</h2>;
  const meta = <div className="q-summary__meta">{q.answered ?? q.total} answered of {q.total}</div>;

  if (CHOICE_TYPES.includes(q.type)) {
    return (
      <section className="card q-summary">
        {heading}{meta}
        <div className="bars">
          {q.rows.map((r) => <BarRow key={r.value} label={r.label} percent={r.percent} count={r.count} />)}
        </div>
      </section>
    );
  }

  if (SCALE_TYPES.includes(q.type) || q.type === QUESTION_TYPES.NUMBER) {
    const maxCount = Math.max(1, ...q.distribution.map((d) => d.count));
    return (
      <section className="card q-summary">
        {heading}{meta}
        <div className="kv">
          <span>Mean <b>{q.mean ?? '–'}</b></span>
          <span>Median <b>{q.median ?? '–'}</b></span>
          <span>Min <b>{q.min ?? '–'}</b></span>
          <span>Max <b>{q.max ?? '–'}</b></span>
        </div>
        <div className="bars">
          {q.distribution.map((d) => (
            <BarRow key={d.value} label={String(d.value)} percent={Math.round((d.count / maxCount) * 100)} count={d.count} tone="green" />
          ))}
        </div>
      </section>
    );
  }

  if (q.type === QUESTION_TYPES.TEXT) {
    return (
      <section className="card q-summary">
        {heading}{meta}
        {q.keywords.length > 0 && (
          <div>
            <div className="small muted" style={{ marginBottom: 6 }}>Frequent words</div>
            <div className="words">
              {q.keywords.map((k) => <span key={k.word} className="badge badge--muted">{k.word} · {k.count}</span>)}
            </div>
          </div>
        )}
        <details>
          <summary>Show all {q.responses.length} responses</summary>
          <ul>{q.responses.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </details>
        {q.responses.length > 0 && <ThemePanel surveyId={surveyId} question={q} filterQuery={filterQuery} />}
      </section>
    );
  }

  if (q.type === QUESTION_TYPES.DATE) {
    const max = Math.max(1, ...q.byMonth.map((m) => m.count));
    return (
      <section className="card q-summary">
        {heading}{meta}
        <div className="bars">
          {q.byMonth.map((m) => <BarRow key={m.month} label={m.month} percent={Math.round((m.count / max) * 100)} count={m.count} />)}
        </div>
      </section>
    );
  }

  return <section className="card">{heading}</section>;
}

function CrossTab({ surveyId, questions, filterQuery }) {
  const eligible = questions.filter((q) => CROSSTAB_TYPES.includes(q.type));
  const [row, setRow] = useState('');
  const [col, setCol] = useState('');
  const [table, setTable] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!row || !col) { setTable(null); return; }
    getJson(`/api/surveys/${surveyId}/crosstab?row=${row}&col=${col}${filterQuery}`)
      .then((t) => { setTable(t); setError(''); })
      .catch((err) => setError(err.message));
  }, [row, col, filterQuery, surveyId]);

  if (eligible.length < 2) return null;

  return (
    <section className="card">
      <div className="card__head">
        <div>
          <h2>Cross-tabulation</h2>
          <p>See how answers to one question split across another.</p>
        </div>
      </div>
      <div className="filters" style={{ marginBottom: 14 }}>
        <label className="field" htmlFor="crosstab-row">
          <span>Rows</span>
          <select id="crosstab-row" name="crosstab-row" value={row} onChange={(e) => setRow(e.target.value)}>
            <option value="">Choose a question</option>
            {eligible.map((q) => <option key={q.id} value={q.id}>{q.text}</option>)}
          </select>
        </label>
        <label className="field" htmlFor="crosstab-col">
          <span>Columns</span>
          <select id="crosstab-col" name="crosstab-col" value={col} onChange={(e) => setCol(e.target.value)}>
            <option value="">Choose a question</option>
            {eligible.map((q) => <option key={q.id} value={q.id}>{q.text}</option>)}
          </select>
        </label>
      </div>
      {error && <Banner variant="error">{error}</Banner>}
      {table && (
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>{table.row.text} / {table.col.text}</th>
                {table.col.labels.map((l) => <th key={l}>{l}</th>)}
              </tr>
            </thead>
            <tbody>
              {table.cells.map((cells, i) => (
                <tr key={i}>
                  <td>{table.row.labels[i]}</td>
                  {cells.map((c, j) => <td key={j}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ResponseList({ surveyId, questions, onChanged }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    getJson(`/api/surveys/${surveyId}/responses`).then(setRows).catch((err) => setError(err.message));
  }, [surveyId]);

  useEffect(() => { load(); }, [load]);

  const remove = async (rid) => {
    if (!window.confirm('Delete this response? This cannot be undone.')) return;
    const res = await fetch(apiUrl(`/api/surveys/${surveyId}/responses/${rid}`), apiFetchOptions({ method: 'DELETE' }));
    if (!res.ok) { setError('Could not delete that response.'); return; }
    load();
    onChanged();
  };

  if (error) return <Banner variant="error">{error}</Banner>;
  if (!rows) return null;

  return (
    <section className="card no-print">
      <div className="card__head">
        <div>
          <h2>Responses ({rows.length})</h2>
          <p>Individual answers. Delete a response if it is spam or a mistake.</p>
        </div>
      </div>
      {rows.length === 0 && <p className="muted small">No responses yet.</p>}
      {rows.slice(0, 100).map((r) => (
        <div key={r.id} className="response">
          <div className="response__head">
            <span>{new Date(r.submitted_at).toLocaleString()} · version {r.survey_version}</span>
            <button className="btn btn--ghost btn--sm" onClick={() => remove(r.id)}>Delete</button>
          </div>
          <dl>
            {questions.map((q) => {
              const v = r.answers[q.id];
              if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return null;
              // Show option labels (not stored codes) for choice questions.
              const labelOf = (value) => (q.rows ? (q.rows.find((o) => o.value === value)?.label ?? String(value)) : String(value));
              const shown = Array.isArray(v) ? v.map(labelOf).join(', ') : labelOf(v);
              return (
                <React.Fragment key={q.id}>
                  <dt>{q.text}</dt>
                  <dd>{shown}</dd>
                </React.Fragment>
              );
            })}
          </dl>
        </div>
      ))}
      {rows.length > 100 && <p className="muted small" style={{ marginTop: 8 }}>Showing the first 100. Export CSV for all.</p>}
    </section>
  );
}

export default function Report({ surveyId, onBack }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [attrs, setAttrs] = useState({});
  const [reloadKey, setReloadKey] = useState(0);

  const filterQuery = [
    version && `&version=${version}`,
    from && `&from=${from}`,
    to && `&to=${to}`,
    ...Object.entries(attrs).filter(([, v]) => v).map(([k, v]) => `&attr_${k}=${encodeURIComponent(v)}`),
  ].filter(Boolean).join('');

  useEffect(() => {
    getJson(`/api/surveys/${surveyId}/report?1=1${filterQuery}`)
      .then((b) => { setReport(b); setError(''); })
      .catch((err) => setError(err.message));
  }, [surveyId, filterQuery, reloadKey]);

  const attributeQuestions = report ? report.questions.filter((q) => q.isAttribute && CHOICE_TYPES.includes(q.type)) : [];
  const anyFilter = version || from || to || Object.values(attrs).some(Boolean);

  return (
    <>
      <Topbar>
        <button className="btn btn--ghost" onClick={onBack}>← Back to builder</button>
      </Topbar>

      <main className="page">
        {error && <Banner variant="error">{error}</Banner>}
        {!report && !error && <p className="muted">Loading report…</p>}

        {report && (
          <>
            <div className="page-head">
              <div>
                <h1>{report.title}</h1>
                <p>
                  {report.totalResponses} responses
                  {report.filters.version ? ` · version ${report.filters.version}` : ` · all versions (current: ${report.currentVersion})`}
                  {report.filters.from || report.filters.to ? ` · ${report.filters.from || 'start'} to ${report.filters.to || 'today'}` : ''}
                </p>
              </div>
              <div className="row no-print">
                <a className="btn" href={apiUrl(`/api/surveys/${surveyId}/export.csv?1=1${filterQuery}`)}>CSV</a>
                <a className="btn" href={apiUrl(`/api/surveys/${surveyId}/report.pdf?1=1${filterQuery}`)}>PDF</a>
                <a className="btn" href={apiUrl(`/api/surveys/${surveyId}/backup`)}>Backup</a>
                <button className="btn" onClick={() => window.print()}>Print</button>
              </div>
            </div>

            <div className="stats">
              <div className="stat">
                <div className="stat__label">Responses</div>
                <div className="stat__value">{report.totalResponses}</div>
              </div>
              <div className="stat">
                <div className="stat__label">Questions</div>
                <div className="stat__value">{report.questions.length}</div>
              </div>
              <div className="stat">
                <div className="stat__label">Version</div>
                <div className="stat__value">{report.filters.version ? report.filters.version : `Current (${report.currentVersion})`}</div>
              </div>
            </div>

            <section className="card no-print" style={{ marginBottom: 16 }}>
              <div className="filters">
                <label className="field">
                  <span>Version</span>
                  <select value={version} onChange={(e) => setVersion(e.target.value)}>
                    <option value="">All versions</option>
                    {Array.from({ length: report.currentVersion }, (_, i) => i + 1).map((v) => (
                      <option key={v} value={v}>Version {v}{v === report.currentVersion ? ' (current)' : ''}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>From</span>
                  <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className="field">
                  <span>To</span>
                  <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
                {attributeQuestions.map((q) => (
                  <label key={q.id} className="field">
                    <span>{q.text}</span>
                    <select value={attrs[q.id] || ''} onChange={(e) => setAttrs({ ...attrs, [q.id]: e.target.value })}>
                      <option value="">Everyone</option>
                      {q.rows.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  </label>
                ))}
                {anyFilter && (
                  <button className="btn btn--ghost" onClick={() => { setVersion(''); setFrom(''); setTo(''); setAttrs({}); }}>
                    Clear filters
                  </button>
                )}
              </div>
            </section>

            {report.totalResponses === 0 && (
              <Banner variant="info">No responses match these filters yet.</Banner>
            )}

            <div className="stack" style={{ marginTop: report.totalResponses === 0 ? 16 : 0 }}>
              {report.questions.map((q) => <QuestionSummary key={q.id} q={q} surveyId={surveyId} filterQuery={filterQuery} />)}

              <div className="no-print">
                <CrossTab surveyId={surveyId} questions={report.questions} filterQuery={filterQuery} />
              </div>

              <ResponseList
                surveyId={surveyId}
                questions={report.questions}
                onChanged={() => setReloadKey((k) => k + 1)}
              />
            </div>
          </>
        )}
      </main>
    </>
  );
}
