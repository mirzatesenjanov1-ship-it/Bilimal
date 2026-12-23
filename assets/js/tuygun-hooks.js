(() => {
  const STORAGE_KEY = 'tuygun_bridge_cfg_v1';
  const HISTORY_KEY = 'tuygun_chat_history_v1';

  const defaultConfig = {
    // Render / Cloudflare Worker / прокси дарегиңизди бул жерге жазыңыз (бош болсо локалдык fallback иштейт)
    apiBaseUrl: window.TUYGUN_API_BASE || '',
    chatPath: '/api/tuygun/chat',
    ttsPath: '/api/tuygun/tts',
    timeoutMs: 18000,
    modelHint: 'gemini-2.5-flash'
  };

  function getConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return { ...defaultConfig, ...saved };
    } catch (_) {
      return { ...defaultConfig };
    }
  }

  window.setTuygunApiBase = function setTuygunApiBase(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    const cfg = getConfig();
    cfg.apiBaseUrl = clean;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    const statusEl = document.getElementById('aiBridgeStatus');
    if (statusEl) {
      statusEl.textContent = clean
        ? `Статус: Эндпоинт коюлду (${clean})`
        : 'Статус: Локалдык режим (эндпоинт көрсөтүлгөн эмес)';
    }
  };

  function readHistory() {
    try {
      return JSON.parse(sessionStorage.getItem(HISTORY_KEY) || '[]').slice(-10);
    } catch (_) {
      return [];
    }
  }

  function pushHistory(role, content) {
    try {
      const list = readHistory();
      list.push({ role, content: String(content || '').slice(0, 1500) });
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-10)));
    } catch (_) {}
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  let currentAudio = null;
  function stopCurrentAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio = null;
    }
  }

  // 1) Чыныгы ИИ (Gemini / сервер прокси) көпүрөсү
  window.TUYGUN_AI_HOOK = async function TUYGUN_AI_HOOK(prompt, meta = {}) {
    const text = String(prompt || '').trim();
    if (!text) return '';

    const cfg = getConfig();
    if (!cfg.apiBaseUrl) {
      return null; // Локалдык fallback иштесин
    }

    const history = readHistory();
    pushHistory('user', text);

    const endpoint = `${cfg.apiBaseUrl}${cfg.chatPath}`;
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          language: meta.lang || 'ky',
          persona: 'Туйгун — BiliMal жеке кабинетинин кыргызча үндүү жардамчысы (эркек/алгыр куш стили)',
          page: window.location.pathname,
          history
        })
      },
      cfg.timeoutMs
    );

    if (!res.ok) {
      throw new Error(`AI HTTP ${res.status}`);
    }

    const data = await res.json();
    const reply = String(data.reply || data.text || data.answer || '').trim();
    if (reply) pushHistory('assistant', reply);
    return reply;
  };

  // 2) Сервердик кыргызча TTS көпүрөсү
  window.TUYGUN_TTS_HOOK = async function TUYGUN_TTS_HOOK(text, meta = {}) {
    const clean = String(text || '').trim();
    if (!clean) return false;

    const cfg = getConfig();
    if (!cfg.apiBaseUrl) return false;

    const endpoint = `${cfg.apiBaseUrl}${cfg.ttsPath}`;
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            lang: meta.lang || 'ky-KG',
            profile: meta.profile || 'tuygun_male'
          })
        },
        cfg.timeoutMs
      );

      if (!res.ok) return false;

      const contentType = res.headers.get('content-type') || '';
      let audioUrl = '';

      if (contentType.includes('audio/')) {
        const blob = await res.blob();
        audioUrl = URL.createObjectURL(blob);
      } else {
        const data = await res.json();
        if (data.audioUrl) {
          audioUrl = data.audioUrl;
        } else if (data.audioBase64) {
          audioUrl = `data:${data.mimeType || 'audio/mpeg'};base64,${data.audioBase64}`;
        }
      }

      if (!audioUrl) return false;

      stopCurrentAudio();
      currentAudio = new Audio(audioUrl);
      await currentAudio.play();
      return true;
    } catch (_) {
      // Сервердик TTS жок же ката болсо, браузердин TTS'ине өтөт
      return false;
    }
  };

  // Баракча жүктөлгөндө статус текстин жаңыртуу
  window.addEventListener('DOMContentLoaded', () => {
    const cfg = getConfig();
    const statusEl = document.getElementById('aiBridgeStatus');
    if (statusEl) {
      statusEl.textContent = cfg.apiBaseUrl
        ? `Статус: ИИ көпүрөсү активдүү (${cfg.apiBaseUrl})`
        : 'Статус: Локалдык режим (setTuygunApiBase("https://...") менен туташтырыңыз)';
    }
  });
})();
