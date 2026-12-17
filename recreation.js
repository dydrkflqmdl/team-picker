// 레크리에이션 발표 화면(recreation.html). 비밀번호 없이 열리고 DB 는 쓰지 않는다. 게임을 바꾸려면 아래 GAMES 만 고친다(색은 번호 순서대로).
// 게임을 누르면 먼저 제목 화면, 제목 화면을 한 번 더 누르면 영상(영상이 연결된 게임만).
// 키보드: →·PageDown = 다음(표지→게임1→…→게임6, 끝에서 멈춤), ←·PageUp = 이전, Esc = 표지, Space = 영상 재생/멈춤(영상이 있을 때만).
// 영상: 표지에서 폴더(크롬 showDirectoryPicker, 핸들은 IndexedDB 에 저장) 또는 파일 여러 개를 골라 게임 이름과 맞는 파일만 연결한다. 영상 자체는 저장소·사이트에 없다.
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
    stopVideo();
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
    playVideo(cur);
  }

  $('#rcBack').addEventListener('click', () => show(0));
  // 영상 연결: 파일 이름과 게임 이름을 NFC·공백·기호·확장자 제거·소문자로 맞춰 비교(macOS 파일 이름은 NFD 일 수 있음)
  const norm = (s) => s.normalize('NFC').replace(/\.[^.\\/]+$/, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name);
  const gkey = (g) => g.name.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const files = new Map(); // 게임 번호(1..) → File
  const vid = $('#rcVideo'), vErr = $('#rcVideoError'), toggle = $('#rcToggle');
  let vurl = '', picked = false, failed = false;

  function setStatus() {
    const st = $('#rcVideoStatus');
    if (!picked) { st.textContent = '영상 폴더를 고르면 게임 화면에서 영상이 재생돼요'; return; }
    const miss = GAMES.filter((_, i) => !files.has(i + 1)).map((g) => g.name);
    st.textContent = '영상 ' + files.size + '/' + GAMES.length + (miss.length ? ' · 없음: ' + miss.join(', ') : '');
  }
  function connect(list) {
    picked = true;
    files.clear();
    for (const f of list) {
      if (!isVideo(f)) continue;
      const i = GAMES.findIndex((g) => gkey(g) === norm(f.name));
      if (i >= 0 && !files.has(i + 1)) files.set(i + 1, f);
    }
    setStatus();
  }
  function stopVideo() {
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
    if (vurl) URL.revokeObjectURL(vurl);
    vurl = '';
    failed = false;
    vid.hidden = true;
    vErr.hidden = true;
    toggle.hidden = true;
  }
  function showVideo(on) {
    vid.hidden = !on;
    if (on) vid.play().catch(() => {}); // 자동 재생이 막히면 controls 의 재생 단추로
    else vid.pause();
    toggle.textContent = on ? '제목 화면' : '영상 보기';
  }
  function playVideo(n) {
    const f = files.get(n);
    if (!f) return;
    vurl = URL.createObjectURL(f);
    vid.src = vurl;
    toggle.hidden = false;
    showVideo(false); // 사용자님 결정: 처음엔 제목 화면만, 한 번 더 누르면(제목 화면 클릭·'영상 보기'·Space) 영상 재생
  }
  vid.addEventListener('error', () => {
    if (!vid.getAttribute('src')) return;
    failed = true;
    vErr.hidden = false;
    toggle.hidden = true;
    vid.hidden = true; // 제목 화면은 그대로 보임
  });
  toggle.addEventListener('click', () => showVideo(vid.hidden));
  // 제목 화면을 한 번 더 누르면 영상 재생(영상이 보이는 동안은 video 가 덮고 있어 여기로 오지 않음)
  $('#rcGame').addEventListener('click', () => { if (vid.getAttribute('src') && !failed && vid.hidden) showVideo(true); });

  // 폴더 핸들은 IndexedDB 에 보관(다음 새로고침 뒤 버튼 한 번으로 권한만 다시 확인)
  const idb = (mode, fn) => new Promise((ok, no) => {
    const r = indexedDB.open('recreation', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const q = fn(r.result.transaction('kv', mode).objectStore('kv'));
      q.onsuccess = () => ok(q.result);
      q.onerror = () => no(q.error);
    };
  });
  async function readDir(dir) {
    const list = [];
    for await (const [name, h] of dir.entries()) if (h.kind === 'file' && /\.(mp4|m4v|mov|webm)$/i.test(name)) list.push(await h.getFile());
    connect(list);
  }
  const hasPicker = typeof window.showDirectoryPicker === 'function';
  let saved = null;
  const pick = $('#rcPick');
  async function init() {
    if (!hasPicker) { pick.textContent = '영상 파일 고르기'; return; }
    try { saved = await idb('readonly', (s) => s.get('dir')); } catch { saved = null; }
    if (saved) {
      pick.textContent = '영상 폴더 다시 연결';
      try { if (await saved.queryPermission({ mode: 'read' }) === 'granted') await readDir(saved); } catch { /* 버튼으로 다시 */ }
    }
  }
  pick.addEventListener('click', async () => {
    if (!hasPicker) { $('#rcFiles').click(); return; }
    try {
      if (saved && await saved.requestPermission({ mode: 'read' }) === 'granted') { await readDir(saved); return; }
      saved = await window.showDirectoryPicker({ mode: 'read' });
      await idb('readwrite', (s) => s.put(saved, 'dir')).catch(() => {});
      pick.textContent = '영상 폴더 다시 연결';
      await readDir(saved);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      saved = null; // 폴더가 사라졌거나 권한이 거부됨 → 다음 클릭에 새로 고르기
      $('#rcVideoStatus').textContent = '영상 폴더를 열 수 없어요. 다시 골라 주세요';
    }
  });
  $('#rcFiles').addEventListener('change', (e) => { connect([...e.target.files]); e.target.value = ''; });
  setStatus();
  init();

  // Space: 영상이 있을 때만 가로챈다. video controls 가 같은 키를 또 처리해 이중 재생/멈춤이 되지 않게
  // capture 단계에서 keydown·keyup 을 모두 끊는다(화살표는 건드리지 않아 그대로 document 에서 처리).
  const isSpace = (e) => e.key === ' ' || e.code === 'Space';
  const videoOn = () => cur && vid.getAttribute('src') && !failed;
  document.addEventListener('keyup', (e) => {
    if (isSpace(e) && videoOn()) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !isSpace(e) || !videoOn()) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (vid.hidden) { showVideo(true); return; }
    if (vid.paused) vid.play().catch(() => {}); else vid.pause();
  }, true);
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
