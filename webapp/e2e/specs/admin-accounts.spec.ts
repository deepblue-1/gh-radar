import { test, expect, type Locator, type Page } from '@playwright/test';
import { budgetSyncKey, type AdminBudgetSyncAccount } from '@gh-radar/shared';

import {
  ADMIN_BUDGET_SYNC_BUSY_MESSAGE,
  ADMIN_LONG_ACCOUNT_NAME,
  ADMIN_MISMATCH_ACCOUNT,
  ADMIN_ORDER_IP,
  ADMIN_ORDER_MAC,
  ADMIN_SHARED_ACCOUNT,
  ADMIN_SYNC_DIVERGED_ACCOUNT,
  ADMIN_SYNC_OFF_ACCOUNT,
  ADMIN_USERS_FIXTURE_P36,
  ADMIN_USERS_FIXTURE_P45,
  mockAdminApi,
  type AdminApiMock,
} from '../fixtures/admin';
import { leavesOverflowing, scrollOverflowing } from '../overflow';

/**
 * quick 261106-t8k — 웹 Admin `/admin/accounts`(계좌 메뉴 · 261106-lwu) · 계좌 수정 시트(261106-ntl) E2E.
 *
 * ① 무엇을 증명하는가
 *   RTL 은 `fetchAdminAccounts` 를 목으로 갈아끼우고 컴포넌트만 본다. 여기서 보는 것은 앞단이다 — **진짜 middleware** 가 e2e 계정
 *   (admin 시드)을 `/admin/accounts` 로 통과시키고, 브라우저가 Express 경로(`/api/admin/accounts` · `/api/admin/users`)로 목록 · 시트를
 *   그리는지, 쓰기가 요청 1건 · 바디 그대로 나가는지.
 *
 * ② 목 — `mockAdminApi`(픽스처 머리 주석 ⑦). 계좌 마스터는 사용자 픽스처(`ADMIN_USERS_FIXTURE_P36`)에서 파생한 7행 + 연결 없는 2행
 *   (KB 12345678 · 교보 98765432). 「쓰는 사용자」 는 GET 때 현재 사용자 상태에서 계산된다.
 *
 * ③ 범위 — 목록 스모크(AC-1) + 사용자 카드에서 계좌 시트로 옮겨 간 동작만: 주문자 IP/MAC(AC-2 · N-02) · 예수금 · 수수료(AC-3 · AC-4 ·
 *   N-01). 사용자 화면의 카드 읽기 줄 · 계좌 연결 피커는 admin.spec.ts 몫이다.
 *
 * ④ Phase 45(45-13) 서버 간 예수금 동기화 — P45-A1 ~ A3. 목 옵션 `budgetSync`(개요 상태) · `budgetSaveReject`(예수금 저장 409) ·
 *   픽스처 `ADMIN_USERS_FIXTURE_P45`(P36 복제 + alex KB 두 계좌 예수금만 바꿈). 화면 문구는 45-UI-SPEC 「문구 정본」 글자 그대로 단언한다.
 */

const DERIVED_COUNT = 7; // 사용자 픽스처 P36 의 서로 다른 (증권사, 계좌번호) — alex 5 · kim 3 중 공유 1
const ROW_COUNT = DERIVED_COUNT + 2;

const accountsRoot = (page: Page) => page.locator('[data-slot="admin-accounts"]');
const accountRows = (page: Page) => accountsRoot(page).locator('[data-slot="admin-account-row"]');
const accountRow = (page: Page, broker: string, accountNo: string) =>
  accountsRoot(page).locator(`[data-slot="admin-account-row"][data-key="${broker}|${accountNo}"]`);
const sheetOf = (page: Page) => page.locator('[role="dialog"][data-admin-sheet]');

const writes = (api: AdminApiMock) => api.requests.filter((r) => r.method !== 'GET');
const gets = (api: AdminApiMock, path: string) => api.requests.filter((r) => r.method === 'GET' && r.path === path);

/** 실행 중 애니메이션(시트 슬라이드 인 등)이 끝날 때까지. */
async function settled(page: Page) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
}

/** 계좌 행을 눌러 수정 시트를 열고 슬라이드 인이 끝날 때까지 기다린다. */
async function openAccountSheet(page: Page, broker: string, accountNo: string): Promise<Locator> {
  const row = accountRow(page, broker, accountNo);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  const sheet = sheetOf(page);
  await expect(sheet.locator('[data-slot="account-sheet"][data-mode="edit"]')).toBeVisible();
  await expect(sheet.locator('[data-slot="account-sheet-account-no"]')).toHaveText(accountNo);
  await settled(page);
  return sheet;
}

