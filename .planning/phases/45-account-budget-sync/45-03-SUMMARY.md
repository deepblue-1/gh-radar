---
phase: 45-account-budget-sync
plan: 03
subsystem: shared
tags: [shared, admin, settlement, budget-sync, typescript, vitest]

requires:
  - phase: 44
    provides: "정산 미반영 pend · reconcilePend 목표값 대조 · buildSettlementAccounts"
  - phase: 36
    provides: "AdminAccountCostsRaw · summarizeAccountCosts · 예수금 불일치 판정"
provides:
  - "계좌 동기화 상태 타입(AdminBudgetSyncMode · StopKind · StopReason · Account) · AdminAccountCostsRaw.budgetSync/offline · 개요 budgetSync/offlineServers 통과"
  - "budgetSyncKey · ADMIN_BUDGET_SYNC_BUSY / NOT_READY · isBudgetSyncGateCode"
  - "계좌 단위 경로 바디 · 응답 타입(AdminAccountBudgetByAccountBody/Response · AdminBudgetGateBody · AdminBudgetSyncBaseline*)"
  - "budgetSyncViewOf(블록 상태 9종) · budgetSyncRowChipOf(행 칩) · interpretAdminResult op 11"
  - "SettlementPendReason sync_busy · sync_not_ready · partial · SettlementPendEntry.servers · isGateRejectedPend"
  - "SettlementNowSources · nowSourcesOfReads · reconcilePend/appliedEffectAt 선택 인자 sources"
  - "SettlementAccountView.sync · syncTarget · 켜진 계좌는 따라잡았을 때만 mismatch · SettlementWriteResponse.syncBusy/syncNotReady"
affects: [45-07, 45-08, 45-09, 45-10, 45-11, 45-12, 45-17, 45-18]

actuals:
  tokens: 12574
  tasks: 2
  commits: 4
plan_head_before: 49aeccb54de8d80bb8ab1bb5e807db37596b4ea8
plan_head_after: cdd94e723e778032129cc17b079793a714a0029b

tech-stack:
  added: []
  patterns:
    - "동기화 상태는 relay 맵 키 유무로 「확인 전」(키 없음) · 「시작 전」(행 없음)을 가른다 — 빈 값으로 채우지 않는다"
    - "부분 반영(partial)은 목표값이 아니라 기록된 받은/못 받은 서버와 이번 읽기 출처 서버로 판정한다"

key-files:
  created: []
  modified:
    - packages/shared/src/admin.ts
    - packages/shared/src/settlement.ts
    - packages/shared/src/__tests__/admin.test.ts
    - packages/shared/src/__tests__/admin-overview.test.ts
    - packages/shared/src/__tests__/settlement.test.ts
    - packages/shared/src/__tests__/settlement-reflect.test.ts

key-decisions:
  - "budgetSyncKey 는 계좌번호의 '-' 를 뺀 뒤 normalizeAccountNo — 플랜 behavior(377-28502-101 == 37728502101)를 지키되 gh-trade 이식본 normalizeAccountNo 는 바꾸지 않았다. relay 쪽 키 생산자(45-07 · 45-17)는 반드시 budgetSyncKey 를 불러야 한다"
  - "budgetSyncViewOf 평가 순서 none → unknown → 모드. 주문 서버가 없음 · 목록에 없음 · 끊김 · 값 모름이면 기준이 없으므로 sameValues true · differs 빈 배열(경고 없음)"
  - "sameValues · differs 는 상태와 무관하게 늘 계산(멈춤 · 확인 전에서도 다른 값 글자색) · pausedAt 은 paused 일 때만 · stopReasons 는 stopped 일 때만 싣는다"
  - "reconcilePend 는 게이트 거절(sync_busy · sync_not_ready)을 목표값과 무관하게 늘 남긴다 · partial + sources 에서 출처가 ok/missed 어디에도 없거나 servers 기록이 없으면 unknown"
  - "buildSettlementAccounts 는 대응 없는 계좌에도 sync(맵 있으면 off · 없으면 unknown) · syncTarget false 를 채운다 · syncTarget 은 removing 을 뺀 active 등록 서버 합집합"

patterns-established:
  - "budgetSyncViewOf 입력 state: undefined = 맵 못 읽음 · null = 행 없음 — 호출부는 overview.budgetSync === undefined ? undefined : (map[key] ?? null)"

requirements-completed: []

