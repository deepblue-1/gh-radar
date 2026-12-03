---
phase: 45-account-budget-sync
plan: 08
subsystem: server
status: complete
tags: [server, admin, relay-admin-client, budget-sync, express]
requires:
  - 45-03 (shared — AdminAccountBudgetByAccountBody · AdminBudgetGateBody · AdminBudgetSyncBaselineRelayBody · AdminBudgetSyncBaselineResponse · isBudgetSyncGateCode · AdminBudgetSyncAccount · AdminAccountCostsRaw.budgetSync/offline)
provides:
  - RelayAdminClient.setAccountBudgetByAccount · checkAccountBudgetGate · budgetSyncBaseline · budgetSyncPause
  - PUT /api/admin/accounts/:broker/:accountNo/budget — 계좌당 relay 1회 · 게이트 409 통과
  - POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline
  - POST /api/admin/accounts/:broker/:accountNo/budget-sync/pause
  - AdminBudgetSyncBaselineSchema · AdminBudgetSyncPauseSchema
  - GET /api/admin/users 응답 budgetSync · offlineServers (sanitizeAccountCosts 통과)
affects:
  - 45-09 (정산 — checkAccountBudgetGate 사용 · readSettlement 가 같은 fetchAccountCosts 로 budgetSync 를 받음)
  - 45-10 · 45-11 (웹 — baseline · pause 경로 · 409 code 분기)
  - 45-17 (relay 실물 경로 — 이 플랜은 같은 경로 이름으로 가짜 relay 시험)
tech-stack:
  added: []
  patterns:
    - "relay 계좌 단위 호출 1회 → 서버 결과를 사용자 fanout 으로 되접기(refoldByUsers)"
    - "toProxyResult(res, [400, 404, 409]) → 게이트 code 면 ApiError(409, code) 그대로(quote-primary 꼴)"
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
  - "registered 순서 = RPC 순(DMA id 오름차순 사용자 → 그 사용자의 서버 순) 처음 나온 순 · 중복 없음 · active 만 — 정렬하지 않는다(행동 예시 [KB120, KB117] 그대로)"
  - "기준점 · 멈춤은 relay 클라이언트가 없으면 503 RELAY_UNAVAILABLE(requireRelayAdmin) — 예수금 저장처럼 사용자 항목으로 접지 않는다(결과 배열이 사용자 단위가 아니다)"
  - "기준점은 active 연결 사용자가 0명이어도 registered [] 로 relay 에 넘긴다(relay 가 87 기준 서버를 더한다 · RESEARCH 권고) — 예수금 저장의 0명 단락과 다르다"
  - "멈춤은 registered 가 필요 없어 RPC 를 부르지 않는다(Supabase 왕복 0) · 없는 · 꺼진 계좌는 relay 409 BUDGET_SYNC_NOT_ON 이 말한다"
  - "기준점 · 멈춤의 relay 400 · 404 · 409 는 code 그대로(감사 rejected) · 그 밖(0 · 5xx · 503 BUDGET_SYNC_STORE_FAILED · 200 모양 위반)은 502 RELAY_FAILED"
  - "예수금 저장의 relay 200 인데 results 배열이 아님 → 사용자 항목마다 RELAY_FAILED 로 접는다(지금 relayResults 와 같은 계약 위반 처리)"
  - "warn 줄의 droppedSync 는 버린 항목이 있을 때만 싣는다(기존 K6 warn 모양 { op, status, droppedServers, droppedRows } 그대로 유지)"
requirements-completed: []
duration: 8 min
completed: 2026-12-03
plan_head_before: ef387d9e5d6b922224ba3167af9bd13cf4226085
plan_head_after: eef6b3574659e4928bef13088457714cc975578f
actuals:
  tokens: 13600
  tasks: 2
  commits: 4
coverage:
  - deliverable: "계좌 메뉴 예수금 저장이 relay 계좌 경로를 계좌당 1회 부르고 registered 합집합을 싣는다 · 서버 결과를 사용자 fanout 으로 되접는다"
    human_judgment: false
    verification:
      - kind: test
        ref: "server/tests/routes/admin-accounts.test.ts#PUT /api/admin/accounts/:broker/:accountNo/budget — 계좌 단위 1회"
        status: pass
  - deliverable: "게이트 거절 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY 가 409 code 그대로(fanout 으로 접지 않음) · 다른 409 · 5xx · 클라이언트 없음은 사용자 항목 error"
    human_judgment: false
    verification:
      - kind: test
        ref: "server/tests/routes/admin-accounts.test.ts#relay 409 BUDGET_SYNC_BUSY / BUDGET_SYNC_NOT_READY / CONFLICT / relay 500"
        status: pass
  - deliverable: "기준점 맞추기 · 멈춤 Express 경로(바디 검증 · 409 통과 · 502 · 403)"
    human_judgment: false
    verification:
      - kind: test
        ref: "server/tests/routes/admin-accounts.test.ts#budget-sync/baseline · budget-sync/pause · 비관리자 403"
        status: pass
  - deliverable: "relay 클라이언트 메서드 4개(경로 · 바디 · 인코딩)"
    human_judgment: false
    verification:
      - kind: test
        ref: "server/tests/routes/admin-accounts.test.ts#RelayAdminClient 계좌 단위 메서드"
        status: pass
  - deliverable: "개요 예수금 읽기가 budgetSync · offline 을 모양 검사 뒤 넘긴다"
    human_judgment: false
    verification:
      - kind: test
        ref: "server/tests/routes/admin.test.ts#K7 ~ K11"
        status: pass
      - kind: command
        ref: "pnpm --filter @gh-radar/server exec vitest run tests/routes/admin.test.ts tests/routes/admin-settlement.test.ts --maxWorkers=2 && typecheck"
        status: pass
