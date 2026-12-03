---
phase: 45-account-budget-sync
plan: 06
subsystem: relay
tags: [budget-sync, op11, journal-epoch, advance, prepare-write, fake-gateway, vitest]

requires:
  - phase: 45-04
    provides: "BudgetSync 상태부 · writer committedPosition() · previousEpoch()(부팅 커서에서 이어지는 이전 확정 epoch 이름표) · #stop · stopAccount"
  - phase: 45-05
    provides: "#runJob ① ~ ⑬ · #sendAdjust(target, broker, accountNo, generation, fields) · #applyResult · #positionOrEpochSwitch 자리 · 깨움 네 갈래"
  - phase: 45-01
    provides: "AdminConn.generation · 가짜 게이트웨이 op 11 판정 · FakeAdminState.journalEpoch/budgetSyncPos"
provides:
  - "출처 epoch 변경 절차 — 확정 위치 쌍이 새 epoch 로 생긴 뒤에만 옛 꼬리 (p, INT64 최댓값] → 새 epoch 위치 설정 seq 0 → 평소(예수금 0 대상은 위치 설정만)"
  - "#epochSwitchOf(target, key, acct, pos, prev) 한 판정 함수(45-16 게이트 ③ 도 쓴다) · #heldEpochs(가진 적 있는 epoch — 잃은 위치는 되살리지 않고 멈춤)"
  - "뒤처짐 「증감 0 + 전진」 — 2,000 seq 초과 · (대상, 계좌, 출처)당 60초에 1번 · 확정 위치 null 이면 재지 않음"
  - "예수금 0 대상 전진(⑨ — 전진 표시일 때만 · 합산 없음) · async prepareWrite(broker, accountNo)"
  - "작업 표시 Job { dirty · advance · waiters } — #schedule 가 Promise 를 돌려준다(이 요청을 반영한 실행이 끝나면 풀림)"
  - "relay/tests/helpers/fake-gateway.ts setBudgetSyncPos(state, accountNo, epoch, seq)"
  - "2대 통합 describe 「P45 2대 — 체결 증감 전달」 7건(실 AdminConn ↔ 가짜 게이트웨이 2대)"
affects: [45-07, 45-15, 45-16, 45-17]

actuals:
  tokens: 16600
  tasks: 3
  commits: 7  # 코드 6 + 첫 SUMMARY 커밋 1 — 이 갱신 커밋 전 측정
plan_head_before: 98d7e56cf240230aadf5af7e628058f41b5a0f89
plan_head_after: ddd1f32d97846b1beb0058ca04bf3e0594998171

tech-stack:
  added: []
  patterns:
    - "이전 epoch 의 원천은 relay 메모리가 아니라 기록기 previousEpoch() — #runJob ④ 에서 확정 위치 쌍과 같은 동기 구간에서 한 번 읽는다"
    - "epoch 변경은 단계마다 code 0 만 다음으로 — 꼬리 쉼이면 위치 설정을 보내지 않는다(꼬리를 건너뛰지 않게)"
    - "「가진 적 있음」 은 87 위치 · 86 위치 칸(#sendAdjust 한 자리)에서 더하고 세대가 바뀌어도 지우지 않는다"
    - "기다릴 수 있는 작업 — 실행 시작 때 쌓인 표시(전진 · 기다림)를 가져가고 끝나면 그 기다림만 푼다(실행 중 들어온 요청은 다음 실행 몫)"

key-files:
  created: []
  modified:
    - relay/src/admin/budget-sync.ts
    - relay/tests/budget-sync.test.ts
    - relay/tests/budget-sync-gateway.test.ts
    - relay/tests/helpers/fake-gateway.ts

