---
phase: 45-account-budget-sync
plan: 13
subsystem: testing
tags: [playwright, e2e, admin, settlement, budget-sync, runbook, bash, postgrest]

requires:
  - phase: 45-10
    provides: "AccountBudgetSync 블록 · BaselinePanel · data-slot account-budget-sync* · ACCOUNT_BUDGET_SYNC_TEXT"
  - phase: 45-11
    provides: "시트 배치 · admin-account-cost-sync-busy 거절 줄 · admin-account-sync-chip 행 칩 · D-15 hideBudgetMismatch"
  - phase: 45-12
    provides: "settlement-pend-line · settlement-pend-guide · retrySyncBusy 문구"
  - phase: 45-08
    provides: "POST …/budget-sync/baseline · …/pause · 409 BUDGET_SYNC_BUSY 계약 · 개요 budgetSync"
  - phase: 45-09
    provides: "SettlementWriteResponse.syncBusy · sync_busy pend"
provides:
  - "e2e P45-A1 ~ A3(계좌 메뉴 동기화) · P45-S1(정산 체결 중 미반영)"
  - "mockAdminApi 옵션 budgetSync · budgetSaveReject · 목 경로 budget-sync/baseline · pause · ADMIN_USERS_FIXTURE_P45"
  - "mockSettlementApi 옵션 fixture · retrySyncBusy · SETTLEMENT_FIXTURE_SYNC_BUSY"
  - "45-ENABLE-RUNBOOK.md — 켜기 전 확인 · 배포 순서 · 배포 직후 확인 · 계좌마다 켜기 · UAT 대본(장중 / 20:00 뒤) · 켜기 전 확인 결과 (D-20) 빈 표"
  - "scripts/budget-sync-precheck.sh — D-20 읽기 전용 확인(① KYOBO112 셋 다 0 ② 커서 epoch ③ 저널 계좌번호 대조 ④ 옛 빌드 서버 등록)"
  - "docs/relay-operations.md 절 「예수금 서버 간 동기화」 — 평소 규칙 다섯"
affects: [45-14, 45-15, 45-17]

actuals:
  tokens: 13300
  tasks: 3
  commits: 5
plan_head_before: ab3153d94cc251129d6db849aecf43e40deb3058
plan_head_after: c94f2041e540570fcf06b126ed9c24a4eb1ca103

tech-stack:
  added: []
  patterns:
    - "e2e 목 동기화 상태는 옵션이 없으면 키 자체를 두지 않는다(「확인 전」) — 빈 맵 기본값은 D-15 로 기존 불일치 줄을 감춰 P36 시험을 깬다"
    - "운영 확인 스크립트는 PostgREST GET + 안정 order + limit/offset 빈 페이지까지 · 키는 curl -K - 표준 입력 설정 · 계좌 끝 4자리 · bash 3.2"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/45-ENABLE-RUNBOOK.md
    - scripts/budget-sync-precheck.sh
  modified:
    - webapp/e2e/fixtures/admin.ts
    - webapp/e2e/specs/admin-accounts.spec.ts
    - webapp/e2e/fixtures/settlement.ts
    - webapp/e2e/specs/admin-settlement.spec.ts
    - docs/relay-operations.md

key-decisions:
  - "P45 시나리오는 P36 을 복제한 ADMIN_USERS_FIXTURE_P45(alex KB 두 계좌 예수금만 바꿈) — P36 숫자 · 행 수를 쓰는 AC-1 ~ AC-4 는 그대로"
  - "P45-A3 은 브라우저 시계를 평일 장중(12/4 14:32 KST)에 고정 — 패널 장중 줄이 있는 최악 배치를 늘 재고, 시험 결과가 돌리는 시각에 따라 갈리지 않게"
  - "정산 거절 픽스처는 시드 9번 줄 복사본의 pend 만 바꾸고 reflect 를 true 로(미반영은 반영을 요청한 줄에만 생긴다) — 원 시드 배열 · SETTLEMENT_FIXTURE 는 그대로"
  - "precheck 는 대상 계좌를 dma_account_servers active 2대 이상 + 대상 서버 포함으로 정하고, 저널 행 계좌번호를 마스터 문자열과 정확히 · 정규화 뒤로 두 번 대조해 「모양만 다름」 을 따로 센다"
  - "precheck 키 전달은 smoke-relay 의 -H 명령줄 대신 curl -K - 표준 입력 설정(프로세스 목록에도 안 남음) — 그 밖 자격증명 해석은 smoke-relay 꼴 그대로"

