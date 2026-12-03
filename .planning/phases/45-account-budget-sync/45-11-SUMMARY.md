---
phase: 45-account-budget-sync
plan: 11
subsystem: ui
tags: [webapp, admin, budget-sync, react, vitest]

requires:
  - phase: 45-10
    provides: "AccountBudgetSync 블록 · accountBudgetSyncView · admin-api baselineAdminAccountBudgetSync / pauseAdminAccountBudgetSync"
  - phase: 45-08
    provides: "예수금 저장 409 BUDGET_SYNC_BUSY / BUDGET_SYNC_NOT_READY(code 통과)"
  - phase: 45-03
    provides: "shared ADMIN_BUDGET_SYNC_BUSY · ADMIN_BUDGET_SYNC_NOT_READY · budgetSyncRowChipOf · AdminUsersOverview.budgetSync"
provides:
  - "계좌 시트 「예수금 · 수수료」 구역 안 「서버 간 동기화」 블록 배치(onChanged = 시트 onSaved 재조회)"
  - "AccountCostFields 선택 prop hideBudgetMismatch(D-15 — 예수금 불일치 줄만 감춤)"
  - "③ 예수금 저장 게이트 거절 줄(data-slot admin-account-cost-sync-busy · data-kind busy / not_ready) · 예수금 칸 aria-invalid · 안 고친 Enter 재전송"
  - "ACCOUNT_EDITOR_TEXT.costSyncBusy · costSyncNotReady"
  - "④ 계좌 목록 행 칩(data-slot admin-account-sync-chip · data-kind diverged / paused / stopped) · ADMIN_ACCOUNTS_TEXT.syncDiverged · syncPaused"
  - "목록에서 시트를 열 때 목록 · 개요 1회 재조회"
affects: [45-12, 45-15]

actuals:
  tokens: 9850
  tasks: 2
  commits: 5
plan_head_before: 98d7e56cf240230aadf5af7e628058f41b5a0f89
plan_head_after: a5639da53e27c84cd223ff329d4841674d3b9528

tech-stack:
  added: []
  patterns:
    - "게이트 거절은 「마지막 실패가 게이트 code 인가(gateKind)」 와 「거절 줄이 보이는가(budgetGate)」 를 나눈다 — 원문 오류 줄은 앞의 것으로 끝까지 누르고, 줄 · aria-invalid · Enter 재전송은 뒤의 것으로"
    - "목록 행 칩 · 시트 D-15 · 블록이 모두 accountBudgetSyncView(account, overview) 한 벌을 쓴다"

key-files:
  created: []
  modified:
    - webapp/src/components/admin/account-master-sheet.tsx
    - webapp/src/components/admin/account-editor.tsx
    - webapp/src/components/admin/accounts-client.tsx
    - webapp/src/components/admin/__tests__/account-master-sheet.test.tsx
    - webapp/src/components/admin/__tests__/account-editor.test.tsx
    - webapp/src/components/admin/__tests__/accounts-client.test.tsx

key-decisions:
  - "Enter 재전송은 useCostDraft 의 hold 대신 saveBudget 의 「안 고친 칸 = 요청 없음」 조건에 거절 상태(budgetGate)를 예외로 넣고, 이탈은 onBlur(keep=true)로 값만 쥔다 — 실패 콜백이 없는 useFieldSave(파일 범위 밖)를 건드리지 않고 효과(useEffect) 없이 렌더 값으로 판정"
  - "예수금 저장을 시작할 때 결과 칩 자리를 비운다(setLastChips(null)) — 요청 자체가 실패하면(게이트 거절 · HTTP 오류) 서버별 결과가 없으니 쉬는 칩으로 돌아간다"
  - "게이트 거절 뒤 칸을 고치거나 「변경 없음」 으로 끝나도 서버 원문 오류 줄은 다시 나오지 않는다(gateKind 로 누름)"

patterns-established:
  - "목록 행 상태 칩은 글자 묶음(min-w-0 flex-1)과 셰브론 사이 flex-none · aria-hidden 없음 · 행 aria-label 불변"

requirements-completed: []

