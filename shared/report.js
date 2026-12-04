// Pure aggregation over survey responses. No I/O, so it is easy to test and
// the same logic can run on the server (for API/CSV) or in the browser.
import { QUESTION_TYPES, CHOICE_TYPES } from './schema.js';

const SCALE_TYPES = [QUESTION_TYPES.LIKERT, QUESTION_TYPES.RATING];
const NUMERIC_TYPES = [...SCALE_TYPES, QUESTION_TYPES.NUMBER];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'it', 'for', 'on', 'with',
  'that', 'this', 'was', 'are', 'be', 'as', 'at', 'by', 'i', 'my', 'me', 'we', 'you',
  'they', 'but', 'not', 'so', 'if', 'from', 'have', 'has', 'had', 'do', 'does', 'did',
  'very', 'just', 'than', 'then', 'there', 'their', 'them', 'what', 'which', 'who',
]);

function median(sorted) {
  const n = sorted.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = (n, d = 2) => (n === null || Number.isNaN(n) ? null : Number(n.toFixed(d)));

// Keep only responses inside an optional date range and/or survey version.
// attrs: { [questionId]: value } for attribute questions (e.g. department = "Sales").
export function filterResponses(responses, { version, from, to, attrs = {} } = {}) {
  const attrEntries = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== '');
  return responses.filter((r) => {
    for (const [qid, want] of attrEntries) {
      const got = r.answers[qid];
      const list = Array.isArray(got) ? got.map(String) : [String(got ?? '')];
      if (!list.includes(String(want))) return false;
    }
    if (version !== undefined && version !== null && Number(r.survey_version) !== Number(version)) return false;
    const t = new Date(r.submitted_at).getTime();
    if (from && t < new Date(from).getTime()) return false;
    if (to && t > new Date(to).getTime() + 864e5 - 1) return false; // inclusive of the end day
    return true;
  });
}

function summariseChoice(question, responses) {
  const counts = Object.fromEntries(question.options.map((o) => [o.value, 0]));
  let answered = 0;
  for (const r of responses) {
    const v = r.answers[question.id];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    answered += 1;
    const picks = Array.isArray(v) ? v : [v];
    for (const p of picks) if (p in counts) counts[p] += 1;
  }
  const rows = question.options.map((o) => ({
    value: o.value,
    label: o.label,
    count: counts[o.value],
    percent: answered ? round((counts[o.value] / answered) * 100, 1) : 0,
  }));
  return { answered, rows };
}

function summariseNumeric(question, responses) {
  const values = responses
    .map((r) => r.answers[question.id])
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map(Number)
    .filter((n) => !Number.isNaN(n));
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);

  // Distribution: one bucket per integer value for scales, otherwise a count per distinct value.
  const dist = {};
  for (const v of values) dist[v] = (dist[v] || 0) + 1;

  return {
    answered: values.length,
    mean: values.length ? round(sum / values.length) : null,
    median: round(median(sorted)),
    min: sorted.length ? sorted[0] : null,
    max: sorted.length ? sorted[sorted.length - 1] : null,
    distribution: Object.entries(dist)
      .map(([value, count]) => ({ value: Number(value), count }))
      .sort((a, b) => a.value - b.value),
  };
}

// Simple keyword frequency for open text. Not theme clustering; that needs a model.
function summariseText(question, responses) {
  const texts = responses
    .map((r) => r.answers[question.id])
    .filter((v) => typeof v === 'string' && v.trim() !== '');
  const freq = {};
  for (const t of texts) {
    for (const w of t.toLowerCase().match(/[a-z']{3,}/g) || []) {
      if (STOPWORDS.has(w)) continue;
      freq[w] = (freq[w] || 0) + 1;
    }
  }
  const keywords = Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([word, count]) => ({ word, count }));
  return { answered: texts.length, keywords, responses: texts };
}

function summariseDate(question, responses) {
  const byMonth = {};
  let answered = 0;
  for (const r of responses) {
    const v = r.answers[question.id];
    if (!v) continue;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) continue;
    answered += 1;
    const key = d.toISOString().slice(0, 7);
    byMonth[key] = (byMonth[key] || 0) + 1;
  }
  return {
    answered,
    byMonth: Object.entries(byMonth).sort().map(([month, count]) => ({ month, count })),
  };
}

