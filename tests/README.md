# 로컬 시험 환경

운영 Supabase에 **한 건도 닿지 않고** 실제 `supabase.sql` 함수로 화면을 돌려 보는 환경이에요.
로컬 postgres(포트 54329) + 대리 서버(저장소 정적 파일 + `/rest/v1/rpc/<함수>`) + Playwright 도우미로 이뤄져요.

## 처음 한 번

```sh
cd tests && npm install      # playwright, pg. 브라우저는 설치된 Google Chrome 을 써요(없으면 npx playwright install chromium)
npm test                     # = node run.mjs smoke : DB 올리기 → 명단 → 서버 → 브라우저 시험 → DB 끄기 (약 2초)
```

## 돌리는 방식

- **작업 중:** 고친 부분의 묶음만 돌려요. 화면이면 `node run.mjs <묶음> [시나리오 번호...]`(smoke·draw·score·reset·admin·shuffle·visit·timer), DB 함수면 그 셸 시험 하나(`bash tests/…_test.sh`, 기본은 통계 판 수가 수백 번이라 빨라요).
- **PR 직전 한 번:** `node run.mjs all --full` — 브라우저 묶음 8개와 DB 셸 시험 5개를 동시에 돌리고, 셸 시험의 통계 판 수를 수천 번으로 늘려요.

`node run.mjs all [--full] [-j N] [묶음...]`
- 묶음 이름: `draw score admin visit timer shuffle reset smoke`(브라우저)·`rules-db shuffle-db car-db visit-db open-db`(셸). 이름을 주면 그것만 돌려요(예: `node run.mjs all draw rules-db`).
- 가장 긴 `draw`는 세 몫(`draw.1`~`draw.3`), `score`는 두 몫으로 나눠 따로 돌려요(`TEST_SHARD=k/n`: 고른 시나리오를 차례로 n 몫에 돌려 가며 나눔). 몫 하나만 다시 돌릴 때는 `node run.mjs all draw.2`.
- `-j N`: 동시에 돌릴 수(기본은 CPU 수의 절반, 최대 묶음 수). 지난번에 오래 걸린 묶음부터 시작해요(`tests/.out/all/times.json`).
- `--full`: 셸 시험에 `FULL=1`을 넘겨요(브라우저 묶음은 그대로).
- 브라우저 묶음마다 DB 데이터 폴더(`PGTEST_DATA`)·DB 포트(`PGTEST_PORT`)·대리 서버 포트(`TEST_SERVER_PORT`)를 따로 줘요(포트는 54400부터 빈 것, `ALL_PORT_BASE`로 바꿈). 셸 시험은 원래 임시 폴더·빈 포트를 쓰고, 임시 폴더(`TMPDIR`)만 묶음 폴더 아래로 줘요.
- 로그는 `tests/.out/all/<묶음>.log`, 묶음 폴더 `tests/.out/all/<묶음>/`는 끝나면 지워요(gitignore). 하나가 실패해도 나머지는 끝까지 돌고, 끝에 묶음별 통과/실패·걸린 시간 표와 실패한 묶음의 로그 경로를 보여 줘요. 실패한 묶음의 로그는 다음 실행이 덮어쓰지 않게 `tests/.out/all/<묶음>.failed-<시각>.log` 로도 남겨요(지울 때는 손으로). 하나라도 실패하면 끝 코드 1(Ctrl-C 로 멈추면 130).
- 끝·실패·Ctrl-C 모두에서 자식 프로세스 그룹을 끄고(SIGTERM, 5초 뒤 SIGKILL), 묶음 폴더 아래 남은 postgres 를 `pg_ctl stop` 으로 꺼요. 브라우저는 Playwright 가 자식과 함께 닫아요.

**환경 변수**

| 이름 | 뜻 |
|---|---|
| `PGTEST_PORT` | 로컬 DB 포트(기본 54329) |
| `PGTEST_DATA` | 로컬 DB 데이터 폴더(기본 `tests/.pgdata`, 로그는 `<폴더>.log`) |
| `TEST_SERVER_PORT` | 대리 서버 포트(`server`·`dev` 기본 54330. 브라우저 시험은 빈 포트 아무거나) |
| `FULL=1` | 셸 시험 통계 판 수를 수천 번으로(`rules_test.sh`·`admin_shuffle_db_test.sh`). 없으면 수백 번 |
| `PG_BIN` / `PGBIN` | Postgres 도구 폴더(셸 시험 / node, 기본 `/opt/homebrew/bin`) |
| `ALL_PORT_BASE` | `all` 이 나눠 줄 포트의 시작(기본 54400) |
| `TEST_SHARD=k/n` | `draw`·`score` 시나리오를 n 몫으로 나눠 k 번째만(`all` 이 씀) |

**시험할 때만 연출 시간 줄이기:** `draw.js`·`score.js` 는 `window.__TEST_TIMING__` 함수가 있을 때만 설정의 연출 시간(`…Ms`)을 그 함수가 돌려준 값으로 바꿔요. 이 함수는 시험이 `fastTiming(context)`(`helpers.mjs`, Playwright `addInitScript`)로만 넣고, 주소(쿼리·해시)로는 켜지지 않아요. 없으면 사이트 동작은 그대로예요. `draw.mjs`·`score.mjs` 의 `REAL_TIME` 에 적힌 시나리오(시간·보호 시간·연타·연출 길이·캡처를 보는 것)는 실제 시간으로 돌고, 나머지는 1/10 로 돌아요. 폴링·저장 확인·요청 번호 기억 시간과 소리 길이는 줄이지 않아요.

## 명령

