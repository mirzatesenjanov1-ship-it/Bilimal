// Bilimal.org — материалдын толук мазмунун витринада көрсөтүү үчүн алдын ала көрүнүш (превью) түзүү
// Файлды /sections/bilimal-preview.js дарегине коюңуз.
//
// .docx  → mammoth.js менен HTML (таблицалар, тизмелер, аталыштар сакталат; сүрөттөр алынбайт)
// .pdf   → pdf.js менен текст (бет-бет, 40 бетке чейин)
// .doc   → эски Word 97-2003: текст жана таблицалар (cfb.js + piece table, кириллица UTF-16 туура окулат)
// .txt   → текст
// Башка форматтар (ppt, pptx, xls, xlsx, zip ж.б.) үчүн превью түзүлбөйт — витринада сүрөттөмө көрүнөт.
// Бардыгы браузерде, акысыз CDN китепканалары менен иштейт.

import DOMPurify from "https://cdn.jsdelivr.net/npm/dompurify@3.1.6/+esm";

export const MAX_PREVIEW_CHARS = 250000; // базада бир материалга ~250 КБ чейин (эреже 300 000 белгиге чейин уруксат берет)

const ALLOWED_TAGS = ["p", "br", "b", "strong", "i", "em", "u", "s", "sub", "sup", "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "blockquote", "span", "div", "hr"];
const ALLOWED_ATTR = ["colspan", "rowspan"];

// Витринада көрсөтүүдөн мурун ар дайым ушул аркылуу тазаланат (скрипт, шилтеме, сүрөт ж.б. алынат)
export function sanitizePreview(html) {
  return DOMPurify.sanitize(String(html || ""), { ALLOWED_TAGS, ALLOWED_ATTR, KEEP_CONTENT: true });
}

export function previewToText(html) {
  const div = document.createElement("div");
  div.innerHTML = sanitizePreview(html);
  div.querySelectorAll("p, li, tr, h1, h2, h3, h4, h5, h6, br").forEach(el => el.insertAdjacentText("afterend", "\n"));
  div.querySelectorAll("td, th").forEach(el => el.insertAdjacentText("afterend", "\t"));
  return (div.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error("китепкана жүктөлгөн жок: " + src));
    s.onerror = () => reject(new Error("китепкана жүктөлгөн жок (интернетти текшериңиз): " + src));
    document.head.appendChild(s);
  });
}

const escapeHtml = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);

function textToHtml(text) {
  return String(text || "").split(/\n{2,}/).map(par => par.trim()).filter(Boolean)
    .map(par => `<p>${escapeHtml(par).replace(/\n/g, "<br>")}</p>`).join("");
}

// Өтө узун болсо, аягын кесип, эскертүү кошот
function capHtml(html) {
  const clean = sanitizePreview(html);
  if (clean.length <= MAX_PREVIEW_CHARS) return clean;
  const div = document.createElement("div");
  div.innerHTML = clean;
  const fullText = div.textContent || "";
  while (div.lastChild && div.innerHTML.length > MAX_PREVIEW_CHARS - 200) div.removeChild(div.lastChild);
  if (!div.textContent.trim()) div.innerHTML = `<p>${escapeHtml(fullText.slice(0, Math.floor(MAX_PREVIEW_CHARS / 6)))}</p>`;
  div.insertAdjacentHTML("beforeend", "<p><b>… Материалдын калган бөлүгү толук файлда.</b></p>");
  return div.innerHTML;
}

