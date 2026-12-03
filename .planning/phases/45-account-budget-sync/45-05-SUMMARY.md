---
phase: 45-account-budget-sync
plan: 05
subsystem: relay
tags: [budget-sync, op11, admin-code, journal-writer, single-flight, vitest]

requires:
  - phase: 45-01
    provides: "ADMIN_OP.AdjustAccountBudget · ADMIN_CODE 14 ~ 17 · BUDGET_SYNC_EPOCH_RE · AdminCommandResult.budgetSync · AdminConn.generation"
  - phase: 45-02
    provides: "RPC dma_budget_sync_sum(합산 — BudgetSyncDeps.sum 의 원천 · 결선은 45-07)"
  - phase: 45-03
    provides: "budgetSyncKey · AdminBudgetSyncStopReason"
  - phase: 45-04
    provides: "BudgetSync 상태부(#live · #stop · firstInGeneration · lastFill · journalAccountNo) · committedPosition() · health().seqRegressions"
provides:
  - "BudgetSync 전달부 — 깨움(committed · position · 새 세대 첫 87 · 상태 표 적재 직후 1회) · 작업 키 대상|계좌|출처 1건 비행 + 다시 표시"
  - "#runJob 전제 ① ~ ⑬(아직 모름은 쉼 · 형식 밖만 relay_error) · 출처 확정 위치 한 쌍으로 DB 합산 · code 17 즉시 1회 재합산"
  - "op 11 조립 한 자리 #sendAdjust(target, broker, accountNo, generation, fields) — 보내기 직전 세대 · 구 서버 재확인"
  - "#applyResult 86 code 분기(0 · 17 · 14 · 15 · 16 · 8 · 그 밖) · 86 위치 · 예수금 기억(같은 세대만)"
  - "counters(): { inFlight · lastSentAtMs · codeCounts · seqRegressionSources }"
affects: [45-06, 45-07, 45-16, 45-17]

actuals:
  tokens: 13000
  tasks: 1
  commits: 3
plan_head_before: 42442db9dda5bd9d480c85e14d1f60571047af66
plan_head_after: 229946e87dedbe010f85563f84a22fd0b1ad00cd

tech-stack:
  added: []
  patterns:
    - "작업 키(대상|계좌 키|출처)마다 비행 1건 — 비행 중 깨움은 dirty 하나로 접고 끝난 뒤 1번만 다시(타이머 없음 · FIFO 굶김 방지)"
    - "한 작업 안에서 committedPosition() 은 한 번만 — 그 쌍으로 합산 · 송신 · 17 재합산까지"
    - "보내기 전 · 86 적용 전 두 번 #live(세대 같음) 재확인 — 86 이 오기 전 세대가 바뀌면 결과를 버린다"
    - "예수금 「더 최근」 은 시계 ms 가 아니라 받은 차례(단조 증가 order)로 가른다"

key-files:
  created: []
  modified:
    - relay/src/admin/budget-sync.ts
    - relay/tests/budget-sync.test.ts

key-decisions:
  - "#sendAdjust 는 호출자가 잡은 세대(generation)를 받고 { skipped | legacy | sent } 를 돌려준다 — 45-06 · 45-16 도 #live(T).generation 을 넘겨 쓴다"
  - "#positionOrEpochSwitch(ctx, row, acct, pos, zero) — 플랜 스케치 (T, 계좌, S, pos, zero) 대신 작업 문맥 ctx 와 행 · 대상 계좌를 받는다(45-06 T1 이 이 시그니처에 epoch 변경 절차를 채운다)"
  - "lastBudget() 은 지금 붙은 같은 세대에서 받은 86 만 돌려준다(아니면 undefined) · 새 세대 87 에서 그 서버 86 기억을 버린다"
  - "합산 결과로 출처 체결 지식을 갱신한다 — 모르던 계좌는 「그 epoch 마지막 체결 ≤ 위치」 추정(inferred)으로 채워 재시작 뒤에도 caughtUp 이 풀린다. 이벤트로 안 정확한 체결은 덮지 않고 추정은 더 낮은 추정으로만 내린다"
  - "⑫ 는 체결 0 · 증감 0 일 때만 쉰다 — 체결이 있고 증감 0(매수만)이면 증감 0 op 11 로 위치를 민다"
  - "code 1 · 5 · 모르는 code → relay_error [대상] · 출처 epoch 형식 밖 → relay_error [출처] · 15 와 ⑥ 같은 epoch → same_epoch [출처, 대상] 등록 순"
  - "counters().inFlight 는 86 을 기다리는 op 11 수 · lastSentAtMs 는 number | null · codeCounts 키는 code 문자열"

