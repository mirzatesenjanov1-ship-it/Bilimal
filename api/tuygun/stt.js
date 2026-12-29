export const config = { api: { bodyParser: false } };
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
const OPENAI_BASE = (process.env.OPENAI_BASE || 'https://api.openai.com').replace(/\/+$/, '');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function extractMultipartAudio(bodyBuf, contentType) {
  const m = String(contentType || '').match(/boundary=([^\s;]+)/i);
  if (!m) return null;
  const boundary = Buffer.from('--' + m[1].replace(/^"|"$/g, ''));
  let pos = bodyBuf.indexOf(boundary);
  while (pos !== -1) {
    const partStart = pos + boundary.length;
    const nextPos = bodyBuf.indexOf(boundary, partStart);
    const part = nextPos === -1 ? bodyBuf.subarray(partStart) : bodyBuf.subarray(partStart, nextPos);
    const hdrEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (hdrEnd !== -1) {
      const headers = part.subarray(0, hdrEnd).toString('utf8');
      if (/name="audio"/i.test(headers)) {
        let data = part.subarray(hdrEnd + 4);
        if (data.subarray(data.length - 2).equals(Buffer.from('\r\n'))) data = data.subarray(0, data.length - 2);
        const mimeMatch = headers.match(/Content-Type:\s*([^\r\n]+)/i);
        return { buffer: data, mime: (mimeMatch?.[1] || 'audio/wav').trim().toLowerCase() };
      }
    }
    pos = nextPos;
  }
  return null;
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!GEMINI_API_KEY && !OPENAI_API_KEY) return res.status(501).json({ error: 'STT ачкычы коюлган эмес' });

  try {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const bodyBuf = Buffer.concat(chunks);
    const parsed = extractMultipartAudio(bodyBuf, req.headers['content-type'] || '');
    if (!parsed || parsed.buffer.length < 400) return res.status(200).json({ text: '', provider: 'none' });

    if (GEMINI_API_KEY) {
      const r = await fetch(`${GEMINI_BASE}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { text: 'Бул аудиодогу кыргызча сөздү так транскрипциялап, кирилл тамгалары менен жаз. Башка эч нерсе кошпо.' },
              { inline_data: { mime_type: parsed.mime, data: parsed.buffer.toString('base64') } }
            ]
          }],
          generationConfig: { temperature: 0 }
        })
      });
      if (r.ok) {
        const d = await r.json();
        const text = (d?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(' ').trim();
        return res.status(200).json({ text, provider: 'gemini' });
      }
    }

    if (OPENAI_API_KEY) {
      const ext = parsed.mime.includes('mp4') || parsed.mime.includes('m4a') ? 'm4a' : parsed.mime.includes('ogg') ? 'ogg' : parsed.mime.includes('webm') ? 'webm' : 'wav';
      const form = new FormData();
      form.append('file', new Blob([parsed.buffer], { type: parsed.mime }), `voice.${ext}`);
      form.append('model', 'whisper-1');
      const r = await fetch(`${OPENAI_BASE}/v1/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: form
      });
      if (r.ok) {
        const d = await r.json();
        return res.status(200).json({ text: String(d.text || '').trim(), provider: 'openai' });
      }
    }

    return res.status(502).json({ error: 'STT катасы' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
}
