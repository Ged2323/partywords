// Game rules. No DOM here, so `node test.js` can exercise everything.
const Game = (() => {
  const TURN_MS = 30000;
  const TURN_CHOICES = [30, 45, 60]; // seconds
  const MAX_TURN_MS = 1000 * Math.max(...TURN_CHOICES);
  const FINISH = 30;
  const CATEGORIES = ['Animals', 'Food', 'Places', 'Objects', 'Actions', 'Jobs'];

  const categoryAt = (pos) => CATEGORIES[pos % CATEGORIES.length];

  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // List sizes in the first release, for saves made before the word list was recorded.
  const FIRST_COUNTS = { Animals: 52, Food: 52, Places: 52, Objects: 51, Actions: 52, Jobs: 52 };

  // After a release changes the word list: drop removed words from half-used decks and
  // shuffle added ones in. known = the word list the save was made with.
  function updateDecks(decks, words, known) {
    for (const cat in decks) {
      const list = words[cat] || [];
      const old = new Set(known ? known[cat] : list.slice(0, FIRST_COUNTS[cat]));
      const kept = decks[cat].filter((w) => list.includes(w));
      const added = list.filter((w) => !old.has(w) && !kept.includes(w));
      decks[cat] = added.length ? shuffle(kept.concat(added)) : kept;
    }
  }

  // decks carries over from the previous game so words don't repeat too soon.
  function newGame(names, decks = {}) {
    return {
      v: 1,
      phase: 'pass', // pass | play | paused | review | win
      teams: names.map((n, i) => ({ name: n.trim() || `Team ${i + 1}`, pos: 0 })),
      turn: 0,
      decks,
      words: [], // this turn: { word, got }
      current: null,
      skips: 0,
      remaining: 0, // ms left while paused
      endsAt: 0, // clock time the turn ends while playing
    };
  }

  function draw(s, words) {
    const cat = categoryAt(s.teams[s.turn].pos);
    if (!s.decks[cat] || !s.decks[cat].length) {
      const seen = new Set(s.words.map((w) => w.word));
      const unseen = words[cat].filter((w) => !seen.has(w));
      s.decks[cat] = shuffle(unseen.length ? unseen : words[cat]);
    }
    return s.decks[cat].pop();
  }

  function startTurn(s, words, now, ms = TURN_MS) {
    if (s.phase !== 'pass') return;
    s.phase = 'play';
    s.words = [];
    s.skips = 1;
    s.endsAt = now + ms;
    s.current = draw(s, words);
  }

  const timeLeft = (s, now) =>
    s.phase === 'play' ? Math.max(0, s.endsAt - now) : s.remaining;

  function endTurn(s) {
    if (s.current) s.words.push({ word: s.current, got: false });
    s.current = null;
    s.remaining = 0;
    s.phase = 'review';
  }

  function tick(s, now) {
    if (s.phase === 'play' && now >= s.endsAt) endTurn(s);
  }

  // got = true for "Got it", false for "Skip".
  function answer(s, got, words, now) {
    tick(s, now);
    if (s.phase !== 'play') return;
    if (!got) {
      if (s.skips < 1) return;
      s.skips--;
    }
    s.words.push({ word: s.current, got });
    s.current = draw(s, words);
  }

  function pause(s, now) {
    tick(s, now);
    if (s.phase !== 'play') return;
    s.remaining = s.endsAt - now;
    s.phase = 'paused';
  }

  function resume(s, now) {
    if (s.phase !== 'paused') return;
    s.endsAt = now + s.remaining;
    s.phase = 'play';
  }

  function toggle(s, i) {
    if (s.phase === 'review' && s.words[i]) s.words[i].got = !s.words[i].got;
  }

  const score = (s) => s.words.filter((w) => w.got).length;

  function confirmTurn(s) {
    if (s.phase !== 'review') return;
    const team = s.teams[s.turn];
    team.pos = Math.min(FINISH, team.pos + score(s));
    s.words = [];
    if (team.pos >= FINISH) {
      s.phase = 'win';
    } else {
      s.turn = (s.turn + 1) % s.teams.length;
      s.phase = 'pass';
    }
  }

  // What the TV may know about the game. Never includes a word.
  function tvView(s, now) {
    if (!s) return { phase: 'setup', teams: [], turn: 0, left: 0, got: 0 };
    return {
      phase: s.phase,
      teams: s.teams.map(({ name, pos }) => ({ name, pos })),
      turn: s.turn,
      left: timeLeft(s, now),
      got: score(s),
    };
  }

  // The TV checks what arrives over the network before showing it.
  function validView(v) {
    return Boolean(v) && ['setup', 'pass', 'play', 'paused', 'review', 'win'].includes(v.phase)
      && Array.isArray(v.teams) && v.teams.length <= 4
      && v.teams.every((t) => t && typeof t.name === 'string' && t.name.length <= 20
        && Number.isInteger(t.pos) && t.pos >= 0 && t.pos <= FINISH)
      && (v.phase === 'setup' || Boolean(v.teams[v.turn]))
      && Number.isFinite(v.left) && v.left >= 0 && v.left <= MAX_TURN_MS
      && Number.isInteger(v.got) && v.got >= 0;
  }

  return {
    TURN_MS, TURN_CHOICES, FINISH, CATEGORIES, categoryAt, newGame, startTurn, timeLeft,
    tick, answer, pause, resume, toggle, score, confirmTurn, updateDecks,
    tvView, validView,
  };
})();

if (typeof module !== 'undefined') module.exports = Game;
