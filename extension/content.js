// Pencere zaten açıksa kapat, kapalıysa aç (Toggle mantığı)
let panelCleanup = null;
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "toggle_panel") {
    const existingPanel = document.getElementById('tavla-yardim-penceresi');
    if (existingPanel && existingPanel.style.display === 'none') {
      existingPanel.style.display = 'flex'; // arka plandan geri getir
    } else if (existingPanel) {
      if (panelCleanup) { panelCleanup(); panelCleanup = null; }
      existingPanel.remove();
    } else {
      createPanel();
    }
  }
});

function createPanel() {
  const IS_BGG = /backgammongalaxy/.test(location.hostname);
  const $ = selector => document.querySelector(selector);
  const sign = side => side === 'white' ? 1 : -1;
  const other = side => side === 'white' ? 'black' : 'white';
  const sideName = side => side === 'white' ? 'Beyaz' : 'Siyah';
  let lastMovePlain = '', lastWinPct = null;

  // --- TAHTA OKUMA ---
  function checkerCount(container, color) {
    const checkers = [...container.querySelectorAll(`.checker.${color}`)];
    const displayedTotals = checkers
      .map(checker => Number(checker.querySelector('.checker-count')?.textContent?.trim()))
      .filter(value => Number.isInteger(value) && value >= 1 && value <= 15);
    return displayedTotals.length ? Math.max(...displayedTotals) : checkers.length;
  }

  function readBoard() {
    const pointElements = [...document.querySelectorAll('.point[data-point]')];
    if (pointElements.length !== 24) throw new Error(`24 hane yerine ${pointElements.length} bulundu.`);

    const points = Array(24).fill(0);
    for (const point of pointElements) {
      const index = Number(point.dataset.point);
      const white = checkerCount(point, 'white');
      const black = checkerCount(point, 'black');
      if (white && black) throw new Error(`${index + 1}. hanede iki renk birden algılandı.`);
      points[index] = white - black;
    }

    const barElement = $('[data-slot="bar"]');
    const bar = {
      white: barElement ? checkerCount(barElement, 'white') : 0,
      black: barElement ? checkerCount(barElement, 'black') : 0
    };

    const off = {
      white: $('.bearoff-slot.off-white')?.children.length ?? 0,
      black: $('.bearoff-slot.off-black')?.children.length ?? 0
    };

    const activePlayer = $('.player-card.active');
    if (!activePlayer) throw new Error('Sırası gelen oyuncu algılanamadı.');
    const turn = activePlayer.classList.contains('pc-bottom') ? 'white' : 'black';

    const dice = [...document.querySelectorAll('.board-dice .die-face')]
      .map(die => die.querySelectorAll('.pip-dot').length)
      .filter(value => value >= 1 && value <= 6)
      .slice(0, 2);
    if (dice.length !== 2) throw new Error('İki zar okunamadı. Zarlar görünürken tekrar dene.');

    return { points, bar, off, turn, dice };
  }

  // --- BGG (Flutter) STATE OKUMA ---
  // bgg-sniffer.js (MAIN world) state'i #__bgg_state div'ine JSON yazar.
  // points[0..23] = site nokta1..24 isaretli (pozitif=beyaz), site nokta p -> ic index 24-p
  // cunku site'te beyaz artan, bizde azalan yonde oynar.
  function readBGGState() {
    const el = document.getElementById('__bgg_state');
    if (!el || !el.textContent) throw new Error('BGG oyun durumu bekleniyor (state div yok).');
    const st = JSON.parse(el.textContent);
    if (!st.points || st.points.length !== 24) throw new Error('BGG state geçersiz.');
    if (st.over) throw new Error('Oyun bitti.');
    if (!st.isMyTurn) throw new Error('Sıra sende değil.');
    if (!st.dice || st.dice.length !== 2) throw new Error('Zarlar bekleniyor.');
    const points = new Array(24);
    for (let i = 0; i < 24; i++) points[i] = st.points[23 - i];
    return { points, bar: { ...st.bar }, off: { ...st.off }, turn: st.turnColor, dice: [...st.dice] };
  }

  const readBoardAny = () => IS_BGG ? readBGGState() : readBoard();

  // gnubg hamlesini ("8/4 6/4") BGG site koordinatlarina cevirir.
  // XGID/GnuBG yönu site'in tersi: site = 25 - gnubg_nokta (iki renk icin de).
  // Ozel kodlar (sunucu legal-move listesiyle dogrulandi):
  //   bar kaynak: beyaz->0, siyah->25 | bearoff hedef: beyaz->25, siyah->0
  function gnubgToSitePairs(moveStr, side) {
    const conv = (v) => {
      if (v === '0' || v === 'off' || v === 'O') return side === 'white' ? 25 : 0;
      if (v === 'bar' || v === 'B' || v === '25') return side === 'white' ? 0 : 25;
      return 25 - parseInt(v, 10);
    };
    return String(moveStr).trim().split(/\s+/).filter(Boolean).map(tok => {
      const [f, t] = tok.split('/');
      return [conv(f.trim(), false), conv(t.trim(), true)];
    });
  }

  // alternatif ceviri: gnubg nokta numarasi = site numarasi (direkt)
  function gnubgToSitePairsId(moveStr, side) {
    const conv = (v, isDest) => {
      const s = String(v).trim();
      if (s === 'bar' || s === 'B' || s === 'b') return side === 'white' ? 0 : 25;
      if (s === 'off' || s === 'O' || s === 'o') return side === 'white' ? 25 : 0;
      if (s === '0' || s === '25') {
        return isDest ? (side === 'white' ? 25 : 0) : (side === 'white' ? 0 : 25);
      }
      return parseInt(s, 10);
    };
    return String(moveStr).trim().split(/\s+/).filter(Boolean).map(tok => {
      const [f, t] = tok.split('/');
      return [conv(f.trim(), false), conv(t.trim(), true)];
    });
  }

  function bggSend(detail) {
    document.dispatchEvent(new CustomEvent('bgg-cmd', { detail }));
  }

  // --- HAMLE URETIM MOTORU ---
  const copyState = state => ({ points: [...state.points], bar: { ...state.bar }, off: { ...state.off } });

  function countAt(state, side, index) {
    return Math.max(0, state.points[index] * sign(side));
  }

  function allHome(state, side) {
    if (state.bar[side] > 0) return false;
    return state.points.every((_, index) => {
      const count = countAt(state, side, index);
      return count === 0 || (side === 'white' ? index <= 5 : index >= 18);
    });
  }

  function legalMoves(state, side, die) {
    const direction = side === 'white' ? -1 : 1;
    const opponent = other(side);
    const sources = state.bar[side] > 0
      ? [{ index: side === 'white' ? 24 : -1, from: 'Bar' }]
      : state.points.flatMap((value, index) => value * sign(side) > 0 ? [{ index, from: String(index + 1) }] : []);
    const moves = [];

    for (const source of sources) {
      const target = source.index + direction * die;
      const bearingOff = target < 0 || target > 23;

      if (bearingOff) {
        if (!allHome(state, side)) continue;
        const exact = side === 'white' ? target === -1 : target === 24;
        const overshoot = side === 'white'
          ? target < -1 && !state.points.slice(source.index + 1).some(value => value > 0)
          : target > 24 && !state.points.slice(0, source.index).some(value => value < 0);
        if (!exact && !overshoot) continue;
      } else if (countAt(state, opponent, target) >= 2) {
        continue;
      }

      moves.push({
        from: source.from,
        fromIndex: source.index,
        to: bearingOff ? 'Dışarı' : String(target + 1),
        toIndex: bearingOff ? null : target,
        die,
        bearingOff,
        hit: !bearingOff && countAt(state, opponent, target) === 1
      });
    }
    return moves;
  }

  function applyMove(state, side, move) {
    const next = copyState(state);
    const opponent = other(side);
    const ownSign = sign(side);
    if (move.from === 'Bar') next.bar[side]--;
    else next.points[move.fromIndex] -= ownSign;

    if (move.bearingOff) {
      next.off[side]++;
    } else {
      if (countAt(next, opponent, move.toIndex) === 1) {
        next.points[move.toIndex] = 0;
        next.bar[opponent]++;
      }
      next.points[move.toIndex] += ownSign;
    }
    return next;
  }

  function generateTurns(initial, side, dice) {
    const roll = dice[0] === dice[1] ? Array(4).fill(dice[0]) : [...dice];
    const leaves = [];

    function search(state, remaining, moves) {
      let advanced = false;
      for (let i = 0; i < remaining.length; i++) {
        const die = remaining[i];
        for (const move of legalMoves(state, side, die)) {
          advanced = true;
          search(applyMove(state, side, move), remaining.filter((_, j) => j !== i), [...moves, move]);
        }
      }
      if (!advanced) leaves.push({ state, moves });
    }

    search(initial, roll, []);
    let maxMoves = 0;
    for (const item of leaves) maxMoves = Math.max(maxMoves, item.moves.length);
    let best = leaves.filter(item => item.moves.length === maxMoves);

    if (dice[0] !== dice[1] && maxMoves === 1) {
      const high = Math.max(...dice);
      if (best.some(item => item.moves[0]?.die === high)) {
        best = best.filter(item => item.moves[0]?.die === high);
      }
    }

    const unique = new Map();
    for (const item of best) {
      const key = item.moves.map(move => `${move.from}:${move.to}:${move.die}`).join('|');
      if (!unique.has(key)) unique.set(key, item);
    }
    return [...unique.values()];
  }

  // --- ZEKİ VE TEMKİNLİ PUANLAMA ---
  function evaluate(state, side) {
    const opponent = other(side);
    let ownPip = state.bar[side] * 25, opponentPip = state.bar[opponent] * 25;
    let ownBlocks = 0, opponentBlocks = 0, ownBlots = 0, opponentBlots = 0;
    let ownAnchors = 0, opponentAnchors = 0;

    for (let i = 0; i < 24; i++) {
      const own = countAt(state, side, i);
      const opp = countAt(state, opponent, i);
      
      ownPip += own * (side === 'white' ? i + 1 : 24 - i);
      opponentPip += opp * (opponent === 'white' ? i + 1 : 24 - i);

      if (own >= 2) ownBlocks++;
      if (opp >= 2) opponentBlocks++;

      if (own === 1) ownBlots++;
      if (opp === 1) opponentBlots++;

      const ownAnchorZone = side === 'white' ? i >= 18 : i <= 5;
      const oppAnchorZone = opponent === 'white' ? i >= 18 : i <= 5;
      if (own >= 2 && ownAnchorZone) ownAnchors++;
      if (opp >= 2 && oppAnchorZone) opponentAnchors++;
    }

    const pipValue = (opponentPip - ownPip) * 0.12; 
    const blockValue = ownBlocks * 8.0 - opponentBlocks * 6.0; 
    const anchorValue = ownAnchors * 15.0 - opponentAnchors * 12.0; 
    const blotPenalty = -ownBlots * 12.0 + opponentBlots * 4.0; 
    const barValue = -state.bar[side] * 30 + state.bar[opponent] * 35;
    const offValue = (state.off[side] - state.off[opponent]) * 40;

    return pipValue + blockValue + anchorValue + blotPenalty + barValue + offValue;
  }

  function opponentReplyAverage(state, side) {
    let total = 0, count = 0;
    for (let a = 1; a <= 6; a++) {
      for (let b = a; b <= 6; b++) {
        const weight = a === b ? 1 : 2;
        const replies = generateTurns(state, other(side), [a, b]);
        let worstCase = evaluate(state, side);
        
        for (const reply of replies) {
          let bestReplyScore = -Infinity;
          for (const m of reply.moves) {
             const nextState = applyMove(state, other(side), m);
             const score = evaluate(nextState, other(side)); 
             if (score > bestReplyScore) bestReplyScore = score;
          }
          if (replies.length > 0) worstCase = Math.min(worstCase, -bestReplyScore);
        }
        total += worstCase * weight;
        count += weight;
      }
    }
    return total / count;
  }

  function analyze() {
    const board = readBoardAny();
    const candidates = generateTurns(board, board.turn, board.dice);
    if (!candidates.length || !candidates[0].moves.length) return { board, best: null, count: 0, top3: [] };

    const ranked = candidates.map(c => ({ ...c, immediate: evaluate(c.state, board.turn) }))
                             .sort((a, b) => b.immediate - a.immediate);

    for (let i = 0; i < Math.min(36, ranked.length); i++) {
      const replyScore = opponentReplyAverage(ranked[i].state, board.turn);
      ranked[i].score = ranked[i].immediate * 0.4 + replyScore * 0.6;
    }
    for (let i = 36; i < ranked.length; i++) ranked[i].score = ranked[i].immediate;
    
    ranked.sort((a, b) => b.score - a.score);
    return { board, best: ranked[0], count: ranked.length, top3: ranked.slice(0, 3) };
  }

  // --- GNUBG (XGID) ENTEGRASYONU ---
  // Tahta durumunu XGID formatina cevirir (gnubg PositionFromXG ile dogrulandi).
  // XGID: 26 karakter = [siyah bar][noktalar 1->24][beyaz bar]
  // Kucuk harf (a-p) = ust/siyah oyuncu, buyuk harf (A-P) = alt/beyaz oyuncu
  // DOM index i -> XGID char i+1 ; bar: siyah->char0, beyaz->char25
  // Sira: beyaz (alt) -> 1, siyah (ust) -> -1
  function boardToXgid(board) {
    const chars = new Array(26).fill('-');
    const enc = (n, upper) => String.fromCharCode((upper ? 65 : 97) + n - 1);
    if (board.bar.black > 0) chars[0] = enc(board.bar.black, false);
    if (board.bar.white > 0) chars[25] = enc(board.bar.white, true);
    for (let i = 0; i < 24; i++) {
      const v = board.points[i];
      if (v > 0) chars[i + 1] = enc(v, true);
      else if (v < 0) chars[i + 1] = enc(-v, false);
    }
    const turn = board.turn === 'white' ? '1' : '-1';
    const dice = [...board.dice].sort((a, b) => b - a).join('');
    return `XGID=${chars.join('')}:0:0:${turn}:${dice}:0:0:0:0:10`;
  }

  // Motoru iki yolla yuklemeyi dene: once gizli iframe (extension page),
  // olmazsa content script icinden dogrudan modul import.
  let gnubgEnginePromise = null;
  function getGnubgEngine() {
    if (gnubgEnginePromise) return gnubgEnginePromise;
    gnubgEnginePromise = (async () => {
      try {
        return await initGnubgViaIframe();
      } catch (e) {
        return await initGnubgDirect();
      }
    })();
    return gnubgEnginePromise;
  }

  function initGnubgViaIframe() {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Motor zaman asimina ugradi')), 25000);
      const iframe = document.createElement('iframe');
      iframe.src = chrome.runtime.getURL('gnubg.html');
      iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
      let msgId = 0;
      const pending = new Map();

      window.addEventListener('message', function onMsg(e) {
        const d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 'gnubg-ready') {
          clearTimeout(timeout);
          resolve({
            hint: (xgid, depth) => new Promise((res, rej) => {
              const id = ++msgId;
              const t = setTimeout(() => { pending.delete(id); rej(new Error('Analiz zaman asimina ugradi')); }, 90000);
              pending.set(id, (r) => { clearTimeout(t); r.ok ? res(r.result) : rej(new Error(r.error || 'Motor hatasi')); });
              iframe.contentWindow.postMessage({ type: 'gnubg-hint', id, xgid, depth }, new URL(iframe.src).origin);
            })
          });
        } else if (d.type === 'gnubg-hint-result') {
          const p = pending.get(d.id);
          if (p) { pending.delete(d.id); p(d); }
        }
      });

      document.documentElement.appendChild(iframe);
    });
  }

  async function initGnubgDirect() {
    const { initGnubgCore } = await import(chrome.runtime.getURL('gnubg-core.js'));
    const gnu = await initGnubgCore();
    return { hint: (xgid, depth) => Promise.resolve(gnu.hint(xgid, depth)) };
  }

  // --- GNUBG SONUCUNU GORSELLESTIR ---
  const chip = (label, value, accent) =>
    `<span style="display:inline-flex;align-items:baseline;gap:4px;border:1px solid #334155;border-radius:5px;padding:2px 7px;font-size:10px;color:#8a8f98;white-space:nowrap;">${label} <b style="color:${accent || '#d6d9df'};font-weight:600;">${value}</b></span>`;

  function resultCard(title, big, chipsHtml, tag, extraHtml) {
    return `<div class="tavla-card" style="background:#1e293b;border:1px solid #334155;border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#94a3b8;">
        <span>${title}</span>${tag ? `<span style="padding:2px 7px;border-radius:999px;background:rgba(99,102,241,.14);color:#a5b4fc;font-size:10px;letter-spacing:0;text-transform:none;font-weight:600;">${tag}</span>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">${big}</div>
      ${extraHtml || ''}
      ${chipsHtml ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">${chipsHtml}</div>` : ''}
    </div>`;
  }

  function renderGnubgResult(res) {
    if (res.action === 'play') {
      const moves = res.data || [];
      if (!moves.length) return '<div style="color:#94a3b8;padding:10px 2px;font-size:12px;">Hamle bulunamadı.</div>';
      const best = moves[0];
      lastMovePlain = best.move;
      const winPct = best.eval && best.eval[0] != null ? Math.round(best.eval[0] * 100) : null;
      lastWinPct = winPct;
      const moveRows = moves.slice(0, 2).map((m, i) => {
        const eq = m.equity && m.equity[0] != null ? m.equity[0].toFixed(3) : '';
        const top = i === 0;
        return `<div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;background:${top ? 'rgba(99,102,241,.14)' : '#273449'};${top ? 'box-shadow:inset 0 0 0 1px rgba(99,102,241,.5);' : ''}">
          <span style="width:22px;height:22px;border-radius:6px;display:grid;place-items:center;font-size:11px;font-weight:700;flex-shrink:0;background:${top ? '#6366f1' : '#334155'};color:${top ? '#fff' : '#94a3b8'};">${i + 1}</span>
          <span style="font-size:17px;font-weight:700;color:#f1f5f9;flex:1;min-width:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;">${m.move.split(/\s+/).join('  ')}</span>
          ${eq ? `<span style="color:#94a3b8;font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0;">${eq}</span>` : ''}
        </div>`;
      }).join('');
      const pct = winPct != null ? Math.max(0, Math.min(100, winPct)) : null;
      const winBar = pct != null ? `<div style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#94a3b8;"><span>Kazanma olasılığı</span><b style="color:#34d399;font-weight:700;">%${winPct}</b></div>
          <div style="height:6px;border-radius:6px;background:#0f172a;overflow:hidden;"><i style="display:block;height:100%;width:${pct}%;border-radius:6px;background:linear-gradient(90deg,#6366f1,#34d399);"></i></div>
        </div>` : '';
      const depthNames = { '1': 'Hızlı', '2': 'Dengeli', '3': 'Derin' };
      return resultCard(
        'En İyi Hamle',
        moveRows,
        (best.equity && best.equity[0] != null ? chip('Değer', best.equity[0].toFixed(3), '#a5b4fc') : '') +
        (best.equity && best.equity[1] != null ? chip('Küpsüz', best.equity[1].toFixed(3)) : ''),
        depthNames[depthSelect.value] || '',
        winBar
      );
    }

    // Kub (cube) karar aksiyonlari: double / take / drop / roll
    const d = res.data || {};
    const eq = d.equity || [];
    const actionLabel = { double: 'Double Öner', take: 'Kabul Öner', drop: 'Red Öner', roll: 'Roll Öner' }[res.action] || String(res.action).toUpperCase();
    lastMovePlain = actionLabel;
    lastWinPct = null;
    const labels = ['Kup yok', 'Kup + kabul', 'Kup + red'];
    let chips = '';
    if (eq.length >= 3) {
      const bestIdx = eq.indexOf(eq[3]);
      for (let i = 0; i < 3; i++) {
        chips += chip(labels[i], eq[i].toFixed(3), i === bestIdx ? '#6366f1' : '#8a8f98');
      }
    }
    return resultCard('Kup Kararı', actionLabel, chips);
  }

  // --- HAFIZADAN ESKİ KONUM VE BOYUTU OKU ---
  const savedStateStr = localStorage.getItem('tavlaPanelState');
  let savedState = null;
  if (savedStateStr) {
    try { savedState = JSON.parse(savedStateStr); } catch (e) {}
  }

  // --- ARAYÜZ OLUŞTURMA ---
  const panel = document.createElement('div');
  panel.id = 'tavla-yardim-penceresi';
  
  Object.assign(panel.style, {
    position: 'fixed',
    top: savedState ? savedState.top : '20px',
    right: savedState ? 'auto' : '20px',
    left: savedState ? savedState.left : 'auto',
    width: savedState ? savedState.width : '340px',
    minWidth: '280px',
    height: savedState ? savedState.height : 'auto',
    maxHeight: '85vh',
    maxWidth: 'calc(100vw - 16px)',
    boxSizing: 'border-box',
    color: '#f1f5f9', background: '#0f172a', border: '1px solid #334155',
    borderRadius: '12px', boxShadow: '0 12px 40px rgba(0,0,0,.6)', font: '12px/1.5 "Segoe UI",system-ui,sans-serif',
    zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', overflow: 'hidden'
  });

  const header = document.createElement('div');
  header.className = 'tavla-header';
  header.innerHTML = `<span style="display:flex;align-items:center;gap:8px;"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><defs><linearGradient id="tvzbg" x1="0" y1="0" x2="16" y2="16" gradientUnits="userSpaceOnUse"><stop stop-color="#1e293b"/><stop offset="1" stop-color="#0b1120"/></linearGradient></defs><rect width="16" height="16" rx="4.5" fill="url(#tvzbg)"/><rect x="2.2" y="3.4" width="7.4" height="7.4" rx="1.8" fill="#f8fafc"/><circle cx="4.9" cy="5.1" r=".95" fill="#312e81"/><circle cx="7.1" cy="5.1" r=".95" fill="#312e81"/><circle cx="4.9" cy="7.3" r=".95" fill="#312e81"/><circle cx="7.1" cy="7.3" r=".95" fill="#312e81"/><circle cx="4.9" cy="9.5" r=".95" fill="#312e81"/><circle cx="7.1" cy="9.5" r=".95" fill="#312e81"/><rect x="6.4" y="6.4" width="7.4" height="7.4" rx="1.8" fill="#c7d2fe"/><circle cx="8.3" cy="8.3" r=".95" fill="#312e81"/><circle cx="10.1" cy="10.1" r=".95" fill="#312e81"/><circle cx="11.9" cy="11.9" r=".95" fill="#312e81"/></svg><span style="font-weight:600;color:#f1f5f9;font-size:12.5px;">Tavla Analiz</span></span>`;
  header.style.cssText = 'height:42px;padding:0 8px 0 12px;background:#1e293b;font-weight:600;cursor:grab;user-select:none;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #334155;border-radius:12px 12px 0 0;flex-shrink:0;';

  const headerBtns = document.createElement('div');
  headerBtns.style.cssText = 'display:flex;gap:2px;align-items:center;margin-left:auto;';
  headerBtns.addEventListener('pointerdown', e => e.stopPropagation());

  const body = document.createElement('div');
  body.className = 'tavla-body';
  body.style.cssText = 'padding:10px 12px; overflow-y: auto; overflow-x: hidden; flex-grow: 1; min-width: 0;';

  const buttons = document.createElement('div');
  buttons.className = 'tavla-row';
  buttons.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;align-items:center;';

  const depthSelect = document.createElement('select');
  depthSelect.className = 'tavla-ctl';
  depthSelect.innerHTML = '<option value="1">Hızlı</option><option value="2">Dengeli</option><option value="3" selected>Derin</option>';
  depthSelect.title = 'Analiz derinliği';
  const savedDepth = localStorage.getItem('tavlaDepth');
  if (savedDepth) depthSelect.value = savedDepth;
  depthSelect.onchange = () => localStorage.setItem('tavlaDepth', depthSelect.value);

  const analyzeButton = document.createElement('button');
  analyzeButton.className = 'tavla-analyze';
  analyzeButton.textContent = 'En İyi Hamleyi Analiz Et';

  const autoButton = document.createElement('button');
  autoButton.className = 'tavla-toggle';
  autoButton.innerHTML = '<span class="tavla-dot"></span>Otomatik analiz';
  autoButton.title = 'Sıra sana geldiğinde otomatik analiz et';

  const userSideSelect = document.createElement('select');
  userSideSelect.className = 'tavla-ctl';
  userSideSelect.innerHTML = '<option value="white" selected>Alt</option><option value="black">Üst</option>';
  userSideSelect.title = 'Senin oynadığın taraf (koltuk)';
  const savedSide = localStorage.getItem('tavlaUserSide');
  if (savedSide) userSideSelect.value = savedSide;
  if (IS_BGG) { userSideSelect.disabled = true; userSideSelect.title = 'BGG: taraf otomatik algılanır'; userSideSelect.style.opacity = '0.5'; }
  userSideSelect.addEventListener('change', () => localStorage.setItem('tavlaUserSide', userSideSelect.value));

  const playDelayInput = document.createElement('input');
  playDelayInput.type = 'number';
  playDelayInput.min = '0';
  playDelayInput.max = '120';
  playDelayInput.step = '0.5';
  playDelayInput.value = localStorage.getItem('tavlaPlayDelay') || '5';
  playDelayInput.title = 'Oto-oynama öncesi bekleme süresi (saniye)';
  playDelayInput.className = 'tavla-ctl';
  const delayWrap = document.createElement('span');
  delayWrap.style.cssText = 'display:inline-flex;align-items:center;gap:4px;';
  const delayUnit = document.createElement('span');
  delayUnit.textContent = 'sn';
  delayUnit.style.cssText = 'font-size:10px;color:#6f747d;';
  delayWrap.append(playDelayInput, delayUnit);
  playDelayInput.addEventListener('change', () => {
    let v = parseFloat(playDelayInput.value);
    if (isNaN(v) || v < 0) v = 0;
    if (v > 120) v = 120;
    playDelayInput.value = v;
    localStorage.setItem('tavlaPlayDelay', String(v));
  });

  const autoPlayButton = document.createElement('button');
  autoPlayButton.className = 'tavla-toggle';
  autoPlayButton.innerHTML = '<span class="tavla-dot"></span>Oto oyna';
  autoPlayButton.title = 'Analiz edilen hamleyi otomatik olarak tahtada oynar';

  const svgIco = inner => `<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

  const minimizeButton = document.createElement('button');
  minimizeButton.className = 'tavla-winbtn';
  minimizeButton.title = 'Arka plana al';
  minimizeButton.innerHTML = svgIco('<path d="M1.5 6h9"/>');

  const maxButton = document.createElement('button');
  maxButton.className = 'tavla-winbtn';
  maxButton.title = 'Büyüt / Geri Al';
  const maxIcon = svgIco('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/>');
  const restoreIcon = svgIco('<path d="M3.5 1.5h7v7M1.5 3.5h7v7h-7z"/>');
  maxButton.innerHTML = maxIcon;

  const closeButton = document.createElement('button');
  closeButton.className = 'tavla-winbtn tavla-close';
  closeButton.title = 'Kapat';
  closeButton.innerHTML = svgIco('<path d="M1.5 1.5l9 9M10.5 1.5l-9 9"/>');
  const miniToggleBtn = document.createElement('button');
  miniToggleBtn.className = 'tavla-winbtn';
  miniToggleBtn.title = 'Mini mod';
  miniToggleBtn.innerHTML = svgIco('<path d="M1.5 4.5h6M1.5 7.5h6"/><path d="M9 1.5v9"/>');
  miniToggleBtn.onclick = () => setMini(!miniMode);
  headerBtns.append(miniToggleBtn, minimizeButton, maxButton, closeButton);
  header.appendChild(headerBtns);

  const output = document.createElement('div');
  output.className = 'tavla-output';
  output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;overflow-x:hidden;line-height:1.5;font-size:12px;min-width:0;';
  output.innerHTML = '<div style="text-align:center;color:#5f646d;padding:16px 4px;font-size:11.5px;">Analiz için butona bas</div>';

  // mini mod gorunumu: sadece son hamleyi gosterir
  const miniBox = document.createElement('div');
  miniBox.style.cssText = 'display:none;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:10px 4px;flex-grow:1;';
  miniBox.innerHTML = `<div id="tavla-mini-move" style="width:100%;display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;user-select:none;"></div>` +
    `<button id="tavla-mini-expand" class="tavla-winbtn" title="Tam pencere" style="margin-top:4px;">${svgIco('<path d="M7 1.5h3.5V5M5 10.5H1.5V7M10.5 1.5L7 5M1.5 10.5L5 7"/>')}</button>`;

  buttons.append(depthSelect, autoButton, autoPlayButton, delayWrap);
  if (!IS_BGG) buttons.append(userSideSelect); // Alt/Üst yalnızca TavlaTV'de gösterilir
  body.append(buttons, analyzeButton, output);
  panel.append(header, body, miniBox);
  document.body.append(panel);
  enhanceSelects(panel);

  // hover + scrollbar stilleri (panel silinince otomatik gider)
  const styleEl = document.createElement('style');
  styleEl.textContent = `
  #tavla-yardim-penceresi, #tavla-yardim-penceresi * { box-sizing: border-box; }
  #tavla-yardim-penceresi button, #tavla-yardim-penceresi select, #tavla-yardim-penceresi input { font-family: inherit; transition: border-color .15s ease, background .15s ease, color .15s ease; }
  #tavla-yardim-penceresi ::-webkit-scrollbar { width: 6px; }
  #tavla-yardim-penceresi ::-webkit-scrollbar-thumb { background: #334155; border-radius: 3px; }
  #tavla-yardim-penceresi ::-webkit-scrollbar-thumb:hover { background: #475569; }
  #tavla-yardim-penceresi ::-webkit-scrollbar-track { background: transparent; }
  
  #tavla-yardim-penceresi .tavla-header { height: 42px !important; padding: 0 6px 0 12px !important; background: #1e293b !important; border-bottom: 1px solid #334155 !important; }
  #tavla-yardim-penceresi .tavla-body { padding: 14px !important; display: flex; flex-direction: column; gap: 12px; }
  #tavla-yardim-penceresi .tavla-row { display: flex !important; flex-wrap: wrap; gap: 6px !important; margin: 0 !important; align-items: center; }
  
  #tavla-yardim-penceresi .tavla-ctl { height: 32px; padding: 0 10px; border: 1px solid #334155; border-radius: 8px; background: #1e293b; color: #f1f5f9; font-size: 12px; font-weight: 600; cursor: pointer; outline: none; max-width: 100%; flex-shrink: 0; }
  #tavla-yardim-penceresi .tavla-ctl:hover { border-color: #475569; }
  #tavla-yardim-penceresi select.tavla-ctl { width: 76px; padding-right: 26px; appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10'%3E%3Cpath d='M2 3.5l3 3 3-3' stroke='%2394a3b8' stroke-width='1.3' fill='none' stroke-linecap='round'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 9px center; }
  #tavla-yardim-penceresi .tavla-row select.tavla-ctl:last-of-type { margin-left: auto; width: 72px; }
  #tavla-yardim-penceresi input.tavla-ctl { width: 56px; text-align: center; font-weight: 700; }
  
  #tavla-yardim-penceresi .tavla-toggle { flex: 1 1 110px; min-width: 0; height: 32px; padding: 0 8px; display: inline-flex; align-items: center; gap: 6px; border: 1px solid #334155; border-radius: 8px; background: #1e293b; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #tavla-yardim-penceresi .tavla-toggle:hover { border-color: #475569; color: #f1f5f9; }
  #tavla-yardim-penceresi .tavla-toggle.tavla-on { color: #c7d2fe; border-color: rgba(99,102,241,.45); background: rgba(99,102,241,.14); }
  #tavla-yardim-penceresi .tavla-toggle:focus, #tavla-yardim-penceresi .tavla-toggle:focus-visible { outline: none; }
  #tavla-yardim-penceresi .tavla-dot { width: 6px; height: 6px; border-radius: 50%; background: #475569; flex-shrink: 0; transition: background .15s, box-shadow .15s; }
  #tavla-yardim-penceresi .tavla-toggle.tavla-on .tavla-dot { background: #34d399; box-shadow: 0 0 0 3px rgba(52,211,153,.18); }
  
  #tavla-yardim-penceresi .tavla-analyze { width: 100%; height: 40px; margin: 0 !important; border: 0; border-radius: 10px; background: #6366f1; color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; box-shadow: 0 6px 18px rgba(99,102,241,.3); }
  #tavla-yardim-penceresi .tavla-analyze:hover:not(:disabled) { filter: brightness(1.1); }
  #tavla-yardim-penceresi .tavla-analyze:disabled { background: #334155; color: #64748b; box-shadow: none; cursor: default; }
  
  #tavla-yardim-penceresi .tavla-winbtn { flex-shrink: 0; width: 34px; min-width: 34px; height: 30px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: #94a3b8; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
  #tavla-yardim-penceresi .tavla-winbtn svg { flex-shrink: 0; }
  #tavla-yardim-penceresi .tavla-winbtn:hover { background: rgba(255,255,255,.08); color: #f1f5f9; }
  #tavla-yardim-penceresi .tavla-winbtn.tavla-close:hover { background: #e11d48; color: #fff; }
  #tavla-yardim-penceresi .tavla-winbtn.tavla-on { color: #a5b4fc; background: rgba(99,102,241,.14); }
  
  #tavla-yardim-penceresi { color-scheme: dark; }
  #tavla-yardim-penceresi select option { background-color: #1e293b; color: #e2e8f0; }
  #tavla-yardim-penceresi .tavla-toggle { border-color: rgba(225,29,72,.45) !important; background: linear-gradient(180deg, rgba(225,29,72,.16), rgba(225,29,72,.05)) !important; color: #fda4af !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.04), 0 4px 14px rgba(225,29,72,.08); transition: background .2s ease, border-color .2s ease, box-shadow .2s ease, color .2s ease, transform .06s ease, filter .2s ease; }
  #tavla-yardim-penceresi .tavla-toggle .tavla-dot { background: #e11d48 !important; box-shadow: 0 0 8px rgba(225,29,72,.6); }
  #tavla-yardim-penceresi .tavla-toggle.tavla-on { border-color: rgba(52,211,153,.55) !important; background: linear-gradient(180deg, rgba(52,211,153,.24), rgba(52,211,153,.07)) !important; color: #6ee7b7 !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 4px 16px rgba(52,211,153,.2); }
  #tavla-yardim-penceresi .tavla-toggle.tavla-on .tavla-dot { background: #34d399 !important; box-shadow: 0 0 10px rgba(52,211,153,.8); }
  #tavla-yardim-penceresi .tavla-toggle:hover { filter: brightness(1.12); }
  #tavla-yardim-penceresi .tavla-ctl { background: linear-gradient(180deg, #2a3a5a, #1e293b); border-color: rgba(99,102,241,.3); box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 4px 12px rgba(0,0,0,.25); border-radius: 10px; }
  #tavla-yardim-penceresi .tavla-ctl:hover { border-color: rgba(129,140,248,.6); }
  #tavla-yardim-penceresi .tavla-ctl:focus-visible, #tavla-yardim-penceresi .tavla-ctl:focus { outline: none; border-color: #818cf8; box-shadow: 0 0 0 3px rgba(99,102,241,.25); }
  #tavla-yardim-penceresi select.tavla-ctl option { background: #1e293b; color: #e2e8f0; }
  #tavla-yardim-penceresi .tavla-analyze { background: linear-gradient(180deg, #7170f5, #5457e6) !important; border-radius: 10px; box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 6px 18px rgba(99,102,241,.32); transition: transform .06s ease, filter .2s ease, box-shadow .06s ease; }
  #tavla-yardim-penceresi .tavla-analyze:active:not(:disabled) { transform: translateY(1px) scale(.97); box-shadow: inset 0 2px 6px rgba(0,0,0,.35); filter: brightness(.92); }
  #tavla-yardim-penceresi .tavla-analyze:disabled { animation: tavlaPulse 1.1s ease-in-out infinite; }
  @keyframes tavlaPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(99,102,241,.35); } 50% { box-shadow: 0 0 0 8px rgba(99,102,241,0); } }
  #tavla-yardim-penceresi .tavla-toggle:active, #tavla-yardim-penceresi .tavla-winbtn:active { transform: translateY(1px) scale(.97); }
  #tavla-yardim-penceresi .tavla-card { background: linear-gradient(180deg, #232f4a, #1b2540) !important; border-color: rgba(99,102,241,.35) !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.05), 0 8px 22px rgba(0,0,0,.3); animation: tavlaCardIn .35s ease both; }
  @keyframes tavlaCardIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  #tavla-yardim-penceresi .tavla-hint { background: linear-gradient(180deg, #1b2438, #151d2e) !important; border-color: rgba(148,163,184,.35) !important; }
  @media (prefers-reduced-motion: reduce) { #tavla-yardim-penceresi .tavla-card, #tavla-yardim-penceresi .tavla-analyze:disabled { animation: none; } }
  
  #tavla-yardim-penceresi .tv-dd { position: relative; flex-shrink: 0; max-width: 100%; }
  #tavla-yardim-penceresi .tv-dd-btn { width: 100%; height: 32px; padding: 0 26px 0 10px; border: 1px solid rgba(99,102,241,.3); border-radius: 10px; background: linear-gradient(180deg, #2a3a5a, #1e293b); color: #f1f5f9; font: inherit; font-size: 12px; font-weight: 600; text-align: left; cursor: pointer; position: relative; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 4px 12px rgba(0,0,0,.25); transition: border-color .2s ease, box-shadow .2s ease, transform .06s ease; }
  #tavla-yardim-penceresi .tv-dd-btn::after { content: ''; position: absolute; right: 11px; top: 50%; width: 6px; height: 6px; border-right: 1.5px solid #94a3b8; border-bottom: 1.5px solid #94a3b8; transform: translateY(-70%) rotate(45deg); }
  #tavla-yardim-penceresi .tv-dd-btn:hover { border-color: rgba(129,140,248,.6); }
  #tavla-yardim-penceresi .tv-dd-btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(99,102,241,.3); }
  #tavla-yardim-penceresi .tv-dd-btn:active { transform: translateY(1px) scale(.98); }
  #tavla-yardim-penceresi .tv-dd-btn:disabled { opacity: .5; cursor: default; }
  #tavla-yardim-penceresi .tv-dd-list { position: fixed; z-index: 2147483647; padding: 4px; border-radius: 10px; border: 1px solid #334155; background: #1e293b; box-shadow: 0 14px 30px rgba(0,0,0,.5); display: flex; flex-direction: column; gap: 2px; max-height: 240px; overflow-y: auto; }
  #tavla-yardim-penceresi .tv-dd-list[hidden] { display: none; }
  #tavla-yardim-penceresi .tv-dd-item { padding: 8px 10px; border-radius: 7px; color: #cbd5e1; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background .15s ease; }
  #tavla-yardim-penceresi .tv-dd-item:hover { background: #273449; color: #f1f5f9; }
  #tavla-yardim-penceresi .tv-dd-item.is-sel { background: rgba(99,102,241,.22); color: #c7d2fe; }
  `;
  panel.appendChild(styleEl);

  // --- KONUM VE BOYUTU HAFIZAYA KAYDETME FONKSİYONU ---
  function savePanelState() {
    const rect = panel.getBoundingClientRect();
    if (body.style.display !== 'none') {
      localStorage.setItem('tavlaPanelState', JSON.stringify({
        top: rect.top + 'px',
        left: rect.left + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px'
      }));
    }
  }

  // --- SÜRÜKLEME VE SINIRLANDIRMA MANTIĞI ---
  let isDragging = false, offsetX, offsetY;

  function onPanelDragStart(e) {
    isDragging = true;
    offsetX = e.clientX - panel.getBoundingClientRect().left;
    offsetY = e.clientY - panel.getBoundingClientRect().top;
    panel.style.right = 'auto'; panel.style.bottom = 'auto';
    header.style.cursor = 'grabbing';
  }
  header.addEventListener('pointerdown', onPanelDragStart);
  miniBox.addEventListener('pointerdown', onPanelDragStart);

  document.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    
    let newX = e.clientX - offsetX;
    let newY = e.clientY - offsetY;

    // EKRAN SINIRLARINI KONTROL ET (Pencerenin dışına çıkmasını engeller)
    const maxX = window.innerWidth - panel.offsetWidth;
    const maxY = window.innerHeight - panel.offsetHeight;
    
    // Eğer yeni konum sınırların dışına çıkarsa, kenara yapıştır
    if (newX < 0) newX = 0;
    if (newY < 0) newY = 0;
    if (newX > maxX) newX = maxX;
    if (newY > maxY) newY = maxY;

    panel.style.left = newX + 'px';
    panel.style.top = newY + 'px';
  });

  document.addEventListener('pointerup', () => { 
    if(isDragging) {
      isDragging = false; 
      header.style.cursor = 'grab'; 
      savePanelState(); 
    }
  });

  // --- BOYUTLANDIRMA (8 YÖN: 4 köşe + 4 kenar) ---
  const MIN_W = 280, MIN_H = 160;
  const cursors = {
    n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
    ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize'
  };
  const handleDefs = [
    ['n',  'top:0;left:12px;right:12px;height:7px;cursor:ns-resize;'],
    ['s',  'bottom:0;left:12px;right:12px;height:7px;cursor:ns-resize;'],
    ['e',  'right:0;top:12px;bottom:12px;width:7px;cursor:ew-resize;'],
    ['w',  'left:0;top:12px;bottom:12px;width:7px;cursor:ew-resize;'],
    ['ne', 'top:0;right:0;width:14px;height:14px;cursor:nesw-resize;'],
    ['nw', 'top:0;left:0;width:14px;height:14px;cursor:nwse-resize;'],
    ['se', 'bottom:0;right:0;width:14px;height:14px;cursor:nwse-resize;'],
    ['sw', 'bottom:0;left:0;width:14px;height:14px;cursor:nwse-resize;']
  ];
  const resizeHandles = handleDefs.map(([dir, css]) => {
    const h = document.createElement('div');
    h.style.cssText = `position:absolute;z-index:20;${css}`;
    panel.appendChild(h);
    return { el: h, dir };
  });

  let resizeDir = null, rStart = null;
  resizeHandles.forEach(({ el, dir }) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const rect = panel.getBoundingClientRect();
      // sag/alt tabanli konumlamayi left/top'a cevir
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.left = rect.left + 'px';
      panel.style.top = rect.top + 'px';
      resizeDir = dir;
      rStart = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
      panel.style.maxHeight = 'none';
      panel.style.height = rect.height + 'px';
    });
  });

  document.addEventListener('pointermove', (e) => {
    if (!resizeDir || !rStart) return;
    const dx = e.clientX - rStart.x, dy = e.clientY - rStart.y;
    const d = resizeDir;
    let { left, top, w, h } = rStart;

    if (d.includes('e')) w = rStart.w + dx;
    if (d.includes('w')) { w = rStart.w - dx; left = rStart.left + dx; }
    if (d.includes('s')) h = rStart.h + dy;
    if (d.includes('n')) { h = rStart.h - dy; top = rStart.top + dy; }

    // minimum boyut: ters yone tasmayi engelle
    const minW = miniMode ? 56 : MIN_W;
    const minH = miniMode ? 48 : MIN_H;
    if (w < minW) {
      if (d.includes('w')) left -= (minW - w);
      w = minW;
    }
    if (h < minH) {
      if (d.includes('n')) top -= (minH - h);
      h = minH;
    }

    // ekran sinirlari
    w = Math.min(w, window.innerWidth - left);
    h = Math.min(h, window.innerHeight - top);
    if (left < 0) { w += left; left = 0; }
    if (top < 0) { h += top; top = 0; }
    if (w < minW) { w = minW; left = Math.min(left, window.innerWidth - minW); }
    if (h < minH) { h = minH; top = Math.min(top, window.innerHeight - minH); }

    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.style.width = w + 'px';
    panel.style.height = h + 'px';
  });

  document.addEventListener('pointerup', () => {
    if (resizeDir) {
      resizeDir = null; rStart = null;
      savePanelState();
    }
  });

  // --- ÇİFT TIKLA KÜÇÜLT ---
  let isCollapsed = false;
  let originalHeight = savedState ? savedState.height : ''; 
  
  header.addEventListener('dblclick', () => {
    if (isCollapsed) {
      panel.style.height = originalHeight; 
      body.style.display = 'block';
    } else {
      originalHeight = panel.offsetHeight + 'px'; 
      panel.style.height = 'auto'; 
      body.style.display = 'none'; 
    }
    isCollapsed = !isCollapsed;
  });

  // --- WINDOWS TARZI PENCERE KONTROLLERİ ---
  minimizeButton.onclick = () => { panel.style.display = 'none'; };

  let isMaximized = false, preMax = null;
  function toggleMaximize() {
    if (miniMode) return;
    if (isMaximized) {
      if (preMax) {
        panel.style.left = preMax.left; panel.style.top = preMax.top;
        panel.style.width = preMax.width; panel.style.height = preMax.height;
        panel.style.maxHeight = preMax.maxHeight; panel.style.minWidth = preMax.minWidth;
        preMax = null;
      }
      isMaximized = false;
      maxButton.innerHTML = maxIcon;
      maxButton.title = 'Büyüt';
    } else {
      const rect = panel.getBoundingClientRect();
      preMax = {
        left: panel.style.left !== '' ? panel.style.left : rect.left + 'px',
        top: panel.style.top !== '' ? panel.style.top : rect.top + 'px',
        width: panel.style.width !== '' ? panel.style.width : rect.width + 'px',
        height: panel.style.height !== '' ? panel.style.height : 'auto',
        maxHeight: panel.style.maxHeight !== '' ? panel.style.maxHeight : '85vh',
        minWidth: panel.style.minWidth !== '' ? panel.style.minWidth : ''
      };
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.left = '16px'; panel.style.top = '16px';
      panel.style.width = 'min(720px, calc(100vw - 32px))';
      panel.style.height = 'calc(100vh - 32px)';
      panel.style.maxHeight = 'none';
      isMaximized = true;
      maxButton.innerHTML = restoreIcon;
      maxButton.title = 'Geri Al';
    }
    savePanelState();
  }
  maxButton.onclick = toggleMaximize;

  async function runGnubgAnalysis(board) {
    const xgid = boardToXgid(board);
    const depth = parseInt(depthSelect.value, 10);
    const engine = await getGnubgEngine();
    const res = await engine.hint(xgid, depth);
    let html = renderGnubgResult(res);
    updateMini();
    // BGG'de state zaten sadece bizim siramizda okunur (isMyTurn), koltuk secici gerekmez
    const isMyColor = IS_BGG || board.turn === userSideSelect.value;
    if (autoPlayOn && res.action === 'play' && isMyColor && res.data && res.data[0] && res.data[0].move) {
      const delayMs = Math.max(0, (parseFloat(localStorage.getItem('tavlaPlayDelay') ?? '5') || 0)) * 1000;
      setTimeout(() => executeGnubgMove(res.data[0].move, board.turn, delayMs), delayMs);
    }
    html += `<div style="margin-top:10px;font-size:10px;color:#565b63;word-break:break-all;">XGID: ${xgid}</div>`;
    return html;
  }

  analyzeButton.onclick = async () => {
    output.innerHTML = '<span style="color:#9aa0aa">GnuBG motoru yükleniyor / analiz yapılıyor...</span>';
    analyzeButton.disabled = true;
    analyzeButton.style.background = '#334155';

    try {
      const board = readBoardAny();
      output.innerHTML = await runGnubgAnalysis(board);
    } catch (error) {
      if (error.message.includes("İki zar okunamadı") || error.message.includes("zar")) {
        output.innerHTML = `<span style="color:#9aa0aa;font-weight:bold;">⚠️ Zar Bulunamadı!</span><br>Lütfen zarların ekranda göründüğü bir anda analiz yap.`;
        return;
      }
      // GnuBG yuklenemediyse eski yerel motorla devam et
      output.innerHTML = `<span style="color:#9aa0aa">GnuBG hatası (${error.message}). Yerel motor deneniyor...</span>`;
      setTimeout(() => {
        try {
          const { board, best, count, top3 } = analyze();
          if (!best) {
            output.textContent = `${sideName(board.turn)} için yasal hamle bulunamadı.`;
          } else {
            lastMovePlain = best.moves.map(m => `${m.from} → ${m.to}`).join(' ');
            lastWinPct = null;
            updateMini();
            output.innerHTML = resultCard(
              'En İyi Hamle (yerel motor)',
              best.moves.map((m, i) => `<div><span style="color:#8a8f98;">${i + 1}.</span> ${m.from} → ${m.to}</div>`).join('')
            ) + `<div style="margin-top:6px;font-size:10px;color:#a85040;">GnuBG hatası: ${error.message}</div>`;
          }
        } catch (e2) {
          output.innerHTML = `<span style="color:#e5604d">Hata: ${e2.message}<br><span style="font-size:10px;color:#a85040">GnuBG: ${error.message}</span></span>`;
        } finally {
          analyzeButton.disabled = false;
          analyzeButton.style.background = '#6366f1';
        }
      }, 50);
      return;
    } finally {
      analyzeButton.disabled = false;
      analyzeButton.style.background = '#6366f1';
    }
  };

  // --- OTOMATİK SIRA ALGILAMA ---
  let autoEnabled = false, autoBusy = false, autoTimer = null;
  let autoPrevMyTurn = false, autoAnalyzed = false;

  function currentTurnSide() {
    const active = document.querySelector('.player-card.active');
    if (!active) return null;
    return active.classList.contains('pc-bottom') ? 'white' : 'black';
  }

  // --- BGG OTOMATIK TETIKLEME ---
  let bggLastKey = null, bggRollSentKey = null;

  function bggAutoTick() {
    if (!autoEnabled || autoBusy) return;
    const el = document.getElementById('__bgg_state');
    if (!el || !el.textContent) { bggLastKey = null; bggRollSentKey = null; return; }
    let st;
    try { st = JSON.parse(el.textContent); } catch { return; }
    if (!st.isMyTurn || st.over) { bggLastKey = null; bggRollSentKey = null; return; }

    // sira bende ama zar atilmamis -> roll gonder
    if (!st.dice || st.dice.length !== 2) {
      const rk = st.turnUserId + ':' + st.gameIndex;
      if (bggRollSentKey !== rk) {
        bggRollSentKey = rk;
        bggSend({ type: 'roll' });
      }
      return;
    }
    bggRollSentKey = null;

    const key = st.turnUserId + ':' + st.gameIndex + ':' + [...st.dice].sort((a, b) => a - b).join(',');
    if (key === bggLastKey) return;

    let board;
    try { board = readBGGState(); } catch { return; }
    bggLastKey = key;
    autoBusy = true;
    output.innerHTML = '<span style="color:#9aa0aa">Sıra sana geldi — analiz yapılıyor...</span>';
    runGnubgAnalysis(board)
      .then(html => { output.innerHTML = html; })
      .catch(e => { output.innerHTML = `<span style="color:#e5604d">Otomatik analiz hatası: ${e.message}</span>`; })
      .finally(() => { autoBusy = false; });
  }

  async function autoTick() {
    if (IS_BGG) { bggAutoTick(); return; }
    if (!autoEnabled || autoBusy) return;
    const mySide = userSideSelect.value;
    const turn = currentTurnSide();
    const myTurn = turn === mySide;

    if (!myTurn) {
      autoPrevMyTurn = false;
      autoAnalyzed = false;
      return;
    }
    if (!autoPrevMyTurn) autoPrevMyTurn = true; // turun baslangici
    if (autoAnalyzed) return;                  // bu tur icin zaten analiz edildi

    let board;
    try { board = readBoard(); } catch { return; } // zarlar henuz gorunmuyor

    autoAnalyzed = true;
    autoBusy = true;
    output.innerHTML = '<span style="color:#9aa0aa">Sıra sana geldi — analiz yapılıyor...</span>';
    try {
      output.innerHTML = await runGnubgAnalysis(board);
    } catch (e) {
      output.innerHTML = `<span style="color:#e5604d">Otomatik analiz hatası: ${e.message}</span>`;
    } finally {
      autoBusy = false;
    }
  }

  function setAuto(on) {
    autoEnabled = on;
    autoButton.innerHTML = '<span class="tavla-dot"></span>' + (on ? 'Otomatik analiz' : 'Otomatik analiz');
    autoButton.classList.toggle('tavla-on', on);
    if (on) {
      autoPrevMyTurn = false;
      autoAnalyzed = false;
      if (!autoTimer) autoTimer = setInterval(autoTick, 600);
      if (output.innerHTML.includes('butona bas')) {
        output.innerHTML = '<div class="tavla-hint" style="display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:8px;border:1px dashed #475569;color:#94a3b8;font-size:11.5px;"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#94a3b8" stroke-width="1.6" stroke-linecap="round" style="flex-shrink:0;"><circle cx="8" cy="8" r="6.5"/><path d="M8 7.5v3.5M8 5v.01"/></svg>Otomatik algılama açık — sıra sana gelince analiz yapılacak</div>';
      }
    } else {
      if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    }
    localStorage.setItem('tavlaAutoEnabled', on ? '1' : '0');
  }

  autoButton.onclick = () => setAuto(!autoEnabled);

  userSideSelect.onchange = () => { autoPrevMyTurn = false; autoAnalyzed = false; };

  // --- OTOMATİK HAMLE UYGULAMA (sürükleme simülasyonu) ---
  let autoPlayOn = localStorage.getItem('tavlaAutoPlay') === '1';
  let confirmTimer = null;

  function startConfirmWatch() {
    if (confirmTimer) return;
    confirmTimer = setInterval(() => { if (autoPlayOn) tryClickConfirm(); }, 700);
  }
  function stopConfirmWatch() {
    if (confirmTimer) { clearInterval(confirmTimer); confirmTimer = null; }
  }

  function paintAutoPlayButton() {
    autoPlayButton.innerHTML = '<span class="tavla-dot"></span>' + (autoPlayOn ? 'Oto oyna' : 'Oto oyna');
    autoPlayButton.classList.toggle('tavla-on', autoPlayOn);
  }
  autoPlayButton.onclick = () => {
    autoPlayOn = !autoPlayOn;
    localStorage.setItem('tavlaAutoPlay', autoPlayOn ? '1' : '0');
    paintAutoPlayButton();
    if (autoPlayOn) startConfirmWatch(); else stopConfirmWatch();
  };
  paintAutoPlayButton();
  if (autoPlayOn) startConfirmWatch();

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const centerOf = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

  function firePointer(el, type, x, y) {
    el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      clientX: x, clientY: y, pointerId: 1, isPrimary: true,
      button: 0, buttons: type === 'pointerup' ? 0 : 1
    }));
  }

  // gnubg hamlesi: "8/4 6/4" veya bearoff "1/0", bar "bar/5" biciminde gelebilir
  function findSourceEl(side, from) {
    if (from === 'bar' || from === 25) {
      return document.querySelector(`[data-slot="bar"] .checker.${side}`);
    }
    const point = document.querySelector(`.point[data-point="${from - 1}"]`);
    if (!point) return null;
    const checkers = point.querySelectorAll(`.checker.${side}`);
    return checkers.length ? checkers[checkers.length - 1] : null;
  }

  function findTargetEl(side, to) {
    if (to === 0 || to === 'off') {
      return document.querySelector(`.bearoff-slot.off-${side}`) || document.querySelector(`.bearoff-slot`);
    }
    return document.querySelector(`.point[data-point="${to - 1}"]`);
  }

  // ekrandaki onay/tamam/evet butonlarini otomatik tikla
  const CONFIRM_WORDS = ['onayla', 'onay', 'tamam', 'evet', 'evet, oyna', 'kabul', 'kabul et', 'confirm', 'ok', 'devam', 'yes', 'play', 'anladım'];

  function clickAtPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return false;
    const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
    if (typeof el.click === 'function') el.click();
    return true;
  }

  function tryClickConfirm() {
    const els = document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"], [class*="btn"], [class*="button"], [onclick], div, span, p, li');
    const matches = [];
    for (const el of els) {
      const norm = (el.textContent || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N} ]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!norm || norm.length > 40) continue;
      if (!CONFIRM_WORDS.some(w => norm === w || norm.endsWith(' ' + w) || norm.startsWith(w + ' ') || norm.includes(' ' + w + ' '))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || style.pointerEvents === 'none') continue;
      matches.push({ el, r });
    }
    if (!matches.length) return false;
    // en kucuk eslesme = buyuk ihtimalle butonun kendisi (kapsayici div'ler elenir)
    matches.sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height);
    const { r } = matches[0];
    clickAtPoint(r.left + r.width / 2, r.top + r.height / 2);
    return true;
  }

  async function confirmLoop(tries = 6) {
    for (let i = 0; i < tries; i++) {
      if (tryClickConfirm()) return;
      await sleep(400);
    }
  }

  async function executeSingleMove(side, fromRaw, toRaw) {
    const from = fromRaw === 'bar' ? 'bar' : parseInt(fromRaw, 10);
    const to = toRaw === 'off' ? 'off' : parseInt(toRaw, 10);
    const src = findSourceEl(side, from);
    const dst = findTargetEl(side, to);
    if (!src || !dst) return false;

    const a = centerOf(src), b = centerOf(dst);
    firePointer(src, 'pointerdown', a.x, a.y);
    await sleep(60);
    // ara noktalarda hareket — bazi siteler smooth drag bekler
    for (let i = 1; i <= 4; i++) {
      const x = a.x + (b.x - a.x) * i / 4;
      const y = a.y + (b.y - a.y) * i / 4;
      const under = document.elementFromPoint(x, y) || dst;
      firePointer(under, 'pointermove', x, y);
      await sleep(30);
    }
    firePointer(dst, 'pointerup', b.x, b.y);
    await sleep(350);
    confirmLoop(3); // hamle sonrasi cikabilecek onay penceresini kapat
    return true;
  }

  let bggLastSentSig = null;
  async function executeGnubgMove(moveStr, side, stepMs) {
    if (IS_BGG) {
      // ayni turun ayni hamlesini tekrar gonderme (sunucu reddedince dongu olusuyordu)
      let turnSig = '';
      try {
        const el = document.getElementById('__bgg_state');
        if (el) { const s = JSON.parse(el.textContent); turnSig = s.turnUserId + ':' + s.gameIndex + ':' + (s.dice || []).slice().sort().join(','); }
      } catch (e) {}
      const sig = turnSig + '|' + moveStr;
      if (sig === bggLastSentSig) { console.log('[BGG] ayni hamle tekrar engellendi:', moveStr); return; }
      bggLastSentSig = sig;
      let pairs = gnubgToSitePairs(moveStr, side);
      // sunucunun yasal hamme listesiyle dogrula; tutmuyorsa identity ceviriyi dene
      // (bazi maclarda/renklerde dogru esleme 25-v yerine direkt noktadir)
      try {
        const el = document.getElementById('__bgg_state');
        const s = el ? JSON.parse(el.textContent) : null;
        const legal = s && s.legalMoves;
        const canon = (flatArr) => {
          const prs = [];
          for (let i = 0; i + 1 < flatArr.length; i += 2) prs.push(flatArr[i] + '>' + flatArr[i + 1]);
          return prs.sort().join('|');
        };
        const inLegal = (p) => legal && legal.length && legal.some(m => Array.isArray(m) && canon(m) === canon(p.flat()));
        if (legal && legal.length) {
          if (!inLegal(pairs)) {
            const alt = gnubgToSitePairsId(moveStr, side);
            if (inLegal(alt)) {
              console.log('[BGG] 25-v tutmadi, identity ceviri kullanildi:', moveStr);
              pairs = alt;
            }
          }
          console.log('[BGG] hamle:', moveStr, '->', JSON.stringify(pairs), '| legal mi:', inLegal(pairs) ? 'EVET' : 'HAYIR!');
        } else {
          console.log('[BGG] hamle:', moveStr, '->', JSON.stringify(pairs));
        }
      } catch (e) {
        console.log('[BGG] hamle:', moveStr, '->', JSON.stringify(pairs));
      }
      bggSend({ type: 'send_turn', pairs, side });
      return;
    }
    const tokens = String(moveStr).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return;
    for (const token of tokens) {
      const [f, t] = token.split('/');
      if (f === undefined || t === undefined) continue;
      const ok = await executeSingleMove(side, f.trim(), t.trim());
      if (!ok) {
        output.innerHTML += `<div style="margin-top:8px;color:#9aa0aa;font-size:11px;">Oto-oynama: ${token} uygulanamadı (taş/hedef bulunamadı)</div>`;
        return;
      }
    }
    confirmLoop(8); // tur sonunda cikabilecek onay/sonuc penceresini kapat
  }

  // --- MİNİ MOD ---
  let miniMode = false, preMini = null;
  const miniMoveEl = miniBox.querySelector('#tavla-mini-move');
  const miniExpandBtn = miniBox.querySelector('#tavla-mini-expand');

  function updateMini() {
    const parts = lastMovePlain ? lastMovePlain.split(/\s+/) : [];
    const moveHtml = parts.length
      ? parts.map((m, i) => `<div style="font-size:${i ? 12 : 17}px;font-weight:${i ? 600 : 700};color:${i ? '#94a3b8' : '#f1f5f9'};line-height:1.25;font-variant-numeric:tabular-nums;">${m}</div>`).join('')
      : '<div style="color:#94a3b8;font-size:13px;">—</div>';
    const pct = lastWinPct != null ? Math.max(0, Math.min(100, lastWinPct)) : null;
    const pctHtml = pct != null
      ? `<div style="width:100%;display:flex;flex-direction:column;gap:4px;margin-top:6px;">
          <div style="display:flex;justify-content:space-between;font-size:10px;color:#94a3b8;"><span>Kazanma</span><b style="color:#34d399;font-weight:700;">%${lastWinPct}</b></div>
          <div style="height:4px;border-radius:4px;background:#0f172a;overflow:hidden;"><i style="display:block;height:100%;width:${pct}%;border-radius:4px;background:linear-gradient(90deg,#6366f1,#34d399);"></i></div>
        </div>`
      : '';
    miniMoveEl.innerHTML = moveHtml + pctHtml;
  }

  function setMini(on) {
    if (miniMode === on) { updateMini(); return; }
    miniMode = on;
    localStorage.setItem('tavlaMiniMode', on ? '1' : '0');
    minimizeButton.classList.toggle('tavla-on', on);
    if (on) {
      preMini = { width: panel.style.width, height: panel.style.height, minWidth: panel.style.minWidth };
      header.style.display = 'none';
      body.style.display = 'none';
      miniBox.style.display = 'flex';
      panel.style.minWidth = '0px';
      panel.style.width = '140px';
      panel.style.height = 'auto';
      panel.style.maxHeight = 'none';
      updateMini();
    } else {
      header.style.display = 'flex';
      body.style.display = '';
      miniBox.style.display = 'none';
      panel.style.minWidth = preMini ? preMini.minWidth : '280px';
      if (preMini) {
        panel.style.width = preMini.width || '340px';
        panel.style.height = preMini.height || 'auto';
        preMini = null;
      }
      panel.style.maxHeight = '85vh';
    }
  }

  miniExpandBtn.addEventListener('pointerdown', e => e.stopPropagation());
  miniExpandBtn.onclick = () => setMini(false);

  // otomatik mod varsayilan acik (kayitli tercih varsa ona gore)
  setAuto(localStorage.getItem('tavlaAutoEnabled') !== '0');
  if (localStorage.getItem('tavlaMiniMode') === '1') setMini(true);

  panelCleanup = () => { if (autoTimer) clearInterval(autoTimer); stopConfirmWatch(); };

  closeButton.onclick = () => { if (autoTimer) clearInterval(autoTimer); stopConfirmWatch(); panel.remove(); panelCleanup = null; };
}