test('AC-1 계좌 목록 · 등록 · 삭제 잠금 (1080)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1080, height: 800 });
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P36 });
  expect(api.state.accounts).toHaveLength(ROW_COUNT);

  await page.goto('/admin/accounts');
  await expect(page).toHaveURL(/\/admin\/accounts$/);
  const root = accountsRoot(page);
  await expect(root.getByRole('heading', { level: 1, name: '계좌' })).toBeVisible({ timeout: 30_000 });
  await expect(accountRows(page)).toHaveCount(ROW_COUNT, { timeout: 15_000 });
  await expect(root.locator('[data-slot="admin-accounts-count"]')).toHaveText(String(ROW_COUNT));
  expect(gets(api, '/accounts')).toHaveLength(1);

  // 공유 계좌 — 쓰는 사용자 칩 alexjx · kimtr(DMA id 오름차순)
  const shared = accountRow(page, 'KB', ADMIN_SHARED_ACCOUNT);
  await expect(shared.locator('[data-slot="admin-account-user-chip"]')).toHaveText(['alexjx', 'kimtr']);
  await expect(shared.locator('[data-slot="admin-account-no-users"]')).toHaveCount(0);

  // 연결 없는 계좌 — 점선 「연결 없음」 · 이름 없음
  const unlinked = accountRow(page, 'KB', '12345678');
  await expect(unlinked.locator('[data-slot="admin-account-no-users"]')).toHaveText('연결 없음');
  await expect(unlinked.locator('[data-slot="admin-account-user-chip"]')).toHaveCount(0);
  await expect(unlinked).toContainText('이름 없음');
  // 교보 — 지점 · 트레이더 해당 없음
  await expect(accountRow(page, 'KYOBO', '98765432').locator('[data-slot="admin-account-branch"]')).toHaveText(
    '지점 · 트레이더 해당 없음',
  );

  // 목록 가로 넘침 0 — 40자 이름 계좌 포함
  await expect(root.getByText(ADMIN_LONG_ACCOUNT_NAME, { exact: true })).toBeVisible();
  const list = root.locator('[data-slot="admin-accounts-list"] ul').first();
  const listBox = (await list.boundingBox())!;
  expect(await leavesOverflowing(list, listBox.x + listBox.width)).toEqual([]);

  // 증권사 세그먼트 「교보」 → 3행
  await root.getByRole('radio', { name: /^교보/ }).click();
  await expect(accountRows(page)).toHaveCount(3);
  await root.getByRole('radio', { name: /^전체/ }).click();
  await expect(accountRows(page)).toHaveCount(ROW_COUNT);

  // 「+ 계좌」 → 등록 시트 → POST 1건(계좌번호는 정규화값 — 앞 0 제거) → 재조회로 새 행 · 「연결 없음」
  await root.getByRole('button', { name: '+ 계좌', exact: true }).click();
  const sheet = sheetOf(page);
  const form = sheet.locator('[data-slot="account-sheet"][data-mode="create"]');
  await expect(form).toBeVisible();
  await settled(page);
  const submit = sheet.getByRole('button', { name: '등록', exact: true });
  await expect(submit).toBeDisabled();
  await form.getByLabel('계좌번호', { exact: true }).fill('0099887766');
  await form.getByLabel('계좌명', { exact: true }).fill('신규');
  await form.getByLabel('지점', { exact: true }).fill('00123');
  await form.getByLabel('트레이더', { exact: true }).fill('000789');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => writes(api).length).toBe(1);
  expect(writes(api)[0]).toEqual({
    method: 'POST',
    path: '/accounts',
    body: { broker: 'KB', accountNo: '99887766', name: '신규', branchNo: '00123', traderId: '000789' },
  });
  await expect(form).toHaveCount(0);
  await expect(accountRows(page)).toHaveCount(ROW_COUNT + 1);
  const created = accountRow(page, 'KB', '99887766');
  await expect(created).toContainText('신규');
  await expect(created.locator('[data-slot="admin-account-no-users"]')).toHaveText('연결 없음');
  expect(gets(api, '/accounts')).toHaveLength(2);

  // 연결된 계좌의 수정 시트 — 「삭제」 잠금 + 안내 문장 · DELETE 요청 0
  const edit = await openAccountSheet(page, 'KB', ADMIN_SHARED_ACCOUNT);
  const del = edit.locator('[data-slot="account-sheet-delete"]');
  await expect(del.locator('[data-slot="account-sheet-delete-locked"]')).toHaveText(
    '연결된 사용자가 있어 삭제할 수 없어요 — 「사용자」 에서 먼저 연결을 해제하세요',
  );
  await expect(del.getByRole('button', { name: '삭제', exact: true })).toBeDisabled();
  expect(api.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

  await page.screenshot({ path: testInfo.outputPath('admin-accounts-1080.png'), fullPage: true });
});

