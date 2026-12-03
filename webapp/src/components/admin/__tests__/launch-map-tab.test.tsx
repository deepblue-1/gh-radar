import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type {
  LaunchHeadRow,
  LaunchMapPiece,
  LaunchMapResponse,
  LaunchPlanChangeRow,
  LaunchPlanResponse,
  LaunchPlanServer,
  LaunchTailProbe,
  LaunchTailProbeChangeRow,
} from '@gh-radar/shared';

import { ApiClientError } from '@/lib/api';
import { fetchLaunchMap, fetchLaunchPlan, saveLaunchPlan, saveLaunchTailProbe } from '@/lib/launch-api';

import { LaunchMapTab, LaunchMapView, type LaunchMapViewProps } from '../launch-map-tab';

// LaunchMapTab(받기 · 저장) 블록만 쓴다 — LaunchMapView 는 API 를 부르지 않는다.
vi.mock('@/lib/launch-api', () => ({
  fetchLaunchMap: vi.fn(),
  fetchLaunchPlan: vi.fn(),
  saveLaunchPlan: vi.fn(),
  saveLaunchTailProbe: vi.fn(),
}));

/**
 * Phase 35 (35-08) — 경계 지도 탭 순수 렌더 `LaunchMapView` (D-15 ~ D-18 · 채택 목업 프리셋 칩 · 09:00:30 합패널).
 *
 * 입력 = shared 픽스처(gh-trade 첨부 pieces.json 사본)를 지도 조각으로 옮긴 「전체」 응답 + 첨부 NEXT 머리(합성).
 * 잠그는 것: 칩 3개 · 선택 칩 · 범위 글 없음(quick-261107-jhk) · 요약 카드 · 패널 = 고른 서버 2개(quick-261107-iep 서버별 · 서버 라벨) · 범례(16:00 / 09:00:30 · 구분 없음(백필)) ·
 * 마름모 1 · 빈 상태 · 빈 패널 · 다음 오프셋 없음 「—」 · 오류 · 칩/세그먼트 콜백.
 */

const M = '−';

interface AttachRow {
  date: string;
  broker: string;
  market: string;
  wire: number;
  j: number;
  rel: number;
  result: string;
}

const RAW = JSON.parse(
  readFileSync(
    path.resolve(__dirname, '../../../../../packages/shared/src/__fixtures__/launch-pieces-1012-1026.json'),
    'utf8',
  ),
) as AttachRow[];

const GATEWAY: Record<string, string> = { KB: 'KB120', 교보: 'KYOBO119' };
const MARKET: Record<string, string> = { 코스피: 'K', 코스닥: 'Q' };

const Q16_PIECES: LaunchMapPiece[] = RAW.map((r) => ({
  trade_date: r.date.replaceAll('-', ''),
  gateway: GATEWAY[r.broker]!,
  market: MARKET[r.market]!,
  profile: 'Q16',
  fire_exchange: 'KRX',
  side: null,
  wire: r.wire,
  piece_idx: r.j,
  sent_rel_us: r.rel,
  result: r.result,
  retry: null,
}));

const DAYS = [...new Set(Q16_PIECES.map((p) => p.trade_date))].sort().reverse();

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
    source: 'backfill',
    journal_epoch: null,
    seq: null,
    gw_time_ms: null,
    ...over,
  };
}

const Q16_HEADS: LaunchHeadRow[] = [
  head({ gateway: 'KB120', market: 'Q', next_offset_us: -337 }),
  head({ gateway: 'KB120', market: 'K', next_offset_us: -285 }),
  head({ gateway: 'KYOBO119', market: 'Q', next_offset_us: -526 }),
  head({ gateway: 'KYOBO119', market: 'K', next_offset_us: -400 }),
];

const Q16_ALL: LaunchMapResponse = { days: DAYS, heads: Q16_HEADS, pieces: Q16_PIECES };

function nPiece(over: Partial<LaunchMapPiece> & Pick<LaunchMapPiece, 'gateway' | 'market' | 'wire' | 'sent_rel_us' | 'result'>): LaunchMapPiece {
  return {
    trade_date: '20261026',
    profile: 'N',
    fire_exchange: 'NXT',
    side: 'buy',
    piece_idx: over.wire,
    retry: 0,
    ...over,
  };
}

const N_HEAD = { profile: 'N', fire_exchange: 'NXT', fire_base: '09:00:30' } as const;

/** 10/26 09:00:30 — KB 코스닥 N 3 + A 매도 1 · 교보 코스닥 N 2(교보 코스피 · KB 코스피 조각 없음). */
function n0930(side: string | null = 'buy'): LaunchMapResponse {
  return {
    days: ['20261026'],
    heads: [
      head({ ...N_HEAD, gateway: 'KB120', market: 'Q', next_offset_us: -245 }),
      head({ ...N_HEAD, gateway: 'KYOBO119', market: 'Q', next_offset_us: -200 }),
    ],
    pieces: [
      nPiece({ gateway: 'KB120', market: 'Q', wire: 0, sent_rel_us: -20148, result: '101', retry: 2, side }),
      nPiece({ gateway: 'KB120', market: 'Q', wire: 1, sent_rel_us: -20143, result: '101', side }),
      nPiece({ gateway: 'KB120', market: 'Q', wire: 2, sent_rel_us: -20141, result: '101', side }),
      nPiece({ gateway: 'KB120', market: 'Q', profile: 'A', wire: 0, side: 'sell', sent_rel_us: -20139, result: '101' }),
      nPiece({ gateway: 'KYOBO119', market: 'Q', wire: 0, sent_rel_us: -20149, result: '기타', side }),
      nPiece({ gateway: 'KYOBO119', market: 'Q', wire: 1, sent_rel_us: -20140, result: '기타', side }),
    ],
  };
}

function view(over: Partial<LaunchMapViewProps> = {}) {
  const props: LaunchMapViewProps = {
    resp: Q16_ALL,
    gw: 'KB120',
    fire: 'q16',
    range: 'all',
    onFire: vi.fn(),
    onRange: vi.fn(),
    ...over,
  };
  const r = render(<LaunchMapView {...props} />);
  return { ...r, props };
}

