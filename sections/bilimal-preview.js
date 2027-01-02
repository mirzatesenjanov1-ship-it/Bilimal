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
  const headBuf = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const head = headBuf.slice(0, 8);
  const sig = String.fromCharCode(...head);
  const ext = extOf(fileName);
  const type = String(blob.type || "").toLowerCase();
  // Текст сыяктуу баш бөлүгү (BOM жана боштуктар алынат)
  const asText = new TextDecoder("latin1").decode(headBuf).replace(/^\uFEFF|^\xEF\xBB\xBF/, "").replace(/^[\s\0]+/, "");
  const lower = asText.toLowerCase();

  if (sig.startsWith("%PDF")) return "pdf";
  if (sig.startsWith("PK")) {
    // ZIP: docx болсо ичинде "word/" папкасы бар
    const probe = await blob.slice(0, Math.min(blob.size, 300000)).arrayBuffer();
    const txt = new TextDecoder("latin1").decode(new Uint8Array(probe));
    if (txt.includes("word/")) return "docx";
    if (txt.includes("ppt/")) return "pptx";
    if (txt.includes("xl/")) return "xlsx";
    return ext === "docx" ? "docx" : "zip";
  }
  if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0) return "doc"; // Word 97-2003 (OLE)
  if (lower.startsWith("{\\rtf")) return "rtf";                       // .doc деп сакталган RTF
  if (/^mime-version:|^content-type:\s*multipart/m.test(lower.slice(0, 2000))) return "mht"; // "Веб-барак, бир файл" (.mht)
  if (lower.startsWith("<?xml") && (lower.includes("w:worddocument") || lower.includes("pkg:package"))) return "wordxml"; // Word 2003 XML
  if (lower.startsWith("<") && /<html|<!doctype html|<body|urn:schemas-microsoft-com:office/.test(lower)) return "html"; // .doc деп сакталган веб-барак
  if (head[0] === 0xFE && head[1] === 0x37 && head[2] === 0x00 && head[3] === 0x23) return "word6"; // Word 6/95
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (type.includes("wordprocessingml") || ext === "docx") return "docx";
  if (type.startsWith("text/plain") || ext === "txt") return "txt";
  if (ext === "doc") return "doc-unknown";
  return ext || "белгисиз";
}

