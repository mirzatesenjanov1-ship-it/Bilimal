// Bilimal.org — чекти автоматтык текшерүү жана буйрутма түзүү (жалпы модуль)
// Колдонулат: /sections/lesson-plans.html жана /sections/teacher-market.html
// Файлды /sections/bilimal-checkout.js дарегине коюңуз.
//
// Кантип иштейт (акысыз, банк API'сиз):
//  1. Чектин сүрөтүн браузердин өзүндө окуйт (Tesseract.js, акысыз OCR).
//  2. Андан сумманы, дата/убакытты жана транзакция (чек) номерин табат.
//  3. Сумма жетиштүү, дата акыркы 24 саатта жана номер мурда колдонулбаган болсо,
//     буйрутма "auto_approved" болуп, материал дароо 12 саатка ачылат.
//  4. Бир нерсе так окулбаса, буйрутма "pending" болуп, сайт ээси admin-orders.html
//     барагында колу менен тастыктайт.
// Номердин кайталанбашын Firebase эрежелери серверде текшерет (receipts_used).

import { ref, get, update, push, onValue, serverTimestamp, increment } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

export const ACCESS_DURATION_MS = 12 * 60 * 60 * 1000;   // материал канча убакытка ачылат
export const MAX_RECEIPT_AGE_MS = 24 * 60 * 60 * 1000;   // чек канчалык эски болсо кабыл алынат
const BISHKEK_OFFSET_MS = 6 * 60 * 60 * 1000;            // Кыргызстан убактысы UTC+6
const SITE_PHONE_DIGITS = "996706035765";

// ---------- жардамчылар ----------
const LOOKALIKE = { "А":"A","В":"B","Е":"E","К":"K","М":"M","Н":"H","О":"O","Р":"P","С":"C","Т":"T","Х":"X","У":"Y","І":"I" };

export function normalizeTxKey(s) {
  const up = String(s || "").toUpperCase().replace(/[АВЕКМНОРСТХУІ]/g, ch => LOOKALIKE[ch] || ch);
  const key = up.replace(/[^A-Z0-9]/g, "");
  return key.length >= 6 && key.length <= 40 ? key : "";
}

function toNumber(intPart, frac) {
  const n = Number(String(intPart).replace(/[\s\u00a0]/g, "") + (frac ? "." + frac : ""));
  return Number.isFinite(n) ? n : null;
}

