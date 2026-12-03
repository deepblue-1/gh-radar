import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  RelayAccount,
  RelayAccountState,
  RelayExchange,
  RelayOrderResultMsg,
  RelayQueueProgressItem,
  RelayUnfilled,
} from '@gh-radar/shared';

/**
 * Phase 15 Plan 18 / Phase 16 Plan 10 — 계좌 패널 계약 검증 (RELAY-02 · TRADE-03).
 *
 * 잠그는 규칙:
 *   - 미체결 잔량 0 행에는 취소 버튼이 **없다**(③) — 반드시 거부되는 버튼은 오조작을 부른다
 *   - 취소도 확인 다이얼로그를 거치고 기본 포커스는 닫기다(④)
 *   - 취소 수량은 **미체결 잔량 전부**이고 원주문번호가 실린다(⑤)
 *   - 취소 버튼은 채움이 아니라 테두리다(⑥) — `--destructive` == `--up` 충돌
 *   - 계좌번호는 마스킹 없이 전체 표시한다(⑪, D2)
 *   - **결과 모름은 그 주문의 취소 버튼을 다시 열지 않는다**(⑦)
 *   - **취소 키는 그 행의 ISIN 이다**(⑭, D-02/D-28) — 화면에 열린 종목을 쓰면 오취소
 *   - **계좌 전용 모드**(종목 축 없음)에서도 미체결·잔고가 그려진다(⑯, D-21)
 *   - **계좌 전용 모드의 5번째 칸은 「매입금액」**이고 헤더와 셀이 같은 분기를 읽는다(⑯-e/⑯-f, ⑤ 예외)
 *   - **모바일 2줄 카드 행**(`.rlist`)에서 신축 항목은 종목명 하나뿐이다(⑰, UI-SPEC C7)
 *
 * ★ 스텁 경계 — `@/lib/relay-provider` 의 `useRelayContext` 하나다 (D-02).
 *   패널이 바깥과 맺는 계약은 `sendOrder(req) => Promise<RelayOrderResultMsg>` 뿐이고,
 *   그 Promise 는 **어떤 경로에서도 reject 하지 않는다**. 그래서 이 파일에는 rejection
 *   시나리오가 없다 — 있으면 존재하지 않는 경로를 검증하게 된다.
 *
 * ★ jsdom 에는 CSS 가 없다 — `표(≥1280)`와 `카드 행(<1280)` **두 벌이 모두 DOM 에 있다**.
 *   그래서 조회는 반드시 어느 트리인지 좁혀서 한다(아래 스코프 헬퍼). 좁히지 않으면
 *   같은 버튼이 2건 잡혀 `getByRole` 이 터진다.
 */

const sendOrderMock = vi.fn();
/**
 * 컨텍스트 덮어쓰기 — 진행률 B안(Phase 25) 케이스가 `queueProgress` 를 넣는다. 렌더 시점에 읽으므로
 * `rerender` 전에 바꾸면 푸시 스냅 교체와 같다. `beforeEach` 가 비운다(기존 케이스는 진행률 0).
 */
let mockRelayExtra: Record<string, unknown> = {};
vi.mock('@/lib/relay-provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/relay-provider')>();
  return {
    ...actual,
    useRelayContext: () => ({
      ...actual.EMPTY_RELAY_VALUE,
      sendOrder: sendOrderMock,
      ...mockRelayExtra,
    }),
  };
});

import { AccountPanel, type AccountPanelProps, unfilledOriginOf } from '../account-panel';
import { relayQuoteKey } from '@/lib/use-relay-socket';

const ISIN = 'KR7042700005';
const OTHER_ISIN = 'KR7007660005';

const ACCOUNTS: RelayAccount[] = [
  { accountNo: '12345678-01', name: '위탁종합' },
  { accountNo: '12345678-02', name: 'CMA' },
];

function accountState(over: Partial<RelayAccountState> = {}): RelayAccountState {
  return {
    t: 'acct',
    a: '12345678-01',
    snap: true,
    rm: [],
    st: '13:42:11',
    hold: [
      { isin: ISIN, qty: 120, sellableQty: 90, avgPrice: 91_250 },
      { isin: OTHER_ISIN, qty: 200, sellableQty: 200, avgPrice: 44_100 },
    ],
    unf: [
      {
        orderNo: '0000135742',
        orgOrderNo: '',
        isin: ISIN,
        side: 'B',
        price: 98_000,
        orderQty: 50,
        filledQty: 20,
        unfilledQty: 30,
        orderTime: '093015',
        queuedStatus: '',
        pendingStatus: '',
        board: '',
        pendingCancelSent: false,
        exchange: 'KRX',
      },
      {
        orderNo: '0000135801',
        orgOrderNo: '',
        isin: ISIN,
        side: 'S',
        price: 99_200,
        orderQty: 20,
        filledQty: 0,
        unfilledQty: 20,
        orderTime: '093015',
        queuedStatus: '',
        pendingStatus: '',
        board: '',
        pendingCancelSent: false,
        exchange: 'NXT',
      },
      {
        orderNo: '0000135655',
        orgOrderNo: '',
        isin: ISIN,
        side: 'B',
        price: 97_500,
        orderQty: 100,
        filledQty: 100,
        unfilledQty: 0,
        orderTime: '093015',
        queuedStatus: '',
        pendingStatus: '',
        board: '',
        pendingCancelSent: false,
        exchange: 'KRX',
      },
    ],
    ...over,
  };
}

function baseProps(over: Partial<AccountPanelProps> = {}): AccountPanelProps {
  return {
    accounts: ACCOUNTS,
    selectedAccountNo: '12345678-01',
    onAccountChange: vi.fn(),
    account: accountState(),
    code: '042700',
    name: '한미반도체',
    isin: ISIN,
    currentPrice: 98_400,
    status: 'ready',
    ...over,
  };
}

function renderPanel(over: Partial<AccountPanelProps> = {}) {
  return render(<AccountPanel {...baseProps(over)} />);
}

// ---------------------------------------------------------------------------
// 스코프 헬퍼 — 표 트리와 카드 트리를 갈라 본다(파일 상단 ★)
// ---------------------------------------------------------------------------

function section(name: 'account-unfilled' | 'account-holdings'): HTMLElement {
  return screen.getByTestId(name);
}

/** 미체결/잔고 표(데스크톱 ≥1280) 자체. 없으면(빈 상태) null. */
function tableOf(name: 'account-unfilled' | 'account-holdings'): HTMLElement {
  const table = section(name).querySelector('[data-slot="table"]');
  if (table === null) throw new Error(`${name} 에 표가 없습니다`);
  return table as HTMLElement;
}

/** 미체결 표의 본문 행(헤더 제외). */
function unfilledRows(): HTMLElement[] {
  return within(tableOf('account-unfilled'))
    .getAllByRole('row')
    .filter((row) => within(row).queryAllByRole('columnheader').length === 0);
}

/** 모바일 카드 행(<1280). `data-slot` 이 E2E 앵커와 같은 문자열이다(S-9). */
function unfilledCards(): HTMLElement[] {
  return Array.from(
    section('account-unfilled').querySelectorAll('[data-slot="account-unfilled-row"]'),
  );
}

function holdingCards(): HTMLElement[] {
  return Array.from(
    section('account-holdings').querySelectorAll('[data-slot="account-holding-row"]'),
  );
}

/**
 * 그 주문번호의 취소 버튼 **전부**(표 + 카드). 개수는 렌더 트리 수라는 구현 세부이므로
 * 단언하지 않고 **있다/없다**만 본다.
 */
function cancelButtons(orderNo: string): HTMLElement[] {
  return screen.queryAllByRole('button', { name: `주문번호 ${orderNo} 취소` });
}

/**
 * 미체결 한 행 — 기본값은 **구 서버**(신규 5필드 전부 빈 값)다. 그래야 이 파일의 기존
 * 단언들이 어제의 화면을 계속 재현하고, 새 표식·회색은 **명시한 행에서만** 나타난다.
 */
function unf(over: Partial<RelayUnfilled> = {}): RelayUnfilled {
  return {
    orderNo: '0000135742',
    orgOrderNo: '',
    isin: ISIN,
    side: 'B',
    price: 98_000,
    orderQty: 50,
    filledQty: 20,
    unfilledQty: 30,
    exchange: 'KRX',
    orderTime: '093015',
    queuedStatus: '',
    pendingStatus: '',
    board: '',
    pendingCancelSent: false,
    ...over,
  };
}

/** 그 행들만 담은 계좌 상태. 표식·회색 케이스는 픽스처 3행과 섞이면 읽기 어렵다. */
function withUnfilled(rows: RelayUnfilled[]): RelayAccountState {
  return accountState({ unf: rows });
}

/** 미체결 표 n번째 행의 **표식 문자열**(방향 기호 포함). 표와 카드가 같은 값을 쓴다. */
function sideTexts(scope: 'table' | 'card' = 'table'): string[] {
  const rows = scope === 'table' ? unfilledRows() : unfilledCards();
  return rows.map(
    (row) => row.querySelector('[data-slot="account-unfilled-side"]')?.textContent ?? '',
  );
}

function orderResult(over: Partial<RelayOrderResultMsg> = {}): RelayOrderResultMsg {
  return {
    t: 'order.result',
    rid: 'rid-1',
    orderNo: '0000135742',
    resultCode: 0,
    message: '정상처리',
    status: 'accepted',
    ...over,
  };
}

beforeEach(() => {
  sendOrderMock.mockReset();
  sendOrderMock.mockResolvedValue(orderResult());
  mockRelayExtra = {};
});

