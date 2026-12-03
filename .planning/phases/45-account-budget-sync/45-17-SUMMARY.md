---
phase: 45-account-budget-sync
plan: 17
subsystem: relay
tags: [budget-sync, admin-api, healthz, gate, 409, account-costs, liveBudget, vitest]

requires:
  - phase: 45-07
    provides: "AdminDispatcher.setAccountBudgetByAccount · checkBudgetGate · 옛 setAccountCost op 6 게이트(거절 throw) · index 의 budgetSync 변수"
  - phase: 45-16
    provides: "budgetSyncGateCodeOf · BudgetSyncBusyError · BudgetSyncNotOnError · BudgetSyncStoreError · baseline · pause · states · lastBudget · health(12키)"
  - phase: 45-03
    provides: "shared AdminAccountCostsRaw.budgetSync · offline · AdminAccountBudgetByAccountBody · AdminBudgetGateBody · AdminBudgetSyncBaselineRelayBody"
provides:
  - "relay PUT /internal/admin/accounts/:broker/:accountNo/budget · POST …/budget-gate · POST …/budget-sync/baseline · POST …/budget-sync/pause"
  - "409 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY(budgetSyncGateCodeOf) · 409 BUDGET_SYNC_NOT_ON · 503 BUDGET_SYNC_STORE_FAILED · 503 BUDGET_SYNC_UNAVAILABLE"
  - "옛 사용자 단위 PUT /dma-users/:dma/accounts/:broker/:accountNo/budget 의 게이트 거절도 같은 409 · 감사 rejected(사유)"
  - "GET /account-costs 응답 budgetSync(states · null 이면 키 없음) · offline(켜진 서버 중 87 모름 · 늘 실림)"
  - "newerLiveBudget(hub 67, 동기화 86) — index 의 두 liveBudget 결선(dispatcher · admin-api)"
  - "/healthz 본문 budgetSync(BudgetSyncHealth 그대로 · 503 판정 밖) · order-api deps budgetSync?: () => BudgetSyncHealth"
  - "infra/relay/README.md 절 「/healthz budgetSync 해석」"
affects: [45-08, 45-09, 45-10, 45-14, 45-15]

actuals:
  tokens: 12918  # chars/4 — `git diff <before>..996ea076 -- relay infra | wc -m` = 51671(코드 · 시험 · README 8파일 · RED 증거 · SUMMARY 제외)
  tasks: 2
  commits: 4
plan_head_before: 0305c6195c26fe3ec3a3de4d78784f92b052ee26
plan_head_after: 996ea076418c408cccb5fd0d15a37075d74e0e71

tech-stack:
  added: []
  patterns:
    - "예수금 동기화 오류 → 응답 오류는 budgetSyncRelayError 한 함수(instanceof 로만 · 게이트 code 는 budgetSyncGateCodeOf 결과 그대로) — toRelayError 와 감사 rejected 줄이 같은 함수를 쓴다"
    - "dma 없는 변경 경로의 감사는 accountAudited(audit(…, null, …) · 성공 outcome 매퍼 · 거부는 auditRejection)"
    - "live 예수금 원천은 index 의 liveBudgetOf 한 벌(newerLiveBudget(hub 67, budgetSync.lastBudget)) — dispatcher 되싣기 · account-costs 가 같은 원천, 87 비교는 freshLiveBudget 그대로"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-17-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-17-t1.tap
    - .planning/phases/45-account-budget-sync/red-evidence/45-17-t2.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-17-t2.tap
  modified:
    - relay/src/admin/admin-api.ts
    - relay/src/index.ts
    - relay/src/order/order-api.ts
    - relay/tests/admin-api.test.ts
    - relay/tests/order-api.test.ts
    - relay/tests/quote-switch.test.ts
    - relay/tests/journal-boot.test.ts
    - infra/relay/README.md