function extOf(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

// Файлдын түрүн аты, MIME түрү жана ичиндеги белгилери боюнча аныктайт
export async function detectKind(blob, fileName) {
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const sig = String.fromCharCode(...head);
  const ext = extOf(fileName);
  const type = String(blob.type || "").toLowerCase();
  if (sig.startsWith("%PDF") || type === "application/pdf") return "pdf";
  if (sig.startsWith("PK")) {
    // ZIP: docx болсо ичинде "word/" папкасы бар
    const probe = await blob.slice(0, Math.min(blob.size, 300000)).arrayBuffer();
    const txt = new TextDecoder("latin1").decode(new Uint8Array(probe));
    if (txt.includes("word/")) return "docx";
    if (txt.includes("ppt/")) return "pptx";
    if (txt.includes("xl/")) return "xlsx";
    return ext === "docx" ? "docx" : "zip";
  }
  if (head[0] === 0xD0 && head[1] === 0xCF) return "doc"; // эски Word 97-2003
  if (ext === "pdf") return "pdf";
  if (type.includes("wordprocessingml") || ext === "docx") return "docx";
  if (type.startsWith("text/") || ext === "txt") return "txt";
  return ext || "белгисиз";
}

async function docxToHtml(arrayBuffer) {
  const mammoth = await loadScript("https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js", "mammoth");
  const res = await mammoth.convertToHtml({ arrayBuffer }, {
    convertImage: mammoth.images.imgElement(() => ({ src: "" })) // сүрөттөр базаны толтурбашы үчүн алынбайт
  });
  return res.value || "";
}

async function pdfToHtml(arrayBuffer) {
  const pdfjsLib = await loadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js", "pdfjsLib");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let html = "";
  const pages = Math.min(pdf.numPages, 40);
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    let text = "", lastY = null;
    for (const it of content.items) {
      const y = it.transform ? it.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) text += "\n";
      text += it.str;
      lastY = y;
    }
    html += textToHtml(text);
    if (html.length > MAX_PREVIEW_CHARS) break;
  }
  return html;
}

// ---------- ЭСКИ WORD (.doc) ----------
// Windows-1252 (Word'дун "кысылган" 8-биттик тексти) үчүн 0x80–0x9F айырмалары
const CP1252 = { 0x80:0x20AC,0x82:0x201A,0x83:0x0192,0x84:0x201E,0x85:0x2026,0x86:0x2020,0x87:0x2021,0x88:0x02C6,0x89:0x2030,0x8A:0x0160,0x8B:0x2039,0x8C:0x0152,0x8E:0x017D,0x91:0x2018,0x92:0x2019,0x93:0x201C,0x94:0x201D,0x95:0x2022,0x96:0x2013,0x97:0x2014,0x98:0x02DC,0x99:0x2122,0x9A:0x0161,0x9B:0x203A,0x9C:0x0153,0x9E:0x017E,0x9F:0x0178 };

function toU8(content) {
  return content instanceof Uint8Array ? content : Uint8Array.from(content || []);
}

