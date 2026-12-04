import { Hono } from 'hono';
import { requireUser } from '../lib/auth.js';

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
  // minimal CSV parser for template format
  const lines=[]; let row=[]; let cur=''; let inQ=false;
  for(let i=0;i<text.length;i++){ const ch=text[i], next=text[i+1];
    if(inQ){ if(ch==='"' && next==='"'){cur+='"'; i++;} else if(ch==='"'){inQ=false;} else cur+=ch; }
    else { if(ch==='"') inQ=true; else if(ch===','){row.push(cur); cur='';} else if(ch==='\n'){row.push(cur); lines.push(row); row=[]; cur='';} else if(ch!=='\r'){cur+=ch;} }
  }
  if(cur.length||row.length){row.push(cur); lines.push(row);} 
  const headers=(lines.shift()||[]).map(h=>h.trim().toLowerCase());
  return lines.filter(r=>r.some(v=>String(v).trim()!=='')).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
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
  const form = await c.req.formData();
  const file = form.get('file');
  if(!file || typeof file === 'string') return c.json({ error:'No file uploaded.' }, 400);
  const name = String(file.name||'').toLowerCase();
  const buf = await file.arrayBuffer();
  if(name.endsWith('.csv')){
    return c.json(parseTableRows(parseCsv(new TextDecoder().decode(buf))));
  }
  if(name.endsWith('.json')){
    return c.json(parseJson(new TextDecoder().decode(buf)));
  }
  if(name.endsWith('.txt')){
    return c.json(parseOutline(new TextDecoder().decode(buf)));
  }
  if(name.endsWith('.xlsx') || name.endsWith('.xls')){
    // Minimal XLSX support: parse first worksheet XML strings via simple CSV fallback not possible; ask for CSV.
    return c.json({ error:'XLSX import on Worker is limited. Save the spreadsheet as CSV and import the CSV for full compatibility.' }, 501);
  }
  if(name.endsWith('.docx')){
    return c.json({ error:'DOCX import on Worker is limited. Save as TXT/CSV/JSON template format and import that.' }, 501);
  }
  return c.json({ error:'Unsupported file type. Use .csv, .txt, or .json on Worker (XLSX/DOCX pending).' }, 400);
});

export default imp;
