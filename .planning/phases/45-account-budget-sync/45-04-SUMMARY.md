---
phase: 45-account-budget-sync
plan: 04
subsystem: relay
tags: [budget-sync, journal-writer, committed-event, committed-position, state-store, supabase, vitest]

requires:
  - phase: 45-01
    provides: "AdminUsersSnapshot.journalEpoch(null 보존) · AdminAccount.budgetSync · AdminConn.generation · BUDGET_SYNC_EPOCH_RE"
  - phase: 45-02
    provides: "표 dma_budget_sync_accounts · RPC dma_budget_sync_sum(로컬 마이그레이션)"
  - phase: 45-03
    provides: "budgetSyncKey · AdminBudgetSyncMode/StopReason/Account"
provides:
  - "기록기 committed 이벤트(JournalCommitted — 행 0개 배치에도) · position 이벤트 · fillAccountOf"
  - "committedPosition(): 한 저장에서 나온 (epoch, seq) 쌍 — beginEpoch 뒤 새 epoch 첫 커밋 전 null · previousEpoch() 이름표"
  - "BudgetSyncStore — 부팅 select(백오프 재적재) · budgetSyncKey 조회 · upsert 성공 뒤에만 메모리 교체 · notReadyForMs"
  - "BudgetSync 상태부 — onSnapshot(세대 가드 · 자기 epoch 버림) · onCommitted · onSourcePosition · resetGeneration · modeOf(unknown) · msSinceLastFill · lastBudget · states(caughtUp) · stopAccount · close"
  - "구 서버 규칙 ② (나) legacy_server(참여 밖 포함) · members 끼리 same_epoch(빈 값 · null 은 기다림) · 멈춤 덮개 · 상태 표 적재 뒤 재판정"
affects: [45-05, 45-06, 45-07, 45-16, 45-17]

actuals:
  tokens: 22600
  tasks: 2
  commits: 5
plan_head_before: ef387d9e5d6b922224ba3167af9bd13cf4226085
plan_head_after: 2d5fbe604c45b98aebe489e0c8b220fbff005404

tech-stack:
  added: []
  patterns:
    - "출처 (epoch, seq) 는 writer.committedPosition() 한 번의 결과뿐 — BudgetSyncDeps.writer 표면에 epoch · lastAppliedSeq 가 없어 타입이 짝짓기를 막는다"
    - "붙은 서버 판정(#live) = admin.currentSnapshot() !== null && admin.generation === 기억한 87 세대(같음만 — 세대는 재접속당 2 오를 수 있다)"
    - "멈춤은 표 쓰기 전에 메모리 덮개를 동기로 세우고 성공하면 걷는다 — 쓰기 중 같은 87 이 또 와도 upsert 1회 · 실패하면 멈춘 채"

key-files:
  created:
    - relay/src/admin/budget-sync-store.ts
    - relay/src/admin/budget-sync.ts
    - relay/tests/budget-sync.test.ts
  modified:
    - relay/src/journal/writer.ts
    - relay/tests/journal-writer.test.ts

key-decisions:
  - "멈춤 기록 자리는 비공개 #stop(broker, accountNo, row | null, reason) + 공개 stopAccount(broker, accountNo, reason) — 45-05 · 45-16 플랜의 스케치 `#stop(row ?? null, …)` 는 행이 없을 때 계좌를 알 수 없어 broker · accountNo 를 명시 인자로 받는다. 행 없는 계좌의 legacy 기록(구 서버 규칙 ② (가) · (다))은 stopAccount 로 부른다"
  - "#autoStopped 덮개는 멈춤 쓰기가 성공해야만 걷힌다 — 45-16 의 baseline(켬) · pause 쓰기가 성공하면 그 계좌 덮개를 직접 걷어야 modeOf 가 stopped 에 머물지 않는다"
  - "caughtUp 의 「붙어 있는」 은 대상 · 출처 모두에 건다(끊긴 참여 서버는 대상에서도 출처에서도 빠짐) — 플랜 「쌍 0개(참여 서버 한 대 · 나머지는 끊김)면 true」 의 해석. 출처 마지막 체결을 모르면 false 라 relay 재시작 뒤에는 그 출처에 새 체결이 커밋되기 전까지 false"
  - "same_epoch 는 T 의 87 epoch 를 다른 members 의 87(붙어 있을 때) 또는 그 서버 기록기 committedPosition().epoch 와만 견준다 — T 자기 기록기와는 견주지 않는다(늘 같아서 모든 계좌가 멈춘다)"
  - "lastBudget 반환형은 { krw: number; atMs: number } | undefined(45-05 PLAN 의 lastBudget = { krw, atMs } 에 맞춤)"
  - "상태 표 첫 적재가 87 보다 늦으면 적재 직후 붙은 서버마다 멈춤 판정만 한 번 다시 본다(#afterSnapshot 은 다시 부르지 않는다)"
  - "position 이벤트 판정 = 저장 전후 committedPosition() 비교(전 null 또는 epoch 다름 → 냄)"