key-decisions:
  - "#positionOrEpochSwitch(ctx, row, acct, pos, zero, prev, generation) 를 async 로 — prev = 기록기 previousEpoch() · generation = 그 작업이 잡은 대상 세대(#sendAdjust 에 넘김)"
  - "#epochSwitchOf 는 (target, key, acct, pos, prev) 를 받아 { kind: switch; prev; p } | { kind: none } — prev 가 null · pos.epoch 와 같음 · 형식 밖이면 none"
  - "#heldEpochs 는 86 이 위치 칸을 줄 때(code 0 · 17) 모두 더한다 — 17 도 「그 epoch 위치를 가짐」 의 사실이라서(플랜 문구는 code 0)"
  - "위치 설정의 code 1 은 #applyResult(…, { restOnBadOp: true }) 로 쉼(멈춤 아님 · 위치 기억 안 함) — 꼬리 op 11 의 code 1 은 45-05 그대로 relay_error"
  - "꼬리 합산에 체결이 있는데 lastFillSeq 가 null 이거나 ≤ p 면 쉰다 — INT64 최댓값을 「여기까지」 로 보내지 않는다"
  - "뒤처짐 판정은 그 committed 의 체결 여부와 무관하게 켜진 계좌 전부를 본다(체결 계좌는 같은 작업에 전진 표시를 얹어 한 번만 건다) · 60초 간격은 예약 시점에 기록"
  - "prepareWrite 는 #budgetOf(87 · 같은 세대 86 중 나중)로 예수금 0 대상을 고른다 — 원시 87 값이 아니다"

patterns-established:
  - "epoch 변경 시험 판 setup() + firstE2Commit(h, seq, fills) + sumBy(h, {계좌|epoch: 결과}) + adj(op 11 칸 뽑기)"
  - "2대 통합 판 rig({ kb117Positions, kb117Budget }) — hold[서버] 로 재접속 뒤 op 5 무응답 · op11(서버) · budget117() · pos117(epoch)"

requirements-completed: []

coverage:
  - id: D1
    description: "출처 epoch 변경 — 확정 위치 null 동안 0건 · 첫 새 epoch 커밋 뒤 옛 꼬리 → 위치 설정 seq 0 → 새 epoch 평소 순서 · wait 깨움 · relay 재시작 뒤 기록기 이름표 · 꼬리 체결 0"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 epoch 변경(45-06)"
        status: pass
    human_judgment: false
  - id: D2
    description: "진짜 「시작 위치 없음」(두 위치 없음 · 이름표 없음 · 잃은 위치) → 예수금 > 0 no_position 멈춤 / 예수금 0 쉼 · 위치 설정 code 1 쉼 · 14 · 15 멈춤"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#P45 epoch 변경 > 둘 다 위치 없음 · previousEpoch() null · 잃은 위치 · 위치 설정 86 code 1/14/15"
        status: pass
    human_judgment: false
  - id: D3
    description: "뒤처짐 전진(2,000 seq · 60초) · 확정 위치 null 0건 · 예수금 0 대상 전진(sum 0) · prepareWrite 대상 고르기 · 평소 깨움 위치 설정이 쉰 뒤 prepareWrite 가 위치 설정 → 전진"
    verification:
      - kind: unit
        ref: "relay/tests/budget-sync.test.ts#BudgetSync — P45 전진 · 예수금 0(45-06)"
        status: pass
    human_judgment: false
  - id: D4
    description: "실 TCP 2대 — 체결 따라옴 · 재전송 이중 반영 없음 · 재접속 새 87 전 0건 · code 17 재합산 · 구 서버 · 위치 없음 · 출처 epoch 변경 · 로그에 비밀 · 계좌번호 원문 0"
    verification:
      - kind: integration
        ref: "relay/tests/budget-sync-gateway.test.ts#P45 2대 — 체결 증감 전달(실 AdminConn ↔ 가짜 게이트웨이 2대)"
        status: pass
      - kind: other
        ref: "pnpm --filter @gh-radar/relay exec vitest run --maxWorkers=2 (67 files · 2167 passed · 1 skipped)"
        status: pass
    human_judgment: false

duration: 14min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 06: 예수금 동기화 경계 절차 Summary

**출처 서버가 저널을 새 epoch 로 다시 열면 relay 는 기록기 확정 위치 쌍이 새 epoch 로 생긴 뒤에만 옛 꼬리 → 새 epoch 위치 설정 0 → 평소 순서로 잇고(relay 를 다시 띄운 직후에도 기록기 이름표로 이어지고), 체결 없이 2,000 seq 넘게 뒤처지거나 예수금이 비어 있는 서버는 「증감 0 + 전진」 과 쓰기 직전 밀기(`prepareWrite`)로 위치만 안전하게 민다. 같은 동작을 실 TCP 2대 통합 시험으로 확인했다.**