| 하고 싶은 일 | 명령 |
|---|---|
| DB 켜기 + `supabase.sql` 새로 적용 | `node run.mjs db-up` |
| DB 끄기 | `node run.mjs db-down` |
| 견본 명단 다시 넣기 | `node run.mjs seed` |
| 일부는 이미 뽑은 상태로 | `node run.mjs seed --picked` |
| 성별 없는 1명 포함 | `node run.mjs seed --no-gender` (둘을 같이 써도 돼요) |
| 대리 서버만 | `node run.mjs server [포트]` (기본 54330) |
| 손으로 눌러 보기: DB+명단+서버 한 번에 | `node run.mjs dev` (Ctrl-C 로 전부 정리) |
| 전체를 동시에(PR 직전) | `node run.mjs all --full` (위 '돌리는 방식') |
| 관리자 페이지 초기화 칸 시험 | `node run.mjs reset` (= `npm run test:reset`, 약 1분) |
| 관리자 페이지 자동 섞기 시험(팀·방·탑승 차량 × 안 뽑은 사람만·전부 새로, 아침 메뉴 초기화) | `node run.mjs shuffle` (= `npm run test:shuffle`, 약 1분 30초) |
| 자동 섞기 DB 시험(임시 Postgres, 이 환경과 따로) | `bash tests/admin_shuffle_db_test.sh` (저장소 맨 위에서. 기본은 통계 판 수를 줄여 빠르게, `FULL=1`이면 수천 번) |
| 방 규칙 DB 시험(임시 Postgres, 성별만 규칙: 성별 안 섞임·방 인원 차이 ≤1·미리 넣은 방 유지·사람×방 분포 공정성·예전 설정 무시·동시 호출. 견본 명단으로 한 명씩 무작위 순서 뽑기·자동 섞기를 수백 번(`FULL=1`이면 수천 번)) | `bash tests/room-random/rules_test.sh` (저장소 맨 위에서. `FULL=1`이면 약 1분) |
| 비밀번호 없이 여는 화면용 공개 함수(`open_*` 9개) DB 시험(임시 Postgres: 익명이 부를 수 있음·돌려주는 칸·기존 관리자 함수와 같은 검사·지우기류는 안 열림·비밀번호가 안 새는지·예전 DB 위에 적용) | `bash tests/open_db_test.sh` (저장소 맨 위에서. 약 10초. `PROD_APPLY_SQL=파일`로 운영에 붙일 SQL도 확인) |
| 발표용 뽑기 화면 시험(비밀번호 없이 열림(명단은 `open_draw_people`)·**모두 비우고 다시 정하기** 때만 확인 상자에서 비밀번호를 물음(취소·빈 값·틀림은 안 지움, 연습 모드는 안 물음)·팀 뽑기 연출 + 방은 단추 한 번에 정하고 바로 결과판·다시 정하기·미리 넣은 방 유지·예전 DB(31)·연습 모드 모양) | `node run.mjs draw [시나리오 번호...]` |
| 발표용 점수판 화면 시험(비밀번호 없이 열림·점수 주기·연타·새로 고침·두 탭·저장 실패·연습·초기화·움직임 줄이기·화면 안 들어가는지·소리 요청·키·이름) | `node run.mjs score [시나리오 번호...]` (= `npm run test:score`, 약 4분) |
| 관리자 페이지 정렬 시험(차량 열·분류 단추·엑셀 열·마감 안내(마감 전·후·열어 둔 채 넘김)·자유시간 복사·발표용 링크·프로젝터 보기(차량 안 받기)·390px(누르는 자리·표 안 넘침)·빠른 추가 오류·칸 통일·칸 순서·열림 기억·아침 메뉴/점심/자유시간 세 칸 같은 구성과 직접 고치기 토글·복사) | `node run.mjs admin` (= `npm run test:admin`, 약 1분) |
| 사전 답사 화면(`visit.html`) 시험(비밀번호 없이 열림·권한·지우기·모두 해제의 비밀번호 상자·목록·체크와 진행률·담당 메모·추가·고치기 숨김·모두 해제·제목·여러 사람·실패·초기화와의 관계·화면 크기) | `node run.mjs visit [시나리오 번호...]` (= `npm run test:visit`, 약 1분) |
| 스톱워치·타이머 화면(`timer.html`) 시험(비밀번호 없이 열림·DB 안 씀·[스톱워치][타이머] 탭·시간 계산·mp3 `<audio>` 브금(가짜 audio)·화면 크기) | `node run.mjs timer [시나리오 번호...]` (= `npm run test:timer`, 약 25초) |