patterns-established:
  - "87 대역 snap(server, accounts, { journalEpoch? }) — 기본 journalEpoch 은 서버마다 다른 형식 맞는 값 · 구 서버 시험만 null 명시(45-05 · 45-06 · 45-16 이 그대로 쓴다)"
  - "fakeStore(rows, ready) + markReady(rows) — 저장소 계약(성공 뒤에만 메모리 교체 · 실패 reject) · 적재 시점 제어"

requirements-completed: []

coverage:
  - id: D1
    description: "기록기 committed 이벤트 — 적용 성공 배치마다(투영 행 0개여도) epoch · lastSeq · 계좌별 체결 maxSeq · 리스너 예외 격리"
    verification:
      - kind: unit
        ref: "relay/tests/journal-writer.test.ts#P45-W1 · P45-W2 · P45-W3 · P45-W4"
        status: pass
    human_judgment: false
  - id: D2
    description: "확정 위치 한 쌍 committedPosition · position 이벤트 · previousEpoch(재시작 · 커밋 없는 epoch 건너뜀)"
    verification:
      - kind: unit
        ref: "relay/tests/journal-writer.test.ts#P45-W5 ~ P45-W12"
        status: pass
    human_judgment: false
  - id: D3
    description: "BudgetSyncStore 부팅 적재(백오프) · 계좌 키 조회 · upsert 계약"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSyncStore"
        status: pass
    human_judgment: false
  - id: D4
    description: "BudgetSync 상태부 — 87 세대 · 자기 epoch · 마지막 체결 · modeOf · states · caughtUp · 구 서버/같은 epoch 멈춤 · 빈 epoch 멈춤 0 · 덮개 · 적재 뒤 재판정"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — 상태부(45-04)"
        status: pass
    human_judgment: false

duration: 40min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 04: 동기화 입력과 상태 Summary

**기록기가 적재 배치마다 `committed`(행 0개여도)와 한 저장에서 나온 확정 위치 쌍 `committedPosition()` · `position` · `previousEpoch()` 를 내고, relay 는 `BudgetSyncStore`(상태 표) + `BudgetSync` 상태부로 계좌별 모드 · 87 위치 · 마지막 체결 · 따라잡음을 알며 구 서버 · 같은 epoch 를 멈춤으로 기록한다 — op 11 송신은 아직 없다(45-05).**

## Performance

- **Duration:** 약 40분
- **Started:** 2026-12-03T13:47:39Z
- **Completed:** 2026-12-03T14:27Z
- **Tasks:** 2/2
- **Files modified:** 5(새 3 · 수정 2)

## Accomplishments

- `writer.ts`: `JournalStreamSpec.fillAccountOf?`(주문 스트림 = E 레코드 계좌 · 전략 스트림 없음) · `committed` 이벤트(`JournalCommitted`) · `committedPosition()` · `previousEpoch()` · `position` 이벤트. `#lastAppliedSeq` · `#lastAppliedEpoch` 는 `#saveAppliedPair` 한 자리(커서 적재 · 커밋 성공)에서만 함께 바뀐다. 기존 `applied` · `epoch` · `lastAppliedSeq` · `health()` 그대로.
- `budget-sync-store.ts`: 부팅 select → 실패면 `journalRetryDelayMs` 백오프 재적재 · 주기 재적재 없음 · 모양 위반 행 버림(warn) · `upsert` 는 DB 성공 뒤에만 메모리 교체 · 실패 reject(계좌 마스킹 · `safePgError`).
- `budget-sync.ts`: 상수 4종 · `BudgetSyncDeps`(writer 표면 넷) · 대상 상태(세대 · journalEpoch · 계좌별 예수금 · 위치) · 출처 상태(마지막 체결 쌍 · 저널 원문 계좌) · `modeOf`(unknown) · `states()` · `caughtUp` · 구 서버 규칙 ② (나) · same_epoch · 멈춤 덮개 · `stopAccount` · 빈 훅 `#afterCommitted` · `#afterSourcePosition` · `#afterSnapshot`.

## Task Commits

