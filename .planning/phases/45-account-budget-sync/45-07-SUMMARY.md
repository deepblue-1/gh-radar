---
phase: 45-account-budget-sync
plan: 07
subsystem: relay
tags: [budget-sync, dispatcher, gate, copy-on-add, op6, wiring, supabase-stub, vitest]

requires:
  - phase: 45-16
    provides: "gate · prepareWrite · copyOnAdd · modeOf(unknown 포함) · BudgetSyncBusyError · BudgetSyncGateResult"
  - phase: 45-04
    provides: "BudgetSyncStore(start · close) · BudgetSync 상태부(onCommitted · onSnapshot · onSourcePosition · resetGeneration · close)"
  - phase: 45-03
    provides: "shared AdminAccountBudgetByAccountBody(budgetKrw · registered · only · basis)"
provides:
  - "AdminDispatcher.setAccountBudgetByAccount(target, body, opts) — 계좌 단위 op 6(대상 = registered ∪ 87 에 그 계좌가 있는 켜진 같은 증권사 서버 · 게이트 한 번 · 거절 throw)"
  - "AdminDispatcher.checkBudgetGate(target, registered) — 쓰기 없는 사전 확인"
  - "AdminDispatcherDeps.budgetSync(선택) · 옛 setAccountCost op 6 게이트 · #reloadCosts 의 copyOnAdd · 87 0 복구 modeOf"
  - "relay/src/index.ts 의 budgetSyncStore · budgetSync(같은 스코프 변수 — 45-17 이 admin-api · order-api 에 넘긴다) · 합산 RPC 어댑터"
  - "supabase-stub 기본 응답 dma_budget_sync_accounts · dma_budget_sync_sum"
affects: [45-17, 45-08, 45-09, 45-15]

actuals:
  tokens: 13957
  tasks: 2
  commits: 3
plan_head_before: 52cad5e3f2ef21f449fb2d51c5690a44711bc8db
plan_head_after: 230afda9cfe82cf0a4b0691b537f8c937da5872b

tech-stack:
  added: []
  patterns:
    - "게이트 허락 뒤에는 게이트가 준 집합(targets · offline)이 정본 — dispatcher 의 캐시 87 로 다시 고르지 않는다. 게이트 집합 밖의 등록 서버(꺼짐 · 없음)만 #applyCost 가 skipped"
    - "계좌 단위 줄 키 `account:<증권사>:<정규화 계좌>` · 마감 접기의 대체 키 규칙은 fallbackKeys 로 일반화(계좌 단위는 의도 표를 읽지 않는다)"
    - "87 0 복구의 modeOf 판정은 op 5 재조회 전에 — 보낼 것이 없으면 재조회도 0회"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-07-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-07-t1.tap
  modified:
    - relay/src/admin/dispatcher.ts
    - relay/tests/admin-dispatcher.test.ts
    - relay/src/index.ts
    - relay/tests/helpers/supabase-stub.ts

key-decisions:
  - "계좌 단위 쓰기에서 게이트가 허락하면 대상 = 게이트 targets ∪ offline ∪ registered(레지스트리 순) — 붙은 대상만 op 6 · offline 은 44 없이 결과 offline · 그 밖 등록 서버는 #applyCost(꺼짐 skipped). only 는 이 집합과의 교집합 · 게이트에는 전체 registered 를 넘긴다"
  - "옛 setAccountCost op 6 게이트 허락이면 prepareWrite 를 부른 뒤 종전 대상(그 사용자 등록 서버)에 보낸다(플랜은 거절 throw 만 명시 — 45-06 계약상 허락된 쓰기는 밀기 뒤)"
  - "op 3 뒤 copyOnAdd 는 출처가 op 6 을 낼 때(예수금 > 0)만 부른다 — 출처 예수금 0 이면 종전대로 op 7 만. copyOnAdd 가 던지면 failed 와 같게(warn 1줄 · op 6 없음 · op 7 은 보냄)"
  - "87 0 복구에서 modeOf on · unknown 이면 op 6 을 빼고 debug 1줄 — 남는 op 이 없으면 op 5 재조회도 하지 않는다"
  - "합산 어댑터는 RPC 결과 행이 없으면 throw(호출자가 그 작업만 건너뛴다) · delta_krw · last_fill_seq 는 BigInt(String(…))"