## Performance

- **Duration:** 약 14분(구현 · 시험 — 읽기 시간 제외)
- **Started:** 2026-12-03T14:41:08Z
- **Completed:** 2026-12-03T14:55:08Z
- **Tasks:** 3/3
- **Files modified:** 4

## Accomplishments

- `#runJob` ④ 가 `committedPosition()` 과 `previousEpoch()` 를 같은 동기 구간에서 한 번씩 읽어 ⑧ `#positionOrEpochSwitch` 로 넘긴다. 확정 위치 쌍이 null 인 동안은 꼬리 · 위치 설정 · 평소 op 11 · 전진 모두 0건이다.
- `#epochSwitchOf` 한 판정 · `#epochSwitch` 절차 — 꼬리 합산 `(p, INT64_MAX_SEQ]` → (체결 있으면) 꼬리 op 11(여기까지 = 마지막 체결 seq) → 위치 설정 `{ 새 epoch, seq 0, set }` → 0 을 돌려주어 `#runJob` 이 같은 `pos` 로 잇는다. 예수금 0 대상은 꼬리 없이 위치 설정만 보낸다.
- `#heldEpochs` — 87 에서 본 위치와 86 이 준 위치 칸을 「가진 적 있음」 으로 남긴다. 새 epoch 위치를 가졌다가 잃은 대상은 seq 0 으로 되살리지 않고 멈춘다(예수금 > 0).
- 뒤처짐 전진 `#lagDue` · ⑨ 예수금 0 전진 · ⑫ 전진 표시면 합산 0 이어도 위치를 민다 · `prepareWrite` 는 작업 기다림(`waiters`)으로 끝까지 기다린다.
- 2대 통합 7건 — 실 `AdminConn` 2개 ↔ 가짜 게이트웨이 2대로 체결 따라옴 · 재접속 · code 17 · 구 서버 · 위치 없음 · epoch 변경을 단언한다. `setBudgetSyncPos` 도움 함수를 더했다.

## Task Commits

1. **Task 1 RED** — `161a9ed0` (test) — 「P45 epoch 변경」 12건
2. **Task 1 GREEN** — `1aa3dbfb` (feat) — 출처 epoch 변경 위치 설정
3. **Task 2 RED** — `6c3f2d10` (test) — 「P45 전진 · 예수금 0」 6건 + `prepareWrite` 빈 골격
4. **Task 2 GREEN** — `112c0da2` (feat) — 뒤처짐 전진 · 예수금 0 전진 · 쓰기 직전 밀기
5. **Task 3** — `ba2881bb` (test) — 2대 통합 7건 · `setBudgetSyncPos`
6. **마무리 검토 수정** — `ddd1f32d` (fix) — 꼬리 합산 계좌번호 대체값을 평소 합산과 맞춤 + 시험 1건
7. **첫 SUMMARY** — `e90e7691` (docs) · 갱신은 이 다음 docs 커밋

## TDD 기록

- **T1 RED:** 12건 중 8건 실패(모두 `AssertionError` — `expected [] to deeply equal …` · `called 1 times, but got 0` · TypeError 0). 통과한 4건은 「멈춤 · 0건」 을 지키는 시험이다(둘 다 위치 없음 · 이름표 없음 · 잃은 위치 · 예수금 0 무동작). 45-05 가 이미 「위치 없으면 멈춤 / 0 이면 쉼」 이라 RED 전부터 만족하는 것이 의도다. **GREEN:** 90/90.
- **T2 RED:** 6건 중 4건 단언 실패. `prepareWrite` 를 부르는 시험이 TypeError 가 아니라 단언으로 실패하게 RED 커밋에 빈 골격을 넣었다(45-04 · 45-05 선례). 통과한 2건(뒤처짐 ≤ 2,000 · 확정 위치 null)은 무동작 지킴이다. **GREEN:** 96/96.
- **T3:** 시험 전용이라 처음부터 통과했다(RED 아님 · 기록만). 실패했다면 T1 · T2 결함이라 별도 `fix` 커밋으로 고쳤을 것이다.
- RED 증거 분류기(`gsd-tools check tdd-red-evidence`)는 돌리지 않았다 — config 에 `tdd_mode` 가 없어 게이트가 강제되지 않는다. RED 는 vitest 출력(대상 시험 이름 · 실패 단언)으로 판정했다.

