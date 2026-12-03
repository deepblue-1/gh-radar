---
phase: 45-account-budget-sync
plan: 08
subsystem: server
tags: [server, admin, relay-admin-client, budget-sync, express, vitest]

requires:
  - phase: 45-03
    provides: "shared — AdminAccountBudgetByAccountBody · AdminBudgetGateBody · AdminBudgetSyncBaselineRelayBody · AdminBudgetSyncBaselineResponse · isBudgetSyncGateCode · AdminBudgetSyncAccount · AdminAccountCostsRaw.budgetSync/offline · deriveAdminUsersOverview 통과"
provides:
  - "RelayAdminClient.setAccountBudgetByAccount · checkAccountBudgetGate · budgetSyncBaseline · budgetSyncPause"
  - "PUT /api/admin/accounts/:broker/:accountNo/budget — 계좌당 relay 1회 · 게이트 409 통과"
  - "POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline · POST …/budget-sync/pause"
  - "AdminBudgetSyncBaselineSchema · AdminBudgetSyncPauseSchema"
  - "GET /api/admin/users 응답 budgetSync · offlineServers(sanitizeAccountCosts 통과 · 정산 readSettlement 도 같은 함수)"
affects: [45-09, 45-10, 45-11, 45-17]

actuals:
  tokens: 13700
  tasks: 2
  commits: 6
plan_head_before: ef387d9e5d6b922224ba3167af9bd13cf4226085
plan_head_after: 6628303edd8cb1fa1a8d604a7947ccea96edbcab

tech-stack:
  added: []
  patterns:
    - "relay 계좌 단위 호출 1회 → 서버 결과를 그 서버가 active 인 사용자 fanout 으로 되접기(refoldByUsers)"
    - "toProxyResult(res, [400, 404, 409]) → 게이트 code 면 ApiError(409, code) 그대로(quote-primary 꼴) · 기준점 · 멈춤은 [409] 만"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-08-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-08-t1.tap
    - .planning/phases/45-account-budget-sync/red-evidence/45-08-t2.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-08-t2.tap
  modified:
    - server/src/services/relay-admin-client.ts
    - server/src/routes/admin-accounts.ts
    - server/src/schemas/admin.ts
    - server/src/routes/admin.ts
    - server/tests/fixtures/fake-relay-admin.ts
    - server/tests/routes/admin-accounts.test.ts
    - server/tests/routes/admin.test.ts

key-decisions:
  - "registered 순서 = RPC 순(DMA id 오름차순 사용자 → 그 사용자의 서버 순)으로 처음 나온 순 · 중복 없음 · active 만 — 정렬하지 않는다(행동 예시 [KB120, KB117] 그대로)"
  - "기준점 · 멈춤은 relay 클라이언트가 없으면 503 RELAY_UNAVAILABLE(requireRelayAdmin) — 결과가 사용자 단위가 아니라 예수금 저장처럼 사용자 항목으로 접지 않는다"
  - "기준점은 active 연결 사용자가 0명이어도 registered [] 로 relay 에 넘긴다(relay 가 87 기준 서버를 더한다 · RESEARCH 권고) — 예수금 저장의 0명 단락과 다르다"
  - "멈춤은 registered 가 필요 없어 RPC 를 부르지 않는다(Supabase 왕복 0) — 없는 · 꺼진 계좌는 relay 409 BUDGET_SYNC_NOT_ON 이 말한다"
  - "기준점 · 멈춤은 relay 409 만 code 그대로(게이트 두 code · BUDGET_SYNC_NOT_ON · 감사 rejected) · 그 밖(400 · 404 · 0 · 5xx · 503 BUDGET_SYNC_STORE_FAILED · 200 모양 위반)은 502 RELAY_FAILED"
  - "예수금 저장의 relay 200 인데 results 배열이 아니면 사용자 항목마다 RELAY_FAILED 로 접는다(기존 relayResults 의 계약 위반 처리와 같은 결)"
  - "warn 줄의 droppedSync 는 버린 항목이 있을 때만 싣는다(기존 K6 warn 모양 { op, status, droppedServers, droppedRows } 그대로)"