describe('AccountPanel — 미체결 표', () => {
  it('① 미체결 3건이면 3행이 뜨고 탭 라벨이 건수를 말한다', () => {
    renderPanel();
    expect(unfilledRows()).toHaveLength(3);
    // 같은 3건이 카드 트리에도 있다(브레이크포인트로 하나만 보인다).
    expect(unfilledCards()).toHaveLength(3);
    expect(screen.getByRole('tab', { name: '미체결 (3)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '잔고 (2)' })).toBeInTheDocument();
  });

  it('② 기본 탭은 미체결이다 (주문 → 취소 동선이 우선)', () => {
    renderPanel();
    expect(screen.getByRole('tab', { name: '미체결 (3)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: '잔고 (2)' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('③ 미체결 잔량 0 행에는 취소 버튼을 렌더하지 않는다 (D-21)', () => {
    renderPanel();
    // 잔량이 남은 2건만 취소 가능하다.
    expect(cancelButtons('0000135742').length).toBeGreaterThan(0);
    expect(cancelButtons('0000135801').length).toBeGreaterThan(0);
    expect(cancelButtons('0000135655')).toHaveLength(0);
  });

  it('④ 취소도 확인 다이얼로그를 거치고 기본 포커스는 닫기다', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(cancelButtons('0000135742')[0]);

    expect(await screen.findByText('미체결 주문을 취소할까요?')).toBeInTheDocument();
    expect(screen.getByText('취소 수량은 미체결 잔량 전부예요.')).toBeInTheDocument();
    expect(sendOrderMock).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '닫기' })).toHaveFocus();
    });
  });

  it('⑤ 확인하면 그 행의 ISIN + 원주문번호 + 미체결 잔량 전부로 wss 취소가 나간다 (D-02)', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(cancelButtons('0000135742')[0]);
    await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));

    await waitFor(() => expect(sendOrderMock).toHaveBeenCalledTimes(1));
    expect(sendOrderMock).toHaveBeenCalledWith({
      kind: 'cancel',
      // ★ 6자 단축코드가 아니라 12자 ISIN 이다 (D-28 — 브라우저는 종목 키를 유도하지 않는다).
      isin: ISIN,
      accountNo: '12345678-01',
      exchange: 'KRX',
      orgOrderNo: '0000135742',
      qty: 30,
      price: 98_000,
    });
    // 단축코드는 요청에 실리지 않는다 — 실리면 두 종목 키가 공존하게 된다.
    expect(sendOrderMock.mock.calls[0][0]).not.toHaveProperty('code');
  });

  it('⑤-a 다이얼로그가 열린 사이 같은 주문번호 잔량이 30 → 4 로 줄면 확정 수량은 현재 잔량 4 다 (GC-WR-02)', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AccountPanel {...baseProps()} />);

    await user.click(cancelButtons('0000135742')[0]);
    await screen.findByRole('button', { name: '✕ 주문 취소' });
    rerender(
      <AccountPanel
        {...baseProps({ account: withUnfilled([unf({ unfilledQty: 4, filledQty: 46 })]) })}
      />,
    );
    await user.click(screen.getByRole('button', { name: '✕ 주문 취소' }));

    await waitFor(() => expect(sendOrderMock).toHaveBeenCalledTimes(1));
    expect(sendOrderMock).toHaveBeenCalledWith({
      kind: 'cancel',
      isin: ISIN,
      accountNo: '12345678-01',
      exchange: 'KRX',
      orgOrderNo: '0000135742',
      qty: 4,
      price: 98_000,
    });
  });

  it('⑤-b 옛 취소 경로 — board G3 · 가격 > 0 행의 요약 「주문가」 는 「시간외종가」 다 (GC-IN-03)', async () => {
    const user = userEvent.setup();
    renderPanel({ account: withUnfilled([unf({ board: 'G3', price: 98_000 })]) });

    await user.click(cancelButtons('0000135742')[0]);
    const dialog = await screen.findByTestId('order-confirm-dialog');
    const dt = Array.from(dialog.querySelectorAll('dt')).find((el) => el.textContent === '주문가');
    expect(dt?.nextElementSibling?.textContent).toBe('시간외종가');
  });

  it('⑥ 취소 버튼은 테두리형이고 보이는 글자가 「취소」 한 단어다 (--destructive == --up 충돌)', () => {
    renderPanel();
    const buttons = cancelButtons('0000135742');
    // 표 행과 카드 행이 **같은 버튼**을 쓴다 — 두 벌이 나온다.
    expect(buttons.length).toBe(2);
    for (const cancel of buttons) {
      expect(cancel).toHaveAttribute('data-variant', 'outline');
      expect(cancel.className).toContain('border-[var(--destructive)]');
      expect(cancel.className).toContain('text-[var(--destructive)]');
      // 채움 배경이 붙으면 매수 버튼과 구분되지 않는다.
      expect(cancel.className).not.toContain('bg-[var(--destructive)]');
      /*
        ★ 글리프를 걷었다 (260911-w5h). 버튼이 하나라 이 제거가 **데스크톱 표에도 함께**
          걸린다 — 그것이 의도다(파일 상단 ② 의 「규율이 갈리지 않게」).
        ★ 접근성 이름은 그대로 주문번호를 말한다 — 그것이 카드에서 주문번호 문자열을
          걷을 수 있었던 근거다(⑰-a).
      */
      expect(cancel.textContent).toBe('취소');
      expect(cancel.textContent).not.toContain('✕');
      expect(cancel).toHaveAccessibleName('주문번호 0000135742 취소');
    }
  });

  it('⑦ 결과를 모르는 취소가 나가면 그 주문번호의 취소 버튼을 다시 열지 않는다', async () => {
    const user = userEvent.setup();
    sendOrderMock.mockResolvedValue(
      orderResult({ status: 'timeout', orderNo: '', resultCode: -1, message: '결과 미확인' }),
    );
    renderPanel();

    await user.click(cancelButtons('0000135742')[0]);
    await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));

    const banner = await screen.findByTestId('cancel-result-unknown');
    expect(banner).toHaveTextContent('취소 응답이 늦어지고 있어요');
    expect(banner).toHaveAttribute('role', 'status');
    // 표에서도 카드에서도 사라져야 한다 — 한쪽만 잠기면 모바일에서 두 번 눌린다.
    expect(cancelButtons('0000135742')).toHaveLength(0);
    // 다른 주문의 취소는 여전히 가능하다.
    expect(cancelButtons('0000135801').length).toBeGreaterThan(0);
  });

  it('⑦-a 거부는 사유와 코드를 밝히고 그 버튼을 잠그지 않는다 (다시 시도해도 안전)', async () => {
    const user = userEvent.setup();
    sendOrderMock.mockResolvedValue(
      orderResult({ status: 'rejected', resultCode: -204, message: '취소할 수량이 없습니다' }),
    );
    renderPanel();

    await user.click(cancelButtons('0000135742')[0]);
    await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));

    const banner = await screen.findByTestId('cancel-result-rejected');
    expect(banner).toHaveTextContent('주문 취소가 거부됐어요 · 취소할 수량이 없습니다');
    expect(banner).toHaveTextContent('코드 -204');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(cancelButtons('0000135742').length).toBeGreaterThan(0);
  });
});

describe('AccountPanel — 잔고 표 · 빈 상태 · 계좌', () => {
  it('⑧ 잔고 탭의 평가손익·수익률은 방향색으로 렌더한다', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('tab', { name: '잔고 (2)' }));

    // (98,400 - 91,250) × 120 = +858,000 / +7.84%
    const table = tableOf('account-holdings');
    expect(within(table).getByText('+858,000')).toHaveClass('text-[var(--up)]');
    expect(within(table).getByText('+7.84%')).toHaveClass('text-[var(--up)]');
  });

  it('⑧-b 종목 축이 있으면 5번째 칸은 「평가금액」 헤더 + 현재가 기반 값이다 (⑤)', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('tab', { name: '잔고 (2)' }));

    const table = tableOf('account-holdings');
    expect(within(table).getByRole('columnheader', { name: '평가금액' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: '매입금액' })).toBeNull();

    // 98,400 × 120 = 11,808,000 — 매입금액(91,250 × 120 = 10,950,000)이 아니다.
    const row = within(table).getByText('한미반도체').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('11,808,000')).toBeInTheDocument();
    expect(within(row as HTMLElement).queryByText('10,950,000')).toBeNull();
  });

  it('⑨ 현재가를 모르는 보유 종목의 평가손익은 지어내지 않고 — 로 둔다', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('tab', { name: '잔고 (2)' }));

    const otherRow = within(tableOf('account-holdings')).getByText(OTHER_ISIN).closest('tr');
    expect(otherRow).not.toBeNull();
    expect(within(otherRow as HTMLElement).getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('⑩ 비어 있으면 미체결·잔고 각각의 빈 상태 문구를 보여준다', () => {
    renderPanel({ account: accountState({ hold: [], unf: [] }) });

    expect(screen.getByText('미체결 주문이 없어요')).toBeInTheDocument();
    expect(
      screen.getByText('주문을 넣으면 여기에 표시되고, 여기서 바로 취소할 수 있어요.'),
    ).toBeInTheDocument();
    expect(screen.getByText('보유 종목이 없어요')).toBeInTheDocument();
    expect(screen.getByText('체결된 주문이 있으면 잔고에 반영돼요.')).toBeInTheDocument();
  });

  it('⑪ 계좌번호는 마스킹 없이 전체 표시한다 (D2)', () => {
    renderPanel();
    const select = screen.getByLabelText('계좌');

    expect(select).toHaveValue('12345678-01');
    expect(screen.getByRole('option', { name: '12345678-01 · 위탁종합' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '12345678-02 · CMA' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('****');
  });

  it('⑫ 세션이 준비되지 않으면 취소 버튼을 비활성한다', () => {
    renderPanel({ status: 'reconnecting' });
    for (const cancel of cancelButtons('0000135742')) expect(cancel).toBeDisabled();
  });

  // ----------------------------------------------------------
  // relay 가 채운 종목명 · 취소 키 (2026-09-08 D-02 갱신)
  //
  // 게이트웨이는 잔고·미체결에 이름을 싣지 않는다. relay 가 `stocks.isin` 으로 풀어
  // `name`/`code` 를 실어 준다. 그러나 **취소 키는 ISIN** 이라 `code` 유무는 취소 가능
  // 여부와 무관하다 — 예전의 「코드 없으면 취소 불가」 제약은 폐기됐다.
  // ----------------------------------------------------------

  it('⑬ relay 가 채운 종목명을 잔고·미체결에 표시한다 (ISIN 원문 대신)', () => {
    renderPanel({
      account: accountState({
        hold: [
          { isin: ISIN, qty: 120, sellableQty: 90, avgPrice: 91_250 },
          {
            isin: OTHER_ISIN,
            qty: 200,
            sellableQty: 200,
            avgPrice: 44_100,
            name: '이수페타시스',
            code: '007660',
          },
        ],
        unf: [
          {
            orderNo: '0000135742',
            orgOrderNo: '',
            isin: OTHER_ISIN,
            side: 'B',
            price: 44_000,
            orderQty: 50,
            filledQty: 0,
            unfilledQty: 50,
            orderTime: '093015',
            queuedStatus: '',
            pendingStatus: '',
            board: '',
            pendingCancelSent: false,
            exchange: 'KRX',
            name: '이수페타시스',
            code: '007660',
          },
        ],
      }),
    });

    // 미체결·잔고 양쪽 × 표·카드 두 벌이므로 getAllBy 로 받는다.
    expect(screen.getAllByText('이수페타시스').length).toBeGreaterThan(0);
    expect(screen.queryByText(OTHER_ISIN)).toBeNull();
  });

  it('⑭ 다른 종목의 미체결은 **그 행의 ISIN** 으로 취소된다 (화면에 열린 종목이 아니다)', async () => {
    const user = userEvent.setup();
    renderPanel({
      account: accountState({
        unf: [
          {
            orderNo: '0000199999',
            orgOrderNo: '',
            isin: OTHER_ISIN,
            side: 'S',
            price: 44_000,
            orderQty: 10,
            filledQty: 0,
            unfilledQty: 10,
            orderTime: '093015',
            queuedStatus: '',
            pendingStatus: '',
            board: '',
            pendingCancelSent: false,
            exchange: 'NXT',
            name: '이수페타시스',
            code: '007660',
          },
        ],
      }),
    });

    await user.click(cancelButtons('0000199999')[0]);
    // 확인 다이얼로그에도 **그 행의** 종목명이 떠야 한다(표에도 같은 이름이 있으므로
    // 다이얼로그 안으로 범위를 좁혀서 본다).
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/이수페타시스/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '✕ 주문 취소' }));

    await waitFor(() => expect(sendOrderMock).toHaveBeenCalledTimes(1));
    // 화면에 열린 종목(KR7042700005)이 아니라 그 행의 ISIN 으로 나간다.
    expect(sendOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        isin: OTHER_ISIN,
        exchange: 'NXT',
        orgOrderNo: '0000199999',
        qty: 10,
      }),
    );
  });

  it('⑮ 단축코드를 못 푼 다른 종목 행도 ISIN 으로 취소된다 (버튼을 잠그지 않는다)', async () => {
    const user = userEvent.setup();
    renderPanel({
      account: accountState({
        unf: [
          {
            orderNo: '0000188888',
            orgOrderNo: '',
            isin: OTHER_ISIN,
            side: 'B',
            price: 44_000,
            orderQty: 10,
            filledQty: 0,
            unfilledQty: 10,
            orderTime: '093015',
            queuedStatus: '',
            pendingStatus: '',
            board: '',
            pendingCancelSent: false,
            exchange: 'KRX',
            // name/code 없음 — 마스터에 아직 없는 ISIN
          },
        ],
      }),
    });

    // 이름을 못 풀면 ISIN 원문을 보여 주되, 취소는 막지 않는다.
    expect(screen.getAllByText(OTHER_ISIN).length).toBeGreaterThan(0);
    expect(cancelButtons('0000188888').length).toBeGreaterThan(0);
    // 사실이 아닌 제약을 광고하지 않는다(옛 안내 문구는 폐기됐다).
    expect(screen.queryByText(/그 종목 페이지에서 취소할 수 있어요/)).toBeNull();

    await user.click(cancelButtons('0000188888')[0]);
    await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));
    await waitFor(() => expect(sendOrderMock).toHaveBeenCalledTimes(1));
    expect(sendOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({ isin: OTHER_ISIN, orgOrderNo: '0000188888' }),
    );
  });
});