patterns-established:
  - "런북의 relay 재시작 줄은 같은 물리 줄에 20:00 을 적는다 · 뒤 게이트가 쓰는 표지 줄(D-20 확인 완료 등)은 틀에 미리 쓰지 않는다"

requirements-completed: []

coverage:
  - id: D1
    description: "P45-A1 — 시작 전 블록(꺼짐 · 서버 값 줄 · 값 다름 warn 줄 · D-15 불일치 줄 감춤) → 기준점 맞추기 패널(주문 서버 미리 선택 · 387,401,657원으로 맞추고 시작) → POST 바디 { budgetKrw: 387401657 } → 패널 닫힘 · 다시 읽은 블록 켜짐"
    verification:
      - kind: e2e
        ref: "webapp/e2e/specs/admin-accounts.spec.ts#P45-A1 1080 — 시작 전 블록 · 기준점 맞추기 → 켜짐"
        status: pass
    human_judgment: false
  - id: D2
    description: "P45-A2 — 켜진 계좌 예수금 저장 409 BUDGET_SYNC_BUSY → 고정 거절 줄 · aria-invalid · 입력값 유지 · 원문 없음 · 상태 불변 / 목록 「예수금이 달라요」 칩 1개"
    verification:
      - kind: e2e
        ref: "webapp/e2e/specs/admin-accounts.spec.ts#P45-A2 1080 — 켜진 계좌 예수금 저장 거절 줄 · 목록 「예수금이 달라요」 칩"
        status: pass
    human_judgment: false
  - id: D3
    description: "P45-A3 — 폰 390 블록 · 패널(장중 줄 포함) 가로 넘침 0 · 실행 단추 · 직접 입력 칸 자기 넘침 0"
    verification:
      - kind: e2e
        ref: "webapp/e2e/specs/admin-accounts.spec.ts#P45-A3 폰 390 — 블록 · 패널 가로 넘침 0"
        status: pass
    human_judgment: false
  - id: D4
    description: "P45-S1 — 체결 중 미반영 사유 줄 · 다시 반영 안내 줄(1,000만을 빼서) · 다시 반영 syncBusy 거절 문장 · P44 시험 9건 그대로 통과"
    verification:
      - kind: e2e
        ref: "webapp/e2e/specs/admin-settlement.spec.ts#P45-S1 1440 — 체결 중 미반영 사유 · 안내 줄 · 다시 반영 거절"
        status: pass
    human_judgment: false
  - id: D5
    description: "45-ENABLE-RUNBOOK.md — 절 여섯 · relay 재시작 줄 모두 20:00 · UAT 장중 / 20:00 뒤 두 묶음 · 표지 줄 없음"
    verification:
      - kind: other
        ref: "plan T3 <automated> → RUNBOOK-OK · grep 「^## 」 7 · 표지 줄 grep 0"
        status: pass
    human_judgment: true
    rationale: "절차가 운영에서 그대로 따라 할 수 있는지(명령 · 순서 · 문장)는 45-14 · 45-15 에서 사람이 돌려 봐야 안다"
  - id: D6
    description: "scripts/budget-sync-precheck.sh — 읽기 전용 · 비밀 비출력 · 끝 4자리 · 빈 페이지까지 · PRECHECK-DONE"
    verification:
      - kind: other
        ref: "bash -n · 로컬 PostgREST 흉내(합성 데이터 · 1,500 · 1,200행 두 쪽) 대상 macOS bash 3.2 실행 → 네 절 표 · 주의 6건 · PRECHECK-DONE"
        status: pass
    human_judgment: true
    rationale: "운영 DB 에는 돌리지 않았다(45-14 메인 세션 몫) — 실제 표 · 열 이름은 마이그레이션에서 옮겼지만 운영 응답(권한 · 행 수 · max-rows 설정)은 첫 실행에서 확인된다"

