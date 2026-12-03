---
phase: 45-account-budget-sync
plan: 16
subsystem: relay
tags: [budget-sync, gate, baseline, pause, copy-on-add, healthz, op6, op11, fake-gateway, vitest]

requires:
  - phase: 45-04
    provides: "BudgetSync 상태부 · modeOf(unknown 포함) · #stop · stopAccount · #autoStopped 덮개 · BudgetSyncStore(upsert 성공 뒤에만 메모리)"
  - phase: 45-05
    provides: "#sendAdjust(op 11 송신 한 자리) · #budgetOf · #learnFills · #remember86 · counters()"
  - phase: 45-06
    provides: "#epochSwitchOf(target, key, acct, pos, prev) · #heldEpochs · prepareWrite · 2대 통합 하네스 꼴"
  - phase: 45-03
    provides: "shared ADMIN_BUDGET_SYNC_BUSY · ADMIN_BUDGET_SYNC_NOT_READY · budgetSyncKey · interpretAdminResult"
provides:
  - "gate(broker, accountNo, { registered, basis? }) → BudgetSyncGateResult — ① 붙은 참여 서버 저널 ② 조용함 ③ 합산 따라잡음 ④ 기준값 대조"
  - "budgetSyncGateCodeOf(reason) — recent_fill · lagging · basis_changed = BUDGET_SYNC_BUSY / booting · journal = BUDGET_SYNC_NOT_READY"
  - "baseline(broker, accountNo, { budgetKrw, registered, by }) → { results } — 구 서버면 { results: [] } · members = ok 서버"
  - "pause(broker, accountNo, by) — 오류 형 BudgetSyncBusyError(booting) · BudgetSyncNotOnError · BudgetSyncStoreError"
  - "copyOnAdd(serverKey, accountNo, sourceBudgetKrw) → not_on | skipped | copied | failed"
  - "health(): BudgetSyncHealth — 계수 + legacyServerKeys + storeReady(60초 미적재 error 1줄)"
  - "BudgetSyncBusyError · BudgetSyncNotOnError · BudgetSyncStoreError · BudgetSyncBusyReason · BudgetSyncBasis · BUDGET_SYNC_STORE_ALARM_MS"
  - "시험 describe 「P45 게이트 · 기준점 · 멈춤」 44건 · 「P45 복사 · 진단」 15건 · 「P45 2대 — 기준점 맞추기 · 멈춤 영속」 2건(실 TCP)"
affects: [45-07, 45-15, 45-17]

actuals:
  tokens: 21459
  tasks: 2
  commits: 4
plan_head_before: ab3153d94cc251129d6db849aecf43e40deb3058
plan_head_after: 260e5c3f1fff19f1c2a13e4b6d7a519865dead7e

tech-stack:
  added: []
  patterns:
    - "게이트 · 계좌 추가 복사가 같은 비공개 판정(#gateOn = #writeSet → #checkJournals(붙은 ∩ members) → #checkQuiet → #checkCaughtUp)을 쓴다 — 미적재 정책은 modeOf 한 함수"
    - "켬 · 사람 멈춤은 표 쓰기 성공 뒤에만 메모리 반영하고 그때 그 계좌 덮개 멈춤(#autoStopped)을 지운다 — 실패면 BudgetSyncStoreError"
    - "기준점 · 복사의 위치 설정은 #sendPositionSet → #sendAdjust 로만(86 code 로 계좌를 멈추지 않는다 · 결과 칩만 실패) — op 11 조립 자리는 여전히 하나"
    - "출처 확정 위치 쌍은 절차마다 서버당 한 번만 읽고 모든 대상에 같은 쌍을 찍는다(검토 Blocker 2)"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-16-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-16-t1.tap
    - .planning/phases/45-account-budget-sync/red-evidence/45-16-t2.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-16-t2.tap
  modified:
    - relay/src/admin/budget-sync.ts
    - relay/tests/budget-sync.test.ts
    - relay/tests/budget-sync-gateway.test.ts

