'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import type { LaunchFire, LaunchRange, LimitupDate } from '@gh-radar/shared';

import { PageHeader } from '@/components/layout/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fetchLaunchServers } from '@/lib/launch-api';
import { launchFireParamOf, launchGatewayParamOf, launchTabOf, type LaunchTab } from '@/lib/launch-format';
import { launchRangeParamOf } from '@/lib/launch-map';
import { fmtYmdShort, parseYmdParam } from '@/lib/limitup-report';

import { LaunchMapTab } from './launch-map-tab';
import { LaunchOrdersTab } from './launch-orders-tab';
import { LaunchServerChips } from './launch-server-chips';

/**
 * LaunchClient — `/admin/launch` 본문 (Phase 35 · D-11 · D-12 · 채택 목업 변형 A · 메뉴 1개 + 탭).
 *
 * 쿼리가 진실 원본이다(새로고침 · 공유 주소 그대로).
 * - `tab` — 'orders'(기본 · 주문 내역) · 'map'(경계 지도 · 35-08). 그 밖 값은 `router.replace` 로 지운다.
 *   탭 전환은 `router.replace` 이고 다른 키(d · fire · range)를 보존한다 — 두 탭이 같은 `fire` 를 본다.
 * - `d` — YYYYMMDD(`parseYmdParam`). 없으면 최신(server 가 정한다). 형식 오류는 `router.replace` 로 d 만 지운다.
 *   날짜 이동 = `router.push`(뒤로 가기로 이전 날).
 * - `fire` — q16(기본) · n0930 · g0830(08:30 G2 · quick-261125-c2i — shared `LAUNCH_FIRE_KEYS`). 그 밖 값은 `router.replace` 로 지운다. 두 탭 공용. 주문 내역은 전환해도 다시 받지 않고(한 응답에 두 발사가 다 있다),
 *   경계 지도는 발사 기준별 응답이라 전환마다 1건 받는다. 경계 지도는 08:30 을 고를 수 없고(증권사 예약 주문 사용) fire=g0830 이면 16:00 을 그린다.
 * - `range` — 경계 지도 프리셋 10d(기본) · 20d · all. 잘못된 값은 `router.replace` 로 지운다. 칩 전환 = `router.replace`.
 * - `gw` — 발사 서버 키 = 서버 레지스트리 켜진 서버(GET /api/admin/launch/servers · 서버 관리 화면 순) · 기본 = 목록 첫 칸 ·
 *   목록 밖 값(꺼진 KB121 · 소문자 · 빈 값)은 목록이 온 뒤 `router.replace` 로 지운다 · 받는 중엔 칩 · 탭 본문을 그리지 않는다 ·
 *   정적 대체 목록 없음 — 실패하면 오류 줄 + 「다시 시도」(quick-261203-che). 두 탭 공용이고
 *   탭 줄 아래 · 컨트롤 줄 위(Tabs 안 · 탭 패널 밖 한 벌 · quick-261107-jhk H1) 서버 칩(`LaunchServerChips`)이 고른다(칩 전환 = `router.replace`). 클라이언트 필터라 서버를 바꿔도
 *   주문 내역 · 지도 · 계획을 다시 받지 않는다.
 * 갱신은 언제나 다른 키를 보존한 URLSearchParams 로 한다.
 */

const BASE = '/admin/launch';
const TITLE = '러쉬 주문 · Admin';
/** 지금 그리는 탭. */
const AVAILABLE_TABS: readonly LaunchTab[] = ['orders', 'map'];

/** 발사 서버 목록 받기 상태 — 받는 중 · 실패 · 받음(켜진 서버 키 · 서버 관리 화면 순). */
type ServersState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; keys: readonly string[] };

