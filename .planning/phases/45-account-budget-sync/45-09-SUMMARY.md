---
phase: 45-account-budget-sync
plan: 09
subsystem: server
tags: [server, settlement, budget-sync, relay-admin-client, express, vitest]

requires:
  - phase: 45-08
    provides: "RelayAdminClient.setAccountBudgetByAccount · checkAccountBudgetGate · toProxyResult(res, [400, 404, 409]) 꼴 · fetchAccountCosts 가 budgetSync · offline 통과"
  - phase: 45-03
    provides: "shared — sync_busy · sync_not_ready · partial · servers · isGateRejectedPend · nowSourcesOfReads · reconcilePend/appliedEffectAt sources · SettlementWriteResponse.syncBusy/syncNotReady · isBudgetSyncGateCode · ADMIN_BUDGET_SYNC_BUSY/NOT_READY"
provides:
  - "정산 예수금 반영(저장 · 고치기 · 지우기 되돌림 · 정산 확정 바로 출금 · 취소 되돌림 · 다시 반영)이 계좌마다 relay 계좌 단위 경로 1회"
  - "게이트 거절 → sync_busy · sync_not_ready(목표값 null) · 일부 서버만 ok → partial + servers { ok, missed }"
  - "retryPend → RetryResult { pend, syncBusy, syncNotReady } · retryPartial(받은 서버 값 V 를 못 받은 서버에만)"
  - "POST /settlement/ledger/:id/retry 응답 syncBusy · syncNotReady(참일 때만)"
  - "assertGateOpen — 지우기 · 정산 취소 되돌림 게이트 사전 확인(409 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY)"
  - "SettlementRead.costs · ReflectPlanItem.servers · ReflectPlanItem.basisServer"
  - "pendMessage 순서: 체결 중 → 체결 기록 확인 전 → 보내지 못함 → 0 이하"
affects: [45-12, 45-17, 45-18]

actuals:
  tokens: 23000
  tasks: 2
  commits: 6
plan_head_before: 42442db9dda5bd9d480c85e14d1f60571047af66
plan_head_after: e29ce85abb54fae30302260587e0bcba5f1ece22

tech-stack:
  added: []
  patterns:
    - "relay 계좌 단위 호출 해석을 한 함수(sendAccount)로 — results · gate(409 두 code) · error 세 갈래 · relay 없음 · throw 도 error"
    - "다시 반영이 게이트에 거절되면 원래 기록을 지우지 않는다 — 원래 게이트 거절 항목만 사유를 이번 code 로, 그 밖(partial · 목표값 있는 failed · timeout)은 그대로"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-09-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-09-t1.tap
    - .planning/phases/45-account-budget-sync/red-evidence/45-09-t2.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-09-t2.tap
  modified:
    - server/src/services/settlement-budget.ts
    - server/src/routes/admin-settlement.ts
    - server/tests/routes/admin-settlement-ledger.test.ts
    - server/tests/routes/admin-settlement-settle.test.ts

key-decisions:
  - "부분 반영 판정은 서버별 결과만 본다 — relay 가 대상 서버(registered ∪ 87 쪽)마다 결과를 돌려준다(45-07 계약 · offline 도 결과). ok · missed 는 그 계좌 registered 순(없는 키는 뒤)"
  - "다시 반영 ②에서 다시 보낸 것이 게이트에 거절되면, 원래 항목이 게이트 거절(sync_busy · sync_not_ready)일 때만 사유를 이번 code 로 바꾸고 그 밖 항목(목표값 있는 failed · timeout · 못 읽음 등)은 원래 기록 그대로 둔다 — 목표값을 지우면 다음 다시 반영이 들어간 증감을 또 더한다(behavior 에 없는 경우 · 시험 1개 추가)"
  - "retryPartial 은 only = 기록된 missed 그대로(교집합 · 자동 정리 안 함 — relay 가 대상 집합과 교집합) · registered = 지금 active 서버. V 를 모르거나 1원 미만이면 보내지 않고 그대로"
  - "retryPartial 이 게이트 밖 이유로 실패(5xx · throw · 결과 전부 실패)해도 항목은 그대로 — ok 결과가 있는 서버만 missed 에서 뺀다"
  - "relay 클라이언트 없음 · throw · 200 인데 results 배열 아님 · 그 밖 비200 은 failed + 목표값(Phase 44 의 「보냈는지 모름」 뜻 유지)"
  - "assertGateOpen 은 409 두 code 만 막는다 — relay 없음 · 5xx · 다른 409 · throw 는 통과(되돌림 실패면 기존 「되돌리지 못했어요」 경로)"
  - "assertGateOpen(req, read, plan, verb) 시그니처는 플랜 그대로 — read 는 거절 감사 줄의 시각(now)에만 쓴다"

