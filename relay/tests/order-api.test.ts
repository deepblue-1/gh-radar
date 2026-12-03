/**
 * Phase 15 Plan 05 → Phase 16 Plan 16 — 내부 HTTP 표면 통합 테스트.
 *
 * 검증 대상은 **관문 그 자체**다 — 비밀이 없거나 틀리면 아무 라우트에도 닿지 않고,
 * `/healthz` 만 예외로 통과하며, 실패 응답이 기대값을 흘리지 않는다는 것.
 *
 * ★ 주문 케이스 14종은 이 파일에서 사라졌다 (D-02). `POST /internal/orders` 라우트가
 * 제거됐고 같은 규율의 검증 정본은 `ws-order.test.ts` 17종이다. 여기에는 그 대신
 * **"주문 경로가 정말 없다"** 를 잠그는 케이스 ⑪ 이 남는다 — 올바른 비밀로도 404 여야
 * 하고(라우트 부재), 비밀 없이는 404 조차 받지 못해야 한다(경로 존재 여부도 정보다).
 *
 * 실제 `http.Server` 에 붙여 `fetch` 로 두드린다(supertest 대신). 15-04 가 세운 규율
 * — "이 계층의 리스크는 배선이므로 스텁을 최소화하고 진짜를 쓴다" — 을 따른 것이고,
 * 헤더 부재/오타/길이 불일치는 실제 HTTP 왕복으로 봐야 의미가 있다. relay 의
 * devDependency 도 늘지 않는다.
 *
 * 가짜 타이머를 쓰지 않는다 — 이 파일은 실제 소켓 왕복만 한다.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";

import { createOrderApi, type OrderApiSessions } from "../src/order/order-api.js";
import type { BudgetSyncHealth } from "../src/admin/budget-sync.js";
import type { SessionStats } from "../src/dma/session-manager.js";
import type { JournalHealth } from "../src/journal/types.js";
import type { QuoteHealth } from "../src/quote/status.js";
import { OrderServerJournal } from "../src/registry/order-journal.js";

const SECRET = "test-relay-order-secret-0123456789";

type Harness = {
  url: (path: string) => string;
  close: () => Promise<void>;
};

type StartOptions = {
  stats?: SessionStats;
  nodeEnv?: string;
  /** 게이트웨이 주소 — 회선 판정 기준. */
  dmaHost?: string;
  /** 인터페이스 목록. 생략하면 VPN 이 서 있는 상태(UP_INTERFACES). */
  interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  /** 관찰자 기록 연결 요약 스텁 (Phase 19 D-04). 생략하면 journal 소스 없음. */
  journal?: JournalHealth;
  /** journal 소스 객체 그대로(Phase 29-22 — `OrderServerJournal`). 주면 `journal` 보다 우선. */
  journalSource?: { health(nowMs: number): JournalHealth | undefined };
  /** 시각 주입 — 가짜 타이머 대신 이것으로만 장중/장 밖을 흉내낸다. */
  now?: Date;
  /** 추가 게이트웨이 관찰자 요약 스텁 (quick-260929-c8e). 생략하면 주입하지 않는다. 함수면 요청마다 부른다(Phase 29). */
  journalGateways?:
    | Array<{ gateway: string; health: JournalHealth }>
    | (() => Array<{ gateway: string; health: JournalHealth }>);
  /** 증권사별 주문 서버 저널 스텁 (Phase 29 — `brokers`). 생략하면 주입하지 않는다. 요청마다 부른다. */
  brokers?: () => Array<{ broker: "KB" | "KYOBO"; server: string; health: JournalHealth }>;
  /** 회선 판정 host 를 요청마다 부르는 함수로 줄 때(Phase 29). 주면 `dmaHost` 보다 우선. */
  dmaHostFn?: () => string;
  /** 시세 전용 공유 연결 요약 스텁 (Phase 26 D-02). 생략하면 quote 소스 없음. */
  quote?: QuoteHealth;
  /** 서버별 admin 연결 요약 스텁 (Phase 29-08). 생략하면 주입하지 않는다. 요청마다 부른다. */
  adminConns?: () => Array<{ serverKey: string; health: { state: string; usersRev: string | null } }>;
  /** 계좌 지정 주문 서버 스텁 (Phase 29-43 G-1). health undefined = 그 서버 파이프라인 없음. 요청마다 부른다. */
  accountOrderServers?: () => Array<{ serverKey: string; accounts: number; health: JournalHealth | undefined }>;
  /** 끄지 못한 전략 서버별 계좌 수 스텁 (Phase 29-43 (가)). 요청마다 부른다. */
  staleStrategies?: () => ReadonlyMap<string, number>;
  /** 레지스트리 꺼진 서버 술어 스텁 (Phase 29-55 GC-13). 생략하면 주입하지 않는다(종전). */
  serverDisabled?: (serverKey: string) => boolean;
  /** 예수금 동기화 진단 계수 스텁 (Phase 45 · 45-17). 생략하면 주입하지 않는다. 요청마다 부른다. */
  budgetSync?: () => BudgetSyncHealth;
};

/** VPN 이 서 있는 VM 의 실측 인터페이스 (2026-09-06 radar-gw). */
const UP_INTERFACES: NodeJS.Dict<os.NetworkInterfaceInfo[]> = {
  lo: [{ address: "127.0.0.1", family: "IPv4", internal: true } as os.NetworkInterfaceInfo],
  ens4: [{ address: "10.10.0.5", family: "IPv4", internal: false } as os.NetworkInterfaceInfo],
  tun0: [{ address: "10.41.1.124", family: "IPv4", internal: false } as os.NetworkInterfaceInfo],
};

/** VPN 이 내려간 상태 — `tun0` 과 그 주소가 통째로 사라진다. */
const DOWN_INTERFACES: NodeJS.Dict<os.NetworkInterfaceInfo[]> = {
  lo: UP_INTERFACES.lo,
  ens4: UP_INTERFACES.ens4,
};

