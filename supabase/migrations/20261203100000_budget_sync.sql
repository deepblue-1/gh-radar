-- ============================================================
-- Phase 45 Plan 02 — 서버 간 예수금 동기화가 읽는 DB 두 가지: 체결 증감 합산 RPC · 계좌별 동기화 상태 표.
--
-- 무엇을 바꾸는가:
--   ① RPC dma_budget_sync_sum(p_gateway, p_epoch, p_account_no, p_after_seq, p_upto_seq)
--      → (delta_krw bigint, fills integer, last_fill_seq bigint) 한 행.
--      dma_journal_events 원 표에서 그 (출처 서버, epoch, 계좌) 의 체결(notice_type = 'E') 행 중
--      p_after_seq < seq <= p_upto_seq 의 realized_pnl_krw 합 · 행 수 · 마지막 체결 seq. 행이 없으면 (0, 0, NULL).
--      relay 동기화(45-04 budget-sync.ts)만 service role 로 부른다.
--   ② 표 dma_budget_sync_accounts — 계좌마다 동기화 모드(on · paused · stopped) · 기준점을 맞춘 서버 키(members) ·
--      저절로 멈춘 이유(stop_reasons) · 시각들. 행 없음 = 시작 전. relay 재시작 뒤에도 사람이 누른 「멈춤」 이 남는다.
--
-- 결정 근거:
--   - 45-CONTEXT D-02 ① — 체결 증감의 정본은 DB 에 적재된 체결 행이다. 상한은 호출자가 준다(기록기가 막 커밋한
--     last_seq · 닫힌 epoch 는 INT64 최댓값) — 커서를 다시 읽지 않는다(RESEARCH Pattern 2).
--   - 교훈 2026-11-04 — 원 표를 직접 읽는 LANGUAGE sql STABLE SECURITY INVOKER 함수. jsonb 래퍼 RPC 를 거치지 않는다.
--     sum(bigint) 은 numeric 이라 ::bigint 로 캐스트해 PostgREST 가 숫자로 내보내게 한다.
--   - apply_error(투영 실패 사유) 로 거르지 않는다 — 투영이 실패해도 그 체결은 서버 예수금에 이미 들어갔다
--     (apply_error 는 포이즌 격리 사유이고 원문 행은 남는다 — 20260924200000 ① 주석).
--   - 45-CONTEXT D-21 · RESEARCH 사실 9 — 상태는 dma_accounts 열이 아니라 새 작은 표(마스터 RPC · pgTAP 영향 0 ·
--     쓰는 주체가 relay 라 경계가 깔끔). members 는 기준점을 맞춘 서버 키 — 새 서버가 계좌에 붙었는데 게이트가 닫혀
--     값 복사를 건너뛴 경우(D-13 개정) 그 서버는 members 밖이라 「멈춤」 이 아니라 「값이 달라요」 로 보인다.
--   - 권한: RPC 는 REVOKE FROM PUBLIC + FROM anon, authenticated 둘 다 적는다(플랫폼 auto-grant 가 REVOKE FROM PUBLIC 을
--     덮는다 — 메모리 「Supabase RPC 는 REVOKE anon/authenticated 명시」). 표는 RLS 켬 · 정책 0개 · service_role 전용
--     (웹은 relay → Express 로만 본다).
--
-- 하지 않는 것:
--   - dma_journal_events 부분 인덱스(합산 전용) — 인덱스 생성은 쓰기를 잠그므로 별도 파일(…_budget_sync_index.sql)로
--     45-15 메인 세션이 장 마감(20:00) 뒤 push 직전에 만든다. 이 파일(함수 · 새 표)은 기존 쓰기를 잠그지 않아
--     08:00 ~ 20:00 장중에 먼저 올라가도 된다.
--
-- 원격 적용: 커밋만 — 원격은 45-15 메인 세션 `supabase db push --linked --yes`.
-- 되돌리기(수동): DROP FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint);
--   DROP TABLE public.dma_budget_sync_accounts; (relay 동기화가 꺼진 뒤에만 — 켜진 계좌 상태가 사라진다)
-- ============================================================

BEGIN;