coverage:
  - id: D1
    description: "계좌 동기화 상태 판정 한 벌(budgetSyncViewOf 9종 · 행 칩 · 계좌 키 · 게이트 code · op 11 해석)"
    verification:
      - kind: unit
        ref: "packages/shared/src/__tests__/admin.test.ts#budgetSyncViewOf — 블록 상태 9종 판정"
        status: pass
      - kind: unit
        ref: "packages/shared/src/__tests__/admin.test.ts#budgetSyncRowChipOf — 목록 행 칩(UI-SPEC ④)"
        status: pass
      - kind: unit
        ref: "packages/shared/src/__tests__/admin.test.ts#ADMIN_BUDGET_SYNC_* · isBudgetSyncGateCode"
        status: pass
    human_judgment: false
  - id: D2
    description: "relay account-costs 의 budgetSync · offline 이 개요 budgetSync · offlineServers 로 그대로 흐름(없으면 키 없음)"
    verification:
      - kind: unit
        ref: "packages/shared/src/__tests__/admin-overview.test.ts#P45 동기화 상태 · 끊긴 서버 통과"
        status: pass
    human_judgment: false
  - id: D3
    description: "정산 미반영 새 사유(sync_busy · sync_not_ready · partial) · 출처 서버로 부분 반영 판정 · Phase 44 규칙 보존"
    verification:
      - kind: unit
        ref: "packages/shared/src/__tests__/settlement-reflect.test.ts#Phase 45 — 게이트 거절 · 부분 반영 · 출처 서버 판정"
        status: pass
    human_judgment: false
  - id: D4
    description: "정산 계좌 보기 sync · syncTarget · 따라잡았을 때만 mismatch"
    verification:
      - kind: unit
        ref: "packages/shared/src/__tests__/settlement.test.ts#Phase 45 — 동기화 칸 sync · syncTarget · 따라잡음일 때만 mismatch"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 03: shared 동기화 계약 · 정산 부분 반영 판정 Summary

**relay · server · webapp 이 함께 쓸 계좌 동기화 상태 타입 · 계좌 키 · 블록 9종 / 행 칩 판정과, 정산 미반영의 게이트 거절 · 부분 반영(출처 서버 기록 판정) · 계좌 보기 동기화 칸을 shared 한 벌로 놓았다**

## Performance

- **Duration:** 6min(측정값 · 시작 시각은 부트스트랩과 읽기 뒤에 기록했다)
- **Started:** 2026-12-03T13:26:34Z
- **Completed:** 2026-12-03T13:32:45Z
- **Tasks:** 2
- **Files modified:** 6

## Accomplishments

- `budgetSyncViewOf` — 대상 아님 → 확인 전 → 모드 순으로 상태를 정하고, 붙어 있고 값을 아는 서버만 주문 서버 값과 견줘 `sameValues` · `differs`(그 서버 − 주문 서버)를 준다. 켜짐 상태는 따라잡았고 값이 다를 때만 `diverged`(D-15)
- `budgetSyncRowChipOf` · `budgetSyncKey` · `ADMIN_BUDGET_SYNC_BUSY` / `NOT_READY` · `isBudgetSyncGateCode` · 계좌 단위 경로 바디 타입 · `interpretAdminResult` op 11
- `deriveAdminUsersOverview` 가 relay `budgetSync` · `offline` 을 그대로 넘긴다(없으면 키 없음 — 「확인 전」)
- 정산: `sync_busy` · `sync_not_ready` · `partial`(+`servers: { ok, missed }`) · `isGateRejectedPend` · `nowSourcesOfReads` · `reconcilePend` / `appliedEffectAt` 의 `sources` — 부분 반영은 출처 서버 기록으로 판정, 목표값 있는 `failed` · `timeout` 은 Phase 44 그대로(D-07 ③)
- 정산 계좌 보기 `sync` · `syncTarget` · 켜진 계좌는 따라잡았을 때만 `mismatch`(D-17)

## Task Commits

1. **Task 1 RED: 동기화 판정 시험** - `2fd41dfa` (test)
2. **Task 1 GREEN: 계좌 동기화 상태 타입 · 블록 · 행 칩 판정 한 벌** - `4271a72f` (feat)
3. **Task 2 RED: 정산 게이트 거절 · 부분 반영 · 동기화 칸 시험** - `b5dc0695` (test)
4. **Task 2 GREEN: 정산 미반영 sync_busy · partial · 출처 서버 판정 · 계좌 동기화 칸** - `cdd94e72` (feat)

## TDD 기록

- **Task 1 RED:** 새 시험 26건이 `budgetSyncKey is not a function` 등 대상 함수 부재 · 개요 키 부재 단언으로 실패(수집 · 문법 오류 아님 · 기존 114건 통과). `interpretAdminResult(11, …)` 은 런타임에선 통과(타입 유니온은 typecheck 몫).
- **Task 1 GREEN:** 140/140 통과 · shared typecheck 에서 `budgetSyncRowChipOf` 인자 타입을 `BudgetSyncView` 로 고쳐 통과.
- **Task 2 RED:** 새 시험 13건이 단언 실패(`expected [] to deeply equal ['kbG']` · `isGateRejectedPend is not a function` 등). 기존 동작과 같은 회귀 보호 시험(sources 생략 · sync_busy · failed/timeout)은 통과.
- **Task 2 GREEN:** 199/199 통과(세 파일).
- REFACTOR 없음.
- `gsd_run check tdd-red-evidence` 분류기는 돌리지 않았다 — RED 판정은 vitest 출력(대상 시험 이름 · 실패 단언 · 기존 시험 통과)을 보고 사람이 했다.

## Verification