patterns-established:
  - "전달 시험 판 base({ rows, kb117Pos, kb117Budget, journalEpoch }) + ready120 · commit120 · answerOk(대역 서버) · deferred(비행 붙잡기)"

requirements-completed: []

coverage:
  - id: D1
    description: "켜진 계좌의 출처 체결이 적재되면 참여 대상마다 op 11 1건 — 상한 = 출처 확정 위치 seq · 시작 = 대상 87 위치 · 86 code 0 으로 위치 · 예수금 기억"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 전달(45-05) > 기본"
        status: pass
    human_judgment: false
  - id: D2
    description: "(대상, 계좌, 출처) 1건 비행 · 다시 표시 1회 · 접속 직후 1회(같은 세대 뒤 87 은 작업 없음) · 출처 쌍 깨움 · 상태 표 적재 직후 1회"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#P45 전달 > 1건 비행 · 접속 직후 · 출처 쌍 깨움 · 상태 표 적재가 87 보다 늦으면"
        status: pass
    human_judgment: false
  - id: D3
    description: "86 code 분기 0 · 17 · 14 · 15 · 16 · 8 · 1 · 5 · 모르는 code · timeout"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#P45 전달 > code 17 · 14 · 15 · 16 · 8 · code %i · timeout"
        status: pass
    human_judgment: false
  - id: D4
    description: "아직 모름은 쉼(확정 위치 null · 빈 epoch · 옛 epoch 이벤트) · 위치 없음 = 0 금지 · 예수금 0 대상 제외 · 형식 밖 · 같은 epoch 멈춤 · 끊김 · 세대 · members 밖 · 자기 체결"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#P45 전달 > 검토 Blocker 1 · 2 · D-02 ④ · 노트 규칙 5 · D-09 · 노트 규칙 1 · 출처 판정 · members 밖"
        status: pass
    human_judgment: false
  - id: D5
    description: "counters() — 비행 수 · 마지막 송신 · code 별 횟수 · seqRegressionSources(기록기 실제 계수) · 로그 계좌 마스킹"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#P45 전달 > counters · 검토 Warning 7 · T-19-14"
        status: pass
    human_judgment: false

duration: 10min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 05: 예수금 동기화 전달 Summary

**켜진 계좌에서 한 서버의 체결이 적재되면 relay 가 출처 확정 위치 한 쌍으로 DB 합산을 해 다른 참여 서버마다 op 11 을 (대상, 계좌, 출처) 당 1건 비행으로 보내고, 86 code 로 다음 위치 · 즉시 재합산 · 멈춤을 가른다 — 출처가 아직 준비되지 않은 동안은 멈추지 않고 기다린다.**

## Performance

- **Duration:** 약 10분(구현 · 시험 — 읽기 시간 제외)
- **Started:** 2026-12-03T14:21:19Z
- **Completed:** 2026-12-03T14:31Z
- **Tasks:** 1/1
- **Files modified:** 2

## Accomplishments

- `budget-sync.ts` 깨움 네 갈래: `#afterCommitted`(체결 계좌 · 이벤트 쌍은 상한으로 안 씀) · `#afterSourcePosition`(출처 쌍이 생긴 순간) · `#afterSnapshot`(새 세대 첫 87 만) · 상태 표 적재 직후 1회.
- `#schedule` · `#drive` — 작업 키 `대상|계좌 키|출처` 비행 1건 · dirty 1회 재실행 · 예외는 작업 안에서 끝(reject 없음).
- `#runJob` 전제 ① ~ ⑬ 플랜 순서 그대로 · 합산 동안 모드가 바뀌면 보내지 않음 · `#sendAdjust` 한 자리에서만 op 11 조립.
- `#applyResult` — code 분기 · 86 이 오기 전 세대가 바뀌면 버림 · 0 · 17 의 위치 · 예수금을 같은 세대 대상 상태에 기억.
- `counters()` · `lastBudget()`(같은 세대만) · 합산 결과로 출처 체결 지식(따라잡음) 갱신.

