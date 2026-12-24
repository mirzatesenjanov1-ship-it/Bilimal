(() => {
  if (window.__TUYGUN_GLOBAL_LOADED__) return;
  window.__TUYGUN_GLOBAL_LOADED__ = true;

  const CFG_KEY = 'tuygun_admin_cfg_v1';
  const DEFAULT_API_BASE = '';

  const CABINET_SECTIONS = [
    { id: 'students', title: 'Окуучулар/Студенттер', url: '/sections/student-portal.html', keywords: ['окуучу', 'студент', 'тапшырма', 'öğrenci'] },
    { id: 'teacher-tests', title: 'Мугалимдердин Тесттери', url: '/sections/tests.html', keywords: ['мугалим', 'тест', 'сынак', 'sınav'] },
    { id: 'homeroom', title: 'Класс жетекчилер/Кураторлор үчүн', url: '/sections/curators.html', keywords: ['класс', 'жетекчи', 'куратор', 'отчет', 'sınıf'] },
    { id: 'kindergarten', title: 'Бала бакчага админ', url: '/sections/admin-library.html', keywords: ['бала бакча', 'бакча', 'китепкана', 'anaokulu'] },
    { id: 'ebooks', title: 'Электрондук китептер', url: '/sections/ebooks-admin.html', keywords: ['китеп', 'электрондук китеп', 'санарип', 'kitap'] },
    { id: 'kyrgyz', title: 'Кыргыз тили мугалими үчүн', url: '/sections/kyrgyz-teacher.html', keywords: ['кыргыз тили', 'тил'] },
    { id: 'market', title: 'Мугалим Market', url: '/sections/teacher-market.html', keywords: ['market', 'маркет', 'дүкөн'] },
    { id: 'lesson-plans-ai', title: 'ЖИ менен сабактын планын түзүү', url: '/sections/lesson-plans-vip.html', keywords: ['сабактын планы', 'план', 'конспект', 'ders planı'] },
    { id: 'physics', title: 'Физика жана астрофизика', url: '/sections/physics-astrophysics-admin.html', keywords: ['физика', 'астрофизика', 'fizik'] },
    { id: 'labs', title: 'Лабораториялык иштер', url: '/sections/lab-works-vip.html', keywords: ['лаборатория', 'лаб', 'тажрыйба', 'laboratuvar'] },
    { id: 'infinite-board', title: 'Чексиз такта', url: '/sections/unlimited-board.html', keywords: ['чек сиз такта', 'такта', 'тахта', 'доска', 'tahta'] },
    { id: 'animation', title: 'Анимация', url: '/sections/animation-vip.html', keywords: ['анимация', 'ролик', 'видео'] },
    { id: 'tuygun-ai', title: 'Туйгун ЖИ', url: '/sections/tuygun-ai.html', keywords: ['туйгун', 'жи', 'жардамчы'] },
    { id: 'dashboard', title: 'Жеке кабинет', url: '/dashboard.html', keywords: ['кабинет', 'башкы', 'dashboard'] }
  ];

  window.TUYGUN_CABINET_SECTIONS = CABINET_SECTIONS;

  function getCfg() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); }
    catch (_) { return {}; }
  }

  function getApiBase() {
    const cfg = getCfg();
    return (cfg.apiBase || window.__TUYGUN_PUBLIC_API_BASE__ || DEFAULT_API_BASE || '').trim().replace(/\/+$/, '');
  }

  function sanitizeSpeech(text) {
    return String(text || '')
      .replace(/BiliMal\s*VIP/gi, 'Билимал')
      .replace(/\bVIP\b/gi, '')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isDeleteIntent(text) {
    return /(өчүр|жоюу|жок кыл|удалит|delete|remove|drop|sil)\b/i.test(String(text || ''));
  }

  function matchSection(raw) {
    const s = String(raw || '').toLowerCase();
    for (const sec of CABINET_SECTIONS) {
      if (s.includes(sec.title.toLowerCase())) return sec;
      if (sec.keywords.some(k => s.includes(k))) return sec;
    }
    return null;
  }

  let recognition = null;
  let listeningWanted = false;
  let isSpeaking = false;
  let fallbackLang = '';
  let modalEl = null;
  let chatBoxEl = null;

  function getFallbackOrder(selected) {
    if (selected === 'ky-KG') return ['ky-KG', 'kk-KZ', 'tr-TR', 'ru-RU'];
    if (selected === 'kk-KZ') return ['kk-KZ', 'tr-TR', 'ru-RU'];
    if (selected === 'tr-TR') return ['tr-TR', 'kk-KZ', 'ru-RU'];
    return [selected];
  }

  function speak(text) {
    const clean = sanitizeSpeech(text);
    if (!clean || !('speechSynthesis' in window)) return;
    isSpeaking = true;
    stopRecognition();
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices() || [];
      const v = voices.find(x => /^(tr|kk|ru|en)/i.test(x.lang || ''));
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = 0.96;
      u.onend = u.onerror = () => {
        isSpeaking = false;
        if (listeningWanted) setTimeout(() => startRecognition(), 300);
      };
      window.speechSynthesis.speak(u);
    } catch (_) {
      isSpeaking = false;
    }
  }

  function appendMsg(role, text) {
    if (!chatBoxEl) return;
    const div = document.createElement('div');
    div.style.cssText = `padding:9px 11px;border-radius:10px;font-size:12.5px;line-height:1.45;max-width:90%;white-space:pre-wrap;${
      role === 'user'
        ? 'align-self:flex-end;background:#163d66;color:#fff;'
        : 'align-self:flex-start;background:#0d1f38;color:#dbeafe;border:1px solid rgba(93,146,214,.25);'
    }`;
    div.textContent = text;
    chatBoxEl.appendChild(div);
    chatBoxEl.scrollTop = chatBoxEl.scrollHeight;
  }

  async function askAI(prompt) {
    const cfg = getCfg();
    const apiBase = getApiBase();
    const secList = CABINET_SECTIONS.map(s => `${s.title} (${s.url})`).join('\n');
    const sys = `Сен Туйгун ЖИ — BiliMal кабинетинин жардамчысысың. Эч нерсени өчүрбө. Бөлүмдөр:\n${secList}`;

    if (apiBase) {
      const r = await fetch(`${apiBase}/api/tuygun/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt, language: 'ky', vipAccess: true, allowDelete: false })
      });
      if (r.ok) {
        const d = await r.json();
        if (d.reply || d.text) return String(d.reply || d.text).trim();
      }
    }

    if (cfg.geminiKey) {
      for (const model of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cfg.geminiKey.trim())}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }]
          })
        });
        if (r.ok) {
          const d = await r.json();
          const out = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
          if (out) return out;
        }
      }
    }

    if (cfg.openaiKey) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cfg.openaiKey.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'system', content: sys }, { role: 'user', content: prompt }]
        })
      });
      if (r.ok) {
        const d = await r.json();
        const out = (d.choices?.[0]?.message?.content || '').trim();
        if (out) return out;
      }
    }

    return 'ИИ ачкычы же сервер URL орнотула элек. Бирок бөлүмдөрдү ачып бере алам (мисалы: «Физика бөлүмүн ач»).';
  }

  async function handleTextCommand(raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    openModal();
    appendMsg('user', text);

    if (isDeleteIntent(text)) {
      const reply = 'Кечиресиз, мен эч кандай бөлүмдү же маалыматты өчүрө албайм.';
      appendMsg('bot', reply);
      speak(reply);
      return;
    }

    const sec = matchSection(text);
    if (sec && /(ач|кир|өт|көрсөт|aç|git|открой)/i.test(text)) {
      const reply = `${sec.title} бөлүмүн ачып жатам.`;
      appendMsg('bot', reply);
      speak(reply);
      sessionStorage.setItem('tuygun_awake', '1');
      setTimeout(() => { window.location.href = sec.url; }, 450);
      return;
    }

    try {
      const reply = await askAI(text);
      appendMsg('bot', reply);
      speak(reply);
    } catch (e) {
      appendMsg('bot', `Ката: ${e?.message || 'байланыш жок'}`);
    }
  }

  function createRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const rec = new SR();
    rec.continuous = false;
    rec.interimResults = true;
    const selected = localStorage.getItem('tuygun_stt_lang') || 'tr-TR';
    rec.lang = fallbackLang || selected;

    rec.onresult = (ev) => {
      if (isSpeaking) return;
      let finalTxt = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) finalTxt += ' ' + (ev.results[i][0]?.transcript || '');
      }
      if (finalTxt.trim()) handleTextCommand(finalTxt.trim());
    };

    rec.onerror = (e) => {
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
        listeningWanted = false;
        syncBadge(false);
        return;
      }
      const chain = getFallbackOrder(selected);
      const idx = chain.indexOf(rec.lang);
      if (idx >= 0 && idx + 1 < chain.length) {
        fallbackLang = chain[idx + 1];
        recognition = null;
        setTimeout(() => startRecognition(), 250);
      }
    };

    rec.onend = () => {
      if (listeningWanted && !isSpeaking) setTimeout(() => startRecognition(), 350);
    };
    return rec;
  }

  function startRecognition() {
    if (isSpeaking) return;
    if (!recognition) recognition = createRecognition();
    if (!recognition) return;
    try { recognition.start(); } catch (_) {}
  }

  function stopRecognition() {
    if (!recognition) return;
    try { recognition.abort(); } catch (_) {}
  }

  function syncBadge(active) {
    const dot = document.getElementById('tuygunVoiceDot');
    const lbl = document.getElementById('tuygunVoiceLabel');
    if (dot) dot.style.background = active ? '#5be0b0' : '#91a4bf';
    if (lbl) lbl.textContent = active ? 'Туйгун: УГУП ЖАТАТ' : 'Туйгун: OFF';
  }

  function openModal() {
    if (modalEl) modalEl.style.display = 'flex';
  }

  function ensureFloatingWidget() {
    if (window.location.pathname.endsWith('/tuygun-ai.html')) return;
    if (!document.getElementById('tuygunVoiceWidget')) {
      const wrap = document.createElement('div');
      wrap.id = 'tuygunVoiceWidget';
      wrap.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9999;display:flex;gap:8px;align-items:center;';
      wrap.innerHTML = `
        <button id="tuygunChatOpenBtn" type="button" style="padding:11px 14px;border-radius:999px;border:1px solid #fbbf24;background:#13233d;color:#fbbf24;font-weight:700;cursor:pointer;">Чат</button>
        <button id="tuygunVoiceBtn" type="button" style="display:inline-flex;align-items:center;gap:8px;padding:12px 16px;border-radius:999px;border:1px solid #58d9ff;background:linear-gradient(135deg,#0c2846,#144d78);color:#eef6ff;font-weight:700;cursor:pointer;">
          <span id="tuygunVoiceDot" style="width:10px;height:10px;border-radius:50%;background:#91a4bf;display:inline-block;"></span>
          <span id="tuygunVoiceLabel">Туйгун: OFF</span>
        </button>`;
      document.body.appendChild(wrap);
      document.getElementById('tuygunVoiceBtn').onclick = () => {
        if (sessionStorage.getItem('tuygun_awake') === '1') window.stopTuygunVoice();
        else window.startTuygunVoice(localStorage.getItem('tuygun_stt_lang') || 'tr-TR');
      };
      document.getElementById('tuygunChatOpenBtn').onclick = () => openModal();
    }

    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.style.cssText = 'position:fixed;right:18px;bottom:76px;width:340px;max-width:calc(100vw - 36px);background:#0c172b;border:1px solid rgba(93,146,214,.35);border-radius:14px;padding:12px;z-index:9999;display:none;flex-direction:column;gap:8px;box-shadow:0 18px 45px rgba(0,0,0,.55);';
      modalEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;color:#fbbf24;font-weight:800;font-size:13px;">
          <span>Туйгун ЖИ</span>
          <button id="tuygunModalClose" type="button" style="background:none;border:0;color:#94a3b8;font-size:18px;cursor:pointer;">×</button>
        </div>
        <div id="tuygunModalChat" style="height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;background:#071122;padding:8px;border-radius:10px;"></div>
        <div style="display:flex;gap:6px;">
          <input id="tuygunModalInput" type="text" placeholder="Буйрук же суроо..." style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(93,146,214,.3);background:#091324;color:#fff;font-size:12.5px;">
          <button id="tuygunModalSend" type="button" style="padding:8px 12px;border-radius:8px;border:0;background:#f59e0b;color:#08101e;font-weight:800;cursor:pointer;">➤</button>
        </div>`;
      document.body.appendChild(modalEl);
      chatBoxEl = document.getElementById('tuygunModalChat');
      document.getElementById('tuygunModalClose').onclick = () => { modalEl.style.display = 'none'; };
      const send = () => {
        const inp = document.getElementById('tuygunModalInput');
        const v = inp.value;
        inp.value = '';
        handleTextCommand(v);
      };
      document.getElementById('tuygunModalSend').onclick = send;
      document.getElementById('tuygunModalInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    }
  }

  window.startTuygunVoice = function startTuygunVoice(lang) {
    if (lang) {
      localStorage.setItem('tuygun_stt_lang', lang);
      fallbackLang = '';
      recognition = null;
    }
    sessionStorage.setItem('tuygun_awake', '1');
    listeningWanted = true;
    syncBadge(true);
    startRecognition();
  };

  window.stopTuygunVoice = function stopTuygunVoice() {
    sessionStorage.setItem('tuygun_awake', '0');
    listeningWanted = false;
    stopRecognition();
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (_) {} }
    syncBadge(false);
  };

  window.addEventListener('DOMContentLoaded', () => {
    ensureFloatingWidget();
    const awake = sessionStorage.getItem('tuygun_awake') === '1';
    syncBadge(awake);
    if (awake && !window.location.pathname.endsWith('/tuygun-ai.html')) {
      listeningWanted = true;
      startRecognition();
    }
  });
})();
