import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';

/**
 * Phase 16 Plan 09 Task 3 — `RelayProvider` / `useRelaySubscription` 회귀면.
 *
 * 전역 승격(D-22)이 깨질 수 있는 지점만 고른다. 각 케이스는 **깨졌을 때 사용자가 겪는 일**과
 * 1:1 이다 — 단언이 추상적이면 회귀를 잡지 못한다.
 *
 *  1. 비로그인 미연결 (D-23)        → 깨지면 로그인도 안 한 사용자가 DMA 세션을 점유한다
 *  2. 로그아웃 close (D-23)          → 깨지면 로그아웃 후에도 세션이 살아 있다
 *  3. 구독 참조계수                  → 깨지면 소비자 하나가 빠질 때 남은 화면의 시세가 멈춘다
 *  4. 재접속 재구독                  → 깨지면 재접속 후 호가창이 영원히 굳는다
 *  5. 키 격리 (T-16-02 / T-15-40)    → 깨지면 **다른 종목 호가로 주문하는 사고**가 난다
 *  6. 전략 프레임 반영 (D-12)        → 깨지면 사이드바 전략 목록이 비거나 삭제된 전략이 남는다
 *  7. 미지 프레임 무해 (T-15-41)     → 깨지면 서버가 앞서 나갈 때 화면 전체가 터진다
 *  8. Provider 밖 폴백               → 깨지면 Provider 없이 렌더되는 컴포넌트가 전부 throw 한다
 *  9. 주문 번역 (16-10 / D-02)       → 깨지면 화면이 「거부」와 「결과 모름」을 뭉개 중복 체결이 난다
 *
 * ⚠️ 3·4 는 **실제 송신된 프레임 배열**을 세어 단언한다. 상태만 보면 「보내지 않았는데
 *    보낸 것처럼 보이는」 경우를 놓친다.
 */

// --- auth mock — 세션 유무가 연결 게이트다 -------------------------------------
const mockUseAuth = vi.fn();
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => mockUseAuth(),
}));

// --- supabase 세션 mock (토큰 취득 경로) ----------------------------------------
const getSessionMock = vi.fn(async () => ({
  data: { session: { access_token: 'tok-abc' } as { access_token: string } | null },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getSession: () => getSessionMock() } }),
}));

vi.mock('@/lib/relay-url', () => ({
  resolveRelayWsUrl: () => 'ws://relay.test:8090/ws',
}));

import type {
  RelayExchange,
  RelayLimitChaser,
  RelayQuote,
  RelaySubLevel,
  RelayViOrderItem,
  RelayViTrigger,
} from '@gh-radar/shared';
import {
  RelayProvider,
  useRelayContext,
  useRelaySubscription,
  type OrderLockKind,
  type RelayOrderRequest,
} from '../relay-provider';
import { strategyKey } from '../limit-chaser';
import { RELAY_MARKET_BATCH_MS, viSlotOf } from '../use-relay-socket';
import { LC_BUY3_ECHO_DEFAULTS } from '@/test-fixtures/limit-chaser';

const ISIN_A = 'KR7005930003';
const ISIN_B = 'KR7000660001';

// ============================================================
// fake WebSocket — 테스트가 서버 역할을 한다
// ============================================================

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  static last(): FakeWebSocket {
    const ws = FakeWebSocket.instances.at(-1);
    if (!ws) throw new Error('WebSocket 인스턴스가 없습니다');
    return ws;
  }

  readonly url: string;
  readyState = 0;
  readonly sent: string[] = [];
  closedWith: { code?: number } | null = null;
  closeCallCount = 0;

  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number): void {
    this.closedWith = { code };
    this.closeCallCount += 1;
    this.readyState = 3;
  }

  accept(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  push(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
  }

  serverClose(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }

  parsedSent(): Array<Record<string, unknown>> {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  }

  /** `t` 가 같은 송신 프레임만. 참조계수 단언은 이 배열의 **길이**로 한다. */
  sentOfType(t: string): Array<Record<string, unknown>> {
    return this.parsedSent().filter((m) => m.t === t);
  }
}

// ============================================================
// 픽스처
// ============================================================

function tenFrom(base: number): number[] {
  return Array.from({ length: 10 }, (_, k) => base + k * 100);
}

function quoteFrame(over: Partial<RelayQuote> = {}): RelayQuote {
  return {
    t: 'q',
    i: ISIN_A,
    x: 'KRX',
    snap: true,
    p: 70_000,
    o: 69_500,
    h: 71_200,
    l: 68_900,
    c: 1_000,
    cs: '2',
    cr: 1.45,
    v: 1_234_567,
    va: 86_419_690_000,
    ap: tenFrom(70_100),
    aq: Array.from({ length: 10 }, (_, k) => 100 + k),
    bp: tenFrom(69_000),
    bq: Array.from({ length: 10 }, (_, k) => 200 + k),
    ta: 5_500,
    tb: 6_100,
    ul: 89_700,
    ll: 48_300,
    base: 69_000,
    viu: 76_000,
    vid: 62_000,
    ls: 5_969_782_550,
    kc: 0,
    bul: false,
    brp: 0,
    et: '093015123456',
    ...over,
  };
}

/** 상따 에코 1건. `key` 는 relay 가 채우는 파생값이라 픽스처가 직접 준다. */
function lcItem(over: Partial<RelayLimitChaser> = {}): RelayLimitChaser {
  const isin = over.isin ?? ISIN_A;
  const accountNo = over.accountNo ?? '12345678-01';
  const exchange: RelayExchange = over.exchange ?? 'KRX';
  return {
    isin,
    accountNo,
    market: 'K',
    crud: 'C',
    buyOrderPrice: 69_900,
    buyOrderQty: 10,
    buyWatchPrice: 69_800,
    buyWatchQty: 100,
    buyMinTradeQty: 0,
    buyWatchSide: '0',
    buyTradeQtyEnabled: false,
    buyEnabled: true,
    sellOrderPrice: 71_000,
    sellOrderQty: 0,
    sellWatchPrice: 70_900,
    sellWatchQty: 50,
    sellMinTradeQty: 0,
    sellEnabled: false,
    sellTradeQtyEnabled: false,
    sweepWatchPrice: 0,
    sweepEnabled: false,
    sweepMinTickCount: 0,
    sweepRecalcEnabled: true,
    sweepMinCount: 0,
    sweepMinRate: 0,
    exchange,
    sellOrderRatio: 100,
    sellQtyTrackEnabled: false,
    sellQtyTrackRatio: 50,
    sellQtyTrackBaseline: 0,
    buyOrderAmount: 100,
    sellEntryLatched: false,
    cancelQtyEnabled: false,
    cancelWatchQty: 0,
    cancelTradeEnabled: false,
    cancelQtyTrackEnabled: false,
    cancelQtyTrackBaseline: 0,
    cancelEntryLatched: false,
    ...LC_BUY3_ECHO_DEFAULTS,
    key: `${isin}:${accountNo}:${exchange}`,
    ...over,
  };
}