function bishkekParts(epochMs) {
  const d = new Date(epochMs + BISHKEK_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

function bishkekToEpoch(y, m, d, hh = 0, mi = 0, ss = 0) {
  return Date.UTC(y, m - 1, d, hh, mi, ss) - BISHKEK_OFFSET_MS;
}

const MONTHS = [
  [/^янв|^jan|^үчтүн/i, 1], [/^фев|^feb|^бирдин/i, 2], [/^мар|^mar|^жалган куран/i, 3], [/^апр|^apr|^чын куран/i, 4],
  [/^ма[йя]|^may|^бугу/i, 5], [/^июн|^jun|^кулжа/i, 6], [/^июл|^jul|^теке/i, 7], [/^авг|^aug|^баш оона/i, 8],
  [/^сен|^sep|^аяк оона/i, 9], [/^окт|^oct|^тогуздун/i, 10], [/^ноя|^nov|^жетинин/i, 11], [/^дек|^dec|^бештин/i, 12]
];
function monthFromWord(w) {
  for (const [re, n] of MONTHS) if (re.test(w)) return n;
  return 0;
}

// ---------- чектин текстин талдоо ----------
export function parseReceiptText(text, nowMs = Date.now()) {
  const raw = String(text || "").replace(/\r/g, "");
  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);

  // 1) ДАТА ЖАНА УБАКЫТ
  const dateCands = [];
  const today = bishkekParts(nowMs);
  const timeRe = /(?:^|[^\d])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?!\d)/;
  const pushDate = (y, m, d, line) => {
    if (y < 100) y += 2000;
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2100)) return;
    const rest = line;
    const t = rest.match(timeRe);
    const hasTime = Boolean(t);
    const epoch = hasTime ? bishkekToEpoch(y, m, d, Number(t[1]), Number(t[2]), Number(t[3] || 0)) : bishkekToEpoch(y, m, d);
    dateCands.push({ epoch, hasTime, text: line.slice(0, 80) });
  };
  lines.forEach((line, i) => {
    const withNext = line + " " + (lines[i + 1] || "");
    let m;
    const reNum = /(?<!\d)(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4}|\d{2})(?!\d)/g;
    while ((m = reNum.exec(line))) pushDate(Number(m[3]), Number(m[2]), Number(m[1]), line.slice(m.index + m[0].length) + " " + (lines[i + 1] || ""));
    const reIso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
    while ((m = reIso.exec(line))) pushDate(Number(m[1]), Number(m[2]), Number(m[3]), line.slice(m.index + m[0].length) + " " + (lines[i + 1] || ""));
    const reWord = /(?<!\d)(\d{1,2})\s+([A-Za-zА-Яа-яЁёҮүӨөҢң]{3,12})\.?,?\s*(\d{4})?/g;
    while ((m = reWord.exec(line))) {
      const mon = monthFromWord(m[2]);
      if (mon) pushDate(m[3] ? Number(m[3]) : today.y, mon, Number(m[1]), line.slice(m.index + m[0].length) + " " + (lines[i + 1] || ""));
    }
    if (/сегодня|бүгүн|today/i.test(line)) pushDate(today.y, today.m, today.d, withNext);
    if (/вчера|кечээ|yesterday/i.test(line)) {
      const y = bishkekParts(nowMs - 24 * 3600e3);
      pushDate(y.y, y.m, y.d, withNext);
    }
  });
  // Эң акыркы, бирок келечекте эмес датаны тандайбыз
  const valid = dateCands.filter(c => c.epoch <= nowMs + 10 * 60 * 1000).sort((a, b) => b.epoch - a.epoch);
  const paid = valid[0] || null;

  // 2) СУММА
  const cleanForNumbers = s => s
    .replace(/(?<!\d)\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4}(?!\d)/g, " ")
    .replace(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g, " ")
    .replace(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g, " ");
  const numRe = /(?<![\d.,])(\d{1,3}(?:[ \u00a0]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d])/g;
  const currencyAfter = /^\s*(сом|som|kgs|с\b|c\b|⃀)/i;
  const keywordRe = /(сумм|итого|к оплате|оплачен|переведен|перевод на сумму|списан|төлөнд|которулду|amount|total)/i;
  const skipRe = /(комисс|баланс|остаток|кэшбэк|cashback|бонус|лимит)/i;
  const kwAmounts = [], curAmounts = [];
  lines.forEach((line, i) => {
    const l = cleanForNumbers(line);
    const isKw = keywordRe.test(line) && !skipRe.test(line);
    const scan = (str, into, requireCurrency) => {
      let m;
      numRe.lastIndex = 0;
      while ((m = numRe.exec(str))) {
        const digits = m[1].replace(/[\s\u00a0]/g, "");
        if (digits.length > 7) continue;               // телефон, эсеп номери ж.б.
        const after = str.slice(m.index + m[0].length);
        if (requireCurrency && !currencyAfter.test(after)) continue;
        const n = toNumber(m[1], m[2]);
        if (n !== null && n > 0) into.push(n);
      }
    };
    if (isKw) {
      const before = kwAmounts.length;
      scan(l, kwAmounts, false);
      if (kwAmounts.length === before && lines[i + 1]) scan(cleanForNumbers(lines[i + 1]), kwAmounts, false);
    }
    if (!skipRe.test(line)) scan(l, curAmounts, true);
  });
  const amountList = kwAmounts.length ? kwAmounts : curAmounts;
  const amount = amountList.length ? Math.max(...amountList) : null;

  // 3) ТРАНЗАКЦИЯ / ЧЕК НОМЕРИ
  const txKeyword = /(транзакц|операци|квитанц|чек|платеж|платёж|reference|ref\b|transaction|txn|id\b|№)/i;
  const txBad = /(телефон|тел\.|получател|отправител|сч[её]т|карт|инн|бик|лицев|абонент)/i;
  let txId = "";
  for (let i = 0; i < lines.length && !txId; i++) {
    const line = lines[i];
    if (!txKeyword.test(line) || txBad.test(line)) continue;
    const tail = line.replace(/^.*?(транзакц\S*|операци\S*|квитанц\S*|чек\S*|платеж\S*|платёж\S*|reference|ref|transaction|txn|id|№)/i, "");
    const pools = [tail, lines[i + 1] || ""];
    for (const pool of pools) {
      const toks = pool.match(/[A-Za-zА-Яа-я0-9][A-Za-zА-Яа-я0-9\-]{5,}/g) || [];
      for (const tok of toks) {
        const digitsOnly = tok.replace(/\D/g, "");
        if (digitsOnly.length < 4) continue;
        if (/^(\+?996|0)\d{9}$/.test(tok.replace(/[-\s]/g, "")) || digitsOnly.includes(SITE_PHONE_DIGITS)) continue;
        if (/^\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4}$/.test(tok)) continue;
        txId = tok;
        break;
      }
      if (txId) break;
    }
  }

  return {
    amount,
    paidAt: paid ? paid.epoch : null,
    paidAtHasTime: paid ? paid.hasTime : false,
    txId,
    txKey: normalizeTxKey(txId)
  };
}

