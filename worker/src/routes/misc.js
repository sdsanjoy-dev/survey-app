import { Hono } from 'hono';
import { requireUser } from '../lib/auth.js';

const misc = new Hono();

function templateRows() {
  return [
    { question: 'Which department are you in?', type: 'single_choice', options: 'Sales|Support|Billing|Operations', required: 'yes', min: '', max: '', filter: 'yes' },
    { question: 'How satisfied are you with our service?', type: 'likert', options: '', required: 'yes', min: '1', max: '5', filter: '' },
    { question: 'Which channels did you use? (Select all that apply)', type: 'multi_choice', options: 'Website|Phone|Email|In person', required: 'no', min: '', max: '', filter: '' },
    { question: 'How likely are you to recommend us?', type: 'rating', options: '', required: 'yes', min: '0', max: '10', filter: '' },
    { question: 'How many times did you contact us last month?', type: 'number', options: '', required: 'no', min: '0', max: '50', filter: '' },
    { question: 'When did you last contact us?', type: 'date', options: '', required: 'no', min: '', max: '', filter: '' },
    { question: 'What could we improve?', type: 'text', options: '', required: 'no', min: '', max: '', filter: '' },
  ];
}

misc.get('/api/import/template.:format', requireUser(), (c) => {
  const format = c.req.param('format').toLowerCase();
  const rows = templateRows();
  if (format === 'csv') {
    const header = ['question', 'type', 'options', 'required', 'min', 'max', 'filter'];
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [header, ...rows.map((r) => header.map((h) => esc(r[h])))].map((r) => r.join(',')).join('\n');
    return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="survey-questionnaire-template.csv"' } });
  }
  if (format === 'json') {
    const body = { title: 'Customer Feedback Survey (Template)', questions: rows.map((r) => ({ text: r.question, type: r.type, ...(r.options ? { options: r.options.split('|') } : {}), ...(r.required === 'yes' ? { required: true } : {}), ...(r.min !== '' ? { min: Number(r.min) } : {}), ...(r.max !== '' ? { max: Number(r.max) } : {}), ...(r.filter === 'yes' ? { isAttribute: true } : {}) })) };
    return new Response(JSON.stringify(body, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="survey-questionnaire-template.json"' } });
  }
  if (format === 'txt') {
    const lines = ['Title: Customer Feedback Survey (Template)'];
    rows.forEach((r, i) => {
      const tags = [];
      if (r.required === 'yes') tags.push('[required]');
      if (r.filter === 'yes') tags.push('[filter]');
      if (r.type === 'multi_choice') tags.push('[select all]');
      if (r.type === 'likert') tags.push(`[scale ${r.min}-${r.max}]`);
      if (r.type === 'rating') tags.push(`[rating ${r.min}-${r.max}]`);
      if (r.type === 'number') tags.push('[number]');
      if (r.type === 'date') tags.push('[date]');
      if (r.type === 'text') tags.push('[text]');
      lines.push(`${i + 1}. ${r.question}${tags.length ? ' ' + tags.join(' ') : ''}`);
      if (r.options) r.options.split('|').forEach((o, j) => lines.push(`${String.fromCharCode(97 + j)}) ${o}`));
    });
    return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="survey-questionnaire-template.txt"' } });
  }
  return c.json({ error: 'Unsupported template format. Use csv, json, or txt.' }, 400);
});

misc.post('/api/import', requireUser(), async (c) => {
  return c.json({ error: 'Import is not yet available on the Worker runtime. Use the Node server or CSV/JSON import after worker import module is completed.' }, 501);
});

export default misc;
