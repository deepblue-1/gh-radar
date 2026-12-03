---
phase: 45-account-budget-sync
plan: 10
subsystem: ui
tags: [webapp, admin, budget-sync, react, vitest]

requires:
  - phase: 45-03
    provides: "shared budgetSyncViewOf · budgetSyncKey · ADMIN_BUDGET_SYNC_BUSY / NOT_READY · AdminBudgetSyncBaselineBody/Response · 개요 budgetSync · offlineServers"
  - phase: 45-08
    provides: "POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline · …/pause (409 code 통과 · 그 밖 502)"
provides:
  - "AccountBudgetSync — 계좌 시트 「서버 간 동기화」 블록(① 상태 칩 · 머리 단추 · 서버 값 줄 · 상태 줄 · 멈춤)"
  - "BaselinePanel(비공개) — 「기준점 맞추기」 패널(② 값 고르기 · 직접 입력 · 장중 줄 · 실행 · 거절 · 일부 실패)"
  - "accountBudgetSyncView(account, overview) — 45-11 시트 D-15 판정 · 목록 행 칩이 같이 쓸 입력 접기 + 판정 한 벌"
  - "ACCOUNT_BUDGET_SYNC_TEXT · josaIGa · josaGwaWa"
  - "admin-api baselineAdminAccountBudgetSync · pauseAdminAccountBudgetSync"
  - "account-editor export: WARN_LINE · EDIT_ERROR_LINE · CostChip · costChipOf · CostChipView · formatBudgetInput(동작 불변)"
affects: [45-11, 45-15]

actuals:
  tokens: 18200
  tasks: 2
  commits: 4
plan_head_before: 42442db9dda5bd9d480c85e14d1f60571047af66
plan_head_after: e8a16658da2cc2b4eb74ae3d7536b3ffca108b0e

tech-stack:
  added: []
  patterns:
    - "계좌 마스터의 (사용자 × active 서버) 자리를 서버 키로 접는다 — 처음 나온 순(= server registered 순) · 값은 그 서버를 가진 첫 사용자 뷰의 costs"
    - "화면 문구는 code · 상태 종류로 고른 고정 문구만 — 서버 message 원문은 줄 · 칩 title 어디에도 싣지 않는다(costChipOf 결과도 title 을 비운다)"

key-files:
  created:
    - webapp/src/components/admin/account-budget-sync.tsx
    - webapp/src/components/admin/__tests__/account-budget-sync.test.tsx
  modified:
    - webapp/src/lib/admin-api.ts
    - webapp/src/components/admin/account-editor.tsx

key-decisions:
  - "주문 서버는 summarizeLinkedCosts 출처가 아니라 resolveEffectiveOrderServer(첫 사용자 뷰의 지정 · 기본, 켜진 등록 서버 안) — 출처는 주문 서버 값을 모르면 다른 서버로 내려가 「주문」 이 엉뚱한 줄에 붙고 「주문 서버 값 모름 → 미리 선택 없음」 이 성립하지 않는다"
  - "저절로 멈춤 이유 relay_error · 서버 키가 모자란 이유(same_epoch 1개 · no_position/legacy 0개) · 시작 전이 아닌 사람 멈춤인데 시각을 읽을 수 없음 · 이유 없는 stopped 는 재량 5 문구 「동기화 상태를 읽지 못했어요 — 닫았다가 다시 열어 주세요」 를 다시 쓴다(새 문구 없음 · 이유 줄은 err 톤 · role 없음)"
  - "블록 서버 집합은 마스터 active 자리 전부(레지스트리 꺼짐으로 거르지 않음) — server 가 relay 에 넘기는 registered 와 같은 집합. 꺼진 서버는 relay 가 offline 으로 주면 「서버 연결 안 됨」 으로 보인다"
  - "패널 컨테이너에 outline-none — 프로그램 포커스 대상(tabIndex -1)일 뿐이라 컨테이너 전체에 포커스 링을 그리지 않는다. 옵션 · 단추에는 새 focus-visible:ring 을 달지 않았다"

patterns-established:
  - "accountBudgetSyncView 의 state 는 3상태 — 개요 budgetSync 없음 = undefined(확인 전) · 맵은 있는데 행 없음 = null(시작 전)"

requirements-completed: []