key-decisions:
  - "BUDGET_SYNC_UNAVAILABLE(503)은 네 경로 모두 — 검증(400)보다 먼저 본다(발사 계획 launchPlanOf 와 같은 순서)"
  - "account-costs offline 은 켜진 서버 중 currentSnapshot() 이 null 인 서버와 파이프라인이 없는 서버 둘 다(둘 다 87 을 모른다) · 레지스트리 순 · 꺼진 서버 제외"
  - "BudgetSyncStoreError 의 원인 문장은 응답에 싣지 않는다 — 503 message 는 고정 문장(원인은 budget-sync 로그가 이미 남긴다)"
  - "감사 줄 — 게이트 사전 확인 통과 { ok: true, changed: false } · 멈춤 { ok: true, changed: true } · 기준점 · 예수금은 서버별 결과 · 거절은 rejected code + 게이트 사유 reason"
  - "newerLiveBudget 같은 ms 면 hub 67(종전 원천)을 고른다"
  - "registered 는 레지스트리 존재 검사를 하지 않는다(dispatcher · BudgetSync 가 skipped 로 답한다 — 플랜 zod 그대로 · 빈 배열 허용)"

patterns-established:
  - "admin-api 시험 하네스 옵션 budgetSync(SyncDouble = gate · prepareWrite · copyOnAdd · modeOf · baseline · pause · states) — dispatcher · 라우터 둘 다에 같은 대역"

requirements-completed: []

coverage:
  - id: D1
    description: "계좌 단위 경로 넷 · 게이트 거절 사유 → 409 두 code · NOT_ON · STORE_FAILED · UNAVAILABLE · 옛 경로 409 · 감사"
    verification:
      - kind: integration
        ref: "relay/tests/admin-api.test.ts#P45 계좌 단위 예수금 · 기준점 · 멈춤 경로 (45-17) Y1 ~ Y8"
        status: pass
    human_judgment: false
  - id: D2
    description: "account-costs budgetSync · offline · liveBudget 원천(67 과 86 중 더 최근)"
    verification:
      - kind: integration
        ref: "relay/tests/admin-api.test.ts#P45 … Y9 · Y9b · Y9c"
        status: pass
    human_judgment: false
  - id: D3
    description: "/healthz budgetSync — 그대로 · 없으면 키 없음 · 503 판정 불변 · 식별자 키 없음 · 실 부팅 키 목록"
    verification:
      - kind: integration
        ref: "relay/tests/order-api.test.ts#Phase 45 budgetSync"
        status: pass
      - kind: integration
        ref: "relay/tests/journal-boot.test.ts#M1(healthz 키 목록)"
        status: pass
    human_judgment: false

duration: 15min
completed: 2026-12-04
status: complete
---

# Phase 45 Plan 17: relay 계좌 단위 예수금 경로 · 거절 두 code · 동기화 상태 · /healthz 계수 Summary

**BudgetSync 를 relay 의 HTTP 입구에 이었다 — 계좌 단위 예수금 · 게이트 사전 확인 · 기준점 맞추기 · 멈춤 경로 넷이 게이트 거절을 사유대로 409 `BUDGET_SYNC_BUSY` / `BUDGET_SYNC_NOT_READY` 로 돌려주고(44 0건), `account-costs` 가 계좌별 동기화 상태와 끊긴 서버를, `/healthz` 가 503 판정 밖의 진단 계수를 싣는다.**

## Performance

- **Duration:** 약 15분
- **Started:** 2026-12-03T16:00Z
- **Completed:** 2026-12-03T16:15Z
- **Tasks:** 2 (각 RED → GREEN)
- **Files modified:** 코드 3 · 시험 4 · README 1 + RED 증거 4

## Accomplishments

