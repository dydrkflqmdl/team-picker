// 2일차 강의 테이블 배정: open_lecture_tables 를 10초마다 읽어 테이블 카드 + "강사·스크린" 칸을 4열로 그리고, 한 화면에 들어가는 가장 큰 글자 크기를 맞춘다.
// DB 값은 모두 esc() 하고, color 는 #RGB/#RRGGBB 꼴만 style 에 넣는다. 모양이 틀린 값(배열 아님·members 없음 등)은 빈 칸으로 보고 넘어간다
(() => {
  const POLL_MS = 10000;
  const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const grid = $('#tables'), lay = $('#layout');
  let view = 'teams';
  let sig = '', ready = false, busy = false, timer = 0, introDone = false;
  const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

  // "이름 직급" → 이름은 굵게, 마지막 낱말(직급)은 작게. 글자는 그대로라 textContent 는 DB 값과 같음
  function member(s) {
    const cut = s.lastIndexOf(' ');
    return cut > 0 ? `<li><b>${esc(s.slice(0, cut))}</b> <span>${esc(s.slice(cut + 1))}</span></li>` : `<li><b>${esc(s)}</b></li>`;
  }

  // 배치도의 테이블 하나: 번호·부서 아래 세로로 긴 책상 둘(앞 절반 ceil 명이 첫 책상)
  function desks(t) {
    const color = HEX.test(str(t.color)) ? ` style="--c:${str(t.color)}"` : '';
    const people = Array.isArray(t.members) ? t.members.map(str).filter(Boolean) : [];
    const half = Math.ceil(people.length / 2);
    const desk = (a) => `<div class="desk"><ul>${a.map(member).join('')}</ul></div>`;
    return `<article class="lt"${color}><h2 class="no">${esc(str(t.no))}</h2><p class="dept">${esc(str(t.dept))}</p>${desk(people.slice(0, half))}${desk(people.slice(half))}</article>`;
  }

  function render(d) {
    const ok = !!d && typeof d === 'object' && !Array.isArray(d);
    const tables = ok && Array.isArray(d.tables) ? d.tables.filter((t) => t && typeof t === 'object') : [];
    $('#title').textContent = (ok && str(d.title)) || '강의 테이블 배정';
    $('#subtitle').textContent = (ok && str(d.subtitle)) || '';
    lay.className = tables.length ? '' : 'none';
    lay.innerHTML = tables.length ? `<div class="screen">${esc((ok && str(d.stage)) || '스크린')}</div>`
      + [tables.slice(0, 3), tables.slice(3)].map((r, k) => (r.length ? `<div class="row r${k + 1}">${r.map(desks).join('')}</div>` : '')).join('')
      : '<p class="empty">아직 배정표가 없습니다</p>';
    if (!tables.length) {
      grid.className = 'none';
      grid.innerHTML = '<p class="empty">아직 배정표가 없습니다</p>';
    } else {
      const cards = tables.map((t, i) => {
        const color = HEX.test(str(t.color)) ? `--c:${str(t.color)};` : '';
        const people = Array.isArray(t.members) ? t.members.map(str).filter(Boolean) : [];
        return `<article class="table" style="${color}--i:${i}"><div class="head"><h2 class="no">${esc(str(t.no))}</h2><p class="dept">${esc(str(t.dept))}</p></div>`
          + `<ul>${people.map(member).join('')}</ul></article>`;
      });
      cards.push(`<article class="table stage" style="--i:${tables.length}"><div class="stage-icon" aria-hidden="true">🎤</div><h2 class="stage-name">${esc((ok && str(d.stage)) || '강사·스크린')}</h2></article>`);
      grid.className = '';
      grid.style.setProperty('--rows', Math.ceil(cards.length / 4));
      grid.innerHTML = cards.join('');
      // 등장 연출은 처음 그릴 때 한 번만(내용이 바뀌어 다시 그려도 반복하지 않음)
      if (!introDone) { introDone = true; setTimeout(() => document.body.classList.remove('intro'), 2500); }
    }
    fit();
  }

  // 스크롤 없이, 어떤 카드도 내용이 넘치지 않는 가장 큰 글자 크기를 찾음. 휴대전화 폭은 CSS 의 고정 크기로 두고 세로 스크롤
  function fit() {
    if (view === 'layout') return fitBox(lay, '.lt');
    fitBox(grid, '.table');
  }
  function fitBox(grid, sel) {
    grid.style.fontSize = '';
    if (matchMedia('(max-width: 700px)').matches) return;
    const root = document.documentElement;
    const fits = () => root.scrollHeight <= root.clientHeight && [...grid.querySelectorAll(sel)].every((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth);
    let lo = 8, hi = Math.max(lo, Math.round(innerHeight / 16));
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      grid.style.fontSize = `${mid}px`;
      if (fits()) lo = mid; else hi = mid - 1;
    }
    grid.style.fontSize = `${lo}px`;
  }

  // 10초마다. 앞 요청이 끝난 뒤에 다음을 예약하고(겹치지 않음), 숨은 탭에서는 첫 읽기 전이 아니면 쉼. 내용이 같으면 다시 그리지 않음
  async function tick() {
    clearTimeout(timer);
    if (busy) return;
    busy = true;
    if (!document.hidden || !ready) {
      try {
        const data = await rpc('open_lecture_tables');
        const next = JSON.stringify(data ?? null);
        const hadError = $('#error').textContent !== '';
        showError('');
        $('#loading').hidden = true;
        ready = true;
        if (next !== sig) { render(data); sig = next; } else if (hadError) fit();
      } catch (e) {
        $('#loading').hidden = true;
        showError(ready ? '연결이 불안정해요. 마지막으로 받은 배정표예요. 자동으로 다시 시도해요.' : `배정표를 불러오지 못했어요. 자동으로 다시 시도해요. ${e.message}`);
        fit();
      }
    }
    busy = false;
    timer = setTimeout(tick, POLL_MS);
  }
  // 탭: 팀 배정 / 배치도. 해시 #layout 이면 배치도, 보기 하나만 보임
  const tabs = { teams: $('#tabTeams'), layout: $('#tabLayout') };
  function show(v, hash) {
    view = v;
    grid.hidden = v !== 'teams';
    lay.hidden = v !== 'layout';
    for (const k in tabs) { tabs[k].setAttribute('aria-selected', String(k === v)); tabs[k].tabIndex = k === v ? 0 : -1; }
    if (hash) history.replaceState(null, '', v === 'layout' ? '#layout' : location.pathname + location.search);
    fit();
  }
  const fromHash = () => show(location.hash === '#layout' ? 'layout' : 'teams');
  tabs.teams.addEventListener('click', () => show('teams', true));
  tabs.layout.addEventListener('click', () => show('layout', true));
  $('.tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const v = view === 'teams' ? 'layout' : 'teams';
    show(v, true);
    tabs[v].focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(input|textarea|select)$/i.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'l') show('layout', true); else if (k === 't') show('teams', true);
  });
  addEventListener('hashchange', fromHash);
  fromHash();

  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  addEventListener('resize', fit);

  const root = document.documentElement;
  const fsBtn = $('#fsBtn');
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  fsBtn.hidden = !(root.requestFullscreen || root.webkitRequestFullscreen);
  fsBtn.addEventListener('click', () => {
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
  });
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(ev, () => { fsBtn.textContent = fsElement() ? '전체 화면 끝내기' : '⛶ 전체 화면'; fit(); });
  }

  // 장식: 색종이가 처음에 한 번 떨어져 화면 곳곳에 내려앉음(글자 뒤, 누르기를 안 막음). 움직임 줄이기면 떨어지지 않고 그 자리에(CSS)
  const COLORS = ['#ef4444', '#facc15', '#a3e635', '#16a34a', '#38bdf8', '#f472b6', '#a78bfa', '#fb923c'];
  for (let i = 0; i < 44; i++) {
    const p = document.createElement('i');
    if (i % 3 === 0) p.className = 'dot';
    p.style.cssText = `left:${(Math.random() * 98).toFixed(1)}%;top:${(Math.random() * 96).toFixed(1)}%;background:${COLORS[i % COLORS.length]};`
      + `--r:${Math.random() * 360 | 0}deg;--d:${(1.4 + Math.random() * 1.4).toFixed(2)}s;--w:${(Math.random() * .9).toFixed(2)}s`;
    $('#deco').append(p);
  }

  tick();
})();