// ===========================================================================
// Phase 16 Plan 10 — 3표면 공용화 (계좌 전용 모드 · 모바일 카드 행)
// ===========================================================================

describe('AccountPanel — 계좌 전용 모드 (D-21 / My page)', () => {
  /** 종목 축(`code`/`name`/`isin`/`currentPrice`)을 **전부** 뺀 렌더. */
  function renderAccountOnly(over: Partial<AccountPanelProps> = {}) {
    return render(
      <AccountPanel
        selectedAccountNo="12345678-02"
        account={accountState()}
        status="ready"
        {...over}
      />,
    );
  }

  it('⑯ 종목 축 없이도 미체결·잔고가 예외 없이 그려진다', () => {
    expect(() => renderAccountOnly()).not.toThrow();

    expect(unfilledRows()).toHaveLength(3);
    expect(unfilledCards()).toHaveLength(3);
    expect(holdingCards()).toHaveLength(2);
    expect(screen.getByTestId('account-panel')).toHaveAttribute('data-mode', 'account');
  });

  it('⑯-a 계좌 셀렉터가 없고 계좌번호를 전체 표시한다 (S-5 · 세로 반복이 계좌 구분이다)', () => {
    renderAccountOnly();

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByTestId('account-panel-account-no')).toHaveTextContent('12345678-02');
    expect(document.body.textContent).not.toContain('****');
  });

  it('⑯-b 탭이 없고 미체결·잔고가 함께 보인다 (My page 는 둘을 같이 본다)', () => {
    renderAccountOnly();

    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: '미체결' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '잔고' })).toBeInTheDocument();
  });

  /*
    ★ **뒤집힌 계약** (260911-w5h). 종전에는 「카드에 대시가 3개 이상」을 단언했지만, 그것은
      결함의 서술이었다 — 계좌 전용 모드에서는 현재가·평가·손익·손익률을 **하나도 모르므로**
      한 행이 대시 3개로 채워졌고, 「모른다」를 세 번 말하는 줄이 목록의 절반을 먹었다.
      새 계약은 **모르면 줄 자체가 없다**: `account-holding-r3` 가 렌더되지 않고 카드 안에
      대시가 **0개**다. 표(데스크톱)의 대시는 그대로 남는다 — 거기는 열 구조가 고정이라
      칸을 비울 수 없고, 헤더가 그 칸이 무엇인지 이미 말한다.
  */
  /*
    My page 행 → 작업대 (2026-09-27) — `stockHref` 를 넘긴 표면에서만 종목명이 링크가 되고, 모바일 카드 행은
    행 전체가 눌린다(링크 ::after 가 행을 덮고 취소 버튼만 그 위로 올라온다). 넘기지 않으면 DOM 불변.
  */
  it('⑯-z stockHref 가 있으면 미체결·잔고의 표·카드 종목명이 그 종목 링크다 · 취소 버튼은 링크 밖이다', () => {
    const hrefOf = (isin: string) => `/trading?code=${isin.slice(3, 9)}`;
    renderAccountOnly({ stockHref: hrefOf });

    const rows = [...unfilledRows(), ...unfilledCards(), ...holdingCards()];
    const holdingTableRows = Array.from(
      tableOf('account-holdings').querySelectorAll('tbody tr'),
    ) as HTMLElement[];
    for (const row of [...rows, ...holdingTableRows]) {
      const links = row.querySelectorAll('a[data-slot="account-stock-link"]');
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('href')).toMatch(/^\/trading\?code=[0-9A-Z]{6}$/);
      // 취소 버튼이 링크 안에 들어가면 누를 때 이동까지 한다.
      expect(links[0].querySelector('button')).toBeNull();
    }
    // 모바일 카드 행은 행 전체가 눌리는 자리다(stretched link).
    for (const card of [...unfilledCards(), ...holdingCards()]) {
      expect(card.className).toContain('relative');
    }
  });

  it('⑯-y stockHref 가 없으면(다른 표면) 행에 종목 링크가 없다 · null 을 돌려주면 그 행만 링크가 없다', () => {
    const { unmount } = renderAccountOnly();
    expect(document.querySelectorAll('a[data-slot="account-stock-link"]')).toHaveLength(0);
    unmount();

    renderAccountOnly({ stockHref: () => null });
    expect(document.querySelectorAll('a[data-slot="account-stock-link"]')).toHaveLength(0);
  });

  /*
    22-REVIEW WR-04 — `stockHref` 와 `onSelectUnfilled` 를 같이 넘기면 **선택이 우선**이다. 미체결 행에 링크를
    만들면 카드에서는 선택 `<button>` 안에 `<a>` 가 들어가고(interactive-in-interactive), 링크 ::after 가 행을
    덮어 행을 누를 때마다 선택 대신 페이지 이동이 일어난다. 잔고 행은 선택 대상이 아니므로 링크가 그대로다.
  */
  it('⑯-x stockHref + onSelectUnfilled 면 미체결 행에는 링크가 없고(선택 우선) 잔고 행 링크는 남는다', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderAccountOnly({
      stockHref: (isin: string) => `/trading?code=${isin.slice(3, 9)}`,
      onSelectUnfilled: onSelect,
    });

    for (const row of [...unfilledRows(), ...unfilledCards()]) {
      expect(row.querySelectorAll('a[data-slot="account-stock-link"]')).toHaveLength(0);
      for (const btn of Array.from(row.querySelectorAll('button'))) {
        expect(btn.querySelector('a')).toBeNull();
      }
    }
    // 링크가 없으니 카드 행을 덮는 stretched link 의 기준(relative)도 없다.
    for (const card of unfilledCards()) {
      expect(card.className).not.toContain('relative');
    }
    // 잔고 행(표·카드)은 선택과 무관하므로 링크가 그대로다.
    const holdingTableRows = Array.from(
      tableOf('account-holdings').querySelectorAll('tbody tr'),
    ) as HTMLElement[];
    for (const row of [...holdingTableRows, ...holdingCards()]) {
      expect(row.querySelectorAll('a[data-slot="account-stock-link"]')).toHaveLength(1);
    }
    // 카드 종목명을 누르면 선택이 한 번 올라간다(이동 없음).
    const enabled = unfilledCards()
      .map((card) => card.querySelector<HTMLButtonElement>('[data-slot="account-unfilled-select"]'))
      .find((btn): btn is HTMLButtonElement => btn !== null && !btn.disabled);
    expect(enabled).toBeDefined();
    await user.click(enabled!);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('⑯-c 현재가를 모르면 셋째 줄 자체가 없다 — 카드에 대시가 0개다 (⑤)', () => {
    renderAccountOnly();

    for (const card of holdingCards()) {
      expect(card.querySelector('[data-slot="account-holding-r3"]')).toBeNull();
      expect(within(card).queryAllByText('—')).toHaveLength(0);
      // 대신 언제나 알 수 있는 값(매입금액·수량·평단)은 그대로 있다.
      expect(card.querySelector('[data-slot="account-holding-r1"]')).not.toBeNull();
      expect(card.querySelector('[data-slot="account-holding-r2"]')).not.toBeNull();
    }
    // 표에는 여전히 대시가 있다 — 열 구조가 고정이라 칸을 비울 수 없다(⑯-g 가 잠근다).
    expect(within(tableOf('account-holdings')).getAllByText('—').length).toBeGreaterThan(0);
  });

  it('⑯-e 5번째 칸은 「매입금액」 헤더이고 셀이 보유수량 × 평단가다 (⑤ 예외)', () => {
    renderAccountOnly();

    const table = tableOf('account-holdings');
    expect(within(table).getByRole('columnheader', { name: '매입금액' })).toBeInTheDocument();
    // 헤더와 셀은 같은 분기를 읽는다 — 「평가금액」 문구가 남아 있으면 안 된다.
    expect(within(table).queryByRole('columnheader', { name: '평가금액' })).toBeNull();

    // 120 × 91,250 = 10,950,000 / 200 × 44,100 = 8,820,000 — 대시가 아니다.
    expect(within(table).getByText('10,950,000')).toBeInTheDocument();
    expect(within(table).getByText('8,820,000')).toBeInTheDocument();
  });

  it('⑯-f 모바일 카드 r1 의 오른쪽 굵은 자리가 표와 **같은 숫자**다 (두 뷰가 갈리지 않는다)', () => {
    renderAccountOnly();

    const [first, second] = holdingCards();
    const r1 = (card: HTMLElement) =>
      card.querySelector('[data-slot="account-holding-r1"]') as HTMLElement;

    expect(r1(first!)).toHaveTextContent('10,950,000');
    expect(r1(second!)).toHaveTextContent('8,820,000');
    /*
      ★ 카드 행에는 라벨 글자가 없다 (260911-w5h) — 오른쪽 굵은 자리가 곧 그 뜻이고,
        세 목록이 같은 자리를 같은 규칙으로 쓴다. 표는 헤더가 그 일을 하므로 라벨이 남는다.
    */
    expect(within(first!).queryByText('매입')).toBeNull();
    expect(within(first!).queryByText('평가')).toBeNull();
  });

  /*
    ★ **`stockScoped` 가 카드로 새지 않았다는 증거.** 종목 축이 있는 모드에서도 카드 r1 의
      오른쪽 굵은 자리는 **매입금액**이다. 한 목록 안에서 같은 자리가 모드에 따라 두 의미를
      가지면 그 목록은 읽을 수 없다. 평가금액은 r3 에 따로 있다.
  */
  it('⑯-h 종목 축이 있어도 카드 r1 금액은 평가금액이 아니라 **매입금액**이다', () => {
    renderPanel(); // 종목 축 있음(code/isin/currentPrice 주입)

    const card = holdingCards()[0]!;
    const r1 = card.querySelector('[data-slot="account-holding-r1"]') as HTMLElement;
    // 120 × 91,250 = 10,950,000 (매입) — 120 × 98,400 = 11,808,000 (평가) 이 아니다.
    expect(r1).toHaveTextContent('10,950,000');
    expect(r1).not.toHaveTextContent('11,808,000');

    // 평가금액은 셋째 줄에 있다 — 현재가를 아는 행이므로 그 줄이 생긴다.
    const r3 = card.querySelector('[data-slot="account-holding-r3"]') as HTMLElement;
    expect(r3).not.toBeNull();
    expect(r3).toHaveTextContent('11,808,000');

    // 데스크톱 표의 `stockScoped` 분기는 그대로다 — 5번째 칸 헤더가 「평가금액」이다.
    expect(
      within(tableOf('account-holdings')).getByRole('columnheader', { name: '평가금액' }),
    ).toBeInTheDocument();
  });

  it('⑯-g 매입금액을 채워도 평가손익·수익률은 여전히 — 다 (손익은 지어내지 않는다)', () => {
    renderAccountOnly();

    const table = tableOf('account-holdings');
    const row = within(table).getByText(ISIN).closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement).getAllByRole('cell');
    // 종목 · 보유 · 매도가능 · 평단가 · 매입금액 · 평가손익 · 수익률
    expect(cells).toHaveLength(7);
    expect(cells[4]).toHaveTextContent('10,950,000');
    expect(cells[5]).toHaveTextContent('—');
    expect(cells[6]).toHaveTextContent('—');
  });

  it('⑯-d 취소는 계좌 전용 모드에서도 그 행의 ISIN 으로 나간다', async () => {
    const user = userEvent.setup();
    renderAccountOnly();

    await user.click(cancelButtons('0000135742')[0]);
    await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));

    await waitFor(() => expect(sendOrderMock).toHaveBeenCalledTimes(1));
    expect(sendOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'cancel', isin: ISIN, accountNo: '12345678-02' }),
    );
  });
});

