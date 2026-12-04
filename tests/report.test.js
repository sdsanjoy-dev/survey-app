import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, crossTab, filterResponses } from '../shared/report.js';
import { parseOutline, parseJson } from '../server/src/import.js';

const survey = {
  id: 's1',
  title: 'Test',
  questions: [
    { id: 'sat', type: 'likert', text: 'Satisfaction', min: 1, max: 5 },
    { id: 'meal', type: 'single_choice', text: 'Meal', options: [{ value: 'b', label: 'Breakfast' }, { value: 'l', label: 'Lunch' }] },
    { id: 'dept', type: 'single_choice', text: 'Dept', isAttribute: true, options: [{ value: 'ops', label: 'Ops' }, { value: 'hr', label: 'HR' }] },
    { id: 'note', type: 'text', text: 'Comments' },
  ],
};
const responses = [
  { id: 'r1', survey_version: 1, submitted_at: '2026-01-05T10:00:00Z', answers: { sat: 5, meal: 'l', dept: 'ops', note: 'great food, great service' } },
  { id: 'r2', survey_version: 1, submitted_at: '2026-01-10T10:00:00Z', answers: { sat: 3, meal: 'l', dept: 'hr', note: 'food was cold' } },
  { id: 'r3', survey_version: 2, submitted_at: '2026-02-01T10:00:00Z', answers: { sat: 1, meal: 'b', dept: 'ops', note: 'great tea' } },
];

test('scale mean and median are correct', () => {
  const r = buildReport(survey, responses);
  const sat = r.questions[0];
  assert.equal(sat.mean, 3);
  assert.equal(sat.median, 3);
  assert.equal(sat.answered, 3);
});

test('choice percentages use answered count as denominator', () => {
  const r = buildReport(survey, responses);
  const meal = r.questions[1];
  assert.deepEqual(meal.rows.map((x) => x.count), [1, 2]);
  assert.equal(meal.rows[1].percent, 66.7);
});

test('attribute filter narrows responses', () => {
  const r = buildReport(survey, responses, { attrs: { dept: 'ops' } });
  assert.equal(r.totalResponses, 2);
});

test('version filter keeps only that version', () => {
  assert.equal(filterResponses(responses, { version: 2 }).length, 1);
  assert.equal(filterResponses(responses, { version: 1 }).length, 2);
});

test('date range is inclusive of end day', () => {
  assert.equal(filterResponses(responses, { from: '2026-01-10', to: '2026-01-10' }).length, 1);
});

test('keyword frequency ignores stopwords', () => {
  const r = buildReport(survey, responses);
  const text = r.questions[3];
  assert.equal(text.keywords[0].word, 'great');
  assert.equal(text.keywords[0].count, 3);
  assert.ok(!text.keywords.some((k) => k.word === 'was'));
});

test('cross-tab counts pairs', () => {
  const t = crossTab(survey, responses, 'sat', 'meal');
  assert.deepEqual(t.cells[4], [0, 1]); // sat=5 (row) with Lunch (col): r1 only
});

test('cross-tab rejects text questions', () => {
  assert.throws(() => crossTab(survey, responses, 'note', 'meal'), /choice or scale/);
});

test('outline parser reads tags and options', () => {
  const r = parseOutline('1. Pick [required]\na) Yes\nb) No\n2. Rate [scale 1-7]');
  assert.equal(r.questions[0].required, true);
  assert.equal(r.questions[0].options.length, 2);
  assert.equal(r.questions[1].type, 'likert');
  assert.equal(r.questions[1].max, 7);
});

test('json parser keeps options for unknown types', () => {
  const r = parseJson(JSON.stringify({ questions: [{ text: 'Colour', type: 'mystery', options: ['Red', 'Blue'] }] }));
  assert.equal(r.questions[0].type, 'single_choice');
  assert.equal(r.questions[0].options.length, 2);
});