const slots = (c: HTMLElement, slot: string) => Array.from(c.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`));
const one = (c: HTMLElement, sel: string) => c.querySelector<HTMLElement>(sel)!;

describe('LaunchMapView — 16:00 「전체」', () => {
  it('칩 3개 · 「전체」 선택 · 범위 글 없음 · 컨트롤 줄 = 범위 칩 → 발사 세그먼트', () => {
    const { container } = view();
    const chips = within(one(container, '[data-slot="launch-range"]')).getAllByRole('button');
    expect(chips.map((b) => b.textContent)).toEqual(['최근 10일', '20일', '전체']);
    expect(chips.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
    expect(container.querySelector('[data-slot="launch-range-text"]')).toBeNull();
    const controls = one(container, '[data-slot="launch-controls"]');
    expect(Array.from(controls.children).map((c) => c.getAttribute('data-slot'))).toEqual(['launch-range', 'launch-fire-seg']);
  });

  it('발사 세그먼트 08:30 은 비활성(증권사 예약 주문 사용 · 261127) — 16:00 · 09:00:30 만 고른다', () => {
    const onFire = vi.fn();
    const { container } = view({ onFire });
    const btn = (f: string) => one(container, `[data-slot="launch-fire-seg"] [data-fire="${f}"]`) as HTMLButtonElement;
    expect(btn('g0830').disabled).toBe(true);
    expect(btn('g0830').title).toBe('08:30 은 증권사 예약 주문을 써요 — 경계 지도 없음');
    expect(btn('q16').disabled).toBe(false);
    expect(btn('n0930').disabled).toBe(false);
    fireEvent.click(btn('g0830'));
    expect(onFire).not.toHaveBeenCalled();
    fireEvent.click(btn('n0930'));
    expect(onFire).toHaveBeenCalledWith('n0930');
  });

  it('시작 · 끝 날짜 입력이 없다(프리셋 칩만)', () => {
    const { container } = view();
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });

  it('KB120 요약 카드 2장(코스닥 → 코스피) · KB120 코스닥 = 10일 · −347 · −322 · −337', () => {
    const { container } = view();
    const kpis = slots(container, 'launch-kpi');
    expect(kpis.map((k) => `${k.dataset.gateway}|${k.dataset.market}`)).toEqual(['KB120|Q', 'KB120|K']);
    const kb = kpis[0]!;
    expect(kb.textContent).toContain('KB120 코스닥 · 10일');
    expect(one(kb, '[data-kpi="min-accept"]').textContent).toBe(`${M}347µs`);
    expect(one(kb, '[data-kpi="max-reject"]').textContent).toBe(`${M}322µs`);
    expect(one(kb, '[data-kpi="next"]').textContent).toBe(`${M}337µs`);
  });

  it('KB120 패널 2개 · 16:00 범례 · 푸터', () => {
    const { container } = view();
    expect(slots(container, 'launch-panel').map((p) => `${p.dataset.gateway}|${p.dataset.market}`)).toEqual([
      'KB120|Q',
      'KB120|K',
    ]);
    const legend = one(container, '[data-slot="launch-legend"]');
    expect(legend.textContent).toContain('101 거부(너무 이름)');
    expect(legend.textContent).not.toContain('마름모');
    expect(one(container, '[data-slot="launch-foot"]').textContent).toContain('조각 간격은 10/12부터');
  });

  it('오른쪽 끝 눈금 글은 오른쪽 맞춤 — SVG 밖으로 잘리지 않는다(09:00:30 「−20,136」)', () => {
    // 머리 없음 = 점선 없음 — 축이 점(−20,1xx)만 담아 끝 눈금이 −20,136(머리 −245 가 있으면 축이 그 값까지 넓어진다 · quick-261125-lju).
    const { container } = view({ resp: { ...n0930(), heads: [] }, fire: 'n0930', range: '10d' });
    const edge = Array.from(container.querySelectorAll('[data-slot="launch-ticks"] text')).filter(
      (t) => Number(t.getAttribute('x')) > 640 - 14 - 24,
    );
    expect(edge.length).toBeGreaterThan(0);
    for (const t of edge) expect(t.getAttribute('text-anchor')).toBe('end');
  });

  it('다음 오프셋 머리가 없으면 카드 「—」 · 점선 없음', () => {
    const { container } = view({ resp: { ...Q16_ALL, heads: [] } });
    for (const k of slots(container, 'launch-kpi')) {
      expect(one(k, '[data-kpi="next"]').textContent).toBe('—');
    }
    expect(container.querySelectorAll('[data-slot="launch-next"]')).toHaveLength(0);
  });

  it('칩 클릭 → onRange · 이미 선택된 칩은 부르지 않는다 · 세그먼트 → onFire', () => {
    const { props } = view();
    fireEvent.click(screen.getByRole('button', { name: '20일' }));
    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(props.onRange).toHaveBeenCalledTimes(1);
    expect(props.onRange).toHaveBeenCalledWith('20d');
    fireEvent.click(screen.getByRole('button', { name: '09:00:30 개장차익' }));
    expect(props.onFire).toHaveBeenCalledWith('n0930');
  });
});

describe('LaunchMapView — 서버별(quick-261107-iep · 기존 기록 보존)', () => {
  const dots = (c: HTMLElement) => c.querySelectorAll('[data-slot="launch-chart"] circle').length;

  it('점 합 196 = KB120 점 + KYOBO119 점 · KYOBO112 = 0(첨부 전체가 두 칩에 그대로 나뉜다)', () => {
    const kb = view();
    const nKb = dots(kb.container);
    kb.unmount();
    const ky = view({ gw: 'KYOBO119' });
    const nKy = dots(ky.container);
    ky.unmount();
    const k2 = view({ gw: 'KYOBO112' });
    expect(dots(k2.container)).toBe(0);
    expect(nKb).toBeGreaterThan(0);
    expect(nKy).toBeGreaterThan(0);
    expect(nKb + nKy).toBe(196);
  });

  it('KYOBO119 → 옛 교보 패널 2개 · 요약 「교보119 코스닥 · 11일」 · 다음 −526', () => {
    const { container } = view({ gw: 'KYOBO119' });
    expect(slots(container, 'launch-panel').map((p) => `${p.dataset.gateway}|${p.dataset.market}`)).toEqual([
      'KYOBO119|Q',
      'KYOBO119|K',
    ]);
    const kpi = slots(container, 'launch-kpi')[0]!;
    expect(kpi.textContent).toContain('교보119 코스닥 · 11일');
    expect(kpiNextOf(container, 'KYOBO119', 'Q')).toBe(`${M}526µs`);
    expect(within(panelOf(container, 'KYOBO119', 'K')).getByRole('heading', { name: '교보119 코스피' })).toBeInTheDocument();
  });

  it('KB117(레지스트리 서버 · LAUNCH_ORDER 밖 · quick-261203-che) → 패널 2개 코스닥 → 코스피 · 각 패널 KB117 조각만', () => {
    // KB120 기록을 KB117 로 옮긴 응답 — KYOBO119 조각은 그대로 섞여 있다.
    const toKb117 = <T extends { gateway: string }>(r: T): T => (r.gateway === 'KB120' ? { ...r, gateway: 'KB117' } : r);
    const resp: LaunchMapResponse = { ...Q16_ALL, heads: Q16_ALL.heads.map(toKb117), pieces: Q16_ALL.pieces.map(toKb117) };
    const kb = view();
    const kbDots = Array.from(kb.container.querySelectorAll<HTMLElement>('[data-slot="launch-panel"]')).map(
      (p) => p.querySelectorAll('[data-slot="launch-chart"] circle').length,
    );
    kb.unmount();
    const { container } = view({ resp, gw: 'KB117' });
    const ps = slots(container, 'launch-panel');
    expect(ps.map((p) => `${p.dataset.gateway}|${p.dataset.market}`)).toEqual(['KB117|Q', 'KB117|K']);
    // 패널마다 점 수 = 옮기기 전 KB120 패널 점 수(교보 조각은 섞이지 않는다).
    expect(ps.map((p) => p.querySelectorAll('[data-slot="launch-chart"] circle').length)).toEqual(kbDots);
    expect(kbDots.every((n) => n > 0)).toBe(true);
    expect(within(ps[0]!).getByRole('heading', { name: 'KB117 코스닥' })).toBeInTheDocument();
    expect(within(ps[1]!).getByRole('heading', { name: 'KB117 코스피' })).toBeInTheDocument();
    expect(slots(container, 'launch-kpi').map((k) => k.dataset.gateway)).toEqual(['KB117', 'KB117']);
  });

  it('KYOBO112 → 패널 2개 「이 범위에 발사 없음」 · 요약 「교보112 코스닥 · 0일」', () => {
    const { container } = view({ gw: 'KYOBO112' });
    const ps = slots(container, 'launch-panel');
    expect(ps.map((p) => `${p.dataset.gateway}|${p.dataset.market}`)).toEqual(['KYOBO112|Q', 'KYOBO112|K']);
    for (const p of ps) {
      expect(p.textContent).toContain('이 범위에 발사 없음');
      expect(p.querySelectorAll('svg')).toHaveLength(0);
    }
    expect(slots(container, 'launch-kpi').map((k) => k.dataset.gateway)).toEqual(['KYOBO112', 'KYOBO112']);
    expect(slots(container, 'launch-kpi')[0]!.textContent).toContain('교보112 코스닥 · 0일');
  });

  it('범례 「구분 없음(백필)」 은 고른 서버 조각만 본다', () => {
    const resp = n0930('buy');
    const mixed: LaunchMapResponse = {
      ...resp,
      pieces: resp.pieces.map((p) => (p.gateway === 'KYOBO119' ? { ...p, side: null } : p)),
    };
    const kb = view({ resp: mixed, fire: 'n0930', range: '10d' });
    expect(one(kb.container, '[data-slot="launch-legend"]').textContent).not.toContain('구분 없음(백필)');
    kb.unmount();
    const ky = view({ resp: mixed, gw: 'KYOBO119', fire: 'n0930', range: '10d' });
    expect(one(ky.container, '[data-slot="launch-legend"]').textContent).toContain('구분 없음(백필)');
  });
});

describe('LaunchMapView — 09:00:30 합패널', () => {
  it('범례 「마름모 = A 매도 · 동그라미 = N 매수」 · 패널 안 마름모 1 · side 가 다 있으면 「구분 없음(백필)」 없음', () => {
    // N wire 0 과 A 매도 wire 0 이 한 행에 있다 — React 키가 겹치면 안 된다.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = view({ resp: n0930('buy'), fire: 'n0930', range: '10d' });
    expect(err.mock.calls.filter((c) => String(c[0]).includes('same key'))).toHaveLength(0);
    err.mockRestore();
    const legend = one(container, '[data-slot="launch-legend"]');
    expect(legend.textContent).toContain('마름모 = A 매도 · 동그라미 = N 매수');
    expect(legend.textContent).toContain('101·515 거부');
    expect(legend.textContent).not.toContain('구분 없음(백필)');
    expect(container.querySelectorAll('[data-slot="launch-chart"] path[data-shape="diamond"]')).toHaveLength(1);
    expect(one(container, '[data-slot="launch-foot"]').textContent).toBe(
      'N 오프셋은 고정값 — 선은 최신 N 머리 값 · 재전송은 첫 발만 점 · 횟수는 툴팁',
    );
  });

  it('side null 조각이 있으면 범례에 「구분 없음(백필)」', () => {
    const { container } = view({ resp: n0930(null), fire: 'n0930', range: '10d' });
    expect(one(container, '[data-slot="launch-legend"]').textContent).toContain('구분 없음(백필)');
  });

  it('다음 첫 조각 = 최신 N 머리 값(KB120 코스닥 −245 · 교보119 코스닥 −200) · 머리 없는 조합 「—」', () => {
    const next = (c: HTMLElement, g: string, m: string) =>
      one(c, `[data-slot="launch-kpi"][data-gateway="${g}"][data-market="${m}"] [data-kpi="next"]`).textContent;
    const kb = view({ resp: n0930(), fire: 'n0930', range: '10d' });
    expect(next(kb.container, 'KB120', 'Q')).toBe(`${M}245µs`);
    expect(next(kb.container, 'KB120', 'K')).toBe('—');
    kb.unmount();
    const ky = view({ resp: n0930(), gw: 'KYOBO119', fire: 'n0930', range: '10d' });
    expect(next(ky.container, 'KYOBO119', 'Q')).toBe(`${M}200µs`);
  });

  it('조각 0 인 조합은 패널 머리 + 「이 범위에 발사 없음」', () => {
    const { container } = view({ resp: n0930(), fire: 'n0930', range: '10d' });
    const kbk = one(container, '[data-slot="launch-panel"][data-gateway="KB120"][data-market="K"]');
    expect(kbk.textContent).toContain('KB120 코스피');
    expect(kbk.textContent).toContain('이 범위에 발사 없음');
    expect(kbk.querySelectorAll('svg')).toHaveLength(0);
  });
});

describe('LaunchMapView — 빈 상태 · 오류', () => {
  it('days [] → 「아직 적재된 발사가 없어요 · 첫 적재는 16:00:01」 · 카드 · 패널 없음', () => {
    const { container } = view({ resp: { days: [], heads: [], pieces: [] } });
    expect(one(container, '[data-slot="launch-empty"]').textContent).toBe('아직 적재된 발사가 없어요 · 첫 적재는 16:00:01');
    expect(slots(container, 'launch-kpi')).toHaveLength(0);
    expect(slots(container, 'launch-panel')).toHaveLength(0);
  });

  it('오류 → 「발사 기록을 불러오지 못했어요」 + 「다시 시도」', () => {
    const onRetry = vi.fn();
    view({ resp: null, status: 'error', onRetry });
    expect(screen.getByRole('alert').textContent).toContain('발사 기록을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 35-14 — 다음 발사 계획(D-24 · D-25 · D-35)
// ─────────────────────────────────────────────────────────────────────────────

function okServer(q16K: number[], q16Q: number[], n: number): LaunchPlanServer {
  return {
    status: 'ok',
    plan_rev: 7,
    updated_at: '2026-10-27T13:41:00Z',
    entries: [
      { profile: 'Q16', market: 'K', offsets_us: q16K },
      { profile: 'Q16', market: 'Q', offsets_us: q16Q },
      { profile: 'N', market: 'K', offsets_us: [n] },
      { profile: 'N', market: 'Q', offsets_us: [n] },
    ],
  };
}

function planResp(over: Partial<Record<'KB120' | 'KYOBO119', LaunchPlanServer>> = {}): LaunchPlanResponse {
  return {
    servers: {
      KB120: over.KB120 ?? okServer([-340, -335, -320], [-350, -345, -325], -245),
      KYOBO119: over.KYOBO119 ?? okServer([-410, -400, -380], [-530, -520, -500], -200),
    },
    changes: [],
  };
}

const panelOf = (c: HTMLElement, g: string, m: string) =>
  one(c, `[data-slot="launch-panel"][data-gateway="${g}"][data-market="${m}"]`);
const kpiNextOf = (c: HTMLElement, g: string, m: string) =>
  one(c, `[data-slot="launch-kpi"][data-gateway="${g}"][data-market="${m}"] [data-kpi="next"]`).textContent;

describe('LaunchMapView — 다음 발사 계획(서버 ok)', () => {
  it('plan ready → KB 코스닥 줄 「3조각 −350 · −345 · −325µs」 · 그 패널 점선 3개 · KPI 「−350µs」', () => {
    const { container } = view({ plan: { kind: 'ready', resp: planResp() } });
    const kbq = panelOf(container, 'KB120', 'Q');
    expect(one(kbq, '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}345 · ${M}325µs`);
    expect(slots(kbq, 'launch-next').map((l) => l.getAttribute('data-idx'))).toEqual(['0', '1', '2']);
    expect(kpiNextOf(container, 'KB120', 'Q')).toBe(`${M}350µs`);
  });
});

