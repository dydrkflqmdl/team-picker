// 탑승 차량 뽑기(참가자 화면). index.html 의 메인 단추(#goCar)와 차량 화면(#carCard)을 채운다.
// index.html 의 인라인 스크립트보다 먼저 읽히므로, 거기서 만든 것(me·busy·call·screen·fill 등)은 함수가 불릴 때(나중에)만 쓴다.
// 바깥에는 window.Car 하나만 내놓음(이름이 겹쳐 index.html 의 스크립트가 멈추지 않게 전체를 함수로 감쌈).
//   Car.home(left, missed)  메인 단추·남은 것 목록을 채움(missed 는 안 씀)(paintHome 이 부름). 차량 정보를 아직 모르면 'loading'·'failed'(알면 '')   Car.ensure()  아직 못 받았으면 받음
//   Car.load()      car_state 를 새로 받음                            Car.reset()   로그아웃·로그인 화면에서 비움
//   Car.paint()     차량 화면을 지금 상태로 다시 그림
// 운전 룰렛: car_state 의 drive(룰렛 차량에 탄 사람에게만 값, 아니면 null)를 같은 받기로 함께 받음. 후보에게만 메인에 단추(#goDrive)가 생기고 룰렛 화면(#driveCard)으로 감.
//   무작위는 DB(car_drive_spin)가 정하고, 화면은 돌아온 결과(drive.go·drive.back)의 칸에 바늘이 멈추게 돌리기만 함. 후보 전원이 차량을 뽑기 전(drive.step 'wait', picked/total)에는 룰렛은 보이되 돌리기만 막음. 룰렛 차량에 탄 모든 사람의 차량 화면·메인 줄에는 정해진 운전자 꼬리표가 붙음
// 마감 없음: 점심·조식·자유시간과 달리 차량 뽑기는 마감이 없어 진행자가 정할 때까지 각자 뽑을 수 있음(서버 pick_car 도 마감으로 거절하지 않음)
(function () {
  // 차량 색(차량 목록 순서대로 돌려 씀)
  const COLORS = ['#4f6fd8', '#d9644a', '#2f9e78', '#8b5cf6', '#d99a1a', '#52617a'];
  const colorOf = (st, id) => COLORS[Math.max(0, st.cars.findIndex((c) => c.id === id)) % COLORS.length];

  // 좌석 그림 치수(viewBox 320 폭 기준)
  const W = 320, BODY_X = 20, BODY_W = 280, CAB_X = 36, CAB_W = 248;
  const SEAT_W = 80, SEAT_H = 56, GAP_X = 4, GAP_Y = 8, PER_ROW = 3, FRONT_Y = 112;
  const DRV_X = 52, DRV_W = 52, WHEEL_DX = 24, WHEEL_R = 7; // 운전석: 이름 가운데(왼쪽에서), 이름이 쓸 폭(핸들 오른쪽), 핸들 자리(가운데에서 왼쪽으로)·크기

  // car_state 의 cars[] = {id, name, label, seats(지금 정원 — 자동이면 명단으로 계산된 값), auto, count(탄 손님 수), driver: {dept,name,title}|null}
  let data = null;   // { key, cars, car: id|null(운전자면 운전하는 차량), members: 그 차량 손님 [{dept,name,title}]|null, drive: 운전 룰렛 정보|null }
  let err = '';      // 못 받은 이유(받아 둔 것이 없을 때만 보여 줌)
  let gen = 0;       // 가장 나중에 보낸 받기만 인정(늦게 온 옛 답이 새 결과를 덮지 않게)

  const state = () => (data && me && data.key === person() ? data : null);
  const carOf = (st) => (st.car ? st.cars.find((c) => c.id === st.car) || { id: st.car, name: st.car, label: '', seats: Math.max(1, (st.members || []).length), driver: null } : null);
  const isMe = (p) => !!p && p.dept === me.dept && p.name === me.name;
  // 내가 이 차량의 운전자인지(운전자는 뽑지 않아도 차량이 정해져 있음)
  const driving = (st) => { const c = carOf(st); return !!(c && isMe(c.driver)); };
  // 탄 손님(운전자 제외). 손님인데 목록을 아직 못 받았으면 나 한 명으로
  const membersOf = (st) => {
    if (Array.isArray(st.members) && st.members.length) return st.members;
    return driving(st) ? [] : [{ dept: me.dept, name: me.name, title: '' }];
  };
  // 같은 차 사람 전부: 운전자(있으면) 맨 앞 + 손님. 운전자에는 drive: true
  const crewOf = (st) => { const c = carOf(st); return [...(c.driver ? [{ ...c.driver, drive: true }] : []), ...membersOf(st)]; };
  // 목적격 조사: 끝 글자에 받침이 있으면 '을', 없으면(한글이 아니어도) '를'
  const obj = (w) => { const c = (w || '').charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 ? '을' : '를'; };
  // 보이는 이름: "1호차 · 가온님 차량"(문구가 없으면 이름만)
  const fullName = (c) => (c.label ? `${c.name} · ${c.label}` : c.name);
  // 운전 룰렛 정보(예전 DB 는 키가 없을 수 있음 → 없거나 모양이 다르면 null)
  const driveOf = (st) => { const d = st && st.drive; return d && typeof d === 'object' && Array.isArray(d.people) ? d : null; };
  const sameP = (a, b) => !!a && !!b && a.dept === b.dept && a.name === b.name;
  // 사람 p 의 운전 꼬리표 글: 갈 때 / 올 때 / 둘 다. 정해지지 않았으면 ''(후보 표시는 만들지 않음). short 는 좌석 그림용 짧은 글
  const whenOf = (st, p, short) => {
    const d = driveOf(st);
    if (!d) return '';
    const g = sameP(d.go, p), b = sameP(d.back, p);
    return g && b ? (short ? '갈·올' : '갈 때·올 때 운전') : g ? (short ? '갈 때' : '갈 때 운전') : b ? (short ? '올 때' : '올 때 운전') : '';
  };
  // "12/17(목) 0시": 서버가 준 시각(open_at)을 한국 시간으로
  const kst = (iso) => {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const k = new Date(t + 9 * 3600000);
    return `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${'일월화수목금토'[k.getUTCDay()]}) ${k.getUTCHours()}시${k.getUTCMinutes() ? ` ${k.getUTCMinutes()}분` : ''}`;
  };

  // ── 그림 ──
  // 작은 차(위에서 본 모습). color 가 없으면 회색 + 가운데 물음표(뽑기 전)
  function miniCar(color, cls) {
    const c = color || '#9aa1ab';
    return `<svg class="${cls}" viewBox="0 0 40 72" aria-hidden="true" focusable="false">`
      + '<rect x="2" y="12" width="6" height="14" rx="2.5" fill="#2b2f37"/><rect x="32" y="12" width="6" height="14" rx="2.5" fill="#2b2f37"/>'
      + '<rect x="2" y="46" width="6" height="14" rx="2.5" fill="#2b2f37"/><rect x="32" y="46" width="6" height="14" rx="2.5" fill="#2b2f37"/>'
      + `<rect x="6" y="2" width="28" height="68" rx="13" fill="${c}"/>`
      + '<rect x="9" y="4" width="7" height="3" rx="1.5" fill="#fde68a"/><rect x="24" y="4" width="7" height="3" rx="1.5" fill="#fde68a"/>'
      + '<rect x="9" y="65" width="7" height="3" rx="1.5" fill="#f87171"/><rect x="24" y="65" width="7" height="3" rx="1.5" fill="#f87171"/>'
      + '<rect x="10" y="16" width="20" height="9" rx="3" fill="#cfe6f7"/><rect x="10" y="48" width="20" height="7" rx="3" fill="#cfe6f7"/>'
      + '<rect x="10" y="28" width="20" height="17" rx="4" fill="#fff" fill-opacity=".3"/>'
      + (color ? '' : '<text x="20" y="40" text-anchor="middle" font-size="14" font-weight="800" fill="#fff">?</text>')
      + '</svg>';
  }

  // 이름이 좌석에 들어가게 글자 크기를 줄이고, 그래도 넘치면 줄임표.
  // 글자 폭은 화면 글꼴로 실제로 잼(canvas measureText — 화면이 아직 숨겨져 있어도 잴 수 있음).
  // 잴 수 없는 브라우저에서만 어림값(한글·한자 .9, 대문자 .7, 나머지 .58)
  const em = (s) => [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 0x2e7f ? 0.9 : /[A-Z]/.test(ch) ? 0.7 : ch === ' ' ? 0.3 : 0.58), 0);
  let ctx = null, family = '';
  function textW(s, fs, weight) {
    try {
      if (!ctx) { ctx = document.createElement('canvas').getContext('2d'); family = getComputedStyle(document.body).fontFamily; }
      ctx.font = `${weight} ${fs}px ${family}`;
      const w = ctx.measureText(s).width;
      if (w > 0 || !s) return w;
    } catch { /* 아래 어림값 */ }
    return em(s) * fs;
  }
  function fit(name, width, pad = 8, weight = 700) {
    const inner = width - pad;
    let fs = 14;
    while (fs > 10 && textW(name, fs, weight) > inner) fs -= 0.5;
    let text = name;
    if (textW(text, fs, weight) > inner) {
      const chars = [...text];
      while (chars.length > 1 && textW(chars.join('') + '…', fs, weight) > inner) chars.pop();
      text = chars.join('') + '…';
    }
    return { text, fs };
  }

  // 좌석 자리: 앞줄 = 운전석(왼쪽) + 조수석(오른쪽), 그 뒤는 한 줄에 3명씩 가운데 맞춤으로 줄을 늘려 감. 정원(seats)이 몇이든 줄 수만 늘어남
  function layout(seats) {
    const list = [{ x: CAB_X, y: FRONT_Y, driver: true }];
    if (seats >= 1) list.push({ x: CAB_X + CAB_W - SEAT_W, y: FRONT_Y });
    const rest = Math.max(0, seats - 1);
    const rows = Math.ceil(rest / PER_ROW);
    for (let r = 0; r < rows; r++) {
      const n = Math.min(PER_ROW, rest - r * PER_ROW);
      const width = n * SEAT_W + (n - 1) * GAP_X;
      const x0 = CAB_X + (CAB_W - width) / 2;
      for (let i = 0; i < n; i++) list.push({ x: x0 + i * (SEAT_W + GAP_X), y: FRONT_Y + (r + 1) * (SEAT_H + GAP_Y) });
    }
    return { list, rows: rows + 1 };
  }

  // 큰 그림 한 장: 제목(차량 이름·문구) + 위에서 본 차. 운전석에는 운전자 이름(정해져 있으면),
  // 탄 손님은 car_at 순서대로 조수석 → 뒷줄 왼쪽부터 앉음
  function diagram(st) {
    const car = carOf(st);
    const people = membersOf(st);
    const drv = car.driver, drvMe = isMe(drv);
    const seats = Math.max(car.seats, people.length); // 정원보다 많이 탔어도 그림이 사실과 달라지지 않게
    const { list, rows } = layout(seats);
    const lastBottom = FRONT_Y + (rows - 1) * (SEAT_H + GAP_Y) + SEAT_H;
    const cabBottom = lastBottom + 12;
    const H = cabBottom + 20 + 34;
    const color = colorOf(st, car.id);
    const taken = (i) => people[i - 1]; // list[0] 은 운전석
    let g = '';
    list.forEach((s, i) => {
      const cx = s.x + SEAT_W / 2;
      if (s.driver) {
        g += `<g><title>${esc(drv ? `운전: ${drv.name}${drv.title ? ' ' + drv.title : ''}` : '운전석')}</title>`
          + `<rect class="cs-seat driver${drvMe ? ' me' : ''}" x="${s.x}" y="${s.y}" width="${SEAT_W}" height="${SEAT_H}" rx="12"/>`
          + `<rect class="cs-head" x="${cx - 16}" y="${s.y + 5}" width="32" height="7" rx="3.5"/>`
          + `<circle class="cs-wheel" cx="${cx - WHEEL_DX}" cy="${s.y + 36}" r="${WHEEL_R}"/>`; // 핸들: 칸 안 왼쪽(윗선에 걸치지 않게)
        if (drv) {
          // 핸들 오른쪽 좁은 자리에 "운전"(작게) + 이름(다섯 글자 이름까지 들어감). 더 길면 줄이고, 전체 이름은 아래 같은 차 사람 목록에
          const f = fit(drv.name, DRV_W, 4, drvMe ? 900 : 700);
          g += `<text class="cs-label sm" x="${s.x + DRV_X}" y="${s.y + 25}" dy=".35em">운전</text>`
            + `<text class="cs-name${drvMe ? ' me' : ''}" x="${s.x + DRV_X}" y="${s.y + 42}" dy=".35em" style="font-size:${f.fs}px">${esc(f.text)}</text>`;
          if (drvMe) g += meTag(s);
        } else {
          g += `<text class="cs-label" x="${cx + 10}" y="${s.y + 36}" dy=".35em">운전</text>`;
        }
        g += '</g>';
        return;
      }
      const p = taken(i);
      const mine = p && isMe(p);
      const wh = p ? whenOf(st, p, true) : '';  // 갈 때·올 때 운전자면 이름 아래 작은 글
      g += `<g><title>${esc(p ? p.name + (wh ? `, ${whenOf(st, p)}` : '') : '빈자리')}</title>`
        + `<rect class="cs-seat${mine ? ' me' : p ? '' : ' empty'}" x="${s.x}" y="${s.y}" width="${SEAT_W}" height="${SEAT_H}" rx="12"/>`
        + `<rect class="cs-head" x="${cx - 16}" y="${s.y + 5}" width="32" height="7" rx="3.5"/>`;
      if (p) {
        const f = fit(p.name, SEAT_W, 8, mine ? 900 : 700);
        g += `<text class="cs-name${mine ? ' me' : ''}" x="${cx}" y="${s.y + (wh ? 29 : 36)}" dy=".35em" style="font-size:${f.fs}px">${esc(f.text)}</text>`;
        if (wh) g += `<text class="cs-when" x="${cx}" y="${s.y + 46}" dy=".35em">${wh}</text>`;
        if (mine) g += meTag(s);
      } else {
        g += `<text class="cs-empty-text" x="${cx}" y="${s.y + 36}" dy=".35em">빈자리</text>`;
      }
      g += '</g>';
    });
    const names = people.map((p) => p.name + (whenOf(st, p) ? ` ${whenOf(st, p)}` : '')).join(', ');
    const label = `${fullName(car)}. 운전석${drv ? `(운전 ${drv.name}${drvMe ? ', 나' : ''})` : ''}, 탄 사람 ${people.length}명${names ? `(${names})` : ''}, 빈자리 ${Math.max(0, seats - people.length)}개`;
    const wheelY = [46, H - 92];
    const svg = `<svg class="car-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`
      + wheelY.map((y) => `<rect class="cs-tire" x="6" y="${y}" width="15" height="38" rx="5"/><rect class="cs-tire" x="299" y="${y}" width="15" height="38" rx="5"/>`).join('')
      + `<rect x="${BODY_X}" y="6" width="${BODY_W}" height="${H - 12}" rx="58" fill="${color}"/>`
      + '<rect class="cs-light" x="46" y="18" width="46" height="12" rx="6"/><rect class="cs-light" x="228" y="18" width="46" height="12" rx="6"/>'
      + `<rect class="cs-tail" x="46" y="${H - 30}" width="46" height="12" rx="6"/><rect class="cs-tail" x="228" y="${H - 30}" width="46" height="12" rx="6"/>`
      + '<rect class="cs-mirror" x="10" y="92" width="12" height="9" rx="4"/><rect class="cs-mirror" x="298" y="92" width="12" height="9" rx="4"/>'
      + '<path class="cs-glass" d="M46 92 L60 62 H260 L274 92 Z"/>'
      + `<rect class="cs-cabin" x="${CAB_X}" y="94" width="${CAB_W}" height="${cabBottom - 94}" rx="14"/>`
      + `<path class="cs-glass" d="M46 ${cabBottom} H274 L260 ${cabBottom + 22} H60 Z"/>`
      + g + '</svg>';
    return `<div class="car-title">${esc(car.name)}${car.label ? `<span class="car-label">${esc(car.label)}</span>` : ''}</div>${svg}`;
  }
  // 좌석 오른쪽 위의 "나" 표시
  const meTag = (s) => `<rect class="cs-me-tag" x="${s.x + SEAT_W - 26}" y="${s.y + 4}" width="22" height="15" rx="7.5"/><text class="cs-me-text" x="${s.x + SEAT_W - 15}" y="${s.y + 11.5}" dy=".35em">나</text>`;

  // 메인 단추의 같은 차 사람 이름표(index.html 의 이름표와 같은 모양). 운전자 맨 앞("운전"), 그다음 나("나"), 나머지는 탄 순서
  function crewChips(st) {
    const list = crewOf(st);
    const sorted = [...list.filter((p) => p.drive), ...list.filter((p) => !p.drive && isMe(p)), ...list.filter((p) => !p.drive && !isMe(p))];
    return sorted.map((p, i) => `<span class="mb-chip${isMe(p) ? ' is-me' : ''}">${esc(p.name)}`
      + (p.drive ? ' <span class="mb-drv">운전</span>' : '') + (whenOf(st, p) ? ` <span class="mb-when">${whenOf(st, p)}</span>` : '') + (isMe(p) ? ' <span class="mb-me">나</span>' : '') + '</span>'
      + (i < sorted.length - 1 ? '<span class="sr-only">, </span>' : '')).join('');
  }

  // 차량 문구 줄 아래 "🎡 갈 때 ○○○ · 올 때 ○○○"(정해진 것만. 아무것도 없으면 '')
  function driveLine(st) {
    const d = driveOf(st);
    if (!d || !(d.go || d.back)) return '';
    const g = d.go && d.go.name, b = d.back && d.back.name;
    return `<span class="car-drive">🎡 ${g && g === b ? `갈 때·올 때 <b>${esc(g)}</b>` : [g && `갈 때 <b>${esc(g)}</b>`, b && `올 때 <b>${esc(b)}</b>`].filter(Boolean).join(' · ')}</span>`;
  }

  // ── 메인 단추 ──
  // 받은 결과가 있으면 끝냈는지 아닌지로, 아직 못 받았으면(받는 중·못 받음) 색을 칠하지 않은 단추로. 못 받았어도 다른 단추에는 영향이 없음
  // 끝낸 뒤에도(운전자도) 눌려서 지금 그림(같은 차 사람이 늘어난 모습)을 볼 수 있음 — 자유시간의 '바꾸기'처럼 '그림 보기' 표시.
  // index.html 의 HIDDEN_TASKS 에 'Car' 를 넣으면 숨김(남은 것·막대에서도 빠짐)
  function home(left, missed = []) {
    const btn = $('#goCar');
    btn.hidden = typeof HIDDEN_TASKS !== 'undefined' && HIDDEN_TASKS.has('Car');
    const st = state();
    driveHome(btn.hidden ? null : st);
    if (btn.hidden) return;
    const done = !!(st && st.car);
    const todo = !!(st && !st.car);
    btn.classList.toggle('is-done', done);
    btn.classList.toggle('is-todo', todo);
    fill(btn.querySelector('.mb-title'), done ? '🚗 타고 갈 차량' : '🚗 타고 갈 차량 뽑기');
    fill($('#srCar'), done ? '끝났어요.' : '');
    let html = '', more = '';
    if (done) {
      const car = carOf(st), people = membersOf(st), crew = crewOf(st);
      html = `${miniCar(colorOf(st, car.id), 'mb-car')}<b class="mb-big">${esc(car.name)}</b>`
        + (car.label ? `<span class="sr-only"> · </span><span class="mb-carlabel">${esc(car.label)}</span>` : '')
        + (driving(st) ? '<span class="sr-only"> · </span><span class="mb-driving">운전</span>' : '')
        + '<span class="sr-only"> · </span><span class="mb-edit">그림 보기</span>';
      const note = people.length < car.seats ? '아직 안 뽑은 사람은 뽑으면 나타나요.' : '';
      more = crew.length ? `<span class="mb-people"><span class="mb-plabel">같은 차 사람 ${crew.length}명<span class="sr-only">: </span></span><span class="mb-chips">${crewChips(st)}</span>${note ? `<span class="mb-pnote">${note}</span>` : ''}</span>` : '';
    } else if (todo) {
      html = '👉 아직 안 뽑았어요<span class="mb-go">눌러요</span>';
    } else {
      html = err ? '차량 정보를 못 받았어요. 눌러서 다시 받아요' : '차량 정보를 받는 중…';
    }
    fill($('#stCar'), html);
    fill($('#pvCar'), more);
    if (todo) left.push('차량 뽑기');
    // 차량 정보를 아직 모름: 'loading'(받는 중) / 'failed'(못 받음). '남은 것'에 넣지 않고, paintHome 이 "다 끝났어요" 대신 상태에 맞는 문구를 보여 줌
    return st ? '' : err ? 'failed' : 'loading';
  }

  // ── 차량 화면 ──
  // 안 뽑은 사람 안내: 큰 한 줄 + 작은 꼬리표 하나. 화면 읽기에는 마침표로 끊어 한 문장씩 읽히게
  const REVEAL_FIRST = () => `<span class="car-ask">버튼을 눌러 차량을 뽑아요<span class="sr-only">. </span></span>`
    + `<span class="car-tags"><span class="car-tag">한 번만 뽑을 수 있어요</span><span class="sr-only">. </span>`
    + `</span>`;
  function paintScreen(landed = false) {
    const st = state();
    const has = !!(st && st.car);
    const stage = $('#carStage');
    stage.hidden = !st;
    stage.dataset.state = has ? 'done' : 'idle';
    $('#carSub').textContent = has ? (driving(st) ? '운전하는 차량이에요. 뽑지 않아도 돼요.' : '한 번 뽑은 차량은 바꿀 수 없어요.')
      : '누구와 같은 차를 탈지 완전 랜덤으로 정해져요';
    $('#carBtn').hidden = !st || has;
    $('#carHomeBtn').classList.toggle('primary', has); // 늘 보임: 뽑았으면(운전자 포함) 보라, 아직이면 흰색
    $('#carRetry').hidden = !!st || !err;
    $('#carCrewCard').hidden = !has;
    if (!st) {
      $('#carText').textContent = err || '차량 정보를 불러오는 중…';
      fill($('#carReveal'), '');
      return;
    }
    if (!has) {
      $('#carText').innerHTML = REVEAL_FIRST();
      fill($('#carReveal'), '');
      return;
    }
    const car = carOf(st), people = membersOf(st), crew = crewOf(st);
    fill($('#carReveal'), diagram(st));
    $('#carText').innerHTML = `<b>${esc(car.name)}</b>${driving(st) ? `${obj(car.name)} 운전해요!` : '에 타요!'}${car.label ? `<span class="car-result-label">${esc(car.label)}</span>` : ''}${driveLine(st)}`;
    $('#carCount').textContent = `지금까지 ${crew.length}명${car.driver ? `(운전 1 · 손님 ${people.length})` : ''}`;
    fill($('#carList'), crew.length
      ? crew.map((p) => `<li${p.drive ? ' class="drv"' : ''}><b>${esc(p.name)}</b>${p.drive ? '<span class="drv-tag">운전</span>' : ''}${whenOf(st, p) ? `<span class="when-tag">${whenOf(st, p)}</span>` : ''}${isMe(p) ? '<span class="me-tag">나</span>' : ''}<small>${p.title ? esc(p.title) + ' · ' : ''}${esc(p.dept)}</small></li>`).join('')
      : '');
    $('#carNote').hidden = people.length >= car.seats;
    if (landed && !reduced()) $('#carText').animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: 1000 });
  }
  // 화면에 들어올 때만 연출 여부를 정함: 그냥 들어오면(이미 차량이 있던 사람·운전자·'그림 보기') 연출 없이 바로(.shown),
  // 방금 뽑았으면(landed) 연출. 그 뒤 car_state 답으로 다시 그려도(paintScreen) 이 표시는 건드리지 않아 연출이 끝까지 돎
  function show(landed = false) {
    who();
    $('#carStage').classList.toggle('shown', !landed);
    paintScreen(landed);
    screen('car');
    load();
  }

  // car_state 받기. 실패해도 오류를 화면 위쪽에 띄우지 않음(다른 단추는 평소처럼 동작해야 하므로 차량 칸에서만 "다시 받는 중" 등으로 알림)
  async function load() {
    if (!me) return;
    const k = person(), g = ++gen;
    try {
      const got = await call('car_state', { p_dept: me.dept, p_name: me.name }, true);
      if (g !== gen || person() !== k) return; // 더 나중에 보낸 받기나 다른 사람의 것이 있음
      if (!got) throw new Error('명단 정보를 확인해 주세요.'); // 명단에 없는 사람(진행자가 지움). 로그인 상태 확인은 기존 30초 확인(resync)이 함
      if (!Array.isArray(got.cars)) throw new Error('차량 정보를 받지 못했어요.');
      data = { key: k, cars: got.cars, car: got.car || null, members: Array.isArray(got.members) ? got.members : null, drive: driveOf(got) };
      err = '';
    } catch (e) {
      if (g !== gen || person() !== k) return;
      err = '차량 정보를 받지 못했어요. 잠시 뒤 다시 받아 주세요.';
    }
    paintHome();
    if (shown === 'car' && !busy) paintScreen();
    if (shown === 'drive' && !busy) { paintDrive(); autoSingle(); }
  }
  function ensure() { if (!state() && me) load(); }
  function reset() { data = null; err = ''; gen++; wheelKey = ''; keepWheel = false; }

  // 뽑기: pick_car 로 차량을 받고, 이어서 car_state 로 같은 차 사람까지 받아 둠(둘 다 같은 요청을 다시 보내도 결과가 같음)
  async function pickAndState() {
    const id = await call('pick_car', { p_dept: me.dept, p_name: me.name });
    if (!id || typeof id !== 'string') throw new Error('차량이 정해지지 않았어요. 다시 눌러 주세요.');
    gen++; // 이미 보낸 예전 받기는 "차량 없음"으로 돌아올 수 있으므로 버림
    let st = null;
    try { st = await call('car_state', { p_dept: me.dept, p_name: me.name }, true); } catch { /* 아래에서 알고 있는 것으로 보여 줌 */ }
    return { id, st };
  }
  // 차 열쇠와 차를 흔들다가 결과로 넘어감. 아무리 빨라도 1.7초는 흔들고, 답이 늦으면 올 때까지 계속 흔듦. 실패하면 바로 throw
  async function animate(promise) {
    if (reduced()) return promise;
    $('#carStage').dataset.state = 'drawing';
    const [r] = await Promise.all([promise, sleep(1700)]);
    return r;
  }
  async function pick() {
    if (busy || !me) return;
    const mine = me;
    const controls = () => all('#carCard .back, #topbar .logout');
    $('#carBtn').disabled = true;
    controls().forEach((el) => { el.disabled = true; });
    $('#carText').textContent = '차 열쇠를 돌리는 중…';
    busy = true;
    try {
      const { id, st } = await animate(pickAndState());
      if (me !== mine) return;
      const k = person();
      if (st && Array.isArray(st.cars) && st.car) {
        data = { key: k, cars: st.cars, car: st.car, members: Array.isArray(st.members) ? st.members : null, drive: driveOf(st) };
      } else if (state() && state().cars.some((c) => c.id === id)) {
        data = { key: k, cars: state().cars, car: id, members: null, drive: null }; // 같은 차 사람·운전 룰렛 정보는 곧 다시 받음
      } else {
        data = null;
        err = '차량은 정해졌어요. 차량 정보를 다시 받아 주세요.';
      }
      show(true);
      setTimeout(() => {
        if (shown === 'car' && state() && state().car && document.activeElement === document.body) $('#carHomeBtn').focus({ preventScroll: true });
      }, 1600);
    } catch (e) {
      paintScreen(); // 실패하면 원래 상태로
      showError(e.message);
      await load(); // 답이 늦었을 뿐 차량은 이미 정해졌을 수 있음(같은 사람이 다시 눌러도 DB가 같은 차량을 돌려줌)
      if (me !== mine) return;
      if (state() && state().car) { paintScreen(); return showError(''); }
      if (/명단에 없는/.test(e.message)) {
        await resync(true).catch(() => {}); // 명단에서 빠졌으면 로그인 화면에서 이유를 알려 줌
        if (!me) return;
      }
      throw e;
    } finally {
      busy = false;
      $('#carBtn').disabled = false;
      controls().forEach((el) => { el.disabled = false; });
    }
  }

  // ── 운전 룰렛(쏠라티 등 룰렛 차량에 탄 운전 후보만) ──
  // 연출 시간(ms). 시험에서는 window.__TEST_TIMING__ 이 있을 때만 줄임(tests/helpers.mjs 의 fastTiming)
  // spinMs = 가속이 끝난 뒤 느려지는 시간 기준(실제로는 4.4~5.6초, 가속 0.3초까지 4.7~5.9초), waitMs = 응답을 기다리며 떠는 최소 시간, reducedSpinMs = 동작 줄이기에서 돌아가는 시간(시험에서도 줄이지 않음)
  const T = { waitMs: 500, spinMs: 5000, holdMs: 1500, reducedSpinMs: 1500 };
  try { if (typeof window.__TEST_TIMING__ === 'function') Object.assign(T, window.__TEST_TIMING__(T)); } catch { /* 그대로 */ }
  const WHEEL_COLORS = ['#4f6fd8', '#d9644a', '#2f9e78', '#8b5cf6', '#d99a1a', '#52617a'];
  let wheelKey = '';      // 지금 그려진 룰렛의 칸(사람 id) — 같으면 다시 그리지 않음(돌아가는 중·멈춘 자리 유지)
  let wheelRot = 0;       // 지금 룰렛의 회전 각도(도, 계속 늘어남. 칸 i 는 룰렛 각도 [i*seg, (i+1)*seg) — 바늘은 위쪽 가운데라 바늘 아래 각도는 -wheelRot)
  let keepWheel = false;  // 이 화면에서 돌려서 끝난 뒤에는 둘 다 정해져도 멈춘 룰렛을 그대로 보여 줌
  let autoTried = false;  // 후보가 한 명이면 화면에 들어와 처음 열렸을 때 한 번 저절로 저장함

  const carName = (st, d) => { const c = st.cars.find((x) => x.id === d.car); return c ? c.name : d.car; };
  // 룰렛에 올릴 사람: 올 때 차례(3명 이상)에는 갈 때 운전자를 뺀 나머지
  const wheelPeople = (d) => (d.step === 'back' && d.go ? d.people.filter((p) => p.id !== d.go.id) : d.people);

  // 후보 전원이 차량을 뽑았는지 안내용 "3/5명"(서버가 picked·total 을 주면)
  const pickedText = (d) => (Number.isFinite(d.picked) && Number.isFinite(d.total) ? `${d.picked}/${d.total}명` : '몇 명');

  // 메인의 "🎡 ○○ 운전 정하기" 단추: 룰렛 차량에 탄 후보에게만. 열리기 전에는 보이되 시각 안내, 끝나면 결과
  function driveHome(st) {
    const b = $('#goDrive');
    if (!b) return; // index.html 이 예전 것이면 단추가 없음
    const d = st && st.car ? driveOf(st) : null;
    b.hidden = !(d && d.candidate);
    if (b.hidden) return;
    const done = d.step === 'done', todo = d.step === 'go' || d.step === 'back';
    b.classList.toggle('is-done', done);
    b.classList.toggle('is-todo', todo);
    fill(b.querySelector('.mb-title'), `🎡 ${esc(carName(st, d))} 운전 정하기`);
    fill($('#srDrive'), done ? '끝났어요.' : '');
    const who = (p) => (p ? `<b>${esc(p.name)}</b>` : '');
    let html;
    if (!d.opened) html = `🔒 ${esc(kst(d.open_at))}부터 돌릴 수 있어요`;
    else if (d.step === 'wait') html = `🔒 운전 후보 ${pickedText(d)}이 차량을 뽑았어요 · 모두 뽑으면 돌릴 수 있어요`;
    else if (done) html = d.people.length === 1 ? `갈 때·올 때 ${who(d.go)}` : `갈 때 ${who(d.go)}<span class="sr-only"> · </span><span aria-hidden="true">·</span> 올 때 ${who(d.back)}`;
    else if (d.people.length === 1) html = '👉 운전자를 확인해요<span class="mb-go">눌러요</span>';
    else if (d.step === 'back') html = `갈 때 ${who(d.go)}<span class="sr-only"> · </span><span aria-hidden="true">·</span> 👉 올 때를 정해요<span class="mb-go">눌러요</span>`;
    else html = '👉 갈 때 운전자를 정해요<span class="mb-go">눌러요</span>';
    fill($('#stDrive'), html);
    fill($('#pvDrive'), done ? '<span class="mb-edit">결과 보기</span>' : '');
  }

  // 룰렛 그리기: 칸마다 색, 가장자리에 핀(칸 경계). 이름은 룰렛이 돌아도 늘 똑바로 서 있게 칸 가운데에 두고 룰렛 각도(--rot)의 반대로 돌림. 바늘은 위쪽 가운데에 고정
  function renderWheel(list) {
    const key = list.map((p) => p.id).join(',');
    if (key === wheelKey) return;
    const w = $('#driveWheel'), seg = 360 / list.length;
    wheelKey = key; wheelRot = 360 - seg / 2; // 처음에는 바늘이 첫 칸 한가운데(핀 위가 아님)
    const color = (i) => WHEEL_COLORS[i === list.length - 1 && i % WHEEL_COLORS.length === 0 && i > 0 ? 3 : i % WHEEL_COLORS.length]; // 마지막 칸이 첫 칸과 같은 색이 되지 않게
    w.style.transform = `rotate(${wheelRot}deg)`;
    w.style.setProperty('--rot', `${wheelRot}deg`);
    w.style.setProperty('--mw', String(Math.min(0.36, 0.6 * Math.sin(seg * Math.PI / 360)))); // 이름이 쓸 폭(룰렛 지름 비율): 좁은 칸이면 이웃 칸을 넘지 않게
    w.dataset.rot = String(wheelRot);
    w.dataset.at = String(list[0].id); // 바늘이 가리키는 칸(돌아가는 동안 계속 바뀜)
    delete w.dataset.stopId;           // 멈춘 칸(돌기가 끝나면 생김)
    w.style.background = `conic-gradient(${list.map((p, i) => `${color(i)} ${i * seg}deg ${(i + 1) * seg}deg`).join(',')})`;
    w.innerHTML = list.map((p, i) => `<i class="dw-peg" style="--a:${i * seg}deg"></i><span class="dw-lab" data-id="${esc(p.id)}" style="--a:${(i + 0.5) * seg}deg"><span>${esc(p.name)}</span></span>`).join('');
    $('#driveWheelBox .dw-pointer').style.transform = '';
  }
  // 룰렛을 돌려 칸 id 가 바늘 아래에 멈추게 함(끝나면 이 약속이 이행됨). 결과는 이미 DB 가 정함 — 여기서는 보여 주기만.
  //  처음 잠깐 빨라지고(가속 ramp) → 거의 같은 빠르기로 시작해 천천히 서는 3차 감속(남은 각도 = 전체 × (1-p)³): 맨 마지막 칸 넘김이 가장 느림.
  //  멈출 각도: 칸 가운데에서 ±35% 안 아무 데(칸 경계에서 15% 이상 안쪽), 바퀴 수는 처음 빠르기가 자연스럽게 이어지도록 고름. 동작 줄이기: 바늘 튕김 없이 reducedSpinMs 동안 한 바퀴 남짓 돌고 섬
  //  바늘: 칸 경계(핀)가 바늘을 지나는 동안 핀에 밀려 휘었다가(스프링) 지나가면 튕겨 돌아옴
  function spinWheel(id) {
    return new Promise((resolve) => {
      const w = $('#driveWheel'), ptr = $('#driveWheelBox .dw-pointer'), labs = [...w.querySelectorAll('.dw-lab')];
      const i = labs.findIndex((l) => l.dataset.id === String(id));
      if (i < 0) { resolve(); return; }
      const n = labs.length, seg = 360 / n, fancy = !reduced(), mod = (x, m) => ((x % m) + m) % m;
      const base = wheelRot, v0 = 0.9 * 5000 / T.spinMs, ramp = fancy ? 0.06 * T.spinMs : 0; // v0: 도/ms
      const target = mod(-(i + 0.5) * seg - (Math.random() - 0.5) * seg * 0.7, 360), delta = mod(target - (base + v0 * ramp / 2), 360);
      const total = fancy ? delta + 360 * Math.max(3, Math.round((v0 * T.spinMs / 3 - delta) / 360)) : delta + 360;
      const D = fancy ? 3 * total / v0 : T.reducedSpinMs;
      const pw = Math.min(0.12 * seg, 10); // 핀이 바늘을 미는 구간(도)
      const t0 = performance.now();
      let last = t0, th = 0, om = 0, at = -1, finished = false, settled = false;
      delete w.dataset.stopId;
      labs.forEach((l) => l.classList.remove('win'));
      const frame = () => {
        if (settled) return;
        const now = performance.now(), t = now - t0, p = Math.min(1, Math.max(0, (t - ramp) / D));
        const rot = t < ramp ? base + v0 * t * t / (2 * ramp) : base + v0 * ramp / 2 + total * (1 - (1 - p) ** 3);
        wheelRot = rot;
        w.style.transform = `rotate(${rot}deg)`;
        w.style.setProperty('--rot', `${rot}deg`);
        w.dataset.rot = String(rot);
        const idx = Math.floor(mod(-rot, 360) / seg);
        if (idx !== at) { at = idx; w.dataset.at = labs[idx].dataset.id; }
        if (fancy) {
          const dt = Math.min(0.04, (now - last) / 1000), s = mod(-rot, seg); // s: 바늘이 칸 아래쪽 경계(핀)에서 얼마나 떨어졌나
          last = now;
          om += (1400 * ((s < pw ? -22 * (1 - s / pw) : 0) - th) - 30 * om) * dt;
          th = Math.max(-40, Math.min(10, th + om * dt));
          ptr.style.transform = `rotate(${th}deg)`;
        }
        if (p >= 1 && !finished) {
          finished = true;
          w.dataset.stopId = String(id);
          labs[i].classList.add('win');
          resolve();
        }
        if (finished && Math.abs(th) < 0.05 && Math.abs(om) < 1) { settled = true; ptr.style.transform = ''; return; }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      setTimeout(frame, ramp + D + 300); // 탭이 가려져 화면 갱신이 멈춰도 끝에는 제자리에 서게
    });
  }

  function paintDrive() {
    const st = state(), d = st && driveOf(st);
    const ready = !!(d && d.candidate);
    const n = ready ? d.people.length : 0;
    const spinning = !!$('#driveWheelBox').dataset.state; // 'wait'(응답을 기다리며 떪) 또는 'spin'(돌아감)
    $('#driveRetry').hidden = !!st || !err;
    $('#driveSub').textContent = ready ? `${carName(st, d)} 운전 후보 ${n}명 중에서 정해요` : '';
    const done = ready && d.step === 'done';
    const lock = ready && d.opened && d.step === 'wait'; // 열렸지만 후보 전원이 아직 차량을 안 뽑음: 룰렛은 보이되 돌리기만 막음
    // 룰렛: 후보가 둘 이상이고, 아직 정하는 중이거나 방금 돌려서 멈춘 모습을 보여 주는 동안
    const wheel = ready && n > 1 && (!done || keepWheel);
    $('#driveWheelBox').hidden = !wheel;
    if (wheel && !done && !spinning) renderWheel(wheelPeople(d));
    const rows = [];
    if (ready && d.go) rows.push(n === 1 ? ['갈 때·올 때 운전', d.go] : ['갈 때 운전', d.go]);
    if (ready && d.back && n > 1) rows.push(['올 때 운전', d.back, n === 2 ? '남은 한 명이 올 때 운전해요' : '']);
    else if (ready && d.step === 'back') rows.push(['올 때 운전', null]);
    fill($('#driveResult'), rows.map(([lab, p, note]) => `<li><span class="drive-lab">${lab}</span>${p ? `<b>${esc(p.name)}</b><small>${esc(p.dept)}</small>` : '<small>아직 안 정했어요</small>'}${note ? `<small class="drive-note">${note}</small>` : ''}</li>`).join(''));
    $('#driveResult').hidden = !rows.length;
    const btn = $('#driveBtn');
    btn.hidden = !ready || done;
    btn.disabled = ready && (!d.opened || lock);
    $('#driveWheelBox').classList.toggle('locked', lock);
    btn.textContent = n === 1 ? '🎡 운전자 확인하기' : d && d.step === 'back' ? '🎡 올 때 운전 돌리기' : '🎡 갈 때 운전 돌리기';
    $('#driveHomeBtn').classList.toggle('primary', done || !ready);
    if (spinning) return; // 돌리는 중의 문구는 driveSpin 이 정함
    let text;
    if (!st) text = err || '운전 정보를 불러오는 중…';
    else if (!ready) text = '운전 룰렛을 쓸 수 없어요. 메인으로 돌아가 주세요.';
    else if (!d.opened) text = `<span class="car-ask">🔒 ${esc(kst(d.open_at))}부터<span class="sr-only"> </span> 돌릴 수 있어요<span class="sr-only">. </span></span><span class="car-tags"><span class="car-tag">그때까지는 돌리기가 막혀 있어요</span><span class="sr-only">.</span></span>`;
    else if (lock) text = `<span class="car-ask">🔒 운전 후보 ${pickedText(d)}이 차량을 뽑았어요<span class="sr-only">. </span></span><span class="car-tags"><span class="car-tag">모두 뽑으면 돌릴 수 있어요</span><span class="sr-only">.</span></span>`;
    else if (done) text = n === 1 ? '후보가 한 명이라 룰렛 없이 정해졌어요.' : '🎉 운전자가 정해졌어요!';
    else if (n === 1) text = '후보가 한 명이라 룰렛 없이 정해져요.';
    else text = `<span class="car-ask">${d.step === 'back' ? '이제 올 때 운전자를 정해요' : '갈 때 운전자를 룰렛으로 정해요'}<span class="sr-only">. </span></span><span class="car-tags"><span class="car-tag">${d.step === 'back' ? '남은 후보 중에서' : '한 번만 돌릴 수 있어요'}</span><span class="sr-only">.</span></span>`;
    fill($('#driveText'), text);
  }

  function showDrive() {
    who();
    keepWheel = false; autoTried = false; wheelKey = '';
    $('#driveWheelBox').dataset.state = '';
    paintDrive();
    screen('drive');
    load();
  }
  // 후보가 한 명이면 룰렛 없이 갈 때·올 때 모두 그 사람으로 저장해야 하니, 열린 화면에서 한 번 저절로 부름(실패하면 단추로 다시)
  function autoSingle() {
    const st = state(), d = st && driveOf(st);
    if (autoTried || busy || !d || !d.candidate || !d.opened || d.people.length !== 1 || d.step === 'done' || d.step === 'wait') return;
    autoTried = true;
    driveSpin().catch((e) => showError(e.message));
  }

  // 돌리기: car_drive_spin 으로 DB 가 정한 결과를 받아 룰렛을 그 자리에 멈춤. 이미 정해져 있었으면(다른 후보가 먼저 돌림) 돌리지 않고 같은 결과를 보여 줌
  async function driveSpin() {
    if (busy || !me) return;
    const st0 = state(), d0 = st0 && driveOf(st0);
    if (!d0 || !d0.candidate || !d0.opened || d0.step === 'done' || d0.step === 'wait') return;
    const mine = me, n = d0.people.length, step = n > 1 && d0.step === 'back' ? 'back' : 'go';
    const controls = () => all('#driveCard .back, #topbar .logout');
    const box = $('#driveWheelBox');
    $('#driveBtn').disabled = true;
    controls().forEach((el) => { el.disabled = true; });
    busy = true;
    box.dataset.state = 'wait';
    fill($('#driveText'), n === 1 ? '운전자를 확인하는 중…' : '룰렛을 돌리는 중…');
    let fail = null;
    try {
      const [r] = await Promise.all([call('car_drive_spin', { p_dept: me.dept, p_name: me.name, p_step: step }), n > 1 && !reduced() ? sleep(T.waitMs) : null]);
      if (me !== mine) return;
      const nd = driveOf(r); // r = {step, already, drive}
      const hit = nd && (step === 'back' ? nd.back : nd.go);
      if (!nd || !hit) throw new Error('결과를 받지 못했어요. 다시 눌러 주세요.');
      gen++; // 이미 보낸 예전 받기는 결과가 없던 때의 것일 수 있어 버림
      if (state()) data = { ...data, drive: nd };
      if (n > 1 && !r.already) {
        box.dataset.state = 'spin';
        await spinWheel(hit.id);
        keepWheel = true;
        fill($('#driveText'), `${step === 'back' ? '올' : '갈'} 때 운전은 <b>${esc(hit.name)}</b>님!`);
        if (!reduced()) await sleep(T.holdMs);
      }
    } catch (e) {
      fail = e;
    } finally {
      busy = false;
      box.dataset.state = '';
      $('#driveBtn').disabled = false;
      controls().forEach((el) => { el.disabled = false; });
    }
    if (me !== mine) return;
    if (!fail) { paintHome(); paintDrive(); return; }
    showError(fail.message);
    paintDrive();
    await load(); // 다른 후보가 먼저 정했거나 열리는 시각이 바뀐 경우 등 지금 상태를 다시 받음
    if (me !== mine) return;
    const d1 = state() && driveOf(state());
    if (d1 && d1.step === 'done') showError('');
    else if (/명단에 없는/.test(fail.message)) {
      await resync(true).catch(() => {}); // 명단에서 빠졌으면 로그인 화면에서 이유를 알려 줌
    }
  }

  // ── 연결: 단추·뽑기·다시 받기 ──
  $('#goCar').addEventListener('click', guard(() => { enter(); show(); }));
  $('#carBtn').addEventListener('click', guard(pick));
  $('#carRetry').addEventListener('click', () => { err = ''; paintScreen(); load(); });
  if ($('#goDrive')) { // index.html 이 예전 것이면 룰렛 화면이 없음
    $('#goDrive').addEventListener('click', guard(() => { enter(); showDrive(); }));
    $('#driveBtn').addEventListener('click', guard(driveSpin));
    $('#driveRetry').addEventListener('click', () => { err = ''; paintDrive(); load(); });
  }

  window.Car = { home, load, ensure, reset, paint: () => paintScreen() };
})();
