// Pencere zaten açıksa kapat, kapalıysa aç (Toggle mantığı)
let panelCleanup = null;
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "toggle_panel") {
    const existingPanel = document.getElementById('tavla-yardim-penceresi');
    if (existingPanel) {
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
    `<span style="background:#232a3d;border:1px solid #2e3650;border-radius:6px;padding:2px 8px;color:${accent || '#9aa4bd'};font-size:11px;">${label} <b>${value}</b></span>`;

  function resultCard(title, big, chipsHtml) {
    return `<div style="background:linear-gradient(135deg,#1e2436,#181d2c);border:1px solid #2b3250;border-radius:12px;padding:12px 14px;box-shadow:inset 0 1px 0 #ffffff10;">
      <div style="font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#7f8aa3;margin-bottom:3px;">${title}</div>
      <div style="font-size:20px;font-weight:800;color:#e8f5a0;line-height:1.2;margin-bottom:7px;">${big}</div>
      ${chipsHtml ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">${chipsHtml}</div>` : ''}
    </div>`;
  }

  function renderGnubgResult(res) {
    if (res.action === 'play') {
      const moves = res.data || [];
      if (!moves.length) return '<span style="color:#aaa">Hamle bulunamadi.</span>';
      const best = moves[0];
      lastMovePlain = best.move;
      const winPct = best.eval && best.eval[0] != null ? Math.round(best.eval[0] * 100) : null;
      lastWinPct = winPct;
      const moveLines = best.move.split(/\s+/).map((m, i) => `<div><span style="color:#7f8aa3;">${i + 1}.</span> ${m}</div>`).join('');
      return resultCard(
        'En İyi Hamle',
        moveLines,
        chip('Equity', best.equity[0].toFixed(3), '#e8f5a0') +
        (winPct != null ? chip('Kazanma', '%' + winPct) : '') +
        (best.equity[1] != null ? chip('Cubeless', best.equity[1].toFixed(3)) : '')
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
        chips += chip(labels[i], eq[i].toFixed(3), i === bestIdx ? '#e8f5a0' : '#9aa4bd');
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
    width: savedState ? savedState.width : '360px',
    minWidth: '300px',
    height: savedState ? savedState.height : 'auto',
    maxHeight: '85vh',
    boxSizing: 'border-box',
    color: '#e8ecf8', background: '#141824', border: '1px solid #2b3250',
    borderRadius: '14px', boxShadow: '0 12px 40px #000a, 0 0 0 1px #ffffff08', font: '12.5px/1.5 system-ui,sans-serif',
    zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', overflow: 'hidden'
  });

  const header = document.createElement('div');
  header.innerHTML = '<span style="display:flex;align-items:center;gap:7px;"><span style="width:8px;height:8px;border-radius:50%;background:#d5fa79;box-shadow:0 0 8px #d5fa7988;"></span>Tavla Analiz <span style="color:#5b6478;font-weight:400;font-size:11px;">⋮⋮</span></span>';
  header.style.cssText = 'padding:10px 14px;background:linear-gradient(180deg,#232a40,#1d2334);font-weight:600;cursor:grab;user-select:none;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #2b3250;border-radius:14px 14px 0 0;flex-shrink:0;';

  const headerBtns = document.createElement('div');
  headerBtns.style.cssText = 'display:flex;gap:4px;align-items:center;margin-left:auto;';
  headerBtns.addEventListener('pointerdown', e => e.stopPropagation());

  const body = document.createElement('div');
  body.style.cssText = 'padding:11px 13px; overflow-y: auto; overflow-x: hidden; flex-grow: 1; min-width: 0;';
  
  const buttons = document.createElement('div');
  buttons.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;';
  
  const depthSelect = document.createElement('select');
  depthSelect.innerHTML = '<option value="1">Hızlı</option><option value="2">Dengeli</option><option value="3" selected>Derin — En Güçlü</option>';
  depthSelect.style.cssText = 'padding:8px 6px;border:1px solid #2e3650;border-radius:8px;background:#232a3d;color:#cfd6ea;font-weight:600;cursor:pointer;font-size:12px;max-width:100%;';
  depthSelect.title = 'Analiz derinliği';
  const savedDepth = localStorage.getItem('tavlaDepth');
  if (savedDepth) depthSelect.value = savedDepth;
  depthSelect.onchange = () => localStorage.setItem('tavlaDepth', depthSelect.value);

  const analyzeButton = document.createElement('button');
  analyzeButton.textContent = 'En İyi Hamleyi Analiz Et';
  analyzeButton.style.cssText = 'padding:8px 10px;cursor:pointer;border:0;border-radius:8px;font-weight:700;background:linear-gradient(180deg,#e4ff8f,#c8ec5e);color:#141824;flex:1 1 130px;min-width:0;font-size:12px;box-shadow:0 2px 10px #d5fa7933;';

  const autoButton = document.createElement('button');
  autoButton.textContent = 'Otomatik: Kapalı';
  autoButton.title = 'Sıra sana geldiğinde otomatik analiz et';
  autoButton.style.cssText = 'padding:8px 9px;cursor:pointer;border:1px solid #2e3650;border-radius:8px;background:#232a3d;color:#8b95ad;font-weight:700;font-size:11.5px;white-space:nowrap;max-width:100%;';

  const userSideSelect = document.createElement('select');
  userSideSelect.innerHTML = '<option value="white" selected>Alt</option><option value="black">Üst</option>';
  userSideSelect.title = 'Senin oynadığın taraf (koltuk)';
  userSideSelect.style.cssText = 'padding:8px 4px;border:1px solid #2e3650;border-radius:8px;background:#232a3d;color:#cfd6ea;font-weight:600;cursor:pointer;font-size:11.5px;max-width:100%;';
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
  playDelayInput.style.cssText = 'width:52px;padding:8px 4px;border:1px solid #2e3650;border-radius:8px;background:#232a3d;color:#cfd6ea;font-weight:700;font-size:11.5px;text-align:center;';
  playDelayInput.addEventListener('change', () => {
    let v = parseFloat(playDelayInput.value);
    if (isNaN(v) || v < 0) v = 0;
    if (v > 120) v = 120;
    playDelayInput.value = v;
    localStorage.setItem('tavlaPlayDelay', String(v));
  });

  const autoPlayButton = document.createElement('button');
  autoPlayButton.textContent = 'Oto Oyna: Kapalı';
  autoPlayButton.title = 'Analiz edilen hamleyi otomatik olarak tahtada oynar';
  autoPlayButton.style.cssText = 'padding:8px 9px;cursor:pointer;border:1px solid #2e3650;border-radius:8px;background:#232a3d;color:#8b95ad;font-weight:700;font-size:11.5px;white-space:nowrap;max-width:100%;';

  const miniButton = document.createElement('button');
  miniButton.textContent = '▣';
  miniButton.title = 'Mini pencere (sadece hamle)';
  miniButton.style.cssText = 'padding:3px 9px;cursor:pointer;border:1px solid #2e3650;border-radius:6px;background:#232a3d;color:#8b95ad;font-size:12px;line-height:1;';

  const closeButton = document.createElement('button');
  closeButton.textContent = '✕';
  closeButton.title = 'Kapat';
  closeButton.style.cssText = 'padding:3px 9px;cursor:pointer;border:1px solid #2e3650;border-radius:6px;background:#232a3d;color:#8b95ad;font-size:12px;line-height:1;';
  headerBtns.append(miniButton, closeButton);
  header.appendChild(headerBtns);

  const output = document.createElement('div');
  output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;overflow-x:hidden;line-height:1.55;font-size:12.5px;min-width:0;';
  output.innerHTML = '<div style="text-align:center;color:#5b6478;padding:14px 6px;">Analiz için butona bas</div>';

  // mini mod gorunumu: sadece son hamleyi gosterir
  const miniBox = document.createElement('div');
  miniBox.style.cssText = 'display:none;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:9px 4px;flex-grow:1;';
  miniBox.innerHTML = `<div id="tavla-mini-move" style="font-size:15px;font-weight:800;color:#e8f5a0;text-align:center;line-height:1.25;white-space:pre-line;user-select:none;"></div>` +
    `<button id="tavla-mini-expand" title="Tam pencere" style="width:24px;height:24px;border:1px solid #2e3650;border-radius:6px;background:#232a3d;color:#8b95ad;cursor:pointer;font-size:12px;line-height:1;padding:0;">⤢</button>`;
  
  buttons.append(depthSelect, autoButton, autoPlayButton, playDelayInput, userSideSelect, analyzeButton);
  body.append(buttons, output);
  panel.append(header, body, miniBox);
  document.body.append(panel);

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
    html += `<div style="margin-top:10px;font-size:10px;color:#666;word-break:break-all;">XGID: ${xgid}</div>`;
    return html;
  }

  analyzeButton.onclick = async () => {
    output.innerHTML = '<span style="color:#ffd966">GnuBG motoru yükleniyor / analiz yapılıyor...</span>';
    analyzeButton.disabled = true;
    analyzeButton.style.background = '#888';

    try {
      const board = readBoardAny();
      output.innerHTML = await runGnubgAnalysis(board);
    } catch (error) {
      if (error.message.includes("İki zar okunamadı") || error.message.includes("zar")) {
        output.innerHTML = `<span style="color:#ffd966;font-weight:bold;">⚠️ Zar Bulunamadı!</span><br>Lütfen zarların ekranda göründüğü bir anda analiz yap.`;
        return;
      }
      // GnuBG yuklenemediyse eski yerel motorla devam et
      output.innerHTML = `<span style="color:#ffd966">GnuBG hatası (${error.message}). Yerel motor deneniyor...</span>`;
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
              best.moves.map((m, i) => `<div><span style="color:#7f8aa3;">${i + 1}.</span> ${m.from} → ${m.to}</div>`).join('')
            ) + `<div style="margin-top:6px;font-size:10px;color:#a33;">GnuBG hatası: ${error.message}</div>`;
          }
        } catch (e2) {
          output.innerHTML = `<span style="color:#ff6b6b">Hata: ${e2.message}<br><span style="font-size:10px;color:#a33">GnuBG: ${error.message}</span></span>`;
        } finally {
          analyzeButton.disabled = false;
          analyzeButton.style.background = '#d5fa79';
        }
      }, 50);
      return;
    } finally {
      analyzeButton.disabled = false;
      analyzeButton.style.background = '#d5fa79';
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
    output.innerHTML = '<span style="color:#ffd966">Sıra sana geldi — analiz yapılıyor...</span>';
    runGnubgAnalysis(board)
      .then(html => { output.innerHTML = html; })
      .catch(e => { output.innerHTML = `<span style="color:#ff6b6b">Otomatik analiz hatası: ${e.message}</span>`; })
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
    output.innerHTML = '<span style="color:#ffd966">Sıra sana geldi — analiz yapılıyor...</span>';
    try {
      output.innerHTML = await runGnubgAnalysis(board);
    } catch (e) {
      output.innerHTML = `<span style="color:#ff6b6b">Otomatik analiz hatası: ${e.message}</span>`;
    } finally {
      autoBusy = false;
    }
  }

  function setAuto(on) {
    autoEnabled = on;
    autoButton.textContent = on ? 'Otomatik: Açık' : 'Otomatik: Kapalı';
    autoButton.style.background = on ? 'linear-gradient(180deg,#e4ff8f,#c8ec5e)' : '#232a3d';
    autoButton.style.color = on ? '#141824' : '#8b95ad';
    autoButton.style.borderColor = on ? '#c8ec5e' : '#2e3650';
    if (on) {
      autoPrevMyTurn = false;
      autoAnalyzed = false;
      if (!autoTimer) autoTimer = setInterval(autoTick, 600);
      if (output.innerHTML.includes('butona bas')) {
        output.innerHTML = '<div style="text-align:center;color:#7f8aa3;padding:10px 6px;">Otomatik algılama açık — sıra sana gelince analiz yapılacak</div>';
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
    autoPlayButton.textContent = autoPlayOn ? 'Oto Oyna: Açık' : 'Oto Oyna: Kapalı';
    autoPlayButton.style.background = autoPlayOn ? 'linear-gradient(180deg,#e4ff8f,#c8ec5e)' : '#232a3d';
    autoPlayButton.style.color = autoPlayOn ? '#141824' : '#8b95ad';
    autoPlayButton.style.borderColor = autoPlayOn ? '#c8ec5e' : '#2e3650';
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
        output.innerHTML += `<div style="margin-top:8px;color:#ffd966;font-size:11px;">Oto-oynama: ${token} uygulanamadı (taş/hedef bulunamadı)</div>`;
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
    const moveHtml = lastMovePlain ? lastMovePlain.split(/\s+/).map(m => `<div>${m}</div>`).join('') : '<div>—</div>';
    const pctHtml = lastWinPct != null ? `<div style="font-size:10px;color:#7f8aa3;font-weight:600;margin-top:2px;">%${lastWinPct} kazanma</div>` : '';
    miniMoveEl.innerHTML = moveHtml + pctHtml;
  }

  function setMini(on) {
    if (miniMode === on) { updateMini(); return; }
    miniMode = on;
    localStorage.setItem('tavlaMiniMode', on ? '1' : '0');
    miniButton.style.background = on ? 'linear-gradient(180deg,#e4ff8f,#c8ec5e)' : '#232a3d';
    miniButton.style.color = on ? '#141824' : '#8b95ad';
    miniButton.style.borderColor = on ? '#c8ec5e' : '#2e3650';
    if (on) {
      preMini = { width: panel.style.width, height: panel.style.height, minWidth: panel.style.minWidth };
      header.style.display = 'none';
      body.style.display = 'none';
      miniBox.style.display = 'flex';
      panel.style.minWidth = '0px';
      panel.style.width = '96px';
      panel.style.height = 'auto';
      panel.style.maxHeight = 'none';
      updateMini();
    } else {
      header.style.display = '';
      body.style.display = '';
      miniBox.style.display = 'none';
      panel.style.minWidth = preMini ? preMini.minWidth : '300px';
      if (preMini) {
        panel.style.width = preMini.width || '360px';
        panel.style.height = preMini.height || 'auto';
        preMini = null;
      }
      panel.style.maxHeight = '85vh';
    }
  }

  miniButton.onclick = () => setMini(!miniMode);
  miniExpandBtn.addEventListener('pointerdown', e => e.stopPropagation());
  miniExpandBtn.onclick = () => setMini(false);

  // otomatik mod varsayilan acik (kayitli tercih varsa ona gore)
  setAuto(localStorage.getItem('tavlaAutoEnabled') !== '0');
  if (localStorage.getItem('tavlaMiniMode') === '1') setMini(true);

  panelCleanup = () => { if (autoTimer) clearInterval(autoTimer); stopConfirmWatch(); };

  closeButton.onclick = () => { if (autoTimer) clearInterval(autoTimer); stopConfirmWatch(); panel.remove(); panelCleanup = null; };
}