// ---------- OCR (Tesseract.js, CDN'ден акысыз) ----------
let tesseractLoading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tesseractLoading) {
    tesseractLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => { tesseractLoading = null; reject(new Error("Чекти окуучу программа жүктөлгөн жок.")); };
      document.head.appendChild(s);
    });
  }
  return tesseractLoading;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Сүрөттү ачуу мүмкүн болгон жок. Башка сүрөт тандаңыз.")); };
    img.src = url;
  });
}

function drawToCanvas(img, maxSide, minWidth = 0) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  let scale = Math.min(1, maxSide / Math.max(w0, h0));
  if (minWidth && w0 * scale < minWidth) scale = Math.min(3, minWidth / w0);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w0 * scale));
  c.height = Math.max(1, Math.round(h0 * scale));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export async function ocrReceipt(file, onProgress) {
  const T = await loadTesseract();
  const img = await loadImage(file);
  const canvas = drawToCanvas(img, 2400, 1200);
  const res = await T.recognize(canvas, "rus+eng", {
    logger: m => { if (onProgress && m && m.status === "recognizing text") onProgress(Math.round((m.progress || 0) * 100)); }
  });
  return (res && res.data && res.data.text) || "";
}

// ---------- чекти сактоо үчүн даярдоо ----------
async function sha256Hex(file) {
  try {
    const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    const raw = file.name + "_" + file.size + "_" + file.lastModified;
    return ("f" + btoa(unescape(encodeURIComponent(raw))).replace(/[^a-zA-Z0-9]/g, "")).slice(0, 80);
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Файлды окуу мүмкүн болгон жок."));
    r.readAsDataURL(file);
  });
}

async function compressReceipt(file, isPdf) {
  if (isPdf) {
    if (file.size > 600 * 1024) throw new Error("PDF файл өтө чоң (600 КБ чейин). Анын ордуна чектин скриншотун жүктөңүз.");
    const data = await readAsDataUrl(file);
    return "data:application/pdf;base64," + data.split(",").pop();
  }
  const img = await loadImage(file);
  let maxSide = 1400, quality = 0.75;
  for (let i = 0; i < 6; i++) {
    const out = drawToCanvas(img, maxSide).toDataURL("image/jpeg", quality);
    if (out.length < 450000) return out;
    maxSide = Math.round(maxSide * 0.8);
    quality = Math.max(0.5, quality - 0.05);
  }
  throw new Error("Сүрөт өтө чоң. Кичирээк скриншот жүктөңүз.");
}