patterns-established:
  - "정산 시험의 relay 가로채기: 계좌 단위 경로 · 기본 응답 = 보낸 서버(only ?? registered)마다 ok · put(acc, 목표, 지금) 도우미로 바디 전체 단언"

requirements-completed: []

coverage:
  - id: D1
    description: "거래 저장 반영이 계좌 단위 1회(registered · basis) · 409 BUSY → sync_busy · NOT_READY → sync_not_ready · 일부 ok → partial · 전부 timeout → timeout · 결과 0건 → failed · 옛 사용자 단위 경로 0회"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09) 거래 저장 — 계좌 단위 1회 · 게이트 거절 · 부분 반영"
        status: pass
  - id: D2
    description: "다시 반영 — 게이트 거절 항목은 대조 없이 지금 ± 금액 · partial 은 받은 서버 값을 못 받은 서버에만(only · basis) · 거절 시 partial 그대로 · syncBusy · syncNotReady 플래그(둘 다 가능) · 목표값 있는 항목은 거절돼도 기록 그대로"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09) 다시 반영 — 게이트 거절 항목 · 부분 반영 항목 · syncBusy · syncNotReady"
        status: pass
      - kind: integration
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09) 다시 반영 — partial 받은 서버 고르기 · 일부만 더 받음"
        status: pass
  - id: D3
    description: "고치기 · 지우기 · 정산 취소의 partial 판정에 이번 읽기 출처 서버(ok 면 들어감 · missed 면 안 들어감)"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09) 고치기 · 지우기 — partial 은 이번 읽기 출처 서버로 판정"
        status: pass
      - kind: integration
        ref: "server/tests/routes/admin-settlement-settle.test.ts#(45-09) 정산 취소 — partial 바로 출금 줄은 이번 읽기 출처 서버로 판정"
        status: pass
  - id: D4
    description: "정산 확정 바로 출금이 게이트 거절 → 줄마다 sync_busy · 부분 → 줄마다 partial 같은 servers"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-settlement-settle.test.ts#(45-09) 정산 확정 — 바로 출금 반영이 게이트 거절 · 부분 반영"
        status: pass
  - id: D5
    description: "pendMessage 순서와 문장(체결 중 → 체결 기록 확인 전(보충 N3) → 보내지 못함 → 0 이하)"
    human_judgment: false
    verification:
      - kind: unit
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09 · UI-SPEC ⑥) pendMessage"
        status: pass
  - id: D6
    description: "거래 지우기 · 정산 취소 되돌림 게이트 사전 확인(BUSY · NOT_READY 409 · 문장 정본 · RPC 0 · 쓰기 0 · BUSY 우선 · 계좌마다 1회 · 반영 끔 0회 · 409 밖 실패 통과 · REVERT_UNREADABLE 먼저 · 좁은 경합은 unreverted 경로)"
    human_judgment: false
    verification:
      - kind: integration
        ref: "server/tests/routes/admin-settlement-ledger.test.ts#(45-09 · D-08) DELETE — 되돌림 게이트 사전 확인"
        status: pass
      - kind: integration
        ref: "server/tests/routes/admin-settlement-settle.test.ts#(45-09 · D-08) cancel — 되돌림 게이트 사전 확인"
        status: pass
      - kind: other
        ref: "pnpm --filter @gh-radar/shared build && … vitest run tests/routes/admin-settlement-ledger.test.ts tests/routes/admin-settlement-settle.test.ts tests/routes/admin-settlement.test.ts --maxWorkers=2 && … typecheck"
        status: pass

duration: 약 25분
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 09: 정산 예수금 반영 계좌 단위 · 게이트 거절 · 부분 반영 · 되돌림 사전 확인 Summary

