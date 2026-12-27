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
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ ok: true }));

const STT_FIXES = [
  [/\bboyunca\b/gi, 'боюнча'],
  [/\bhaydi\b/gi, 'айтып бер'],
  [/\bgölündü\b/gi, 'жөнүндө'],
  [/\bbirç?\b/gi, 'бир'],
  [/\bk[ıi]rg[ıi]z[cç]a\b/gi, 'кыргызча'],
  [/\bsuyla\b/gi, 'сүйлө'],
  [/\byalans[ıi]n\b/gi, 'аласың'],
  [/\bm[ıi]\s*be\b/gi, 'би'],
  [/\bтойгун\b/gi, 'Туйгун'],
  [/\bинтерференса\b/gi, 'интерференция'],
  [/\bдифракса\b/gi, 'дифракция'],
  [/\bтахта(ны|га)?\b/gi, 'такта'],
  [/\bчек ?сиз такта\b/gi, 'чексиз такта']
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

app.post('/api/tuygun/stt', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Аудио файл келген жок' });
    if (!OPENAI_API_KEY) return res.status(501).json({ error: 'OPENAI_API_KEY коюлган эмес' });

    const lang = String(req.body?.lang || 'ky').toLowerCase();
    const form = new FormData();
    form.append(
      'file',
      new Blob([req.file.buffer], { type: req.file.mimetype || 'audio/webm' }),
      'voice.webm'
    );
    form.append('model', 'whisper-1');
    form.append(
      'prompt',
      lang.startsWith('ru')
        ? 'Вопрос учителя физики и астрофизики на русском языке: интерференция, дифракция, план урока 3С+1Е.'
        : 'Кыргыз тилиндеги мугалимдин узун суроолору жана буйруктары: физика, астрофизика, механика, оптика, кванттык физика, интерференция, дифракция, 3С+1Е жана 5E сабак планы, тест түзүү, лабораториялык иштер, чексиз такта, электрондук китептер.'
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
    const text = normalizeSttKyrgyz(data.text || '');
    return res.json({ text });
  } catch (err) {
    console.error('STT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

async function callGemini(model, apiKey, systemPrompt, message, apiVersion = 'v1beta') {
  const url = `https://generativelanguage.googleapis.com/${apiVersion}/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: message }] }],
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

let cachedModels = { list: [], expiresAt: 0 };

async function listAvailableModels(apiKey) {
  const now = Date.now();
  if (cachedModels.list.length && now < cachedModels.expiresAt) {
    return cachedModels.list;
  }
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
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
      return res.json({
        reply: 'Коопсуздук эрежеси боюнча өчүрүү буйруктары аткарылбайт.'
      });
    }

    if (!GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY коюлган эмес' });
    }

    const sectionsText = Array.isArray(req.body?.sections)
      ? req.body.sections.map(s => `- ${s.title}`).join('\n')
      : '';

    const systemPrompt =
      'Сен BiliMal платформасындагы Туйгун ЖИ жардамчысысың. Ар дайым так, табигый кыргыз тилинде жооп бер. ' +
      '3С+1Е жана 5E сабак пландарын, тесттерди, физика жана астрофизика түшүндүрмөлөрүн кенен жана түшүнүктүү түзө аласың. ' +
      'Эгер колдонуучунун суроосу үн таануудан (STT) түркчө, казакча же латынча аралаш бурмаланып келсе (мисалы: "Atom boyunca haydi bir", "Atom gölündü bir"), ' +
      'суроону токтотпостон эң ыктымалдуу кыргызча физика/билим маанисине чечмелеп, башында "Түшүндүм: ..." деп кыска такта да, толук жооп бер. ' +
      'Жоопту үн менен окууга ыңгайлуу кыл: жылдызча (**), код блоктору, URL жана /sections/... жолдорун жазба.\n' +
      (sectionsText ? `Жеткиликтүү бөлүмдөр:\n${sectionsText}` : '');

    const candidates = [
      { version: 'v1beta', model: 'gemini-2.5-flash-lite' },
      { version: 'v1beta', model: 'gemini-2.5-flash' },
      { version: 'v1beta', model: 'gemini-2.0-flash-lite' },
      { version: 'v1beta', model: 'gemini-2.0-flash' }
    ];

    let lastResult = null;

    for (const item of candidates) {
      try {
        const result = await callGemini(
          item.model,
          GEMINI_API_KEY,
          systemPrompt,
          message,
          item.version
        );
        lastResult = { ...item, ...result };

        if (result.ok) {
          const rawReply = (result.data?.candidates?.[0]?.content?.parts || [])
            .map(p => p.text || '')
            .join('')
            .trim();
          const reply = cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.';
          return res.json({ reply, model: item.model });
        }

        console.error(
          'GEMINI_MODEL_FAIL:',
          item.version,
          item.model,
          result.status,
          result.rawText.slice(0, 300)
        );
      } catch (err) {
        lastResult = {
          ...item,
          ok: false,
          status: 504,
          rawText: err?.name === 'AbortError' ? 'Timeout' : (err?.message || String(err))
        };
        console.error('GEMINI_MODEL_TIMEOUT:', item.model, lastResult.rawText);
      }
    }

    const available = await listAvailableModels(GEMINI_API_KEY);
    const dynamicFallback = available.find(m => /flash/i.test(m)) || available[0];
    if (dynamicFallback) {
      const result = await callGemini(dynamicFallback, GEMINI_API_KEY, systemPrompt, message, 'v1beta');
      if (result.ok) {
        const rawReply = (result.data?.candidates?.[0]?.content?.parts || [])
          .map(p => p.text || '')
          .join('')
          .trim();
        const reply = cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.';
        return res.json({ reply, model: dynamicFallback });
      }
      lastResult = { version: 'v1beta', model: dynamicFallback, ...result };
    }

    console.error('AVAILABLE_GEMINI_MODELS:', available.slice(0, 15));

    return res.status(lastResult?.status || 502).json({
      error: 'Gemini катасы',
      model: lastResult?.model,
      status: lastResult?.status,
      availableModels: available.slice(0, 10),
      details:
        lastResult?.data?.error?.message ||
        lastResult?.rawText?.slice(0, 300) ||
        'Белгисиз ката'
    });
  } catch (err) {
    console.error('CHAT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

app.listen(PORT, () => console.log(`Tuygun backend running on :${PORT}`));