key-decisions:
  - "게이트 ③ 에서 끊긴 참여 출처의 확정 위치 쌍이 null 이면 그 쌍은 보지 않는다(D-02 · D-09 「붙어 있는 서버가 모두 따라잡음」 · 기록기는 자기 epoch 를 받기 전 null 이라 relay 재시작 뒤 끊긴 서버 하나가 모든 쓰기를 막는 것을 피한다). 붙은 출처의 null 은 journal"
  - "게이트 ③ 합산 실패는 journal(NOT_READY — 체결 기록을 확인 못 함) · 형식 밖 출처 epoch 도 journal(멈춤은 전달 작업 몫)"
  - "위치 설정이 code 0 이면 「그 출처 그 epoch 의 마지막 체결 ≤ 쌍 seq」 를 추정(inferred)으로 남긴다 — 합산 0 과 같은 뜻이라 기준점 직후 caughtUp 이 true"
  - "baseline 은 budgetKrw 가 1 이상 안전 정수가 아니면 RangeError(경로 zod 와 같은 선 · op 0건)"
  - "결과 칩 — op 6 실패는 서버 message 를 싣고(기존 #applyCost 와 같음), 위치 설정(op 11) 실패는 code 만 싣는다(UI-SPEC 재량 12) · #sendAdjust skipped(세대 바뀜 · 87 에 계좌 없음)는 offline"
  - "copyOnAdd — 게이트 ③ 이 그 자리에서 멈춤을 기록하면 not_on(멈춘 계좌라 호출자가 지금처럼 op 6) · 표 쓰기는 updatedBy \"relay\" · 쓰기 직전 다시 읽은 행이 켜짐이 아니면 failed"
  - "health — laggingPairs 는 예수금 0 대상 · 추정 체결 · 대상 위치를 모르는 epoch 를 세지 않는다 · epochInvalidSources 는 빈 epoch(아직 모름)를 세지 않는다"
  - "pause 는 덮개 멈춤 계좌도 받는다(그 행 그대로 mode paused · 이유 보존) — 화면 파생 budgetSyncViewOf 는 stopped 일 때만 이유를 그리므로 표시는 갈리지 않는다"

patterns-established:
  - "게이트 · 기준점 시험 판 boardWith(make, { rows, ready, kb120, kb117, quiet }) — 87 을 먼저 보내 접속 직후 작업을 쉬게 한 뒤 확정 위치를 놓고 부팅 뒤 20초로 민다 · serve(h, 서버, { op6, op11, list }) · busyReason(p)"
  - "실 TCP 판의 시계는 now: () => Date.now() + clock.skew — 생성 뒤 skew 20초(시작 직후 booting 을 지난다) · 다시 기준점 전에 skew 를 더 민다(방금 체결 지남)"

requirements-completed: []

coverage:
  - id: D1
    description: "예수금 쓰기 게이트 — 참여 서버 저널 · 미적재 정책 · 조용함 · 합산 따라잡음 · epoch 변경 대기 lagging · 위치 없음 멈춤 · 기준값 대조 · 사유 → 두 code"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 게이트 · 기준점 · 멈춤(45-16)"
        status: pass
    human_judgment: false
  - id: D2
    description: "기준점 맞추기 — 확정 위치 쌍 · members = ok 서버 · 켬 표 쓰기 실패는 켜지지 않음(on 이면 relay_error 멈춤) · 구 서버 규칙 ② (가) · 끊긴 서버 복귀는 참여 밖"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 게이트 · 기준점 · 멈춤(45-16)"
        status: pass
      - kind: integration
        ref: "relay/tests/budget-sync-gateway.test.ts#P45 2대 — 기준점 맞추기 · 멈춤 영속"
        status: pass
    human_judgment: false
  - id: D3
    description: "사람 멈춤 — 표 쓰기 뒤에만 메모리 · 새 BudgetSync 로도 멈춘 채 · 오류 형 세 갈래"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#pause"
        status: pass
      - kind: integration
        ref: "relay/tests/budget-sync-gateway.test.ts#시작 전 → 기준점 … 새 BudgetSync 도 0건"
        status: pass
    human_judgment: false
  - id: D4
    description: "계좌 추가 복사 · 진단 계수(health)"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 복사 · 진단(45-16)"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-04
status: complete
---

# Phase 45 Plan 16: 예수금 동기화 사람 절차(게이트 · 기준점 · 멈춤 · 복사 · 진단) Summary

**켜진 계좌의 예수금 쓰기를 참여 서버만 보고 한 번에 허락 · 거절하는 게이트(사유 → BUSY / NOT_READY), 출처 확정 위치 쌍으로만 찍는 기준점 맞추기(members = ok 서버 · 켬 표 쓰기 실패는 켜지지 않음 · 옛 빌드면 「옛 버전」 멈춤), 재시작을 넘는 사람 멈춤, 계좌 추가 복사, `/healthz` 용 계수를 BudgetSync 한 상태기계에 더했다.**

## Performance

- **Duration:** 약 30분
- **Started:** 2026-12-03T15:05Z
- **Completed:** 2026-12-03T15:35Z
- **Tasks:** 2 (각 RED → GREEN)
- **Files modified:** 3(코드 · 시험) + RED 증거 4

