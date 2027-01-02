// Bilimal.org — материалдын толук мазмунун витринада көрсөтүү үчүн алдын ала көрүнүш (превью) түзүү
// Файлды /sections/bilimal-preview.js дарегине коюңуз.
//
// .docx  → mammoth.js менен HTML (таблицалар, тизмелер, аталыштар сакталат; сүрөттөр алынбайт)
// .pdf   → pdf.js менен текст (бет-бет, 40 бетке чейин)
// .txt   → текст
// Башка форматтар (эски .doc, ppt, xls, zip ж.б.) үчүн превью түзүлбөйт — витринада сүрөттөмө көрүнөт.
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

// Файлдан (File/Blob) превью түзөт. Түзүлбөсө себеби менен Error чыгарат.
export async function buildPreview(blob, fileName) {
  if (!blob || !blob.size) throw new Error("файл бош");
  const kind = await detectKind(blob, fileName);
  let html = "";
  if (kind === "docx") html = await docxToHtml(await blob.arrayBuffer());
  else if (kind === "pdf") html = await pdfToHtml(await blob.arrayBuffer());
  else if (kind === "txt") html = textToHtml(await blob.text());
  else if (kind === "doc") throw new Error("эски .doc формат окулбайт — файлды Word'до .docx кылып сактап, кайра жүктөңүз");
  else throw new Error(`.${kind} форматтан мазмун чыгарылбайт (.docx, .pdf же .txt гана)`);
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
