import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import mammoth from 'mammoth';
import crypto from 'node:crypto';
import { QUESTION_TYPES } from '../../shared/schema.js';

// Every parser returns { title, questions, warnings } with questions in the
// shared schema shape. Warnings flag anything the user should check in preview.

const TYPE_ALIASES = {
  'single': QUESTION_TYPES.SINGLE_CHOICE, 'single choice': QUESTION_TYPES.SINGLE_CHOICE,
  'single_choice': QUESTION_TYPES.SINGLE_CHOICE, 'radio': QUESTION_TYPES.SINGLE_CHOICE,
  'multi': QUESTION_TYPES.MULTI_CHOICE, 'multiple': QUESTION_TYPES.MULTI_CHOICE,
  'multiple choice': QUESTION_TYPES.MULTI_CHOICE, 'multi_choice': QUESTION_TYPES.MULTI_CHOICE,
  'checkbox': QUESTION_TYPES.MULTI_CHOICE,
  'likert': QUESTION_TYPES.LIKERT, 'scale': QUESTION_TYPES.LIKERT,
  'rating': QUESTION_TYPES.RATING, 'stars': QUESTION_TYPES.RATING,
  'text': QUESTION_TYPES.TEXT, 'open': QUESTION_TYPES.TEXT, 'open text': QUESTION_TYPES.TEXT,
  'number': QUESTION_TYPES.NUMBER, 'numeric': QUESTION_TYPES.NUMBER,
  'date': QUESTION_TYPES.DATE,
};

const newId = () => crypto.randomUUID();

function normaliseType(raw, hasOptions) {
  const key = String(raw || '').trim().toLowerCase();
  if (TYPE_ALIASES[key]) return TYPE_ALIASES[key];
  if (!key) return hasOptions ? QUESTION_TYPES.SINGLE_CHOICE : QUESTION_TYPES.TEXT;
  return null;
}

function makeOptions(list) {
  return list.map((label, i) => ({ value: `option_${i + 1}`, label: String(label).trim() }));
}

const yes = (v) => ['yes', 'y', 'true', '1', 'required'].includes(String(v || '').trim().toLowerCase());

// Build one question from parsed fields, collecting warnings.
function buildQuestion({ text, type, options = [], required = false, min, max, isAttribute = false }, warnings, where) {
  const hasOptions = options.length > 0;
  let resolved = normaliseType(type, hasOptions);
  if (!resolved) {
    warnings.push(`${where}: unknown type "${type}", defaulted to ${hasOptions ? 'single choice' : 'open text'}.`);
    resolved = hasOptions ? QUESTION_TYPES.SINGLE_CHOICE : QUESTION_TYPES.TEXT;
  }
  if (!text) warnings.push(`${where}: question text is empty.`);
  const q = { id: newId(), type: resolved, text: text || '', required: !!required };
  if (isAttribute) q.isAttribute = true;
  if ([QUESTION_TYPES.SINGLE_CHOICE, QUESTION_TYPES.MULTI_CHOICE].includes(resolved)) {
    if (!hasOptions) warnings.push(`${where}: choice question has no options.`);
    q.options = makeOptions(options.length ? options : ['Option 1']);
  }
  if (resolved === QUESTION_TYPES.LIKERT || resolved === QUESTION_TYPES.RATING || resolved === QUESTION_TYPES.NUMBER) {
    if (min !== undefined && min !== '') q.min = Number(min);
    if (max !== undefined && max !== '') q.max = Number(max);
  }
  return q;
}

// Excel / CSV. Columns (header row, case-insensitive): question, type, options, required, min, max.
// Options are separated by "|" or ";".
export async function parseTable(buffer, filename) {
  const warnings = [];
  let rows;
  if (/\.csv$/i.test(filename)) {
    rows = Papa.parse(buffer.toString('utf8'), { header: true, skipEmptyLines: true }).data;
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) return { title: null, questions: [], warnings: ['The workbook has no sheets.'] };
    const headers = [];
    ws.getRow(1).eachCell((cell, col) => { headers[col] = String(cell.text || '').trim(); });
    rows = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj = {};
      headers.forEach((h, col) => { if (h) obj[h] = row.getCell(col).text ?? ''; });
      if (Object.values(obj).some((v) => String(v).trim() !== '')) rows.push(obj);
    });
  }
  const norm = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.trim().toLowerCase(), v]));

  const questions = rows.map(norm).map((r, i) => {
    const opts = String(r.options || '').split(/[|;]/).map((s) => s.trim()).filter(Boolean);
    return buildQuestion({
      text: String(r.question || r.text || '').trim(),
      type: r.type,
      options: opts,
      required: yes(r.required),
      min: r.min,
      max: r.max,
      isAttribute: yes(r.filter || r.is_attribute || r.attribute || r.report_filter),
    }, warnings, `Row ${i + 2}`);
  }).filter((q) => q.text || q.options?.length);

  if (questions.length === 0) warnings.push('No questions found. Check the header row has a "question" column.');
  return { title: null, questions, warnings };
}

