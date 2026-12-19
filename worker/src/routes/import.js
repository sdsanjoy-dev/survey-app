import { Hono } from 'hono';
import { requireUser } from '../lib/auth.js';
import { inflateRawSync } from 'node:zlib';
import { rateLimit } from '../lib/ratelimit.js';

const imp = new Hono();
imp.use('/api/import', requireUser());

const TYPE_ALIASES = {
  single:'single_choice','single choice':'single_choice',single_choice:'single_choice',radio:'single_choice',
  multi:'multi_choice',multiple:'multi_choice','multiple choice':'multi_choice',multi_choice:'multi_choice',checkbox:'multi_choice',
  likert:'likert',scale:'likert',rating:'rating',stars:'rating',text:'text',open:'text','open text':'text',
  number:'number',numeric:'number',date:'date'
};
const yes = (v) => ['yes','y','true','1','required'].includes(String(v||'').trim().toLowerCase());
const newId = () => crypto.randomUUID();
function makeOptions(list){ return list.map((label,i)=>({ value:`option_${i+1}`, label:String(label).trim() })); }
function normaliseType(raw, hasOptions){ const key=String(raw||'').trim().toLowerCase(); if(TYPE_ALIASES[key]) return TYPE_ALIASES[key]; if(!key) return hasOptions?'single_choice':'text'; return null; }
function buildQuestion({ text, type, options=[], required=false, min, max, isAttribute=false }, warnings, where){
  const hasOptions=options.length>0; let resolved=normaliseType(type, hasOptions);
  if(!resolved){ warnings.push(`${where}: unknown type "${type}", defaulted to ${hasOptions?'single choice':'open text'}.`); resolved=hasOptions?'single_choice':'text'; }
  if(!text) warnings.push(`${where}: question text is empty.`);
  const q={ id:newId(), type:resolved, text:text||'', required:!!required };
  if(isAttribute) q.isAttribute=true;
  if(['single_choice','multi_choice'].includes(resolved)){ if(!hasOptions) warnings.push(`${where}: choice question has no options.`); q.options=makeOptions(options.length?options:['Option 1']); }
  if(['likert','rating','number'].includes(resolved)){ if(min!==undefined && min!=='') q.min=Number(min); if(max!==undefined && max!=='') q.max=Number(max); }
  return q;
}
function parseCsv(text){
  // CSV parser (handles quotes/newlines)
  const lines=[]; let row=[]; let cur=''; let inQ=false;
  for(let i=0;i<text.length;i++){ const ch=text[i], next=text[i+1];
    if(inQ){ if(ch==='"' && next==='"'){cur+='"'; i++;} else if(ch==='"'){inQ=false;} else cur+=ch; }
    else { if(ch==='"') inQ=true; else if(ch===','){row.push(cur); cur='';} else if(ch==='\n'){row.push(cur); lines.push(row); row=[]; cur='';} else if(ch!=='\r'){cur+=ch;} }
  }
  if(cur.length||row.length){row.push(cur); lines.push(row);}
  const headers=(lines.shift()||[]).map(h=>String(h).trim().toLowerCase());
  return lines.filter(r=>r.some(v=>String(v).trim()!=='')).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
}

function xmlText(nodeXml){
  // extract text from <is><t>..</t></is> or <v>..</v> or inline <t>
  const texts=[];
  const re=/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
  let m; while((m=re.exec(nodeXml))) texts.push(decodeXml(m[1]));
  if(texts.length) return texts.join('');
  const v=nodeXml.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/);
  return v?decodeXml(v[1]):'';
}
function decodeXml(s){ return String(s).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))); }
function colLetters(ref){ const m=String(ref||'').match(/[A-Z]+/i); return (m?m[0]:'A').toUpperCase(); }
function colIndex(letters){ let n=0; for(const ch of letters) n=n*26+(ch.charCodeAt(0)-64); return n-1; }