function hexHead(u8) {
  return Array.from(u8.slice(0, 8)).map(b => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

// ---------- RTF (көп учурда .doc деп сакталат) ----------
const CHARSET_CP = { 0: 1252, 1: 0, 2: 0, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
const decoderCache = {};
function decodeByte(b, cp) {
  if (b < 0x80) return String.fromCharCode(b);
  const label = cp === 10000 ? "macintosh" : "windows-" + (cp || 1252);
  try {
    if (!decoderCache[label]) decoderCache[label] = new TextDecoder(label);
    return decoderCache[label].decode(new Uint8Array([b]));
  } catch (e) {
    return String.fromCharCode(CP1252[b] || b);
  }
}

export function rtfToHtml(rtf) {
  const SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "headerl", "headerr", "headerf",
    "footer", "footerl", "footerr", "footerf", "footnote", "annotation", "themedata", "colorschememapping", "latentstyles",
    "datastore", "xmlnstbl", "listtable", "listoverridetable", "rsidtbl", "generator", "mmathPr", "pgdsctbl", "filetbl",
    "revtbl", "bkmkstart", "bkmkend", "field_inst", "fldinst", "xe", "tc", "shppict", "nonshppict", "blipuid", "sp", "sn", "sv", "wgrffmtfilter", "passwordhash"]);
  let defaultCp = 1252;
  const m = rtf.match(/\\ansicpg(\d+)/);
  if (m) defaultCp = Number(m[1]);
  // Шрифттердин кодировкасы
  const fontCp = {};
  const ft = rtf.indexOf("{\\fonttbl");
  if (ft >= 0) {
    const re = /\\f(\d+)[^{}]*?\\fcharset(\d+)/g;
    let mm;
    const chunk = rtf.slice(ft, ft + 60000);
    while ((mm = re.exec(chunk))) fontCp[mm[1]] = CHARSET_CP[Number(mm[2])] ?? defaultCp;
  }

  const blocks = []; // {type:"p", text} | {type:"table", rows}
  let para = "", cell = [], row = [], table = null, inTbl = false;
  const stack = [];
  let st = { skip: false, uc: 1, cp: defaultCp };
  let ucSkip = 0;
  const addText = t => { if (!st.skip) para += t; };
  const endPara = () => {
    if (inTbl) { cell.push(para); }
    else {
      if (table) { if (row.length) table.rows.push(row); blocks.push(table); table = null; row = []; }
      blocks.push({ type: "p", text: para });
    }
    para = "";
  };
  let i = 0;
  const n = rtf.length;
  while (i < n) {
    const ch = rtf[i];
    if (ch === "{") { stack.push({ ...st }); i++; continue; }
    if (ch === "}") { st = stack.pop() || st; i++; continue; }
    if (ch === "\r" || ch === "\n") { i++; continue; }
    if (ch !== "\\") {
      if (ucSkip > 0) { ucSkip--; i++; continue; }
      addText(ch); i++; continue;
    }
    // басмакөзөмөл сөз
    const next = rtf[i + 1];
    if (next === "\\" || next === "{" || next === "}") { if (ucSkip > 0) ucSkip--; else addText(next); i += 2; continue; }
    if (next === "'") {
      const b = parseInt(rtf.substr(i + 2, 2), 16);
      i += 4;
      if (ucSkip > 0) { ucSkip--; continue; }
      if (!isNaN(b)) addText(decodeByte(b, st.cp));
      continue;
    }
    if (next === "*") { st.skip = true; i += 2; continue; }
    if (next === "~") { addText(" "); i += 2; continue; }
    if (next === "-") { i += 2; continue; }
    if (next === "_") { addText("-"); i += 2; continue; }
    const cw = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 40));
    if (!cw) { i += 2; continue; }
    i += cw[0].length;
    const word = cw[1], arg = cw[2] !== undefined ? Number(cw[2]) : null;
    if (SKIP.has(word)) { st.skip = true; continue; }
    if (st.skip) continue;
    switch (word) {
      case "par": case "sect": case "page": endPara(); break;
      case "line": addText("\n"); break;
      case "tab": addText("\t"); break;
      case "intbl": inTbl = true; if (!table && !st.skip) table = { type: "table", rows: [] }; break;
      case "pard": inTbl = false; break;
      case "cell": case "nestcell":
        if (!st.skip) { if (!table) table = { type: "table", rows: [] }; cell.push(para); para = ""; row.push(cell.join("\n")); cell = []; }
        break;
      case "row": case "nestrow":
        if (!st.skip) { if (!table) table = { type: "table", rows: [] }; if (row.length) table.rows.push(row); row = []; inTbl = false; }
        break;
      case "uc": st.uc = arg ?? 1; break;
      case "u": {
        let code = arg ?? 0;
        if (code < 0) code += 65536;
        addText(String.fromCharCode(code));
        ucSkip = st.uc;
        break;
      }
      case "f": st.cp = fontCp[String(arg)] ?? defaultCp; break;
      case "emdash": addText("—"); break;
      case "endash": addText("–"); break;
      case "bullet": addText("•"); break;
      case "lquote": addText("‘"); break;
      case "rquote": addText("’"); break;
      case "ldblquote": addText("“"); break;
      case "rdblquote": addText("”"); break;
      default: break;
    }
  }
  if (para) endPara();
  if (table) { if (row.length) table.rows.push(row); blocks.push(table); }
  return blocksToHtml(blocks);
}

