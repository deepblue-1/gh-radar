import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  budgetSyncKey,
  type AdminAccountMaster,
  type AdminAccountView,
  type AdminBudgetSyncAccount,
  type AdminUsersOverview,
  type DmaBroker,
} from '@gh-radar/shared';

import { ApiClientError } from '@/lib/api';

/**
 * Phase 45 Plan 10 — 계좌 시트 「서버 간 동기화」 블록(①) · 「기준점 맞추기」 패널(②).
 *
 * 잠그는 것: shared `budgetSyncViewOf` 판정대로 칩 · 머리 단추 · 서버 값 줄 · 상태 줄(UI-SPEC 문구 정본 ① 글자 그대로) ·
 * 「멈춤」 요청 흐름 · 서버 문구 원문 미표시.
 */

const pauseMock = vi.fn();
const baselineMock = vi.fn();
vi.mock('@/lib/admin-api', () => ({
  pauseAdminAccountBudgetSync: (...args: unknown[]) => pauseMock(...args),
  baselineAdminAccountBudgetSync: (...args: unknown[]) => baselineMock(...args),
}));

import { AccountBudgetSync, accountBudgetSyncView } from '../account-budget-sync';

const NO = '37728502101';

/** 계좌 마스터 — 사용자 하나(kimtr) · 서버 순서 그대로 active. */
function master(servers: string[], broker: DmaBroker = 'KB', users: { dma: string; servers: string[] }[] | null = null): AdminAccountMaster {
  const list = users ?? [{ dma: 'kimtr', servers }];
  return {
    broker,
    accountNo: NO,
    name: '주식',
    branchNo: '00123',
    traderId: 'T00001',
    updatedAt: '2026-12-03T00:00:00Z',
    users: list.map((u, i) => ({
      dmaUserId: u.dma,
      emails: [],
      priority: i,
      servers: u.servers.map((serverKey) => ({ serverKey, state: 'active' as const })),
    })),
  };
}

interface OvOpts {
  /** 서버 → 예수금(원) · null = 값 모름. */
  costs: Record<string, number | null>;
  /** 'absent' = 상태 맵 없음(확인 전) · null = 맵은 있고 행 없음(시작 전). */
  sync?: AdminBudgetSyncAccount | null | 'absent';
  offline?: string[];
  orderServer?: string | null;
  defaultOrderServer?: string | null;
  broker?: DmaBroker;
  /** 사용자별 값(여러 사용자 계좌) — 없으면 kimtr 하나. */
  perUser?: Record<string, Record<string, number | null>>;
}

function overview(o: OvOpts): AdminUsersOverview {
  const broker = o.broker ?? 'KB';
  const accountView = (costs: Record<string, number | null>): AdminAccountView => ({
    broker,
    accountNo: NO,
    name: '주식',
    branchNo: '00123',
    traderId: 'T00001',
    priority: 0,
    servers: Object.keys(costs).map((serverKey) => ({ serverKey, tone: 'ok' as const, message: null, state: 'active' as const })),
    serverOnlyOn: [],
    orderServer: o.orderServer ?? null,
    defaultOrderServer: o.defaultOrderServer === undefined ? (broker === 'KB' ? 'KB120' : null) : o.defaultOrderServer,
    orderEndpoints: {},
    costs: Object.fromEntries(
      Object.entries(costs).map(([k, v]) => [k, v === null ? null : { budgetKrw: v, feePpm: 100, sellTaxPpm: 2000, budgetSource: 'live' as const }]),
    ),
  });
  const per = o.perUser ?? { kimtr: o.costs };
  const ov: AdminUsersOverview = {
    users: Object.entries(per).map(([dma, costs]) => ({
      email: `${dma}@example.invalid`,
      role: 'trader' as const,
      dmaUserId: dma,
      signedUp: true,
      accountCount: 1,
      servers: [],
      accounts: [accountView(costs)],
    })) as AdminUsersOverview['users'],
    pending: [],
    serverOnly: [],
    servers: [
      { key: 'KB120', broker: 'KB', enabled: true, isOrderServer: true },
      { key: 'KB117', broker: 'KB', enabled: true },
      { key: 'KB121', broker: 'KB', enabled: true },
      { key: 'KYOBO119', broker: 'KYOBO', enabled: true },
      { key: 'KYOBO112', broker: 'KYOBO', enabled: true },
    ],
  };
  if (o.sync !== 'absent') {
    ov.budgetSync = o.sync == null ? {} : { [budgetSyncKey(broker, NO)]: o.sync };
  }
  if (o.offline) ov.offlineServers = o.offline;
  return ov;
}

const sync = (s: Partial<AdminBudgetSyncAccount> & Pick<AdminBudgetSyncAccount, 'mode'>): AdminBudgetSyncAccount => ({
  pausedAt: null,
  stopReasons: [],
  caughtUp: false,
  ...s,
});