---

# Phase 45 Plan 08: 계좌 메뉴 예수금 저장 계좌 단위 1회 · 게이트 409 통과 · 기준점 · 멈춤 · 개요 동기화 상태 Summary

계좌 메뉴 예수금 저장을 relay 계좌 단위 경로 1회(registered = active 서버 합집합)로 바꾸고 게이트 거절 두 code 를 409 그대로 웹까지 보내며, 기준점 맞추기 · 멈춤 Express 경로와 개요 `budgetSync` · `offlineServers` 통과를 더했다.

## 수행 기록

- 시작 2026-12-03T13:50:43Z · 끝 2026-12-03T13:58:39Z (약 8분) · 태스크 2 · 파일 7 + RED 증거 4
- 커밋 4 (`a08dbb81` · `f4673c14` · `3a65807f` · `eef6b357`)

## Accomplishments

- **relay 클라이언트 4 메서드** — `setAccountBudgetByAccount`(PUT `/internal/admin/accounts/:broker/:accountNo/budget`) · `checkAccountBudgetGate`(POST `…/budget-gate` · 응답 그대로 — 45-09 용) · `budgetSyncBaseline`(POST `…/budget-sync/baseline`) · `budgetSyncPause`(POST `…/budget-sync/pause` · 바디 `{}`). 경로 조각 `byAccount` 는 기존 `account()` 에서 DMA id 만 뺀 꼴(인코딩 동일) · 상한은 예수금 쓰기와 같은 기본값.
- **예수금 저장 계좌당 1회** — `activeLinkUsers` 를 `activeLinksOf`(사용자 + active 서버 · 같은 RPC 1회)로 넓혔다. 사용자 0 → relay 0 · 클라이언트 없음 → 사용자 항목 `RELAY_UNAVAILABLE` · 그 밖 relay 1회 → `toProxyResult(res, [400, 404, 409])` → 409 이고 `isBudgetSyncGateCode` 면 감사 `rejected` 후 `ApiError(409, code)` · 다른 비200 은 사용자 항목 error · 200 이면 `refoldByUsers` 로 서버 결과를 그 서버가 active 인 사용자마다 되접는다(응답 모양 `{ ok, fanout }` 유지). 수수료 경로는 `activeLinksOf(...).map(dmaUserId)` 로 그대로.
- **기준점 · 멈춤 경로** — `AdminBudgetSyncBaselineSchema`(1 ~ 13자리 원 · 0 거부 · strict) · `AdminBudgetSyncPauseSchema`(빈 객체 strict). 공통 해석 `budgetSyncProxy` — 400 · 404 · 409 code 그대로(감사 rejected) · 그 밖 502 `RELAY_FAILED`. 감사 op `account-budget-sync-baseline` · `account-budget-sync-pause`(계좌번호 없이 증권사 · 결과).
- **개요 동기화 상태** — `isBudgetSyncAccount`(mode 넷 · pausedAt 문자열|null · stopReasons 원소 kind 넷 + servers 문자열 배열 · caughtUp 불리언) · `sanitizeAccountCosts(servers, budgetSync?, offline?)` 가 항목별로 걸러 `budgetSync` 를 싣고(객체가 아니면 키 없음), `offline` 은 문자열 배열일 때만. 버린 수는 기존 warn 줄에 `droppedSync`(계좌 키 없음). `fetchAccountCosts` 하나라 정산 읽기도 자동으로 받는다.

## TDD Gate Compliance

