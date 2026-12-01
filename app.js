// Screens. Rules live in logic.js.
(() => {
  const KEY = 'partywords.save';
  const ICONS = { Animals: '🐾', Food: '🍎', Places: '📍', Objects: '🔧', Actions: '🏃', Jobs: '👷' };
  const app = document.getElementById('app');
  let words;
  let state = null; // null = setup screen
  let decks = {};
  let names = ['', ''];
  let known; // word list the save was made with
  let seconds = 30; // turn length
  let sound = true;
  let readOut = true; // phone says whose turn and where they are
  let audio = null;
  let lastBeep = 0;
  let timer = 0;
  let wakeLock = null;
  const SAVE_V = 1; // changing the save format? bump this AND upgrade older saves in load()
  let newerSave = false; // saved by a newer release than this code: never overwrite it
  let reg = null; // service worker registration
  let updateReady = false;
  let updating = false;
  const TV_KEY = 'partywords.tv'; // set when this screen is the TV: its code
  const LINK_KEY = 'partywords.tvlink'; // set on the game phone: the TV's code
  let tvHost = null;
  let tvShown = '';
  let link = null;

  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  function put(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch { /* storage blocked: the link just won't survive a reload */ }
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      // Upgrade older saves here, e.g. if (saved.v === 1) { saved.game.x = 0; saved.v = 2; }
      if (saved && saved.v > SAVE_V) newerSave = true;
      else if (saved && saved.v === SAVE_V) {
        decks = saved.decks || {};
        state = saved.game;
        names = saved.names || names;
        known = saved.known;
        if (Game.TURN_CHOICES.includes(saved.seconds)) seconds = saved.seconds;
        sound = saved.sound !== false;
        readOut = saved.readOut !== false;
      }
    } catch { /* unreadable save or storage blocked: start fresh */ }
    Game.updateDecks(decks, words, known);
    // Page was closed mid-turn without pausing: come back paused.
    if (state && state.phase === 'play') Game.pause(state, Date.now());
    if (state) state.decks = decks; // one shared object after JSON round trip
  }

  function save() {
    if (newerSave) return;
    try {
      const game = state && { ...state, decks: {} };
      localStorage.setItem(KEY, JSON.stringify({ v: SAVE_V, decks, names, game, known: words, seconds, sound, readOut }));
    } catch { /* storage blocked or full: game still runs */ }
  }

  // el('button', { class: 'go', onclick }, 'Start')
  function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) node[k] = v;
      else if (k === 'class') node.className = v;
      else node[k] = v;
    }
    node.append(...kids.filter((c) => c != null));
    return node;
  }

  const button = (label, onclick, cls = '') =>
    el('button', { type: 'button', class: cls, onclick }, label);

  function act(fn) {
    fn();
    save();
    render();
  }

  const token = (i) => el('span', { class: 'token' }, String(i + 1));

  const catPill = (cat) => el('p', { class: `cat ${cat}` }, `${ICONS[cat]} ${cat}`);

  function board(teams = state.teams) {
    const grid = el('div', { class: 'board' });
    for (let i = 0; i <= Game.FINISH; i++) {
      const cat = Game.categoryAt(i);
      const row = Math.floor(i / 6);
      const col = row % 2 ? 5 - (i % 6) : i % 6; // snake path
      const label = i === 0 ? 'Start' : i === Game.FINISH ? '🏁' : String(i);
      const here = teams.map((t, n) => (t.pos === i ? token(n) : null));
      const space = el('div', { class: `space ${cat}`, title: cat },
        el('span', {}, `${ICONS[cat]} ${label}`),
        el('span', { class: 'tokens' }, ...here));
      space.style.gridRow = row + 1;
      space.style.gridColumn = col + 1;
      grid.append(space);
    }
    return grid;
  }

  const legend = () => el('div', { class: 'legend' },
    ...Game.CATEGORIES.map((c) => el('span', { class: `cat ${c}` }, `${ICONS[c]} ${c}`)));

  const standings = (teams = state.teams) => el('ul', { class: 'teams' },
    ...teams.map((t, i) =>
      el('li', {}, token(i), ` ${t.name}: space ${t.pos} of ${Game.FINISH}`)));

  // Two taps instead of a browser dialog.
  function endButton() {
    let armedAt = 0;
    const b = button('End game', () => {
      if (armedAt) {
        // A double tap is not a confirmation.
        if (Date.now() - armedAt > 500) act(() => { state = null; });
        return;
      }
      armedAt = Date.now();
      b.textContent = 'Tap again to end this game';
      setTimeout(() => { armedAt = 0; b.textContent = 'End game'; }, 3000);
    }, 'quiet');
    return b;
  }

  // ---- Beeps: made on the phone, so they work offline ----

  // Browsers only allow sound after a tap, so every button that starts the clock calls this.
  function unlockAudio() {
    try {
      // iPhone: play like a video does, even in silent mode (iOS 17 and later).
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!audio && Context) audio = new Context();
      if (audio && audio.state !== 'running') audio.resume();
    } catch { /* no sound on this device: the game still runs */ }
  }

  function beep(freq, length, always = false) {
    if ((!sound && !always) || !audio) return;
    const tone = audio.createOscillator();
    tone.type = 'square';
    tone.frequency.value = freq;
    tone.connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + length);
  }

  // The phone's own voice: works offline. Never used for the secret word.
  function say(text, always = false) {
    try {
      if ((!readOut && !always) || !window.speechSynthesis) return;
      // Safari can drop speech that starts right after a cancel, so only cancel when needed.
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    } catch { /* no voice on this device: the game still runs */ }
  }

  function announce(screen) {
    const team = state.teams[state.turn];
    if (screen === 'win') return say(`${team.name} wins!`);
    const where = team.pos === 0 ? 'Start' : `Space ${team.pos}`;
    say(`${team.name}. ${where}. ${Game.categoryAt(team.pos)}.`);
  }

  // Turn length and sound, on both screens that come before a turn.
  const options = () => [
    el('p', {}, 'Turn length'),
    el('div', { class: 'row' }, ...Game.TURN_CHOICES.map((n) => {
      const b = button(`${n} sec`, () => act(() => { seconds = n; }), n === seconds ? 'go' : 'quiet');
      b.ariaPressed = String(n === seconds);
      return b;
    })),
    button(sound ? '🔔 Beeps on (tap to turn off)' : '🔕 Beeps off (tap to turn on)', () => {
      unlockAudio();
      act(() => { sound = !sound; });
      beep(880, 0.15); // lets players check the volume
    }, 'quiet'),
    button(readOut ? '🗣️ Read out on (tap to turn off)' : '🤐 Read out off (tap to turn on)', () => {
      act(() => { readOut = !readOut; });
      say('Read out on');
    }, 'quiet'),
    button('🔊 Test sound', () => {
      unlockAudio();
      beep(880, 0.3, true);
      say('Sound check', true);
      setTimeout(() => {
        const node = document.getElementById('soundinfo');
        if (node) {
          node.textContent = `Beep: ${audio ? audio.state : 'not supported'}. Voice: ${
            window.speechSynthesis ? 'supported' : 'not supported'}. Heard nothing? Turn silent mode off and volume up.`;
        }
      }, 600);
    }, 'quiet'),
    el('p', { id: 'soundinfo' }),
  ];

  // ---- Game phone: sending to a TV ----

  const linkText = () => (link.live()
    ? `TV ${link.code}: connected ✓`
    : `TV ${link.code}: connecting… Check the number, and that both are online.`);

  function showLink() {
    const node = document.getElementById('tvstatus');
    if (node && link) node.textContent = linkText();
  }

  function startLink(code) {
    if (link) link.stop();
    put(LINK_KEY, code);
    link = Link.join(code, () => Game.tvView(newerSave ? null : state, Date.now()), showLink);
  }

  function stopLink() {
    if (link) link.stop();
    link = null;
    put(LINK_KEY, null);
  }

  function tvPanel() {
    const box = el('div', { class: 'tvpanel' });
    function draw(typing) {
      if (link) {
        box.replaceChildren(
          el('p', { id: 'tvstatus' }, linkText()),
          button('Disconnect TV', () => { stopLink(); draw(); }, 'quiet'));
      } else if (typing) {
        const input = el('input', {
          inputMode: 'numeric', maxLength: 4, autocomplete: 'off',
          placeholder: '4 numbers from the TV', ariaLabel: '4 numbers from the TV',
        });
        const form = el('form', {
          onsubmit: (e) => {
            e.preventDefault();
            const code = input.value.trim();
            if (!/^\d{4}$/.test(code)) { input.value = ''; input.placeholder = 'Type all 4 numbers'; return; }
            startLink(code);
            draw();
          },
        }, input, el('button', { type: 'submit' }, 'Connect'));
        box.replaceChildren(form);
        input.focus();
      } else {
        box.replaceChildren(button('📺 Connect a TV', () => draw(true), 'quiet'));
      }
    }
    draw();
    return box;
  }

  // ---- TV screen ----

  function startTv(code) {
    stopLink();
    put(TV_KEY, code);
    tvHost = Link.host(code, (next) => put(TV_KEY, next));
    clearInterval(timer);
    document.body.classList.add('tv');
    app.style.pointerEvents = '';
    setInterval(drawTv, 250);
    drawTv();
  }

  function exitTv() {
    put(TV_KEY, null);
    location.reload();
  }

  function tvInfo(view, secs) {
    if (view.phase === 'setup') {
      return [el('h1', {}, 'PartyWords'), el('p', {}, 'Set up the teams on the phone.')];
    }
    const team = view.teams[view.turn];
    const name = el('h1', {}, token(view.turn), ` ${team.name}`);
    const cat = catPill(Game.categoryAt(team.pos));
    const screens = {
      pass: () => [el('h2', {}, 'Next up'), name, cat],
      play: () => [el('div', { class: secs <= 5 ? 'timer low' : 'timer' }, String(secs)),
        name, cat, el('h2', {}, `${view.got} got so far`)],
      paused: () => [el('h1', {}, 'Paused'), el('p', {}, `${secs} seconds left`), name],
      review: () => [el('h1', {}, 'Time’s up!'), name, el('h2', {}, `${view.got} got`)],
      win: () => [el('h1', {}, '🏆'), el('h1', {}, `${team.name} wins!`)],
    };
    return [...screens[view.phase](), standings(view.teams), legend()];
  }

  function drawTv() {
    holdScreen(!document.hidden); // a TV screen should not go to sleep
    if (updating) return;
    const { code, ready, live, view, at } = tvHost.info();
    // Nobody reads secrets here, so a new release installs itself between turns.
    if (updateReady && (!view || view.phase !== 'play')) return applyUpdate();
    let left = view ? view.left : 0;
    if (view && view.phase === 'play') left = Math.max(0, left - (Date.now() - at));
    const secs = Math.ceil(left / 1000);
    const shown = JSON.stringify([code, ready, live, view && { ...view, left: 0 }, secs]);
    if (shown === tvShown) return;
    tvShown = shown;
    const exit = button('Stop using as TV', exitTv, 'quiet small');
    if (!view) {
      app.replaceChildren(
        el('h1', {}, 'PartyWords TV'),
        el('p', {}, 'On the game phone, tap “Connect a TV” and type:'),
        el('div', { class: 'code' }, code),
        el('p', {}, ready ? 'Waiting for the phone…' : 'Getting ready… this screen needs internet.'),
        exit);
      return;
    }
    const info = el('div', { class: 'tvinfo' },
      ...tvInfo(view, secs),
      live ? null : el('p', { class: 'cat Actions' }, 'Phone not connected. Wake it and open PartyWords.'),
      el('p', {}, `TV code ${code}`),
      exit);
    app.replaceChildren(view.teams.length
      ? el('div', { class: 'tvgrid' }, board(view.teams), info)
      : info);
  }

  // ---- Game screens ----

  function setupScreen() {
    const inputs = names.map((name, i) => el('input', {
      value: name,
      placeholder: `Team ${i + 1} name`,
      maxLength: 20,
      ariaLabel: `Team ${i + 1} name`,
      oninput: (e) => { names[i] = e.target.value; save(); },
    }));
    return [
      el('h1', {}, 'PartyWords'),
      el('p', {}, 'Describe the word. Your team guesses. Don’t say the word, part of it, spell it, or use rhymes.'),
      ...inputs,
      el('div', { class: 'row' },
        names.length < 4 ? button('+ Add team', () => act(() => names.push('')), 'quiet') : null,
        names.length > 2 ? button('− Remove team', () => act(() => names.pop()), 'quiet') : null),
      ...options(),
      button('Start game', () => act(() => { state = Game.newGame(names, decks); }), 'big go'),
      tvPanel(),
      el('p', {}, 'On the laptop or tablet plugged into the TV:'),
      button('This screen is the TV', () => startTv(Link.newCode()), 'quiet'),
    ];
  }

  function passScreen() {
    const team = state.teams[state.turn];
    return [
      el('h2', {}, 'Pass the phone to'),
      el('h1', {}, token(state.turn), ` ${team.name}`),
      catPill(Game.categoryAt(team.pos)),
      el('p', {}, `Only the describer looks at the screen. ${seconds} seconds.`),
      button('Start turn', () => {
        unlockAudio();
        act(() => Game.startTurn(state, words, Date.now(), seconds * 1000));
      }, 'big go'),
      ...options(),
      tvPanel(),
      board(),
      legend(),
      standings(),
      endButton(),
    ];
  }

  function playScreen() {
    const skip = button(state.skips ? 'Skip (1 left)' : 'No skips left',
      () => act(() => Game.answer(state, false, words, Date.now())), 'big');
    skip.disabled = !state.skips;
    return [
      el('div', { class: 'timer', id: 'timer' }),
      catPill(Game.categoryAt(state.teams[state.turn].pos)),
      el('div', { class: 'word' }, state.current),
      button('✓ Got it', () => act(() => Game.answer(state, true, words, Date.now())), 'big go'),
      skip,
      button('Pause', () => act(() => Game.pause(state, Date.now())), 'quiet'),
    ];
  }

  function pausedScreen() {
    return [
      el('h1', {}, 'Paused'),
      el('p', {}, `${Math.ceil(state.remaining / 1000)} seconds left. Word is hidden.`),
      button('Resume', () => {
        unlockAudio();
        act(() => Game.resume(state, Date.now()));
      }, 'big go'),
      endButton(),
    ];
  }

  function reviewScreen() {
    const points = Game.score(state);
    const next = button(`Move ${points} space${points === 1 ? '' : 's'}`,
      () => act(() => Game.confirmTurn(state)), 'big go');
    return [
      el('h1', {}, 'Time’s up!'),
      el('p', {}, `${state.teams[state.turn].name}: tap a word to fix a mistake.`),
      ...state.words.map((w, i) => button(`${w.got ? '✓' : '✗'} ${w.word}`,
        () => act(() => Game.toggle(state, i)), w.got ? 'got' : 'missed')),
      next,
    ];
  }

  function winScreen() {
    return [
      el('h1', {}, '🏆'),
      el('h1', {}, `${state.teams[state.turn].name} wins!`),
      board(),
      standings(),
      button('New game', () => act(() => { state = null; }), 'big go'),
    ];
  }

  function newerScreen() {
    return [
      el('h1', {}, 'Update needed'),
      el('p', {}, 'This game was saved by a newer version of PartyWords.'),
      button('Update now', applyUpdate, 'big go'),
    ];
  }

  // Switch to the downloaded release. Only offered between turns (see render).
  function applyUpdate() {
    updating = true;
    save();
    app.replaceChildren(el('h1', {}, 'Updating…')); // nothing left to tap
    const waiting = reg && reg.waiting;
    if (waiting) waiting.postMessage('skipWaiting'); // controllerchange then reloads
    // Already switched by another tab, or the switch failed: reload (worst case, same version).
    setTimeout(() => location.reload(), waiting ? 3000 : 0);
  }

  function offerUpdate() {
    updateReady = true;
    // Show it now only on screens with no typing in progress; others pick it up on next render.
    if (!updating && state && !newerSave && (state.phase === 'pass' || state.phase === 'win')) {
      render();
      blockTaps(500); // the banner pushes buttons down: don't let a tap land on the wrong one
    }
  }

  // Keep the screen on during a turn, where the browser allows it.
  async function holdScreen(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.onrelease = () => { wakeLock = null; };
      } else if (!on && wakeLock) {
        await wakeLock.release();
      }
    } catch { /* not allowed (e.g. low battery): ignore */ }
  }

  function showTime() {
    const secs = Math.ceil(Game.timeLeft(state, Date.now()) / 1000);
    const node = document.getElementById('timer');
    node.textContent = secs;
    node.classList.toggle('low', secs <= 5);
    if (secs > 0 && secs <= 5 && secs !== lastBeep) beep(880, 0.12);
    lastBeep = secs;
  }

  function onTick() {
    Game.tick(state, Date.now());
    if (state.phase === 'play') return showTime();
    save();
    render();
  }

  // Ignore taps briefly after the screen or word changes, so a double tap or a
  // late tap can't hit whatever appears in the same spot.
  let unblock = 0;
  function blockTaps(ms) {
    clearTimeout(unblock);
    app.style.pointerEvents = 'none';
    unblock = setTimeout(() => { app.style.pointerEvents = ''; }, ms);
  }

  let lastScreen = '';
  let lastWord = null;
  function render() {
    if (tvHost) return; // the TV screen draws itself
    clearInterval(timer);
    const screen = newerSave ? 'newer' : state ? state.phase : 'setup';
    const screens = {
      setup: setupScreen, pass: passScreen, play: playScreen,
      paused: pausedScreen, review: reviewScreen, win: winScreen, newer: newerScreen,
    };
    const kids = screens[screen]();
    // Between turns only: never during a running or paused turn.
    if (updateReady && ['setup', 'pass', 'win'].includes(screen)) {
      kids.unshift(button('New version ready: tap to update. Your game is kept.', applyUpdate, 'update'));
    }
    app.replaceChildren(...kids);
    const word = state && state.current;
    // Time ran out, however we got here.
    if (lastScreen === 'play' && screen === 'review') {
      beep(330, 0.8);
      if (navigator.vibrate) navigator.vibrate(500);
    }
    // Only after a tap (browsers need one before speaking), never on first load.
    if (lastScreen && screen !== lastScreen && (screen === 'pass' || screen === 'win')) announce(screen);
    if (screen !== lastScreen) {
      window.scrollTo(0, 0);
      blockTaps(screen === 'review' ? 1000 : 500);
    } else if (word !== lastWord) {
      blockTaps(300);
    }
    lastScreen = screen;
    lastWord = word;
    holdScreen(screen === 'play');
    if (screen === 'play') {
      showTime();
      timer = setInterval(onTick, 200);
    }
    if (link) link.send();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state && state.phase === 'play') {
      act(() => Game.pause(state, Date.now()));
    }
    if (!document.hidden && link) link.wake();
  });

  if ('serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    sw.register('sw.js').then((r) => {
      reg = r;
      const check = () => { if (r.waiting && sw.controller) offerUpdate(); };
      check();
      r.addEventListener('updatefound', () => r.installing.addEventListener('statechange', check));
      // Home-screen apps resume without reloading, so look for a new release ourselves.
      const look = () => r.update().catch(() => { /* offline: try later */ });
      setInterval(look, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
    }).catch(() => { /* no offline support: game still runs */ });
    sw.addEventListener('controllerchange', () => {
      if (updating) location.reload();
      else offerUpdate(); // another tab switched version; this one reloads between turns
    });
  }

  fetch('words.json')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((json) => {
      words = json;
      load();
      try {
        if (get(TV_KEY)) return startTv(get(TV_KEY));
        if (get(LINK_KEY)) startLink(get(LINK_KEY));
      } catch { stopLink(); put(TV_KEY, null); } // never let the TV link stop the game
      render();
    })
    .catch(() => {
      app.replaceChildren(
        el('p', {}, 'Could not load the words. Connect to the internet once, then try again.'),
        button('Try again', () => location.reload(), 'big go'));
    });
})();
