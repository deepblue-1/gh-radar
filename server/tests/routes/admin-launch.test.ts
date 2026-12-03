import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import type {
  LaunchPlanChangeRow,
  LaunchPlanServer,
  LaunchTailProbeChangeRow,
  LaunchHeadRow,
  LaunchMapPiece,
  LaunchMapResponse,
  LaunchOrdersResponse,
  LaunchPieceRow,
} from "@gh-radar/shared";

import { createApp } from "../../src/app";
import { logger } from "../../src/logger";
import { RELAY_UNKNOWN_SAVE_MESSAGE } from "../../src/services/admin-launch";
import type { RelayAdminClient } from "../../src/services/relay-admin-client";
import {
  ADMIN_EMAIL,
  ADMIN_TOKEN,
  TRADER_TOKEN,
  baseAppUsers,
  baseUsers,
  makeAdminSupabase,
  type AdminSupabaseOpts,
} from "../fixtures/admin-supabase";
import { LAUNCH_TAIL_PROBES_DEFAULT, makeFakeRelay, relayReject } from "../fixtures/fake-relay-admin";

/**
 * Phase 35 (35-05) — `/api/admin/launch/*`. 35-02 RPC 응답 모양을 그대로(snake_case · 계좌 열 포함) 통과시키는지,
 * 관문(requireAuth → requireAdmin)이 /launch 경로에만 걸려 요청당 역할 조회가 1회인지, 입력 오류가 RPC 0회로 끝나는지를
 * 증명한다. 계좌 · 사용자 값은 가짜다.
 */

type RpcHandler = NonNullable<AdminSupabaseOpts["rpc"]>[string];

const head: LaunchHeadRow = {
  trade_date: "20261026",
  gateway: "KB120",
  profile: "Q16",
  fire_exchange: "KRX",
  fire_base: "16:00:00",
  market: "K",
  offset_used_us: -305,
  fire_at_us: null,
  n_pieces: 2,
  n_accepted: 1,
  n_reject: 1,
  n_other: 0,
  first_accept_idx: 1,
  retries: null,
  abandoned: null,
  gate_lo_us: -305,
  gate_hi_us: -303,
  nonmono: false,
  correction_before_us: null,
  correction_after_us: null,
  step_us: null,
  last_dir: null,
  bracketed: null,
  same_dir_run: null,
  reject_span_us: null,
  jump: null,
  one_way_us: null,
  rtt_min_us: null,
  next_offset_us: null,
  source: "backfill",
  journal_epoch: null,
  seq: null,
  gw_time_ms: null,
};

const piece = (wire: number, sent_rel_us: number, result: string, result_code: number | null): LaunchPieceRow => ({
  trade_date: "20261026",
  gateway: "KB120",
  profile: "Q16",
  fire_exchange: "KRX",
  fire_base: "16:00:00",
  market: "K",
  wire,
  side: "buy",
  queued_id: "q-1",
  piece_idx: wire,
  round: 0,
  probe: false,
  order_no: result === "접수" ? "0000123" : null,
  sent_rel_us,
  result,
  result_code,
  accept_time: result === "접수" ? 160000001 : null,
  retry: 0,
  abandoned: false,
  isin: "KR7005930003",
  price: 70000,
  qty: 1,
  filled_qty: 0,
  account: "99999999901",
  dma_user_id: "test01",
  source: "backfill",
  journal_epoch: null,
  seq: null,
  gw_time_ms: null,
  stock_code: "005930",
  stock_name: "삼성전자",
});

/** 35-02 `launch_orders_for_admin` 계약 모양 그대로. */
const orders: LaunchOrdersResponse = {
  dates: ["20261026", "20261012"],
  date: "20261026",
  heads: [head],
  pieces: [piece(0, -305, "101", 101), piece(1, -303, "접수", 0)],
};

/** 35-02 `launch_map_for_admin` 계약 모양 — 조각은 지도 열 11개만. */
const mapPiece = (p: LaunchPieceRow): LaunchMapPiece => ({
  trade_date: p.trade_date,
  gateway: p.gateway,
  market: p.market,
  profile: p.profile,
  fire_exchange: p.fire_exchange,
  side: p.side,
  wire: p.wire,
  piece_idx: p.piece_idx,
  sent_rel_us: p.sent_rel_us,
  result: p.result,
  retry: p.retry,
});
const map: LaunchMapResponse = {
  days: ["20261026", "20261012"],
  heads: [head],
  pieces: orders.pieces.map(mapPiece),
};

/** 역할 조회(app_users select) 왕복 수 — 관문이 한 번만 돌았는지. */
const roleLookups = (rec: ReturnType<typeof makeAdminSupabase>["rec"]) =>
  rec.ops.filter((o) => o.table === "app_users" && o.kind === "select").length;

/** quick-261203-che — 서버 레지스트리 `dma_servers` 행(열 key · broker · enabled · sort_order). */
type DmaServerRow = { key: string; broker: "KB" | "KYOBO"; enabled: boolean; sort_order: number };

/** 기본 레지스트리 — KB117 추가 이전 운영 꼴(KB120 켜짐 · KB121 꺼짐 · KYOBO119 · KYOBO112 켜짐). */
const BASE_DMA_SERVERS: DmaServerRow[] = [
  { key: "KB120", broker: "KB", enabled: true, sort_order: 1 },
  { key: "KB121", broker: "KB", enabled: false, sort_order: 2 },
  { key: "KYOBO119", broker: "KYOBO", enabled: true, sort_order: 3 },
  { key: "KYOBO112", broker: "KYOBO", enabled: true, sort_order: 4 },
];
/** 지금 운영 꼴 — KB117(sort 3) 이 켜져 있다. 입력 순서는 일부러 섞는다. */
const DMA_SERVERS_WITH_KB117: DmaServerRow[] = [
  { key: "KYOBO112", broker: "KYOBO", enabled: true, sort_order: 5 },
  { key: "KB117", broker: "KB", enabled: true, sort_order: 3 },
  { key: "KB121", broker: "KB", enabled: false, sort_order: 2 },
  { key: "KYOBO119", broker: "KYOBO", enabled: true, sort_order: 4 },
  { key: "KB120", broker: "KB", enabled: true, sort_order: 1 },
];

/**
 * `dmaServers` — 레지스트리 행(기본 `BASE_DMA_SERVERS`). `null` = 표를 빼 픽스처의 「unexpected table」 조회 오류를 낸다
 * (`dbError` 는 표 구분 없이 걸려 관문의 app_users 조회까지 깨므로 쓰지 않는다).
 */
function makeApp(
  rpc: Record<string, RpcHandler> = {},
  relayAdmin?: RelayAdminClient,
  dmaServers: DmaServerRow[] | null = BASE_DMA_SERVERS,
) {
  const sb = makeAdminSupabase({
    users: baseUsers,
    appUsers: baseAppUsers(),
    tables: dmaServers === null ? {} : { dma_servers: dmaServers },
    rpc: {
      launch_orders_for_admin: () => ({ data: orders, error: null }),
      launch_map_for_admin: () => ({ data: map, error: null }),
      launch_plan_changes_for_admin: () => ({ data: { changes: [] }, error: null }),
      // quick-261107-l7w 탐침 이력 읽기 — 기본 빈 목록.
      launch_tail_probe_changes_for_admin: () => ({ data: { tail_probe_changes: [] }, error: null }),
      // 35-12 기록 RPC 계약 — 받은 p 에 id · at 을 붙인 행 하나.
      launch_plan_change_record: (params) => ({
        data: { id: 7, at: "2026-10-27T13:41:00+00:00", ...(params as { p: object }).p },
        error: null,
      }),
      // quick-261107-l7w 탐침 기록 RPC 계약 — 받은 p 에 id · at 을 붙인 행 하나.
      launch_tail_probe_change_record: (params) => ({
        data: { id: 21, at: "2026-11-07T06:10:00+00:00", ...(params as { p: object }).p },
        error: null,
      }),
      ...rpc,
    },
  });
  const app = createApp({ supabase: sb.client, relayAdmin });
  return { app, ...sb };
}

