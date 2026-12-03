---
phase: 45-account-budget-sync
plan: 01
subsystem: relay
tags: [flatbuffers, admin-wire, op11, budget-sync, fake-gateway, tracer]

requires:
  - phase: gh-trade 53
    provides: "StockDMA.fbs b80f3117 — 44 op 11 다섯 칸 · 86 위치 칸 · 87 journal_epoch · AdminAccount.budget_sync · AdminCode 14 ~ 17"
provides:
  - "relay 생성물 재동기화(마커 b80f3117 · AdminBudgetSyncPos 생성 타입)"
  - "relay 와이어 op 11 AdjustAccountBudget 조립(보내기 전 RangeError 가드) · 86 budgetSync · 87 journalEpoch(null 보존) · 계좌 budgetSync"
  - "AdminConn: NO_SNAPSHOT_OPS(8 · 9 · 10 · 11) · get generation() · op 11 code 0 86 로그 debug"
  - "가짜 게이트웨이 op 11 판정 ③ ~ ⑬ · FakeAdminState.journalEpoch / budgetSyncPos · frames 86/87 새 입력"
  - "트레이서 relay/tests/budget-sync-gateway.test.ts(뒤 플랜이 2대 시나리오를 더한다)"
affects: [45-04, 45-05, 45-06, 45-07, 45-16, 45-17]

actuals:
  tokens: 23840
  tasks: 3
  commits: 4
plan_head_before: 49aeccb54de8d80bb8ab1bb5e807db37596b4ea8
plan_head_after: 92a7a85d5ccec986b366ca35a0b529928ebefd61

tech-stack:
  added: []
  patterns:
    - "86 위치 있음 = budget_sync_epoch 칸 존재로만(정수 0 과 「없음」 은 바이트로 구별 불가)"
    - "87 journalEpoch 세 갈래 null / \"\" / 값 — `?? \"\"` 로 뭉개지 않는다"
    - "87 없는 op 집합 NO_SNAPSHOT_OPS 로 87 대기 · 보정 op 5 판정을 한 곳에서"

key-files:
  created:
    - relay/src/generated/stock-dma/admin-budget-sync-pos.ts
    - relay/tests/budget-sync-gateway.test.ts
    - .planning/phases/45-account-budget-sync/.tdd/45-01-T3-red-C2.json
    - .planning/phases/45-account-budget-sync/.tdd/45-01-T3-red-G.json
    - .planning/phases/45-account-budget-sync/.tdd/45-01-T3-red-L.json
    - .planning/phases/45-account-budget-sync/.tdd/45-01-T3-red.report.tap
    - .planning/phases/45-account-budget-sync/.tdd/45-01-T3-red.pino.txt
  modified:
    - relay/src/generated/StockDMA.fbs
    - relay/src/generated/stock-dma.ts
    - relay/src/generated/stock-dma/admin-account.ts
    - relay/src/generated/stock-dma/admin-command-req.ts
    - relay/src/generated/stock-dma/admin-command-resp.ts
    - relay/src/generated/stock-dma/admin-users-snapshot.ts
    - relay/src/admin/types.ts
    - relay/src/dma/envelope.ts
    - relay/src/admin/admin-conn.ts
    - relay/tests/helpers/frames.ts
    - relay/tests/helpers/fake-gateway.ts
    - relay/src/dma/__tests__/envelope.test.ts
    - relay/tests/admin-conn.test.ts
    - relay/tests/fake-gateway.test.ts

key-decisions:
  - "op 11 조립은 계좌를 account_no 만 남겨 싣는다 — 호출자가 87 행을 통째로 넘겨도 와이어에는 번호만(op 6 과 같은 서버 읽기 규칙)"
  - "87 계좌 행 budgetSync 는 파서가 늘 키를 둔다(빈 배열) — Phase 36 budgetKrw 「늘 키」 선례. 기존 정확 일치 단언 6건에 새 키를 더했다"
  - "AdminConn.generation 은 전송 세대 그대로 — DmaClient 는 끊김 · 연결에서 각각 올려 재접속당 +2(플랜 behavior 의 「+1」 은 「오른다」 로 단언)"
  - "87 budget_sync 위치 벡터 상한 MAX_ADMIN_BUDGET_SYNC_POS = 64(takeCount 규율)"

requirements-completed: []

