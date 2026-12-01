// Connection between the game phone and a TV screen (PeerJS, see peerjs.min.js).
// The phone sends Game.tvView() snapshots, which never contain a word; the TV answers 'ok'.
// Both sides simply start over when anything goes quiet.
const Link = (() => {
  const STALE = 8000; // ms of silence before the link counts as lost
  const id = (code) => `partywords-tv-${code}`;
  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));

  // TV side: wait for the phone under a 4 digit code.
  function host(code, onCode) {
    let peer = null;
    let conn = null;
    let view = null;
    let at = 0; // when the last view arrived
    let started = 0;
    let taken = 0;
    let opened = false;

    function open() {
      if (peer) peer.destroy();
      conn = null;
      started = Date.now();
      const p = new Peer(id(code));
      peer = p;
      p.on('open', () => { taken = 0; opened = true; });
      p.on('connection', (c) => {
        // A second phone with the same code waits while the first is still talking.
        if (conn && conn.open && Date.now() - at < STALE) { c.on('open', () => c.close()); return; }
        const old = conn;
        conn = c; // the old link went quiet: this is the phone reconnecting
        if (old) old.close();
        c.on('data', (data) => {
          if (c !== conn || !Game.validView(data)) return;
          view = data;
          at = Date.now();
          c.send('ok');
        });
      });
      p.on('error', (e) => {
        // After a reload the server may hold our old code for a minute. If we never got
        // it and it stays taken, someone else has it: pick another.
        if (p === peer && !opened && e.type === 'unavailable-id' && ++taken >= 40) {
          taken = 0;
          code = newCode();
          onCode(code);
        }
      });
    }

    open();
    setInterval(() => {
      if (peer.destroyed || (!peer.open && !peer.disconnected && Date.now() - started > 15000)) open();
      else if (peer.disconnected) { started = Date.now(); peer.reconnect(); } // keeps the phone link
    }, 3000);

    return {
      info: () => ({ code, ready: peer.open, live: Date.now() - at < STALE, view, at }),
    };
  }

  // Phone side: connect to the TV with this code and keep it up to date.
  function join(code, getView, onStatus) {
    let peer = null;
    let conn = null;
    let heard = 0;
    let started = 0;
    const live = () => Date.now() - heard < STALE;
    const send = () => { if (conn && conn.open) conn.send(getView()); };

    function connect() {
      if (peer) peer.destroy();
      conn = null;
      started = Date.now();
      // Choosing our own id lets destroy() really stop a half-started connection.
      const p = new Peer(`partywords-phone-${Math.random().toString(36).slice(2)}`);
      peer = p;
      p.on('open', () => {
        if (p !== peer || conn) return;
        const c = p.connect(id(code), { serialization: 'json' });
        c.on('open', () => { if (p === peer) { conn = c; send(); } });
        c.on('data', () => { if (p === peer) { heard = Date.now(); onStatus(); } });
      });
      p.on('error', () => { /* the timer below retries */ });
    }

    // Retry quickly while the TV has not answered yet or the phone just woke up.
    const check = () => {
      if (!live() && Date.now() - started > STALE) connect();
      else send();
      onStatus();
    };
    const timer = setInterval(check, 2000);
    connect();

    return {
      code,
      live,
      send,
      wake: check,
      stop() { clearInterval(timer); if (peer) peer.destroy(); peer = null; conn = null; },
    };
  }

  return { host, join, newCode };
})();
