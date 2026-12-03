-- ============================================================
-- Phase 45 Plan 02 — 예수금 동기화 DB 계약 pgTAP (D-02 ① · D-21 · RESEARCH Pattern 2 · 사실 9).
--
-- 잠그는 것:
--   - 합산 RPC dma_budget_sync_sum(gateway, epoch, account_no, after_seq, upto_seq):
--     (출처 서버, epoch, 계좌) 의 체결(E) 행 중 after_seq < seq <= upto_seq 의 realized_pnl_krw 합 · 행 수 ·
--     마지막 체결 seq 를 한 행으로 — 경계(아래 제외 · 위 포함) · 다른 서버 · 다른 epoch · 다른 계좌 · 체결 아닌 행 제외 ·
--     apply_error(투영 실패) 체결 행 포함 · 행 없음 (0, 0, NULL) 한 행 · 상한 INT64 최댓값 · 반환 열 타입
--     (bigint, integer, bigint) · STABLE · SECURITY INVOKER
--   - 권한: RPC anon · authenticated EXECUTE 없음 · service_role 있음
--   - 상태 표 dma_budget_sync_accounts: PK (broker, account_no) · mode CHECK(on · paused · stopped 만) ·
--     stop_reasons 배열 CHECK · dma_accounts FK(없는 계좌 23503 · 계좌 삭제 시 상태 행 CASCADE) ·
--     기본값 members '{}' · stop_reasons '[]' · RLS on · 정책 0개 · anon · authenticated 표 권한 0 · service_role 4권한
--
-- 픽스처(계좌 …2101 · epoch E = '20260925-' + f 32자):
--   KB120 · E · …2101 · seq 10 E −100 / 11 A 0 / 12 E +50(apply_error 채움) / 13 E −30
--   KB117 · E · …2101 · seq 12 E +999      (다른 서버)
--   KB120 · E2 · …2101 · seq 12 E +777     (다른 epoch — E2 = '20260925-' + e 32자)
--   KB120 · E · …7101 · seq 14 E +555      (다른 계좌 — PK (gateway, journal_epoch, seq) 라 seq 12 를 쓸 수 없어 14)
--
-- 실행:
--   bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql
-- — 일회용 로컬 컨테이너에서만 돈다(공유 · 원격 DB 접촉 0). 전체가 한 트랜잭션이고 끝에서 ROLLBACK 한다.
--
-- 단언 설명에는 (대상, 기대) 튜플을 적는다 — `not ok` 줄만 보고도 어느 경우인지 알 수 있어야 한다.
-- ============================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

SELECT plan(29);

-- ── 존재 · 모양 ─────────────────────────────────────────────────────
SELECT has_function(
  'public', 'dma_budget_sync_sum', ARRAY['text', 'text', 'text', 'bigint', 'bigint'],
  '(dma_budget_sync_sum(text, text, text, bigint, bigint), 함수 있음)'
);
SELECT has_table('public', 'dma_budget_sync_accounts', '(dma_budget_sync_accounts, 표 있음)');
SELECT volatility_is(
  'public', 'dma_budget_sync_sum', ARRAY['text', 'text', 'text', 'bigint', 'bigint'], 'stable',
  '(dma_budget_sync_sum, STABLE)'
);
SELECT isnt_definer(
  'public', 'dma_budget_sync_sum', ARRAY['text', 'text', 'text', 'bigint', 'bigint'],
  '(dma_budget_sync_sum, SECURITY INVOKER)'
);
SELECT col_is_pk(
  'public', 'dma_budget_sync_accounts', ARRAY['broker', 'account_no'],
  '(dma_budget_sync_accounts PK, (broker, account_no))'
);

-- ── 픽스처 ──────────────────────────────────────────────────────────
INSERT INTO public.dma_accounts (broker, account_no, name, branch_no, trader_id) VALUES
  ('KB', '37728502101', '동기화 시험 A', '00001', '000001'),
  ('KB', '37703857101', '동기화 시험 B', '00001', '000002');

INSERT INTO public.dma_journal_events
  (gateway, journal_epoch, seq, trade_date, gw_time, account_no, isin, notice_type, realized_pnl_krw, apply_error)