// ── 계좌 시트로 옮겨 간 동작 — 주문자 IP/MAC(N-02) · 예수금 · 수수료(N-01) ─────────────────────────

const ALEX_KB = '11122233301';
const SHEET_SELECTOR = '[role="dialog"][data-admin-sheet]';
const SHEET_TAIL = '저장하면 모두 같아져요';
const PAIR_INVALID = 'IP 와 MAC 은 둘 다 적거나 둘 다 비워 주세요';
const RANGE_INVALID = '수수료 · 매도세는 0~1%, 소수 넷째 자리까지예요';
const NOT_LINKED = '사용자에게 연결된 뒤 설정할 수 있어요 — 값은 연결된 사용자의 서버에 저장돼요';

const costsOf = (sheet: Locator) => sheet.locator('[data-slot="account-sheet-costs"]');
const costField = (sheet: Locator, accountNo: string, name: '예수금(원)' | '수수료(%)' | '매도세(%)') =>
  costsOf(sheet).getByRole('textbox', { name: `KB ${accountNo} ${name}`, exact: true });
const costChips = (sheet: Locator) =>
  costsOf(sheet).locator('[data-slot="admin-account-cost-chips"] [data-slot="reflect-chip"]');
const costMismatch = (sheet: Locator) => costsOf(sheet).locator('[data-slot="admin-account-cost-mismatch"]');
const costWrites = (api: AdminApiMock, op: 'budget' | 'fee') => writes(api).filter((r) => r.path.endsWith(`/${op}`));
const ipField = (sheet: Locator) => sheet.getByRole('textbox', { name: '주문자 IP', exact: true });
const macField = (sheet: Locator) => sheet.getByRole('textbox', { name: 'MAC 주소', exact: true });
const userChips = (sheet: Locator, dma: string) =>
  sheet.locator(`[data-slot="account-sheet-user"][data-dma="${dma}"] [data-slot="reflect-chip"]`);

/** 요소 자신의 내용 폭이 상자를 넘는가(입력칸 값 잘림). */
const ownOverflow = (loc: Locator) => loc.evaluate((el) => el.scrollWidth - el.clientWidth);

/** 시트 본문의 잎이 시트 오른쪽을 넘지 않고, 영역 안에서도 스크롤 넘침이 없다. */
async function expectNoClip(page: Page, sheet: Locator, slots: readonly string[]) {
  const body = sheet.locator('[data-slot="admin-sheet-body"]');
  const sheetBox = (await sheet.boundingBox())!;
  expect(await leavesOverflowing(body, sheetBox.x + sheetBox.width)).toEqual([]);
  for (const slot of slots) {
    const area = sheet.locator(`[data-slot="${slot}"]`);
    expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await scrollOverflowing(page, `${SHEET_SELECTOR} [data-slot="${slot}"]`)).toEqual([]);
  }
}