const ORDER = 387_401_657;
const LOWER = 383_602_554; // ORDER − 3,799,103
const HIGHER = 391_200_760; // ORDER + 3,799,103

function renderBlock(account: AdminAccountMaster, ov: AdminUsersOverview | null) {
  const onChanged = vi.fn();
  const r = render(<AccountBudgetSync account={account} overview={ov} onChanged={onChanged} />);
  return { onChanged, ...r };
}

const block = () => document.querySelector<HTMLElement>('[data-slot="account-budget-sync"]');
const chip = () => document.querySelector<HTMLElement>('[data-slot="account-budget-sync-chip"]');
const statusBox = () => document.querySelector<HTMLElement>('[data-slot="account-budget-sync-status"]');
const serverRow = (k: string) => document.querySelector<HTMLElement>(`[data-slot="account-budget-sync-server"][data-server="${k}"]`);
const serverKeys = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-slot="account-budget-sync-server"]')).map((e) => e.dataset.server);
const blockButtons = () => (block() ? within(block()!).queryAllByRole('button').map((b) => b.textContent) : []);

beforeEach(() => {
  pauseMock.mockReset();
  baselineMock.mockReset();
});

describe('① 블록 — 대상 · 확인 전', () => {
  it('대상 아님(서버 한 대) → 블록 DOM 없음', () => {
    renderBlock(master(['KB120']), overview({ costs: { KB120: ORDER }, sync: null }));
    expect(block()).toBeNull();
  });

  it('대상 아님(연결 0명) → 블록 DOM 없음', () => {
    renderBlock(master([], 'KB', []), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: null }));
    expect(block()).toBeNull();
  });

  it('개요에 동기화 상태 맵이 없음 → 「확인 전」 칩 · 상태 못 읽음 문장 · 단추 0개', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: 'absent' }));
    expect(chip()).toHaveTextContent('확인 전');
    expect(statusBox()).toHaveTextContent('동기화 상태를 읽지 못했어요 — 닫았다가 다시 열어 주세요');
    expect(blockButtons()).toEqual([]);
  });

  it('(IN-52) 맵은 있는데 그 계좌 항목을 server 가 버림(budgetSyncUnknown) → 「시작 전」 이 아니라 「확인 전」 · 단추 0개', () => {
    const ov = overview({ costs: { KB120: ORDER, KB117: ORDER }, sync: null });
    ov.budgetSyncUnknown = [budgetSyncKey('KB', NO)];
    renderBlock(master(['KB120', 'KB117']), ov);
    expect(chip()).toHaveTextContent('확인 전');
    expect(blockButtons()).toEqual([]);
  });

  it('맵은 있는데 그 계좌 행이 없음 → 「꺼짐」(시작 전)', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: ORDER }, sync: null }));
    expect(chip()).toHaveTextContent('꺼짐');
  });

  it('accountBudgetSyncView — 사용자 · 서버 자리를 서버 키로 접는다(등록 순 · 첫 사용자 값)', () => {
    const acc = master([], 'KB', [
      { dma: 'kimtr', servers: ['KB120'] },
      { dma: 'leetr', servers: ['KB117', 'KB120'] },
    ]);
    const ov = overview({ costs: {}, sync: null, perUser: { kimtr: { KB120: ORDER }, leetr: { KB117: LOWER, KB120: 1 } } });
    const v = accountBudgetSyncView(acc, ov);
    expect(v.servers).toEqual([
      { serverKey: 'KB120', budgetKrw: ORDER, connected: true },
      { serverKey: 'KB117', budgetKrw: LOWER, connected: true },
    ]);
    expect(v.orderServer).toBe('KB120');
    expect(v.status).toBe('off');
  });
});