coverage:
  - id: D1
    description: "① 블록 — 상태 판정(대상 아님 · 확인 전 · 시작 전 두 갈래 · 켜짐 · 값이 달라요 · 사람 멈춤 · 저절로 멈춤 세 이유 + relay 오류)별 칩 · 머리 단추 · 상태 줄 문구 글자 그대로 · 조사 규칙"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-budget-sync.test.tsx#① 블록 — 대상 · 확인 전 / 시작 전 / 켜짐 · 값이 달라요 / 멈춤"
        status: pass
    human_judgment: false
  - id: D2
    description: "① 서버 값 줄 — 주문 서버 먼저 + 「주문」 · 다른 값 warn(켜짐 · 확인 전 무색) · 미설정 · 확인 전 · 서버 연결 안 됨 칩(값 같음 판정 제외)"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-budget-sync.test.tsx#① 블록 — 서버 값 줄 partial"
        status: pass
    human_judgment: false
  - id: D3
    description: "① 「멈춤」 — 확인 없이 요청 1건 · 보내는 동안 머리 단추 잠금 · aria-busy · 성공 onChanged · 실패 고정 문구 alert · 다시 누르면 지움"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-budget-sync.test.tsx#① 블록 — 「멈춤」"
        status: pass
    human_judgment: false
  - id: D4
    description: "② 패널 — 열기 · 주문 서버 미리 선택 · 방향키 건너뛰기 · 직접 입력 · 장중 줄 · 실행 중 잠금 · 전부 ok / 결과 0건 닫힘 · 일부 실패 칩 · 409 BUSY / NOT_READY · 그 밖 실패 · 취소"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-budget-sync.test.tsx#② 패널 — 열기 · 고르기 / 장중 줄 / 실행"
        status: pass
    human_judgment: false
  - id: D5
    description: "서버 message 원문 · 내부 이름(epoch · seq · 위치 설정) 미표시 — 줄 · 칩 title"
    verification:
      - kind: unit
        ref: "webapp/src/components/admin/__tests__/account-budget-sync.test.tsx#서버 문구 · 내부 이름을 보이지 않는다(재량 12)"
        status: pass
    human_judgment: false
  - id: D6
    description: "폰 360 · 390 · 데스크톱 패널 440 눈 확인 backstop 5건(E1 머리줄 overflow · E2 서버 값 줄 overflow · E3 가장 긴 단추 · E4 패널 옵션 · 실행 단추 · E5 결과 칩 4개 줄바꿈)"
    verification: []
    human_judgment: true
    rationale: "줄바꿈 · 잘림 · 겹침은 실제 폭에서 눈으로만 판정된다 — 블록이 시트에 들어가는 45-11 뒤 45-15 라이브 UAT 에서 확인"

duration: 35min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 10: 계좌 시트 서버 간 동기화 블록 · 기준점 맞추기 패널 Summary

**shared `budgetSyncViewOf` 판정대로 그리는 「서버 간 동기화」 블록(상태 칩 · 서버별 예수금 · 상태 줄 · 바로 멈춤)과, 서버 값 또는 직접 입력으로 기준점을 골라 켜는 블록 안 패널(장중 줄 · 409 두 code 거절 · 일부 실패 칩)을 새 컴포넌트 하나로 만들었다 — 시트 배치는 45-11**

## Performance

- **Duration:** 약 35분(시작 시각을 따로 기록하지 않아 어림값)
- **Completed:** 2026-12-03T14:27:34Z
- **Tasks:** 2
- **Files modified:** 4(새 2 · 수정 2)

## Accomplishments

- `accountBudgetSyncView(account, overview)` — 마스터 자리를 서버 키로 접고(등록 순 · 첫 사용자 값 · `offlineServers` → connected), 주문 서버는 `resolveEffectiveOrderServer`, 상태는 3상태(맵 없음 = 확인 전 · 행 없음 = 시작 전)로 `budgetSyncViewOf` 를 부른다. 45-11 이 시트 D-15 판정과 목록 행 칩에 그대로 쓴다.
- `AccountBudgetSync` ① 블록 — UI-SPEC 문구 정본 ① 글자 그대로(시작 전 두 갈래 · 값이 다름 적어요 / 많아요 · 여럿이면 「 · 」 · 사람 멈춤 KST 「M/D HH:MM」 · 저절로 멈춤 세 이유 · 조사 이/가 · 과/와 끝 숫자 한자어 읽기), 다른 값 warn 글자(켜짐 · 확인 전 무색), 「멈춤」 바로 요청 · 실패 고정 문구.
- `BaselinePanel` ② — radiogroup 「맞출 값」(주문 서버 → 다른 서버 → 직접 입력 · 값 모름 · 끊긴 서버 `aria-disabled` + 방향키 건너뛰기), 직접 입력(숫자 · 콤마 · 13자리 · 빈 칸 · 0 은 「맞추고 시작」 비활성), 평일 `08:00` ~ `20:00` KST 장중 줄, 실행 중 잠금 · 「KB120 · 보내는 중」 칩, 전부 ok 또는 결과 0건이면 닫고 다시 읽기, 일부 실패면 결과 칩 + 일부 실패 줄 + 다시 읽기, 409 `BUDGET_SYNC_BUSY` / `BUDGET_SYNC_NOT_READY`(보충 N2) / 그 밖 실패 고정 문구.
- `admin-api` `baselineAdminAccountBudgetSync` · `pauseAdminAccountBudgetSync`(`RELAY_TIMEOUT_MS`).