test('AC-2 IP/MAC — 불일치 줄 · 짝 검증 · 저장 팬아웃 (1080)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1080, height: 800 });
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P36 });
  await page.goto('/admin/accounts');

  // ① 불일치 계좌 — 초깃값 = 정본(alexjx · 유효 주문 서버 KB120) 표시 표기 · 다른 자리 한 줄(시트 꼬리)
  let sheet = await openAccountSheet(page, 'KB', ADMIN_MISMATCH_ACCOUNT);
  await expect(ipField(sheet)).toHaveValue('10.41.1.125');
  await expect(macField(sheet)).toHaveValue('1C:FD:08:7D:97:8F');
  const mm = sheet.locator('[data-slot="account-sheet-ipmac-mismatch"]');
  await expect(mm).toHaveCount(1);
  await expect(mm).toHaveAttribute('data-server', 'alexjx · KB121');
  await expect(mm).toHaveText(`alexjx · KB121 값이 달라요(미설정) — ${SHEET_TAIL}`);

  // ② 공유 계좌로 행 전환(비모달 패널) — 모두 미설정 · 빈 칸 · 「저장」 비활성
  sheet = await openAccountSheet(page, 'KB', ADMIN_SHARED_ACCOUNT);
  const ip = ipField(sheet);
  const mac = macField(sheet);
  const save = sheet.getByRole('button', { name: '저장', exact: true });
  await expect(ip).toHaveValue('');
  await expect(mac).toHaveValue('');
  await expect(sheet.locator('[data-slot="account-sheet-ipmac-mismatch"]')).toHaveCount(0);
  await expect(save).toBeDisabled();

  // IP 만 → MAC 칸 aria-invalid · 짝 오류 줄(도움말 대신) · 「저장」 비활성 · 쓰기 0
  await ip.fill('10.41.1.124');
  await expect(mac).toHaveAttribute('aria-invalid', 'true');
  await expect(ip).not.toHaveAttribute('aria-invalid');
  await expect(sheet.locator('[data-slot="account-sheet-ipmac-invalid"]')).toHaveText(PAIR_INVALID);
  await expect(sheet.locator('[data-slot="account-sheet-ipmac-help"]')).toHaveCount(0);
  await expect(save).toBeDisabled();
  expect(writes(api)).toHaveLength(0);

  // MAC 을 소문자 콜론 원문으로 → 「저장」 → PUT 1건(마스터 값 + orderEndpoint 원문)
  await mac.fill('1c:fd:08:7d:97:8e');
  await expect(sheet.locator('[data-slot="account-sheet-ipmac-invalid"]')).toHaveCount(0);
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => writes(api).length).toBe(1);
  expect(writes(api)[0]).toEqual({
    method: 'PUT',
    path: `/accounts/KB/${ADMIN_SHARED_ACCOUNT}`,
    body: {
      name: '공유',
      branchNo: '00123',
      traderId: '000456',
      orderEndpoint: { orderIp: '10.41.1.124', orderMac: '1c:fd:08:7d:97:8e' },
    },
  });

  // 「쓰는 사용자」 의 사용자 · 서버별 결과 칩
  await expect(userChips(sheet, 'alexjx')).toHaveText(['KB120', 'KB121']);
  await expect(userChips(sheet, 'kimtr')).toHaveText(['KB120']);
  for (const dma of ['alexjx', 'kimtr']) {
    for (const chip of await userChips(sheet, dma).all()) await expect(chip).toHaveAttribute('data-tone', 'ok');
  }
  await expect(save).toBeDisabled();

  // 목 상태 — 두 사용자 공유 계좌의 active 서버가 정규화값(87)으로
  const shared = (email: string) =>
    api.state.users.users.find((u) => u.email === email)!.accounts.find((a) => a.accountNo === ADMIN_SHARED_ACCOUNT)!;
  const set = { orderIp: ADMIN_ORDER_IP, orderMac: ADMIN_ORDER_MAC };
  expect(shared('alex@example.invalid').orderEndpoints).toEqual({ KB120: set, KB121: set });
  expect(shared('kim.trader@example.invalid').orderEndpoints).toEqual({ KB120: set });

  // ③ 잘림 — 시트 본문 잎이 시트 안 · IP/MAC 영역 스크롤 넘침 0
  await expectNoClip(page, sheet, ['account-sheet-ipmac']);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sheet-ipmac-1080.png') });
});