function viOrder(over: Partial<RelayViOrderItem> = {}): RelayViOrderItem {
  return {
    isin: ISIN_A,
    exchange: 'KRX',
    market: 'K',
    accountNo: '12345678-01',
    orderNo: '',
    orderQty: 10,
    orderPrice: 89_700,
    triggerPrice: 86_000,
    basePrice: 69_000,
    viEndTime: '093215000',
    deadline110Ms: 1_700_000_110_000,
    deadline119Ms: 1_700_000_119_000,
    confirmed: false,
    confirmLocked: false,
    state: 'Pending',
    filledQty: 0,
    ...over,
  };
}

// ============================================================
// 소비자 컴포넌트
// ============================================================

function QuoteConsumer({
  id,
  isin,
  exchange,
  level,
}: {
  id: string;
  isin: string;
  exchange: RelayExchange;
  /** 생략하면 훅 기본값(full). 카드 접힘 = price (quick-261001-dyi). */
  level?: RelaySubLevel;
}) {
  const relay = useRelaySubscription({ isin, exchange, level });
  return (
    <div data-testid={`quote-${id}`}>{relay.quote == null ? 'none' : String(relay.quote.p)}</div>
  );
}

/**
 * VI 3상태를 한 **(계좌, 거래소) 슬롯 분량**으로 문자열화한다 (17-06 / D-06 → Phase 32 D-17).
 * 슬롯마다 독립이라 KRX 의 응답이 NXT 의 「아직 모름」을 채우지 않는다.
 */
function viStateText(cfg: RelayViTrigger | null | undefined): string {
  if (cfg === undefined) return 'unfetched';
  if (cfg === null) return 'unregistered';
  return `run:${cfg.run}`;
}

/** VI 진단 대역이 읽는 계좌 — `acceptAndAuth` 의 ready 계좌와 같다. */
const PROBE_ACCOUNT = '12345678-01';

/** 구독 없이 전역 상태만 보는 화면(사이드바·My page)의 대역. */
function StrategyProbe() {
  const relay = useRelayContext();
  return (
    <>
      <div data-testid="status">{relay.status}</div>
      <div data-testid="lc-keys">{relay.limitChasers.map((c) => c.key).join(',')}</div>
      {/*
        Phase 32 D-17 — 웹은 VI 를 (계좌, 거래소) 슬롯으로만 읽는다. 대역 계좌는 `acceptAndAuth` 의 계좌다.
        `vi-legacy` 는 진단 장치다 — 거래소 단일 칸이 컨텍스트에 되살아나면 크래시가 아니라 단언 실패로 드러난다.
      */}
      <div data-testid="vi-state-krx">{viStateText(viSlotOf(relay.viSlots, PROBE_ACCOUNT, 'KRX'))}</div>
      <div data-testid="vi-state-nxt">{viStateText(viSlotOf(relay.viSlots, PROBE_ACCOUNT, 'NXT'))}</div>
      <div data-testid="vi-legacy">{'viTriggers' in relay ? 'present' : 'absent'}</div>
      <div data-testid="vi-orders">{relay.viOrders.map((o) => o.state).join(',')}</div>
      <div data-testid="vi-order-count">{String(relay.viOrders.length)}</div>
      <div data-testid="vi-notices">{String(relay.viNotices.length)}</div>
      <div data-testid="disabled">
        {relay.strategiesDisabled == null ? 'none' : String(relay.strategiesDisabled.count)}
      </div>
    </>
  );
}

/**
 * 주문 창구를 밖으로 내보내는 대역. `sendOrder` 는 컨텍스트에만 있으므로 (훅 밖에서
 * 부를 수 없다) 테스트가 참조를 붙잡아 쓴다.
 */
let sendOrderRef: ((req: RelayOrderRequest) => Promise<unknown>) | null = null;

function OrderProbe() {
  const { sendOrder } = useRelayContext();
  sendOrderRef = sendOrder;
  return null;
}

// ============================================================
// 하네스
// ============================================================

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** 연결 → 인증 ACK 까지 진행한 소켓. */
async function acceptAndAuth(): Promise<FakeWebSocket> {
  await settle();
  const ws = FakeWebSocket.last();
  await act(async () => {
    ws.accept();
  });
  await act(async () => {
    ws.push({ t: 'state', s: 'ready', accounts: [{ accountNo: '12345678-01', name: '위탁종합' }] });
  });
  return ws;
}

function signedIn(): void {
  mockUseAuth.mockReturnValue({
    user: { id: 'u-1' },
    displayName: '테스터',
    isLoading: false,
    signOut: async () => {},
  });
}

function signedOut(): void {
  mockUseAuth.mockReturnValue({
    user: null,
    displayName: null,
    isLoading: false,
    signOut: async () => {},
  });
}

/**
 * 대기 중인 시세·체결 배치를 흘려보낸다 (quick-260923-elb 1a) — q/tape 는 ≤ `RELAY_MARKET_BATCH_MS`
 * 뒤 한 번에 반영된다. 시세만 push 하고 곧바로 읽는 단언은 이 호출을 앞에 둔다.
 */
function flushMarket(): void {
  act(() => {
    vi.advanceTimersByTime(RELAY_MARKET_BATCH_MS);
  });
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.useFakeTimers();
  getSessionMock.mockReset();
  getSessionMock.mockResolvedValue({ data: { session: { access_token: 'tok-abc' } } });
  mockUseAuth.mockReset();
  signedIn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ============================================================
// 테스트
// ============================================================

describe('RelayProvider — 연결 게이트 (D-23)', () => {
  it('① 비로그인이면 소켓을 열지 않고 idle 로 남는다', async () => {
    signedOut();

    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(screen.getByTestId('status')).toHaveTextContent('idle');
  });

  it('② 로그아웃하면 열려 있던 소켓을 즉시 닫는다', async () => {
    const view = render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(FakeWebSocket.instances).toHaveLength(1);

    signedOut();
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <StrategyProbe />
        </RelayProvider>,
      );
    });

    expect(ws.closeCallCount).toBe(1);
    expect(ws.closedWith).toEqual({ code: 1000 });
    expect(screen.getByTestId('status')).toHaveTextContent('idle');
  });
});