// Сервердин убактысы (колдонуучунун сааты туура эмес болсо да так иштеши үчүн)
function serverOffsetOnce(db) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const unsub = onValue(ref(db, ".info/serverTimeOffset"), snap => { finish(Number(snap.val() || 0)); setTimeout(() => unsub(), 0); }, () => finish(0));
    setTimeout(() => finish(0), 3000);
  });
}

// ---------- БУЙРУТМА ТҮЗҮҮ ----------
// items: market_items'тен алынган материалдар ([{ id, title, price, authorUid }, ...])
// Кайтарат: { orderId, status: "auto_approved" | "pending", reasons: [...], check }
export async function submitOrder({ db, user, email, items, file, manualTxId = "", serverNow = null, onStatus = () => {} }) {
  if (!user) throw new Error("Алгач аккаунтуңузга кириңиз.");
  if (!serverNow) {
    const offset = await serverOffsetOnce(db);
    serverNow = () => Date.now() + offset;
  }
  if (!file) throw new Error("Төлөм чектин сүрөтүн же PDF файлын тиркеңиз.");
  const paidItems = (items || []).filter(i => Number(i.price) > 0);
  if (!paidItems.length) throw new Error("Төлөнө турган материал жок.");

  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (!isPdf && !(file.type || "").startsWith("image/")) throw new Error("Чектин сүрөтүн же PDF файлын гана тиркеңиз.");

  // Бир эле файлды кайра жүктөөгө болбойт
  onStatus("Чек текшерилүүдө...");
  const receiptHash = await sha256Hex(file);
  if ((await get(ref(db, `receipt_hashes/${receiptHash}`))).exists()) {
    throw new Error("Бул чек буга чейин колдонулган! Башка жарактуу чек колдонуңуз.");
  }

  const total = paidItems.reduce((a, i) => a + (Number(i.price) || 0), 0);
  const reasons = [];
  let check = { amount: null, paidAt: null, txId: "", txKey: "" };

  if (isPdf) {
    reasons.push("PDF чек автоматтык окулбайт");
  } else {
    try {
      onStatus("Чек окулууда... (бир нече секунд)");
      const text = await ocrReceipt(file, p => onStatus(`Чек окулууда... ${p}%`));
      check = parseReceiptText(text, serverNow());
    } catch (e) {
      reasons.push("Чекти окуу мүмкүн болгон жок");
    }
  }

  // Колу менен жазылган номер чектин өзүндө болсо гана эсептелет
  const manualKey = normalizeTxKey(manualTxId);
  if (!check.txKey && manualKey && !isPdf) reasons.push("Жазылган транзакция номери чектен табылган жок");
  if (check.txKey && manualKey && manualKey !== check.txKey) reasons.push("Жазылган номер чектеги номерге дал келген жок");

  const now = serverNow();
  if (!isPdf && !reasons.length) {
    if (check.amount === null) reasons.push("Сумма табылган жок");
    else if (check.amount + 0.001 < total) reasons.push(`Чектеги сумма (${check.amount} сом) ${total} сомдон аз`);
    if (check.paidAt === null) reasons.push("Төлөмдүн датасы табылган жок");
    else if (now - check.paidAt > MAX_RECEIPT_AGE_MS) reasons.push("Чек 24 сааттан эски");
    else if (!check.paidAtHasTime && JSON.stringify(bishkekParts(check.paidAt)) !== JSON.stringify(bishkekParts(now))) reasons.push("Чекте убакыт жок жана дата бүгүнкү эмес");
    if (!check.txKey) reasons.push("Транзакция номери табылган жок");
  }

  // Номер мурда колдонулганбы (акыркы чечимди сервер эрежеси чыгарат)
  let txKey = check.txKey;
  if (txKey && (await get(ref(db, `receipts_used/${txKey}`))).exists()) {
    reasons.push("Бул транзакция номери мурда колдонулган");
    txKey = "";
  }

  const auto = !isPdf && reasons.length === 0 && Boolean(txKey);

  onStatus("Чектин сүрөтү сакталууда...");
  const receiptData = await compressReceipt(file, isPdf);

  const orderId = push(ref(db, "payment_orders")).key;
  const itemsMap = {};
  for (const it of paidItems) {
    itemsMap[it.id] = { title: String(it.title || "").slice(0, 300), price: it.price, authorUid: it.authorUid || "" };
  }

  const order = {
    orderId,
    buyerUid: user.uid,
    buyerEmail: String(email || user.email || "").slice(0, 200),
    items: itemsMap,
    total,
    receiptName: String(file.name || "").slice(0, 200),
    receiptHash,
    status: auto ? "auto_approved" : "pending",
    createdAt: serverTimestamp(),
    check: {
      amount: check.amount === null ? -1 : check.amount,
      paidAt: check.paidAt === null ? 0 : check.paidAt,
      txId: String(check.txId || "").slice(0, 60),
      manualTxId: String(manualTxId || "").slice(0, 60),
      reasons: reasons.join("; ").slice(0, 500)
    }
  };
  if (txKey) order.txKey = txKey;

  const upd = {
    [`payment_orders/${orderId}`]: order,
    [`payment_receipts/${orderId}`]: receiptData,
    [`receipt_hashes/${receiptHash}`]: { uid: user.uid, orderId }
  };
  if (txKey) upd[`receipts_used/${txKey}`] = { uid: user.uid, orderId };

  if (auto) {
    const expiresAt = serverNow() + ACCESS_DURATION_MS - 60 * 1000;
    const perAuthor = {};
    for (const it of paidItems) {
      upd[`access/${user.uid}/${it.id}`] = { expiresAt, orderId };
      if (it.authorUid) perAuthor[it.authorUid] = (perAuthor[it.authorUid] || 0) + 1;
    }
    // 5 сатуунун бирин сайтка бөлүү эсептегичи
    for (const [a, n] of Object.entries(perAuthor)) {
      upd[`payment_cycles/${a}/count`] = increment(n);
      upd[`payment_cycles/${a}/lastOrderId`] = orderId;
    }
  }

  onStatus("Буйрутма сакталууда...");
  const isDenied = err => String((err && (err.code || err.message)) || "").toLowerCase().includes("permission");
  try {
    await update(ref(db), upd);
  } catch (err) {
    if (!isDenied(err)) throw err;
    // Сервер автоматтык ачууну кабыл алган жок (мис., номер ошол эле учурда колдонулду) —
    // анда буйрутманы сайт ээси текшерүүсү үчүн "pending" кылып сактайбыз
    const reason = "Сервер автоматтык тастыктоону кабыл алган жок";
    reasons.push(reason);
    const fallbackOrder = { ...order, status: "pending", check: { ...order.check, reasons: reasons.join("; ").slice(0, 500) } };
    delete fallbackOrder.txKey;
    try {
      await update(ref(db), {
        [`payment_orders/${orderId}`]: fallbackOrder,
        [`payment_receipts/${orderId}`]: receiptData,
        [`receipt_hashes/${receiptHash}`]: { uid: user.uid, orderId }
      });
    } catch (err2) {
      if (isDenied(err2)) throw new Error("Чекти сактоого уруксат берилген жок. Бул чек мурда колдонулган болушу мүмкүн. Баракты жаңылап, кайра аракет кылыңыз.");
      throw err2;
    }
    return { orderId, status: "pending", reasons, check };
  }
  return { orderId, status: order.status, reasons, check };
}