- **Task 1 RED** — `a08dbb81`. 대상 `PUT …/budget — 계좌 단위 1회 > relay 409 BUDGET_SYNC_NOT_READY → 409 그대로` · `gsd-tools check tdd-red-evidence` → `RED_EVIDENCE_OK`(target_test_failed · 77 중 1 실패 · 대상만 `-t` 재실행). 의미 판정: 「expected 409, actual 200」 — 지금 경로가 relay 409 를 사용자 fanout error 로 접는 바로 그 동작이라 의도한 이유로 실패. 전 파일 실행에서 기존 50건은 통과 · 새 27건 실패(새 메서드 없음 `TypeError` 2건 포함).
- **Task 1 GREEN** — `f4673c14` · 77/77 통과 · typecheck 0.
- **Task 2 RED** — `3a65807f`. 대상 `K7 relay budgetSync → GET /users 응답 budgetSync 가 같은 객체` · `RED_EVIDENCE_OK`. 의미 판정: 「budgetSync 키 있음 expected true, actual false」 — `sanitizeAccountCosts` 가 `{ servers }` 만 돌려주는 바로 그 틈. 기존 K1 ~ K6 통과.
- **Task 2 GREEN** — `eef6b357` · admin + admin-settlement 63/63 · typecheck 0.
- REFACTOR — 바꿀 것이 없어 커밋 없음.
- RED 증거 파일: `.planning/phases/45-account-budget-sync/red-evidence/45-08-t1.{json,tap}` · `45-08-t2.{json,tap}`.

## 검증

- `SERVER-ACCOUNTS-OK` — `pnpm --filter @gh-radar/shared build && … vitest run tests/routes/admin-accounts.test.ts --maxWorkers=2 && … typecheck` (77 passed)
- `SERVER-OVERVIEW-SYNC-OK` — `… vitest run tests/routes/admin.test.ts tests/routes/admin-settlement.test.ts --maxWorkers=2 && … typecheck` (63 passed)
- 추가 회귀(가짜 relay · `fanoutOne` · 경로 공유 파일): admin-servers · admin-settlement-ledger · admin-settlement-settle · admin-dma · admin-launch · admin-accounts — 6 파일 461 passed
- acceptance grep: client 메서드 `\(` 4 · `isBudgetSyncGateCode` 2 · `budget-sync/baseline` 4 · `budget-sync/pause` 3 · `AdminBudgetSyncBaselineSchema` 1 · 시험 `BUDGET_SYNC_NOT_READY` 8줄 · admin.ts `budgetSync` 6 — 전부 기준 이상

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

**Total deviations:** 2 auto-fixed (둘 다 Rule 3 시험 하네스). **Impact:** 제품 코드 범위 변화 없음.

## 알려 둘 점 (이 플랜 파일 밖 · 다음 플랜이 볼 것)

- **모양 위반으로 버린 동기화 항목은 화면에서 「확인 전」 이 아니라 「시작 전」 으로 읽힌다.** 플랜 must_have 는 「모양 위반 계좌만 버리고 … (그 계좌는 「확인 전」)」 인데, shared `budgetSyncViewOf` 는 맵이 있고 그 계좌 항목이 없으면(`null`) `off`(시작 전)로 판정한다(`state === undefined` 일 때만 `unknown`). 이 플랜은 명세대로 항목만 버렸다(이 파일 범위에서 고칠 수 없음 — shared 판정 또는 server 가 「버린 키」 를 따로 실어야 한다). relay 가 모양을 지키는 한 실제로 생기지 않는 경로라 차단 사항은 아니지만, 45-10 · 45-11(웹) 또는 45-15 검증이 결정할 일이다.
- 「연결 사용자의 active 서버가 relay 결과에 없음」(relay 가 그 서버를 건너뜀)이면 그 사용자 항목은 그 서버 결과 없이 나간다 — relay 가 87 기준으로 더한 서버(registered 밖) 결과는 어느 사용자 항목에도 실리지 않는다(칩 라벨이 「<DMA id> · <서버>」 라 붙일 사용자가 없다).
- `server/tests/routes/admin.test.ts` 의 로그 위생 시험(`[REDACTED]`)은 `LOG_LEVEL=silent` 로 돌리면 실패한다 — RED 증거 수집 때만 쓴 환경이고, 검증 명령(환경 변수 없음)에서는 통과한다.

## Known Stubs

없음.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: new-endpoint | server/src/routes/admin-accounts.ts | POST `…/budget-sync/baseline` · `…/budget-sync/pause` — 기존 `/accounts` 라우터 관문(requireAuth · requireAdmin) 아래 · 비관리자 403 · relay 0 시험으로 확인. 감사 줄에 계좌번호 없음. |

## Next

45-09(정산 게이트 · `checkAccountBudgetGate` 사용) 준비 완료.

## Self-Check: PASSED

- 파일: server/src/services/relay-admin-client.ts · server/src/routes/admin-accounts.ts · server/src/schemas/admin.ts · server/src/routes/admin.ts · server/tests/fixtures/fake-relay-admin.ts · server/tests/routes/admin-accounts.test.ts · server/tests/routes/admin.test.ts · red-evidence 4개 — 존재
- 커밋: a08dbb81 · f4673c14 · 3a65807f · eef6b357 — HEAD 조상
