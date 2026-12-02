import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

/**
 * Phase 15 Plan 12 Task 2 → **Phase 16 Plan 09 에서 `useRelayConnection` 으로 갱신**.
 *
 * 전역 `WebSocket` 을 fake 클래스로 대체해 **테스트가 서버 프레임을 주입**한다
 * (`chat-sse.test.ts` 의 `readerFromChunks` 와 같은 사상 — 네트워크 없이 프로토콜만 검증).
 *
 * 증명 대상 (승격 전 단언을 **그대로 유지**한다 — 케이스가 사라지면 회귀 감지가 사라진다):
 *  - D-11  첫 메시지 `{t:"auth", token}`, URL 에 토큰 없음 (T-15-04)
 *  - T-15-10  close 4401 은 재접속하지 않음, 백오프 상한 10회 후 `manual_required`
 *  - D-16  지수 백오프 1s→2s→…
 *  - D-33/D-37  `isin|exchange` 키별 시세 보관 — 거래소 두 벌이 서로를 덮지 않는다
 *  - UI-SPEC  재접속 중 데이터 유지 + `isStale`
 *  - T-15-41  깨진 프레임은 throw 없이 스킵
 *  - D-02  `sendOrder` 의 `rid` 상관 응답과 **실패 표면화**(미연결=rejected / 미응답=timeout)
 *
 * 종목 축(구독 전환·키 격리·참조계수)의 검증은 소비자 경계로 옮겨졌다 →
 * `relay-provider.test.tsx`.
 *
 * ⚠️ 경로 주의: webapp vitest include 는 `src/**\/*.test.{ts,tsx}` 다. `webapp/tests/`
 *    아래에 두면 조용히 실행되지 않는다.
 */

// --- supabase 세션 mock (access_token 취득 경로 — chat-sse.ts 와 동일) -----------
const getSessionMock = vi.fn(async () => ({
  data: { session: { access_token: 'tok-abc' } as { access_token: string } | null },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getSession: () => getSessionMock() } }),
}));

// --- URL 해석 mock (env 폴백 경고 회피 + URL 단언 고정) --------------------------
vi.mock('@/lib/relay-url', () => ({
  resolveRelayWsUrl: () => 'ws://relay.test:8090/ws',
}));

import { RELAY_STATE_LABELS } from '@gh-radar/shared';
import type {
  JournalOrderRow,
  RelayAccountState,
  RelayLimitFeatureMsg,
  RelayAccumPricesMsg,
  RelayOrderNewMsg,
  RelayQueueProgressItem,
  RelayQuote,
  RelayRateCrossItem,
  RelayTape,
  RelayTapeEntry,
  RelayUnfilled,
  RelayViOrderItem,
} from '@gh-radar/shared';
import {
  MAX_JOURNAL_ROWS,
  MAX_LIMIT_FEATURE_EVENTS,
  MAX_ACCUM_SIGNAL_EVENTS,
  MAX_STRATEGY_EVENTS,
  RELAY_MARKET_BATCH_MS,
  RELAY_MARKET_BUFFER_MAX,
  RELAY_MAX_RECONNECT_ATTEMPTS,
  RELAY_RESUME_MIN_HIDDEN_MS,
  RELAY_RESUME_PROBE_MS,
  RELAY_RESUME_PROBE_SETTLE_MS,
  STRATEGIES_DISABLE_ACK_TIMEOUT_MS,
  relayQuoteKey,
  useRelayConnection,
  viAccountRunning,
  viSlotOf,
  type RelayConnectionState,
} from '../use-relay-socket';
import { useRelayContext } from '../relay-provider';
import { STRATEGY_DAY_BY_NAME, STRATEGY_LIMIT_FEATURE_BY_NAME, kstMs } from '@/test-fixtures/strategy-day';

const ISIN_A = 'KR7005930003';
/** 로그에 **새면 안 되는** 값. 계좌번호가 콘솔에 찍히는지 단언에 쓴다(T-16-18). */
const ACCOUNT_NO = '37728502101';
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
  readyState = 0; // CONNECTING
  readonly sent: string[] = [];
  closedWith: { code?: number } | null = null;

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

  /** 브라우저 `close()` — 훅이 리스너를 먼저 떼므로 close 이벤트를 되쏘지 않는다. */
  close(code?: number): void {
    this.closedWith = { code };
    this.readyState = 3; // CLOSED
  }

  // --- 테스트 조작 ---------------------------------------------------------

  /** 서버가 업그레이드를 수락. */
  accept(): void {
    this.readyState = 1; // OPEN
    this.onopen?.(new Event('open'));
  }

  /** 서버가 프레임 1건 전송. */
  push(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
  }

  /** 서버가 깨진 본문 전송. */
  pushRaw(raw: string): void {
    this.onmessage?.({ data: raw } as MessageEvent);
  }

  /** 서버가 소켓을 닫음. */
  serverClose(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }

  /** 훅이 보낸 메시지를 파싱해 돌려준다. */
  parsedSent(): Array<Record<string, unknown>> {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  }
}

// ============================================================
// 프레임 픽스처
// ============================================================

function tenFrom(base: number): number[] {
  return Array.from({ length: 10 }, (_, k) => base + k * 100);
}

function quoteFrame(overrides: Partial<RelayQuote> = {}): RelayQuote {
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
    ...overrides,
  };
}

function tapeEntry(seq: number): RelayTapeEntry {
  return {
    t: `0930${String(seq).padStart(2, '0')}000000`,
    p: 70_000 + seq,
    cs: '2',
    c: seq,
    q: 10,
    cv: 1_000 + seq,
    bs: '',
  };
}

function tapeFrame(
  entries: RelayTapeEntry[],
  snap = false,
  over: Partial<RelayTape> = {},
): RelayTape {
  return { t: 'tape', i: ISIN_A, x: 'KRX', snap, e: entries, ...over };
}

/** `acctFrame` 기본 계좌번호. 단언이 「어느 계좌인가」를 명시할 수 있게 상수로 둔다. */
const ACCT_NO = '12345678-01';

function acctFrame(over: Partial<RelayAccountState> = {}): RelayAccountState {
  return {
    t: 'acct',
    a: ACCT_NO,
    snap: true,
    hold: [{ isin: ISIN_A, qty: 10, sellableQty: 10, avgPrice: 68_500 }],
    unf: [],
    rm: [],
    st: '09:30:15',
    ...over,
  };
}

/**
 * `acctFrame` 이 쓰는 기본 계좌의 병합 결과.
 *
 * 16-23 에서 「마지막 수신 계좌」 단일 필드(`account`)가 계약에서 제거됐다 — 계좌 축은
 * **계좌번호로 골라야** 한다(CR-01). 그래서 단언도 계좌번호를 명시한다.
 */
function acctOf(current: {
  accountStates: ReadonlyMap<string, RelayAccountState>;
}): RelayAccountState | null {
  return current.accountStates.get(ACCT_NO) ?? null;
}

function orderNew(rid: string): RelayOrderNewMsg {
  return {
    t: 'order.new',
    rid,
    isin: ISIN_A,
    exchange: 'KRX',
    side: 'B',
    qty: 10,
    price: 69_900,
    accountNo: '12345678-01',
  };
}

// ============================================================
// 하네스
// ============================================================

/** effect + 마이크로태스크(getSession) 를 모두 흘려보낸다. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface HookProps {
  enabled: boolean;
}

function render(initial: HookProps = { enabled: true }) {
  return renderHook((props: HookProps) => useRelayConnection(props), {
    initialProps: initial,
  });
}

/** 연결 → 인증 ACK(상태 프레임)까지 진행한 소켓을 돌려준다. */
async function connected(
  _result: ReturnType<typeof render>,
  state: 'ready' | 'declaring' = 'ready',
): Promise<FakeWebSocket> {
  await settle();
  const ws = FakeWebSocket.last();
  await act(async () => {
    ws.accept();
  });
  await act(async () => {
    ws.push({ t: 'state', s: state, accounts: [{ accountNo: '12345678-01', name: '위탁종합' }] });
  });
  return ws;
}

/** 현재 상태에서 키로 호가를 꺼낸다 — 전역 맵이므로 조회는 소비자 책임이다. */
function quoteOf(
  hook: ReturnType<typeof render>,
  isin: string,
  ex: 'KRX' | 'NXT',
): RelayQuote | null {
  return hook.result.current.quotes.get(relayQuoteKey(isin, ex)) ?? null;
}

function tapeOf(
  hook: ReturnType<typeof render>,
  isin: string,
  ex: 'KRX' | 'NXT',
): RelayTapeEntry[] {
  return hook.result.current.tapes.get(relayQuoteKey(isin, ex)) ?? [];
}

