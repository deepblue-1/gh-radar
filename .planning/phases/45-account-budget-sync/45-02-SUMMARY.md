---
phase: 45-account-budget-sync
plan: 02
subsystem: database
tags: [postgres, supabase, pgtap, rpc, rls, budget-sync]

requires:
  - phase: 19
    provides: "dma_journal_events 원 표(PK gateway · journal_epoch · seq)"
  - phase: 36
    provides: "dma_journal_events.realized_pnl_krw"
  - phase: quick-261106-lwu
    provides: "dma_accounts 계좌 마스터 (broker, account_no) PK"
provides:
  - "RPC public.dma_budget_sync_sum(text, text, text, bigint, bigint) → (delta_krw bigint, fills integer, last_fill_seq bigint)"
  - "표 public.dma_budget_sync_accounts(broker · account_no · mode · members · stop_reasons · enabled_at · paused_at · stopped_at · updated_at · updated_by)"
  - "pgTAP supabase/tests/budget_sync.test.sql (29 단언)"
affects: [45-04, 45-05, 45-06, 45-07, 45-15, 45-16, 45-17]

actuals:
  tokens: 4000
  tasks: 1
  commits: 2
plan_head_before: 49aeccb54de8d80bb8ab1bb5e807db37596b4ea8
plan_head_after: 0ddcc2d5646b21106685bff8dfb10884c396b50a

tech-stack:
  added: []
  patterns:
    - "합산 RPC = 원 표 직접 LANGUAGE sql STABLE SECURITY INVOKER · sum ::bigint 캐스트 · REVOKE 3줄"
    - "relay 전용 상태 표 = RLS 켬 · 정책 0 · REVOKE ALL PUBLIC + anon/authenticated · service_role 4권한"

key-files:
  created:
    - supabase/migrations/20261203100000_budget_sync.sql
    - supabase/tests/budget_sync.test.sql
  modified: []

key-decisions:
  - "마이그레이션 버전 20261203100000 — 로컬 꼬리 20261125120000 보다 큼(원격 머리는 worktree 가 링크되지 않아 확인 못 함)"
  - "픽스처의 「같은 서버 · 같은 epoch · 다른 계좌」 행을 seq 12 → 14 로 옮김 — dma_journal_events PK (gateway, journal_epoch, seq) 충돌 회피"
  - "부분 인덱스는 이 파일에 넣지 않음 — 45-15 메인 세션이 장 마감 뒤 _budget_sync_index.sql 로"

patterns-established:
  - "pgTAP RED 는 커밋하지 않는 모양 스텁 마이그레이션으로 — 없는 함수 호출로 psql 이 멈추면 TAP 이 불완전해 RED 증거가 무효"

requirements-completed: []

coverage:
  - id: D1
    description: "체결 증감 합산 RPC dma_budget_sync_sum — 경계 (after, upto] · E 행만 · 다른 서버 · epoch · 계좌 제외 · apply_error 포함 · 행 없음 (0, 0, NULL) · INT64 상한 · 반환 타입 · STABLE · INVOKER"
    verification:
      - kind: integration
        ref: "bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql (단언 1 ~ 13)"
        status: pass
    human_judgment: false
  - id: D2
    description: "합산 RPC 권한 — anon · authenticated EXECUTE 없음 · service_role 있음"
    verification:
      - kind: integration
        ref: "bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql (단언 14 · 15)"
        status: pass
    human_judgment: false
  - id: D3
    description: "계좌별 동기화 상태 표 dma_budget_sync_accounts — mode · stop_reasons CHECK · FK 23503 · CASCADE · 기본값 · RLS · 정책 0 · 표 권한"
    verification:
      - kind: integration
        ref: "bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql (단언 16 ~ 29)"
        status: pass
    human_judgment: false
  - id: D4
    description: "기존 저널 적용 회귀 무변화"
    verification:
      - kind: integration
        ref: "bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/dma_journal_apply.test.sql (96/96)"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 02: 예수금 동기화 DB Summary

**체결 증감 범위 합산 RPC `dma_budget_sync_sum`(원 표 직접 · STABLE INVOKER · service_role 전용)과 계좌별 동기화 상태 표 `dma_budget_sync_accounts`(mode · members · stop_reasons CHECK · dma_accounts CASCADE · RLS 정책 0)를 한 마이그레이션으로 만들고 pgTAP 29 단언으로 잠갔다 — 원격 push 는 하지 않았다.**

