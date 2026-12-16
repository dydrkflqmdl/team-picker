// 2일차 강의 테이블 배정: open_lecture_tables 를 10초마다 읽어 테이블 카드 + "강사·스크린" 칸을 4열로 그리고, 한 화면에 들어가는 가장 큰 글자 크기를 맞춘다.
// DB 값은 모두 esc() 하고, color 는 #RGB/#RRGGBB 꼴만 style 에 넣는다. 모양이 틀린 값(배열 아님·members 없음 등)은 빈 칸으로 보고 넘어간다
(() => {
  const POLL_MS = 10000;
  const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const grid = $('#tables');
  let sig = '', ready = false, busy = false, timer = 0, introDone = false;
  const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

  // "이름 직급" → 이름은 굵게, 마지막 낱말(직급)은 작게. 글자는 그대로라 textContent 는 DB 값과 같음
  function member(s) {
    const cut = s.lastIndexOf(' ');
    return cut > 0 ? `<li><b>${esc(s.slice(0, cut))}</b> <span>${esc(s.slice(cut + 1))}</span></li>` : `<li><b>${esc(s)}</b></li>`;
  }

  function render(d) {
    const ok = !!d && typeof d === 'object' && !Array.isArray(d);
    const tables = ok && Array.isArray(d.tables) ? d.tables.filter((t) => t && typeof t === 'object') : [];
    $('#title').textContent = (ok && str(d.title)) || '강의 테이블 배정';
    $('#subtitle').textContent = (ok && str(d.subtitle)) || '';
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
    grid.style.fontSize = '';
    if (matchMedia('(max-width: 700px)').matches) return;
    const root = document.documentElement;
    const fits = () => root.scrollHeight <= root.clientHeight && [...grid.querySelectorAll('.table')].every((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth);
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