/**
 * 대기 중인 시세·체결 배치를 흘려보낸다 (quick-260923-elb 1a).
 *
 * q/tape 는 도착 즉시가 아니라 **≤ `RELAY_MARKET_BATCH_MS` 뒤** 한 번에 반영된다 — 관측 계약이
 * 바뀐 것이지 값이 바뀐 것이 아니다. 시세만 push 하고 곧바로 읽는 단언은 이 호출을 앞에 둔다.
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ============================================================
// 테스트
// ============================================================

describe('useRelayConnection — 연결 게이트', () => {
  it('① enabled:false 면 WebSocket 을 만들지 않는다', async () => {
    const hook = render({ enabled: false });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.statusLabel).toBe('');
  });

  it('② 로그인 세션이 없으면 연결하지 않고 unauthorized 로 둔다', async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });

    const hook = render();
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(hook.result.current.status).toBe('unauthorized');
    expect(hook.result.current.statusLabel).toBe(RELAY_STATE_LABELS.unauthorized);
  });
});

describe('useRelayConnection — 인증 (D-11 / T-15-04)', () => {
  it('③ 첫 전송이 {t:"auth", token} 이고 URL 에 토큰이 실리지 않는다', async () => {
    render();
    await settle();

    const ws = FakeWebSocket.last();
    await act(async () => {
      ws.accept();
    });

    const first = ws.parsedSent()[0];
    expect(first).toEqual({ t: 'auth', token: 'tok-abc' });
    expect(ws.url).toBe('ws://relay.test:8090/ws');
    expect(ws.url).not.toContain('tok-abc');
    expect(ws.url).not.toContain('?');
  });
});

describe('useRelayConnection — 상태 프레임 (D-36)', () => {
  it('④ state 프레임의 라벨이 RELAY_STATE_LABELS 와 일치한다', async () => {
    const hook = render();
    const ws = await connected(hook, 'declaring');

    expect(hook.result.current.status).toBe('declaring');
    expect(hook.result.current.statusLabel).toBe(RELAY_STATE_LABELS.declaring);

    await act(async () => {
      ws.push({ t: 'state', s: 'ready', msg: '세션 준비됨', accounts: [] });
    });

    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.statusLabel).toBe(RELAY_STATE_LABELS.ready);
    expect(hook.result.current.statusMessage).toBe('세션 준비됨');
  });

  it('29-39 G-1 — 계좌 항목의 serverKey · movedFrom · staleStrategies 를 그대로 보관한다 · 세 필드 없는 옛 프레임도 그대로', async () => {
    const hook = render();
    const ws = await connected(hook);
    // 29-36 이 붙인 필드 — 표시 전용(상태줄 · 계좌 필이 읽는다).
    const accounts = [
      { accountNo: '1', name: '홍길동', serverKey: 'KB120' },
      {
        accountNo: '2',
        name: '단기',
        serverKey: 'KB121',
        movedFrom: 'KB120',
        staleStrategies: { serverKey: 'KB120', count: 2 },
      },
    ];
    await act(async () => {
      ws.push({ t: 'state', s: 'ready', accounts });
    });
    expect(hook.result.current.accounts).toEqual(accounts);

    // 다음 프레임에서 relay 가 끄기를 확인하면 필드가 빠진다 — 옛 값을 남기지 않는다.
    await act(async () => {
      ws.push({ t: 'state', s: 'ready', accounts: [{ accountNo: '1', name: '홍길동' }, { accountNo: '2', name: '단기' }] });
    });
    expect(hook.result.current.accounts).toEqual([
      { accountNo: '1', name: '홍길동' },
      { accountNo: '2', name: '단기' },
    ]);
  });
});

describe('useRelayConnection — 시세 키별 보관 (D-33 / D-37)', () => {
  it('⑤ 거래소 두 벌이 서로를 덮지 않고 각자 키에 남는다 (토글 왕복 깜빡임 0)', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push(quoteFrame({ x: 'NXT', p: 69_800 }));
    });
    flushMarket();

    // 승격 전에는 별도 `quoteCacheRef` 가 하던 일을 키가 대신한다 — 토글해도 값이 사라지지
    // 않으므로 스켈레톤으로 되돌아갈 여지 자체가 없다.
    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);
    expect(quoteOf(hook, ISIN_A, 'NXT')?.p).toBe(69_800);
    expect(quoteOf(hook, ISIN_B, 'KRX')).toBeNull();
  });

  it('⑤-a snap=false 델타는 같은 키에 병합되고 다른 키는 건드리지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push(quoteFrame({ x: 'NXT', p: 69_800 }));
    });

    await act(async () => {
      ws.push({ t: 'q', i: ISIN_A, x: 'KRX', snap: false, p: 70_500 });
    });
    flushMarket();

    const krx = quoteOf(hook, ISIN_A, 'KRX');
    expect(krx?.p).toBe(70_500);
    // 병합이므로 델타에 없던 필드는 이전 스냅샷 값이 남아 있어야 한다
    expect(krx?.ul).toBe(89_700);
    expect(quoteOf(hook, ISIN_A, 'NXT')?.p).toBe(69_800);
  });
});

describe('useRelayConnection — 구독 참조계수', () => {
  it('⑥ 인증 ACK 이후 subscribe 가 sub 을, unsubscribe 가 unsub 을 보낸다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX' });

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX');
    });
    expect(ws.parsedSent().at(-1)).toEqual({ t: 'unsub', isin: ISIN_A, ex: 'KRX' });
  });

  it('⑥-a 인증 ACK 이전 구독은 보류됐다가 ACK 시점에 나간다 (close 4400 회피)', async () => {
    const hook = render();
    await settle();
    const ws = FakeWebSocket.last();
    await act(async () => {
      ws.accept();
    });

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    // auth 1건뿐 — 인증 전 sub 은 relay 가 close(4400) 로 끊는다
    expect(ws.parsedSent()).toEqual([{ t: 'auth', token: 'tok-abc' }]);

    await act(async () => {
      ws.push({ t: 'state', s: 'ready', accounts: [] });
    });

    expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX' });
  });

  it('⑥-b unauthorized 상태에서는 구독을 보내지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'state', s: 'unauthorized' });
    });

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });

    expect(ws.parsedSent().filter((m) => m.t === 'sub')).toHaveLength(0);
  });
});

describe('useRelayConnection — 구독 level (quick-260923-ge2)', () => {
  const subs = (ws: FakeWebSocket) => ws.parsedSent().filter((m) => m.t === 'sub');
  const unsubs = (ws: FakeWebSocket) => ws.parsedSent().filter((m) => m.t === 'unsub');

  it('W1 price 구독은 lv:"price" 를 싣는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
    });

    expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' });
  });

  it('W2 price 위에 full 이 붙으면 같은 키로 sub 을 다시 보내고 full 프레임은 종전 모양이다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
    });
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });

    expect(subs(ws)).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' },
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
    ]);
    expect(unsubs(ws)).toHaveLength(0);
  });

  it('W3 full 이 빠지면 lv:"price" 로 강등 재송신하고, 마지막 price 이탈에서 unsub 한다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
    });
    expect(subs(ws)).toHaveLength(1);

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX');
    });
    expect(subs(ws)).toHaveLength(2);
    expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' });
    expect(unsubs(ws)).toHaveLength(0);

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX', 'price');
    });
    expect(ws.parsedSent().at(-1)).toEqual({ t: 'unsub', isin: ISIN_A, ex: 'KRX' });
  });

  it('W4 인증 ACK 이전 price 구독은 보류됐다가 ACK 시점에 lv:"price" 로 나간다', async () => {
    const hook = render();
    await settle();
    const ws = FakeWebSocket.last();
    await act(async () => {
      ws.accept();
    });

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
    });
    expect(ws.parsedSent()).toEqual([{ t: 'auth', token: 'tok-abc' }]);

    await act(async () => {
      ws.push({ t: 'state', s: 'ready', accounts: [] });
    });

    expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' });
  });

  it('W5 재접속 재구독도 실효 level 로 나간다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
    });
    expect(subs(ws)).toHaveLength(1);

    await act(async () => {
      ws.serverClose(1006);
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();

    const ws2 = FakeWebSocket.last();
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });

    expect(subs(ws2)).toEqual([{ t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' }]);
  });

  it('W6 잡지 않은 level 의 해제는 무시한다 (카운트가 새지 않는다)', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    const before = ws.parsedSent().length;

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX', 'price');
    });
    expect(ws.parsedSent()).toHaveLength(before);

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX');
    });
    expect(unsubs(ws)).toEqual([{ t: 'unsub', isin: ISIN_A, ex: 'KRX' }]);
  });
});

describe('useRelayConnection — 구독 제어 속도 (quick-260923-kq1)', () => {
  const isinOf = (i: number) => `KR7${String(i).padStart(6, '0')}000`;
  const subs = (ws: FakeWebSocket) => ws.parsedSent().filter((m) => m.t === 'sub');
  const unsubs = (ws: FakeWebSocket) => ws.parsedSent().filter((m) => m.t === 'unsub');

  it('P1 한꺼번에 몰린 구독은 초당 6건으로 나가고, 카드(full)가 돌파 칩(price)보다 먼저다', async () => {
    const hook = render();
    const ws = await connected(hook);

    // 재접속 직후처럼 칩 20 건이 먼저 등록되고 카드 2 건이 뒤에 온다 — 인증 전이라 한 번에 흘러간다.
    act(() => {
      for (let i = 0; i < 20; i += 1) hook.result.current.subscribe(isinOf(i), 'KRX', 'price');
    });
    // 칩이 버킷 6 을 먼저 썼다. 카드는 다음 토큰에서 칩보다 먼저 나가야 한다.
    expect(subs(ws)).toHaveLength(6);
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
      hook.result.current.subscribe(ISIN_B, 'KRX');
    });
    expect(subs(ws)).toHaveLength(6);

    act(() => {
      vi.advanceTimersByTime(400);
    });
    const afterFirstRefill = subs(ws).slice(6);
    expect(afterFirstRefill.slice(0, 2)).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
      { t: 'sub', isin: ISIN_B, ex: 'KRX' },
    ]);

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    // 전부 결국 나간다 — 누락 없이 22 건, 키 중복 없이.
    const all = subs(ws);
    expect(all).toHaveLength(22);
    expect(new Set(all.map((f) => (f as { isin: string }).isin)).size).toBe(22);
  });

  it('P2 버킷이 빈 동안 해제된 키를 다시 구독하면 unsub·sub 을 보내지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      for (let i = 0; i < 6; i += 1) hook.result.current.subscribe(isinOf(i), 'KRX');
    });
    expect(subs(ws)).toHaveLength(6);

    act(() => {
      hook.result.current.unsubscribe(isinOf(0), 'KRX');
      hook.result.current.subscribe(isinOf(0), 'KRX');
    });
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(unsubs(ws)).toEqual([]);
    expect(subs(ws)).toHaveLength(6);
  });
});

describe('useRelayConnection — 재접속 규율 (D-16 / T-15-10)', () => {
  it('⑧ 서버가 닫으면 백오프 재접속하고, 데이터를 지우지 않고 isStale 만 세운다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
    });

    await act(async () => {
      ws.serverClose(1006);
    });

    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.attempt).toBe(1);
    expect(hook.result.current.isStale).toBe(true);
    // 마지막 값 유지 — 빈 화면으로 되돌리면 사용자가 문맥을 잃는다
    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 백오프 1초 전에는 새 소켓이 없다
    await act(async () => {
      vi.advanceTimersByTime(999);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 새 스냅샷이 오면 신선도 회복
    const ws2 = FakeWebSocket.last();
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });
    expect(hook.result.current.isStale).toBe(false);
    expect(hook.result.current.status).toBe('ready');
  });

  it('⑧-a 재접속하면 참조계수가 남아 있는 키를 자동으로 다시 구독한다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    expect(ws.parsedSent().filter((m) => m.t === 'sub')).toHaveLength(1);

    await act(async () => {
      ws.serverClose(1006);
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();

    const ws2 = FakeWebSocket.last();
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });

    // 새 소켓에서 **딱 1번** 다시 나간다 — 재구독을 빠뜨리면 재접속 후 화면이 굳는다
    expect(ws2.parsedSent().filter((m) => m.t === 'sub')).toEqual([
      { t: 'sub', isin: ISIN_A, ex: 'KRX' },
    ]);
  });

  it('⑨ close 4401 은 재접속하지 않고 unauthorized 로 확정한다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.serverClose(4401);
    });

    expect(hook.result.current.status).toBe('unauthorized');

    // 타이머를 아무리 진행해도 재연결 시도 0
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('⑩ 재접속 10회를 소진하면 manual_required 로 멈춘다 (무한 재시도 금지)', async () => {
    const hook = render();
    await settle();

    for (let i = 0; i < 11; i += 1) {
      const ws = FakeWebSocket.last();
      await act(async () => {
        ws.serverClose(1006);
      });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      await settle();
    }

    expect(hook.result.current.status).toBe('manual_required');
    expect(hook.result.current.statusLabel).toBe(RELAY_STATE_LABELS.manual_required);
    expect(hook.result.current.attempt).toBe(10);
    // 최초 1 + 재접속 10 = 11. 11번째 close 이후로는 새 소켓이 없다
    expect(FakeWebSocket.instances).toHaveLength(11);
  });
});

describe('useRelayConnection — 정리 (cleanup)', () => {
  it('⑪ 언마운트 시 걸려 있던 구독을 unsub 하고 close(1000) 하며 타이머를 정리한다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });

    act(() => {
      hook.unmount();
    });

    const sent = ws.parsedSent();
    expect(sent.at(-1)).toEqual({ t: 'unsub', isin: ISIN_A, ex: 'KRX' });
    expect(ws.closedWith).toEqual({ code: 1000 });

    // 타이머가 남아 있으면 언마운트 후에도 소켓이 다시 열린다
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('⑫ enabled 가 false 로 바뀌면 같은 정리 절차를 밟고 세션 데이터를 버린다 (D-23)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);

    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push(acctFrame());
    });
    expect(acctOf(hook.result.current)).not.toBeNull();

    await act(async () => {
      hook.rerender({ enabled: false });
    });

    expect(ws.parsedSent().at(-1)).toEqual({ t: 'unsub', isin: ISIN_A, ex: 'KRX' });
    expect(ws.closedWith).toEqual({ code: 1000 });
    expect(hook.result.current.status).toBe('idle');
    // 로그아웃 뒤 이전 사용자의 잔고·시세가 메모리에 남으면 안 된다 (T-16-04)
    expect(acctOf(hook.result.current)).toBeNull();
    expect(hook.result.current.quotes.size).toBe(0);

    // 다시 켜면 새 소켓으로 깨끗하게 재연결된다
    await act(async () => {
      hook.rerender({ enabled: true });
    });
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});

describe('useRelayConnection — 주문 상관 응답 (D-02)', () => {
  it('⑰ order.result 는 같은 rid 의 Promise 로 흘러가고 상태에 쌓이지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    let settled: unknown = null;
    act(() => {
      void hook.result.current.sendOrder(orderNew('r-1')).then((r) => {
        settled = r;
      });
    });

    expect(ws.parsedSent().at(-1)).toMatchObject({ t: 'order.new', rid: 'r-1' });

    await act(async () => {
      ws.push({
        t: 'order.result',
        rid: 'r-1',
        orderNo: 'A100',
        resultCode: 0,
        message: '',
        status: 'accepted',
      });
    });

    expect(settled).toMatchObject({ rid: 'r-1', orderNo: 'A100', status: 'accepted' });
    // 상관 응답은 1회성이다 — 주문 통보 누적(`orders`)은 `{t:"order"}` 푸시의 몫이다
    expect(hook.result.current.orders).toEqual([]);
  });

  it('⑰-a 소켓이 없으면 rejected 로, 응답이 없으면 timeout 으로 갈라 돌려준다', async () => {
    const hook = render({ enabled: false });
    await settle();

    let offline: { status?: string } | null = null;
    await act(async () => {
      offline = await hook.result.current.sendOrder(orderNew('r-off'));
    });
    // 보내지 **않았음**이 확실한 경우와 결과를 모르는 경우를 뭉개면 재주문 안전성을
    // 판단할 수 없다 (Pitfall 9).
    expect(offline!.status).toBe('rejected');

    await act(async () => {
      hook.rerender({ enabled: true });
    });
    const ws = await connected(hook);
    expect(ws).toBeTruthy();

    let hung: { status?: string } | null = null;
    act(() => {
      void hook.result.current.sendOrder(orderNew('r-hang')).then((r) => {
        hung = r;
      });
    });
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });

    expect(hung!.status).toBe('timeout');
  });
});

describe('useRelayConnection — 전략 송신구 `send` (T-16-19 / PC-7)', () => {
  it('⑱ 소켓이 열리기 전 send 는 false 를 돌려주고 console.error 를 한 번 남긴다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hook = render({ enabled: false });
    await settle();

    let sent: boolean | null = null;
    act(() => {
      sent = hook.result.current.send({
        t: 'vi.set',
        accountNo: ACCOUNT_NO,
        orderAmountKrw: 10_000_000,
        checkRate: 22,
        run: true,
      });
    });

    // 보내지 **않았음**이 반환값으로 드러난다 — 조용한 드롭은 PC-7 위반이다.
    expect(sent).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    const logged = String(spy.mock.calls[0]?.[0]);
    // 메시지 종류는 남는다 — 무엇이 사라졌는지 알 수 없으면 로그가 아니다.
    expect(logged).toContain('t=vi.set');
    // ★ 계좌번호는 남지 않는다 (T-16-18). 이 로그가 나가는 곳은 브라우저 콘솔이다.
    expect(logged).not.toContain(ACCOUNT_NO);
    expect(logged).not.toContain('10000000');

    spy.mockRestore();
  });

  it('⑱-a 연결 후 send 는 true 를 돌려주고 소켓에 정확히 1프레임이 나간다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hook = render();
    const ws = await connected(hook);
    const before = ws.sent.length;

    let sent: boolean | null = null;
    act(() => {
      sent = hook.result.current.send({ t: 'strategies.disable' });
    });

    expect(sent).toBe(true);
    expect(ws.sent).toHaveLength(before + 1);
    expect(ws.parsedSent().at(-1)).toEqual({ t: 'strategies.disable' });
    // 정상 경로에서는 로그가 없다 — 매 송신마다 콘솔이 더러워지면 아무도 안 본다.
    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
  });
});

describe('useRelayConnection — 프레임 견고성', () => {
  it('⑬ 체결 테이프 링버퍼는 200건을 넘지 않고 최신이 앞에 온다', async () => {
    const hook = render();
    const ws = await connected(hook);

    const batch1 = Array.from({ length: 150 }, (_, k) => tapeEntry(k + 1));
    const batch2 = Array.from({ length: 100 }, (_, k) => tapeEntry(k + 151));

    await act(async () => {
      ws.push(tapeFrame(batch1));
      ws.push(tapeFrame(batch2));
    });
    flushMarket();

    const tape = tapeOf(hook, ISIN_A, 'KRX');
    expect(tape).toHaveLength(200);
    // 배치는 시간 오름차순 → 마지막 체결이 index 0
    expect(tape[0]?.p).toBe(tapeEntry(250).p);
    // 가장 오래된 50건은 상한을 넘어 잘려나간다
    expect(tape.some((e) => e.p === tapeEntry(1).p)).toBe(false);
  });

  it('⑬-a 체결 테이프도 키별로 나뉜다 — 다른 종목의 체결이 섞이지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(tapeFrame([tapeEntry(1), tapeEntry(2)], true));
      ws.push(tapeFrame([tapeEntry(9)], true, { i: ISIN_B }));
    });
    flushMarket();

    expect(tapeOf(hook, ISIN_A, 'KRX')).toHaveLength(2);
    expect(tapeOf(hook, ISIN_B, 'KRX')).toHaveLength(1);
  });

  it('⑭ 깨진 JSON 프레임과 알 수 없는 t 는 throw 없이 스킵한다 (T-15-41)', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
    });

    expect(() => {
      act(() => {
        ws.pushRaw('{ 이건 JSON 이 아니다');
        ws.pushRaw('null');
        ws.push({ t: 'brand-new-frame-type', whatever: 1 });
      });
    }).not.toThrow();

    // 상태는 그대로 유지된다
    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);
    expect(hook.result.current.status).toBe('ready');
  });

  it('⑮ acct 델타는 upsert + rm 제거로 병합된다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(
        acctFrame({
          snap: true,
          unf: [
            {
              orderNo: 'A1',
              orgOrderNo: '',
              isin: ISIN_A,
              side: 'B',
              price: 69_900,
              orderQty: 10,
              filledQty: 0,
              unfilledQty: 10,
              orderTime: '093015',
              queuedStatus: '',
              pendingStatus: '',
              board: '',
              pendingCancelSent: false,
              exchange: 'KRX',
            },
          ],
        }),
      );
    });
    expect(acctOf(hook.result.current)?.unf).toHaveLength(1);

    await act(async () => {
      ws.push(
        acctFrame({
          snap: false,
          hold: [{ isin: ISIN_A, qty: 20, sellableQty: 20, avgPrice: 68_800 }],
          unf: [],
          rm: ['A1'],
        }),
      );
    });

    expect(acctOf(hook.result.current)?.unf).toHaveLength(0);
    expect(acctOf(hook.result.current)?.hold[0]?.qty).toBe(20);
    // 소비자가 델타를 다시 해석하지 않도록 스냅샷 형태로 정규화한다
    expect(acctOf(hook.result.current)?.snap).toBe(true);
    expect(acctOf(hook.result.current)?.rm).toEqual([]);
  });

  // ----------------------------------------------------------
  // 0 수량 = 삭제 신호 (gh-trade quick-260906-e8b).
  // relay 캐시(`subscription-hub.ts` 의 `#mergeAccountState`)와 **같은 규칙**이어야 한다 —
  // 갈리면 새 탭(캐시 재생)과 기존 탭(델타 누적)이 다른 잔고를 본다.
  // ----------------------------------------------------------

  it('⑮-a 구버전 스냅샷에 섞여 온 0 잔고·0 미체결은 저장하지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(
        acctFrame({
          snap: true,
          hold: [
            { isin: ISIN_A, qty: 30, sellableQty: 30, avgPrice: 68_500 },
            { isin: ISIN_B, qty: 0, sellableQty: 0, avgPrice: 0 },
          ],
          unf: [
            {
              orderNo: 'A1',
              orgOrderNo: '',
              isin: ISIN_A,
              side: 'B',
              price: 69_900,
              orderQty: 10,
              filledQty: 10,
              unfilledQty: 0,
              orderTime: '093015',
              queuedStatus: '',
              pendingStatus: '',
              board: '',
              pendingCancelSent: false,
              exchange: 'KRX',
            },
          ],
        }),
      );
    });

    expect(acctOf(hook.result.current)?.hold.map((h) => h.isin)).toEqual([ISIN_A]);
    expect(acctOf(hook.result.current)?.unf).toEqual([]);
  });

  it('⑮-b 델타의 수량 0 톰스톤 잔고 행이 기존 보유 종목을 지운다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push(
        acctFrame({
          snap: true,
          hold: [
            { isin: ISIN_A, qty: 30, sellableQty: 30, avgPrice: 68_500 },
            { isin: ISIN_B, qty: 12, sellableQty: 12, avgPrice: 51_000 },
          ],
        }),
      );
    });
    expect(acctOf(hook.result.current)?.hold).toHaveLength(2);

    // 전량 매도 → 서버가 맵에서 지우고 0/0/0 행으로 알린다. 잔고에는 `rm` 이 없다.
    await act(async () => {
      ws.push(
        acctFrame({
          snap: false,
          hold: [{ isin: ISIN_A, qty: 0, sellableQty: 0, avgPrice: 0 }],
          unf: [],
          rm: [],
        }),
      );
    });

    expect(acctOf(hook.result.current)?.hold.map((h) => h.isin)).toEqual([ISIN_B]);
  });

  it('⑮-c 델타의 unfilledQty 0 행은 rm 없이도 미체결에서 사라진다', async () => {
    const hook = render();
    const ws = await connected(hook);

    const unf = (orderNo: string, unfilledQty: number, filledQty: number): RelayUnfilled => ({
      orderNo,
      orgOrderNo: '',
      isin: ISIN_A,
      side: 'B',
      price: 69_900,
      orderQty: 10,
      filledQty,
      unfilledQty,
      orderTime: '093015',
      queuedStatus: '',
      pendingStatus: '',
      board: '',
      pendingCancelSent: false,
      exchange: 'KRX',
    });

    await act(async () => {
      ws.push(acctFrame({ snap: true, unf: [unf('A1', 10, 0), unf('A2', 5, 5)] }));
    });
    expect(acctOf(hook.result.current)?.unf).toHaveLength(2);

    await act(async () => {
      ws.push(
        acctFrame({ snap: false, hold: [], unf: [unf('A1', 0, 10), unf('A2', 3, 7)], rm: [] }),
      );
    });

    expect(acctOf(hook.result.current)?.unf.map((u) => u.orderNo)).toEqual(['A2']);
    expect(acctOf(hook.result.current)?.unf[0]?.unfilledQty).toBe(3);
  });

  it("⑮-d 같은 델타가 한 주문을 갱신하면서 rm 으로도 지우면 최종은 '없음'이다", async () => {
    const hook = render();
    const ws = await connected(hook);

    const unf = (unfilledQty: number): RelayUnfilled => ({
      orderNo: 'A1',
      orgOrderNo: '',
      isin: ISIN_A,
      side: 'B',
      price: 69_900,
      orderQty: 10,
      filledQty: 10 - unfilledQty,
      unfilledQty,
      orderTime: '093015',
      queuedStatus: '',
      pendingStatus: '',
      board: '',
      pendingCancelSent: false,
      exchange: 'KRX',
    });

    await act(async () => {
      ws.push(acctFrame({ snap: true, unf: [unf(10)] }));
    });

    // upsert 와 삭제가 한 프레임에 실린 경우 — 삭제가 이긴다(순서: upsert → rm).
    await act(async () => {
      ws.push(acctFrame({ snap: false, hold: [], unf: [unf(4)], rm: ['A1'] }));
    });

    expect(acctOf(hook.result.current)?.unf).toEqual([]);
  });

  it('⑮-e orderIndex 는 원시 acct 의 unf 행(0 행 포함)을 병합 필터 **전에** 추가만 한다 (quick-260923-pgu)', async () => {
    const hook = render();
    const ws = await connected(hook);

    const row = (orderNo: string, unfilledQty: number, over: Partial<RelayUnfilled> = {}): RelayUnfilled => ({
      orderNo,
      orgOrderNo: '',
      isin: ISIN_A,
      side: 'B',
      price: 69_900,
      orderQty: 10,
      filledQty: 10 - unfilledQty,
      unfilledQty,
      orderTime: '093015',
      queuedStatus: '',
      pendingStatus: '',
      board: '',
      pendingCancelSent: false,
      exchange: 'KRX',
      name: '삼성전자',
      ...over,
    });

    expect(hook.result.current.orderIndex.size).toBe(0);

    await act(async () => {
      ws.push(acctFrame({ snap: true, unf: [row('A1', 10)] }));
    });
    // 한 델타 안에서 접수+전량 체결된 주문 — 미체결 상태에는 없지만 색인에는 있다.
    await act(async () => {
      ws.push(acctFrame({ snap: false, hold: [], unf: [row('A2', 0, { isin: ISIN_B, side: 'S' })], rm: [] }));
    });
    expect(acctOf(hook.result.current)?.unf.map((u) => u.orderNo)).toEqual(['A1']);
    expect(hook.result.current.orderIndex.get('A2')).toMatchObject({
      isin: ISIN_B,
      side: 'S',
      exchange: 'KRX',
      orderQty: 10,
      accountNo: ACCT_NO,
    });

    // 전량 체결·rm 으로 미체결에서 빠져도 색인은 남는다(add-only).
    const before = hook.result.current.orderIndex;
    await act(async () => {
      ws.push(acctFrame({ snap: false, hold: [], unf: [], rm: ['A1'] }));
    });
    expect(acctOf(hook.result.current)?.unf).toEqual([]);
    expect(hook.result.current.orderIndex.get('A1')).toMatchObject({ isin: ISIN_A, name: '삼성전자' });
    // 새 행이 없는 프레임은 색인 참조를 바꾸지 않는다.
    expect(hook.result.current.orderIndex).toBe(before);
  });

  it('⑯ msg 프레임은 최신 우선으로 누적된다 (상태 바 최근 3건의 원천)', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      for (let k = 1; k <= 4; k += 1) {
        ws.push({ t: 'msg', lv: 'INFO', m: `알림 ${k}`, i: '', a: '', src: 'System', kind: '' });
      }
    });

    const messages = hook.result.current.messages;
    expect(messages[0]?.m).toBe('알림 4');
    expect(messages).toHaveLength(4);
  });
});

describe('시세·체결 프레임 배치 (quick-260923-elb 1a)', () => {
  /**
   * 렌더 수를 세는 하네스. 배치의 계약은 「값」이 아니라 **커밋 수**다 — 창 안의 프레임이
   * 몇 건이든 상태 갱신은 1번이어야 `/trading` 트리 전체가 프레임마다 다시 그려지지 않는다.
   */
  function renderCounted() {
    const counter = { renders: 0 };
    const hook = renderHook(
      (props: HookProps) => {
        counter.renders += 1;
        return useRelayConnection(props);
      },
      { initialProps: { enabled: true } },
    );
    return { hook, counter };
  }

  it('ⓐ 창 안의 여러 시세는 창이 닫힐 때 한 번에 반영된다 — 종목별 순차 병합과 같은 결과 · 렌더 +1', async () => {
    const { hook, counter } = renderCounted();
    const ws = await connected(hook);
    const before = counter.renders;

    act(() => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push({ t: 'q', i: ISIN_A, x: 'KRX', snap: false, p: 70_500 });
      ws.push(quoteFrame({ i: ISIN_B, p: 51_000 }));
      ws.push({ t: 'q', i: ISIN_A, x: 'KRX', snap: false, p: 70_700 });
    });

    act(() => {
      vi.advanceTimersByTime(RELAY_MARKET_BATCH_MS - 1);
    });
    expect(quoteOf(hook, ISIN_A, 'KRX')).toBeNull();
    expect(quoteOf(hook, ISIN_B, 'KRX')).toBeNull();
    expect(counter.renders).toBe(before);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const a = quoteOf(hook, ISIN_A, 'KRX');
    // 마지막 값이 이긴다 + snap 뒤 delta 는 필드 병합(델타에 없던 상한가가 남는다)
    expect(a?.p).toBe(70_700);
    expect(a?.ul).toBe(89_700);
    expect(quoteOf(hook, ISIN_B, 'KRX')?.p).toBe(51_000);
    expect(counter.renders).toBe(before + 1);
  });

  const LC_KEY = `${ISIN_A}:12345678-01:KRX`;
  const NON_MARKET: Array<[string, Record<string, unknown>, (s: RelayConnectionState) => void]> = [
    ['acct', { ...acctFrame() }, (s) => expect(acctOf(s)).not.toBeNull()],
    [
      'order',
      { t: 'order', no: 'A100', nt: 'A', rc: 0, msg: '', org: '', p: 69_900, q: 10, x: 'KRX' },
      (s) => expect(s.orders[0]?.no).toBe('A100'),
    ],
    [
      'lc',
      {
        t: 'lc',
        item: {
          isin: ISIN_A,
          accountNo: '12345678-01',
          exchange: 'KRX',
          key: LC_KEY,
          crud: 'C',
          buyEnabled: true,
          sellEnabled: false,
          sweepEnabled: false,
        },
      },
      (s) => expect(s.lastLimitChaserEcho?.key).toBe(LC_KEY),
    ],
    [
      'vi.notice',
      {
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
      },
      (s) => expect(s.viNotices).toHaveLength(1),
    ],
    [
      'msg',
      { t: 'msg', lv: 'INFO', m: '알림', i: '', a: '', src: 'System', kind: '' },
      (s) => expect(s.messages[0]?.m).toBe('알림'),
    ],
    [
      'state',
      { t: 'state', s: 'ready', msg: '반복 프레임' },
      (s) => expect(s.statusMessage).toBe('반복 프레임'),
    ],
  ];

  it.each(NON_MARKET)(
    'ⓑ 시세 대기 중 %s 프레임은 지연 없이 — 대기 시세와 **같은 렌더**에서 함께 보이고 버퍼는 빈다',
    async (_name, frame, check) => {
      const { hook, counter } = renderCounted();
      const ws = await connected(hook);

      act(() => {
        ws.push(quoteFrame({ p: 70_000 }));
      });
      expect(quoteOf(hook, ISIN_A, 'KRX')).toBeNull();
      const before = counter.renders;

      act(() => {
        ws.push(frame);
      });
      // 타이머를 진행하지 않았다 — 거래 신호는 배치 창을 기다리지 않는다(T-elb-02).
      expect(counter.renders).toBe(before + 1);
      expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);
      check(hook.result.current);

      // 대기분은 이미 같은 dispatch 로 나갔다 — 창이 닫혀도 더 그릴 것이 없다.
      act(() => {
        vi.advanceTimersByTime(RELAY_MARKET_BATCH_MS);
      });
      expect(counter.renders).toBe(before + 1);
    },
  );

  it('ⓒ 대기 시세는 소켓이 닫혀도 버려지지 않는다 — 닫힌 소켓의 마지막 틱까지 유지하고 isStale', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      ws.push(quoteFrame({ p: 70_000 }));
      ws.push({ t: 'q', i: ISIN_A, x: 'KRX', snap: false, p: 70_300 });
    });
    act(() => {
      ws.serverClose(1006);
    });

    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_300);
    // snap q 가 isStale 을 내리므로 flush 가 stale 전이보다 먼저여야 이 값이 true 다.
    expect(hook.result.current.isStale).toBe(true);
  });

  it('ⓓ 언마운트는 배치 타이머를 남기지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      ws.push(quoteFrame({ p: 70_000 }));
    });
    act(() => {
      hook.unmount();
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it('ⓓ-2 enabled:false 전환은 대기 시세까지 버리고 초기값으로 돌아간다 (T-16-04)', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      ws.push(quoteFrame({ p: 70_000 }));
    });
    await act(async () => {
      hook.rerender({ enabled: false });
    });

    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.quotes.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ⓔ 알림 수신 시각(toLocaleTimeString)은 msg 프레임에서만 계산한다', async () => {
    const hook = render();
    const ws = await connected(hook);
    const spy = vi.spyOn(Date.prototype, 'toLocaleTimeString');

    act(() => {
      for (let k = 0; k < 20; k += 1) {
        ws.push({ t: 'q', i: ISIN_A, x: 'KRX', snap: false, p: 70_000 + k });
        ws.push(tapeFrame([tapeEntry(k + 1)]));
      }
    });
    flushMarket();
    expect(tapeOf(hook, ISIN_A, 'KRX')).toHaveLength(20);
    expect(spy).not.toHaveBeenCalled();

    act(() => {
      ws.push({ t: 'msg', lv: 'INFO', m: '알림', i: '', a: '', src: 'System', kind: '' });
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(hook.result.current.messages[0]?.receivedAt).not.toBe('');

    spy.mockRestore();
  });

  it('ⓕ 대기 버퍼가 RELAY_MARKET_BUFFER_MAX 에 닿으면 타이머 없이 바로 반영된다 (숨은 탭 안전판)', async () => {
    const hook = render();
    const ws = await connected(hook);

    act(() => {
      for (let k = 0; k < RELAY_MARKET_BUFFER_MAX; k += 1) {
        ws.push(quoteFrame({ p: 70_000 + k }));
      }
    });

    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000 + RELAY_MARKET_BUFFER_MAX - 1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('rate.cross 순서 — 최신 돌파가 맨 위 (사용자 결정 2026-09-22)', () => {
  // 축은 relay `sortRateCrossNewestFirst` 와 같다: exchangeTime ↓ · 동률이면 isin ↑.
  function crossItem(
    isin: string,
    exchangeTime: string,
    lastPrice = 10_000,
    exchange: RelayRateCrossItem['exchange'] = 'KRX',
  ): RelayRateCrossItem {
    return {
      isin,
      exchange,
      lastPrice,
      changeRate: 12.5,
      thresholdPct: 10,
      basePrice: 8_900,
      exchangeTime,
      serverTime: '09:00:00',
    };
  }
  const A = 'KR7005930003';
  const B = 'KR7000660001';
  const C = 'KR7035720002';

  function isinsOf(hook: ReturnType<typeof render>): string[] {
    return hook.result.current.rateCrossItems.map((i) => i.isin);
  }

  it('① 78 은 서버 원순서(오름차순)와 무관하게 최신 위로 놓이고, 새 76 종목은 맨 위에 온다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'rate.cross.snap',
        items: [crossItem(A, '090100000001'), crossItem(B, '090300000003')],
      });
    });
    expect(isinsOf(hook)).toEqual([B, A]);

    await act(async () => {
      ws.push({ t: 'rate.cross', item: crossItem(C, '090500000005') });
    });
    expect(isinsOf(hook)).toEqual([C, B, A]);
  });

  it('② 같은 isin · 같은 exchangeTime 의 76(구간 안 갱신)은 자리를 지키고 값만 바뀐다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'rate.cross.snap',
        items: [
          crossItem(A, '090100000001'),
          crossItem(B, '090300000003'),
          crossItem(C, '090500000005'),
        ],
      });
    });
    expect(isinsOf(hook)).toEqual([C, B, A]);

    // 가운데 원소 B 의 구간 안 갱신 — exchangeTime 은 구간을 연 시각이라 그대로다.
    await act(async () => {
      ws.push({ t: 'rate.cross', item: crossItem(B, '090300000003', 11_500) });
    });
    expect(isinsOf(hook)).toEqual([C, B, A]);
    expect(hook.result.current.rateCrossItems[1]?.lastPrice).toBe(11_500);
  });

  it('③ 같은 종목의 더 늦은 exchangeTime(이탈 후 재돌파 = 새 구간)은 맨 위로 오른다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'rate.cross.snap',
        items: [crossItem(A, '090100000001'), crossItem(B, '090300000003')],
      });
    });
    expect(isinsOf(hook)).toEqual([B, A]);

    await act(async () => {
      ws.push({ t: 'rate.cross', item: crossItem(A, '091000000010') });
    });
    expect(isinsOf(hook)).toEqual([A, B]);
    expect(hook.result.current.rateCrossItems).toHaveLength(2);
  });

  it('④ exchangeTime 동률이면 isin 오름차순', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'rate.cross.snap',
        items: [crossItem(C, '090500000005'), crossItem(A, '090100000001'), crossItem(B, '090500000005')],
      });
    });
    expect(isinsOf(hook)).toEqual([B, C, A]);
  });

  // gh-trade quick-260923-cfo 결정 A — 서버 상태는 ISIN 당 1개. 뒤에 온 76 이 거래소째 덮는다
  // (relay `rateCrossKey` 와 같은 축 · quick-260926-rcc).
  it('⑤ KRX 행 뒤 같은 종목의 NXT 76 은 원소를 늘리지 않고 거래소째 덮는다(맨 위 · NXT)', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'rate.cross.snap',
        items: [crossItem(A, '090100000001'), crossItem(B, '090300000003')],
      });
    });

    await act(async () => {
      ws.push({ t: 'rate.cross', item: crossItem(A, '091000000010', 10_500, 'NXT') });
    });
    const items = hook.result.current.rateCrossItems;
    expect(items).toHaveLength(2);
    expect(items[0]?.isin).toBe(A);
    expect(items[0]?.exchange).toBe('NXT');
  });

  it('⑥ NXT 행 뒤 같은 종목의 KRX 76 도 1원소 · KRX', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'rate.cross.snap', items: [crossItem(A, '080100000001', 10_000, 'NXT')] });
    });
    await act(async () => {
      ws.push({ t: 'rate.cross', item: crossItem(A, '100000000001', 10_200, 'KRX') });
    });
    const items = hook.result.current.rateCrossItems;
    expect(items).toHaveLength(1);
    expect(items[0]?.exchange).toBe('KRX');
  });
});

