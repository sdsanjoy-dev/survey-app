import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseUpload } from '../server/src/import.js';

test('excel import reads header-mapped rows', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['question', 'type', 'options', 'required', 'min', 'max']);
  ws.addRow(['Recommend us?', 'rating', '', 'yes', 1, 10]);
  ws.addRow(['Visit reason?', 'single', 'Study|Work|Other', 'no', '', '']);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const r = await parseUpload(buffer, 'survey.xlsx');
  assert.equal(r.questions.length, 2);
  assert.equal(r.questions[0].type, 'rating');
  assert.equal(r.questions[0].max, 10);
  assert.equal(r.questions[0].required, true);
  assert.deepEqual(r.questions[1].options.map((o) => o.label), ['Study', 'Work', 'Other']);
});

test('csv import reads options separated by pipes', async () => {
  const csv = 'question,type,options\nColour?,single,Red|Blue\n';
  const r = await parseUpload(Buffer.from(csv), 'survey.csv');
  assert.equal(r.questions[0].options.length, 2);
});

test('text outline distinguishes rating from likert tags', async () => {
  const r = await parseUpload(Buffer.from('1. Recommend? [rating 0-10]\n2. Agree? [scale 1-5]\n'), 'survey.txt');
  assert.equal(r.questions[0].type, 'rating');
  assert.equal(r.questions[0].min, 0);
  assert.equal(r.questions[0].max, 10);
  assert.equal(r.questions[1].type, 'likert');
});