## Performance

- **Duration:** 약 25분
- **Started:** 2026-12-03T13:03Z (추정)
- **Completed:** 2026-12-03T13:28:45Z
- **Tasks:** 1
- **Files modified:** 2 (새 파일 2)

## Accomplishments

- `public.dma_budget_sync_sum(p_gateway, p_epoch, p_account_no, p_after_seq, p_upto_seq)` — `dma_journal_events` 에서 체결(E) 행의 `realized_pnl_krw` 합(`::bigint`) · 행 수(`::int`) · `max(seq)` 를 한 행으로. 행이 없으면 `(0, 0, NULL)`. `apply_error` 로 거르지 않는다. REVOKE PUBLIC · REVOKE anon, authenticated · GRANT service_role 3줄.
- `public.dma_budget_sync_accounts` — `(broker, account_no)` PK · `dma_accounts` FK `ON DELETE CASCADE` · CHECK `dma_budget_sync_accounts_mode_check`(on · paused · stopped) · `dma_budget_sync_accounts_stop_reasons_array`(jsonb 배열) · 기본값 `members '{}'` · `stop_reasons '[]'` · `updated_by ''`. 열마다 COMMENT(행 없음 = 시작 전 · members 뜻 · stop_reasons 원소 kind 4종). RLS 켬 · 정책 0 · service_role 4권한.
- 머리 주석: 무엇을 바꾸는가 ① ② · 결정 근거(D-02 ① · D-21 · Pattern 2 · 사실 9 · 교훈 2026-11-04) · 「부분 인덱스는 45-15 별도 파일」 · 되돌리기.

## 버전 · 꼬리 · 원격 머리 (output 요구)

- **정한 버전:** `20261203100000`
- **그때의 로컬 꼬리:** `20261125120000_launch_tail_probe_offsets.sql` (메인 체크아웃 `supabase/migrations` 꼬리도 같음)
- **원격 머리:** 확인 못 함 — worktree 에서 `supabase migration list --linked` 가 `Cannot find project ref. Have you run supabase link?` 로 실패(worktree 에는 `supabase/.temp` 링크가 없다). 메모 6 대로 로컬 꼬리만 보고 정했다. `supabase link` 는 하지 않았다.
- **원격 push:** 0. 「Remote 열에 새 버전 없음」 확인도 같은 이유로 못 했다 — 45-15 메인 세션이 push 직전 `migration list --linked` 로 함께 확인한다.
- 버전 중복 0 (`ls supabase/migrations | cut -c1-14 | sort | uniq -d` 빈 출력).

## TDD

- **RED:** `supabase/tests/budget_sync.test.sql`(29 단언)을 먼저 쓰고, 처음에는 마이그레이션 없이 돌렸다 → `not ok 1 ~ 5` 뒤 없는 함수 호출에서 psql 이 멈춰 TAP 이 불완전 — 분류기 `INVALID_RED (invalid_record)`. 그래서 **커밋하지 않는 모양 스텁**(함수가 상수 `(0, 0, NULL)` 만 돌려주고 · 표에 CHECK · FK · RLS · 권한 없음)을 같은 경로에 두고 다시 돌렸다 → 29 개 모두 실행 · `not ok` 14개 · 분류기 `RED_EVIDENCE_OK (target_test_failed)`.
  - 대상 단언: `not ok 6 - (KB120 · …2101 · (10, 13], (20, 2, 13) …)` — have `(0,0,)` · want `(20,2,13)`.
  - **semanticAssessment:** 대상 단언이 실제로 실행됐고, 계획한 동작(범위 합산)이 스텁에 없어서 계획한 assertion 에서 실패했다. 함께 실패한 7 · 11 · 12(합산) · 14(anon 권한) · 16 ~ 20(CHECK · FK) · 24(CASCADE) · 26(RLS) · 28(표 권한)도 모두 스텁에 빠진 동작 때문이다. 로드 · 문법 · 픽스처 오류 없음.
  - 커밋 `2972ea2b` (`test(45-02): …(RED)`) — 시험 파일만.