// WordDocument агымынан негизги тексттин тизмегин (piece table аркылуу) чыгарат.
// Кайтарат: { text, fcs (ар бир белгинин файлдагы орду), wd, tb, fcPlcfBtePapx, lcbPlcfBtePapx }
export function docTextFromCfb(cfb, CFB) {
  const wdEntry = CFB.find(cfb, "WordDocument");
  if (!wdEntry) throw new Error("бул Word документи эмес окшойт (WordDocument табылган жок)");
  const wd = toU8(wdEntry.content);
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  if (dv.getUint16(0, true) !== 0xA5EC) throw new Error("Word документинин башы туура эмес");
  if (dv.getUint16(2, true) < 0x00C1) throw new Error("бул Word 6/95 форматы (өтө эски) — файлды Word'до .docx кылып сактап, «Файлдан жүктөө» менен кайра жүктөңүз");
  const flags = dv.getUint16(0x0A, true);
  if (flags & 0x0100) throw new Error("документ сырсөз менен корголгон — сырсөзсүз .docx кылып сактаңыз");
  const tableName = (flags & 0x0200) ? "1Table" : "0Table";
  const tEntry = CFB.find(cfb, tableName);
  if (!tEntry) throw new Error("документтин " + tableName + " бөлүгү табылган жок");
  const tb = toU8(tEntry.content);
  const tv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);

  // FIB: csw → fibRgW, cslw → fibRgLw (ccpText), cbRgFcLcb → fibRgFcLcb (fcClx/lcbClx)
  let pos = 32;
  const csw = dv.getUint16(pos, true); pos += 2 + csw * 2;
  const cslw = dv.getUint16(pos, true); pos += 2;
  const ccpText = dv.getInt32(pos + 12, true);
  pos += cslw * 4;
  pos += 2; // cbRgFcLcb
  const fcPlcfBtePapx = dv.getUint32(pos + 104, true);
  const lcbPlcfBtePapx = dv.getUint32(pos + 108, true);
  const fcClx = dv.getUint32(pos + 264, true);
  const lcbClx = dv.getUint32(pos + 268, true);
  if (!lcbClx || fcClx + lcbClx > tb.length) throw new Error("документтин текст таблицасы табылган жок");

  // Clx: Prc (0x01) бөлүктөрүн өткөрүп, Pcdt (0x02) табабыз
  let p = fcClx;
  const end = fcClx + lcbClx;
  while (p < end && tb[p] === 0x01) p += 3 + tv.getUint16(p + 1, true);
  if (tb[p] !== 0x02) throw new Error("документтин текст бөлүктөрү (piece table) табылган жок");
  const lcb = tv.getUint32(p + 1, true);
  const plc = p + 5;
  const n = Math.floor((lcb - 4) / 12);
  let out = "";
  const fcs = [];
  const limit = ccpText > 0 ? ccpText : Infinity;
  for (let i = 0; i < n; i++) {
    const cpStart = tv.getUint32(plc + i * 4, true);
    const cpEnd = tv.getUint32(plc + (i + 1) * 4, true);
    if (cpStart >= limit) break;
    const count = Math.min(cpEnd, limit) - cpStart;
    if (count <= 0) continue;
    const pcd = plc + (n + 1) * 4 + i * 8;
    const fcRaw = tv.getUint32(pcd + 2, true);
    const compressed = (fcRaw & 0x40000000) !== 0;
    let fc = fcRaw & 0x3FFFFFFF;
    if (compressed) {
      fc = fc / 2;
      for (let k = 0; k < count && fc + k < wd.length; k++) {
        const b = wd[fc + k];
        out += String.fromCharCode(CP1252[b] || b);
        fcs.push(fc + k);
      }
    } else {
      for (let k = 0; k < count && fc + k * 2 + 1 < wd.length; k++) {
        out += String.fromCharCode(dv.getUint16(fc + k * 2, true));
        fcs.push(fc + k * 2);
      }
    }
  }
  return { text: out, fcs, wd, tb, fcPlcfBtePapx, lcbPlcfBtePapx };
}