const auth = (r: request.Test, tok = ADMIN_TOKEN) => r.set("Authorization", `Bearer ${tok}`);

describe("GET /api/admin/launch/orders — 주문 내역 (LAUNCH-05 · D-20)", () => {
  it("① 무토큰 → 401 · RPC 0회", async () => {
    const { app, rec } = makeApp();
    const res = await request(app).get("/api/admin/launch/orders");
    expect(res.status).toBe(401);
    expect(rec.rpcCalls).toEqual([]);
  });

  it("② trader → 403 · RPC 0회", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get("/api/admin/launch/orders"), TRADER_TOKEN);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(rec.rpcCalls).toEqual([]);
  });

  it("③ admin → 200 · 응답 = RPC 값 그대로(snake_case · account · dma_user_id) · RPC 1회 p_date null · 역할 조회 1회", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get("/api/admin/launch/orders"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(orders);
    expect(res.body.pieces[0].account).toBe("99999999901");
    expect(res.body.pieces[0].dma_user_id).toBe("test01");
    expect(res.body.heads[0].gate_lo_us).toBe(-305);
    expect(rec.rpcCalls).toEqual([{ fn: "launch_orders_for_admin", params: { p_date: null } }]);
    expect(roleLookups(rec)).toBe(1);
  });

  it("④ ?d=20261012 → p_date \"20261012\"", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get("/api/admin/launch/orders?d=20261012"));
    expect(res.status).toBe(200);
    expect(rec.rpcCalls).toEqual([{ fn: "launch_orders_for_admin", params: { p_date: "20261012" } }]);
  });

  it.each(["2026-10-12", "20261332", "2026101"])("⑤ ?d=%s → 400 VALIDATION_FAILED · RPC 0회", async (d) => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get(`/api/admin/launch/orders?d=${d}`));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(rec.rpcCalls).toEqual([]);
  });

  it("⑥ RPC 오류 → 500 DB_ERROR(원문 비노출)", async () => {
    const { app } = makeApp({
      launch_orders_for_admin: () => ({ data: null, error: { code: "22023", message: "launch_orders_for_admin: bad p_date" } }),
    });
    const res = await auth(request(app).get("/api/admin/launch/orders"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("bad p_date");
  });

  it.each([
    ["pieces 가 객체", { ...orders, pieces: {} }],
    ["heads 누락", { dates: orders.dates, date: orders.date, pieces: orders.pieces }],
    ["dates 가 null", { ...orders, dates: null }],
    ["data 가 배열", []],
    ["data 가 null", null],
  ])("⑦ 모양 위반(%s) → 500 DB_ERROR", async (_label, data) => {
    const { app } = makeApp({ launch_orders_for_admin: () => ({ data, error: null }) });
    const res = await auth(request(app).get("/api/admin/launch/orders"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
  });

  it("⑧ 마운트 순서 회귀 — /api/admin/users 도 역할 조회 1회 그대로(발사 관문이 끼지 않는다)", async () => {
    const { app, rec } = makeApp({
      admin_users_raw: () => ({
        data: { appUsers: [], pending: [], intent: [], snapshots: [], snapshotAccounts: [], results: [], servers: [] },
        error: null,
      }),
    });
    const res = await auth(request(app).get("/api/admin/users"));
    expect(res.status).toBe(200);
    expect(rec.rpcCalls.map((c) => c.fn)).toEqual(["admin_users_raw"]);
    expect(roleLookups(rec)).toBe(1);
  });
});

describe("GET /api/admin/launch/map — 경계 지도 (LAUNCH-05 · D-15 · D-20)", () => {
  it("무토큰 401 · trader 403 — RPC 0회", async () => {
    const { app, rec } = makeApp();
    expect((await request(app).get("/api/admin/launch/map")).status).toBe(401);
    const res = await auth(request(app).get("/api/admin/launch/map"), TRADER_TOKEN);
    expect(res.status).toBe(403);
    expect(rec.rpcCalls).toEqual([]);
  });

  it("기본 → p_fire q16 · p_days 10 · 응답 = RPC 값 그대로 · RPC 1회 · 역할 조회 1회", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get("/api/admin/launch/map"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(map);
    expect(rec.rpcCalls).toEqual([{ fn: "launch_map_for_admin", params: { p_fire: "q16", p_days: 10 } }]);
    expect(roleLookups(rec)).toBe(1);
  });

  it.each([
    ["?range=20d", { p_fire: "q16", p_days: 20 }],
    ["?range=all", { p_fire: "q16", p_days: null }],
    ["?fire=n0930", { p_fire: "n0930", p_days: 10 }],
    ["?fire=n0930&range=all", { p_fire: "n0930", p_days: null }],
    // quick-261125-c2i — 08:30 G2 지도(KRX 08:30:00).
    ["?fire=g0830", { p_fire: "g0830", p_days: 10 }],
  ])("%s → params %j (LAUNCH_RANGE_DAYS)", async (q, params) => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).get(`/api/admin/launch/map${q}`));
    expect(res.status).toBe(200);
    expect(rec.rpcCalls).toEqual([{ fn: "launch_map_for_admin", params }]);
  });

  it.each(["?fire=x", "?range=5d", "?fire=Q16", "?range=all&fire=krx", "?fire=G2"])(
    "%s → 400 VALIDATION_FAILED · RPC 0회",
    async (q) => {
      const { app, rec } = makeApp();
      const res = await auth(request(app).get(`/api/admin/launch/map${q}`));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
      expect(rec.rpcCalls).toEqual([]);
    },
  );

  it("RPC 오류 → 500 DB_ERROR", async () => {
    const { app } = makeApp({
      launch_map_for_admin: () => ({ data: null, error: { code: "22023", message: "launch_map_for_admin: bad p_fire" } }),
    });
    const res = await auth(request(app).get("/api/admin/launch/map"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
  });

  it.each([
    ["days 누락", { heads: map.heads, pieces: map.pieces }],
    ["heads 가 객체", { ...map, heads: {} }],
    ["pieces 가 문자열", { ...map, pieces: "[]" }],
    ["data 가 null", null],
  ])("모양 위반(%s) → 500 DB_ERROR", async (_label, data) => {
    const { app } = makeApp({ launch_map_for_admin: () => ({ data, error: null }) });
    const res = await auth(request(app).get("/api/admin/launch/map"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 35 범위 7 (35-13) — 발사 계획 라우트
// ─────────────────────────────────────────────────────────────────────────────

const PLAN_READ_PATH = "/internal/admin/launch-plan?servers=KB120,KYOBO119,KYOBO112";

const kb120Plan: LaunchPlanServer = {
  status: "ok",
  plan_rev: 3,
  updated_at: "2026-10-27T22:41:00",
  entries: [
    { profile: "Q16", market: "K", offsets_us: [-340, -335, -320] },
    { profile: "Q16", market: "Q", offsets_us: [-350, -345, -325] },
    { profile: "N", market: "K", offsets_us: [-245] },
    { profile: "N", market: "Q", offsets_us: [-245] },
  ],
};
const kyoboFailed: LaunchPlanServer = { status: "failed", code: 1, message: "알 수 없는 명령입니다" };
/** quick-261107-iep — 교보112(119 사본) 계획. */
const kyobo112Plan: LaunchPlanServer = { ...kb120Plan, entries: kb120Plan.entries.map((e) => (e.profile === "N" ? { ...e, offsets_us: [-200] } : e)) };

const changeRow: LaunchPlanChangeRow = {
  id: 7,
  at: "2026-10-27T13:41:00+00:00",
  admin_email: ADMIN_EMAIL,
  gateway: "KB120",
  fire: "q16",
  market: "Q",
  before_us: [-350, -345, -325],
  after_us: [-340, -335, -322],
  outcome: "ok",
  code: null,
  message: null,
  plan_rev: 4,
};

/** relay 계획 조회 경고만 — 다른 경고(접근 로그 등)와 섞이지 않게 op 로 거른다. */
const planWarns = (warn: ReturnType<typeof vi.spyOn>) =>
  warn.mock.calls.filter((args) => (args[0] as { relay?: { op?: string } })?.relay?.op === "launch-plan-get");

describe("P35 발사 계획 GET — /api/admin/launch/plan (D-25 · D-29 · D-30)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("P35-S1 admin → relay 조회 ‖ 이력 RPC → { servers, changes } · relay 1회(GET · 경로 · 요청자) · RPC 1회 p_limit 20 · 역할 조회 1회", async () => {
    const relay = makeFakeRelay((c) =>
      c.method === "GET" && c.path.startsWith("/internal/admin/launch-plan")
        ? { status: 200, data: { servers: { KB120: kb120Plan, KYOBO119: kyoboFailed, KYOBO112: kyobo112Plan } } }
        : undefined,
    );
    const { app, rec } = makeApp(
      { launch_plan_changes_for_admin: () => ({ data: { changes: [changeRow] }, error: null }) },
      relay.client,
    );
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      servers: { KB120: kb120Plan, KYOBO119: kyoboFailed, KYOBO112: kyobo112Plan },
      changes: [changeRow],
      tail_probe_changes: [],
    });
    expect(Object.keys(res.body.servers)).toEqual(["KB120", "KYOBO119", "KYOBO112"]);
    expect(relay.calls).toEqual([{ method: "GET", path: PLAN_READ_PATH, adminEmail: ADMIN_EMAIL }]);
    expect(rec.rpcCalls).toEqual([
      { fn: "launch_plan_changes_for_admin", params: { p_limit: 20 } },
      { fn: "launch_tail_probe_changes_for_admin", params: { p_limit: 20 } },
    ]);
    expect(roleLookups(rec)).toBe(1);
  });

  it("P35-S2 trader → 403 · relay 0회 · RPC 0회 / 무토큰 → 401", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    expect((await request(app).get("/api/admin/launch/plan")).status).toBe(401);
    const res = await auth(request(app).get("/api/admin/launch/plan"), TRADER_TOKEN);
    expect(res.status).toBe(403);
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });

  it.each([
    ["status 0(못 닿음)", { status: 0, data: null }, 0],
    ["502", { status: 502, data: { error: { code: "X", message: "y" } } }, 502],
    ["모양 위반 { servers: 'x' }", { status: 200, data: { servers: "x" } }, 200],
  ])("P35-S3 relay %s → 200 · 세 서버 offline(message) · changes = RPC 값 · warn 1줄(status 만)", async (_l, r, status) => {
    const warn = vi.spyOn(logger, "warn");
    const relay = makeFakeRelay((c) => (c.path.startsWith("/internal/admin/launch-plan") ? r : undefined));
    const { app } = makeApp(
      { launch_plan_changes_for_admin: () => ({ data: { changes: [changeRow] }, error: null }) },
      relay.client,
    );
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.servers)).toEqual(["KB120", "KYOBO119", "KYOBO112"]);
    for (const k of ["KB120", "KYOBO119", "KYOBO112"]) {
      expect(res.body.servers[k].status).toBe("offline");
      expect(typeof res.body.servers[k].message).toBe("string");
    }
    expect(res.body.changes).toEqual([changeRow]);
    const w = planWarns(warn);
    expect(w).toHaveLength(1);
    expect(w[0]![0]).toEqual({ relay: { op: "launch-plan-get", status } });
  });

  it("P35-S3 relayAdmin 미설정 → 200 · 세 서버 offline 「relay 연결이 설정되지 않았어요」 · RPC 는 그대로", async () => {
    const { app, rec } = makeApp({ launch_plan_changes_for_admin: () => ({ data: { changes: [changeRow] }, error: null }) });
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers).toEqual({
      KB120: { status: "offline", message: "relay 연결이 설정되지 않았어요" },
      KYOBO119: { status: "offline", message: "relay 연결이 설정되지 않았어요" },
      KYOBO112: { status: "offline", message: "relay 연결이 설정되지 않았어요" },
    });
    expect(res.body.changes).toEqual([changeRow]);
    expect(rec.rpcCalls.map((c) => c.fn)).toEqual(["launch_plan_changes_for_admin", "launch_tail_probe_changes_for_admin"]);
  });

  it("P35-S3 relay 가 KYOBO119 · KYOBO112 를 빠뜨림 · 상태 어휘 밖 값 → 그 서버만 offline", async () => {
    const warn = vi.spyOn(logger, "warn");
    const relay = makeFakeRelay((c) =>
      c.path.startsWith("/internal/admin/launch-plan") ? { status: 200, data: { servers: { KB120: kb120Plan } } } : undefined,
    );
    const { app } = makeApp({}, relay.client);
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers.KB120).toEqual(kb120Plan);
    expect(res.body.servers.KYOBO119.status).toBe("offline");
    expect(res.body.servers.KYOBO112.status).toBe("offline");
    expect(planWarns(warn)).toHaveLength(1);
    expect(planWarns(warn)[0]![0]).toEqual({ relay: { op: "launch-plan-get", status: 200, offline: ["KYOBO119", "KYOBO112"] } });

    // relay 가 KYOBO112 만 빠뜨림(옛 relay 응답 · 112 미도달) → 112 만 offline
    const relay1 = makeFakeRelay((c) =>
      c.path.startsWith("/internal/admin/launch-plan")
        ? { status: 200, data: { servers: { KB120: kb120Plan, KYOBO119: kyoboFailed } } }
        : undefined,
    );
    const res1 = await auth(request(makeApp({}, relay1.client).app).get("/api/admin/launch/plan"));
    expect(res1.status).toBe(200);
    expect(res1.body.servers.KB120).toEqual(kb120Plan);
    expect(res1.body.servers.KYOBO119).toEqual(kyoboFailed);
    expect(res1.body.servers.KYOBO112.status).toBe("offline");
    expect(planWarns(warn)[1]![0]).toEqual({ relay: { op: "launch-plan-get", status: 200, offline: ["KYOBO112"] } });

    const relay2 = makeFakeRelay((c) =>
      c.path.startsWith("/internal/admin/launch-plan")
        ? { status: 200, data: { servers: { KB120: { status: "ok", entries: "x" }, KYOBO119: { status: "weird" }, KYOBO112: kyobo112Plan } } }
        : undefined,
    );
    const res2 = await auth(request(makeApp({}, relay2.client).app).get("/api/admin/launch/plan"));
    expect(res2.status).toBe(200);
    expect(res2.body.servers.KB120.status).toBe("offline");
    expect(res2.body.servers.KYOBO119.status).toBe("offline");
    expect(res2.body.servers.KYOBO112).toEqual(kyobo112Plan);
  });

  it("P35-S4 이력 RPC 오류 → 500 DB_ERROR(원문 비노출) / { changes: null } → 500", async () => {
    const relay = makeFakeRelay();
    const { app } = makeApp(
      { launch_plan_changes_for_admin: () => ({ data: null, error: { code: "22023", message: "bad p_limit secret" } }) },
      relay.client,
    );
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("bad p_limit");

    const res2 = await auth(
      request(makeApp({ launch_plan_changes_for_admin: () => ({ data: { changes: null }, error: null }) }, relay.client).app).get(
        "/api/admin/launch/plan",
      ),
    );
    expect(res2.status).toBe(500);
    expect(res2.body.error.code).toBe("DB_ERROR");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261125-lju — 탐침 읽기(GET /launch/plan 에 얹음 · 시장별 4행 · 합친 레인 bool)
// ─────────────────────────────────────────────────────────────────────────────

const tpChangeRow: LaunchTailProbeChangeRow = {
  id: 11,
  at: "2026-11-07T06:10:00+00:00",
  admin_email: ADMIN_EMAIL,
  gateway: "KB120",
  fire: "q16",
  market: "K",
  before_count: null,
  before_step_us: null,
  after_count: null,
  after_step_us: null,
  before_offsets_us: [-210, -200],
  after_offsets_us: [-220, -210],
  outcome: "ok",
  code: null,
  message: null,
  plan_rev: 5,
};

describe("quick-261125-lju 탐침 읽기 — GET /api/admin/launch/plan", () => {
  afterEach(() => vi.restoreAllMocks());

  it("TP-G1 relay 의 시장별 tail_probes 그대로 통과 · tail_probe_changes = RPC 값 · RPC 2개(계획 이력 · 탐침 이력)", async () => {
    const relay = makeFakeRelay(undefined, { tailProbes: true });
    const { app, rec } = makeApp(
      { launch_tail_probe_changes_for_admin: () => ({ data: { tail_probe_changes: [tpChangeRow] }, error: null }) },
      relay.client,
    );
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers.KB120.tail_probes).toEqual(LAUNCH_TAIL_PROBES_DEFAULT);
    expect(res.body.servers.KYOBO119.tail_probes).toBeDefined();
    expect(res.body.tail_probe_changes).toEqual([tpChangeRow]);
    expect(rec.rpcCalls).toEqual([
      { fn: "launch_plan_changes_for_admin", params: { p_limit: 20 } },
      { fn: "launch_tail_probe_changes_for_admin", params: { p_limit: 20 } },
    ]);
  });

  it("TP-G1b 기본 relay(tail_probes 없음 = 구 서버 · 와이어 대기) → 키 없이 그대로 · tail_probe_changes []", async () => {
    const { app } = makeApp({}, makeFakeRelay().client);
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers.KB120.status).toBe("ok");
    expect(res.body.servers.KB120).not.toHaveProperty("tail_probes");
    expect(res.body.tail_probe_changes).toEqual([]);
  });

  it.each([
    ["true", true],
    ["false", false],
  ])("TP-G1c kyobo_q16_combined %s 그대로 통과 · 옛 행(market 없음)도 통과", async (_l, v) => {
    const relay = makeFakeRelay((c) =>
      c.method === "GET" && c.path.startsWith("/internal/admin/launch-plan")
        ? {
            status: 200,
            data: {
              servers: {
                KB120: { ...kb120Plan, tail_probes: [{ profile: "Q16", count: 5, step_us: 10 }] },
                KYOBO119: { ...kyobo112Plan, kyobo_q16_combined: v, tail_probes: LAUNCH_TAIL_PROBES_DEFAULT },
                KYOBO112: kyobo112Plan,
              },
            },
          }
        : undefined,
    );
    const res = await auth(request(makeApp({}, relay.client).app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers.KYOBO119).toMatchObject({ status: "ok", kyobo_q16_combined: v });
    expect(res.body.servers.KB120.tail_probes).toEqual([{ profile: "Q16", count: 5, step_us: 10 }]);
  });

  it.each([
    ["배열 아님", "x"],
    ["market 어휘 밖", [{ profile: "Q16", count: 1, step_us: 0, market: "X", offsets_us: [-1] }]],
    ["offsets_us 문자열 원소", [{ profile: "Q16", count: 1, step_us: 0, market: "K", offsets_us: ["-1"] }]],
    ["profile 어휘 밖", [{ profile: "X", count: 5, step_us: 10 }]],
    ["count 문자열", [{ profile: "Q16", count: "5", step_us: 10 }]],
    ["step_us 없음", [{ profile: "Q16", count: 5 }]],
    ["원소가 null", [null]],
  ])("TP-G2 tail_probes %s → 그 서버만 offline + warn", async (_l, tail_probes) => {
    const warn = vi.spyOn(logger, "warn");
    const relay = makeFakeRelay((c) =>
      c.method === "GET" && c.path.startsWith("/internal/admin/launch-plan")
        ? { status: 200, data: { servers: { KB120: { ...kb120Plan, tail_probes }, KYOBO119: kyoboFailed, KYOBO112: kyobo112Plan } } }
        : undefined,
    );
    const res = await auth(request(makeApp({}, relay.client).app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(res.body.servers.KB120.status).toBe("offline");
    expect(res.body.servers.KYOBO119).toEqual(kyoboFailed);
    expect(res.body.servers.KYOBO112).toEqual(kyobo112Plan);
    expect(planWarns(warn)[0]![0]).toEqual({ relay: { op: "launch-plan-get", status: 200, offline: ["KB120"] } });
  });

  it("TP-G2b kyobo_q16_combined 가 boolean 아님 → 그 서버만 offline", async () => {
    const relay = makeFakeRelay((c) =>
      c.method === "GET" && c.path.startsWith("/internal/admin/launch-plan")
        ? { status: 200, data: { servers: { KB120: { ...kb120Plan, kyobo_q16_combined: "true" }, KYOBO119: kyoboFailed, KYOBO112: kyobo112Plan } } }
        : undefined,
    );
    const res = await auth(request(makeApp({}, relay.client).app).get("/api/admin/launch/plan"));
    expect(res.body.servers.KB120.status).toBe("offline");
    expect(res.body.servers.KYOBO112).toEqual(kyobo112Plan);
  });

  it("TP-G3 탐침 이력 RPC 오류 → 500 DB_ERROR(원문 비노출) / { tail_probe_changes: null } → 500", async () => {
    const relay = makeFakeRelay();
    const res = await auth(
      request(
        makeApp(
          { launch_tail_probe_changes_for_admin: () => ({ data: null, error: { code: "42883", message: "no fn secret" } }) },
          relay.client,
        ).app,
      ).get("/api/admin/launch/plan"),
    );
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("no fn secret");

    const res2 = await auth(
      request(
        makeApp({ launch_tail_probe_changes_for_admin: () => ({ data: { tail_probe_changes: null }, error: null }) }, relay.client)
          .app,
      ).get("/api/admin/launch/plan"),
    );
    expect(res2.status).toBe(500);
    expect(res2.body.error.code).toBe("DB_ERROR");
  });
});

// ─────────────────────────────────────────────────────────────────────────────

const PUT_PATH = "/api/admin/launch/plan/KB120/q16/Q";
const RELAY_PUT_PATH = "/internal/admin/launch-plan/KB120";

const kb120After: LaunchPlanServer = {
  status: "ok",
  plan_rev: 4,
  updated_at: "2026-10-28T00:10:00",
  entries: [
    { profile: "Q16", market: "K", offsets_us: [-340, -335, -320] },
    { profile: "Q16", market: "Q", offsets_us: [-340, -335, -322] },
    { profile: "N", market: "K", offsets_us: [-245] },
    { profile: "N", market: "Q", offsets_us: [-245] },
  ],
};

/** relay PUT 만 r 로 — 그 밖은 가짜 기본. */
const relayPut = (r: { status: number; data: unknown; netCode?: string } | (() => never)) =>
  makeFakeRelay((c) => {
    if (c.method !== "PUT" || !c.path.startsWith("/internal/admin/launch-plan/")) return undefined;
    return typeof r === "function" ? r() : r;
  });

const recordCalls = (rec: ReturnType<typeof makeAdminSupabase>["rec"]) =>
  rec.rpcCalls.filter((c) => c.fn === "launch_plan_change_record");

const auditLines = (info: ReturnType<typeof vi.spyOn>) =>
  info.mock.calls.filter((args) => {
    const o = args[0] as { audit?: string; op?: string } | undefined;
    return o?.audit === "admin" && o.op === "launch-plan-put";
  });

describe("P35 발사 계획 PUT — /api/admin/launch/plan/:gateway/:fire/:market (D-27 · D-29 · D-30)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("P35-S5 저장 ok → relay PUT 1회(경로 · 바디 Q16/Q) · 기록 RPC 1회(p 전 필드) · 200 { result, plan, change } · 감사 1줄", async () => {
    const info = vi.spyOn(logger, "info");
    const result = { server: "KB120", outcome: "ok" };
    const relay = relayPut({ status: 200, data: { result, before_us: [-350, -345, -325], plan: kb120After } });
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340, -335, -322] });
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      {
        method: "PUT",
        path: RELAY_PUT_PATH,
        adminEmail: ADMIN_EMAIL,
        body: { profile: "Q16", market: "Q", offsets_us: [-340, -335, -322] },
      },
    ]);
    const p = {
      admin_email: ADMIN_EMAIL,
      gateway: "KB120",
      fire: "q16",
      market: "Q",
      before_us: [-350, -345, -325],
      after_us: [-340, -335, -322],
      outcome: "ok",
      code: null,
      message: null,
      plan_rev: 4,
    };
    expect(rec.rpcCalls).toEqual([{ fn: "launch_plan_change_record", params: { p } }]);
    expect(res.body).toEqual({ result, plan: kb120After, change: { id: 7, at: "2026-10-27T13:41:00+00:00", ...p } });
    expect(roleLookups(rec)).toBe(1);
    const a = auditLines(info);
    expect(a).toHaveLength(1);
    expect(a[0]![0]).toMatchObject({ admin: ADMIN_EMAIL, op: "launch-plan-put", target: "KB120/q16/Q", outcome: "ok", code: null });
  });

  it("P35-S6 n0930 → relay 바디 profile N · market K · 경로 KYOBO119 (가짜 기본 PUT 응답)", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put("/api/admin/launch/plan/KYOBO119/n0930/K")).send({ offsets_us: [-200] });
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      {
        method: "PUT",
        path: "/internal/admin/launch-plan/KYOBO119",
        adminEmail: ADMIN_EMAIL,
        body: { profile: "N", market: "K", offsets_us: [-200] },
      },
    ]);
    expect(res.body.result).toEqual({ server: "KYOBO119", outcome: "ok" });
    expect(res.body.plan.status).toBe("ok");
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: { gateway: "KYOBO119", fire: "n0930", market: "K", after_us: [-200], outcome: "ok", plan_rev: 3 },
    });
  });

  it("quick-261125-c2i g0830 → relay 바디 profile G2 · 그 시장 하나(K) · 이력 fire g0830 · 감사 target KB120/g0830/K", async () => {
    const info = vi.spyOn(logger, "info");
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put("/api/admin/launch/plan/KB120/g0830/K")).send({ offsets_us: [12000] });
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      {
        method: "PUT",
        path: "/internal/admin/launch-plan/KB120",
        adminEmail: ADMIN_EMAIL,
        body: { profile: "G2", market: "K", offsets_us: [12000] },
      },
    ]);
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: { gateway: "KB120", fire: "g0830", market: "K", after_us: [12000], outcome: "ok" },
    });
    const a = auditLines(info);
    expect(a).toHaveLength(1);
    expect(a[0]![0]).toMatchObject({ op: "launch-plan-put", target: "KB120/g0830/K", outcome: "ok" });
  });

  it("quick-261107-iep 교보112 PUT → relay 경로 KYOBO112 · result.server KYOBO112 · 이력 gateway KYOBO112 (가짜 기본 PUT 응답)", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put("/api/admin/launch/plan/KYOBO112/q16/Q")).send({ offsets_us: [-350, -345, -320] });
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      {
        method: "PUT",
        path: "/internal/admin/launch-plan/KYOBO112",
        adminEmail: ADMIN_EMAIL,
        body: { profile: "Q16", market: "Q", offsets_us: [-350, -345, -320] },
      },
    ]);
    expect(res.body.result).toEqual({ server: "KYOBO112", outcome: "ok" });
    expect(res.body.plan.status).toBe("ok");
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: { gateway: "KYOBO112", fire: "q16", market: "Q", after_us: [-350, -345, -320], outcome: "ok" },
    });
  });

  it.each([
    ["failed code 1", { server: "KB120", outcome: "failed", code: 1, message: "알 수 없는 명령입니다" }, 1, "알 수 없는 명령입니다"],
    ["timeout", { server: "KB120", outcome: "timeout", message: "10초 안에 응답이 없었어요" }, null, "10초 안에 응답이 없었어요"],
    ["skipped", { server: "KB120", outcome: "skipped" }, null, null],
  ])("P35-S7 relay result %s → 200 result 그대로 · plan null · 기록 outcome · code · message 그대로", async (_l, result, code, message) => {
    const relay = relayPut({ status: 200, data: { result, before_us: [-350, -345, -325], plan: null } });
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340, -335, -322] });
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual(result);
    expect(res.body.plan).toBeNull();
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toEqual({
      p: {
        admin_email: ADMIN_EMAIL,
        gateway: "KB120",
        fire: "q16",
        market: "Q",
        before_us: [-350, -345, -325],
        after_us: [-340, -335, -322],
        outcome: result.outcome,
        code,
        message,
        plan_rev: null,
      },
    });
  });

  it.each([
    ["status 0", { status: 0, data: null }],
    ["status 0 타임아웃(ECONNABORTED)", { status: 0, data: null, netCode: "ECONNABORTED" }],
    ["status 0 연결 리셋(ECONNRESET)", { status: 0, data: null, netCode: "ECONNRESET" }],
    ["502", { status: 502, data: { error: { code: "RELAY_FAILED", message: "x" } } }],
    ["503 다른 코드", { status: 503, data: { error: { code: "SOMETHING_ELSE", message: "x" } } }],
    ["모양 위반(result 없음)", { status: 200, data: { plan: null } }],
    ["모양 위반(다른 서버 결과)", { status: 200, data: { result: { server: "KYOBO119", outcome: "ok" }, before_us: null, plan: null } }],
    ["모양 위반(outcome 어휘 밖)", { status: 200, data: { result: { server: "KB120", outcome: "done" }, before_us: null, plan: null } }],
  ])("P35-S8 relay %s → 200 result timeout(결과 모름 · CR-01) · plan null · 기록 timeout 1행(offline 아님 · before_us null)", async (_l, r) => {
    const relay = relayPut(r);
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340, -335, -322] });
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ server: "KB120", outcome: "timeout", message: RELAY_UNKNOWN_SAVE_MESSAGE });
    expect(res.body.plan).toBeNull();
    expect(relay.calls).toHaveLength(1);
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: {
        outcome: "timeout",
        message: RELAY_UNKNOWN_SAVE_MESSAGE,
        before_us: null,
        plan_rev: null,
        after_us: [-340, -335, -322],
        code: null,
      },
    });
  });

  // R3-IN-02 — 확정 미반영이라는 판정은 그대로, message 에 원인(relay status · 오류 code · 네트워크 코드)을 싣는다. 바디 원문
  // (error.message)은 싣지 않는다. 이력 message 로 남아 「relay 재기동 중 거부」 와 「비밀 어긋남」 을 가른다.
  const RETRY = "잠시 뒤 다시 시도하세요.";
  const CONFIG = "relay 설정 · 배포를 확인하세요.";
  it.each([
    ["연결 거부(ECONNREFUSED)", { status: 0, data: null, netCode: "ECONNREFUSED" }, `relay 에 연결하지 못했어요(ECONNREFUSED). ${RETRY}`],
    ["이름 못 찾음(ENOTFOUND)", { status: 0, data: null, netCode: "ENOTFOUND" }, `relay 에 연결하지 못했어요(ENOTFOUND). ${RETRY}`],
    [
      "연결 단계 상한(CONNECT_TIMEOUT · relay VM 정지 · R3-IN-04)",
      { status: 0, data: null, netCode: "CONNECT_TIMEOUT" },
      `relay 에 연결하지 못했어요(CONNECT_TIMEOUT). ${RETRY}`,
    ],
    [
      "401 공유 비밀 불일치",
      { status: 401, data: { error: { code: "UNAUTHORIZED", message: "secret mismatch x" } } },
      `relay 가 거부했어요(401 UNAUTHORIZED). ${CONFIG}`,
    ],
    [
      "400 검증 실패",
      { status: 400, data: { error: { code: "VALIDATION_FAILED", message: "offsets_us x" } } },
      `relay 가 거부했어요(400 VALIDATION_FAILED). ${CONFIG}`,
    ],
    ["404 라우트 없음(구 relay)", { status: 404, data: null }, `relay 가 거부했어요(404). ${CONFIG}`],
    [
      "503 LAUNCH_PLAN_UNAVAILABLE",
      { status: 503, data: { error: { code: "LAUNCH_PLAN_UNAVAILABLE", message: "x" } } },
      `relay 가 거부했어요(503 LAUNCH_PLAN_UNAVAILABLE). ${CONFIG}`,
    ],
    [
      "401 · 코드 모양 밖(싣지 않음)",
      { status: 401, data: { error: { code: "bad code<script>", message: "x" } } },
      `relay 가 거부했어요(401). ${CONFIG}`,
    ],
  ])("P35-S8 relay %s → 200 result offline(확정 미반영 · R2-WR-03) · 원인 message(R3-IN-02) · plan null · 기록 offline 1행", async (_l, r, message) => {
    const relay = relayPut(r);
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340, -335, -322] });
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ server: "KB120", outcome: "offline", message });
    expect(res.body.plan).toBeNull();
    expect(relay.calls).toHaveLength(1);
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: { outcome: "offline", message, before_us: null, plan_rev: null, code: null },
    });
  });

  it("P35-S8 relayAdmin 미설정 → 200 offline 「relay 연결이 설정되지 않았어요」 · 기록 offline 1행", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340] });
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ server: "KB120", outcome: "offline", message: "relay 연결이 설정되지 않았어요" });
    expect(res.body.plan).toBeNull();
    expect(recordCalls(rec)).toHaveLength(1);
    expect(recordCalls(rec)[0]!.params).toMatchObject({
      p: { outcome: "offline", message: "relay 연결이 설정되지 않았어요", before_us: null },
    });
  });

  it("P35-S9 기록 RPC 오류 → 200 · change null · logger.error 1회(gateway · fire · market · outcome)", async () => {
    const err = vi.spyOn(logger, "error");
    const relay = makeFakeRelay();
    const { app } = makeApp(
      { launch_plan_change_record: () => ({ data: null, error: { code: "23514", message: "check violation" } }) },
      relay.client,
    );
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: [-340, -335, -322] });
    expect(res.status).toBe(200);
    expect(res.body.change).toBeNull();
    expect(res.body.result).toEqual({ server: "KB120", outcome: "ok" });
    const lines = err.mock.calls.filter((a) => String(a[1] ?? "").includes("발사 계획 이력 기록 실패"));
    expect(lines).toHaveLength(1);
    expect(lines[0]![0]).toMatchObject({ gateway: "KB120", fire: "q16", market: "Q", outcome: "ok" });
  });

  it.each([
    // quick-261203-che — 형식 밖 키(소문자)만 400. KB121 · KB117 처럼 형식이 맞는 키는 relay 까지 간다(미등록 · 꺼짐 = relay skipped).
    ["gateway kb117(형식 밖)", "/api/admin/launch/plan/kb117/q16/Q", { offsets_us: [-340] }],
    ["fire q17", "/api/admin/launch/plan/KB120/q17/Q", { offsets_us: [-340] }],
    ["market X", "/api/admin/launch/plan/KB120/q16/X", { offsets_us: [-340] }],
    ["빈 배열", PUT_PATH, { offsets_us: [] }],
    ["65칸", PUT_PATH, { offsets_us: Array.from({ length: 65 }, (_, i) => -400 + i) }],
    ["소수", PUT_PATH, { offsets_us: [1.5] }],
    ["문자열", PUT_PATH, { offsets_us: ["1"] }],
    ["추가 키", PUT_PATH, { offsets_us: [-340], extra: 1 }],
    ["바디 없음", PUT_PATH, {}],
  ])("P35-S9 400 %s → VALIDATION_FAILED · relay 0회 · RPC 0회", async (_l, path, body) => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(path)).send(body as object);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });

  it.each([
    ["순서 위반", [-340, -350]],
    ["범위 밖", [-5000]],
  ])("P35-S9 %s 는 server 가 막지 않는다 → relay 로 간다(D-26 · D-34 · gh-trade code 1)", async (_l, offsets) => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(PUT_PATH)).send({ offsets_us: offsets });
    expect(res.status).toBe(200);
    expect(relay.calls).toHaveLength(1);
    expect((relay.calls[0]!.body as { offsets_us: number[] }).offsets_us).toEqual(offsets);
    expect(recordCalls(rec)).toHaveLength(1);
  });

  it("P35-S9 trader → 403 · relay 0회 · RPC 0회 / 무토큰 → 401", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    expect((await request(app).put(PUT_PATH).send({ offsets_us: [-340] })).status).toBe(401);
    const res = await auth(request(app).put(PUT_PATH), TRADER_TOKEN).send({ offsets_us: [-340] });
    expect(res.status).toBe(403);
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261125-lju — 탐침 저장 PUT /api/admin/launch/tail-probe/:gateway/:fire { market, offsets_us }
// ─────────────────────────────────────────────────────────────────────────────

const TP_PUT_PATH = "/api/admin/launch/tail-probe/KB120/q16";
const TP_RELAY_PATH = "/internal/admin/launch-tail-probe/KB120";
const TP_BODY = { market: "Q", offsets_us: [-300, -290] };

const tpRecordCalls = (rec: ReturnType<typeof makeAdminSupabase>["rec"]) =>
  rec.rpcCalls.filter((c) => c.fn === "launch_tail_probe_change_record");

const tpRelayPut = (r: { status: number; data: unknown; netCode?: string } | (() => never)) =>
  makeFakeRelay((c) => {
    if (c.method !== "PUT" || !c.path.startsWith("/internal/admin/launch-tail-probe/")) return undefined;
    return typeof r === "function" ? r() : r;
  });

/** 목록 모드 이력 p — 옛 칸 넷은 null. */
const tpP = (over: Record<string, unknown>) => ({
  admin_email: ADMIN_EMAIL,
  gateway: "KB120",
  fire: "q16",
  market: "Q",
  before_count: null,
  before_step_us: null,
  after_count: null,
  after_step_us: null,
  before_offsets_us: null,
  after_offsets_us: [-300, -290],
  outcome: "ok",
  code: null,
  message: null,
  plan_rev: null,
  ...over,
});

describe("quick-261125-lju 탐침 저장 PUT", () => {
  afterEach(() => vi.restoreAllMocks());

  it("TP-P1 KB120/q16 { Q, [−300, −290] } → relay PUT 1회(Q16 · Q · 목록) → 기록 RPC(목록 모드 · before = 전 Q 목록) → 200 · 감사 1줄", async () => {
    const info = vi.spyOn(logger, "info");
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(TP_PUT_PATH)).send(TP_BODY);
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      { method: "PUT", path: TP_RELAY_PATH, adminEmail: ADMIN_EMAIL, body: { profile: "Q16", market: "Q", offsets_us: [-300, -290] } },
    ]);
    const p = tpP({ before_offsets_us: [-310, -300], plan_rev: 4 });
    expect(rec.rpcCalls).toEqual([{ fn: "launch_tail_probe_change_record", params: { p } }]);
    expect(res.body.result).toEqual({ server: "KB120", outcome: "ok" });
    expect(res.body.plan.tail_probes[2]).toEqual({ profile: "Q16", count: 2, step_us: 0, market: "Q", offsets_us: [-300, -290] });
    expect(res.body.change).toEqual({ id: 21, at: "2026-11-07T06:10:00+00:00", ...p });
    const a = info.mock.calls.filter((args) => {
      const o = args[0] as { audit?: string; op?: string } | undefined;
      return o?.audit === "admin" && o.op === "launch-tail-probe-put";
    });
    expect(a).toHaveLength(1);
    expect(a[0]![0]).toMatchObject({ op: "launch-tail-probe-put", target: "KB120/q16/Q", outcome: "ok", code: null });
  });

  it("TP-P1b n0930 → profile N · 범위 밖 · 11발 · 순서 어긋남 · 빈 목록도 그대로 relay 로(gh-trade 86 이 말한다)", async () => {
    for (const offsets_us of [[5000], Array(11).fill(-100), [-200, -300], []]) {
      const relay = makeFakeRelay();
      const { app } = makeApp({}, relay.client);
      const res = await auth(request(app).put("/api/admin/launch/tail-probe/KYOBO112/n0930")).send({ market: "K", offsets_us });
      expect(res.status).toBe(200);
      expect(relay.calls[0]).toMatchObject({
        path: "/internal/admin/launch-tail-probe/KYOBO112",
        body: { profile: "N", market: "K", offsets_us },
      });
    }
  });

  it.each([
    ["kb117 경로(형식 밖)", "/api/admin/launch/tail-probe/kb117/q16", TP_BODY],
    ["fire x", "/api/admin/launch/tail-probe/KB120/x", TP_BODY],
    // quick-261125-c2i — G2(08:30)는 탐침 대상 아님(인박스 ⓑ).
    ["fire g0830", "/api/admin/launch/tail-probe/KB120/g0830", TP_BODY],
    ["옛 바디 { count, step_us }", TP_PUT_PATH, { count: 3, step_us: 20 }],
    ["market 없음", TP_PUT_PATH, { offsets_us: [-200] }],
    ["market X", TP_PUT_PATH, { market: "X", offsets_us: [-200] }],
    ["offsets_us 없음", TP_PUT_PATH, { market: "K" }],
    ["원소 1.5", TP_PUT_PATH, { market: "K", offsets_us: [-1.5] }],
    ["원소 문자열", TP_PUT_PATH, { market: "K", offsets_us: ["-200"] }],
    ["65개", TP_PUT_PATH, { market: "K", offsets_us: Array(65).fill(-1) }],
    ["추가 키", TP_PUT_PATH, { ...TP_BODY, extra: 1 }],
  ])("TP-P2 %s → 400 · relay 0 · RPC 0", async (_l, path, body) => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(path)).send(body);
    expect(res.status).toBe(400);
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });

  it("TP-P3 relay 503 LAUNCH_TAIL_PROBE_UNAVAILABLE(목록 모드 와이어 대기) → offline 확정 미반영 문구 · 이력 1행 offline", async () => {
    const relay = tpRelayPut(relayReject(503, "LAUNCH_TAIL_PROBE_UNAVAILABLE"));
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(TP_PUT_PATH)).send(TP_BODY);
    expect(res.status).toBe(200);
    const msg = "relay 가 거부했어요(503 LAUNCH_TAIL_PROBE_UNAVAILABLE). relay 설정 · 배포를 확인하세요.";
    expect(res.body).toMatchObject({ result: { server: "KB120", outcome: "offline", message: msg }, plan: null });
    expect(tpRecordCalls(rec)).toHaveLength(1);
    expect(tpRecordCalls(rec)[0]!.params).toEqual({ p: tpP({ outcome: "offline", message: msg }) });
  });

  it("TP-P3b relay 404(구 relay) → offline", async () => {
    const relay = tpRelayPut(relayReject(404, "NOT_FOUND"));
    const res = await auth(request(makeApp({}, relay.client).app).put(TP_PUT_PATH)).send(TP_BODY);
    expect(res.body.result.outcome).toBe("offline");
  });

  it.each([
    ["500", { status: 500, data: { error: { code: "X", message: "y" } } }],
    ["503 다른 code", { status: 503, data: { error: { code: "OTHER", message: "y" } } }],
    ["모양 위반 before(옛 객체)", { status: 200, data: { result: { server: "KB120", outcome: "ok" }, before: { count: 5, step_us: 10 }, plan: null } }],
    ["모양 위반 before(문자열 원소)", { status: 200, data: { result: { server: "KB120", outcome: "ok" }, before: ["-1"], plan: null } }],
    ["다른 서버 결과", { status: 200, data: { result: { server: "KYOBO119", outcome: "ok" }, before: null, plan: null } }],
  ])("TP-P4 relay %s → timeout(결과 모름) RELAY_UNKNOWN_SAVE_MESSAGE · 이력 1행", async (_l, r) => {
    const relay = tpRelayPut(r);
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(TP_PUT_PATH)).send(TP_BODY);
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ server: "KB120", outcome: "timeout", message: RELAY_UNKNOWN_SAVE_MESSAGE });
    expect(tpRecordCalls(rec)).toHaveLength(1);
  });

  it("TP-P5 relayAdmin 미설정 → offline 「relay 연결이 설정되지 않았어요」 · 기록 1행(빈 목록 = 꺼짐)", async () => {
    const { app, rec } = makeApp();
    const res = await auth(request(app).put(TP_PUT_PATH)).send({ market: "K", offsets_us: [] });
    expect(res.body.result).toEqual({ server: "KB120", outcome: "offline", message: "relay 연결이 설정되지 않았어요" });
    expect(tpRecordCalls(rec)).toHaveLength(1);
    expect(tpRecordCalls(rec)[0]!.params).toMatchObject({ p: { market: "K", after_offsets_us: [], before_offsets_us: null } });
  });

  it("TP-P6 기록 RPC 오류 → 200 · change null · logger.error 1회", async () => {
    const error = vi.spyOn(logger, "error");
    const relay = makeFakeRelay();
    const { app } = makeApp(
      { launch_tail_probe_change_record: () => ({ data: null, error: { code: "42883", message: "x" } }) },
      relay.client,
    );
    const res = await auth(request(app).put(TP_PUT_PATH)).send(TP_BODY);
    expect(res.status).toBe(200);
    expect(res.body.change).toBeNull();
    expect(res.body.result.outcome).toBe("ok");
    const calls = error.mock.calls.filter((a) => a[1] === "[admin-launch] 발사 탐침 이력 기록 실패");
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toMatchObject({ gateway: "KB120", fire: "q16", market: "Q", outcome: "ok" });
  });

  it("TP-P7 trader → 403 · relay 0 · RPC 0", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client);
    const res = await auth(request(app).put(TP_PUT_PATH), TRADER_TOKEN).send(TP_BODY);
    expect(res.status).toBe(403);
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// quick-261203-che — 발사 서버 목록을 서버 레지스트리에서(GET /launch/servers · 계획 조회 · PUT 서버 키)
// ─────────────────────────────────────────────────────────────────────────────