describe('① 블록 — 시작 전', () => {
  it('값 다름 → 「꺼짐」 · 「기준점 맞추기」 · 시작 전 · 값 다름 문장 · 다른 값 글자 warn · 주문 서버 먼저 + 「주문」', () => {
    renderBlock(master(['KB117', 'KB120']), overview({ costs: { KB117: LOWER, KB120: ORDER }, sync: null }));
    expect(chip()).toHaveTextContent('꺼짐');
    expect(blockButtons()).toEqual(['기준점 맞추기']);
    expect(statusBox()).toHaveTextContent(
      'KB117 값이 달라요(383,602,554원) — 지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.',
    );
    expect(serverKeys()).toEqual(['KB120', 'KB117']);
    expect(serverRow('KB120')).toHaveTextContent('주문');
    expect(serverRow('KB120')).toHaveTextContent('387,401,657원');
    expect(serverRow('KB117')).not.toHaveTextContent('주문');
    const v117 = serverRow('KB117')!.querySelector('[data-slot="account-budget-sync-value"]')!;
    expect(v117).toHaveTextContent('383,602,554원');
    expect(v117.className).toContain('text-[var(--led-latent)]');
    const v120 = serverRow('KB120')!.querySelector('[data-slot="account-budget-sync-value"]')!;
    expect(v120.className).not.toContain('text-[var(--led-latent)]');
  });

  it('값 다름 · 다른 서버 둘 → 앞 조각을 「 · 」 로 잇는다(0 = 미설정)', () => {
    renderBlock(master(['KB120', 'KB117', 'KB121']), overview({ costs: { KB120: ORDER, KB117: LOWER, KB121: 0 }, sync: null }));
    expect(statusBox()).toHaveTextContent(
      'KB117 값이 달라요(383,602,554원) · KB121 값이 달라요(미설정) — 지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.',
    );
  });

  it('값 같음 → 시작 전 · 값 같음 문장(note)', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: ORDER }, sync: sync({ mode: 'off' }) }));
    expect(chip()).toHaveTextContent('꺼짐');
    expect(statusBox()!.textContent).toBe('지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.');
  });

  it('지정 주문 서버(KB117)가 먼저 · 「주문」', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: null, orderServer: 'KB117' }));
    expect(serverKeys()).toEqual(['KB117', 'KB120']);
    expect(serverRow('KB117')).toHaveTextContent('주문');
  });
});

describe('① 블록 — 켜짐 · 값이 달라요', () => {
  it('켜짐 · 따라잡지 않음 · 값 다름 → 「켜짐」 · 「멈춤」 · 상태 줄 없음 · 다른 값 글자 무색', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'on', caughtUp: false }) }));
    expect(chip()).toHaveTextContent('켜짐');
    expect(blockButtons()).toEqual(['멈춤']);
    expect(statusBox()?.textContent ?? '').toBe('');
    const v117 = serverRow('KB117')!.querySelector('[data-slot="account-budget-sync-value"]')!;
    expect(v117.className).not.toContain('text-[var(--led-latent)]');
  });

  it('켜짐 · 따라잡음 · 적음 → 「값이 달라요」 · 「기준점 맞추기」 + 「멈춤」 · 값이 다름 문장', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'on', caughtUp: true }) }));
    expect(chip()).toHaveTextContent('값이 달라요');
    expect(blockButtons()).toEqual(['기준점 맞추기', '멈춤']);
    expect(statusBox()).toHaveTextContent(
      '모든 서버가 다 받았는데도 KB117 이 3,799,103원 적어요 — 전달은 계속하고 있어요. 기준점을 맞추면 같아져요.',
    );
    const v117 = serverRow('KB117')!.querySelector('[data-slot="account-budget-sync-value"]')!;
    expect(v117.className).toContain('text-[var(--led-latent)]');
  });

  it('많으면 「많아요」', () => {
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: HIGHER }, sync: sync({ mode: 'on', caughtUp: true }) }));
    expect(statusBox()).toHaveTextContent(
      '모든 서버가 다 받았는데도 KB117 이 3,799,103원 많아요 — 전달은 계속하고 있어요. 기준점을 맞추면 같아져요.',
    );
  });

  it('다른 서버 둘 → 「KB117 이 … 적어요 · KB121 이 1,000원 많아요」', () => {
    renderBlock(
      master(['KB120', 'KB117', 'KB121']),
      overview({ costs: { KB120: ORDER, KB117: LOWER, KB121: ORDER + 1000 }, sync: sync({ mode: 'on', caughtUp: true }) }),
    );
    expect(statusBox()).toHaveTextContent(
      '모든 서버가 다 받았는데도 KB117 이 3,799,103원 적어요 · KB121 이 1,000원 많아요 — 전달은 계속하고 있어요. 기준점을 맞추면 같아져요.',
    );
  });
});