`visit.mjs`(사전 답사 화면 시험): 사전 답사 화면(`visit.html`·`visit.js`·`visit.css`)을 비밀번호 없이 열어(입구·잠그기 없음, 체크리스트가 열자마자 만들어져요) 화면에서 눌러 DB(`site_visit_items`·`config`)가 어떻게 바뀌는지 봐요. 함수 자체의 시험은 `tests/visit_db_test.sh` 가 따로 하므로 여기서는 화면+DB 연동 위주예요. 견본 구역(`견본 구역 A·B·C`)과 항목(`견본 확인 항목 N`)만 쓰고 사람 이름은 넣지 않아요. 시나리오마다 `site_visit_items` 를 비우고 다시 채워 서로 독립이고, `node run.mjs visit 1 3` 처럼 번호를 골라 돌릴 수 있어요. 열세 시나리오: ① 비밀번호 없이 열림·권한(열자마자 체크리스트(`.visit-item`·진행률)가 보이고 비밀번호 입력·입구(`#loginView`)·잠그기가 없음, 체크·추가·제목을 하는 동안 비밀번호 상자가 안 뜨고 부른 함수는 `open_visit_list`·`open_visit_update`·`open_visit_add`·`open_visit_title_set` 뿐(관리자 함수 `visit_*`·`board_state` 요청 0건)·`confirm`·`prompt`·`alert` 없음, **지우기**·**체크 모두 해제**만 화면 안 비밀번호 상자(`#pwDlg`, 비밀번호 칸 `#pwInput` type=password, `form` 이 아니라 브라우저가 저장 창을 안 띄움, 취소하면 요청 없음)를 띄움, `visit.html` 의 noindex, `board.html` 에는 `#visitCard`·`visit.js`·`visit.css` 없이 `#visitLink`(→ `visit.html`)만 있음, 참가자·발표용 화면에 visit 링크·`#visitCard`·`visit.js` 없음, 비밀번호 없음·틀림이면 관리자 함수 `visit_*` 여섯 개 모두 거부(거부된 뒤 항목·체크·제목 그대로), anon 이 표를 직접 읽고 쓰면 거부 — 대리 서버는 표 REST 를 흉내 내지 않아 anon 역할로 SQL 을 직접 실행) ② 목록(구역·항목이 시트 순서대로 묶임·제목·빈 목록) ③ 체크와 진행률(즉시 바뀜·DB·해제·새로 고침·`VisitProgress` 경계 0개·1/3·2/3·전부·999/1000→99%·1/300→1%) ④ 담당·메모 저장(바뀐 키 하나만 전송) ⑤ 추가(기존·새 구역·빈 값·보이지 않는 글자 막힘·분모 즉시 +1·연타 한 건) ⑥ 고치기·숨김(지우기를 누르면 비밀번호 상자·맞게 넣으면 `visit_hide`, DB 에는 `hidden=true` 로 남음) ⑦ 체크 모두 해제(비밀번호 상자·맞게 넣으면 `visit_uncheck_all`) ⑧ 제목 ⑨ 여러 사람(두 브라우저·`page.clock` 으로 20초 폴링 빨리 감기·같은 항목 다른 칸 동시 편집·입력 중 덮어쓰기 방지·다른 사람이 지운 항목의 줄 보존·잠그면 읽기 멈춤) ⑩ 실패(`visit_update` 400 이면 체크 되돌림·`visit_list` 실패 뒤 복구·예전 DB) ⑪ 전체·항목별 초기화가 사전 답사 자료를 안 건드림 ⑫ 360·390·1280px 에서 가로 넘침 없음·누르는 자리 44px·입력 글자 16px ⑬ 휴대폰 폭에서 접힌 줄(상세 단추)·머리의 관리자 페이지 링크도 44px. 시나리오 ⑪ 은 관리자 페이지(`board.html`)에서 초기화를 누르고 사전 답사 화면에서 결과를 봐요. 모든 브라우저 context 에 `guardNetwork` 를 걸어 운영 요청 0건을 확인해요.

`timer.mjs`(스톱워치·타이머 화면 시험): `timer.html`·`timer.js`·`timer.css` 를 비밀번호 없이 열어(입구·잠그기 없음) 화면을 눌러 봐요. 이 화면은 DB 를 전혀 안 쓰고(대리 서버 호출 0건), 시간은 `page.clock`(가짜 시계, `performance.now()` 와 같이 움직임)으로 흘려서 실제로 기다리는 시간이 거의 없어요. 화면은 [스톱워치][타이머] 탭 두 개이고(`role=tablist`·`timer-tab-sw`·`timer-tab-tm`, 안 보이는 패널은 `hidden`), 브금은 화면이 열릴 때 만드는 안 보이는 `<audio id="bgmAudio">`(`audio/stopwatch-bgm.mp3`)예요. **실제 소리는 절대 안 내요**: 모든 context 에 `addInitScript` 로 `HTMLMediaElement.prototype.play/pause/load` 를 가짜로 바꿔(원본 호출 없음) 호출을 `window.__audioCalls`(`{fn, src, t}`)에 쌓고, `window.__audioMode`(`ok`·`notallowed`·`error`·`pending`)가 `play()` 결과를, `__audioPend`·`__audioPlaying()`·`__audioFail()` 이 늦은 결과·이벤트를 흉내 내요. mp3·유튜브 요청은 context 의 `request` 이벤트로 세어(`ctx.net`) 켜기 전·가짜 재생 중에는 0건인지 봐요. 타이머 종료음은 가짜 `AudioContext` 로 만든 횟수를 세요. 열일곱 시나리오: ① 비밀번호 없이 열림(열자마자 `#timerApp`·`#bgmAudio` 가 있고 `#loginView`·`#lockBtn`·비밀번호 칸이 없음, 켜기 전 mp3 요청 0건, 새로 고침·새 탭 모두 같음, `timer.html` 의 noindex, `board.html` 에는 `timer.js`·`timer.css` 없이 `#timerLink` 만 있고 비밀번호 없이 링크로 들어가면 바로 본 화면, 프로젝터 보기(`?tv=1`)에서는 링크 숨김, 다른 화면에 timer 링크 없음) ② 스톱워치(시작·멈춤 값 고정·이어서·랩·65초 건너뛰기·초기화) ③ 타이머(빠른 단추·입력 보정·감소·멈춤·이어서·초기화·0 이 되면 `done`·"시간 종료"·한 번만·다시 시작·큰 시간 건너뛰기) ④ 브금 켜기·끄기(처음 꺼짐·켜면 play 한 번·끄면 pause·다시 켜면 load 없이 play·꺼짐일 때 종료음이 AudioContext 를 안 만듦·화면에 iframe·video·controls 없음) ⑤ 화면 크기(1920×1080·1366×768·1280×720·390px, **탭마다 따로**: 숫자·단추가 화면 안, ≥1280×720 에서 세로 스크롤 없음, 독이 탭·숫자·단추를 안 가림(`elementFromPoint`), 독이 머리 줄 안(≥1100)·패널 위(<1100), 390px 가로 넘침 0, 브금 오류 안내가 떠 있어도 마찬가지) ⑥ 브라우저 탭 두 개가 서로 안 간섭 ⑦ 브금 실패(`NotAllowedError` → "시작하지 못했어요"·꺼짐 유지, 파일 오류·`error` 이벤트 → "불러오지 못했어요"·다시 누르면 `load`+`play`, 대기 중에 끄면 늦은 결과가 와도 꺼짐 유지, "불러오는 중" 안내는 `playing` 에서 지워짐, 켜진 채 바깥 `pause` 이벤트가 오면 꺼짐 표시·다시 누르면 재시도) ⑧ DB 호출 0건(쓰고 새로 고쳐도 `board_state`·`admin_*`·`open_*` 요청이 없고 비밀번호 칸도 없음) ⑨ 스톱워치 100분 이상에서 숫자가 칸 안 ⑩ 탭 구조·접근성(tablist/tab/tabpanel·aria-selected·aria-controls·aria-labelledby·roving tabindex·클릭·←→(순환)·Home·End) ⑪ 탭을 바꿔도 시간이 계속 감(멈춤 상태는 유지) ⑫ 오디오가 탭을 바꿔도 이어짐(`#bgmAudio` 1개·같은 노드(`data-probe`)·탭 전환 중 play/pause/load 0건·끄면 pause·다시 켜면 load 없이 play·독 같은 자리) ⑬ 다른 탭에서 타이머가 끝나면 `timer-tab-badge`·`document.title` 표시, 타이머 탭을 열면 원래대로, 종료음은 브금 켜짐일 때만, 타이머 탭을 보다 `document.hidden` 이 된 채 끝나도 제목·읽기용 안내(`timer-sr-done`) 표시 ⑭ 탭 기억(`localStorage` `timer-tab`, 새로 고침·잘못된 값·접근 막힘) ⑮ 1920×1080 프로젝터(스톱워치 숫자 ≥ 200px·단추 ≥ 64px·가로 넘침 0·랩 8줄·"시간 종료"·안내가 함께 있어도 한 화면·안내가 나와도 레이아웃이 안 튐) ⑯ 유튜브 흔적 없음(script·iframe·`window.YT`·youtube·googlevideo·ytimg 요청 0건) ⑰ 음원 파일이 실제로 없을 때(이 시나리오만 가짜 audio 없이 실제 `<audio>`, `audio/stopwatch-bgm.mp3` 요청은 `route` 로 404 응답: 켜면 "불러오지 못했어요" 안내·꺼짐 유지·`__timer.bgm().error`, 스톱워치·타이머 정상, 다시 누르면 재시도 요청, 탭 전환 정상). 모든 브라우저 context 에 `guardNetwork` 를 걸어 운영 요청 0건을 확인해요.

