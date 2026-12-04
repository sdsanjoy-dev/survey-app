import PDFDocument from 'pdfkit';

// Builds a PDF Buffer from a report object (as returned by buildReport) and
// optional theme results keyed by question id.
export function buildReportPdf(report, themesByQuestion = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: report.title } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const ensureSpace = (h) => {
      if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
    };
    const barWidth = doc.page.width - 100;

    doc.font('Helvetica-Bold').fontSize(20).text(report.title);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).fillColor('#555').text(
      `${report.totalResponses} responses · generated ${new Date(report.generatedAt).toUTCString()}`
    );
    const f = report.filters || {};
    const filterText = [
      f.version ? `version ${f.version}` : 'all versions',
      f.from || f.to ? `${f.from || 'start'} to ${f.to || 'today'}` : null,
      ...Object.entries(f.attrs || {}).map(([k, v]) => `${k}=${v}`),
    ].filter(Boolean).join(' · ');
    doc.text(`Filters: ${filterText}`);
    doc.fillColor('#000').moveDown(1);

    for (const q of report.questions) {
      ensureSpace(60);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#000').text(q.text || '(untitled)');
      doc.font('Helvetica').fontSize(9).fillColor('#555').text(`${q.answered ?? q.total} answered of ${q.total}`);
      doc.fillColor('#000').moveDown(0.4);

      if (q.rows) {
        for (const r of q.rows) {
          ensureSpace(18);
          const y = doc.y;
          doc.font('Helvetica').fontSize(10).text(r.label, 50, y, { width: 150 });
          doc.rect(200, y + 2, barWidth - 150, 8).fillColor('#eee').fill();
          doc.rect(200, y + 2, ((barWidth - 150) * r.percent) / 100, 8).fillColor('#2563eb').fill();
          doc.fillColor('#000').fontSize(9).text(`${r.count} (${r.percent}%)`, 200 + barWidth - 140, y + 1, { width: 140, align: 'right' });
          doc.y = y + 16;
        }
      } else if (q.distribution) {
        doc.font('Helvetica').fontSize(10).text(
          `Mean ${q.mean ?? '-'} · Median ${q.median ?? '-'} · Min ${q.min ?? '-'} · Max ${q.max ?? '-'}`
        );
        doc.moveDown(0.3);
        const maxCount = Math.max(1, ...q.distribution.map((d) => d.count));
        for (const d of q.distribution) {
          ensureSpace(16);
          const y = doc.y;
          doc.font('Helvetica').fontSize(10).text(String(d.value), 50, y, { width: 150 });
          doc.rect(200, y + 2, barWidth - 150, 8).fillColor('#eee').fill();
          doc.rect(200, y + 2, ((barWidth - 150) * d.count) / maxCount, 8).fillColor('#16a34a').fill();
          doc.fillColor('#000').fontSize(9).text(String(d.count), 200 + barWidth - 140, y + 1, { width: 140, align: 'right' });
          doc.y = y + 14;
        }
      } else if (q.keywords) {
        doc.font('Helvetica').fontSize(10).text(
          'Frequent words: ' + q.keywords.map((k) => `${k.word} (${k.count})`).join(', ')
        );
      } else if (q.byMonth) {
        for (const m of q.byMonth) doc.font('Helvetica').fontSize(10).text(`${m.month}: ${m.count}`);
      }

      const themes = themesByQuestion[q.id];
      if (themes && themes.themes?.length) {
        doc.moveDown(0.4);
        doc.font('Helvetica-Bold').fontSize(10).text('Themes (AI-grouped)');
        for (const t of themes.themes) {
          ensureSpace(30);
          doc.font('Helvetica-Bold').fontSize(10).text(`${t.name} (${t.count})`, { continued: false });
          doc.font('Helvetica').fontSize(9).fillColor('#444').text(t.description, { indent: 10 });
          doc.fillColor('#000');
        }
      }
      doc.moveDown(1);
    }

    doc.end();
  });
}
