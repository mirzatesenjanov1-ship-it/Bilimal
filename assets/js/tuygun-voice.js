(() => {
  const ROUTES = [
    { keys: ['кабинет', 'башкы', 'dashboard'], url: '/dashboard.html', label: 'Жеке кабинет' },
    { keys: ['туйгун', 'презентация', 'студия'], url: '/sections/tuygun-ai.html', label: 'Туйгун ЖИ' },
    { keys: ['китеп', 'ebooks'], url: '/sections/ebooks-admin.html', label: 'Электрондук китептер' },
    { keys: ['физика', 'астрофизика'], url: '/sections/physics.html', label: 'Физика жана астрофизика' },
    { keys: ['лаборатория', 'тажрыйба'], url: '/sections/labs.html', label: 'Лабораториялык иштер' },
    { keys: ['такта', 'доска'], url: '/sections/board.html', label: 'Чексиз такта' },
    { keys: ['анимация'], url: '/sections/animations.html', label: 'Анимация' }
  ];

  const WAKE_WORDS = ['туйгун', 'туйкун', 'тойгун', 'тугун', 'дуйгун'];
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('tuygun_voice') : null;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  let recognition = null;
  let awake = sessionStorage.getItem('tuygun_awake') === '1';
  let listening = false;
  let lastFocusedInput = null;
  let currentAudio = null;

  document.addEventListener('focusin', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      lastFocusedInput = e.target;
    }
  });

  function notifyListeners(state) {
    window.dispatchEvent(new CustomEvent('tuygun:voice-state', { detail: { awake: state, listening } }));
  }

  function pickMaleVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const prefs = ['ky', 'kk', 'tr', 'ru', 'en'];
    for (const p of prefs) {
      const male = voices.find(
        (v) => v.lang.toLowerCase().startsWith(p) && /male|man|erkek|dmitry|maxim|david|mark|daniel/i.test(v.name)
      );
      if (male) return male;
    }
    for (const p of prefs) {
      const any = voices.find((v) => v.lang.toLowerCase().startsWith(p));
      if (any) return any;
    }
    return voices[0] || null;
  }

  async function speak(text, lang = 'ky-KG', profile = 'tuygun_male') {
    const clean = String(text || '').trim();
    if (!clean || profile === 'silent') return;

    if (typeof window.TUYGUN_TTS_HOOK === 'function') {
      try {
        const res = await window.TUYGUN_TTS_HOOK(clean, { lang, profile });
        if (res === true) return;
        if (res && typeof res === 'object') {
          if (currentAudio) {
            currentAudio.pause();
            currentAudio.src = '';
          }
          const src = res.audioUrl || (res.audioBase64 ? `data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}` : '');
          if (src) {
            currentAudio = new Audio(src);
            await currentAudio.play();
            return;
          }
        }
      } catch (_) {}
    }

    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const voice = pickMaleVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang || lang;
    u.pitch = 0.76;
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  }

  window.tuygunSpeak = speak;

  function setAwake(state, announce = false) {
    awake = Boolean(state);
    sessionStorage.setItem('tuygun_awake', awake ? '1' : '0');
    channel?.postMessage({ type: 'awake', state: awake });
    notifyListeners(awake);
    if (announce && awake) speak('Угуп жатам, буйрук бериңиз.');
  }

  function findTargetInput(spoken) {
    if (spoken.includes('тема') || spoken.includes('аталыш')) {
      return document.querySelector('[data-voice-field="topic"], input[placeholder*="тема" i], #topicInput, input[type="text"]');
    }
    if (spoken.includes('текст') || spoken.includes('маалымат')) {
      return document.querySelector('[data-voice-field="narration"], textarea');
    }
    return lastFocusedInput || document.querySelector('textarea, input[type="text"]');
  }

  function handleWriteCommand(rawText) {
    const match = rawText.match(/(?:деп\s*жаз|жаз(?:ып\s*кой)?|напиши)\s+(.+)$/i);
    if (!match) return false;
    const content = match[1].trim();
    const el = findTargetInput(rawText.toLowerCase());
    if (!el) {
      speak('Жазуучу талаа табылган жок.');
      return true;
    }
    el.focus();
    el.value = content;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    speak('Жаздым.');
    return true;
  }

  function handleOpenCommand(text) {
    if (!/(ач|өт|кир|открой)/i.test(text)) return false;
    if (window.location.pathname.endsWith('/tuygun-ai.html') && /видео|монтаж/i.test(text)) {
      if (typeof window.switchTab === 'function') {
        window.switchTab('video');
        speak('Видео монтаждоо бөлүмүн ачтым.');
        return true;
      }
    }
    const hit = ROUTES.find((r) => r.keys.some((k) => text.includes(k)));
    if (!hit) return false;
    if (window.location.pathname === hit.url) {
      speak(`${hit.label} ачык турат.`);
      return true;
    }
    speak(`${hit.label} ачылып жатат.`);
    sessionStorage.setItem('tuygun_awake', '1');
    window.location.href = hit.url;
    return true;
  }

  function handleClickCommand(text) {
    if (!/(бас|түз|кош|оку|башта|токтот)/i.test(text)) return false;
    const buttons = [...document.querySelectorAll('button, a.btn')];
    const target = buttons.find((btn) => {
      const label = (btn.innerText || '').toLowerCase();
      return (text.includes('түз') && label.includes('түз')) ||
             (text.includes('кош') && label.includes('кош')) ||
             (text.includes('оку') && label.includes('оку')) ||
             (text.includes('башта') && label.includes('баштоо')) ||
             (text.includes('токтот') && label.includes('токтотуу'));
    });
    if (target) {
      target.click();
      speak('Аткардым.');
      return true;
    }
    return false;
  }

  async function askAI(prompt) {
    const hook = window.TUYGUN_AI_HOOK || window.TUYGUN_ASK_AI;
    if (typeof hook === 'function') {
      try {
        const reply = await hook(prompt, { lang: 'ky' });
        if (reply) speak(reply);
        return reply;
      } catch (_) {
        const errMsg = 'Серверден жооп алууда ката кетти.';
        speak(errMsg);
        return errMsg;
      }
    }
    const fallback = 'Сурооңузду кабыл алдым, бирок ЖИ жооп каналы туташтырыла элек.';
    speak(fallback);
    return fallback;
  }

  function processTranscript(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return;
    window.dispatchEvent(new CustomEvent('tuygun:transcript', { detail: { text: clean } }));

    const lower = clean.toLowerCase();
    const hasWake = WAKE_WORDS.some((w) => lower.includes(w));

    if (hasWake && lower.split(/\s+/).length <= 2) {
      setAwake(true, true);
      return;
    }
    if (!awake && !hasWake) return;

    setAwake(true, false);
    if (handleOpenCommand(lower)) return;
    if (handleWriteCommand(clean)) return;
    if (handleClickCommand(lower)) return;
    askAI(clean);
  }

  window.startTuygunVoice = function startTuygunVoice(lang = 'ky-KG') {
    if (!SpeechRec) {
      console.warn('Бул браузер Web Speech API колдобойт.');
      notifyListeners(false);
      return;
    }
    if (listening) {
      setAwake(true, false);
      return;
    }
    recognition = new SpeechRec();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      if (last?.isFinal) processTranscript(last[0].transcript);
    };
    recognition.onerror = (event) => {
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        listening = false;
        setAwake(false, false);
      }
    };
    recognition.onend = () => {
      if (listening) {
        try { recognition.start(); } catch (_) {}
      }
    };
    listening = true;
    try {
      recognition.start();
      setAwake(true, true);
    } catch (_) {
      listening = false;
      setAwake(false, false);
    }
  };

  window.stopTuygunVoice = function stopTuygunVoice() {
    listening = false;
    setAwake(false, false);
    try { recognition?.stop(); } catch (_) {}
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio = null;
    }
  };

  channel?.addEventListener('message', (ev) => {
    if (ev.data?.type === 'awake') {
      awake = Boolean(ev.data.state);
      notifyListeners(awake);
    }
  });
})();