// Абзацтардын касиеттеринен (PAPX) "таблицада" жана "катардын аягы" белгилерин окуйт.
// Кайтарат: fc → { inTable, ttp } издөөчү функция
function buildPapxLookup(info) {
  const { wd, tb, fcPlcfBtePapx, lcbPlcfBtePapx } = info;
  if (!lcbPlcfBtePapx || fcPlcfBtePapx + lcbPlcfBtePapx > tb.length) return null;
  const tv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
  const wv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const n = Math.floor((lcbPlcfBtePapx - 4) / 8);
  const runs = []; // {fcStart, fcEnd, inTable, ttp}
  for (let i = 0; i < n; i++) {
    const pn = tv.getUint32(fcPlcfBtePapx + (n + 1) * 4 + i * 4, true) & 0x3FFFFF;
    const page = pn * 512;
    if (page + 512 > wd.length) continue;
    const crun = wd[page + 511];
    for (let r = 0; r < crun; r++) {
      const fcStart = wv.getUint32(page + r * 4, true);
      const fcEnd = wv.getUint32(page + (r + 1) * 4, true);
      const bOffset = wd[page + (crun + 1) * 4 + r * 13];
      let inTable = false, ttp = false;
      if (bOffset) {
        let q = page + bOffset * 2;
        let cb = wd[q++];
        let size;
        if (cb === 0) { cb = wd[q++]; size = cb * 2; } else { size = cb * 2 - 1; }
        const stop = Math.min(q + size, page + 511);
        q += 2; // istd
        while (q + 2 <= stop) {
          const sprm = wv.getUint16(q, true); q += 2;
          const spra = sprm >> 13;
          let opSize;
          if (spra === 0 || spra === 1) opSize = 1;
          else if (spra === 2 || spra === 4 || spra === 5) opSize = 2;
          else if (spra === 3) opSize = 4;
          else if (spra === 7) opSize = 3;
          else { // 6: өзгөрмө узундук
            if (sprm === 0xD608) { opSize = wv.getUint16(q, true) + 1; }
            else if (sprm === 0xC615) { opSize = wd[q] === 255 ? 0 : wd[q] + 1; }
            else { opSize = wd[q] + 1; }
          }
          if (sprm === 0x2416 && wd[q]) inTable = true;                   // sprmPFInTable
          if (sprm === 0x2417 && wd[q]) { ttp = true; inTable = true; }   // sprmPFTtp
          if (sprm === 0x6649 && wv.getInt32(q, true) > 0) inTable = true; // sprmPItap
          if (sprm === 0x244B && wd[q]) inTable = true;                   // sprmPFInnerTableCell
          if (sprm === 0x244C && wd[q]) { ttp = true; inTable = true; }   // sprmPFInnerTtp
          q += opSize;
        }
      }
      runs.push({ fcStart, fcEnd, inTable, ttp });
    }
  }
  if (!runs.length) return null;
  runs.sort((a, b) => a.fcStart - b.fcStart);
  return fc => {
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (fc < runs[mid].fcStart) hi = mid - 1;
      else if (fc >= runs[mid].fcEnd) lo = mid + 1;
      else return runs[mid];
    }
    return null;
  };
}

// Атайын белгилерди тазалоо (талаа буйруктары алынат, натыйжасы калат).
// keep массивине калган ар бир белгинин баштапкы индекси жазылат.
function cleanDocChars(raw) {
  let text = "", depth = 0;
  const keep = [];
  const inInstr = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const c = ch.charCodeAt(0);
    if (c === 0x13) { depth++; inInstr[depth] = true; continue; }
    if (c === 0x14) { if (depth) inInstr[depth] = false; continue; }
    if (c === 0x15) { if (depth) depth--; continue; }
    if (depth && inInstr[depth]) continue;
    if (c === 0x01 || c === 0x02 || c === 0x03 || c === 0x04 || c === 0x05 || c === 0x08 || c === 0x1F) continue;
    let out = ch;
    if (c === 0x1E) out = "-";
    else if (c === 0xA0) out = " ";
    else if (c === 0x0B || c === 0x0C) out = "\n";
    text += out;
    keep.push(i);
  }
  return { text, keep };
}