- **경로 넷(DMA id 없음)** — `PUT /accounts/:broker/:accountNo/budget`(→ `setAccountBudgetByAccount` · 요청 도착 마감) · `POST …/budget-gate`(→ `checkBudgetGate` · 쓰기 없음 → `{ ok: true }`) · `POST …/budget-sync/baseline`(→ `baseline` · `{ ok: true, results }` · 옛 빌드 서버면 `results: []` 그대로) · `POST …/budget-sync/pause`(→ `pause` · `{ ok: true }`). zod `.strict()` — `AccountBudgetBody`(`budgetKrw` 0 ~ MAX_SAFE · `registered` ≤ 16 · `only?` · `basis?` strict) · `BudgetGateBody` · `BaselineBody`(1 이상) · `PauseBody`(`{}`).
- **오류 옮김 한 함수** `budgetSyncRelayError` — `BudgetSyncBusyError` → 409 `budgetSyncGateCodeOf(reason)` · `BudgetSyncNotOnError` → 409 `BUDGET_SYNC_NOT_ON` · `BudgetSyncStoreError` → 503 `BUDGET_SYNC_STORE_FAILED`(원인 문장 비노출). `toRelayError` 가 이 함수를 먼저 부르므로 **옛 사용자 단위 예수금 경로의 게이트 거절도 같은 409** 로 나간다. budgetSync 결선이 없으면 네 경로 503 `BUDGET_SYNC_UNAVAILABLE`.
- **감사** — 네 경로는 `accountAudited`(dma 없음 · 증권사 · 마스킹 계좌 · 금액). 거절은 `auditRejection` 이 rejected code + 게이트 사유 `reason` 1줄 — 옛 경로의 `audited` 도 같은 함수로 바꿔 게이트 거절에도 rejected 줄이 남는다.
- **`GET /account-costs`** — `budgetSync`(states · null · 결선 없음이면 키 없음) · `offline`(켜진 서버 중 87 을 모르는 서버 · 레지스트리 순 · 늘 실림). `satisfies AdminAccountCostsRaw` 유지. server `sanitizeAccountCosts` 가 읽는 최상위 키 그대로.
- **liveBudget 원천** — `newerLiveBudget(hub 67, budgetSync.lastBudget)` 을 index 의 `liveBudgetOf` 한 벌로 두고 dispatcher(op 3 뒤 되싣기) · admin-api(account-costs) 둘 다에 넘긴다. 87 비교(`freshLiveBudget`)는 그대로.
- **`/healthz`** — deps `budgetSync?: () => BudgetSyncHealth` · 본문 `budgetSync` 그대로(healthy 식 무변경) · index 결선 `budgetSync.health()`. README 절 「`/healthz` `budgetSync` 해석」 — 12키 표(뜻 · 정상 값 · 볼 때) · 503 · uptime 무관 한 줄.

## Task Commits

1. **Task 1 RED** — `7691be4b` `test(45-17): 계좌 단위 예수금 · 기준점 · 멈춤 경로 · 거절 두 code · account-costs 동기화 상태 시험(RED)`
2. **Task 1 GREEN** — `e2d3c70e` `feat(45-17): 계좌 단위 예수금 · 기준점 · 멈춤 경로 · 거절 두 code · account-costs 동기화 상태`
3. **Task 2 RED** — `af2c7a89` `test(45-17): /healthz 예수금 동기화 계수 시험(RED)`
4. **Task 2 GREEN** — `996ea076` `feat(45-17): /healthz 예수금 동기화 계수 · README 읽는 법`

REFACTOR 커밋 없음.

## TDD 기록

- **RED T1** — `red-evidence/45-17-t1.{json,tap}` · `RED_EVIDENCE_OK`. 대상 「Y2 게이트 거절 → 사유대로 409 …」. 실패: `AssertionError: recent_fill: expected 404 to be 409`(경로 부재). 필터 없는 전체 실행에서는 기존 99건 통과 · 새 P45 14건 모두 실패였다(Y9c 는 `newerLiveBudget` 미export 로 대역이 던져 500). 그 실행의 TAP 은 vitest 가 여러 줄 diff 를 들여쓰지 않아 형식 위반(`Non-TAP data`)이라 `-t` 로 대상 하나를 좁혀 다시 돌린 보고를 증거로 남겼다. 의미 판단: 계획한 경로 부재로 인한 단언 실패 — 로드 · 문법 · 대역 결함 아님.
- **RED T2** — `red-evidence/45-17-t2.{json,tap}` · `RED_EVIDENCE_OK`. 대상 「주입하면 본문 budgetSync = BudgetSyncHealth 그대로 …」. 실패: `expected false to be true`(`"budgetSync" in body`). 같은 이유(여러 줄 diff)로 대상 시험 첫머리에 한 줄 단언 `"budgetSync" in body` 를 두었다. 같은 describe 의 「주입 없음 → 키 없음」 은 이미 참인 회귀 잠금이라 RED 에서도 통과.
- **GREEN** — T1 verify 4파일 243 통과 · T2 verify 4파일 233 통과 · `journal-boot` 11 통과.

## 검증