coverage:
  - id: D1
    description: "① 시트 배치 — 「예수금 · 수수료」 구역 안 세 칸 다음 · 「쓰는 사용자」 앞 · 연결 0명이면 없음 · 블록 「멈춤」 성공 뒤 시트 onSaved 1회"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-master-sheet.test.tsx#수정 시트 「서버 간 동기화」 블록 (Phase 45 D-14 · D-15)"
        status: pass
    human_judgment: false
  - id: D2
    description: "D-15 — 상태를 읽은 대상 계좌(시작 전 · 켜짐 · 값이 다름 · 두 멈춤)는 예수금 불일치 줄 0 · 수수료 줄 그대로 / 확인 전 · 대상 아님은 예수금 불일치 줄 그대로"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-master-sheet.test.tsx#(D-15) 상태를 읽은 대상 계좌 · 상태 못 읽음 · 대상 아님"
        status: pass
    human_judgment: false
  - id: D3
    description: "③ 409 BUDGET_SYNC_BUSY / NOT_READY → 고정 문구 한 줄(세 칸 아래 · 캡션 위 · role=alert) · 원문 · 기존 오류 줄 없음 · aria-invalid · 입력값 유지 · 이탈 미전송 · 안 고친 Enter 재전송 · 칸 고침 / 다음 저장에서 지움 · 쉬는 칩 · 다른 code · 수수료는 기존 오류 줄"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-editor.test.tsx#P45 ③ 예수금 저장 거절 줄 (동기화 게이트 409)"
        status: pass
    human_judgment: false
  - id: D4
    description: "④ 목록 행 칩 — 값이 다름 warn 「예수금이 달라요」 · 사람 멈춤 dim · 저절로 멈춤 err 「동기화 멈춤」 · 켜짐 · 시작 전 · 대상 아님 · 확인 전 칩 없음 · 행마다 0 ~ 1개 · 자리 · aria"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/accounts-client.test.tsx#AccountsClient — 동기화 문제 칩 (Phase 45 ④)"
        status: pass
    human_judgment: false
  - id: D5
    description: "시트 열 때 목록 · 개요 1회 재조회 · 다시 읽는 동안 목록 · 시트 유지(로딩 전환 없음)"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/accounts-client.test.tsx#행을 눌러 시트를 열면 목록 · 개요를 한 번 더 읽는다"
        status: pass
    human_judgment: false
  - id: D6
    description: "E7 overflow — 폰 360 · 390 에서 행 칩 「예수금이 달라요」 + 셰브론이 붙어도 계좌 제목 · 메타가 칩과 겹치지 않음 · ③ 거절 문구 폰 두 줄 줄바꿈"
    verification: []
    human_judgment: true
    rationale: "줄바꿈 · 잘림 · 겹침은 실제 폭에서 눈으로만 판정된다 — 45-15 라이브 UAT backstop. 마크업 산수로는 겹치지 않음(아래 Issues)"

duration: 50min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 11: 계좌 메뉴에 서버 간 동기화 잇기 Summary

**45-10 블록을 계좌 시트 「예수금 · 수수료」 구역에 놓고(멈춤 · 맞추기 뒤 시트 재조회), 상태를 읽은 대상 계좌는 기존 예수금 불일치 줄을 감추며(D-15), 예수금 저장이 409 게이트로 거절되면 원문 대신 고정 한 줄 + `aria-invalid` + 안 고친 Enter 재전송을, 계좌 목록에는 문제 있는 행에만 「예수금이 달라요」 · 「동기화 멈춤」 칩과 시트 열 때 재조회를 더했다**

## Performance

- **Duration:** 약 50분(시작 시각을 따로 기록하지 않아 어림값)
- **Completed:** 2026-12-03
- **Tasks:** 2
- **Files modified:** 6(코드 3 · 시험 3)

## Accomplishments

