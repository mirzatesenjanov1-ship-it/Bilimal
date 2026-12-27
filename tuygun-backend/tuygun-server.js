import express from 'express';
import cors from 'cors';
import multer from 'multer';

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || 'https://bilimal.org')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin: [...ALLOWED_ORIGINS, 'http://localhost:5500', 'http://127.0.0.1:5500']
}));
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => res.json({ ok: true }));

const STT_FIXES = [
  [/\bduygu\b/gi, 'Туйгун'],
  [/\bтойгун\b/gi, 'Туйгун'],
  [/\bboyunca\b/gi, 'боюнча'],
  [/\bhaydi\b/gi, 'айтып бер'],
  [/\bgölündü\b/gi, 'жөнүндө'],
  [/\bbirç?\b/gi, 'бир'],
  [/\bk[ıi]rg[ıi]z[cç]a\b/gi, 'кыргызча'],
  [/\bsuyla\b/gi, 'сүйлө'],
  [/\byalans[ıi]n\b/gi, 'аласың'],
  [/\bm[ıi]\s*be\b/gi, 'би'],
  [/\bинтерференса\b/gi, 'интерференция'],
  [/\bдифракса\b/gi, 'дифракция'],
  [/\bтахта(ны|га)?\b/gi, 'такта'],
  [/\bчек ?сиз такта\b/gi, 'чексиз такта'],
  [/чекси\s+старта\s+или\s+матч/gi, 'чексиз такта'],
  [/есть\s+день\s+модели\s+двигания/gi, 'кыймылдын модели']
];

function normalizeSttKyrgyz(raw) {
  let text = String(raw || '').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of STT_FIXES) text = text.replace(re, rep);
  return text;
}

function cleanSpeechSafeText(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\/[a-zA-Z0-9._/-]+\.(html|js|css|json)/gi, ' ')
    .replace(/[*_`#~]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.post('/api/tuygun/stt', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Аудио файл келген жок' });
    if (!OPENAI_API_KEY) return res.status(501).json({ error: 'OPENAI_API_KEY коюлган эмес' });

    const lang = String(req.body?.lang || 'ky').toLowerCase();
    const mime = req.file.mimetype || 'audio/webm';
    const ext = mime.includes('mp4') ? 'mp4' : (mime.includes('ogg') ? 'ogg' : 'webm');

    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: mime }), `voice.${ext}`);
    form.append('model', 'whisper-1');
    form.append('language', lang.startsWith('ru') ? 'ru' : 'kk');
    form.append(
      'prompt',
      lang.startsWith('ru')
        ? 'Вопрос учителя физики и астрофизики на русском языке: интерференция, дифракция, 3С+1Е.'
        : 'Кыргыз тилинде гана сүйлөгөн физика мугалими: чексиз такта, 3С+1Е сабак планы, тест түзүү, интерференция, дифракция, буга чейин эмне кылдым.'
    );

    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
      body: form
    });

    if (!r.ok) {
      const details = await r.text();
      console.error('STT_ERROR:', r.status, details);
      return res.status(r.status).json({ error: 'STT катасы', details });
    }

    const data = await r.json();
    return res.json({ text: normalizeSttKyrgyz(data.text || '') });
  } catch (err) {
    console.error('STT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

async function callGeminiOnce(model, apiKey, systemPrompt, contents, apiVersion = 'v1beta', timeoutMs = 45000) {
  const url = `https://generativelanguage.googleapis.com/${apiVersion}/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 1400 }
      })
    });
    const rawText = await r.text();
    let data = null;
    try { data = JSON.parse(rawText); } catch {}
    return { ok: r.ok, status: r.status, data, rawText };
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiWithRetry(model, apiKey, systemPrompt, contents, apiVersion = 'v1beta') {
  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await callGeminiOnce(model, apiKey, systemPrompt, contents, apiVersion, 45000);
      last = res;
      if (res.ok) return res;
      if (res.status === 503 || res.status === 429 || res.status >= 500) {
        await sleep(900 * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      last = {
        ok: false,
        status: err?.name === 'AbortError' ? 504 : 500,
        rawText: err?.name === 'AbortError' ? 'Request timeout' : (err?.message || String(err))
      };
      await sleep(900 * (attempt + 1));
    }
  }
  return last;
}

let cachedModels = { list: [], expiresAt: 0 };

