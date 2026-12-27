import express from 'express';
import cors from 'cors';
import multer from 'multer';

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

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

app.post('/api/tuygun/stt', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Аудио файл келген жок' });
    if (!OPENAI_API_KEY) return res.status(501).json({ error: 'OPENAI_API_KEY коюлган эмес' });

    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'audio/webm' }), 'voice.webm');
    form.append('model', 'whisper-1');
    form.append('prompt', 'Кыргыз тилиндеги мугалимдин суроолору, физика, астрофизика, 3С+1Е сабак планы.');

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
    return res.json({ text: data.text || '' });
  } catch (err) {
    console.error('STT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

app.post('/api/tuygun/chat', async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ error: 'Суроо бош' });
    if (/(өчүр|жоюу|drop\s+table|delete\s+from)/i.test(message)) {
      return res.json({ reply: 'Коопсуздук эрежеси боюнча өчүрүү буйруктары аткарылбайт.' });
    }
    if (!GEMINI_API_KEY) return res.status(500).json({ error: 'GEMINI_API_KEY коюлган эмес' });

    const sectionsText = Array.isArray(req.body?.sections)
      ? req.body.sections.map(s => `- ${s.title}: ${s.url}`).join('\n')
      : '';
    const systemPrompt =
      'Сен BiliMal платформасындагы Туйгун ЖИ жардамчысысың. Табигый, так кыргыз тилинде жооп бер. 3С+1Е жана 5E сабак пландарын түзө аласың.\n' +
      sectionsText;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: message }] }],
        generationConfig: { temperature: 0.45, maxOutputTokens: 600 }
      })
    });

    if (!r.ok) {
      const details = await r.text();
      console.error('GEMINI_ERROR:', r.status, details);
      return res.status(r.status).json({ error: 'Gemini катасы', status: r.status, details });
    }

    const data = await r.json();
    const reply = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    return res.json({ reply: reply || 'Жооп табылган жок.' });
  } catch (err) {
    console.error('CHAT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

app.listen(PORT, () => console.log(`Tuygun backend running on :${PORT}`));
