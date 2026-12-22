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

  document.addEventListener('focusin', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      lastFocusedInput = e.target;
    }
  });

  function speak(text, lang = 'ky-KG') {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 1.0;
    window.speechSynthesis.speak(u);
  }

  function setAwake(state, announce = false) {
    awake = state;
    sessionStorage.setItem('tuygun_awake', state ? '1' : '0');
    channel?.postMessage({ type: 'awake', state });
    if (announce && state) speak('Угуп жатам, буйрук бериңиз.');
  }

  function findTargetInput(spoken) {
    if (spoken.includes('тема') || spoken.includes('аталыш')) {
      return document.querySelector('input[placeholder*="тема" i], #topicInput, input[type="text"]');
    }
    if (spoken.includes('текст') || spoken.includes('маалымат')) {
      return document.querySelector('textarea');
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
    const hit = ROUTES.find(r => r.keys.some(k => text.includes(k)));
    if (!hit) return false;
    speak(`${hit.label} ачылып жатат.`);
    sessionStorage.setItem('tuygun_awake', '1');
    window.location.href = hit.url;
    return true;
  }

  function handleClickCommand(text) {
    if (!/(бас|түз|кош|оку|башта|токтот)/i.test(text)) return false;
    const buttons = [...document.querySelectorAll('button, a.btn')];
    const target = buttons.find(btn => {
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
    // Өзүңүздүн backend/Gemini endpoint'иңизге туташтырыңыз
    const hook = window.TUYGUN_ASK_AI;
    if (typeof hook === 'function') {
      const reply = await hook(prompt);
      if (reply) speak(reply);
      return;
    }
    speak('Сурооңузду кабыл алдым, бирок ЖИ жооп каналы туташтырыла элек.');
  }

  function processTranscript(raw) {
    const clean = raw.trim();
    const lower = clean.toLowerCase();
    const hasWake = WAKE_WORDS.some(w => lower.includes(w));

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
      return;
    }
    if (listening) return;
    recognition = new SpeechRec();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      if (last?.isFinal) processTranscript(last[0].transcript);
    };
    recognition.onend = () => {
      if (listening) {
        try { recognition.start(); } catch (_) {}
      }
    };
    listening = true;
    recognition.start();
    setAwake(true, true);
  };

  window.stopTuygunVoice = function stopTuygunVoice() {
    listening = false;
    setAwake(false, false);
    recognition?.stop();
  };
})();