## Task Commits

1. **Task 1 RED: 블록 시험** — `526f0c37` (test)
2. **Task 1 GREEN: 블록 · API 메서드 · account-editor export** — `2addbc2e` (feat)
3. **Task 2 RED: 패널 시험** — `17c44863` (test)
4. **Task 2 GREEN: 패널** — `e8a16658` (feat)

## TDD 기록

- **Task 1 RED:** 컴포넌트 파일이 새 파일이라 import 실패(INVALID_RED)를 피하려고 빈 뼈대(export 만 · `null` 렌더 · 대상 아님 판정)를 시험과 함께 커밋했다. 새 시험 20건이 단언 실패(`toHaveTextContent` · `expected [] to deeply equal …`)로 실패, 「대상 아님」 2건은 뼈대에서도 블록이 없어 통과(회귀 보호용). 수집 · 문법 오류 없음.
- **Task 1 GREEN:** 22/22 · 세 파일(블록 · 편집기 · 시트) 127/127 · webapp typecheck 통과 → `SYNC-BLOCK-OK`.
- **Task 2 RED:** 새 시험 18건이 패널 부재로 실패(`expected null not to be null` · 패널 `null` 이라 `within(null)` TypeError — 대상 동작(패널) 자체가 없음이 원인 · 기존 22건 통과).
- **Task 2 GREEN:** 40/40 · `src/components/admin` 22파일 540/540 · webapp typecheck 통과 → `SYNC-PANEL-OK`.
- REFACTOR 없음. `gsd_run check tdd-red-evidence` 분류기는 돌리지 않았다 — RED 판정은 vitest 출력(대상 시험 이름 · 실패 원인 · 기존 시험 통과)을 보고 했다.

## Verification

- `SYNC-BLOCK-OK` · `SYNC-PANEL-OK`(위)
- 수락 기준 grep 전부 기준 이상: Task 1 — `export function AccountBudgetSync` 1 · `export function accountBudgetSyncView` 1 · `budget-sync/baseline` 2 · `budget-sync/pause` 2 · editor export 3 · 문구 3종 2 · 1 · 1 / Task 2 — 「원으로 맞추고 시작」 2 · 장중 문장 1 · 거절 문장 1 · 전체 실패 문장 1 · `role="radiogroup"` 1 · `ADMIN_BUDGET_SYNC_BUSY` 2 · `ADMIN_BUDGET_SYNC_NOT_READY` 2 · 보충 N2 문장 1
- 새 `focus-visible:ring` 0건

## Files Created/Modified

- `webapp/src/components/admin/account-budget-sync.tsx`(새) — `AccountBudgetSync` · `BaselinePanel` · `accountBudgetSyncView` · `ACCOUNT_BUDGET_SYNC_TEXT` · `josaIGa` · `josaGwaWa`
- `webapp/src/components/admin/__tests__/account-budget-sync.test.tsx`(새) — 40건
- `webapp/src/lib/admin-api.ts` — 기준점 · 멈춤 메서드 + 머리 주석 두 줄
- `webapp/src/components/admin/account-editor.tsx` — `export` 만 6곳(본문 불변)

## Decisions Made