`reset.mjs`(초기화 시험): 일곱 항목(팀·방·아침 메뉴·점심·자유시간·탑승 차량·팀 점수)과 차량 목록·운전자·일정표를 채운 뒤, 전체 초기화(취소/확인, 점수도 0점으로, 확인 문구 끝 `점수 N팀`)·항목별 초기화 일곱 개가 그 항목만 비우는지(사람 칸 여섯 개는 팀 점수를 안 건드리고, **점수 초기화**는 `admin_clear(score)` 한 번으로 점수만 0이고 사람 칸·일정표·차량 목록은 그대로), 확인은 confirm 한 번뿐이고 백업 상자·파일 받기가 없는지, 마감 뒤 확인 문구(`page.clock.setFixedTime`으로 화면 시계만 마감 뒤로 — 서버 `choices_closed()`는 실제 시계), 초기화 뒤 참가자 메인이 "아직 안 골랐어요/안 뽑았어요"인지, 중간 실패(`page.route`로 `admin_clear(lunch)` 한 번 실패 → "아직 남은 것: 점심·자유시간·탑승 차량·점수", 점수 단계만 실패)·점수 함수가 없는 예전 DB(`server.missing`으로 `score_state`만 404: 점수 초기화는 안내만, 전체 초기화는 점수 단계를 그냥 지나감) 뒤 다시 눌러 이어지는지를 봐요. 예전 DB 에서 점수 단계를 건너뛴 전체 초기화의 끝 문구는 "점수 비움"이라 하지 않고 "점수 단계는 DB가 아직 새 버전이 아니라 건너뜀"이라고 사실대로 알려요.