1. **Task 1 RED** — `b04ce74d` (test)
2. **Task 1 GREEN: 기록기 committed · 확정 위치 한 쌍** — `42447dd7` (feat)
3. **Task 2 RED(시그니처 골격 포함)** — `6cf908f8` (test)
4. **Task 2 GREEN: 상태부 · 저장소** — `50c1a7eb` (feat)
5. **상태 표 첫 적재 뒤 재판정** — `2d5fbe60` (fix)

## TDD 기록

- **Task 1 RED:** 새 시험 12건 실패 — committed/position 단언 실패(빈 배열) 8건 · `committedPosition`/`previousEpoch is not a function` 4건(메서드 부재). 기존 23건 통과.
- **Task 1 GREEN:** 35/35. verify 열 파일 202/202.
- **Task 2 RED:** 테스트가 없는 모듈을 import 하면 적재 실패(0건 실행)라 이름 · 타입만 있는 골격(src 두 파일)을 RED 커밋에 함께 넣었다. 31건 단언 실패(TypeError 0) · 4건 통과 — 통과한 4건은 「멈춤 0 · upsert 0 · lastBudget undefined」 같은 무동작 지킴 시험이라 빈 골격이 우연히 만족한다(의도된 범위).
- **Task 2 GREEN:** 35/35 → 재판정 시험 2건 더해 37/37.
- RED 증거 분류기(`gsd-tools check tdd-red-evidence`)는 돌리지 않았다 — config 에 `tdd_mode` 가 없고(게이트 비강제), RED 는 vitest 출력(대상 시험 이름 · 실패 단언 · 기존 시험 통과)을 보고 판정했다. REFACTOR 없음.

## Files Created/Modified

- `relay/src/journal/writer.ts` — committed · position 이벤트 · committedPosition · previousEpoch · fillAccountOf
- `relay/src/admin/budget-sync-store.ts` — 상태 표 저장소
- `relay/src/admin/budget-sync.ts` — 동기화 상태부(45-05 · 45-06 · 45-16 이 같은 파일에 더한다)
- `relay/tests/journal-writer.test.ts` — P45-W1 ~ W12
- `relay/tests/budget-sync.test.ts` — BudgetSync 31건 · BudgetSyncStore 3건 · 상수 1건 등 37건

## Decisions Made

frontmatter `key-decisions` 참고. 뒤 플랜이 알아야 할 인계는 아래 「Next Phase Readiness」.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 상태 표 적재보다 먼저 온 87 의 멈춤 판정 누락**
- **Found during:** Task 2 완료 뒤 검토
- **Issue:** `#checkTargets` 는 저장소 `ready` 가 false 면 켜진 계좌를 몰라 아무것도 안 한다. 부팅 · 백오프 경로에서는 87 이 먼저 오는 것이 보통이라, 그 사이 붙은 구 서버(특히 members 밖 — op 11 대상이 아니라 뒤 절차도 안 잡는다)가 그 서버의 다음 87 전까지 멈춤으로 기록되지 않았다(구 서버 규칙 ② (나) 위반). 뒤 플랜(45-05 · 45-07 · 45-16) 어디도 `whenReady` 를 쓰지 않음을 확인했다.
- **Fix:** 생성자에서 `store.whenReady()` 뒤 붙어 있는 서버(같은 세대 87)마다 멈춤 판정(`#checkStops`)만 한 번 다시 본다 — 작업 훅 `#afterSnapshot` 은 다시 부르지 않는다. 시험 대역 `fakeStore` 에 `markReady` 를 더했다.
- **Files modified:** relay/src/admin/budget-sync.ts · relay/tests/budget-sync.test.ts
- **Verification:** 「적재 전 구 서버 87 → 멈춤 0 → 적재 직후 멈춤 1(참여 밖 KB121)」 · 「끊긴 서버는 재판정 밖」 2건
- **Committed in:** 2d5fbe60

