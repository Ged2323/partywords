// Run: node test.js
const assert = require('assert');
const Game = require('./logic.js');
const words = require('./words.json');

for (const cat of Game.CATEGORIES) {
  assert(words[cat].length >= 100, `${cat} needs 100 words`);
  assert.strictEqual(new Set(words[cat]).size, words[cat].length, `${cat} has duplicates`);
}

const s = Game.newGame(['  Reds ', '']);
assert.deepStrictEqual(s.teams.map((t) => t.name), ['Reds', 'Team 2']);

Game.startTurn(s, words, 0);
assert(words.Animals.includes(s.current));
Game.answer(s, true, words, 1000);
Game.answer(s, false, words, 2000);
const afterSkip = s.current;
Game.answer(s, false, words, 3000); // second skip refused
assert.strictEqual(s.current, afterSkip);
assert.strictEqual(s.words.length, 2);

Game.pause(s, 10000);
assert.strictEqual(s.remaining, 20000);
Game.tick(s, 999999); // paused turns never expire
Game.answer(s, true, words, 999999);
assert.strictEqual(s.phase, 'paused');
Game.resume(s, 100000);
assert.strictEqual(Game.timeLeft(s, 105000), 15000);

Game.answer(s, true, words, 120000); // exactly at the buzzer: too late
assert.strictEqual(s.phase, 'review');
assert.strictEqual(Game.score(s), 1);
assert.strictEqual(s.words.length, 3);
Game.toggle(s, 2);
assert.strictEqual(Game.score(s), 2);
Game.confirmTurn(s);
Game.confirmTurn(s); // double tap does nothing
assert.strictEqual(s.teams[0].pos, 2);
assert.strictEqual(s.turn, 1);
assert.strictEqual(s.phase, 'pass');

// Finishing clamps to 30 and ends the game with the right winner.
s.teams[1].pos = 29;
Game.startTurn(s, words, 0);
Game.answer(s, true, words, 1);
Game.answer(s, true, words, 2);
Game.tick(s, Game.TURN_MS);
Game.confirmTurn(s);
assert.strictEqual(s.phase, 'win');
assert.strictEqual(s.turn, 1);
assert.strictEqual(s.teams[1].pos, Game.FINISH);

// A very long turn runs through the whole category and reshuffles safely.
const long = Game.newGame(['a', 'b']);
Game.startTurn(long, words, 0);
for (let i = 0; i < words.Animals.length - 1; i++) Game.answer(long, true, words, 1);
const all = [...long.words.map((w) => w.word), long.current];
assert.strictEqual(new Set(all).size, words.Animals.length);
Game.answer(long, true, words, 1);
assert(long.current, 'still has a word after the deck runs out');

// A release that adds words shuffles them into half-used decks without reviving used ones.
const first = words.Animals.slice(0, 52);
for (const known of [undefined, { Animals: first }]) {
  const decks = { Animals: first.slice(0, 3) };
  Game.updateDecks(decks, words, known);
  assert.deepStrictEqual(decks.Animals.slice().sort(),
    [...first.slice(0, 3), ...words.Animals.slice(52)].sort());
  const again = decks.Animals.slice();
  Game.updateDecks(decks, words, words); // same list: nothing changes
  assert.deepStrictEqual(decks.Animals, again);
}

// Release check: sw.js VERSION must be the fingerprint of the files it caches.
const fs = require('fs');
const crypto = require('crypto');
const sw = fs.readFileSync(`${__dirname}/sw.js`, 'utf8');
const files = JSON.parse(sw.match(/const FILES = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
const version = crypto.createHash('sha256')
  .update(Buffer.concat(files.map((f) => fs.readFileSync(`${__dirname}/${f}`))))
  .digest('hex').slice(0, 8);
assert(sw.includes(`const VERSION = '${version}';`),
  `Files changed: set  const VERSION = '${version}';  in sw.js`);

console.log('All tests passed');