VALUES
  ('KB120', '20260925-' || repeat('f', 32), 10, DATE '2026-09-25', '2026-09-25 09:00:10+09', '37728502101', 'KR7005930003', 'E', -100, NULL),
  ('KB120', '20260925-' || repeat('f', 32), 11, DATE '2026-09-25', '2026-09-25 09:00:11+09', '37728502101', 'KR7005930003', 'A',    0, NULL),
  ('KB120', '20260925-' || repeat('f', 32), 12, DATE '2026-09-25', '2026-09-25 09:00:12+09', '37728502101', 'KR7005930003', 'E',   50, 'poison: 투영 실패'),
  ('KB120', '20260925-' || repeat('f', 32), 13, DATE '2026-09-25', '2026-09-25 09:00:13+09', '37728502101', 'KR7005930003', 'E',  -30, NULL),
  ('KB117', '20260925-' || repeat('f', 32), 12, DATE '2026-09-25', '2026-09-25 09:00:12+09', '37728502101', 'KR7005930003', 'E',  999, NULL),
  ('KB120', '20260925-' || repeat('e', 32), 12, DATE '2026-09-25', '2026-09-25 09:00:12+09', '37728502101', 'KR7005930003', 'E',  777, NULL),
  ('KB120', '20260925-' || repeat('f', 32), 14, DATE '2026-09-25', '2026-09-25 09:00:14+09', '37703857101', 'KR7005930003', 'E',  555, NULL);

