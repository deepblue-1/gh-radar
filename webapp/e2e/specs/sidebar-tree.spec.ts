import { test, expect, type Locator, type Page } from '@playwright/test';

import { mockHomeApi, HOME_POPULATED } from '../fixtures/home';
import { mockStockApi } from '../fixtures/mock-api';
import { E2E_ACCOUNT_NO, withLocalRelay, type LocalRelay } from '../fixtures/relay';
import { accountChips, expectAccount, pickAccount } from '../fixtures/workbench-account';
import { buildSetVITriggerRespFrame } from '../../../relay/tests/helpers/frames.js';

/**
 * Phase 16 Plan 11 Task 3 — 사이드바 트리 E2E (NAV-01 · D-15~D-19 · UI-SPEC N1~N7).
 *
 * ① 무엇을 증명하는가
 *   RTL 은 `useRelayContext` 를 스텁으로 갈아끼우고 트리 **구조**만 본다. 여기서 보는 것은
 *   그 앞단이다 — **진짜 브라우저가 진짜 relay 에 붙어 상태 프레임을 받고** 나서야 트레이딩
 *   그룹이 뜨는지, 매핑을 끄면 정말 DOM 에서 사라지는지, 3단 링크의 인코딩된 키로 라우팅이
 *   실제로 되는지다. 조건부 숨김은 값 하나가 아니라 **연결 왕복의 결과**라서 단위로 쪼개면
 *   각 조각이 통과하면서 이어 붙였을 때 안 되는 대표 구간이다.
 *
 * ② 왜 serial + 단일 relay 인가
 *   relay wss 는 8090 **고정**이다(픽스처 상단 ④). `beforeAll` 한 번만 띄우고 파일 내부를
 *   직렬로 고정한다. 파일 **간** 충돌은 `playwright.config.ts` 의 단일 워커가 막는다.
 *
 * ③ 미렌더 vs 숨김
 *   케이스 2·3 은 `toHaveCount(0)` 으로 **DOM 에 없음**을 단언한다. `toBeHidden` 이면
 *   `display:none` 인 채로 마크업이 남아도 통과해 버리는데, D-19 가 요구한 것은 「렌더하지
 *   않는다」다(숨긴 마크업은 devtools 로 그대로 읽힌다).
 *   ⚠️ 그래도 이것은 **권한 장치가 아니다** — 실제 차단은 relay `unauthorized` 와 라우트
 *   게이트다(T-16-04). 여기서 세는 것은 오진입 표면의 크기다.
 *
 * ⑤ Phase 18 (18-12 · 18-13) — 트리 모양이 바뀌었다
 *   「트레이딩」 소제목이 `/trading` **링크**가 됐고, 그 아래 3단이 「VI」 한 줄(가동 거래소 태그만 ·
 *   둘 다 꺼지면 줄 없음 — quick-260923-dmb)·등록 전략 N개다. 개별 「상따」·옛 `/trading/vi` 메뉴와
 *   원 아이콘 2개는 사라지고 전략 항목은 종목명 + LED 3점이다(D-03).
 *   전략 항목은 `/trading?focus={키}` 로 간다(D-02). 활성 표시는 제목 하나다(3단은 aria-current 없음).
 *   beforeEach 는 VI 를 시드하지 않으므로 케이스 1·4 의 트리에는 VI 줄이 없다 — VI 줄은 1b 가 본다.
 *
 * ⑥ Phase 32 D-02 — 3단은 계좌 묶음 트리다
 *   `accounts[]` 순 계좌 소제목(짧은 라벨 + 서버키 칩) 아래에 그 계좌의 켜진 전략 줄이 선다. 소제목은 링크가 아니라
 *   `linkOrder` 에 끼지 않는다 — 기존 링크 순서 계약은 그대로다. 다계좌 케이스는 `respondLoginWithAccounts` 로 늘리고,
 *   `beforeEach` 가 `respondLogin({ success: true })` 로 한 계좌로 되돌린다(`reset()` 은 로그인 응답을 되돌리지 않는다).
 *
 * ④ 데스크톱 aside 와 모바일 drawer 는 **다른 노드**다
 *   `AppShell` 은 사이드바를 `aside`(lg 이상) 와 `Sheet`(열렸을 때만) 두 곳에 렌더한다.
 *   조회할 때 트리를 좁히지 않으면 drawer 가 열린 순간 `nav[aria-label="주 메뉴"]` 가
 *   2벌이 되어 strict mode 위반으로 터진다.
 */

test.describe.configure({ mode: 'serial' });

// ---------------------------------------------------------------------------
// 픽스처 — 전략 3건
// ---------------------------------------------------------------------------

/**
 * 상따 전략 3건. **긴 종목명이 붙을 수 있는 ISIN** 을 쓰고 매수/매도 무장 조합을 셋 다
 * 다르게 둔다 — LED 가 항목마다 같은 색이면 판정이 잘못 붙어도 눈치채지 못한다.
 */