async function start(opts: StartOptions = {}): Promise<Harness> {
  const stats = opts.stats ?? { sessionCount: 0, readyCount: 0, everReadyCount: 0, stalledCount: 0 };

  const apiSessions: OrderApiSessions = {
    stats: () => stats,
  };

  const app = createOrderApi({
    relayOrderSecret: SECRET,
    // 회선 판정 기준. 기본은 "VPN 이 서 있다" — 아래 주입으로 없는 상태도 시험한다.
    // ★ D-27 — **실 게이트웨이 주소를 적지 않는다.** `isGatewayLinkUp` 은 /16 만 보므로
    //   `tun0`(10.41.1.124) 과 같은 대역이기만 하면 판정이 동일하다. 실주소를 테스트에
    //   박아 두면 저장소를 읽는 것만으로 사내망 호스트가 드러난다(T-16-09 grep 게이트).
    dmaHost: opts.dmaHostFn ?? (() => opts.dmaHost ?? "10.41.0.10"),
    networkInterfaces: () => opts.interfaces ?? UP_INTERFACES,
    appVersion: "test-sha",
    nodeEnv: opts.nodeEnv ?? "test",
    sessions: apiSessions,
    ...(opts.journalSource !== undefined
      ? { journal: opts.journalSource }
      : opts.journal !== undefined
        ? { journal: { health: () => opts.journal as JournalHealth } }
        : {}),
    ...(opts.now !== undefined ? { now: () => opts.now as Date } : {}),
    ...(opts.journalGateways !== undefined
      ? {
          journalGateways: () => {
            const list = typeof opts.journalGateways === "function" ? opts.journalGateways() : (opts.journalGateways ?? []);
            return list.map((g) => ({ gateway: g.gateway, health: () => g.health }));
          },
        }
      : {}),
    ...(opts.brokers !== undefined
      ? {
          brokers: () =>
            (opts.brokers?.() ?? []).map((b) => ({ broker: b.broker, server: b.server, health: () => b.health })),
        }
      : {}),
    ...(opts.quote !== undefined ? { quote: { health: () => opts.quote as QuoteHealth } } : {}),
    ...(opts.adminConns !== undefined
      ? { adminConns: () => (opts.adminConns?.() ?? []).map((a) => ({ serverKey: a.serverKey, health: () => a.health })) }
      : {}),
    ...(opts.accountOrderServers !== undefined
      ? {
          accountOrderServers: () =>
            (opts.accountOrderServers?.() ?? []).map((a) => ({
              serverKey: a.serverKey,
              accounts: a.accounts,
              health: () => a.health,
            })),
        }
      : {}),
    ...(opts.staleStrategies !== undefined ? { staleStrategies: opts.staleStrategies } : {}),
    ...(opts.serverDisabled !== undefined ? { serverDisabled: opts.serverDisabled } : {}),
    ...(opts.budgetSync !== undefined ? { budgetSync: opts.budgetSync } : {}),
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("createOrderApi — /healthz + 공유 비밀 관문", () => {
  let h: Harness;

  beforeEach(async () => {
    h = await start();
  });

  afterEach(async () => {
    await h.close();
  });

  it("① /healthz 는 비밀 헤더 없이 200 이다 (uptime check 대상)", async () => {
    const res = await fetch(h.url("/healthz"));

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.version).toBe("test-sha");
  });

  it("② /healthz 응답에 식별자 계열 키가 없다 (T-15-22)", async () => {
    const res = await fetch(h.url("/healthz"));
    const body = (await res.json()) as Record<string, unknown>;

    // 필드 화이트리스트 — 늘어나면 이 테스트가 먼저 깨져야 한다.
    expect(Object.keys(body).sort()).toEqual([
      "dma",
      "everReadyCount",
      "sessionCount",
      "stalledCount",
      "status",
      "version",
      "vpn",
    ]);

    const dumped = JSON.stringify(body).toLowerCase();
    for (const forbidden of ["accountno", "account_no", "userid", "user_id", "dmauserid"]) {
      expect(dumped).not.toContain(forbidden);
    }
  });

  it("③ 비밀 헤더가 없으면 401 이고 본문이 기대값을 흘리지 않는다 (T-15-06)", async () => {
    const res = await fetch(h.url("/internal/anything"), { method: "POST" });

    expect(res.status).toBe(401);
    const raw = await res.text();
    expect(JSON.parse(raw)).toEqual({
      error: { code: "UNAUTHORIZED_RELAY", message: "Unauthorized" },
    });
    // 기대 비밀도, 그 조각도 응답에 없다.
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(SECRET.slice(0, 8));
  });

  it("④ 비밀이 틀리면 401 이다 (길이는 같고 내용만 다른 경우)", async () => {
    const wrong = `${SECRET.slice(0, -1)}X`;
    expect(wrong).toHaveLength(SECRET.length);

    const res = await fetch(h.url("/internal/anything"), {
      method: "POST",
      headers: { "x-relay-secret": wrong },
    });

    expect(res.status).toBe(401);
    expect((await res.json()) as unknown).toMatchObject({
      error: { code: "UNAUTHORIZED_RELAY" },
    });
  });

  it("⑤ 올바른 비밀은 관문을 통과한다 (401 이 아니라 404 다)", async () => {
    const res = await fetch(h.url("/internal/anything"), {
      method: "POST",
      headers: { "x-relay-secret": SECRET, "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    });

    // 관문을 통과했으므로 401 이 아니다. 통과한 뒤 갈 곳이 없어 404 다.
    expect(res.status).toBe(404);
    expect((await res.json()) as unknown).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("⑤-b 없는 경로는 여전히 404 다", async () => {
    const res = await fetch(h.url("/internal/nope"), {
      method: "POST",
      headers: { "x-relay-secret": SECRET },
    });

    expect(res.status).toBe(404);
    expect((await res.json()) as unknown).toEqual({
      error: { code: "NOT_FOUND", message: "Route not found" },
    });
  });

  it("⑥ 길이가 다른 비밀도 throw 없이 401 이다 (timingSafeEqual 길이 함정)", async () => {
    for (const wrong of ["", "x", `${SECRET}-extra-suffix`]) {
      const res = await fetch(h.url("/internal/anything"), {
        method: "POST",
        headers: { "x-relay-secret": wrong },
      });
      // 길이 불일치로 `timingSafeEqual` 이 터졌다면 500 이 온다.
      expect(res.status).toBe(401);
    }
  });

  it("⑦ 세션이 0개면 degraded 가 아니다 (장 시작 전이 정상 상태)", async () => {
    const res = await fetch(h.url("/healthz"));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ status: "ok", vpn: true, dma: true, sessionCount: 0 });
  });

  it("⑦-b 접속자 0명이어도 VPN 이 내려가면 degraded + 503 (2026-09-06 회귀 가드)", async () => {
    // 옛 구현은 `sessionCount === 0` 이면 무조건 ok 였다. 그래서 아무도 안 쓰는 시간에
    // VPN 이 죽어도 uptime check 가 200 만 보고 넘어갔고, 실장애가 사용자 신고로 발견됐다.
    const noVpn = await start({ interfaces: DOWN_INTERFACES });
    try {
      const res = await fetch(noVpn.url("/healthz"));
      const body = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(503);
      // 회선과 세션은 **분리된 신호**다 — 세션이 없으니 dma 는 문제없고, vpn 만 false 다.
      expect(body).toMatchObject({ status: "degraded", vpn: false, dma: true, sessionCount: 0 });
    } finally {
      await noVpn.close();
    }
  });

  it("⑦-c 로컬 mock(DMA_HOST=127.0.0.1) 은 VPN 없이도 ok 다", async () => {
    // mock 배포에는 터널이 없다. loopback 이 곧 게이트웨이 경로이므로 degraded 가 아니다.
    const mock = await start({ dmaHost: "127.0.0.1", interfaces: DOWN_INTERFACES });
    try {
      const res = await fetch(mock.url("/healthz"));
      expect(res.status).toBe(200);
      expect((await res.json()) as Record<string, unknown>).toMatchObject({ vpn: true });
    } finally {
      await mock.close();
    }
  });

  it("⑧ Ready 였다가 죽은 세션 2건이면 degraded + HTTP 503 (Assumption A7)", async () => {
    // 게이트웨이가 **있었는데** 죽은 경우다. everReadyCount 가 sessionCount 와 같으므로
    // 「애초에 없는 환경」과 구분된다 — 이쪽은 진짜 장애이고 알림이 울려야 한다.
    const degraded = await start({
      stats: { sessionCount: 2, readyCount: 0, everReadyCount: 2, stalledCount: 0 },
    });
    try {
      const res = await fetch(degraded.url("/healthz"));
      const body = (await res.json()) as Record<string, unknown>;

      // 본문만 degraded 로 두면 uptime check 가 못 잡는다 — 상태 코드로도 내려야 한다.
      expect(res.status).toBe(503);
      // 회선은 멀쩡한데 세션만 못 서는 경우다(게이트웨이 거부 등). 두 신호를 분리했으므로
      // `vpn` 은 true 로 남아야 한다 — 여기를 false 로 적으면 VPN 을 애먼 범인으로 만든다.
      expect(body).toMatchObject({
        status: "degraded",
        vpn: true,
        dma: false,
        sessionCount: 2,
        everReadyCount: 2,
      });
    } finally {
      await degraded.close();
    }
  });

  it("⑧-b 한 번도 Ready 인 적 없는 세션 1건은 ok 200 이다 — 게이트웨이 부재는 장애가 아니다 (gap 4)", async () => {
    // `DMA_HOST` 가 뜨지 않은 환경. 로그인 사용자가 붙는 즉시 세션이 만들어지지만 영원히
    // Ready 가 되지 않는다. 이 구간을 503 으로 보고하면 uptime 이 상시 적색이 되고,
    // 상시 적색은 곧 알림 무시다 (15-05 계약 대체, 16-21).
    const absent = await start({
      stats: { sessionCount: 1, readyCount: 0, everReadyCount: 0, stalledCount: 0 },
    });
    try {
      const res = await fetch(absent.url("/healthz"));
      const body = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        status: "ok",
        vpn: true,
        dma: true,
        sessionCount: 1,
        everReadyCount: 0,
        // 유예 안이라 stalled 가 아니다 — 16-30 이 붙인 시간 상한이 16-21 의 면제를
        // 잡아먹지 않는다는 회귀 잠금이다.
        stalledCount: 0,
      });
    } finally {
      await absent.close();
    }
  });

  it("⑧-c never-Ready 세션이 있어도 VPN 이 죽으면 degraded 503 이다 (세션 완화가 회선 신호를 가리지 않는다)", async () => {
    const absentNoVpn = await start({
      stats: { sessionCount: 1, readyCount: 0, everReadyCount: 0, stalledCount: 0 },
      interfaces: DOWN_INTERFACES,
    });
    try {
      const res = await fetch(absentNoVpn.url("/healthz"));
      const body = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(503);
      // 세션 판정은 통과(dma:true)했는데 회선이 죽었다 — 두 신호가 분리되어 있다는 증거다.
      expect(body).toMatchObject({ status: "degraded", vpn: false, dma: true, everReadyCount: 0 });
    } finally {
      await absentNoVpn.close();
    }
  });

  it("⑧-d everReadyCount 0 이라도 stalledCount 가 1 이면 degraded 503 이다 (재시작 후 영원한 초록 차단, 16-30)", async () => {
    // 게이트웨이가 죽어 있는 동안 relay 가 한 번 재시작한 상태의 재현. `hasBeenReady`
    // 래치는 프로세스 메모리라 0 으로 지워졌지만, 세션이 생성 후 STALE_SESSION_MS 를
    // 넘기도록 Ready 를 못 봤다는 사실은 남는다 — 그것이 진짜 장애의 유일한 신호다.
    const stalled = await start({
      stats: { sessionCount: 1, readyCount: 0, everReadyCount: 0, stalledCount: 1 },
    });
    try {
      const res = await fetch(stalled.url("/healthz"));
      const body = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(503);
      // 회선은 멀쩡하다 — 죽은 것은 게이트웨이 프로세스이지 터널이 아니다.
      expect(body).toMatchObject({
        status: "degraded",
        vpn: true,
        dma: false,
        sessionCount: 1,
        everReadyCount: 0,
        stalledCount: 1,
      });
    } finally {
      await stalled.close();
    }
  });

  it("⑧-e stalled 세션이 있어도 지금 Ready 가 하나 있으면 ok 200 이다 (readyCount 우선)", async () => {
    // 한 사용자의 세션이 오래 미Ready 라도 다른 세션이 지금 서 있으면 게이트웨이는 산다.
    // 판정의 `|| readyCount > 0` 항이 stalled 를 덮는다는 계약을 잠근다.
    const mixed = await start({
      stats: { sessionCount: 2, readyCount: 1, everReadyCount: 1, stalledCount: 1 },
    });
    try {
      const res = await fetch(mixed.url("/healthz"));
      expect(res.status).toBe(200);
      expect((await res.json()) as unknown).toMatchObject({ status: "ok", stalledCount: 1 });
    } finally {
      await mixed.close();
    }
  });

  it("⑨ Ready 세션이 하나라도 있으면 ok 다", async () => {
    const ready = await start({
      stats: { sessionCount: 3, readyCount: 1, everReadyCount: 3, stalledCount: 0 },
    });
    try {
      const res = await fetch(ready.url("/healthz"));
      expect(res.status).toBe(200);
      expect((await res.json()) as unknown).toMatchObject({ status: "ok", sessionCount: 3 });
    } finally {
      await ready.close();
    }
  });

  it("⑩ 관문은 GET·DELETE 등 모든 메서드에 걸린다 (POST 전용이 아니다)", async () => {
    for (const method of ["GET", "PUT", "DELETE", "PATCH"]) {
      const res = await fetch(h.url("/internal/anything"), { method });
      expect(res.status).toBe(401);
    }
  });

  it("⑪ POST /internal/orders 는 제거됐다 — 올바른 비밀로도 404 다 (D-02 / T-16-11)", async () => {
    // 15-05 의 형식 검사가 살아 있다면 400 VALIDATION_FAILED 가, 세션 검사가 살아 있다면
    // 409 SESSION_NOT_READY 가 온다. 라우트가 정말 사라졌을 때만 404 다.
    const res = await fetch(h.url("/internal/orders"), {
      method: "POST",
      headers: { "x-relay-secret": SECRET, "content-type": "application/json" },
      body: JSON.stringify({
        userId: "11111111-2222-4333-8444-555555555555",
        orderRowId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        isin: "KR7005930003",
        exchange: "KRX",
        market: "K",
        side: "B",
        orderType: "N",
        qty: 10,
        price: 70_000,
        accountNo: "12345678901",
      }),
    });

    expect(res.status).toBe(404);
    expect((await res.json()) as unknown).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("⑪-b 비밀 없는 /internal/orders 는 404 조차 받지 못한다 (경로 존재 여부도 정보다)", async () => {
    const res = await fetch(h.url("/internal/orders"), { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("journal 판정 (Phase 19 D-04)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");
  /** 2026-09-28(월) 21:00 KST — 장 밖. */
  const OUT_OF_WINDOW = new Date("2026-09-28T21:00:00+09:00");

  function journal(state: JournalHealth["state"], disconnectedSec: number | null): JournalHealth {
    return {
      state,
      lastSeq: 41,
      headSeq: 42,
      lagSeq: 1,
      disconnectedSec,
      lastAppliedAgeSec: 3,
      seqRegressions: 0,
      lastSeqRegressionAgeSec: null,
      duplicatesAfterRegression: 0,
      lastDuplicateAfterRegressionAgeSec: null,
      projectionErrors: 0,
      lastProjectionErrorAgeSec: null,
      mapping: null,
      strategy: { lastSeq: 7, headSeq: 9, lagSeq: 2, dbError: false, queueDepth: 0, paused: null, projectionErrors: 0 },
    };
  }

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function probe(j: JournalHealth, now: Date): Promise<{ status: number; body: Record<string, unknown> }> {
    h = await start({ journal: j, now });
    const res = await fetch(h.url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it.each([
    ["live", null, 200],
    ["connecting", 179, 200],
    ["connecting", 180, 503],
    ["rejected", 0, 503],
    ["db_error", 181, 503],
    ["disabled", null, 200],
  ] as const)("장중 · %s · %s초 → %s", async (state, sec, expected) => {
    const { status, body } = await probe(journal(state, sec), IN_WINDOW);
    expect(status).toBe(expected);
    expect(body.status).toBe(expected === 200 ? "ok" : "degraded");
    expect(body.journal).toEqual(journal(state, sec));
    // 503 이어도 vpn · dma 는 각자의 사실만 말한다(기존 의미 그대로).
    expect(body.vpn).toBe(true);
    expect(body.dma).toBe(true);
  });

  it("장 밖(21:00) · connecting 1시간 → 200 · 본문에 journal.state connecting · disconnectedSec 3600", async () => {
    const { status, body } = await probe(journal("connecting", 3600), OUT_OF_WINDOW);
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.journal).toMatchObject({ state: "connecting", disconnectedSec: 3600 });
  });

  it("journal 필드 키는 9종(+ strategy — Phase 25 · + 19-REVIEW WR-03/04/05 표시 신호 5종)이고 식별자 계열이 없다 (T-19-07 · T-25-10 · smoke health_probe)", async () => {
    const { body } = await probe(journal("live", null), IN_WINDOW);
    // 전략 칸도 계수 · 불리언 · 멈춤 사유(enum 문자열) 7키뿐이다(WR-01 paused · 19-REVIEW WR-05 projectionErrors).
    expect(Object.keys((body.journal as { strategy: object }).strategy).sort()).toEqual(
      ["dbError", "headSeq", "lagSeq", "lastSeq", "paused", "projectionErrors", "queueDepth"],
    );
    expect(Object.keys(body.journal as object).sort()).toEqual(
      [
        "disconnectedSec",
        "duplicatesAfterRegression",
        "headSeq",
        "lagSeq",
        "lastAppliedAgeSec",
        "lastDuplicateAfterRegressionAgeSec",
        "lastProjectionErrorAgeSec",
        "lastSeq",
        "lastSeqRegressionAgeSec",
        "mapping",
        "projectionErrors",
        "seqRegressions",
        "state",
        "strategy",
      ],
    );
    expect(JSON.stringify(body)).not.toMatch(/"(accountNo|userId|account_no|user_id)"/);
  });

  it("전략 스트림 적용 실패(journal.strategy.dbError · 큐 적체)만으로는 503 이 아니다 — 본문에만 드러난다 (Phase 25 · Pitfall 4)", async () => {
    const j: JournalHealth = {
      ...journal("live", null),
      strategy: { lastSeq: 7, headSeq: 900, lagSeq: 893, dbError: true, queueDepth: 4_999, paused: "overflow", projectionErrors: 0 },
    };
    const { status, body } = await probe(j, IN_WINDOW);
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.journal).toMatchObject({ state: "live", strategy: { dbError: true, queueDepth: 4_999, paused: "overflow", projectionErrors: 0 } });
  });

  it("19-REVIEW WR-05 — 투영 실패 누적(projectionErrors > 0)만으로는 503 이 아니다 — 본문에만 드러난다", async () => {
    const j: JournalHealth = { ...journal("live", null), projectionErrors: 12, lastProjectionErrorAgeSec: 40 };
    const { status, body } = await probe(j, IN_WINDOW);
    expect(status).toBe(200);
    expect(body.journal).toMatchObject({ state: "live", projectionErrors: 12, lastProjectionErrorAgeSec: 40 });
  });

  it("seq 역행 신호(seqRegressions > 0)만으로는 503 이 아니다 — 스트림은 정상, 본문에만 드러난다", async () => {
    const j: JournalHealth = { ...journal("live", null), seqRegressions: 2, lastSeqRegressionAgeSec: 30 };
    const { status, body } = await probe(j, IN_WINDOW);
    expect(status).toBe(200);
    expect(body.journal).toMatchObject({ seqRegressions: 2, lastSeqRegressionAgeSec: 30 });
  });

  it("VPN 이 죽으면 journal 이 live 여도 degraded 503 (기록 판정은 AND 로만 더해진다)", async () => {
    h = await start({ journal: journal("live", null), now: IN_WINDOW, interfaces: DOWN_INTERFACES });
    const res = await fetch(h.url("/healthz"));
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.vpn).toBe(false);
  });
});

describe("journalGateways — 추가 게이트웨이 관찰자 (quick-260929-c8e · 503 판정 밖)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");
  /** 2026-09-28(월) 21:00 KST — 장 밖. */
  const OUT_OF_WINDOW = new Date("2026-09-28T21:00:00+09:00");

  function journal(state: JournalHealth["state"], disconnectedSec: number | null): JournalHealth {
    return {
      state,
      lastSeq: 41,
      headSeq: 42,
      lagSeq: 1,
      disconnectedSec,
      lastAppliedAgeSec: 3,
      seqRegressions: 0,
      lastSeqRegressionAgeSec: null,
      duplicatesAfterRegression: 0,
      lastDuplicateAfterRegressionAgeSec: null,
      projectionErrors: 0,
      lastProjectionErrorAgeSec: null,
      mapping: null,
      strategy: { lastSeq: 7, headSeq: 9, lagSeq: 2, dbError: false, queueDepth: 0, paused: null, projectionErrors: 0 },
    };
  }

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function probe(opts: StartOptions): Promise<{ status: number; body: Record<string, unknown> }> {
    h = await start(opts);
    const res = await fetch(h.url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("a 주입 없음 · 빈 배열 → 본문에 journalGateways 키가 없다 (KB 단독 페이로드 그대로)", async () => {
    const none = await probe({ journal: journal("live", null), now: IN_WINDOW });
    expect(none.status).toBe(200);
    expect("journalGateways" in none.body).toBe(false);
    await h?.close();
    h = null;
    const empty = await probe({ journal: journal("live", null), now: IN_WINDOW, journalGateways: [] });
    expect(empty.status).toBe(200);
    expect("journalGateways" in empty.body).toBe(false);
    expect(Object.keys(empty.body).sort()).toEqual(Object.keys(none.body).sort());
  });

  it("b 장중 · KB live · KYOBO rejected → 200 · journalGateways.KYOBO {rejected · alerting true} · journal 불변", async () => {
    const { status, body } = await probe({
      journal: journal("live", null),
      now: IN_WINDOW,
      journalGateways: [{ gateway: "KYOBO", health: journal("rejected", 0) }],
    });
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.journal).toEqual(journal("live", null));
    expect(body.journalGateways).toEqual({ KYOBO: { ...journal("rejected", 0), alerting: true } });
  });

  it("c 장중 · KB rejected · KYOBO live → 503 (KB 판정 불변)", async () => {
    const { status, body } = await probe({
      journal: journal("rejected", 0),
      now: IN_WINDOW,
      journalGateways: [{ gateway: "KYOBO", health: journal("live", null) }],
    });
    expect(status).toBe(503);
    expect(body.status).toBe("degraded");
    expect(body.journalGateways).toEqual({ KYOBO: { ...journal("live", null), alerting: false } });
  });

  it("d 장 밖(21:00) · KYOBO connecting 3600초 → alerting false", async () => {
    const { status, body } = await probe({
      journal: journal("live", null),
      now: OUT_OF_WINDOW,
      journalGateways: [{ gateway: "KYOBO", health: journal("connecting", 3600) }],
    });
    expect(status).toBe(200);
    expect((body.journalGateways as Record<string, Record<string, unknown>>).KYOBO).toMatchObject({
      state: "connecting",
      disconnectedSec: 3600,
      alerting: false,
    });
  });

  it("e KYOBO 키는 JournalHealth 9키 + alerting 뿐 · 식별자 계열 없음 (T-c8e-05)", async () => {
    const { body } = await probe({
      journal: journal("live", null),
      now: IN_WINDOW,
      journalGateways: [{ gateway: "KYOBO", health: journal("live", null) }],
    });
    const gateways = body.journalGateways as Record<string, object>;
    expect(Object.keys(gateways)).toEqual(["KYOBO"]);
    expect(Object.keys(gateways.KYOBO as object).sort()).toEqual(
      [
        "alerting",
        "disconnectedSec",
        "duplicatesAfterRegression",
        "headSeq",
        "lagSeq",
        "lastAppliedAgeSec",
        "lastDuplicateAfterRegressionAgeSec",
        "lastProjectionErrorAgeSec",
        "lastSeq",
        "lastSeqRegressionAgeSec",
        "mapping",
        "projectionErrors",
        "seqRegressions",
        "state",
        "strategy",
      ],
    );
    expect(JSON.stringify(body)).not.toMatch(/"(accountNo|userId|account_no|user_id|dmaUserId|dma_user_id|host|secret)"/);
  });
});

describe("quote 판정 (Phase 26 D-02 · D-16)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");
  /** 2026-09-28(월) 21:00 KST — 장 밖. */
  const OUT_OF_WINDOW = new Date("2026-09-28T21:00:00+09:00");

  function quote(state: QuoteHealth["state"], disconnectedSec: number | null): QuoteHealth {
    return {
      state,
      keyCount: 12,
      lingerCount: 2,
      lastFrameAgeSec: state === "ready" ? 1 : 40,
      reconnects: 3,
      subLimitRejects: 0,
      disconnectedSec,
    };
  }

  function journal(state: JournalHealth["state"], disconnectedSec: number | null): JournalHealth {
    return {
      state,
      lastSeq: 41,
      headSeq: 42,
      lagSeq: 1,
      disconnectedSec,
      lastAppliedAgeSec: 3,
      seqRegressions: 0,
      lastSeqRegressionAgeSec: null,
      duplicatesAfterRegression: 0,
      lastDuplicateAfterRegressionAgeSec: null,
      projectionErrors: 0,
      lastProjectionErrorAgeSec: null,
      mapping: null,
      strategy: { lastSeq: 7, headSeq: 9, lagSeq: 2, dbError: false, queueDepth: 0, paused: null, projectionErrors: 0 },
    };
  }

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function probe(opts: StartOptions): Promise<{ status: number; body: Record<string, unknown> }> {
    // 한 케이스 안에서 여러 번 두드릴 수 있게 앞 하네스를 먼저 닫는다.
    await h?.close();
    h = await start(opts);
    const res = await fetch(h.url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("quote 소스 없음 → 본문에 quote 키 없음 · 판정 종전 그대로", async () => {
    const { status, body } = await probe({ now: IN_WINDOW });
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect("quote" in body).toBe(false);
  });

  it("장중 10:00 · connecting 30초 → 200 · 본문 quote.state connecting (유예 안 — Pitfall 7)", async () => {
    const { status, body } = await probe({ quote: quote("connecting", 30), now: IN_WINDOW });
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect((body.quote as QuoteHealth).state).toBe("connecting");
    expect(body.quote).toEqual(quote("connecting", 30));
  });

  it("장중 10:00 · connecting 61초 → 503 degraded (사용자 세션 stalled 와 같은 등급 — D-02)", async () => {
    const { status, body } = await probe({ quote: quote("connecting", 61), now: IN_WINDOW });
    expect(status).toBe(503);
    expect(body.status).toBe("degraded");
    // 503 이어도 vpn · dma 는 각자의 사실만 말한다.
    expect(body.vpn).toBe(true);
    expect(body.dma).toBe(true);
  });

  it("장 밖 21:00 · connecting 1시간 → 200 · 본문에 disconnectedSec 3600 (본문은 24시간 — D-16)", async () => {
    const { status, body } = await probe({ quote: quote("connecting", 3600), now: OUT_OF_WINDOW });
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.quote).toMatchObject({ state: "connecting", disconnectedSec: 3600 });
  });

  it.each(["rejected", "role_mismatch"] as const)("장 밖 21:00 · %s → 503 즉시 (설정 오류는 창과 무관 — D-16)", async (state) => {
    const { status, body } = await probe({ quote: quote(state, 0), now: OUT_OF_WINDOW });
    expect(status).toBe(503);
    expect(body.status).toBe("degraded");
    expect((body.quote as QuoteHealth).state).toBe(state);
  });

  it("장중 10:00 · ready → 200", async () => {
    const { status, body } = await probe({ quote: quote("ready", null), now: IN_WINDOW });
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
  });

  it("journal 알림과 quote 알림은 AND 로 합쳐진다 — 둘 중 하나만 참이어도 503", async () => {
    const journalOnly = await probe({ journal: journal("connecting", 180), quote: quote("ready", null), now: IN_WINDOW });
    expect(journalOnly.status).toBe(503);
    const quoteOnly = await probe({ journal: journal("live", null), quote: quote("connecting", 61), now: IN_WINDOW });
    expect(quoteOnly.status).toBe(503);
    const both = await probe({ journal: journal("live", null), quote: quote("ready", null), now: IN_WINDOW });
    expect(both.status).toBe(200);
  });

  it("quote 필드 키는 정확히 7개이고 식별자 계열이 없다 (T-26-18 · smoke health_probe)", async () => {
    const { body } = await probe({ journal: journal("live", null), quote: quote("ready", null), now: IN_WINDOW });
    expect(Object.keys(body.quote as object).sort()).toEqual(
      ["disconnectedSec", "keyCount", "lastFrameAgeSec", "lingerCount", "reconnects", "state", "subLimitRejects"],
    );
    expect(JSON.stringify(body)).not.toMatch(/"(accountNo|userId|account_no|user_id)"/);
  });
});

describe("Phase 29 brokers · 동적 journalGateways (29-03 · RESEARCH Pitfall 3)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");

  function journal(state: JournalHealth["state"], disconnectedSec: number | null): JournalHealth {
    return {
      state,
      lastSeq: 41,
      headSeq: 42,
      lagSeq: 1,
      disconnectedSec,
      lastAppliedAgeSec: 3,
      seqRegressions: 0,
      lastSeqRegressionAgeSec: null,
      duplicatesAfterRegression: 0,
      lastDuplicateAfterRegressionAgeSec: null,
      projectionErrors: 0,
      lastProjectionErrorAgeSec: null,
      mapping: null,
      strategy: { lastSeq: 7, headSeq: 9, lagSeq: 2, dbError: false, queueDepth: 0, paused: null, projectionErrors: 0 },
    };
  }

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function get(): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch((h as Harness).url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("brokers.KB · brokers.KYOBO = { server: 주문 서버 키, alerting } · KYOBO 거부는 200 (본문 전용) · 본문에 host 없음", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      journalGateways: [{ gateway: "KYOBO119", health: journal("rejected", 0) }],
      brokers: () => [
        { broker: "KB", server: "KB120", health: journal("live", null) },
        { broker: "KYOBO", server: "KYOBO119", health: journal("rejected", 0) },
      ],
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.brokers).toEqual({
      KB: { server: "KB120", alerting: false },
      KYOBO: { server: "KYOBO119", alerting: true },
    });
    expect(Object.keys(body.journalGateways as object)).toEqual(["KYOBO119"]);
    expect(JSON.stringify(body)).not.toMatch(/"(host|secret|accountNo|userId|dmaUserId)"/);
  });

  it("brokers 판정은 503 축이 아니다 — KB 주문 서버 장애는 journal(KB) 로만 503", async () => {
    h = await start({
      journal: journal("rejected", 0),
      now: IN_WINDOW,
      brokers: () => [{ broker: "KB", server: "KB120", health: journal("rejected", 0) }],
    });
    const { status, body } = await get();
    expect(status).toBe(503);
    expect(body.brokers).toEqual({ KB: { server: "KB120", alerting: true } });
  });

  it("brokers 가 빈 목록이면 키 자체가 없다 · 주문 서버가 없는 증권사는 키가 없다", async () => {
    let list: Array<{ broker: "KB" | "KYOBO"; server: string; health: JournalHealth }> = [];
    h = await start({ journal: journal("live", null), now: IN_WINDOW, brokers: () => list });
    expect("brokers" in (await get()).body).toBe(false);
    list = [{ broker: "KB", server: "KB", health: journal("live", null) }];
    const { body } = await get();
    expect(body.brokers).toEqual({ KB: { server: "KB", alerting: false } });
    expect("KYOBO" in (body.brokers as object)).toBe(false);
  });

  it("레지스트리에서 서버가 추가되면 다음 요청부터 journalGateways 에 나타나고, 삭제되면 사라진다(재배포 없음)", async () => {
    let gateways: Array<{ gateway: string; health: JournalHealth }> = [];
    h = await start({ journal: journal("live", null), now: IN_WINDOW, journalGateways: () => gateways });
    expect("journalGateways" in (await get()).body).toBe(false);

    gateways = [{ gateway: "KB121", health: journal("live", null) }];
    let body = (await get()).body;
    expect(Object.keys(body.journalGateways as object)).toEqual(["KB121"]);

    gateways = [
      { gateway: "KB121", health: journal("live", null) },
      { gateway: "KYOBO127", health: journal("connecting", 5) },
    ];
    body = (await get()).body;
    expect(Object.keys(body.journalGateways as object)).toEqual(["KB121", "KYOBO127"]);

    gateways = [{ gateway: "KYOBO127", health: journal("connecting", 5) }];
    body = (await get()).body;
    expect(Object.keys(body.journalGateways as object)).toEqual(["KYOBO127"]);
    gateways = [];
    expect("journalGateways" in (await get()).body).toBe(false);
  });

  it("dmaHost 는 요청마다 부른다 — KB 주문 서버 전환이 회선 판정에 바로 반영된다", async () => {
    let host = "10.41.0.10";
    h = await start({ journal: journal("live", null), now: IN_WINDOW, dmaHostFn: () => host });
    const up = await get();
    expect(up.body.vpn).toBe(true);
    // UP_INTERFACES 의 tun0 은 10.41.x — 다른 /16 이면 회선 없음으로 판정된다.
    host = "10.99.0.10";
    const down = await get();
    expect(down.body.vpn).toBe(false);
    expect(down.status).toBe(503);
  });

  it("29-22 KB 주문 서버 전환 → 다음 healthz 부터 journal = 새 서버 저널(503 축 이동) · brokers.KB.server = 새 키", async () => {
    // 레지스트리 흉내 — KB 주문 서버 키 하나를 healthz `journal`(OrderServerJournal) · `brokers` 가 같이 본다(index 결선과 같은 모양).
    const healths: Record<string, JournalHealth> = { KB120: journal("rejected", 0), KB121: journal("live", null) };
    let kbKey = "KB120";
    const status = (key: string) => ({
      frame: () => null,
      health: () => healths[key] as JournalHealth,
      on: () => undefined,
    });
    const source = new OrderServerJournal({ current: () => (kbKey in healths ? status(kbKey) : undefined), onFrame: () => {} });
    h = await start({
      journalSource: source,
      now: IN_WINDOW,
      brokers: () => [{ broker: "KB", server: kbKey, health: healths[kbKey] as JournalHealth }],
    });
    const before = await get();
    expect(before.status).toBe(503);
    expect((before.body.journal as JournalHealth).state).toBe("rejected");
    expect(before.body.brokers).toEqual({ KB: { server: "KB120", alerting: true } });

    kbKey = "KB121";
    const after = await get();
    expect(after.status).toBe(200);
    expect((after.body.journal as JournalHealth).state).toBe("live");
    expect(after.body.brokers).toEqual({ KB: { server: "KB121", alerting: false } });

    // 주문 서버 파이프라인이 없으면 journal 키가 없고 판정에서 빠진다(종전 규율).
    kbKey = "KB999";
    expect("journal" in (await get()).body).toBe(false);
  });

  it("journal 소스가 undefined 를 돌려주면(KB 주문 서버 파이프라인 없음) journal 키가 없고 판정에서 빠진다", async () => {
    h = await start({ now: IN_WINDOW });
    const app = (await get()).body;
    expect("journal" in app).toBe(false);
  });
});

describe("Phase 29-08 adminConns — 서버별 admin 연결 (본문 전용 · 503 축 아님)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function get(): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch((h as Harness).url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("adminConns.<서버 키> = { state, usersRev } · rejected 서버가 있어도 200 · 식별자 없음", async () => {
    h = await start({
      now: IN_WINDOW,
      adminConns: () => [
        { serverKey: "KB120", health: { state: "ready", usersRev: "3" } },
        { serverKey: "KYOBO119", health: { state: "rejected", usersRev: null } },
      ],
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.adminConns).toEqual({
      KB120: { state: "ready", usersRev: "3" },
      KYOBO119: { state: "rejected", usersRev: null },
    });
    expect(JSON.stringify(body)).not.toMatch(/"(host|secret|accountNo|userId|dmaUserId)"/);
  });

  it("주입 없음 · 빈 목록 → adminConns 키 자체가 없다 · 요청마다 현재 목록", async () => {
    h = await start({ now: IN_WINDOW });
    expect("adminConns" in (await get()).body).toBe(false);
    await h.close();
    let list: Array<{ serverKey: string; health: { state: string; usersRev: string | null } }> = [];
    h = await start({ now: IN_WINDOW, adminConns: () => list });
    expect("adminConns" in (await get()).body).toBe(false);
    list = [{ serverKey: "KB121", health: { state: "connecting", usersRev: null } }];
    expect((await get()).body.adminConns).toEqual({ KB121: { state: "connecting", usersRev: null } });
  });

  it("503 판정 불변 — 회선이 내려가면 adminConns 가 ready 여도 503", async () => {
    h = await start({
      now: IN_WINDOW,
      interfaces: DOWN_INTERFACES,
      adminConns: () => [{ serverKey: "KB120", health: { state: "ready", usersRev: "1" } }],
    });
    const { status, body } = await get();
    expect(status).toBe(503);
    expect(body.adminConns).toEqual({ KB120: { state: "ready", usersRev: "1" } });
  });
});

describe("Phase 29-43 accountOrderServers — 계좌 지정 서버 · 끄지 못한 전략 (본문 전용 · 503 축 아님)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");

  function journal(state: JournalHealth["state"], disconnectedSec: number | null): JournalHealth {
    return {
      state,
      lastSeq: 41,
      headSeq: 42,
      lagSeq: 1,
      disconnectedSec,
      lastAppliedAgeSec: 3,
      seqRegressions: 0,
      lastSeqRegressionAgeSec: null,
      duplicatesAfterRegression: 0,
      lastDuplicateAfterRegressionAgeSec: null,
      projectionErrors: 0,
      lastProjectionErrorAgeSec: null,
      mapping: null,
      strategy: { lastSeq: 7, headSeq: 9, lagSeq: 2, dbError: false, queueDepth: 0, paused: null, projectionErrors: 0 },
    };
  }

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function get(): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch((h as Harness).url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("accountOrderServers.<키> = { accounts, alerting, staleAccounts } · 지정 서버 거부여도 200 · 파이프라인 없으면 alerting true · 식별자 없음 · journal · brokers 그대로", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      brokers: () => [{ broker: "KB", server: "KB120", health: journal("live", null) }],
      accountOrderServers: () => [
        { serverKey: "KB121", accounts: 2, health: journal("rejected", 0) },
        { serverKey: "KYOBO127", accounts: 1, health: undefined },
      ],
      staleStrategies: () => new Map([["KB120", 1]]),
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.accountOrderServers).toEqual({
      KB121: { accounts: 2, alerting: true, staleAccounts: 0 },
      KYOBO127: { accounts: 1, alerting: true, staleAccounts: 0 },
      KB120: { accounts: 0, alerting: false, staleAccounts: 1 },
    });
    expect(body.brokers).toEqual({ KB: { server: "KB120", alerting: false } });
    expect((body.journal as JournalHealth).state).toBe("live");
    expect(JSON.stringify(body)).not.toMatch(/"(host|secret|accountNo|userId|dmaUserId)"/);
  });

  it("지정 서버 저널 live 면 alerting false · 같은 서버에 지정 · 끄지 못한 계좌가 함께 있으면 한 항목", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [{ serverKey: "KB121", accounts: 3, health: journal("live", null) }],
      staleStrategies: () => new Map([["KB121", 2]]),
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.accountOrderServers).toEqual({ KB121: { accounts: 3, alerting: false, staleAccounts: 2 } });
  });

  it("deps 를 주입했어도 지정 0 · 레지스터 빈 → accountOrderServers 키 자체가 없다({} 아님) · deps 없으면 당연히 없다", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [{ serverKey: "KB121", accounts: 0, health: journal("live", null) }],
      staleStrategies: () => new Map(),
    });
    const injected = await get();
    expect(injected.status).toBe(200);
    expect("accountOrderServers" in injected.body).toBe(false);
    await h.close();
    h = await start({ journal: journal("live", null), now: IN_WINDOW });
    expect("accountOrderServers" in (await get()).body).toBe(false);
  });

  it("503 판정 불변 — 회선이 내려가면 accountOrderServers 가 정상이어도 503", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      interfaces: DOWN_INTERFACES,
      accountOrderServers: () => [{ serverKey: "KB121", accounts: 1, health: journal("live", null) }],
    });
    const { status, body } = await get();
    expect(status).toBe(503);
    expect(body.accountOrderServers).toEqual({ KB121: { accounts: 1, alerting: false, staleAccounts: 0 } });
  });

  // ── 29-55 GC-13 — 레지스트리 꺼진 서버로의 지정 · 끄지 못한 전략은 경보가 아니다(지정은 남지만 그 계좌는 기본 서버로 간다) ──
  it("GC-13: 꺼진 서버 지정(KB121 · 지정 3 · 파이프라인 없음) → { accounts: 3, alerting: false, staleAccounts: 0, disabled: true } · 켜진 서버 항목은 disabled 키 없음 · 200", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [
        { serverKey: "KB121", accounts: 3, health: undefined },
        { serverKey: "KYOBO127", accounts: 1, health: undefined },
      ],
      serverDisabled: (k) => k === "KB121",
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    const aos = body.accountOrderServers as Record<string, Record<string, unknown>>;
    expect(aos.KB121).toEqual({ accounts: 3, alerting: false, staleAccounts: 0, disabled: true });
    expect(aos.KYOBO127).toEqual({ accounts: 1, alerting: true, staleAccounts: 0 });
    expect("disabled" in aos.KYOBO127).toBe(false);
  });

  it("GC-13: 꺼진 서버에 끄지 못한 전략만 2 → { accounts: 0, alerting: false, staleAccounts: 2, disabled: true } · 지정 · 끄지 못한 계좌가 함께여도 한 항목 disabled", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [{ serverKey: "KB122", accounts: 1, health: undefined }],
      staleStrategies: () => new Map([["KB121", 2], ["KB122", 1]]),
      serverDisabled: (k) => k === "KB121" || k === "KB122",
    });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.accountOrderServers).toEqual({
      KB121: { accounts: 0, alerting: false, staleAccounts: 2, disabled: true },
      KB122: { accounts: 1, alerting: false, staleAccounts: 1, disabled: true },
    });
  });

  it("GC-13: serverDisabled 미주입 → 종전(파이프라인 없음 = alerting true · disabled 키 없음) · 주입했어도 지정 0 · 레지스터 빈 → 최상위 키 없음", async () => {
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [{ serverKey: "KB121", accounts: 3, health: undefined }],
    });
    const legacy = await get();
    const aos = legacy.body.accountOrderServers as Record<string, Record<string, unknown>>;
    expect(aos).toEqual({ KB121: { accounts: 3, alerting: true, staleAccounts: 0 } });
    expect("disabled" in aos.KB121).toBe(false);
    await h.close();
    h = await start({
      journal: journal("live", null),
      now: IN_WINDOW,
      accountOrderServers: () => [],
      staleStrategies: () => new Map(),
      serverDisabled: () => true,
    });
    expect("accountOrderServers" in (await get()).body).toBe(false);
  });
});

