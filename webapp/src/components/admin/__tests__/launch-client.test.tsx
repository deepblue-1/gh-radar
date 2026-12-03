import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { LaunchServersResponse } from '@gh-radar/shared';

import { LaunchClient } from '../launch-client';

/**
 * Phase 35 REVIEW IN-01 — `/admin/launch` 쿼리 정본화. 잘못된 `tab` · `d` · `fire` · `range` · `gw`(quick-261107-iep) 는 그 키만 `router.replace` 로
 * 지우고 다른 키는 보존한다(공유 주소와 실제 화면이 갈라지지 않게). 탭 본문은 받기를 하므로 대역으로 바꾼다.
 *
 * quick-261203-che — 서버 칩 · 기본 gw 는 받은 레지스트리 목록(`fetchLaunchServers` · GET /api/admin/launch/servers)을 따른다.
 * 받는 중에는 칩 · 탭 본문이 없고 ?gw 를 지우지 않는다(목록이 온 뒤에만) · 실패는 오류 줄 + 「다시 시도」 · 정적 대체 목록 없음.
 */

const nav = vi.hoisted(() => ({
  query: '',
  replace: vi.fn(),
  push: vi.fn(),
  /** 같은 주소면 같은 객체 — Next 의 useSearchParams 처럼 주소가 바뀔 때만 새 값(목록 상태 변화로 다시 그려도 effect 가 다시 돌지 않게). */
  params: null as { query: string; value: URLSearchParams } | null,
}));
const api = vi.hoisted(() => ({ fetchLaunchServers: vi.fn() }));

/** 같은 router 객체 — Next 의 useRouter 처럼 렌더마다 새로 만들지 않는다. */
const router = vi.hoisted(() => ({
  replace: (...a: unknown[]) => nav.replace(...a),
  push: (...a: unknown[]) => nav.push(...a),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => {
    if (nav.params?.query !== nav.query) nav.params = { query: nav.query, value: new URLSearchParams(nav.query) };
    return nav.params.value;
  },
}));
vi.mock('@/lib/launch-api', () => ({ fetchLaunchServers: () => api.fetchLaunchServers() }));
vi.mock('../launch-map-tab', () => ({
  LaunchMapTab: ({ fire, gw }: { fire: string; gw: string }) => <div data-slot="map" data-fire={fire} data-gw={gw} />,
}));
vi.mock('../launch-orders-tab', () => ({
  LaunchOrdersTab: ({ fire, gw }: { fire: string; gw: string }) => <div data-slot="orders" data-fire={fire} data-gw={gw} />,
}));

/** 운영 꼴 — 서버 관리 화면 순 · KB121(꺼짐) 없음. */
const SERVERS = ['KB120', 'KB117', 'KYOBO119', 'KYOBO112'];

/** 끝나지 않은 목록 받기 — 테스트가 resolve · reject 한다. */
function pendingServers() {
  let resolve!: (v: LaunchServersResponse) => void;
  let reject!: (e: unknown) => void;
  const p = new Promise<LaunchServersResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { p, resolve, reject };
}

/** 목록이 온 뒤의 탭 본문(주문 내역 · 경계 지도 대역). */
const findBody = async (slot: 'orders' | 'map', container: HTMLElement) => {
  await waitFor(() => expect(container.querySelector(`[data-slot="${slot}"]`)).not.toBeNull());
  return container.querySelector(`[data-slot="${slot}"]`)!;
};

beforeEach(() => {
  api.fetchLaunchServers.mockResolvedValue({ servers: SERVERS });
});

afterEach(() => {
  nav.replace.mockReset();
  nav.push.mockReset();
  api.fetchLaunchServers.mockReset();
});