test('AC-3 예수금 · 수수료 — 표시 · 다름 줄 · 저장 팬아웃 · 범위 밖 · 연결 0명 잠금 (1080)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1080, height: 800 });
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P36 });
  await page.goto('/admin/accounts');

  // ① alex KB 위탁 — 정본(alexjx · KB120) 값 · alexjx · KB121 다름 두 줄(시트 꼬리) · 쉬는 칩 「<DMA id> · <서버>」
  let sheet = await openAccountSheet(page, 'KB', ALEX_KB);
  const budget = costField(sheet, ALEX_KB, '예수금(원)');
  const fee = costField(sheet, ALEX_KB, '수수료(%)');
  const tax = costField(sheet, ALEX_KB, '매도세(%)');
  await expect(budget).toHaveValue('100,000,000');
  await expect(fee).toHaveValue('0.01');
  await expect(tax).toHaveValue('0.2');
  await expect(costMismatch(sheet)).toHaveText([
    `alexjx · KB121 은 50,000,000원 — ${SHEET_TAIL}`,
    `alexjx · KB121 은 0.05% · 0.2% — ${SHEET_TAIL}`,
  ]);
  await expect(costChips(sheet)).toHaveText(['alexjx · KB120', 'alexjx · KB121']);

  // ② 예수금 120000000 Enter → PUT 1건(원) → 칩 ok → 재조회로 예수금 다름 줄이 사라지고 비용률 줄만
  await budget.click();
  await budget.fill('120000000');
  await expect(budget).toHaveValue('120,000,000');
  await budget.press('Enter');
  await expect.poll(() => costWrites(api, 'budget').length).toBe(1);
  expect(costWrites(api, 'budget')[0]).toEqual({
    method: 'PUT',
    path: `/accounts/KB/${ALEX_KB}/budget`,
    body: { budgetKrw: 120_000_000 },
  });
  await expect(costChips(sheet)).toHaveText(['alexjx · KB120', 'alexjx · KB121']);
  for (const chip of await costChips(sheet).all()) await expect(chip).toHaveAttribute('data-tone', 'ok');
  await expect(costMismatch(sheet)).toHaveText([`alexjx · KB121 은 0.05% · 0.2% — ${SHEET_TAIL}`]);

  // ③ 수수료 1.5 Enter → aria-invalid · 범위 줄 · fee 요청 0 → 0.05 Enter → PUT 1건(ppm) → 다름 줄 0
  await fee.click();
  await fee.fill('1.5');
  await fee.press('Enter');
  await expect(fee).toHaveAttribute('aria-invalid', 'true');
  await expect(costsOf(sheet).locator('[data-slot="admin-account-cost-invalid"]')).toHaveText(RANGE_INVALID);
  expect(costWrites(api, 'fee')).toHaveLength(0);
  await fee.fill('0.05');
  await expect(fee).not.toHaveAttribute('aria-invalid');
  await expect(costsOf(sheet).locator('[data-slot="admin-account-cost-invalid"]')).toHaveCount(0);
  await fee.press('Enter');
  await expect.poll(() => costWrites(api, 'fee').length).toBe(1);
  expect(costWrites(api, 'fee')[0]).toEqual({
    method: 'PUT',
    path: `/accounts/KB/${ALEX_KB}/fee`,
    body: { feePpm: 500, sellTaxPpm: 2000 },
  });
  await expect(costMismatch(sheet)).toHaveCount(0);
  await expectNoClip(page, sheet, ['account-sheet-costs']);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sheet-costs-1080.png') });

  // ④ 연결 없는 KB 12345678 로 전환 → 세 칸 · IP/MAC 칸 잠금 + 안내 · 비용 요청 수 그대로
  sheet = await openAccountSheet(page, 'KB', '12345678');
  for (const name of ['예수금(원)', '수수료(%)', '매도세(%)'] as const) {
    await expect(costField(sheet, '12345678', name)).toBeDisabled();
  }
  await expect(sheet.locator('[data-slot="account-sheet-costs-not-linked"]')).toHaveText(NOT_LINKED);
  await expect(ipField(sheet)).toBeDisabled();
  await expect(macField(sheet)).toBeDisabled();
  await expect(sheet.locator('[data-slot="account-sheet-ipmac-not-linked"]')).toHaveText(NOT_LINKED);
  expect(costWrites(api, 'budget')).toHaveLength(1);
  expect(costWrites(api, 'fee')).toHaveLength(1);
});

test('AC-4 폰 390 — 계좌 시트 예수금 · IP/MAC 가로 잘림 0', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P36 });
  await page.goto('/admin/accounts');

  const sheet = await openAccountSheet(page, 'KB', ALEX_KB);
  await expect(sheet).toHaveAttribute('data-side', 'bottom');
  await expect(ipField(sheet)).toHaveValue('10.41.1.124');
  await costsOf(sheet).scrollIntoViewIfNeeded();
  await expectNoClip(page, sheet, ['account-sheet-ipmac', 'account-sheet-costs']);

  // 13자리 원 상한 값이 예수금 칸 안에 들어간다(저장하지 않는다 — Enter · 포커스 이탈 없음)
  const budget = costField(sheet, ALEX_KB, '예수금(원)');
  await budget.click();
  await budget.fill('9999999999999');
  await expect(budget).toHaveValue('9,999,999,999,999');
  expect(await ownOverflow(budget)).toBeLessThanOrEqual(0);
  expect(writes(api)).toHaveLength(0);

  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sheet-390.png') });
});

// ── Phase 45 서버 간 예수금 동기화(45-13 · D-05 · D-11 · D-14) ─────────────────────────────────────────

