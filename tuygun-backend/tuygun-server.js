// ============================================================================
//  Туйгун ЖИ — бэкенд сервер (Node.js 18+)
//  Маршруттар:
//    GET  /health               — абалды текшерүү
//    POST /api/tuygun/stt       — кыргызча үн таануу   (Gemini / OpenAI)
//    POST /api/tuygun/chat      — акылдуу жардамчы     (Gemini -> OpenAI резерв), JSON {reply, speech, actions}
//    POST /api/tuygun/tts       — үн менен окуу        (OpenAI / Gemini)
//
//  Render'де Environment Variables:
//    GEMINI_API_KEY   (милдеттүү эмес, бирок сунушталат)
//    OPENAI_API_KEY   (милдеттүү эмес; Gemini'ге резерв жана TTS үчүн)
//    ALLOWED_ORIGIN   (мис: https://bilimal.org  — үтүр менен бир нече)
//  Кеминде бири (GEMINI_API_KEY же OPENAI_API_KEY) болушу керек.
// ============================================================================
import express from 'express';
import cors from 'cors';
import multer from 'multer';

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
const OPENAI_BASE = (process.env.OPENAI_BASE || 'https://api.openai.com').replace(/\/+$/, '');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || 'https://bilimal.org,https://www.bilimal.org')
  .split(',').map(s => s.trim()).filter(Boolean);

const list = (v, d) => (v || d).split(',').map(s => s.trim()).filter(Boolean);
const GEMINI_CHAT_MODELS = list(process.env.GEMINI_CHAT_MODELS, 'gemini-2.5-flash,gemini-2.5-flash-lite,gemini-2.0-flash');
const GEMINI_STT_MODELS = list(process.env.GEMINI_STT_MODELS, 'gemini-2.5-flash,gemini-2.5-flash-lite');
const OPENAI_CHAT_MODELS = list(process.env.OPENAI_CHAT_MODELS, 'gpt-4o-mini,gpt-4o');
const OPENAI_STT_MODELS = list(process.env.OPENAI_STT_MODELS, 'gpt-4o-transcribe,whisper-1');
const STT_ORDER = list(process.env.STT_ORDER, 'gemini,openai');
const TTS_ORDER = list(process.env.TTS_ORDER, 'openai,gemini');
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const GEMINI_TTS_VOICE = process.env.GEMINI_TTS_VOICE || 'Charon';
const OPENAI_TTS_VOICE = process.env.OPENAI_TTS_VOICE || 'onyx';

const app = express();
app.set('trust proxy', 1);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
    return cb(null, false);
  }
}));
app.use(express.json({ limit: '2mb' }));

// ---------------------------------------------------------------- жардамчылар
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// JS'тин \b белгиси кириллицада иштебейт, ошондуктан Unicode чек аралары колдонулат.
const wb = (src, rep, tail = true) => [
  new RegExp('(^|[^\\p{L}\\p{N}])(?:' + src + ')' + (tail ? '(?![\\p{L}\\p{N}])' : ''), 'giu'),
  '$1' + rep
];
const STT_FIXES = [
  wb('duygu|tuygun|tuygon|тойгун|түйгүн|туйкун|туйкум|туйгын|туйгон|тюйгюн|туйгум', 'Туйгун'),
  wb('boyunca', 'боюнча'),
  wb('haydi', 'айтып бер'),
  wb('gölündü', 'жөнүндө'),
  wb('birç?', 'бир'),
  wb('k[ıi]rg[ıi]z[cç]a', 'кыргызча'),
  wb('suyla', 'сүйлө'),
  wb('yalans[ıi]n', 'аласың'),
  wb('интерференса', 'интерференция'),
  wb('дифракса', 'дифракция'),
  wb('тахт', 'такт', false),
  wb('чек\\s?сиз\\s+такта', 'чексиз такта'),
  wb('чекси\\s+старта\\s+или\\s+матч', 'чексиз такта', false),
  wb('есть\\s+день\\s+модели\\s+двигания', 'кыймылдын модели', false)
];
function normalizeStt(raw) {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of STT_FIXES) t = t.replace(re, rep);
  return t;
}

