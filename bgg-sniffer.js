// Backgammon Galaxy - MAIN world koprü
// 1) WebSocket trafigini dinler, mac state'ini cikarir
// 2) State'i gizli div#__bgg_state icine JSON olarak yazar (content.js okur)
// 3) 'bgg-cmd' CustomEvent ile hamle gonderme komutu kabul eder
(() => {
  if (window.__bggSniffer) return;
  window.__bggSniffer = true;
  window.__bggFrames = [];
  window.__bggSockets = [];
  const MAX = 4000;
  const dec = new TextDecoder('utf-8');

  // ---------- state takibi ----------
  const S = {
    matchId: null,
    myUserId: null,
    myColor: null,          // 'white' | 'black'
    match: null,            // son match objesi (current_game dahil)
    dice: null,             // {user_id, game_index, rolled_dice}
    lastCommit: null,
    updatedAt: 0
  };

  function toText(d) {
    try {
      if (typeof d === 'string') return d;
      if (d instanceof ArrayBuffer) return dec.decode(d);
      if (ArrayBuffer.isView(d)) return dec.decode(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
    } catch (e) {}
    return String(d);
  }

  // JWT'den kendi user_id'mizi cikar (host olmayabiliriz - guest/siyah da olabiliriz)
  function myIdFromJwt() {
    for (const s of window.__bggSockets || []) {
      const m = /[?&]jwt=([^&\s]+)/.exec(s.url || '');
      if (!m) continue;
      try {
        const payload = JSON.parse(atob(m[1].split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        // bg_id = backgammon kullanici id'si (en guvenilir alan)
        if (typeof payload.bg_id === 'string' && payload.bg_id) return payload.bg_id;
        const vals = [];
        (function walk(o) {
          if (!o || typeof o !== 'object') return;
          for (const k in o) {
            const v = o[k];
            if (typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v)) vals.push(v);
            else if (v && typeof v === 'object') walk(v);
          }
        })(payload);
        if (vals.length) return vals[0];
      } catch (e) {}
    }
    return null;
  }

  function deriveState() {
    const m = S.match;
    if (!m || !m.current_game || !m.current_game.board || !m.current_game.board.points) return null;
    const g = m.current_game;

    // kendi kimligimiz: JWT > host (guest oynuyorsak host rakiptir!)
    if (!S.myUserId) {
      S.myUserId = myIdFromJwt() || (m.host && m.host.user_id) || null;
    }
    // renk her publish'de taze cozulur (mac degisince eski renk kalmasin)
    {
      const me = (m.current_game.players || []).find(p => p && p.user_id === S.myUserId)
        || (m.host && m.host.user_id === S.myUserId ? m.host : null)
        || (m.guest && m.guest.user_id === S.myUserId ? m.guest : null);
      S.myColor = (me && me.color) || S.myColor;
    }
    const pts = g.board.points; // 26: [blackOff][p1..p24][whiteOff] - bar dizide YOK
    if (!Array.isArray(pts) || pts.length !== 26) return null;

    // Uclar bar degil borne-off sayaci (isaretli). Bar = residual:
    // 15 tas - noktalardaki - outer'a gecen
    const blackOff = Math.max(0, -(pts[0] | 0));
    const whiteOff = Math.max(0, pts[25] | 0);
    const points = [];
    let wPts = 0, bPts = 0;
    for (let i = 1; i <= 24; i++) {
      const v = pts[i] | 0;
      points.push(v);
      if (v > 0) wPts += v; else bPts += -v;
    }
    const whiteBar = Math.max(0, 15 - wPts - whiteOff);
    const blackBar = Math.max(0, 15 - bPts - blackOff);

    const turn = g.turn_player || {};
    // zar: son dice_rolled, hala bu tur icin gecerliyse
    let dice = null;
    if (S.dice && S.dice.user_id === turn.user_id && S.dice.game_index === g.index) {
      dice = S.dice.rolled_dice;
    } else if (Array.isArray(g.turn_dice) && g.turn_dice.length === 2) {
      dice = g.turn_dice;
    }

    const cube = g.doubling_cube || {};
    return {
      matchId: S.matchId,
      state: m.state,
      over: !!(m.over || g.over),
      myUserId: S.myUserId,
      myColor: S.myColor,
      turnColor: turn.color || null,
      turnUserId: turn.user_id || null,
      // normal mac: turn_user_id==ben | bulmaca/pratik: benim rengim sira
      isMyTurn: !!((turn.user_id && turn.user_id === S.myUserId) ||
                   (S.myColor && turn.color === S.myColor)),
      gameIndex: g.index,
      points,               // index0..23 = site point1..24 (isaretli)
      bar: { white: whiteBar, black: blackBar },
      off: { white: whiteOff, black: blackOff },
      dice,
      legalMoves: S.legalMoves || null,
      cube: { stake: cube.current_stake, requested: !!cube.requested, owner: cube.owner_id, limit: cube.limit },
      score: m.score || null,
      ts: S.updatedAt
    };
  }

  let stateDiv = null;
  function publish() {
    const st = deriveState();
    if (!st) return;
    if (!stateDiv) {
      stateDiv = document.createElement('div');
      stateDiv.id = '__bgg_state';
      stateDiv.style.display = 'none';
      (document.body || document.documentElement).appendChild(stateDiv);
    }
    stateDiv.textContent = JSON.stringify(st);
  }

  function handleFrame(dir, data) {
    if (dir !== 'recv') return;
    let j;
    try { j = JSON.parse(data); } catch (e) { return; }
    if (!Array.isArray(j) || j.length < 4) return;
    const topic = j[2], ev = j[3], p = j[4];
    if (typeof topic !== 'string' || !topic.startsWith('match:')) return;
    const newMatchId = topic.split(':')[1];
    if (newMatchId !== S.matchId) { S.matchId = newMatchId; S.refs = {}; S.myColor = null; S.legalMoves = null; }
    S.updatedAt = Date.now();

    if (ev === 'joined_match' || ev === 'match:updated') {
      const m = p && p.match;
      if (m) {
        S.match = m;
        // myUserId/myColor deriveState icinde JWT ile cozulur (host!=her zaman biz olmayabiliriz)
      }
    } else if (ev === 'phx_reply') {
      // match:commands cevabi: sunucunun yasal hamme listesi (site koordinati)
      const cmds = p && p.response && p.response.commands;
      if (Array.isArray(cmds) && cmds[0] && Array.isArray(cmds[0].moves)) {
        S.legalMoves = cmds[0].moves;
      }
    } else if (ev === 'match:dice_rolled') {
      S.dice = { user_id: p.user_id, game_index: p.game_index, rolled_dice: p.rolled_dice };
    } else if (ev === 'match:move_commited') {
      if (S.dice && S.dice.user_id === p.user_id && S.dice.game_index === p.game_index) S.dice = null;
      S.lastCommit = p;
    } else if (ev === 'match:undo_checker_move' || ev === 'match:redo_checker_move') {
      // state degismedi ama board context'i var - guncelleme match:updated ile gelir
    }
    publish();
  }

  // ---------- ws yakalama ----------
  function push(dir, data, url) {
    const s = toText(data);
    if (!s || s.length < 2) return;
    window.__bggFrames.push({ t: Date.now(), dir, url: String(url || ''), s: s.slice(0, 50000) });
    if (window.__bggFrames.length > MAX) window.__bggFrames.shift();
    handleFrame(dir, s);
  }

  const origSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    push('send', data, this.url);
    return origSend.call(this, data);
  };

  // class extends: instanceof/constructor kontrolleri bozulmaz.
  // recv icin her socket'e dogrudan listener eklenir (prototype yamasi yok).
  const OrigWS = window.WebSocket;
  class WrappedWS extends OrigWS {
    constructor(url, p) {
      super(url, p);
      window.__bggSockets.push({ url: String(url), ws: this });
      this.addEventListener('message', (ev) => push('recv', ev.data, this.url));
    }
  }
  try { Object.defineProperty(WrappedWS, 'name', { value: 'WebSocket' }); } catch (e) {}
  window.WebSocket = WrappedWS;

  // ---------- komut koprusu (content.js -> burasi) ----------
  function matchSocket() {
    return (window.__bggSockets || []).find(s =>
      s.url.includes('/socket/websocket') && !s.url.includes('notification') && s.ws.readyState === 1
    );
  }

  // phoenix client->server: [joinRef, pushRef, topic, event, payload]
  // joinRef kanal join'inden sabit, pushRef her mesajda artar.
  S.refs = {};
  function refsFor(topic) {
    if (S.refs[topic]) return S.refs[topic];
    const frames = window.__bggFrames || [];
    let jref = '1', pref = 100;
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (f.dir !== 'send') continue;
      try {
        const j = JSON.parse(f.s);
        if (Array.isArray(j) && j[2] === topic && j.length >= 5) {
          jref = j[0]; pref = (parseInt(j[1], 10) || 0) + 1;
          break;
        }
      } catch (e) {}
    }
    S.refs[topic] = { jref, pref };
    return S.refs[topic];
  }

  function sendEvent(event, payload) {
    const sock = matchSocket();
    if (!sock || !S.matchId) return { ok: false, error: 'socket veya mac yok' };
    const topic = 'match:' + S.matchId;
    const r = refsFor(topic);
    const msg = JSON.stringify([r.jref, String(r.pref++), topic, event, payload]);
    try { sock.ws.send(msg); console.log('[BGG-Bridge] sent', event, msg.slice(0, 300)); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e) }; }
  }

  const rnd = () => Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

  document.addEventListener('bgg-cmd', (e) => {
    const d = e.detail || {};
    let res;
    if (d.type === 'roll') {
      res = sendEvent('match:roll_dice', { entropy: rnd() });
      if (res.ok) sendEvent('match:commands', {});
    } else if (d.type === 'send_turn') {
      // d.pairs: [[from,to],...] site koordinatinda
      // her alt hamleyi ardisik olarak, stepMs arayla gonder (insansi tempo)
      const sideColor = d.side; // 'white'|'black'
      const playerA = sideColor === 'white';
      const step = Math.max(0, d.stepMs || 0);
      const flat = [];
      d.pairs.forEach(([o, t], i) => {
        flat.push(o, t);
        setTimeout(() => {
          sendEvent('match:checker_move', {
            checker_position: {},
            movement: { movementType: 0, originPoint: o, destinationPoint: t, checker: { playerA } },
            is_forced: false, is_dragging: false, matchId: parseInt(S.matchId, 10)
          });
        }, i * step);
      });
      setTimeout(() => {
        const cres = sendEvent('match:commit_move', { moves: flat, entropy: rnd() });
        if (cres.ok) sendEvent('match:commands', {});
      }, d.pairs.length * step + 400);
      res = { ok: true };
    } else if (d.type === 'cube') {
      res = sendEvent(d.event || 'match:cube_action', d.payload || {});
    }
    console.log('[BGG-Bridge] cmd', d.type, '->', JSON.stringify(res));
    document.dispatchEvent(new CustomEvent('bgg-cmd-result', { detail: { req: d, res } }));
  });

  console.log('[BGG-Bridge] hazir. State: document.querySelector("#__bgg_state")');
})();