describe('vi.list 순서 — 최신 발동이 맨 앞 (quick-260923-dmb)', () => {
  // 축: deadline110Ms ↓ · 동률이면 주문번호 있는 행 먼저(주문번호 ↓) · 시각 모름(≤0)은 맨 뒤.
  // 게이트웨이 72 는 생성 순(오래된 것 먼저)으로 오고 relay 는 그대로 팬아웃한다 — 정렬은
  // 리듀서 `sortViOrdersNewestFirst` 한 곳이다.
  const T = Date.UTC(2026, 8, 23, 0, 30, 0);
  function viItem(over: Partial<RelayViOrderItem> = {}): RelayViOrderItem {
    return {
      isin: 'KR7096530001',
      exchange: 'KRX',
      market: 'Q',
      accountNo: ACCOUNT_NO,
      orderNo: '3407000071',
      orderQty: 256,
      orderPrice: 38_950,
      triggerPrice: 38_550,
      basePrice: 30_000,
      viEndTime: '094331000',
      deadline110Ms: T + 84_000,
      deadline119Ms: T + 93_000,
      confirmed: false,
      confirmLocked: false,
      state: 'Accepted',
      filledQty: 0,
      name: '씨젠',
      ...over,
    };
  }
  const A = viItem({ orderNo: '0000000001', isin: 'KR7005930003', deadline110Ms: T + 10_000 });
  const B = viItem({ orderNo: '0000000002', isin: 'KR7000660001', deadline110Ms: T + 50_000 });
  const C = viItem({ orderNo: '0000000003', isin: 'KR7035720002', deadline110Ms: T + 90_000 });

  function orderNosOf(hook: ReturnType<typeof render>): string[] {
    return hook.result.current.viOrders.map((i) => i.orderNo);
  }

  it('① 72 가 오래된 순으로 와도 최신 발동이 맨 앞이다 — frame.items 는 제자리에서 바뀌지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    const items = [A, B, C];

    await act(async () => {
      ws.push({ t: 'vi.list', snap: true, items });
    });
    expect(orderNosOf(hook)).toEqual(['0000000003', '0000000002', '0000000001']);
    // 입력 배열 불변(T-dmb-01) — 복사 후 정렬.
    expect(items.map((i) => i.orderNo)).toEqual(['0000000001', '0000000002', '0000000003']);
  });

  it('② 73 신규(더 늦은 발동)는 맨 앞으로, 73 갱신(같은 deadline)은 자리를 지킨다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'vi.list', snap: true, items: [A, B, C] });
    });
    const D = viItem({ orderNo: '0000000004', isin: 'KR7068270008', deadline110Ms: T + 100_000 });
    await act(async () => {
      ws.push({ t: 'vi.list', snap: false, items: [D] });
    });
    expect(orderNosOf(hook)).toEqual(['0000000004', '0000000003', '0000000002', '0000000001']);

    // 가장 오래된 A 의 갱신 — 도착은 가장 늦지만 시각이 자리를 정한다.
    await act(async () => {
      ws.push({ t: 'vi.list', snap: false, items: [{ ...A, confirmed: true }] });
    });
    expect(orderNosOf(hook)).toEqual(['0000000004', '0000000003', '0000000002', '0000000001']);
    expect(hook.result.current.viOrders[3]?.confirmed).toBe(true);
  });

  it('③ 접수 전 → 접수(주문번호 부여) 전이는 행 1개이고 끝으로 밀리지 않고 시각 순 자리에 있다', async () => {
    const hook = render();
    const ws = await connected(hook);
    const P = viItem({
      orderNo: '',
      state: 'Pending',
      isin: 'KR7086520004',
      triggerPrice: 71_000,
      deadline110Ms: T + 70_000,
    });

    await act(async () => {
      ws.push({ t: 'vi.list', snap: true, items: [A, B, P, C] });
    });
    expect(orderNosOf(hook)).toEqual(['0000000003', '', '0000000002', '0000000001']);

    await act(async () => {
      ws.push({
        t: 'vi.list',
        snap: false,
        items: [{ ...P, orderNo: '0000000009', state: 'Accepted' }],
      });
    });
    expect(orderNosOf(hook)).toEqual(['0000000003', '0000000009', '0000000002', '0000000001']);
    expect(hook.result.current.viOrders).toHaveLength(4);
  });

  it('④ 동률: 주문번호 있는 행 먼저(주문번호 ↓) · 접수 전은 그 뒤 · 시각 모름(≤0)은 맨 뒤', async () => {
    const hook = render();
    const ws = await connected(hook);
    const same = T + 60_000;
    const lo = viItem({ orderNo: '0000000011', isin: 'KR7005930003', deadline110Ms: same });
    const hi = viItem({ orderNo: '0000000012', isin: 'KR7000660001', deadline110Ms: same });
    const pend = viItem({ orderNo: '', state: 'Pending', isin: 'KR7035720002', deadline110Ms: same });
    const unknown = viItem({ orderNo: '0000000099', isin: 'KR7068270008', deadline110Ms: 0 });
    const old = viItem({ orderNo: '0000000001', isin: 'KR7086520004', deadline110Ms: T + 1_000 });

    await act(async () => {
      ws.push({ t: 'vi.list', snap: true, items: [unknown, pend, lo, old, hi] });
    });
    expect(orderNosOf(hook)).toEqual(['0000000012', '0000000011', '', '0000000001', '0000000099']);
  });
});