describe('useRelaySubscription — 구독 참조계수', () => {
  it('③ 같은 키를 두 소비자가 봐도 sub 1회, 마지막 하나가 빠질 때만 unsub 1회', async () => {
    // ★ 두 번째 소비자는 **연결이 살아 있는 상태에서** 붙는다. 둘 다 인증 전에 붙여 두면
    //   플러시가 맵을 한 번 훑을 뿐이라 참조계수 중복 송신 방어가 실행되지 않는다 —
    //   그 순서로는 「0→1 에서만 sub」 규율을 지워도 테스트가 통과한다(실측 확인).
    const view = render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(ws.sentOfType('sub')).toEqual([{ t: 'sub', isin: ISIN_A, ex: 'KRX' }]);

    // 1→2. 이미 와이어에 걸린 키이므로 **더 보내지 않는다**
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" />
          <QuoteConsumer id="a2" isin={ISIN_A} exchange="KRX" />
        </RelayProvider>,
      );
    });
    expect(ws.sentOfType('sub')).toHaveLength(1);

    // 2→1. 남은 소비자가 아직 보고 있으므로 해제하면 안 된다
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" />
        </RelayProvider>,
      );
    });
    expect(ws.sentOfType('unsub')).toHaveLength(0);
    expect(ws.sentOfType('sub')).toHaveLength(1);

    // 1→0 에서만 해제한다
    await act(async () => {
      view.rerender(<RelayProvider>{null}</RelayProvider>);
    });
    expect(ws.sentOfType('unsub')).toEqual([{ t: 'unsub', isin: ISIN_A, ex: 'KRX' }]);
  });

  it('③-a 거래소 토글은 이전 키 unsub → 새 키 sub 순서로 나간다', async () => {
    const view = render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(ws.sentOfType('sub')).toHaveLength(1);

    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="NXT" />
        </RelayProvider>,
      );
    });

    // 해제를 빠뜨리면 relay 참조계수가 새고 업스트림 구독이 영원히 남는다
    const after = ws.parsedSent().filter((m) => m.t === 'sub' || m.t === 'unsub');
    expect(after).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
      { t: 'unsub', isin: ISIN_A, ex: 'KRX' },
      { t: 'sub', isin: ISIN_A, ex: 'NXT' },
    ]);
  });

  it('④ 재접속하면 참조계수 2인 키를 sub 1회만 다시 건다', async () => {
    render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" />
        <QuoteConsumer id="a2" isin={ISIN_A} exchange="KRX" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(ws.sentOfType('sub')).toHaveLength(1);

    await act(async () => {
      ws.serverClose(1006);
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();

    const ws2 = FakeWebSocket.last();
    expect(ws2).not.toBe(ws);
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });

    // 참조계수가 2라고 두 번 보내면 relay 쪽 계수가 부풀어 해제가 영원히 안 끝난다
    expect(ws2.sentOfType('sub')).toEqual([{ t: 'sub', isin: ISIN_A, ex: 'KRX' }]);
  });
});

/**
 * quick-261001-dyi — 작업대 카드는 펼치면 full, 접으면 price 로 구독한다.
 *
 * 전환은 **새 level 먼저 잡고 옛 level 을 놓는다**. 순서가 거꾸로면 탭 참조계수 합계가 1→0 을
 * 지나 와이어에 `unsub` 이 실제로 나가고, relay linger · 업스트림 29(false)/재구독이 생긴다.
 * 그래서 단언은 그 키의 sub/unsub 프레임 배열 전체로 한다(③-a 관례).
 */
function subFramesOf(ws: FakeWebSocket, isin: string, ex: RelayExchange) {
  return ws
    .parsedSent()
    .filter((m) => (m.t === 'sub' || m.t === 'unsub') && m.isin === isin && m.ex === ex);
}

describe('useRelaySubscription — level 전환 (quick-261001-dyi)', () => {
  it('L1 full → price 는 lv:price sub 1건, price → full 은 sub 1건 — unsub 0', async () => {
    const view = render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="full" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([{ t: 'sub', isin: ISIN_A, ex: 'KRX' }]);

    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="price" />
        </RelayProvider>,
      );
    });
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
      { t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' },
    ]);

    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="full" />
        </RelayProvider>,
      );
    });
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
      { t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' },
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
    ]);
    expect(ws.sentOfType('unsub')).toHaveLength(0);
  });

  it('L1-b level=price 로 처음 마운트하면 lv:price sub 1건으로 시작한다', async () => {
    render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="price" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' },
    ]);
  });

  it('L2 다른 full 소비자가 있으면 전환은 0건, 그 소비자가 빠질 때 lv:price 로 강등 — unsub 0', async () => {
    const view = render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="full" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="full" />
          <QuoteConsumer id="a2" isin={ISIN_A} exchange="KRX" level="full" />
        </RelayProvider>,
      );
    });
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toHaveLength(1);

    // a1 만 접는다 — a2 가 full 을 쥐고 있어 와이어 level 은 그대로다
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="price" />
          <QuoteConsumer id="a2" isin={ISIN_A} exchange="KRX" level="full" />
        </RelayProvider>,
      );
    });
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([{ t: 'sub', isin: ISIN_A, ex: 'KRX' }]);

    // a2 가 빠지면 남은 price 로 강등한다 — 해제가 아니다
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="price" />
        </RelayProvider>,
      );
    });
    expect(subFramesOf(ws, ISIN_A, 'KRX')).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
      { t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' },
    ]);
    expect(ws.sentOfType('unsub')).toHaveLength(0);
  });

  it('L3 전환 3회 뒤 언마운트는 unsub 정확히 1건, 재마운트는 sub 1건 — 참조계수 누수 0', async () => {
    const view = render(
      <RelayProvider>
        <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level="full" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    for (const level of ['price', 'full', 'price'] as const) {
      await act(async () => {
        view.rerender(
          <RelayProvider>
            <QuoteConsumer id="a1" isin={ISIN_A} exchange="KRX" level={level} />
          </RelayProvider>,
        );
      });
    }
    expect(ws.sentOfType('unsub')).toHaveLength(0);

    await act(async () => {
      view.rerender(<RelayProvider>{null}</RelayProvider>);
    });
    // 버킷(초당 6건)이 비어도 남은 프레임이 나가게 시간을 흘린다
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(ws.sentOfType('unsub')).toEqual([{ t: 'unsub', isin: ISIN_A, ex: 'KRX' }]);

    // 남은 계수가 있으면 0→1 이 아니라 sub 이 나가지 않는다
    const subsBefore = ws.sentOfType('sub').length;
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <QuoteConsumer id="a2" isin={ISIN_A} exchange="KRX" level="full" />
        </RelayProvider>,
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(ws.sentOfType('sub').slice(subsBefore)).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
    ]);
    expect(ws.sentOfType('unsub')).toHaveLength(1);
  });
});

describe('useRelaySubscription — 키 격리 (T-16-02 / T-15-40)', () => {
  it('⑤ 종목 A 의 호가가 종목 B 를 구독한 소비자에게 새지 않는다', async () => {
    render(
      <RelayProvider>
        <QuoteConsumer id="a" isin={ISIN_A} exchange="KRX" />
        <QuoteConsumer id="b" isin={ISIN_B} exchange="KRX" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      ws.push(quoteFrame({ i: ISIN_A, p: 70_000 }));
    });
    flushMarket();

    expect(screen.getByTestId('quote-a')).toHaveTextContent('70000');
    // 새면 사용자는 **다른 종목 호가로 주문**한다
    expect(screen.getByTestId('quote-b')).toHaveTextContent('none');

    await act(async () => {
      ws.push(quoteFrame({ i: ISIN_B, p: 51_000 }));
    });
    flushMarket();
    expect(screen.getByTestId('quote-a')).toHaveTextContent('70000');
    expect(screen.getByTestId('quote-b')).toHaveTextContent('51000');
  });

  it('⑤-a 거래소가 다르면 같은 종목이어도 서로의 값을 보지 않는다', async () => {
    render(
      <RelayProvider>
        <QuoteConsumer id="krx" isin={ISIN_A} exchange="KRX" />
        <QuoteConsumer id="nxt" isin={ISIN_A} exchange="NXT" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      ws.push(quoteFrame({ x: 'KRX', p: 70_000 }));
    });
    flushMarket();

    expect(screen.getByTestId('quote-krx')).toHaveTextContent('70000');
    expect(screen.getByTestId('quote-nxt')).toHaveTextContent('none');
  });
});