describe('P32 hideAccountHeader (D-22 · S7′)', () => {
  function renderAccountOnly(over: Partial<AccountPanelProps> = {}) {
    return render(
      <AccountPanel
        selectedAccountNo="12345678-02"
        accountName="위탁종합"
        account={accountState()}
        status="ready"
        {...over}
      />,
    );
  }

  it('계좌 전용 + hideAccountHeader → 머리 줄(「계좌 · 번호 · 상품명」) 없음 · 미체결 · 잔고는 그대로', () => {
    renderAccountOnly({ hideAccountHeader: true });

    expect(screen.queryByTestId('account-panel-account-no')).toBeNull();
    expect(screen.queryByTestId('account-panel-account-name')).toBeNull();
    expect(screen.queryByText('계좌')).toBeNull();
    expect(screen.getByTestId('account-panel')).toHaveAttribute('data-mode', 'account');
    expect(screen.getByRole('heading', { name: '미체결' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '잔고' })).toBeInTheDocument();
    expect(unfilledCards()).toHaveLength(3);
    expect(holdingCards()).toHaveLength(2);
  });

  it('계좌 전용 + hideAccountHeader · account null(목록 밖 계좌) → 미체결 · 잔고 모두 기존 빈 문구', () => {
    renderAccountOnly({ hideAccountHeader: true, account: null });

    expect(screen.queryByTestId('account-panel-account-no')).toBeNull();
    expect(screen.getByText('미체결 주문이 없어요')).toBeInTheDocument();
    expect(screen.getByText('보유 종목이 없어요')).toBeInTheDocument();
  });

  it('prop 없으면 계좌 전용 머리 줄 그대로(다른 표면 무변경)', () => {
    renderAccountOnly();

    expect(screen.getByTestId('account-panel-account-no')).toHaveTextContent('12345678-02');
    expect(screen.getByTestId('account-panel-account-name')).toHaveTextContent('위탁종합');
  });

  it('종목 축 + hideAccountHeader → 무시된다(계좌 셀렉터 유지)', () => {
    renderPanel({ hideAccountHeader: true });

    expect(screen.getByRole('combobox')).toBeInTheDocument();
    expect(screen.getByText('계좌')).toBeInTheDocument();
  });
});

describe('AccountPanel — 모바일 2줄 카드 행 (UI-SPEC C7 / R6)', () => {
  /**
   * ★ 이 케이스가 잠그는 것은 「보기」가 아니라 **잘림**이다.
   *   카드 행에서 신축 가능한 항목이 둘 이상이면 긴 종목명이 숫자를 밀어내고,
   *   `min-w-0` 이 없으면 콘텐츠 최소폭 아래로 줄지 않아 가로로 넘친다.
   *   실측 폭 단언은 E2E(`orderbook.spec.ts`)가 맡고, 여기서는 그 전제인
   *   **클래스 구성**을 잠근다(jsdom 에는 레이아웃이 없다).
   */
  it('⑰ 각 줄의 신축은 왼쪽 하나뿐이고 나머지는 flex-none 이다 (260911-w5h 문법)', () => {
    renderPanel();

    const check = (card: HTMLElement, expectedLines: number) => {
      const lines = Array.from(card.children) as HTMLElement[];
      expect(lines).toHaveLength(expectedLines);
      for (const line of lines) {
        expect(line.className).toContain('min-w-0');
        const growers = Array.from(line.children).filter((el) =>
          el.className.includes('flex-1'),
        );
        // 신축은 0개 또는 1개뿐이고, 있으면 **그 줄의 첫 자식**(= 왼쪽)이다.
        expect(growers.length).toBeLessThanOrEqual(1);
        if (growers.length === 1) expect(growers[0]).toBe(line.children[0]);
        for (const grower of growers) {
          expect(grower.className).toContain('min-w-0');
          expect(grower.className).toContain('truncate');
        }
        // 신축이 아닌 항목은 전부 flex-none 이어야 밀려나지 않는다.
        for (const child of Array.from(line.children)) {
          if (child.className.includes('flex-1')) continue;
          expect(child.className).toContain('flex-none');
        }
      }
      // r1 의 신축은 반드시 종목명이다.
      const r1 = lines[0]!;
      expect((r1.children[0] as HTMLElement).textContent).toContain('한미반도체');
    };

    // 미체결 2줄 / 잔고는 현재가를 아는 행이라 3줄.
    check(unfilledCards()[0]!, 2);
    check(holdingCards()[0]!, 3);
  });

  it('⑰-a 카드 행이 줄별로 정해진 값을 담고, 주문번호는 **카드에 없고 표에 있다**', () => {
    renderPanel();

    const card = unfilledCards()[0]!;
    const r1 = card.querySelector('[data-slot="account-unfilled-r1"]') as HTMLElement;
    const r2 = card.querySelector('[data-slot="account-unfilled-r2"]') as HTMLElement;

    // r1 — 종목명 + 구분 태그 … (우) 주문가
    expect(r1).toHaveTextContent('한미반도체');
    expect(r1).toHaveTextContent('▲ 매수');
    expect(r1).toHaveTextContent('98,000');
    // r2 — 미체결 수량 … (우) 취소
    expect(r2).toHaveTextContent('미체결');
    expect(r2).toHaveTextContent('30');
    expect(r2).toHaveTextContent('50');
    expect(within(r2).getByRole('button', { name: '주문번호 0000135742 취소' })).toBeVisible();

    /*
      ★ 주문번호 **문자열**이 카드 행에 없다 (260911-w5h · T-w5h-02). 사용자가 읽고 행동에
        쓰는 값이 아니고(취소는 버튼이 한다), 좁은 화면의 노출 표면도 함께 줄어든다.
        식별은 취소 버튼의 접근성 이름이 계속 한다 — 바로 위 단언이 그것이다.
      ★ 데스크톱 표에는 **남는다** — 거기서는 주문번호가 열 하나다.
    */
    expect(card).not.toHaveTextContent('0000135742');
    expect(within(tableOf('account-unfilled')).getByText('0000135742')).toBeInTheDocument();

    const hold = holdingCards()[0]!;
    expect(hold.querySelector('[data-slot="account-holding-r1"]')).toHaveTextContent('한미반도체');
    expect(hold.querySelector('[data-slot="account-holding-r2"]')).toHaveTextContent('120'); // 수량
    expect(hold.querySelector('[data-slot="account-holding-r2"]')).toHaveTextContent('90'); // 매도가능
    expect(hold.querySelector('[data-slot="account-holding-r2"]')).toHaveTextContent('91,250'); // 평단
    expect(hold.querySelector('[data-slot="account-holding-r3"]')).toHaveTextContent('98,400'); // 현재
    expect(hold.querySelector('[data-slot="account-holding-r3"]')).toHaveTextContent('+858,000');
  });

  it('⑰-b 출처 태그는 **표에만** 남는다 (카드에서는 모든 행이 같은 값이라 정보가 0 이다)', () => {
    const { unmount } = renderPanel();
    expect(document.querySelectorAll('[data-slot="account-origin-tag"]')).toHaveLength(0);
    unmount();

    renderPanel({ originTag: '상따' });
    // 미체결 3행 × **표 한 벌**뿐이다(카드 행에서 걷었다 — 260911-w5h).
    expect(document.querySelectorAll('[data-slot="account-origin-tag"]')).toHaveLength(3);
    for (const card of unfilledCards()) {
      expect(card.querySelector('[data-slot="account-origin-tag"]')).toBeNull();
    }
    expect(
      tableOf('account-unfilled').querySelectorAll('[data-slot="account-origin-tag"]'),
    ).toHaveLength(3);
  });
});