describe('limitChaserEchoByKey — 키별 마지막 60 에코 (quick-261101-okd · SOR 에코 2건)', () => {
  const ISIN = 'KR7086520004';
  const keyAt = (x: string) => `${ISIN}:12345678-01:${x}`;
  const lcItem = (exchange: 'KRX' | 'NXT', over: Record<string, unknown> = {}) => ({
    isin: ISIN,
    accountNo: '12345678-01',
    exchange,
    key: keyAt(exchange),
    crud: 'C',
    buyEnabled: true,
    sellEnabled: false,
    sweepEnabled: false,
    sorBuy: true,
    sorSell: true,
    ...over,
  });

  it('한 배치의 KRX → NXT 에코 → 단일 슬롯은 NXT · 맵은 두 키 모두 · lc.snap 은 맵에 담지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    expect(hook.result.current.limitChaserEchoByKey.size).toBe(0);

    await act(async () => {
      ws.push({ t: 'lc', item: lcItem('KRX') });
      ws.push({ t: 'lc', item: lcItem('NXT') });
    });
    const map = hook.result.current.limitChaserEchoByKey;
    expect(hook.result.current.lastLimitChaserEcho?.key).toBe(keyAt('NXT'));
    expect([...map.keys()].sort()).toEqual([keyAt('KRX'), keyAt('NXT')]);
    expect(map.get(keyAt('KRX'))?.exchange).toBe('KRX');
    // crud 무관 — 철거 에코도 그 키의 마지막 답이다.
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem('KRX', { crud: 'D' }) });
    });
    expect(hook.result.current.limitChaserEchoByKey.get(keyAt('KRX'))?.crud).toBe('D');
    // 64 스냅샷은 재접속 복원이지 답이 아니다(lastLimitChaserEcho 와 같은 규율).
    const before = hook.result.current.limitChaserEchoByKey;
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem('KRX', { buyEnabled: false })] });
    });
    expect(hook.result.current.limitChaserEchoByKey).toBe(before);
  });
});

describe('limitChaserSnapSeq — 64 스냅샷 적용 횟수 (WR-07 · 18-22)', () => {
  const ISIN = 'KR7086520004';
  function lcItem(over: Record<string, unknown> = {}) {
    return {
      isin: ISIN,
      accountNo: '12345678-01',
      exchange: 'KRX',
      key: `${ISIN}:12345678-01:KRX`,
      crud: 'C',
      buyEnabled: true,
      sellEnabled: false,
      sweepEnabled: false,
      ...over,
    };
  }

  it('① lc.snap 을 적용할 때마다 +1 — 빈 배열(「전략 없음」)도 1회로 센다 · 인증 ACK 만으로는 0', async () => {
    const hook = render();
    await connected(hook);
    const ws = FakeWebSocket.last();
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.limitChaserSnapSeq).toBe(0);

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(2);
    expect(hook.result.current.limitChasers).toHaveLength(1);
  });

  it('② lc(60 에코) 는 값을 바꾸지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem() });
    });
    expect(hook.result.current.limitChasers).toHaveLength(1);
    expect(hook.result.current.limitChaserSnapSeq).toBe(0);

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);
  });

  it('③ 리셋(로그아웃) 후 0 으로 돌아간다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);

    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(0);
    expect(hook.result.current.limitChasers).toHaveLength(0);
  });

  it('④ ready → ready 반복 프레임은 기준점을 건드리지 않는다 (GC-IN-02 ③ · 18-26)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);

    await act(async () => {
      ws.push({ t: 'state', s: 'ready' });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);
  });

  it('⑤ 세션이 reconnecting → ready 로 **전환**되면 0 으로 돌아간다 — 옛 목록은 남는다 (GC-IN-02 ③ · 18-26)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);

    await act(async () => {
      ws.push({ t: 'state', s: 'reconnecting', attempt: 1 });
    });
    // 전환 전(ready 아님)에는 그대로다 — 기준점은 ready 에 들어설 때 선다.
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);
    await act(async () => {
      ws.push({ t: 'state', s: 'ready' });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(0);
    expect(hook.result.current.limitChasers).toHaveLength(1);

    await act(async () => {
      ws.push({ t: 'lc.snap', items: [] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);
  });

  it('⑥ 소켓 재연결 뒤 새 연결의 인증 ACK(ready) 도 전환이다 — 0 으로 돌아간다 (GC-IN-02 ③ · 18-26)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    expect(hook.result.current.limitChaserSnapSeq).toBe(1);

    await act(async () => {
      ws.serverClose(1006);
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    const ws2 = await connected(hook);
    expect(ws2).not.toBe(ws);
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.limitChaserSnapSeq).toBe(0);
    expect(hook.result.current.limitChasers).toHaveLength(1);
  });
});

describe('nxt.snap — NXT 거래가능 집합 (quick-260923-pq2)', () => {
  const A = 'KR7005930003';
  const B = 'KR7000660001';
  const C = 'KR7035720002';

  it('초기 null(모름) → 프레임마다 Set 통째 교체 → 재접속은 유지 → enabled false(reset) 뒤 null', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.nxtTradable).toBeNull();
    const ws = await connected(hook);
    expect(hook.result.current.nxtTradable).toBeNull();

    await act(async () => {
      ws.push({ t: 'nxt.snap', isins: [A, B] });
    });
    const first = hook.result.current.nxtTradable;
    expect(first).toBeInstanceOf(Set);
    expect(first?.has(A)).toBe(true);
    expect(first?.has(B)).toBe(true);

    // 두 번째 프레임은 병합이 아니라 전량 교체다.
    await act(async () => {
      ws.push({ t: 'nxt.snap', isins: [C] });
    });
    const second = hook.result.current.nxtTradable;
    expect(second?.has(C)).toBe(true);
    expect(second?.has(A)).toBe(false);
    expect(second?.size).toBe(1);

    // 재접속 — 다른 스냅샷처럼 지우지 않는다(relay 가 재인증마다 다시 내린다).
    await act(async () => {
      ws.serverClose(1006);
    });
    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.nxtTradable?.has(C)).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();
    const ws2 = FakeWebSocket.last();
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });
    expect(hook.result.current.nxtTradable?.has(C)).toBe(true);

    // 로그아웃·비활성화 = reset → 모름으로 되돌린다.
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.nxtTradable).toBeNull();
  });
});

describe('P32 viSlots 리듀서 (D-17 · vi.slot)', () => {
  const A = '1234567801';
  const B = '1234567802';
  const cfgOf = (accountNo: string, over: { run?: boolean; orderAmountKrw?: number; exchange?: 'KRX' | 'NXT' } = {}) => ({
    accountNo,
    exchange: over.exchange ?? ('KRX' as const),
    orderAmountKrw: over.orderAmountKrw ?? 3_000_000,
    checkRate: 25,
    priceType: 'U' as const,
    minMcapEok: 200,
    run: over.run ?? false,
  });

  it('같은 거래소 A · B 두 칸 — 한쪽이 다른 쪽을 덮지 않는다 · 초기는 전부 모름', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    expect(hook.result.current.viSlots.size).toBe(0);
    expect(viSlotOf(hook.result.current.viSlots, A, 'KRX')).toBeUndefined();

    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A, { run: true, orderAmountKrw: 3_000_000 }) });
      ws.push({ t: 'vi.slot', a: B, x: 'KRX', cfg: cfgOf(B, { run: true, orderAmountKrw: 7_000_000 }) });
    });
    const slots = hook.result.current.viSlots;
    expect(viSlotOf(slots, A, 'KRX')).toMatchObject({ accountNo: A, orderAmountKrw: 3_000_000, run: true });
    expect(viSlotOf(slots, B, 'KRX')).toMatchObject({ accountNo: B, orderAmountKrw: 7_000_000, run: true });
    expect(viSlotOf(slots, A, 'NXT')).toBeUndefined();
  });

  it('같은 키는 교체 · cfg null 은 키를 남긴다(미등록 ≠ 모름)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A, { run: true }) });
    });
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A, { run: false, orderAmountKrw: 5_000_000 }) });
    });
    expect(viSlotOf(hook.result.current.viSlots, A, 'KRX')).toMatchObject({ run: false, orderAmountKrw: 5_000_000 });
    expect(hook.result.current.viSlots.size).toBe(1);

    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: null });
    });
    expect(hook.result.current.viSlots.has(`${A}|KRX`)).toBe(true);
    expect(viSlotOf(hook.result.current.viSlots, A, 'KRX')).toBeNull();
  });

  it('VI 거래소 밖 프레임은 무시한다(어느 칸에도 귀속하지 않는다)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const before = hook.result.current.viSlots;
    await act(async () => {
      // 계약 밖 거래소 — 런타임 방어를 시험한다.
      ws.push({ t: 'vi.slot', a: A, x: 'SOR', cfg: null });
    });
    expect(hook.result.current.viSlots).toBe(before);
    expect(hook.result.current.viSlots.size).toBe(0);
  });

  it('구 vi 프레임(거래소 단일 칸)은 상태를 바꾸지 않는다 · 상태에 거래소 단일 칸이 없다 — 웹은 vi.slot 만 읽는다(32-13)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const before = hook.result.current.viSlots;
    await act(async () => {
      ws.push({ t: 'vi', x: 'KRX', cfg: cfgOf(A, { run: true }) });
    });
    expect(hook.result.current.viSlots).toBe(before);
    expect(viSlotOf(hook.result.current.viSlots, A, 'KRX')).toBeUndefined();
    expect('viTriggers' in hook.result.current).toBe(false);

    // 슬롯이 와도 거래소 단일 칸을 만들지 않는다(32-11 의 임시 다리 없음).
    await act(async () => {
      ws.push({ t: 'vi.slot', a: B, x: 'KRX', cfg: cfgOf(B, { run: true }) });
    });
    expect(viSlotOf(hook.result.current.viSlots, B, 'KRX')).toMatchObject({ accountNo: B, run: true });
    expect('viTriggers' in hook.result.current).toBe(false);
  });

  it('vi.slot.clear 는 그 키를 지운다(모름 — null 아님) · 다른 계좌 슬롯은 그대로 · 그 계좌 VI 가동 false (IN-04)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A, { run: true }) });
      ws.push({ t: 'vi.slot', a: B, x: 'KRX', cfg: cfgOf(B, { run: true }) });
    });
    expect(viAccountRunning(hook.result.current.viSlots, A)).toBe(true);

    await act(async () => {
      ws.push({ t: 'vi.slot.clear', a: A, x: 'KRX' });
    });
    const slots = hook.result.current.viSlots;
    expect(slots.has(`${A}|KRX`)).toBe(false);
    expect(viSlotOf(slots, A, 'KRX')).toBeUndefined();
    expect(viSlotOf(slots, B, 'KRX')).toMatchObject({ accountNo: B, run: true });
    expect(viAccountRunning(slots, A)).toBe(false);
    // 계좌 미지정(전체) — B 가동이 남는다.
    expect(viAccountRunning(slots, undefined)).toBe(true);
  });

  it('vi.slot.clear — 모르는 키 · VI 거래소 밖 x 는 상태 참조 그대로(재렌더 없음)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A, { run: true }) });
    });
    const before = hook.result.current.viSlots;
    await act(async () => {
      ws.push({ t: 'vi.slot.clear', a: B, x: 'KRX' });
      ws.push({ t: 'vi.slot.clear', a: A, x: 'NXT' });
      // 계약 밖 거래소 — 런타임 방어를 시험한다.
      ws.push({ t: 'vi.slot.clear', a: A, x: 'SOR' });
    });
    expect(hook.result.current.viSlots).toBe(before);
    expect(viSlotOf(hook.result.current.viSlots, A, 'KRX')).toMatchObject({ run: true });
  });

  it('vi.slot.clear — 미등록(null) 슬롯도 키가 사라진다(모름으로 되돌림)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'NXT', cfg: null });
    });
    expect(viSlotOf(hook.result.current.viSlots, A, 'NXT')).toBeNull();
    await act(async () => {
      ws.push({ t: 'vi.slot.clear', a: A, x: 'NXT' });
    });
    expect(hook.result.current.viSlots.has(`${A}|NXT`)).toBe(false);
    expect(viSlotOf(hook.result.current.viSlots, A, 'NXT')).toBeUndefined();
  });

  it('reset(로그아웃 · 비활성화)이 슬롯을 비운다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'vi.slot', a: A, x: 'KRX', cfg: cfgOf(A) });
    });
    expect(hook.result.current.viSlots.size).toBe(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.viSlots.size).toBe(0);
  });
});