frontmatter `key-decisions` 참고.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 주문 서버를 `summarizeLinkedCosts` 출처 대신 `resolveEffectiveOrderServer` 로**
- **Found during:** Task 1
- **Issue:** 플랜 action 은 「주문 서버는 `summarizeLinkedCosts` 의 출처 자리 서버 키」. 그 출처는 `"<DMA id> · <서버>"` 라벨이고, `summarizeAccountCosts` 는 유효 주문 서버 값을 모르면 값을 아는 첫 서버로 · 유효 서버가 없으면 첫 등록 서버로 내려간다 → 「주문」 이 엉뚱한 줄에 붙고, 플랜 Task 2 behavior 「주문 서버 값을 모름 → 미리 선택 없음」 이 성립하지 않는다. UI-SPEC 과 shared `BudgetSyncViewInput.orderServer` 문서는 `resolveEffectiveOrderServer` 한 벌을 말한다.
- **Fix:** 첫 사용자 뷰의 지정(`orderServer`) · 기본(`defaultOrderServer`)을 켜진 등록 서버 안에서 `resolveEffectiveOrderServer` 로 판정(계좌 편집기 「주문 서버」 칸과 같은 입력 꼴).
- **Verification:** 시험 「지정 주문 서버(KB117)가 먼저」 · 「주문 서버 값을 모름 → 미리 선택 없음」
- **Committed in:** `2addbc2e`

**2. [Rule 2 - 두 벌 방지] account-editor 에서 `CostChipView` · `formatBudgetInput` 도 export**
- **Found during:** Task 1 · 2
- **Issue:** 플랜은 `WARN_LINE` · `EDIT_ERROR_LINE` · `costChipOf` · `CostChip` 만 export 하라 했지만, 패널의 「보내는 중」 칩(회전 점 포함)과 직접 입력 정리(숫자 · 콤마 · 13자리)는 각각 `CostChipView` · `formatBudgetInput` 이 정본이다. 새 파일에 복사하면 두 벌이 된다.
- **Fix:** 두 함수에 `export` 만 붙였다(본문 불변). 결과 칩은 `costChipOf` 결과의 `title` 을 `null` 로 덮어 서버 원문(code 1 의 「서버 미지원 · <message>」)을 싣지 않는다.
- **Committed in:** `2addbc2e`(export) · `e8a16658`(사용)

**3. [재량 · 새 문구 없음] 읽을 수 없는 입력은 재량 5 문구 재사용**
- relay_error(플랜 A-10 대로) 외에, 서버 키가 모자란 이유(`same_epoch` 키 1개 · `no_position` / `legacy_server` 키 0개) · 이유 없는 `stopped` · 시각을 읽을 수 없는 `paused` 도 「동기화 상태를 읽지 못했어요 — 닫았다가 다시 열어 주세요」 를 쓴다. 지금 relay 는 `same_epoch` 에 늘 키 둘을 싣는다(`relay/src/admin/budget-sync.ts` 367행) — 방어용.

---

**Total deviations:** 2 auto-fixed(Rule 1 1건 · Rule 2 1건) + 재량 1건
**Impact on plan:** 범위 확대 없음. 1번은 45-11 이 `accountBudgetSyncView` 를 그대로 쓰면 시트 · 목록이 같은 주문 서버를 본다.

## Issues Encountered

- **45-08 열린 항목(전달받은 사실):** relay 가 계좌 동기화 항목 하나를 깨진 모양으로 보내면 server 가 그 항목을 버리고, 그 계좌는 맵에 행이 없어 shared `budgetSyncViewOf` 가 「시작 전」(꺼짐 + 「기준점 맞추기」)으로 판정한다. UI-SPEC 의 「상태 못 읽음 = 확인 전」 취지(모르는 상태에서 누르게 두지 않음)와는 어긋날 수 있다. 이 플랜은 shared 를 고치지 않고 판정 결과를 그대로 그렸다 — 고치려면 server 가 버린 항목의 계좌를 따로 알려 주거나(예: 맵에서 그 계좌만 빼지 말고 표시) shared 판정을 바꿔야 한다.
- 플랜 커밋 대장 파일(`gsd-plan-head-before-45-10`)은 만들지 않았다 — base `42442db9` 로 직접 측정(`git rev-list --count 42442db9..HEAD` = 4).
- 셸 하나에 여러 git 명령 · heredoc 을 엮은 호출은 worktree 격리 검사가 거절해 Edit 도구로 나눠 했다(결과 영향 없음).

## Known Stubs

없음. 블록은 아직 시트에 배치되지 않았다(45-11 몫 — 플랜 objective 대로).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 45-11: `AccountBudgetSync` 를 `account-sheet-costs` 구역 `AccountCostFields` 다음에 놓고 `onChanged` 를 기존 재조회(`onSaved`)에 잇는다. D-15(예수금 불일치 줄 감춤) · 목록 행 칩은 `accountBudgetSyncView(account, overview)` 의 `status` · `budgetSyncRowChipOf` 로.
- 45-15: backstop 5건(폰 360 · 390 · 데스크톱 패널 440 눈 확인).

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*

## Self-Check: PASSED