- T1 `<automated>` 그대로: shared 빌드 → `admin-api` · `quote-switch` · `admin-dispatcher` · `journal-boot` 243 통과 → `typecheck` 0 → `typecheck:tests` 0 → **`RELAY-ROUTES-OK`**.
- T2 `<automated>` 그대로: `order-api` · `admin-api` · `journal-observer` · `quote-switch` 233 통과 → `typecheck` 0 → README grep → **`HEALTHZ-SYNC-OK`**. 덧붙여 index 를 바꿨으므로 실 프로세스 부팅 시험 `journal-boot` 11 통과 · `typecheck:tests` 0.
- 인수 grep(T1): 경로 리터럴 넷 각 1 · `budgetSyncGateCodeOf` 4 · `BUDGET_SYNC_STORE_FAILED` 2 · `BUDGET_SYNC_NOT_ON` 2 · `BUDGET_SYNC_NOT_READY`(admin-api) 1 / index `lastBudget` 2 / 시험 `BUDGET_SYNC_STORE_FAILED` 5 · `BUDGET_SYNC_NOT_READY` 11 · `BUDGET_SYNC_BUSY` 10 · `P45 계좌 단위 예수금` 1.
- 인수 grep(T2): order-api `budgetSync` 4 · README `budgetSync` 2 · `storeReady` 4 · `legacyServerKeys` 4 · 새 절에 「503」 있음.

## Files Created/Modified

- `relay/src/admin/admin-api.ts` — 머리 주석 Phase 45 절 · deps `dispatcher` Pick 에 두 메서드 · deps `budgetSync` · `newerLiveBudget` export · zod 넷 + `ByAccountParam` · `budgetSyncRelayError` · `auditRejection` · `accountAudited` · `budgetSyncOf` · 경로 넷 · account-costs `budgetSync` · `offline`.
- `relay/src/index.ts` — `liveBudgetOf`(두 결선) · admin-api deps `budgetSync` · order-api deps `budgetSync: () => budgetSync.health()`.
- `relay/src/order/order-api.ts` — deps `budgetSync?` · `HealthPayload.budgetSync?` · 본문 조립 한 줄.
- `relay/tests/admin-api.test.ts` — 머리 「잠그는 것」 Y1 ~ Y9 · 하네스 옵션 `budgetSync` · describe 「P45 계좌 단위 예수금 · 기준점 · 멈춤 경로 (45-17)」 14건.
- `relay/tests/order-api.test.ts` — 하네스 옵션 `budgetSync` · describe 「Phase 45 budgetSync」 4건.
- `relay/tests/quote-switch.test.ts` · `relay/tests/journal-boot.test.ts` — 아래 편차.
- `infra/relay/README.md` — 절 「`/healthz` `budgetSync` 해석」.

## Decisions Made

key-decisions 그대로. 플랜 금지 세 가지는 지켰다:
- 게이트 거절을 사용자별 fanout 항목으로 접지 않는다 — 계좌 단위 · 옛 경로 모두 409 를 던진다(Y2 · Y8 — 44 0건).
- `/healthz` 의 `budgetSync` 를 healthy · 503 식에 넣지 않았다 — `accountsStopped 3` · `storeReady false` 에도 200 · 회선이 내려가면 budgetSync 가 멀쩡해도 503(시험).
- 거절 사유를 한 code 로 뭉개지 않는다 — code 는 `budgetSyncGateCodeOf(err.reason)` 결과 그대로(다섯 사유 모두 시험 · 기준점 경로 포함).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `quote-switch.test.ts` 의 dispatcher 대역 타입**
- **Found during:** Task 1
- **Issue:** `AdminApiDeps.dispatcher` Pick 에 `setAccountBudgetByAccount` · `checkBudgetGate` 를 더하자 `quote-switch.test.ts` 의 대역 객체가 `typecheck:tests` 에서 막힌다(플랜 files 밖 · 플랜이 「admin-api 를 import 하는 기존 시험」 으로 지목한 파일).
- **Fix:** 대역에 두 메서드(`Promise.resolve([])` · `Promise.resolve()`)를 더했다 — 그 시험은 부르지 않는다.
- **Files modified:** relay/tests/quote-switch.test.ts
- **Verification:** `typecheck:tests` 0 · quote-switch 통과
- **Committed in:** e2d3c70e

**2. [Rule 1 - Bug] `journal-boot.test.ts` 의 `/healthz` 키 목록**
- **Found during:** Task 2(index 를 바꿨으므로 실 프로세스 부팅 시험을 추가로 돌림 — T2 verify 목록 밖)
- **Issue:** 운영 결선에서 `budgetSync` 가 늘 실리므로 M1 의 healthz 최상위 키 목록 단언(11개)이 깨졌다.
- **Fix:** 목록에 `budgetSync` 를 더하고 주석 한 줄(본문 전용 · 503 밖 · 늘 결선).
- **Files modified:** relay/tests/journal-boot.test.ts
- **Verification:** `journal-boot` 11 통과
- **Committed in:** 996ea076