describe('journal.rows / journal.state (Phase 19 D-03·D-04)', () => {
  function jrow(over: Partial<JournalOrderRow> = {}): JournalOrderRow {
    return {
      id: 'j-1',
      tradeDate: '2026-09-25',
      accountNo: '12345678-01',
      isin: ISIN_A,
      stockCode: '005930',
      exchange: 'KRX',
      board: null,
      side: 'B',
      orderType: 'N',
      orgOrderNo: null,
      qty: 10,
      price: 70_000,
      orderNo: '0000135742',
      filledQty: 0,
      modifiedQty: 0,
      status: 'accepted',
      resultCode: 0,
      noticeType: 'A',
      message: null,
      origin: 'limit_chaser',
      requester: null,
      requestKind: null,
      lastSeq: 1,
      createdAt: '2026-09-25T00:10:00.000Z',
      updatedAt: '2026-09-25T00:10:00.000Z',
      ...over,
    };
  }

  it('같은 id 는 lastSeq 가 큰 쪽이 남는다 — 7 뒤에 온 6 은 버린다 (T-19-27) · 새 id 는 추가', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.journalRows).toEqual([]);
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a', lastSeq: 7, status: 'filled' })] });
    });
    await act(async () => {
      ws.push({
        t: 'journal.rows',
        rows: [
          jrow({ id: 'a', lastSeq: 6, status: 'accepted' }),
          jrow({ id: 'b', lastSeq: 8, createdAt: '2026-09-25T00:11:00.000Z' }),
        ],
      });
    });

    const rows = hook.result.current.journalRows;
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']); // createdAt 내림차순
    expect(rows.find((r) => r.id === 'a')?.lastSeq).toBe(7);
    expect(rows.find((r) => r.id === 'a')?.status).toBe('filled');
  });

  it('더 큰 lastSeq 는 같은 id 를 교체한다 — 줄 수는 그대로', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a', lastSeq: 3 })] });
    });
    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a', lastSeq: 5, status: 'filled' })] });
    });
    expect(hook.result.current.journalRows).toHaveLength(1);
    expect(hook.result.current.journalRows[0]?.status).toBe('filled');
  });

  it('아무것도 바꾸지 않는 프레임은 같은 배열 참조를 유지한다 (소비자 memo 보호)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a', lastSeq: 5 })] });
    });
    const before = hook.result.current.journalRows;

    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a', lastSeq: 5 }), jrow({ id: 'a', lastSeq: 4 })] });
    });
    expect(hook.result.current.journalRows).toBe(before);

    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [] });
    });
    expect(hook.result.current.journalRows).toBe(before);
  });

  it(`상한 ${MAX_JOURNAL_ROWS} 을 넘으면 createdAt 이 가장 오래된 쪽부터 버린다 (T-19-26)`, async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const base = Date.parse('2026-09-25T00:00:00.000Z');
    const many = Array.from({ length: MAX_JOURNAL_ROWS + 5 }, (_, i) =>
      jrow({ id: `r${i}`, lastSeq: i + 1, createdAt: new Date(base + i * 1_000).toISOString() }),
    );
    await act(async () => {
      ws.push({ t: 'journal.rows', rows: many });
    });
    const rows = hook.result.current.journalRows;
    expect(rows).toHaveLength(MAX_JOURNAL_ROWS);
    expect(rows[0]?.id).toBe(`r${MAX_JOURNAL_ROWS + 4}`);
    expect(rows.some((r) => r.id === 'r0')).toBe(false);
  });

  it('journal.state 는 최신 프레임을 보관한다 — 초기 null', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.journalState).toBeNull();
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'journal.state', s: 'delayed', since: '2026-09-25T00:00:00.000Z' });
    });
    expect(hook.result.current.journalState).toEqual({
      t: 'journal.state',
      s: 'delayed',
      since: '2026-09-25T00:00:00.000Z',
    });

    await act(async () => {
      ws.push({ t: 'journal.state', s: 'live' });
    });
    expect(hook.result.current.journalState?.s).toBe('live');
  });

  it('로그아웃(enabled false → reset) 뒤 journalRows · journalState 가 비워진다 (T-19-16)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.rows', rows: [jrow({ id: 'a' })] });
      ws.push({ t: 'journal.state', s: 'live' });
    });
    expect(hook.result.current.journalRows).toHaveLength(1);
    expect(hook.result.current.journalState).not.toBeNull();

    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.journalRows).toEqual([]);
    expect(hook.result.current.journalState).toBeNull();
  });

  it('{t:"order"} 는 journalRows 를 건드리지 않는다 — 토스트·전략 로그 전용 (D-03)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const before = hook.result.current.journalRows;
    await act(async () => {
      ws.push({ t: 'order', no: '0000199999', nt: 'A', rc: 0, msg: '', org: '', p: 1, q: 1, x: 'KRX' });
    });
    expect(hook.result.current.orders).toHaveLength(1);
    expect(hook.result.current.journalRows).toBe(before);
  });
});

// ============================================================
// Phase 26 Plan 12 — quote.state / sub.limit (D-01 · D-04)
// ============================================================

describe('quote.state / sub.limit (Phase 26 D-01 · D-04)', () => {
  const DOWN = { t: 'quote.state', s: 'down', since: '2026-09-30T01:02:03.000Z' } as const;

  it('초기 quoteState · subLimit 은 null — relay 가 모르면 배지를 그리지 않는다', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.quoteState).toBeNull();
    expect(hook.result.current.subLimit).toBeNull();
    await connected(hook);
    expect(hook.result.current.quoteState).toBeNull();
    expect(hook.result.current.subLimit).toBeNull();
  });

  it('quote.state 는 최신 1건을 보관한다 — down 뒤 live 가 오면 교체', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);

    await act(async () => {
      ws.push(DOWN);
    });
    expect(hook.result.current.quoteState).toEqual(DOWN);

    await act(async () => {
      ws.push({ t: 'quote.state', s: 'live' });
    });
    expect(hook.result.current.quoteState).toEqual({ t: 'quote.state', s: 'live' });
  });

  it('sub.limit 는 최신 1건을 보관한다 — 두 번째가 오면 교체', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    // relay 는 이 소켓이 보낸 sub 에만 거부를 돌려준다 — 구독 중인 키여야 표식이 선다(WR-04).
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
      hook.result.current.subscribe(ISIN_B, 'NXT');
    });

    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });
    });
    expect(hook.result.current.subLimit).toEqual({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });

    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_B, x: 'NXT', scope: 'global' });
    });
    expect(hook.result.current.subLimit).toEqual({ t: 'sub.limit', i: ISIN_B, x: 'NXT', scope: 'global' });
  });

  it('quote.state down 전후로 isStale 과 호가 캐시가 그대로다 — 흐림은 배지만 (D-04)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
    });
    flushMarket();
    const staleBefore = hook.result.current.isStale;
    const quotesBefore = hook.result.current.quotes;

    await act(async () => {
      ws.push(DOWN);
    });
    expect(hook.result.current.quoteState?.s).toBe('down');
    expect(hook.result.current.isStale).toBe(staleBefore);
    expect(hook.result.current.quotes).toBe(quotesBefore);
    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);

    await act(async () => {
      ws.push({ t: 'quote.state', s: 'live' });
    });
    expect(hook.result.current.isStale).toBe(staleBefore);
    expect(hook.result.current.quotes).toBe(quotesBefore);
  });

  it('로그아웃(enabled false → reset) 뒤 quoteState · subLimit 가 null 로 돌아간다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    await act(async () => {
      ws.push(DOWN);
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });
    });
    expect(hook.result.current.quoteState).not.toBeNull();
    expect(hook.result.current.subLimit).not.toBeNull();

    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.quoteState).toBeNull();
    expect(hook.result.current.subLimit).toBeNull();
  });

  // --- 26-REVIEW WR-04 — 거부 뒤 재시도 · 표식 해제 -----------------------------------

  const subsOf = (ws: FakeWebSocket, isin: string) =>
    ws.parsedSent().filter((m) => m.t === 'sub' && m.isin === isin);

  it('WR-04 거부된 키는 30초 보류 뒤 다시 sub 한다 — 보류 중 다른 흘림에는 섞이지 않고, 그 키의 q 가 오면 표식이 풀린다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    expect(subsOf(ws, ISIN_A)).toHaveLength(1);

    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });
    });
    expect(hook.result.current.subLimit).toMatchObject({ i: ISIN_A, x: 'KRX' });

    // 다른 카드가 열려 흘림이 돈다 — 거부 키는 보류 중이라 다시 나가지 않는다.
    act(() => {
      vi.advanceTimersByTime(1_000);
      hook.result.current.subscribe(ISIN_B, 'KRX');
    });
    expect(subsOf(ws, ISIN_B)).toHaveLength(1);
    expect(subsOf(ws, ISIN_A)).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(subsOf(ws, ISIN_A)).toHaveLength(2);

    // 재시도가 수락됐다 — 그 키의 시세가 오면 표식이 풀린다.
    await act(async () => {
      ws.push(quoteFrame({ i: ISIN_A, x: 'KRX' }));
    });
    flushMarket();
    expect(hook.result.current.subLimit).toBeNull();
  });

  it('WR-04 거부된 카드를 닫으면 표식이 풀리고 unsub · 재시도가 없다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });
    });
    expect(hook.result.current.subLimit).not.toBeNull();

    act(() => {
      hook.result.current.unsubscribe(ISIN_A, 'KRX');
    });
    expect(hook.result.current.subLimit).toBeNull();
    expect(ws.parsedSent().filter((m) => m.t === 'unsub')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(subsOf(ws, ISIN_A)).toHaveLength(1);
  });

  it('WR-04 구독하지 않은 키의 거부(닫은 뒤 늦게 온 응답)는 표식을 세우지 않는다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'global' });
    });
    expect(hook.result.current.subLimit).toBeNull();
  });

  it('WR-04 소켓이 끊기면 표식이 풀리고, 새 소켓 인증 뒤 거부 키도 한 번 다시 sub 한다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    act(() => {
      hook.result.current.subscribe(ISIN_A, 'KRX');
    });
    await act(async () => {
      ws.push({ t: 'sub.limit', i: ISIN_A, x: 'KRX', scope: 'user' });
    });
    expect(hook.result.current.subLimit).not.toBeNull();

    await act(async () => {
      ws.serverClose(1006);
    });
    expect(hook.result.current.subLimit).toBeNull();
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
    expect(subsOf(ws2, ISIN_A)).toHaveLength(1);
  });

  // --- 26-REVIEW WR-05 — 브라우저 소켓이 끊기면 시세 상태는 「모름」 -------------------------

  it('WR-05 소켓이 끊기면 quoteState 가 null(모름) — 재연결 중 시세 필이 옛 live 로 남지 않는다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'quote.state', s: 'live' });
    });
    expect(hook.result.current.quoteState).toEqual({ t: 'quote.state', s: 'live' });

    await act(async () => {
      ws.serverClose(1006);
    });
    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.quoteState).toBeNull();
  });

  it('WR-05 새 relay 가 quote.state 스냅샷을 보내지 않으면(재기동 직후 · 비활성) 이전 relay 의 live 를 이어 그리지 않는다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'quote.state', s: 'live' });
    });
    await act(async () => {
      ws.serverClose(1006);
    });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();
    const ws2 = FakeWebSocket.last();
    await act(async () => {
      ws2.accept();
    });
    await act(async () => {
      ws2.push({ t: 'state', s: 'ready', accounts: [] });
    });
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.quoteState).toBeNull();

    await act(async () => {
      ws2.push(DOWN);
    });
    expect(hook.result.current.quoteState).toEqual(DOWN);
  });

  it('WR-05 재시도 없는 종료(4401 → unauthorized)에서도 quoteState 는 null', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'quote.state', s: 'live' });
    });
    await act(async () => {
      ws.serverClose(4401);
    });
    expect(hook.result.current.status).toBe('unauthorized');
    expect(hook.result.current.quoteState).toBeNull();
  });

  it('모르는 t 는 여전히 무시한다 — 반환 상태 참조가 그대로다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(DOWN);
    });
    const before = hook.result.current;

    await act(async () => {
      ws.push({ t: 'quote.state.v2', s: 'weird' });
    });
    expect(hook.result.current).toBe(before);
    expect(hook.result.current.quoteState).toEqual(DOWN);
  });
});

// ============================================================
// 복귀(resume) — 모바일 백그라운드·탭 복귀·네트워크 복구 (debug mobile-bg-resume-gaps 2·3·3b)
// ============================================================