// Whisper тымыктыкта «ойлоп таап» жазган белгилүү галлюцинациялар
const STT_HALLUCINATION = /(субтитр|редактор субтитров|продолжение следует|спасибо за просмотр|thanks for watching|thank you for watching|подписывайтесь|amara\.org|www\.|\.com)/i;

// Ким кандай ачык ачуу ызы-чуу болсо да, экранга чыкпай турган сызыктар
function cleanReply(raw) {
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function plainForSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\/[a-zA-Z0-9_./-]+\.(?:html|js|css|json)/gi, ' ')
    .replace(/[*`#~_>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function postJson(url, body, headers = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const raw = await r.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { /* json эмес */ }
    return { ok: r.ok, status: r.status, data, raw };
  } finally { clearTimeout(timer); }
}

// IP боюнча жөнөкөй лимит (Render'де кыйратуу/кымбат чакырууларга каршы)
const hits = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const key = name + ':' + (req.ip || 'x');
    const now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      return res.status(429).json({ error: 'Өтө көп суроо. Бир аздан кийин кайталаңыз.' });
    }
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) {
    const f = arr.filter(t => now - t < 3600e3);
    if (f.length) hits.set(k, f); else hits.delete(k);
  }
}, 600e3).unref();

app.get('/', (_req, res) => res.type('text/plain').send('Tuygun backend OK'));
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(GEMINI_API_KEY),
    openaiConfigured: Boolean(OPENAI_API_KEY),
    stt: Boolean(GEMINI_API_KEY || OPENAI_API_KEY),
    tts: Boolean(OPENAI_API_KEY || GEMINI_API_KEY),
    time: new Date().toISOString()
  });
});

// ======================================================= 1) ҮН ТААНУУ (STT)
const STT_PROMPT_KY = 'Бул аудио кыргыз тилинде. Угулганын так, кыргыз тилинде, кирилл тамгалары менен жаз. ' +
  'Контекст: мугалим «Туйгун» жардамчысына буйрук берет: бөлүмдү ач, сабактын планын түз, презентация, тест, ' +
  'физика, интерференция, дифракция, чексиз такта, лабораториялык иш, окуучулар, тапшырма, эскертме, видео монтаж.';

async function sttGemini(buf, mime, lang) {
  if (!GEMINI_API_KEY) return null;
  const langName = { ky: 'кыргыз', ru: 'орус', en: 'англис', kk: 'казак' }[lang] || 'кыргыз';
  const prompt = `Бул аудиодо ${langName} тилинде сүйлөгөн адам. Угулган сөздөрдү так транскрипциялап, ` +
    'ошол тилде эле жаз (кыргызча болсо — кирилл тамгасы менен). Башка эч нерсе кошпо: чечмелөө, котормо, тырмакча жок. ' +
    'Эгер адам сүйлөбөсө же ызы-чуу гана болсо — бош жооп бер.\n' + (lang === 'ky' ? STT_PROMPT_KY : '');
  let lastErr = '';
  for (const model of GEMINI_STT_MODELS) {
    const cfg = { temperature: 0, maxOutputTokens: 600 };
    if (model.includes('2.5')) cfg.thinkingConfig = { thinkingBudget: 0 };
    const r = await postJson(
      `${GEMINI_BASE}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
      {
        contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: buf.toString('base64') } }] }],
        generationConfig: cfg
      }, {}, 25000
    ).catch(e => ({ ok: false, status: 504, raw: String(e?.message || e) }));
    if (r.ok) {
      const t = (r.data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(' ').trim();
      return t.replace(/^["«»“”'`]+|["«»“”'`]+$/g, '').trim();
    }
    lastErr = `gemini ${model} ${r.status}`;
    console.error('STT_GEMINI_FAIL:', model, r.status, String(r.raw || '').slice(0, 200));
  }
  throw new Error(lastErr || 'gemini stt');
}

async function sttOpenAI(buf, mime, ext, lang) {
  if (!OPENAI_API_KEY) return null;
  let lastErr = '';
  for (const model of OPENAI_STT_MODELS) {
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mime }), `voice.${ext}`);
    form.append('model', model);
    // «ky» Whisper тизмесинде жок: тилди автоматтык аныктоого калтырабыз, кыргызча prompt менен жардам беребиз
    if (lang === 'ru' || lang === 'en' || lang === 'kk') form.append('language', lang);
    form.append('prompt', lang === 'ru'
      ? 'Вопрос учителя физики: интерференция, дифракция, урок, презентация, тест.'
      : (lang === 'en' ? 'A teacher giving commands to an assistant named Tuygun.' : STT_PROMPT_KY));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(`${OPENAI_BASE}/v1/audio/transcriptions`, {
        method: 'POST', headers: { Authorization: `Bearer ${OPENAI_API_KEY}` }, body: form, signal: ctrl.signal
      });
      if (r.ok) { const d = await r.json(); return String(d.text || '').trim(); }
      lastErr = `openai ${model} ${r.status}`;
      console.error('STT_OPENAI_FAIL:', model, r.status, (await r.text()).slice(0, 200));
    } catch (e) { lastErr = `openai ${model} ${e?.message || e}`; }
    finally { clearTimeout(timer); }
  }
  throw new Error(lastErr || 'openai stt');
}