/** 평일 KST 12/4(금) 14:32 — 패널 장중 줄이 보이는 시각(폰 390 최악 배치 · 시험 결과가 돌리는 시각에 따라 갈리지 않게). */
const MARKET_NOW = '2026-12-04T05:32:00.000Z';
const ON_CAUGHT_UP: AdminBudgetSyncAccount = { mode: 'on', pausedAt: null, stopReasons: [], caughtUp: true };

const syncBlock = (sheet: Locator) => sheet.locator('[data-slot="account-budget-sync"]');
const syncChip = (sheet: Locator) => syncBlock(sheet).locator('[data-slot="account-budget-sync-chip"]');
const syncServers = (sheet: Locator) => syncBlock(sheet).locator('[data-slot="account-budget-sync-server"]');
const syncValues = (sheet: Locator) => syncServers(sheet).locator('[data-slot="account-budget-sync-value"]');
const syncStatusLines = (sheet: Locator) => syncBlock(sheet).locator('[data-slot="account-budget-sync-status"] p');
const syncPanel = (sheet: Locator) => syncBlock(sheet).locator('[data-slot="account-budget-sync-panel"]');
const syncOption = (sheet: Locator, id: string) =>
  syncPanel(sheet).locator(`[data-slot="account-budget-sync-option"][data-option="${id}"]`);
const rowSyncChips = (page: Page) => accountsRoot(page).locator('[data-slot="admin-account-sync-chip"]');
const syncWrites = (api: AdminApiMock) => writes(api).filter((r) => r.path.includes('/budget-sync/'));

const OFF_DIFFER_LINE =
  'KB121 값이 달라요(383,602,554원) — 지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.';
const PANEL_DESC = '고른 값으로 두 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.';
const RUN_LABEL = '387,401,657원으로 맞추고 시작';
const DIVERGED_LINE = '모든 서버가 다 받았는데도 KB121 이 5,000,000원 적어요 — 전달은 계속하고 있어요. 기준점을 맞추면 같아져요.';
const SAVE_REJECT_LINE = '방금 체결이 있어 지금은 고칠 수 없어요 — 체결이 멈춘 뒤 다시 저장해 주세요(장 마감 뒤 권장).';
const MARKET_LINE = '장 마감 뒤에 하는 것이 안전해요 — 맞추는 순간 체결이 겹치면 다시 어긋날 수 있어요.';

