// 레크리에이션 발표 화면(recreation.html). 비밀번호 없이 열리고 DB 는 쓰지 않는다. 게임을 바꾸려면 아래 GAMES 만 고친다(색은 번호 순서대로).
// 키보드: →·PageDown = 다음(표지→게임1→…→게임6, 끝에서 멈춤), ←·PageUp = 이전, Esc = 표지.
(() => {
  const GAMES = [
    { name: '씽씽! 레이서', color: '#FF6B6B' },
    { name: '넣어라! 골인', color: '#FFD166' },
    { name: '칙칙폭폭 릴레이', color: '#4ECDC4' },
    { name: '캔 스트라이커', color: '#4D96FF' },
    { name: '둥실둥실 하늘위로', color: '#A66CFF' },
    { name: '3인 3색 계란판', color: '#FF9F43' },
  ];
  const $ = (s) => document.querySelector(s);
  let cur = 0; // 0 = 표지, 1..GAMES.length = 게임

  const cards = $('#rcCards');
  GAMES.forEach((g, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rc-card';
    b.style.setProperty('--c', g.color);
    b.dataset.testid = 'recreation-card-' + (i + 1);
    b.setAttribute('data-testid', 'recreation-card-' + (i + 1));
    b.dataset.game = String(i + 1);
    b.innerHTML = '<span class="rc-n" aria-hidden="true"></span><span class="rc-card-name"></span>';
    b.firstChild.textContent = i + 1;
    b.lastChild.textContent = g.name;
    b.addEventListener('click', () => show(i + 1));
    cards.appendChild(b);
  });

  function show(n) {
    cur = Math.max(0, Math.min(GAMES.length, n));
    const g = GAMES[cur - 1];
    $('#stage').dataset.view = cur ? 'game' : 'cover';
    $('#rcCover').hidden = cur !== 0;
    $('#rcGame').hidden = cur === 0;
    $('#rcBack').hidden = cur === 0;
    $('#title').textContent = cur ? g.name : '레크리에이션';
    document.title = cur ? g.name + ' · 레크리에이션' : '레크리에이션';
    if (!cur) return;
    $('#rcGame').style.setProperty('--c', g.color);
    $('#rcCount').textContent = 'GAME ' + cur + ' / ' + GAMES.length;
    $('#rcNum').textContent = cur;
    $('#rcName').textContent = g.name;
  }

  $('#rcBack').addEventListener('click', () => show(0));
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') show(cur + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') show(cur - 1);
    else if (e.key === 'Escape') show(0);
    else return;
    e.preventDefault();
  });
  show(0);
})();