// Абзац касиеттерине таянып так HTML түзөт (таблицалар туура бөлүнөт)
function docInfoToHtml(info) {
  const lookup = buildPapxLookup(info);
  if (!lookup) return null;
  const { text, keep } = cleanDocChars(info.text);
  const paras = []; // {text, term, inTable, ttp}
  let buf = "";
  for (let j = 0; j < text.length; j++) {
    const ch = text[j];
    if (ch === "\r" || ch === "\x07") {
      const run = lookup(info.fcs[keep[j]]) || {};
      paras.push({ text: buf, term: ch, inTable: Boolean(run.inTable) || ch === "\x07", ttp: Boolean(run.ttp) });
      buf = "";
    } else buf += ch;
  }
  if (buf) paras.push({ text: buf, term: "\r", inTable: false, ttp: false });

  let html = "", table = null, row = [], cell = [];
  const cellHtml = c => c.map(t => escapeHtml(t.trim()).replace(/\n/g, "<br>")).filter(Boolean).join("<br>");
  const closeTable = () => {
    if (!table) return;
    if (cell.length) { row.push(cell); cell = []; }
    if (row.length) { table.push(row); row = []; }
    const rows = table.filter(r => r.some(c => cellHtml(c)));
    if (rows.length) html += "<table><tbody>" + rows.map(r => "<tr>" + r.map(c => `<td>${cellHtml(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
    table = null;
  };
  for (const p of paras) {
    if (!p.inTable) {
      closeTable();
      const t = p.text.trim();
      if (t) html += `<p>${escapeHtml(t).replace(/\n/g, "<br>")}</p>`;
      continue;
    }
    if (!table) table = [];
    if (p.ttp) { // катардын аягы
      if (cell.length) { row.push(cell); cell = []; }
      if (row.length) table.push(row);
      row = [];
      continue;
    }
    cell.push(p.text);
    if (p.term === "\x07") { row.push(cell); cell = []; }
  }
  closeTable();
  return html;
}

// Word'дун атайын белгилерин тазалап, абзац жана таблицаларга бөлөт
export function docTextToHtml(raw) {
  // Талаалар: 0x13 буйрук 0x14 натыйжа 0x15 → натыйжасы гана калат
  let text = "", depth = 0;
  const inInstr = [];
  for (const ch of raw) {
    const c = ch.charCodeAt(0);
    if (c === 0x13) { depth++; inInstr[depth] = true; continue; }
    if (c === 0x14) { if (depth) inInstr[depth] = false; continue; }
    if (c === 0x15) { if (depth) depth--; continue; }
    if (depth && inInstr[depth]) continue;
    text += ch;
  }
  text = text
    .replace(/[\x01\x02\x03\x04\x05\x08\x1F]/g, "")
    .replace(/\x1E/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/[\x0B\x0C]/g, "\n");

  const blocks = [];            // {type:"p", text} | {type:"table", rows:[[cell..]]}
  let buf = "", pending = [], row = [], table = null, lastCellEnd = false;
  const flushPending = () => { pending.forEach(t => blocks.push({ type: "p", text: t })); pending = []; };
  const closeTable = () => { if (table) { if (row.length) table.rows.push(row); blocks.push(table); } table = null; row = []; };
  for (const ch of text) {
    if (ch === "\r") { pending.push(buf); buf = ""; lastCellEnd = false; continue; }
    if (ch === "\x07") {
      if (buf === "" && pending.length === 0 && lastCellEnd) {
        // катардын аягы
        if (table && row.length) { table.rows.push(row); row = []; }
        lastCellEnd = false;
        continue;
      }
      let cellParas;
      if (table && (row.length || pending.length <= 3)) {
        cellParas = pending.concat([buf]);
      } else {
        closeTable();
        flushPending();
        table = { type: "table", rows: [] };
        cellParas = [buf];
      }
      pending = [];
      row.push(cellParas.join("\n"));
      buf = "";
      lastCellEnd = true;
      continue;
    }
    buf += ch;
  }
  if (buf) pending.push(buf);
  if (table && pending.length) closeTable();
  closeTable();
  flushPending();

  return blocks.map(b => {
    if (b.type === "p") {
      const t = b.text.trim();
      return t ? `<p>${escapeHtml(t).replace(/\n/g, "<br>")}</p>` : "";
    }
    const rows = b.rows.filter(r => r.some(c => c.trim()));
    if (!rows.length) return "";
    return "<table><tbody>" + rows.map(r => "<tr>" + r.map(c => `<td>${escapeHtml(c.trim()).replace(/\n/g, "<br>")}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
  }).join("");
}

export function docBinaryToHtml(u8, CFB) {
  let cfb;
  try { cfb = CFB.read(u8, { type: "array" }); }
  catch (e) { throw new Error("эски Word файлын ачуу мүмкүн болгон жок (файл бузук болушу мүмкүн)"); }
  const info = docTextFromCfb(cfb, CFB);
  let html = null;
  try { html = docInfoToHtml(info); } catch (e) { html = null; }
  // Абзац касиеттери окулбаса — жөнөкөй ыкма менен (таблицалар болжолдуу бөлүнөт)
  return html || docTextToHtml(info.text);
}

async function docToHtml(arrayBuffer) {
  const CFB = await loadScript("https://cdn.jsdelivr.net/npm/cfb@1.2.2/dist/cfb.min.js", "CFB");
  return docBinaryToHtml(new Uint8Array(arrayBuffer), CFB);
}

// Файлдан (File/Blob) превью түзөт. Түзүлбөсө себеби менен Error чыгарат.
export async function buildPreview(blob, fileName) {
  if (!blob || !blob.size) throw new Error("файл бош");
  const kind = await detectKind(blob, fileName);
  let html = "";
  if (kind === "docx") html = await docxToHtml(await blob.arrayBuffer());
  else if (kind === "pdf") html = await pdfToHtml(await blob.arrayBuffer());
  else if (kind === "txt") html = textToHtml(await blob.text());
  else if (kind === "doc") html = await docToHtml(await blob.arrayBuffer());
  else throw new Error(`.${kind} форматтан мазмун чыгарылбайт (.docx, .doc, .pdf же .txt гана) — витринада сүрөттөмө көрүнөт`);
  const out = capHtml(html);
  if (!out.replace(/<[^>]*>/g, "").trim()) throw new Error("документтин ичинен текст табылган жок (сүрөт же скан болушу мүмкүн)");
  return out;
}

// Ката болсо "" кайтарат (мугалим материал жүктөгөндө колдонулат)
export async function makePreviewFromBlob(blob, fileName) {
  try { return await buildPreview(blob, fileName); }
  catch (e) { console.warn("Превью түзүлгөн жок:", e && e.message); return ""; }
}

export function dataUrlToBlob(url) {
  const comma = url.indexOf(",");
  const meta = url.slice(5, comma);               // мис.: application/pdf;base64
  const mime = meta.split(";")[0] || "application/octet-stream";
  const data = url.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(data)], { type: mime });
}