async function listAvailableModels(apiKey) {
  const now = Date.now();
  if (cachedModels.list.length && now < cachedModels.expiresAt) return cachedModels.list;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!r.ok) return [];
    const data = await r.json();
    const list = (data.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''));
    cachedModels = { list, expiresAt: now + 10 * 60 * 1000 };
    return list;
  } catch {
    return [];
  }
}

app.post('/api/tuygun/chat', async (req, res) => {
  try {
    const message = normalizeSttKyrgyz(req.body?.message || '');
    if (!message) return res.status(400).json({ error: 'Суроо бош' });

    if (/(өчүр|жоюу|drop\s+table|delete\s+from)/i.test(message)) {
      return res.json({ reply: 'Коопсуздук эрежеси боюнча өчүрүү буйруктары аткарылбайт.' });
    }

    if (!GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY коюлган эмес' });
    }

    const sectionsText = Array.isArray(req.body?.sections)
      ? req.body.sections.map(s => `- ${s.title}`).join('\n')
      : '';

    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
    const activityLog = Array.isArray(req.body?.activityLog) ? req.body.activityLog.slice(-15) : [];

    const activityText = activityLog.length
      ? 'Колдонуучунун акыркы аракеттери (базадан):\n' +
        activityLog.map(a => `- [${a.time || ''}] ${a.type}: ${a.detail}`).join('\n')
      : '';

    const systemPrompt =
      'Сен BiliMal платформасындагы Туйгун ЖИ — адамдардай табигый, так, кыргызча сүйлөшкөн жеке жардамчысың. ' +
      'Жоопту АР ДАЙЫМ таза кыргыз тилинде бер (суроо орусча же бурмаланган угулса да, кыргызча маанисин түшүнүп кыргызча жооп бер). ' +
      'Эгер колдонуучу "буга чейин эмне кылдым эле", "эмнелерди сурадым", "тарыхымды айт" десе, төмөнкү аракеттер жана маек тарыхына таянып так тизмелеп бер. ' +
      '3С+1Е жана 5E сабак пландарын, тесттерди түзө аласың. ' +
      'Жылдызча (**), код блоктору, URL жана /sections/... жолдорун жазба.\n' +
      (activityText ? activityText + '\n' : '') +
      (sectionsText ? `Жеткиликтүү бөлүмдөр:\n${sectionsText}` : '');

    const contents = [
      ...history
        .filter(m => m && (m.role === 'user' || m.role === 'bot') && m.text)
        .map(m => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: String(m.text).slice(0, 1200) }]
        })),
      { role: 'user', parts: [{ text: message }] }
    ];

    const candidates = [
      { version: 'v1beta', model: 'gemini-2.5-flash-lite' },
      { version: 'v1beta', model: 'gemini-2.5-flash' },
      { version: 'v1beta', model: 'gemini-2.0-flash-lite' },
      { version: 'v1beta', model: 'gemini-2.0-flash' }
    ];

    let lastResult = null;
    for (const item of candidates) {
      const result = await callGeminiWithRetry(item.model, GEMINI_API_KEY, systemPrompt, contents, item.version);
      lastResult = { ...item, ...result };
      if (result.ok) {
        const rawReply = (result.data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        return res.json({ reply: cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.', model: item.model });
      }
      console.error('GEMINI_MODEL_FAIL:', item.version, item.model, result.status, String(result.rawText || '').slice(0, 300));
    }

    const available = await listAvailableModels(GEMINI_API_KEY);
    const dynamicFallback =
      available.find(m => /flash/i.test(m) && !/(tts|image|audio|preview|embedding|vision)/i.test(m)) ||
      available.find(m => /gemini/i.test(m) && !/(tts|image|audio|embedding)/i.test(m));

    if (dynamicFallback) {
      const result = await callGeminiWithRetry(dynamicFallback, GEMINI_API_KEY, systemPrompt, contents, 'v1beta');
      if (result.ok) {
        const rawReply = (result.data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        return res.json({ reply: cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.', model: dynamicFallback });
      }
      lastResult = { version: 'v1beta', model: dynamicFallback, ...result };
    }

    return res.status(lastResult?.status || 502).json({
      error: 'Gemini катасы',
      model: lastResult?.model,
      status: lastResult?.status,
      details: lastResult?.data?.error?.message || String(lastResult?.rawText || '').slice(0, 300) || 'Белгисиз ката'
    });
  } catch (err) {
    console.error('CHAT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

app.listen(PORT, () => console.log(`Tuygun backend running on :${PORT}`));