export function LaunchClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [servers, setServers] = useState<ServersState>({ kind: 'loading' });
  const [serversAttempt, setServersAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setServers((cur) => (cur.kind === 'loading' ? cur : { kind: 'loading' }));
    fetchLaunchServers().then(
      (resp) => {
        if (alive) setServers({ kind: 'ready', keys: resp.servers });
      },
      () => {
        if (alive) setServers({ kind: 'error' });
      },
    );
    return () => {
      alive = false;
    };
  }, [serversAttempt]);

  const rawTab = searchParams.get('tab');
  const parsedTab = launchTabOf(rawTab);
  const tab: LaunchTab = parsedTab !== null && AVAILABLE_TABS.includes(parsedTab) ? parsedTab : 'orders';
  const badTab = rawTab !== null && rawTab !== tab;

  const rawD = searchParams.get('d');
  const d = parseYmdParam(rawD);
  const badD = rawD !== null && d === null;

  const rawFire = searchParams.get('fire');
  const parsedFire = launchFireParamOf(rawFire);
  const fire: LaunchFire = parsedFire ?? 'q16';
  const badFire = rawFire !== null && parsedFire === null;

  const rawRange = searchParams.get('range');
  const parsedRange = launchRangeParamOf(rawRange);
  const range: LaunchRange = parsedRange ?? '10d';
  const badRange = rawRange !== null && parsedRange === null;

  // gw 는 목록이 온 뒤에만 정한다 — 받는 중 · 실패 중에는 null(칩 · 탭 본문 없음) · ?gw 도 지우지 않는다.
  const rawGw = searchParams.get('gw');
  const serverKeys = servers.kind === 'ready' ? servers.keys : null;
  const parsedGw = serverKeys === null ? null : launchGatewayParamOf(rawGw, serverKeys);
  const gw: string | null = serverKeys === null ? null : (parsedGw ?? serverKeys[0] ?? null);
  const badGw = serverKeys !== null && rawGw !== null && parsedGw === null;

  /** 현재 쿼리를 복제해 고친 주소 — 다른 키는 그대로. */
  const hrefWith = useCallback(
    (mutate: (p: URLSearchParams) => void): string => {
      const p = new URLSearchParams(searchParams.toString());
      mutate(p);
      const q = p.toString();
      return q === '' ? BASE : `${BASE}?${q}`;
    },
    [searchParams],
  );

  // 잘못된 tab · d · fire · range · gw → 그 키만 지운다(정본화 — 공유 주소와 화면이 갈라지지 않게).
  useEffect(() => {
    if (!badTab && !badD && !badFire && !badRange && !badGw) return;
    router.replace(
      hrefWith((p) => {
        if (badTab) p.delete('tab');
        if (badD) p.delete('d');
        if (badFire) p.delete('fire');
        if (badRange) p.delete('range');
        if (badGw) p.delete('gw');
      }),
    );
  }, [badTab, badD, badFire, badRange, badGw, hrefWith, router]);

  useEffect(() => {
    document.title = d === null ? TITLE : `${TITLE} · ${fmtYmdShort(d)}`;
  }, [d]);

  // 경계 지도는 08:30 을 그리지 않는다(증권사 예약 주문 사용 · 세그먼트 비활성) — 주문 내역에서 08:30 을 보다 넘어오면 16:00.
  const mapFire: LaunchFire = fire === 'g0830' ? 'q16' : fire;

  const onTab = (v: string) => router.replace(hrefWith((p) => p.set('tab', v)));
  const onGoDate = (to: LimitupDate) => router.push(hrefWith((p) => p.set('d', to)));
  const onLatest = () => router.push(hrefWith((p) => p.delete('d')));
  const onFire = (f: LaunchFire) => router.replace(hrefWith((p) => p.set('fire', f)));
  const onRange = (r: LaunchRange) => router.replace(hrefWith((p) => p.set('range', r)));
  const onGw = (g: string) => router.replace(hrefWith((p) => p.set('gw', g)));
  const onRetryServers = () => setServersAttempt((n) => n + 1);

  return (
    <div data-slot="admin-launch" className="mx-auto flex w-full min-w-0 max-w-[1120px] flex-col gap-4">
      <PageHeader title="러쉬 주문" />
      {/* quick-261107-jhk H1 — 탭 줄 → 서버 칩(두 탭 공용 · 탭 패널 밖 한 벌) → 컨트롤 줄(각 탭 본문 첫 줄).
          간격: 탭 줄-칩 14px(gap 10 + mb-1) > 칩-컨트롤 줄 10px(gap) — 칩과 컨트롤이 한 필터 묶음으로 읽힌다. */}
      <Tabs data-slot="launch-tabs" value={tab} onValueChange={onTab} className="min-w-0 gap-2.5">
        <TabsList variant="line" className="mb-1 h-auto gap-4 border-b border-[var(--border-subtle)] p-0">
          <TabsTrigger value="orders" className="flex-none px-0.5 pb-2.5 text-[15px] font-semibold">
            주문 내역
          </TabsTrigger>
          <TabsTrigger value="map" className="flex-none px-0.5 pb-2.5 text-[15px] font-semibold">
            경계 지도
          </TabsTrigger>
        </TabsList>
        {servers.kind === 'loading' && (
          // 칩 자리만 비워 둔다(높이 h-8 — 목록이 와도 레이아웃이 흔들리지 않게).
          <div data-slot="launch-servers-loading" aria-busy="true" className="h-8" />
        )}
        {servers.kind === 'error' && (
          <div
            data-slot="launch-servers-error"
            role="alert"
            className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--t-sm)]"
          >
            <span className="font-semibold break-keep text-[var(--fg)]">발사 서버 목록을 불러오지 못했어요</span>
            <button
              type="button"
              onClick={onRetryServers}
              className="min-h-8 text-[length:var(--t-caption)] font-semibold text-[var(--accent-fg)] hover:underline"
            >
              다시 시도
            </button>
          </div>
        )}
        {servers.kind === 'ready' && servers.keys.length === 0 && (
          <p
            data-slot="launch-servers-empty"
            className="flex min-h-8 items-center text-[length:var(--t-sm)] break-keep text-[var(--muted-fg)]"
          >
            켜진 발사 서버가 없어요
          </p>
        )}
        {servers.kind === 'ready' && gw !== null && <LaunchServerChips servers={servers.keys} gw={gw} onGw={onGw} />}
        <TabsContent value="orders" className="min-w-0">
          {gw !== null && (
            <LaunchOrdersTab gw={gw} d={d} fire={fire} onGoDate={onGoDate} onFire={onFire} onLatest={onLatest} />
          )}
        </TabsContent>
        <TabsContent value="map" className="min-w-0">
          {gw !== null && <LaunchMapTab gw={gw} fire={mapFire} range={range} onFire={onFire} onRange={onRange} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