## Files Created/Modified

- `relay/src/admin/budget-sync.ts` — `#heldEpochs` · `#heldOf` · `#epochSwitchOf` · `#epochSwitch` · async `#positionOrEpochSwitch` · `#lagDue` · `#lastAdvanceAt` · `Job` 표시(`advance` · `waiters`) · `#runJob(ctx, advance)` ⑨ · ⑫ · `prepareWrite` · `#applyResult` 옵션 `restOnBadOp` · `#sendAdjust` 의 「가진 적 있음」 기록 · `isOkResult`
- `relay/tests/budget-sync.test.ts` — describe 「P45 epoch 변경」 12건 · 「P45 전진 · 예수금 0」 6건
- `relay/tests/budget-sync-gateway.test.ts` — describe 「P45 2대 — 체결 증감 전달」 7건(트레이서 describe 그대로)
- `relay/tests/helpers/fake-gateway.ts` — `setBudgetSyncPos` export 1개(기존 import 무변경)

## Decisions Made

frontmatter `key-decisions` 참고.

## 플랜 요약 때 사용자에게 보고할 것(플랜 objective 지정)

- **재량 기본값:** 뒤처짐 2,000 seq · 60초에 1번(잠정 — 바꾸면 gh-trade 에 알림). 출처 epoch 가 바뀐 뒤 새 epoch 첫 커밋 전에는 그 출처의 전달 · 전진 · 위치 설정을 모두 쉬고, 옛 epoch 꼬리는 첫 커밋 때 한 번에 보낸다. 이전 epoch 는 기록기 이름표 `previousEpoch()` 로 찾는다. 대상이 새 epoch 위치를 가졌다가 잃었으면 되살리지 않고 멈춘다.
- **남는 위험(검토 pass-2 Warning 1):** 출처가 새 epoch 로 첫 커밋을 마친 **뒤에** relay 가 다시 떴고, 그때까지 어떤 대상이 끊겨 있어 epoch 변경 절차를 받지 못했다면 — 커서가 이미 새 epoch 라 기록기에 이전 epoch 이름표가 없다 — 그 대상이 돌아왔을 때 그 계좌는 「시작 위치 없음」 으로 멈춘다. 돈이 틀리지 않는 쪽이고, 계좌 메뉴의 기준점 맞추기로 푼다.
- **남는 위험(이 플랜이 더한 것):** 86 이 준 위치 칸도 「가진 적 있음」 으로 남기므로, 대상 서버가 새 epoch 위치 설정 86 을 보낸 뒤 약 1초 묶음 저장 전에 죽으면 다시 떴을 때 그 위치가 없다. 그러면 그 계좌는 epoch 변경을 다시 하지 않고 「시작 위치 없음」 으로 멈춘다(예수금 > 0 대상). 플랜 설계대로다 — 이미 받은 증감이 두 번 들어가는 쪽보다 멈춤이 안전하다.
- **gh-trade 알림(45-15 노트 닫을 때 한 줄):** 게이트를 통과한 예수금 쓰기 직전(`prepareWrite`)에 예수금 0 서버로 「증감 0 + 전진」(필요하면 그 앞에 epoch 변경 위치 설정)을 보낸다. 알린 양(2,000 seq · 60초) 밖의 새 계기다. 횟수는 어드민 예수금 쓰기 1회당 (예수금 0 서버 수 × 출처 수) 이하다.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - 빠진 핵심 동작] 꼬리 합산의 「여기까지」 가드**
- **Found during:** Task 1
- **Issue:** 꼬리 합산은 상한이 `INT64_MAX_SEQ` 다. 체결이 있는데 RPC 가 `lastFillSeq` 를 주지 않으면(null) 상한 값을 그대로 「여기까지」 로 보낼 길이 생긴다. 그러면 그 대상의 옛 epoch 위치가 INT64 최댓값으로 찍힌다.
- **Fix:** `fills > 0` 인데 `lastFillSeq` 가 null 이거나 p 이하면 warn 로그를 남기고 쉰다(위치 설정도 보내지 않는다).
- **Files modified:** relay/src/admin/budget-sync.ts
- **Committed in:** 1aa3dbfb

