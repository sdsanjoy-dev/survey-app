import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 50;

function safeText(v) {
  return String(v ?? '')
    .replace(/[\u0000-\u08FF\u2000-\uFFFF]/g, (ch) => (ch.charCodeAt(0) <= 0x00FF ? ch : '?'))
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

function wrapText(text, font, size, maxWidth) {
  const lines = [];
  const paras = safeText(text).split(/\r?\n/);
  for (const para of paras) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = `${line} ${words[i]}`;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) line = next;
      else { lines.push(line); line = words[i]; }
    }
    lines.push(line);
  }
  return lines.length ? lines : [''];
}

export async function buildReportPdf(report, themesByQuestion = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(safeText(report.title || 'Survey report'));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const contentW = PAGE_W - MARGIN * 2;

  const newPage = () => { page = doc.addPage([PAGE_W, PAGE_H]); y = PAGE_H - MARGIN; };
  const ensure = (h = 14) => { if (y - h < MARGIN) newPage(); };
  const drawText = (text, { x = MARGIN, size = 10, fontRef = font, color = rgb(0, 0, 0), lineHeight = size + 4, maxWidth = contentW } = {}) => {
    for (const line of wrapText(text, fontRef, size, maxWidth)) {
      ensure(lineHeight);
      page.drawText(line, { x, y: y - size, size, font: fontRef, color });
      y -= lineHeight;
    }
  };
  const rule = () => { ensure(10); page.drawLine({ start: { x: MARGIN, y: y - 2 }, end: { x: MARGIN + contentW, y: y - 2 }, thickness: 0.5, color: rgb(0.85, 0.85, 0.85) }); y -= 10; };

  const barRow = (label, count, percent, { maxPct = 100, color = rgb(0.145, 0.388, 0.922), labelW = 170, rightW = 90 } = {}) => {
    ensure(18);
    const barW = contentW - labelW - rightW - 10;
    const labelLines = wrapText(label, font, 9, labelW - 4);
    page.drawText(labelLines[0] || '', { x: MARGIN, y: y - 10, size: 9, font, color: rgb(0, 0, 0) });
    const bx = MARGIN + labelW;
    const by = y - 12;
    page.drawRectangle({ x: bx, y: by, width: barW, height: 8, color: rgb(0.93, 0.93, 0.93) });
    const fillW = barW * Math.max(0, Math.min(1, Number(percent || 0) / maxPct));
    if (fillW > 0) page.drawRectangle({ x: bx, y: by, width: fillW, height: 8, color });
    page.drawText(safeText(`${count} (${percent}%)`), { x: bx + barW + 6, y: y - 10, size: 9, font, color: rgb(0, 0, 0) });
    y -= 16;
  };

  drawText(report.title || 'Survey report', { size: 20, fontRef: bold, lineHeight: 26 });
  y -= 2;
  drawText(`${report.totalResponses} responses · generated ${new Date(report.generatedAt).toUTCString()}`, { size: 10, color: rgb(0.33, 0.33, 0.33), lineHeight: 14 });
  const f = report.filters || {};
  const filterText = [
    f.version ? `version ${f.version}` : 'all versions',
    f.from || f.to ? `${f.from || 'start'} to ${f.to || 'today'}` : null,
    ...Object.entries(f.attrs || {}).map(([k, v]) => `${k}=${v}`),
  ].filter(Boolean).join(' · ');
  drawText(`Filters: ${filterText}`, { size: 10, color: rgb(0.33, 0.33, 0.33), lineHeight: 14 });
  y -= 4;
  rule();

  for (const q of (report.questions || [])) {
    ensure(60);
    drawText(q.text || '(untitled)', { size: 13, fontRef: bold, lineHeight: 17 });
    drawText(`${q.answered ?? q.total} answered of ${q.total}`, { size: 9, color: rgb(0.33, 0.33, 0.33), lineHeight: 13 });
    y -= 2;

    if (q.rows) {
      for (const r of q.rows) barRow(r.label, r.count, r.percent, { maxPct: 100, color: rgb(0.145, 0.388, 0.922) });
    } else if (q.distribution) {
      drawText(`Mean ${q.mean ?? '-'} · Median ${q.median ?? '-'} · Min ${q.min ?? '-'} · Max ${q.max ?? '-'}`, { size: 10, lineHeight: 14 });
      y -= 2;
      const maxCount = Math.max(1, ...(q.distribution || []).map((d) => d.count || 0));
      for (const d of (q.distribution || [])) {
        ensure(16);
        const labelW = 60; const rightW = 50; const barW = contentW - labelW - rightW - 10;
        page.drawText(safeText(String(d.value)), { x: MARGIN, y: y - 10, size: 9, font, color: rgb(0, 0, 0) });
        const bx = MARGIN + labelW; const by = y - 12;
        page.drawRectangle({ x: bx, y: by, width: barW, height: 8, color: rgb(0.93, 0.93, 0.93) });
        const fillW = barW * ((d.count || 0) / maxCount);
        if (fillW > 0) page.drawRectangle({ x: bx, y: by, width: fillW, height: 8, color: rgb(0.086, 0.639, 0.29) });
        page.drawText(safeText(String(d.count)), { x: bx + barW + 6, y: y - 10, size: 9, font, color: rgb(0, 0, 0) });
        y -= 14;
      }
    } else if (q.keywords) {
      drawText('Frequent words: ' + (q.keywords || []).map((k) => `${k.word} (${k.count})`).join(', '), { size: 10, lineHeight: 14 });
    } else if (q.byMonth) {
      for (const m of (q.byMonth || [])) drawText(`${m.month}: ${m.count}`, { size: 10, lineHeight: 14 });
    } else if (q.responses) {
      for (const t of (q.responses || []).slice(0, 20)) drawText(`- ${String(t).slice(0, 160)}`, { size: 9, lineHeight: 13, color: rgb(0.2, 0.2, 0.2) });
    }

    const themes = themesByQuestion[q.id];
    if (themes?.themes?.length) {
      y -= 2;
      drawText('Themes (AI-grouped)', { size: 10, fontRef: bold, lineHeight: 14 });
      for (const t of themes.themes) {
        drawText(`${t.name} (${t.count})`, { x: MARGIN + 8, size: 10, fontRef: bold, lineHeight: 14, maxWidth: contentW - 8 });
        if (t.description) drawText(String(t.description), { x: MARGIN + 16, size: 9, color: rgb(0.27, 0.27, 0.27), lineHeight: 13, maxWidth: contentW - 16 });
      }
    }

    y -= 4;
    rule();
  }

  const bytes = await doc.save();
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}