/**
 * Phase 17 Plan 09 Task 1 — 미체결 표식 (TRADE-04 · D-13).
 *
 * 잠그는 것은 **표식 문자열을 만드는 자리가 저장소에 하나뿐**이라는 사실이다.
 * 규칙표는 `packages/shared` 의 `sideDisplayText` 가 소유하고(C# `NotificationHub` 정본),
 * 이 파일은 그 결과가 화면에 그대로 닿는지만 본다 — 여기에 접미 규칙을 다시 적으면
 * 규칙이 두 벌이 되고, 둘이 갈릴 때 어느 쪽이 맞는지 아무도 모른다.
 *
 * ★ 접미는 **배타가 아니라 누적**이다 (C# `NotificationHub.cs:172` — 세 `if` 가 연달아
 *   적용된다). Q-ID 이면서 접수대기인 행은 `매수QP` 다. 하나만 붙이면 같은 주문이
 *   WinForms 와 웹에서 다르게 보인다.
 */
describe('AccountPanel — 미체결 표식 (17-09 / D-13)', () => {
  it('⑱ 주문번호가 Q-ID 인 매수 행은 예약 접미를 단다', () => {
    renderPanel({ account: withUnfilled([unf({ orderNo: 'Q091533123', side: 'B' })]) });
    expect(sideTexts()).toEqual(['▲ 매수Q']);
    expect(sideTexts('card')).toEqual(['▲ 매수Q']);
  });

  it('⑲ 접수대기 문구가 있는 매도 행은 접수대기 접미를 단다 (문구 내용은 보지 않는다)', () => {
    renderPanel({
      account: withUnfilled([
        unf({ orderNo: '0000135801', side: 'S', pendingStatus: '증권사 보관 · 09:00 처리' }),
      ]),
    });
    expect(sideTexts()).toEqual(['▼ 매도P']);
  });

  it('⑳ 시간외종가 보드 행은 종가 접미를 단다', () => {
    renderPanel({ account: withUnfilled([unf({ board: 'G2' })]) });
    expect(sideTexts()).toEqual(['▲ 매수/종가']);
  });

  it('㉑ 셋 다 아닌 행은 종전과 같다 — 없는 형태를 지어내지 않는다', () => {
    renderPanel({
      account: withUnfilled([unf({ side: 'B' }), unf({ orderNo: '0000135801', side: 'S' })]),
    });
    expect(sideTexts()).toEqual(['▲ 매수', '▼ 매도']);
  });

  it('㉒ 세 조건이 겹치면 접미가 **누적**된다 (C# 정본 — 배타가 아니다)', () => {
    renderPanel({
      account: withUnfilled([
        unf({ orderNo: 'Q091533123', pendingStatus: '취소 보관 · 09:00 확정', board: 'G3' }),
      ]),
    });
    expect(sideTexts()).toEqual(['▲ 매수QP/종가']);
  });
});

/**
 * Phase 17 Plan 09 Task 2 — 취소보관 행 (TRADE-04 · D-14).
 *
 * 서버가 **이미 취소를 보낸** 행(원장 `'X'`)에 취소 버튼을 남겨 두면, 사용자는 그것을 눌러
 * 서버의 `R` 응답을 받고 **첫 취소의 성패를 오해한다**. 그래서 버튼을 감춘다.
 *
 * ★ 판정 근거는 `pendingCancelSent` **bool 하나**다. `pendingStatus` 문구를 비교하면
 *   서버가 문구를 바꾸는 순간 조용히 틀어진다 (gh-trade 교훈 24 · Pitfall 6).
 * ★ 버튼이 그냥 사라지면 사용자는 버그로 읽는다 — 서버 문구를 **그대로** 보조 줄에 남겨
 *   왜 취소할 수 없는지가 보이게 한다.
 */
describe('AccountPanel — 취소보관 행 (17-09 / D-14)', () => {
  const HELD = '취소 보관 · 09:00 확정';

  it('㉓ 취소보관 행은 글자가 회색이다 (표·카드 두 벌 모두)', () => {
    renderPanel({
      account: withUnfilled([unf({ pendingStatus: HELD, pendingCancelSent: true })]),
    });
    expect(unfilledRows()[0]!.className).toContain('text-[var(--muted-fg)]');
    expect(unfilledCards()[0]!.className).toContain('text-[var(--muted-fg)]');
    // 방향색도 함께 죽는다 — 매수/매도 색만 살아 있으면 그 행은 회색으로 읽히지 않는다.
    const side = unfilledRows()[0]!.querySelector('[data-slot="account-unfilled-side"]')!;
    expect(side.className).toContain('text-[var(--muted-fg)]');
    expect(side.className).not.toContain('text-[var(--up)]');
  });

  it('㉔ 미체결 잔량이 남아 있어도 취소보관 행에는 취소 버튼이 없다', () => {
    renderPanel({
      account: withUnfilled([
        unf({ orderNo: 'Q091533123', unfilledQty: 30, pendingStatus: HELD, pendingCancelSent: true }),
      ]),
    });
    expect(cancelButtons('Q091533123')).toHaveLength(0);
  });

  it('㉕ 취소보관이 아니고 잔량이 있으면 종전대로 취소할 수 있다', () => {
    renderPanel({
      account: withUnfilled([unf({ unfilledQty: 30, pendingCancelSent: false })]),
    });
    expect(cancelButtons('0000135742').length).toBeGreaterThan(0);
  });

  it('㉖ 같은 접수대기 문구라도 bool 이 다르면 판정이 갈린다 — 문구를 보지 않는다', () => {
    renderPanel({
      account: withUnfilled([
        unf({ orderNo: '0000135742', pendingStatus: HELD, pendingCancelSent: true }),
        unf({ orderNo: '0000135801', pendingStatus: HELD, pendingCancelSent: false }),
      ]),
    });
    expect(cancelButtons('0000135742')).toHaveLength(0);
    expect(cancelButtons('0000135801').length).toBeGreaterThan(0);
  });

  it('㉗ 회색 행에 서버 접수대기 문구가 **그대로** 보인다 (버튼이 사라진 이유)', () => {
    renderPanel({
      account: withUnfilled([unf({ pendingStatus: HELD, pendingCancelSent: true })]),
    });
    expect(unfilledRows()[0]!).toHaveTextContent(HELD);
    expect(unfilledCards()[0]!).toHaveTextContent(HELD);
  });
});

/**
 * Phase 17 Plan 09 Task 3 — 예약·접수대기 서버 문구 표시 (TRADE-04 · D-07).
 *
 * ★ **표시만** 한다. 「대기」·「발사중」·「완료」 같은 상태 단어를 클라가 지어내면 서버가
 *   아는 사실과 화면이 갈리고, 사용자는 갈린 쪽을 보고 주문을 낸다. 서버 문자열이
 *   **한 글자도 달라지지 않고** 닿는지만 본다.
 * ★ 두 값이 모두 빈 행(대다수)에는 아무 자리도 만들지 않는다 — 빈 보조 줄을 붙이면
 *   표가 통째로 두꺼워진다.
 */