// Сакталган шилтемеден файлды алат. Ийгиликсиз болсо так себебин айтат.
export async function fetchFileBlob(url) {
  if (!url) throw new Error("файлдын шилтемеси сакталган эмес");
  if (url === "DATA_EMBEDDED") throw new Error("файл базада сакталган эмес");
  if (url.startsWith("data:")) return dataUrlToBlob(url);
  if (/drive\.google\.com|docs\.google\.com|disk\.yandex|yadi\.sk/i.test(url)) {
    throw new Error("файл Google Drive / Yandex Disk шилтемесинде — браузер аны окуй албайт, «Файлдан жүктөө» баскычын колдонуңуз");
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error("сервер " + resp.status + " деп жооп берди");
    return await resp.blob();
  } catch (e) {
    const isStorage = /firebasestorage\.googleapis\.com|\.firebasestorage\.app|storage\.googleapis\.com/i.test(url);
    if (isStorage) {
      // Storage SDK аркылуу дагы бир жолу аракет
      try {
        const { getApp } = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js");
        const { getStorage, ref, getBlob } = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js");
        return await getBlob(ref(getStorage(getApp()), url));
      } catch (e2) {
        throw new Error("файл Firebase Storage'да, бирок браузер аны окуй албады (CORS жөндөлгөн эмес) — «Файлдан жүктөө» баскычын колдонуңуз");
      }
    }
    throw new Error("файлды жүктөп алуу мүмкүн болгон жок (" + ((e && e.message) || e) + ")");
  }
}

// Сакталган шилтемеден превью түзөт; ката болсо себеби менен Error чыгарат
export async function buildPreviewFromUrl(url, fileName) {
  const blob = await fetchFileBlob(url);
  return buildPreview(blob, fileName);
}

// Ката болсо "" кайтарат
export async function makePreviewFromUrl(url, fileName) {
  try { return await buildPreviewFromUrl(url, fileName); }
  catch (e) { console.warn("Превью түзүлгөн жок:", e && e.message); return ""; }
}