function unzip(buffer){
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16=(o)=>view.getUint16(o,true); const u32=(o)=>view.getUint32(o,true);
  // find end of central directory
  let eocd=-1; for(let i=Math.max(0,b.length-0xFFFF-22); i<=b.length-22; i++){ if(u32(i)===0x06054b50) eocd=i; }
  if(eocd<0) throw new Error('Invalid zip file.');
  const cdOffset=u32(eocd+16); const cdCount=u16(eocd+10);
  const files={};
  let p=cdOffset;
  for(let i=0;i<cdCount;i++){
    if(u32(p)!==0x02014b50) break;
    const compMethod=u16(p+10); const compSize=u32(p+20); const uncompSize=u32(p+24);
    const nameLen=u16(p+28); const extraLen=u16(p+30); const commentLen=u16(p+32); const localOff=u32(p+42);
    const name=new TextDecoder().decode(b.slice(p+46,p+46+nameLen));
    p += 46+nameLen+extraLen+commentLen;
    if(u32(localOff)!==0x04034b50) continue;
    const lfName=u16(localOff+26); const lfExtra=u16(localOff+28);
    const dataStart=localOff+30+lfName+lfExtra;
    const comp=b.slice(dataStart, dataStart+compSize);
    let out;
    if(compMethod===0) out=comp;
    else if(compMethod===8) out=new Uint8Array(inflateRawSync(comp));
    else continue; // unsupported
    files[name]=out;
  }
  return files;
}
const strFromU8 = (u8) => new TextDecoder().decode(u8);
function parseXlsx(buffer){
  const files = unzip(buffer);
  const get = (name) => files[name] ? strFromU8(files[name]) : null;
  // shared strings
  const sstXml = get('xl/sharedStrings.xml');
  const shared = [];
  if (sstXml) {
    const siRe=/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
    let m; while((m=siRe.exec(sstXml))) shared.push(xmlText(m[1]));
  }
  // first worksheet
  const wb = get('xl/workbook.xml') || '';
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const sheetMatch = wb.match(/<(?:\w+:)?sheet\b[^>]*r:id="([^"]+)"[^>]*\/?>/);
  if (sheetMatch) {
    const rid = sheetMatch[1];
    const relMatch = rels.match(new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`));
    if (relMatch) sheetPath = 'xl/' + relMatch[1].replace(/^\//,'').replace(/^xl\//,'');
  }
  const sheetXml = get(sheetPath) || get('xl/worksheets/sheet1.xml');
  if (!sheetXml) return { title:null, questions:[], warnings:['Could not read the first worksheet.'] };
  const rows = [];
  const rowRe=/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rm;
  while((rm=rowRe.exec(sheetXml))){
    const rowXml=rm[1]; const cells=[];
    const cellRe=/<(?:\w+:)?c\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?c>|<(?:\w+:)?c\b([^>]*)\/>/g;
    let cm;
    while((cm=cellRe.exec(rowXml))){
      const attrs = cm[1] || cm[3] || '';
      const body = cm[2] || '';
      const ref = (attrs.match(/\br="([^"]+)"/)||[])[1] || '';
      const type = (attrs.match(/\bt="([^"]+)"/)||[])[1] || '';
      let value = xmlText(body);
      if (type === 's') value = shared[Number(value)] ?? value;
      cells[colIndex(colLetters(ref))] = value;
    }
    // normalize sparse
    const out=[]; for(let i=0;i<cells.length;i++) out[i]=cells[i] ?? '';
    if (out.some(v=>String(v).trim()!=='')) rows.push(out);
  }
  if (!rows.length) return { title:null, questions:[], warnings:['No rows found in spreadsheet.'] };
  const headers = rows.shift().map(h=>String(h||'').trim().toLowerCase());
  const objs = rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h, r[i] ?? ''])));
  return parseTableRows(objs);
}

function parseDocx(buffer){
  const files = unzip(buffer);
  const doc = files['word/document.xml'] ? strFromU8(files['word/document.xml']) : null;
  if(!doc) return { title:null, questions:[], warnings:['Could not read Word document content.'] };
  // split paragraphs; inside paragraph collect text runs
  const paras=[];
  const pRe=/<(?:\w+:)?p\b[^>]*>([\s\S]*?)<\/(?:\w+:)?p>/g;
  let m;
  while((m=pRe.exec(doc))){
    const pXml=m[1];
    // breaks/tabs
    const withBreaks = pXml.replace(/<(?:\w+:)?(?:br|cr)\b[^>]*\/?>/g,'\n').replace(/<(?:\w+:)?tab\b[^>]*\/?>/g,'\t');
    const tRe=/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
    let tm; let txt='';
    while((tm=tRe.exec(withBreaks))) txt += decodeXml(tm[1]);
    paras.push(txt);
  }
  return parseOutline(paras.join('\n'));
}
function parseOutline(text){
  const warnings=[]; let title=null; const questions=[]; let current=null;
  const flush=()=>{ if(!current) return; const {tags,...rest}=current; questions.push(buildQuestion({ ...rest, type:tags.type, required:tags.required, min:tags.min, max:tags.max, isAttribute:tags.isAttribute }, warnings, `Question ${questions.length+1}`)); current=null; };
  for(const raw of String(text).split(/\r?\n/)){
    const line=raw.trim(); if(!line) continue;
    const titleMatch=line.match(/^(survey\s+)?title\s*:\s*(.+)$/i); if(titleMatch){ title=titleMatch[2].trim(); continue; }
    const qMatch=line.match(/^(\d+)[.)]\s+(.+)$/);
    if(qMatch){ flush(); const body=qMatch[2]; const tags={type:null,required:false,isAttribute:false};
      const clean=body.replace(/\[(.*?)\]/g,(_,tag)=>{ const t=tag.trim().toLowerCase();
        if(t==='required') tags.required=true;
        else if(t==='filter'||t==='attribute'||t==='report filter') tags.isAttribute=true;
        else if(t==='multi'||t==='select all') tags.type='multi_choice';
        else if(t==='text'||t==='open') tags.type='text';
        else if(t==='number') tags.type='number';
        else if(t==='date') tags.type='date';
        else if(t.startsWith('rating')){ tags.type='rating'; const r=t.match(/(\d+)\s*[-to ]+\s*(\d+)/); if(r){tags.min=Number(r[1]); tags.max=Number(r[2]);}}
        else if(t.startsWith('scale')||t.startsWith('likert')){ tags.type='likert'; const r=t.match(/(\d+)\s*[-to ]+\s*(\d+)/); if(r){tags.min=Number(r[1]); tags.max=Number(r[2]);}}
        return ''; }).trim();
      current={ text:clean, options:[], tags }; continue;
    }
    const optMatch=line.match(/^(?:[a-zA-Z][.)]|[-*•])\s+(.+)$/);
    if(optMatch && current){ current.options.push(optMatch[1]); continue; }
    if(current && current.options.length===0){ current.text += ' ' + line; } else { warnings.push(`Ignored line: "${line.slice(0,60)}"`); }
  }
  flush();
  if(questions.length===0) warnings.push('No numbered questions found. Start each question with "1." or "1)".');
  return { title, questions, warnings };
}
function parseJson(text){
  const warnings=[]; let data; try{ data=JSON.parse(text);} catch { return { title:null, questions:[], warnings:['File is not valid JSON.'] }; }
  const list = Array.isArray(data) ? data : (data.questions || []);
  const questions = list.map((q,i)=>{ const hasOptions=Array.isArray(q.options)&&q.options.length>0; const known=normaliseType(q.type, hasOptions); const type=known || (hasOptions?'single_choice':'text'); if(!known && q.type) warnings.push(`Question ${i+1}: unknown type "${q.type}", set to ${hasOptions?'single choice':'open text'}.`); const options=(q.options||[]).map(o=>typeof o==='string'?o:o.label); return buildQuestion({ text:q.text, type, options, required:q.required, min:q.min, max:q.max, isAttribute:!!q.isAttribute }, warnings, `Question ${i+1}`); });
  return { title: Array.isArray(data)?null:(data.title||null), questions, warnings };
}
function parseTableRows(rows){
  const warnings=[];
  const questions = rows.map((r,i)=>{ const opts=String(r.options||'').split(/[|;]/).map(s=>s.trim()).filter(Boolean); return buildQuestion({ text:String(r.question||r.text||'').trim(), type:r.type, options:opts, required:yes(r.required), min:r.min, max:r.max, isAttribute:yes(r.filter||r.is_attribute||r.attribute||r.report_filter) }, warnings, `Row ${i+2}`); }).filter(q=>q.text || q.options?.length);
  if(questions.length===0) warnings.push('No questions found. Check the header row has a "question" column.');
  return { title:null, questions, warnings };
}

imp.post('/api/import', async (c) => {
  const rl = await rateLimit(c, { name: 'import', limit: 60, windowSec: 3600, key: c.get('user')?.id || c.req.header('CF-Connecting-IP') });
  if (rl) return rl;
  const form = await c.req.formData();
  const file = form.get('file');
  if(!file || typeof file === 'string') return c.json({ error:'No file uploaded.' }, 400);
  if (file.size > 10 * 1024 * 1024) return c.json({ error: 'File is larger than 10 MB.' }, 413);
  const name = String(file.name||'').toLowerCase();
  const buf = await file.arrayBuffer();
  try {
    if(name.endsWith('.csv')) return c.json(parseTableRows(parseCsv(new TextDecoder().decode(buf))));
    if(name.endsWith('.json')) return c.json(parseJson(new TextDecoder().decode(buf)));
    if(name.endsWith('.txt')) return c.json(parseOutline(new TextDecoder().decode(buf)));
    if(name.endsWith('.xlsx') || name.endsWith('.xls')) return c.json(parseXlsx(buf));
    if(name.endsWith('.docx')) return c.json(parseDocx(buf));
    return c.json({ error:'Unsupported file type. Use .xlsx, .csv, .docx, .txt, or .json.' }, 400);
  } catch (err) {
    console.error(err);
    return c.json({ error: err?.message || 'Could not read that file.' }, 400);
  }
});

export default imp;
