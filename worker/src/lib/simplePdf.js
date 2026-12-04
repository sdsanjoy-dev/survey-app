// Minimal PDF builder (no deps). Enough for simple report text/tables.
function esc(s){ return String(s).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)'); }
export function buildSimpleReportPdf(report) {
  const lines = [];
  lines.push(`${report.title}`);
  lines.push(`${report.totalResponses} responses · ${report.generatedAt}`);
  const f = report.filters || {};
  const filterText = [f.version ? `version ${f.version}` : 'all versions', f.from || f.to ? `${f.from||'start'} to ${f.to||'today'}` : null, ...Object.entries(f.attrs||{}).map(([k,v])=>`${k}=${v}`)].filter(Boolean).join(' · ');
  lines.push(`Filters: ${filterText}`);
  lines.push('');
  for (const q of report.questions) {
    lines.push(q.text || '(untitled)');
    lines.push(`${q.answered ?? q.total} answered of ${q.total}`);
    if (q.rows) for (const r of q.rows) lines.push(`- ${r.label}: ${r.count} (${r.percent}%)`);
    else if (q.distribution) {
      lines.push(`Mean ${q.mean ?? '-'} · Median ${q.median ?? '-'} · Min ${q.min ?? '-'} · Max ${q.max ?? '-'}`);
      for (const d of q.distribution) lines.push(`- ${d.value}: ${d.count}`);
    } else if (q.keywords) lines.push(`Frequent words: ${q.keywords.map(k=>`${k.word} (${k.count})`).join(', ')}`);
    else if (q.byMonth) for (const m of q.byMonth) lines.push(`- ${m.month}: ${m.count}`);
    if (q.responses) for (const t of q.responses.slice(0,20)) lines.push(`  "${t}"`);
    lines.push('');
  }
  // paginate lines
  const pages = [];
  const max = 48;
  for (let i=0;i<lines.length;i+=max) pages.push(lines.slice(i,i+max));
  if (!pages.length) pages.push(['']);
  const objects = [];
  const add = (s) => { objects.push(s); return objects.length; };
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  const pageIds = [];
  // reserve page and content ids
  for (let i=0;i<pages.length;i++){ pageIds.push(objects.length+1); objects.push(null); objects.push(null); }
  const pagesId = add(null);
  for (let i=0;i<pages.length;i++){
    const content = ['BT /F1 10 Tf 50 800 Td 12 TL'];
    pages[i].forEach((line, idx) => {
      const t = esc(line.slice(0, 140));
      content.push(`(${t}) Tj`);
      if (idx < pages[i].length-1) content.push('T*');
    });
    content.push('ET');
    const stream = content.join('\n');
    const contentId = pageIds[i] + 1;
    objects[pageIds[i]-1] = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId-1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    kids.push(`${pageIds[i]} 0 R`);
  }
  objects[pagesId-1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let pdf = '%PDF-1.4\n';
  const xref = [0];
  for (let i=0;i<objects.length;i++){ xref.push(pdf.length); pdf += `${i+1} 0 obj\n${objects[i]}\nendobj\n`; }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for (let i=1;i<xref.length;i++) pdf += String(xref[i]).padStart(10,'0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  // fix root to pages
  pdf = pdf.replace('/Root 1 0 R', `/Root ${pagesId} 0 R`);
  return new TextEncoder().encode(pdf);
}
