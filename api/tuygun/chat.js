const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
const OPENAI_BASE = (process.env.OPENAI_BASE || 'https://api.openai.com').replace(/\/+$/, '');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function cleanReply(raw) {
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/кириллица\s+горизонтальная/gi, ' ')
    .trim();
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

function parseJsonSafe(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch (_) {
    const m = txt.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch (_) {}
    }
    return null;
  }
}

async function callOpenAI(system, message, history) {
  if (!OPENAI_API_KEY) return { ok: false, status: 0, error: 'OPENAI_API_KEY жок' };
  const msgs = [{ role: 'system', content: system }];
  for (const h of Array.isArray(history) ? history.slice(-6) : []) {
    if (h && (h.role === 'user' || h.role === 'assistant') && h.text) {
      msgs.push({ role: h.role, content: String(h.text).slice(0, 1200) });
    }
  }
  msgs.push({ role: 'user', content: message });

  const r = await fetch(`${OPENAI_BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: msgs,
      response_format: { type: 'json_object' },
      temperature: 0.5
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    return {
      ok: false,
      status: r.status,
      quotaExceeded: r.status === 429 || /quota|credits|billing|rate_limit/i.test(String(data?.error?.message || '')),
      error: data?.error?.message || `HTTP ${r.status}`
    };
  }
  const rawText = String(data?.choices?.[0]?.message?.content || '').trim();
  const parsed = parseJsonSafe(rawText);
  const reply = cleanReply(parsed?.reply || rawText || 'Жооп алынды.');
  const speech = plainForSpeech(parsed?.speech || reply).slice(0, 400);
  return { ok: true, reply, speech, actions: Array.isArray(parsed?.actions) ? parsed.actions : [] };
}

async function callGemini(system, message, history) {
  if (!GEMINI_API_KEY) return { ok: false, status: 0, error: 'GEMINI_API_KEY жок' };
  const contents = [];
  for (const h of Array.isArray(history) ? history.slice(-6) : []) {
    if (h && (h.role === 'user' || h.role === 'bot' || h.role === 'assistant') && h.text) {
      contents.push({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(h.text).slice(0, 1200) }]
      });
    }
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const r = await fetch(`${GEMINI_BASE}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { responseMimeType: 'application/json', temperature: 0.5 }
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    return { ok: false, status: r.status, error: data?.error?.message || `HTTP ${r.status}` };
  }
  const rawText = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  const parsed = parseJsonSafe(rawText);
  const reply = cleanReply(parsed?.reply || rawText || 'Жооп алынды.');
  const speech = plainForSpeech(parsed?.speech || reply).slice(0, 400);
  return { ok: true, reply, speech, actions: Array.isArray(parsed?.actions) ? parsed.actions : [] };
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const message = String(req.body?.message || '').trim();
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  if (!message) return res.status(400).json({ error: 'Суроо бош' });
  if (!OPENAI_API_KEY && !GEMINI_API_KEY) {
    return res.status(500).json({ error: 'OPENAI_API_KEY же GEMINI_API_KEY коюлган эмес' });
  }

  const system = 'Сен Туйгун ЖИ — BiliMal платформасынын жардамчысысың. Жоопту ГАНА JSON түрүндө бер: {"reply":"...","speech":"...","actions":[]}. Тил: таза кыргызча.';

  try {
    let openaiErr = null;
    if (OPENAI_API_KEY) {
      const oa = await callOpenAI(system, message, history);
      if (oa.ok) {
        return res.status(200).json({
          reply: oa.reply,
          speech: oa.speech,
          actions: oa.actions,
          provider: 'openai',
          fallbackUsed: false
        });
      }
      openaiErr = oa;
    }

    if (GEMINI_API_KEY) {
      const gm = await callGemini(system, message, history);
      if (gm.ok) {
        return res.status(200).json({
          reply: gm.reply,
          speech: gm.speech,
          actions: gm.actions,
          provider: 'gemini',
          fallbackUsed: !!openaiErr,
          openaiReason: openaiErr?.error || null
        });
      }
      return res.status(gm.status || 502).json({
        error: 'Gemini катасы',
        details: gm.error,
        openaiError: openaiErr?.error || null
      });
    }

    return res.status(openaiErr?.status || 502).json({
      error: 'OpenAI катасы',
      details: openaiErr?.error || 'ИИ серверлери жооп берген жок'
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
}