- **시트(`account-master-sheet.tsx`):** `account-sheet-costs` 구역 안 `AccountCostFields` · 연결 0명 안내 다음에 `<AccountBudgetSync account overview onChanged={onSaved} />`. `accountBudgetSyncView(account, overview).status` 가 `none` · `unknown` 이 아니면 `hideBudgetMismatch`.
- **편집기(`account-editor.tsx`):** `AccountCostFields` 선택 prop `hideBudgetMismatch`(예수금 불일치 줄만 · 기본 false). 예수금 `useFieldSave.errorCode` 가 `ADMIN_BUDGET_SYNC_BUSY` / `ADMIN_BUDGET_SYNC_NOT_READY` 면 `admin-account-cost-error` 대신 `<p role="alert" data-slot="admin-account-cost-sync-busy" data-kind="busy|not_ready">`(세 칸 줄 바로 아래 · 캡션 위 · `EDIT_ERROR_LINE`) + 예수금 칸 `aria-invalid`. 안 고친 Enter 는 같은 값을 다시 보내고, 이탈은 보내지 않고 값만 쥔다. 칸 고침 · 다음 저장 시작 · 시트 닫기에서 사라진다. 수수료 · 매도세는 기존 그대로.
- **목록(`accounts-client.tsx`):** `AccountRow` 가 개요를 받아 `budgetSyncRowChipOf(accountBudgetSyncView(account, overview))` 로 칩 0 ~ 1개(warn · dim · err · `flex-none` · 글자 묶음과 셰브론 사이). `openAccount` 가 선택과 함께 `void load()`(로딩 전환 없음 · seq 가드).

## Task Commits

1. **Task 1 RED** — `004c72ff` (test)
2. **Task 1 GREEN** — `0239948e` (feat)
3. **Task 2 RED** — `f1b195f2` (test)
4. **Task 2 GREEN** — `43b8f9ff` (feat)
5. **수정: 게이트 거절 뒤 원문 오류 줄 재노출** — `a5639da5` (fix)

`commits: 5` = `git rev-list --count 98d7e56c..a5639da5`(이 요약 커밋은 제외). 플랜 커밋 대장 파일은 만들지 않았다 — base `98d7e56c` 로 직접 측정.

## TDD 기록

- **Task 1 RED:** 새 시험 17건 중 13건이 대상 단언으로 실패(`expected null not to be null` — 블록 · 거절 줄 없음 / `toHaveAttribute` — 블록 없음 / `within(null)` — 블록 없음). 회귀 보호 4건(연결 0명 블록 없음 · 대상 아님 · `RELAY_FAILED` · 수수료 실패)은 통과. 수집 · 문법 오류 없음.
- **Task 1 GREEN:** `src/components/admin` 22파일 558/558 · webapp typecheck 통과.
- **Task 2 RED:** 4건 실패 — 칩 없음(`expected null not to be null`) · 문구 상수 없음(`expected undefined to be '동기화 멈춤'`) · 열 때 재조회 없음(`called 2 times, but got 1`) · 기존 「저장 뒤 재조회는 둘 다」 의 호출 수 3(`got 2`). 칩 없음 판정 2건은 통과(회귀 보호).
- **Task 2 GREEN:** 22파일 563/563 · typecheck 통과.
- **수정(a5639da5):** 추가 단언 2건이 먼저 실패(`expected <p role="alert" …> to be null`)한 뒤 수정 → 22파일 564/564 · typecheck 통과.
- REFACTOR 없음. `gsd_run check tdd-red-evidence` 분류기는 돌리지 않았다(체커 미실행) — RED 판정은 vitest 출력(대상 시험 이름 · 실패 단언 · 기존 시험 통과)을 보고 했다.

## Verification

- `SHEET-SYNC-OK` · `LIST-CHIP-OK` 조건: `pnpm --filter @gh-radar/shared build` · `vitest run src/components/admin --maxWorkers=2`(22파일 564/564) · `pnpm --filter @gh-radar/webapp run typecheck`(종료 0).
- 수락 기준 grep(기준선 각 0): Task 1 — `<AccountBudgetSync` 1 · `admin-account-cost-sync-busy` 1 · D-05 문장 1 · `hideBudgetMismatch` 7 · `ADMIN_BUDGET_SYNC_BUSY` 2 · `ADMIN_BUDGET_SYNC_NOT_READY` 2 · 보충 N1 문장 1 / Task 2 — `admin-account-sync-chip` 1 · 「동기화 멈춤」 2 · 「예수금이 달라요」 2 · `budgetSyncRowChipOf` 3.
- 새 `focus-visible:ring` 0건. 금지 두 가지 확인: 예수금 칸을 미리 잠그거나 기다렸다 보내지 않음(거절은 저장 응답으로만) · `mismatchTailCard`(사용자 시트 카드 읽기 줄) 손대지 않음.