describe('RelayProvider — 전략 프레임 반영 (D-12)', () => {
  it('⑥ lc.snap 이 목록을 채우고, crud:"D" 에코가 그 한 건만 지운다', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const first = lcItem({ isin: ISIN_A });
    const second = lcItem({ isin: ISIN_B });

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [first, second] });
    });
    expect(screen.getByTestId('lc-keys')).toHaveTextContent(`${first.key},${second.key}`);

    // 「삭제됨」은 스위치 조합이 아니라 에코의 crud 로 판정한다 (Pitfall 7)
    await act(async () => {
      ws.push({ t: 'lc', item: { ...first, crud: 'D' } });
    });
    expect(screen.getByTestId('lc-keys')).toHaveTextContent(second.key);
    expect(screen.getByTestId('lc-keys')).not.toHaveTextContent(first.key);
  });

  it('⑥-a lc 에코 갱신은 목록 자리를 지킨다 (사이드바 순서가 튀지 않는다)', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const first = lcItem({ isin: ISIN_A });
    const second = lcItem({ isin: ISIN_B });

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [first, second] });
      ws.push({ t: 'lc', item: { ...first, buyEnabled: false } });
    });

    expect(screen.getByTestId('lc-keys')).toHaveTextContent(`${first.key},${second.key}`);
  });

  it('⑥-b vi.slot 은 미조회/미등록/등록 3상태를 **(계좌, 거래소) 슬롯마다** 구분한다 (17-06 / D-06 · Phase 32 D-17)', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    // 스냅샷 전 — 두 거래소 모두 아직 아무것도 모른다 (`<behavior>` ⑤)
    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('unfetched');
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unfetched');

    await act(async () => {
      ws.push({ t: 'vi.slot', a: PROBE_ACCOUNT, x: 'KRX', cfg: null });
    });
    // KRX 는 조회했고 등록이 없다 — 「모름」으로 되돌아가면 안 된다.
    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('unregistered');
    // ★ NXT 는 **여전히 모른다.** KRX 응답이 NXT 의 3상태를 대신 정하지 않는다.
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unfetched');

    await act(async () => {
      ws.push({
        t: 'vi.slot',
        a: PROBE_ACCOUNT,
        x: 'KRX',
        cfg: {
          accountNo: '12345678-01',
          exchange: 'KRX',
          orderAmountKrw: 1_000_000,
          checkRate: 25,
          priceType: 'U',
          minMcapEok: 200,
          run: true,
        },
      });
    });
    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('run:true');
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unfetched');

    /*
      ★ `<behavior>` ④ — NXT 프레임이 KRX 표시를 지우지 않는다.
        17-05 가 스냅샷을 2프레임으로 넓힌 뒤 단수 필드를 그대로 두면 **뒤에 온 NXT 가
        KRX 를 덮어** KRX-only 세션에서 방금 읽은 설정이 사라진다(WINDOWS #13).
    */
    await act(async () => {
      ws.push({ t: 'vi.slot', a: PROBE_ACCOUNT, x: 'NXT', cfg: null });
    });
    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('run:true');
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unregistered');
  });

  it('⑥-b2 구 vi 프레임(거래소 단일 칸)은 무시한다 — 웹은 vi.slot 만 읽고 컨텍스트에 거래소 단일 칸이 없다 (Phase 32 D-17)', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      // 구 relay 의 거래소 병합 프레임 — slot-only relay 는 더 내지 않고, 와도 어느 슬롯에도 귀속하지 않는다.
      ws.push({
        t: 'vi',
        x: 'KRX',
        cfg: { accountNo: PROBE_ACCOUNT, exchange: 'KRX', orderAmountKrw: 1_000_000, checkRate: 25, priceType: 'U', run: true, minMcapEok: 200 },
      });
      // 거래소를 모르는 계약 밖 프레임도 마찬가지다.
      ws.push({ t: 'vi', cfg: null });
    });

    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('unfetched');
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unfetched');
    expect(screen.getByTestId('vi-legacy')).toHaveTextContent('absent');
  });

  it('⑥-c vi.list 는 snap 전량교체 / 델타 upsert 로 갈린다', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      ws.push({
        t: 'vi.list',
        snap: true,
        items: [viOrder({ orderNo: 'A1', state: 'Accepted' })],
      });
    });
    expect(screen.getByTestId('vi-orders')).toHaveTextContent('Accepted');

    // 델타를 교체로 처리하면 단건 푸시가 나머지 행을 통째로 지운다
    await act(async () => {
      ws.push({
        t: 'vi.list',
        snap: false,
        items: [viOrder({ orderNo: 'A2', state: 'Pending', deadline110Ms: 1_700_000_150_000 })],
      });
    });
    // 두 행이 모두 남는다 — 순서는 최신 발동 먼저(A2 가 더 늦은 deadline · quick-260923-dmb 최신순)
    expect(screen.getByTestId('vi-orders')).toHaveTextContent('Pending,Accepted');
  });

  it('⑥-d 접수 전(orderNo "") 행은 주문번호가 붙어도 두 줄로 남지 않는다', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    // relay `viPendingKey` 와 같은 규칙(@ISIN:계좌:발동가)이 아니면 여기서 갈린다
    await act(async () => {
      ws.push({ t: 'vi.list', snap: false, items: [viOrder({ orderNo: '', state: 'Pending' })] });
    });
    expect(screen.getByTestId('vi-order-count')).toHaveTextContent('1');

    await act(async () => {
      ws.push({
        t: 'vi.list',
        snap: false,
        items: [viOrder({ orderNo: 'A9', state: 'Accepted' })],
      });
    });

    expect(screen.getByTestId('vi-order-count')).toHaveTextContent('1');
    expect(screen.getByTestId('vi-orders')).toHaveTextContent('Accepted');
  });

  it('⑥-e vi.notice 누적과 strategies.disabled 완료 신호가 반영된다', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      ws.push({
        t: 'vi.notice',
        isin: ISIN_A,
        accountNo: '12345678-01',
        triggerPrice: 86_000,
        basePrice: 69_000,
        changeRate: 24,
        orderPrice: 89_700,
        orderQty: 10,
        market: 'K',
        orderSeq: 1,
        viEndTime: '093215000',
      });
      ws.push({ t: 'strategies.disabled', count: 3, viDisabled: true });
    });

    expect(screen.getByTestId('vi-notices')).toHaveTextContent('1');
    expect(screen.getByTestId('disabled')).toHaveTextContent('3');
  });
});