## Accomplishments

- `gate` — `modeOf` 한 함수로 off · paused · stopped 통과 · unknown 은 `booting`. on 이면 ① 붙은 **참여** 서버만 저널(관찰자 live · 확정 위치 쌍 · 큐) ② relay 시작 · 마지막 체결 뒤 10초 ③ 붙은 참여 대상(예수금 > 0) × 다른 참여 출처 합산(위치 뒤 체결 ≥ 1 → `lagging` · epoch 변경 대기 → `lagging` · 위치 없음 → 멈춤 기록 뒤 `{ gated: false }`) ④ `basis` 면 op 5 새 87 예수금 대조. 결과 `{ gated: true, targets, offline }`(끊긴 서버는 거절이 아니라 offline — D-09).
- `budgetSyncGateCodeOf` — 거절 사유 → shared 상수 값. 45-17 경로가 이 함수로 409 code 를 정한다.
- `baseline` — 미적재 `booting` → 구 서버 규칙 ② (가)(op 0건 · 구 서버마다 `legacy_server` 이유 · `{ results: [] }`) → 붙은 서버 전부의 ① ② → 서버마다 op 6 → op 6 ok 서버끼리 서로의 확정 위치 쌍으로 위치 설정(`#sendAdjust` 로만) → ok 서버만 `members` 로 표에 `mode: on`. 표 쓰기 실패면 켜지지 않고 `BudgetSyncStoreError`(이미 on 이던 계좌는 `relay_error` 멈춤).
- `pause` — 표 쓰기 뒤에만 메모리 · 덮개 멈춤도 지움 · 세 오류 형(`BudgetSyncBusyError(booting)` · `BudgetSyncNotOnError` · `BudgetSyncStoreError`).
- `copyOnAdd` — not_on · skipped(미적재 위치 있음 · 게이트 닫힘 · 새 서버 쌍 모름) · 새 서버 옛 빌드면 `legacy_server` 멈춤 뒤 not_on · copied(쓰기 직전 밀기 → op 6 → 양방향 위치 설정 → members 에 더함) · failed(members 불변).
- `health()` — 계좌 · 사용자 식별자 없는 계수 12키 · 60초 넘게 미적재면 error 1줄(재무장).
- 2대 실 TCP — 기준점 → 두 서버 값 · 서로의 epoch 위치 → 체결 따라옴 → 멈춤 0건 → 같은 상태 표로 새 BudgetSync 도 0건 → 다시 기준점이 위치를 덮어쓰고 다시 따라옴 / KB117 끊긴 채 기준점 → offline · members [KB120] → 새 빌드로 복귀해도 멈춤 0 · op 11 0 · caughtUp → 다시 기준점 → 둘 다 참여.

## Task Commits

1. **Task 1 RED** — `c2d022b1` `test(45-16): 예수금 쓰기 게이트 · 기준점 맞추기 · 멈춤 시험(RED)`
2. **Task 1 GREEN** — `502819ec` `feat(45-16): 예수금 쓰기 게이트 · 기준점 맞추기 · 멈춤 — 참여 서버 · 확정 위치 쌍`
3. **Task 2 RED** — `8da99e04` `test(45-16): 계좌 추가 복사 · 진단 계수 시험(RED) · 2대 기준점 · 멈춤 영속 · 끊긴 서버 복귀`
4. **Task 2 GREEN** — `260e5c3f` `feat(45-16): 계좌 추가 복사 · 진단 계수 · 2대 기준점 · 멈춤 영속 · 끊긴 서버 복귀`

REFACTOR 커밋 없음(바꿀 것이 없었다).

## TDD 기록

- **RED T1** — `red-evidence/45-16-t1.{json,tap}` · `RED_EVIDENCE_OK`. 대상 「모두 통과 → { gated: true, targets: [KB120, KB117], offline: [] }」. **실패 형태: 단언 실패가 아니라 `TypeError: h.sync.gate is not a function`** — RED 커밋은 시험만 더했고 새 공개 메서드 · 오류 형이 아직 없었다. 새 T1 시험 44건이 모두 같은 이유로 실패했고 기존 97건은 통과했다. 의미 판단: 계획한 API 부재로 인한 실패(로드 · 문법 · 대역 결함 아님).
- **RED T2** — `red-evidence/45-16-t2.{json,tap}` · `RED_EVIDENCE_OK`. 대상 「health — 키 전부」. 역시 `TypeError: h.sync.health is not a function`(새 단위 시험 15건 같은 이유). **2대 실 TCP 시험 2건은 T2 RED 커밋에서 이미 통과했다** — T1 이 만든 `baseline` · `pause` 를 실 연결로 확인하는 시험이라서다.
- RED 증거 파일은 GREEN 뒤 RED 커밋의 파일을 경로 지정으로 되살려(`git checkout <RED 커밋> -- <경로>`) 다시 돌려 만들었고, 곧바로 HEAD 로 되돌렸다(작업 트리 깨끗 확인). 리포터 앞에 relay 로거의 진단 한 줄이 찍혀 TAP 본문과 분리해 `consoleOutputBeforeReport` 에 따로 남겼다.
- **GREEN** — `budget-sync.test.ts` 97 → 156 통과(+59) · `budget-sync-gateway.test.ts` 9 → 11 통과. 두 파일 167 통과 · 실패 0.