- `SHARED-ADMIN-OK` · `SHARED-SETTLE-OK` — shared vitest · shared typecheck · shared build · server typecheck · webapp typecheck 전부 통과
- 추가(메모 2 · 소비처): relay typecheck 통과 · server `tests/routes/admin.test.ts` 47/47 · server 정산 라우트 3파일 114/114 · webapp 정산 컴포넌트 4파일 73/73
- 수락 기준 grep 전부 기준 이상(admin.ts 3 · 2 · 1 · 1 · 1 / settlement.ts 2 · 2 · 2 · 1 · 1 · 1 · 1 · 2)

## Files Created/Modified

- `packages/shared/src/admin.ts` — 동기화 상태 타입 · 계좌 키 · 게이트 code · 경로 바디 타입 · 블록 / 행 칩 판정 · 개요 통과 · op 11
- `packages/shared/src/settlement.ts` — pend 새 사유 · servers · isGateRejectedPend · sources 판정 · 계좌 보기 sync · syncTarget · 쓰기 응답 syncBusy · syncNotReady
- `packages/shared/src/__tests__/admin.test.ts` · `admin-overview.test.ts` · `settlement.test.ts` · `settlement-reflect.test.ts` — behavior 전부

## Decisions Made

frontmatter `key-decisions` 참고. 요점: 계좌 키의 하이픈 처리, 주문 서버 기준이 없을 때 경고하지 않음, 게이트 거절은 늘 남김, partial 출처 모름은 unknown.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] budgetSyncKey 가 플랜 behavior 의 하이픈 계좌번호를 같은 키로 만들지 못함**
- **Found during:** Task 1
- **Issue:** 플랜 action 은 `${broker}:${normalizeAccountNo(accountNo)}` 인데, `normalizeAccountNo` 는 앞뒤 공백 · 앞 0 만 다루고 `-` 를 빼지 않아 behavior `budgetSyncKey("KB","377-28502-101") == budgetSyncKey("KB","37728502101")` 가 성립하지 않는다.
- **Fix:** `budgetSyncKey` 안에서만 `-` 를 뺀 뒤 `normalizeAccountNo` 를 적용. gh-trade 이식본 `normalizeAccountNo` 와 그 골든 시험은 그대로.
- **영향:** relay 쪽 키 생산자(45-07 · 45-17 `account-costs` 의 `budgetSync` 맵)는 직접 문자열을 만들지 말고 반드시 `budgetSyncKey` 를 불러야 같은 키가 된다.
- **Files modified:** packages/shared/src/admin.ts
- **Verification:** admin.test.ts 「budgetSyncKey」 2건
- **Committed in:** 4271a72f

**2. [Rule 3 - Blocking] budgetSyncRowChipOf 인자 타입**
- **Found during:** Task 1 GREEN typecheck
- **Issue:** `Pick<BudgetSyncView, "status">` 로 두었더니 전체 view 리터럴을 넘기는 시험이 초과 속성 검사로 typecheck 실패.
- **Fix:** 플랜 이름 그대로 `budgetSyncRowChipOf(view: BudgetSyncView)`.
- **Committed in:** 4271a72f

**3. [계획 밖 결정 — 플랜이 정하지 않은 경우] 주문 서버가 끊김 · 값 모름 · 목록에 없음**
- 플랜은 「주문 서버를 정할 수 없으면」 만 정했다. 같은 이유(기준 없음)로 `sameValues` true · `differs` 빈 배열로 두고 시험으로 고정했다.

---

**Total deviations:** 2 auto-fixed(Rule 1 1건 · Rule 3 1건) + 계획 밖 결정 1건
**Impact on plan:** 범위 확대 없음. 1번은 relay 쪽 플랜이 키 생산에 `budgetSyncKey` 를 써야 한다는 제약을 남긴다.

## Issues Encountered

- **기존 실패(이 플랜과 무관):** `pnpm --filter @gh-radar/relay run typecheck:tests` 가 `relay/tests/admin-dispatcher.test.ts(179,33)` TS2345(`AdminCommandRequest` 에 넘기는 객체 모양 — relay 자체 타입 · shared import 없음)로 실패한다. 이 플랜은 relay 를 건드리지 않았으므로 base 부터 있던 실패로 보고 고치지 않았다(relay src typecheck 는 통과).
- 플랜 커밋 대장 파일(`gsd-plan-head-before-45-03`)은 worktree 격리 정책이 git-dir 쓰기를 막아 만들지 못했다 — base `49aeccb5` 로 직접 측정(`git rev-list --count 49aeccb5..HEAD` = 4).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 45-07 · 45-17(relay `account-costs` 에 `budgetSync` · `offline` 싣기) · 45-08 · 45-09(server 게이트 · `retryPartial` · `sources` 전달) · 45-10 ~ 12 · 45-18(webapp 블록 · 칩 · 정산 문구)이 쓸 계약이 준비됨.
- 남은 주의: relay 는 키를 `budgetSyncKey` 로만 만든다 · server 다시 반영은 `partial` 을 `reconcilePend` 전에 따로 뺀다(주석에 적음).

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*

## Self-Check: PASSED