## Files Created/Modified

- `webapp/src/components/admin/account-master-sheet.tsx` — 블록 배치 · D-15 판정 전달 · 머리 주석
- `webapp/src/components/admin/account-editor.tsx` — 문구 2 · `hideBudgetMismatch` · 게이트 판정(`budgetGateOf` · `gateKind` · `budgetGate`) · 거절 줄 · `aria-invalid` · Enter 재전송 · 이탈 유지 · 칩 비움
- `webapp/src/components/admin/accounts-client.tsx` — 문구 2 · `SYNC_CHIP` · 행 칩 · 열 때 재조회
- 시험 3파일 — 시트 8건 · 편집기 8건 · 목록 5건 추가, 목록 기존 3건 조정

## Decisions Made

frontmatter `key-decisions` 참고.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 게이트 거절 뒤 칸을 고치면 서버 원문 오류 줄이 다시 나옴**
- **Found during:** 마무리 검토(Task 1 커밋 뒤)
- **Issue:** 거절 줄 표시 여부(`budgetGate`)로 원문 오류 줄을 눌렀는데, 칸을 고치면 `budgetGate` 가 null 이 되고 `useFieldSave.error`(「저장하지 못했어요 · <relay 원문>」)는 다음 저장까지 남아 원문 줄이 대신 떴다 — 「서버 원문을 싣지 않는다」 · 「칸을 고치면 사라진다」 위반.
- **Fix:** 「마지막 실패가 게이트 code 인가」(`gateKind`)와 「거절 줄이 보이는가」(`budgetGate = gateCleared ? null : gateKind`)를 나눠, 원문 줄은 `gateKind` 로 누른다.
- **Files modified:** `account-editor.tsx` · `account-editor.test.tsx`
- **Verification:** 칸 고친 뒤 · 「변경 없음」 경로 단언 2건(수정 전 실패 확인 → 수정 뒤 통과)
- **Committed in:** `a5639da5`

**2. [Rule 1 - 판정] Enter 재전송을 `hold` 대신 거절 상태 예외로**
- **Found during:** Task 1
- **Issue:** 플랜은 「`useCostDraft` 실패 경로가 입력값을 쥔 채(`hold`)」 를 말했지만, 실패 때 부르는 콜백이 `useFieldSave` 에 없다(`use-field-save.ts` 는 이 플랜 파일 밖). `hold` 를 세우려면 효과(useEffect)로 상태 전이를 따라가야 한다.
- **Fix:** `saveBudget` 의 「안 고친 칸 = 요청 없음」 조건에 `budgetGate === null` 을 더하고, 이탈은 `onBlur(willSave || budgetGate !== null)` 로 값만 쥔다. 동작(안 고친 Enter = 같은 값 1회 · 이탈 = 0회 · 칸 값 유지)은 플랜 그대로.
- **Committed in:** `0239948e`

**3. [Rule 2 - 정확성] 예수금 저장 시작 때 결과 칩 자리를 비움 — 게이트 밖 HTTP 실패에도 적용**
- **Found during:** Task 1
- **Issue:** UI-SPEC ③ 「결과 칩은 쉬는 칩으로 돌아간다」. 칩 자리는 가장 최근에 끝난 저장의 칩이라, 거절 뒤에도 앞 저장의 결과 칩(예: 「KB121 · 서버 연결 안 됨」)이 남았다.
- **Fix:** 예수금 저장을 보낼 때 `setLastChips(null)`. 결과로 게이트가 아닌 HTTP 실패(502 등)에서도 앞 저장의 칩 대신 쉬는 칩이 보인다 — 요청 자체가 실패하면 서버별 결과가 없으니 같은 이치다. 수수료 저장은 바꾸지 않았다. 기존 시험 전부 통과.
- **Committed in:** `0239948e`

**4. [Rule 3 - 시험 조정] 목록 기존 시험 3건**
- 시트를 열 때 재조회가 생겨 `mockResolvedValueOnce(data)` 하나로는 열 때 호출이 `undefined` 를 받는다 → 「삭제 → 시트 닫힘」 · 「저장 뒤 재조회 값이 시트에 반영」 은 기본값 `mockResolvedValue(data)` 로, 「저장 뒤 재조회는 둘 다」 의 호출 수는 2 → 3(마운트 · 열 때 · 저장 뒤).
- **Committed in:** `f1b195f2`