`score.mjs`(발표용 점수판 `score.html` 시험, 시나리오 번호로 골라 돌려요 `node run.mjs score 1 6`; 모든 context 에 `guardNetwork`를 걸어 운영 요청 0건을 확인하고 견본 명단·시험용 비밀번호만 써요. 흔들리지 않게 고정 대기 대신 `window.__score`(`phase`·`busy`·`animating`·`shown`·`server`·`spinning`·`calls`·`errorKind` 등)와 `window.__scoreAudio`(소리 요청 기록 `{dir:'up'|'down'|'test', played, muted, ms}`·`cuts`·`state`)를 기다려요):
1) 비밀번호 없이 열림: 입구(`#loginView`)·잠그기 단추·비밀번호 칸이 없고, 저장된 관리자 비밀번호·`sessionStorage` 기억도 안 읽음, 열자마자 점수·이름이 보임, 부른 함수는 `open_score_state`·`open_team_people`·`open_score_add` 뿐이고 `p_code` 를 안 보냄(관리자 함수 `score_state`·`score_add`·`board_state` 요청 0건), 연습 모드·새 탭·새로 고침도 같음, 잠그기·다시 연결 단추 없음.
2) 네 팀 +/−·직접 입력 더하기/빼기·거절 입력·한도와 DB(`team_scores`)=화면, 서버 함수 `open_score_add`(동시 20번 합산·오류 문구·±1,000,000/±1,000,000,000 경계·`anon`은 표를 직접 못 읽고 못 씀·`supabase.sql` 다시 적용해도 점수 유지).
3) 연타·Enter 두 번·키 반복(repeat)이 요청 한 번(응답을 느리게), 연출 중 같은 팀 연속·다른 팀 바로 이어서(두 팀이 동시에 돎), 마지막 값으로 정확히 멈춤, 연출 길이 1.8~2.5초(+999,999여도). **세어 올라가기/내려가기**: 네 팀을 한꺼번에 줘 놓고 15ms 마다(`setInterval`, `requestAnimationFrame` 대기 없음) 팀별 표본(`__score.display`·`data-cur`·자리별 칸의 `data-d`/`.roll`/변환/위치)을 모아, 0→+100·1,200→+100·20→+10·130→−50·99→100·1,000→999·5→−45·0→+999,999 가 각각 이전 값과 새 값 **사이**에서 **한 방향으로만**(올릴 땐 늘고 내릴 땐 줆) 움직이고 끝에서 정확한 값(`display`·`shown`·`data-cur`·DB)에 멈추는지, 연출 길이 1.8~2.5초, 마지막 8걸음(차이가 작으면 모든 걸음)이 건너뛰지 않고 보이는지, 처음 빠르고(절반이 0.7초 안) 끝에서 느린지(마지막 10%가 0.6초 넘게), 일의 자리가 올릴 땐 위로·내릴 땐 아래로 굴러가는지, **바뀌지 않는 자리가 가만히**인지(1,200→1,300 도중 천의 자리는 `'1'`·굴러가지 않음·x 위치 그대로, 20→30 도중 28 이하에서 십의 자리 그대로), 자릿수가 바뀔 때(맨 윗자리가 서서히 나타나고 사라짐·쉼표 없음·마이너스 표시가 0 아래에서만), 센 내내 점수가 칸 밖으로 안 나가는지(허용 오차 0), 세는 도중 새 점수(+100 → +50 → −100)가 0 으로 되돌아가지 않고 지금 값에서 이어서 가며 마지막 값 50 에 정확히 멈추는지.
4) 새로 고침 뒤 점수 유지(연출 중·저장 중, 서버엔 한 번만 들어감).
5) 두 브라우저: 다른 쪽 점수가 5초쯤 뒤 반영(소리 요청 0)·동시에 줘도 합산·연출 도중 폴링이 연출을 안 덮음·연출이 도는 내내 `requestAnimationFrame` 예약이 최대 1개(끝에서 다시 맞추는 연출이 루프를 안 늘림).
6) 저장 실패: 서버 400 거절(점수 그대로·빨간 오류·다시 할 수 있음)·응답 끊김(서버 미반영, 자동 재시도 없이 `score_add` 한 번, "아직 반영되지 않았어요, 늦게 반영될 수도 있어요"로 단정하지 않음)·서버엔 반영됐는데 응답만 끊김("저장돼 있었어요", DB엔 한 번만)·점수를 처음 못 받음.
6.1) 응답이 끊긴 요청이 늦게 서버에 도착(`page.route`로 브라우저엔 `abort`, 서버엔 몇 초 뒤 같은 본문 전송): 안내 뒤 같은 점수를 다시 눌러도 DB 는 한 번(두 요청의 `p_req` 같음)·다시 누른 것이 먼저 도착해도 늦은 요청이 안 더해짐·번호는 (팀, 점수)마다 따로 기억돼 **그 사이 다른 점수·다른 팀을 줘도 남음**(F: +50·−10 둘 다 끊긴 뒤 다시 누르면 각자 옛 번호, 성공한 번호만 지워짐 / G: 늦은 요청이 먼저 도착한 뒤 −10 을 주고 +50 을 다시 눌러도 한 번만)·기억하지 않은 다른 (팀, 점수)는 새 번호(옛 요청이 나중에 반영되는 알려진 위험)·서버 400 거절 뒤엔 새 번호.
6.2) 요청을 23초 붙잡아(브라우저는 20초에 포기) 같은 경로 시험(약 24초).
6.3) DB 직접 `open_score_add(…, p_req)`: 같은 번호 순차·동시 12번·번호 둘 섞어 동시에 한 번씩, 한도 초과로 실패한 번호는 기록 안 돼 다시 쓸 수 있음, 잘못된 형식(7자·65자·공백·따옴표·한글·점·빈 글자·줄바꿈) 오류, 24시간 지난 줄 삭제, `anon` 직접 읽기·쓰기 차단·RLS, 점수·전체 초기화가 번호를 안 지움(초기화 뒤 늦게 온 같은 요청이 안 더해짐), `supabase.sql` 다시 적용해도 점수·번호 유지·옛 세 인자 `score_add` 정리, 대리 서버가 `p_req`를 그대로 넘김.
6.4) `+N` 표시·소리·도는 방향은 내가 준 점수 기준(다른 탭이 방금 같은 팀을 바꿔 화면과 서버가 달라도), 최종 표시값은 서버 값, 폴링으로 따라올 때만 차이를 표시(소리 없음).
6.5) 직접 입력 부호: 더하기는 입력한 부호 그대로·빼기는 늘 마이너스(`-50`·`50`·`+50` 모두), Shift+Enter, `-1,000,000`이 입력 칸에 잘리지 않고 들어감(`pressSequentially`로 `maxlength` 적용), 저장 중에 쳐 둔 다음 숫자는 저장이 끝나도 남고 보낸 값 그대로면 비워짐.
7) 연습 모드: 비밀번호 없이 열리고 DB 요청 0건, 연출·소리·되돌리기는 동작, 새로 고치면 0점.
8) 관리자 페이지 **점수 초기화**가 열려 있는 점수판에 따라옴(소리 없음), 낡은 되돌리기(내가 준 것이 아닌 변화로 그 팀이 맞춰지면 되돌리기 단추·`#undoWhat` 비움, `U` 요청 0건·다른 팀 변화로는 안 지워짐).
9) 움직임 줄이기: 굴러가는 칸(두 숫자가 든 `strip`·`.roll`)·`animating`이 한 번도 없이 바로 새 점수(`display`·`data-cur`도 바로 그 값, 중간 값 없음), 소리는 600ms.
10) 1920×1080·1280×720에서 네 팀·네 점수·조작부가 화면 안·서로 안 겹침(처음·도는 중·999,999,999와 −123,456,789·오류 상자·이름 많은 팀·아주 긴 이름·이름 숨김·연습), 점수 글자가 이름·조작부보다 큼(9자리 점수가 팀 이름 글자보다 약간 작아지는 것은 허용하고 알려만 줘요). 자릿수가 바뀌는 연출(1→3→6자리·음수·줄어듦)을 이어서 하는 내내 네 점수가 점수 칸 밖으로 한 번도 안 나가야 해요(허용 오차 0, 튀어 오르는 강조까지 포함 — 4자리 점수에서 `hitUp` 곡선이 끝점을 넘어 튀는 것까지 잡도록 시나리오 3에서도 같은 감시를 해요).
11) 소리 요청 관측: 올릴 때 `up`·내릴 때 `down`·소리 시험 `test` 각 1건, 연달아 줄 때 이전 소리를 끊는 `cuts`, 끄면 `played:false`로 기록 유지, 새로 고친 뒤 첫 점수부터 요청·오디오 `running`, 연출 길이≈소리 길이, 소리를 켜면 "소리가 꺼져 있어서 안 들려요" 안내만 지워짐(다른 안내는 그대로).
12) 키보드(`1`~`4`·`Q W E`·`A S`·`Enter`/`Shift+Enter`·`U`·`M`·`H`)·입력 중엔 가로채지 않음·반복 키 무시(`M`·`H`를 누르고 있어도 한 번만)·되돌리기(반대 값·연출과 소리·한 번만)·팀을 안 고르고 주기.
13) 이름: 팀별·안 뽑힌 팀은 이름 없이·같은 이름은 (부서)·HTML 이 든 이름이 태그로 안 들어감·이름 숨기기 유지.