## Files Created/Modified

- `relay/src/admin/budget-sync.ts` — 오류 · 결과 형(`BudgetSyncBusyError` · `BudgetSyncNotOnError` · `BudgetSyncStoreError` · `budgetSyncGateCodeOf` · `BudgetSyncGateResult` · `BudgetSyncBasis` · `BudgetSyncHealth` · `BUDGET_SYNC_STORE_ALARM_MS`) · 공개 `gate` · `baseline` · `pause` · `copyOnAdd` · `health` · 비공개 `#writeSet` · `#checkJournals` · `#checkQuiet` · `#gateOn` · `#checkCaughtUp` · `#checkBasis` · `#sendBudget` · `#sendPositionSet` · `#laggingPairsOf` · `#storeAlarmed`.
- `relay/tests/budget-sync.test.ts` — describe 「P45 게이트 · 기준점 · 멈춤」 · 「P45 복사 · 진단」 · 공용 판 `boardWith` · `serve` · `attach121` · `commitFill120` · harness 가 `deps` 도 돌려준다(같은 저장소로 새 BudgetSync).
- `relay/tests/budget-sync-gateway.test.ts` — describe 「P45 2대 — 기준점 맞추기 · 멈춤 영속」(자체 rig · 시계 skew).
- `.planning/phases/45-account-budget-sync/red-evidence/45-16-t{1,2}.{json,tap}` — RED 증거.

## Decisions Made

key-decisions 그대로. 플랜이 요구한 기록 두 가지:

- **사전 확인의 부수 효과(검토 참고):** 게이트 ③ 이 대상에서 쌍 epoch 위치가 없고 epoch 변경 대기도 아님(`#epochSwitchOf` 가 `none` · 예수금 > 0)을 만나면 45-05 와 같은 `no_position` 멈춤을 기록하고 `{ gated: false }` 를 돌려준다 — 쓰기 없는 사전 확인(45-07 `checkBudgetGate` · 45-09 지우기 · 정산 취소)에서도 같다. 위치가 없으면 전달이 이미 불가능해 멈춤이 맞는 상태라 의도이고, 코드 주석에도 적었다.
- **켬 표 쓰기 실패가 해가 없는 까닭(검토 pass-2 Warning 2):** 시작 모드가 off · paused · stopped 면 이미 나간 op 6 · 위치 설정은 값을 같게 하고 위치만 찍을 뿐 모드가 그대로라 전달이 0 이다. 다시 누르면 위치를 덮어쓴다(시험 「시작 전 계좌 · 켬 표 쓰기 실패 … 다시 누르면 켜짐」). 이미 on 이던 계좌는 옛 members 로 전달을 이으면 이번에 op 6 이 실패한 옛 참여 서버의 밀린 증감이 고른 값 위에 한 번 더 들어갈 수 있어 `relay_error`(옛 members) 로 멈춘다(덮개 · 표 쓰기 1회 시도). 남는 위험은 플랜 truth 그대로 — 멈춤 기록마저 표에 못 쓴 채 사람이 다시 누르기 전에 relay 가 다시 뜨면 표의 옛 켜짐 · 옛 members 로 돌아간다.