describe('RelayProvider — 견고성', () => {
  it('⑦ 알 수 없는 프레임을 받아도 예외 없이 상태가 그대로다 (T-15-41)', async () => {
    render(
      <RelayProvider>
        <StrategyProbe />
        <QuoteConsumer id="a" isin={ISIN_A} exchange="KRX" />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });

    expect(() => {
      act(() => {
        ws.push({ t: 'zzz', whatever: 1 });
      });
    }).not.toThrow();

    expect(screen.getByTestId('quote-a')).toHaveTextContent('70000');
    expect(screen.getByTestId('lc-keys')).toHaveTextContent(lcItem().key);
    expect(screen.getByTestId('status')).toHaveTextContent('ready');
  });

  it('⑧ Provider 밖에서도 throw 하지 않고 빈 값을 돌려준다', () => {
    // 기존 RTL 테스트(account-panel 등)는 Provider 없이 컴포넌트를 렌더한다.
    // 여기서 throw 하면 그 테스트가 전부 깨지고, 프로덕션에서는 화면 전체가 날아간다.
    expect(() =>
      render(
        <>
          <StrategyProbe />
          <QuoteConsumer id="orphan" isin={ISIN_A} exchange="KRX" />
        </>,
      ),
    ).not.toThrow();

    expect(screen.getByTestId('status')).toHaveTextContent('idle');
    expect(screen.getByTestId('lc-keys')).toHaveTextContent('');
    expect(screen.getByTestId('vi-state-krx')).toHaveTextContent('unfetched');
    expect(screen.getByTestId('vi-state-nxt')).toHaveTextContent('unfetched');
    expect(screen.getByTestId('vi-legacy')).toHaveTextContent('absent');
    expect(screen.getByTestId('quote-orphan')).toHaveTextContent('none');
    // 구독을 시도해도 소켓이 없으니 아무 일도 일어나지 않는다
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});


// ============================================================
// 주문 번역 (16-10 / D-02)
//
// 여기서 잠그는 것은 「보기」가 아니라 **돈이 두 번 나가는 경로**다.
//   - 실패가 reject 로 새면 호출부가 catch 로 「실패」를 렌더하고, 결과를 모르는 주문에
//     「실패」를 쓰는 순간 사용자가 재주문한다 (S-8 / Pitfall 9).
//   - rid 가 겹치면 relay 가 정상 주문을 「중복 요청」으로 거부한다 (T-16-10).
// ============================================================

describe('RelayProvider — sendOrder 번역 (D-02)', () => {
  const NEW_ORDER: RelayOrderRequest = {
    kind: 'new',
    isin: ISIN_A,
    exchange: 'KRX',
    accountNo: '12345678-01',
    side: 'B',
    qty: 10,
    price: 70_000,
  };

  it('⑨ 신규·취소를 와이어 프레임으로 조립하고 rid 는 매번 새로 만든다 (market 은 싣지 않는다)', async () => {
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    act(() => {
      void sendOrderRef?.(NEW_ORDER);
      void sendOrderRef?.({
        kind: 'cancel',
        isin: ISIN_B,
        exchange: 'NXT',
        accountNo: '12345678-01',
        orgOrderNo: '0000135742',
        qty: 30,
        price: 98_000,
      });
    });

    const sent = ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));
    expect(sent).toHaveLength(2);

    expect(sent[0]).toMatchObject({
      t: 'order.new',
      isin: ISIN_A,
      exchange: 'KRX',
      side: 'B',
      qty: 10,
      price: 70_000,
      accountNo: '12345678-01',
    });
    expect(sent[1]).toMatchObject({
      t: 'order.cancel',
      isin: ISIN_B,
      exchange: 'NXT',
      orgOrderNo: '0000135742',
      qty: 30,
      price: 98_000,
    });

    // ★ rid 는 브라우저가 만들고 **겹치면 안 된다** — relay 가 중복 요청으로 거부한다.
    expect(typeof sent[0].rid).toBe('string');
    expect(String(sent[0].rid).length).toBeGreaterThan(0);
    expect(sent[0].rid).not.toEqual(sent[1].rid);

    // 시장(K/Q)은 relay 가 ISIN 으로 푼다 (D-28). 브라우저가 지어내지 않는다.
    for (const frame of sent) expect(frame).not.toHaveProperty('market');
  });

  it('⑨-a 응답은 그 rid 로만 resolve 된다 (다른 rid 는 그 Promise 를 풀지 않는다)', async () => {
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    let settled: { status?: string; orderNo?: string } | null = null;
    act(() => {
      void sendOrderRef?.(NEW_ORDER).then((r) => {
        settled = r as { status?: string; orderNo?: string };
      });
    });
    const rid = String(ws.parsedSent().at(-1)?.rid);

    // 남의 rid — 이걸로 풀리면 A 의 응답이 B 의 주문 결과로 표시된다.
    await act(async () => {
      ws.push({
        t: 'order.result',
        rid: `${rid}-other`,
        orderNo: 'ZZZZ',
        resultCode: 0,
        message: '',
        status: 'accepted',
      });
    });
    expect(settled).toBeNull();

    await act(async () => {
      ws.push({
        t: 'order.result',
        rid,
        orderNo: 'A100',
        resultCode: 0,
        message: '정상처리',
        status: 'accepted',
      });
    });
    expect(settled!.status).toBe('accepted');
    expect(settled!.orderNo).toBe('A100');
  });

  it('⑨-b 형식이 어긋난 요청은 **보내지 않고** rejected 로 resolve 한다 (throw 하지 않는다)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const results: Array<{ status?: string }> = [];
    await act(async () => {
      // 취소인데 원주문번호가 없다 / 신규인데 매매 구분이 없다 / 수량 0
      results.push(
        (await sendOrderRef?.({
          kind: 'cancel',
          isin: ISIN_A,
          exchange: 'KRX',
          accountNo: '12345678-01',
          qty: 10,
          price: 70_000,
        })) as { status?: string },
        (await sendOrderRef?.({
          kind: 'new',
          isin: ISIN_A,
          exchange: 'KRX',
          accountNo: '12345678-01',
          qty: 10,
          price: 70_000,
        })) as { status?: string },
        (await sendOrderRef?.({ ...NEW_ORDER, qty: 0 })) as { status?: string },
      );
    });

    // 보내지 **않았음**이 확실한 실패다 — 재시도해도 이중 발주가 아니다.
    for (const r of results) expect(r.status).toBe('rejected');
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(0);
    // 조용히 삼키지 않는다 (PC-7).
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockRestore();
  });

  it('⑨-e 정정은 order.modify 로 조립한다 — 원주문번호 + 방향을 함께 싣는다 (Phase 18 D-21)', async () => {
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    act(() => {
      void sendOrderRef?.({
        kind: 'modify',
        isin: ISIN_A,
        exchange: 'KRX',
        accountNo: '12345678-01',
        orgOrderNo: '0000135742',
        side: 'S',
        qty: 5,
        price: 71_500,
      });
    });

    const sent = ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      t: 'order.modify',
      isin: ISIN_A,
      exchange: 'KRX',
      orgOrderNo: '0000135742',
      side: 'S',
      qty: 5,
      price: 71_500,
      accountNo: '12345678-01',
    });
    expect(typeof sent[0].rid).toBe('string');
    expect(sent[0]).not.toHaveProperty('market');
  });

  it('⑨-f 정정인데 원주문번호·방향이 없으면 보내지 않고 사유와 함께 rejected (throw 하지 않는다)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const MODIFY: RelayOrderRequest = {
      kind: 'modify',
      isin: ISIN_A,
      exchange: 'KRX',
      accountNo: '12345678-01',
      orgOrderNo: '0000135742',
      side: 'B',
      qty: 5,
      price: 71_500,
    };
    const results: Array<{ status?: string; message?: string }> = [];
    await act(async () => {
      results.push(
        (await sendOrderRef?.({ ...MODIFY, orgOrderNo: undefined })) as { status?: string; message?: string },
        (await sendOrderRef?.({ ...MODIFY, orgOrderNo: '' })) as { status?: string; message?: string },
        (await sendOrderRef?.({ ...MODIFY, side: undefined })) as { status?: string; message?: string },
      );
    });

    for (const r of results) expect(r.status).toBe('rejected');
    expect(results[0].message).toBe('정정할 원주문번호를 확인하지 못했어요.');
    expect(results[1].message).toBe('정정할 원주문번호를 확인하지 못했어요.');
    expect(results[2].message).toBe('매수·매도 구분을 확인하지 못했어요.');
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(0);
    spy.mockRestore();
  });

  it('⑨-g 조각 수·세션은 값이 있을 때만 싣는다 — 부재면 필드 자체가 없다 (Phase 18 D-22/D-23)', async () => {
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    act(() => {
      void sendOrderRef?.(NEW_ORDER);
      void sendOrderRef?.({ ...NEW_ORDER, price: 70_100, pieceCount: 3 });
      void sendOrderRef?.({ ...NEW_ORDER, price: 70_200, pieceCount: 1 });
      void sendOrderRef?.({ ...NEW_ORDER, price: 70_300, krxSession: 'G3' });
    });

    const sent = ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));
    expect(sent).toHaveLength(4);
    // 기존 수동주문 프레임은 한 글자도 바뀌지 않는다.
    expect(sent[0]).not.toHaveProperty('pieceCount');
    expect(sent[0]).not.toHaveProperty('krxSession');
    expect(sent[1]).toMatchObject({ t: 'order.new', pieceCount: 3 });
    // 1 은 기본값(= 부재)이다 — 싣지 않는다.
    expect(sent[2]).not.toHaveProperty('pieceCount');
    expect(sent[3]).toMatchObject({ t: 'order.new', krxSession: 'G3' });
    expect(sent[3]).not.toHaveProperty('pieceCount');
  });

  it('⑨-h price 0 은 krxSession G2/G3 일 때만 보낸다 — 그 밖은 「주문 가격을 확인해 주세요.」 (D-23)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    act(() => {
      void sendOrderRef?.({ ...NEW_ORDER, price: 0, krxSession: 'G2' });
    });
    const sent = ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ t: 'order.new', price: 0, krxSession: 'G2' });

    const results: Array<{ status?: string; message?: string }> = [];
    await act(async () => {
      results.push(
        (await sendOrderRef?.({ ...NEW_ORDER, price: 0 })) as { status?: string; message?: string },
        (await sendOrderRef?.({ ...NEW_ORDER, price: -1, krxSession: 'G2' })) as {
          status?: string;
          message?: string;
        },
      );
    });
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect(r.message).toBe('주문 가격을 확인해 주세요.');
    }
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(1);
    spy.mockRestore();
  });

  it('⑨-j 취소는 원주문 가격 그대로 — 0 이면 0 으로 싣고, 음수·비정수는 보내지 않는다 (CR-01)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    const CANCEL: RelayOrderRequest = {
      kind: 'cancel',
      isin: ISIN_A,
      exchange: 'KRX',
      accountNo: '12345678-01',
      orgOrderNo: '0000135742',
      qty: 10,
      price: 0,
    };

    // 시간외종가(close_price_mode="zero") 원주문은 가격 0 이다 — 취소는 그 사본을 그대로 싣는다.
    act(() => {
      void sendOrderRef?.(CANCEL);
    });
    const sent = ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ t: 'order.cancel', price: 0, orgOrderNo: '0000135742' });

    const results: Array<{ status?: string; message?: string }> = [];
    await act(async () => {
      for (const price of [-1, Number.NaN, 1.5]) {
        results.push(
          (await sendOrderRef?.({ ...CANCEL, price })) as { status?: string; message?: string },
        );
      }
    });
    expect(results).toHaveLength(3);
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect(r.message).toBe('주문 가격을 확인해 주세요.');
    }
    // 보내지 않음이 확실한 실패 — 프레임이 하나도 더해지지 않았다.
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(1);
    spy.mockRestore();
  });

  it('⑨-k 정정 가격 0 은 보내지 않는다 — 신규 전용 0 규칙이 정정으로 새지 않는다 (CR-01)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const results: Array<{ status?: string; message?: string }> = [];
    await act(async () => {
      results.push(
        (await sendOrderRef?.({
          kind: 'modify',
          isin: ISIN_A,
          exchange: 'KRX',
          accountNo: '12345678-01',
          orgOrderNo: '0000135742',
          side: 'B',
          qty: 10,
          price: 0,
          // 세션을 실어도 정정에는 0 이 열리지 않는다.
          krxSession: 'G3',
        })) as { status?: string; message?: string },
      );
    });
    expect(results[0]?.status).toBe('rejected');
    expect(results[0]?.message).toBe('주문 가격을 확인해 주세요.');
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(0);
    spy.mockRestore();
  });

  it('⑨-i 조각 수가 정수 1..64 밖이면 보내지 않는다 — relay 스키마 위반으로 소켓이 닫히지 않게', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const results: Array<{ status?: string; message?: string }> = [];
    await act(async () => {
      for (const pieceCount of [65, 0, 2.5]) {
        results.push(
          (await sendOrderRef?.({ ...NEW_ORDER, pieceCount })) as { status?: string; message?: string },
        );
      }
    });
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect(r.message).toBe('조각 수를 확인해 주세요.');
    }
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(0);
    spy.mockRestore();
  });

  it('⑨-c 미연결은 rejected, 무응답은 timeout — 둘을 뭉개지 않는다 (Pitfall 9)', async () => {
    signedOut();
    const view = render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    await settle();

    let offline: { status?: string } | null = null;
    await act(async () => {
      offline = (await sendOrderRef?.(NEW_ORDER)) as { status?: string };
    });
    expect(offline!.status).toBe('rejected');

    signedIn();
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <OrderProbe />
        </RelayProvider>,
      );
    });
    await acceptAndAuth();

    let hung: { status?: string } | null = null;
    act(() => {
      void sendOrderRef?.(NEW_ORDER).then((r) => {
        hung = r as { status?: string };
      });
    });
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    // **결과를 모른다.** 「거부」로 내려 보내면 화면이 재주문을 허용한다.
    expect(hung!.status).toBe('timeout');
  });

  it('⑨-d 연결이 끊기면 대기 중인 주문을 전부 timeout(결과 모름)으로 정리한다', async () => {
    render(
      <RelayProvider>
        <OrderProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();

    const settledStatuses: string[] = [];
    act(() => {
      void sendOrderRef?.(NEW_ORDER).then((r) => {
        settledStatuses.push((r as { status: string }).status);
      });
      void sendOrderRef?.({ ...NEW_ORDER, isin: ISIN_B }).then((r) => {
        settledStatuses.push((r as { status: string }).status);
      });
    });
    expect(ws.parsedSent().filter((m) => String(m.t).startsWith('order.'))).toHaveLength(2);

    await act(async () => {
      ws.serverClose(1006);
    });

    /*
      소켓이 죽었다고 주문이 안 나간 것은 아니다 — 게이트웨이까지 갔을 수 있다.
      매달린 Promise 로 두면 제출 버튼이 영원히 「주문 전송 중…」에 갇히고,
      rejected 로 닫으면 사용자가 재주문한다. 둘 다 사고다.
    */
    expect(settledStatuses).toEqual(['timeout', 'timeout']);
  });
});