describe('① 블록 — 멈춤', () => {
  it('사람이 멈춤 → 「멈춤」(dim) · 「기준점 맞추고 다시 켜기」 · 멈춘 시각 KST', () => {
    renderBlock(
      master(['KB120', 'KB117']),
      overview({ costs: { KB120: ORDER, KB117: ORDER }, sync: sync({ mode: 'paused', pausedAt: '2026-12-04T01:12:00Z' }) }),
    );
    expect(chip()).toHaveTextContent('멈춤');
    expect(chip()!.className).toContain('text-[var(--muted-fg)]');
    expect(blockButtons()).toEqual(['기준점 맞추고 다시 켜기']);
    expect(statusBox()).toHaveTextContent(
      '12/4 10:12 에 멈췄어요 — 서버마다 따로 가고 있어요. 다시 켜면 값을 맞춘 뒤 그때부터 전달해요.',
    );
  });

  const stopped = (reasons: AdminBudgetSyncAccount['stopReasons'], broker: DmaBroker = 'KB', servers = ['KB120', 'KB117']) => {
    const costs = Object.fromEntries(servers.map((k) => [k, ORDER]));
    renderBlock(
      master(servers, broker),
      overview({ broker, costs, sync: sync({ mode: 'stopped', stopReasons: reasons }), defaultOrderServer: servers[0] }),
    );
  };
  const reasonLines = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-slot="account-budget-sync-reason"]')).map((e) => e.textContent);

  it('저절로 멈춤 · 시작 위치 없음 → 「멈춤」(err) · 「기준점 맞추고 다시 켜기」 · 이유 줄(role 없음)', () => {
    stopped([{ kind: 'no_position', servers: ['KB117'] }]);
    expect(chip()).toHaveTextContent('멈춤');
    expect(chip()!.className).toContain('text-[var(--destructive)]');
    expect(blockButtons()).toEqual(['기준점 맞추고 다시 켜기']);
    expect(reasonLines()).toEqual(['KB117 에 시작 위치가 없어요 — 기준점을 맞춰야 다시 전달돼요.']);
    const line = document.querySelector('[data-slot="account-budget-sync-reason"]')!;
    expect(line.getAttribute('role')).toBeNull();
  });

  it('옛 버전 서버 · 같은 식별자 · relay 오류 문구', () => {
    stopped([
      { kind: 'legacy_server', servers: ['KB117'] },
      { kind: 'same_epoch', servers: ['KB120', 'KB117'] },
      { kind: 'relay_error', servers: [] },
    ]);
    expect(reasonLines()).toEqual([
      'KB117 이 옛 버전이라 받을 수 없어요 — 서버를 올린 뒤 기준점을 맞춰 주세요',
      'KB120 과 KB117 의 주문 기록 식별자가 같아요 — 전달을 멈췄어요',
      '동기화 상태를 읽지 못했어요 — 닫았다가 다시 열어 주세요',
    ]);
  });

  it('조사 — 끝 숫자 한자어 읽기(KYOBO119 가 · KYOBO119 와)', () => {
    stopped(
      [
        { kind: 'legacy_server', servers: ['KYOBO119'] },
        { kind: 'same_epoch', servers: ['KYOBO119', 'KYOBO112'] },
      ],
      'KYOBO',
      ['KYOBO119', 'KYOBO112'],
    );
    expect(reasonLines()).toEqual([
      'KYOBO119 가 옛 버전이라 받을 수 없어요 — 서버를 올린 뒤 기준점을 맞춰 주세요',
      'KYOBO119 와 KYOBO112 의 주문 기록 식별자가 같아요 — 전달을 멈췄어요',
    ]);
  });
});

describe('① 블록 — 서버 값 줄 partial', () => {
  it('끊긴 서버 → 값 자리 「서버 연결 안 됨」 칩 · 값 같음 판정에서 빠짐', () => {
    renderBlock(
      master(['KB120', 'KB117']),
      overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: null, offline: ['KB117'] }),
    );
    expect(serverRow('KB117')).toHaveTextContent('서버 연결 안 됨');
    expect(serverRow('KB117')).not.toHaveTextContent('383,602,554원');
    expect(statusBox()!.textContent).toBe('지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.');
  });

  it('값 0 → 「미설정」 · 값 모름 → 「확인 전」', () => {
    renderBlock(master(['KB120', 'KB117', 'KB121']), overview({ costs: { KB120: ORDER, KB117: 0, KB121: null }, sync: sync({ mode: 'on' }) }));
    expect(serverRow('KB117')).toHaveTextContent('미설정');
    expect(serverRow('KB121')).toHaveTextContent('확인 전');
  });
});