**2. [Rule 1 - 버그] 꼬리 합산의 계좌번호 대체값이 평소 합산과 달랐다**
- **Found during:** 마무리 검토(Task 3 뒤)
- **Issue:** 저널 원문 계좌번호를 모를 때(relay 재시작 뒤 · 그 계좌 체결을 본 적 없음) 평소 합산(⑩)은 대상 87 원문을 쓰는데, 꼬리 합산은 상태 표 행 원문을 썼다. 두 모양이 다르면(예: 하이픈) 꼬리 합산이 체결 0 으로 읽힌다. 그러면 위치 설정이 그대로 나가 옛 epoch 꼬리를 영영 잃는다.
- **Fix:** `#epochSwitch` 가 대상 계좌 `acct` 를 받아 `acct.accountNo` 로 대체한다.
- **Files modified:** relay/src/admin/budget-sync.ts · relay/tests/budget-sync.test.ts(시험 「꼬리 합산의 계좌번호」)
- **Verification:** 두 시험 파일 106/106 · typecheck 0
- **Committed in:** ddd1f32d

### 플랜 문구 해석 · 모양 차이(기록)

- `#heldEpochs` 를 86 code 0 만이 아니라 위치 칸이 실린 모든 86(0 · 17)에서 더한다. 17 의 위치 칸도 「그 서버가 그 epoch 위치를 가짐」 이라는 사실이다.
- `#epochSwitchOf` 는 플랜 `(T, 계좌, pos, prev)` 에 대상 계좌 `acct` 를 더 받고, 반환 `switch` 에 `prev` 를 싣는다. 45-16 게이트 ③ 은 `#live(T).accounts.get(key)` 를 넘겨 쓴다. 이름표가 형식 밖이면 `none` 이다.
- `setBudgetSyncPos` 는 플랜 `(accountNo, epoch, seq)` 앞에 `state: FakeAdminState` 를 받는다. 가짜 게이트웨이 객체는 상태를 들고 있지 않고(handler 클로저) 시험이 상태를 직접 들고 있어서다.
- 뒤처짐 판정은 「체결이 없던 계좌도」 를 「체결 계좌 포함 켜진 계좌 전부」 로 읽었다. 체결 계좌는 같은 작업에 전진 표시를 얹어 한 번만 건다(예수금 0 대상이 바쁜 계좌에서 영영 밀리지 않게). 60초 간격은 예약 시점에 기록한다.
- 플랜은 태스크당 `feat` 커밋 하나를 적었다. TDD 태스크라 45-05 처럼 `test`(RED) → `feat`(GREEN) 두 커밋으로 나눴다.

---

**Total deviations:** 2 auto-fixed(Rule 2 · Rule 1) + 해석 · 모양 차이 5건. **Impact:** 범위 확대 없음. 둘 다 옛 epoch 꼬리를 틀리게 찍거나 잃는 길을 막는다.

## Issues Encountered