const CHASERS = [
  { isin: 'KR7086520004', accountNo: '1234567801', exchange: 'KRX', buyEnabled: true, sellEnabled: false },
  { isin: 'KR7005930003', accountNo: '1234567801', exchange: 'NXT', buyEnabled: false, sellEnabled: true },
  { isin: 'KR7007660006', accountNo: '1234567801', exchange: 'KRX', buyEnabled: true, sellEnabled: true },
] as const;

/** relay 가 파생시키는 전략 키 — `LimitChaser::MakeKey` 와 같은 조립이다. */
const keyOf = (c: (typeof CHASERS)[number]) =>
  `${c.isin}:${c.accountNo}:${c.exchange}`;

/**
 * 전략 항목의 LED 3점(매수·매도·취소) 기대 톤 — `latchLedStateOf` 규칙 그대로다.
 * 스텁 기본 `buyWatchSide` 는 「0」(매도잔량 기준)이라 무장 매수는 `armed`, 래치 전 매도 무장은
 * `latent`(대기), 꺼진 게이트는 `off` 다.
 */
const LED_TONES: readonly (readonly string[])[] = [
  ['armed', 'off', 'off'],
  ['off', 'latent', 'off'],
  ['armed', 'latent', 'off'],
];

/**
 * 전략 항목을 뺀 링크 7개 — **순서까지** 계약이다. 「트레이딩」은 이제 소제목이 아니라 링크다.
 * 「검색」(`/search`)은 Phase 21 D-07 이 홈 바로 아래에 더한 단독 링크다. 검색 허브 하위 3페이지는
 * 사이드바에서 빠지고 허브 타일로만 들어간다(quick-260926-o2u D1).
 * 전략 3건은 「트레이딩」 바로 아래에 선다(VI 미가동 — VI 줄 없음). 그 다음이 「분석」 그룹 제목 + 하위
 * 「틱뷰어」 · 「상한가 보고서」 · 「팀 매집」 · 「매집감지」 · 「AI 애널리스트」(Phase 28 D-09 · Phase 33 TEAM-02 · Phase 34 D-27 ·
 * Phase 37 D-14 · quick-261005-vk1 D-01 — AI 애널리스트 · 팀 매집 · 매집감지 · 틱뷰어 = 분석 하위 · 트레이딩과 같은 노출 조건), 그 다음이 My page,
 * 맨 끝이 「Admin」 그룹 제목(/admin/pnl) + 하위 「매매손익」 · 「계좌」 · 「사용자」 · 「서버」 · 「러쉬 주문」(Phase 29 D-13 · Phase 35 D-11 · Phase 36 D-17 ·
 * quick 261106-lwu D-01 · D-02 · quick 261106-ntl N-04 — e2e 계정은 admin 시드(29-07)라 보인다 · 노출은 역할만 본다).
 */
const TREE_LINKS = [
  '홈',
  '검색',
  '트레이딩',
  '분석',
  '틱뷰어',
  '상한가 보고서',
  '팀 매집 보고서',
  '매집감지 보고서',
  'AI 애널리스트',
  'My page',
  'Admin',
  '매매손익',
  '정산', // Phase 44 D-18 — 매매손익 다음
  '계좌',
  '사용자',
  '서버',
  '러쉬 주문',
];

/** Phase 32 — 두 번째 계좌(로그인 응답 두 계좌 케이스). 첫 계좌 = `E2E_ACCOUNT_NO`. */
const P32_ACCOUNT_B = '1234567802';
/** 로그인 응답 계좌 목록 — 이 순서가 사이드바 묶음 순서다(`accounts[]` 순). */
const P32_ACCOUNTS = [
  { accountNo: E2E_ACCOUNT_NO, name: '위탁종합' },
  { accountNo: P32_ACCOUNT_B, name: '위탁CMA' },
];
/**
 * 계좌별 켜진 전략 — **B 계좌 것을 먼저** 시드한다. 묶음이 전략 수신 순서가 아니라 `accounts[]` 순(A → B)임을 본다.
 */
const P32_CHASERS = [
  { isin: 'KR7007660006', accountNo: P32_ACCOUNT_B, exchange: 'KRX', buyEnabled: true, sellEnabled: false },
  { isin: 'KR7086520004', accountNo: E2E_ACCOUNT_NO, exchange: 'KRX', buyEnabled: true, sellEnabled: false },
  { isin: 'KR7005930003', accountNo: E2E_ACCOUNT_NO, exchange: 'KRX', buyEnabled: false, sellEnabled: true },
] as const;
const p32KeyOf = (c: (typeof P32_CHASERS)[number]) => `${c.isin}:${c.accountNo}:${c.exchange}`;

/** Admin 하위 항목 — 역할로만 보이므로 「매핑 없음」 에서도 남는다(Phase 29 D-13). */
const ADMIN_SUB_ITEMS = '[data-sidebar-item^="admin-"]';

// ---------------------------------------------------------------------------
// 조회구 — 트리를 반드시 좁힌다 (위 ④)
// ---------------------------------------------------------------------------

const desktopNav = (page: Page): Locator =>
  page.locator('aside nav[aria-label="주 메뉴"]');