**정산의 예수금 반영을 계좌마다 relay 계좌 단위 경로 1회로 바꿨다. 게이트 거절(sync_busy · sync_not_ready)과 부분 반영(partial + 받은 · 못 받은 서버)을 기록해, 다시 반영할 때 이미 받은 서버에 두 번 더하지 않는다. 거래 지우기 · 정산 취소는 지우기 전에 게이트를 사전 확인해 체결 중이면 409 로 막는다.**

## Performance

- **Duration:** 약 25분
- **Started:** 2026-12-03T14:05Z 무렵
- **Completed:** 2026-12-03T14:30Z
- **Tasks:** 2
- **Files modified:** 4 (+ RED 증거 4)

## Accomplishments

- **계좌 단위 반영(`sendReflect`)** — 계좌마다 `setAccountBudgetByAccount(broker, accountNo, { budgetKrw: 지금 + 증감, registered: 그 계좌 active 서버(레지스트리 순), basis: { 이번 읽기 출처 서버, 지금 값 } })` 1회. 해석은 `sendAccount` 한 곳에서 한다(`toProxyResult(res, [400, 404, 409])`).
  - 409 `BUDGET_SYNC_BUSY` → `sync_busy`, `BUDGET_SYNC_NOT_READY` → `sync_not_ready`. 둘 다 목표값 null 이고 거래 · 정산은 저장된다.
  - 200 이면 전부 ok(1건 이상) → 반영, 일부 ok → `partial` + `servers { ok, missed }`, ok 0건 → `timeout` · `failed`.
  - relay 없음 · throw · 그 밖 비200 은 `failed` + 목표값.
  - 감사 줄은 계좌마다 1줄(서버별 결과 · 거절 code · 계좌번호 없음). `splitPend` 는 `servers` 도 옮긴다.
- **다시 반영(`retryPend` → `RetryResult`)**
  - ① `partial` 은 따로 빼서 `retryPartial` 로 보낸다. 받은 서버(출처가 ok 면 그것, 아니면 ok[0])의 지금 값 V 를 `only: missed` · `basis: { 그 서버, V }` 로 못 받은 서버에만 보낸다. 모두 받으면 정리하고, 일부면 missed 를 줄이고, 게이트 · 그 밖 실패 · V 모름이면 그대로 둔다.
  - ② 나머지는 `reconcilePend(…, nowSourcesOfReads)` 를 거친 뒤 다시 계획하고 보낸다.
  - ③ 플래그는 OR 로 합친다. 다시 반영 라우트는 참인 플래그만 응답에 싣는다.
- **네 소비처에 출처 서버** — `assertReconcilable` · 고치기 `appliedEffectAt` · `revertOf`(지우기 · 정산 취소) · 다시 반영 대조에 `sources` 를 넘긴다.
- **`pendMessage`** — 사유 문장 순서를 바꿨다: 체결 중 → 체결 기록 확인 전(보충 N3 글자 그대로) → 보내지 못함(partial 포함) → 0 이하.
- **`assertGateOpen`(D-08)** — 되돌릴 계좌마다 `checkAccountBudgetGate(…, { registered })` 를 병렬로 부른다.
  - BUSY 가 하나라도 있으면 409 `BUDGET_SYNC_BUSY`(UI-SPEC ⑧), BUSY 없이 NOT_READY 가 있으면 409 `BUDGET_SYNC_NOT_READY`(보충 N5 · N6). 그 밖의 결과는 통과한다.
  - 지우기 · 정산 취소 모두 `assertRevertable` 바로 뒤, RPC 앞에 둔다.

## Task Commits

1. **Task 1: 반영 보내기 계좌 단위 · 다시 반영 분리 · 네 소비처 출처 서버**
   - RED `031a2c9e` (test) · GREEN `b5033436` (feat)
2. **Task 2: 거래 지우기 · 정산 취소 되돌림 게이트 사전 확인(D-08)**
   - RED `3a726da7` (test) · GREEN `0fe59b15` (feat)
3. **보강 시험** `e29ce85a` (test) — `retryPartial` 의 두 분기를 잠근다. 출처가 missed 에 있으면 ok 서버 값을 보낸다. missed 두 대 중 하나만 받으면 partial 로 남기고 ok 를 늘린다. 둘 다 구현이 이미 하던 동작이라 처음부터 통과했다(RED 아님 · 회귀 잠금).