patterns-established:
  - "dispatcher 시험의 BudgetSync 대역 syncDouble({ gate, copy, mode, order }) — 호출 순서 로그로 gate → prepareWrite → op 6 순서를 잠근다"

requirements-completed: []

coverage:
  - id: D1
    description: "계좌 단위 예수금 쓰기 — 대상 집합(WR-04) · 서버당 1건 · only · 87 원문 계좌번호 · 마감 접기(의도 표 0회)"
    verification:
      - kind: unit
        ref: "relay/tests/admin-dispatcher.test.ts#P45 … ① setAccountBudgetByAccount — 대상 서버 집합(WR-04)"
        status: pass
    human_judgment: false
  - id: D2
    description: "게이트 한 번 — 거절은 BudgetSyncBusyError 그대로(op 6 0건) · 허락은 prepareWrite 뒤 targets 만 · offline · basis · checkBudgetGate · 옛 경로 op 6 게이트(op 7 없음)"
    verification:
      - kind: unit
        ref: "relay/tests/admin-dispatcher.test.ts#P45 … ② 게이트 · ③ checkBudgetGate · 옛 setAccountCost op 6"
        status: pass
    human_judgment: false
  - id: D3
    description: "op 3 뒤 copyOnAdd 먼저(copied · skipped · failed → op 6 0건 · not_on → 종전) · 87 0 복구 modeOf on · unknown → op 6 0건"
    verification:
      - kind: unit
        ref: "relay/tests/admin-dispatcher.test.ts#P45 … ④ copyOnAdd · ⑤ 87 0 복구"
        status: pass
    human_judgment: false
  - id: D4
    description: "운영 결선 — 부팅 표 읽기 · 리스너 · 합산 RPC · dispatcher deps · 부팅 시험 unknownRequests 0"
    verification:
      - kind: integration
        ref: "relay/tests/journal-boot.test.ts(실 relay 프로세스 부팅 · 단언 무변경)"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-04
status: complete
---

# Phase 45 Plan 07: dispatcher 예수금 게이트 · 운영 결선 Summary

**relay dispatcher 의 op 6 길 네 곳(계좌 단위 쓰기 · 옛 사용자 단위 경로 · op 3 뒤 되싣기 · 87 0 복구)이 BudgetSync 의 게이트 · `copyOnAdd` · `modeOf` 한 정책을 지나게 했고, 운영 relay 가 부팅 때 상태 표를 읽고 모든 서버의 주문 기록기 · 87 을 동기화 모듈에 흘리도록 결선했다.**

## Performance

- **Duration:** 약 25분
- **Completed:** 2026-12-04
- **Tasks:** 2 (T1 RED → GREEN · T2 결선)
- **Files modified:** 4(코드 · 시험 · 스텁) + RED 증거 2

## Accomplishments