**3. [판단 보강] README 의 code 표기 정정**
- **Found during:** Task 2
- **Issue:** 처음 쓴 표는 code 16(저널 안 열림)도 계좌를 멈춘다고 적었으나 `budget-sync.ts` 는 16 을 멈춤 없이 「그 대상만 다음 깨움까지 쉼」 으로 다룬다.
- **Fix:** 14 · 15 = 멈춤 · 16 = 쉼 · 8 = 다음 87 까지 대상 제외 로 코드와 맞췄다.
- **Committed in:** 996ea076

---

**4. [판단 보강] README 의 `epochInvalidSources` 결과 문장**
- **Found during:** 요약 뒤 자체 점검
- **Issue:** 「그 서버의 체결은 전달되지 않는다」 는 코드로 확인하지 않은 문장이었다. `budget-sync.ts` 는 형식 밖 출처 epoch 를 만나면 그 계좌를 `relay_error` 로 멈추고(전달 ⑤), 게이트는 `journal`(NOT_READY)로 거절한다.
- **Fix:** 문장을 그 두 동작으로 바꿨다.
- **Committed in:** 요약 정정 커밋

**Total deviations:** 4 (막힘 1 · 버그 1 · 문서 정정 2)
**Impact on plan:** 모두 이 플랜 변경이 직접 만든 파급. 범위 확대 없음 · 새 외부 패키지 0.

## Issues Encountered

- vitest `tap-flat` 리포터가 여러 줄 diff(객체 비교 실패)를 들여쓰지 않아 RED 증거 검사기가 `Non-TAP data` 로 거부했다 — `-t` 로 대상 하나만 돌리고(T1), 대상 시험 첫머리에 한 줄 단언을 두어(T2) 해결했다. 동작 · 단언 의미는 바뀌지 않았다.
- 샌드박스가 여러 줄 heredoc 이 든 명령을 막아, 시험 덩어리는 scratchpad 에 쓴 뒤 붙였다.

## User Setup Required

None — 배포(`scripts/deploy-relay.sh`) · server 와의 결선 확인은 45-14 · 45-15 메인 세션 몫.

## Next Phase Readiness

- server(45-08 · 45-09)가 부르는 경로 · 바디 · 응답 모양(`{ results }` · `{ ok: true }` · `{ ok: true, results }`) · code(`BUDGET_SYNC_BUSY` · `BUDGET_SYNC_NOT_READY` · `BUDGET_SYNC_NOT_ON`)가 relay 에 모두 있다. server `sanitizeAccountCosts` 가 읽는 `budgetSync` · `offline` 최상위 키도 실린다.
- 45-15 전체 회귀에서 relay 시험 전부를 한 번 돌린다(이 플랜은 파일 단위 + import 하는 기존 시험 + `journal-boot`).
- `registered` 상한 16 — server 는 `registeredOf`(admin-accounts) · `activeServersOf`(settlement-budget) 로 연결 링크 active 서버의 **합집합(중복 없음)** 을 보내므로 레지스트리 서버 수(지금 6대) 이하다. 레지스트리가 16대를 넘으면 이 zod 상한도 함께 올린다.

## Self-Check: PASSED

- FOUND: relay/src/admin/admin-api.ts · relay/src/index.ts · relay/src/order/order-api.ts · relay/tests/admin-api.test.ts · relay/tests/order-api.test.ts · relay/tests/quote-switch.test.ts · relay/tests/journal-boot.test.ts · infra/relay/README.md · red-evidence/45-17-t1.json · 45-17-t1.tap · 45-17-t2.json · 45-17-t2.tap
- FOUND commits: 7691be4b · e2d3c70e · af2c7a89 · 996ea076 — `git merge-base --is-ancestor <해시> HEAD` 넷 모두 통과(`ALL-ANCESTORS`)
- 파일 13개(코드 · 시험 · README · RED 증거 4 · 이 요약) `ls` 로 존재 확인 · `.planning/codebase/` 없음(코드베이스 맵 단계 해당 없음)
- `requirements: []` 라 요구사항 표시 단계 없음 · STATE.md · ROADMAP.md 는 건드리지 않음(오케스트레이터 몫)

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-04*