describe('LaunchMapView — 다음 발사 계획(상태별)', () => {
  it('plan absent(기본 · 404 배포 전) → launch-plan-bar 0개 · 범례 「다음 발사의 첫 조각」 · 점선 = 머리 값', () => {
    const { container } = view();
    expect(slots(container, 'launch-plan-bar')).toHaveLength(0);
    expect(one(container, '[data-slot="launch-legend"]').textContent).toContain('다음 발사의 첫 조각');
    expect(slots(panelOf(container, 'KB120', 'Q'), 'launch-next')).toHaveLength(1);
    expect(kpiNextOf(container, 'KB120', 'Q')).toBe(`${M}337µs`);
  });

  it('plan ready → 범례 「다음 발사 계획(조각마다 점선)」', () => {
    const { container } = view({ plan: { kind: 'ready', resp: planResp() } });
    expect(one(container, '[data-slot="launch-legend"]').textContent).toContain('다음 발사 계획(조각마다 점선)');
  });

  it('plan error → 각 서버 두 패널 모두 「서버 연결 안 됨 · 마지막 발사 값 …」(머리 값) · 점선 각 1개', () => {
    const want: Record<string, number> = { 'KB120|Q': -337, 'KB120|K': -285, 'KYOBO119|Q': -526, 'KYOBO119|K': -400 };
    for (const gw of ['KB120', 'KYOBO119'] as const) {
      const { container, unmount } = view({ gw, plan: { kind: 'error' } });
      for (const [key, us] of Object.entries(want).filter(([k]) => k.startsWith(`${gw}|`))) {
        const [g, m] = key.split('|') as [string, string];
        const p = panelOf(container, g, m);
        expect(one(p, '[data-slot="launch-plan-line"]').textContent).toBe(
          `서버 연결 안 됨 · 마지막 발사 값 ${M}${Math.abs(us)}µs`,
        );
        expect(slots(p, 'launch-next')).toHaveLength(1);
      }
      expect(one(container, '[data-slot="launch-legend"]').textContent).toContain('다음 발사의 첫 조각');
      unmount();
    }
  });

  it('plan ready 인데 KYOBO119 failed → 교보119 두 패널만 대신 값 · KB120 두 패널은 서버 값', () => {
    const plan = { kind: 'ready', resp: planResp({ KYOBO119: { status: 'failed', code: 1, message: '거부' } }) } as const;
    const kb = view({ plan });
    const container = kb.container;
    expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
      `3조각 ${M}350 · ${M}345 · ${M}325µs`,
    );
    expect(one(panelOf(container, 'KB120', 'K'), '[data-slot="launch-plan-line"]').textContent).toBe(
      `3조각 ${M}340 · ${M}335 · ${M}320µs`,
    );
    kb.unmount();
    const ky = view({ gw: 'KYOBO119', plan });
    for (const m of ['Q', 'K']) {
      const line = one(panelOf(ky.container, 'KYOBO119', m), '[data-slot="launch-plan-line"]');
      expect(line.textContent).toContain('서버 연결 안 됨 · 마지막 발사 값');
      expect(line.dataset.tone).toBe('warn');
    }
    expect(kpiNextOf(ky.container, 'KYOBO119', 'Q')).toBe(`${M}526µs`);
  });

  it('n0930 + ready → KB 코스닥 줄 「−245µs」 · 점선 1개(점과 멀어도 축이 담는다 · 축 끝 글 0) · 범례 「다음 발사 계획(시각)」', () => {
    const { container } = view({ resp: n0930(), fire: 'n0930', range: '10d', plan: { kind: 'ready', resp: planResp() } });
    const kbq = panelOf(container, 'KB120', 'Q');
    expect(one(kbq, '[data-slot="launch-plan-line"]').textContent).toBe(`${M}245µs`);
    expect(slots(kbq, 'launch-next')).toHaveLength(1);
    expect(slots(kbq, 'launch-next-off')).toHaveLength(0);
    expect(kpiNextOf(container, 'KB120', 'Q')).toBe(`${M}245µs`);
    expect(one(container, '[data-slot="launch-legend"]').textContent).toContain('다음 발사 계획(시각)');
  });

  it('plan loading → 줄 스켈레톤(aria-busy) · 점선 = 머리 값', () => {
    const { container } = view({ plan: { kind: 'loading' } });
    const bar = one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-bar"]');
    expect(bar.getAttribute('aria-busy')).toBe('true');
    expect(slots(panelOf(container, 'KB120', 'Q'), 'launch-next')).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261125-lju — 시장 패널마다 탐침 줄 · ⇄ · 지도 표식
// ─────────────────────────────────────────────────────────────────────────────

/** 94 시장별 4행 [Q16·K, N·K, Q16·Q, N·Q]. */
function tpRows(q16K: number[], q16Q: number[], nK: number[] = [], nQ: number[] = nK): LaunchTailProbe[] {
  return [
    { profile: 'Q16', count: q16K.length, step_us: 0, market: 'K', offsets_us: q16K },
    { profile: 'N', count: nK.length, step_us: 0, market: 'K', offsets_us: nK },
    { profile: 'Q16', count: q16Q.length, step_us: 0, market: 'Q', offsets_us: q16Q },
    { profile: 'N', count: nQ.length, step_us: 0, market: 'Q', offsets_us: nQ },
  ];
}

const withTpRows = (s: LaunchPlanServer, rows: LaunchTailProbe[] | undefined, combined?: boolean): LaunchPlanServer =>
  s.status === 'ok'
    ? { ...s, ...(rows !== undefined ? { tail_probes: rows } : {}), ...(combined !== undefined ? { kyobo_q16_combined: combined } : {}) }
    : s;

/** KB120 Q16 K [−315, −305] · Q [−320, −310, −310] · N 꺼짐 / 교보119 Q16 K [−520, −300] · Q [−400] · N [−30](K) · [−99](Q). */
function tpPlanResp(opts: { kbCombined?: boolean; kyCombined?: boolean; rows?: LaunchTailProbeChangeRow[] } = {}): LaunchPlanResponse {
  const base = planResp();
  return {
    ...base,
    servers: {
      KB120: withTpRows(base.servers.KB120!, tpRows([-315, -305], [-320, -310, -310]), opts.kbCombined),
      KYOBO119: withTpRows(base.servers.KYOBO119!, tpRows([-520, -300], [-400], [-30], [-99]), opts.kyCombined),
    },
    tail_probe_changes: opts.rows ?? [],
  };
}

const tpSummaryOf = (c: HTMLElement, g: string, m: string) =>
  one(panelOf(c, g, m), '[data-slot="launch-tail-probe-summary"]').textContent;

describe('LaunchMapView — 패널마다 탐침 줄(quick-261125-lju)', () => {
  it('16:00 — 패널마다 줄 1개 · 「다음 발사 계획」 줄 바로 아래 · 위쪽 공통 막대 0 · plan absent 면 0', () => {
    const { container, unmount } = view({ plan: { kind: 'ready', resp: tpPlanResp() } });
    expect(slots(container, 'launch-tail-probe')).toHaveLength(2);
    expect(container.querySelectorAll('[data-slot="launch-map"] > [data-slot="launch-tail-probe"]')).toHaveLength(0);
    for (const m of ['Q', 'K']) {
      const p = panelOf(container, 'KB120', m);
      expect(one(p, '[data-slot="launch-plan-bar"]').nextElementSibling?.getAttribute('data-slot')).toBe('launch-tail-probe');
      expect(one(p, '[data-slot="launch-tail-probe"]').dataset.market).toBe(m);
    }
    expect(tpSummaryOf(container, 'KB120', 'K')).toBe(`탐침 2발 · ${M}315 · ${M}305µs`);
    expect(tpSummaryOf(container, 'KB120', 'Q')).toBe(`탐침 3발 · ${M}320 · ${M}310×2µs`);
    unmount();
    const absent = view();
    expect(slots(absent.container, 'launch-tail-probe')).toHaveLength(0);
  });

  it('09:00:30 — KB N 꺼짐 「탐침 꺼짐 · 0발」 · 교보 N 공통이면 두 패널 모두 K 행 값', () => {
    const plan = { kind: 'ready', resp: tpPlanResp() } as const;
    const kb = view({ resp: n0930(), fire: 'n0930', range: '10d', plan });
    expect(tpSummaryOf(kb.container, 'KB120', 'K')).toBe('탐침 꺼짐 · 0발');
    expect(tpSummaryOf(kb.container, 'KB120', 'Q')).toBe('탐침 꺼짐 · 0발');
    kb.unmount();
    const ky = view({ resp: n0930(), gw: 'KYOBO119', fire: 'n0930', range: '10d', plan });
    expect(tpSummaryOf(ky.container, 'KYOBO119', 'K')).toBe(`탐침 1발 · ${M}30µs`);
    expect(tpSummaryOf(ky.container, 'KYOBO119', 'Q')).toBe(`탐침 1발 · ${M}30µs`);
  });

  it('기본 계획 응답(tail_probes 없음 = 지금 운영 와이어) → 패널마다 경고 문구 · 「고치기」 는 발사 시각만 · 계획 줄은 그대로', () => {
    const onPanelEdit = vi.fn();
    const { container } = view({ plan: { kind: 'ready', resp: planResp() }, onPanelEdit });
    const lines = slots(container, 'launch-tail-probe');
    expect(lines.map((l) => l.dataset.state)).toEqual(['unsupported', 'unsupported']);
    expect(tpSummaryOf(container, 'KB120', 'Q')).toBe('이 서버 버전은 시장별 탐침을 몰라요 — gh-trade 업데이트 뒤 바꿀 수 있어요');
    expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
      `3조각 ${M}350 · ${M}345 · ${M}325µs`,
    );
    fireEvent.click(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-edit-toggle"]'));
    expect(onPanelEdit).toHaveBeenCalledWith({
      plan: { gateway: 'KB120', market: 'Q', offsets: [-350, -345, -325] },
      tailProbe: null,
    });
  });

  it('옛 개수 · 간격 행만 → 경고 문구 + 「 · 지금 뒤탐침 5발 10µs 간격」 · 버튼 0', () => {
    const base = planResp();
    const legacy: LaunchTailProbe[] = [
      { profile: 'Q16', count: 5, step_us: 10 },
      { profile: 'N', count: 0, step_us: 10 },
    ];
    const resp = { ...base, servers: { ...base.servers, KB120: withTpRows(base.servers.KB120!, legacy) } };
    const onPanelEdit = vi.fn();
    const { container } = view({ plan: { kind: 'ready', resp }, onPanelEdit });
    expect(tpSummaryOf(container, 'KB120', 'K')).toBe(
      '이 서버 버전은 시장별 탐침을 몰라요 — gh-trade 업데이트 뒤 바꿀 수 있어요 · 지금 뒤탐침 5발 10µs 간격',
    );
    fireEvent.click(one(panelOf(container, 'KB120', 'K'), '[data-slot="launch-edit-toggle"]'));
    expect(onPanelEdit.mock.calls[0]![0].tailProbe).toBeNull();
  });

  it('계획 조회 실패(error) → 패널마다 「탐침 값을 읽지 못했어요」 · 고칠 것이 없어 「고치기」 비활성', () => {
    const { container } = view({ plan: { kind: 'error' }, onPanelEdit: vi.fn() });
    expect(slots(container, 'launch-tail-probe').map((l) => l.dataset.state)).toEqual(['unknown', 'unknown']);
    expect(tpSummaryOf(container, 'KB120', 'K')).toBe('탐침 값을 읽지 못했어요');
    expect(slots(container, 'launch-edit-toggle').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('「고치기」 하나 — 패널마다 · 누르면 그 시장의 발사 시각 · 탐침 서버 값으로(261201)', () => {
    const onPanelEdit = vi.fn();
    const { container } = view({ plan: { kind: 'ready', resp: tpPlanResp() }, onPanelEdit });
    expect(slots(container, 'launch-edit-toggle')).toHaveLength(2);
    fireEvent.click(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-edit-toggle"]'));
    expect(onPanelEdit).toHaveBeenCalledWith({
      plan: expect.objectContaining({ gateway: 'KB120', market: 'Q' }),
      tailProbe: { market: 'Q', base: [-320, -310, -310] },
    });
  });
});

describe('LaunchMapView — ⇄ 다른 시장과 한 번에 쏨(quick-261125-lju · kyobo_q16_combined true 일 때만)', () => {
  const marksIn = (el: HTMLElement) => slots(el, 'launch-combined');
  const legendCombined = (c: HTMLElement) => c.querySelectorAll('[data-legend="combined"]');

  it('교보 16:00 · true → 다른 시장 계획 · 탐침과 같은 µs 에 ⇄(계획 줄 · 탐침 줄) · title · 범례 항목', () => {
    const { container } = view({ gw: 'KYOBO119', plan: { kind: 'ready', resp: tpPlanResp({ kyCombined: true }) } });
    const k = panelOf(container, 'KYOBO119', 'K');
    const q = panelOf(container, 'KYOBO119', 'Q');
    // 코스피 계획 [−410, −400, −380] 중 −400 = 코스닥 탐침 · 코스피 탐침 −520 = 코스닥 계획.
    expect(marksIn(one(k, '[data-slot="launch-plan-line"]')).map((x) => x.closest<HTMLElement>('[data-us]')!.dataset.us)).toEqual(['-400']);
    expect(marksIn(one(k, '[data-slot="launch-tail-probe"]')).map((x) => x.closest<HTMLElement>('[data-us]')!.dataset.us)).toEqual(['-520']);
    expect(marksIn(k)[0]!.getAttribute('title')).toBe('코스닥과 같은 시각 — 한 번에 쏨');
    // 코스닥 계획 −520 = 코스피 탐침 · 코스닥 탐침 −400 = 코스피 계획.
    expect(marksIn(one(q, '[data-slot="launch-plan-line"]')).map((x) => x.closest<HTMLElement>('[data-us]')!.dataset.us)).toEqual(['-520']);
    expect(marksIn(one(q, '[data-slot="launch-tail-probe"]')).map((x) => x.closest<HTMLElement>('[data-us]')!.dataset.us)).toEqual(['-400']);
    expect(marksIn(q)[0]!.getAttribute('title')).toBe('코스피와 같은 시각 — 한 번에 쏨');
    expect(legendCombined(container)).toHaveLength(1);
    expect(legendCombined(container)[0]!.textContent).toBe('⇄다른 시장과 한 번에 쏨');
  });

  it('false · 칸 없음(지금 와이어) · KB(true 로 와도) · 09:00:30 → ⇄ 0 · 범례 항목 0', () => {
    for (const v of [
      view({ gw: 'KYOBO119', plan: { kind: 'ready', resp: tpPlanResp({ kyCombined: false }) } }),
      view({ gw: 'KYOBO119', plan: { kind: 'ready', resp: tpPlanResp() } }),
      view({ gw: 'KB120', plan: { kind: 'ready', resp: tpPlanResp({ kbCombined: true }) } }),
      view({ gw: 'KYOBO119', resp: n0930(), fire: 'n0930', range: '10d', plan: { kind: 'ready', resp: tpPlanResp({ kyCombined: true }) } }),
    ]) {
      expect(marksIn(v.container)).toHaveLength(0);
      expect(legendCombined(v.container)).toHaveLength(0);
      v.unmount();
    }
  });

  it('편집 중인 시장은 유효 초안이 다른 시장 ⇄ 기준 — 코스닥 초안 [−410] → 코스피 계획 −410 에 ⇄', () => {
    const tpEditing = { gateway: 'KYOBO119', fire: 'q16' as const, market: 'Q' as const, base: [-400], draft: ['410'], valid: [-410] };
    const { container } = view({
      gw: 'KYOBO119',
      plan: { kind: 'ready', resp: tpPlanResp({ kyCombined: true }) },
      tpEditing,
      onPanelEdit: vi.fn(),
    });
    const k = panelOf(container, 'KYOBO119', 'K');
    expect(marksIn(one(k, '[data-slot="launch-plan-line"]')).map((x) => x.closest<HTMLElement>('[data-us]')!.dataset.us)).toEqual(['-410']);
    // 편집 칸 칩에도 붙는다(코스닥 칩 −410 = 코스피 계획).
    const chip = one(panelOf(container, 'KYOBO119', 'Q'), '[data-slot="launch-tail-probe-chip"]');
    expect(chip.querySelector('[data-slot="launch-combined"]')).not.toBeNull();
  });
});

describe('LaunchMapView — 지도 탐침 표식(정각 기준 절대 µs · quick-261125-lju)', () => {
  const planned = (c: HTMLElement) => slots(c, 'launch-tail-probe-planned');
  const legendPlanned = (c: HTMLElement) => c.querySelectorAll('[data-legend="tail-probe-planned"]');

  it('16:00 KB120 → 패널마다 그 시장 탐침 수만큼 · data-src server · 범례 「예정 탐침」 1', () => {
    const { container } = view({ plan: { kind: 'ready', resp: tpPlanResp() } });
    expect(planned(panelOf(container, 'KB120', 'K'))).toHaveLength(2);
    expect(planned(panelOf(container, 'KB120', 'Q'))).toHaveLength(3);
    // 정각 기준 절대 µs 그대로(계획 마지막 조각 + 간격 계산 없음)
    expect(planned(panelOf(container, 'KB120', 'K')).map((g) => g.querySelector('title')!.textContent)).toEqual([
      `예정 탐침 1번 ${M}315µs`,
      `예정 탐침 2번 ${M}305µs`,
    ]);
    expect(planned(container).every((g) => g.dataset.src === 'server')).toBe(true);
    expect(legendPlanned(container)).toHaveLength(1);
    expect(legendPlanned(container)[0]!.textContent).toBe('예정 탐침');
  });

  it('편집 중인 패널만 유효 초안(data-src draft) · 다른 패널은 서버 값', () => {
    const tpEditing = { gateway: 'KB120', fire: 'q16' as const, market: 'K' as const, base: [-315, -305], draft: ['330', 'x'], valid: [-330] };
    const { container } = view({ plan: { kind: 'ready', resp: tpPlanResp() }, tpEditing, onPanelEdit: vi.fn() });
    const k = planned(panelOf(container, 'KB120', 'K'));
    expect(k).toHaveLength(1);
    expect(k[0]!.dataset.src).toBe('draft');
    const q = planned(panelOf(container, 'KB120', 'Q'));
    expect(q).toHaveLength(3);
    expect(q.every((g) => g.dataset.src === 'server')).toBe(true);
    expect(slots(container, 'launch-tail-probe-editor')).toHaveLength(1);
  });

  it('지금 와이어(tail_probes 없음) · 계획 실패 · 09:00:30 꺼짐 → 표식 0 · 범례 「예정 탐침」 0', () => {
    for (const v of [
      view({ plan: { kind: 'ready', resp: planResp() } }),
      view({ plan: { kind: 'error' } }),
      view({ resp: n0930(), fire: 'n0930', range: '10d', plan: { kind: 'ready', resp: tpPlanResp() } }),
    ]) {
      expect(planned(v.container)).toHaveLength(0);
      expect(legendPlanned(v.container)).toHaveLength(0);
      v.unmount();
    }
  });
});

describe('LaunchMapView — 범례 탐침 항목(quick-261030-dz7)', () => {
  const lastDay = DAYS[0]!;
  const withTail: LaunchMapResponse = {
    ...Q16_ALL,
    pieces: [
      ...Q16_PIECES,
      {
        trade_date: lastDay,
        gateway: 'KB120',
        market: 'Q',
        profile: 'Q16',
        fire_exchange: 'KRX',
        side: 'buy',
        wire: 99,
        piece_idx: 0,
        sent_rel_us: -200,
        result: '기타',
        retry: 0,
        probe: true,
        round: -2,
        result_code: 'F083',
      },
    ],
  };

  it('q16 응답에 탐침 조각 있음 → 범례 「삼각형 = 탐침」 항목 1개 · 「뒤탐침」 글자 없음 · 패널에 삼각형 1', () => {
    const { container } = view({ resp: withTail });
    const legend = one(container, '[data-slot="launch-legend"]');
    expect(legend.textContent!.match(/삼각형 = 탐침/g)).toHaveLength(1);
    expect(legend.textContent).not.toContain('뒤탐침');
    expect(legend.querySelector('[data-legend="tail-probe"] svg path')).not.toBeNull();
    expect(container.querySelectorAll('[data-slot="launch-chart"] path[data-shape="triangle"]')).toHaveLength(1);
  });

  it('Q16_ALL(탐침 없음) · n0930 → 범례에 「탐침」 없음', () => {
    const { container, unmount } = view();
    expect(one(container, '[data-slot="launch-legend"]').textContent).not.toContain('탐침');
    unmount();
    const n = view({ resp: n0930(), fire: 'n0930', range: '10d' });
    expect(one(n.container, '[data-slot="launch-legend"]').textContent).not.toContain('탐침');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 35 REVIEW — 저장 뒤 계획 다시 읽기(CR-01 결과 모름 · WR-01 ok 인데 plan 없음)
// ─────────────────────────────────────────────────────────────────────────────

describe('LaunchMapTab — 저장 뒤 계획 다시 읽기(35 CR-01 결과 모름 · WR-01 ok 인데 plan 없음)', () => {
  const NEW_Q = [-350, -340, -325];
  const reloaded = (): LaunchPlanResponse =>
    planResp({ KB120: okServer([-340, -335, -320], NEW_Q, -245) });
  /** server 가 이 저장(KB 코스닥 → NEW_Q)을 처리하고 남긴 이력 행 — 요청 throw 경로의 「처리 뒤에 읽었음」 증거(R3-IN-01). */
  const savedRow = (over: Partial<LaunchPlanChangeRow> = {}): LaunchPlanChangeRow => ({
    id: 101,
    at: '2026-11-01T06:00:00Z',
    admin_email: 'a@b.c',
    gateway: 'KB120',
    fire: 'q16',
    market: 'Q',
    before_us: [-350, -345, -325],
    after_us: NEW_Q,
    outcome: 'ok',
    code: null,
    message: null,
    plan_rev: 8,
    ...over,
  });
  const UNPROVEN_LINE = 'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽었지만 서버가 이 저장을 처리하기 전 값일 수 있어요 · 잠시 뒤 새로고침';

  afterEach(() => {
    vi.mocked(fetchLaunchMap).mockReset();
    vi.mocked(fetchLaunchPlan).mockReset();
    vi.mocked(saveLaunchPlan).mockReset();
  });

  /** 서버 칩 전환 대역 — `saveKbq` 가 띄운 탭을 그 gw 로 다시 그린다(LaunchClient 가 ?gw 를 바꾼 것과 같다). */
  let switchGw: (gw: string) => void = () => {};

  /** 지도 탭(gw KB120)을 띄우고 KB120 코스닥 편집 칸을 열어 2번을 −340 으로 바꾼 뒤 「저장」. */
  async function saveKbq(): Promise<HTMLElement> {
    vi.mocked(fetchLaunchMap).mockResolvedValue(Q16_ALL);
    const tab = (gw: string) => <LaunchMapTab gw={gw} fire="q16" range="all" onFire={vi.fn()} onRange={vi.fn()} />;
    const { container, rerender } = render(tab('KB120'));
    switchGw = (gw) => rerender(tab(gw));
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
        `3조각 ${M}350 · ${M}345 · ${M}325µs`,
      ),
    );
    const kbq = panelOf(container, 'KB120', 'Q');
    fireEvent.click(one(kbq, '[data-slot="launch-edit-toggle"]'));
    fireEvent.change(within(kbq).getByLabelText('2번 조각 시각(µs)'), { target: { value: '-340' } });
    fireEvent.click(one(kbq, '[data-slot="launch-edit-save"]'));
    return container;
  }

  it('요청 자체 실패(throw) → 「KB120 응답 없음: …」(「미반영」 아님) · GET /plan 1회 더 · 다시 읽은 값으로 줄 갱신', async () => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockResolvedValueOnce({ kind: 'ready', resp: { ...reloaded(), changes: [savedRow()] } });
    vi.mocked(saveLaunchPlan).mockRejectedValue(new Error('timeout'));
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');

    await waitFor(() =>
      expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(
        'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인',
      ),
    );
    expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).not.toContain('미반영');
    await waitFor(() =>
      expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
  });

  // R3-IN-01 — 요청 throw 는 server 가 아직 PUT 을 처리 중일 수 있다. 다시 읽은 이력에 이 저장의 행이 없으면 반영은 하되
  // 「확인」 이라고 말하지 않는다. 같은 칸 · 같은 보낸 값 · 저장 전에 알던 id 보다 새 행만 증거다.
  it.each<[string, LaunchPlanChangeRow[]]>([
    ['이력 행 없음', []],
    ['다른 시장 행', [savedRow({ market: 'K' })]],
    ['다른 보낸 값', [savedRow({ after_us: [-350, -345, -325] })]],
    ['저장 전에 알던 행(id 그대로)', [savedRow({ id: 5 })]],
  ])('R3-IN-01 요청 throw → 다시 읽기 ok 인데 %s → 값은 반영 · 줄은 「처리하기 전 값일 수 있어요」', async (_l, changes) => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: { ...planResp(), changes: [savedRow({ id: 5, after_us: [-355, -350, -330] })] } })
      .mockResolvedValueOnce({ kind: 'ready', resp: { ...reloaded(), changes } });
    vi.mocked(saveLaunchPlan).mockRejectedValue(new Error('network'));
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    await waitFor(() => expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(UNPROVEN_LINE));
    expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`);
  });

  it('R3-IN-01 응답 timeout(server 가 처리를 마치고 답함) 은 이력 행 없이도 「다시 읽은 계획으로 확인」', async () => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockResolvedValueOnce({ kind: 'ready', resp: reloaded() });
    vi.mocked(saveLaunchPlan).mockResolvedValue({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null });
    const container = await saveKbq();
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent).toBe(
        'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인',
      ),
    );
  });

  it('응답 timeout · plan null → 계획 다시 읽기 · failed(plan null)는 다시 읽지 않는다', async () => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockResolvedValueOnce({ kind: 'ready', resp: reloaded() });
    vi.mocked(saveLaunchPlan).mockResolvedValue({
      result: { server: 'KB120', outcome: 'timeout', message: '반영됐을 수 있어요' },
      plan: null,
      change: null,
    });
    const container = await saveKbq();
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
        `3조각 ${M}350 · ${M}340 · ${M}325µs`,
      ),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
  });

  it('저장 ok · plan null(WR-01) → 줄 · 편집 칸 기준이 곧바로 보낸 값(저장 · 되돌리기 비활성) · GET /plan 1회 더', async () => {
    let releaseReload!: (v: { kind: 'ready'; resp: LaunchPlanResponse }) => void;
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockReturnValueOnce(new Promise((r) => (releaseReload = r)));
    vi.mocked(saveLaunchPlan).mockResolvedValue({
      result: { server: 'KB120', outcome: 'ok', usersRev: '12' },
      plan: null,
      change: null,
    });
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    // 다시 읽기가 오기 전 — 보낸 값으로 이미 맞춰져 있다(저장 전 값이 남지 않는다).
    await waitFor(() =>
      expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`),
    );
    expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toMatch(/^저장됨 · /);
    expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(true);
    expect(one(kbq(), '[data-slot="launch-edit-revert"]').hasAttribute('disabled')).toBe(true);
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
    releaseReload({ kind: 'ready', resp: reloaded() });
    await waitFor(() => expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(true));
  });

  it('순서가 뒤섞인 칸 → 저장은 이른 시각부터 정렬해 보낸다 · 저장 뒤 칸도 정렬된 값으로 다시 열린다(fast-261125)', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
    vi.mocked(saveLaunchPlan).mockResolvedValue({
      result: { server: 'KB120', outcome: 'ok', usersRev: '12' },
      plan: null,
      change: null,
    });
    vi.mocked(fetchLaunchMap).mockResolvedValue(Q16_ALL);
    const { container } = render(<LaunchMapTab gw="KB120" fire="q16" range="all" onFire={vi.fn()} onRange={vi.fn()} />);
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
        `3조각 ${M}350 · ${M}345 · ${M}325µs`,
      ),
    );
    const kbq = () => panelOf(container, 'KB120', 'Q');
    fireEvent.click(one(kbq(), '[data-slot="launch-edit-toggle"]'));
    const in3 = within(kbq()).getByLabelText('3번 조각 시각(µs)');
    fireEvent.change(in3, { target: { value: '400' } });
    fireEvent.blur(in3);
    const values = () => within(kbq()).getAllByRole('textbox').map((i) => (i as HTMLInputElement).value);
    expect(values()).toEqual(['350', '345', '400']);
    fireEvent.click(one(kbq(), '[data-slot="launch-edit-save"]'));
    expect(saveLaunchPlan).toHaveBeenCalledWith('KB120', 'q16', 'Q', [-400, -350, -345]);
    await waitFor(() => expect(values()).toEqual(['400', '350', '345']));
  });

  it('IN-03 저장 중에 고친 입력은 ok 응답(서버 값)이 와도 덮어쓰지 않는다(안 고친 경우의 다시 열기는 WR-01 단언)', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
    let answer!: (v: Awaited<ReturnType<typeof saveLaunchPlan>>) => void;
    vi.mocked(saveLaunchPlan).mockReturnValue(new Promise((r) => (answer = r)));
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    const in3 = () => within(kbq()).getByLabelText('3번 조각 시각(µs)') as HTMLInputElement;
    // 저장 중 — 3번을 −320 으로 고친다.
    fireEvent.change(in3(), { target: { value: '320' } });
    answer({
      result: { server: 'KB120', outcome: 'ok', usersRev: '12' },
      plan: okServer([-340, -335, -320], NEW_Q, -245),
      change: null,
    });
    await waitFor(() =>
      expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`),
    );
    expect(in3().value).toBe('320');
    expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(false);
  });

  it('R2-WR-01 다시 읽기가 실패 모양(두 서버 offline 200) → 보낸 값 · 편집 칸 · 결과 줄 · 다른 서버 계획 유지', async () => {
    const offline: LaunchPlanResponse = {
      servers: { KB120: { status: 'offline', message: 'relay 처리에 실패했어요' }, KYOBO119: { status: 'offline' } },
      changes: [],
    };
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockResolvedValueOnce({ kind: 'ready', resp: offline });
    vi.mocked(saveLaunchPlan).mockResolvedValue({
      result: { server: 'KB120', outcome: 'ok', usersRev: '12' },
      plan: null,
      change: null,
    });
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenLastCalledWith({ fresh: true }));
    // 다시 읽기 응답이 반영될 틈을 준 뒤에도 그대로다.
    await new Promise((r) => setTimeout(r, 0));
    expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`);
    expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toMatch(/^저장됨 · /);
    expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(true);
    // 다른 서버(교보119) 계획은 교보119 칩에서 그대로
    switchGw('KYOBO119');
    expect(one(panelOf(container, 'KYOBO119', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
      `3조각 ${M}530 · ${M}520 · ${M}500µs`,
    );
  });

  it('R2-WR-01 늦게 온 다시 읽기는 그 뒤 저장한 서버 값을 되돌리지 않는다(그 서버만 버리고 다른 서버는 반영)', async () => {
    let releaseReload!: (v: { kind: 'ready'; resp: LaunchPlanResponse }) => void;
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockReturnValueOnce(new Promise((r) => (releaseReload = r)));
    const NEW_KYQ = [-530, -515, -500];
    vi.mocked(saveLaunchPlan)
      .mockResolvedValueOnce({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null })
      .mockResolvedValueOnce({
        result: { server: 'KYOBO119', outcome: 'ok', usersRev: '3' },
        plan: okServer([-410, -400, -380], NEW_KYQ, -200),
        change: null,
      });
    const container = await saveKbq();
    // R3-WR-01 다시 읽기 비행 중 — 「다시 읽은 계획」 이라고 말하지 않는다.
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent).toBe(
        'KB120 응답 없음: 반영됐는지 몰라요 — 계획을 다시 읽는 중이에요',
      ),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2); // 다시 읽기 R 이 나갔다(아직 응답 없음)

    // R 이 비행 중에 교보119 칩으로 바꿔 교보119 코스닥을 저장 — 응답이 먼저 온다.
    switchGw('KYOBO119');
    const kyq = () => panelOf(container, 'KYOBO119', 'Q');
    fireEvent.click(one(kyq(), '[data-slot="launch-edit-toggle"]'));
    fireEvent.change(within(kyq()).getByLabelText('2번 조각 시각(µs)'), { target: { value: '-515' } });
    fireEvent.click(one(kyq(), '[data-slot="launch-edit-save"]'));
    await waitFor(() =>
      expect(one(kyq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}530 · ${M}515 · ${M}500µs`),
    );

    // R 이 늦게 도착 — KB120 은 새 값, KYOBO119 는 교보 저장 이전 값.
    releaseReload({ kind: 'ready', resp: planResp({ KB120: okServer([-340, -335, -320], NEW_Q, -245) }) });
    switchGw('KB120');
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
        `3조각 ${M}350 · ${M}340 · ${M}325µs`,
      ),
    );
    // 교보119 로 돌아오면 교보 저장 값 그대로(늦은 R 이 되돌리지 않음) — 다시 연 편집 칸 기준도 그 값이라 저장 비활성.
    switchGw('KYOBO119');
    expect(one(kyq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}530 · ${M}515 · ${M}500µs`);
    expect(kyq().querySelector('[data-slot="launch-edit-save"]')).toBeNull(); // 서버 전환으로 편집 칸은 닫혀 있다
    fireEvent.click(one(kyq(), '[data-slot="launch-edit-toggle"]'));
    expect((within(kyq()).getByLabelText('2번 조각 시각(µs)') as HTMLInputElement).value).toBe('515');
    expect(one(kyq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(true);
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, 'UNAUTHENTICATED', '로그인이 필요합니다.', 'KB120 실패: 로그인이 만료됐어요 — 다시 로그인한 뒤 저장하세요'],
    [400, 'VALIDATION_FAILED', 'offsets_us: 비었음', 'KB120 실패: 요청 거부(400) · offsets_us: 비었음'],
  ])('R2-IN-01 server %i 거부 → 확정 실패 문구(「몰라요」 아님) · 다시 읽지 않는다', async (status, code, message, text) => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
    vi.mocked(saveLaunchPlan).mockRejectedValue(new ApiClientError({ code, message, status }));
    const container = await saveKbq();
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent).toBe(text),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
  });

  it('R2-IN-01 5xx · 타임아웃(status 0) ApiClientError 는 그대로 결과 모름 · 다시 읽기', async () => {
    for (const status of [502, 0]) {
      vi.mocked(fetchLaunchPlan).mockReset();
      vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
      vi.mocked(saveLaunchPlan).mockRejectedValue(new ApiClientError({ code: 'X', message: 'x', status }));
      const container = await saveKbq();
      // 다시 읽기(planResp · 이력 행 없음)는 저장 처리 뒤인지 모른다 — 「확인」 아님(R3-IN-01).
      await waitFor(() =>
        expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent).toBe(UNPROVEN_LINE),
      );
      await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(2));
      cleanup();
    }
  });

  it('R3-WR-01 다시 읽기가 KB120 값을 반영하면 「응답 없음」 줄은 읽는 중 → 「다시 읽은 계획으로 확인」', async () => {
    let releaseReload!: (v: { kind: 'ready'; resp: LaunchPlanResponse }) => void;
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockReturnValueOnce(new Promise((r) => (releaseReload = r)));
    vi.mocked(saveLaunchPlan).mockResolvedValue({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null });
    const container = await saveKbq();
    const line = () => one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent;
    await waitFor(() => expect(line()).toBe('KB120 응답 없음: 반영됐는지 몰라요 — 계획을 다시 읽는 중이에요'));
    releaseReload({ kind: 'ready', resp: reloaded() });
    await waitFor(() => expect(line()).toBe('KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인'));
    expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
      `3조각 ${M}350 · ${M}340 · ${M}325µs`,
    );
  });

  // R3-WR-01 — 다시 읽기가 대상 서버(KB120) 값을 못 가져오면 보이는 계획은 저장 전 값 그대로이고, 결과 줄이 그 사실을 말한다.
  const REREAD_FAILED_LINE =
    'KB120 응답 없음: 반영됐는지 몰라요 — 계획을 다시 읽지 못했어요(보이는 값은 저장 전 값일 수 있어요) · 잠시 뒤 새로고침';
  type PlanFetch = Awaited<ReturnType<typeof fetchLaunchPlan>>;
  const REREAD_MISSES: [string, () => Promise<PlanFetch>][] = [
    ['그 서버 timeout', async () => ({ kind: 'ready', resp: planResp({ KB120: { status: 'timeout' } }) })],
    ['그 서버 offline', async () => ({ kind: 'ready', resp: planResp({ KB120: { status: 'offline', message: 'x' } }) })],
    ['그 서버 failed', async () => ({ kind: 'ready', resp: planResp({ KB120: { status: 'failed', code: 10, message: 'x' } }) })],
    ['404 absent', async () => ({ kind: 'absent' })],
    ['요청 throw', () => Promise.reject(new Error('network'))],
  ];
  const SAVE_UNKNOWNS: [string, () => void][] = [
    [
      '응답 timeout',
      () =>
        vi.mocked(saveLaunchPlan).mockResolvedValue({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null }),
    ],
    ['요청 throw', () => vi.mocked(saveLaunchPlan).mockRejectedValue(new Error('timeout'))],
  ];
  it.each(SAVE_UNKNOWNS.flatMap(([s, save]) => REREAD_MISSES.map(([r, reread]) => [s, r, save, reread] as const)))(
    'R3-WR-01 저장 %s → 다시 읽기 %s → 결과 줄 「다시 읽지 못했어요」 · 계획 줄은 저장 전 값',
    async (_s, _r, save, reread) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.mocked(fetchLaunchPlan)
        .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
        .mockImplementationOnce(reread);
      save();
      const container = await saveKbq();
      const kbq = () => panelOf(container, 'KB120', 'Q');
      await waitFor(() => expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(REREAD_FAILED_LINE));
      expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
      expect(one(kbq(), '[data-slot="launch-plan-line"]').textContent).toBe(`3조각 ${M}350 · ${M}345 · ${M}325µs`);
      warn.mockRestore();
    },
  );

  it('R3-WR-01 다시 읽기 결과는 그 저장에만 붙는다 — 같은 칸을 다시 저장했으면 앞 다시 읽기의 결과는 버린다', async () => {
    let releaseFirst!: (v: PlanFetch) => void;
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockReturnValueOnce(new Promise((r) => (releaseFirst = r)))
      .mockReturnValueOnce(new Promise(() => {})); // 두 번째 저장의 다시 읽기 — 끝나지 않는다
    vi.mocked(saveLaunchPlan).mockResolvedValue({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null });
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    const line = () => one(kbq(), '[data-slot="launch-plan-result-line"]')?.textContent;
    const PENDING = 'KB120 응답 없음: 반영됐는지 몰라요 — 계획을 다시 읽는 중이에요';
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(false));
    // 같은 칸 다시 저장(입력 그대로 · 서버 값과 다르니 「저장」 이 켜져 있다) — 또 결과 모름.
    fireEvent.click(one(kbq(), '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(line()).toBe(PENDING));
    // 앞 다시 읽기가 이제야 못 읽음으로 끝난다 — 두 번째 저장의 줄을 「못 읽음」 으로 바꾸지 않는다.
    releaseFirst({ kind: 'absent' });
    await new Promise((r) => setTimeout(r, 0));
    expect(line()).toBe(PENDING);
  });

  it('R3-IN-03 요청 throw 는 그 전에 나간 다시 읽기의 그 서버 값을 버린다(다른 서버 값은 반영) · 뒤 다시 읽기가 확인', async () => {
    let releaseFirst!: (v: PlanFetch) => void;
    let releaseSecond!: (v: PlanFetch) => void;
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: planResp() })
      .mockReturnValueOnce(new Promise((r) => (releaseFirst = r)))
      .mockReturnValueOnce(new Promise((r) => (releaseSecond = r)));
    vi.mocked(saveLaunchPlan)
      .mockResolvedValueOnce({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null })
      .mockRejectedValueOnce(new Error('network'));
    const container = await saveKbq();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    const kyq = () => panelOf(container, 'KYOBO119', 'Q');
    const planLine = (p: HTMLElement) => one(p, '[data-slot="launch-plan-line"]').textContent;
    const PENDING = 'KB120 응답 없음: 반영됐는지 몰라요 — 계획을 다시 읽는 중이에요';
    // 저장 1(응답 timeout) → 다시 읽기 R1 비행 중.
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(one(kbq(), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(false));
    // 같은 칸 저장 2 — 요청 throw. 그 서버 세대를 올리고 다시 읽기 R2 를 보낸다.
    fireEvent.click(one(kbq(), '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(PENDING));

    // R1 이 늦게 도착 — KB120 은 저장 2 이전에 읽은 값(버려야 함), KYOBO119 는 이 탭이 바꾼 적 없는 새 값(반영).
    releaseFirst({
      kind: 'ready',
      resp: planResp({
        KB120: okServer([-340, -335, -320], [-360, -355, -330], -245),
        KYOBO119: okServer([-410, -400, -380], [-530, -515, -500], -200),
      }),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(planLine(kbq())).toBe(`3조각 ${M}350 · ${M}345 · ${M}325µs`); // 저장 전 값 그대로 — R1 의 KB120 값은 버렸다
    expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(PENDING); // R1 결과는 저장 1 몫 — 버린다

    // R2 — 이 저장의 이력 행이 보인다 → 반영 · 확인. (KYOBO119 는 R2 에서 offline — R1 이 반영한 값이 남는지 아래에서 본다)
    const r2 = reloaded();
    releaseSecond({
      kind: 'ready',
      resp: { ...r2, servers: { ...r2.servers, KYOBO119: { status: 'offline' } }, changes: [savedRow()] },
    });
    await waitFor(() =>
      expect(one(kbq(), '[data-slot="launch-plan-result-line"]').textContent).toBe(
        'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인',
      ),
    );
    expect(planLine(kbq())).toBe(`3조각 ${M}350 · ${M}340 · ${M}325µs`);
    // R1 의 KYOBO119 새 값(이 탭이 바꾼 적 없는 서버)은 반영됐다 — 교보119 칩에서 확인.
    switchGw('KYOBO119');
    expect(planLine(kyq())).toBe(`3조각 ${M}530 · ${M}515 · ${M}500µs`);
  });

  it('failed · plan null → 다시 읽지 않는다(거부 = 바뀐 것 없음)', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
    vi.mocked(saveLaunchPlan).mockResolvedValue({
      result: { server: 'KB120', outcome: 'failed', code: 1, message: '발사 시각 범위 밖' },
      plan: null,
      change: null,
    });
    const container = await saveKbq();
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-result-line"]').textContent).toBe(
        'KB120 실패: 발사 시각 범위 밖',
      ),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261107-iep — 서버 전환(클라이언트 필터 · 편집 칸 닫힘)
// ─────────────────────────────────────────────────────────────────────────────

describe('LaunchMapTab — 서버 전환(quick-261107-iep)', () => {
  afterEach(() => {
    vi.mocked(fetchLaunchMap).mockReset();
    vi.mocked(fetchLaunchPlan).mockReset();
    vi.mocked(saveLaunchPlan).mockReset();
  });

  const tab = (gw: string) => <LaunchMapTab gw={gw} fire="q16" range="all" onFire={vi.fn()} onRange={vi.fn()} />;

  async function mount() {
    vi.mocked(fetchLaunchMap).mockResolvedValue(Q16_ALL);
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planResp() });
    const r = render(tab('KB120'));
    await waitFor(() =>
      expect(one(panelOf(r.container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe(
        `3조각 ${M}350 · ${M}345 · ${M}325µs`,
      ),
    );
    return r;
  }

  it('gw 를 바꿔 다시 그려도 지도 · 계획 재요청 0 · 패널은 그 서버 2개', async () => {
    const { container, rerender } = await mount();
    expect(fetchLaunchMap).toHaveBeenCalledTimes(1);
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
    for (const gw of ['KYOBO119', 'KYOBO112', 'KB120'] as const) {
      rerender(tab(gw));
      expect(slots(container, 'launch-panel').map((p) => p.dataset.gateway)).toEqual([gw, gw]);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchLaunchMap).toHaveBeenCalledTimes(1);
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
  });

  it('KB120 코스닥 편집 칸을 연 채 교보119 로 → 편집 칸 없음 → 다시 KB120 → 여전히 닫힘', async () => {
    const { container, rerender } = await mount();
    const kbq = () => panelOf(container, 'KB120', 'Q');
    fireEvent.click(one(kbq(), '[data-slot="launch-edit-toggle"]'));
    expect(kbq().querySelector('[data-slot="launch-edit-save"]')).not.toBeNull();

    rerender(tab('KYOBO119'));
    expect(container.querySelector('[data-slot="launch-edit-save"]')).toBeNull();

    rerender(tab('KB120'));
    expect(container.querySelector('[data-slot="launch-edit-save"]')).toBeNull();
    expect(kbq().querySelector('[data-slot="launch-edit-toggle"]')).not.toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261125-lju — 탐침 저장(LaunchMapTab · 패널마다 칩 편집 칸)
// ─────────────────────────────────────────────────────────────────────────────

describe('LaunchMapTab — 탐침 저장(quick-261125-lju)', () => {
  afterEach(() => {
    vi.mocked(fetchLaunchMap).mockReset();
    vi.mocked(fetchLaunchPlan).mockReset();
    vi.mocked(saveLaunchPlan).mockReset();
    vi.mocked(saveLaunchTailProbe).mockReset();
  });

  const K0 = [-315, -305];
  const SENT = [-305, -300, 30];
  /** KB120 서버 — Q16 K 탐침 = k. */
  const kbWith = (k: number[]): LaunchPlanServer => withTpRows(planResp().servers.KB120!, tpRows(k, [-320, -310, -310]));
  const respWith = (k: number[], rows: LaunchTailProbeChangeRow[] = []): LaunchPlanResponse => ({
    ...planResp(),
    servers: { ...planResp().servers, KB120: kbWith(k) },
    tail_probe_changes: rows,
  });
  const tpRow = (over: Partial<LaunchTailProbeChangeRow> = {}): LaunchTailProbeChangeRow => ({
    id: 301,
    at: '2026-11-07T06:00:00Z',
    admin_email: 'a@b.c',
    gateway: 'KB120',
    fire: 'q16',
    market: 'K',
    before_count: null,
    before_step_us: null,
    after_count: null,
    after_step_us: null,
    before_offsets_us: K0,
    after_offsets_us: SENT,
    outcome: 'ok',
    code: null,
    message: null,
    plan_rev: 8,
    ...over,
  });
  const kPanel = (c: HTMLElement) => panelOf(c, 'KB120', 'K');
  const summaryK = (c: HTMLElement) => one(kPanel(c), '[data-slot="launch-tail-probe-summary"]').textContent;
  const chipInputs = (el: HTMLElement) => slots(el, 'launch-tail-probe-chip-input') as HTMLInputElement[];
  const tab = (gw: string, fire: 'q16' | 'n0930' = 'q16') => (
    <LaunchMapTab gw={gw} fire={fire} range="all" onFire={vi.fn()} onRange={vi.fn()} />
  );

  /** KB120 16:00 코스피 탐침 칸을 열어 「+ 추가」(−295) · 1번 칩을 「+30」 · 2번 칩을 「300」 으로 → 정렬 [−305, −300, +30]. */
  async function openTp(save = true) {
    vi.mocked(fetchLaunchMap).mockResolvedValue(Q16_ALL);
    const r = render(tab('KB120'));
    await waitFor(() => expect(summaryK(r.container)).toBe(`탐침 2발 · ${M}315 · ${M}305µs`));
    fireEvent.click(one(kPanel(r.container), '[data-slot="launch-edit-toggle"]'));
    fireEvent.click(one(kPanel(r.container), '[data-slot="launch-tail-probe-add"]'));
    expect(chipInputs(kPanel(r.container)).map((i) => i.value)).toEqual(['315', '305', '295']);
    fireEvent.change(chipInputs(kPanel(r.container))[0]!, { target: { value: '+30' } });
    fireEvent.change(chipInputs(kPanel(r.container))[2]!, { target: { value: '300' } });
    // 입력 중 칩 자리는 그대로(정렬은 저장 값에만).
    expect(chipInputs(kPanel(r.container)).map((i) => i.value)).toEqual(['+30', '305', '300']);
    if (save) fireEvent.click(one(kPanel(r.container), '[data-slot="launch-edit-save"]'));
    return r;
  }

  it('저장 ok + plan → PUT 1건(KB120 · q16 · K · 정렬 값) · 결과 줄 · 값 줄 갱신 · 정렬된 서버 값으로 다시 열림 · 이력 +1 · 재요청 0', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0, [tpRow({ id: 300, after_offsets_us: K0, before_offsets_us: null })]) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({ result: { server: 'KB120', outcome: 'ok' }, plan: kbWith(SENT), change: tpRow() });
    const { container } = await openTp();
    await waitFor(() => expect(summaryK(container)).toBe(`탐침 3발 · ${M}305 · ${M}300 · +30µs`));
    expect(saveLaunchTailProbe).toHaveBeenCalledTimes(1);
    expect(saveLaunchTailProbe).toHaveBeenCalledWith('KB120', 'q16', 'K', SENT);
    expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toMatch(
      /^저장됨 · \d\d:\d\d · 다음 16:00 발사부터$/,
    );
    expect(chipInputs(kPanel(container)).map((i) => i.value)).toEqual(['305', '300', '+30']);
    expect(one(kPanel(container), '[data-slot="launch-edit-save"]').hasAttribute('disabled')).toBe(true);
    expect(kPanel(container).querySelector('[data-slot="launch-tail-probe-history-fold"]')).toBeNull(); // 이력 표 없음(261127)
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
    expect(fetchLaunchMap).toHaveBeenCalledTimes(1);
  });

  it('저장 ok + plan null → 보낸 값으로 먼저 맞춤 + /plan 1회 다시 읽기', async () => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(K0) })
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(SENT) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({ result: { server: 'KB120', outcome: 'ok' }, plan: null, change: null });
    const { container } = await openTp();
    await waitFor(() => expect(summaryK(container)).toBe(`탐침 3발 · ${M}305 · ${M}300 · +30µs`));
    await waitFor(() => expect(fetchLaunchPlan).toHaveBeenCalledTimes(2));
  });

  it('응답 timeout → 「응답 없음」 + 다시 읽기', async () => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(K0) })
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(SENT) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({ result: { server: 'KB120', outcome: 'timeout' }, plan: null, change: null });
    const { container } = await openTp();
    await waitFor(() =>
      expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toBe(
        'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인',
      ),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
    expect(summaryK(container)).toBe(`탐침 3발 · ${M}305 · ${M}300 · +30µs`);
  });

  it('4xx → 「실패」 · 다시 읽기 없음', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    vi.mocked(saveLaunchTailProbe).mockRejectedValue(
      new ApiClientError({ code: 'VALIDATION_FAILED', message: 'offsets_us: 정수', status: 400 }),
    );
    const { container } = await openTp();
    await waitFor(() =>
      expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toBe(
        'KB120 실패: 요청 거부(400) · offsets_us: 정수',
      ),
    );
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
  });

  it.each<[string, LaunchTailProbeChangeRow[], string]>([
    ['이 저장 행 보임', [tpRow({ id: 302 })], 'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽은 계획으로 확인'],
    ['행 없음', [], 'KB120 응답 없음: 반영됐는지 몰라요 — 다시 읽었지만 서버가 이 저장을 처리하기 전 값일 수 있어요 · 잠시 뒤 새로고침'],
  ])('요청 throw → timeout + 다시 읽기 · %s', async (_l, rows, line) => {
    vi.mocked(fetchLaunchPlan)
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(K0, [tpRow({ id: 301, after_offsets_us: K0 })]) })
      .mockResolvedValueOnce({ kind: 'ready', resp: respWith(SENT, rows) });
    vi.mocked(saveLaunchTailProbe).mockRejectedValue(new Error('network'));
    const { container } = await openTp();
    await waitFor(() => expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toBe(line));
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(2);
  });

  it('failed code 1 → 서버 문구 원문이 결과 줄에 · 값 줄 그대로 · 다시 읽기 없음', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({
      result: { server: 'KB120', outcome: 'failed', code: 1, message: '오프셋은 작은 값부터 차례로(같은 값 허용)' },
      plan: null,
      change: tpRow({ outcome: 'failed', code: 1, message: '오프셋은 작은 값부터 차례로(같은 값 허용)' }),
    });
    const { container } = await openTp();
    await waitFor(() =>
      expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toContain(
        '오프셋은 작은 값부터 차례로(같은 값 허용)',
      ),
    );
    expect(summaryK(container)).toBe(`탐침 2발 · ${M}315 · ${M}305µs`);
    expect(fetchLaunchPlan).toHaveBeenCalledTimes(1);
  });

  it('한 번에 하나 — 코스피 「고치기」(발사 시각 + 탐침 한 칸) → 코스닥 「고치기」(코스피 닫힘) → 다시 누르면 닫힘', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    const { container } = await openTp(false);
    const q = () => panelOf(container, 'KB120', 'Q');
    expect(slots(kPanel(container), 'launch-panel-editor')).toHaveLength(1);
    expect(slots(kPanel(container), 'launch-plan-editor')).toHaveLength(1);
    expect(slots(kPanel(container), 'launch-tail-probe-editor')).toHaveLength(1);
    expect(one(kPanel(container), '[data-slot="launch-edit-toggle"]').textContent).toBe('닫기');
    fireEvent.click(one(q(), '[data-slot="launch-edit-toggle"]'));
    expect(slots(container, 'launch-panel-editor')).toHaveLength(1);
    expect(slots(q(), 'launch-plan-editor')).toHaveLength(1);
    expect(slots(q(), 'launch-tail-probe-editor')).toHaveLength(1);
    fireEvent.click(one(q(), '[data-slot="launch-edit-toggle"]'));
    expect(slots(container, 'launch-panel-editor')).toHaveLength(0);
  });

  it('저장 하나 — 발사 시각 · 탐침 둘 다 바꾸면 PUT 2건(발사 시각 → 탐침) · 결과 줄 구역마다 · 「바뀐 것」', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    const order: string[] = [];
    vi.mocked(saveLaunchPlan).mockImplementation(async () => {
      order.push('plan');
      return { result: { server: 'KB120', outcome: 'ok' }, plan: kbWith(K0), change: null };
    });
    vi.mocked(saveLaunchTailProbe).mockImplementation(async () => {
      order.push('tp');
      return { result: { server: 'KB120', outcome: 'ok' }, plan: kbWith(SENT), change: null };
    });
    const { container } = await openTp(false);
    fireEvent.change(within(kPanel(container)).getByLabelText('1번 조각 시각(µs)'), { target: { value: '345' } });
    expect(one(kPanel(container), '[data-slot="launch-edit-changed"]').textContent).toBe('바뀐 것 발사 시각 · 탐침');
    fireEvent.click(one(kPanel(container), '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(summaryK(container)).toBe(`탐침 3발 · ${M}305 · ${M}300 · +30µs`));
    expect(order).toEqual(['plan', 'tp']);
    expect(saveLaunchPlan).toHaveBeenCalledWith('KB120', 'q16', 'K', [-345, -335, -320]);
    expect(saveLaunchTailProbe).toHaveBeenCalledWith('KB120', 'q16', 'K', SENT);
    expect(one(kPanel(container), '[data-slot="launch-plan-result-line"]').textContent).toMatch(/^저장됨 · /);
    expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toMatch(/^저장됨 · /);
  });

  it('저장 하나 — 탐침만 바꾸면 PUT 1건(탐침) · 발사 시각 PUT 없음', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({ result: { server: 'KB120', outcome: 'ok' }, plan: kbWith(SENT), change: null });
    const { container } = await openTp(false);
    expect(one(kPanel(container), '[data-slot="launch-edit-changed"]').textContent).toBe('바뀐 것 탐침');
    fireEvent.click(one(kPanel(container), '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(saveLaunchTailProbe).toHaveBeenCalledTimes(1));
    expect(saveLaunchPlan).not.toHaveBeenCalled();
    expect(kPanel(container).querySelector('[data-slot="launch-plan-result"]')).toBeNull();
  });

  it('발사 시각이 4xx 로 거부돼도 탐침은 보낸다 · 발사 시각 「실패」 줄 + 탐침 「저장됨」 줄 · 고친 발사 시각은 남아 다시 저장 가능', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    vi.mocked(saveLaunchPlan).mockRejectedValue(new ApiClientError({ code: 'BAD_REQUEST', message: '요청 거부', status: 400 }));
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({ result: { server: 'KB120', outcome: 'ok' }, plan: kbWith(SENT), change: null });
    const { container } = await openTp(false);
    fireEvent.change(within(kPanel(container)).getByLabelText('1번 조각 시각(µs)'), { target: { value: '345' } });
    fireEvent.click(one(kPanel(container), '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(saveLaunchTailProbe).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(one(kPanel(container), '[data-slot="launch-tail-probe-result-line"]').textContent).toMatch(/^저장됨 · /),
    );
    expect(one(kPanel(container), '[data-slot="launch-plan-result-line"]').textContent).toContain('실패');
    expect(within(kPanel(container)).getByLabelText<HTMLInputElement>('1번 조각 시각(µs)').value).toBe('345');
    expect(one(kPanel(container), '[data-slot="launch-edit-changed"]').textContent).toBe('바뀐 것 발사 시각');
    expect((one(kPanel(container), '[data-slot="launch-edit-save"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('전체 이동 하나 — 기본은 발사 시각 · 탐침을 같이 · 「탐침」 을 끄면 발사 시각만 · 한 구역이라도 검증 오류면 저장 비활성', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    vi.mocked(fetchLaunchMap).mockResolvedValue(Q16_ALL);
    const { container } = render(tab('KB120'));
    await waitFor(() => expect(summaryK(container)).toBe(`탐침 2발 · ${M}315 · ${M}305µs`));
    fireEvent.click(one(kPanel(container), '[data-slot="launch-edit-toggle"]'));
    const planVals = () => (slots(kPanel(container), 'launch-plan-input') as HTMLInputElement[]).map((i) => i.value);
    const shift = (d: number) => one(kPanel(container), `[data-slot="launch-edit-shift"][data-delta="${d}"]`);
    fireEvent.click(shift(-5));
    expect(planVals()).toEqual(['345', '340', '325']);
    expect(chipInputs(kPanel(container)).map((i) => i.value)).toEqual(['320', '310']);
    const tpToggle = one(kPanel(container), '[data-slot="launch-edit-move"][data-move="tail-probe"]');
    expect(tpToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(tpToggle);
    expect(tpToggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(shift(5));
    expect(planVals()).toEqual(['340', '335', '320']);
    expect(chipInputs(kPanel(container)).map((i) => i.value)).toEqual(['320', '310']);
    fireEvent.change(chipInputs(kPanel(container))[0]!, { target: { value: 'x' } });
    expect((one(kPanel(container), '[data-slot="launch-edit-save"]') as HTMLButtonElement).disabled).toBe(true);
    expect(kPanel(container).querySelector('[data-slot="launch-edit-changed"]')).toBeNull();
  });

  it('서버 칩 · 발사가 바뀌면 닫힘(돌아와도 닫힌 채)', async () => {
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: respWith(K0) });
    const r = await openTp(false);
    expect(slots(r.container, 'launch-tail-probe-editor')).toHaveLength(1);
    r.rerender(tab('KYOBO119'));
    expect(slots(r.container, 'launch-tail-probe-editor')).toHaveLength(0);
    r.rerender(tab('KB120'));
    expect(slots(r.container, 'launch-tail-probe-editor')).toHaveLength(0);
    fireEvent.click(one(kPanel(r.container), '[data-slot="launch-edit-toggle"]'));
    expect(slots(r.container, 'launch-tail-probe-editor')).toHaveLength(1);
    r.rerender(tab('KB120', 'n0930'));
    expect(slots(r.container, 'launch-tail-probe-editor')).toHaveLength(0);
  });

  it('교보 09:00:30 N 공통 — 코스닥 패널에서 열어도 K 행 값 · 저장 PUT 1건 market K · 저장 뒤 두 패널 같은 값', async () => {
    const kyWith = (k: number[], q: number[]): LaunchPlanServer =>
      withTpRows(planResp().servers.KYOBO119!, tpRows([-520, -300], [-400], k, q));
    const resp = (k: number[], q: number[]): LaunchPlanResponse => ({
      ...planResp(),
      servers: { ...planResp().servers, KYOBO119: kyWith(k, q) },
      tail_probe_changes: [],
    });
    vi.mocked(fetchLaunchMap).mockResolvedValue(n0930());
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: resp([-30], [-99]) });
    vi.mocked(saveLaunchTailProbe).mockResolvedValue({
      result: { server: 'KYOBO119', outcome: 'ok' },
      plan: kyWith([-30, -20], [-30, -20]),
      change: null,
    });
    const { container } = render(tab('KYOBO119', 'n0930'));
    const sumOf = (m: string) => one(panelOf(container, 'KYOBO119', m), '[data-slot="launch-tail-probe-summary"]').textContent;
    await waitFor(() => expect(sumOf('Q')).toBe(`탐침 1발 · ${M}30µs`));
    expect(sumOf('K')).toBe(`탐침 1발 · ${M}30µs`);
    const q = panelOf(container, 'KYOBO119', 'Q');
    fireEvent.click(one(q, '[data-slot="launch-edit-toggle"]'));
    expect(chipInputs(q).map((i) => i.value)).toEqual(['30']);
    expect(q.textContent).toContain('코스피 · 코스닥 공통');
    fireEvent.click(one(q, '[data-slot="launch-tail-probe-add"]'));
    fireEvent.click(one(q, '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(sumOf('Q')).toBe(`탐침 2발 · ${M}30 · ${M}20µs`));
    expect(sumOf('K')).toBe(`탐침 2발 · ${M}30 · ${M}20µs`);
    expect(saveLaunchTailProbe).toHaveBeenCalledTimes(1);
    expect(saveLaunchTailProbe).toHaveBeenCalledWith('KYOBO119', 'n0930', 'K', [-30, -20]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 인박스 261109-kyobo-n-single-field — 교보 09:00:30 N 공통 한 값 · 저장 K → Q 두 번
// ─────────────────────────────────────────────────────────────────────────────

describe('LaunchMapTab — 교보 09:00:30 N 공통 칸(인박스 261109-kyobo-n-single-field)', () => {
  /** 교보119 N 만 K · Q 따로 둔 서버(나머지는 okServer 그대로). */
  const kyoboN = (k: number, q: number): LaunchPlanServer => ({
    status: 'ok',
    plan_rev: 7,
    updated_at: '2026-10-27T13:41:00Z',
    entries: [
      { profile: 'Q16', market: 'K', offsets_us: [-410, -400, -380] },
      { profile: 'Q16', market: 'Q', offsets_us: [-530, -520, -500] },
      { profile: 'N', market: 'K', offsets_us: [k] },
      { profile: 'N', market: 'Q', offsets_us: [q] },
    ],
  });
  const saved = (gateway: string, k: number, q: number) => ({
    result: { server: gateway, outcome: 'ok' as const, code: 0 },
    plan: kyoboN(k, q),
    change: null,
  });

  afterEach(() => {
    vi.mocked(fetchLaunchMap).mockReset();
    vi.mocked(fetchLaunchPlan).mockReset();
    vi.mocked(saveLaunchPlan).mockReset();
  });

  async function openN(gw: string, market: 'K' | 'Q', plan: LaunchPlanResponse): Promise<HTMLElement> {
    vi.mocked(fetchLaunchMap).mockResolvedValue(n0930());
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: plan });
    const { container } = render(
      <LaunchMapTab gw={gw} fire="n0930" range="10d" onFire={vi.fn()} onRange={vi.fn()} />,
    );
    await waitFor(() => expect(panelOf(container, gw, market).querySelector('[data-slot="launch-edit-toggle"]')).not.toBeNull());
    fireEvent.click(one(panelOf(container, gw, market), '[data-slot="launch-edit-toggle"]'));
    return panelOf(container, gw, market);
  }

  it('교보 코스닥 패널에서 열어도 N/K 값 · 「코스피 · 코스닥 공통 한 값」 · 갈라짐 줄 없음', async () => {
    const p = await openN('KYOBO119', 'Q', planResp({ KYOBO119: kyoboN(-349, -349) }));
    expect((within(p).getByLabelText('발사 시각(µs)') as HTMLInputElement).value).toBe('349');
    expect(one(p, '[data-slot="launch-plan-scope"]').textContent).toContain('코스피 · 코스닥 공통 한 값');
    expect(p.querySelector('[data-slot="launch-plan-split"]')).toBeNull();
    expect((one(p, '[data-slot="launch-edit-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('저장 = op 8 K → Q 두 번 같은 값 · 두 패널 계획 줄이 같은 값', async () => {
    vi.mocked(saveLaunchPlan)
      .mockResolvedValueOnce(saved('KYOBO119', -340, -349))
      .mockResolvedValueOnce(saved('KYOBO119', -340, -340));
    const p = await openN('KYOBO119', 'Q', planResp({ KYOBO119: kyoboN(-349, -349) }));
    fireEvent.change(within(p).getByLabelText('발사 시각(µs)'), { target: { value: '-340' } });
    fireEvent.click(one(p, '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(saveLaunchPlan).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveLaunchPlan).mock.calls).toEqual([
      ['KYOBO119', 'n0930', 'K', [-340]],
      ['KYOBO119', 'n0930', 'Q', [-340]],
    ]);
    const c = p.ownerDocument.body;
    await waitFor(() => {
      for (const m of ['K', 'Q'])
        expect(one(panelOf(c, 'KYOBO119', m), '[data-slot="launch-plan-line"]').textContent).toBe(`${M}340µs`);
    });
  });

  it('앞(K) 저장이 ok 가 아니면 Q 는 보내지 않는다', async () => {
    vi.mocked(saveLaunchPlan).mockResolvedValueOnce({
      result: { server: 'KYOBO119', outcome: 'failed', code: 3, message: '거부' },
      plan: null,
      change: null,
    });
    const p = await openN('KYOBO119', 'K', planResp({ KYOBO119: kyoboN(-349, -349) }));
    fireEvent.change(within(p).getByLabelText('발사 시각(µs)'), { target: { value: '-340' } });
    fireEvent.click(one(p, '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(p.querySelector('[data-slot="launch-plan-result-line"]')).not.toBeNull());
    expect(saveLaunchPlan).toHaveBeenCalledTimes(1);
  });

  it('K −349 · Q −348 갈라짐 → 안내 줄 · 값 그대로여도 저장 켜짐 → K · Q 둘 다 −349', async () => {
    vi.mocked(saveLaunchPlan)
      .mockResolvedValueOnce(saved('KYOBO119', -349, -348))
      .mockResolvedValueOnce(saved('KYOBO119', -349, -349));
    const p = await openN('KYOBO119', 'Q', planResp({ KYOBO119: kyoboN(-349, -348) }));
    expect(one(p, '[data-slot="launch-plan-split"]').textContent).toBe(
      `지금 코스피 ${M}349 · 코스닥 ${M}348µs 로 갈라져 있어요 — 저장하면 하나로 맞춰요`,
    );
    const save = one(p, '[data-slot="launch-edit-save"]') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(saveLaunchPlan).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveLaunchPlan).mock.calls.map((c) => c[2])).toEqual(['K', 'Q']);
    await waitFor(() => expect(p.querySelector('[data-slot="launch-plan-split"]')).toBeNull());
  });

  it('KB 는 그대로 — 시장별 「각각 한 값」 · 저장 1번(그 패널 시장)', async () => {
    vi.mocked(saveLaunchPlan).mockResolvedValueOnce({
      result: { server: 'KB120', outcome: 'ok', code: 0 },
      plan: okServer([-340, -335, -320], [-350, -345, -325], -240),
      change: null,
    });
    const p = await openN('KB120', 'Q', planResp());
    expect(one(p, '[data-slot="launch-plan-scope"]').textContent).toContain('각각 한 값');
    fireEvent.change(within(p).getByLabelText('발사 시각(µs)'), { target: { value: '-240' } });
    fireEvent.click(one(p, '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(saveLaunchPlan).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveLaunchPlan).mock.calls[0]).toEqual(['KB120', 'n0930', 'Q', [-240]]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261125-c2i — 08:30 G2(인박스 261125-sigan-ttaeng-g2)
// ─────────────────────────────────────────────────────────────────────────────

describe('08:30 G2 지도(quick-261125-c2i)', () => {
  const G2_HEAD = { profile: 'G2', fire_exchange: 'KRX', fire_base: '08:30:00' } as const;
  const g2Piece = (gateway: string, market: string, wire: number, rel: number, result: string): LaunchMapPiece =>
    nPiece({ gateway, market, wire, sent_rel_us: rel, result, profile: 'G2', fire_exchange: 'KRX', side: null });
  /** 11/26 08:30 — KB120 · 교보119 코스피 · 코스닥 G2 조각 + G2 머리(합성). */
  const g0830 = (): LaunchMapResponse => ({
    days: ['20261126'],
    heads: [
      head({ ...G2_HEAD, trade_date: '20261126', gateway: 'KB120', market: 'K', next_offset_us: 12000 }),
      head({ ...G2_HEAD, trade_date: '20261126', gateway: 'KB120', market: 'Q', next_offset_us: 0 }),
      head({ ...G2_HEAD, trade_date: '20261126', gateway: 'KYOBO119', market: 'Q', next_offset_us: 0 }),
    ],
    pieces: [
      g2Piece('KB120', 'K', 0, 12000, '접수'),
      g2Piece('KB120', 'K', 1, 11000, '101'),
      g2Piece('KB120', 'Q', 0, 0, '접수'),
      g2Piece('KYOBO119', 'K', 0, 500, '접수'),
      g2Piece('KYOBO119', 'Q', 0, 0, '접수'),
    ],
  });
  /** 인박스 ⓑ 켬 예시 — 기존 네 행 + 말미 G2/K · G2/Q · tail_probes 는 Q16 · N 만. */
  const withG2 = (s: LaunchPlanServer, k: number, q: number): LaunchPlanServer =>
    s.status === 'ok'
      ? {
          ...s,
          entries: [...s.entries, { profile: 'G2', market: 'K', offsets_us: [k] }, { profile: 'G2', market: 'Q', offsets_us: [q] }],
        }
      : s;
  const withTp = (s: LaunchPlanServer): LaunchPlanServer => withTpRows(s, tpRows([-315, -305], [-320], [-30]));
  /** KB120 = 스위치 켬(G2 행) · 교보119 = 스위치 꺼짐(네 행). 둘 다 tail_probes 있음. */
  const planG2 = (): LaunchPlanResponse => {
    const base = planResp();
    return {
      ...base,
      servers: {
        KB120: withTp(withG2(base.servers.KB120!, 12000, 0)),
        KYOBO119: withTp(base.servers.KYOBO119!),
      },
      tail_probe_changes: [],
    };
  };

  afterEach(() => {
    vi.mocked(fetchLaunchMap).mockReset();
    vi.mocked(fetchLaunchPlan).mockReset();
    vi.mocked(saveLaunchPlan).mockReset();
  });

  it('스위치 꺼진 서버(G2 행 없음) → 패널마다 「이 서버는 08:30 발사를 모름」 · 고치기 비활성 · 「서버 연결 안 됨」 없음', () => {
    const { container } = view({ gw: 'KYOBO119', resp: g0830(), fire: 'g0830', range: '10d', plan: { kind: 'ready', resp: planG2() }, onPanelEdit: vi.fn() });
    for (const m of ['K', 'Q']) {
      const p = panelOf(container, 'KYOBO119', m);
      const line = one(p, '[data-slot="launch-plan-line"]');
      expect(line.textContent).toBe('이 서버는 08:30 발사를 모름');
      expect(line.dataset.tone).toBe('warn');
      expect(p.textContent).not.toContain('서버 연결 안 됨');
      expect((one(p, '[data-slot="launch-edit-toggle"]') as HTMLButtonElement).disabled).toBe(true);
      expect(slots(p, 'launch-next')).toHaveLength(0);
    }
  });

  it('첫 발사 전(days []) 이어도 계획을 읽었으면 패널 · 계획 줄 · 고치기 — 빈 카드 · KPI 없음', () => {
    const onPanelEdit = vi.fn();
    const { container } = view({ resp: { days: [], heads: [], pieces: [] }, fire: 'g0830', range: '10d', plan: { kind: 'ready', resp: planG2() }, onPanelEdit });
    expect(slots(container, 'launch-empty')).toHaveLength(0);
    expect(slots(container, 'launch-kpi')).toHaveLength(0);
    const p = panelOf(container, 'KB120', 'K');
    expect(p.textContent).toContain('이 범위에 발사 없음');
    expect(one(p, '[data-slot="launch-plan-line"]').textContent).toBe('+12,000µs');
    const toggle = one(p, '[data-slot="launch-edit-toggle"]') as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    fireEvent.click(toggle);
    expect(onPanelEdit).toHaveBeenCalledWith({ plan: { gateway: 'KB120', market: 'K', offsets: [12000] }, tailProbe: null });
  });

  it('탐침 줄 · 예정 표식 없음(tail_probes 가 있어도) · 16:00 에서는 패널마다 줄', () => {
    const plan = { kind: 'ready', resp: planG2() } as const;
    const g = view({ resp: g0830(), fire: 'g0830', range: '10d', plan, onPanelEdit: vi.fn() });
    expect(slots(g.container, 'launch-tail-probe')).toHaveLength(0);
    expect(slots(g.container, 'launch-tail-probe-planned')).toHaveLength(0);
    expect(one(panelOf(g.container, 'KB120', 'K'), '[data-slot="launch-plan-line"]').textContent).toBe('+12,000µs');
    g.unmount();
    const q = view({ plan });
    expect(slots(q.container, 'launch-tail-probe')).toHaveLength(2);
    expect(slots(q.container, 'launch-tail-probe-planned').length).toBeGreaterThan(0);
  });

  it('범례 거부 라벨 「101 거부(너무 이름)」 · 마름모 항목 없음 · 푸터 08:30 문구', () => {
    const { container } = view({ resp: g0830(), fire: 'g0830', range: '10d', plan: { kind: 'ready', resp: planG2() } });
    const legend = one(container, '[data-slot="launch-legend"]').textContent;
    expect(legend).toContain('101 거부(너무 이름)');
    expect(legend).not.toContain('101·515 거부');
    expect(legend).not.toContain('마름모');
    expect(one(container, '[data-slot="launch-foot"]').textContent).toContain('08:30 시간외종가 예약');
  });

  it('G2 행 있는 서버 → 「계획 고치기」 켜짐 · 한 값 편집 칸 · 저장은 그 패널 시장 하나(op 8 G2)', async () => {
    vi.mocked(fetchLaunchMap).mockResolvedValue(g0830());
    vi.mocked(fetchLaunchPlan).mockResolvedValue({ kind: 'ready', resp: planG2() });
    const kbAfter = withTp(withG2(planResp().servers.KB120!, 12000, 3000));
    vi.mocked(saveLaunchPlan).mockResolvedValueOnce({
      result: { server: 'KB120', outcome: 'ok', code: 0 },
      plan: kbAfter,
      change: null,
    });
    const { container } = render(<LaunchMapTab gw="KB120" fire="g0830" range="10d" onFire={vi.fn()} onRange={vi.fn()} />);
    await waitFor(() =>
      expect((panelOf(container, 'KB120', 'Q').querySelector('[data-slot="launch-edit-toggle"]') as HTMLButtonElement | null)?.disabled).toBe(false),
    );
    expect(slots(container, 'launch-tail-probe')).toHaveLength(0);
    const p = panelOf(container, 'KB120', 'Q');
    fireEvent.click(one(p, '[data-slot="launch-edit-toggle"]'));
    const input = within(p).getByLabelText('발사 시각(µs)') as HTMLInputElement;
    expect(input.value).toBe('0');
    expect(p.querySelectorAll('[data-slot="launch-plan-input"]')).toHaveLength(1);
    fireEvent.change(input, { target: { value: '+3000' } });
    fireEvent.click(one(p, '[data-slot="launch-edit-save"]'));
    await waitFor(() => expect(saveLaunchPlan).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveLaunchPlan).mock.calls).toEqual([['KB120', 'g0830', 'Q', [3000]]]);
    await waitFor(() =>
      expect(one(panelOf(container, 'KB120', 'Q'), '[data-slot="launch-plan-line"]').textContent).toBe('+3,000µs'),
    );
    expect(one(panelOf(container, 'KB120', 'K'), '[data-slot="launch-plan-line"]').textContent).toBe('+12,000µs');
  });
});