describe('useRelayConnection — 복귀 시 죽은 소켓·소진된 예산 복구 (debug mobile-bg-resume-gaps)', () => {
  function setVisibility(v: 'visible' | 'hidden'): void {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  }

  /** 페이지를 숨긴 채 `ms` 만큼 보낸 뒤 다시 보이게 한다 — 모바일에서 앱을 내렸다 돌아오는 모양. */
  async function hideFor(ms: number): Promise<void> {
    setVisibility('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }

  /** 재접속 예산(10회)을 전부 태워 `manual_required` 로 만든다 — ⑩ 과 같은 절차. */
  async function exhaust(): Promise<void> {
    await settle();
    for (let i = 0; i < RELAY_MAX_RECONNECT_ATTEMPTS + 1; i += 1) {
      const ws = FakeWebSocket.last();
      await act(async () => {
        ws.serverClose(1006);
      });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      await settle();
    }
  }

  beforeEach(() => {
    setVisibility('visible');
  });

  afterEach(() => {
    delete (document as unknown as { visibilityState?: string }).visibilityState;
  });

  it('R1 오래 숨겼다 돌아왔는데 소켓이 한 프레임도 안 주면(좀비 OPEN) 스스로 새 소켓을 연다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push(quoteFrame({ p: 70_000 }));
    });
    flushMarket();

    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS);
    // 탐침 창 동안은 기다린다 — 살아 있는 소켓을 섣불리 끊지 않는다.
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS - 1);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(ws.closedWith).not.toBeNull();
    // 옛 값은 지우지 않고 「마지막 값」 표식만 세운다 (규율 5).
    expect(hook.result.current.isStale).toBe(true);
    expect(quoteOf(hook, ISIN_A, 'KRX')?.p).toBe(70_000);
    // 새 소켓은 백오프 없이 첫 시도로 연다 — 예산을 깎지 않는다.
    expect(hook.result.current.status).toBe('connecting');
    expect(hook.result.current.attempt).toBe(0);
  });

  it('R2 복귀 뒤 탐침 창 안에 새 프레임이 흐르면 살아 있는 소켓이다 — 끊지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS * 2);
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_SETTLE_MS);
    });
    await act(async () => {
      ws.push(quoteFrame({ p: 71_000 }));
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws.closedWith).toBeNull();
    expect(hook.result.current.isStale).toBe(false);
  });

  it('R2-a 복귀 **직후** 쏟아진 프레임(얼기 전 버퍼)만으로는 살아 있다고 보지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS);
    // 얼어 있는 동안 브라우저에 쌓였던 프레임이 복귀 순간 한꺼번에 배달되는 모양.
    await act(async () => {
      ws.push(quoteFrame({ p: 69_000 }));
      ws.push(quoteFrame({ p: 69_100 }));
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(hook.result.current.isStale).toBe(true);
  });

  it('R3 짧게 숨긴 복귀(하트비트 1주기 미만)는 탐침하지 않는다 — relay 가 이 소켓을 정리했을 수 없다', async () => {
    const hook = render();
    await connected(hook);

    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS - 1);
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS * 2);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(hook.result.current.status).toBe('ready');
  });

  it('R4 재접속 예산을 다 쓴 manual_required 도 화면으로 돌아오면 예산을 새로 받아 다시 붙는다', async () => {
    const hook = render();
    await exhaust();
    expect(hook.result.current.status).toBe('manual_required');
    expect(FakeWebSocket.instances).toHaveLength(11);

    await hideFor(1_000);
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(12);
    expect(hook.result.current.status).toBe('connecting');
    expect(hook.result.current.attempt).toBe(0);
  });

  it('R5 manual_required 에서 네트워크가 돌아오면(online) 바로 다시 붙는다', async () => {
    const hook = render();
    await exhaust();
    expect(hook.result.current.status).toBe('manual_required');

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(12);
    expect(hook.result.current.status).toBe('connecting');
  });

  it('R6 백오프 대기 중에 돌아오면 남은 대기를 버리고 즉시 다시 붙는다', async () => {
    const hook = render();
    await settle();
    // 5회 연속 실패 → 다음 시도까지 16초 대기 중.
    for (let i = 0; i < 5; i += 1) {
      const ws = FakeWebSocket.last();
      await act(async () => {
        ws.serverClose(1006);
      });
      if (i < 4) {
        await act(async () => {
          vi.advanceTimersByTime(30_000);
        });
        await settle();
      }
    }
    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.attempt).toBe(5);
    expect(FakeWebSocket.instances).toHaveLength(5);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(6);
    expect(hook.result.current.attempt).toBe(0);
  });

  it('R7 네트워크 복구(online)는 숨김 시간과 무관하게 OPEN 소켓을 탐침한다 — 망이 바뀌면 옛 TCP 는 죽는다', async () => {
    const hook = render();
    await connected(hook);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('R8 bfcache 복원(pageshow persisted)도 복귀로 본다', async () => {
    const hook = render();
    await connected(hook);

    await act(async () => {
      const ev = new Event('pageshow') as Event & { persisted?: boolean };
      Object.defineProperty(ev, 'persisted', { value: true });
      window.dispatchEvent(ev);
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('R9 토큰 갱신이 네트워크로 실패한 getSession(error 동반)은 「권한 없음」이 아니라 재시도다', async () => {
    getSessionMock.mockResolvedValueOnce({
      data: { session: null },
      error: new Error('Failed to fetch'),
    } as never);
    const hook = render();
    await settle();

    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.attempt).toBe(1);
    expect(FakeWebSocket.instances).toHaveLength(0);

    // 망이 붙으면 다음 시도가 정상 세션으로 연결한다.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('R10 언마운트 뒤에는 복귀 이벤트가 아무 소켓도 열지 않는다 (리스너 정리)', async () => {
    const winAdd = vi.spyOn(window, 'addEventListener');
    const winRemove = vi.spyOn(window, 'removeEventListener');
    const docAdd = vi.spyOn(document, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');
    const hook = render();
    await connected(hook);
    act(() => {
      hook.unmount();
    });

    // 건 리스너는 전부 뗀다 — `disposed` 가드가 동작을 막아도 재연결(nonce)마다 클로저가 쌓이면 누수다.
    const handlersOf = (spy: typeof winAdd | typeof docAdd, type: string) =>
      spy.mock.calls.filter((c) => c[0] === type).map((c) => c[1]);
    for (const type of ['online', 'pageshow']) {
      expect(handlersOf(winAdd, type).length).toBeGreaterThan(0);
      expect(handlersOf(winRemove, type)).toEqual(handlersOf(winAdd, type));
    }
    expect(handlersOf(docRemove, 'visibilitychange')).toEqual(
      handlersOf(docAdd, 'visibilitychange'),
    );
    for (const spy of [winAdd, winRemove, docAdd, docRemove]) spy.mockRestore();

    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS * 2);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS * 2);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  /** 복귀 이벤트 3종을 전부 흘려 보낸다 — 오래 숨김 · bfcache 복원 · 망 복구. */
  async function resumeAll(): Promise<void> {
    await hideFor(RELAY_RESUME_MIN_HIDDEN_MS * 2);
    await act(async () => {
      const ev = new Event('pageshow') as Event & { persisted?: boolean };
      Object.defineProperty(ev, 'persisted', { value: true });
      window.dispatchEvent(ev);
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS * 2);
    });
    await settle();
  }

  /*
    ★ 로컬 「권한 없음」(4401 · 세션 없음)은 재시도해도 결과가 같다(T-15-10). 복귀가 이를
      풀면 안 된다 — 지키는 것은 `exhausted`/`retryTimer` 가 이 경로에서 서지 않는다는 것과
      `startProbe` 의 `authAckedRef` 가드다. 상태(`unauthorized`)로 막지 않는 이유: relay 가
      연결을 유지한 채 보내는 `{t:"state",s:"unauthorized"}`(자격증명 미등록, D-12)와 이름이
      같아 둘을 한데 묶게 된다.
  */
  it('R11 close 4401 로 확정된 unauthorized 는 복귀 이벤트로 다시 붙지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.serverClose(4401);
    });
    expect(hook.result.current.status).toBe('unauthorized');

    await resumeAll();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(hook.result.current.status).toBe('unauthorized');
  });

  it('R11-a 로그인 세션이 없는 unauthorized 도 복귀 이벤트로 연결을 시도하지 않는다', async () => {
    getSessionMock.mockResolvedValueOnce({ data: { session: null } } as never);
    const hook = render();
    await settle();
    expect(hook.result.current.status).toBe('unauthorized');

    await resumeAll();

    // 복귀가 연결을 다시 돌렸다면 다음 getSession 은 정상 세션이라 소켓이 생긴다.
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(hook.result.current.status).toBe('unauthorized');
  });
  /*
    D-16 (Phase 21) — 당겨서 새로고침의 트레이딩·마이 재조회 = `probeNow()`.
    relay 인바운드에 「스냅샷 재요청」 프레임이 없어 relay 는 무변경이다(21-RESEARCH Pitfall 11).
    죽었으면 재연결(인증 직후 스냅샷 재수신), 살아 있으면 서버 푸시가 곧 최신이라 추가 요청이 없다.
    깨지면 사용자가 겪는 일: 앱에서 당겨도 끊긴 시세·계좌가 그대로 멈춰 있거나(P1·P2), 당길 때마다
    멀쩡한 소켓이 끊겨 주문 결과를 잃는다(P2-a·P3).
  */
  it('P1 probeNow — 예산 소진(manual_required)이면 백오프 없이 새 소켓을 즉시 연다', async () => {
    const hook = render();
    await exhaust();
    expect(hook.result.current.status).toBe('manual_required');
    expect(FakeWebSocket.instances).toHaveLength(11);

    await act(async () => {
      hook.result.current.probeNow();
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(12);
    expect(hook.result.current.status).toBe('connecting');
    expect(hook.result.current.attempt).toBe(0);
  });

  it('P1-a probeNow — 백오프 대기 중이면 남은 대기를 버리고 즉시 다시 붙는다', async () => {
    const hook = render();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      const ws = FakeWebSocket.last();
      await act(async () => {
        ws.serverClose(1006);
      });
      if (i < 2) {
        await act(async () => {
          vi.advanceTimersByTime(30_000);
        });
        await settle();
      }
    }
    expect(hook.result.current.status).toBe('reconnecting');
    expect(FakeWebSocket.instances).toHaveLength(3);

    await act(async () => {
      hook.result.current.probeNow();
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(4);
    expect(hook.result.current.attempt).toBe(0);
  });

  it('P2 probeNow — 인증된 OPEN 소켓이 탐침 창 동안 한 프레임도 안 주면 새 소켓을 연다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      hook.result.current.probeNow();
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS - 1);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws.closedWith).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(ws.closedWith).not.toBeNull();
    expect(hook.result.current.attempt).toBe(0);
  });

  it('P2-a probeNow — 탐침 창 안에 새 프레임이 오면 살아 있는 소켓이다 — 끊지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);

    await act(async () => {
      hook.result.current.probeNow();
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_SETTLE_MS);
    });
    await act(async () => {
      ws.push(quoteFrame({ p: 72_000 }));
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws.closedWith).toBeNull();
    expect(hook.result.current.isStale).toBe(false);
  });

  it('P3 probeNow — 연결 시도 중(업그레이드 전·인증 ACK 전)에는 아무것도 하지 않는다', async () => {
    const hook = render();
    await settle();
    const ws = FakeWebSocket.last();

    // 업그레이드 전(CONNECTING)
    await act(async () => {
      hook.result.current.probeNow();
    });
    await act(async () => {
      ws.accept();
    });
    // OPEN 이지만 인증 ACK 전
    await act(async () => {
      hook.result.current.probeNow();
    });
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS * 2);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws.closedWith).toBeNull();
  });

  it('P3-a probeNow — 언마운트 뒤 호출은 소켓을 열지 않는다', async () => {
    const hook = render();
    await connected(hook);
    const { probeNow } = hook.result.current;
    act(() => {
      hook.unmount();
    });

    await act(async () => {
      probeNow();
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS * 2);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('P3-b probeNow — 같은 창 안 두 번 호출은 탐침 1개다(두 번째가 창을 늘리지 않는다) · 참조는 안정', async () => {
    const hook = render();
    const ws = await connected(hook);
    const first = hook.result.current.probeNow;

    await act(async () => {
      hook.result.current.probeNow();
    });
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    await act(async () => {
      hook.result.current.probeNow();
    });
    // 첫 호출 기준 창이 끝나는 순간 판정한다 — 두 번째 호출이 타이머를 새로 걸었다면 아직 1개다.
    await act(async () => {
      vi.advanceTimersByTime(RELAY_RESUME_PROBE_MS - 3_000);
    });
    await settle();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(ws.closedWith).not.toBeNull();
    // 안정 참조 — `useNativeRefresh` 가 상태 변화마다 재등록하지 않는다.
    expect(hook.result.current.probeNow).toBe(first);
  });

  it('P4 probeNow — Provider 밖 useRelayContext() 도 함수를 주고 throw 하지 않는다', () => {
    const { result } = renderHook(() => useRelayContext());
    expect(typeof result.current.probeNow).toBe('function');
    expect(() => result.current.probeNow()).not.toThrow();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});

describe('상따 비활성화 원인 귀속 (quick-260926-nr2)', () => {
  const ISIN = 'KR7086520004';
  const ISIN_NXT = 'KR7247540008';
  const ACCT = '12345678-01';
  const KEY = `${ISIN}:${ACCT}:KRX`;
  const KEY_NXT = `${ISIN_NXT}:${ACCT}:NXT`;
  function lcItem(over: Record<string, unknown> = {}) {
    return {
      isin: ISIN,
      accountNo: ACCT,
      exchange: 'KRX',
      key: KEY,
      crud: 'C',
      buyEnabled: true,
      sellEnabled: false,
      cancelQtyEnabled: false,
      cancelTradeEnabled: false,
      sweepEnabled: false,
      ...over,
    };
  }
  const nxtItem = (over: Record<string, unknown> = {}) =>
    lcItem({ isin: ISIN_NXT, exchange: 'NXT', key: KEY_NXT, ...over });
  /** 15:40 KRX 해제 통지 — 실제 서버 문구 모양. 판정은 src·kind 로만 된다. */
  const PURGE_NOTICE = {
    t: 'msg',
    lv: 'INFO',
    m: '15:40 KRX 상따 매수·매도·취소 1건 해제 — KRX 정규장 마감',
    i: '',
    a: '',
    src: 'System',
    kind: 'Purge',
  };
  const echoes = (hook: ReturnType<typeof render>) => hook.result.current.limitChaserDisableEchoes;

  it('전부 정지 send 뒤 온 lc 에코 = killSwitch · 항목의 echo 는 lastLimitChaserEcho 와 같은 객체', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    let ok = false;
    act(() => {
      ok = hook.result.current.send({ t: 'strategies.disable' });
    });
    expect(ok).toBe(true);
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    const entry = echoes(hook).get(KEY);
    expect(entry?.cause).toBe('killSwitch');
    expect(entry?.echo).toBe(hook.result.current.lastLimitChaserEcho);
  });

  it('65 수신 후 같은 키 에코 → 항목 삭제(귀속 없음)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable' });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
      ws.push({ t: 'strategies.disabled', lc: 1, vi: 0 });
    });
    expect(echoes(hook).get(KEY)?.cause).toBe('killSwitch');
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: true }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('send 후 STRATEGIES_DISABLE_ACK_TIMEOUT_MS 경과 → 이후 에코 귀속 없음', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable' });
    });
    act(() => {
      vi.advanceTimersByTime(STRATEGIES_DISABLE_ACK_TIMEOUT_MS);
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('소켓이 열리기 전 send → false, 이후 에코 귀속 없음', async () => {
    const hook = render();
    await settle();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let ok = true;
    act(() => {
      ok = hook.result.current.send({ t: 'strategies.disable' });
    });
    expect(ok).toBe(false);
    errSpy.mockRestore();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('send 후 연결이 끊겨 재접속 → 새 연결의 에코 귀속 없음', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable' });
    });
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
      ws2.push({ t: 'state', s: 'ready' });
      ws2.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('15:40 해제 통지 → KRX 게이트 off 에코 = marketClose · NXT 매수 off = 귀속 없음 · 그 KRX 키 다음 에코 = 항목 삭제', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem(), nxtItem()] });
    });
    await act(async () => {
      ws.push(PURGE_NOTICE);
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).get(KEY)?.cause).toBe('marketClose');
    expect(echoes(hook).get(KEY)?.echo).toBe(hook.result.current.lastLimitChaserEcho);

    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY_NXT)).toBe(false);

    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false, sellEnabled: false }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('15:40 판정은 src·kind 로만 된다 — 같은 문구라도 kind 가 Purge 가 아니면 귀속 없음', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
      ws.push({ ...PURGE_NOTICE, kind: '' });
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('통지 뒤 그 KRX 키의 첫 에코가 게이트를 끄지 않으면 귀속 없음(대기 키만 소비)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
      ws.push(PURGE_NOTICE);
      // 첫 에코 — 게이트 그대로(래치만 변화).
      ws.push({ t: 'lc', item: lcItem({ sellEntryLatched: true }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
    // 대기 키가 소비됐다 — 다음 게이트 off 는 15:40 으로 읽지 않는다.
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false, sellEntryLatched: true }) });
    });
    expect(echoes(hook).has(KEY)).toBe(false);
  });

  it('lc.snap 은 귀속 맵을 비운다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable' });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).size).toBe(1);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem({ buyEnabled: false })] });
    });
    expect(echoes(hook).size).toBe(0);
  });

  it('P32 strategies.disable.account 도 in-flight 창을 연다 · 두 번 보내면 strategies.disabled 두 건 뒤에 닫힌다 (Pitfall 3)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem(), nxtItem()] });
    });
    let ok = false;
    act(() => {
      ok = hook.result.current.send({ t: 'strategies.disable.account', accountNo: ACCT });
      hook.result.current.send({ t: 'strategies.disable.account', accountNo: '98765432-01' });
    });
    expect(ok).toBe(true);
    expect(ws.parsedSent().slice(-2)).toEqual([
      { t: 'strategies.disable.account', accountNo: ACCT },
      { t: 'strategies.disable.account', accountNo: '98765432-01' },
    ]);
    // 첫 계좌 끄기의 에코 · 완료 신호.
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
      ws.push({ t: 'strategies.disabled', count: 1, viDisabled: false });
    });
    expect(echoes(hook).get(KEY)?.cause).toBe('killSwitch');
    // 완료 신호 1건 뒤에도 창은 열려 있다 — 두 번째 계좌 끄기의 에코도 킬 스위치 원인.
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: false }) });
      ws.push({ t: 'strategies.disabled', count: 1, viDisabled: false });
    });
    expect(echoes(hook).get(KEY_NXT)?.cause).toBe('killSwitch');
    // 두 건 뒤 닫혔다 — 다시 켜졌다 꺼지는 에코는 귀속 없음.
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: true }) });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY_NXT)).toBe(false);
  });

  it('P32 WR-01 계좌를 실은 strategies.disabled 는 그 계좌 항목만 닫는다 — 이 탭이 보내지 않은 계좌(다른 탭)의 완료는 창을 닫지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem(), nxtItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable.account', accountNo: ACCT });
    });
    // 다른 탭이 끈 계좌의 완료 — 이 탭의 창은 열려 있다.
    await act(async () => {
      ws.push({ t: 'strategies.disabled', count: 1, viDisabled: false, accountNo: '98765432-01' });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).get(KEY)?.cause).toBe('killSwitch');
    // 이 탭 계좌의 완료 — 닫힌다. 다시 켜졌다 꺼지는 에코는 귀속 없음.
    await act(async () => {
      ws.push({ t: 'strategies.disabled', count: 1, viDisabled: false, accountNo: ACCT });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: true }) });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY_NXT)).toBe(false);
  });

  it('P32 WR-02 계좌 끄기 relay 거부(계좌 실음)는 그 계좌 창을 닫는다 · 계좌 빈 중간 통지 · 다른 계좌 거부는 닫지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem(), nxtItem()] });
    });
    act(() => {
      hook.result.current.send({ t: 'strategies.disable.account', accountNo: ACCT });
    });
    const reject = (a: string) => ({
      t: 'msg',
      lv: 'ERROR',
      m: '거부',
      i: '',
      a,
      src: 'Relay',
      kind: 'strategies.disable.account',
    });
    // 계좌 빈 중간 통지 · 다른 계좌 거부 — 창은 열려 있다.
    await act(async () => {
      ws.push(reject(''));
      ws.push(reject('98765432-01'));
    });
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).get(KEY)?.cause).toBe('killSwitch');
    // 그 계좌 거부 — 닫힌다. 뒤의 무관한 꺼짐 에코는 킬 스위치 원인이 아니다.
    await act(async () => {
      ws.push(reject(ACCT));
    });
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: true }) });
    });
    await act(async () => {
      ws.push({ t: 'lc', item: nxtItem({ buyEnabled: false }) });
    });
    expect(echoes(hook).has(KEY_NXT)).toBe(false);
  });

  it('귀속과 무관한 에코는 귀속 맵 참조를 바꾸지 않는다(재렌더 예산)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'lc.snap', items: [lcItem()] });
    });
    const before = echoes(hook);
    await act(async () => {
      ws.push({ t: 'lc', item: lcItem({ sellEnabled: true }) });
    });
    expect(echoes(hook)).toBe(before);
  });
});