-- ── ① 체결 증감 합산 RPC (D-02 ① · Pattern 2) ─────────────────────
CREATE OR REPLACE FUNCTION public.dma_budget_sync_sum(
  p_gateway    text,
  p_epoch      text,
  p_account_no text,
  p_after_seq  bigint,
  p_upto_seq   bigint
)
RETURNS TABLE (
  delta_krw     bigint,
  fills         integer,
  last_fill_seq bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  -- 집계 함수만 쓰므로 행이 없어도 한 행 — (0, 0, NULL).
  -- apply_error 로 거르지 않는다: 투영 실패여도 체결은 서버 예수금에 이미 들어갔다.
  SELECT coalesce(sum(e.realized_pnl_krw), 0)::bigint,
         count(*)::int,
         max(e.seq)
    FROM public.dma_journal_events e
   WHERE e.gateway = p_gateway
     AND e.journal_epoch = p_epoch
     AND e.account_no = p_account_no
     AND e.notice_type = 'E'
     AND e.seq > p_after_seq
     AND e.seq <= p_upto_seq
$$;

COMMENT ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) IS
  'Phase 45 D-02 ① — relay 예수금 동기화 전용. (출처 서버, epoch, 계좌) 의 체결(E) 행 중 after_seq < seq <= upto_seq 의 realized_pnl_krw 합 · 행 수 · 마지막 체결 seq 한 행(없으면 0, 0, NULL). apply_error 행 포함. 상한은 호출자가 준다(기록기가 막 커밋한 last_seq · 닫힌 epoch 는 INT64 최댓값). service_role 전용';

REVOKE EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) TO service_role;

-- ── ② 계좌별 동기화 상태 표 (D-21 · 사실 9) ───────────────────────
CREATE TABLE IF NOT EXISTS public.dma_budget_sync_accounts (
  broker       text        NOT NULL,
  account_no   text        NOT NULL,
  mode         text        NOT NULL
               CONSTRAINT dma_budget_sync_accounts_mode_check CHECK (mode IN ('on', 'paused', 'stopped')),
  members      text[]      NOT NULL DEFAULT '{}',
  stop_reasons jsonb       NOT NULL DEFAULT '[]'::jsonb
               CONSTRAINT dma_budget_sync_accounts_stop_reasons_array CHECK (jsonb_typeof(stop_reasons) = 'array'),
  enabled_at   timestamptz,
  paused_at    timestamptz,
  stopped_at   timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text        NOT NULL DEFAULT '',
  PRIMARY KEY (broker, account_no),
  FOREIGN KEY (broker, account_no) REFERENCES public.dma_accounts (broker, account_no) ON DELETE CASCADE
);

COMMENT ON TABLE public.dma_budget_sync_accounts IS
  'Phase 45 D-21 — 계좌별 예수금 동기화 상태. 행 없음 = 시작 전. relay(service role)만 읽고 쓴다. 계좌 삭제 시 함께 지워진다';
COMMENT ON COLUMN public.dma_budget_sync_accounts.mode IS
  'on = 켜짐 · paused = 사람이 멈춤(relay 재시작 뒤에도 남는다 — 저절로 다시 켜지지 않는다) · stopped = 저절로 멈춤(stop_reasons 에 이유)';
COMMENT ON COLUMN public.dma_budget_sync_accounts.members IS
  '기준점을 맞춘 서버 키 — 그 계좌 동기화에 참여하는 서버. 밖의 서버는 「멈춤」 이 아니라 「값이 달라요」 로 보인다(D-13 개정)';
COMMENT ON COLUMN public.dma_budget_sync_accounts.stop_reasons IS
  '저절로 멈춘 이유 배열. 원소 {kind, servers} — kind 는 no_position · legacy_server · same_epoch · relay_error, servers 는 서버 키 배열';
COMMENT ON COLUMN public.dma_budget_sync_accounts.enabled_at IS '마지막으로 켠 시각(기준점 맞추기)';
COMMENT ON COLUMN public.dma_budget_sync_accounts.paused_at IS '사람이 멈춘 시각';
COMMENT ON COLUMN public.dma_budget_sync_accounts.stopped_at IS '저절로 멈춘 시각';
COMMENT ON COLUMN public.dma_budget_sync_accounts.updated_by IS '마지막으로 바꾼 주체(relay · 어드민 식별자). 모르면 빈 문자열';

ALTER TABLE public.dma_budget_sync_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dma_budget_sync_accounts FROM PUBLIC;
REVOKE ALL ON public.dma_budget_sync_accounts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dma_budget_sync_accounts TO service_role;

COMMIT;
