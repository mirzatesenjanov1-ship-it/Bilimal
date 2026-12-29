export const config = { api: { bodyParser: false } };
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!GEMINI_API_KEY && !OPENAI_API_KEY) return res.status(501).json({ error: 'STT ачкычы коюлган эмес' });
  try {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const bodyBuf = Buffer.concat(chunks);
    const ct = String(req.headers['content-type'] || '');
    if (GEMINI_API_KEY && ct.includes('multipart/form-data')) {
      const m = ct.match(/boundary=([^;]+)/i);
      const boundary = m ? m[1].trim() : '';
      const raw = bodyBuf.toString('latin1');
      const part = raw.split('--' + boundary).find(p => p.includes('name="audio"'));
      if (part) {
        const idx = part.indexOf('\r\n\r\n');
        if (idx > 0) {
          const audioBuf = Buffer.from(part.slice(idx + 4).replace(/\r\n--$/, ''), 'latin1');
          const mimeMatch = part.match(/Content-Type:\s*([^\r\n]+)/i);
          const mime = (mimeMatch?.[1] || 'audio/wav').trim();
          const r = await fetch(`${GEMINI_BASE}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Бул аудиодогу кыргызча сөздү так транскрипциялап жаз.' }, { inline_data: { mime_type: mime, data: audioBuf.toString('base64') } }] }], generationConfig: { temperature: 0 } })
          });
          if (r.ok) {
            const d = await r.json();
            const text = (d?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(' ').trim();
            return res.status(200).json({ text });
          }
        }
      }
    }
    return res.status(502).json({ error: 'STT катасы' });
  } catch (err) { return res.status(500).json({ error: err.message || 'Сервер катасы' }); }
}
