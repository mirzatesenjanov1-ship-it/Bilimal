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

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(GEMINI_API_KEY),
    openaiConfigured: Boolean(OPENAI_API_KEY)
  });
});

// Үн таануудан (STT) келген бурмаланган сөздөрдү оңдоо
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

// 1) КЫРГЫЗЧА ҮН ТААНУУ (OPENAI WHISPER)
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

    // Эгер орусча тандалса гана 'ru' коёбуз; кыргызчага 'kk' койбой, авто-таануу + так prompt беребиз
    if (lang.startsWith('ru')) {
      form.append('language', 'ru');
    } else if (lang.startsWith('en')) {
      form.append('language', 'en');
    }

    form.append(
      'prompt',
      lang.startsWith('ru')
        ? 'Вопрос учителя физики и астрофизики на русском языке: интерференция, дифракция, 3С+1Е, чексиз такта.'
        : 'Кыргыз тилинде сүйлөгөн физика мугалими: салам Туйгун, чексиз тактаны ач, 3С+1Е сабак планы, тест түз, лабораториялык иштер, интерференция, дифракция, заттын касиеттери, буга чейин эмне кылдым эле, тарыхымды айтып бер, электрондук китептер.'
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

// 2) GEMINI ЧАКЫРУУ
async function callGeminiOnce(model, apiKey, systemPrompt, contents, apiVersion = 'v1beta', timeoutMs = 20000) {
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

// 3) CHATGPT (OPENAI) РЕЗЕРВДИК ЧАКЫРУУ
async function callOpenAI(model, apiKey, systemPrompt, history, message, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history
      .filter(m => m && (m.role === 'user' || m.role === 'bot') && m.text)
      .map(m => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: String(m.text).slice(0, 1200)
      })),
    { role: 'user', content: message }
  ];

  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: 1400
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

app.post('/api/tuygun/chat', async (req, res) => {
  try {
    const message = normalizeSttKyrgyz(req.body?.message || '');
    if (!message) return res.status(400).json({ error: 'Суроо бош' });

    if (/(өчүр|жоюу|drop\s+table|delete\s+from)/i.test(message)) {
      return res.json({ reply: 'Коопсуздук эрежеси боюнча өчүрүү буйруктары аткарылбайт.' });
    }

    if (!GEMINI_API_KEY && !OPENAI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY да, OPENAI_API_KEY да коюлган эмес' });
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
      'Сен BiliMal платформасындагы Туйгун ЖИ — адамдардай табигый, жылуу, так, кыргызча сүйлөшкөн жеке жардамчысың. ' +
      'Жоопту АР ДАЙЫМ таза кыргыз тилинде бер. ' +
      'Үн таануудан (STT) орусча же түркчө аралаш, бурмаланган сөздөр келсе (мисалы: "фцайа", "Таиланд", "Азреля масштады"), сөзмө-сөз кабыл алба — мурунку маектин контекстине жана физика/сабак/сайт башкаруу темасына карап эң жакын маанисин түшүнүп жооп бер. ' +
      'Эгер такыр түшүнүксүз болсо, сылык түрдө кыргызча кыска тактоочу суроо бер. ' +
      'Эгер колдонуучу "буга чейин эмне кылдым эле", "эмнелерди сурадым", "тарыхымды айт" десе, төмөнкү аракеттер жана маек тарыхына таянып так тизмелеп бер. ' +
      '3С+1Е жана 5E сабак пландарын, тесттерди түзө аласың. ' +
      'Жылдызча (**), код блоктору, URL жана /sections/... жолдорун жазба.\n' +
      (activityText ? activityText + '\n' : '') +
      (sectionsText ? `Жеткиликтүү бөлүмдөр:\n${sectionsText}` : '');

    const geminiContents = [
      ...history
        .filter(m => m && (m.role === 'user' || m.role === 'bot') && m.text)
        .map(m => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: String(m.text).slice(0, 1200) }]
        })),
      { role: 'user', parts: [{ text: message }] }
    ];

    let lastResult = null;

    // 1-ЭТАП: Gemini аракети (429 келсе дароо ChatGPT'ге өтөт)
    if (GEMINI_API_KEY) {
      const geminiModels = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'];
      for (const model of geminiModels) {
        try {
          const result = await callGeminiOnce(model, GEMINI_API_KEY, systemPrompt, geminiContents, 'v1beta', 20000);
          lastResult = { provider: 'gemini', model, ...result };

          if (result.ok) {
            const rawReply = (result.data?.candidates?.[0]?.content?.parts || [])
              .map(p => p.text || '')
              .join('')
              .trim();
            return res.json({
              reply: cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.',
              provider: 'gemini',
              model
            });
          }

          console.error('GEMINI_FAIL:', model, result.status, String(result.rawText || '').slice(0, 250));

          // 429 — квота/лимит бүттү, башка Gemini моделдерин сурап убакыт коротпой ChatGPT'ге өтөбүз
          if (result.status === 429) {
            break;
          }
          if (result.status === 503 || result.status === 504) {
            await sleep(400);
          }
        } catch (err) {
          console.error('GEMINI_ERR:', model, err?.message || err);
          lastResult = { provider: 'gemini', model, ok: false, status: 504, rawText: err?.message || 'Timeout' };
        }
      }
    }

    // 2-ЭТАП: АВТОМАТТЫК CHATGPT (OPENAI) КОТОРУУ
    if (OPENAI_API_KEY) {
      const openaiModels = ['gpt-4o-mini', 'gpt-4o'];
      for (const model of openaiModels) {
        try {
          const result = await callOpenAI(model, OPENAI_API_KEY, systemPrompt, history, message, 30000);
          lastResult = { provider: 'openai', model, ...result };

          if (result.ok) {
            const rawReply = result.data?.choices?.[0]?.message?.content?.trim() || '';
            return res.json({
              reply: cleanSpeechSafeText(rawReply) || 'Жооп табылган жок.',
              provider: 'openai',
              model,
              fallback: true
            });
          }
          console.error('OPENAI_FAIL:', model, result.status, String(result.rawText || '').slice(0, 250));
        } catch (err) {
          console.error('OPENAI_ERR:', model, err?.message || err);
          lastResult = { provider: 'openai', model, ok: false, status: 504, rawText: err?.message || 'Timeout' };
        }
      }
    }

    return res.status(lastResult?.status || 502).json({
      error: 'ИИ серверлери убактылуу жооп берген жок',
      provider: lastResult?.provider,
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
