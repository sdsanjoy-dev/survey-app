import React, { useEffect, useRef, useState } from 'react';
import { QUESTION_TYPES } from '../../../shared/schema.js';
import { Banner } from './ui.jsx';
import { apiUrl, apiFetchOptions } from '../config.js';

// One question. Native inputs stay visible (for keyboard and screen readers); CSS styles them as pills.
function Field({ q, value, onChange, error }) {
  let input = null;
  switch (q.type) {
    case QUESTION_TYPES.SINGLE_CHOICE:
      input = (
        <div className="choices">
          {q.options.map((o) => (
            <label key={o.value} className="choice" htmlFor={`${q.id}-${o.value}`}>
              <input id={`${q.id}-${o.value}`} type="radio" name={q.id} checked={value === o.value} onChange={() => onChange(o.value)} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      );
      break;

    case QUESTION_TYPES.MULTI_CHOICE: {
      const selected = Array.isArray(value) ? value : [];
      input = (
        <div className="choices">
          {q.options.map((o) => (
            <label key={o.value} className="choice" htmlFor={`${q.id}-${o.value}`}>
              <input
                id={`${q.id}-${o.value}`}
                name={`${q.id}[]`}
                type="checkbox"
                checked={selected.includes(o.value)}
                onChange={(e) =>
                  onChange(e.target.checked
                    ? [...selected, o.value]
                    : selected.filter((v) => v !== o.value))
                }
              />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      );
      break;
    }

    case QUESTION_TYPES.LIKERT:
    case QUESTION_TYPES.RATING: {
      const min = q.min ?? 1;
      const max = q.max ?? 5;
      input = (
        <div className="choices choices--scale" role="radiogroup" aria-label={q.text}>
          {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
            <label key={n} className="choice choice--scale" htmlFor={`${q.id}-${n}`}>
              <input id={`${q.id}-${n}`} type="radio" name={q.id} checked={value === n} onChange={() => onChange(n)} />
              <span>{n}</span>
            </label>
          ))}
        </div>
      );
      break;
    }

    case QUESTION_TYPES.TEXT:
      input = (
        <textarea
          id={q.id}
          name={q.id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          rows={4}
          placeholder="Type your answer"
        />
      );
      break;

    case QUESTION_TYPES.NUMBER:
      input = (
        <input
          id={q.id}
          name={q.id}
          type="number"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
          style={{ maxWidth: 180 }}
        />
      );
      break;

    case QUESTION_TYPES.DATE:
      input = (
        <input id={q.id} name={q.id} type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value)} style={{ maxWidth: 220 }} />
      );
      break;

    default:
      input = <p className="hint">This question type is not supported.</p>;
  }

  return (
    <div className="q">
      <div className="q__label">
        {q.text || 'Untitled question'}
        {q.required && <span className="q__req" aria-hidden="true"> *</span>}
      </div>
      {input}
      {error && <Banner variant="error">{error}</Banner>}
    </div>
  );
}

export default function RespondentForm({ surveyId }) {
  const [survey, setSurvey] = useState(null);
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [state, setState] = useState('loading'); // loading | ready | submitting | done | error
  const [message, setMessage] = useState('');
  const [startedAt] = useState(() => Date.now());
  const [siteKey, setSiteKey] = useState(null);
  const [token, setToken] = useState('');
  const [formError, setFormError] = useState('');
  const [consent, setConsent] = useState(false);
  const widgetRef = useRef(null);
  const widgetIdRef = useRef(null);
  const [website, setWebsite] = useState(''); // honeypot: hidden from people, filled by bots

  useEffect(() => {
    fetch(apiUrl(`/api/public/surveys/${surveyId}`), apiFetchOptions())
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json()).error);
        return res.json();
      })
      .then((data) => {
        setSurvey(data);
        setState('ready');
      })
      .catch((err) => {
        setMessage(err.message);
        setState('error');
      });
  }, [surveyId]);

  // Load the Turnstile widget if the server has a site key configured.
  useEffect(() => {
    fetch(apiUrl('/api/config'), apiFetchOptions()).then((r) => r.json()).then((c) => { if (c.turnstileSiteKey) setSiteKey(c.turnstileSiteKey); }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!siteKey) return undefined;
    if (!document.querySelector('script[data-turnstile]')) {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
      script.async = true;
      script.defer = true;
      script.dataset.turnstile = 'true';
      document.head.appendChild(script);
    }
    const timer = setInterval(() => {
      if (window.turnstile && widgetRef.current && widgetIdRef.current === null) {
        clearInterval(timer);
        widgetIdRef.current = window.turnstile.render(widgetRef.current, {
          sitekey: siteKey,
          callback: (t) => { setToken(t); setFormError(''); },
          'expired-callback': () => setToken(''),
          'error-callback': () => setToken(''),
        });
      }
    }, 200);
    return () => clearInterval(timer);
  }, [siteKey]);

  const resetTurnstile = () => {
    setToken('');
    if (window.turnstile && widgetIdRef.current !== null) window.turnstile.reset(widgetIdRef.current);
  };

  const setAnswer = (id, value) => {
    setAnswers((a) => ({ ...a, [id]: value }));
    setErrors((e) => ({ ...e, [id]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (survey?.consentText && !consent) {
      setFormError('Please confirm the consent statement before submitting.');
      return;
    }
    if (siteKey && !token) {
      setFormError('Please complete the verification below.');
      return;
    }
    setFormError('');
    setState('submitting');
    const res = await fetch(apiUrl(`/api/public/surveys/${surveyId}/responses`), apiFetchOptions({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers, startedAt, website, turnstileToken: token, consent }),
    }));
    if (res.status === 422) {
      const body = await res.json();
      setErrors(body.errors || {});
      setFormError(body.error || '');
      if (siteKey) resetTurnstile();
      setState('ready');
      return;
    }
    if (!res.ok) {
      setMessage('Something went wrong. Please try again.');
      setState('error');
      return;
    }
    setState('done');
  };

  if (state === 'loading') {
    return (
      <div className="survey-wrap">
        <div className="survey-card centered-state" style={{ minHeight: 320 }}>
          <p>Loading…</p>
        </div>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="survey-wrap">
        <div className="survey-card centered-state" style={{ minHeight: 320 }}>
          <h1>Survey unavailable</h1>
          <p style={{ marginTop: 8 }}>{message}</p>
        </div>
      </div>
    );
  }

  if (state === 'done') {
    return (
      <div className="survey-wrap">
        <div className="survey-card centered-state" style={{ minHeight: 320 }}>
          <div style={{ fontSize: 40, lineHeight: 1 }} aria-hidden="true">✓</div>
          <h1 style={{ marginTop: 12 }}>Thank you</h1>
          <p style={{ marginTop: 8 }}>Thank you. Your response has been recorded.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="survey-wrap">
      <form onSubmit={submit} className="survey-card">
        <h1>{survey.title}</h1>
        <p className="survey-card__intro">Fields marked <span className="q__req">*</span> are required.</p>

        <div className="survey-form">
          {survey.questions.map((q) => (
            <Field
              key={q.id}
              q={q}
              value={answers[q.id]}
              onChange={(v) => setAnswer(q.id, v)}
              error={errors[q.id]}
            />
          ))}
        </div>

        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
          <label htmlFor="survey-website">Website<input id="survey-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
        </div>

        <div className="survey-form" style={{ marginTop: 26 }}>
          {survey.consentText && (
            <label className="consent" htmlFor="survey-consent">
              <input id="survey-consent" name="survey-consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>{survey.consentText}</span>
            </label>
          )}
          {siteKey && <div ref={widgetRef} />}
          {formError && <Banner variant="error">{formError}</Banner>}
        </div>

        <div className="survey-footer" style={{ marginTop: 22 }}>
          <span />
          <button type="submit" className="btn btn--primary" disabled={state === 'submitting'}>
            {state === 'submitting' ? 'Submitting…' : 'Submit'}
          </button>
        </div>
      </form>
    </div>
  );
}
