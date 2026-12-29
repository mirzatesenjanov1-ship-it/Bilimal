const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
const OPENAI_BASE = (process.env.OPENAI_BASE || 'https://api.openai.com').replace(/\/+$/, '');

function cleanReply(raw) {
  return String(raw || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/кириллица\s+горизонтальная/gi, ' ').trim();
}
function plainForSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\/sections\/[A-Za-z0-9_./-]+\.(?:html|js|css|json)/gi, ' ')
    .replace(/кириллица\s+горизонтальная/gi, ' ')
    .replace(/\b(горизонтальная|вертикальная|кириллица|латиница|horizontal|cyrillic)\b/gi, ' ')
    .replace(/[`#~_>|*]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Суроо бош' });
  if (!GEMINI_API_KEY && !OPENAI_API_KEY) return res.status(500).json({ error: 'GEMINI_API_KEY же OPENAI_API_KEY коюлган эмес' });

  const system = 'Сен Туйгун ЖИ — BiliMal платформасынын жардамчысысың. Жоопту ГАНА JSON түрүндө бер: {"reply":"...","speech":"...","actions":[]}. Тил: таза кыргызча.';
  try {
    if (GEMINI_API_KEY) {
      const r = await fetch(`${GEMINI_BASE}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: message }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.5 } })
      });
      if (r.ok) {
        const d = await r.json();
        const rawText = (d?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        let parsed = null; try { parsed = JSON.parse(rawText); } catch (_) {}
        const reply = cleanReply(parsed?.reply || rawText || 'Жооп алынды.');
        const speech = plainForSpeech(parsed?.speech || reply).slice(0, 400);
        return res.status(200).json({ reply, speech, actions: Array.isArray(parsed?.actions) ? parsed.actions : [], provider: 'gemini' });
      }
    }
    if (OPENAI_API_KEY) {
      const r = await fetch(`${OPENAI_BASE}/v1/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: system }, { role: 'user', content: message }], response_format: { type: 'json_object' } })
      });
      if (r.ok) {
        const d = await r.json();
        const rawText = String(d?.choices?.[0]?.message?.content || '').trim();
        let parsed = null; try { parsed = JSON.parse(rawText); } catch (_) {}
        const reply = cleanReply(parsed?.reply || rawText || 'Жооп алынды.');
        const speech = plainForSpeech(parsed?.speech || reply).slice(0, 400);
        return res.status(200).json({ reply, speech, actions: Array.isArray(parsed?.actions) ? parsed.actions : [], provider: 'openai' });
      }
      const errJson = await r.json().catch(() => ({}));
      return res.status(r.status).json({ error: 'OpenAI катасы', details: errJson?.error?.message || `HTTP ${r.status}` });
    }
    return res.status(502).json({ error: 'ИИ серверлери жооп берген жок' });
  } catch (err) { return res.status(500).json({ error: err.message || 'Сервер катасы' }); }
}
