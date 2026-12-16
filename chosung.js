// 초성 게임 화면(chosung.html). 비밀번호 없이 열리고, 문제 목록은 공개 DB 함수 open_chosung_list 로 읽기만 한다(쓰기 없음).
//  - 처음엔 카테고리 고르기. 고르면 그 카테고리 문제만 매번 새로 섞어(Fisher–Yates) 보여 줌.
//  - 문제 화면: 처음엔 초성만, [힌트]로 힌트, [정답 확인]으로 큰 초성 글자가 그 자리에서 정답 음절로 차례로 바뀜 + 폭죽(canvas 직접 그림, 소리 없음). 문제를 넘기면 다시 가려짐. 번호는 저장하지 않음.
//  - 시험용 관측: window.__chosung(state), window.Chosung.toChosung·shuffle.

// 초성 19개. 한글 음절(U+AC00~U+D7A3)이면 (코드-0xAC00)/588 번째, 그 밖의 글자·공백은 그대로
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
function toChosung(s) {
  return Array.from(String(s == null ? '' : s).normalize('NFC'), (ch) => {
    const c = ch.codePointAt(0);
    return c >= 0xAC00 && c <= 0xD7A3 ? CHO[Math.floor((c - 0xAC00) / 588)] : ch;
  }).join('');
}
// 치우침 없는 섞기(Fisher–Yates). 새 배열을 돌려주고 원본은 안 바꿈
function shuffle(list) {
  const a = Array.from(list);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
if (typeof window !== 'undefined') window.Chosung = { toChosung, shuffle };

(() => {
  if (typeof document === 'undefined' || typeof rpc !== 'function') return; // Node 시험이거나 common.js 를 못 받음(안내는 common.js 가 띄움)

  const q = (id) => document.getElementById(id);
  const stage = q('stage'), card = q('csCard'), cats = q('csCats'), catList = q('csCatList'), catsTitle = q('csCatsTitle'), catsBack = q('csCatsBack'), stateBox = q('csState'), msg = q('csMsg');
  const count = q('csCount'), ini = q('csInitials'), hintEl = q('csHint');
  const hintBtn = q('csHintBtn'), ansBtn = q('csAnswerBtn'), prev = q('csPrev'), next = q('csNext');
  const failText = (e) => (e && e.code === 'PGRST202' ? '이 DB에는 초성 게임 기능이 아직 없어요. 진행자(개발 담당)에게 알려 주세요.' : (e && e.message) || '잠시 문제가 생겼어요.');

  let all = [], items = [], category = '', idx = 0, hintOn = false, ansOn = false, view = 'loading'; // all: 읽은 전체, items: 고른 카테고리의 섞인 문제
  let fillN = 0, fillTimer = 0; // 정답으로 바뀐 글자 수(왼쪽부터), 채우는 타이머
  const FILL_MS = 150; // 글자 하나 채우는 간격

  // 풍선·색종이(모양·움직임은 chosung.css 의 .cs-party). 폭죽이 끝나거나 멈출 때 같이 지움 → --d + --w 는 3초 안쪽
  const party = () => {
    const box = document.createElement('div'), r = (a, b) => a + Math.random() * (b - a);
    box.className = 'cs-party'; box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 18; i++) {
      const e = document.createElement('i');
      e.textContent = ['🎈', '🎊', '🎉', '✨'][i % 4];
      for (const [k, v] of [['x', `${r(2, 94)}vw`], ['s', `${r(32, 72)}px`], ['d', `${r(1.8, 2.4)}s`], ['w', `${r(0, 0.5)}s`], ['dx', `${r(-8, 8)}vw`], ['r', `${r(-40, 40)}deg`]]) e.style.setProperty(`--${k}`, v);
      box.append(e);
    }
    document.body.append(box);
  };

  // ── 폭죽: draw.js 꽃가루처럼 파티클(중력·공기 저항·회전 사각/원 조각)을 canvas 에 직접 그림. 여러 지점에서 차례로 터짐 ──
  const fx = (() => {
    const cv = q('csFx'), g = cv.getContext && cv.getContext('2d');
    const COLORS = ['#a78bfa', '#fbbf24', '#4ade80', '#f87171', '#38bdf8', '#f472b6', '#f8fafc'];
    let parts = [], plan = [], ttl = 1.9, t0 = 0, last = 0, raf = 0;
    const active = (on) => { cv.dataset.active = on ? '1' : '0'; };
    function size() {
      const d = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(innerWidth * d); cv.height = Math.round(innerHeight * d);
      g.setTransform(d, 0, 0, d, 0, 0);
    }
    function burst(b) {
      const base = Math.floor(Math.random() * COLORS.length);
      for (let i = 0; i < b.n; i++) {
        const a = Math.random() * Math.PI * 2, v = 160 + Math.random() * 520;
        parts.push({ x: b.x * innerWidth, y: b.y * innerHeight, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, color: COLORS[(base + i) % COLORS.length],
          rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 12, w: 6 + Math.random() * 8, h: 4 + Math.random() * 6, round: Math.random() < 0.3, life: 0, ttl: ttl * (0.6 + Math.random() * 0.4) });
      }
    }
    function frame(t) {
      if (!t0) t0 = t;
      const dt = Math.min(0.05, (t - (last || t)) / 1000);
      last = t;
      while (plan.length && plan[0].at <= t - t0) burst(plan.shift());
      g.clearRect(0, 0, innerWidth, innerHeight);
      parts = parts.filter((p) => p.life < p.ttl);
      for (const p of parts) {
        p.life += dt;
        p.vy += 520 * dt; p.vx *= 1 - 0.9 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        g.save();
        g.globalAlpha = Math.min(1, (p.ttl - p.life) / 0.5);
        g.translate(p.x, p.y); g.rotate(p.rot); g.fillStyle = p.color;
        if (p.round) { g.beginPath(); g.arc(0, 0, p.h / 2 + 1, 0, 6.3); g.fill(); } else g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.life * 5)) + 1);
        g.restore();
      }
      if (parts.length || plan.length) raf = requestAnimationFrame(frame); else stop();
    }
    function stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0; parts = []; plan = []; t0 = last = 0;
      if (g) g.clearRect(0, 0, cv.width, cv.height);
      document.querySelector('.cs-party')?.remove();
      active(false);
    }
    return {
      stop,
      // 터뜨림: 평소엔 약 3초(6곳), 움직임 줄이기면 한 곳·1초 안쪽
      start() {
        if (!g) return;
        stop(); size();
        const small = reduced();
        if (!small) party();
        plan = small ? [{ at: 0, x: 0.5, y: 0.4, n: 24 }]
          : Array.from({ length: 6 }, (_, i) => ({ at: i * 220, x: 0.12 + Math.random() * 0.76, y: 0.15 + Math.random() * 0.4, n: 90 }));
        ttl = small ? 0.7 : 1.9;
        active(true);
        raf = requestAnimationFrame(frame);
      },
    };
  })();

  // ── 화면 ──
  // 한 줄에 몇 칸으로 보고 글자 크기를 정할지(길면 두세 줄). 짧으면 칸이 적어 글자가 커짐
  const linesOf = (n) => (n <= 8 ? 1 : n <= 24 ? 2 : 3);
  const colsOf = (n) => Math.max(2, Math.ceil(n / linesOf(n)));
  const hintOf = (it) => String(it.hint == null ? '' : it.hint).trim();

  function setView(v) {
    view = v;
    stage.dataset.view = v; document.body.dataset.phase = v;
    card.hidden = v !== 'quiz'; cats.hidden = v !== 'cats'; stateBox.hidden = v === 'quiz' || v === 'cats'; catsBack.hidden = v !== 'quiz';
    q('csReload').hidden = v === 'loading'; q('csToBoard').hidden = v !== 'empty';
  }

  // 정답·초성을 글자(NFC)마다 짝지음. toChosung 이 글자마다 1:1 이라 같은 인덱스끼리 맞음
  const pairOf = (it) => { const a = Array.from(String(it.answer).normalize('NFC')), c = Array.from(toChosung(it.answer)); return a.map((ch, i) => [c[i], ch]); };
  const stopFill = () => { clearInterval(fillTimer); fillTimer = 0; fillN = 0; ini.removeAttribute('aria-busy'); card.classList.remove('cs-win'); };
  // 글자마다 span(textContent 로만). 바뀌는 한글 음절 칸(.h)은 초성 단계부터 고정 폭이라 채워져도 줄바꿈·크기가 안 튐. 정답 글자는 채우는 시점에야 DOM 에 들어감
  function drawInitials(pairs) {
    ini.replaceChildren(...pairs.map(([c, a], i) => {
      const sp = document.createElement('span');
      sp.textContent = i < fillN ? a : c;
      if (c !== a) sp.className = i < fillN ? 'h f' : 'h';
      return sp;
    }));
  }
  function startFill() {
    const pairs = pairOf(items[idx]);
    if (reduced()) { fillN = pairs.length; drawInitials(pairs); card.classList.add('cs-win'); return; }
    ini.setAttribute('aria-busy', 'true'); // 낭독기가 글자마다 끊어 읽지 않고 다 채워진 뒤 한 번에 읽게
    const step = () => {
      const k = fillN;
      const same = (i) => i < pairs.length && pairs[i][0] === pairs[i][1]; // 안 바뀌는 글자(공백·영문·숫자)는 시간을 안 쓰고 건너뜀
      while (same(fillN)) fillN++;
      if (fillN < pairs.length) fillN++;
      while (same(fillN)) fillN++;
      if (fillN >= pairs.length) { fillN = pairs.length; clearInterval(fillTimer); fillTimer = 0; ini.removeAttribute('aria-busy'); card.classList.add('cs-win'); }
      for (let i = k; i < fillN; i++) if (pairs[i][0] !== pairs[i][1]) { const sp = ini.children[i]; sp.textContent = pairs[i][1]; sp.classList.add('f', 'pop'); }
    };
    step();
    if (fillN < pairs.length) fillTimer = setInterval(step, FILL_MS);
  }

  function render() {
    const it = items[idx], h = hintOf(it);
    const pairs = pairOf(it);
    count.textContent = `${idx + 1} / ${items.length}`;
    drawInitials(pairs);
    ini.style.setProperty('--cols', colsOf(pairs.length)); ini.style.setProperty('--lines', linesOf(pairs.length)); // 길면 글자를 줄여 두세 줄이 한 화면에 들어가게
    hintEl.dataset.kind = !h ? 'none' : hintOn ? 'shown' : '';
    hintEl.textContent = !h ? '이 문제는 힌트가 없어요' : hintOn ? h : '';
    hintBtn.disabled = !h;
    hintBtn.textContent = h ? '힌트' : '힌트 없음';
    prev.disabled = idx === 0;
    next.disabled = idx === items.length - 1;
  }

  // 카테고리 고르기 화면(표시 순서 = 목록에서 그 카테고리가 처음 나온 순서). 이름·문제 수는 textContent 로만
  function showCats(focus) {
    stopFill(); fx.stop();
    items = []; category = '';
    const n = new Map();
    for (const it of all) n.set(it.category, (n.get(it.category) || 0) + 1);
    catList.replaceChildren(...[...n].map(([name, c]) => {
      const b = document.createElement('button'), a = document.createElement('span'), z = document.createElement('span');
      b.type = 'button'; b.className = 'cs-cat'; b.setAttribute('data-testid', 'chosung-cat-btn');
      a.className = 'cs-cat-name'; a.textContent = name;
      z.className = 'cs-cat-n'; z.textContent = `${c}문제`;
      b.append(a, z);
      b.addEventListener('click', () => pick(name));
      return b;
    }));
    setView('cats');
    if (focus) catsTitle.focus({ preventScroll: true });
  }
  function pick(name) {
    category = name;
    items = shuffle(all.filter((it) => it.category === name)); // 고를 때마다 새로 섞음
    idx = 0; hintOn = ansOn = false; stopFill(); fx.stop();
    setView('quiz');
    render();
  }
  catsBack.addEventListener('click', () => { if (view === 'quiz') showCats(true); });

  function go(to) {
    if (view !== 'quiz' || to < 0 || to >= items.length) return;
    idx = to; hintOn = ansOn = false;
    stopFill(); fx.stop();
    render();
  }

  hintBtn.addEventListener('click', () => { if (view === 'quiz' && hintOf(items[idx])) { hintOn = true; render(); } });
  ansBtn.addEventListener('click', () => { if (view !== 'quiz') return; if (!ansOn) { ansOn = true; render(); startFill(); } fx.start(); }); // 이미 채운 뒤 또 누르면 폭죽만 다시 터뜨림
  prev.addEventListener('click', () => go(idx - 1));
  next.addEventListener('click', () => go(idx + 1));
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft') go(idx - 1); else if (e.key === 'ArrowRight') go(idx + 1);
  });

  async function load() {
    showError('');
    msg.textContent = '문제를 불러오는 중이에요…';
    setView('loading');
    try {
      const d = await rpc('open_chosung_list');
      if (!Array.isArray(d)) throw new Error('받은 내용을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      all = d.filter((it) => it && typeof it.answer === 'string' && it.answer.trim() !== '').map((it) => ({ ...it, category: String(it.category == null ? '' : it.category).trim() || '기본' }));
    } catch (e) {
      all = items = [];
      msg.textContent = '문제를 읽지 못했어요.';
      setView('error');
      showError(failText(e));
      return;
    }
    idx = 0; hintOn = ansOn = false; stopFill(); fx.stop();
    if (!all.length) { msg.textContent = '관리자 페이지에서 문제를 넣어 주세요.'; setView('empty'); return; }
    showCats(false);
  }
  q('csReload').addEventListener('click', load);

  Object.defineProperty(window, '__chosung', { // 시험용 관측(읽기 전용)
    configurable: false, enumerable: false,
    get() { return Object.freeze({ state: () => ({ view, category, order: items.map((it) => it.id), index: idx, total: items.length, hint: hintOn, answer: ansOn, filled: ansOn && !!items[idx] && fillN >= pairOf(items[idx]).length, fireworks: q('csFx').dataset.active === '1' }) }); },
  });

  load();
})();