function blocksToHtml(blocks) {
  return blocks.map(b => {
    if (b.type === "p") {
      const t = String(b.text || "").trim();
      return t ? `<p>${escapeHtml(t).replace(/\n/g, "<br>")}</p>` : "";
    }
    const rows = (b.rows || []).filter(r => r.some(c => String(c).trim()));
    if (!rows.length) return "";
    return "<table><tbody>" + rows.map(r => "<tr>" + r.map(c => `<td>${escapeHtml(String(c).trim()).replace(/\n/g, "<br>")}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
  }).join("");
}

// ---------- HTML / MHT / Word 2003 XML (.doc деп сакталган) ----------
function charsetOf(s) {
  const m = /charset\s*=\s*"?([\w-]+)/i.exec(s);
  return m ? m[1].toLowerCase() : "";
}
function decodeBytes(u8, charset) {
  try { return new TextDecoder(charset || "utf-8").decode(u8); }
  catch (e) { return new TextDecoder("utf-8").decode(u8); }
}
function htmlStringToPreview(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("style, script, head, xml, o\\:p").forEach(el => el.remove());
  return (doc.body && doc.body.innerHTML) || "";
}
async function htmlFileToHtml(blob) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  const probe = new TextDecoder("latin1").decode(u8.slice(0, 4000));
  return htmlStringToPreview(decodeBytes(u8, charsetOf(probe) || "utf-8"));
}
function qpDecodeToBytes(s) {
  const out = [];
  const t = s.replace(/=\r?\n/g, "");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(t.substr(i + 1, 2))) { out.push(parseInt(t.substr(i + 1, 2), 16)); i += 2; }
    else out.push(t.charCodeAt(i) & 0xFF);
  }
  return new Uint8Array(out);
}
async function mhtToHtml(blob) {
  const raw = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
  const bm = /boundary="?([^"\r\n;]+)"?/i.exec(raw);
  const parts = bm ? raw.split("--" + bm[1]) : [raw];
  for (const part of parts) {
    const sep = part.search(/\r?\n\r?\n/);
    if (sep < 0) continue;
    const headers = part.slice(0, sep);
    if (!/content-type:\s*text\/html/i.test(headers)) continue;
    let body = part.slice(sep).replace(/^\r?\n\r?\n/, "");
    let bytes;
    if (/content-transfer-encoding:\s*base64/i.test(headers)) {
      const bin = atob(body.replace(/[^A-Za-z0-9+/=]/g, ""));
      bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    } else if (/content-transfer-encoding:\s*quoted-printable/i.test(headers)) {
      bytes = qpDecodeToBytes(body);
    } else {
      bytes = Uint8Array.from(body, c => c.charCodeAt(0) & 0xFF);
    }
    return htmlStringToPreview(decodeBytes(bytes, charsetOf(headers) || "utf-8"));
  }
  throw new Error("MHT файлдын ичинен HTML бөлүгү табылган жок");
}
async function wordXmlToHtml(blob) {
  const xml = new DOMParser().parseFromString(await blob.text(), "application/xml");
  const blocks = [];
  const textOf = el => Array.from(el.getElementsByTagName("*")).map(x =>
    x.localName === "t" ? x.textContent : (x.localName === "br" || x.localName === "cr") ? "\n" : x.localName === "tab" ? "\t" : "").join("");
  const body = Array.from(xml.getElementsByTagName("*")).find(x => x.localName === "body");
  if (!body) throw new Error("Word XML файлынын ичинде документ табылган жок");
  const walk = node => {
    for (const el of Array.from(node.children)) {
      if (el.localName === "p") blocks.push({ type: "p", text: textOf(el) });
      else if (el.localName === "tbl") {
        const rows = Array.from(el.children).filter(x => x.localName === "tr")
          .map(tr => Array.from(tr.children).filter(x => x.localName === "tc")
            .map(tc => Array.from(tc.children).filter(x => x.localName === "p").map(textOf).join("\n")));
        blocks.push({ type: "table", rows });
      } else walk(el);
    }
  };
  walk(body);
  return blocksToHtml(blocks);
}

// ---------- OLE (Compound File) окугуч — cfb.js ача албаса запас ----------
export function readOleStreams(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getUint32(0, true) !== 0xE011CFD0) throw new Error("OLE белгиси жок");
  const secShift = dv.getUint16(0x1E, true), miniShift = dv.getUint16(0x20, true);
  const secSize = 1 << secShift, miniSize = 1 << miniShift;
  const firstDir = dv.getInt32(0x30, true), cutoff = dv.getUint32(0x38, true);
  const firstMiniFat = dv.getInt32(0x3C, true), firstDifat = dv.getInt32(0x44, true);
  const sectorOff = sid => (sid + 1) * secSize;
  // DIFAT → FAT
  const fatSids = [];
  for (let k = 0; k < 109; k++) { const sid = dv.getInt32(0x4C + k * 4, true); if (sid >= 0) fatSids.push(sid); }
  let d = firstDifat, guard = 0;
  while (d >= 0 && guard++ < 10000 && sectorOff(d) + secSize <= u8.length) {
    for (let k = 0; k < secSize / 4 - 1; k++) { const sid = dv.getInt32(sectorOff(d) + k * 4, true); if (sid >= 0) fatSids.push(sid); }
    d = dv.getInt32(sectorOff(d) + secSize - 4, true);
  }
  const fat = [];
  for (const fs of fatSids) {
    const off = sectorOff(fs);
    for (let k = 0; k < secSize / 4 && off + k * 4 + 4 <= u8.length; k++) fat.push(dv.getInt32(off + k * 4, true));
  }
  const chain = start => {
    const out = [];
    let sid = start, g = 0;
    while (sid >= 0 && sid < fat.length && g++ < 1000000) { out.push(sid); sid = fat[sid]; }
    return out;
  };
  const readChain = (start, size) => {
    const sids = chain(start);
    const buf = new Uint8Array(sids.length * secSize);
    sids.forEach((sid, k) => { const off = sectorOff(sid); buf.set(u8.subarray(off, Math.min(off + secSize, u8.length)), k * secSize); });
    return size != null ? buf.subarray(0, size) : buf;
  };
  const dir = readChain(firstDir);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLen = ddv.getUint16(off + 64, true);
    let name = "";
    for (let k = 0; k < Math.max(0, nameLen / 2 - 1); k++) name += String.fromCharCode(ddv.getUint16(off + k * 2, true));
    entries.push({ name, type: dir[off + 66], start: ddv.getInt32(off + 116, true), size: ddv.getUint32(off + 120, true) });
  }
  const root = entries.find(e => e.type === 5);
  const miniStream = root ? readChain(root.start, root.size) : new Uint8Array(0);
  const miniFat = [];
  if (firstMiniFat >= 0) {
    const mf = readChain(firstMiniFat);
    const mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
    for (let k = 0; k + 4 <= mf.length; k += 4) miniFat.push(mdv.getInt32(k, true));
  }
  return name => {
    const e = entries.find(x => x.type === 2 && x.name === name);
    if (!e) return null;
    if (e.size < cutoff) {
      const out = new Uint8Array(e.size);
      let sid = e.start, pos = 0, g = 0;
      while (sid >= 0 && pos < e.size && g++ < 1000000) {
        const off = sid * miniSize;
        const len = Math.min(miniSize, e.size - pos);
        out.set(miniStream.subarray(off, off + len), pos);
        pos += len;
        sid = miniFat[sid];
      }
      return out;
    }
    return readChain(e.start, e.size);
  };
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
  return docTextFromStreams(name => { const e = CFB.find(cfb, name); return e ? toU8(e.content) : null; });
}

export function docTextFromStreams(getStream) {
  const wd = getStream("WordDocument");
  if (!wd) throw new Error("бул Word документи эмес (ичинде WordDocument жок — .xls же .ppt болушу мүмкүн)");
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  if (dv.getUint16(0, true) !== 0xA5EC) throw new Error("Word документинин башы туура эмес");
  if (dv.getUint16(2, true) < 0x00C1) throw new Error("бул Word 6/95 форматы (өтө эски) — файлды Word'до .docx кылып сактап, «Файлдан жүктөө» менен кайра жүктөңүз");
  const flags = dv.getUint16(0x0A, true);
  if (flags & 0x0100) throw new Error("документ сырсөз менен корголгон — сырсөзсүз .docx кылып сактаңыз");
  const tableName = (flags & 0x0200) ? "1Table" : "0Table";
  const tb = getStream(tableName);
  if (!tb) throw new Error("документтин " + tableName + " бөлүгү табылган жок");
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
  if (!lcbClx || fcClx + lcbClx > tb.length) return docTextFallback(wd, dv, ccpText, fcPlcfBtePapx, lcbPlcfBtePapx, tb);

  // Clx: Prc (0x01) бөлүктөрүн өткөрүп, Pcdt (0x02) табабыз
  let p = fcClx;
  const end = fcClx + lcbClx;
  while (p < end && tb[p] === 0x01) p += 3 + tv.getUint16(p + 1, true);
  if (tb[p] !== 0x02) return docTextFallback(wd, dv, ccpText, fcPlcfBtePapx, lcbPlcfBtePapx, tb);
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

// Piece table окулбаса: текстти FIB'деги fcMin'ден түз окуйт (жөнөкөй, "fast save" эмес файлдар)
function docTextFallback(wd, dv, ccpText, fcPlcfBtePapx, lcbPlcfBtePapx, tb) {
  const fcMin = dv.getUint32(0x18, true);
  const count = ccpText > 0 ? ccpText : Math.floor((wd.length - fcMin) / 2);
  if (!fcMin || fcMin >= wd.length) throw new Error("документтин текстинин орду табылган жок");
  let u16 = "", fcs16 = [];
  for (let k = 0; k < count && fcMin + k * 2 + 1 < wd.length; k++) { u16 += String.fromCharCode(dv.getUint16(fcMin + k * 2, true)); fcs16.push(fcMin + k * 2); }
  let b8 = "", fcs8 = [];
  for (let k = 0; k < count && fcMin + k < wd.length; k++) { const b = wd[fcMin + k]; b8 += String.fromCharCode(CP1252[b] || b); fcs8.push(fcMin + k); }
  // Кайсынысы "чыныгы текстке" көбүрөөк окшош
  const score = t => (t.match(/[A-Za-zА-Яа-яЁёҮүӨөҢң0-9 .,\r]/g) || []).length / Math.max(1, t.length);
  const use16 = score(u16) >= score(b8);
  return { text: use16 ? u16 : b8, fcs: use16 ? fcs16 : fcs8, wd, tb, fcPlcfBtePapx, lcbPlcfBtePapx };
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
  // 1-кадам: OLE контейнерин ачуу (cfb.js, болбосо өзүбүздүн окугуч)
  let getStream = null, err1 = null;
  if (CFB) {
    try {
      const cfb = CFB.read(u8, { type: "array" });
      getStream = name => { const e = CFB.find(cfb, name); return e && e.content ? toU8(e.content) : null; };
      if (!getStream("WordDocument")) getStream = null;
    } catch (e) { err1 = e; }
  }
  if (!getStream) {
    try { getStream = readOleStreams(u8); }
    catch (e) {
      throw new Error(`1-кадам (Word файлын ачуу) ийгиликсиз: ${(err1 && err1.message) || e.message}. Файлдын өлчөмү ${u8.length} байт, башы: ${hexHead(u8)}`);
    }
  }
  // 2-кадам: тексттин бөлүктөрүн окуу
  let info;
  try { info = docTextFromStreams(getStream); }
  catch (e) { throw new Error("2-кадам (тексти окуу) ийгиликсиз: " + e.message); }
  let html = null;
  try { html = docInfoToHtml(info); } catch (e) { html = null; }
  // Абзац касиеттери окулбаса — жөнөкөй ыкма менен (таблицалар болжолдуу бөлүнөт)
  return html || docTextToHtml(info.text);
}

async function docToHtml(arrayBuffer) {
  let CFB = null;
  try { CFB = await loadScript("https://cdn.jsdelivr.net/npm/cfb@1.2.2/dist/cfb.min.js", "CFB"); }
  catch (e) { CFB = null; } // китепкана жүктөлбөсө да өзүбүздүн окугуч иштейт
  return docBinaryToHtml(new Uint8Array(arrayBuffer), CFB);
}

// Файлдан (File/Blob) превью түзөт. Түзүлбөсө себеби менен Error чыгарат.
export async function buildPreview(blob, fileName) {
  if (!blob || !blob.size) throw new Error("файл бош");
  const kind = await detectKind(blob, fileName);
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  console.info("Bilimal превью:", { file: fileName, size: blob.size, type: blob.type, kind, head: hexHead(head) });
  let html = "";
  if (kind === "docx") html = await docxToHtml(await blob.arrayBuffer());
  else if (kind === "pdf") html = await pdfToHtml(await blob.arrayBuffer());
  else if (kind === "txt") html = textToHtml(await blob.text());
  else if (kind === "doc") html = await docToHtml(await blob.arrayBuffer());
  else if (kind === "rtf") html = rtfToHtml(new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer())));
  else if (kind === "html") html = await htmlFileToHtml(blob);
  else if (kind === "mht") html = await mhtToHtml(blob);
  else if (kind === "wordxml") html = await wordXmlToHtml(blob);
  else if (kind === "word6") throw new Error("бул Word 6/95 форматы (өтө эски) — файлды Word'до .docx кылып сактап, «Файлдан жүктөө» менен кайра жүктөңүз");
  else if (kind === "doc-unknown") throw new Error(`файлдын аты .doc, бирок ичи белгисиз форматта (өлчөмү ${blob.size} байт, башы: ${hexHead(head)}) — Word'до «Сохранить как → .docx» кылып, «Файлдан жүктөө» менен кайра жүктөңүз`);
  else throw new Error(`.${kind} форматтан мазмун чыгарылбайт (.docx, .doc, .rtf, .pdf же .txt гана) — витринада сүрөттөмө көрүнөт`);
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