- `setAccountBudgetByAccount` — DMA 유저 없이 (증권사, 계좌)에 op 6. 대상 = `registered` ∪ 지금 87 에 그 계좌가 있는 켜진 같은 증권사 서버(87 에만 있는 계좌 포함 · 같은 서버 두 사용자도 서버당 1건 · 다른 증권사 · 꺼진 서버의 87 은 대상을 늘리지 않음). `only` 면 그 서버만. 게이트 한 번 — 거절이면 보내기 전에 `BudgetSyncBusyError` 를 그대로 던지고, 허락이면 `prepareWrite` 뒤 게이트 targets 에만 op 6 · offline 은 결과 `offline`. op 6 계좌번호는 그 서버 87 원문. 계좌 단위 줄 · 기록 없음 · 마감 접기는 의도 표를 읽지 않는다.
- `checkBudgetGate` — 같은 게이트 · 거절 throw · 쓰기 0.
- 옛 `setAccountCost` — op 6 이면 그 사용자 등록 서버로 게이트(거절 throw · 허락이면 `prepareWrite`) · op 7 은 게이트 없음.
- `#reloadCosts` — 처음 생긴 계좌의 출처 op 6 앞에 `copyOnAdd`(not_on → 종전 op 6 · copied → 끝 · skipped → warn 「게이트 닫힘 — 예수금 복사 안 함」 · failed → warn) · op 7 은 늘 보낸다. 87 0 복구는 `modeOf` on · unknown 이면 op 6 을 빼고 debug 1줄(보낼 것이 없으면 op 5 재조회도 없음).
- `index.ts` — `BudgetSyncStore` 생성 · `start()`, `BudgetSync`(파이프라인 어댑터 admin · writer · observer · 레지스트리 · 저장소 · 합산 RPC). `wirePipeline` 맨 끝에 `resetGeneration` · writer `committed` · `position` · admin `snapshot`(전략 기록기 제외). dispatcher deps `budgetSync` · 종료 때 `budgetSync.close()` · `budgetSyncStore.close()`. `pipelines.sync` · dispatcher 보다 앞에 선언(TDZ 회피 — 실 프로세스 부팅 시험 통과로 확인).
- 부팅 시험 스텁 — `dma_budget_sync_accounts` → `[]` · `dma_budget_sync_sum` → `[{ delta_krw: 0, fills: 0, last_fill_seq: null }]`. `journal-boot.test.ts` 는 건드리지 않았고 `unknownRequests()).toEqual([])` 3건이 그대로 통과.

## Task Commits

1. **Task 1 RED** — `2cdd090b` `test(45-07): 계좌 단위 예수금 쓰기 · 게이트 · op 3 뒤 copyOnAdd · 87 0 복구 시험(RED)`
2. **Task 1 GREEN** — `13a82dc3` `feat(45-07): dispatcher 계좌 단위 예수금 쓰기 · 게이트 · op 3 뒤 copyOnAdd`
3. **Task 2** — `230afda9` `feat(45-07): 예수금 동기화 결선 — 저장소 · 리스너 · 합산 RPC · dispatcher`

REFACTOR 커밋 없음.

## TDD 기록

