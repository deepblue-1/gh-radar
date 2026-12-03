import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import type { LaunchHeadRow, LaunchOpenArbFill, LaunchOrdersResponse, LaunchPieceQueue, LaunchPieceRow } from '@gh-radar/shared';

import { LaunchHeadCard, LaunchOrdersView, type LaunchOrdersViewProps } from '../launch-orders-tab';

/**
 * Phase 35 (35-06) — 주문 내역 탭 순수 렌더 `LaunchOrdersView` (D-12 · D-13 · D-02 · 채택 목업 변형 A).
 *
 * 잠그는 것: 16:00 카드 = 고른 서버 2장(LAUNCH_ORDER 순 · quick-261107-iep 서버별) · 서버 라벨 · 빈 카드 문구 · 학습 → 다음 오프셋 · 계좌 마스킹 없음 · 결과 알약 tone/토큰 ·
 * 09:00:30 전환 시 「발사」 · 「재전송」 열 · 「A 09:00:27 KRX→」 · 「09:00:30.046」(8자리 패딩) · 「고정 −245µs」 · null 칸 「—」 ·
 * 빈 상태 3종(이력 0 · 행 없는 날 → 최신 보기 · 오류 → 다시 시도). 값은 e2e 픽스처와 같은 꼴(합성 계좌 · 가짜 값).
 */

const M = '−';

function piece(over: Partial<LaunchPieceRow> & Pick<LaunchPieceRow, 'gateway' | 'market' | 'wire' | 'sent_rel_us' | 'result'>): LaunchPieceRow {
  return {
    trade_date: '20261026',
    profile: 'Q16',
    fire_exchange: 'KRX',
    fire_base: '16:00:00',
    side: null,
    queued_id: null,
    piece_idx: null,
    round: null,
    probe: null,
    order_no: null,
    result_code: null,
    accept_time: null,
    retry: null,
    abandoned: null,
    isin: null,
    price: null,
    qty: null,
    filled_qty: null,
    account: null,
    dma_user_id: null,
    source: 'backfill',
    journal_epoch: null,
    seq: null,
    gw_time_ms: null,
    stock_code: null,
    stock_name: null,
    ...over,
  };
}

function head(over: Partial<LaunchHeadRow> & Pick<LaunchHeadRow, 'gateway' | 'market'>): LaunchHeadRow {
  return {
    trade_date: '20261026',
    profile: 'Q16',
    fire_exchange: 'KRX',
    fire_base: '16:00:00',
    offset_used_us: null,
    fire_at_us: null,
    n_pieces: null,
    n_accepted: null,
    n_reject: null,
    n_other: null,
    first_accept_idx: null,
    retries: null,
    abandoned: null,
    gate_lo_us: null,
    gate_hi_us: null,
    nonmono: null,
    correction_before_us: null,
    correction_after_us: null,
    step_us: null,
    last_dir: null,
    bracketed: null,
    same_dir_run: null,
    reject_span_us: null,
    jump: null,
    one_way_us: null,
    rtt_min_us: null,
    next_offset_us: null,
    source: 'journal',
    journal_epoch: null,
    seq: null,
    gw_time_ms: null,
    ...over,
  };
}

const N = { profile: 'N', fire_exchange: 'NXT', fire_base: '09:00:30', queued_id: 'N' } as const;

const RESP: LaunchOrdersResponse = {
  dates: ['20261026', '20261023'],
  date: '20261026',
  heads: [
    head({ gateway: 'KB120', market: 'Q', offset_used_us: -332, correction_before_us: -146, correction_after_us: -151, step_us: 5, next_offset_us: -337 }),
    head({ gateway: 'KB120', market: 'Q', ...N, offset_used_us: -245, next_offset_us: -245 }),
  ],
  pieces: [
    piece({
      gateway: 'KB120', market: 'Q', wire: 0, queued_id: 'Q153015001', piece_idx: 0, round: 0, sent_rel_us: -332, result: '접수',
      isin: 'KR7005930003', stock_name: '삼성전자', stock_code: '005930', side: 'buy', price: 12680, qty: 150, filled_qty: 150,
      account: '1234567801', dma_user_id: 'e2e-user', order_no: '3404000288', accept_time: 155959999,
    }),
    piece({ gateway: 'KB120', market: 'Q', wire: 1, queued_id: 'Q153309001', piece_idx: 0, sent_rel_us: -330, result: '101' }),
    piece({ gateway: 'KB120', market: 'Q', wire: 2, queued_id: 'Q153343001', piece_idx: 0, sent_rel_us: -329, result: '기타' }),
    piece({ gateway: 'KYOBO119', market: 'Q', wire: 0, queued_id: 'Q153740001', piece_idx: 0, sent_rel_us: -521, result: '접수' }),
    piece({ gateway: 'KB120', market: 'Q', ...N, wire: 0, piece_idx: 0, sent_rel_us: -20148, result: '101', retry: 2, accept_time: 90030046 }),
    piece({ gateway: 'KB120', market: 'Q', ...N, wire: 1, piece_idx: 1, sent_rel_us: -20143, result: '101', retry: 1, accept_time: 90030007 }),
    piece({ gateway: 'KB120', market: 'Q', profile: 'A', fire_exchange: 'KRX', fire_base: '09:00:27', queued_id: 'A', wire: 0, piece_idx: 0, side: 'buy', sent_rel_us: -1200, result: '접수' }),
    piece({ gateway: 'KB120', market: 'Q', profile: 'A', fire_exchange: 'NXT', fire_base: '09:00:30', queued_id: 'A', wire: 0, piece_idx: 0, side: 'sell', sent_rel_us: -20139, result: '101' }),
  ],
};