describe('journal.events (Phase 25)', () => {
  const buy = STRATEGY_DAY_BY_NAME.buy12451!;
  const exposed = STRATEGY_DAY_BY_NAME.exposed!;

  it('첫 프레임 → strategyEvents 1건 · strategyEventsBatch {seq:1, rows:[row]} · 초기값은 빈 목록 · seq 0', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.strategyEvents).toEqual([]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 0, rows: [] });
    const ws = await connected(hook);

    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy] });
    });
    expect(hook.result.current.strategyEvents).toEqual([buy]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 1, rows: [buy] });
  });

  it('같은 키(gateway|journalEpoch|seq) 재수신은 멱등 — state 참조 불변 · batch seq 그대로', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy] });
    });
    const events = hook.result.current.strategyEvents;
    const batch = hook.result.current.strategyEventsBatch;

    await act(async () => {
      ws.push({ t: 'journal.events', rows: [{ ...buy, message: '다른 값이어도 키가 같으면 버린다' }] });
    });
    expect(hook.result.current.strategyEvents).toBe(events);
    expect(hook.result.current.strategyEventsBatch).toBe(batch);
  });

  it('정렬은 gwTimeMs 오름차순(새 로그는 아래) · 새 삽입분만 batch.rows 에 · seq 는 1씩', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy] });
    });
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy, exposed] });
    });
    expect(hook.result.current.strategyEvents.map((r) => r.seq)).toEqual([exposed.seq, buy.seq]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 2, rows: [exposed] });
  });

  it(`키가 다른 ${MAX_STRATEGY_EVENTS + 1}번째 행이 오면 gwTimeMs 가장 오래된 행부터 버려 길이 ${MAX_STRATEGY_EVENTS}`, async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const base = kstMs('2026-09-29', '08:00:00.000');
    const many = Array.from({ length: MAX_STRATEGY_EVENTS }, (_, i) => ({ ...exposed, seq: i + 10, gwTimeMs: base + i }));
    await act(async () => {
      ws.push({ t: 'journal.events', rows: many });
    });
    expect(hook.result.current.strategyEvents).toHaveLength(MAX_STRATEGY_EVENTS);

    await act(async () => {
      ws.push({ t: 'journal.events', rows: [{ ...exposed, seq: 1_000_000, gwTimeMs: base + MAX_STRATEGY_EVENTS }] });
    });
    const rows = hook.result.current.strategyEvents;
    expect(rows).toHaveLength(MAX_STRATEGY_EVENTS);
    expect(rows[0]?.seq).toBe(11);
    expect(rows[rows.length - 1]?.seq).toBe(1_000_000);
  });

  it('로그아웃(enabled false → reset) 뒤 strategyEvents · batch 가 비워진다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy] });
    });
    expect(hook.result.current.strategyEvents).toHaveLength(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.strategyEvents).toEqual([]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 0, rows: [] });
  });
});

describe('journal.events kind 15 별도 스토어 (Phase 28 D-18 · Pitfall 3)', () => {
  const buy = STRATEGY_DAY_BY_NAME.buy12451!;
  const exposed = STRATEGY_DAY_BY_NAME.exposed!;
  const lf43 = STRATEGY_LIMIT_FEATURE_BY_NAME.lfLocked43!;
  const lf103 = STRATEGY_LIMIT_FEATURE_BY_NAME.lfLocked103!;

  it('kind 15 두 행 + 주문 한 행 → strategyEvents 에 주문 행만 · limitFeatureEvents 에 kind 15 두 행 · 각 batch 도 갈린다', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.limitFeatureEvents).toEqual([]);
    expect(hook.result.current.limitFeatureEventsBatch).toEqual({ seq: 0, rows: [] });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [lf43, buy, lf103] });
    });
    expect(hook.result.current.strategyEvents).toEqual([buy]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 1, rows: [buy] });
    expect(hook.result.current.limitFeatureEvents).toEqual([lf43, lf103]);
    expect(hook.result.current.limitFeatureEventsBatch).toEqual({ seq: 1, rows: [lf43, lf103] });
    expect(hook.result.current.strategyEventsBatch.rows.some((r) => r.kind === 15)).toBe(false);
  });

  it('kind 15 만 온 프레임은 strategyEvents · strategyEventsBatch 참조를 바꾸지 않는다(반대도 같다)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy] });
    });
    const events = hook.result.current.strategyEvents;
    const batch = hook.result.current.strategyEventsBatch;
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [lf43] });
    });
    expect(hook.result.current.strategyEvents).toBe(events);
    expect(hook.result.current.strategyEventsBatch).toBe(batch);
    const lfEvents = hook.result.current.limitFeatureEvents;
    const lfBatch = hook.result.current.limitFeatureEventsBatch;
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [exposed] });
    });
    expect(hook.result.current.limitFeatureEvents).toBe(lfEvents);
    expect(hook.result.current.limitFeatureEventsBatch).toBe(lfBatch);
  });

  it('strategyEvents 4,999 행 + kind 15 1,000 행 → 주문 이벤트가 하나도 버려지지 않는다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const base = kstMs('2026-09-29', '08:00:00.000');
    const orders = Array.from({ length: 4_999 }, (_, i) => ({ ...exposed, seq: i + 10, gwTimeMs: base + i }));
    await act(async () => {
      ws.push({ t: 'journal.events', rows: orders });
    });
    const features = Array.from({ length: 1_000 }, (_, i) => ({ ...lf43, seq: 100_000 + i, gwTimeMs: base + 10_000 + i }));
    await act(async () => {
      ws.push({ t: 'journal.events', rows: features });
    });
    expect(hook.result.current.strategyEvents).toHaveLength(4_999);
    expect(hook.result.current.strategyEvents[0]?.seq).toBe(10);
    expect(hook.result.current.limitFeatureEvents).toHaveLength(1_000);
  });

  it(`limitFeatureEvents 상한 ${MAX_LIMIT_FEATURE_EVENTS} — 넘으면 오래된 것부터 버린다`, async () => {
    expect(MAX_LIMIT_FEATURE_EVENTS).toBe(5000);
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const base = kstMs('2026-09-29', '09:00:00.000');
    const many = Array.from({ length: MAX_LIMIT_FEATURE_EVENTS }, (_, i) => ({ ...lf43, seq: i + 10, gwTimeMs: base + i }));
    await act(async () => {
      ws.push({ t: 'journal.events', rows: many });
    });
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [{ ...lf43, seq: 1_000_000, gwTimeMs: base + MAX_LIMIT_FEATURE_EVENTS }] });
    });
    const rows = hook.result.current.limitFeatureEvents;
    expect(rows).toHaveLength(MAX_LIMIT_FEATURE_EVENTS);
    expect(rows[0]?.seq).toBe(11);
    expect(rows[rows.length - 1]?.seq).toBe(1_000_000);
  });

  it('로그아웃(reset) 뒤 limitFeatureEvents · batch 도 비워진다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [lf43] });
    });
    expect(hook.result.current.limitFeatureEvents).toHaveLength(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.limitFeatureEvents).toEqual([]);
    expect(hook.result.current.limitFeatureEventsBatch).toEqual({ seq: 0, rows: [] });
  });
});

describe('journal.events kind 16 별도 스토어 (quick-261018-rfy D-02)', () => {
  const buy = STRATEGY_DAY_BY_NAME.buy12451!;
  const exposed = STRATEGY_DAY_BY_NAME.exposed!;
  const lf43 = STRATEGY_LIMIT_FEATURE_BY_NAME.lfLocked43!;
  // kind 16 행 — fixture exposed 를 펼쳐 kind · seq · isin · qty(state) 만 바꾼다(계좌 없음은 exposed 그대로).
  const acA = { ...exposed, kind: 16, seq: 9_001, isin: 'KR7000020008', qty: 1 };
  const acB = { ...exposed, kind: 16, seq: 9_002, isin: 'KR7000040006', qty: 2 };

  it('kind 16 두 행 + 주문 한 행 + kind 15 한 행 → 세 목록으로 갈리고 각 batch seq 1', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.accumSignalEvents).toEqual([]);
    expect(hook.result.current.accumSignalEventsBatch).toEqual({ seq: 0, rows: [] });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [acA, buy, lf43, acB] });
    });
    expect(hook.result.current.strategyEvents).toEqual([buy]);
    expect(hook.result.current.strategyEventsBatch).toEqual({ seq: 1, rows: [buy] });
    expect(hook.result.current.limitFeatureEvents).toEqual([lf43]);
    expect(hook.result.current.limitFeatureEventsBatch).toEqual({ seq: 1, rows: [lf43] });
    expect(hook.result.current.accumSignalEvents.map((r) => r.seq)).toEqual([9_001, 9_002]);
    expect(hook.result.current.accumSignalEventsBatch.seq).toBe(1);
    expect(hook.result.current.accumSignalEventsBatch.rows.map((r) => r.seq)).toEqual([9_001, 9_002]);
    expect(hook.result.current.strategyEvents.some((r) => r.kind === 16)).toBe(false);
    expect(hook.result.current.limitFeatureEvents.some((r) => r.kind === 16)).toBe(false);
  });

  it('kind 16 만 온 프레임은 strategyEvents · limitFeatureEvents 와 그 batch 참조를 바꾸지 않는다 · 같은 키 재전송은 state 불변', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [buy, lf43] });
    });
    const events = hook.result.current.strategyEvents;
    const batch = hook.result.current.strategyEventsBatch;
    const lfEvents = hook.result.current.limitFeatureEvents;
    const lfBatch = hook.result.current.limitFeatureEventsBatch;
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [acA] });
    });
    expect(hook.result.current.strategyEvents).toBe(events);
    expect(hook.result.current.strategyEventsBatch).toBe(batch);
    expect(hook.result.current.limitFeatureEvents).toBe(lfEvents);
    expect(hook.result.current.limitFeatureEventsBatch).toBe(lfBatch);
    const acEvents = hook.result.current.accumSignalEvents;
    const acBatch = hook.result.current.accumSignalEventsBatch;
    expect(acEvents).toHaveLength(1);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [acA] });
    });
    expect(hook.result.current.accumSignalEvents).toBe(acEvents);
    expect(hook.result.current.accumSignalEventsBatch).toBe(acBatch);
  });

  it(`accumSignalEvents 상한 ${MAX_ACCUM_SIGNAL_EVENTS} — 넘으면 오래된 것부터 버린다`, async () => {
    expect(MAX_ACCUM_SIGNAL_EVENTS).toBe(2000);
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const base = kstMs('2026-09-29', '09:00:00.000');
    const many = Array.from({ length: MAX_ACCUM_SIGNAL_EVENTS }, (_, i) => ({ ...acA, seq: i + 10, gwTimeMs: base + i }));
    await act(async () => {
      ws.push({ t: 'journal.events', rows: many });
    });
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [{ ...acA, seq: 1_000_000, gwTimeMs: base + MAX_ACCUM_SIGNAL_EVENTS }] });
    });
    const rows = hook.result.current.accumSignalEvents;
    expect(rows).toHaveLength(MAX_ACCUM_SIGNAL_EVENTS);
    expect(rows[0]?.seq).toBe(11);
    expect(rows[rows.length - 1]?.seq).toBe(1_000_000);
  });

  it('로그아웃(reset) 뒤 accumSignalEvents · batch 도 비워진다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'journal.events', rows: [acA] });
    });
    expect(hook.result.current.accumSignalEvents).toHaveLength(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.accumSignalEvents).toEqual([]);
    expect(hook.result.current.accumSignalEventsBatch).toEqual({ seq: 0, rows: [] });
  });
});

describe('unf.progress (Phase 25)', () => {
  const A: RelayQueueProgressItem = {
    accountNo: '1234567801',
    orderNo: '12453',
    exchange: 'KRX',
    isin: ISIN_A,
    group: 3,
    expectedCum: 1_100_000,
    currentCum: 1_088_000,
    remainingVolume: 12_000,
    progressBp: 8800,
    firstFilled: false,
  };
  const B: RelayQueueProgressItem = { ...A, orderNo: '77701', exchange: 'NXT', isin: ISIN_B, group: 1 };

  it('초기값은 빈 Map · snap:true 는 items 가 있는 엔트리로 전량 교체 · 키는 relayQuoteKey', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.queueProgress.size).toBe(0);
    const ws = await connected(hook);

    await act(async () => {
      ws.push({
        t: 'unf.progress',
        snap: true,
        entries: [
          { i: ISIN_A, x: 'KRX', items: [A] },
          { i: ISIN_B, x: 'NXT', items: [] },
        ],
      });
    });
    expect(hook.result.current.queueProgress.get(relayQuoteKey(ISIN_A, 'KRX'))).toEqual([A]);
    expect(hook.result.current.queueProgress.get('KR7005930003|KRX')).toEqual([A]);
    expect(hook.result.current.queueProgress.has(relayQuoteKey(ISIN_B, 'NXT'))).toBe(false);
  });

  it('snap:false 는 키 교체 — 빈 items 는 키 삭제 · 새 키는 추가 · 다른 키는 그대로', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'unf.progress', snap: true, entries: [{ i: ISIN_A, x: 'KRX', items: [A] }] });
    });
    await act(async () => {
      ws.push({ t: 'unf.progress', snap: false, i: ISIN_B, x: 'NXT', items: [B] });
    });
    expect(hook.result.current.queueProgress.get(relayQuoteKey(ISIN_B, 'NXT'))).toEqual([B]);
    expect(hook.result.current.queueProgress.get(relayQuoteKey(ISIN_A, 'KRX'))).toEqual([A]);

    await act(async () => {
      ws.push({ t: 'unf.progress', snap: false, i: ISIN_A, x: 'KRX', items: [] });
    });
    expect(hook.result.current.queueProgress.has(relayQuoteKey(ISIN_A, 'KRX'))).toBe(false);
    expect(hook.result.current.queueProgress.size).toBe(1);
  });

  it('snap:true entries [] 는 Map 을 비운다 — 오래된 값 표식 없이 마지막 값 유지(D-13)는 snap 전까지다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'unf.progress', snap: false, i: ISIN_A, x: 'KRX', items: [A] });
    });
    expect(hook.result.current.queueProgress.size).toBe(1);

    await act(async () => {
      ws.push({ t: 'unf.progress', snap: true, entries: [] });
    });
    expect(hook.result.current.queueProgress.size).toBe(0);
  });

  it('로그아웃(enabled false → reset) 뒤 queueProgress 가 비워진다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push({ t: 'unf.progress', snap: false, i: ISIN_A, x: 'KRX', items: [A] });
    });
    expect(hook.result.current.queueProgress.size).toBe(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.queueProgress.size).toBe(0);
  });
});