patterns-established:
  - "계좌 단위 relay 경로 조각 byAccount(broker, accountNo) — 기존 account(dma, …) 에서 DMA id 만 뺀 꼴 · 인코딩 동일"

requirements-completed: []

coverage:
  - id: D1
    description: "계좌 메뉴 예수금 저장이 relay 계좌 경로를 계좌당 1회 부르고 registered 합집합을 싣는다 · 서버 결과를 사용자 fanout 으로 되접는다"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-accounts.test.ts#PUT /api/admin/accounts/:broker/:accountNo/budget — 계좌 단위 1회"
        status: pass
  - id: D2
    description: "게이트 거절 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY 가 409 code 그대로(fanout 으로 접지 않음) · 다른 409 · 5xx · 클라이언트 없음은 사용자 항목 error"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-accounts.test.ts#relay 409 BUDGET_SYNC_BUSY / BUDGET_SYNC_NOT_READY / CONFLICT / relay 500"
        status: pass
  - id: D3
    description: "기준점 맞추기 · 멈춤 Express 경로(바디 검증 · 409 통과 · 502 · 503 · 403)"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-accounts.test.ts#budget-sync/baseline · budget-sync/pause · 비관리자 403"
        status: pass
  - id: D4
    description: "relay 클라이언트 메서드 4개(경로 · 바디 · 인코딩)"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-accounts.test.ts#RelayAdminClient 계좌 단위 메서드"
        status: pass
  - id: D5
    description: "개요 예수금 읽기가 budgetSync · offline 을 모양 검사 뒤 넘긴다"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin.test.ts#K7 ~ K11"
        status: pass
      - kind: other
        ref: "pnpm --filter @gh-radar/server exec vitest run tests/routes/admin.test.ts tests/routes/admin-settlement.test.ts --maxWorkers=2 && pnpm --filter @gh-radar/server run typecheck"
        status: pass

duration: 13min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 08: 계좌 메뉴 예수금 저장 계좌 단위 1회 · 게이트 409 통과 · 기준점 · 멈춤 · 개요 동기화 상태 Summary

**계좌 메뉴 예수금 저장을 relay 계좌 단위 경로 1회(registered = active 서버 합집합)로 바꾸고 게이트 거절 두 code 를 409 그대로 웹까지 보내며, 기준점 맞추기 · 멈춤 Express 경로와 개요 `budgetSync` · `offlineServers` 통과를 더했다.**

## Performance

- **Duration:** 약 13분
- **Started:** 2026-12-03T13:50:43Z
- **Completed:** 2026-12-03T14:03:12Z
- **Tasks:** 2
- **Files modified:** 7 (+ RED 증거 4)

## Accomplishments

- **relay 클라이언트 4 메서드** — `setAccountBudgetByAccount`(PUT `/internal/admin/accounts/:broker/:accountNo/budget`) · `checkAccountBudgetGate`(POST `…/budget-gate` · 응답 그대로 — 45-09 용) · `budgetSyncBaseline`(POST `…/budget-sync/baseline`) · `budgetSyncPause`(POST `…/budget-sync/pause` · 바디 `{}`). 상한은 예수금 쓰기와 같은 기본값.
- **예수금 저장 계좌당 1회** — `activeLinkUsers` 를 `activeLinksOf`(사용자 + active 서버 · 같은 RPC 1회)로 넓혔다. 사용자 0 → relay 0 · 클라이언트 없음 → 사용자 항목 `RELAY_UNAVAILABLE` · 그 밖 relay 1회 → `toProxyResult(res, [400, 404, 409])` → 409 이고 `isBudgetSyncGateCode` 면 감사 `rejected` 후 `ApiError(409, code)` · 다른 비200 은 사용자 항목 error · 200 이면 `refoldByUsers` 로 서버 결과를 그 서버가 active 인 사용자마다 되접는다(응답 모양 `{ ok, fanout }` 유지). 수수료 경로는 `activeLinksOf(...).map(dmaUserId)` 로 동작 그대로.
- **기준점 · 멈춤 경로** — `AdminBudgetSyncBaselineSchema`(1 ~ 13자리 원 · 0 거부 · strict) · `AdminBudgetSyncPauseSchema`(빈 객체 strict). 공통 해석 `budgetSyncProxy` — relay 409 만 code 그대로(감사 rejected) · 그 밖 502 `RELAY_FAILED`. 감사 op `account-budget-sync-baseline` · `account-budget-sync-pause`(계좌번호 없이 증권사 · 결과).
- **개요 동기화 상태** — `isBudgetSyncAccount`(mode 넷 · pausedAt 문자열|null · stopReasons 원소 kind 넷 + servers 문자열 배열 · caughtUp 불리언) · `sanitizeAccountCosts(servers, budgetSync?, offline?)` 가 항목별로 걸러 `budgetSync` 를 싣고(객체가 아니면 키 없음), `offline` 은 문자열 배열일 때만. 버린 수는 기존 warn 줄에 `droppedSync`(계좌 키 없음). `fetchAccountCosts` 하나라 정산 읽기도 자동으로 받는다.