REFACTOR 커밋은 없다(바꿀 것이 없었다). Plan metadata: `cd0ff32e`(첫 요약) · 이 요약 갱신 커밋.

## TDD Gate Compliance

- **Task 1 RED** `031a2c9e` — 대상 `pendMessage … > sync_busy · failed · below_one` · `gsd-tools check tdd-red-evidence` → `RED_EVIDENCE_OK`(target_test_failed · `-t` 로 대상만 · 86 중 1 실패).
  - 의미 판정: 지금 `pendMessage` 가 게이트 거절 사유를 모르고 「보내지 못함」 묶음에 넣는다. 의도한 틈에서 실패했다.
  - 같은 커밋에서 두 파일 전체를 돌리면 51 실패 · 75 통과(계좌 단위 경로 · 게이트 · partial 시험 전부 의도대로 실패).
  - 처음 고른 대상(저장 BUSY 시험)은 vitest `tap-flat` 이 여러 줄 expected 문자열을 내보내 「Malformed TAP」(invalid_record)였다. 그래서 단일 줄 단언 시험으로 바꿔 다시 수집했다.
- **Task 1 GREEN** `b5033436` — 3 파일 137/137 · typecheck 0.
- **Task 2 RED** `3a726da7` — 대상 `사전 확인 409 BUDGET_SYNC_BUSY → 409 · 문장 그대로 …` · `RED_EVIDENCE_OK`. 의미 판정은 「expected 200 to be 409」 — 지우기 라우트에 사전 확인이 없는 바로 그 틈이다. 두 파일 7 실패 · 133 통과.
- **Task 2 GREEN** `0fe59b15` — 3 파일 151/151 · typecheck 0.
- RED 증거: `red-evidence/45-09-t1.{json,tap}` · `45-09-t2.{json,tap}`. 프로세스가 시작할 때 찍는 gcppino 진단 한 줄은 리포터 출력이 아니어서 TAP 에서 뺐다. 원문은 로컬 `.console.log` 에 따로 두었다(`*.log` 는 gitignore 라 커밋하지 않음).

## 검증 결과

- `SETTLE-REFLECT-SYNC-OK` · `SETTLE-REVERT-GATE-OK` — `pnpm --filter @gh-radar/shared build && … vitest run admin-settlement-ledger · admin-settlement-settle · admin-settlement --maxWorkers=2 && … typecheck` → 151 passed · tsc 0(보강 시험 뒤 153 passed)
- acceptance grep(전부 기준 이상):
  - settlement-budget.ts: `"sync_busy"` 2 · `"partial"` 2 · `retryPartial` 1 · 체결 중 문장 1 · 체결 기록 문장 1 · `"sync_not_ready"` 2 · `setAccountBudgetByAccount` 2 · `syncNotReady` 6
  - route `syncNotReady` 3 · ledger 시험 `syncNotReady` 10 · `nowSourcesOfReads` 합 7
  - `assertGateOpen` 함수 1 · route 3 · 문장 두 벌 각 1 · 시험 「지워요」 5 · 「취소해요」 3

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 다시 반영이 게이트에 거절될 때 목표값 있는 원래 기록을 지우지 않게 함**
- **Found during:** Task 1 설계
- **Issue:** 목표값 있는 `failed` · `timeout` 항목을 다시 보냈다가 게이트에 거절되면 `sendReflect` 결과(sync_busy · 목표값 null)가 원래 기록을 덮는다. 그러면 앞 시도가 실제로 들어갔을 때 다음 다시 반영이 대조 없이 한 번 더 더한다. behavior 표에는 없는 경우다.
- **Fix:** `retryRest` 에서 거절된 계좌가 원래 게이트 거절 항목일 때만 새 사유로 바꾸고, 그 밖은 원래 항목을 그대로 둔다(플래그는 올린다). 플랜 must_haves 의 「사유를 바꾸는 것은 이 게이트 거절 항목뿐」 과 같은 뜻이다.
- **Files modified:** server/src/services/settlement-budget.ts · 시험 「(D-07 ③) failed + 목표값 … 게이트 409 BUSY → 원래 항목 그대로」
- **Commit:** b5033436