`admin_shuffle.mjs`(자동 섞기 시험): 1) 단추 여섯 개의 이름(`○○ 자동 섞기 · 안 뽑은 사람만`·`○○ 전부 새로 섞기`)·자리(팀·객실표·탑승 차량 칸 아래 `.tools2` 맨 앞, fill → all)가 같은 규칙이고 고르는 칸·초기화 칸에는 없는지, 2) 세 항목 × 두 동작마다 확인 confirm 한 번·첫 줄 문구(대상 인원), 취소하면 쓰기 요청 0건, 확인하면 `admin_shuffle(p_what, p_mode)` 한 번, 결과 안내(`assigned`·`cleared`), 그 항목만 바뀌고 다른 항목·명단·차량 목록은 그대로(DB 비교), 3) 마감 뒤(`page.clock.setFixedTime`)에도 동작하고 탑승 차량은 "결과가 최종" 안내, 4) 성별 없는 사람(방)·운전자(차량) 건너뜀을 이름·부서로 알림(방 전부 새로 섞기는 성별이 없는데 방이 있는 사람이 있으면 "방이 비워져요" 줄도), 명단이 비면 "명단을 먼저 넣어 주세요"(다시 눌러 달라는 말 없음), 5) 0명이면 확인·호출 없이 "넣을 사람이 없어요", 6) 느린 응답(6초, `page.route`) 동안 여섯 단추가 잠기고 5초 자동 새로 받기가 돌아도 그대로·여러 번 눌러도 요청 한 번, 7) 실패(400)면 "아무것도 바뀌지 않았어요"와 이유, 다시 누르면 됨, 8) 함수 없는 예전 DB(`startServer({ missing })`/`server.missing` 으로 `admin_shuffle` 만 404 `PGRST202`): 방은 예전 방식(`admin_assign`)으로 대신 + "예전 방식으로 나눴어요", 팀·차량은 안내만, 9) 팀·탑승 차량·전체 초기화 뒤에는 그 항목의 "자동으로 넣었어요…" 결과 문구가 지워지고(방은 기존대로), 아침 메뉴 초기화가 `admin_clear(menu)` 한 번으로 메뉴만 비우고, 예전 DB(`'menu'` 거절)에서는 `admin_assign(menu)`로 대신, 10) 390px에서 단추가 화면 안·높이 40px 이상, 1280px 36px·한 줄, 프로젝터 보기에서는 안 보임. `SHOT_DIR=폴더`를 주면 390px·1280px·프로젝터 보기 화면을 찍어 둬요.