-- ── 합산 RPC — 경계 · 거르기 ────────────────────────────────────────
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 10, 13)),
  '(20,2,13)',
  '(KB120 · …2101 · (10, 13], (20, 2, 13) — 10 제외 · 13 포함 · A 행 · 다른 서버 · epoch · 계좌 제외 · apply_error 행 포함)'
);
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 9, 12)),
  '(-50,2,12)', '(KB120 · …2101 · (9, 12], (−50, 2, 12))'
);
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 13, 100)),
  '(0,0,)', '(KB120 · …2101 · (13, 100], (0, 0, NULL) — 다른 계좌 seq 14 제외)'
);
SELECT is(
  (SELECT count(*)::int
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 13, 100)),
  1, '(KB120 · …2101 · 체결 0건, 한 행을 돌려준다)'
);
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('0', 32), '37728502101', 0, 100)),
  '(0,0,)', '(KB120 · 없는 epoch, (0, 0, NULL))'
);
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 0, 9223372036854775807)),
  '(-80,3,13)', '(KB120 · …2101 · (0, INT64 최댓값], (−80, 3, 13) — 오류 없음)'
);
SELECT is(
  (SELECT row(delta_krw, fills, last_fill_seq)::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37703857101', 0, 9223372036854775807)),
  '(555,1,14)', '(KB120 · …7101 · 다른 계좌, (555, 1, 14))'
);
SELECT is(
  (SELECT row(pg_typeof(delta_krw), pg_typeof(fills), pg_typeof(last_fill_seq))::text
     FROM public.dma_budget_sync_sum('KB120', '20260925-' || repeat('f', 32), '37728502101', 0, 100)),
  '(bigint,integer,bigint)', '(dma_budget_sync_sum 반환 열 타입, (bigint, integer, bigint))'
);

-- ── 합산 RPC — 권한 ─────────────────────────────────────────────────
SELECT is(
  (SELECT count(*)::int FROM unnest(ARRAY['anon', 'authenticated']) AS r(role)
    WHERE has_function_privilege(r.role, 'public.dma_budget_sync_sum(text, text, text, bigint, bigint)', 'EXECUTE')),
  0, '(dma_budget_sync_sum × anon · authenticated, EXECUTE 없음)'
);
SELECT ok(
  has_function_privilege('service_role', 'public.dma_budget_sync_sum(text, text, text, bigint, bigint)', 'EXECUTE'),
  '(dma_budget_sync_sum × service_role, EXECUTE 있음)'
);

-- ── 상태 표 — CHECK · FK ────────────────────────────────────────────
SELECT throws_ok(
  $$INSERT INTO public.dma_budget_sync_accounts (broker, account_no, mode) VALUES ('KB', '37728502101', 'off')$$,
  '23514', NULL, '(mode = off, 23514)'
);
SELECT throws_ok(
  $$INSERT INTO public.dma_budget_sync_accounts (broker, account_no, mode, stop_reasons)
    VALUES ('KB', '37728502101', 'stopped', '{}'::jsonb)$$,
  '23514', NULL, '(stop_reasons = 객체 {}, 23514)'
);
SELECT throws_ok(
  $$INSERT INTO public.dma_budget_sync_accounts (broker, account_no, mode) VALUES ('KB', '88000000001', 'on')$$,
  '23503', NULL, '(dma_accounts 에 없는 계좌, 23503)'
);
SELECT is(
  (SELECT array_agg(conname::text ORDER BY conname)
     FROM pg_constraint
    WHERE conrelid = 'public.dma_budget_sync_accounts'::regclass AND contype = 'c'),
  ARRAY['dma_budget_sync_accounts_mode_check', 'dma_budget_sync_accounts_stop_reasons_array'],
  '(dma_budget_sync_accounts CHECK 이름, mode_check · stop_reasons_array)'
);

-- ── 상태 표 — 정상 행 · 기본값 ──────────────────────────────────────
SELECT lives_ok(
  $$INSERT INTO public.dma_budget_sync_accounts (broker, account_no, mode) VALUES ('KB', '37728502101', 'on')$$,
  '(mode = on · 기본값만, 넣힘)'
);
SELECT is(
  (SELECT row(members, stop_reasons, updated_by)::text
     FROM public.dma_budget_sync_accounts WHERE broker = 'KB' AND account_no = '37728502101'),
  '({},[],"")', '(새 행 기본값, (members {}, stop_reasons [], updated_by ''''))'
);
SELECT lives_ok(
  $$UPDATE public.dma_budget_sync_accounts
       SET mode = 'stopped', members = ARRAY['KB120', 'KB117'],
           stop_reasons = '[{"kind":"no_position","servers":["KB117"]}]'::jsonb,
           stopped_at = now(), updated_at = now(), updated_by = 'relay'
     WHERE broker = 'KB' AND account_no = '37728502101'$$,
  '(mode = stopped · members 2 · stop_reasons 배열, 바뀜)'
);
SELECT lives_ok(
  $$INSERT INTO public.dma_budget_sync_accounts (broker, account_no, mode, paused_at)
    VALUES ('KB', '37703857101', 'paused', now())$$,
  '(mode = paused, 넣힘)'
);

-- ── 상태 표 — 계좌 삭제 시 CASCADE ──────────────────────────────────
DELETE FROM public.dma_accounts WHERE broker = 'KB' AND account_no = '37728502101';
SELECT is(
  (SELECT count(*)::int FROM public.dma_budget_sync_accounts WHERE broker = 'KB' AND account_no = '37728502101'),
  0, '(dma_accounts …2101 삭제, 상태 행도 사라짐)'
);
SELECT is(
  (SELECT count(*)::int FROM public.dma_budget_sync_accounts WHERE broker = 'KB' AND account_no = '37703857101'),
  1, '(dma_accounts …2101 삭제, 다른 계좌 …7101 상태 행은 남음)'
);

-- ── 상태 표 — RLS · 권한 ────────────────────────────────────────────
SELECT is(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.dma_budget_sync_accounts'::regclass),
  true, '(dma_budget_sync_accounts, RLS on)'
);
SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dma_budget_sync_accounts'),
  0, '(dma_budget_sync_accounts, 정책 0개)'
);
SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['anon', 'authenticated']) AS r(role),
          unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv)
    WHERE has_table_privilege(r.role, 'public.dma_budget_sync_accounts', p.priv)),
  0, '(dma_budget_sync_accounts × anon · authenticated, 표 권한 없음)'
);
SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv)
    WHERE has_table_privilege('service_role', 'public.dma_budget_sync_accounts', p.priv)),
  4, '(dma_budget_sync_accounts × service_role, 4권한 있음)'
);

SELECT * FROM finish();
ROLLBACK;