금지 두 가지는 지켰다:
- 게이트에 거절된 쓰기를 줄 세우거나 자동으로 다시 보내지 않는다 — `gate` · `copyOnAdd` 는 거절 · 건너뜀을 돌려줄 뿐 대기열 · 재시도가 없다(시험: 「on · 마지막 체결 3초 전 → skipped · op 0건」 · 「baseline — 마지막 체결 3초 전 → … 아무 op 0건」).
- 참여 밖 서버의 저널로 쓰기를 막지 않고 위치를 받지 못한 서버를 members 에 넣지 않는다 — 시험 「KB121(등록 · 참여 밖) 관찰자 replaying → 통과」 · 「A-8 — KB117 위치 설정 code 1 → members [KB120]」 · 「KB117 끊긴 채 baseline → members [KB120]」(단위 · 실 TCP).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 기준점 직후 따라잡음이 「모름」 으로 남던 것**
- **Found during:** Task 1 GREEN
- **Issue:** 위치 설정만 하고 출처 체결 지식을 남기지 않아 기준점 직후 `states().caughtUp` 이 false(모름)였다 — 화면에 막 맞춘 계좌가 「따라잡는 중」 으로 보인다.
- **Fix:** `#sendPositionSet` 이 code 0 뒤 `#learnFills(source, key, epoch, seq, null)`(추정 상한 · 체결 아님 — 45-05 의 합산 0 과 같은 뜻)을 남긴다.
- **Files modified:** relay/src/admin/budget-sync.ts
- **Verification:** 시험 「baseline 통과 … caughtUp true」 · 실 TCP 끊긴 서버 복귀 시험
- **Committed in:** 502819ec

**2. [Rule 2 - 판단 보강] 게이트 ③ 의 끊긴 출처 · 합산 실패 처리**
- **Found during:** Task 1
- **Issue:** 플랜이 정하지 않은 갈래 — 끊긴 참여 출처의 확정 위치 쌍 null, 게이트 합산 RPC 실패.
- **Fix:** 끊긴 출처 null 은 그 쌍을 건너뛰고(D-02 · D-09) 붙은 출처 null · 합산 실패 · 형식 밖 epoch 는 `journal` 로 거절. 남는 위험: 끊긴 출처가 돌아오면 그 서버의 아직 전하지 않은 증감이 이번 쓰기 위에 더해질 수 있다(그 서버는 돌아온 뒤 평소 전달 · 화면 대조 몫).
- **Files modified:** relay/src/admin/budget-sync.ts
- **Verification:** 시험 「D-02 · D-09 — 끊긴 참여 출처 … 통과」 · 「합산 실패 → journal」
- **Committed in:** 502819ec

---

**Total deviations:** 2 (1 버그 · 1 판단 보강)
**Impact on plan:** 둘 다 플랜 truth 안의 빈칸 채움. 범위 확대 없음.

## Issues Encountered

- 플랜 verify 의 마지막 `typecheck:tests` 는 master 에 이미 있는 `relay/tests/admin-dispatcher.test.ts(179,33)` TS2345 한 건으로 실패해 `SYNC-GATE-BASELINE-OK` · `SYNC-PROCEDURES-OK` 표지가 찍히지 않는다. 앞 단계(shared 빌드 · 두 시험 파일 · `typecheck`)는 모두 통과했고, `typecheck:tests` 의 오류는 그 한 건뿐이다(이 플랜 전후 같음 · 이 플랜 파일 아님).
- 시험 하나(새 BudgetSync 로 epoch 변경 대기 확인)가 처음에 87 을 받는 순간 접속 직후 작업이 epoch 변경을 먼저 보내 버려 상태가 바뀌었다 — 87 을 받는 동안 확정 위치를 null 로 두고 그 뒤 쌍을 놓도록 시험 순서를 고쳤다(구현 변경 없음).

## User Setup Required

None - 외부 설정 없음.

## Next Phase Readiness

- 45-07(dispatcher — `setAccountBudgetByAccount` · `checkBudgetGate` · `#reloadCosts` 의 `copyOnAdd` · 87 0 복구 `modeOf`)과 45-17(경로 409 · 503 옮김 · `/healthz` `budgetSync`)이 쓸 이름이 모두 있다. `gate` 의 `basis` 형은 `{ serverKey, budgetKrw }`(45-17 zod `basis` 와 같은 모양).
- 45-07 의 `Pick<BudgetSync, "gate" | "prepareWrite" | "copyOnAdd" | "modeOf">` 대역이 그대로 맞는다.

## Self-Check: PASSED

- FOUND: relay/src/admin/budget-sync.ts · relay/tests/budget-sync.test.ts · relay/tests/budget-sync-gateway.test.ts · red-evidence/45-16-t1.json · 45-16-t1.tap · 45-16-t2.json · 45-16-t2.tap
- FOUND commits: c2d022b1 · 502819ec · 8da99e04 · 260e5c3f(모두 HEAD 의 조상)
- 인수 기준: T1 grep 10개 · T2 grep 7개 모두 기준 충족(`async gate|baseline|pause` 3 · `op: ADMIN_OP.AdjustAccountBudget` 비주석 1 · `results: []` 4 · `BudgetSyncStoreError` 9 등) · 두 시험 파일 167 통과 · `typecheck` 0 · `typecheck:tests` 는 기존 1건뿐

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-04*