## Task Commits

1. **Task 1: relay 클라이언트 4 메서드 · 계좌 예수금 저장 계좌 단위 1회 + 409 통과 · 기준점 · 멈춤 경로**
   - RED `a08dbb81` (test) · GREEN `f4673c14` (feat) · 계약 정정 `6628303e` (fix — 기준점 · 멈춤 [409] 만 통과)
2. **Task 2: 개요 예수금 읽기가 동기화 상태(budgetSync)를 넘긴다**
   - RED `3a65807f` (test) · GREEN `eef6b357` (feat)

**Plan metadata:** `31ca42e8` (docs — 첫 요약) · 이 요약 재작성 커밋

## TDD Gate Compliance

- **Task 1 RED** — `a08dbb81`. 대상 `PUT …/budget — 계좌 단위 1회 > relay 409 BUDGET_SYNC_NOT_READY → 409 그대로` · `gsd-tools check tdd-red-evidence` → `RED_EVIDENCE_OK`(target_test_failed · 대상만 `-t` 재실행 · 77 중 1 실패). 의미 판정: 「expected 409, actual 200」 — 지금 경로가 relay 409 를 사용자 fanout error 로 접는 바로 그 동작이라 의도한 이유로 실패. 전 파일 실행에서 기존 50건 통과 · 새 27건 실패.
- **Task 1 GREEN** — `f4673c14` · 77/77 통과 · typecheck 0. 정정 `6628303e` 뒤 81/81.
- **Task 2 RED** — `3a65807f`. 대상 `K7 relay budgetSync → GET /users 응답 budgetSync 가 같은 객체` · `RED_EVIDENCE_OK`. 의미 판정: 「budgetSync 키 있음 expected true, actual false」 — `sanitizeAccountCosts` 가 `{ servers }` 만 돌려주는 바로 그 틈. 기존 K1 ~ K6 통과.
- **Task 2 GREEN** — `eef6b357` · admin + admin-settlement 63/63 · typecheck 0.
- REFACTOR — 바꿀 것이 없어 커밋 없음.
- RED 증거: `.planning/phases/45-account-budget-sync/red-evidence/45-08-t1.{json,tap}` · `45-08-t2.{json,tap}`.

## 검증 결과

- `SERVER-ACCOUNTS-OK` — `pnpm --filter @gh-radar/shared build && … vitest run tests/routes/admin-accounts.test.ts --maxWorkers=2 && … typecheck` (정정 뒤 81 passed)
- `SERVER-OVERVIEW-SYNC-OK` — `… vitest run tests/routes/admin.test.ts tests/routes/admin-settlement.test.ts --maxWorkers=2 && … typecheck` (63 passed)
- 추가 회귀(가짜 relay · `fanoutOne` · 경로 공유 파일): admin-servers · admin-settlement-ledger · admin-settlement-settle · admin-dma · admin-launch · admin-accounts — 6 파일 461 passed
- acceptance grep: client 메서드 `\(` 4 · `isBudgetSyncGateCode` 2 · `budget-sync/baseline` 4 · `budget-sync/pause` 3 · `AdminBudgetSyncBaselineSchema` 1 · 시험 `BUDGET_SYNC_NOT_READY` 8줄 · admin.ts `budgetSync` 6 — 전부 기준 이상
- server 에는 시험 파일 typecheck 가 없다(`tsconfig.json` 이 `src/**/*` 만 · 시험은 확장자 없는 import 라 그 설정으로 검사하는 구조가 아님) — vitest 실행으로만 확인.