// Word (.docx) and plain text share one structure:
//   1. Question text            (numbered line starts a question)
//   a) Option                   (lettered or dash lines are options)
//   [multi] / [scale 1-7] / [required] / [text] / [number] / [date] tags on the question line
//   Lines like "Survey title: ..." set the title.
export function parseOutline(text) {
  const warnings = [];
  let title = null;
  const questions = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const { tags, ...rest } = current;
    questions.push(buildQuestion({
      ...rest,
      type: tags.type,
      required: tags.required,
      min: tags.min,
      max: tags.max,
      isAttribute: tags.isAttribute,
    }, warnings, `Question ${questions.length + 1}`));
    current = null;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    const titleMatch = line.match(/^(survey\s+)?title\s*:\s*(.+)$/i);
    if (titleMatch) { title = titleMatch[2].trim(); continue; }

    const qMatch = line.match(/^(\d+)[.)]\s+(.+)$/);
    if (qMatch) {
      flush();
      const body = qMatch[2];
      const tags = { type: null, required: false, isAttribute: false };
      let clean = body.replace(/\[(.*?)\]/g, (_, tag) => {
        const t = tag.trim().toLowerCase();
        if (t === 'required') tags.required = true;
        else if (t === 'filter' || t === 'attribute' || t === 'report filter') tags.isAttribute = true;
        else if (t === 'multi' || t === 'select all') tags.type = QUESTION_TYPES.MULTI_CHOICE;
        else if (t === 'text' || t === 'open') tags.type = QUESTION_TYPES.TEXT;
        else if (t === 'number') tags.type = QUESTION_TYPES.NUMBER;
        else if (t === 'date') tags.type = QUESTION_TYPES.DATE;
        else if (t.startsWith('rating')) {
          tags.type = QUESTION_TYPES.RATING;
          const r = t.match(/(\d+)\s*[-to ]+\s*(\d+)/);
          if (r) { tags.min = Number(r[1]); tags.max = Number(r[2]); }
        }
        else if (t.startsWith('scale') || t.startsWith('likert')) {
          tags.type = QUESTION_TYPES.LIKERT;
          const r = t.match(/(\d+)\s*[-to ]+\s*(\d+)/);
          if (r) { tags.min = Number(r[1]); tags.max = Number(r[2]); }
        }
        return '';
      }).trim();
      current = { text: clean, options: [], tags };
      continue;
    }

    const optMatch = line.match(/^(?:[a-zA-Z][.)]|[-*•])\s+(.+)$/);
    if (optMatch && current) {
      current.options.push(optMatch[1]);
      continue;
    }

    // Continuation of the current question text.
    if (current && current.options.length === 0) {
      current.text += ' ' + line;
    } else {
      warnings.push(`Ignored line: "${line.slice(0, 60)}"`);
    }
  }
  flush();

  if (questions.length === 0) warnings.push('No numbered questions found. Start each question with "1." or "1)".');
  return { title, questions, warnings };
}

export async function parseDocx(buffer) {
  const { value } = await mammoth.extractRawText({ buffer });
  return parseOutline(value);
}

// JSON: either { title, questions: [...] } or a bare array of questions.
// Accepts the shared schema shape directly.
export function parseJson(text) {
  const warnings = [];
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { title: null, questions: [], warnings: ['File is not valid JSON.'] };
  }
  const list = Array.isArray(data) ? data : data.questions || [];
  const questions = list.map((q, i) => {
    const hasOptions = Array.isArray(q.options) && q.options.length > 0;
    const known = normaliseType(q.type, hasOptions);
    const type = known || (hasOptions ? QUESTION_TYPES.SINGLE_CHOICE : QUESTION_TYPES.TEXT);
    if (!known && q.type) {
      warnings.push(`Question ${i + 1}: unknown type "${q.type}", set to ${hasOptions ? 'single choice' : 'open text'}.`);
    }
    const options = (q.options || []).map((o) => (typeof o === 'string' ? o : o.label));
    return buildQuestion({
      text: q.text, type, options, required: q.required, min: q.min, max: q.max, isAttribute: !!q.isAttribute,
    }, warnings, `Question ${i + 1}`);
  });
  return { title: Array.isArray(data) ? null : data.title || null, questions, warnings };
}

export async function parseUpload(buffer, filename) {
  const name = filename.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls') || name.endsWith('.csv')) {
    return await parseTable(buffer, filename);
  }
  if (name.endsWith('.docx')) return parseDocx(buffer);
  if (name.endsWith('.txt')) return parseOutline(buffer.toString('utf8'));
  if (name.endsWith('.json')) return parseJson(buffer.toString('utf8'));
  throw new Error('Unsupported file type. Use .xlsx, .csv, .docx, .txt, or .json.');
}
