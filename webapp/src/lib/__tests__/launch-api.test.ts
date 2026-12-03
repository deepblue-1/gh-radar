import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LaunchPlanResponse } from '@gh-radar/shared';

/**
 * launch-api 단위 테스트 (Phase 35 · 35 R3-IN-03).
 *
 * 잠그는 것: `fetchLaunchPlan` 의 진행 중 요청 합치기(`joined`)와 `{ fresh: true }` 우회(35 R2-WR-01 — 저장 뒤 다시 읽기가
 * 먼저 나간 요청의 옛 응답을 받지 않게). 지도 탭 테스트는 `fetchLaunchPlan` 을 통째로 목으로 바꾸므로 이 분기를 보지 않는다.
 * 하네스: `authFetch` 만 목(경로 · 진행 중 약속을 테스트가 쥔다).
 */

const authFetchMock = vi.fn();
vi.mock('../auth-fetch', () => ({ authFetch: (...args: unknown[]) => authFetchMock(...args) }));

import { ApiClientError } from '../api';
import { fetchLaunchPlan, fetchLaunchServers, saveLaunchTailProbe } from '../launch-api';

const PATH = '/api/admin/launch/plan';
const respOf = (rev: number): LaunchPlanResponse => ({
  servers: { KB120: { status: 'ok', plan_rev: rev, updated_at: null, entries: [] } },
  changes: [],
  tail_probe_changes: [],
});

/** 끝나지 않은 authFetch 약속 하나 — 테스트가 resolve · reject 한다. */
function pending() {
  let resolve!: (v: LaunchPlanResponse) => void;
  let reject!: (e: unknown) => void;
  const p = new Promise<LaunchPlanResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { p, resolve, reject };
}

afterEach(() => {
  authFetchMock.mockReset();
});