test('P45-A1 1080 — 시작 전 블록 · 기준점 맞추기 → 켜짐', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1080, height: 800 });
  // 빈 상태 맵 = 모든 계좌 「시작 전」(맵은 읽었는데 그 계좌 행이 없음).
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P45, budgetSync: {} });
  await page.goto('/admin/accounts');

  // 목록 — 시작 전 계좌는 행 칩이 없다(④ 그 밖).
  await expect(accountRow(page, 'KB', ADMIN_SYNC_OFF_ACCOUNT)).toBeVisible({ timeout: 30_000 });
  await expect(rowSyncChips(page)).toHaveCount(0);

  // ① 블록 — 「서버 간 동기화」 · 「꺼짐」 · 주문 서버 먼저 · 시작 전 · 값 다름 warn 줄 · 머리 단추 「기준점 맞추기」 만
  const sheet = await openAccountSheet(page, 'KB', ADMIN_SYNC_OFF_ACCOUNT);
  const block = syncBlock(sheet);
  await expect(block).toBeVisible();
  await expect(block).toHaveAttribute('data-status', 'off');
  await expect(block).toContainText('서버 간 동기화');
  await expect(syncChip(sheet)).toHaveText('꺼짐');
  await expect(syncServers(sheet)).toHaveCount(2);
  expect(await syncServers(sheet).evaluateAll((els) => els.map((el) => el.getAttribute('data-server')))).toEqual([
    'KB120',
    'KB121',
  ]);
  await expect(syncServers(sheet).first()).toContainText('주문');
  await expect(syncValues(sheet)).toHaveText(['387,401,657원', '383,602,554원']);
  await expect(syncStatusLines(sheet)).toHaveText([OFF_DIFFER_LINE]);
  const head = block.locator('[data-slot="account-budget-sync-actions"]');
  await expect(head.getByRole('button')).toHaveText(['기준점 맞추기']);
  // D-15 — 상태를 읽은 대상 계좌는 세 칸의 예수금 불일치 줄을 감춘다(블록의 값 다름 줄이 대신 말한다).
  await expect(costMismatch(sheet)).toHaveCount(0);

  // ② 패널 — 주문 서버 KB120 미리 선택 · 실행 단추에 맞출 값 · 머리 단추 · 상태 줄 숨김
  await head.getByRole('button', { name: '기준점 맞추기', exact: true }).click();
  const panel = syncPanel(sheet);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('기준점 맞추기');
  await expect(panel).toContainText(PANEL_DESC);
  await expect(panel.getByRole('radiogroup', { name: '맞출 값', exact: true })).toBeVisible();
  await expect(syncOption(sheet, 'KB120')).toHaveAttribute('aria-checked', 'true');
  await expect(syncOption(sheet, 'KB120')).toContainText('주문 서버');
  await expect(syncOption(sheet, 'KB120')).toContainText('387,401,657원');
  await expect(syncOption(sheet, 'KB121')).toHaveAttribute('aria-checked', 'false');
  await expect(syncOption(sheet, 'custom')).toHaveAttribute('aria-checked', 'false');
  await expect(block.locator('[data-slot="account-budget-sync-actions"]')).toHaveCount(0);
  await expect(block.locator('[data-slot="account-budget-sync-status"]')).toHaveCount(0);
  const run = panel.getByRole('button', { name: RUN_LABEL, exact: true });
  await expect(run).toBeEnabled();
  expect(syncWrites(api)).toHaveLength(0);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sync-panel-1080.png') });

  // 실행 → 요청 1건(바디 = 고른 값 원) → 모두 ok → 패널 닫힘 → 다시 읽은 블록 「켜짐」 · 두 서버 같은 값 · 「멈춤」
  const usersGetsBefore = gets(api, '/users').length;
  await run.click();
  await expect.poll(() => syncWrites(api).length).toBe(1);
  expect(syncWrites(api)[0]).toEqual({
    method: 'POST',
    path: `/accounts/KB/${ADMIN_SYNC_OFF_ACCOUNT}/budget-sync/baseline`,
    // WR-53 — 서버 값(KB120)을 골랐으니 그 서버 · 단추 값을 basis 로 싣는다(relay 가 지금 값과 대조).
    body: { budgetKrw: 387_401_657, basis: { serverKey: 'KB120', budgetKrw: 387_401_657 } },
  });
  await expect(panel).toHaveCount(0);
  await expect.poll(() => gets(api, '/users').length).toBeGreaterThan(usersGetsBefore);
  await expect(block).toHaveAttribute('data-status', 'on');
  await expect(syncChip(sheet)).toHaveText('켜짐');
  await expect(syncValues(sheet)).toHaveText(['387,401,657원', '387,401,657원']);
  await expect(syncStatusLines(sheet)).toHaveCount(0);
  await expect(block.locator('[data-slot="account-budget-sync-actions"]').getByRole('button')).toHaveText(['멈춤']);
  expect(api.state.users.budgetSync?.[budgetSyncKey('KB', ADMIN_SYNC_OFF_ACCOUNT)]?.mode).toBe('on');
  // 켜짐은 목록 행 칩이 없다.
  await expect(rowSyncChips(page)).toHaveCount(0);

  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sync-on-1080.png') });
});

