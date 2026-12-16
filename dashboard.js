// 팀·방 대시보드: open_draw_people 을 5초마다 읽어 팀 4칸·방 7칸을 그리고, 한 화면에 들어가는 가장 큰 글자 크기를 맞춘다
(() => {
  const POLL_MS = 5000;
  const board = $('#board');
  let sig = '', ready = false, busy = false, timer = 0, introDone = false;

  function section(title, people, keys, labels, field, unassigned, cls) {
    const seen = new Map(); // 같은 이름(앞뒤 공백 무시)이면 부서를 붙임
    for (const p of people) seen.set(p.name.trim(), (seen.get(p.name.trim()) || 0) + 1);
    const cards = keys.map((k, i) => {
      const list = people.filter((p) => p[field] === k).sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.dept.localeCompare(b.dept, 'ko'));
      const items = list.map((p) => {
        const dept = seen.get(p.name.trim()) > 1 ? p.dept : '';
        return `<li${(p.name + dept).length > 7 ? ' class="long"' : ''}>${esc(p.name)}${dept ? `<small>(${esc(dept)})</small>` : ''}</li>`;
      }).join('');
      // 인원이 많은 칸은 넓게(한 곳에 몰려도 글자가 덜 작아짐)
      return `<article class="group" data-key="${k}" style="flex:${Math.max(list.length, 4)} 1 0;--i:${i}"><h3 class="${cls(k)}">${labels[k]} <span>${list.length}명</span></h3><ul>${items}</ul></article>`;
    }).join('');
    return `<section data-field="${field}"><h2>${title}${unassigned ? `<small>미배정 ${unassigned}명</small>` : ''}</h2><div class="cards">${cards}</div></section>`;
  }

  function render(people) {
    board.innerHTML = section('레크리에이션 팀', people, TEAM_KEYS, TEAMS, 'team', people.filter((p) => !p.team && !p.team_excluded).length, (k) => `team-${k}`)
      + section('방', people, ROOM_KEYS, ROOMS, 'room', people.filter((p) => !p.room).length, () => '');
    // 등장 연출은 처음 그릴 때 한 번만(5초 갱신으로 다시 그려도 반복하지 않음)
    if (!introDone) { introDone = true; setTimeout(() => document.body.classList.remove('intro'), 2500); }
    fit();
  }

  // 스크롤 없이, 어떤 이름도 칸 밖으로 안 나가는 가장 큰 글자 크기를 찾음. 휴대전화 폭은 CSS 의 고정 크기로 두고 세로 스크롤
  function fit() {
    board.style.fontSize = '';
    if (matchMedia('(max-width: 700px)').matches) return;
    const root = document.documentElement;
    const fits = () => root.scrollHeight <= root.clientHeight && [...board.querySelectorAll('.cards, .group ul, .group h3')].every((e) => e.scrollWidth <= e.clientWidth);
    let lo = 8, hi = Math.max(lo, Math.round(innerHeight / 24));
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      board.style.fontSize = `${mid}px`;
      if (fits()) lo = mid; else hi = mid - 1;
    }
    board.style.fontSize = `${lo}px`;
  }

  // 5초마다. 앞 요청이 끝난 뒤에 다음을 예약하고(겹치지 않음), 숨은 탭에서는 첫 읽기 전이 아니면 쉼
  async function tick() {
    clearTimeout(timer);
    if (busy) return;
    busy = true;
    if (!document.hidden || !ready) {
      try {
        const { people } = await rpc('open_draw_people');
        const next = JSON.stringify(people);
        const hadError = $('#error').textContent !== '';
        showError('');
        $('#loading').hidden = true;
        ready = true;
        if (next !== sig) { render(people); sig = next; } else if (hadError) fit();
      } catch (e) {
        $('#loading').hidden = true;
        showError(ready ? '연결이 불안정해요. 마지막으로 받은 명단이에요. 자동으로 다시 시도해요.' : `명단을 불러오지 못했어요. 자동으로 다시 시도해요. ${e.message}`);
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