describe('① 블록 — 「멈춤」', () => {
  const renderOn = () =>
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'on', caughtUp: true }) }));

  it('누르면 pause 1회 · 보내는 동안 머리 단추 전부 disabled · 멈춤 aria-busy · 성공 → onChanged 1회', async () => {
    let resolve!: (v: unknown) => void;
    pauseMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const { onChanged } = renderOn();
    fireEvent.click(screen.getByRole('button', { name: '멈춤' }));
    expect(pauseMock).toHaveBeenCalledTimes(1);
    expect(pauseMock).toHaveBeenCalledWith('KB', NO);
    expect(screen.getByRole('button', { name: '멈춤' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '멈춤' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: '기준점 맞추기' })).toBeDisabled();
    resolve({ ok: true });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: '멈춤' })).toBeEnabled();
  });

  it('실패 → 「멈추지 못했어요 — 다시 눌러 주세요」(role=alert) · 다시 누르면 줄이 사라짐', async () => {
    pauseMock.mockRejectedValueOnce(new ApiClientError({ code: 'RELAY_FAILED', message: '예수금 동기화 위치 없음 — 위치 설정이 먼저 필요합니다', status: 502 }));
    const { onChanged } = renderOn();
    fireEvent.click(screen.getByRole('button', { name: '멈춤' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('멈추지 못했어요 — 다시 눌러 주세요');
    expect(alert).toHaveAttribute('data-slot', 'account-budget-sync-pause-error');
    expect(onChanged).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('위치 설정');
    pauseMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: '멈춤' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('409 BUDGET_SYNC_NOT_ON(이미 다른 곳에서 꺼짐) → 실패 줄 없이 onChanged 1회(다시 읽어 실제 상태를 보인다)', async () => {
    pauseMock.mockRejectedValueOnce(new ApiClientError({ code: 'BUDGET_SYNC_NOT_ON', message: 'not on', status: 409 }));
    const { onChanged } = renderOn();
    fireEvent.click(screen.getByRole('button', { name: '멈춤' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '멈춤' })).toBeEnabled();
  });
});

describe('서버 문구 · 내부 이름을 보이지 않는다(재량 12)', () => {
  it('상태 8종 어디에도 epoch · seq · 위치 설정 · 예수금 동기화 위치 낱말이 없다(글자 · title)', () => {
    const states: OvOpts[] = [
      { costs: { KB120: ORDER, KB117: LOWER }, sync: 'absent' },
      { costs: { KB120: ORDER, KB117: LOWER }, sync: null },
      { costs: { KB120: ORDER, KB117: ORDER }, sync: null },
      { costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'on' }) },
      { costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'on', caughtUp: true }) },
      { costs: { KB120: ORDER, KB117: LOWER }, sync: sync({ mode: 'paused', pausedAt: '2026-12-04T01:12:00Z' }) },
      {
        costs: { KB120: ORDER, KB117: LOWER },
        sync: sync({
          mode: 'stopped',
          stopReasons: [
            { kind: 'no_position', servers: ['KB117'] },
            { kind: 'legacy_server', servers: ['KB117'] },
            { kind: 'same_epoch', servers: ['KB120', 'KB117'] },
            { kind: 'relay_error', servers: [] },
          ],
        }),
      },
      { costs: { KB120: ORDER, KB117: LOWER }, sync: null, offline: ['KB117'] },
    ];
    for (const s of states) {
      const { unmount } = renderBlock(master(['KB120', 'KB117']), overview(s));
      const text = block()!.textContent ?? '';
      const titles = Array.from(block()!.querySelectorAll('[title]')).map((e) => e.getAttribute('title')).join(' ');
      for (const word of ['epoch', 'seq', '위치 설정', '예수금 동기화 위치']) {
        expect(text).not.toContain(word);
        expect(titles).not.toContain(word);
      }
      unmount();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ② 「기준점 맞추기」 패널
// ─────────────────────────────────────────────────────────────────────────────

const panel = () => document.querySelector<HTMLElement>('[data-slot="account-budget-sync-panel"]');
const option = (name: string) => within(panel()!).getByRole('radio', { name: new RegExp(`^${name}`) });
const checkedNames = () =>
  within(panel()!)
    .getAllByRole('radio')
    .filter((r) => r.getAttribute('aria-checked') === 'true')
    .map((r) => r.dataset.option);
const customInput = () => within(panel()!).getByRole('textbox', { name: '직접 입력 금액(원)' }) as HTMLInputElement;
const runButton = () => within(panel()!).getByRole('button', { name: /맞추고 시작$/ });
const panelChips = () => Array.from(panel()!.querySelectorAll('[data-slot="reflect-chip"]')).map((c) => c.textContent);
const openPanel = (label = '기준점 맞추기') => fireEvent.click(within(block()!).getByRole('button', { name: label }));

describe('② 패널 — 열기 · 고르기', () => {
  const renderOff = (costs: Record<string, number | null> = { KB120: ORDER, KB117: LOWER }, extra: Partial<OvOpts> = {}) =>
    renderBlock(master(Object.keys(costs)), overview({ costs, sync: null, ...extra }));

  it('「기준점 맞추기」 → 패널 · 머리 단추 · 상태 줄 숨김 · 서버 값 줄 그대로 · 포커스 패널 · 주문 서버 미리 선택', () => {
    renderOff();
    openPanel();
    expect(panel()).not.toBeNull();
    expect(document.querySelector('[data-slot="account-budget-sync-actions"]')).toBeNull();
    expect(statusBox()).toBeNull();
    expect(serverKeys()).toEqual(['KB120', 'KB117']);
    expect(document.activeElement).toBe(panel());
    expect(checkedNames()).toEqual(['KB120']);
    expect(runButton()).toHaveTextContent('387,401,657원으로 맞추고 시작');
    expect(runButton()).toBeEnabled();
    expect(within(panel()!).getByRole('radiogroup', { name: '맞출 값' })).toBeInTheDocument();
  });

  it('설명 — 두 서버 · 세 서버', () => {
    const { unmount } = renderOff();
    openPanel();
    expect(panel()).toHaveTextContent('고른 값으로 두 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.');
    unmount();
    renderOff({ KB120: ORDER, KB117: LOWER, KB121: ORDER });
    openPanel();
    expect(panel()).toHaveTextContent('고른 값으로 세 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.');
  });

  it('(IN-55) 설명의 서버 수는 붙어 있는 서버만 — 세 서버 중 KB121 끊김 → 두 서버 · 두 서버 중 KB117 끊김 → 한 서버', () => {
    const { unmount } = renderOff({ KB120: ORDER, KB117: LOWER, KB121: ORDER }, { offline: ['KB121'] });
    openPanel();
    expect(panel()).toHaveTextContent('고른 값으로 두 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.');
    unmount();
    renderOff({ KB120: ORDER, KB117: LOWER }, { offline: ['KB117'] });
    openPanel();
    expect(panel()).toHaveTextContent('고른 값으로 한 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.');
  });

  it('「기준점 맞추고 다시 켜기」 도 같은 패널(제목 「기준점 맞추기」)', () => {
    renderBlock(
      master(['KB120', 'KB117']),
      overview({ costs: { KB120: ORDER, KB117: ORDER }, sync: sync({ mode: 'paused', pausedAt: '2026-12-04T01:12:00Z' }) }),
    );
    openPanel('기준점 맞추고 다시 켜기');
    expect(panel()).toHaveTextContent('기준점 맞추기');
    expect(checkedNames()).toEqual(['KB120']);
  });

  it('방향키 — 값 모름 · 끊긴 서버는 건너뜀(aria-disabled) · 마지막에서 「직접 입력」', () => {
    renderOff({ KB120: ORDER, KB117: null, KB121: ORDER }, { offline: ['KB121'] });
    openPanel();
    expect(option('KB117')).toHaveAttribute('aria-disabled', 'true');
    expect(option('KB121')).toHaveAttribute('aria-disabled', 'true');
    expect(option('KB117')).toHaveTextContent('확인 전');
    expect(option('KB121')).toHaveTextContent('서버 연결 안 됨');
    fireEvent.keyDown(option('KB120'), { key: 'ArrowDown' });
    expect(checkedNames()).toEqual(['custom']);
    fireEvent.keyDown(option('직접 입력'), { key: 'ArrowUp' });
    expect(checkedNames()).toEqual(['KB120']);
  });

  it('방향키 아래 → 다음 고를 수 있는 서버', () => {
    renderOff();
    openPanel();
    fireEvent.keyDown(option('KB120'), { key: 'ArrowDown' });
    expect(checkedNames()).toEqual(['KB117']);
    expect(runButton()).toHaveTextContent('383,602,554원으로 맞추고 시작');
  });

  it('직접 입력 — 포커스면 선택 · 빈 칸 · 0 은 「맞추고 시작」 비활성 · 콤마 · 13자리 상한', () => {
    renderOff();
    openPanel();
    fireEvent.focus(customInput());
    expect(checkedNames()).toEqual(['custom']);
    expect(runButton()).toHaveTextContent(/^맞추고 시작$/);
    expect(runButton()).toBeDisabled();
    fireEvent.change(customInput(), { target: { value: '0' } });
    expect(runButton()).toBeDisabled();
    fireEvent.change(customInput(), { target: { value: '1234567' } });
    expect(customInput().value).toBe('1,234,567');
    expect(runButton()).toHaveTextContent('1,234,567원으로 맞추고 시작');
    expect(runButton()).toBeEnabled();
    fireEvent.change(customInput(), { target: { value: '12345678901234' } });
    expect(customInput().value).toBe('1,234,567,890,123');
  });

  it('직접 입력 칸은 「직접 입력」 을 골랐을 때만 탭 순서에 든다(서버 값을 고른 채 Tab 으로 실행에 갈 수 있게)', () => {
    renderOff();
    openPanel();
    expect(checkedNames()).toEqual(['KB120']);
    expect(customInput()).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(option('KB120'), { key: 'End' });
    expect(checkedNames()).toEqual(['custom']);
    expect(customInput()).toHaveAttribute('tabindex', '0');
  });

  it('주문 서버 값을 모름 → 미리 선택 없음 · 실행 비활성 · 다른 서버를 고르면 켜짐', () => {
    renderOff({ KB120: null, KB117: LOWER });
    openPanel();
    expect(checkedNames()).toEqual([]);
    expect(runButton()).toBeDisabled();
    fireEvent.click(option('KB117'));
    expect(checkedNames()).toEqual(['KB117']);
    expect(runButton()).toHaveTextContent('383,602,554원으로 맞추고 시작');
    expect(runButton()).toBeEnabled();
  });

  it('「취소」 → 패널 닫힘 · 요청 0 · 다시 열면 주문 서버 미리 선택', () => {
    renderOff();
    openPanel();
    fireEvent.click(option('KB117'));
    fireEvent.click(within(panel()!).getByRole('button', { name: '취소' }));
    expect(panel()).toBeNull();
    expect(baselineMock).not.toHaveBeenCalled();
    expect(within(block()!).getByRole('button', { name: '기준점 맞추기' })).toBeInTheDocument();
    openPanel();
    expect(checkedNames()).toEqual(['KB120']);
  });
});

describe('② 패널 — 장중 줄', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const MARKET = '장 마감 뒤에 하는 것이 안전해요 — 맞추는 순간 체결이 겹치면 다시 어긋날 수 있어요.';
  const at = (iso: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
    renderBlock(master(['KB120', 'KB117']), overview({ costs: { KB120: ORDER, KB117: LOWER }, sync: null }));
    openPanel();
  };

  it('평일 10:00 KST → 보임', () => {
    at('2026-12-03T01:00:00Z');
    expect(panel()).toHaveTextContent(MARKET);
  });
  it('평일 21:00 KST → 안 보임', () => {
    at('2026-12-03T12:00:00Z');
    expect(panel()).not.toHaveTextContent(MARKET);
  });
  it('토요일 10:00 KST → 안 보임', () => {
    at('2026-12-05T01:00:00Z');
    expect(panel()).not.toHaveTextContent(MARKET);
  });
});

describe('② 패널 — 실행', () => {
  const renderOff = (costs: Record<string, number | null> = { KB120: ORDER, KB117: LOWER }) =>
    renderBlock(master(Object.keys(costs)), overview({ costs, sync: null }));

  it('실행 → baseline 1회 · 실행 중 실행 · 취소 disabled · 실행 aria-busy · 서버마다 「· 보내는 중」 칩', async () => {
    let resolve!: (v: unknown) => void;
    baselineMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const { onChanged } = renderOff();
    openPanel();
    fireEvent.click(runButton());
    expect(baselineMock).toHaveBeenCalledTimes(1);
    // WR-53 — 서버 값을 골랐으니 그 서버 · 단추에 적힌 값을 basis 로 싣는다.
    expect(baselineMock).toHaveBeenCalledWith('KB', NO, ORDER, { serverKey: 'KB120', budgetKrw: ORDER });
    expect(runButton()).toBeDisabled();
    expect(runButton()).toHaveAttribute('aria-busy', 'true');
    expect(runButton()).toHaveTextContent('387,401,657원으로 맞추고 시작');
    expect(within(panel()!).getByRole('button', { name: '취소' })).toBeDisabled();
    expect(panelChips()).toEqual(['KB120 · 보내는 중', 'KB117 · 보내는 중']);
    resolve({
      ok: true,
      results: [
        { server: 'KB120', outcome: 'ok', code: 0, message: '' },
        { server: 'KB117', outcome: 'ok', code: 0, message: '' },
      ],
    });
    await waitFor(() => expect(panel()).toBeNull());
    // 패널을 열 때 1회(WR-53 다시 읽기) + 성공 뒤 1회.
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(within(block()!).getByRole('button', { name: '기준점 맞추기' }));
  });

  it('결과 0건(옛 빌드 서버) → 전부 ok 와 같이 패널 닫힘 · 실행 뒤 onChanged 1회 · 칩 · 실패 줄 없음', async () => {
    baselineMock.mockResolvedValue({ ok: true, results: [] });
    const { onChanged } = renderOff();
    openPanel();
    onChanged.mockClear(); // 패널 열 때 다시 읽기(WR-53)는 따로 시험한다.
    fireEvent.click(runButton());
    await waitFor(() => expect(panel()).toBeNull());
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('일부 실패 → 패널 유지 · 칩 「KB120」 · 「KB117 · 실패」 · 일부 실패 줄(alert) · 실행 뒤 onChanged 1회 · title 에 원문 없음', async () => {
    baselineMock.mockResolvedValue({
      ok: true,
      results: [
        { server: 'KB120', outcome: 'ok', code: 0, message: '' },
        { server: 'KB117', outcome: 'failed', code: 1, message: '예수금 동기화 위치 없음 — 위치 설정이 먼저 필요합니다' },
      ],
    });
    const { onChanged } = renderOff();
    openPanel();
    onChanged.mockClear();
    fireEvent.click(runButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('KB117 에는 맞추지 못했어요 — 다시 누르면 고른 값으로 모든 서버를 다시 맞춰요');
    expect(alert).toHaveAttribute('data-slot', 'account-budget-sync-partial');
    expect(panel()).not.toBeNull();
    expect(panelChips()).toEqual(['KB120', 'KB117 · 실패']);
    expect(onChanged).toHaveBeenCalledTimes(1);
    const titles = Array.from(panel()!.querySelectorAll('[title]')).map((e) => e.getAttribute('title')).join(' ');
    expect(titles).not.toContain('위치 설정');
    expect(block()!.textContent).not.toContain('위치 설정');
  });

  it('둘 실패 → 「KB117 · KB121 에는 …」 · 응답 없음 · 서버 연결 안 됨 낱말 칩', async () => {
    baselineMock.mockResolvedValue({
      ok: true,
      results: [
        { server: 'KB120', outcome: 'ok', code: 0, message: '' },
        { server: 'KB117', outcome: 'timeout', code: 0, message: '' },
        { server: 'KB121', outcome: 'offline', code: 0, message: '' },
      ],
    });
    renderOff({ KB120: ORDER, KB117: LOWER, KB121: ORDER });
    openPanel();
    fireEvent.click(runButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('KB117 · KB121 에는 맞추지 못했어요 — 다시 누르면 고른 값으로 모든 서버를 다시 맞춰요');
    expect(panelChips()).toEqual(['KB120', 'KB117 · 응답 없음', 'KB121 · 서버 연결 안 됨']);
  });

  it('409 BUDGET_SYNC_BUSY(basis 대조 거절 포함) → 패널 · 선택 유지 · 거절 줄(alert) · 개요 다시 읽기 1회 · 선택을 바꾸면 줄이 사라짐', async () => {
    baselineMock.mockRejectedValue(new ApiClientError({ code: 'BUDGET_SYNC_BUSY', message: 'relay busy epoch', status: 409 }));
    const { onChanged } = renderOff();
    openPanel();
    onChanged.mockClear();
    fireEvent.click(runButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('방금 체결이 있어 지금은 맞출 수 없어요 — 체결이 멈춘 뒤 다시 눌러 주세요');
    expect(alert).toHaveAttribute('data-slot', 'account-budget-sync-reject');
    expect(checkedNames()).toEqual(['KB120']);
    // WR-53 — 고른 서버 값이 그 사이 바뀌었을 수 있어 개요를 다시 읽는다(다음 누름이 새 값 · 새 basis 로).
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(block()!.textContent).not.toContain('epoch');
    fireEvent.click(option('KB117'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('(WR-53) 패널을 열면 개요를 한 번 다시 읽는다 · 다시 읽은 값이 오면 실행 단추와 basis 가 같은 새 값', async () => {
    baselineMock.mockReturnValue(new Promise(() => {}));
    const acc = master(['KB120', 'KB117']);
    const { onChanged, rerender } = renderOff();
    openPanel();
    expect(onChanged).toHaveBeenCalledTimes(1);
    rerender(<AccountBudgetSync account={acc} overview={overview({ costs: { KB120: HIGHER, KB117: LOWER }, sync: null })} onChanged={onChanged} />);
    expect(runButton()).toHaveTextContent('391,200,760원으로 맞추고 시작');
    fireEvent.click(runButton());
    expect(baselineMock).toHaveBeenCalledWith('KB', NO, HIGHER, { serverKey: 'KB120', budgetKrw: HIGHER });
  });

  it('(WR-53) 직접 입력 → basis 없이 보낸다', () => {
    baselineMock.mockReturnValue(new Promise(() => {}));
    renderOff();
    openPanel();
    fireEvent.change(customInput(), { target: { value: '1234567' } });
    fireEvent.click(runButton());
    expect(baselineMock).toHaveBeenCalledWith('KB', NO, 1_234_567, undefined);
  });

  it('409 BUDGET_SYNC_NOT_READY → 보충 N2 문구 · 「방금 체결」 문장 없음', async () => {
    baselineMock.mockRejectedValue(new ApiClientError({ code: 'BUDGET_SYNC_NOT_READY', message: 'x', status: 409 }));
    renderOff();
    openPanel();
    fireEvent.click(runButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('체결 기록을 아직 확인하지 못해 지금은 맞출 수 없어요 — 잠시 뒤 다시 눌러 주세요');
    expect(panel()).not.toHaveTextContent('방금 체결이 있어');
  });

  it('그 밖 실패(502 · 네트워크) → 「기준점을 맞추지 못했어요 — 다시 눌러 주세요」 · 다시 누르면 줄 지움', async () => {
    baselineMock.mockRejectedValueOnce(new ApiClientError({ code: 'RELAY_FAILED', message: '위치 설정 실패', status: 502 }));
    renderOff();
    openPanel();
    fireEvent.click(runButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('기준점을 맞추지 못했어요 — 다시 눌러 주세요');
    expect(alert).toHaveAttribute('data-slot', 'account-budget-sync-failed');
    expect(block()!.textContent).not.toContain('위치 설정');
    baselineMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(runButton());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