---

**Total deviations:** 4(Rule 1 2건 · Rule 2 1건 · Rule 3 1건)
**Impact on plan:** 범위 확대 없음. 1번은 플랜 금지 사항(원문 미노출)을 지키기 위한 수정.

## Issues Encountered

- **45-10 열린 항목 1(처리 못 함 · 파일 범위 밖):** 블록을 연 뒤 다른 곳에서 동기화가 이미 꺼졌으면 「멈춤」 은 409 `BUDGET_SYNC_NOT_ON` 으로 돌아오고 블록은 「멈추지 못했어요 — 다시 눌러 주세요」 만 보이고 다시 읽지 않는다. 고칠 자리는 `account-budget-sync.tsx` `onPause` 의 실패 경로(그 code 면 `onChanged()`)인데 이 플랜 `files_modified` 밖이라 손대지 않았다. 이 플랜의 「시트 열 때 재조회」 는 시트를 닫았다 다시 열 때만 돕는다.
- **45-10 열린 항목 2(기록만):** relay 가 계좌 동기화 항목을 깨진 모양으로 보내면 server 가 그 항목을 버리고 shared 가 그 계좌를 「시작 전」 으로 판정한다. 이 플랜 뒤 결과가 하나 더 생겼다 — 그 계좌는 「상태 읽음」 으로 세어져 D-15 가 기존 예수금 불일치 줄을 감춘다. 다만 블록의 「시작 전 · 값 다름」 warn 줄이 서버 간 차이를 계속 말하므로 갈림이 경고 없이 묻히지는 않는다(사용자 × 서버 자리 차이 중 같은 서버 안 사용자 간 차이는 블록이 말하지 않는다 — 블록은 서버 키로 접는다). shared 는 바꾸지 않았다.
- **E7 overflow(산수만 · 눈 확인은 45-15):** `AccountMasterTitle` 은 `flex min-w-0` · 계좌번호 `shrink-0` · 이름 `truncate`. 폰 360(안 폭 312)에서 칩 「예수금이 달라요」(약 92px) + 셰브론 16 + 간격 20 을 빼면 글자 묶음은 약 184px, 배지 + 13자리 번호는 약 150px 라 겹치지 않고 이름이 더 일찍 말줄임된다. 메타 줄은 원래 `flex-wrap` 이다. 마크업은 바꾸지 않았다.
- **시트를 열 때 재조회와 IP/MAC 초깃값:** 시트의 IP/MAC 칸 초깃값은 「시트를 연 순간 고정」(기존 D-17)이라 열 때 재조회 응답이 칸을 덮지 않는다 — 열기 직전 목록 값이 초깃값이다(기존 동작과 같음).
- 셸 하나에 heredoc · 여러 git 명령을 엮은 호출은 worktree 격리 검사가 거절해 Edit 도구 · 단일 명령으로 나눠 했다(결과 영향 없음).

## Known Stubs

없음.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 45-12: 정산 쪽 거절 문구는 이 플랜의 `costSyncBusy` · `costSyncNotReady` 와 같은 꼴(code 로 고름 · 원문 없음)을 따르면 된다.
- 45-15: backstop — 폰 360 · 390 에서 목록 행 칩 겹침(E7 overflow) · ③ 거절 문구 두 줄 줄바꿈 · 시트 안 블록 자리 눈 확인. 45-10 열린 항목 1(멈춤 409 `BUDGET_SYNC_NOT_ON` 뒤 재조회 없음)을 고칠지 결정.

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*

## Self-Check: PASSED

- 파일: 수정 6파일 모두 있음 · 이 SUMMARY 는 이 Write 로 생성.
- 커밋: `004c72ff` · `0239948e` · `f1b195f2` · `43b8f9ff` · `a5639da5` 모두 `git log 98d7e56c..HEAD` 에 있음(현재 브랜치 조상).
- 수락 기준 grep · admin 폴더 시험 564/564 · webapp typecheck 종료 0.
