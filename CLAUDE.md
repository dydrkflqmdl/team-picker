# 이 저장소에서 일할 때

워크숍 사이트(정적 HTML + Supabase). 자세한 시험 안내는 `tests/README.md`.

## 시험
- 작업 중에는 고친 부분의 묶음만 돌린다: `cd tests && node run.mjs <묶음> [시나리오 번호...]`(smoke·draw·score·reset·admin·shuffle·visit·timer) 또는 DB 셸 시험 하나(`bash tests/…_test.sh`).
- 전체는 PR 직전에 한 번: `cd tests && node run.mjs all --full`(묶음을 동시에, 로그는 `tests/.out/all/`).
- 시험은 로컬 postgres·대리 서버에서만 돈다. 브라우저 context 에는 늘 `guardNetwork` 를 건다.
- 사이트 파일(`*.js`·`*.css`)을 고치면 그 파일을 부르는 모든 HTML 의 `?v=N` 을 하나 올린다.

## 하지 말 것
- 운영 Supabase·운영 사이트에 요청하지 않는다(시험·확인 모두). 서버 주소·열쇠·비밀번호를 출력하지 않는다.
- 실명 명단 파일(`roster*`, CSV·엑셀 등 `.gitignore` 에 적힌 것)은 열거나 만들거나 올리지 않는다. 시험 명단은 지어낸 견본 이름만 쓴다.
