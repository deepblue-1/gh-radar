-- ============================================================
-- Phase 45 Plan 15 — 서버 간 예수금 동기화 합산(`dma_budget_sync_sum`)용 부분 인덱스.
--
-- 무엇을 바꾸는가:
--   idx_dma_journal_events_budget_sync (gateway, journal_epoch, account_no, seq) INCLUDE (realized_pnl_krw)
--   WHERE notice_type = 'E' — 합산 RPC 가 (출처 서버, 저널 세대, 계좌) 의 seq 범위 (after, upto] 체결 행만 훑어
--   realized_pnl_krw 를 더한다. 인덱스만으로 끝나게(INCLUDE) 체결 행에 한정한다.
--
-- 결정 근거:
--   - 45-RESEARCH Pattern 2 — relay 가 적재 배치마다 (대상 서버, 계좌, 출처) 로 합산을 부르므로 범위 조회가 표 전체를
--     훑지 않아야 한다. 기존 idx_dma_journal_events_fill_day 는 (trade_date, account_no) 라 seq 범위를 못 쓴다.
--   - CONCURRENTLY 는 쓰지 않는다 — supabase db push 가 트랜잭션 안에서 돌린다(메모리 「매집 복원 RPC 인덱스화」).
--
-- 배포: 08:00 ~ 20:00 KST 밖 — CREATE INDEX 가 표 쓰기를 잠가 장중이면 relay 저널 기록기가 밀린다. 순서는 DB → relay.
-- 되돌리기(수동): DROP INDEX IF EXISTS public.idx_dma_journal_events_budget_sync; (합산은 느려질 뿐 결과는 같다)
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_dma_journal_events_budget_sync
  ON public.dma_journal_events (gateway, journal_epoch, account_no, seq)
  INCLUDE (realized_pnl_krw)
  WHERE notice_type = 'E';