// ============================================================
// 주문 잠금 수명 (18-34 · R3-WR-02 · R3-IN-01 · R3-IN-02 · 파일 상단 ⑧ 의 Provider 쪽)
//
// 잠그는 것: 결과를 모르는 신규 · 정정 뒤의 같은 주문(중복 체결) · 전송 중 탈출 · 로그아웃 뒤
// 이전 사용자 계좌 키의 잔존. 단언은 컨텍스트 `orderLocks` 의 **실제 값**으로 한다.
// ============================================================

describe('RelayProvider — 주문 잠금 수명 (R3-WR-02 · R3-IN-01 · R3-IN-02)', () => {
  const ACCOUNT = '12345678-01';
  const NEW_A: RelayOrderRequest = {
    kind: 'new',
    isin: ISIN_A,
    exchange: 'KRX',
    accountNo: ACCOUNT,
    side: 'B',
    qty: 10,
    price: 70_000,
  };
  const MODIFY_B_NXT: RelayOrderRequest = {
    kind: 'modify',
    isin: ISIN_B,
    exchange: 'NXT',
    accountNo: ACCOUNT,
    orgOrderNo: '0000135742',
    side: 'S',
    qty: 5,
    price: 71_500,
  };
  const CANCEL_A: RelayOrderRequest = {
    kind: 'cancel',
    isin: ISIN_A,
    exchange: 'KRX',
    accountNo: ACCOUNT,
    orgOrderNo: '0000135742',
    qty: 30,
    price: 70_000,
  };
  const KEY_A = strategyKey(ISIN_A, ACCOUNT, 'KRX');
  const KEY_B_NXT = strategyKey(ISIN_B, ACCOUNT, 'NXT');

  /** 최신 컨텍스트 `orderLocks` — 렌더마다 갱신된다. */
  let locksRef: ReadonlyMap<string, OrderLockKind> = new Map();
  function LockProbe() {
    const { sendOrder, orderLocks } = useRelayContext();
    sendOrderRef = sendOrder;
    locksRef = orderLocks;
    return null;
  }

  const orderFrames = (ws: FakeWebSocket) =>
    ws.parsedSent().filter((m) => String(m.t).startsWith('order.'));

  async function mount(): Promise<{ ws: FakeWebSocket; view: ReturnType<typeof render> }> {
    const view = render(
      <RelayProvider>
        <LockProbe />
      </RelayProvider>,
    );
    const ws = await acceptAndAuth();
    return { ws, view };
  }

  async function reply(ws: FakeWebSocket, rid: unknown, status: 'accepted' | 'rejected') {
    await act(async () => {
      ws.push({
        t: 'order.result',
        rid: String(rid),
        orderNo: status === 'accepted' ? 'A100' : '',
        resultCode: status === 'accepted' ? 0 : 7,
        message: status === 'accepted' ? '정상처리' : '주문가능수량 초과',
        status,
      });
    });
  }

  /** relay 5초 상한을 넘겨 대기 주문을 timeout 으로 푼다(⑨-c 와 같은 경로). */
  async function expire() {
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
  }

  beforeEach(() => {
    locksRef = new Map();
  });

  it('⑩-a 신규 전송 직후(응답 전) 그 키가 in-flight → 접수면 사라지고, 거부여도 사라진다', async () => {
    const { ws } = await mount();

    act(() => {
      void sendOrderRef?.(NEW_A);
    });
    expect(locksRef.get(KEY_A)).toBe('in-flight');
    await reply(ws, orderFrames(ws).at(-1)?.rid, 'accepted');
    expect(locksRef.has(KEY_A)).toBe(false);

    act(() => {
      void sendOrderRef?.(NEW_A);
    });
    expect(locksRef.get(KEY_A)).toBe('in-flight');
    await reply(ws, orderFrames(ws).at(-1)?.rid, 'rejected');
    expect(locksRef.has(KEY_A)).toBe(false);
    expect(locksRef.size).toBe(0);
    // 잠금은 송신을 만들지 않는다 — 요청 2건 = 주문 프레임 2개, 그 밖의 프레임(전략 · lc.set) 0.
    expect(orderFrames(ws)).toHaveLength(2);
    expect(ws.sentOfType('lc.set')).toHaveLength(0);
  });

  it('⑩-b 신규 무응답 timeout → result-unknown, 그리고 호출자의 await 뒤 렌더는 틈 없이 이미 잠겨 있다', async () => {
    /*
      폼처럼 결과를 받아 자기 상태를 세우는 소비자. 렌더마다 「결과|잠금」 을 적는다 — 결과가 보이는
      렌더에서 잠금이 비어 있으면(틈) 그 한 프레임 동안 버튼이 열린다.
    */
    const history: string[] = [];
    function FormLike() {
      const { sendOrder, orderLocks } = useRelayContext();
      const [status, setStatus] = useState<string | null>(null);
      sendOrderRef = async (req) => {
        const r = await sendOrder(req);
        setStatus(r.status);
        return r;
      };
      history.push(`${status ?? '-'}|${orderLocks.get(KEY_A) ?? 'none'}`);
      return null;
    }
    render(
      <RelayProvider>
        <FormLike />
      </RelayProvider>,
    );
    await acceptAndAuth();

    let awaited: string | null = null;
    act(() => {
      void sendOrderRef?.(NEW_A).then((r) => {
        awaited = (r as { status: string }).status;
      });
    });
    await expire();

    expect(awaited).toBe('timeout');
    expect(history.at(-1)).toBe('timeout|result-unknown');
    // 결과가 보이는 어느 렌더에서도 잠금이 빈 적이 없다.
    expect(history.filter((h) => h.startsWith('timeout|') && !h.endsWith('result-unknown'))).toEqual(
      [],
    );
    // 진행 중이 보인 뒤로는 풀린 렌더가 없다(진행 중 → 결과 모름 한 액션).
    const firstInFlight = history.indexOf('-|in-flight');
    expect(firstInFlight).toBeGreaterThanOrEqual(0);
    expect(history.slice(firstInFlight).some((h) => h.endsWith('|none'))).toBe(false);
  });

  it('⑩-c 정정 timeout → **요청의** 키(요청 ISIN · 계좌 · 거래소)로 result-unknown', async () => {
    const { ws } = await mount();
    act(() => {
      void sendOrderRef?.(MODIFY_B_NXT);
    });
    expect(locksRef.get(KEY_B_NXT)).toBe('in-flight');
    await expire();
    expect(locksRef.get(KEY_B_NXT)).toBe('result-unknown');
    expect(locksRef.has(strategyKey(ISIN_B, ACCOUNT, 'KRX'))).toBe(false);
    expect(locksRef.size).toBe(1);
    expect(orderFrames(ws)).toHaveLength(1);
  });

  it('⑩-d 취소는 전송 중에도 · timeout 뒤에도 잠금 항목이 없다 (사용자 결정 2)', async () => {
    const { ws } = await mount();
    let res: { status?: string } | null = null;
    act(() => {
      void sendOrderRef?.(CANCEL_A).then((r) => {
        res = r as { status?: string };
      });
    });
    expect(orderFrames(ws)).toHaveLength(1);
    expect(locksRef.size).toBe(0);
    await expire();
    expect(res!.status).toBe('timeout');
    expect(locksRef.size).toBe(0);
  });

  it('⑩-e 형식 오류로 보내지 않은 신규(계좌 빈 값)는 진행 중조차 생기지 않는다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ws } = await mount();
    let res: { status?: string } | null = null;
    await act(async () => {
      res = (await sendOrderRef?.({ ...NEW_A, accountNo: '' })) as { status?: string };
    });
    expect(res!.status).toBe('rejected');
    expect(orderFrames(ws)).toHaveLength(0);
    expect(locksRef.size).toBe(0);
    spy.mockRestore();
  });

  it('⑩-f 단절 정산(소켓 close → 대기 전부 timeout) → 신규 · 정정 키가 result-unknown, 취소는 없음', async () => {
    const { ws } = await mount();
    act(() => {
      void sendOrderRef?.(NEW_A);
      void sendOrderRef?.(MODIFY_B_NXT);
      void sendOrderRef?.({ ...CANCEL_A, isin: ISIN_B, exchange: 'KRX' });
    });
    expect(orderFrames(ws)).toHaveLength(3);
    await act(async () => {
      ws.serverClose(1006);
    });
    expect(locksRef.get(KEY_A)).toBe('result-unknown');
    expect(locksRef.get(KEY_B_NXT)).toBe('result-unknown');
    expect(locksRef.has(strategyKey(ISIN_B, ACCOUNT, 'KRX'))).toBe(false);
    expect(locksRef.size).toBe(2);
  });

  it('⑩-g 같은 키 신규 진행 중 2건 → 하나 접수돼도 in-flight 유지 → 둘 다 끝나야 사라진다', async () => {
    const { ws } = await mount();
    act(() => {
      void sendOrderRef?.(NEW_A);
    });
    const rid1 = orderFrames(ws).at(-1)?.rid;
    act(() => {
      void sendOrderRef?.({ ...NEW_A, qty: 20 });
    });
    const rid2 = orderFrames(ws).at(-1)?.rid;
    expect(rid1).not.toEqual(rid2);
    expect(locksRef.get(KEY_A)).toBe('in-flight');

    await reply(ws, rid1, 'accepted');
    expect(locksRef.get(KEY_A)).toBe('in-flight');
    await reply(ws, rid2, 'rejected');
    expect(locksRef.has(KEY_A)).toBe(false);
  });

  it('⑩-h 다른 계좌 · 다른 거래소 · 다른 종목 키는 잠기지 않는다', async () => {
    await mount();
    act(() => {
      void sendOrderRef?.(NEW_A);
    });
    await expire();
    expect(locksRef.get(KEY_A)).toBe('result-unknown');
    expect(locksRef.has(strategyKey(ISIN_A, '99999999-01', 'KRX'))).toBe(false);
    expect(locksRef.has(strategyKey(ISIN_A, ACCOUNT, 'NXT'))).toBe(false);
    expect(locksRef.has(strategyKey(ISIN_B, ACCOUNT, 'KRX'))).toBe(false);
    expect(locksRef.size).toBe(1);
  });

  it('⑩-i 로그아웃 → orderLocks 비워짐 · 로그아웃 순간 진행 중이던 요청의 정산은 재로그인 뒤 항목을 만들지 않는다(세대)', async () => {
    const { view } = await mount();
    // 결과 모름 1건(ISIN_A) + 진행 중 1건(ISIN_B NXT 정정 — 응답 전).
    act(() => {
      void sendOrderRef?.(NEW_A);
    });
    await expire();
    let late: { status?: string } | null = null;
    act(() => {
      void sendOrderRef?.(MODIFY_B_NXT).then((r) => {
        late = r as { status?: string };
      });
    });
    expect(locksRef.get(KEY_A)).toBe('result-unknown');
    expect(locksRef.get(KEY_B_NXT)).toBe('in-flight');

    signedOut();
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <LockProbe />
        </RelayProvider>,
      );
    });
    await settle();
    expect(locksRef.size).toBe(0);

    // 다른 사용자로 다시 로그인 — 이전 세대의 늦은 정산이 새 사용자 잠금이 되지 않는다.
    mockUseAuth.mockReturnValue({
      user: { id: 'u-2' },
      displayName: '다른 사용자',
      isLoading: false,
      signOut: async () => {},
    });
    await act(async () => {
      view.rerender(
        <RelayProvider>
          <LockProbe />
        </RelayProvider>,
      );
    });
    await acceptAndAuth();
    await expire();
    // 로그아웃 때 대기 주문은 결과 모름으로 정산됐다(단절 정산) — 그래도 잠금은 없다.
    expect(late!.status).toBe('timeout');
    expect(locksRef.size).toBe(0);
  });

  it('⑧ 확장 — Provider 밖 orderLocks 는 비어 있고 두 번 읽어도 같은 참조다', () => {
    const seen: Array<ReadonlyMap<string, OrderLockKind>> = [];
    function Outside() {
      seen.push(useRelayContext().orderLocks);
      return null;
    }
    const view = render(<Outside />);
    view.rerender(<Outside />);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0].size).toBe(0);
    expect(seen[1]).toBe(seen[0]);
  });
});