describe('LaunchClient — 쿼리 정본화', () => {
  it('잘못된 ?fire → q16 으로 그리고 fire 만 지운다(다른 키 보존)', async () => {
    nav.query = 'tab=orders&fire=nxt&d=20261026';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-fire')).toBe('q16');
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith('/admin/launch?tab=orders&d=20261026');
  });

  it('올바른 ?fire=n0930 은 그대로 · replace 없음', async () => {
    nav.query = 'fire=n0930';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-fire')).toBe('n0930');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('?fire=g0830 — 주문 내역은 08:30 그대로 · 경계 지도는 16:00 을 그린다(08:30 비활성 · 261127) · replace 없음', async () => {
    nav.query = 'tab=orders&fire=g0830';
    const a = render(<LaunchClient />);
    expect((await findBody('orders', a.container)).getAttribute('data-fire')).toBe('g0830');
    a.unmount();
    nav.query = 'tab=map&fire=g0830';
    const b = render(<LaunchClient />);
    expect((await findBody('map', b.container)).getAttribute('data-fire')).toBe('q16');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('잘못된 fire · range 가 함께면 한 번에 둘 다 지운다', async () => {
    nav.query = 'tab=map&range=30d&fire=x';
    const { container } = render(<LaunchClient />);
    await findBody('map', container);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith('/admin/launch?tab=map');
  });

  it('쿼리 없음 → 주문 탭 gw = 목록 첫 칸 KB120 · KB120 칩 선택 · replace 없음', async () => {
    nav.query = '';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KB120');
    expect(screen.getByRole('radio', { name: 'KB120' })).toHaveAttribute('aria-checked', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('칩 = 받은 목록 순 KB120 → KB117 → 교보119 → 교보112 (KB121 없음)', async () => {
    nav.query = '';
    render(<LaunchClient />);
    await screen.findByRole('radiogroup', { name: '발사 서버' });
    expect(screen.getAllByRole('radio').map((c) => c.textContent)).toEqual(['KB120', 'KB117', '교보119', '교보112']);
  });

  it('목록 첫 칸이 기본이다 — 목록이 KYOBO119 부터면 KYOBO119', async () => {
    api.fetchLaunchServers.mockResolvedValue({ servers: ['KYOBO119', 'KB120'] });
    nav.query = '';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KYOBO119');
  });

  it('?gw=KB117 → 탭 본문 data-gw=KB117 · KB117 칩 선택 · replace 없음', async () => {
    nav.query = 'gw=KB117';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KB117');
    expect(screen.getByRole('radio', { name: 'KB117' })).toHaveAttribute('aria-checked', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('?gw=KYOBO112 는 그대로 · replace 없음', async () => {
    nav.query = 'gw=KYOBO112&d=20261026';
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KYOBO112');
    expect(screen.getByRole('radio', { name: '교보112' })).toHaveAttribute('aria-checked', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it.each(['KB121', 'kyobo119', ''])('잘못된 ?gw=%s → 목록이 온 뒤 KB120 으로 그리고 gw 만 지운다(다른 키 보존)', async (raw) => {
    nav.query = `tab=orders&gw=${raw}&d=20261026&fire=n0930`;
    const { container } = render(<LaunchClient />);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KB120');
    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(1));
    expect(nav.replace).toHaveBeenCalledWith('/admin/launch?tab=orders&d=20261026&fire=n0930');
  });

  it('?tab=map&gw=KYOBO112 → 지도 탭 gw = KYOBO112 · replace 없음', async () => {
    nav.query = 'tab=map&gw=KYOBO112';
    const { container } = render(<LaunchClient />);
    expect((await findBody('map', container)).getAttribute('data-gw')).toBe('KYOBO112');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('잘못된 fire 는 바로 지우고 · 잘못된 gw 는 목록이 온 뒤 지운다(마지막 주소 = 둘 다 지운 주소)', async () => {
    const list = pendingServers();
    api.fetchLaunchServers.mockReturnValue(list.p);
    nav.query = 'fire=x&gw=KB121&range=20d';
    const { container, rerender } = render(<LaunchClient />);
    // 받는 중 — fire 만 지운다(gw 는 목록을 모르므로 그대로).
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenNthCalledWith(1, '/admin/launch?gw=KB121&range=20d');
    // router.replace 가 주소를 바꿨다고 보고 다시 그린다(fire 없음) → 목록 도착.
    nav.query = 'gw=KB121&range=20d';
    rerender(<LaunchClient />);
    list.resolve({ servers: SERVERS });
    await findBody('orders', container);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(2));
    expect(nav.replace).toHaveBeenLastCalledWith('/admin/launch?range=20d');
  });
});

describe('LaunchClient — 서버 목록 받기 (quick-261203-che)', () => {
  it('받는 중: 칩 · 탭 본문 없음 · 자리 줄(aria-busy) · ?gw=KB121 이어도 replace 없음 → 목록이 오면 gw 만 지운다', async () => {
    const list = pendingServers();
    api.fetchLaunchServers.mockReturnValue(list.p);
    nav.query = 'gw=KB121&d=20261026';
    const { container } = render(<LaunchClient />);
    const slot = container.querySelector('[data-slot="launch-servers-loading"]');
    expect(slot).not.toBeNull();
    expect(slot).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelector('[data-slot="launch-server-chips"]')).toBeNull();
    expect(container.querySelector('[data-slot="orders"]')).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
    list.resolve({ servers: SERVERS });
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KB120');
    expect(container.querySelector('[data-slot="launch-servers-loading"]')).toBeNull();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(1));
    expect(nav.replace).toHaveBeenCalledWith('/admin/launch?d=20261026');
  });

  it('받기 실패: 「발사 서버 목록을 불러오지 못했어요」 + 「다시 시도」 → 다시 받기 · 성공하면 칩이 나온다', async () => {
    const user = userEvent.setup();
    api.fetchLaunchServers.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ servers: SERVERS });
    nav.query = 'gw=KB117';
    const { container } = render(<LaunchClient />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-slot', 'launch-servers-error');
    expect(alert).toHaveTextContent('발사 서버 목록을 불러오지 못했어요');
    expect(container.querySelector('[data-slot="launch-server-chips"]')).toBeNull();
    expect(container.querySelector('[data-slot="orders"]')).toBeNull();
    // 실패 중에는 ?gw 를 지우지 않는다(목록을 모른다).
    expect(nav.replace).not.toHaveBeenCalled();
    expect(api.fetchLaunchServers).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(api.fetchLaunchServers).toHaveBeenCalledTimes(2);
    expect((await findBody('orders', container)).getAttribute('data-gw')).toBe('KB117');
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('켜진 서버 0대: 「켜진 발사 서버가 없어요」 · 칩 · 탭 본문 없음', async () => {
    api.fetchLaunchServers.mockResolvedValue({ servers: [] });
    nav.query = '';
    const { container } = render(<LaunchClient />);
    await waitFor(() => expect(container.querySelector('[data-slot="launch-servers-empty"]')).not.toBeNull());
    expect(container.querySelector('[data-slot="launch-servers-empty"]')).toHaveTextContent('켜진 발사 서버가 없어요');
    expect(container.querySelector('[data-slot="launch-server-chips"]')).toBeNull();
    expect(container.querySelector('[data-slot="orders"]')).toBeNull();
  });
});

describe('LaunchClient — 상단 순서 · 이름', () => {
  it('제목 「러쉬 주문」 · 설명 문단 없음', async () => {
    nav.query = '';
    const { container } = render(<LaunchClient />);
    expect(screen.getByRole('heading', { level: 1, name: '러쉬 주문' })).toBeInTheDocument();
    expect(container.querySelector('[data-slot="page-header"] p')).toBeNull();
    await findBody('orders', container);
  });

  it('주문 내역 — 탭 줄 → 서버 칩(1개) → 탭 본문 순서', async () => {
    nav.query = '';
    const { container } = render(<LaunchClient />);
    const orders = await findBody('orders', container);
    const tablist = screen.getByRole('tablist');
    const chips = container.querySelector('[data-slot="launch-server-chips"]')!;
    expect(chips).not.toBeNull();
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1);
    expect(tablist.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chips.compareDocumentPosition(orders) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('경계 지도 — 서버 칩 1개 · 탭 줄 다음 · 지도 본문 앞', async () => {
    nav.query = 'tab=map';
    const { container } = render(<LaunchClient />);
    const map = await findBody('map', container);
    const tablist = screen.getByRole('tablist');
    const chips = container.querySelectorAll('[data-slot="launch-server-chips"]');
    expect(chips).toHaveLength(1);
    expect(tablist.compareDocumentPosition(chips[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chips[0]!.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('문서 제목 — 「러쉬 주문 · Admin」 · ?d 있으면 날짜 붙음', async () => {
    nav.query = '';
    const a = render(<LaunchClient />);
    expect(document.title).toBe('러쉬 주문 · Admin');
    await findBody('orders', a.container);
    a.unmount();
    nav.query = 'd=20261026';
    const b = render(<LaunchClient />);
    expect(document.title).toBe('러쉬 주문 · Admin · 10/26');
    await findBody('orders', b.container);
  });

  it('칩 「KB117」 클릭 → replace 가 다른 키를 보존한 gw=KB117 주소', async () => {
    const user = userEvent.setup();
    nav.query = 'tab=orders&d=20261026&fire=n0930';
    render(<LaunchClient />);
    await user.click(await screen.findByRole('radio', { name: 'KB117' }));
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith('/admin/launch?tab=orders&d=20261026&fire=n0930&gw=KB117');
    expect(nav.push).not.toHaveBeenCalled();
  });
});