describe('Phase 29-39 G-1 — 폐지된 order.server 프레임 (29-22 D-10 표식 → 29-36 즉시 재수립)', () => {
  it('옛 「주문 서버 바뀜」 프레임은 모르는 t 로 무시한다 — 상태 참조가 바뀌지 않는다(relay 는 29-42 부터 보내지 않는다)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    const before = hook.result.current;
    await act(async () => {
      ws.push({ t: 'order.server', broker: 'KB', current: 'KB120', next: 'KB121' });
      ws.push({ t: 'order.server', broker: 'KB', current: 'KB121', next: null });
    });
    expect(hook.result.current).toBe(before);
  });
});

describe('Phase 27 user.settings — 84 사용자 설정 3상태 (77 queuedWindow 규율)', () => {
  const PRESENT = {
    t: 'user.settings',
    present: true,
    preBuyAmount: 3000,
    addBuyAmount: 5000,
    postBuyAmount: 2000,
    postBuyMaxCount: 2,
    postBuyFloorQty: 150_000,
    postBuyReboundPct: 25,
    sellQtyTrackRatio: 55,
    autoSellPeriodSec: 5,
    auctionSellRatioPct: 20,
    autoSellRatioDefaultPct: 15,
    autoSellMethodDefault: 1,
  } as const;

  it('초기 빈 Map(모름) — 연결 · 인증만으로는 지어내지 않는다', async () => {
    const hook = render({ enabled: true });
    expect(hook.result.current.userSettingsByServer.size).toBe(0);
    await connected(hook);
    expect(hook.result.current.userSettingsByServer.size).toBe(0);
  });

  it('프레임 → 그 값 · 두 번째 프레임 → 교체 · reset(enabled false) → 빈 Map (구 relay 모양 — serverKey 없음 = "" 칸)', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);

    await act(async () => {
      ws.push(PRESENT);
    });
    expect(hook.result.current.userSettingsByServer.get('')).toEqual(PRESENT);

    const NEXT = { ...PRESENT, present: false, autoSellPeriodSec: 3 };
    await act(async () => {
      ws.push(NEXT);
    });
    expect(hook.result.current.userSettingsByServer.get('')).toEqual(NEXT);
    expect(hook.result.current.userSettingsByServer.size).toBe(1);

    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.userSettingsByServer.size).toBe(0);
  });
});

describe('P32 userSettingsByServer 리듀서 (D-14a — 84 는 서버마다 따로)', () => {
  const BASE = {
    t: 'user.settings',
    present: true,
    preBuyAmount: 3000,
    addBuyAmount: 5000,
    postBuyAmount: 2000,
    postBuyMaxCount: 2,
    postBuyFloorQty: 0,
    postBuyReboundPct: 25,
    sellQtyTrackRatio: 55,
    autoSellPeriodSec: 5,
    auctionSellRatioPct: 20,
    autoSellRatioDefaultPct: 15,
    autoSellMethodDefault: 1,
    postBuyFloorAmount: 84,
  } as const;
  const KB = { ...BASE, serverKey: 'KB120' };
  const KYOBO = { ...BASE, serverKey: 'KYOBO119', preBuyAmount: 7000 };

  it('serverKey KB120 뒤 KYOBO119 → Map 2칸 · 서로 덮지 않는다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(KB);
      ws.push(KYOBO);
    });
    const map = hook.result.current.userSettingsByServer;
    expect([...map.keys()]).toEqual(['KB120', 'KYOBO119']);
    expect(map.get('KB120')).toEqual(KB);
    expect(map.get('KYOBO119')).toEqual(KYOBO);
  });

  it('같은 서버 다시 → 그 칸만 교체 · 다른 서버 칸은 같은 참조 그대로', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(KB);
      ws.push(KYOBO);
    });
    const kyoboBefore = hook.result.current.userSettingsByServer.get('KYOBO119');
    const KB2 = { ...KB, autoSellPeriodSec: 9 };
    await act(async () => {
      ws.push(KB2);
    });
    const map = hook.result.current.userSettingsByServer;
    expect(map.size).toBe(2);
    expect(map.get('KB120')).toEqual(KB2);
    expect(map.get('KYOBO119')).toBe(kyoboBefore);
  });

  it('serverKey 부재(구 relay) → "" 칸 · 서버키 칸과 따로 있다', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(BASE);
      ws.push(KB);
    });
    const map = hook.result.current.userSettingsByServer;
    expect(map.get('')).toEqual(BASE);
    expect(map.get('KB120')).toEqual(KB);
    expect(map.size).toBe(2);
  });

  it('reset(enabled false) → 빈 Map', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(KB);
      ws.push(KYOBO);
    });
    expect(hook.result.current.userSettingsByServer.size).toBe(2);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.userSettingsByServer.size).toBe(0);
  });
});

describe('Phase 28 limit.feature (85 상한가 특징 — 시장 배치 · 키별 교체)', () => {
  function lf(over: Partial<RelayLimitFeatureMsg> = {}): RelayLimitFeatureMsg {
    return {
      t: 'limit.feature',
      i: ISIN_A,
      x: 'KRX',
      gwTimeMs: 1_791_164_130_000,
      featureSchema: 1,
      upperPx: 13000,
      lastPx: 13000,
      rateBp: 3000,
      basePx: 10000,
      qQty: 133_077,
      qKrw: 1_730_000_000,
      wallKrwVisible: 0,
      wallQtyHidden: 0,
      wallTruncated: false,
      sellLed10s: 3_700,
      buyLed10s: 6_300,
      cancel10s: 2_300,
      new10s: 12_400,
      auctionFill10s: 0,
      drainS: -1,
      lockState: 1,
      lockElapsedS: 43,
      burstUpperLimit: false,
      auction: false,
      memberBuy: [{ memberNo: '00050', dQty: 52_000, dValue: 676_000_000, shareBp: 7407 }],
      memberSell: [],
      memberDeltaPartial: false,
      modelState: 0,
      modelSchemaVersion: 0,
      pBreakBp: -1,
      pHorizonS: 0,
      lockSellKrw: 600_000_000,
      lockCancelKrw: 460_000_000,
      ...over,
    };
  }

  const featureOf = (hook: ReturnType<typeof render>, isin: string, ex: 'KRX' | 'NXT') =>
    hook.result.current.limitFeatures.get(relayQuoteKey(isin, ex));

  it('프레임은 시장 배치(≤ RELAY_MARKET_BATCH_MS)로 들어간다 — 배치 전에는 없고 뒤에는 그 프레임 그대로', async () => {
    const hook = render();
    const ws = await connected(hook);
    const frame = lf();
    await act(async () => {
      ws.push(frame);
    });
    expect(featureOf(hook, ISIN_A, 'KRX')).toBeUndefined();
    flushMarket();
    expect(featureOf(hook, ISIN_A, 'KRX')).toEqual(frame);
    expect(featureOf(hook, ISIN_A, 'NXT')).toBeUndefined();
  });

  it('같은 키 두 번째 프레임은 통째로 교체(병합 없음) · 다른 키는 건드리지 않는다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push(lf());
      ws.push(lf({ x: 'NXT', lockState: 0, lockElapsedS: 0 }));
    });
    flushMarket();
    await act(async () => {
      ws.push(lf({ lockState: 2, lockElapsedS: 0, memberBuy: [] }));
    });
    flushMarket();
    expect(featureOf(hook, ISIN_A, 'KRX')).toMatchObject({ lockState: 2, lockElapsedS: 0, memberBuy: [] });
    expect(featureOf(hook, ISIN_A, 'NXT')).toMatchObject({ lockState: 0 });
  });

  it('85 만 온 배치는 quotes · tapes 참조를 바꾸지 않는다 (copy-on-write)', async () => {
    const hook = render();
    const ws = await connected(hook);
    const quotesBefore = hook.result.current.quotes;
    const tapesBefore = hook.result.current.tapes;
    await act(async () => {
      ws.push(lf());
    });
    flushMarket();
    expect(hook.result.current.quotes).toBe(quotesBefore);
    expect(hook.result.current.tapes).toBe(tapesBefore);
  });

  it('로그아웃(enabled false → reset) 뒤 limitFeatures 는 빈 Map', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(lf());
    });
    flushMarket();
    expect(hook.result.current.limitFeatures.size).toBe(1);
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.limitFeatures.size).toBe(0);
  });
  describe('Phase 28 limit-feature.drop — 탭 안 full 소비자 0 이면 키를 지운다 (UI-SPEC ①-2 얼린 값 방지)', () => {
    /** 키 하나에 85 를 시장 배치로 들인다. */
    async function seed(ws: FakeWebSocket, over: Partial<RelayLimitFeatureMsg> = {}): Promise<void> {
      await act(async () => {
        ws.push(lf(over));
      });
      flushMarket();
    }

    it('D1 full 1 · price 0 에서 unsubscribe(full) → limitFeatures 에서 키 삭제', async () => {
      const hook = render();
      const ws = await connected(hook);
      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
      });
      await seed(ws);
      expect(featureOf(hook, ISIN_A, 'KRX')).toBeDefined();

      act(() => {
        hook.result.current.unsubscribe(ISIN_A, 'KRX');
      });
      expect(hook.result.current.limitFeatures.has(relayQuoteKey(ISIN_A, 'KRX'))).toBe(false);
    });

    it('D2 접기(price 먼저 잡고 full 놓기 — full 0 · price 1) → 강등만으로도 키 삭제', async () => {
      const hook = render();
      const ws = await connected(hook);
      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
      });
      await seed(ws);

      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
      });
      act(() => {
        hook.result.current.unsubscribe(ISIN_A, 'KRX');
      });
      expect(featureOf(hook, ISIN_A, 'KRX')).toBeUndefined();
      // 와이어는 강등 재송신(lv:"price")이지 해제가 아니다.
      expect(ws.parsedSent().at(-1)).toEqual({ t: 'sub', isin: ISIN_A, ex: 'KRX', lv: 'price' });
    });

    it('D3 같은 키를 다른 카드가 full 로 잡고 있으면(full 2 → 1) 지우지 않는다', async () => {
      const hook = render();
      const ws = await connected(hook);
      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
        hook.result.current.subscribe(ISIN_A, 'KRX');
      });
      await seed(ws);
      const before = hook.result.current.limitFeatures;

      act(() => {
        hook.result.current.unsubscribe(ISIN_A, 'KRX');
      });
      expect(featureOf(hook, ISIN_A, 'KRX')).toMatchObject({ lockState: 1, lockElapsedS: 43 });
      expect(hook.result.current.limitFeatures).toBe(before);
    });

    it('D4 price 해제 · 다른 키 해제는 그 키를 건드리지 않는다', async () => {
      const hook = render();
      const ws = await connected(hook);
      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
        hook.result.current.subscribe(ISIN_A, 'KRX', 'price');
        hook.result.current.subscribe(ISIN_B, 'KRX');
      });
      await seed(ws);
      await seed(ws, { i: ISIN_B });

      act(() => {
        hook.result.current.unsubscribe(ISIN_A, 'KRX', 'price');
      });
      expect(featureOf(hook, ISIN_A, 'KRX')).toBeDefined();

      act(() => {
        hook.result.current.unsubscribe(ISIN_B, 'KRX');
      });
      expect(featureOf(hook, ISIN_B, 'KRX')).toBeUndefined();
      expect(featureOf(hook, ISIN_A, 'KRX')).toMatchObject({ lockElapsedS: 43 });
    });

    it('D5 드롭 뒤 다시 full 로 잡고 relay 스냅샷이 오면 즉시 채워진다 (D-23)', async () => {
      const hook = render();
      const ws = await connected(hook);
      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
      });
      await seed(ws);
      act(() => {
        hook.result.current.unsubscribe(ISIN_A, 'KRX');
      });
      expect(featureOf(hook, ISIN_A, 'KRX')).toBeUndefined();

      act(() => {
        hook.result.current.subscribe(ISIN_A, 'KRX');
      });
      await seed(ws, { lockElapsedS: 50 });
      expect(featureOf(hook, ISIN_A, 'KRX')).toMatchObject({ lockElapsedS: 50 });
    });
  });
});

describe('quick-261104-nxs accum.prices (95 매집 현재가 — 시장 배치 · 병합 · snap 교체)', () => {
  const A = 'KR7005930003';
  const B = 'KR7000660001';
  const msg = (snap: boolean, items: RelayAccumPricesMsg['items']): RelayAccumPricesMsg => ({
    t: 'accum.prices',
    snap,
    items,
  });

  it('시장 배치(≤ RELAY_MARKET_BATCH_MS) 뒤 accumPrices 에 들어간다 — 배치 전에는 없다', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push(msg(true, [{ i: A, p: 12_500, r: 18.2, b: 10_576 }]));
    });
    expect(hook.result.current.accumPrices.size).toBe(0);
    flushMarket();
    expect(hook.result.current.accumPrices.get(A)).toEqual({ i: A, p: 12_500, r: 18.2, b: 10_576 });
  });

  it('snap:false 는 병합(같은 isin 덮음 · 다른 isin 유지) · snap:true 는 전량 교체(빈 배열 = 전부 지움)', async () => {
    const hook = render();
    const ws = await connected(hook);
    await act(async () => {
      ws.push(msg(true, [{ i: A, p: 12_500, r: 18.2, b: 10_576 }]));
      ws.push(msg(false, [{ i: B, p: 201_000, r: -1.5, b: 0 }]));
    });
    flushMarket();
    expect([...hook.result.current.accumPrices.keys()].sort()).toEqual([A, B].sort());
    await act(async () => {
      ws.push(msg(false, [{ i: A, p: 12_600, r: 19.14, b: 10_576 }]));
    });
    flushMarket();
    expect(hook.result.current.accumPrices.get(A)).toMatchObject({ p: 12_600, r: 19.14 });
    expect(hook.result.current.accumPrices.get(B)).toMatchObject({ p: 201_000 });

    await act(async () => {
      ws.push(msg(true, [{ i: B, p: 202_000, r: -1, b: 0 }]));
    });
    flushMarket();
    expect([...hook.result.current.accumPrices.keys()]).toEqual([B]);
    await act(async () => {
      ws.push(msg(true, []));
    });
    flushMarket();
    expect(hook.result.current.accumPrices.size).toBe(0);
  });

  it('accum.prices 만 온 배치는 quotes · tapes · limitFeatures 참조를 바꾸지 않는다 (copy-on-write)', async () => {
    const hook = render();
    const ws = await connected(hook);
    const quotesBefore = hook.result.current.quotes;
    const tapesBefore = hook.result.current.tapes;
    const featuresBefore = hook.result.current.limitFeatures;
    await act(async () => {
      ws.push(msg(false, [{ i: A, p: 12_500, r: 18.2, b: 10_576 }]));
    });
    flushMarket();
    expect(hook.result.current.accumPrices.size).toBe(1);
    expect(hook.result.current.quotes).toBe(quotesBefore);
    expect(hook.result.current.tapes).toBe(tapesBefore);
    expect(hook.result.current.limitFeatures).toBe(featuresBefore);
  });

  it('재접속(1006)에도 유지 · enabled false(reset) 뒤 빈 Map', async () => {
    const hook = render({ enabled: true });
    const ws = await connected(hook);
    await act(async () => {
      ws.push(msg(false, [{ i: A, p: 12_500, r: 18.2, b: 10_576 }]));
    });
    flushMarket();
    await act(async () => {
      ws.serverClose(1006);
    });
    expect(hook.result.current.status).toBe('reconnecting');
    expect(hook.result.current.accumPrices.get(A)).toMatchObject({ p: 12_500 });
    await act(async () => {
      hook.rerender({ enabled: false });
    });
    expect(hook.result.current.accumPrices.size).toBe(0);
  });
});
