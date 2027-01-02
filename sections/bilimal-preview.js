// Bilimal.org — материалдын толук мазмунун витринада көрсөтүү үчүн алдын ала көрүнүш (превью) түзүү
// Файлды /sections/bilimal-preview.js дарегине коюңуз.
//
// .docx  → mammoth.js менен HTML (таблицалар, тизмелер, аталыштар сакталат; сүрөттөр алынбайт)
// .pdf   → pdf.js менен текст (бет-бет)
// .txt   → текст
// Башка форматтар (ppt, xls, zip ж.б.) үчүн превью түзүлбөйт — витринада сүрөттөмө көрсөтүлөт.
// Бардыгы браузерде, акысыз CDN китепканалары менен иштейт.

import DOMPurify from "https://cdn.jsdelivr.net/npm/dompurify@3.1.6/+esm";

export const MAX_PREVIEW_CHARS = 250000; // базада бир материалга ~250 КБ чейин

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
    s.onload = () => resolve(window[globalName]);
    s.onerror = () => reject(new Error("Китепкана жүктөлгөн жок: " + src));
    document.head.appendChild(s);
  });
}

const escapeHtml = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);

function textToHtml(text) {
  return String(text || "").split(/\n{2,}/).map(par => `<p>${escapeHtml(par).replace(/\n/g, "<br>")}</p>`).join("");
}

// Өтө узун болсо, аягын кесип, эскертүү кошот
function capHtml(html) {
  let clean = sanitizePreview(html);
  if (clean.length <= MAX_PREVIEW_CHARS) return clean;
  const div = document.createElement("div");
  div.innerHTML = clean;
  while (div.lastChild && div.innerHTML.length > MAX_PREVIEW_CHARS - 200) div.removeChild(div.lastChild);
  div.insertAdjacentHTML("beforeend", "<p><b>… Материалдын калган бөлүгү толук файлда.</b></p>");
  return div.innerHTML;
}

function extOf(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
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

// Файлдан (File/Blob) превью түзөт. Түзүлбөсө "" кайтарат.
export async function makePreviewFromBlob(blob, fileName) {
  const ext = extOf(fileName) || (blob.type === "application/pdf" ? "pdf" : "");
  try {
    if (ext === "docx") return capHtml(await docxToHtml(await blob.arrayBuffer()));
    if (ext === "pdf") return capHtml(await pdfToHtml(await blob.arrayBuffer()));
    if (ext === "txt") return capHtml(textToHtml(await blob.text()));
  } catch (e) {
    console.warn("Превью түзүлгөн жок:", e);
  }
  return "";
}

// Сакталган шилтемеден (data: шилтеме же сактагычтын шилтемеси) превью түзөт.
// Google Drive сыяктуу сырткы шилтемелерди браузер окуй албайт — алар үчүн "" кайтат.
export async function makePreviewFromUrl(url, fileName) {
  if (!url) return "";
  try {
    const resp = await fetch(url);
    if (!resp.ok) return "";
    return await makePreviewFromBlob(await resp.blob(), fileName);
  } catch (e) {
    return "";
  }
}