// Summary for one question over a set of responses.
export function summariseQuestion(question, responses) {
  const base = { id: question.id, text: question.text, type: question.type, isAttribute: !!question.isAttribute, total: responses.length };
  if (CHOICE_TYPES.includes(question.type)) return { ...base, ...summariseChoice(question, responses) };
  if (NUMERIC_TYPES.includes(question.type)) return { ...base, ...summariseNumeric(question, responses) };
  if (question.type === QUESTION_TYPES.TEXT) return { ...base, ...summariseText(question, responses) };
  if (question.type === QUESTION_TYPES.DATE) return { ...base, ...summariseDate(question, responses) };
  return base;
}

// Full report: one summary per question, plus overall counts.
export function buildReport(survey, responses, filters = {}) {
  const filtered = filterResponses(responses, filters);
  return {
    surveyId: survey.id,
    title: survey.title,
    filters,
    totalResponses: filtered.length,
    generatedAt: new Date().toISOString(),
    questions: survey.questions.map((q) => summariseQuestion(q, filtered)),
  };
}

// Cross-tab: counts of rowQuestion answers split by colQuestion answers.
// Works for choice questions (each option is a row/column). Multi-choice answers count once per selected option.
export function crossTab(survey, responses, rowId, colId, filters = {}) {
  const filtered = filterResponses(responses, filters);
  const rowQ = survey.questions.find((q) => q.id === rowId);
  const colQ = survey.questions.find((q) => q.id === colId);
  if (!rowQ || !colQ) throw new Error('Unknown question for cross-tab.');
  if (!CHOICE_TYPES.includes(rowQ.type) && !SCALE_TYPES.includes(rowQ.type)) {
    throw new Error('Cross-tab rows must be choice or scale questions.');
  }
  if (!CHOICE_TYPES.includes(colQ.type) && !SCALE_TYPES.includes(colQ.type)) {
    throw new Error('Cross-tab columns must be choice or scale questions.');
  }

  const keys = (q) => (CHOICE_TYPES.includes(q.type)
    ? q.options.map((o) => ({ key: o.value, label: o.label }))
    : Array.from({ length: (q.max ?? 5) - (q.min ?? 1) + 1 }, (_, i) => {
        const v = (q.min ?? 1) + i;
        return { key: String(v), label: String(v) };
      }));
  const valuesOf = (q, v) => {
    if (v === undefined || v === null || v === '') return [];
    return CHOICE_TYPES.includes(q.type) ? (Array.isArray(v) ? v : [v]).map(String) : [String(v)];
  };

  const rowKeys = keys(rowQ);
  const colKeys = keys(colQ);
  const cells = rowKeys.map(() => colKeys.map(() => 0));
  for (const r of filtered) {
    const rv = valuesOf(rowQ, r.answers[rowQ.id]);
    const cv = valuesOf(colQ, r.answers[colQ.id]);
    rv.forEach((rk) => {
      cv.forEach((ck) => {
        const i = rowKeys.findIndex((k) => k.key === rk);
        const j = colKeys.findIndex((k) => k.key === ck);
        if (i >= 0 && j >= 0) cells[i][j] += 1;
      });
    });
  }
  return {
    row: { id: rowQ.id, text: rowQ.text, labels: rowKeys.map((k) => k.label) },
    col: { id: colQ.id, text: colQ.text, labels: colKeys.map((k) => k.label) },
    cells,
  };
}

// Flatten responses into rows for CSV export (one column per question).
export function responsesToRows(survey, responses, filters = {}) {
  const filtered = filterResponses(responses, filters);
  const header = ['response_id', 'submitted_at', 'survey_version', ...survey.questions.map((q) => q.text || q.id)];
  const rows = filtered.map((r) => [
    r.id,
    new Date(r.submitted_at).toISOString(),
    r.survey_version,
    ...survey.questions.map((q) => {
      const v = r.answers[q.id];
      if (Array.isArray(v)) return v.join('; ');
      return v ?? '';
    }),
  ]);
  return { header, rows };
}