function view(over: Partial<LaunchOrdersViewProps> = {}) {
  const props: LaunchOrdersViewProps = {
    resp: RESP,
    gw: 'KB120',
    fire: 'q16',
    d: null,
    onGoDate: vi.fn(),
    onFire: vi.fn(),
    onLatest: vi.fn(),
    onRetry: vi.fn(),
    ...over,
  };
  return { props, ...render(<LaunchOrdersView {...props} />) };
}

const cardsOf = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-slot="launch-head-card"]'));
const groupOf = (c: HTMLElement, gw: string, mk: string) =>
  c.querySelector<HTMLElement>(`[data-slot="launch-group"][data-gateway="${gw}"][data-market="${mk}"]`)!;

describe('LaunchOrdersView — 16:00 예약', () => {
  it('KB120 카드 2장(코스닥 → 코스피) · 빈 카드 문구 · 학습 → 다음 오프셋', () => {
    const { container } = view();
    const cards = cardsOf(container);
    expect(cards.map((c) => `${c.dataset.gateway}|${c.dataset.market}`)).toEqual(['KB120|Q', 'KB120|K']);
    expect(cards[1]).toHaveTextContent('KB120 코스피 · 이 날 발사 없음');
    expect(cards[0]).toHaveTextContent('3조각 · Q16');
    expect(cards[0]).toHaveTextContent(`학습 → 다음 오프셋${M}146 → ${M}151 · 다음 ${M}337µs (step 5)`);
    expect(cards[0]).not.toHaveTextContent('다음 발사 계획 첫 조각');
    expect(cards[0]).toHaveTextContent('접수 1101 1기타 1');
  });

  it('학습값 없는 Q16 머리(Phase 43 뒤 · next −350) → 「다음 발사 계획 첫 조각 · −350µs」 · 09:00:30 카드 무변경 (D-32)', () => {
    const resp: LaunchOrdersResponse = {
      ...RESP,
      heads: [head({ gateway: 'KB120', market: 'Q', offset_used_us: -350, next_offset_us: -350 }), RESP.heads[1]!],
    };
    const { container, unmount } = view({ resp });
    const card = cardsOf(container)[0]!;
    expect(card).toHaveTextContent(`다음 발사 계획 첫 조각${M}350µs`);
    expect(card).not.toHaveTextContent('학습 → 다음 오프셋');
    unmount();

    const { container: n } = view({ resp, fire: 'n0930' });
    const nCard = cardsOf(n)[0]!;
    expect(nCard).toHaveTextContent(`다음 오프셋고정 ${M}245µs`);
    expect(nCard).not.toHaveTextContent('다음 발사 계획 첫 조각');
  });

  it('조각 표 — 계좌 그대로 · 접수 시각 · 결과 알약 tone/토큰 · null 칸 「—」', () => {
    const { container } = view();
    const table = groupOf(container, 'KB120', 'Q');
    expect(table).toHaveTextContent('KB120 코스닥3조각 · wire 순');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('1234567801');
    expect(rows[0]).toHaveTextContent('e2e-user');
    expect(rows[0]).toHaveTextContent('15:59:59.999');
    expect(rows[0]).toHaveTextContent('Q153015001 · j0 · R0');
    expect(rows[0]).toHaveTextContent('매수');
    expect(rows[0]).toHaveTextContent('12,680');
    expect(rows[0]).toHaveTextContent('150/150');
    const pills = table.querySelectorAll<HTMLElement>('[data-slot="launch-result"]');
    expect(Array.from(pills).map((p) => p.dataset.tone)).toEqual(['ok', 'bad', 'other']);
    expect(pills[0]!.className).toContain('--launch-ok');
    expect(pills[1]!.className).toContain('--launch-bad');
    expect(pills[2]!.className).toContain('--launch-other');
    const nullCells = within(rows[1]!).getAllByText('—');
    expect(nullCells.length).toBeGreaterThanOrEqual(7);
    expect(within(table).queryByRole('columnheader', { name: '발사' })).toBeNull();
  });
});