## Task Commits

1. **Task 1 RED** — `f0a63729` (test) — 「P45 전달」 38건 · `counters()` 골격
2. **Task 1 GREEN** — `b57df835` (feat) — 전달부 전부
3. **지킴 시험 추가** — `229946e8` (test) — 송신 자리 세대 재확인 · 합산 뒤 모드 재확인 · 예수금 최근값(처음부터 통과 — RED 아님)

## TDD 기록

- **RED:** 75건 중 28건 실패 · 47건 통과. 실패 28건은 모두 단언 실패(`expected "vi.fn()" to be called 1 times, but got 0 times` 등 · TypeError 0). 새 시험 중 통과한 10건은 「op 11 0 · 멈춤 0 · upsert 0」 같은 무동작 지킴 시험이라 빈 훅이 우연히 만족한다(의도된 범위). 시험이 없는 메서드를 부르면 TypeError 가 나므로 RED 커밋에 `counters()` 골격(0 반환)과 `BudgetSyncCounters` 타입을 함께 넣었다(45-04 선례).
- **RED 증거 분류기(`gsd-tools check tdd-red-evidence`)는 돌리지 않았다** — config 에 `tdd_mode` 가 없어 게이트 비강제이고, RED 는 vitest 출력(대상 시험 이름 · 실패 단언 · 기존 37건 통과)을 보고 판정했다.
- **GREEN:** 75/75 → 지킴 시험 3건 더해 78/78. REFACTOR 없음.

## Files Created/Modified

- `relay/src/admin/budget-sync.ts` — 전달부(깨움 · 작업 · 송신 · code 분기 · 계수) · 대상 상태 `order` · `dropped` · 출처 `lastFill.inferred` · 86 기억 세대
- `relay/tests/budget-sync.test.ts` — describe 「BudgetSync — P45 전달(45-05)」 41건 · 대역 `FakeAdmin.command` 를 `AdminCommandOutcome` 으로 · sum 대역 타입 `BudgetSyncSum`

## Decisions Made

frontmatter `key-decisions` 참고.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - 빠진 핵심 동작] 상태 표 적재가 87 보다 늦을 때의 접속 직후 1회**
- **Found during:** Task 1 설계(45-04 SUMMARY 인계 「적재 전 87 로 만들지 못한 접속 직후 작업은 45-05 가 판단」)
- **Issue:** 부팅 · 백오프 경로에서는 87 이 상태 표 적재보다 먼저 오는 것이 보통이다. 그때 `#afterSnapshot` 은 켜진 계좌를 몰라 작업을 못 만들고, 같은 세대의 뒤 87 은 작업을 만들지 않으므로 그 계좌에 새 체결이 올 때까지 밀린 구간이 전달되지 않는다(D-02 ① 「접속 직후 1회」 누락).
- **Fix:** `#recheckAfterStoreReady` 가 멈춤 판정을 다 본 뒤 붙어 있는 대상마다 `#wakeTarget` 을 한 번 부른다(타이머 아님 · 한 번뿐).
- **Files modified:** relay/src/admin/budget-sync.ts
- **Verification:** 시험 「상태 표 적재가 87 보다 늦으면 적재 직후 붙은 대상마다 접속 직후 1회를 한다」
- **Committed in:** b57df835

### 플랜 문구 불일치(해석 기록)

- behavior 「wait 깨움」 줄의 「체결 없는 다른 켜진 계좌(위치 = 쌍 seq)도 sum 은 부르되」 는 action ⑩ 「상한 U ≤ 위치면 따라잡음 기록 · 끝」 과 맞지 않는다(위치 = U 면 합산 전에 끝난다). ⑩ 을 따랐고, 시험은 위치 110 < U 120 인 둘째 계좌로 「sum 은 부르고 증감 0 → op 11 0」 을 단언했다.