- **RED T1** — `red-evidence/45-07-t1.{json,tap}` · `RED_EVIDENCE_OK`. 대상 「copied → copyOnAdd(KB121, A, 1억) 1회 · dispatcher 의 op 6 직접 송신 0건 · op 7 은 보낸다」(TAP #94). 실패: `AssertionError: expected "vi.fn()" to be called 1 times, but got 0 times`(#reloadCosts 가 아직 copyOnAdd 를 부르지 않음). 의미 판단: 계획한 동작 부재로 인한 단언 실패 — 로드 · 문법 · 대역 결함 아님. 리포터 앞 relay 로거 진단 1줄은 `consoleOutputBeforeReport` 로 분리.
- **RED 실행 수(정정):** 파일 104건 = 기존 74 + 새 P45 30. RED 실행에서 실패 25 · 통과 79(기존 74 + 새 5). 새 5건은 바뀌지 않는 동작을 잠그는 회귀 잠금이라 RED 에서 이미 통과했다 — 「옛 setAccountCost op 7 → gate 안 부름」 · 「출처 예수금 0 → copyOnAdd 안 부름」 · 「87 0 복구 modeOf off · paused · stopped → 지금처럼 op 6 · op 7」(3건). 처음 쓴 「새 25건 · 기존 79건」 은 이 숫자를 잘못 옮긴 것이다(RED 증거 파일은 그대로).
- **RED 명령 표기:** 증거의 `command` 는 저장소 루트 꼴(`pnpm --silent --filter @gh-radar/relay exec vitest run …`)로 적었고 실제로는 `relay/` 에서 `pnpm --silent exec vitest run …`(같은 인자)로 돌렸다 — 같은 패키지 · 같은 vitest 설정이라 동등하다.
- **GREEN** — `admin-dispatcher.test.ts` 104 통과(새 P45 30건 포함) · `admin-api.test.ts` 와 합쳐 203 통과.

## 검증

- T1 verify: shared 빌드 → `admin-dispatcher` · `admin-api` 203 통과 → `typecheck` 0 → `typecheck:tests` 0 → `DISPATCHER-GATE-OK` 출력.
- T2 verify: `journal-boot` · `admin-snapshot-sink` · `pipelines` · `journal-writer` · `budget-sync` · `admin-dispatcher` 6파일 328 통과 → `typecheck` 0 → `typecheck:tests` 0 → `SYNC-WIRED-OK` 출력.
- 인수 grep: dispatcher `setAccountBudgetByAccount(` 1 · `checkBudgetGate(` 1 · `copyOnAdd(` 1 · `modeOf(` 1 · 시험 `P45` 2 / index `on("committed"` 1 · `budgetSync.onSnapshot` 1 · `budgetSync.onSourcePosition` 1 · `dma_budget_sync_sum` 4 / 스텁 `dma_budget_sync_accounts` 3 / journal-boot `unknownRequests()).toEqual([])` 3(기준선 3).

## Files Created/Modified

- `relay/src/admin/dispatcher.ts` — 머리 주석 Phase 45 절 · deps `budgetSync` · `setAccountBudgetByAccount` · `checkBudgetGate` · `setAccountCost` op 6 게이트 · `#copyBudgetFirst` · `#withoutSyncedBudget` · `#accountServers` · `#rawAccountOf` · `#inRegistryOrder` · `#answerBy` 의 `keysOf` → `fallbackKeys`.
- `relay/tests/admin-dispatcher.test.ts` — 머리 「잠그는 것」 P45 줄 · describe 「P45 계좌 단위 예수금 쓰기 · 게이트 · op 3 뒤 copyOnAdd · 87 0 복구 (45-07)」 30건(RED 커밋 메시지의 「25건」 은 RED 실패 수) · `setup` 의 extra 에 `budgetSync` · FakeConn 핸들러 입력 칸 보충.
- `relay/src/index.ts` — 저장소 · BudgetSync · 합산 어댑터 · 리스너 · dispatcher deps · 종료 정리.
- `relay/tests/helpers/supabase-stub.ts` — 머리 경로 표 · KNOWN_PATHS · 응답 두 줄.

## Decisions Made

key-decisions 그대로. 덧붙여 계좌번호 형태: `gate` · `prepareWrite` 에는 경로 원문 계좌번호를 넘긴다 — shared `budgetSyncKey` 가 하이픈 제거 + `normalizeAccountNo` 로 키를 만들어 「 00…」 같은 꼴도 같은 계좌로 본다(확인함). op 6 의 계좌번호만 그 서버 87 원문을 쓴다.

플랜의 금지 두 가지는 지켰다:
- 게이트 거절을 사용자별 결과 항목으로 접지 않는다 — 계좌 단위 · 옛 경로 모두 `BudgetSyncBusyError` 를 그대로 던진다(시험: 사유 4종 · `instanceof` · `reason` 그대로 · op 6 0건).
- 되싣기 · 87 0 복구가 게이트와 다른 미적재 판정을 쓰지 않는다 — dispatcher 에는 판정이 없고 `copyOnAdd` · `modeOf` 결과로만 가른다.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] 시험 타입 체크의 기존 TS2345(`admin-dispatcher.test.ts(179,33)`)**
- **Found during:** Task 1 시작(플랜 verify 마지막 단계 `typecheck:tests` 가 막힘)
- **Issue:** FakeConn 이 가짜 게이트웨이 핸들러에 넘기는 입력에 발사 계획 · op 11 칸(10개)이 빠져 있었다(master 에 이미 있던 오류 · 이 플랜이 소유하는 파일).
- **Fix:** 그 칸들을 와이어 부재 값(`""` · `0` · `null` · `0n` · `false`)으로 채웠다 — 이 시험은 그 칸을 쓰지 않아 동작 변화 없음.
- **Files modified:** relay/tests/admin-dispatcher.test.ts
- **Verification:** `typecheck:tests` 오류 0 · 기존 74건 그대로 통과
- **Committed in:** 2cdd090b