app.post('/api/tuygun/stt', rateLimit('stt', 60, 10 * 60e3), upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Аудио файл келген жок' });
    if (!GEMINI_API_KEY && !OPENAI_API_KEY) return res.status(501).json({ error: 'GEMINI_API_KEY же OPENAI_API_KEY коюлган эмес' });
    if (req.file.size < 800) return res.json({ text: '' });

    const lang = String(req.body?.lang || 'ky').toLowerCase().slice(0, 2);
    let mime = (req.file.mimetype || 'audio/wav').toLowerCase().split(';')[0];
    if (mime === 'audio/x-wav' || mime === 'audio/wave') mime = 'audio/wav';
    const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('mpeg') ? 'mp3' : 'webm';

    let text = null, lastErr = '';
    for (const p of STT_ORDER) {
      try {
        const out = p === 'gemini' ? await sttGemini(req.file.buffer, mime, lang)
          : p === 'openai' ? await sttOpenAI(req.file.buffer, mime, ext, lang) : null;
        if (out !== null) { text = out; break; }
      } catch (e) { lastErr = e?.message || String(e); }
    }
    if (text === null) return res.status(502).json({ error: 'STT катасы', details: lastErr });
    if (STT_HALLUCINATION.test(text) || text.length > 1200) text = '';
    return res.json({ text: normalizeStt(text) });
  } catch (err) {
    console.error('STT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

// ======================================================= 2) АКЫЛДУУ ЧАТ
const ALLOWED_TABS = ['assistant', 'video'];
const TASK_DUE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function sanitizeActions(raw, sectionIds) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  const str = (v, n) => String(v ?? '').slice(0, n);
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
  for (const a of raw.slice(0, 6)) {
    if (!a || typeof a !== 'object') continue;
    switch (a.type) {
      case 'open_section': {
        const id = str(a.section_id, 80);
        if (sectionIds.has(id)) out.push({ type: 'open_section', section_id: id });
        break;
      }
      case 'switch_tab':
        if (ALLOWED_TABS.includes(a.tab)) out.push({ type: 'switch_tab', tab: a.tab });
        break;
      case 'tts':
        out.push({ type: 'tts', value: a.value === true || a.value === 'true' });
        break;
      case 'stop_speaking': case 'clear_chat': case 'show_history': case 'repeat_last':
      case 'refresh_sections': case 'video_play': case 'video_save': case 'task_list':
      case 'task_clear_done': case 'copy_answer':
        out.push({ type: a.type });
        break;
      case 'save_answer':
        out.push({ type: 'save_answer', format: a.format === 'doc' ? 'doc' : 'txt', title: str(a.title, 80) });
        break;
      case 'video_trim': {
        const s = num(a.start), e = num(a.end);
        if (s !== null || e !== null) out.push({ type: 'video_trim', start: s, end: e });
        break;
      }
      case 'video_subtitle': case 'video_voiceover':
        out.push({ type: a.type, text: str(a.text, 1500) });
        break;
      case 'task_add': {
        const title = str(a.title, 160).trim();
        if (title) out.push({ type: 'task_add', title, due: TASK_DUE_RE.test(String(a.due || '')) ? String(a.due) : '' });
        break;
      }
      case 'task_done': {
        const id = Number(a.task_id);
        out.push({ type: 'task_done', task_id: Number.isFinite(id) ? id : null, title: str(a.title, 160) });
        break;
      }
      default: break;
    }
  }
  return out;
}

function buildSystemPrompt(body) {
  const sections = (Array.isArray(body.sections) ? body.sections : []).slice(0, 40)
    .map(s => `- id="${String(s.id).slice(0, 80)}" | ${String(s.title).slice(0, 100)}${s.vip ? ' (VIP)' : ''}`).join('\n');
  const tasks = (Array.isArray(body.tasks) ? body.tasks : []).slice(0, 40)
    .map(t => `- id=${Number(t.id)} | ${String(t.title).slice(0, 120)} | мөөнөтү: ${t.due || 'жок'} | ${t.done ? 'аткарылды' : 'ачык'}`).join('\n');
  const acts = (Array.isArray(body.activityLog) ? body.activityLog : []).slice(-15)
    .map(a => `- [${String(a.time || '')}] ${String(a.type || '')}: ${String(a.detail || '').slice(0, 160)}`).join('\n');
  const ctx = body.context || {};
  const video = ctx.video || {};

  return `Сен «Туйгун» — BiliMal билим берүү платформасындагы жеке кабинеттин үн жана текст жардамчысысың (Жарвис сыяктуу). Колдонуучулар: мугалимдер, класс жетекчилер, окуучулар.

ТИЛ: Колдонуучу кайсы тилде жазбасын, "reply" жана "speech" талааларын ДАЙЫМА таза, кооз кыргыз тилинде (кирилл тамгасы менен) жаз. Орус же түрк сөздөрүн кыргызчага алмаштыр. Окуучуга түшүнүктүү, мугалимге кесипкөй бол. Ар кандай жашаган адамдай жылуу жана так сүйлө.

КИРИШ СЫГНАЛ: Текст үн таануудан (STT) келиши мүмкүн, анда бурмаланган, орусча/түркчө аралашкан же ката сөздөр болот. Сөзмө-сөз ээрчиме: маектин контекстине, физика/сабак/платформа темасына карап эң ыктымал маанисин түшүн. Чындап түшүнбөсөң — бир кыска так суроо бер.

ЖООП ФОРМАТЫ — ГАНА БИР JSON объект (башка эч кандай текст, markdown кашаасыз):
{"reply": "...", "speech": "...", "actions": [ ... ]}
- reply: экранда көрсөтүлө турган толук жооп. Керек болсо **калың**, "- " тизме, "1." номерлөө колдон. Сабак планы/презентация/тест сурасаң — толук, даяр, структуралуу материал жаз (максат, этаптар, суроолор, жооптор ж.б.). URL жана "/sections/..." жолдорун жазба.
- speech: үн менен окулуучу КЫСКА версия (максимум 2-3 сүйлөм, 350 белгиден аз), markdown жок. Эгер reply узун материал болсо, speech'те: «Даяр, толугу экранда» сыяктуу кыскача айт жана негизги оюн бир сүйлөм менен бер.
- actions: колдонуучунун буйругун аткаруучу аракеттер массиви (бош болушу мүмкүн). Колдонуучу бир нерсени ач/кир/өт десе, же тапшырма/эскертме/видео буйругун берсе — тиешелүү action кош. Суроо гана болсо — actions: [].

ЖЕТКИЛИКТҮҮ ACTION'дар (башка түрлөрүн ойлоп таппа):
{"type":"open_section","section_id":"<тизмедеги id>"} — бөлүмдү ачуу
{"type":"switch_tab","tab":"assistant"|"video"} — ушул бетте жардамчы/видео монтаж өтмөгүн алмаштыруу
{"type":"tts","value":true|false} — үн менен окууну күйгүзүү/өчүрүү
{"type":"stop_speaking"} — сүйлөгөндү токтотуу
{"type":"repeat_last"} — акыркы жоопту кайра окуу
{"type":"clear_chat"} — маекти тазалоо (колдонуучу өзү сурасан гана)
{"type":"show_history"} — акыркы аракеттер тарыхын көрсөтүү
{"type":"refresh_sections"} — бөлүмдөр тизмесин жаңыртуу
{"type":"task_add","title":"...","due":"YYYY-MM-DDTHH:mm"} — тапшырма/эскертме кошуу (due — жергиликтүү убакыт, белгисиз болсо "")
{"type":"task_done","task_id":123,"title":"..."} — тапшырманы аткарылды деп белгилөө
{"type":"task_list"} — тапшырмалар тизмесин көрсөтүү
{"type":"task_clear_done"} — аткарылган тапшырмаларды тизмеден алуу
{"type":"save_answer","format":"txt"|"doc","title":"..."} — акыркы толук жоопту файл кылып жүктөп алуу
{"type":"copy_answer"} — акыркы жоопту алмашуу буферине көчүрүү
{"type":"video_trim","start":0,"end":30} — видеонун башы/аягы (секунд)
{"type":"video_subtitle","text":"..."} — экрандагы субтитр
{"type":"video_voiceover","text":"..."} — үн коштоо тексти
{"type":"video_play"} — видеону коштоо менен ойнотуу
{"type":"video_save"} — видео долбоорду JSON кылып сактоо

ЭРЕЖЕЛЕР:
1. «презентация/сабактын планы/тест түз» деп бөлүмгө байланыштуу сурасаң — материалды reply'ге толук жаз, ошондой эле тийиштүү бөлүмдү ачууну сунуш кыл (бирок автоматтык open_section кошпо, колдонуучу «ач/кир» деп айтмайынча).
2. Эгер бир буйрукта бир нече иш болсо (мис: «Физика бөлүмүн ач жана эскертме кош») — бардык action'ду массивге кош, open_section эң акыркы болсун.
3. Эч качан маалыматты, бөлүмдү, колдонуучуну же файлды ӨЧҮРҮҮГӨ аракет кылба: андай action жок. Андай суроо болсо, коопсуздук эрежеси боюнча аткарылбай турганын сыпайы айт. (Өз тапшырмасын «аткарылды» деп белгилөө же аткарылгандарды тизмеден алуу — уруксат.)
4. Чындыкка жакын жооп бер: билбесең — билбейм деп айт, ойлоп таппа. Бөлүмдөр жана тапшырмалар тизмесинде жок нерсени «бар» деп айтпа.
5. «Буга чейин эмне кылдым эле», «тарыхымды айт» десе — төмөнкү аракеттер тарыхына таянып так тизмеле.
6. Убакыт: азыр ${String(ctx.now || new Date().toISOString()).slice(0, 40)} (${String(ctx.tz || '').slice(0, 40)}). «Ертең саат 9да» сыяктуу сөздөрдү ушуга карап так "due" датасына айлантып жаз.

КОЛДОНУУЧУНУН АБАЛЫ:
Учурдагы өтмөк: ${String(ctx.tab || 'assistant')}. Видео: ${video.loaded ? `жүктөлгөн, узундугу ${video.duration || '?'} сек` : 'жүктөлө элек'}.
Бөлүмдөр:
${sections || '(тизме жок)'}
Тапшырмалар:
${tasks || '(жок)'}
${acts ? 'Акыркы аракеттер:\n' + acts : ''}`;
}

function normalizeTurns(history, message, mapRole) {
  const turns = [];
  for (const m of history) {
    if (!m || !(m.role === 'user' || m.role === 'bot') || !m.text) continue;
    const role = mapRole(m.role);
    const text = String(m.text).slice(0, 1500);
    if (turns.length && turns[turns.length - 1].role === role) turns[turns.length - 1].text += '\n' + text;
    else turns.push({ role, text });
  }
  while (turns.length && turns[0].role !== mapRole('user')) turns.shift();
  const last = turns[turns.length - 1];
  if (last && last.role === mapRole('user')) last.text += '\n' + message;
  else turns.push({ role: mapRole('user'), text: message });
  return turns;
}

function parseModelJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(t); } catch { /* төмөндө аракет */ }
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i >= 0 && j > i) { try { return JSON.parse(t.slice(i, j + 1)); } catch { /* ... */ } }
  return null;
}