describe("Phase 45 budgetSync — 예수금 동기화 진단 계수 (본문 전용 · 503 축 아님 · D-16)", () => {
  /** 2026-09-28(월) 10:00 KST — 장중. */
  const IN_WINDOW = new Date("2026-09-28T10:00:00+09:00");

  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  async function get(): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch((h as Harness).url("/healthz"));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  const HEALTHY: BudgetSyncHealth = {
    accountsOn: 2,
    accountsPaused: 0,
    accountsStopped: 0,
    inFlight: 0,
    lastSentAgeSec: 12,
    codeCounts: { "0": 40, "17": 1 },
    laggingPairs: 0,
    seqRegressionSources: 0,
    epochInvalidSources: 0,
    legacyServers: 1,
    legacyServerKeys: ["KB121"],
    storeReady: true,
  };

  it("주입하면 본문 budgetSync = BudgetSyncHealth 그대로(storeReady · legacyServerKeys 포함) · 요청마다 현재 값", async () => {
    let health = HEALTHY;
    h = await start({ now: IN_WINDOW, budgetSync: () => health });
    const first = await get();
    expect(first.status).toBe(200);
    expect("budgetSync" in first.body).toBe(true);
    expect(first.body.budgetSync).toEqual(HEALTHY);
    health = { ...HEALTHY, accountsOn: 3, inFlight: 1 };
    expect((await get()).body.budgetSync).toMatchObject({ accountsOn: 3, inFlight: 1 });
  });

  it("주입 없음 → budgetSync 키 자체가 없다(종전 본문)", async () => {
    h = await start({ now: IN_WINDOW });
    expect("budgetSync" in (await get()).body).toBe(false);
  });

  it("503 판정 불변 — accountsStopped 3 · storeReady false 여도 200 · 회선이 내려가면 budgetSync 가 멀쩡해도 503", async () => {
    h = await start({ now: IN_WINDOW, budgetSync: () => ({ ...HEALTHY, accountsStopped: 3, storeReady: false, laggingPairs: 5 }) });
    const bad = await get();
    expect(bad.status).toBe(200);
    expect(bad.body.status).toBe("ok");
    expect(bad.body.budgetSync).toMatchObject({ accountsStopped: 3, storeReady: false });
    await h.close();

    h = await start({ now: IN_WINDOW, interfaces: DOWN_INTERFACES, budgetSync: () => HEALTHY });
    const down = await get();
    expect(down.status).toBe(503);
    expect(down.body.budgetSync).toEqual(HEALTHY);
  });

  it("본문에 계좌 · 사용자 식별자 키가 없다", async () => {
    h = await start({ now: IN_WINDOW, budgetSync: () => HEALTHY });
    const { body } = await get();
    expect(JSON.stringify(body)).not.toMatch(/accountNo|userId|account_no|user_id/);
  });
});