**2. [계획 밖 이름] 공개 `stopAccount`**
- 플랜은 `#stop(row | null, reason)` 만 정했다. 행 없는 계좌는 계좌를 알 수 없고 `#` 비공개는 시험할 수 없어, `#stop(broker, accountNo, row | null, reason)` 와 공개 `stopAccount(broker, accountNo, reason)` 를 두었다(behavior 「행 없는 계좌에 #stop(legacy_server) → 새 행 upsert 1회」 는 `stopAccount` 로 시험).

---

**Total deviations:** 1 auto-fixed(Rule 1) + 계획 밖 이름 1건. **Impact:** 범위 확대 없음 — 플랜 truth(구 서버 규칙 ② (나))를 부팅 순서와 무관하게 지키게 했다.

## Issues Encountered

- **verify 한 줄 체인의 OK 표지가 찍히지 않는다:** T1 · T2 `<verify>` 는 끝이 `typecheck:tests` 인데, 기준선부터 있던 `relay/tests/admin-dispatcher.test.ts(179,33)` TS2345 1건으로 실패한다. 그래서 단계를 나눠 돌렸다 — shared build · vitest(T1 열 파일 202/202 · T2 37/37) · `typecheck` 오류 0 · `typecheck:tests` 는 그 1건뿐(이 플랜의 두 시험 파일 오류 0). 이 플랜 범위 밖이라 고치지 않았다.
- 플랜 커밋 대장 파일(git-dir)은 만들지 않았다 — 하네스가 복합 git 명령을 막아 base `ef387d9e` 로 직접 측정(`git log ef387d9e..HEAD` = 5).
- `admin-conn.ts` 는 87 캐시(`#snapshot`)를 `emit("snapshot")` 직전에 세운다 — 이벤트 시점에 `currentSnapshot()` 이 새 87 을 돌려주므로 `#live` 판정이 onSnapshot 안에서도 맞다(45-05 가 `#live` 를 재사용해도 같다).

## Verification

- WRITER-COMMITTED-OK 체인: shared build ✓ · vitest 10 파일 202/202 ✓ · relay `typecheck` ✓ · `typecheck:tests` 기존 1건 외 0
- SYNC-STATE-OK 체인: shared build ✓ · `tests/budget-sync.test.ts` 37/37 ✓ · `typecheck` ✓ · `typecheck:tests` 기존 1건 외 0
- 수락 grep: writer `emit("committed"` 1 · `fillAccountOf` 6 · `committedPosition()` 8 · `#lastAppliedEpoch` 6 · `emit("position"` 1 · `previousEpoch()` 2 · `#previousAppliedEpoch` 3 · `JournalCommitted` export 1 / 시험 previousEpoch 13 · committed 45 · committedPosition 16 / budget-sync 상수 3 · legacy_server 2 · same_epoch 1 · maskAccountNo 5 · `"unknown"` 3 · `committedPosition()` 4 · 「구 서버 규칙」 4 / 시험 legacy_server 4
- 플랜 verification: `AdjustAccountBudget` 0(budget-sync.ts) · `relay/src/index.ts` 변경 0

## Known Stubs

뒤 플랜이 채우도록 의도된 빈 자리(플랜 objective 「아직 op 11 을 보내지 않는다」):

- `relay/src/admin/budget-sync.ts` `#afterCommitted` · `#afterSourcePosition` · `#afterSnapshot` — 빈 훅(45-05)
- `relay/src/admin/budget-sync.ts` `#lastBudget` — 아무도 쓰지 않는 빈 맵, `lastBudget()` 은 늘 undefined(45-05 가 86 으로 채운다)
- `BudgetSyncDeps.sum` — 받기만 하고 부르지 않는다(45-05)
- 운영 결선(index.ts) 없음 — 45-07 T2

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **45-05:** `#afterCommitted` · `#afterSourcePosition` · `#afterSnapshot` 훅 · 대상 상태 `firstInGeneration` · 출처 `lastFill` · `journalAccountNo` · `#live`(같은 세대 87 판정) · `#stop(broker, accountNo, row | null, reason)` 를 그대로 쓴다. `lastBudget` 저장은 `#lastBudget.get(T)`(키 = `budgetSyncKey`)에 `{ krw, atMs }`. caughtUp 은 출처 `lastFill` 에 의존하므로 합산 결과로 체결 지식을 갱신하면 재시작 뒤 false 가 풀린다. 상태 표 적재 뒤에는 `#afterSnapshot` 을 다시 부르지 않으므로, 적재 전 87 로 만들지 못한 접속 직후 작업이 필요하면 45-05 가 `whenReady` 깨움을 따로 판단한다.
- **45-16:** 행 없는 계좌의 멈춤 기록은 `stopAccount`(또는 클래스 안에서 `#stop`). baseline · pause 의 표 쓰기가 성공하면 그 계좌의 `#autoStopped` 덮개를 걷어야 한다(덮개는 멈춤 쓰기 성공에서만 걷힌다).
- **45-07 T2:** `BudgetSyncStore.start()` · writer `on("committed")` · `on("position")` · admin "snapshot" → `onSnapshot` · `resetGeneration`(파이프라인 재생성 — 대상 상태 · 86 기억을 비운다).

## Self-Check: PASSED

- 파일 5개 존재: budget-sync-store.ts · budget-sync.ts · writer.ts · budget-sync.test.ts · journal-writer.test.ts
- 커밋 5개 이 브랜치 이력에 있음: b04ce74d · 42447dd7 · 6cf908f8 · 50c1a7eb · 2d5fbe60

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*