- **GREEN:** 스텁을 실제 마이그레이션으로 덮어쓰고 돌림 → `budget_sync` 29/29 · `dma_journal_apply` 회귀 96/96 · `DB-SYNC-OK`. 커밋 `0ddcc2d5` (`feat(45-02): 예수금 동기화 DB — 체결 증감 합산 RPC · 계좌별 동기화 상태 표`).
- **REFACTOR:** 없음.

## Task Commits

1. **Task 1: 마이그레이션 `20261203100000_budget_sync.sql` + pgTAP**
   - `2972ea2b` — test (RED)
   - `0ddcc2d5` — feat (GREEN)

## Files Created/Modified

- `supabase/migrations/20261203100000_budget_sync.sql` — 합산 RPC · 상태 표 · 권한 · RLS
- `supabase/tests/budget_sync.test.sql` — 합산 경계 · 거르기 · 권한 · 표 CHECK · FK cascade · RLS pgTAP 29 단언

## Decisions Made

- 버전 `20261203100000`(위 절).
- 단언을 behavior 목록보다 몇 개 더 넣었다: `has_function` · `has_table` · `volatility_is stable` · `isnt_definer` · PK · 반환 열 타입 `(bigint, integer, bigint)` · 행 없을 때 정확히 1행 · 다른 계좌 쪽 합 `(555, 1, 14)` · CHECK 이름 2개 · `paused` · `stopped` + `stop_reasons` 배열 갱신 통과 · CASCADE 가 다른 계좌 행은 남김. must_haves 둘째 줄(STABLE · INVOKER · bigint)을 잠그기 위함.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] behavior 픽스처의 PK 충돌**
- **Found during:** Task 1 (픽스처 작성)
- **Issue:** behavior 는 「같은 gateway 같은 epoch 다른 계좌 seq 12」 를 요구하지만 `dma_journal_events` PK 가 `(gateway, journal_epoch, seq)` 라 본 계좌의 seq 12 와 23505 로 충돌한다(이후 마이그레이션에서 PK 변경 없음 확인).
- **Fix:** 그 행을 seq 14 로 옮겼다. 제외 증명은 `(…, 13, 100)` = `(0, 0, NULL)` 과 `(…, 0, INT64 최댓값)` = `(−80, 3, 13)` 이 그대로 하고, 반대쪽 `(…7101, 0, INT64 최댓값)` = `(555, 1, 14)` 단언을 더했다.
- **Files modified:** supabase/tests/budget_sync.test.sql
- **Verification:** pgTAP 29/29
- **Committed in:** `2972ea2b`

**2. [기록 — 미수정] 열 COMMENT 3개 빠짐**
- action ④ 는 「열마다 COMMENT」 인데 `broker` · `account_no` · `updated_at` 에는 COMMENT 가 없다(뜻이 이름 그대로인 열). 동작 · 권한 영향 없음. 커밋한 마이그레이션은 고치지 않는다(메모 6) — 필요하면 뒤 플랜이 새 버전 파일로 더한다.

---

**Total deviations:** 1 auto-fixed (Rule 1) · 1 기록(미수정)
**Impact on plan:** 시험 픽스처 seq 하나. 계약 · 이름 · 범위 변화 없음.

## Issues Encountered

- 로컬에 `public.ecr.aws/supabase/postgres:17.6.1.104` 이미지가 없어 메모 4 대로 `docker pull` 했다.
- 원격 머리 확인 실패(위 「버전 · 꼬리 · 원격 머리」).

## User Setup Required

None — 원격 적용은 45-15 메인 세션 `supabase db push --linked --yes` (장 마감 뒤 · 인덱스 파일과 함께).

## Next Phase Readiness

- 45-04 relay `budget-sync.ts` 가 `rpc("dma_budget_sync_sum", { p_gateway, p_epoch, p_account_no, p_after_seq, p_upto_seq })` · `.from("dma_budget_sync_accounts")` 를 바로 쓸 수 있다(로컬 재생 기준).
- 45-15: push 직전 `migration list --linked` 로 원격 머리가 `20261203100000` 보다 작은지 확인 · `_budget_sync_index.sql`(부분 인덱스)을 장 마감 뒤 이 버전보다 큰 번호로 만든다.

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*

## Self-Check: PASSED

- FOUND: supabase/migrations/20261203100000_budget_sync.sql · supabase/tests/budget_sync.test.sql
- FOUND: 2972ea2b · 0ddcc2d5 (HEAD 조상)