describe('AccountPanel — 예약·접수대기 서버 문구 (17-09 / D-07)', () => {
  const QUEUED = '발사완료 미발주 3주';
  const PENDING = '증권사 보관 · 09:00 처리';

  function noteTexts(): string[] {
    return Array.from(
      unfilledRows()[0]!.querySelectorAll('[data-slot="account-unfilled-note"]'),
    ).map((el) => el.textContent ?? '');
  }

  it('㉘ 예약 상태 문구가 **그대로** 보인다 (가공 없음)', () => {
    renderPanel({
      account: withUnfilled([unf({ orderNo: 'Q091533123', queuedStatus: QUEUED })]),
    });
    expect(noteTexts()).toEqual([QUEUED]);
  });

  it('㉙ 접수대기 문구가 **그대로** 보인다', () => {
    renderPanel({ account: withUnfilled([unf({ pendingStatus: PENDING })]) });
    expect(noteTexts()).toEqual([PENDING]);
  });

  it('㉚ 둘 다 있으면 둘 다 보인다 — 예약 먼저, 접수대기 다음', () => {
    renderPanel({
      account: withUnfilled([
        unf({ orderNo: 'Q091533123', queuedStatus: QUEUED, pendingStatus: PENDING }),
      ]),
    });
    expect(noteTexts()).toEqual([QUEUED, PENDING]);
  });

  it('㉛ 두 값이 모두 빈 행에는 보조 표시가 붙지 않는다 (표가 두꺼워지지 않는다)', () => {
    renderPanel({ account: withUnfilled([unf()]) });
    expect(document.querySelectorAll('[data-slot="account-unfilled-note"]')).toHaveLength(0);
  });

  it('㉜ 픽스처 3행(전부 빈 값)에도 보조 줄이 하나도 없다 — 어제의 표 그대로다', () => {
    renderPanel();
    expect(document.querySelectorAll('[data-slot="account-unfilled-note"]')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 18-09 — 미체결 행 선택 (D-21 · TRADE-09)
// ---------------------------------------------------------------------------

describe('AccountPanel — 미체결 행 선택 (18-09 / D-21)', () => {
  const ROW_TITLE = '행을 누르면 수동주문 폼에서 정정·취소할 수 있어요';

  /** 표 트리의 n번째 행의 선택 버튼(첫 셀). 카드 트리에도 같은 버튼이 있으므로 표로 좁힌다. */
  function selectButtonOf(row: HTMLElement): HTMLElement {
    const btn = row.querySelector<HTMLElement>('[data-slot="account-unfilled-select"]');
    if (btn === null) throw new Error('선택 버튼이 없습니다');
    return btn;
  }

  /** 선택을 소유하는 상위 — 재선택이면 해제한다(토글은 소유자의 몫). */
  function Owner({ onSelect }: { onSelect: (row: RelayUnfilled) => void }) {
    const [sel, setSel] = React.useState<string | null>(null);
    return (
      <AccountPanel
        {...baseProps({ code: undefined, name: undefined, isin: undefined, currentPrice: undefined })}
        selectedOrderNo={sel}
        onSelectUnfilled={(row) => {
          onSelect(row);
          setSel((prev) => (prev === row.orderNo ? null : row.orderNo));
        }}
      />
    );
  }

  it('㉝ onSelectUnfilled 가 없으면 기존과 DOM 이 같다 — 선택 시맨틱·행 title 이 하나도 없다', () => {
    const a = renderPanel();
    const html = a.container.innerHTML;
    a.unmount();
    // selectedOrderNo 만 주고 콜백이 없으면 선택 UI 는 켜지지 않는다(콜백이 스위치다).
    const b = renderPanel({ selectedOrderNo: '0000135742' });
    expect(b.container.innerHTML).toBe(html);
    expect(document.querySelectorAll('[aria-pressed]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-slot="account-unfilled-select"]')).toHaveLength(0);
    for (const row of unfilledRows()) {
      expect(row).not.toHaveAttribute('title');
      expect(row).not.toHaveAttribute('tabindex');
    }
  });

  it('㉞ 행을 클릭하면 onSelectUnfilled(그 행) 이 1회 불린다', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderPanel({ onSelectUnfilled: onSelect });
    await user.click(unfilledRows()[1]!.querySelectorAll('td')[3]!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ orderNo: '0000135801', isin: ISIN });
  });

  it('㉞-a 행 안의 취소 버튼을 눌러도 행 선택은 일어나지 않는다', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderPanel({ onSelectUnfilled: onSelect });
    await user.click(within(unfilledRows()[0]!).getByRole('button', { name: '주문번호 0000135742 취소' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('㉟ 선택된 행은 accent 강조 + aria-pressed="true" 다 (나머지는 false)', () => {
    renderPanel({ onSelectUnfilled: vi.fn(), selectedOrderNo: '0000135801' });
    const [r0, r1] = unfilledRows();
    expect(selectButtonOf(r1!)).toHaveAttribute('aria-pressed', 'true');
    expect(selectButtonOf(r0!)).toHaveAttribute('aria-pressed', 'false');
    expect(r1!.className).toContain('bg-[var(--accent)]');
    expect(r0!.className).not.toContain('bg-[var(--accent)]');
    expect(r1).toHaveAttribute('data-selected', 'true');
  });

  it('㊱ 주문번호가 빈 행(접수 전)은 선택·취소 모두 disabled 이고 title 이 사유를 말한다', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderPanel({
      onSelectUnfilled: onSelect,
      account: withUnfilled([unf({ orderNo: '', unfilledQty: 30 })]),
    });
    const row = unfilledRows()[0]!;
    const sel = selectButtonOf(row);
    expect(sel).toBeDisabled();
    expect(row).toHaveAttribute('title', '접수 전(주문번호 없음)은 선택할 수 없어요');
    const cancel = within(row).getByRole('button', { name: /취소$/ });
    expect(cancel).toBeDisabled();
    expect(cancel).toHaveAttribute('title', '접수 전(주문번호 없음)은 취소할 수 없어요');
    await user.click(row.querySelectorAll('td')[3]!);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('㊲ 취소보관 행은 회색 + 취소 버튼 없음 + 선택 disabled 다 (판정은 bool 하나)', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderPanel({
      onSelectUnfilled: onSelect,
      account: withUnfilled([
        unf({ orderNo: '0000200001', pendingStatus: '취소 보관', pendingCancelSent: true }),
      ]),
    });
    const row = unfilledRows()[0]!;
    expect(row.className).toContain('text-[var(--muted-fg)]');
    expect(cancelButtons('0000200001')).toHaveLength(0);
    expect(selectButtonOf(row)).toBeDisabled();
    expect(row).toHaveAttribute('title', '취소가 이미 나간 주문이에요');
    await user.click(row.querySelectorAll('td')[3]!);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('㊳ Enter / Space 로 선택이 토글된다', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Owner onSelect={onSelect} />);
    const btn = selectButtonOf(unfilledRows()[0]!);
    btn.focus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(selectButtonOf(unfilledRows()[0]!)).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(selectButtonOf(unfilledRows()[0]!)).toHaveAttribute('aria-pressed', 'false');
  });

  it('㊴ 선택 가능한 행의 title 은 「행을 누르면 수동주문 폼에서 정정·취소할 수 있어요」 다', () => {
    renderPanel({ onSelectUnfilled: vi.fn() });
    const rows = unfilledRows();
    expect(rows[0]).toHaveAttribute('title', ROW_TITLE);
    expect(rows[1]).toHaveAttribute('title', ROW_TITLE);
    // 카드 행도 같은 문법이다 — 두 트리가 갈리지 않는다.
    expect(unfilledCards()[0]).toHaveAttribute('title', ROW_TITLE);
  });
});

describe('AccountPanel — 임베드 stock 스코프 (quick-260923-onn · 목업 ②A)', () => {
  const embedBase = (over: Partial<AccountPanelProps> = {}): AccountPanelProps =>
    baseProps({
      accounts: undefined,
      onAccountChange: undefined,
      code: undefined,
      name: undefined,
      isin: undefined,
      currentPrice: undefined,
      ...over,
    });

  const root = () => screen.getByTestId('account-panel');
  const headers = () =>
    Array.from(root().querySelectorAll('th')).map((th) => th.textContent ?? '');
  const rows = () =>
    Array.from(root().querySelectorAll<HTMLElement>('[data-slot="account-embed-unfilled-row"]'));

  it('미체결 stock: 5열(구분 · 주문가 · 주문/미체결 · 주문No · 취소) · 종목/거래소 셀 없음', () => {
    render(<AccountPanel {...embedBase({ section: 'unfilled', embedScope: 'stock' })} />);
    expect(root()).toHaveAttribute('data-mode', 'embed');
    expect(root()).toHaveAttribute('data-section', 'unfilled');
    expect(root()).toHaveAttribute('data-scope', 'stock');
    expect(headers()).toEqual(['구분', '주문가', '주문/미체결', '주문No', '취소']);
    const lastTh = root().querySelectorAll('th')[4]!;
    expect(lastTh.querySelector('.sr-only')?.textContent).toBe('취소');
    expect(root().querySelectorAll('[data-slot="account-embed-name"]')).toHaveLength(0);
    for (const row of rows()) expect(row.querySelectorAll('td')).toHaveLength(5);
  });

  it('미체결 stock: 첫 셀 선택 핸들이 방향 태그를 감싸고 · 선택 행 aria-pressed · 접수대기 문구 · 출처 배지', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <AccountPanel
        {...embedBase({
          section: 'unfilled',
          embedScope: 'stock',
          account: withUnfilled([
            unf({ orderNo: '0000000001' }),
            unf({ orderNo: '0000000002', side: 'S', pendingStatus: '증권사 보관 · 09:00 처리' }),
          ]),
        })}
        selectedOrderNo="0000000001"
        onSelectUnfilled={onSelect}
        originOf={() => '상따'}
      />,
    );
    const [first, second] = rows();
    const handle = first!.querySelector('td')!.querySelector('[data-slot="account-unfilled-select"]');
    expect(handle).not.toBeNull();
    expect(handle!.querySelector('[data-slot="account-unfilled-side"]')).not.toBeNull();
    expect(handle).toHaveAttribute('aria-pressed', 'true');
    expect(
      second!.querySelector('td')!.querySelector('[data-slot="account-unfilled-select"]'),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(second!.querySelector('td')!.querySelector('[data-slot="account-unfilled-note"]')?.textContent).toContain(
      '증권사 보관',
    );
    expect(first!.querySelector('td')!.querySelector('[data-slot="account-origin-badge"]')?.textContent).toBe('상따');
    await user.click(second!.querySelectorAll('td')[1]!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ orderNo: '0000000002' });
  });

  it('잔고 stock: 6열(수량 · 매도가능 · 평단 · 현재가 · 평가손익 · 손익률)', () => {
    render(<AccountPanel {...embedBase({ section: 'holdings', embedScope: 'stock' })} />);
    expect(root()).toHaveAttribute('data-scope', 'stock');
    expect(headers()).toEqual(['수량', '매도가능', '평단', '현재가', '평가손익', '손익률']);
    expect(root().querySelectorAll('[data-slot="account-embed-name"]')).toHaveLength(0);
  });

  it('embedEmptyTitle — 그 문구만, 보조 문장 없음', () => {
    render(
      <AccountPanel
        {...embedBase({
          section: 'unfilled',
          embedScope: 'stock',
          embedEmptyTitle: '이 종목의 미체결이 없어요',
          account: withUnfilled([]),
        })}
      />,
    );
    expect(screen.getByText('이 종목의 미체결이 없어요')).toBeInTheDocument();
    expect(root().querySelectorAll('p')).toHaveLength(1);
    expect(screen.queryByText('미체결 주문이 없어요')).toBeNull();
  });

  it('기본(embedScope 미지정)은 종전 — 첫 th 가 「종목」 · data-scope="account" · 빈 상태 보조 문장 유지', () => {
    const { unmount } = render(<AccountPanel {...embedBase({ section: 'unfilled' })} />);
    expect(root()).toHaveAttribute('data-scope', 'account');
    expect(headers()[0]).toBe('종목');
    expect(headers()).toHaveLength(7);
    unmount();
    render(<AccountPanel {...embedBase({ section: 'unfilled', account: withUnfilled([]) })} />);
    expect(screen.getByText('미체결 주문이 없어요')).toBeInTheDocument();
    expect(root().querySelectorAll('p')).toHaveLength(2);
  });
});

describe('AccountPanel — 미체결 VI 자동주문 (quick-261112-w2q · 목업 B)', () => {
  const embedBase = (over: Partial<AccountPanelProps> = {}): AccountPanelProps =>
    baseProps({
      accounts: undefined,
      onAccountChange: undefined,
      code: undefined,
      name: undefined,
      isin: undefined,
      currentPrice: undefined,
      section: 'unfilled',
      ...over,
    });

  const root = () => screen.getByTestId('account-panel');
  const rowOf = (orderNo: string) =>
    Array.from(
      root().querySelectorAll<HTMLElement>('[data-slot="account-embed-unfilled-row"]'),
    ).find((tr) => (tr.textContent ?? '').includes(orderNo))!;
  const badgesOf = (tr: HTMLElement) =>
    Array.from(tr.querySelectorAll<HTMLElement>('[data-slot="account-origin-badge"]'));

  /** [vi · limit_chaser · manual · null · 키 없음(옛 relay)] — 주문번호로 행을 찾는다. */
  const mixed = () =>
    withUnfilled([
      unf({ orderNo: '0000000001', origin: 'vi' }),
      unf({ orderNo: '0000000002', origin: 'limit_chaser' }),
      unf({ orderNo: '0000000003', origin: 'manual' }),
      unf({ orderNo: '0000000004', origin: null }),
      unf({ orderNo: '0000000005' }),
    ]);

  it('unfilledOriginOf — origin 이 vi 인 행만 「VI」, 나머지 · 키 없음은 undefined', () => {
    expect(unfilledOriginOf(unf({ origin: 'vi' }))).toBe('VI');
    expect(unfilledOriginOf(unf({ origin: 'limit_chaser' }))).toBeUndefined();
    expect(unfilledOriginOf(unf({ origin: 'manual' }))).toBeUndefined();
    expect(unfilledOriginOf(unf({ origin: null }))).toBeUndefined();
    expect(unfilledOriginOf(unf())).toBeUndefined();
  });

  it('카드 탭(stock): VI 행만 첫 셀에 주황 「VI」 배지(title) + 연주황 행 · 나머지 4행은 그대로', () => {
    render(
      <AccountPanel
        {...embedBase({ embedScope: 'stock', account: mixed() })}
        originOf={unfilledOriginOf}
      />,
    );
    const viRow = rowOf('0000000001');
    const badge = viRow.querySelector('td')!.querySelector<HTMLElement>('[data-slot="account-origin-badge"]')!;
    expect(badge.textContent).toBe('VI');
    expect(badge).toHaveAttribute('title', 'VI 자동주문');
    expect(badge.className).toContain('text-[var(--vi)]');
    expect(badge.className).toContain('bg-[var(--vi-bg)]');
    expect(badge.className).toContain('font-bold');
    expect(viRow.className).toContain('bg-[var(--vi-bg)]');
    for (const no of ['0000000002', '0000000003', '0000000004', '0000000005']) {
      const tr = rowOf(no);
      expect(badgesOf(tr)).toHaveLength(0);
      expect(tr.className).not.toContain('--vi-bg');
    }
  });

  it('공용 패널(account): VI 배지가 종목명과 같은 첫 셀 · 행 배경 동일', () => {
    render(<AccountPanel {...embedBase({ account: mixed() })} originOf={unfilledOriginOf} />);
    const viRow = rowOf('0000000001');
    const first = viRow.querySelector('td')!;
    expect(first.querySelector('[data-slot="account-embed-name"]')).not.toBeNull();
    expect(first.querySelector('[data-slot="account-origin-badge"]')?.textContent).toBe('VI');
    expect(viRow.className).toContain('bg-[var(--vi-bg)]');
    for (const no of ['0000000002', '0000000003', '0000000004', '0000000005']) {
      expect(badgesOf(rowOf(no))).toHaveLength(0);
      expect(rowOf(no).className).not.toContain('--vi-bg');
    }
  });

  it('선택된 VI 행은 선택 강조만 — 연주황은 빠지고 배지는 그대로', () => {
    render(
      <AccountPanel
        {...embedBase({ account: mixed() })}
        originOf={unfilledOriginOf}
        selectedOrderNo="0000000001"
        onSelectUnfilled={vi.fn()}
      />,
    );
    const row = rowOf('0000000001');
    expect(row.className).toContain('bg-[var(--accent)]');
    expect(row.className).not.toContain('bg-[var(--vi-bg)]');
    expect(badgesOf(row)[0]?.textContent).toBe('VI');
  });

  it('취소 보관 VI 행은 회색 글자 + 연주황 배경 둘 다', () => {
    render(
      <AccountPanel
        {...embedBase({
          account: withUnfilled([unf({ orderNo: '0000000001', origin: 'vi', pendingCancelSent: true })]),
        })}
        originOf={unfilledOriginOf}
      />,
    );
    const row = rowOf('0000000001');
    expect(row).toHaveAttribute('data-pending-cancel', 'true');
    expect(row.className).toContain('text-[var(--muted-fg)]');
    expect(row.className).toContain('bg-[var(--vi-bg)]');
  });

  it('기존 「상따」 배지는 회색 그대로 — title 없음 · 행 배경 없음', () => {
    render(
      <AccountPanel
        {...embedBase({ embedScope: 'stock', account: withUnfilled([unf({ orderNo: '0000000001' })]) })}
        originOf={() => '상따'}
      />,
    );
    const row = rowOf('0000000001');
    const badge = badgesOf(row)[0]!;
    expect(badge.textContent).toBe('상따');
    expect(badge.className).toContain('bg-[var(--muted)]');
    expect(badge).not.toHaveAttribute('title');
    expect(row.className).not.toContain('--vi-bg');
  });
});

describe('AccountPanel — 진행률 B안 (Phase 25 · D-11~D-13)', () => {
  const ACCT = '12345678-01';

  /** 진행률 항목 1건 — 기본값은 픽스처 첫 행(0000135742 · KRX)의 후매수 88%. */
  function item(over: Partial<RelayQueueProgressItem> = {}): RelayQueueProgressItem {
    return {
      accountNo: ACCT,
      orderNo: '0000135742',
      exchange: 'KRX',
      isin: ISIN,
      group: 3,
      expectedCum: 1_100_000,
      currentCum: 1_088_000,
      remainingVolume: 12_000,
      progressBp: 8800,
      firstFilled: false,
      ...over,
    };
  }

  /** 스냅 주입 — (isin, exchange) 키마다 전량. 렌더 전에 부른다. */
  function pushProgress(items: RelayQueueProgressItem[]) {
    const map = new Map<string, RelayQueueProgressItem[]>();
    for (const it of items) {
      const key = relayQuoteKey(it.isin, it.exchange as RelayExchange);
      map.set(key, [...(map.get(key) ?? []), it]);
    }
    mockRelayExtra = { queueProgress: map };
  }

  const progressRows = (scope: ParentNode = document) =>
    Array.from(scope.querySelectorAll<HTMLElement>('tr[data-slot="unfilled-progress-row"]'));

  describe('기본 모드 표(≥1280)', () => {
    it('열 순서는 종목(+구분) · 주문번호 · 주문가 · 주문 · 미체결 · 금액 · 취소다 (sketch 032 B · quick-261202)', () => {
      renderPanel();
      const table = tableOf('account-unfilled');
      expect(
        within(table).getAllByRole('columnheader').map((th) => th.textContent),
      ).toEqual(['종목', '주문번호', '주문가', '주문', '미체결', '금액', '']);
      const cells = within(unfilledRows()[0]!).getAllByRole('cell');
      expect(cells[0]!.querySelector('[data-slot="account-unfilled-side"]')).not.toBeNull();
      expect(cells[1]).toHaveTextContent('0000135742');
      // 금액 = 미체결 잔량 × 주문가(30 × 98,000).
      expect(cells[5]).toHaveTextContent('2,940,000');
    });

    it('금액 — 시장가(주문가 0)는 「—」 · 카드 r2 는 「{금액}원」 (quick-261202)', () => {
      renderPanel({ account: withUnfilled([unf(), unf({ orderNo: '0000135999', price: 0 })]) });
      const rows = unfilledRows();
      expect(within(rows[1]!).getAllByRole('cell')[5]).toHaveTextContent('—');
      const cards = unfilledCards();
      const amount = cards[0]!.querySelector('[data-slot="account-unfilled-amount"]') as HTMLElement;
      expect(amount).toHaveTextContent('2,940,000원');
      // 금액은 수량 줄의 truncate 칸 밖 flex-none 형제 — 좁은 폭에서 먼저 잘리지 않는다(quick-261203).
      expect(amount.parentElement).toHaveAttribute('data-slot', 'account-unfilled-r2');
      expect(amount).toHaveClass('flex-none');
      expect(amount.closest('.truncate')).toBeNull();
      expect(cards[1]!.querySelector('[data-slot="account-unfilled-amount"]')).toBeNull();
      expect(cards[1]!.querySelector('[data-slot="account-unfilled-r2"]')!.textContent).not.toContain('원');
    });

    it('진행률 있는 행 바로 뒤 보조행 td[colspan=7] · 없는 행은 보조행 없음(D-11)', () => {
      pushProgress([item()]);
      renderPanel();
      const table = tableOf('account-unfilled');
      const rows = progressRows(table);
      expect(rows).toHaveLength(1);
      const target = cancelButtons('0000135742')
        .map((b) => b.closest('tr'))
        .find((tr) => tr !== null && table.contains(tr))!;
      expect(target.nextElementSibling).toBe(rows[0]);
      const td = rows[0]!.querySelector('td')!;
      expect(td).toHaveAttribute('colspan', '7');
      const line = td.querySelector('[data-slot="unfilled-progress"]')!;
      expect(line).toHaveAttribute('data-variant', 'row');
      expect(line.textContent).toContain('후매수');
      // 앞 대기 수량 + 금액(12,000주 × 98,000원 = 11.76억 · quick-261202).
      expect(line.textContent).toContain('후매수·12,000주 · 11.76억');
      // 다른 행(0000135801 · NXT) 뒤에는 없다 — 대기 여부를 추정하지 않는다.
      const other = cancelButtons('0000135801')
        .map((b) => b.closest('tr'))
        .find((tr) => tr !== null && table.contains(tr))!;
      expect(other.nextElementSibling?.getAttribute('data-slot')).not.toBe('unfilled-progress-row');
    });

    it('진행률 0건이면 표 불변 — 보조행 0', () => {
      renderPanel();
      expect(progressRows()).toHaveLength(0);
      expect(document.querySelectorAll('[data-slot="unfilled-progress"]')).toHaveLength(0);
    });

    it('스냅에서 항목이 빠지면 보조행만 사라지고 미체결 행은 남는다 · 미체결 행이 빠지면 보조행도 없다(D-13)', () => {
      pushProgress([item()]);
      const { rerender } = renderPanel();
      expect(progressRows(tableOf('account-unfilled'))).toHaveLength(1);

      pushProgress([]);
      rerender(<AccountPanel {...baseProps()} />);
      expect(progressRows()).toHaveLength(0);
      expect(cancelButtons('0000135742').length).toBeGreaterThan(0);

      // 진행률은 남았는데 미체결 행이 사라졌다(빠진 스냅샷 드롭) — 보조행도 없다.
      pushProgress([item()]);
      rerender(
        <AccountPanel
          {...baseProps({ account: withUnfilled([unf({ orderNo: '0000135801', side: 'S' })]) })}
        />,
      );
      expect(progressRows()).toHaveLength(0);
      expect(document.querySelectorAll('[data-slot="unfilled-progress"]')).toHaveLength(0);
    });

    it('계좌번호 앞 0 만 다른 항목은 붙지 않는다 — 문자열 동등(Pitfall 15)', () => {
      pushProgress([item({ accountNo: `0${ACCT}` })]);
      renderPanel();
      expect(progressRows()).toHaveLength(0);
    });

    it('거래소가 다른 키(NXT)의 같은 주문번호는 붙지 않는다', () => {
      pushProgress([item({ exchange: 'NXT' })]);
      renderPanel();
      expect(progressRows()).toHaveLength(0);
    });

    it('선택된 행이면 보조행 data-selected + 같은 선택 배경 · 보조행은 클릭 대상이 아니다', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      pushProgress([item()]);
      renderPanel({ onSelectUnfilled: onSelect, selectedOrderNo: '0000135742' });
      const [row] = progressRows(tableOf('account-unfilled'));
      expect(row).toHaveAttribute('data-selected', 'true');
      expect(row!.className).toContain('bg-[var(--accent)]');
      expect(row).not.toHaveAttribute('title');
      await user.click(row!.querySelector('td')!);
      expect(onSelect).not.toHaveBeenCalled();
    });

    it('취소 보관 행이면 UnfilledProgress muted(채움 --faint)', () => {
      pushProgress([item({ progressBp: 9500, remainingVolume: 100 })]);
      renderPanel({ account: withUnfilled([unf({ pendingCancelSent: true })]) });
      const line = tableOf('account-unfilled').querySelector('[data-slot="unfilled-progress"]')!;
      expect(line).toHaveAttribute('data-muted', 'true');
      expect(line.querySelector('[data-slot="unfilled-progress-fill"]')!.className).toContain(
        'bg-[var(--faint)]',
      );
    });
  });

  describe('임베드 표', () => {
    const embedBase = (over: Partial<AccountPanelProps> = {}): AccountPanelProps =>
      baseProps({
        accounts: undefined,
        onAccountChange: undefined,
        code: undefined,
        name: undefined,
        isin: undefined,
        currentPrice: undefined,
        section: 'unfilled',
        ...over,
      });

    it('공용 패널(account 스코프) colSpan 7 · 미체결 행 바로 뒤', () => {
      pushProgress([item()]);
      render(<AccountPanel {...embedBase()} />);
      const [row] = progressRows();
      expect(row).toBeDefined();
      expect(row!.querySelector('td')).toHaveAttribute('colspan', '7');
      expect(row!.previousElementSibling).toHaveAttribute(
        'data-slot',
        'account-embed-unfilled-row',
      );
      expect(row!.querySelector('[data-slot="unfilled-progress"]')).toHaveAttribute(
        'data-variant',
        'row',
      );
    });

    it('카드 탭(stock 스코프) colSpan 5', () => {
      pushProgress([item()]);
      render(<AccountPanel {...embedBase({ embedScope: 'stock' })} />);
      const [row] = progressRows();
      expect(row!.querySelector('td')).toHaveAttribute('colspan', '5');
      // 보조행은 표 폭을 정하지 않는다(w-0 min-w-full) — 폰 폭에서 「취소」 를 밀어내지 않게.
      const line = row!.querySelector('[data-slot="unfilled-progress"]')!;
      expect(line.className).toContain('w-0');
      expect(line.className).toContain('min-w-full');
    });

    it('취소 결과 행이 있으면 순서가 [미체결 행 · 보조행 · 취소 결과 행]', async () => {
      const user = userEvent.setup();
      pushProgress([item()]);
      render(<AccountPanel {...embedBase({ embedScope: 'stock' })} />);
      await user.click(screen.getByRole('button', { name: '주문번호 0000135742 취소' }));
      await user.click(await screen.findByRole('button', { name: '✕ 주문 취소' }));
      const result = await waitFor(() => {
        const el = document.querySelector('[data-slot="account-embed-cancel-result"]');
        expect(el).not.toBeNull();
        return el!;
      });
      const sub = result.previousElementSibling!;
      expect(sub).toHaveAttribute('data-slot', 'unfilled-progress-row');
      expect(sub.previousElementSibling).toHaveAttribute('data-slot', 'account-embed-unfilled-row');
    });

    it('VI 자동주문 행의 보조행도 연주황 · VI 아닌 행 보조행엔 없음 (quick-261112-w2q)', () => {
      pushProgress([item()]);
      const { unmount } = render(
        <AccountPanel
          {...embedBase({ account: withUnfilled([unf({ origin: 'vi' })]) })}
          originOf={unfilledOriginOf}
        />,
      );
      const [viSub] = progressRows();
      expect(viSub!.className).toContain('bg-[var(--vi-bg)]');
      unmount();

      render(
        <AccountPanel
          {...embedBase({ account: withUnfilled([unf({ origin: 'limit_chaser' })]) })}
          originOf={unfilledOriginOf}
        />,
      );
      const [plainSub] = progressRows();
      expect(plainSub).toBeDefined();
      expect(plainSub!.className).not.toContain('--vi-bg');
    });
  });

  describe('모바일 카드(<1280) r3', () => {
    it('진행률 있는 행: r3 compact 가 StatusNotes(account-unfilled-note) 앞 · 없는 행은 StatusNotes 가 r2 바로 뒤', () => {
      pushProgress([item()]);
      renderPanel({
        account: withUnfilled([
          unf({ orderNo: '0000135742', pendingStatus: '대기중' }),
          unf({ orderNo: '0000135801', side: 'S', pendingStatus: '대기중' }),
        ]),
      });
      const [withP, withoutP] = unfilledCards();
      const r3 = withP!.querySelector('[data-slot="unfilled-progress"]')!;
      expect(r3).toHaveAttribute('data-variant', 'compact');
      const note = withP!.querySelector('[data-slot="account-unfilled-note"]')!;
      expect(r3.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(withP!.querySelector('[data-slot="account-unfilled-r2"]')!.nextElementSibling).toBe(r3);

      expect(withoutP!.querySelector('[data-slot="unfilled-progress"]')).toBeNull();
      expect(withoutP!.querySelector('[data-slot="account-unfilled-r2"]')!.nextElementSibling).toHaveAttribute(
        'data-slot',
        'account-unfilled-note',
      );
    });

    it('취소 보관 카드의 r3 도 muted', () => {
      pushProgress([item()]);
      renderPanel({ account: withUnfilled([unf({ pendingCancelSent: true })]) });
      const r3 = unfilledCards()[0]!.querySelector('[data-slot="unfilled-progress"]')!;
      expect(r3).toHaveAttribute('data-muted', 'true');
    });
  });
});

// ---------------------------------------------------------------------------
// Phase 36 ② 계좌 패널 요약 줄 「주문가능 / 예수금」(D-08 · D-09 · D-11 · UI-SPEC ②)
// 계산 · 표기는 shared availableKrwOf · formatManwonFloor — 여기서는 자리 · 상태 · 배선만 본다.
// ---------------------------------------------------------------------------
describe('Phase 36 계좌 패널 요약 줄 (D-08 · D-09 · D-11)', () => {
  /** 보유 100주 × 평단 76,600 = 7,660,000 · 미체결 없음. */
  const budgetAccount = (over: Partial<RelayAccountState> = {}) =>
    accountState({
      hold: [{ isin: ISIN, qty: 100, sellableQty: 100, avgPrice: 76_600 }],
      unf: [],
      ...over,
    });
  const summary = () => document.querySelector<HTMLElement>('[data-slot="account-budget-summary"]');

  function renderAccountOnly(over: Partial<AccountPanelProps> = {}) {
    return render(
      <AccountPanel
        selectedAccountNo="12345678-01"
        accountName="위탁종합"
        account={budgetAccount({ budgetKrw: 20_000_000 })}
        status="ready"
        hideAccountHeader
        {...over}
      />,
    );
  }

  it('기본 모드(hideAccountHeader) 정상 — 「주문가능 1,234만 / 예수금 2,000만」 이 account-holdings 첫 자식', () => {
    renderAccountOnly();
    const line = summary();
    expect(line).not.toBeNull();
    expect(section('account-holdings').firstElementChild).toBe(line);
    expect(within(line!).getByText('주문가능')).toBeInTheDocument();
    expect(within(line!).getByText('1,234만')).toBeInTheDocument();
    expect(within(line!).getByText('/ 예수금 2,000만')).toBeInTheDocument();
    expect(line).not.toHaveAttribute('data-over');
  });

  it('초과(주문가능 < 0) → 값 「0만」 · data-over · --destructive', () => {
    renderAccountOnly({ account: budgetAccount({ budgetKrw: 1_000_000 }) });
    const line = summary()!;
    expect(line).toHaveAttribute('data-over', 'true');
    const value = within(line).getByText('0만');
    expect(value.className).toContain('text-[var(--destructive)]');
    expect(within(line).getByText('/ 예수금 100만')).toBeInTheDocument();
  });

  it('미설정(budgetKrw 없음 · 구 relay) → 「—」 + 「/ 예수금 미설정」', () => {
    renderAccountOnly({ account: budgetAccount() });
    const line = summary()!;
    expect(within(line).getByText('—')).toBeInTheDocument();
    expect(within(line).getByText('/ 예수금 미설정')).toBeInTheDocument();
    expect(line).not.toHaveAttribute('data-over');
  });

  it('account null(상태 미수신) → 요약 줄 없음', () => {
    renderAccountOnly({ account: null });
    expect(summary()).toBeNull();
  });

  it('임베드 holdings · scope account → 요약 줄 있음(표 위)', () => {
    render(
      <AccountPanel
        selectedAccountNo="12345678-01"
        account={budgetAccount({ budgetKrw: 20_000_000 })}
        status="ready"
        section="holdings"
        embedScope="account"
      />,
    );
    const root = screen.getByTestId('account-panel');
    expect(root.firstElementChild).toBe(summary());
    expect(within(summary()!).getByText('1,234만')).toBeInTheDocument();
  });

  it('임베드 holdings · scope stock(카드 탭 「보유」) → 요약 줄 없음', () => {
    render(
      <AccountPanel
        selectedAccountNo="12345678-01"
        account={budgetAccount({ budgetKrw: 20_000_000 })}
        status="ready"
        section="holdings"
        embedScope="stock"
      />,
    );
    expect(summary()).toBeNull();
  });

  it('시장가(price 0) 매수 미체결 + priceOf → 현재가로 계산', () => {
    const marketBuy: RelayUnfilled = {
      orderNo: '0000200001',
      orgOrderNo: '',
      isin: OTHER_ISIN,
      side: 'B',
      price: 0,
      orderQty: 10,
      filledQty: 0,
      unfilledQty: 10,
      orderTime: '093015',
      queuedStatus: '',
      pendingStatus: '',
      board: '',
      pendingCancelSent: false,
      exchange: 'KRX',
    };
    const account = accountState({ hold: [], unf: [marketBuy], budgetKrw: 1_000_000 });
    const priceOf = (isin: string) => (isin === OTHER_ISIN ? 50_000 : undefined);
    const { unmount } = renderAccountOnly({ account, priceOf });
    // 1,000,000 − 10 × 50,000 = 500,000 → 「50만」
    expect(within(summary()!).getByText('50만')).toBeInTheDocument();
    unmount();
    // priceOf 없으면 0 으로 센다 → 「100만」
    renderAccountOnly({ account });
    expect(within(summary()!).getByText('100만')).toBeInTheDocument();
  });

  it('장전 G2 price 0 매수 미체결 → 시세 맵 기준가로 계산(D-12)', () => {
    const g2Buy: RelayUnfilled = {
      orderNo: '0000200002',
      orgOrderNo: '',
      isin: OTHER_ISIN,
      side: 'B',
      price: 0,
      orderQty: 10,
      filledQty: 0,
      unfilledQty: 10,
      orderTime: '082500',
      queuedStatus: '',
      pendingStatus: '',
      board: 'G2',
      pendingCancelSent: false,
      exchange: 'KRX',
    };
    mockRelayExtra = {
      quotes: new Map([[relayQuoteKey(OTHER_ISIN, 'KRX'), { t: 'q', i: OTHER_ISIN, x: 'KRX', snap: true, p: 0, base: 40_000 }]]),
    };
    const account = accountState({ hold: [], unf: [g2Buy], budgetKrw: 1_000_000 });
    // 현재가 50,000 이 있어도 G2 는 기준가 40,000 우선 — 1,000,000 − 400,000 = 600,000 → 「60만」
    renderAccountOnly({ account, priceOf: () => 50_000 });
    expect(within(summary()!).getByText('60만')).toBeInTheDocument();
  });
});