duration: 21min
completed: 2026-12-04
status: complete
---

# Phase 45 Plan 13: e2e 잠금 · 첫날 켜는 절차 · 켜기 전 확인 스크립트 Summary

**계좌 메뉴 동기화(시작 전 → 기준점 맞추기 → 켜짐 · 저장 거절 줄 · 행 칩 · 폰 390)와 정산 체결 중 미반영을 Playwright 로 한 번씩 잠그고, 첫날 켜는 런북 · UAT 대본(장중 / 20:00 뒤) · 읽기 전용 D-20 확인 스크립트 · relay 운영 규칙 절을 남겼다**

## Performance

- **Duration:** 21분(측정: worktree 부트스트랩 로그 생성 `2026-12-03T15:07:49Z` ~ 정정 커밋 뒤 `15:29Z` · 그 앞 첫 읽기 몇 분은 재지 못함)
- **Completed:** 2026-12-03T15:29Z(KST 12-04 00:29)
- **Tasks:** 3
- **Files modified:** 7(새 2 · 수정 5)

## Accomplishments

- **T1 계좌 메뉴 e2e.** `mockAdminApi` 에 `budgetSync`(개요 상태 · 없으면 키 없음) · `budgetSaveReject`(마스터 `PUT …/budget` 409 `BUDGET_SYNC_BUSY` · `applyCost` 전에 돌려줌) 옵션과 `POST …/budget-sync/baseline`(연결 사용자 active 서버 합집합마다 ok · 그 서버 예수금을 고른 값으로 · `mode: on` · `caughtUp: true`) · `…/pause`(`{ ok: true }` · paused · 켜져 있지 않으면 409 `BUDGET_SYNC_NOT_ON`) 목 경로. `P45-A1` · `A2` · `A3` 세 시험이 UI-SPEC 문구 정본을 글자 그대로 단언한다.
- **T2 정산 e2e.** `SETTLEMENT_FIXTURE_SYNC_BUSY`(시드 9번 줄 복사본 · KB 정근형 `sync_busy` · −1,000만) · `mockSettlementApi` 옵션 `fixture` · `retrySyncBusy`(다시 반영 응답 = 같은 pend + `syncBusy: true`). `P45-S1` 이 사유 줄 · 안내 줄 · 거절 문장 · 다시 불러온 뒤 같은 미반영 줄을 본다.
- **T3 문서 · 스크립트.** 런북 절 여섯(켜기 전 확인 · 배포 순서 · 배포 직후 확인 · 계좌마다 켜기 · UAT 대본 · 켜기 전 확인 결과 (D-20)) + 열린 항목 · 남는 위험 · 관련 문서. 확인 스크립트는 네 절(① KYOBO112 셋 다 0 · ② 커서 epoch · ③ 저널 계좌번호 = 마스터 · ④ 옛 빌드 서버 등록)과 요약 「주의 N건」 · `PRECHECK-DONE`. relay 운영 문서에 평소 규칙 다섯.

## Task Commits

1. **Task 1: e2e 계좌 메뉴 서버 간 동기화** — `351f124f` (test)
2. **Task 2: e2e 정산 체결 중 미반영** — `750f1b6f` (test)
3. **Task 3: 첫날 켜는 절차 · UAT 대본 · 켜기 전 확인 스크립트 · 운영 규칙** — `07bc32ec` (docs)
4. **첫 요약** — `a324a93b` (docs)
5. **정정: 런북 · 운영 규칙 문장** — `c94f2041` (docs — 마무리 검토에서 근거 없는 문장 셋을 고침 · 아래 Deviations 4)