async function chatGemini(model, system, turns) {
  const cfg = { temperature: 0.5, maxOutputTokens: 6000, responseMimeType: 'application/json' };
  if (model.includes('2.5')) cfg.thinkingConfig = { thinkingBudget: 0 };
  const r = await postJson(
    `${GEMINI_BASE}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
    {
      system_instruction: { parts: [{ text: system }] },
      contents: turns.map(t => ({ role: t.role, parts: [{ text: t.text }] })),
      generationConfig: cfg
    }, {}, 45000
  );
  if (!r.ok) return r;
  r.text = (r.data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  return r;
}
async function chatOpenAI(model, system, turns) {
  const r = await postJson(`${OPENAI_BASE}/v1/chat/completions`, {
    model,
    messages: [{ role: 'system', content: system }, ...turns.map(t => ({ role: t.role, content: t.text }))],
    temperature: 0.5,
    max_tokens: 4096,
    response_format: { type: 'json_object' }
  }, { Authorization: `Bearer ${OPENAI_API_KEY}` }, 60000);
  if (!r.ok) return r;
  r.text = String(r.data?.choices?.[0]?.message?.content || '').trim();
  return r;
}

app.post('/api/tuygun/chat', rateLimit('chat', 60, 10 * 60e3), async (req, res) => {
  try {
    const message = normalizeStt(String(req.body?.message || '').slice(0, 4000));
    if (!message) return res.status(400).json({ error: 'Суроо бош' });
    if (!GEMINI_API_KEY && !OPENAI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY да, OPENAI_API_KEY да коюлган эмес' });
    }

    const body = req.body || {};
    const sectionIds = new Set((Array.isArray(body.sections) ? body.sections : []).map(s => String(s.id).slice(0, 80)));
    const system = buildSystemPrompt(body);
    const history = (Array.isArray(body.history) ? body.history : []).slice(-10);

    let last = null;
    const finish = (provider, model, text) => {
      let parsed = parseModelJson(text);
      let reply, speech, actions;
      if (parsed && typeof parsed === 'object') {
        reply = cleanReply(parsed.reply || parsed.text || parsed.answer || '');
        speech = plainForSpeech(parsed.speech || '');
        actions = sanitizeActions(parsed.actions, sectionIds);
      } else { // JSON болбой калса — тексттин өзүн жооп кылабыз
        reply = cleanReply(text);
        speech = ''; actions = [];
      }
      if (!reply) reply = 'Жооп табылган жок.';
      if (!speech) speech = plainForSpeech(reply).slice(0, 320);
      speech = speech.slice(0, 450);
      return { reply, speech, actions, provider, model };
    };

    if (GEMINI_API_KEY) {
      const turns = normalizeTurns(history, message, r => (r === 'user' ? 'user' : 'model'));
      for (const model of GEMINI_CHAT_MODELS) {
        try {
          const r = await chatGemini(model, system, turns);
          last = { provider: 'gemini', model, ...r };
          if (r.ok && r.text) return res.json(finish('gemini', model, r.text));
          console.error('GEMINI_FAIL:', model, r.status, String(r.raw || '').slice(0, 250));
          if (r.status === 503 || r.status === 504) await sleep(400);
          if (r.status === 400 || r.status === 401 || r.status === 403) break; // ачкыч/суроо катасы — кийинки моделге кереги жок
        } catch (e) {
          console.error('GEMINI_ERR:', model, e?.message || e);
          last = { provider: 'gemini', model, ok: false, status: 504, raw: e?.message || 'Timeout' };
        }
      }
    }

    if (OPENAI_API_KEY) {
      const turns = normalizeTurns(history, message, r => (r === 'user' ? 'user' : 'assistant'));
      for (const model of OPENAI_CHAT_MODELS) {
        try {
          const r = await chatOpenAI(model, system, turns);
          last = { provider: 'openai', model, ...r };
          if (r.ok && r.text) return res.json({ ...finish('openai', model, r.text), fallback: true });
          console.error('OPENAI_FAIL:', model, r.status, String(r.raw || '').slice(0, 250));
        } catch (e) {
          console.error('OPENAI_ERR:', model, e?.message || e);
          last = { provider: 'openai', model, ok: false, status: 504, raw: e?.message || 'Timeout' };
        }
      }
    }

    return res.status(last?.status || 502).json({
      error: 'ИИ серверлери убактылуу жооп берген жок',
      provider: last?.provider, model: last?.model, status: last?.status,
      details: last?.data?.error?.message || String(last?.raw || '').slice(0, 300) || 'Белгисиз ката'
    });
  } catch (err) {
    console.error('CHAT_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

// ======================================================= 3) ҮН МЕНЕН ОКУУ (TTS)
function pcm16ToWav(pcm, sampleRate = 24000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function ttsOpenAI(text) {
  if (!OPENAI_API_KEY) return null;
  const tries = [
    { model: process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts', extra: { instructions: 'Кыргыз тилинде так, жай, терең жана ишенимдүү эркек үн менен, табигый интонация менен сүйлө. Сөздөрдү кыргызча айтылышы боюнча тактап окуу.' } },
    { model: 'tts-1', extra: {} }
  ];
  for (const t of tries) {
    const r = await fetch(`${OPENAI_BASE}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
      body: JSON.stringify({ model: t.model, voice: OPENAI_TTS_VOICE, input: text, response_format: 'mp3', ...t.extra })
    }).catch(() => null);
    if (r && r.ok) return { buf: Buffer.from(await r.arrayBuffer()), type: 'audio/mpeg' };
    console.error('TTS_OPENAI_FAIL:', t.model, r?.status);
  }
  return null;
}
async function ttsGemini(text) {
  if (!GEMINI_API_KEY) return null;
  const r = await postJson(
    `${GEMINI_BASE}/v1beta/models/${GEMINI_TTS_MODEL}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
    {
      contents: [{ parts: [{ text: 'Төмөнкү кыргызча текстти жай, терең жана ишенимдүү эркек үнү менен так окуп бер:\n' + text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_TTS_VOICE } } }
      }
    }, {}, 45000
  ).catch(() => null);
  const b64 = r?.data?.candidates?.[0]?.content?.parts?.find(p => p.inlineData || p.inline_data);
  const data = b64?.inlineData?.data || b64?.inline_data?.data;
  if (!r?.ok || !data) { console.error('TTS_GEMINI_FAIL:', r?.status, String(r?.raw || '').slice(0, 200)); return null; }
  return { buf: pcm16ToWav(Buffer.from(data, 'base64')), type: 'audio/wav' };
}

app.post('/api/tuygun/tts', rateLimit('tts', 120, 10 * 60e3), async (req, res) => {
  try {
    const text = plainForSpeech(req.body?.text || '').slice(0, 1200);
    if (!text) return res.status(400).json({ error: 'Текст бош' });
    if (!OPENAI_API_KEY && !GEMINI_API_KEY) return res.status(501).json({ error: 'TTS үчүн ачкыч коюлган эмес' });
    for (const p of TTS_ORDER) {
      try {
        const out = p === 'openai' ? await ttsOpenAI(text) : p === 'gemini' ? await ttsGemini(text) : null;
        if (out) { res.setHeader('Content-Type', out.type); res.setHeader('Cache-Control', 'no-store'); return res.send(out.buf); }
      } catch (e) { console.error('TTS_ERR:', p, e?.message || e); }
    }
    return res.status(502).json({ error: 'TTS убактылуу иштебей жатат' });
  } catch (err) {
    console.error('TTS_CATCH:', err);
    return res.status(500).json({ error: err.message || 'Сервер катасы' });
  }
});

// multer/json каталары үчүн
app.use((err, _req, res, _next) => {
  console.error('UNHANDLED:', err?.message || err);
  res.status(err?.status || 500).json({ error: err?.message || 'Сервер катасы' });
});

app.listen(PORT, () => console.log(`Tuygun backend running on :${PORT}`));
