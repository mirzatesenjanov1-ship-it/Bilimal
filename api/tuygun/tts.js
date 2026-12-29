const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_BASE = (process.env.OPENAI_BASE || 'https://api.openai.com').replace(/\/+$/, '');
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function plainForSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\/sections\/[A-Za-z0-9_./-]+\.(?:html|js|css|json)/gi, ' ')
    .replace(/кириллица\s+горизонтальная/gi, ' ')
    .replace(/\b(горизонтальная|вертикальная|кириллица|латиница|horizontal|cyrillic)\b/gi, ' ')
    .replace(/[`#~_>|*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const text = plainForSpeech(req.body?.text || '').slice(0, 1200);
  if (!text) return res.status(400).json({ error: 'Текст бош' });

  try {
    if (OPENAI_API_KEY) {
      const r = await fetch(`${OPENAI_BASE}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: JSON.stringify({ model: 'tts-1', voice: 'onyx', input: text, response_format: 'mp3' })
      });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(buf);
      }
    }

    if (GEMINI_API_KEY) {
      const r = await fetch(`${GEMINI_BASE}/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Төмөнкү кыргызча текстти так окуп бер:\n' + text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } }
          }
        })
      });
      if (r.ok) {
        const d = await r.json();
        const b64 = d?.candidates?.[0]?.content?.parts?.find(p => p.inlineData || p.inline_data)?.inlineData?.data;
        if (b64) {
          const pcm = Buffer.from(b64, 'base64');
          const h = Buffer.alloc(44);
          h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
          res.setHeader('Content-Type', 'audio/wav');
          return res.status(200).send(Buffer.concat([h, pcm]));
        }
      }
    }

    return res.status(502).json({ error: 'TTS жеткиликсиз' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
}