`commits: 5` = `git rev-list --count ab3153d9..c94f2041`(첫 요약 포함 · 이 갱신 커밋 제외 — 45-10 꼴). 플랜 커밋 대장 파일은 만들지 않았다 — 대장을 쓰는 복합 명령이 worktree 격리 검사에 「너무 복잡」 으로 거절됐고, 단순 쓰기는 다시 시도하지 않았다. 디스패치 base `ab3153d9` 로 직접 쟀다.

## Verification

- **기준선(수정 전):** 두 spec 14/14 통과(setup 포함) — 아래 결과의 실패가 모두 이 플랜 몫임을 가르기 위해.
- **E2E-ACCOUNTS-OK:** `pnpm --filter @gh-radar/shared build && … playwright test e2e/specs/admin-accounts.spec.ts --workers=1` → 8 passed(AC-1 ~ AC-4 + P45-A1 ~ A3 + setup).
- **E2E-SETTLE-OK:** `… playwright test e2e/specs/admin-settlement.spec.ts --workers=1` → 11 passed(P44 9건 + P45-S1 + setup).
- **RUNBOOK-OK:** 플랜 T3 `<automated>` 그대로 통과.
- **수락 기준 grep:** `test('P45-A[123]` 3 · `budget-sync`(admin.ts) 4 · `test('P45-S1` 1 · `SETTLEMENT_FIXTURE_SYNC_BUSY` 2 · 런북 `^## ` 7 · 「relay 재시작」 줄 중 20:00 없는 줄 0 · `curl … -X POST|PATCH|DELETE` 0 · `SERVICE_ROLE_KEY` 6 · 「예수금 서버 간 동기화」(relay-operations) 1.
- **추가 점검:** 표지 줄(`D-20 확인 완료` · `- SCHEMA-PUSHED` · `- REMOTE-SCHEMA-OK` · `- SERVER-LIVE` · `- PUSHED` · `- UAT-1 통과` · `UAT 완료`) 줄 머리 grep 0 · 붙은 물결표 0 · 바꾼 e2e 파일 4개 임시 `tsc --noEmit --strict` 오류 0(webapp tsconfig 는 e2e 를 포함하지 않는다) · 스크립트 `POST|PATCH|DELETE|rpc/` 0.
- **스크립트 마른 실행:** 로컬 PostgREST 흉내(합성 데이터 · 키 대조 · offset 페이지)에 macOS `/bin/bash` 3.2 로 돌려 ① 1,509행(두 쪽) · ③ 체결 1,206행(두 쪽) 집계 · 모양만 다른 계좌번호 · 형식 밖 epoch · 커서 없음 · 옛 빌드 등록을 모두 잡고 `PRECHECK-DONE` 으로 끝났다. 운영 DB 는 건드리지 않았다.
- 스크린샷으로 폰 390 패널(장중 줄 · 옵션 줄 · 실행 단추 한 줄)을 눈으로 확인했다.

## Files Created/Modified

- `webapp/e2e/fixtures/admin.ts` — 머리 주석 ⑧ · `ADMIN_USERS_FIXTURE_P45` · `ADMIN_SYNC_*` 상수 · 옵션 `budgetSync` · `budgetSaveReject` · baseline · pause 목
- `webapp/e2e/specs/admin-accounts.spec.ts` — `P45-A1` · `P45-A2` · `P45-A3`
- `webapp/e2e/fixtures/settlement.ts` — `SETTLEMENT_FIXTURE_SYNC_BUSY` · `SYNC_BUSY_ROW_ID` · 옵션 `fixture` · `retrySyncBusy`
- `webapp/e2e/specs/admin-settlement.spec.ts` — `P45-S1`
- `.planning/phases/45-account-budget-sync/45-ENABLE-RUNBOOK.md`(새) — 첫날 절차 · UAT 대본 · 결과 빈 표
- `scripts/budget-sync-precheck.sh`(새 · 실행 권한) — D-20 읽기 전용 확인
- `docs/relay-operations.md` — 절 「예수금 서버 간 동기화 (Phase 45)」