// Açılır listeyi uygulama temasına göre çizer (yerel mavi liste yerine).
// Gerçek <select> gizli kalır; değer ve change olayı böylece eski kodda aynen çalışır.
function enhanceSelects(root) {
  root.querySelectorAll('select').forEach(select => {
    if (select.dataset.dd) return;
    select.dataset.dd = '1';
    const cs = getComputedStyle(select);
    const wrap = document.createElement('div');
    wrap.className = 'tv-dd';
    const longest = Math.max(...[...select.options].map(o => o.textContent.trim().length), 0);
    wrap.style.width = Math.max(parseFloat(cs.width) || 0, longest * 7.5 + 40) + 'px';
    wrap.style.marginLeft = cs.marginLeft;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tv-dd-btn';
    const list = document.createElement('div');
    list.className = 'tv-dd-list';
    list.hidden = true;
    select.style.display = 'none';
    select.parentNode.insertBefore(wrap, select.nextSibling);
    wrap.append(btn, list);

    let lastKey = '';
    const close = () => { list.hidden = true; };
    const sync = () => {
      const key = [...select.options].map(o => o.value + '\u0001' + o.textContent).join('\u0002');
      if (key !== lastKey) {
        lastKey = key;
        list.replaceChildren(...[...select.options].map(o => {
          const item = document.createElement('div');
          item.className = 'tv-dd-item';
          item.textContent = o.textContent;
          item.dataset.value = o.value;
          item.addEventListener('click', e => {
            e.stopPropagation();
            select.value = o.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            close();
            sync();
          });
          return item;
        }));
      }
      const current = select.options[select.selectedIndex];
      btn.textContent = current ? current.textContent : '';
      btn.disabled = select.disabled;
      [...list.children].forEach(el => el.classList.toggle('is-sel', el.dataset.value === select.value));
    };
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (!list.hidden) return close();
      const r = btn.getBoundingClientRect();
      list.style.left = r.left + 'px';
      list.style.width = r.width + 'px';
      list.style.top = (r.bottom + 4) + 'px';
      list.hidden = false;
    });
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(); }, true);
    window.addEventListener('scroll', close, true);
    sync();
    setInterval(sync, 300);
  });
}