- **verify 체인의 표지(`SYNC-EPOCH-OK` · `SYNC-ADVANCE-OK` · `SYNC-2GW-OK`)가 찍히지 않는다:** 체인 끝 `typecheck:tests` 가 기준선부터 있던 `relay/tests/admin-dispatcher.test.ts(179,33)` TS2345 1건으로 실패한다(이 플랜 범위 밖 · 45-04 · 45-05 와 같음). 단계를 나눠 돌렸다 — shared build ✓ · `tests/budget-sync.test.ts` 97/97(수정 뒤) ✓ · `tests/budget-sync-gateway.test.ts` 9/9 ✓ · relay 시험 전체 67파일 2,167 통과 · 1 건너뜀 ✓(Task 3 커밋 시점 · 수정 커밋은 src 한 함수 + 단위 시험 1건이라 두 시험 파일만 다시 돌림) · `typecheck` 오류 0 ✓ · `typecheck:tests` 는 그 1건뿐(이 플랜 파일 오류 0).
- 인박스: `docs/inbox/from-gh-trade/` 에서 front matter 가 `status: open` 인 노트는 처리 중인 `261203-budget-sync-op11.md` 하나뿐이다(다른 파일의 검색 결과는 본문 예시).
- macOS 에 `timeout` 명령이 없어 처음 두 번 실행이 출력 없이 끝났다(exit 127). 상한 없이 다시 돌렸다.
- 플랜 커밋 대장 파일(git-dir)은 만들지 않았다 — 하네스가 복합 git 명령을 막아 base `98d7e56c` 로 직접 측정했다(`git rev-list --count 98d7e56c..HEAD` = 5 · SUMMARY 커밋 전).

## Verification

- T1 수락: 「P45 epoch 변경」 2 · `INT64_MAX_SEQ` 2 · `previousEpoch()` 4 · `#epochSwitchOf` 3 · `#heldEpochs` 8 · 「relay 재시작 뒤 이전 epoch」 1
- T2 수락: 「P45 전진 · 예수금 0」 2 · `async prepareWrite(` 1 · `BUDGET_SYNC_LAG_SEQ` 3 · `BUDGET_SYNC_ADVANCE_MIN_MS` 4
- T3 수락: 「P45 2대 — 체결 증감 전달」 2 · `setBudgetSyncPos`(fake-gateway) 1 · relay 시험 전체 실패 0
- 다른 소비처: `budget-sync.js` 를 import 하는 src 는 아직 없다(운영 결선은 45-07 T2). `fake-gateway.ts` 는 export 추가뿐이라 relay 시험 전체로 확인했다.

## Known Stubs

없음 — 45-05 가 남긴 두 자리(`#positionOrEpochSwitch` epoch 변경 · ⑨ 증감 0 전진)를 이 플랜이 채웠다. 운영 결선(`deps.sum` 실 RPC · writer 이벤트 · `prepareWrite` 호출 자리)은 45-07 몫이다.

## Next Phase Readiness

- **45-07:** 게이트를 통과한 예수금 쓰기(op 6) 직전에 `await budgetSync.prepareWrite(broker, accountNo)` 를 부른다. reject 하지 않고, 출처 확정 위치가 null 인 출처는 0건으로 끝난다(게이트 ① 이 이미 거절했을 자리). **풀렸다고 위치가 다 밀렸다는 보장은 없다** — 전진 op 11 이 timeout · offline · code 17(⑨ 는 재시도하지 않는다)이면 그 작업은 쉬고 끝난다. 「밀었음」 을 확인해야 하면 45-16 게이트가 위치를 다시 봐야 한다. 운영 결선: writer `on("committed")` → `onCommitted` · `on("position")` → `onSourcePosition` · admin "snapshot" → `onSnapshot`.
- **45-16:** 게이트 ③ 「epoch 변경 대기」 는 `#epochSwitchOf(target, key, acct, pos, prev)` 를 그대로 쓴다(`prev` = 그 출처 writer `previousEpoch()` · `pos` = `committedPosition()` 을 같은 동기 구간에서). 기준점 · 계좌 추가 복사의 위치 설정도 `#sendAdjust` 로만 보내면 「가진 적 있음」 이 저절로 기록된다. 기준점 맞추기로 위치를 다시 세우면 잃은 위치 멈춤이 풀린다.
- **45-15:** gh-trade 노트를 닫을 때 「쓰기 직전 밀기」 한 줄을 알린다(위 보고 항목).

## Self-Check: PASSED

- 파일 4개 존재: relay/src/admin/budget-sync.ts · relay/tests/budget-sync.test.ts · relay/tests/budget-sync-gateway.test.ts · relay/tests/helpers/fake-gateway.ts
- 커밋 7개 이 브랜치 이력에 있음: 161a9ed0 · 1aa3dbfb · 6c3f2d10 · 112c0da2 · ba2881bb · e90e7691 · ddd1f32d

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*