## Decisions Made

frontmatter `key-decisions` 참고.

## Prohibition (frontmatter `prohibitions` — 「precheck 스크립트는 운영 DB 에 쓰지 않고 비밀 값을 출력하지 않는다」)

- **쓰기 0:** 요청은 `supa_get` 한 곳(`curl -fsS -G` · PostgREST 표 GET)뿐 — `-X` · POST · PATCH · DELETE · `rpc/` grep 0. 마른 실행 흉내는 POST 를 405 로 막아 두었고 호출되지 않았다.
- **비밀 비출력:** 키는 env 또는 `workers/master-sync/.env` 에서 읽고 `curl -K -`(표준 입력 설정)로만 넘긴다 — 명령줄 · 표준 출력 · 오류 줄 어디에도 없다. `set -x` 없음. 오류 문구는 표 이름 · offset 만.
- **계좌번호:** 출력은 jq `mask`(「…」 + 끝 4자리)만 · URL 필터에 계좌번호 없음.
- 운영 대상 실행은 45-14 메인 세션 몫이라, 이 금지의 운영 증거(실제 출력)는 그 실행에서 한 번 더 확인된다.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - 보안] precheck 키를 명령줄 `-H` 대신 `curl -K -` 표준 입력 설정으로**
- **Found during:** Task 3
- **Issue:** 플랜은 smoke-relay 의 `supa_get` 꼴을 따르라 했는데, 그 꼴은 서비스롤 키를 `-H` 인자로 넘겨 실행 중 프로세스 목록에 보인다.
- **Fix:** 자격증명 해석(`env_from_file` · `load_supabase_env`)은 그대로 옮기고, 헤더만 `printf … | curl -K -` 로 넘긴다.
- **Files modified:** `scripts/budget-sync-precheck.sh`
- **Verification:** 마른 실행 흉내가 `apikey` · `Authorization` 헤더를 대조해 401 없이 통과.
- **Committed in:** `07bc32ec`

**2. [Rule 2 - 범위 안 보강] precheck ④ 옛 빌드 서버(KB121 · KYOBO127) 등록 대상 계좌**
- **Found during:** Task 3
- **Issue:** must_haves 다섯째 truth 는 읽기 셋(① ② ③)이지만, 셋째 truth 의 런북 ① 이 「대상 계좌가 KB121 · KYOBO127 에도 있는지」 를 켜기 전 확인으로 요구한다. 같은 응답(`dma_account_servers`)에서 바로 나와 추가 호출이 없다.
- **Fix:** ④ 절과 요약 주의 줄을 더했다.
- **Committed in:** `07bc32ec`

**3. [재량] 정산 거절 픽스처 줄에 `reflect: true`**
- 플랜은 「pend 를 바꾼 뷰」 만 말했다. 미반영은 반영을 요청한 줄에만 생기므로 복사본 줄의 `reflect` 도 true 로 두었다(펼침 문장은 pend 가 있으면 reflect 를 보지 않아 단언에는 영향 없음). 원 시드 · `SETTLEMENT_FIXTURE` 는 그대로다.

