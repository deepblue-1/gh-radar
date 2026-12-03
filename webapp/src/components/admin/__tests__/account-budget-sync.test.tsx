import { beforeEach, describe, expect, it, vi } from 'vitest';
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