coverage:
  - id: D1
    description: "relay 생성물이 gh-trade b80f3117 과 같고 vtable 12칸이 인계 노트 확정값과 일치"
    verification:
      - kind: other
        ref: "Task 1 verify SLOTS 반복문(bash) · git diff --name-status d9ddbcfa^ d9ddbcfa · pnpm --filter @gh-radar/relay run typecheck"
        status: pass
    human_judgment: false
  - id: D2
    description: "op 11 이 실 AdminConn ↔ 가짜 게이트웨이에서 위치 설정 · 반영 · 이미 반영 · 위치 불일치 · 구 서버 다섯 갈래로 돈다"
    verification:
      - kind: integration
        ref: "relay/tests/budget-sync-gateway.test.ts#T1 · #T2"
        status: pass
    human_judgment: false
  - id: D3
    description: "op 11 코덱 경계(범위 · 칸 존재 · null 보존 · 다른 op 미적재)"
    verification:
      - kind: unit
        ref: "relay/src/dma/__tests__/envelope.test.ts#P45 admin op 11 AdjustAccountBudget · 86/87 새 칸"
        status: pass
    human_judgment: false
  - id: D4
    description: "AdminConn op 11 87 대기 · 보정 op 5 없음 · generation 게터 · 로그 수준"
    verification:
      - kind: integration
        ref: "relay/tests/admin-conn.test.ts#P45-C1 · P45-C2 · P45-G · P45-L"
        status: pass
    human_judgment: false

duration: 15min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 01: op 11 와이어(생성물 재동기화 · 코덱 · AdminConn · 트레이서) Summary

**gh-trade 53 확정 계약(44 op 11 · 86/87 말미 · AdminCode 14 ~ 17)을 relay 와이어에 들였고, op 11 한 길을 실 AdminConn ↔ 가짜 게이트웨이(실 TCP)로 위치 설정 → 87 위치 회복 → 반영 → 이미 반영 → 위치 불일치 → 구 서버까지 끝까지 돌렸다.**

## Performance

- **Duration:** 약 15분(2026-12-03T13:22:37Z ~ 13:37Z)
- **Tasks:** 3/3
- **Files modified:** 20(생성물 7 · 손 코드 · 시험 9 · RED 증거 4)

## Accomplishments

- 생성물 재동기화 — SYNC MARKER `dcf612e0` → `b80f3117`, 새 생성 타입 `AdminBudgetSyncPos`, 삭제 0, vtable 12칸 노트와 일치.
- `types.ts` · `envelope.ts`: op 11 다섯 칸 조립(op 11 에만) · 보내기 전 RangeError 네 갈래 · 86 `budgetSync`(epoch 칸 있을 때만) · 87 `journalEpoch` null 보존 · 계좌 `budgetSync` 배열.
- 가짜 게이트웨이: 노트 판정 ③ ~ ⑬ · 문구 원문 · 구 서버(code 1) · 1원 하한 · 한도 0 계좌 위치만 전진 · op 11 은 rev · 87 없음.
- `AdminConn`: `NO_SNAPSHOT_OPS` 로 op 11 을 87 대기 · 보정 op 5 에서 제외 · `get generation()` · op 11 code 0 86 로그 debug.

## T1 인계(Task 1 커밋 d9ddbcfa 본문 옮김)

- **SYNC MARKER:** `dcf612e0` → `b80f3117`(실행 전 `dcf612e0` 가 `b80f3117` 의 조상 · `relay/src/generated` 작업 변경 없음 확인)
- **RELAY 절대 경로:** `/Users/alex/repos/gh-radar/.claude/worktrees/agent-ab7381884049f9149/relay`(`--check` 먼저 · 뒤 반영 · gh-trade 저장소 무변경)
- **SLOTS 12칸:** 44 `budgetDeltaKrw` 32 · `budgetSyncEpoch` 34 · `budgetSyncSeq` 36 · `budgetSyncPrevSeq` 38 · `budgetSyncSet` 40 / 86 `budgetSyncEpoch` 14 · `budgetSyncSeq` 16 · `budgetKrw` 18 / `AdminBudgetSyncPos` `epoch` 4 · `seq` 6 / `AdminAccount.budgetSync` 24 / `AdminUsersSnapshot.journalEpoch` 8 — 전부 OK(SLOT-MISS 0)
- **생성 이름(실제):** `AdminCommandReq.addBudgetDeltaKrw` · `addBudgetSyncEpoch` · `addBudgetSyncSeq` · `addBudgetSyncPrevSeq` · `addBudgetSyncSet` / accessor 같은 이름 소문자 시작 · `AdminCommandResp.budgetSyncEpoch(): string|null` · `budgetSyncSeq()` · `budgetKrw()` · `AdminUsersSnapshot.journalEpoch(): string|null` · `AdminAccount.budgetSync(i)` · `budgetSyncLength()` · `createBudgetSyncVector` · `AdminBudgetSyncPos.epoch()` · `seq()` · `createAdminBudgetSyncPos`
- **생성물 커밋:** `d9ddbcfa`. Task 2 가 실제로 쓴 이름은 인계와 같다(차이 없음).