/** 레지스트리 목록 경고만 — op "servers". */
const serversWarns = (warn: ReturnType<typeof vi.spyOn>) =>
  warn.mock.calls.filter((args) => (args[0] as { launch?: { op?: string } })?.launch?.op === "servers");

describe("quick-261203-che 발사 서버 목록 — 레지스트리 켜진 서버", () => {
  afterEach(() => vi.restoreAllMocks());

  it("C-a GET /launch/servers — KB117 포함 · KB121(꺼짐) 제외 · 서버 관리 화면 순 · relay 0회 · 역할 조회 1회", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client, DMA_SERVERS_WITH_KB117);
    const res = await auth(request(app).get("/api/admin/launch/servers"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ servers: ["KB120", "KB117", "KYOBO119", "KYOBO112"] });
    expect(relay.calls).toHaveLength(0);
    expect(rec.ops.filter((o) => o.table === "dma_servers")).toHaveLength(1);
    expect(roleLookups(rec)).toBe(1);
  });

  it("C-a 무토큰 401 · trader 403 — 레지스트리 조회 0회", async () => {
    const { app, rec } = makeApp({}, undefined, DMA_SERVERS_WITH_KB117);
    expect((await request(app).get("/api/admin/launch/servers")).status).toBe(401);
    const res = await auth(request(app).get("/api/admin/launch/servers"), TRADER_TOKEN);
    expect(res.status).toBe(403);
    expect(rec.ops.filter((o) => o.table === "dma_servers")).toHaveLength(0);
  });

  it("C-b GET /launch/plan — 같은 목록으로 relay 조회(servers=KB120,KB117,KYOBO119,KYOBO112) · 응답 키 순서 같음", async () => {
    const kb117Plan: LaunchPlanServer = { ...kb120Plan, plan_rev: 1 };
    const relay = makeFakeRelay((c) =>
      c.method === "GET" && c.path.startsWith("/internal/admin/launch-plan")
        ? {
            status: 200,
            data: { servers: { KYOBO112: kyobo112Plan, KB117: kb117Plan, KB120: kb120Plan, KYOBO119: kyoboFailed } },
          }
        : undefined,
    );
    const { app } = makeApp({}, relay.client, DMA_SERVERS_WITH_KB117);
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(200);
    expect(relay.calls).toEqual([
      {
        method: "GET",
        path: "/internal/admin/launch-plan?servers=KB120,KB117,KYOBO119,KYOBO112",
        adminEmail: ADMIN_EMAIL,
      },
    ]);
    expect(Object.keys(res.body.servers)).toEqual(["KB120", "KB117", "KYOBO119", "KYOBO112"]);
    expect(res.body.servers.KB117).toEqual(kb117Plan);
  });

  it("C-c 레지스트리 조회 실패 → GET /launch/servers 500 DB_ERROR (정적 목록 대체 없음)", async () => {
    const relay = makeFakeRelay();
    const { app } = makeApp({}, relay.client, null);
    const res = await auth(request(app).get("/api/admin/launch/servers"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
    expect(relay.calls).toHaveLength(0);
  });

  it("C-c 레지스트리 조회 실패 → GET /launch/plan 500 · relay 0회", async () => {
    const relay = makeFakeRelay();
    const { app } = makeApp({}, relay.client, null);
    const res = await auth(request(app).get("/api/admin/launch/plan"));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("DB_ERROR");
    expect(relay.calls).toHaveLength(0);
  });

  it("C-d 켜진 서버 0대 → servers [] · plan servers {} · relay 0회", async () => {
    const relay = makeFakeRelay();
    const off = BASE_DMA_SERVERS.map((r) => ({ ...r, enabled: false }));
    const { app } = makeApp({}, relay.client, off);
    const list = await auth(request(app).get("/api/admin/launch/servers"));
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ servers: [] });
    const plan = await auth(request(app).get("/api/admin/launch/plan"));
    expect(plan.status).toBe(200);
    expect(plan.body.servers).toEqual({});
    expect(plan.body.changes).toEqual([]);
    expect(relay.calls).toHaveLength(0);
  });

  it("C-e 켜진 서버 9대 → 앞 8대 · warn 1줄(total 9 · kept 8) · relay 조회도 8대", async () => {
    const warn = vi.spyOn(logger, "warn");
    const nine: DmaServerRow[] = Array.from({ length: 9 }, (_, i) => ({
      key: `KB${130 + i}`,
      broker: "KB",
      enabled: true,
      sort_order: i + 1,
    }));
    const keys8 = nine.slice(0, 8).map((r) => r.key);
    const list = await auth(request(makeApp({}, undefined, nine).app).get("/api/admin/launch/servers"));
    expect(list.status).toBe(200);
    expect(list.body.servers).toEqual(keys8);
    const w = serversWarns(warn);
    expect(w).toHaveLength(1);
    expect(w[0]![0]).toEqual({ launch: { op: "servers", total: 9, kept: 8 } });

    const relay = makeFakeRelay((c) => (c.method === "GET" ? { status: 200, data: { servers: {} } } : undefined));
    await auth(request(makeApp({}, relay.client, nine).app).get("/api/admin/launch/plan"));
    expect(relay.calls[0]!.path).toBe(`/internal/admin/launch-plan?servers=${keys8.join(",")}`);
  });

  it("C-f PUT /launch/plan/KB117/q16/Q → 400 아님 · relay PUT 경로 KB117", async () => {
    const relay = makeFakeRelay();
    const { app } = makeApp({}, relay.client, DMA_SERVERS_WITH_KB117);
    const res = await auth(request(app).put("/api/admin/launch/plan/KB117/q16/Q")).send({ offsets_us: [-340] });
    expect(res.status).toBe(200);
    expect(relay.calls).toHaveLength(1);
    expect(relay.calls[0]).toMatchObject({ method: "PUT", path: "/internal/admin/launch-plan/KB117" });
    expect(res.body.result).toMatchObject({ server: "KB117" });
  });

  it("C-f PUT /launch/tail-probe/KB117/q16 → 400 아님 · relay PUT 경로 KB117", async () => {
    const relay = makeFakeRelay();
    const { app } = makeApp({}, relay.client, DMA_SERVERS_WITH_KB117);
    const res = await auth(request(app).put("/api/admin/launch/tail-probe/KB117/q16")).send(TP_BODY);
    expect(res.status).toBe(200);
    expect(relay.calls).toHaveLength(1);
    expect(relay.calls[0]).toMatchObject({ method: "PUT", path: "/internal/admin/launch-tail-probe/KB117" });
  });

  it("C-g PUT /launch/plan/kb117/q16/Q(형식 밖) → 400 · relay 0회 · RPC 0회", async () => {
    const relay = makeFakeRelay();
    const { app, rec } = makeApp({}, relay.client, DMA_SERVERS_WITH_KB117);
    const res = await auth(request(app).put("/api/admin/launch/plan/kb117/q16/Q")).send({ offsets_us: [-340] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(relay.calls).toHaveLength(0);
    expect(rec.rpcCalls).toEqual([]);
  });
});
