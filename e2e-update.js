// Browser test: a release pushed mid-game reaches the phone between turns and keeps the game.
// Run: NODE_PATH=<dir containing playwright> node e2e-update.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

// Two releases built from this folder: A as-is, B with a visible change and one word removed.
const FILES = ['index.html', 'logic.js', 'link.js', 'peerjs.min.js', 'app.js', 'words.json', 'manifest.json',
  'icon-180.png', 'icon-512.png'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));
function release(name, edit) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  for (const f of [...FILES, 'sw.js']) fs.copyFileSync(path.join(__dirname, f), path.join(dir, f));
  edit(dir);
  const hash = crypto.createHash('sha256')
    .update(Buffer.concat(FILES.map((f) => fs.readFileSync(path.join(dir, f))))).digest('hex').slice(0, 8);
  const sw = path.join(dir, 'sw.js');
  fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(/const VERSION = '\w+'/, `const VERSION = '${hash}'`));
  return dir;
}
const edit = (dir, f, fn) => fs.writeFileSync(path.join(dir, f), fn(fs.readFileSync(path.join(dir, f), 'utf8')));
const A = release('A', () => {});
let removed;
const B = release('B', (d) => {
  edit(d, 'index.html', (s) => s.replace('<title>PartyWords</title>', '<title>PartyWords B</title>'));
  edit(d, 'words.json', (s) => { const w = JSON.parse(s); removed = w.Animals.shift(); return JSON.stringify(w); });
});
// Broken deploy: sw.js of a newer release, but the CDN still serves B's files.
const C = release('C', (d) => edit(d, 'index.html', (s) => s.replace('PartyWords B', 'PartyWords C')));
for (const f of FILES) fs.copyFileSync(path.join(B, f), path.join(C, f));

// Pretend GitHub Pages: switchable folder, same 10 minute cache header.
let root = A;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let f = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (f.endsWith('/')) f += 'index.html';
  fs.readFile(path.join(root, f), (err, body) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)], 'Cache-Control': 'max-age=600' });
    res.end(body);
  });
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.clock.install();
  const lookForRelease = (p) => p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).catch(() => {}));
  const waiting = (p) => p.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r.waiting));
  const updateButton = (p) => p.locator('button.update');
  const save = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('partywords.save')));

  // First visit installs A; second load runs under its service worker.
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  assert(await page.evaluate(() => !!navigator.serviceWorker.controller));

  // Start a game and a turn.
  await page.getByPlaceholder('Team 1 name').fill('Reds');
  await page.getByPlaceholder('Team 2 name').fill('Blues');
  await page.getByText('Start game').click();
  await page.getByText('Start turn').click();
  await page.getByText('✓ Got it').click();
  const word = await page.locator('.word').textContent();

  // Second tab opened mid-turn (comes up paused). It must never be reloaded under the player.
  const tab2 = await ctx.newPage();
  await tab2.goto(url);
  await tab2.getByText('Paused').waitFor();
  await tab2.evaluate(() => { window.notReloaded = true; });
  await page.bringToFront();

  // Release B is pushed and downloads in the background during the turn.
  root = B;
  await lookForRelease(page);
  await waiting(page);
  await page.waitForTimeout(500); // let the page react to the download
  assert.strictEqual(await page.title(), 'PartyWords');
  assert.strictEqual(await page.locator('.word').textContent(), word, 'word unchanged mid-turn');
  assert.strictEqual(await updateButton(page).count(), 0, 'no update offer during a turn');
  await page.getByText('Pause').click();
  assert.strictEqual(await updateButton(page).count(), 0, 'no update offer while paused');
  await page.getByText('Resume').click();

  // Turn ends: review shows no offer; the next "pass the phone" screen does.
  await page.clock.fastForward(31000);
  await page.getByText('Time’s up!').waitFor();
  assert.strictEqual(await updateButton(page).count(), 0, 'no update offer on review');
  await page.getByText('Move 1 space').click();
  await updateButton(page).waitFor();
  const before = await save(page);
  assert.strictEqual(before.game.teams[0].pos, 1);

  // Tap update: reloads into B with the same game.
  await Promise.all([page.waitForEvent('load'), updateButton(page).click()]);
  await page.getByText('Pass the phone to').waitFor();
  assert.strictEqual(await page.title(), 'PartyWords B');
  assert.match(await page.locator('h1').nth(0).textContent(), /Blues/);
  const after = await save(page);
  assert.deepStrictEqual(after.game.teams, before.game.teams, 'positions kept');
  assert.deepStrictEqual(await page.evaluate(() => caches.keys().then((k) => k.filter((n) => n.startsWith('partywords-')))).then((k) => k.length), 1);

  // The other tab kept its paused turn (not reloaded) and was not offered the update mid-turn.
  assert(await tab2.evaluate(() => window.notReloaded));
  assert(await tab2.getByText('Paused').isVisible());
  assert.strictEqual(await updateButton(tab2).count(), 0);
  await tab2.close();

  // Broken deploy (files don't match sw.js): install refused, B keeps running, no offer.
  root = C;
  await lookForRelease(page);
  await page.waitForTimeout(1000);
  assert(!(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.waiting || r.installing))));
  await page.reload();
  assert.strictEqual(await page.title(), 'PartyWords B');
  assert.strictEqual(await updateButton(page).count(), 0);

  // Offline: B and the game still load.
  root = B;
  await ctx.setOffline(true);
  await page.reload();
  await page.getByText('Pass the phone to').waitFor();
  assert.strictEqual(await page.title(), 'PartyWords B');
  await ctx.setOffline(false);

  // Words removed in a release are dropped from the saved deck (Blues' turn is Animals).
  await page.getByText('Start turn').click();
  const deck = (await save(page)).decks.Animals;
  assert(deck.length && !deck.includes(removed), 'removed word dropped from deck');
  assert.notStrictEqual(await page.locator('.word').textContent(), removed);
  await page.getByText('Pause').click(); // leaving a running turn saves it, which would mask the next check

  // A save from a newer release is shown as "Update needed" and never overwritten.
  const future = JSON.stringify({ v: 99, game: { phase: 'someday' } });
  await page.evaluate((s) => localStorage.setItem('partywords.save', s), future);
  await page.reload();
  await page.getByText('Update needed').waitFor();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('partywords.save')), future);

  console.log('Update test passed');
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