describe('LaunchOrdersView — 09:00:30 개장차익', () => {
  it('발사 · 재전송 열 · 두 다리 · 8자리 패딩 · 고정 다음 오프셋', () => {
    const { container } = view({ fire: 'n0930' });
    const table = groupOf(container, 'KB120', 'Q');
    expect(within(table).getByRole('columnheader', { name: '발사' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: '재전송' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: '키 · idx' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('A 09:00:27 KRX→');
    expect(rows[1]).toHaveTextContent('A NXT');
    expect(rows[1]).toHaveTextContent('매도');
    expect(rows[2]).toHaveTextContent('N NXT');
    expect(rows[2]).toHaveTextContent('09:00:30.046');
    expect(rows[2]).toHaveTextContent('N · idx0');
    const card = cardsOf(container)[0]!;
    expect(card).toHaveTextContent('4조각 · N·A');
    expect(card).toHaveTextContent(`고정 ${M}245µs`);
    expect(card).toHaveTextContent('재전송3회');
    expect(card).toHaveTextContent('거부 3');
    expect(cardsOf(container)[1]).toHaveTextContent('KB120 코스피 · 이 날 발사 없음');
  });

  it('교보119 의 09:00:30 은 그 날 발사 없음 — 빈 카드 2장 · 묶음 0', () => {
    const { container } = view({ fire: 'n0930', gw: 'KYOBO119' });
    expect(cardsOf(container).map((c) => c.textContent)).toEqual([
      '교보119 코스닥 · 이 날 발사 없음',
      '교보119 코스피 · 이 날 발사 없음',
    ]);
    expect(container.querySelectorAll('[data-slot="launch-group"]')).toHaveLength(0);
  });
});

describe('LaunchOrdersView — 서버별(quick-261107-iep · 기존 기록 보존)', () => {
  it('KB120 — 카드 · 묶음은 KB120 만 · 교보 조각은 없다', () => {
    const { container } = view();
    expect(container.querySelectorAll('[data-slot="launch-group"]')).toHaveLength(1);
    expect(groupOf(container, 'KB120', 'Q')).not.toBeNull();
    expect(container.querySelector('[data-gateway="KYOBO119"]')).toBeNull();
  });

  it('KYOBO119 — 옛 교보 기록이 교보119 칩에서 그대로(카드 1조각 · 묶음) · 코스피 빈 카드', () => {
    const { container } = view({ gw: 'KYOBO119' });
    const cards = cardsOf(container);
    expect(cards.map((c) => `${c.dataset.gateway}|${c.dataset.market}`)).toEqual(['KYOBO119|Q', 'KYOBO119|K']);
    expect(cards[0]).toHaveTextContent('교보119 코스닥1조각 · Q16');
    expect(cards[0]).toHaveTextContent('접수 1101 0기타 0');
    expect(cards[1]).toHaveTextContent('교보119 코스피 · 이 날 발사 없음');
    const groups = Array.from(container.querySelectorAll<HTMLElement>('[data-slot="launch-group"]'));
    expect(groups.map((g) => `${g.dataset.gateway}|${g.dataset.market}`)).toEqual(['KYOBO119|Q']);
    expect(groups[0]).toHaveTextContent('교보119 코스닥1조각 · wire 순');
    expect(within(groups[0]!).getAllByRole('row').slice(1)[0]).toHaveTextContent('Q153740001 · j0');
  });

  it('KYOBO112 — 빈 카드 2장 · 묶음 0 · 「이 날은 발사가 없어요」 아님(그 날 다른 서버 발사가 있다)', () => {
    const { container } = view({ gw: 'KYOBO112' });
    expect(cardsOf(container).map((c) => c.textContent)).toEqual([
      '교보112 코스닥 · 이 날 발사 없음',
      '교보112 코스피 · 이 날 발사 없음',
    ]);
    expect(cardsOf(container).every((c) => c.dataset.empty === 'true')).toBe(true);
    expect(container.querySelectorAll('[data-slot="launch-group"]')).toHaveLength(0);
    expect(screen.queryByText('이 날은 발사가 없어요')).toBeNull();
  });

  it('출처 배지 없음 · 컨트롤 줄 = 날짜 알약 → 발사 세그먼트 두 칸', () => {
    const { container } = view({ fire: 'n0930', gw: 'KYOBO112' });
    expect(container.querySelector('[data-slot="launch-source"]')).toBeNull();
    const controls = container.querySelector<HTMLElement>('[data-slot="launch-controls"]')!;
    expect(Array.from(controls.children).map((c) => c.getAttribute('data-slot'))).toEqual(['limitup-date-nav', 'launch-fire-seg']);
  });

  it('날짜 내비는 서버와 무관하게 응답 날짜 목록 그대로', () => {
    const { props } = view({ gw: 'KYOBO112', d: '20261026' });
    // 응답 dates = [20261026, 20261023] — 그 서버 발사가 없어도 이전 날(10/23)로 갈 수 있다(서버별로 좁히지 않는다).
    fireEvent.click(screen.getByRole('button', { name: '이전 보고서' }));
    expect(props.onGoDate).toHaveBeenCalledWith('20261023');
  });
});

describe('LaunchOrdersView — 레지스트리 서버(quick-261203-che · KB117)', () => {
  /** RESP 의 KB120 을 KB117 로 바꾸고 KB117 코스피 16:00 조각 하나를 더한 응답(LAUNCH_ORDER 밖 서버). */
  const KB117_RESP: LaunchOrdersResponse = {
    ...RESP,
    heads: RESP.heads.map((h) => (h.gateway === 'KB120' ? { ...h, gateway: 'KB117' } : h)),
    pieces: [
      piece({ gateway: 'KB117', market: 'K', wire: 0, queued_id: 'K160000001', piece_idx: 0, sent_rel_us: -310, result: '접수' }),
      ...RESP.pieces.map((p) => (p.gateway === 'KB120' ? { ...p, gateway: 'KB117' } : p)),
    ],
  };

  it('gw=KB117 → 16:00 카드 2장 코스닥 → 코스피 · 서버 라벨 KB117 · 묶음도 코스닥 → 코스피', () => {
    const { container } = view({ resp: KB117_RESP, gw: 'KB117' });
    const cards = cardsOf(container);
    expect(cards.map((c) => `${c.dataset.gateway}|${c.dataset.market}`)).toEqual(['KB117|Q', 'KB117|K']);
    expect(cards[0]).toHaveTextContent('KB117 코스닥');
    expect(cards[0]).toHaveTextContent('3조각 · Q16');
    expect(cards[1]).toHaveTextContent('KB117 코스피');
    expect(cards[1]).toHaveTextContent('1조각 · Q16');
    const groups = Array.from(container.querySelectorAll<HTMLElement>('[data-slot="launch-group"]'));
    expect(groups.map((g) => `${g.dataset.gateway}|${g.dataset.market}`)).toEqual(['KB117|Q', 'KB117|K']);
    expect(container.querySelector('[data-gateway="KYOBO119"]')).toBeNull();
  });
});

describe('LaunchOrdersView — 빈 상태 · 오류', () => {
  it('dates [] → 이력 0 문구', () => {
    view({ resp: { dates: [], date: null, heads: [], pieces: [] } });
    expect(screen.getByText('아직 적재된 발사가 없어요 · 첫 적재는 16:00:01')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="launch-head-card"]')).toHaveLength(0);
  });

  it('행 없는 날 → 「이 날은 발사가 없어요」 + 최신 보기', () => {
    const { props } = view({ d: '20261024', resp: { dates: RESP.dates, date: '20261024', heads: [], pieces: [] } });
    expect(screen.getByText('이 날은 발사가 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '최신 보기' }));
    expect(props.onLatest).toHaveBeenCalledTimes(1);
  });

  it('오류 → 「발사 기록을 불러오지 못했어요」 + 다시 시도', () => {
    const { props } = view({ status: 'error', resp: null });
    expect(screen.getByRole('alert')).toHaveTextContent('발사 기록을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('세그먼트 글자는 짧게 「16:00」 · 「09:00:30」 · title · aria-label 은 전체 이름', () => {
    const { container } = view();
    const btns = Array.from(container.querySelectorAll<HTMLElement>('[data-slot="launch-fire-seg"] button'));
    // quick-261125-c2i — 끝에 08:30(G2) 칸이 붙는다(앞 두 칸은 그대로).
    expect(btns.map((b) => b.textContent)).toEqual(['16:00', '09:00:30', '08:30']);
    expect(btns.map((b) => b.getAttribute('title'))).toEqual(['16:00 예약', '09:00:30 개장차익', '08:30 시간외종가']);
    expect(btns.map((b) => b.getAttribute('aria-label'))).toEqual(['16:00 예약', '09:00:30 개장차익', '08:30 시간외종가']);
  });

  it('세그먼트 → onFire', () => {
    const { props } = view();
    fireEvent.click(screen.getByRole('button', { name: '09:00:30 개장차익' }));
    expect(props.onFire).toHaveBeenCalledWith('n0930');
  });
});

describe('LaunchHeadCard — 탐침 표기(35 IN-02)', () => {
  const model = {
    gateway: 'KB120',
    market: 'Q',
    title: 'KB120 코스닥',
    count: 10,
    counts: { ok: 3, bad: 7, other: 0 },
    probes: 3,
    badLabel: '101',
    offset: `${M}332µs`,
    fire: 'q16',
    gate: `${M}360 ~ ${M}350`,
    learnLabel: '다음 발사 계획 첫 조각',
    learn: '—',
  } as const;

  it('실조각 수 + 「· 탐침 n」 따로 · 탐침 0 이면 없음', () => {
    const { container, rerender } = render(<LaunchHeadCard gateway="KB120" market="Q" model={model} />);
    expect(container).toHaveTextContent('10조각 · Q16 · 탐침 3');
    rerender(<LaunchHeadCard gateway="KB120" market="Q" model={{ ...model, probes: 0 }} />);
    expect(container.querySelector('[data-slot="launch-card-probes"]')).toBeNull();
    expect(container).toHaveTextContent('10조각 · Q16');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261103-pei — 대기열 열(목업 027 변형 A)
// ─────────────────────────────────────────────────────────────────────────────

const QV = (over: Partial<LaunchPieceQueue>): LaunchPieceQueue => ({
  kind: 'queue',
  matched: true,
  rank: null,
  ahead_n: null,
  ahead_qty: null,
  ahead_amt: null,
  end_state: null,
  end_n: null,
  end_qty: null,
  end_amt: null,
  fill_qty: null,
  fill_px_min: null,
  fill_px_max: null,
  order_est: false,
  ...over,
});

describe('LaunchOrdersView — 대기열 열(quick-261103-pei)', () => {
  const Q16_ROWS: LaunchPieceRow[] = [
    piece({
      gateway: 'KB120', market: 'Q', wire: 0, sent_rel_us: -332, result: '접수', qty: 16666,
      queue: QV({ rank: 9, ahead_qty: 68808, ahead_amt: 177_180_600, end_state: 'open', end_n: 4, end_qty: 30560, end_amt: 78_692_000 }),
    }),
    piece({
      gateway: 'KB120', market: 'Q', wire: 1, sent_rel_us: -330, result: '접수', qty: 7766,
      queue: QV({ rank: 20, ahead_qty: 177272, ahead_amt: 456_475_400, end_state: 'cancelled' }),
    }),
    piece({ gateway: 'KB120', market: 'Q', wire: 2, sent_rel_us: -329, result: '101', queue: null }),
    piece({ gateway: 'KB120', market: 'Q', wire: 3, sent_rel_us: -328, result: '접수' }), // 옛 RPC — queue 키 없음
  ];

  it('16:00 — 머리글 「대기열 (접수 때 · 마감 때)」 이 주문번호 뒤 마지막 · 두 줄 · 추정 줄 var(--vi) · 값 없으면 「—」', () => {
    const { container } = view({ resp: { ...RESP, heads: [], pieces: Q16_ROWS } });
    const table = groupOf(container, 'KB120', 'Q');
    const heads = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads.slice(-2)).toEqual(['주문번호', '대기열 (접수 때 · 마감 때)']);
    const cells = Array.from(table.querySelectorAll<HTMLElement>('[data-slot="launch-queue-cell"]'));
    expect(cells).toHaveLength(4);
    expect(cells[0]).toHaveTextContent('9번째 · 앞 68,808주 · 1.77억마감 앞 4건 · 30,560주 · 7,869만 (추정)');
    const sub0 = cells[0]!.querySelector<HTMLElement>('[data-slot="launch-queue-sub"]')!;
    expect(sub0.className).toContain('text-[var(--vi)]');
    expect(cells[1]).toHaveTextContent('20번째 · 앞 177,272주 · 4.56억마감 — 취소됨');
    expect(cells[1]!.querySelector<HTMLElement>('[data-slot="launch-queue-sub"]')!.className).toContain('--muted-fg');
    expect(cells[2]).toHaveTextContent(/^—$/);
    expect(cells[3]).toHaveTextContent(/^—$/);
  });

  it('09:00:30 — 머리글 「체결 순번」 · 체결 / 미체결(빨강) 두 줄', () => {
    const rows: LaunchPieceRow[] = [
      piece({
        gateway: 'KB120', market: 'Q', ...N, wire: 1, sent_rel_us: -20143, result: '접수', qty: 20,
        queue: QV({ kind: 'run', rank: 2, ahead_n: 1, ahead_qty: 2, ahead_amt: 318_000, fill_qty: 18, fill_px_min: 159_300, fill_px_max: 160_100 }),
      }),
      piece({
        gateway: 'KB120', market: 'Q', ...N, wire: 2, sent_rel_us: -20140, result: '접수', qty: 22,
        queue: QV({ kind: 'run', rank: null, ahead_n: 1, ahead_qty: 4861, ahead_amt: 1_081_572_500, fill_qty: 0 }),
      }),
    ];
    const { container } = view({ resp: { ...RESP, heads: [], pieces: rows }, fire: 'n0930' });
    const table = groupOf(container, 'KB120', 'Q');
    expect(within(table).getAllByRole('columnheader').at(-1)).toHaveTextContent('체결 순번');
    const cells = Array.from(table.querySelectorAll<HTMLElement>('[data-slot="launch-queue-cell"]'));
    expect(cells[0]).toHaveTextContent('2번째 체결 · 앞 2주 · 32만체결 18/20 @ 159,300~160,100');
    expect(cells[1]).toHaveTextContent('미체결 · 앞선 1건이 한도 안 4,861주 · 10.82억 가져감적어도 2번째 이후');
    expect(cells[1]!.querySelector('b')!.className).toContain('--launch-bad');
  });
});

describe('LaunchOrdersView — 09:00:30 개장차익 손익(quick-261112-tlw)', () => {
  const DOOSAN = { isin: 'KR7034020008', stock_code: '034020', stock_name: '두산에너빌리티' };
  const EUGENE = { isin: 'KR7084370002', stock_code: '084370', stock_name: '유진테크' };
  const ASTERA = { isin: 'KR7450950008', stock_code: '450950', stock_name: '아스테라시스' };

  const fill = (over: Partial<LaunchOpenArbFill>): LaunchOpenArbFill => ({
    gateway: 'KB120',
    account: 'ACC-KB',
    dma_user_id: 'ezmesya',
    isin: 'KR7TLW000001',
    stock_code: null,
    stock_name: null,
    side: 'B',
    exchange: 'KRX',
    price: 1000,
    qty: 1,
    ...over,
  });

  const FILLS: LaunchOpenArbFill[] = [
    fill({ ...DOOSAN, side: 'B', exchange: 'KRX', price: 46_600, qty: 500 }),
    fill({ ...EUGENE, side: 'B', exchange: 'KRX', price: 81_213, qty: 328 }),
    fill({ ...DOOSAN, side: 'B', exchange: 'KRX', price: 46_680, qty: 571 }),
    fill({ ...ASTERA, side: 'B', exchange: 'NXT', price: 4_985, qty: 1_618 }),
    fill({ ...DOOSAN, side: 'S', exchange: 'NXT', price: 47_100, qty: 1_071 }),
    fill({ ...EUGENE, side: 'S', exchange: 'NXT', price: 80_100, qty: 200 }),
    fill({ ...EUGENE, side: 'S', exchange: 'NXT', price: 80_069, qty: 128 }),
    fill({ ...ASTERA, side: 'S', exchange: 'KRX', price: 5_110, qty: 1_443 }),
    fill({ isin: 'KR7UNKNOWN01', side: 'B', exchange: 'NXT', price: 1_000, qty: 10 }),
    fill({ gateway: 'KYOBO119', account: 'ACC-KY', isin: 'KR7TLW000042', side: 'B', price: 10_000, qty: 42 }),
  ];

  const A27 = { profile: 'A', fire_exchange: 'KRX', fire_base: '09:00:27', queued_id: 'A' } as const;
  const PIECES: LaunchPieceRow[] = [
    piece({ gateway: 'KB120', market: 'Q', ...A27, wire: 0, side: 'buy', sent_rel_us: -1200, result: '접수', ...EUGENE }),
    piece({ gateway: 'KB120', market: 'Q', ...N, wire: 0, side: 'buy', sent_rel_us: -20148, result: '접수', ...ASTERA }),
    piece({ gateway: 'KB120', market: 'K', ...A27, wire: 0, side: 'buy', sent_rel_us: -1200, result: '접수', ...DOOSAN }),
  ];

  const PNL_RESP: LaunchOrdersResponse = { ...RESP, heads: [], pieces: PIECES, fills: FILLS };
  const slots = (el: Element) =>
    Array.from(el.querySelectorAll<HTMLElement>('[data-slot]'))
      .filter((n) => n.parentElement === el)
      .map((n) => n.dataset.slot);

  it('묶음 순서 = [시장 모름(서버 이름만 · 손익 표만), 코스닥, 코스피]', () => {
    const { container } = view({ resp: PNL_RESP, fire: 'n0930' });
    const groups = Array.from(container.querySelectorAll<HTMLElement>('[data-slot="launch-group"]'));
    expect(groups.map((g) => g.dataset.market ?? '-')).toEqual(['-', 'Q', 'K']);
    const unknown = groups[0]!;
    expect(unknown.dataset.pnlOnly).toBe('true');
    expect(unknown.querySelector('h2')!.textContent).toBe('KB120');
    expect(unknown.querySelector('[data-slot="launch-pieces"]')).toBeNull();
    const rows = unknown.querySelectorAll('[data-slot="launch-pnl-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('KR7UNKNOWN01');
  });

  it('코스닥 묶음 — 소제목 · 손익 표 · 소제목 · 조각 표 순 · 열 · 줄 · 합계 · title', () => {
    const { container } = view({ resp: PNL_RESP, fire: 'n0930' });
    const g = groupOf(container, 'KB120', 'Q');
    expect(slots(g)).toEqual(['launch-sub', 'launch-pnl', 'launch-sub', 'launch-pieces']);
    const subs = g.querySelectorAll('[data-slot="launch-sub"]');
    expect(subs[0]).toHaveTextContent('종목별 손익');
    expect(subs[1]).toHaveTextContent('주문');

    const pnl = g.querySelector<HTMLElement>('[data-slot="launch-pnl"]')!;
    expect(pnl.className).toContain('min-w-0');
    expect(pnl.className).toContain('overflow-x-auto');
    expect(within(pnl).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      '종목', '손익', '잔여', '방향', '매수 체결', '매도 체결', '계좌', '사용자',
    ]);
    expect(within(pnl).getByRole('columnheader', { name: '손익' }).getAttribute('title')).toContain('0.22%');
    expect(within(pnl).getByRole('columnheader', { name: '잔여' }).getAttribute('title')).toContain('자동으로 팔지 못하고');

    const rows = Array.from(pnl.querySelectorAll<HTMLElement>('[data-slot="launch-pnl-row"]'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('유진테크');
    expect(rows[0]).toHaveTextContent('084370');
    const v0 = rows[0]!.querySelector<HTMLElement>('[data-slot="launch-pnl-value"]')!;
    expect(v0.textContent).toBe(`${M}427,228`);
    expect(v0.className).toContain('--down');
    expect(rows[0]!.querySelector('[data-slot="launch-pnl-resid"]')).toBeNull();
    const c0 = rows[0]!.querySelectorAll('td');
    expect(c0[2]!.textContent).toBe('0');
    expect(c0[3]!.textContent).toBe('KRX 매수 → NXT 매도');
    expect(c0[4]!.textContent).toBe('328주 · 평균 81,213');
    expect(c0[5]!.textContent).toBe('328주 · 평균 80,088');
    expect(c0[6]!.textContent).toBe('ACC-KB');
    expect(c0[7]!.textContent).toBe('ezmesya');

    expect(rows[1]).toHaveTextContent('아스테라시스');
    const v1 = rows[1]!.querySelector<HTMLElement>('[data-slot="launch-pnl-value"]')!;
    expect(v1.textContent).toBe('+164,352');
    expect(v1.className).toContain('--up');
    const resid = rows[1]!.querySelector<HTMLElement>('[data-slot="launch-pnl-resid"]')!;
    expect(resid.textContent).toBe('175주');
    expect(resid.className).toContain('--vi');
    expect(rows[1]!.querySelectorAll('td')[3]!.textContent).toBe('NXT 매수 → KRX 매도');

    const total = pnl.querySelector<HTMLElement>('[data-slot="launch-pnl-total"]')!;
    expect(total).toHaveTextContent('합계');
    expect(total.querySelector('[data-slot="launch-pnl-value"]')!.textContent).toBe(`${M}262,876`);

    const pieces = g.querySelector<HTMLElement>('[data-slot="launch-pieces"]')!;
    expect(within(pieces).getAllByRole('row').slice(1)).toHaveLength(2);
  });

  it('머리 카드 「손익」 줄 — 그 시장 합 · 종목 수 · 잔여 종목 수', () => {
    const { container } = view({ resp: PNL_RESP, fire: 'n0930' });
    const [q, k] = cardsOf(container);
    expect(q).toHaveTextContent(`손익${M}262,876원 · 2종목 · 잔여 1`);
    expect(k).toHaveTextContent('손익+379,382원 · 1종목');
    expect(k).not.toHaveTextContent('잔여');
    expect(q!.querySelector<HTMLElement>('[data-slot="launch-card-pnl"]')!.className).toContain('--down');
  });

  it('fills [] → 손익 표 · 소제목 없음 · 발사 있는 카드 「손익—」', () => {
    const { container } = view({ resp: { ...PNL_RESP, fills: [] }, fire: 'n0930' });
    expect(container.querySelectorAll('[data-slot="launch-pnl"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-slot="launch-sub"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-pnl-only]')).toHaveLength(0);
    expect(cardsOf(container)[0]).toHaveTextContent('손익—');
  });

  it('fills 키 없는 옛 응답 → 손익 표 · 카드 「손익」 없음(지금 화면 그대로)', () => {
    const { fills: _drop, ...old } = PNL_RESP;
    void _drop;
    const { container } = view({ resp: old, fire: 'n0930' });
    expect(container.querySelectorAll('[data-slot="launch-pnl"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-slot="launch-sub"]')).toHaveLength(0);
    for (const c of cardsOf(container)) expect(c).not.toHaveTextContent('손익');
  });

  it('16:00 은 fills 가 있어도 무변경', () => {
    const { container } = view({ resp: { ...RESP, fills: FILLS }, fire: 'q16' });
    expect(container.querySelectorAll('[data-slot="launch-pnl"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-slot="launch-sub"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-pnl-only]')).toHaveLength(0);
    for (const c of cardsOf(container)) expect(c).not.toHaveTextContent('손익');
  });
});

describe('LaunchOrdersView — 08:30 시간외종가(quick-261125-c2i)', () => {
  const G2 = { profile: 'G2', fire_exchange: 'KRX', fire_base: '08:30:00' } as const;
  const resp: LaunchOrdersResponse = {
    ...RESP,
    heads: [
      ...RESP.heads,
      head({ gateway: 'KB120', market: 'K', ...G2, offset_used_us: 12000, gate_lo_us: 11000, gate_hi_us: 12000, next_offset_us: 12000 }),
    ],
    pieces: [
      ...RESP.pieces,
      piece({ gateway: 'KB120', market: 'K', ...G2, wire: 0, queued_id: 'Q083000001', piece_idx: 0, round: 0, sent_rel_us: 12000, result: '접수', accept_time: 83000004 }),
      piece({ gateway: 'KB120', market: 'K', ...G2, wire: 1, queued_id: 'Q083000002', piece_idx: 0, round: 0, sent_rel_us: 11000, result: '101' }),
    ],
  };

  it('세그먼트 08:30 버튼 — data-fire g0830 · 글자 08:30 · aria-label 08:30 시간외종가 · 클릭 → onFire("g0830") · 기존 두 칸 순서 유지', () => {
    const { container, props } = view({ resp });
    const btns = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-slot="launch-fire-seg"] button'));
    expect(btns.map((b) => b.dataset.fire)).toEqual(['q16', 'n0930', 'g0830']);
    const g = btns[2]!;
    expect(g.textContent).toBe('08:30');
    expect(g.getAttribute('aria-label')).toBe('08:30 시간외종가');
    fireEvent.click(g);
    expect(props.onFire).toHaveBeenCalledWith('g0830');
  });

  it('g0830 → G2 조각만 표에 · 예약 꼴 열 머리 · 카드 작은 글자 G2 · 경계 · 학습 줄', () => {
    const { container } = view({ resp, fire: 'g0830' });
    const table = groupOf(container, 'KB120', 'K');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Q083000001 · j0 · R0');
    expect(rows[0]).toHaveTextContent('08:30:00.004');
    expect(within(table).getByRole('columnheader', { name: '예약 · 조각 · 라운드' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: '접수 시각' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: '발사' })).toBeNull();
    expect(groupOf(container, 'KB120', 'Q')).toBeNull();
    const card = cardsOf(container).find((c) => c.dataset.market === 'K')!;
    expect(card).toHaveTextContent('2조각 · G2');
    expect(card).toHaveTextContent('경계+11,000 ~ +12,000');
    expect(card).toHaveTextContent('다음 발사 계획 첫 조각+12,000µs');
    expect(card).toHaveTextContent('접수 1101 1');
  });
});