---

**Total deviations:** 1 auto-fixed(Rule 2) + 문구 해석 1건. **Impact:** 범위 확대 없음 — D-02 ① 을 부팅 순서와 무관하게 지키게 했다.

## Issues Encountered

- **verify 한 줄 체인의 `SYNC-DELIVERY-OK` 표지가 찍히지 않는다:** 체인 끝 `typecheck:tests` 가 기준선부터 있던 `relay/tests/admin-dispatcher.test.ts(179,33)` TS2345 1건으로 실패한다(이 플랜 범위 밖 · 45-04 와 같음). 단계를 나눠 돌렸다 — shared build ✓ · `tests/budget-sync.test.ts` 78/78 ✓ · `typecheck` 오류 0 ✓ · `typecheck:tests` 는 그 1건뿐(이 플랜 시험 파일 오류 0).
- 플랜 커밋 대장 파일(git-dir)은 만들지 않았다 — 하네스가 복합 git 명령을 막아 base `42442db9` 로 직접 측정(`git rev-list --count 42442db9..HEAD` = 3 · SUMMARY 커밋 전).

## Verification

- 수락 grep: `ADMIN_OP.AdjustAccountBudget` 1 · 주석 밖 `op: ADMIN_OP.AdjustAccountBudget` 1 · code 상수 4종 4 · `health().seqRegressions` 1 / 시험 「P45 전달」 2 · `seqRegressionSources` 5
- 통과 수: 45-04 끝 37 → 78(41 증가 · 기준 24 이상)
- 다른 소비처: `budget-sync.js` 를 import 하는 다른 src · 시험 없음(운영 결선은 45-07 T2)

## Known Stubs

뒤 플랜이 채우도록 의도된 자리:

- `relay/src/admin/budget-sync.ts` `#positionOrEpochSwitch` — 지금은 「그 epoch 위치 · 없으면 예수금 > 0 일 때 no_position 멈춤」 뿐. epoch 변경 절차(옛 epoch 꼬리 · 새 epoch 위치 설정 · 예수금 0 대상 포함)는 45-06 T1.
- `relay/src/admin/budget-sync.ts` `#runJob` ⑨ — 예수금 0 대상은 그냥 쉰다. 증감 0 전진은 45-06 T2.
- 운영 결선(index.ts · `deps.sum` 실 RPC)은 45-07 T2.

## Next Phase Readiness

- **45-06:** op 11 은 반드시 `#sendAdjust(target, broker, accountNo, generation, fields)` 로 — `generation` 은 `#live(T).generation` 을 넘긴다. 반환 `{ kind: "skipped" | "legacy" | "sent" }`. legacy 갈래는 이 플랜 작업 경로에서는 ③ 이 먼저 걸러 닿지 않으므로 45-06 · 45-16 이 자기 경로에서 시험한다. `#positionOrEpochSwitch(ctx, row, acct, pos, zero)` 시그니처에 epoch 변경을 채운다. 출처 `lastFill` 항목은 `inferred: true` 일 수 있다 — 실제 체결이 아니라 상한 추정이므로 뒤처짐(2,000 seq) 판정이 그것을 체결로 보면 안 된다.
- **45-07 T2:** `deps.sum` 실 RPC 결선 · writer `on("committed")` · `on("position")` · admin "snapshot" → `onSnapshot` · `resetGeneration`.
- **45-16:** `counters()` 를 `health()` 에 싣는다 — `inFlight` 는 86 을 기다리는 op 11 수, `lastSentAtMs` 는 `number | null`, `codeCounts` 키는 code 문자열. `lastBudget()` 은 같은 세대에서 받은 86 만 돌려준다.

## Self-Check: PASSED

- 파일 2개 존재: relay/src/admin/budget-sync.ts · relay/tests/budget-sync.test.ts
- 커밋 3개 이 브랜치 이력에 있음: f0a63729 · b57df835 · 229946e8

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*
