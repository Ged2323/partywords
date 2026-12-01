// Screens. Rules live in logic.js.
(() => {
  const KEY = 'partywords.save';
  const ICONS = { Animals: '🐾', Food: '🍎', Places: '📍', Objects: '🔧', Actions: '🏃', Jobs: '👷' };
  const app = document.getElementById('app');
  let words;
  let state = null; // null = setup screen
  let decks = {};
  let names = ['', ''];
  let timer = 0;
  let wakeLock = null;

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (saved && saved.v === 1) {
        decks = saved.decks || {};
        state = saved.game;
        names = saved.names || names;
      }
    } catch { /* unreadable save or storage blocked: start fresh */ }
    // Page was closed mid-turn without pausing: come back paused.
    if (state && state.phase === 'play') Game.pause(state, Date.now());
    if (state) state.decks = decks; // one shared object after JSON round trip
  }

  function save() {
    try {
      const game = state && { ...state, decks: {} };
      localStorage.setItem(KEY, JSON.stringify({ v: 1, decks, names, game }));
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

  function board() {
    const grid = el('div', { class: 'board' });
    for (let i = 0; i <= Game.FINISH; i++) {
      const cat = Game.categoryAt(i);
      const row = Math.floor(i / 6);
      const col = row % 2 ? 5 - (i % 6) : i % 6; // snake path
      const label = i === 0 ? 'Start' : i === Game.FINISH ? '🏁' : String(i);
      const here = state.teams.map((t, n) => (t.pos === i ? token(n) : null));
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

  const standings = () => el('ul', { class: 'teams' },
    ...state.teams.map((t, i) =>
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
      button('Start game', () => act(() => { state = Game.newGame(names, decks); }), 'big go'),
    ];
  }

  function passScreen() {
    const team = state.teams[state.turn];
    return [
      el('h2', {}, 'Pass the phone to'),
      el('h1', {}, token(state.turn), ` ${team.name}`),
      catPill(Game.categoryAt(team.pos)),
      el('p', {}, 'Only the describer looks at the screen. 30 seconds.'),
      button('Start turn', () => act(() => Game.startTurn(state, words, Date.now())), 'big go'),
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
      button('Resume', () => act(() => Game.resume(state, Date.now())), 'big go'),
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
  }

  function onTick() {
    Game.tick(state, Date.now());
    if (state.phase === 'play') return showTime();
    if (navigator.vibrate) navigator.vibrate(500);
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
    clearInterval(timer);
    const screen = state ? state.phase : 'setup';
    const screens = {
      setup: setupScreen, pass: passScreen, play: playScreen,
      paused: pausedScreen, review: reviewScreen, win: winScreen,
    };
    app.replaceChildren(...screens[screen]());
    const word = state && state.current;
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
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state && state.phase === 'play') {
      act(() => Game.pause(state, Date.now()));
    }
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

  fetch('words.json')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((json) => { words = json; load(); render(); })
    .catch(() => {
      app.replaceChildren(
        el('p', {}, 'Could not load the words. Connect to the internet once, then try again.'),
        button('Try again', () => location.reload(), 'big go'));
    });
})();