## Files Created/Modified

- `server/src/services/relay-admin-client.ts` — 인터페이스 · 구현에 계좌 단위 메서드 4개 · `byAccount` 경로 조각
- `server/src/routes/admin-accounts.ts` — `activeLinksOf` · `registeredOf` · `refoldByUsers` · `failEach` · `budgetSyncProxy` · PUT budget 계좌 단위 1회 · baseline · pause 경로
- `server/src/schemas/admin.ts` — `AdminBudgetSyncBaselineSchema` · `AdminBudgetSyncPauseSchema`
- `server/src/routes/admin.ts` — `isBudgetSyncAccount` · `sanitizeAccountCosts` 의 budgetSync · offline 통과 · `fetchAccountCosts` 결선
- `server/tests/fixtures/fake-relay-admin.ts` — 계좌 단위 경로 넷 기본 응답
- `server/tests/routes/admin-accounts.test.ts` — 예수금 계좌 단위 · 기준점 · 멈춤 · 403 · 클라이언트 메서드 시험 (예수금 다리는 공용 describe.each 에서 분리)
- `server/tests/routes/admin.test.ts` — K7 ~ K11

## Decisions Made

frontmatter `key-decisions` 7건 — 요지: registered 는 RPC 처음 나온 순 · 기준점 · 멈춤은 클라이언트 없음 503 · 기준점은 0명이어도 relay 로 · 멈춤은 RPC 0 · 기준점 · 멈춤은 409 만 통과 · 200 모양 위반은 항목 RELAY_FAILED · droppedSync 는 있을 때만.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] 기존 예수금 · 수수료 공용 `describe.each` 에서 예수금 다리를 뺐다**
- **Found during:** Task 1 RED
- **Issue:** 기존 묶음이 예수금도 「사용자마다 relay 1회 · 사용자별 409 접기」 를 단언해 이 플랜이 의도적으로 바꾸는 동작과 정면으로 부딪친다.
- **Fix:** 그 묶음은 수수료만 남기고(시험 내용 그대로), 예수금은 새 「계좌 단위 1회」 묶음으로 옮겨 바디 검증 표(음수 · 소수 · 추가 키)를 이어받았다.
- **Files modified:** server/tests/routes/admin-accounts.test.ts
- **Commit:** a08dbb81

**2. [Rule 3 - Blocking] RED 증거를 tap-flat 대상 단독 실행으로 받았다 · K7 에 키 존재 단언 1줄**
- **Found during:** Task 1 · Task 2 RED
- **Issue:** vitest tap-flat 의 여러 줄 diff(`toEqual` 실패)가 YAML 들여쓰기를 깨 분류기가 `invalid_record`(Malformed TAP)로 거부했다. pino 첫 줄이 stdout 에 섞이는 것도 같은 이유.
- **Fix:** `LOG_LEVEL=silent` · 대상 시험만 `-t` 로 재실행 · 보고서는 `TAP version 13` 부터 원문 그대로 보존. K7 은 첫 단언을 한 줄 메시지인 `"budgetSync" in res.body` 로 두고 원래 `toEqual` 은 뒤에 그대로 둔다.
- **Commit:** a08dbb81 · 3a65807f