const drawerNav = (page: Page): Locator =>
  page.locator('[data-slot="sheet-content"] nav[aria-label="주 메뉴"]');

/** 3단 전략 항목. `data-strategy-key` 는 사이드바가 붙이는 표식이다. */
const strategyItems = (nav: Locator): Locator => nav.locator('[data-strategy-key]');

/**
 * 트레이딩 그룹이 뜰 때까지 기다린다 = **relay 가 `ready` 를 줬다**는 뜻이다.
 * 사이드바에는 상태 배지가 없으므로 「트레이딩」 제목 링크의 등장 자체가 동기화 지점이다.
 */
async function waitForTradingGroup(nav: Locator): Promise<void> {
  await expect(nav.getByRole('link', { name: '트레이딩', exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

/**
 * 트리의 링크를 DOM 순서로 — 전략 항목은 `strategy`(종목명은 라벨 역매핑이 정한다), VI 줄은
 * `VI`(태그 글자는 가동 상태를 따라 바뀐다)로 접는다.
 */
async function linkOrder(nav: Locator): Promise<string[]> {
  return nav.locator('a[href]').evaluateAll((els) =>
    els.map((el) => {
      const item = el.getAttribute('data-sidebar-item');
      if (item === 'strategy') return 'strategy';
      if (item === 'vi') return 'VI';
      return (el.textContent ?? '').trim();
    }),
  );
}

/** Phase 32 — 3단 계좌 묶음(`li`) · 그 소제목. */
const accountGroups = (nav: Locator): Locator => nav.locator('[data-slot="sidebar-account-group"]');
const headingOf = (group: Locator): Locator => group.locator('[data-slot="sidebar-account-heading"]');
/** 묶음 안 전략 키(DOM 순서). */
const groupStrategyKeys = (group: Locator): Promise<(string | null)[]> =>
  strategyItems(group).evaluateAll((els) => els.map((e) => e.getAttribute('data-strategy-key')));

/** 사이드바 VI 줄 · 그 안 거래소 태그의 `data-exchange` 목록. */
const viItem = (nav: Locator): Locator => nav.locator('[data-sidebar-item="vi"]');
const viTagExchanges = (nav: Locator): Promise<(string | null)[]> =>
  viItem(nav)
    .locator('[data-slot="exchange-tag"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-exchange')));

// ===========================================================================

test.describe('Phase 16 Plan 11 · Phase 18 — 사이드바 트리 (로컬 relay)', () => {
  let relay: LocalRelay;

  test.beforeAll(async () => {
    relay = await withLocalRelay();
  });

  test.afterAll(async () => {
    // 남기면 Playwright 가 종료하지 못하고 매달린다 (T-15-46).
    await relay.stop();
  });

  test.beforeEach(async ({ page }) => {
    relay.reset();
    // P32 다계좌 케이스가 바꾼 로그인 응답을 기본(한 계좌)으로 되돌린다 — reset() 은 이것을 되돌리지 않는다.
    relay.gateway.respondLogin({ success: true });
    // 전략 시드는 **연결 전에** 심어야 한다 — relay 는 로그인 직후 24 를 물어본다.
    relay.seedLimitChasers([...CHASERS]);
    await mockStockApi(page);
    await mockHomeApi(page, { response: HOME_POPULATED });
  });

  test('1. 매핑 있음 — 「트레이딩」 제목 링크 + 3단(등록 전략 3건·LED 3점 · VI 미가동이라 VI 줄 없음), 전략 클릭 → /trading?focus= 로 그 카드가 펼쳐진다 (D-02 · D-03)', async ({
    page,
  }) => {
    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);
    await expect(strategyItems(nav)).toHaveCount(3, { timeout: 15_000 });

    // 링크 순서가 계약대로다 — 전략 3건은 트레이딩과 「분석」 사이.
    expect(await linkOrder(nav)).toEqual([
      ...TREE_LINKS.slice(0, 3),
      'strategy',
      'strategy',
      'strategy',
      ...TREE_LINKS.slice(3),
    ]);
    // 「AI 애널리스트」 는 분석 하위 항목이다(quick-261005-vk1 D-01).
    await expect(nav.getByRole('link', { name: 'AI 애널리스트', exact: true })).toHaveAttribute(
      'data-sidebar-item',
      'chat',
    );
    // 개별 「상따」·옛 `/trading/vi` 메뉴는 사라졌다(D-03 · D-08).
    await expect(nav.getByRole('link', { name: '상따', exact: true })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'VI', exact: true })).toHaveCount(0);
    // VI 를 시드하지 않았다(KRX·NXT 모름) — VI 줄은 DOM 에 없다(숨김이 아니라 미렌더).
    await expect(viItem(nav)).toHaveCount(0);
    // 활성 표시는 제목 하나다.
    await expect(nav.getByRole('link', { name: '트레이딩', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.locator('[data-nav-item][aria-current="page"]')).toHaveCount(1);

    // LED 3점이 항목마다 무장 조합을 따라간다(원 아이콘 2개는 사라졌다).
    for (const [i, tones] of LED_TONES.entries()) {
      const dots = strategyItems(nav).nth(i).locator('[data-led]');
      await expect(dots).toHaveCount(3);
      expect(await dots.evaluateAll((els) => els.map((e) => e.getAttribute('data-tone')))).toEqual([
        ...tones,
      ]);
    }
    await expect(strategyItems(nav).locator('[data-io]')).toHaveCount(0);

    // 클릭 → `/trading?focus={인코딩된 키}`. `:` 가 `%3A` 로 나가야 한다.
    const target = CHASERS[1];
    await expect(strategyItems(nav).nth(1)).toHaveAttribute(
      'href',
      `/trading?focus=${encodeURIComponent(keyOf(target))}`,
    );
    await strategyItems(nav).nth(1).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/trading' && url.searchParams.get('focus') === keyOf(target),
    );
    /*
      키 세 조각이 전부 풀렸다는 증거 — 그 키의 **등록 카드**가 펼쳐지고(종목·계좌·거래소가 다 맞아야
      등록 키와 대조된다), 카드의 거래소 세그먼트가 NXT 를 가리키고, 이 전략만 켜져 있는 매도 스위치가
      켜져 있다(신규 폼이 아니라 바로 그 전략이다).
      ★ quick-260923-pgv(`285f3b3`) 부터 등록 카드의 세그먼트는 **잠기지 않는다** — 거래소 토글은 같은 종목의
        다른 거래소 전략을 보는 키 전환이다(작업대 GC3 가 충돌 이동까지 잠근다). 옛 「등록 = 잠김(D-10)」
        단언은 그때부터 낡아 있었다(20-07 이 실측으로 발견 · Phase 20 무관).
      ★ Phase 20 — 그룹 스위치는 `role="switch"` 다(20-04).
    */
    const card = page.locator(`[data-slot="strategy-card"][data-key="${keyOf(target)}"]`);
    await expect(card).toHaveAttribute('data-open', 'true', { timeout: 15_000 });
    const segment = card.locator('[data-slot="card-exchange-segment"]');
    await expect(segment.getByRole('radio', { name: 'NXT' })).toHaveAttribute('aria-checked', 'true');
    await expect(segment).not.toHaveAttribute('aria-disabled', 'true');
    await expect(segment.getByRole('radio', { name: 'KRX' })).toBeEnabled();
    await expect(card.getByRole('switch', { name: '매도주문 켜기', exact: true })).toBeChecked({ timeout: 15_000 });
  });

  test('1b. VI 한 줄 — 가동 거래소 태그만, 둘 다 꺼지면 줄 없음 (quick-260923-dmb)', async ({ page }) => {
    // KRX 만 가동 — 61 자동 응답은 거래소를 보지 않고 KRX 로 정규화되므로 NXT 는 모름으로 남는다.
    const cfg = {
      accountNo: E2E_ACCOUNT_NO,
      orderAmountKrw: 10_000_000n,
      checkRate: 22,
      priceType: 'U',
      minMcapEok: 200,
      run: true,
    };
    relay.seedViTrigger(cfg);

    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);

    await expect(viItem(nav)).toBeVisible({ timeout: 15_000 });
    // Phase 32 D-18 — VI 줄은 그 계좌 작업대로(`?account=`).
    await expect(viItem(nav)).toHaveAttribute('href', `/trading?account=${E2E_ACCOUNT_NO}`);
    await expect(viItem(nav)).not.toHaveAttribute('aria-current');
    await expect.poll(() => viTagExchanges(nav), { timeout: 15_000 }).toEqual(['KRX']);
    await expect(viItem(nav)).toHaveAccessibleName('VI — KRX 가동');
    const order = await linkOrder(nav);
    expect(order[order.indexOf('트레이딩') + 1]).toBe('VI');

    // 61 에코를 거래소 지정으로 밀어 넣는다 — 태그 집합이 거래소별로 따라간다.
    const sock = await relay.userSocket();
    relay.gateway.sendFrame(sock, buildSetVITriggerRespFrame({ ...cfg, exchange: 'NXT', run: true }));
    await expect.poll(() => viTagExchanges(nav), { timeout: 15_000 }).toEqual(['KRX', 'NXT']);
    await expect(viItem(nav)).toHaveAccessibleName('VI — KRX·NXT 가동');

    relay.gateway.sendFrame(sock, buildSetVITriggerRespFrame({ ...cfg, exchange: 'KRX', run: false }));
    await expect.poll(() => viTagExchanges(nav), { timeout: 15_000 }).toEqual(['NXT']);
    await expect(viItem(nav)).toHaveAccessibleName('VI — NXT 가동');

    // 둘 다 꺼지면 줄 자체가 없다.
    relay.gateway.sendFrame(sock, buildSetVITriggerRespFrame({ ...cfg, exchange: 'NXT', run: false }));
    await expect(viItem(nav)).toHaveCount(0, { timeout: 15_000 });
  });

  test('2. 매핑 없음 — 트레이딩 그룹·My page 가 DOM 에 없다 (미렌더)', async ({ page }) => {
    relay.clearDmaCredentials();

    await page.goto('/trading');
    const nav = desktopNav(page);

    // 게이트 등장 = relay 가 `unauthorized` 를 확정했다는 동기화 지점이다.
    await expect(page.locator('[data-slot="dma-gate"]')).toBeVisible({ timeout: 30_000 });

    await expect(nav.getByText('트레이딩', { exact: true })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'My page' })).toHaveCount(0);
    // 트레이딩 쪽 하위 항목은 없다 — Admin 하위(역할로 노출 · DMA 매핑과 무관)만 남는다.
    await expect(nav.locator(`[data-sidebar-item]:not(${ADMIN_SUB_ITEMS})`)).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Admin', exact: true })).toBeVisible();
    await expect(strategyItems(nav)).toHaveCount(0);

    // 공개 항목은 그대로다.
    await expect(nav.getByRole('link', { name: '홈' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '검색', exact: true })).toBeVisible();
  });

  test('2b. 매핑 없음 — /trading · 옛 경로(리다이렉트) · /me 직접 진입이 전부 게이트로 막힌다 (T-16-04)', async ({
    page,
  }) => {
    relay.clearDmaCredentials();

    /*
      사이드바 숨김은 **권한이 아니다.** 메뉴에서 사라져도 주소창으로는 들어올 수 있으므로
      라우트마다 게이트가 서는지 직접 확인한다. 이 검증이 `auth-guards.spec.ts` 가 아니라
      여기 있는 이유는, 「매핑 없음」이 relay wss 왕복의 결과라 로컬 relay 가 필요하고
      그 파일은 쿠키 없는 context 를 파일 전체에 강제하기 때문이다.
    */
    // 옛 경로는 서버에서 `/trading` 으로 리다이렉트된다 — 도착한 곳에서도 게이트가 서야 한다.
    // Phase 28 D-10 — 상한가 보고서도 메뉴 숨김과 별개로 직접 진입이 게이트로 막힌다(본문 조회는 목으로 막아 둔다).
    await page.route('**/api/limitup/report*', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'DMA_UNMAPPED', message: 'x' } }) }),
    );
    // Phase 33 TEAM-02 — 팀 매집도 같다(서버 403 RPC 게이트 → DmaGate). 메뉴 숨김만으로 데이터를 내주지 않는다.
    await page.route('**/api/teamflow/report*', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'DMA_UNMAPPED', message: 'x' } }) }),
    );
    // Phase 34 D-27 — 매집감지도 같다. 목록 · 상세 둘 다 막는다(glob `*` 는 `/` 를 넘지 않아 상세는 따로 잡는다 — Pitfall 9).
    await page.route(
      (url) => url.pathname === '/api/accum/report' || url.pathname.startsWith('/api/accum/report/'),
      (route) =>
        route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'DMA_UNMAPPED', message: 'x' } }) }),
    );
    // Phase 37 D-08 — 틱뷰어도 같다. day · today · open · convert 전부 막는다.
    await page.route(
      (url) => url.pathname.startsWith('/api/ticks/'),
      (route) =>
        route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'DMA_UNMAPPED', message: 'x' } }) }),
    );
    for (const path of [
      '/trading',
      '/trading/limit-chaser/new',
      '/trading/vi',
      '/me',
      '/analytics/limitup',
      '/analytics/teamflow',
      '/analytics/accum',
      '/analytics/ticks',
    ]) {
      await page.goto(path);
      const gate = page.locator('[data-slot="dma-gate"]');
      await expect(gate).toBeVisible({ timeout: 30_000 });
      await expect(gate).toContainText('DMA 계정이 연결되지 않았어요');
      if (path === '/analytics/accum') {
        await expect(gate).toContainText(
          '매집감지 보고서는 증권사 계정이 연결된 사용자만 이용할 수 있어요. 관리자에게 연결을 요청하세요.',
        );
        await expect(page.locator('[data-slot="accum-list"]')).toHaveCount(0);
      }
      if (path === '/analytics/ticks') {
        await expect(gate).toContainText(
          '틱뷰어는 증권사 계정이 연결된 사용자만 이용할 수 있어요. 관리자에게 연결을 요청하세요.',
        );
        await expect(page.locator('[data-slot="tick-entry"]')).toHaveCount(0);
      }
      // Phase 29(29-15) — Admin 이 웹에서 연결하므로 「문의」 가 아니라 「연결 요청」.
      await expect(gate).toContainText('관리자에게 연결을 요청하세요.');
      await expect(gate).toContainText('차트·뉴스·종목토론방은 그대로 이용할 수 있어요.');
      // 매핑 없음에는 행동 버튼이 없다 — 사용자가 스스로 풀 수 있는 상태가 아니다.
      await expect(gate.getByRole('button')).toHaveCount(0);
      await expect(gate.getByRole('link')).toHaveCount(0);
      // 게이트가 **본문 전체를 대체**한다(A14) — 자리표시 본문이 같이 보이지 않는다.
      await expect(page.locator('[data-slot="surface-placeholder"]')).toHaveCount(0);
    }
  });

  test('3. 비로그인 — 사이드바가 있는 경로에 도달하지 못한다 (홈도 로그인 벽 뒤다)', async ({
    browser,
  }) => {
    /*
      quick 260911-tuk 으로 홈(`/`)이 로그인 필수 표면이 되면서 **사이드바를 그리는 공개
      경로가 하나도 남지 않았다.** 예전 이 케이스는 `/` 에서 트리를 열어 「비로그인이면
      트레이딩·My page 가 미렌더」를 봤지만, 지금 그 화면은 도달 자체가 불가능하다 —
      도달하지 않는 상태를 단언하면 그것이 곧 가짜 테스트다(me.spec.ts 의 같은 판단).

      그래서 여기서는 **실제 계약**인 리다이렉트와 「사이드바 없음」을 본다. 트리 자체의
      비로그인 미렌더 계약은 컴포넌트 단위 테스트가 잠근다
      (`src/components/layout/__tests__/app-sidebar.test.tsx` ③-a).
    */
    // 프로젝트 storageState 는 로그인 상태다. 파일/describe 레벨 `test.use` 는 워커 재사용
    // 환경에서 경합이 관찰됐으므로(auth-guards.spec.ts 주석) **빈 context 를 직접 만든다**.
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();

    await page.goto('/');
    await expect(page).toHaveURL(/\/login\?next=%2F$/);
    await expect(desktopNav(page)).toHaveCount(0);

    await context.close();
  });

  test('4. 모바일 390 — drawer 가 같은 트리를 쓰고, 3단 링크를 누르면 닫힌다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/trading');

    // 데스크톱 aside 는 `hidden` 이라 이 폭에서는 보이지 않는다.
    await expect(desktopNav(page)).toBeHidden();

    await page.getByRole('button', { name: '사이드바 열기' }).click();
    await expect(drawerNav(page)).toBeVisible();
    const nav = drawerNav(page);
    await waitForTradingGroup(nav);

    // 같은 트리다 — TREE_LINKS + 전략 3건.
    await expect(strategyItems(nav)).toHaveCount(3, { timeout: 15_000 });
    await expect(nav.getByRole('link')).toHaveCount(TREE_LINKS.length + CHASERS.length);

    /*
      예전에는 비링크 소제목 클릭으로 drawer 가 닫히지 않는 것을 대조했다 — 그 소제목이 트리에서
      사라져(quick-260926-o2u D1) 대조 대상이 없다. 「트레이딩」은 **링크**라 대조에 쓰지 않는다.
    */
    // 3단 전략 링크 클릭 → drawer 가 닫히고 `?focus=` 로 이동한다.
    await strategyItems(nav).nth(0).click();
    await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0);
    await expect(page).toHaveURL(
      (url) => url.pathname === '/trading' && url.searchParams.get('focus') === keyOf(CHASERS[0]),
    );
  });

  test('6. 「분석」 클릭 → /analytics/limitup 도착 · 하위 「상한가 보고서」 만 활성 · 빈 이력 빈 상태 (Phase 28 D-09 · D-10 · R-7)', async ({
    page,
  }) => {
    await page.route('**/api/limitup/report*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ access: true, dates: [], date: null, loaded: false }),
      }),
    );
    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);

    const analytics = nav.getByRole('link', { name: '분석', exact: true });
    await expect(analytics).toHaveAttribute('href', '/analytics/limitup');
    await analytics.click();
    await expect(page).toHaveURL((url) => url.pathname === '/analytics/limitup');

    await expect(page.locator('main').getByRole('heading', { name: '상한가 보고서', level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('아직 올라온 보고서가 없어요')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: '이전 보고서' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '다음 보고서' })).toBeDisabled();

    // 한 줄만 켠다 — 하위 「상한가 보고서」 가 aria-current, 「분석」 제목은 무표시(2026-10-06 — 하위가 켠다).
    const navAfter = desktopNav(page);
    await waitForTradingGroup(navAfter);
    await expect(navAfter.getByRole('link', { name: '상한가 보고서', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(navAfter.getByRole('link', { name: '분석', exact: true })).not.toHaveAttribute('aria-current');
    await expect(navAfter.locator('[data-nav-item][aria-current="page"]')).toHaveCount(1);
  });

  test('5. 허브 하위 페이지(/scanner)에서 「검색」이 켜지고 그룹 링크는 없다 (quick-260926-o2u D1)', async ({
    page,
  }) => {
    await page.goto('/scanner');
    const nav = desktopNav(page);

    await expect(nav.getByRole('link', { name: '검색', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
      { timeout: 15_000 },
    );
    await expect(nav.getByText('종목검색')).toHaveCount(0);
    for (const name of ['상승률 상위', '테마', '관심종목']) {
      await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
    }
    await expect(
      page.locator('main').getByRole('heading', { name: '상승률 상위', level: 1 }),
    ).toBeVisible({ timeout: 15_000 });
  });

  test('P32-sidebar 사이드바 계좌 묶음 — 두 계좌 켜진 전략 → accounts[] 순 소제목 2개 · 각 묶음 안 그 계좌 전략 줄 (D-02)', async ({
    page,
  }) => {
    relay.gateway.respondLoginWithAccounts(P32_ACCOUNTS);
    relay.seedLimitChasers([...P32_CHASERS]);

    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);
    await expect(strategyItems(nav)).toHaveCount(3, { timeout: 15_000 });

    // 묶음 = accounts[] 순(A → B) — 전략 수신 순서(B 먼저)가 아니다.
    const groups = accountGroups(nav);
    await expect(groups).toHaveCount(2);
    const [ga, gb] = [groups.nth(0), groups.nth(1)];
    await expect(ga).toHaveAttribute('data-account-no', E2E_ACCOUNT_NO);
    await expect(gb).toHaveAttribute('data-account-no', P32_ACCOUNT_B);

    // 소제목 = 짧은 라벨(상품명) · title = 전체 라벨 · 링크가 아니다.
    await expect(headingOf(ga).locator('span').first()).toHaveText('위탁종합');
    await expect(headingOf(gb).locator('span').first()).toHaveText('위탁CMA');
    await expect(headingOf(ga)).toHaveAttribute('title', new RegExp(`^${E2E_ACCOUNT_NO} · 위탁종합`));
    await expect(headingOf(gb)).toHaveAttribute('title', new RegExp(`^${P32_ACCOUNT_B} · 위탁CMA`));
    await expect(headingOf(ga).locator('a, button')).toHaveCount(0);

    // 각 묶음 안에는 그 계좌의 전략 줄만 — 받은 순서 그대로.
    expect(await groupStrategyKeys(ga)).toEqual([p32KeyOf(P32_CHASERS[1]), p32KeyOf(P32_CHASERS[2])]);
    expect(await groupStrategyKeys(gb)).toEqual([p32KeyOf(P32_CHASERS[0])]);

    // 묶음 목록의 접근 이름 = 소제목(aria-labelledby).
    const listA = nav.getByRole('list', { name: /^위탁종합/ });
    await expect(listA).toHaveCount(1);
    await expect(strategyItems(listA)).toHaveCount(2);
    await expect(strategyItems(nav.getByRole('list', { name: /^위탁CMA/ }))).toHaveCount(1);

    // 소제목은 링크가 아니므로 링크 순서 계약은 그대로다 — 전략 3건은 트레이딩과 「분석」 사이.
    expect(await linkOrder(nav)).toEqual([
      ...TREE_LINKS.slice(0, 3),
      'strategy',
      'strategy',
      'strategy',
      ...TREE_LINKS.slice(3),
    ]);

    // 사이드바 240px 안에서 소제목 이름 · 서버키 칩이 가로로 넘치지 않는다(S3 long-text 백스톱).
    for (const g of [ga, gb]) {
      const box = await headingOf(g).boundingBox();
      const navBox = await nav.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(navBox!.x + navBox!.width + 0.5);
    }
  });

  test('P32-sidebar-click 다른 계좌 전략 줄 클릭 → /trading?focus= · 작업대 계좌가 그 계좌로 · 그 카드 보임 · 셀렉트 값 = 그 계좌 (D-02 · CONTEXT 재량)', async ({
    page,
  }) => {
    relay.gateway.respondLoginWithAccounts(P32_ACCOUNTS);
    relay.seedLimitChasers([...P32_CHASERS]);
    const account = page.locator('[data-slot="workbench-status-bar"] [data-slot="workbench-account"]');
    const cardOfKey = (key: string) => page.locator(`[data-slot="strategy-card"][data-key="${key}"]`);
    const keyB = p32KeyOf(P32_CHASERS[0]);
    const keyA = p32KeyOf(P32_CHASERS[1]);

    // 작업대에서 A 를 고른 상태 — B 카드는 숨어 있다.
    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);
    await expect(accountChips(account)).toHaveCount(2, { timeout: 30_000 });
    await pickAccount(account, E2E_ACCOUNT_NO);
    await expectAccount(account, E2E_ACCOUNT_NO);
    await expect(cardOfKey(keyA)).toBeVisible({ timeout: 15_000 });
    await expect(cardOfKey(keyB)).toBeHidden();

    // B 묶음 전략 줄 클릭(이미 /trading 위 — 포커스 요청 경로) → 작업대가 B 로 바뀌고 그 카드가 보인다.
    const groupB = accountGroups(nav).nth(1);
    await expect(groupB).toHaveAttribute('data-account-no', P32_ACCOUNT_B);
    await strategyItems(groupB).first().click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/trading' && url.searchParams.get('focus') === keyB,
    );
    await expectAccount(account, P32_ACCOUNT_B, { timeout: 15_000 });
    await expect(cardOfKey(keyB)).toBeVisible();
    await expect(cardOfKey(keyB)).toHaveAttribute('data-open', 'true', { timeout: 15_000 });
    await expect(cardOfKey(keyA)).toBeHidden();

    // 다시 A 묶음 전략 줄 → A 로 돌아온다.
    await strategyItems(accountGroups(nav).nth(0)).first().click();
    await expectAccount(account, E2E_ACCOUNT_NO, { timeout: 15_000 });
    await expect(cardOfKey(keyA)).toBeVisible();
    await expect(cardOfKey(keyB)).toBeHidden();
  });

  test('P32-sidebar-vi VI 슬롯 → 계좌 묶음마다 그 계좌 가동 거래소 VI 줄 · 같은 KRX 를 두 계좌가 켜면 두 묶음 모두 · VI 줄 클릭 → /trading?account= · 작업대 계좌가 그 묶음 계좌로 (D-18 · S3)', async ({
    page,
  }) => {
    relay.gateway.respondLoginWithAccounts(P32_ACCOUNTS);
    relay.seedLimitChasers([...P32_CHASERS]);
    const cfg = {
      accountNo: E2E_ACCOUNT_NO,
      orderAmountKrw: 10_000_000n,
      checkRate: 22,
      priceType: 'U',
      minMcapEok: 200,
      run: true,
    };
    // gh-trade Phase 33 서버 흉내(슬롯 모드) — A KRX 가동 · B 는 미등록 슬롯(`unregistered`).
    relay.seedViSlots([{ ...cfg, exchange: 'KRX' }]);
    const account = page.locator('[data-slot="workbench-status-bar"] [data-slot="workbench-account"]');

    await page.goto('/trading');
    const nav = desktopNav(page);
    await waitForTradingGroup(nav);
    const groups = accountGroups(nav);
    await expect(groups).toHaveCount(2, { timeout: 15_000 });
    const [ga, gb] = [groups.nth(0), groups.nth(1)];

    await expect(viItem(ga)).toHaveCount(1, { timeout: 15_000 });
    await expect(viItem(ga)).toHaveAccessibleName('VI — KRX 가동');
    await expect(viItem(ga)).toHaveAttribute('href', `/trading?account=${E2E_ACCOUNT_NO}`);
    await expect(viItem(gb)).toHaveCount(0);
    // 묶음 안 순서 = 소제목 → VI → 전략.
    expect(
      await ga.locator('a[data-sidebar-item]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sidebar-item'))),
    ).toEqual(['vi', 'strategy', 'strategy']);

    // B 가 NXT · KRX 를 켠다 — (B, 거래소) 슬롯이라 A 의 KRX 를 덮지 않고, 두 묶음 모두 KRX 태그가 선다.
    const sock = await relay.userSocket();
    relay.gateway.sendFrame(
      sock,
      buildSetVITriggerRespFrame({ ...cfg, accountNo: P32_ACCOUNT_B, exchange: 'NXT', run: true }),
    );
    await expect(viItem(gb)).toHaveAccessibleName('VI — NXT 가동', { timeout: 15_000 });
    relay.gateway.sendFrame(
      sock,
      buildSetVITriggerRespFrame({ ...cfg, accountNo: P32_ACCOUNT_B, exchange: 'KRX', run: true }),
    );
    await expect(viItem(gb)).toHaveAccessibleName('VI — KRX·NXT 가동', { timeout: 15_000 });
    await expect(viItem(ga)).toHaveAccessibleName('VI — KRX 가동');
    await expect(viItem(nav)).toHaveCount(2);

    // 클릭 — 작업대에서 A 를 고른 상태에서 B 묶음 VI 줄 → URL `?account=B` · 작업대 계좌 = B(이미 /trading 위 — 요청 이벤트 경로).
    await expect(accountChips(account)).toHaveCount(2, { timeout: 30_000 });
    await pickAccount(account, E2E_ACCOUNT_NO);
    await expectAccount(account, E2E_ACCOUNT_NO);
    await viItem(gb).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/trading' && url.searchParams.get('account') === P32_ACCOUNT_B,
    );
    await expectAccount(account, P32_ACCOUNT_B, { timeout: 15_000 });

    // A 묶음 VI 줄 → A 로 돌아온다.
    await viItem(ga).click();
    await expectAccount(account, E2E_ACCOUNT_NO, { timeout: 15_000 });

    // 다른 화면에서 누르면 이동 뒤 마운트가 `?account=` 를 소비한다 — /me(클라이언트 이동 · 소켓 유지) → B 묶음 VI 줄 → 작업대
    // 계좌 B. 저장값은 방금 고른 A 라 마운트 소비가 아니면 A 로 선다.
    await nav.getByRole('link', { name: 'My page' }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/me');
    await expect(viItem(accountGroups(nav).nth(1))).toHaveCount(1, { timeout: 15_000 });
    await viItem(accountGroups(nav).nth(1)).click();
    await expect(page).toHaveURL((url) => url.pathname === '/trading' && url.searchParams.get('account') === P32_ACCOUNT_B);
    await expectAccount(account, P32_ACCOUNT_B, { timeout: 30_000 });
  });
});