**4. [Rule 1 - 문서 정확성] 마무리 검토에서 근거를 대조해 문장 셋을 고침**
- **Found during:** SUMMARY 뒤 검토
- **Issue:** ① relay-operations 되돌리기 규칙이 「relay 가 그 계좌의 위치를 지운다」 고 적었다 — 45-04 구 서버 규칙 · 노트 「배포 순서 제약」 은 옛 빌드가 다음 `users.toml` 저장 때 위치를 빠뜨린다고만 한다(relay 는 멈춤만 기록). ② 런북 계좌마다 켜기 5 의 「장 마감 뒤에도 시간외 체결이 남을 수 있다」 는 근거 없음(장 = `08:00` ~ `20:00`). ③ 「폰 확인 10건」 의 E9 ~ E11 설명을 UI-SPEC backstop 행을 읽지 않고 적었다.
- **Fix:** ① 위치 지움 주체를 옛 빌드로 · relay 는 증감을 안 보내고 멈춤만 · ② 거절 이유를 조용함 10초 · 전달 중으로 · ③ UI-SPEC 🧪 backstop 행 10개(E1 · E2 · E3 · E4 · E5 · E7 · E8 · E9 · E10 · E11)를 읽고 문장을 그 행대로.
- **Verification:** 플랜 T3 `<automated>` RUNBOOK-OK 재통과 · 표지 줄 0 · 붙은 물결표 0. 뒤 게이트(45-14 `^D-20 확인 완료 …` · 45-15 `^- SCHEMA-PUSHED …` 등)가 모두 줄 머리 고정 패턴임을 확인 — 런북 8 의 문장 안 `D-20 확인 완료 …` 언급은 게이트를 미리 통과시키지 않는다.
- **Committed in:** `c94f2041`

---

**Total deviations:** 3 auto-fixed(Rule 2 둘 · Rule 1 하나) + 재량 1
**Impact on plan:** 범위 확대 없음 — 호출 수 · 쓰기 · 화면 코드 변경 0.

## Issues Encountered

- **worktree 격리 검사:** `if` · `||` · `$(…)` 가 섞인 명령이나 물결표 문자가 든 grep 은 「너무 복잡」 으로 거절돼 나눠 돌렸다(물결표 점검은 python 으로). 플랜 T3 `<automated>` 는 그대로 통과했다.
- **열린 항목(고치지 않음 · 런북 「알려진 열린 항목」 에 적음):** relay 가 계좌 동기화 항목 하나를 깨진 모양으로 주면 server 가 버리고 화면은 그 계좌를 「확인 전」 이 아니라 「꺼짐」 으로 판정한다.
- **Playwright webServer 경고:** Next 가 여러 lockfile 을 보고 루트를 메인 체크아웃 `pnpm-lock.yaml` 로 골랐다는 경고가 떴다(동작 영향 없음 · 기준선 · 이후 실행 모두 같음). 돌린 dev 서버는 Playwright 가 실행 끝에 내렸다(3100 LISTEN 없음 확인).

## Known Stubs

없음. 런북 「켜기 전 확인 결과 (D-20)」 표와 「켜지 않기로 한 계좌」 목록은 의도한 빈 틀이다 — 45-14 가 채운다(must_haves 셋째 truth ⑥).

## User Setup Required

None - 운영 실행(확인 스크립트 · 배포 · 켜기 · UAT)은 45-14 · 45-15 메인 세션 몫이다.

## Next Phase Readiness

- **45-14:** `bash scripts/budget-sync-precheck.sh`(사용자 승인 뒤) → 런북 결과 표 채움 → 표 아래 확인 완료 줄. 첫 실행에서 운영 PostgREST `max-rows` 가 1,000 과 다르더라도 빈 페이지까지 읽으므로 결과는 같다.
- **45-15:** 런북 「배포 순서」 · 「배포 직후 확인」 · 「계좌마다 켜기」 · UAT (가) · (나). 런북이 가리키는 README 절 「`/healthz` `budgetSync` 해석」 은 45-17 이 쓴다.

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-04*

## Self-Check: PASSED

- 파일: 런북 · 스크립트 · e2e 4파일 · relay-operations · 이 SUMMARY 모두 있음.
- 커밋: `351f124f` · `750f1b6f` · `07bc32ec` · `a324a93b` · `c94f2041` 모두 현재 브랜치 조상.