## Task Commits

1. **Task 1: 생성물 재동기화** — `d9ddbcfa` (chore)
2. **Task 2: op 11 와이어 트레이서** — `0350d52c` (feat)
3. **Task 3: AdminConn op 11 · 코덱 경계** — RED `4ef60c15` (test) → GREEN `92a7a85d` (feat)

## TDD Gate Compliance(Task 3)

- RED `4ef60c15` → GREEN `92a7a85d` 순서. RED 증거 `.tdd/45-01-T3-red-{C2,G,L}.json` — 세 건 모두 `gsd-tools check tdd-red-evidence` = `RED_EVIDENCE_OK`(target_test_failed).
- semanticAssessment: C2 는 `5,11,5`(prevRev null 에서 보정 op 5) · G 는 게터 없음(undefined) · L 은 op 11 code 0 로그가 `info` — 셋 다 계획한 단언에서 의도한 이유로 실패.
- RED 단계에 이미 통과한 시험: envelope P45 코덱 9건 · 트레이서 2건 · P45-C1 — Task 2 가 플랜 설계대로 먼저 구현했기 때문(조사 완료 · 시험 오류 아님).
- 보고서 정리: vitest tap-flat 은 `--outputFile` 을 쓰지 않아 stdout 으로 냈고, `LOG_LEVEL=silent` 에도 남는 pino 초기화 줄 3개를 `.tdd/45-01-T3-red.pino.txt` 로 분리했다(`*.log` 는 gitignore 라 `.txt` 로 커밋 · 증거 JSON 의 command 문구 속 `.pino.log` 는 이 파일)(TAP 본문 무편집). 다중행 diff 가 TAP 문법을 깨서 RED 세 단언을 한 줄 문자열 비교(`join(",")`)로 바꿨다 — 단언 의미는 같다.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] 기존 정확 일치 단언 6건에 새 키 추가**
- **Found during:** Task 2(relay 시험 전체)
- **Issue:** 87 파서가 `budgetSync: []` · `journalEpoch: null` 을, 가짜 게이트웨이 요청 읽기가 op 11 다섯 칸 기본값을 늘 싣자 `toEqual` 단언 6건이 깨짐
- **Fix:** 단언에 새 키를 더함(파서는 플랜대로 키를 늘 둔다 — Phase 36 `budgetKrw` 선례). `relay/tests/fake-gateway.test.ts` 는 플랜 `files_modified` 밖
- **Files modified:** relay/tests/fake-gateway.test.ts · relay/src/dma/__tests__/envelope.test.ts · relay/tests/admin-conn.test.ts
- **Commit:** 0350d52c

**2. [Rule 1 - Bug] P45-G 「재접속 뒤 1 오른다」 가정 수정**
- **Found during:** Task 3 GREEN
- **Issue:** DmaClient 는 Down(②) · 연결(①)에서 각각 세대를 올려 재접속당 +2 — 플랜 behavior 의 「1 오른다」 가 실제 세대 규칙과 다름
- **Fix:** 게터는 플랜대로 전송 세대 그대로 두고, 시험을 「오른다 + 그 세대 87 이벤트 generation 과 같다」 로 단언
- **Files modified:** relay/tests/admin-conn.test.ts
- **Commit:** 92a7a85d

**3. [Rule 3 - Blocking] 가짜 게이트웨이 `fullAccount` 반환 타입에 `budgetSync` 제외 추가** — `FakeAdminAccountInput.budgetSync?` 추가로 `Required<Omit<…>>` 가 깨지지 않게(0350d52c).

### 실행 방식 메모

- Task 1 `<automated>` 는 하네스의 worktree git 검사 때문에 한 줄 체인 대신 같은 단계를 나눠 돌렸다(마커 grep · SLOTS 반복문 `bash -c` · `git diff --name-status d9ddbcfa^ d9ddbcfa` · typecheck) — 결과 동일(SLOT-MISS 0 · 삭제 0 · 생성 밖 경로 0).
- zsh 는 `set -- $t` 를 단어 분리하지 않아 SLOTS 반복문은 `bash -c` 로 돌렸다.

