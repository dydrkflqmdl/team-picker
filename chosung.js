// 초성 게임 화면(chosung.html). 비밀번호 없이 열리고, 문제 목록은 공개 DB 함수 open_chosung_list 로 읽기만 한다(쓰기 없음).
//  - 처음엔 초성만, [힌트]로 힌트, [정답 확인]으로 정답 + 폭죽(canvas 직접 그림, 소리 없음). 문제를 넘기면 다시 가려짐. 번호는 저장하지 않음.
//  - 시험용 관측: window.__chosung(state), window.Chosung.toChosung.

// 초성 19개. 한글 음절(U+AC00~U+D7A3)이면 (코드-0xAC00)/588 번째, 그 밖의 글자·공백은 그대로
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
function toChosung(s) {
  return Array.from(String(s == null ? '' : s).normalize('NFC'), (ch) => {
    const c = ch.codePointAt(0);
    return c >= 0xAC00 && c <= 0xD7A3 ? CHO[Math.floor((c - 0xAC00) / 588)] : ch;
  }).join('');
}
if (typeof window !== 'undefined') window.Chosung = { toChosung };

(() => {
  if (typeof document === 'undefined' || typeof rpc !== 'function') return; // Node 시험이거나 common.js 를 못 받음(안내는 common.js 가 띄움)

  const q = (id) => document.getElementById(id);
  const stage = q('stage'), card = q('csCard'), stateBox = q('csState'), msg = q('csMsg');
  const count = q('csCount'), ini = q('csInitials'), hintEl = q('csHint'), ansEl = q('csAnswer');
  const hintBtn = q('csHintBtn'), ansBtn = q('csAnswerBtn'), prev = q('csPrev'), next = q('csNext');
  const failText = (e) => (e && e.code === 'PGRST202' ? '이 DB에는 초성 게임 기능이 아직 없어요. 진행자(개발 담당)에게 알려 주세요.' : (e && e.message) || '잠시 문제가 생겼어요.');

  let items = [], idx = 0, hintOn = false, ansOn = false, view = 'loading';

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
      active(false);
    }
    return {
      stop,
      // 터뜨림: 평소엔 약 3초(6곳), 움직임 줄이기면 한 곳·1초 안쪽
      start() {
        if (!g) return;
        stop(); size();
        const small = reduced();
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
    card.hidden = v !== 'quiz'; stateBox.hidden = v === 'quiz';
    q('csReload').hidden = v === 'loading'; q('csToBoard').hidden = v !== 'empty';
  }

  function render() {
    const it = items[idx], h = hintOf(it);
    const chars = Array.from(String(it.answer).normalize('NFC')).length;
    count.textContent = `${idx + 1} / ${items.length}`;
    ini.textContent = toChosung(it.answer);
    for (const el of [ini, ansEl]) { el.style.setProperty('--cols', colsOf(chars)); el.style.setProperty('--lines', linesOf(chars)); } // 길면 글자를 줄여 두세 줄이 한 화면에 들어가게
    ansEl.textContent = ansOn ? String(it.answer) : '';
    hintEl.dataset.kind = !h ? 'none' : hintOn ? 'shown' : '';
    hintEl.textContent = !h ? '이 문제는 힌트가 없어요' : hintOn ? h : '';
    hintBtn.disabled = !h;
    hintBtn.textContent = h ? '힌트' : '힌트 없음';
    prev.disabled = idx === 0;
    next.disabled = idx === items.length - 1;
  }

  function go(to) {
    if (view !== 'quiz' || to < 0 || to >= items.length) return;
    idx = to; hintOn = ansOn = false;
    fx.stop();
    render();
  }

  hintBtn.addEventListener('click', () => { if (view === 'quiz' && hintOf(items[idx])) { hintOn = true; render(); } });
  ansBtn.addEventListener('click', () => { if (view !== 'quiz') return; ansOn = true; render(); fx.start(); }); // 이미 나온 뒤 또 누르면 폭죽을 다시 터뜨림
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
      items = d.filter((it) => it && typeof it.answer === 'string' && it.answer.trim() !== '');
    } catch (e) {
      items = [];
      msg.textContent = '문제를 읽지 못했어요.';
      setView('error');
      showError(failText(e));
      return;
    }
    idx = 0; hintOn = ansOn = false; fx.stop();
    if (!items.length) { msg.textContent = '관리자 페이지에서 문제를 넣어 주세요.'; setView('empty'); return; }
    setView('quiz');
    render();
  }
  q('csReload').addEventListener('click', load);

  Object.defineProperty(window, '__chosung', { // 시험용 관측(읽기 전용)
    configurable: false, enumerable: false,
    get() { return Object.freeze({ state: () => ({ view, index: idx, total: items.length, hint: hintOn, answer: ansOn, fireworks: q('csFx').dataset.active === '1' }) }); },
  });

  load();
})();