**3. [Rule 1 - Bug] 기준점 · 멈춤이 relay 400 · 404 까지 그대로 통과시키던 것을 409 만으로 좁혔다**
- **Found during:** 마무리 점검
- **Issue:** 플랜은 두 경로에서 「409 는 code 그대로 · 그 밖 비200 은 502 `RELAY_FAILED`」 인데, 처음 구현이 quote-primary 꼴 `[400, 404, 409]` 를 그대로 써 relay 400 · 404 가 브라우저로 새었다(시험 없음).
- **Fix:** `budgetSyncProxy` 를 `toProxyResult(res0, [409])` 로 · 두 경로에 relay 400 · 404 → 502 시험 추가. 예수금 저장 경로(`key_links` 의 `[400, 404, 409]`)는 그대로.
- **Files modified:** server/src/routes/admin-accounts.ts · server/tests/routes/admin-accounts.test.ts
- **Commit:** 6628303e

**Total deviations:** 3 auto-fixed (Rule 3 시험 하네스 2 · Rule 1 계약 1). **Impact:** 제품 코드 범위 변화 없음 · 정정은 플랜 계약 쪽으로.

## Issues Encountered

- **must_have 미충족 1건(이 플랜 파일 밖 — 차단 아님):** 플랜 truth 「모양 위반 계좌만 버리고 warn 1줄(그 계좌는 「확인 전」)」 중 괄호 부분. 이 플랜은 명세대로 항목만 버렸지만, shared `budgetSyncViewOf` 는 맵이 있고 그 계좌 항목이 없으면(`null`) `off`(「시작 전」)로 판정한다(`state === undefined` 일 때만 `unknown` 「확인 전」). 그래서 relay 가 모양을 어긴 계좌는 화면에서 「시작 전」 으로 보인다. 고치려면 shared 판정(맵에 「버린 키」 표시) 또는 server 가 버린 키를 따로 싣는 계약이 필요해 이 플랜 파일 범위를 넘는다. relay 가 모양을 지키는 한 생기지 않는 경로 — 45-10 · 45-11(웹) 또는 45-15 검증에서 결정할 일.
- relay 가 87 기준으로 더한 서버(registered 밖) 결과는 예수금 저장 응답의 어느 사용자 항목에도 실리지 않는다(칩 라벨이 「<DMA id> · <서버>」 라 붙일 사용자가 없다). 웹이 그 서버 결과를 보여야 하면 응답 계약을 넓혀야 한다.
- `server/tests/routes/admin.test.ts` 의 로그 위생 시험(`[REDACTED]`)은 `LOG_LEVEL=silent` 로 돌리면 실패한다 — RED 증거 수집 때만 쓴 환경이고, 검증 명령(환경 변수 없음)에서는 통과한다.

## User Setup Required

None - 외부 서비스 설정 없음.

## Known Stubs

없음.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: new-endpoint | server/src/routes/admin-accounts.ts | POST `…/budget-sync/baseline` · `…/budget-sync/pause` — 기존 `/accounts` 라우터 관문(requireAuth · requireAdmin) 아래 · 비관리자 403 · relay 0 시험으로 확인. 감사 줄에 계좌번호 없음. |

## Next Phase Readiness

- 45-09(정산 게이트)가 `checkAccountBudgetGate` 와 `fetchAccountCosts` 의 `budgetSync` 를 바로 쓸 수 있다.
- 45-10 · 45-11(웹)은 `POST …/budget-sync/baseline` · `…/pause` 와 예수금 저장 409 `BUDGET_SYNC_BUSY` · `BUDGET_SYNC_NOT_READY` 를 code 로 분기하면 된다.
- relay 실물 경로는 45-17 — 같은 경로 이름 · 바디로 가짜 relay 시험을 마쳤다.

## Self-Check: PASSED

- 파일 존재(`ls` 확인): server/src/services/relay-admin-client.ts · server/src/routes/admin-accounts.ts · server/src/schemas/admin.ts · server/src/routes/admin.ts · server/tests/fixtures/fake-relay-admin.ts · server/tests/routes/admin-accounts.test.ts · server/tests/routes/admin.test.ts · red-evidence 4개
- 커밋(`git log ef387d9e..HEAD` 확인): a08dbb81 · f4673c14 · 3a65807f · eef6b357 · 31ca42e8 · 6628303e