describe('fetchLaunchPlan — 진행 중 요청 합치기 · fresh 우회 (35 R2-WR-01 · R3-IN-03)', () => {
  it('fresh 없음 — 진행 중 요청에 합친다(authFetch 1회 · 두 호출이 같은 응답)', async () => {
    const a = pending();
    authFetchMock.mockReturnValueOnce(a.p);
    const first = fetchLaunchPlan();
    const second = fetchLaunchPlan();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(authFetchMock).toHaveBeenCalledWith(PATH);
    a.resolve(respOf(1));
    await expect(first).resolves.toEqual({ kind: 'ready', resp: respOf(1) });
    await expect(second).resolves.toEqual({ kind: 'ready', resp: respOf(1) });
  });

  it('{ fresh: true } — 진행 중 요청이 있어도 새로 보낸다(authFetch 2회) · 먼저 나간 요청의 옛 응답을 받지 않는다', async () => {
    const old = pending();
    const fresh = pending();
    authFetchMock.mockReturnValueOnce(old.p).mockReturnValueOnce(fresh.p);
    const first = fetchLaunchPlan();
    const reread = fetchLaunchPlan({ fresh: true });
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(authFetchMock).toHaveBeenNthCalledWith(2, PATH);
    // 새 요청이 먼저 오고 옛 요청이 늦게 와도 각자 제 응답이다.
    fresh.resolve(respOf(2));
    await expect(reread).resolves.toEqual({ kind: 'ready', resp: respOf(2) });
    old.resolve(respOf(1));
    await expect(first).resolves.toEqual({ kind: 'ready', resp: respOf(1) });
  });

  it('{ fresh: true } 는 합치기 자리를 차지하지 않는다 — 그 뒤 fresh 없는 요청은 진행 중 fresh 에 합치지 않고 새로 보낸다', async () => {
    const fresh = pending();
    const plain = pending();
    authFetchMock.mockReturnValueOnce(fresh.p).mockReturnValueOnce(plain.p);
    const reread = fetchLaunchPlan({ fresh: true });
    const next = fetchLaunchPlan();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    plain.resolve(respOf(3));
    fresh.resolve(respOf(2));
    await expect(reread).resolves.toEqual({ kind: 'ready', resp: respOf(2) });
    await expect(next).resolves.toEqual({ kind: 'ready', resp: respOf(3) });
  });

  it('끝난 요청은 합치기 자리에서 빠진다(실패 포함) — 다음 호출은 새 요청', async () => {
    authFetchMock.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(respOf(4));
    await expect(fetchLaunchPlan()).rejects.toThrow('network');
    await expect(fetchLaunchPlan()).resolves.toEqual({ kind: 'ready', resp: respOf(4) });
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it('404 → absent · 그 밖 오류는 그대로 throw (fresh 도 같다)', async () => {
    authFetchMock
      .mockRejectedValueOnce(new ApiClientError({ code: 'NOT_FOUND', message: 'x', status: 404 }))
      .mockRejectedValueOnce(new ApiClientError({ code: 'X', message: 'x', status: 502 }));
    await expect(fetchLaunchPlan({ fresh: true })).resolves.toEqual({ kind: 'absent' });
    await expect(fetchLaunchPlan({ fresh: true })).rejects.toBeInstanceOf(ApiClientError);
  });
});

describe('fetchLaunchPlan — 뒤탐침 이력 빈 키 채움 (quick-261107-l7w)', () => {
  it('구 server 응답(tail_probe_changes 없음) → [] 로 채운다 · 있으면 그대로', async () => {
    const old: LaunchPlanResponse = { servers: {}, changes: [] };
    const row = {
      id: 1,
      at: '2026-11-07T06:00:00+00:00',
      admin_email: 'a@b.c',
      gateway: 'KB120',
      fire: 'q16' as const,
      before_count: 5,
      before_step_us: 10,
      after_count: 3,
      after_step_us: 20,
      outcome: 'ok' as const,
      code: null,
      message: null,
      plan_rev: 4,
    };
    authFetchMock.mockResolvedValueOnce(old).mockResolvedValueOnce({ ...old, tail_probe_changes: [row] });
    await expect(fetchLaunchPlan({ fresh: true })).resolves.toEqual({
      kind: 'ready',
      resp: { servers: {}, changes: [], tail_probe_changes: [] },
    });
    await expect(fetchLaunchPlan({ fresh: true })).resolves.toEqual({
      kind: 'ready',
      resp: { servers: {}, changes: [], tail_probe_changes: [row] },
    });
  });
});

describe('saveLaunchTailProbe (quick-261125-lju)', () => {
  it('PUT /api/admin/launch/tail-probe/:gateway/:fire · 바디 { market, offsets_us } · 상한 RELAY_TIMEOUT_MS', async () => {
    authFetchMock.mockResolvedValueOnce({ result: { server: 'KB120', outcome: 'ok' }, plan: null, change: null });
    await saveLaunchTailProbe('KB120', 'n0930', 'Q', [-30, -20]);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = authFetchMock.mock.calls[0] as [string, { method: string; body: string; timeoutMs: number }];
    expect(path).toBe('/api/admin/launch/tail-probe/KB120/n0930');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ market: 'Q', offsets_us: [-30, -20] });
    expect(init.timeoutMs).toBeGreaterThan(15_000);
  });
});

describe('fetchLaunchServers — 발사 서버 목록(quick-261203-che)', () => {
  it('경로 /api/admin/launch/servers · 진행 중 요청 합치기(authFetch 1회)', async () => {
    let resolve!: (v: { servers: string[] }) => void;
    authFetchMock.mockReturnValueOnce(new Promise((res) => (resolve = res)));
    const a = fetchLaunchServers();
    const b = fetchLaunchServers();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(authFetchMock).toHaveBeenCalledWith('/api/admin/launch/servers');
    resolve({ servers: ['KB120', 'KB117'] });
    await expect(a).resolves.toEqual({ servers: ['KB120', 'KB117'] });
    await expect(b).resolves.toEqual({ servers: ['KB120', 'KB117'] });
  });

  it('실패한 요청은 합치기 자리에서 빠진다 — 「다시 시도」 는 새 요청(authFetch 2회)', async () => {
    authFetchMock.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ servers: ['KB120'] });
    await expect(fetchLaunchServers()).rejects.toThrow('boom');
    await expect(fetchLaunchServers()).resolves.toEqual({ servers: ['KB120'] });
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });
});