`admin_align.mjs`(관리자 페이지 정렬 시험): 한눈에 보기의 차량 열·타일(운전자 포함)·정렬, 차량 자료를 못 받았을 때(`board_cars`를 `page.route`로 막음) `-`·분류 단추 없음·엑셀 차량 칸 빈칸과 안내, 분류 단추(차량·아침 메뉴·점심·자유시간·방·팀)의 인원수·누르기·함께 걸기·조건 지우기, 엑셀 파일과 명단 전체 삭제 전 백업 파일의 열, 마감 안내 네 칸이 같은 틀·제목 바로 아래인지, "조식"이 화면에 없는지(식당 복사 글만 예외), 팀 숫자·팀 대신 정하기 문구, 팀·객실표 안내와 `draw.html` 링크 세 곳(버튼 모양), 프로젝터 보기 경고, 프로젝터 보기(`?tv=1`, 팀 열 → 팀을 아직 안 뽑은 사람 → 아침 메뉴가 펼친 채 큰 글씨로), 390px에서 가로로 안 넘치는지(칸 제목 줄의 제목·숫자가 겹치지 않는지 포함)를 봐요.
11~15번(새로 더함): 11) 마감 안내 네 칸·탑승 차량 안내의 마감 전 문구와 마감 뒤 "마감됐어요(…)" 문구(`page.clock.setFixedTime`으로 화면 시계를 마감 전·후로 고정), 그리고 `page.clock.install` + `fastForward` 로 화면을 연 채 마감을 넘겼을 때 문구가 바뀌고 열린 칸·입력값이 그대로인지, 12) 자유시간 복사 단추(칸 안 아래 도구 줄·복사 글의 스키·휴식·안 고른 사람 명단·클립보드 허용/막힘), 13) 390px 한눈에 보기 표가 옆으로 안 밀리고 여덟 열이 모두 보이는지·누르는 자리 40px 이상·백업 확인 상자와 이름 메뉴가 화면 안인지·1280px 모양이 그대로인지, 14) 늦게 온 사람 빠른 추가 오류가 `#quickMsg`에 나오는지, 15) 프로젝터 보기에서 `board_cars` 를 안 받고 관리자 페이지로 돌아오면 곧바로 받는지. 5번(마감 안내)은 화면 시계를 마감 전으로 고정해 시험을 언제 돌려도 같아요.
16~20번(아침 메뉴·점심·자유시간 세 칸을 같은 구성으로 맞춘 것): 16) 세 칸의 요소 순서(제목 줄 → 마감 안내 → 목록 → 도구 줄[직접 고치기 토글 · 복사 단추] → 안내줄 → 복사 상자)·id 짝(`○Deadline`·`○Move`·`○Copy`·`○CopyMsg`·`○CopyBox`·`○Count`)·묶음 제목·"아직 안 고른 사람"·이름표(이름 직급 · 부서, 직급 높은 순)·글자 크기/여백/도구 줄 모양(computed style)이 같고, 자유시간만 술 금지 안내가 더 있고, 아침 메뉴 칸의 관리용 요소는 모두 `admin-only`인지, 17) 세 칸 각각 직접 고치기가 꺼짐 기본 → 켜면 고르는 칸 29개 → 바꾸면 `admin_assign(menu|lunch|activity)` 한 번(그 사람만, DB 반영, 칸 안 묶음 이동) → 참가자 화면(index.html, 견본 로그인)에 반영 → "안 고름"으로 비우기(빈 값) → 끄면 보기만 → 저장 실패(`page.route`로 400) 시 고르는 칸이 되돌아오고 오류 안내 → 고르는 칸을 잡고 있는 동안 DB가 바뀌고 5초 새로고침이 돌아도 칸 열림·토글·초점·값 유지, 나오면 맞춤 → 마감 뒤(`page.clock.setFixedTime`)에도 바뀜, 18) 복사 글 한 줄(아침 메뉴 "조식"·점심 "점심")·클립보드 허용/막힘(직접 복사 상자)·직접 고친 인원 반영·세 상자가 안 섞임, 19) 프로젝터 보기(`?tv=1`)에서 직접 고치기·복사·안내줄·고르는 칸이 안 보이고(켜 둔 채 가도) 아침 메뉴 이름표·글자 크기·제목 줄 숫자가 예전 그대로(부서·이름순, 이름·부서만), 돌아오면 다시 보임, 20) 390px에서 세 칸의 도구 줄 자리·크기가 같고 누르는 자리 40px 이상·가로로 안 넘침, 1280px에서 도구 줄 크기가 같음.
9·10번은 칸 통일 시험이에요: `#boardView` 바로 아래 칸이 모두 `details.card`이고 제목 줄이 `.sum-t` + `small.sum-n#…Count`뿐(단추 없음)이며 모양이 모두 같은지, 칸 순서(한눈에 보기 → 일정표 → 탑승 차량 → 아침 메뉴 → 점심 → 자유시간 → 객실표 → 팀 → 팀 점수 → 명단 관리 → 초기화), 처음엔 한눈에 보기만 펼침, 접힌 제목 줄 숫자, 열고 닫은 상태가 새로 고침 뒤 유지(`team-picker-board-open`), 5초 자동 새로고침 중 열린 칸·입력값·초점 유지와 접힌 칸 숫자 갱신, 칸마다 접었다 편 뒤 기능(정렬·일정 고치기·직접 옮기기/고치기·차량 목록 고치기·복사·방 전부 새로 섞기(확인 취소)·이름 메뉴·분류·수정·초기화 확인), `localStorage`가 막혀도 오류 없이 동작하는지.
21번(팀 점수 칸): 접힌 제목 줄 숫자 `빨강 N · 파랑 N · 노랑 N · 초록 N`(마이너스도 그대로)·칸 안 네 팀 점수·5초 새로고침이 `score_state`를 불러 다른 곳에서 바뀐 점수를 따라오고 열린 칸은 그대로·읽기만 하고 점수 입력 칸이 없는지. 맨 위 `#scoreLink`·팀 점수 칸 `#scoreLinkCard`는 `a.btn`으로 `#drawLink`와 같은 모양(14px·높이 36px 이상·테두리·밑줄 없음)·`#drawLink` 오른쪽 옆·목적지 `score.html`(두 곳), 프로젝터 보기(`?tv=1`)에서는 점수판 링크·팀 점수 칸이 안 보이고, 390px에서 `#scoreLink`가 보이고 40px 이상. 22번: 점수 받기(`score_state`)만 3초 늦어도 명단은 안 늦고, 그 사이 새로 그려진 명단을 늦게 끝난 예전 새로고침이 덮어쓰지 않는지(`#stats`를 계속 봄)·확인 문구의 점수 팀 수는 지금 것인지. 5초 새로고침이 `score_state`도 부르므로 직접 고치기 시험의 쓰기 호출 필터에도 `score_state`가 빠져 있어요.
23번(소고기 미역국 뺌, 2026-11-30): 서버가 `choose_menu`(마감 뒤에도 값 검사가 먼저라 "메뉴를 다시 골라 주세요")·`admin_assign('menu')`·`admin_update`(menu)의 `miyeok`을 거절하고("보낸 내용이 올바르지 않아요") `hwangtae`·`""`(비움)·menu 키 없음은 그대로 되는지, 관리자 아침 메뉴 칸의 묶음(메뉴 2개 + 아직 안 고른 사람)·고르는 칸 선택지(안 고름·우거지·황태)·분류 단추·참가자 아침 고르기 카드 2개·두 화면에 "미역" 글자와 미역국 사진 요청이 없는지. 같은 거절은 `admin_shuffle_db_test.sh`에서도 마감 전·후로 DB 에 직접 봐요. 견본 명단(`--picked`)의 아침 메뉴는 우거지·황태 6명씩이에요.
- 같은 context 의 페이지끼리 `localStorage`를 같이 쓰므로, 시험은 탭을 처음 열 때만 칸 열림 기억(`team-picker-board-open`)을 지워요(`openBoard`의 `addInitScript` + `sessionStorage`). 칸을 펼 때는 `openCard`(이미 펴져 있으면 그대로)를 써요.