**2. [Rule 2 - Missing critical] relay 호출의 throw · 클라이언트 없음 처리**
- **Found during:** Task 1
- **Issue:** 옛 `fanoutOne` 이 하던 throw · 클라이언트 없음 흡수가 계좌 단위 직접 호출에는 없다.
- **Fix:** `sendAccount` 가 둘 다 `error`(→ failed + 목표값)로 접는다. `assertGateOpen` 은 둘 다 통과로 접는다.
- **Commit:** b5033436 · 0fe59b15

**Total deviations:** 2 auto-fixed (Rule 1 1 · Rule 2 1). **Impact:** 돈 경로가 더 안전해진다. 화면 · 계약 변경은 없다.

## 잔여 위험 · 의도 메모(플랜이 SUMMARY 에 적으라고 한 것)

- **좁은 경합:** 사전 확인을 통과한 뒤 실제 되돌림 사이에 체결이 끼어 되돌림만 게이트에 거절될 수 있다. 이 경우 지우기 · 취소는 이미 되었고, 기존 「○○ 예수금은 되돌리지 못했어요 — 계좌 메뉴에서 맞춰 주세요」 경로로 떨어진다. 지운 줄 pend 에는 `sync_busy` 가 남는다. 시험이 이 경로를 잠근다.
- **사전 확인도 멈춤을 기록한다(45-16 — 의도):** relay 게이트 ③ 이 위치 없음을 만나면 사전 확인(`budget-gate`)도 그 계좌의 멈춤을 기록한다. server 는 그 결과를 409 code 로만 본다.
- **D-07 ③:** 「보냈는데 결과 기록만 실패」 한 항목(목표값 있는 failed · timeout)은 Phase 44 규칙 그대로다. 지금 값 = 목표값이면 정리하고, 그 사이 체결로 값이 달라졌으면 한 번 더 더해질 수 있음을 받아들인다.
- **D-06:** 동기화가 켜지지 않은 계좌는 relay 가 게이트를 보지 않으므로 장중에도 반영된다. server 는 시각으로 막지 않는다(기존 D-13 시험 그대로 통과).
- relay HTTP 경로(`PUT …/budget` · `POST …/budget-gate`)는 45-17 이 만든다. 여기 시험은 가짜 relay 응답으로만 확인했다.
- **플랜 규칙의 결과 하나(검토 요청 · 코드는 플랜대로):** 출처 서버가 ok 에 있는 `partial` 줄을 메모만 고치면, 옛 증감을 「들어감」 으로 세어 차이 0 이 된다. 그래서 저장 pend 가 `{}` 가 되고(시험이 단언) KB117 에 아무것도 보내지 않는다. 결과적으로 「KB117 은 그 금액을 받지 못했다」 는 기록이 사라진다. 지우기 · 정산 취소도 같은 판정이라 되돌림이 KB120 기준으로만 계산된다. 서버 간 차이는 그 뒤 계좌 메뉴의 「서버마다 예수금이 다름」 · 기준점 맞추기로 드러난다. 고치기에서 partial 기록을 들고 갈지는 사람이 정할 일이라 바꾸지 않았다.

## 범위 밖 발견

- `server/src/routes/admin-accounts.ts` `fanoutOne` 주석의 「Phase 44 정산 예수금 반영도 그대로 쓴다」 가 이제 틀렸다(정산은 더 이상 `fanoutOne` 을 쓰지 않는다). 이 플랜 `files_modified` 밖이라 고치지 않았다.

## Known Stubs

없음.

## Self-Check: PASSED

- 파일(`[ -f ]`): settlement-budget.ts · admin-settlement.ts · 두 시험 파일 · red-evidence 4개 · 이 SUMMARY — 모두 FOUND
- 커밋(`git merge-base --is-ancestor <hash> HEAD`): 031a2c9e · b5033436 · 3a726da7 · 0fe59b15 · cd0ff32e · e29ce85a — 모두 FOUND
- 기준 42442db9 이후 삭제된 파일 0 · 이 갱신 커밋 전 미추적 파일 0(`git status --short` 에 이 SUMMARY 수정만)