**2. [Rule 2 - 판단 보강] 옛 `setAccountCost` op 6 게이트 허락 뒤 `prepareWrite`**
- **Found during:** Task 1
- **Issue:** 플랜은 옛 경로에 「거절이면 throw」 만 적었다. 45-06 계약은 게이트를 통과한 쓰기 직전에 밀기를 부르는 것이라, 빼면 켜진 계좌의 예수금 0 대상에서 얼어 있던 구간이 새 값 위에 더해질 수 있다.
- **Fix:** 허락(`gated: true`)이면 `prepareWrite` 를 부른 뒤 종전 대상으로 보낸다(대상 집합은 바꾸지 않음 · `prepareWrite` 는 거부하지 않음).
- **Files modified:** relay/src/admin/dispatcher.ts
- **Verification:** 시험 「옛 setAccountCost op 6 · 게이트 허락 → prepareWrite 뒤 종전 대상(등록 서버)에 op 6」
- **Committed in:** 13a82dc3

**3. [Rule 2 - 판단 보강] 마감 접기의 대체 키 규칙**
- **Found during:** Task 1
- **Issue:** `#answerBy` 는 줄에서 아직 시작하지 못한 요청을 접을 때 `store.intent(dmaUserId)` 를 읽는다 — 계좌 단위 쓰기에는 DMA 유저가 없어 줄 키(`account:…`)로 의도 표를 읽게 된다.
- **Fix:** 옵션 `keysOf(intent)` 를 `fallbackKeys()` 로 일반화(기본은 종전 그대로 의도 표). 계좌 단위는 대상 서버 집합을 다시 계산한다.
- **Files modified:** relay/src/admin/dispatcher.ts
- **Verification:** 시험 「마감(29-32) — 같은 계좌 줄에서 마감을 맞으면 … 의도 표를 읽지 않는다 · 기록 0」 · 기존 P36 ⑨ 마감 접기 2건 그대로 통과
- **Committed in:** 13a82dc3

---

**Total deviations:** 3 (1 막힘 해소 · 2 판단 보강)
**Impact on plan:** 모두 플랜 truth 안의 빈칸 채움. 범위 확대 없음 · 새 외부 패키지 0.

## Issues Encountered

- 이전 웨이브가 기록한 「`typecheck:tests` 기존 1건 실패」 는 위 편차 1 로 없어졌다 — 이제 relay `typecheck:tests` 오류 0 이라 이 플랜의 두 verify 표지가 모두 실제로 찍힌다.

## User Setup Required

None — 외부 설정 없음(배포 · DB push 는 45-14 · 45-15 메인 세션 몫).

## Next Phase Readiness

- 45-17(경로): `adminDispatcher.setAccountBudgetByAccount` · `checkBudgetGate` 를 HTTP 경로에 잇고, 던져진 `BudgetSyncBusyError` 를 `budgetSyncGateCodeOf(err.reason)` 로 409 code 로 옮기면 된다. `index.ts` 의 `budgetSync` 를 admin-api · order-api deps(`/healthz` `budgetSync.health()` · `baseline` · `pause` · `states`)로 넘긴다.
- 45-15 전체 회귀에서 relay 시험 전부를 한 번 돌린다(이 플랜은 파일 단위 + import 하는 기존 시험만).

## Self-Check: PASSED

- FOUND: relay/src/admin/dispatcher.ts · relay/src/index.ts · relay/tests/admin-dispatcher.test.ts · relay/tests/helpers/supabase-stub.ts · red-evidence/45-07-t1.json · red-evidence/45-07-t1.tap
- FOUND commits: 2cdd090b · 13a82dc3 · 230afda9(`git merge-base --is-ancestor` 로 셋 다 HEAD 의 조상 확인)
- 파일 6개 `ls` 로 존재 확인 · `.planning/codebase/` 없음(코드베이스 맵 단계 해당 없음) · `requirements: []` 라 요구사항 표시 단계 없음

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-04*