test('P45-A2 1080 — 켜진 계좌 예수금 저장 거절 줄 · 목록 「예수금이 달라요」 칩', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1080, height: 800 });
  const api = await mockAdminApi(page, {
    users: ADMIN_USERS_FIXTURE_P45,
    budgetSync: { [budgetSyncKey('KB', ADMIN_SYNC_DIVERGED_ACCOUNT)]: ON_CAUGHT_UP },
    budgetSaveReject: true,
  });
  await page.goto('/admin/accounts');

  // ④ 목록 — 켜짐 · 따라잡음 · 값 다름 계좌 행에만 「예수금이 달라요」(warn) 칩 하나
  const diverged = accountRow(page, 'KB', ADMIN_SYNC_DIVERGED_ACCOUNT);
  await expect(diverged).toBeVisible({ timeout: 30_000 });
  await expect(rowSyncChips(page)).toHaveCount(1);
  const chip = diverged.locator('[data-slot="admin-account-sync-chip"]');
  await expect(chip).toHaveText('예수금이 달라요');
  await expect(chip).toHaveAttribute('data-kind', 'diverged');
  await expect(accountRow(page, 'KB', ADMIN_SYNC_OFF_ACCOUNT).locator('[data-slot="admin-account-sync-chip"]')).toHaveCount(0);

  // ① 블록 — 「값이 달라요」 · 값이 다름 warn 줄 · 머리 단추 「기준점 맞추기」 + 「멈춤」
  const sheet = await openAccountSheet(page, 'KB', ADMIN_SYNC_DIVERGED_ACCOUNT);
  await expect(syncBlock(sheet)).toHaveAttribute('data-status', 'diverged');
  await expect(syncChip(sheet)).toHaveText('값이 달라요');
  await expect(syncStatusLines(sheet)).toHaveText([DIVERGED_LINE]);
  await expect(syncBlock(sheet).locator('[data-slot="account-budget-sync-actions"]').getByRole('button')).toHaveText([
    '기준점 맞추기',
    '멈춤',
  ]);

  // ③ 예수금 저장 → 409 BUDGET_SYNC_BUSY → 고정 문구 한 줄 · 칸 aria-invalid · 입력값 유지 · 원문 · 기존 오류 줄 없음
  const budget = costField(sheet, ADMIN_SYNC_DIVERGED_ACCOUNT, '예수금(원)');
  await expect(budget).toHaveValue('200,000,000');
  await budget.click();
  await budget.fill('210000000');
  await budget.press('Enter');
  await expect.poll(() => costWrites(api, 'budget').length).toBe(1);
  expect(costWrites(api, 'budget')[0]).toEqual({
    method: 'PUT',
    path: `/accounts/KB/${ADMIN_SYNC_DIVERGED_ACCOUNT}/budget`,
    body: { budgetKrw: 210_000_000 },
  });
  const reject = costsOf(sheet).locator('[data-slot="admin-account-cost-sync-busy"]');
  await expect(reject).toHaveText(SAVE_REJECT_LINE);
  await expect(reject).toHaveAttribute('data-kind', 'busy');
  await expect(reject).toHaveAttribute('role', 'alert');
  await expect(budget).toHaveAttribute('aria-invalid', 'true');
  await expect(budget).toHaveValue('210,000,000');
  await expect(costsOf(sheet).locator('[data-slot="admin-account-cost-error"]')).toHaveCount(0);
  await expect(sheet).not.toContainText(ADMIN_BUDGET_SYNC_BUSY_MESSAGE);
  // 거절은 어느 서버에도 가지 않았다 — 목 상태 그대로.
  const alex = api.state.users.users.find((u) => u.email === 'alex@example.invalid')!;
  const acct = alex.accounts.find((a) => a.accountNo === ADMIN_SYNC_DIVERGED_ACCOUNT)!;
  expect(acct.costs?.KB120?.budgetKrw).toBe(200_000_000);
  expect(acct.costs?.KB121?.budgetKrw).toBe(195_000_000);

  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sync-reject-1080.png') });
});

test('P45-A3 폰 390 — 블록 · 패널 가로 넘침 0', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(MARKET_NOW));
  const api = await mockAdminApi(page, { users: ADMIN_USERS_FIXTURE_P45, budgetSync: {} });
  await page.goto('/admin/accounts');

  const sheet = await openAccountSheet(page, 'KB', ADMIN_SYNC_OFF_ACCOUNT);
  await expect(sheet).toHaveAttribute('data-side', 'bottom');
  const block = syncBlock(sheet);
  await block.scrollIntoViewIfNeeded();
  await expect(syncStatusLines(sheet)).toHaveText([OFF_DIFFER_LINE]);
  await expectNoClip(page, sheet, ['account-sheet-costs', 'account-budget-sync']);

  // 패널을 연 최악 배치(장중 줄 포함) — 옵션 줄 · 직접 입력 칸 · 실행 단추가 시트 안에 들어간다
  await block.getByRole('button', { name: '기준점 맞추기', exact: true }).click();
  const panel = syncPanel(sheet);
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-slot="account-budget-sync-market"]')).toHaveText(MARKET_LINE);
  const run = panel.getByRole('button', { name: RUN_LABEL, exact: true });
  await run.scrollIntoViewIfNeeded();
  await expectNoClip(page, sheet, ['account-sheet-costs', 'account-budget-sync', 'account-budget-sync-panel']);
  expect(await ownOverflow(run)).toBeLessThanOrEqual(0);
  const custom = panel.getByRole('textbox', { name: '직접 입력 금액(원)', exact: true });
  expect(await ownOverflow(custom)).toBeLessThanOrEqual(0);
  expect(syncWrites(api)).toHaveLength(0);

  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('admin-account-sync-panel-390.png') });
});