- 관리자 비밀번호(시험용): `test-admin-code-0000` (`db.mjs`의 `ADMIN_CODE`). `supabase.sql`은 고치지 않고, 적용할 때 `admin_code` 입력 줄만 이 값으로 바꿔요.
- 데이터 폴더 `tests/.pgdata`(`PGTEST_DATA`로 바꿈), 로그 `tests/.pgdata.log`는 gitignore. 이미 돌고 있는 다른 postgres는 건드리지 않아요(포트가 쓰이고 있으면 멈춰요. `PGTEST_PORT`로 바꿔요).
- `psql -h 127.0.0.1 -p 54329 -U postgres draw_test`로 직접 들여다볼 수 있어요.

## 견본 명단 (`seed.mjs`)

29명: 남 20·여 9, 부서 6(`시험영업부`…`시험기획부`), 임원 4(대표이사·상무·이사·전무). 이름은 `견본가`, `견본나`, … `견본고`.
`--picked`는 id 1~12에 팀·아침, 1~10 중 성별 있는 사람에 방, 1~8에 점심, 1~6에 자유시간을 채워요(팀 균형을 맞춘 값이 아니라 화면 시험용).
코드에서는 `resetRoster(client, { picked, noGender })`, `applyPicked(client)`, `roster()`를 써요. `resetRoster`는 명단·변경 기록·일정표를 비우고 id를 1부터 다시 매겨요.
관리자 페이지 시험이 같이 쓰는 것도 여기 있어요: `fillWithCars(client)`(`--picked` + 차량 목록·운전자 + 차량 손님 5명), `peopleRows`·`configRows`·`filled`·`diff`(전·후 명단 비교).

## 대리 서버 (`server.mjs`)

```js
import { startServer } from './server.mjs';
const server = await startServer({ port: 0 });   // 0 = 빈 포트 아무거나. server.url, server.calls(받은 rpc 기록 {fn,args,status,ms}), await server.close()
// 예전 DB 흉내: startServer({ port: 0, missing: ['admin_shuffle'] }) 또는 server.missing.add('admin_shuffle') — 그 함수만 404 PGRST202
```

- 저장소 루트의 정적 파일을 내줘요(`tests/`와 `.`으로 시작하는 것은 안 내줘요).
- `POST /rest/v1/rpc/<함수>`(`[a-z_]+`만): 로컬 DB에서 `set local role anon` 상태로 `함수(p_x := …)`를 불러요. 성공 200 + JSON(void 는 204), 함수에서 낸 오류는 400 + `{message, code, details, hint}`, 없는 함수·인자는 404 `PGRST202`. `anon`이 못 부르는 함수는 400(`42501`)이라 실제 권한도 그대로 시험돼요. 요청 제한 시간은 운영처럼 8초.
- 마감: `choices_closed()`는 실제 시계를 써요(2026-11-25 15:00 KST 이후에는 점심·아침·자유시간 고르기가 거절돼요). 그 뒤에 시험하려면 마감이 지난 상태가 정상 동작이에요.

## Playwright 도우미 (`helpers.mjs`)

```js
import { openTestBrowser } from './helpers.mjs';
const env = await openTestBrowser(server.url);    // { browser, context, guard, newPage(), close() }
const page = await env.newPage();
await page.goto(`${server.url}/board.html`);
// ... 시험 ...
env.guard.assertClean();                          // 허용 안 된 외부 요청이 있었으면 여기서 throw
await env.close();
```

이미 만든 context/page에는 `await guardNetwork(context, server.url)`만 걸면 돼요(새 context마다 따로 걸어야 해요. `launchBrowser()`도 따로 써요).

여러 시험 파일이 같이 쓰는 도우미도 `helpers.mjs` 에 모여 있어요(파일마다 복사하지 않아요): `guardedContext(browser, url, opts)`(새 context + 가드), `passCounter()`(관리자·사전 답사 시험의 `ok`·`eq`), `dialogs(page, answer?)`(확인 상자 모으기·대답), `rememberAdmin(target, open?)`(관리자 페이지에 들어간 적 있는 기기 흉내), `participantLogin(page, {dept, name})`(index.html 로그인), `enterGate(page, …)`(예전 비밀번호 입구 도우미 — 화면들이 비밀번호 없이 열리게 되어 지금 시험은 안 써요), `scenarioRunner(…)`(draw·score 의 시나리오 돌리기·`newCtx`), `tid`·`sleep`·`waitFn`.

**운영 DB를 막는 방법(두 겹)**
1. `route('**/*')`: `https://*.supabase.co/**`는 경로·본문만 로컬 대리 서버로 넘겨 답을 돌려주고(운영으로는 연결하지 않음), 로컬 주소·`data:`·`blob:`·`about:` 말고는 모두 abort 하며 `guard.blocked`에 적어요. `assertClean()`이 이게 비어 있는지 확인해요. `guard.proxied`는 로컬로 돌린 요청 목록이에요.
2. Chrome 실행 인자 `--host-resolver-rules`로 `127.0.0.1`/`localhost` 말고는 이름 풀이 자체를 막아요(`route`에 안 잡히는 웹소켓도 막힘).

## 알아 둘 점

- 같은 context 의 페이지끼리는 `localStorage`를 공유해요. 관리자 화면은 비밀번호를 저장하므로, 로그인 실패를 시험하려면 새 context 를 써요(`smoke.mjs` 참고).
- 시험마다 상태를 맞추려면 `resetRoster`로 다시 넣어요. DB를 통째로 새로 만들려면 `db-up`(`buildSchema()`).
- 참가자 메인에서 방·팀 뽑기 단추(`#goRoom`, `#goTeam`)는 숨겨져 있어요(`hidden`). 로그인 확인에는 `#goMenu`를 써요.
- 화면의 `supabase.js`에 `integrity` 해시가 있어요. 대리 서버가 파일을 그대로 내주므로 문제없지만, 파일을 바꾸면 해시도 맞춰야 해요.