**Total deviations:** 3 auto-fixed(Rule 3 둘 · Rule 1 하나). **Impact:** 계약 · 동작 변화 없음 — 시험 기대값 · 시험 도우미 타입만.

## Issues Encountered

- **T2 · T3 `<verify>` 한 줄 체인은 0 아닌 코드로 끝난다** — `TRACER-WIRE-OK` · `CODEC-CONN-OK` 는 찍히지 않았다. 원인은 체인 끝의 `typecheck:tests` 가 아래 기존 TS2345 1건으로 실패하기 때문이고, 그 앞 단계(트레이서 · relay 전체 · 여덟 파일 vitest · `typecheck`)는 모두 통과했다. 트레이서 게이트(end-of-phase · automated 만)는 이 한 단계를 뺀 전부로 통과 판정했다. 같은 체인을 쓰는 뒤 relay 플랜도 같은 곳에서 멈춘다. 기준선은 Task 1 커밋 뒤(Task 2 시작 전)에 쟀다 — 손 코드 변경 전이다.

- **기존 실패(이 플랜 밖):** `pnpm --filter @gh-radar/relay run typecheck:tests` 가 실행 전부터 `tests/admin-dispatcher.test.ts(179,33)` TS2345 1건(AdminCommandRequest 리터럴에 launch 칸 누락)으로 실패한다. 이 플랜 뒤에도 그 1건뿐이다(새 오류 0). 범위 밖이라 고치지 않았다.

## 검증 결과

- relay 시험 전체: 66 파일 · 2052 통과 · 1 skip · 실패 0(최종 트리)
- Task 3 verify 여덟 파일: 570 통과 · 실패 0
- `typecheck` 오류 0 · `typecheck:tests` 기존 1건 외 0
- 생성물 커밋(d9ddbcfa)만 `relay/src/generated/` 를 바꿨다 — 다른 세 커밋은 생성물 경로 0
- 직렬화 점검(추적한 경로): snapshot-sink(`flattenSnapshot` · `toApplyUsers`) · admin-api(`res.json` 12곳 — 계좌는 필드를 골라 옮김) · dispatcher(`fresh.snapshot` 은 내부 판정만) · planner(op 에는 의도 계좌 `sendable` · 계좌번호만 실림 — 87 계좌 객체가 op · 응답으로 나가지 않음). 87 계좌의 bigint `budgetSync` 를 통째로 JSON · DB 로 내보내는 경로는 찾지 못했다. 배열은 동기화를 켜기 전까지 비어 있다.
- 생성물 경로: `git show --name-only` 로 0350d52c · 4ef60c15 · 92a7a85d 각각 `relay/src/generated/` 0건 확인.
- `AdminConn.generation` 하류 가정: 45-05 는 `currentSnapshot() !== null && admin.generation === 기억한 세대`(같음 비교)만 쓴다 — 「+1」 가정 없음. 끊김 ~ 재연결 사이 세대는 어떤 87 이벤트와도 같지 않지만 그때 `currentSnapshot()` 이 null 이라 같은 조건에서 걸러진다.

## Known Stubs

없음.

## Next Phase Readiness

- 뒤 플랜(45-04 기록기 · 45-05/06 동기화 상태기계 · 45-07 경로)은 `ADMIN_OP.AdjustAccountBudget` · `AdminCommandResult.budgetSync` · `AdminUsersSnapshot.journalEpoch` · `AdminAccount.budgetSync` · `AdminConn.generation` · 가짜 게이트웨이 `journalEpoch` / `budgetSyncPos` 를 그대로 쓴다.
- 87 `budget_sync` 중 그 서버 자기 `journalEpoch` 와 같은 원소 거르기(노트 relay 규칙 3)는 파서가 하지 않는다 — 소비자(45-04 이후) 몫.

## Self-Check: PASSED

- 파일 4종 존재 확인(admin-budget-sync-pos.ts · budget-sync-gateway.test.ts · RED 증거 · SUMMARY)
- 커밋 d9ddbcfa · 0350d52c · 4ef60c15 · 92a7a85d 가 이 브랜치 이력에 있음
- 비고: SUMMARY frontmatter 의 commits 4 는 코드 커밋 수(SUMMARY 커밋 2건 제외)
