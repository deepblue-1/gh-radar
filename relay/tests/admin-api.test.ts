/**
 * Phase 29 Plan 11 — relay Admin 내부 HTTP(`/internal/admin/*`) 통합 테스트.
 *
 * 실 `http.Server`(createOrderApi + 관문 + createAdminRouter) + `fetch` + 실 `AdminConn` 2개 ↔ 가짜 게이트웨이 2대(admin 모드 ·
 * `defaultAdminHandler`) + 실 `AdminIntentStore` ↔ 메모리 RPC 대역(`AdminDbFake`). 운영 무접촉.
 *
 * 잠그는 것 (Task 1 트레이서):
 *   T1  관문 — X-Relay-Secret 없음 401 · x-admin-email 없음 400
 *   T2  바디 — dmaUserId 9바이트 · KB branch 4자 · servers 빈 배열 → 400(RPC 0) · KYOBO branch 값 → 빈 값으로 강제 ·
 *       계좌번호 " 00123" → "123" 으로 RPC
 *   T3  정상 — 두 스텁이 각자 op 1(userId · 평문 비밀번호 · 계좌 5필드) 1건 → 86 ok → 200 서버별 결과 배열 · record 1회 ·
 *       RPC 의 p_password_enc 는 평문이 아니고 AAD = dmaUserId 로만 복호된다
 *   T4  DMA_USER_EXISTS → 409 { error: { code } } · 44 0건
 *
 * 잠그는 것 (Task 2 — 경로별 1케이스 · 스텁 게이트웨이):
 *   P1  POST /dma-users/:dma/password → 87 에 유저 있는 서버마다 op 1(password 만 · account 없음)
 *   P2  PUT /dma-users/:dma/accounts → 새 계좌 op 3 · 서버 교체로 빠진 서버의 마지막 계좌 = op 2 → settle
 *   P3  DELETE /dma-users/:dma/accounts/:broker/:accountNo → 마지막 계좌 409 LAST_ACCOUNT(44 0건) · 아니면 op 4
 *   P4  DELETE /dma-users/:dma → 서버마다 op 2 → { results, deleted: true }
 *   P5  POST /dma-users/:dma/reconcile → 의도 = 87 이면 44 0건 · 전 서버 ok
 *   P6  경로 검증 — :dma 9바이트 · :broker 밖 값 → 400
 *
 * 잠그는 것 (Task 3 — 운영 보조 라우트 · 감사 로그):
 *   S1  POST /registry/reload → reload 1회 → { ok: true, changed } · 실패 → 502 RELOAD_FAILED
 *   S2  POST /access/reload → 실 AppAccess 재적재 → 회수 사용자가 있으면 revoked 이벤트(fanout 결선 그대로) → { ok, changed }
 *   S3  GET /servers/status → 레지스트리 전 서버 { conn, journal, admin, quote } · 꺼진 서버 off · 시세 주 서버만 quote
 *   K1  (29-34 WR-04) DELETE /dma-users/:dma?skipDisabled=1 — 꺼진 KB121 에 44 0건 · 그 서버 의도만 settle · 켜진 KB120 ok →
 *       deleted true · 감사 줄에 skipDisabled / 쿼리 없으면 종전(deleted false · 꺼진 서버 사유)
 *   K2  쿼리 해석 — `skipDisabled=1` 만 참 · `true` · `0` · 없음은 거짓(dispatcher 옵션에 키 없음)
 *   S4  감사 로그 — 변경 라우트마다 info 1줄 { admin, route, dma(마스킹), servers: [{ server, outcome, code }] } ·
 *       비밀번호 · 계좌번호 원문 · dmaUserId 원문 없음 · 유저 삭제 뒤 접근 맵 재적재(D-04)
 *
 * 잠그는 것 (29-37 G-1 ⑥ — 계좌 주문 서버 지정):
 *   O1  PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server { serverKey: "KB121" } → RPC 1회 → 지정 재적재 1회 →
 *       200 { ok: true, orderServer: "KB121" } · 44 0건(지정은 gh-trade 와이어 무변경) · 감사 1줄(DMA id · 계좌 마스킹)
 *   O2  { serverKey: null } → 지정 해제 → 200 { ok: true, orderServer: null }
 *   O3  레지스트리에 없는 키 · 형식 밖 키 · serverKey 누락 → 400 VALIDATION_FAILED · RPC 0 · 재적재 0
 *   O4  다른 증권사 서버 → 409 ORDER_SERVER_NOT_REGISTERED · 없는 계좌 → 409 NO_SUCH_ACCOUNT · 없는 유저 → 409 NO_DMA_USER
 *   O5  재적재 실패(ok false · throw)는 응답을 바꾸지 않는다(200 · warn)
 *   R1  계좌 put 으로 지정 서버가 빠지면(대역 DB 가 지정 해제) 응답 전에 지정 재적재 1회 · 실패는 응답 무변경(warn)
 *   R2  계좌 제거 뒤 재적재 1회 · 409 거부(LAST_ACCOUNT)는 0회
 *   R3  유저 삭제 뒤 재적재 1회(서버 settle 이 지정 행을 지운다)
 *   R4  생성 · 비밀번호 · reconcile 은 재적재하지 않는다(지정이 바뀌지 않는다)
 *
 * 잠그는 것 (Phase 36 — 계좌 예수금 · 비용률):
 *   B1  PUT …/budget → 등록 서버마다 44 op 6(account_no · budget_krw · userId 빈 값) → 200 { results } · 기록 0 · 감사 1줄(마스킹)
 *   B2  바디 음수 · 소수 · 문자열 · 누락 · 추가 키 · 안전 정수 초과 → 400 · 44 0건
 *   B3  의도에 없는 계좌 → 409 NO_SUCH_ACCOUNT · B4 구 서버 code 1 → 그 서버만 failed(원문)
 *   F1  PUT …/fee → 서버마다 44 op 7(feePpm · sellTaxPpm) · F2 20000ppm 은 400 아님(서버 code 1) · F3 구조 위반 400
 *
 * 잠그는 것 (Phase 30 30-03 — GET /order-endpoints · D-09):
 *   E1  켜진 서버마다 87 캐시의 모든 계좌 { dmaUserId, accountNo, orderIp, orderMac } — 87 정규화값 그대로 · 미설정 ""
 *   E2  꺼진 서버 · 파이프라인 없는 서버 · 87 미수신(재접속 중) 서버 · 교보 서버(30 IN-04)는 키 없음(= 「확인 전」)
 *   E3  X-Relay-Secret 없음 → 401(관문)
 *   E4  44 0건(op 5 포함 — 메모리 읽기만) · 로그 인자에 IP/MAC 원문 없음
 *
 * 잠그는 것 (quick-261107-moq — 「서버에만 있음」 계좌 · POST …/accounts/:broker/:accountNo/server-only):
 *   M1  { action: "link" } → RPC 1회(p_remove false · 정규화 계좌번호) · 44 0건 · 200 { results: [] } · 의도에 그 계좌@원천 서버
 *       active · 지정 재적재 0회 · 감사 1줄(route 패턴 · dma · 계좌 마스킹 · action — 원문 없음)
 *   M2  같은 호출 다시 → 409 NOT_SERVER_ONLY · 없는 유저 → 409 NO_DMA_USER
 *   M3  action 밖 값 · 바디 없음 · 추가 키 → 400 VALIDATION_FAILED · RPC 0회
 *   M4  { action: "remove" } · KB121 87 에 tr01 의 그 계좌만 → RPC(p_remove true) 1회 → KB121 op 2 1건 → 87 에서 tr01 사라짐 →
 *       KB121 ok · settle 이 등록 행 · 계좌를 지움 · 지정 재적재 1회 · 감사 action remove
 *   M5  KB121 87 에 tr01 계좌 X · Y(둘 다 의도 없음) → X 만 remove → op 4 X 1건만 · op 2 없음 · Y 는 87 에 남는다(D-23 ⑤)
 *   M6  KB121 BUSY(X) → KB121 failed + 서버 문구 · X@KB121 removing 행이 남는다 · 그래도 200
 *   M7  remove 원천 0건 → 409 NOT_SERVER_ONLY · 44 0건 · 재적재 0회
 *
 * 잠그는 것 (Phase 45 45-17 — 계좌 단위 예수금 · 기준점 · 멈춤 경로 · 게이트 거절 두 code · account-costs 동기화 상태):
 *   Y1  PUT /accounts/:broker/:accountNo/budget → 게이트 1회 → 대상 서버마다 op 6 → 200 { results } · 감사 1줄(dma 없음 · 마스킹)
 *   Y2  게이트 거절 사유 → 409 code(`budgetSyncGateCodeOf` — recent_fill · lagging · basis_changed = BUDGET_SYNC_BUSY /
 *       booting · journal = BUDGET_SYNC_NOT_READY) · 44 0건 · 감사 rejected 1줄(사유 포함)
 *   Y3  바디 위반 → 400 · 게이트 0회 · 44 0건 / only · basis 는 dispatcher 로 그대로
 *   Y4  POST …/budget-gate → 통과 200 { ok: true } · 거절 409 두 code · 44 0건
 *   Y5  POST …/budget-sync/baseline → 200 { ok: true, results } · 빈 배열 그대로 · 0 은 400 · 거절 409 · 표 쓰기 실패 503
 *   Y6  POST …/budget-sync/pause → 200 { ok: true } · NOT_ON 409 · STORE_FAILED 503 · booting NOT_READY 409
 *   Y7  budgetSync 결선 없음 → 새 경로 넷 503 BUDGET_SYNC_UNAVAILABLE
 *   Y8  옛 사용자 단위 예수금 경로의 게이트 거절도 409 두 code(감사 rejected)
 *   Y9  GET /account-costs — budgetSync(states · null 이면 키 없음) · offline(켜진 서버 중 87 모름 · 늘 실림) ·
 *       liveBudget 원천 = hub 67 과 86 중 더 최근(`newerLiveBudget`) → 87 보다 늦을 때만
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { maskDmaUserId } from "@gh-radar/shared";

import { AppAccess } from "../src/access/app-access.js";
import { AdminConn } from "../src/admin/admin-conn.js";
import { createAdminRouter, newerLiveBudget, type AdminApiDeps } from "../src/admin/admin-api.js";
import {
  BudgetSyncBaselineStoreError,
  BudgetSyncBusyError,
  BudgetSyncNoMasterError,
  BudgetSyncNotOnError,
  BudgetSyncStoreError,
  type BudgetSync,
  type BudgetSyncBusyReason,
} from "../src/admin/budget-sync.js";
import { AdminDispatcher } from "../src/admin/dispatcher.js";
import { AdminIntentStore } from "../src/admin/intent-store.js";
import { LAUNCH_PLAN_READ_DEADLINE_MS, LaunchPlanService } from "../src/admin/launch-plan.js";
import type { LiveBudget } from "../src/admin/types.js";
import { createOrderApi } from "../src/order/order-api.js";
import type { QuoteSwitchResult } from "../src/quote/quote-switch.js";
import type { DmaServerRow } from "../src/registry/registry.js";
import { decryptDmaPassword } from "../src/store/credentials.js";
import { AdminDbFake } from "./helpers/admin-db-fake.js";
import { buildLaunchPlanSnapshotFrame } from "./helpers/frames.js";
import {
  defaultAdminHandler,
  startFakeGateway,
  type AdminCommandRequest,
  type FakeAdminState,
  type FakeGateway,
} from "./helpers/fake-gateway.js";

const SECRET = "test-relay-order-secret-0123456789";
const OBSERVER_SECRET = "test-admin-observer-secret";
const ADMIN = "boss@gmail.com";
const PASSWORD = "dma-p@ss-절대노출금지";

type LogCall = { level: string; args: unknown[] };

async function spyLogs(): Promise<LogCall[]> {
  const { logger } = await import("../src/logger.js");
  const calls: LogCall[] = [];
  for (const level of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      calls.push({ level, args });
    }) as never);
  }
  return calls;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`조건이 서지 않았습니다: ${label}`);
}

function serverRow(key: string, broker: "KB" | "KYOBO", sortOrder: number, enabled = true): DmaServerRow {
  return { key, broker, host: "127.0.0.1", port: 1, enabled, isOrderServer: false, isQuotePrimary: false, sortOrder };
}

/** 서버마다 다른 유저 1명이 이미 있다 — op 2 의 「서버 마지막 사용자」(12)를 피한다. */
function stateWithOther(): FakeAdminState {
  return {
    usersRev: 1n,
    users: new Map([["other", [{ accountNo: "9999999901", name: "위탁", branchNo: "00009", traderId: "000009", priority: 1 }]]]),
    busyAccounts: new Set(),
  };
}

type Harness = {
  url: (path: string) => string;
  db: AdminDbFake;
  gateways: Record<string, FakeGateway>;
  states: Record<string, FakeAdminState>;
  conns: Record<string, AdminConn>;
  rows: DmaServerRow[];
  credKey: string;
  /** op 5(접속 · 보정) 를 뺀 44. */
  commands: (key: string) => AdminCommandRequest[];
  /** 계좌 주문 서버 지정 즉시 재적재 대역(29-37) — 호출 횟수 단언용. */
  orderServersReload: Mock<() => Promise<{ ok: boolean }>>;
  close: () => Promise<void>;
};

type HarnessOptions = {
  commandTimeoutMs?: number;
  /** 레지스트리 재적재 대역. 기본 { ok: true, changed: false }. */
  registryReload?: () => Promise<{ ok: boolean; changed: boolean }>;
  /** 접근 맵 대역. 기본 = 재적재 성공 · 회수 없음 · 아무도 없음. */
  access?: {
    reload(): Promise<{ ok: boolean; revoked: string[] }>;
    entryOf(userId: string): { dmaUserId: string | null } | undefined;
  };
  /** 서버별 저널 상태(기본 live). */
  journalStates?: Record<string, string>;
  /** 시세 주 서버 키 · 상태. */
  quote?: { serverKey: string | null; state: string };
  /**
   * 발사 계획 서비스(Phase 35 · 35-17). 기본 = 이 하네스의 registry · pipelines 위 실 `LaunchPlanService`. `null` = 주입 없음
   * (두 라우트 503) · 대역 객체 = 라우트 검증 · 감사만 볼 때.
   */
  launchPlan?: AdminApiDeps["launchPlan"] | null;
  /** 꺼진 서버 키(레지스트리 enabled false). */
  disabled?: string[];
  /** DB 시세 주 서버 키(레지스트리 isQuotePrimary). 기본 없음. */
  quotePrimary?: string;
  /** 시세 주 서버 전환 대역(29-23). 기본 = 무동작 성공. */
  quoteSwitch?: {
    switchTo(server: DmaServerRow): Promise<QuoteSwitchResult>;
    readonly currentServerKey: string | null;
  };
  /** 라우터 시각 주입구(29-32 — deadlineAt = 도착 시각 + 마감). 기본 Date.now. */
  now?: () => number;
  /** 요청 마감(ms) 주입(29-32 — 실 소켓 테스트를 10초 기다리지 않게). 기본 ADMIN_REQUEST_DEADLINE_MS. */
  adminDeadlineMs?: number;
  /** 끄지 못한 전략 서버별 계좌 수(29-43 G-1 (가)). 기본 주입 없음. */
  staleStrategies?: () => ReadonlyMap<string, number>;
  /** 계좌 주문 서버 지정 재적재 결과(29-37). 기본 = 성공 `{ ok: true }`. */
  orderServersReload?: () => Promise<{ ok: boolean }>;
  /** KYOBO119 에도 admin 연결(대역 87)을 세운다(30 IN-04). 기본 = KB120 · KB121 만. */
  kyoboAdmin?: boolean;
  /** hub 67 live 예수금 대역(Phase 36 D-05). 기본 주입 없음. */
  liveBudget?: (serverKey: string, accountNo: string) => LiveBudget | null;
  /** 예수금 동기화 대역(Phase 45 · 45-17) — dispatcher(게이트) · 라우터(기준점 · 멈춤 · 상태) 둘 다에 넣는다. 기본 주입 없음. */
  budgetSync?: SyncDouble;
};

/** 예수금 동기화 대역 — dispatcher 가 쓰는 넷 + 라우터가 쓰는 셋. */
type SyncDouble = Pick<BudgetSync, "gate" | "prepareWrite" | "copyOnAdd" | "modeOf" | "baseline" | "pause" | "states">;

async function startHarness(opts: HarnessOptions = {}): Promise<Harness> {
  const credKey = randomBytes(32).toString("base64");
  const rows = [serverRow("KB120", "KB", 1), serverRow("KB121", "KB", 2), serverRow("KYOBO119", "KYOBO", 3)]
    .map((r) => (opts.disabled?.includes(r.key) ? { ...r, enabled: false } : r))
    .map((r) => (r.key === opts.quotePrimary ? { ...r, isQuotePrimary: true } : r));
  const db = new AdminDbFake(rows.map((r) => ({ key: r.key, broker: r.broker })));
  db.appUsers.add("trader@gmail.com");

  const gateways: Record<string, FakeGateway> = {};
  const states: Record<string, FakeAdminState> = {};
  const conns: Record<string, AdminConn> = {};
  for (const key of ["KB120", "KB121", ...(opts.kyoboAdmin ? ["KYOBO119"] : [])]) {
    const gw = await startFakeGateway({ autoLogin: false, autoAccount: false });
    const state = stateWithOther();
    gw.respondAdminLogin(key.startsWith("KYOBO") ? { broker: "KYOBO" } : {});
    gw.onAdminCommand(defaultAdminHandler(state));
    const conn = new AdminConn({
      serverKey: key,
      broker: key.startsWith("KYOBO") ? "KYOBO" : "KB",
      secret: OBSERVER_SECRET,
      host: "127.0.0.1",
      port: gw.port,
      commandTimeoutMs: opts.commandTimeoutMs ?? 2000,
    });
    conn.start();
    gateways[key] = gw;
    states[key] = state;
    conns[key] = conn;
  }
  await waitFor(() => Object.values(conns).every((c) => c.currentSnapshot() !== null), "두 서버 87 수신");

  const store = new AdminIntentStore({ supabase: db.client });
  const registry = {
    all: () => rows.map((r) => ({ ...r })),
    get: (k: string) => rows.find((r) => r.key === k),
    reload: opts.registryReload ?? (() => Promise.resolve({ ok: true, changed: false })),
  };
  const pipelines = {
    get: (k: string) =>
      conns[k]
        ? { admin: conns[k]!, status: { health: () => ({ state: opts.journalStates?.[k] ?? "live" }) } }
        : undefined,
  };
  const access = opts.access ?? {
    reload: () => Promise.resolve({ ok: true, revoked: [] as string[] }),
    entryOf: () => undefined,
  };
  const dispatcher = new AdminDispatcher({
    store,
    pipelines,
    registry,
    credKey,
    access,
    ...(opts.budgetSync !== undefined ? { budgetSync: opts.budgetSync } : {}),
  });
  const orderServersReload = vi.fn<() => Promise<{ ok: boolean }>>(opts.orderServersReload ?? (() => Promise.resolve({ ok: true })));
  const router = createAdminRouter({
    store,
    dispatcher,
    registry,
    access,
    pipelines,
    credKey,
    quoteStatus: {
      serverKey: () => opts.quote?.serverKey ?? null,
      health: () => ({ state: opts.quote?.state ?? "ready" }),
    },
    // 시세 주 서버 전환(29-23) — 이 파일의 다른 경로는 부르지 않는다. 결과는 대역이 정한다.
    quoteSwitch: opts.quoteSwitch ?? { switchTo: () => Promise.resolve({ ok: true, changed: false }), currentServerKey: null },
    // Phase 35 범위 7(35-17) — 발사 계획 조회 · 저장. 서버 키 단위(dispatcher 밖).
    ...(opts.launchPlan === null ? {} : { launchPlan: opts.launchPlan ?? new LaunchPlanService({ registry, pipelines }) }),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
    ...(opts.adminDeadlineMs !== undefined ? { adminDeadlineMs: opts.adminDeadlineMs } : {}),
    ...(opts.staleStrategies !== undefined ? { staleStrategies: opts.staleStrategies } : {}),
    orderServers: { reload: orderServersReload },
    ...(opts.liveBudget !== undefined ? { liveBudget: opts.liveBudget } : {}),
    ...(opts.budgetSync !== undefined ? { budgetSync: opts.budgetSync } : {}),
  });

  const app = createOrderApi({
    relayOrderSecret: SECRET,
    dmaHost: () => "10.41.0.10",
    networkInterfaces: () => ({}),
    appVersion: "test-sha",
    nodeEnv: "test",
    sessions: { stats: () => ({ sessionCount: 0, readyCount: 0, everReadyCount: 0, stalledCount: 0 }) },
    admin: { router },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    db,
    gateways,
    states,
    conns,
    rows,
    credKey,
    commands: (key) => gateways[key]!.adminCommandRequests().filter((r) => r.op !== 5),
    orderServersReload,
    close: async () => {
      for (const c of Object.values(conns)) c.stop();
      for (const g of Object.values(gateways)) await g.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function call(
  h: Harness,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(h.url(path), {
    method,
    headers: { "content-type": "application/json", "x-relay-secret": SECRET, "x-admin-email": ADMIN, ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const KB_ACCOUNT = { broker: "KB", accountNo: "1234567801", name: "위탁종합", branchNo: "00123", traderId: "000456", priority: 1 };

function createBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    email: "trader@gmail.com",
    dmaUserId: "tr01",
    password: PASSWORD,
    account: KB_ACCOUNT,
    servers: ["KB120", "KB121"],
    ...over,
  };
}

const stringify = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

describe("relay Admin 내부 HTTP — 트레이서: 유저 생성 → 서버별 op 1 → 결과 배열 (29-11 Task 1)", () => {
  let h: Harness;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
    // 평문 비밀번호 · 관찰자 비밀은 어떤 로그 인자에도 없다.
    const dumped = stringify(logs.map((c) => c.args));
    expect(dumped).not.toContain(PASSWORD);
    expect(dumped).not.toContain(OBSERVER_SECRET);
  });

  it("T1 관문 — X-Relay-Secret 없음 401 · x-admin-email 없음 400", async () => {
    const noSecret = await fetch(h.url("/internal/admin/dma-users"), {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-email": ADMIN },
      body: JSON.stringify(createBody()),
    });
    expect(noSecret.status).toBe(401);
    expect(await noSecret.json()).toEqual({ error: { code: "UNAUTHORIZED_RELAY", message: "Unauthorized" } });

    const noEmail = await call(h, "POST", "/internal/admin/dma-users", createBody(), { "x-admin-email": "" });
    expect(noEmail.status).toBe(400);
    expect(((await noEmail.json()) as { error: { code: string } }).error.code).toBe("ADMIN_EMAIL_REQUIRED");
    expect(h.db.calls).toEqual([]);
  });

  it("T2 바디 검증 — 9바이트 id · KB branch 4자 · servers 빈 배열 → 400 · RPC 0", async () => {
    for (const body of [
      createBody({ dmaUserId: "abcdefghi" }),
      createBody({ dmaUserId: "가나다" }), // 9바이트(UTF-8 3 × 3)
      createBody({ account: { ...KB_ACCOUNT, branchNo: "0012" } }),
      createBody({ servers: [] }),
      createBody({ servers: ["KB999"] }), // 레지스트리에 없는 서버
      createBody({ account: { ...KB_ACCOUNT, accountNo: "1234567890123" } }), // 13자 — 자르지 않고 거부
    ]) {
      const res = await call(h, "POST", "/internal/admin/dma-users", body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect(h.db.calls).toEqual([]);
    expect(h.commands("KB120")).toEqual([]);
  });

  it("T2 정규화 — 계좌번호 \" 00123\" → \"123\" · 교보 branch/trader 값 → 빈 값으로 RPC", async () => {
    const kb = await call(h, "POST", "/internal/admin/dma-users", createBody({ account: { ...KB_ACCOUNT, accountNo: " 00123" } }));
    expect(kb.status).toBe(200);
    expect((h.db.callsTo("dma_admin_create_dma_user")[0]!.args.p_account as { accountNo: string }).accountNo).toBe("123");
    // 서버에도 정규화 번호로 간다.
    expect(h.commands("KB120")[0]!.account?.accountNo).toBe("123");

    h.db.appUsers.add("kyobo@gmail.com");
    const ky = await call(
      h,
      "POST",
      "/internal/admin/dma-users",
      createBody({
        email: "kyobo@gmail.com",
        dmaUserId: "ky01",
        account: { broker: "KYOBO", accountNo: "777", name: "교보", branchNo: "00001", traderId: "000001", priority: 1 },
        servers: ["KYOBO119"],
      }),
    );
    expect(ky.status).toBe(200);
    const acc = h.db.callsTo("dma_admin_create_dma_user")[1]!.args.p_account as { branchNo: string; traderId: string };
    expect(acc.branchNo).toBe("");
    expect(acc.traderId).toBe("");
    // 교보 서버는 admin 연결이 없다 → offline(그 서버만).
    expect(await ky.json()).toEqual({ results: [{ server: "KYOBO119", outcome: "offline" }] });
  });

  it("T3 정상 — 스텁 2대에 op 1 각 1건 → 서버별 결과 배열 · record 1회 · 암호문 AAD = dmaUserId", async () => {
    const res = await call(h, "POST", "/internal/admin/dma-users", createBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "2" },
        { server: "KB121", outcome: "ok", usersRev: "2" },
      ],
    });

    for (const key of ["KB120", "KB121"]) {
      const cmds = h.commands(key);
      expect(cmds).toHaveLength(1);
      expect(cmds[0]).toMatchObject({
        op: 1,
        userId: "tr01",
        password: PASSWORD,
        account: { accountNo: "1234567801", name: "위탁종합", branchNo: "00123", traderId: "000456", priority: 1 },
      });
      expect(h.states[key]!.users.get("tr01")).toHaveLength(1);
    }

    expect(h.db.callsTo("dma_admin_record_results")).toHaveLength(1);
    expect(h.db.callsTo("dma_admin_record_results")[0]!.args).toEqual({
      p_dma_user_id: "tr01",
      p_results: [
        { server: "KB120", outcome: "ok" },
        { server: "KB121", outcome: "ok" },
      ],
    });

    const enc = h.db.callsTo("dma_admin_create_dma_user")[0]!.args.p_password_enc as string;
    expect(enc).not.toContain(PASSWORD);
    expect(stringify(h.db.calls)).not.toContain(PASSWORD);
    expect(decryptDmaPassword(enc, "tr01", h.credKey)).toBe(PASSWORD);
    expect(() => decryptDmaPassword(enc, "other-aad", h.credKey)).toThrow();
  });

  it("T4 DMA_USER_EXISTS → 409 { error: { code } } · 44 0건", async () => {
    h.db.dmaUsers.set("tr01", "x");
    const res = await call(h, "POST", "/internal/admin/dma-users", createBody());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("DMA_USER_EXISTS");
    expect(h.commands("KB120")).toEqual([]);
    expect(h.commands("KB121")).toEqual([]);
  });

  it("T5 (29-27 CR-01) 이미 DMA 가 연결된 이메일 → 409 DMA_LINKED 그대로 · 44 0건 · 의도 표 불변 · 감사 rejected", async () => {
    h.db.seedUser({
      email: "trader@gmail.com",
      dmaUserId: "old01",
      passwordEnc: "enc-old01",
      accounts: [{ accountNo: "1234567809", servers: ["KB120"] }],
    });
    const before = structuredClone({ users: [...h.db.dmaUsers], accounts: h.db.accounts, rows: h.db.serverRows });

    const res = await call(h, "POST", "/internal/admin/dma-users", createBody({ dmaUserId: "new02" }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("DMA_LINKED");

    expect(h.commands("KB120")).toEqual([]);
    expect(h.commands("KB121")).toEqual([]);
    expect(h.db.callsTo("dma_admin_record_results")).toEqual([]);
    expect({ users: [...h.db.dmaUsers], accounts: h.db.accounts, rows: h.db.serverRows }).toEqual(before);
    expect(h.db.appUserDma.get("trader@gmail.com")).toBe("old01");

    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.args[0]).toMatchObject({ route: "POST /dma-users", rejected: "DMA_LINKED" });
  });
});

describe("relay Admin 내부 HTTP — 변경 경로 (29-11 Task 2)", () => {
  let h: Harness;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    const created = await call(h, "POST", "/internal/admin/dma-users", createBody());
    expect(created.status).toBe(200);
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
    const dumped = stringify(logs.map((c) => c.args));
    expect(dumped).not.toContain(PASSWORD);
    expect(dumped).not.toContain("new-p@ss");
  });

  it("P1 비밀번호 변경 → 서버마다 op 1(password 만) · 결과 배열", async () => {
    const res = await call(h, "POST", "/internal/admin/dma-users/tr01/password", { password: "new-p@ss" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "ok", usersRev: "3" },
      ],
    });
    for (const key of ["KB120", "KB121"]) {
      const last = h.commands(key).at(-1)!;
      expect(last).toMatchObject({ op: 1, userId: "tr01", password: "new-p@ss", account: null });
    }
    const enc = h.db.callsTo("dma_admin_set_password")[0]!.args.p_password_enc as string;
    expect(decryptDmaPassword(enc, "tr01", h.credKey)).toBe("new-p@ss");
  });

  it("P2 계좌 put — 새 계좌 op 3 · 서버 교체로 빠진 서버의 마지막 계좌는 op 2 → settle", async () => {
    const B = { ...KB_ACCOUNT, accountNo: "1234567802", priority: 2 };
    const add = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: B, servers: ["KB121"] });
    expect(add.status).toBe(200);
    expect(((await add.json()) as { results: { outcome: string }[] }).results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
    expect(h.commands("KB121").at(-1)).toMatchObject({ op: 3, account: { accountNo: "1234567802" } });
    expect(h.commands("KB120")).toHaveLength(1); // 생성 op 1 뿐

    // 첫 계좌를 KB121 로만 — KB120 은 그 유저의 마지막 계좌라 op 2(유저 제거) 한 번.
    const swap = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: KB_ACCOUNT, servers: ["KB121"] });
    expect(swap.status).toBe(200);
    expect(((await swap.json()) as { results: { outcome: string }[] }).results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
    expect(h.commands("KB120").at(-1)).toMatchObject({ op: 2, userId: "tr01" });
    expect(h.states.KB120!.users.has("tr01")).toBe(false);
    expect(h.db.intentOf("tr01").map((r) => r.serverKey)).toEqual(["KB121", "KB121"]);
  });

  it("P3 계좌 제거 — 마지막 계좌 409 LAST_ACCOUNT(44 0건) · 아니면 op 4", async () => {
    const before = h.commands("KB120").length + h.commands("KB121").length;
    const last = await call(h, "DELETE", "/internal/admin/dma-users/tr01/accounts/KB/1234567801");
    expect(last.status).toBe(409);
    expect(((await last.json()) as { error: { code: string } }).error.code).toBe("LAST_ACCOUNT");
    expect(h.commands("KB120").length + h.commands("KB121").length).toBe(before);

    const B = { ...KB_ACCOUNT, accountNo: "1234567802", priority: 2 };
    await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: B, servers: ["KB120", "KB121"] });
    // 경로의 계좌번호도 정규화된다("001234567802" → "1234567802").
    const res = await call(h, "DELETE", "/internal/admin/dma-users/tr01/accounts/KB/001234567802");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { results: { outcome: string }[] }).results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
    for (const key of ["KB120", "KB121"]) {
      expect(h.commands(key).at(-1)).toMatchObject({ op: 4, account: { accountNo: "1234567802" } });
    }
    expect(h.db.intentOf("tr01").map((r) => r.accountNo)).toEqual(["1234567801", "1234567801"]);
  });

  it("P4 유저 삭제 → 서버마다 op 2 → { results, deleted: true }", async () => {
    const res = await call(h, "DELETE", "/internal/admin/dma-users/tr01");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "ok", usersRev: "3" },
      ],
      deleted: true,
    });
    for (const key of ["KB120", "KB121"]) expect(h.commands(key).at(-1)).toMatchObject({ op: 2, userId: "tr01" });
    expect(h.db.callsTo("dma_admin_delete_dma_user")).toHaveLength(1);
  });

  it("P5 다시 반영 — 의도 = 87 이면 44 0건 · 전 서버 ok", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    const res = await call(h, "POST", "/internal/admin/dma-users/tr01/reconcile");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "2" },
        { server: "KB121", outcome: "ok", usersRev: "2" },
      ],
    });
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
  });

  it("P6 경로 검증 — :dma 9바이트 · :broker 밖 값 → 400 VALIDATION_FAILED", async () => {
    for (const [method, path] of [
      ["POST", "/internal/admin/dma-users/abcdefghi/reconcile"],
      ["DELETE", "/internal/admin/dma-users/tr01/accounts/NH/123"],
      ["DELETE", "/internal/admin/dma-users/tr01/accounts/KB/1234567890123"],
    ] as const) {
      const res = await call(h, method, path);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
  });
});

describe("relay Admin 내부 HTTP — 계좌 주문 서버 지정 (29-37 G-1 ⑥)", () => {
  let h: Harness;
  let logs: LogCall[];
  const PATH = "/internal/admin/dma-users/tr01/accounts/KB/1234567801/order-server";

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    const created = await call(h, "POST", "/internal/admin/dma-users", createBody());
    expect(created.status).toBe(200);
    logs.length = 0;
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  const auditLines = () =>
    logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청").map((c) => c.args[0] as Record<string, unknown>);

  it("O1 지정 KB121 → RPC 1회 · 지정 재적재 1회 · 200 { ok, orderServer } · 44 0건 · 감사 1줄(마스킹)", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    // 경로의 계좌번호도 정규화된다("001234567801" → "1234567801").
    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts/KB/001234567801/order-server", { serverKey: "KB121" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, orderServer: "KB121" });
    expect(h.db.callsTo("dma_admin_set_account_order_server").map((c) => c.args)).toEqual([
      { p_dma_user_id: "tr01", p_broker: "KB", p_account_no: "1234567801", p_server_key: "KB121" },
    ]);
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBe("KB121");
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);

    const lines = auditLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      admin: ADMIN,
      route: "PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server",
      dma: "tr***(4)",
      broker: "KB",
      account: "123456****",
      orderServer: "KB121",
    });
    const dumped = stringify(logs.map((c) => c.args));
    expect(dumped).not.toContain("1234567801");
    expect(dumped).not.toContain('"tr01"');
  });

  it("O2 serverKey null → 지정 해제 · 200 { ok, orderServer: null } · 재적재 1회", async () => {
    expect((await call(h, "PUT", PATH, { serverKey: "KB121" })).status).toBe(200);
    const res = await call(h, "PUT", PATH, { serverKey: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, orderServer: null });
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBeNull();
    expect(h.db.callsTo("dma_admin_set_account_order_server").at(-1)!.args.p_server_key).toBeNull();
    expect(h.orderServersReload).toHaveBeenCalledTimes(2);
  });

  it("O3 레지스트리에 없는 키 · 형식 밖 키 · serverKey 누락 → 400 VALIDATION_FAILED · RPC 0 · 재적재 0", async () => {
    for (const body of [{ serverKey: "KB999" }, { serverKey: "kb121" }, { serverKey: "" }, {}, { serverKey: 121 }]) {
      const res = await call(h, "PUT", PATH, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect(h.db.callsTo("dma_admin_set_account_order_server")).toHaveLength(0);
    expect(h.orderServersReload).not.toHaveBeenCalled();
  });

  it("O4 다른 증권사 서버 409 ORDER_SERVER_NOT_REGISTERED · 없는 계좌 409 NO_SUCH_ACCOUNT · 없는 유저 409 NO_DMA_USER · 재적재 0 · 감사 rejected", async () => {
    const cases: Array<[string, unknown, string]> = [
      [PATH, { serverKey: "KYOBO119" }, "ORDER_SERVER_NOT_REGISTERED"],
      ["/internal/admin/dma-users/tr01/accounts/KB/999/order-server", { serverKey: "KB121" }, "NO_SUCH_ACCOUNT"],
      ["/internal/admin/dma-users/ghost/accounts/KB/1234567801/order-server", { serverKey: null }, "NO_DMA_USER"],
    ];
    for (const [path, body, code] of cases) {
      const res = await call(h, "PUT", path, body);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
    }
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBeNull();
    expect(h.orderServersReload).not.toHaveBeenCalled();
    expect(auditLines().map((l) => l.rejected)).toEqual(["ORDER_SERVER_NOT_REGISTERED", "NO_SUCH_ACCOUNT", "NO_DMA_USER"]);
  });

  it("O4 removing 등록 서버로의 지정도 409 ORDER_SERVER_NOT_REGISTERED", async () => {
    // KB120 을 빼서 removing — settle 전이라도 지정 대상이 아니다.
    h.db.serverRows.find((r) => r.dmaUserId === "tr01" && r.serverKey === "KB120")!.state = "removing";
    const res = await call(h, "PUT", PATH, { serverKey: "KB120" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("ORDER_SERVER_NOT_REGISTERED");
  });

  it("O5 지정 재적재 실패(ok false · throw)는 응답을 바꾸지 않는다 — 200 · warn 1줄씩", async () => {
    await h.close();
    vi.restoreAllMocks();
    logs = await spyLogs();
    let n = 0;
    h = await startHarness({
      orderServersReload: () => (n++ === 0 ? Promise.resolve({ ok: false }) : Promise.reject(new Error("boom"))),
    });
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    for (const serverKey of ["KB121", null]) {
      const res = await call(h, "PUT", PATH, { serverKey });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, orderServer: serverKey });
    }
    expect(h.orderServersReload).toHaveBeenCalledTimes(2);
    expect(logs.filter((c) => c.level === "warn" && String(c.args[1]).includes("지정 재적재"))).toHaveLength(2);
  });
});

describe("P36 계좌 예수금 · 비용률 (D-01 · D-02 · D-04 · D-06 · D-07)", () => {
  let h: Harness;
  let logs: LogCall[];
  const BUDGET = "/internal/admin/dma-users/tr01/accounts/KB/1234567801/budget";

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    const created = await call(h, "POST", "/internal/admin/dma-users", createBody());
    expect(created.status).toBe(200);
    logs.length = 0;
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  const auditLines = () =>
    logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청").map((c) => c.args[0] as Record<string, unknown>);

  it("B1 PUT …/budget → 등록 서버마다 44 op 6(account_no · budget_krw · userId 빈 값) → 200 { results } · 기록 0 · 감사 1줄(마스킹)", async () => {
    // 경로 계좌번호도 정규화("001234567801" → "1234567801").
    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts/KB/001234567801/budget", { budgetKrw: 10_000_000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "ok", usersRev: "3" },
      ],
    });
    for (const key of ["KB120", "KB121"]) {
      const last = h.commands(key).at(-1)!;
      expect(last).toMatchObject({ op: 6, userId: "", password: "", budgetKrw: 10_000_000n, account: { accountNo: "1234567801" } });
      expect(h.states[key]!.costs?.get("1234567801")?.budgetKrw).toBe(10_000_000n);
    }
    // 반영 칩 기록(create 의 1회)만 — op 6 은 기록하지 않는다(D-04).
    expect(h.db.callsTo("dma_admin_record_results")).toHaveLength(1);
    expect(h.orderServersReload).not.toHaveBeenCalled();

    const lines = auditLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      admin: ADMIN,
      route: "PUT /dma-users/:dma/accounts/:broker/:accountNo/budget",
      dma: "tr***(4)",
      broker: "KB",
      account: "123456****",
      budgetKrw: 10_000_000,
      servers: [
        { server: "KB120", outcome: "ok" },
        { server: "KB121", outcome: "ok" },
      ],
    });
    const dumped = stringify(logs.map((c) => c.args));
    expect(dumped).not.toContain("1234567801");
    expect(dumped).not.toContain('"tr01"');
  });

  it("B1 budgetKrw 0(해제) · Number.MAX_SAFE_INTEGER 는 통과", async () => {
    for (const budgetKrw of [0, Number.MAX_SAFE_INTEGER]) {
      const res = await call(h, "PUT", BUDGET, { budgetKrw });
      expect(res.status).toBe(200);
      expect(h.commands("KB120").at(-1)!.budgetKrw).toBe(BigInt(budgetKrw));
    }
  });

  it("B2 바디 — 음수 · 소수 · 문자열 · 누락 · 추가 키 · 안전 정수 초과 → 400 VALIDATION_FAILED · 44 0건 · 감사 없음", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    for (const body of [
      { budgetKrw: -1 },
      { budgetKrw: 1.5 },
      { budgetKrw: "1000" },
      {},
      { budgetKrw: 1000, extra: true },
      { budgetKrw: Number.MAX_SAFE_INTEGER + 2 },
    ]) {
      const res = await call(h, "PUT", BUDGET, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
    expect(auditLines()).toEqual([]);
  });

  it("B3 의도에 없는 계좌 → 409 NO_SUCH_ACCOUNT(계좌 라우트 공통 매핑) · 44 0건 · 감사 rejected", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts/KB/5555555555/budget", { budgetKrw: 1 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NO_SUCH_ACCOUNT");
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
    expect(auditLines().map((l) => l.rejected)).toEqual(["NO_SUCH_ACCOUNT"]);
  });

  const FEE = "/internal/admin/dma-users/tr01/accounts/KB/1234567801/fee";

  it("F1 PUT …/fee { feePpm 100, sellTaxPpm 2000 } → 서버마다 44 op 7(두 값) → 200 { results } · 기록 0 · 감사 1줄", async () => {
    const res = await call(h, "PUT", FEE, { feePpm: 100, sellTaxPpm: 2000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "ok", usersRev: "3" },
      ],
    });
    for (const key of ["KB120", "KB121"]) {
      expect(h.commands(key).at(-1)).toMatchObject({
        op: 7,
        userId: "",
        feePpm: 100,
        sellTaxPpm: 2000,
        budgetKrw: 0n,
        account: { accountNo: "1234567801" },
      });
    }
    expect(h.db.callsTo("dma_admin_record_results")).toHaveLength(1);
    expect(auditLines()[0]).toMatchObject({
      route: "PUT /dma-users/:dma/accounts/:broker/:accountNo/fee",
      broker: "KB",
      account: "123456****",
      feePpm: 100,
      sellTaxPpm: 2000,
    });
  });

  it("F2 0~10000 밖이어도 uint32 면 400 이 아니다 — 서버 code 1 「비용률 범위 밖」 이 failed 로 닿는다(D-02)", async () => {
    const res = await call(h, "PUT", FEE, { feePpm: 20_000, sellTaxPpm: 0 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { results: unknown[] }).results).toEqual([
      { server: "KB120", outcome: "failed", code: 1, message: "비용률 범위 밖", usersRev: "2" },
      { server: "KB121", outcome: "failed", code: 1, message: "비용률 범위 밖", usersRev: "2" },
    ]);
  });

  it("F3 바디 — 음수 · 소수 · 문자열 · 한쪽 누락 · 추가 키 · uint32 초과 → 400 · 44 0건", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    for (const body of [
      { feePpm: -1, sellTaxPpm: 0 },
      { feePpm: 1.5, sellTaxPpm: 0 },
      { feePpm: "100", sellTaxPpm: 0 },
      { feePpm: 100 },
      { sellTaxPpm: 100 },
      { feePpm: 100, sellTaxPpm: 0, extra: 1 },
      { feePpm: 2 ** 32, sellTaxPpm: 0 },
    ]) {
      const res = await call(h, "PUT", FEE, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
  });

  it("B4 구 서버(code 1 BAD_OP)는 그 서버만 failed · code · message 원문 — 200", async () => {
    h.states.KB121!.legacyCostOps = true;
    const res = await call(h, "PUT", BUDGET, { budgetKrw: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "failed", code: 1, message: "알 수 없는 명령입니다", usersRev: "2" },
      ],
    });
    expect(auditLines()[0]!.servers).toEqual([
      { server: "KB120", outcome: "ok" },
      { server: "KB121", outcome: "failed", code: 1 },
    ]);
  });
});

describe("relay Admin 내부 HTTP — 등록 해제 · 계좌 제거 · 유저 삭제 뒤 지정 재적재 (29-37 Task 3)", () => {
  let h: Harness;
  let logs: LogCall[];
  const ORDER_PATH = "/internal/admin/dma-users/tr01/accounts/KB/1234567801/order-server";
  const B = { ...KB_ACCOUNT, accountNo: "1234567802", priority: 2 };

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    expect((await call(h, "PUT", ORDER_PATH, { serverKey: "KB121" })).status).toBe(200);
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBe("KB121");
    h.orderServersReload.mockClear();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  it("R1 계좌 put 으로 지정 서버 KB121 이 빠지면 DB 가 지정을 지우고 → 응답 전에 지정 재적재 1회", async () => {
    let reloadedBeforeResponse = false;
    h.orderServersReload.mockImplementation(() => {
      reloadedBeforeResponse = h.db.orderServerOf("tr01", "KB", "1234567801") === null;
      return Promise.resolve({ ok: true });
    });
    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: KB_ACCOUNT, servers: ["KB120"] });
    expect(res.status).toBe(200);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
    expect(reloadedBeforeResponse).toBe(true);
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBeNull();
  });

  it("R1 재적재 실패(ok false · throw)는 계좌 put 응답을 바꾸지 않는다 — 200 · warn", async () => {
    h.orderServersReload.mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(new Error("boom"));
    for (const servers of [["KB120"], ["KB120", "KB121"]]) {
      const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: KB_ACCOUNT, servers });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { results: unknown[] }).results).toHaveLength(2);
    }
    expect(h.orderServersReload).toHaveBeenCalledTimes(2);
    expect(logs.filter((c) => c.level === "warn" && String(c.args[1]).includes("지정 재적재"))).toHaveLength(2);
  });

  it("R2 계좌 제거 뒤 재적재 1회 · 마지막 계좌 409 LAST_ACCOUNT 는 0회", async () => {
    const last = await call(h, "DELETE", "/internal/admin/dma-users/tr01/accounts/KB/1234567801");
    expect(last.status).toBe(409);
    expect(h.orderServersReload).not.toHaveBeenCalled();

    expect((await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: B, servers: ["KB120", "KB121"] })).status).toBe(200);
    h.orderServersReload.mockClear();
    const res = await call(h, "DELETE", "/internal/admin/dma-users/tr01/accounts/KB/1234567801");
    expect(res.status).toBe(200);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBeNull();
  });

  it("R3 유저 삭제(deleted true) 뒤 재적재 1회", async () => {
    const res = await call(h, "DELETE", "/internal/admin/dma-users/tr01");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { deleted: boolean }).deleted).toBe(true);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
  });

  it("R4 생성 · 비밀번호 · reconcile 은 재적재 0회", async () => {
    h.db.appUsers.add("other@gmail.com");
    const created = await call(h, "POST", "/internal/admin/dma-users", createBody({ email: "other@gmail.com", dmaUserId: "tr02" }));
    expect(created.status).toBe(200);
    expect((await call(h, "POST", "/internal/admin/dma-users/tr01/password", { password: "new-p@ss" })).status).toBe(200);
    expect((await call(h, "POST", "/internal/admin/dma-users/tr01/reconcile")).status).toBe(200);
    expect(h.orderServersReload).not.toHaveBeenCalled();
  });
});

describe("relay Admin 내부 HTTP — 운영 보조 라우트 · 감사 로그 (29-11 Task 3)", () => {
  let h: Harness | null = null;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
  });

  afterEach(async () => {
    await h?.close();
    h = null;
    vi.restoreAllMocks();
  });

  it("S1 레지스트리 재적재 — reload 1회 → { ok, changed } · 실패 → 502 RELOAD_FAILED", async () => {
    let calls = 0;
    let next = { ok: true, changed: true };
    h = await startHarness({
      registryReload: () => {
        calls += 1;
        return Promise.resolve(next);
      },
    });
    const res = await call(h, "POST", "/internal/admin/registry/reload");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, changed: true });
    expect(calls).toBe(1);

    next = { ok: false, changed: false };
    const bad = await call(h, "POST", "/internal/admin/registry/reload");
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("RELOAD_FAILED");

    const noEmail = await call(h, "POST", "/internal/admin/registry/reload", undefined, { "x-admin-email": "" });
    expect(noEmail.status).toBe(400);
  });

  it("S2 접근 맵 재적재 — 실 AppAccess · 회수 사용자 → revoked 이벤트 · { ok, changed }", async () => {
    let rowsNow: unknown[] = [
      { user_id: "web-1", email: "a@gmail.com", role: "trader", dma_user_id: "tr01" },
      { user_id: "web-2", email: "b@gmail.com", role: "trader", dma_user_id: "tr02" },
    ];
    const supabase = { rpc: () => Promise.resolve({ data: rowsNow, error: null }) };
    const access = new AppAccess({ supabase: supabase as never });
    await access.reload();
    const revoked: string[][] = [];
    access.on("revoked", (ids) => revoked.push(ids));
    h = await startHarness({ access });

    const same = await call(h, "POST", "/internal/admin/access/reload");
    expect(await same.json()).toEqual({ ok: true, changed: false });

    rowsNow = [{ user_id: "web-1", email: "a@gmail.com", role: "viewer", dma_user_id: "tr01" }];
    const res = await call(h, "POST", "/internal/admin/access/reload");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, changed: true });
    expect(revoked).toEqual([["web-1", "web-2"]]);
    access.close();
  });

  it("S2 접근 맵 재적재 실패 → 502 RELOAD_FAILED", async () => {
    h = await startHarness({
      access: { reload: () => Promise.resolve({ ok: false, revoked: [] }), entryOf: () => undefined },
    });
    const res = await call(h, "POST", "/internal/admin/access/reload");
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("RELOAD_FAILED");
  });

  it("S3 서버 상태 — 전 서버 { conn, journal, admin, quote } · 꺼진 서버 off · 시세 주 서버만 quote", async () => {
    h = await startHarness({
      journalStates: { KB121: "connecting" },
      quote: { serverKey: "KB120", state: "ready" },
    });
    // KB121 admin 연결을 끊는다 → 재접속 중.
    h.gateways.KB121!.sockets.forEach((sock) => sock.destroy());
    await waitFor(() => h!.conns.KB121!.state !== "ready", "KB121 재접속 중");

    const res = await call(h, "GET", "/internal/admin/servers/status");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      servers: {
        KB120: { conn: "ok", journal: "ok", admin: "ok", quote: "live", staleAccounts: 0 },
        KB121: { conn: "down", journal: "down", admin: "connecting", quote: null, staleAccounts: 0 },
        // 레지스트리엔 켜져 있지만 파이프라인이 없다(교보 비밀 미배치 등).
        KYOBO119: { conn: "down", journal: "down", admin: "down", quote: null, staleAccounts: 0 },
      },
    });
  });

  it("S3 서버 상태 — 레지스트리에서 꺼진 서버는 전부 off", async () => {
    h = await startHarness({ disabled: ["KYOBO119"], quote: { serverKey: "KB121", state: "connecting" } });
    const body = (await (await call(h, "GET", "/internal/admin/servers/status")).json()) as {
      servers: Record<string, unknown>;
    };
    expect(body.servers.KYOBO119).toEqual({ conn: "off", journal: "off", admin: "off", quote: null, staleAccounts: 0 });
    expect(body.servers.KB121).toMatchObject({ quote: "connecting" });
    expect(body.servers.KB120).toMatchObject({ quote: null });
  });

  it("S3 서버 상태 — staleAccounts = 그 서버에 남아 끄지 못한 계좌 수(29-43) · 다른 서버 0 · 꺼진 서버도 싣는다", async () => {
    h = await startHarness({
      disabled: ["KYOBO119"],
      staleStrategies: () =>
        new Map([
          ["KB120", 2],
          ["KYOBO119", 1],
        ]),
    });
    const body = (await (await call(h, "GET", "/internal/admin/servers/status")).json()) as {
      servers: Record<string, { staleAccounts?: number }>;
    };
    expect(body.servers.KB120?.staleAccounts).toBe(2);
    expect(body.servers.KB121?.staleAccounts).toBe(0);
    expect(body.servers.KYOBO119).toEqual({ conn: "off", journal: "off", admin: "off", quote: null, staleAccounts: 1 });
  });

  it("S4 감사 로그 — 변경 라우트마다 info 1줄 · 비밀번호 · 계좌번호 · dmaUserId 원문 없음 · 삭제 뒤 접근 맵 재적재", async () => {
    let reloads = 0;
    h = await startHarness({
      access: {
        reload: () => {
          reloads += 1;
          return Promise.resolve({ ok: true, revoked: [] });
        },
        entryOf: () => undefined,
      },
    });
    const B = { ...KB_ACCOUNT, accountNo: "1234567802", priority: 2 };
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody({ dmaUserId: "trader07" }))).status).toBe(200);
    expect((await call(h, "POST", "/internal/admin/dma-users/trader07/password", { password: "new-p@ss" })).status).toBe(200);
    expect((await call(h, "PUT", "/internal/admin/dma-users/trader07/accounts", { account: B, servers: ["KB120"] })).status).toBe(200);
    expect((await call(h, "DELETE", "/internal/admin/dma-users/trader07/accounts/KB/1234567802")).status).toBe(200);
    expect((await call(h, "POST", "/internal/admin/dma-users/trader07/reconcile")).status).toBe(200);
    expect((await call(h, "DELETE", "/internal/admin/dma-users/trader07/accounts/KB/1234567801")).status).toBe(409);
    expect((await call(h, "DELETE", "/internal/admin/dma-users/trader07")).status).toBe(200);
    expect(reloads).toBe(1);

    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits.map((c) => (c.args[0] as { route: string }).route)).toEqual([
      "POST /dma-users",
      "POST /dma-users/:dma/password",
      "PUT /dma-users/:dma/accounts",
      "DELETE /dma-users/:dma/accounts/:broker/:accountNo",
      "POST /dma-users/:dma/reconcile",
      "DELETE /dma-users/:dma/accounts/:broker/:accountNo",
      "DELETE /dma-users/:dma",
    ]);
    expect(audits[0]!.args[0]).toEqual({
      admin: ADMIN,
      route: "POST /dma-users",
      dma: "tr***(8)",
      servers: [
        { server: "KB120", outcome: "ok" },
        { server: "KB121", outcome: "ok" },
      ],
    });
    expect(audits[5]!.args[0]).toMatchObject({ rejected: "LAST_ACCOUNT", dma: "tr***(8)" });

    const dumped = stringify(logs.map((c) => c.args));
    for (const secret of [PASSWORD, "new-p@ss", "trader07", "1234567801", "1234567802"]) {
      expect(dumped).not.toContain(secret);
    }
  });

  it("S5 감사 로그 DMA id 마스킹 = shared maskDmaUserId 한 벌(IN-01 · 29-40) — 3자 id 는 앞 1자만(abc → a***(3))", async () => {
    h = await startHarness();
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody({ dmaUserId: "abc" }))).status).toBe(200);
    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.args[0]).toMatchObject({ route: "POST /dma-users", dma: "a***(3)" });
    expect((audits[0]!.args[0] as { dma: string }).dma).toBe(maskDmaUserId("abc"));
  });
});

/**
 * 잠그는 것 (29-23 — 시세 주 서버 전환 경로 · 전환 자체는 tests/quote-switch.test.ts 가 실 스텁으로 잠근다):
 *   Q1  전환 실패 → 409 { error: { code: QUOTE_SWITCH_FAILED, message(화면 원문) } } · DB RPC 0 · 재적재 0 · 감사 rejected
 *   Q2  진행 중 → 409 QUOTE_SWITCH_BUSY · DB RPC 0
 *   Q3  없는 키 404 NO_SUCH_SERVER · 꺼진 서버 409 SERVER_DISABLED · 형식 밖 키 400 — 전환 시도 0
 *   Q4  같은 서버 · DB 도 그 서버 → 200 { ok: true } · RPC 0 · 재적재 0 / DB 가 다른 서버면 RPC 1(갈라짐 정리)
 *   Q5  전환 성공 뒤 DB 반영 실패 → 옛 서버로 되돌리는 switchTo 1회 · 500 QUOTE_PRIMARY_DB_FAILED(Express 는 502)
 *   Q6  (29-32 WR-07) 되돌리기는 응답 뒤 비동기 — 되돌리기 switchTo 가 끝나지 않아도 500 이 바로 온다 · 되돌리기 실패는 error 로그 1줄
 */
describe("relay Admin 내부 HTTP — 시세 주 서버 전환 (29-23)", () => {
  let h: Harness;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  /** 기록하는 전환 대역 — 결과는 순서대로 꺼낸다(모자라면 마지막 값). */
  function fakeSwitch(results: QuoteSwitchResult[], current = "KB120") {
    const calls: string[] = [];
    let currentServerKey: string | null = current;
    return {
      calls,
      sw: {
        get currentServerKey() {
          return currentServerKey;
        },
        switchTo(server: DmaServerRow): Promise<QuoteSwitchResult> {
          calls.push(server.key);
          const r = results[Math.min(calls.length - 1, results.length - 1)]!;
          if (r.ok && r.changed) currentServerKey = server.key;
          return Promise.resolve(r);
        },
      },
    };
  }

  const post = (key: string): Promise<Response> => call(h, "POST", `/internal/admin/servers/${key}/quote-primary`);

  it("Q1 전환 실패 → 409 QUOTE_SWITCH_FAILED(화면 원문) · DB RPC 0 · 재적재 0 · 감사 rejected", async () => {
    const message = "새 서버 로그인 실패 — KB120 으로 되돌림";
    const f = fakeSwitch([{ ok: false, code: "QUOTE_SWITCH_FAILED", message }]);
    let reloads = 0;
    h = await startHarness({
      quoteSwitch: f.sw,
      quotePrimary: "KB120",
      registryReload: () => {
        reloads += 1;
        return Promise.resolve({ ok: true, changed: false });
      },
    });
    const res = await post("KYOBO119");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "QUOTE_SWITCH_FAILED", message } });
    expect(f.calls).toEqual(["KYOBO119"]);
    expect(h.db.callsTo("dma_admin_set_quote_primary")).toEqual([]);
    expect(reloads).toBe(0);
    const audit = logs.find((c) => c.args.some((a) => typeof a === "string" && a.includes("[admin-audit]")));
    expect(audit?.args[0]).toMatchObject({ route: "POST /servers/:key/quote-primary", server: "KYOBO119", rejected: "QUOTE_SWITCH_FAILED" });
  });

  it("Q2 진행 중 → 409 QUOTE_SWITCH_BUSY · DB RPC 0", async () => {
    const f = fakeSwitch([{ ok: false, code: "QUOTE_SWITCH_BUSY", message: "시세 주 서버 전환이 진행 중입니다 — 잠시 뒤 다시 시도하세요" }]);
    h = await startHarness({ quoteSwitch: f.sw, quotePrimary: "KB120" });
    const res = await post("KYOBO119");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("QUOTE_SWITCH_BUSY");
    expect(h.db.callsTo("dma_admin_set_quote_primary")).toEqual([]);
  });

  it("Q3 없는 키 404 NO_SUCH_SERVER · 꺼진 서버 409 SERVER_DISABLED · 형식 밖 키 400 — 전환 시도 0", async () => {
    const f = fakeSwitch([{ ok: true, changed: true }]);
    h = await startHarness({ quoteSwitch: f.sw, quotePrimary: "KB120", disabled: ["KB121"] });
    const missing = await post("KB999");
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("NO_SUCH_SERVER");
    const off = await post("KB121");
    expect(off.status).toBe(409);
    expect(((await off.json()) as { error: { code: string } }).error.code).toBe("SERVER_DISABLED");
    const bad = await post("XX1");
    expect(bad.status).toBe(400);
    expect(f.calls).toEqual([]);
    expect(h.db.callsTo("dma_admin_set_quote_primary")).toEqual([]);
  });

  it("Q4 같은 서버 · DB 도 그 서버 → 200 · RPC 0 · 재적재 0 / DB 가 다른 서버면 RPC 1", async () => {
    const f = fakeSwitch([{ ok: true, changed: false }]);
    let reloads = 0;
    h = await startHarness({
      quoteSwitch: f.sw,
      quotePrimary: "KB120",
      registryReload: () => {
        reloads += 1;
        return Promise.resolve({ ok: true, changed: false });
      },
    });
    const same = await post("KB120");
    expect(same.status).toBe(200);
    expect(await same.json()).toEqual({ ok: true });
    expect(h.db.callsTo("dma_admin_set_quote_primary")).toEqual([]);
    expect(reloads).toBe(0);
    await h.close();

    // 연결은 KYOBO119 인데 DB 는 KB120 — 같은 서버 요청이 DB 를 연결에 맞춘다(무동작 연결 · RPC 1).
    const g = fakeSwitch([{ ok: true, changed: false }], "KYOBO119");
    h = await startHarness({ quoteSwitch: g.sw, quotePrimary: "KB120" });
    const fix = await post("KYOBO119");
    expect(fix.status).toBe(200);
    expect(h.db.callsTo("dma_admin_set_quote_primary")).toEqual([
      { name: "dma_admin_set_quote_primary", args: { p_key: "KYOBO119" } },
    ]);
  });

  it("Q5 전환 성공 뒤 DB 반영 실패 → 옛 서버로 되돌리는 switchTo 1회 · 500 QUOTE_PRIMARY_DB_FAILED", async () => {
    const f = fakeSwitch([{ ok: true, changed: true }]);
    h = await startHarness({ quoteSwitch: f.sw, quotePrimary: "KB120" });
    h.db.failNext.set("dma_admin_set_quote_primary", { code: "08006", message: "connection failure", details: null, hint: null });
    const res = await post("KYOBO119");
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("QUOTE_PRIMARY_DB_FAILED");
    expect(f.calls).toEqual(["KYOBO119", "KB120"]);
    expect(f.sw.currentServerKey).toBe("KB120");
  });

  it("Q6 (29-32) DB 반영 실패 — 되돌리기 switchTo 가 끝나지 않아도 500 이 바로 온다 · 되돌리기 1회 시작", async () => {
    const calls: string[] = [];
    const sw = {
      currentServerKey: "KB120" as string | null,
      switchTo(server: DmaServerRow): Promise<QuoteSwitchResult> {
        calls.push(server.key);
        // 새 서버 전환은 성공 · 옛 서버로의 되돌리기는 영원히 끝나지 않는다(전환 상한 10초 흉내).
        return calls.length === 1 ? Promise.resolve({ ok: true, changed: true }) : new Promise<QuoteSwitchResult>(() => {});
      },
    };
    h = await startHarness({ quoteSwitch: sw, quotePrimary: "KB120" });
    h.db.failNext.set("dma_admin_set_quote_primary", { code: "08006", message: "connection failure", details: null, hint: null });
    const res = await Promise.race([
      post("KYOBO119"),
      new Promise<"hang">((resolve) => setTimeout(() => resolve("hang"), 1_500)),
    ]);
    expect(res).not.toBe("hang");
    expect((res as Response).status).toBe(500);
    expect(((await (res as Response).json()) as { error: { code: string } }).error.code).toBe("QUOTE_PRIMARY_DB_FAILED");
    expect(calls).toEqual(["KYOBO119", "KB120"]);
  });

  it("Q6 (29-32) 되돌리기 실패 → error 로그 1줄(다음 재적재 보정이 맞춘다) · 응답은 500 그대로", async () => {
    const calls: string[] = [];
    const sw = {
      currentServerKey: "KB120" as string | null,
      switchTo(server: DmaServerRow): Promise<QuoteSwitchResult> {
        calls.push(server.key);
        return calls.length === 1 ? Promise.resolve({ ok: true, changed: true }) : Promise.reject(new Error("rollback boom"));
      },
    };
    h = await startHarness({ quoteSwitch: sw, quotePrimary: "KB120" });
    h.db.failNext.set("dma_admin_set_quote_primary", { code: "08006", message: "connection failure", details: null, hint: null });
    const res = await post("KYOBO119");
    expect(res.status).toBe(500);
    await waitFor(
      () => logs.some((c) => c.level === "error" && c.args.some((a) => typeof a === "string" && a.includes("되돌리기 실패"))),
      "되돌리기 실패 로그",
    );
    expect(logs.filter((c) => c.level === "error" && c.args.some((a) => typeof a === "string" && a.includes("되돌리기 실패")))).toHaveLength(1);
  });
});

/**
 * 잠그는 것 (29-32 WR-07 — 요청 마감):
 *   M1  변경 라우트 6개(생성 · 비밀번호 · 계좌 put · 계좌 delete · 유저 delete · reconcile)가 deadlineAt = 도착 시각 + 10_000 을 넘긴다
 *   M2  생성 경로 — 느린 서버(KB121 무응답)는 마감에 timeout(ADMIN_DEADLINE_MESSAGE)으로 접혀 200 + 결과 배열(502 아님) ·
 *       뒤 반영이 끝나면 실제 결과가 한 번 더 기록 · reconcile 도 마감에 200 + 접힌 결과
 */
describe("relay Admin 내부 HTTP — 요청 마감 (29-32 WR-07)", () => {
  const DEADLINE_MESSAGE = "10초 안에 끝나지 않아 먼저 응답했어요 — 서버 반영은 계속돼요";
  let h: Harness;

  beforeEach(async () => {
    await spyLogs();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  it("M1 변경 라우트 6개 — deadlineAt = 도착 시각 + 10_000 을 dispatcher 에 넘긴다", async () => {
    const NOW = 1_800_000_000_000;
    h = await startHarness({ now: () => NOW });
    const reconcile = vi.spyOn(AdminDispatcher.prototype, "reconcileUser").mockResolvedValue([]);
    const password = vi.spyOn(AdminDispatcher.prototype, "changePassword").mockResolvedValue([]);
    const remove = vi.spyOn(AdminDispatcher.prototype, "deleteUser").mockResolvedValue({ results: [], deleted: false });

    const B = { ...KB_ACCOUNT, accountNo: "1234567802", priority: 2 };
    for (const [method, path, body] of [
      ["POST", "/internal/admin/dma-users", createBody()],
      ["POST", "/internal/admin/dma-users/tr01/password", { password: "new-p@ss" }],
      ["PUT", "/internal/admin/dma-users/tr01/accounts", { account: B, servers: ["KB120"] }],
      ["DELETE", "/internal/admin/dma-users/tr01/accounts/KB/1234567802", undefined],
      ["DELETE", "/internal/admin/dma-users/tr01", undefined],
      ["POST", "/internal/admin/dma-users/tr01/reconcile", undefined],
    ] as const) {
      const res = await call(h, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(200);
    }

    const deadlineAt = NOW + 10_000;
    expect(reconcile.mock.calls.map((c) => c[1])).toEqual([
      { password: PASSWORD, adminEmail: ADMIN, deadlineAt },
      { adminEmail: ADMIN, deadlineAt },
      { adminEmail: ADMIN, deadlineAt },
      { adminEmail: ADMIN, deadlineAt },
    ]);
    expect(password.mock.calls.map((c) => c[3])).toEqual([{ deadlineAt }]);
    expect(remove.mock.calls.map((c) => c[2])).toEqual([{ deadlineAt }]);
  });

  it("M2 생성 — 무응답 서버는 마감에 timeout 으로 접혀 200(502 아님) · 뒤 반영이 끝나면 실제 결과 기록 · reconcile 도 200 + 접힌 결과", async () => {
    h = await startHarness({ commandTimeoutMs: 800, adminDeadlineMs: 300 });
    h.gateways.KB121!.onAdminCommand(null); // KB121 은 86 을 보내지 않는다(느린 · 멈춘 서버)

    const t0 = Date.now();
    const res = await call(h, "POST", "/internal/admin/dma-users", createBody());
    const elapsed = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "2" },
        { server: "KB121", outcome: "timeout", message: DEADLINE_MESSAGE },
      ],
    });
    // 86 대기 상한(800ms)보다 먼저 — 마감(300ms)에 응답했다.
    expect(elapsed).toBeLessThan(700);
    expect(h.db.callsTo("dma_admin_record_results")).toHaveLength(1);

    // 뒤 반영(KB121 86 타임아웃)이 끝나면 실제 결과로 한 번 더 기록한다.
    await waitFor(() => h.db.callsTo("dma_admin_record_results").length === 2, "뒤 반영 기록");
    expect(h.db.callsTo("dma_admin_record_results")[1]!.args.p_results).toEqual([
      { server: "KB120", outcome: "ok" },
      { server: "KB121", outcome: "timeout" },
    ]);

    // 「다시 반영」 — KB121 은 여전히 무응답 → 마감에 200 + 접힌 결과.
    const again = await call(h, "POST", "/internal/admin/dma-users/tr01/reconcile");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "2" },
        { server: "KB121", outcome: "timeout", message: DEADLINE_MESSAGE },
      ],
    });
  });
});

describe("relay Admin 내부 HTTP — DB 등록만 지우고 삭제 (29-34 WR-04)", () => {
  const SKIPPED_DELETE = "사용이 꺼진 서버 — 켜고 다시 삭제하거나, DB 등록만 지우고 삭제";
  const SKIPPED_SETTLED = "사용이 꺼진 서버 — DB 등록만 지웠어요(켜면 「서버에만 있음」)";
  let h: Harness;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  it("K1 꺼진 KB121 등록 사용자 — 쿼리 없으면 deleted false + 사유 · ?skipDisabled=1 이면 KB121 44 0건 · settle · deleted true · 감사 skipDisabled", async () => {
    h = await startHarness({ disabled: ["KB121"] });
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);

    const plain = await call(h, "DELETE", "/internal/admin/dma-users/tr01");
    expect(plain.status).toBe(200);
    const plainBody = (await plain.json()) as { results: Array<{ server: string; outcome: string; message?: string }>; deleted: boolean };
    expect(plainBody.deleted).toBe(false);
    expect(plainBody.results.find((r) => r.server === "KB121")).toEqual({ server: "KB121", outcome: "skipped", message: SKIPPED_DELETE });
    expect(h.db.callsTo("dma_admin_delete_dma_user")).toEqual([]);

    const res = await call(h, "DELETE", "/internal/admin/dma-users/tr01?skipDisabled=1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [{ server: "KB121", outcome: "skipped", message: SKIPPED_SETTLED }],
      deleted: true,
    });
    expect(h.commands("KB121")).toEqual([]);
    expect(h.db.callsTo("dma_admin_delete_dma_user")).toHaveLength(1);
    expect(h.db.dmaUsers.has("tr01")).toBe(false);

    const deletes = logs.filter(
      (c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]") && (c.args[0] as { route: string }).route === "DELETE /dma-users/:dma",
    );
    expect(deletes.map((c) => (c.args[0] as { skipDisabled?: boolean }).skipDisabled)).toEqual([undefined, true]);
  });

  it("K2 쿼리 해석 — skipDisabled=1 만 참 · true · 0 · 없음은 dispatcher 옵션에 skipDisabled 키가 없다", async () => {
    const NOW = 1_800_000_000_000;
    h = await startHarness({ now: () => NOW });
    const remove = vi.spyOn(AdminDispatcher.prototype, "deleteUser").mockResolvedValue({ results: [], deleted: false });
    for (const q of ["?skipDisabled=1", "?skipDisabled=true", "?skipDisabled=0", ""]) {
      expect((await call(h, "DELETE", `/internal/admin/dma-users/tr01${q}`)).status).toBe(200);
    }
    const deadlineAt = NOW + 10_000;
    expect(remove.mock.calls.map((c) => c[2])).toEqual([
      { deadlineAt, skipDisabled: true },
      { deadlineAt },
      { deadlineAt },
      { deadlineAt },
    ]);
  });
});

/**
 * 잠그는 것 (29-48 GC-10 — 재적재 대기 상한):
 *   G1  PUT accounts · 지정 재적재 무응답 → 마감(주입 300ms) 안에 200 + 서버별 결과 배열(Express 15초 502 없음) · 마감 warn 1줄
 *       (route · what · DMA id 없음) · 재적재는 취소되지 않고 뒤에서 끝까지 간다(늦은 결과 ok false → 종전 warn)
 *   G2  PUT accounts · 지정 재적재 50ms → 응답이 재적재 완료 **뒤**(종전 순서 — 29-37 「응답 뒤 첫 주문이 새 지정으로」) · 마감 warn 0
 *   G3  DELETE user · 접근 맵 재적재 + 지정 재적재 둘 다 무응답 → 200 { results, deleted: true } 가 마감 안에 — 두 대기가 같은
 *       남은 마감을 나눠 쓴다(합이 마감을 넘지 않는다) · 지정 재적재도 불렸다 · 마감 warn 2줄(access · order-servers)
 *   G4  PUT order-server · 지정 재적재 무응답 → 200 { ok, orderServer } 가 마감 안에(dispatcher 없음 — 핸들러 첫 줄 deadlineOf)
 *   G5  재적재 거부(throw) — 즉시든 마감 뒤든 응답은 200 · warn 1줄씩 · 미처리 거부 0
 */
describe("relay Admin 내부 HTTP — 재적재 대기 상한 (29-48 GC-10)", () => {
  const DEADLINE_MS = 300;
  /** 마감 + 여유 — 이 안에 응답이 와야 한다(무한 대기 · 마감 두 번 쓰기는 넘는다). */
  const WITHIN_MS = DEADLINE_MS + 200;
  const DEADLINE_WARN = "마감 — 응답 먼저, 재적재는 뒤에서 계속";
  let h: Harness;
  let logs: LogCall[];
  const releases: Array<() => void> = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };

  /** 밖에서 풀 수 있는 Promise — 무응답 재적재 대역. 테스트 끝에서 반드시 푼다(열린 핸들 0). */
  function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  /** 응답이 `ms` 안에 오지 않으면 null — 무한 대기 구현에서도 테스트가 단언으로 실패한다. */
  async function within(p: Promise<Response>, ms: number): Promise<{ res: Response | null; elapsed: number }> {
    const t0 = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    });
    const res = await Promise.race([p, late]);
    clearTimeout(timer);
    return { res, elapsed: Date.now() - t0 };
  }

  const deadlineWarns = () =>
    logs.filter((c) => c.level === "warn" && String(c.args[1] ?? "").includes(DEADLINE_WARN)).map((c) => c.args[0] as Record<string, unknown>);

  beforeEach(async () => {
    logs = await spyLogs();
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
  });

  afterEach(async () => {
    for (const release of releases.splice(0)) release();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    await h.close();
    vi.restoreAllMocks();
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
  });

  it("G1 GC-10 무응답 재적재 → 마감 안 200 + 결과 배열 · 마감 warn 1줄 · 재적재는 뒤에서 끝까지", async () => {
    h = await startHarness({ adminDeadlineMs: DEADLINE_MS });
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    const hang = deferred<{ ok: boolean }>();
    releases.push(() => hang.resolve({ ok: true }));
    h.orderServersReload.mockClear();
    h.orderServersReload.mockImplementation(() => hang.promise);
    logs.length = 0;

    const { res, elapsed } = await within(
      call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: KB_ACCOUNT, servers: ["KB120", "KB121"] }),
      WITHIN_MS,
    );
    expect(res, `마감(${DEADLINE_MS}ms) 안 응답 — ${elapsed}ms`).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(((await res!.json()) as { results: Array<{ server: string; outcome: string }> }).results.map((r) => [r.server, r.outcome])).toEqual([
      ["KB120", "ok"],
      ["KB121", "ok"],
    ]);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
    expect(deadlineWarns()).toEqual([{ route: "PUT /dma-users/:dma/accounts", what: "order-servers" }]);
    expect(stringify(deadlineWarns())).not.toContain("tr01");

    // 재적재는 취소되지 않았다 — 늦게 끝난 결과(ok false)도 종전 규율대로 처리된다(warn 1줄).
    hang.resolve({ ok: false });
    await waitFor(
      () => logs.some((c) => c.level === "warn" && String(c.args[1]).includes("지정 재적재 실패")),
      "늦은 재적재 결과 처리",
    );
  });

  it("G2 GC-10 빠른 재적재(50ms) → 응답 전 완료(종전 순서) · 마감 warn 0", async () => {
    h = await startHarness({ adminDeadlineMs: DEADLINE_MS });
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    let done = 0;
    h.orderServersReload.mockClear();
    h.orderServersReload.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            done += 1;
            resolve({ ok: true });
          }, 50),
        ),
    );
    logs.length = 0;

    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts", { account: KB_ACCOUNT, servers: ["KB120", "KB121"] });
    // 응답을 받은 시점에 재적재는 이미 끝나 있다 — 응답 뒤 첫 주문이 새 지정으로 간다(29-37).
    expect([h.orderServersReload.mock.calls.length, done]).toEqual([1, 1]);
    expect(res.status).toBe(200);
    expect(deadlineWarns()).toEqual([]);
  });

  it("G3 GC-10 DELETE user — access + 지정 재적재 둘 다 무응답 → 마감 안 200 { deleted: true } · 남은 마감 공유 · warn 2줄", async () => {
    const accessHang = deferred<{ ok: boolean; revoked: string[] }>();
    const accessReload = vi.fn(() => accessHang.promise);
    h = await startHarness({ adminDeadlineMs: DEADLINE_MS, access: { reload: accessReload, entryOf: () => undefined } });
    releases.push(() => accessHang.resolve({ ok: true, revoked: [] }));
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    const hang = deferred<{ ok: boolean }>();
    releases.push(() => hang.resolve({ ok: true }));
    h.orderServersReload.mockClear();
    h.orderServersReload.mockImplementation(() => hang.promise);
    logs.length = 0;

    const { res, elapsed } = await within(call(h, "DELETE", "/internal/admin/dma-users/tr01"), WITHIN_MS);
    expect(res, `마감(${DEADLINE_MS}ms) 안 응답 — 두 대기 합 ${elapsed}ms`).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(((await res!.json()) as { deleted: boolean }).deleted).toBe(true);
    expect(accessReload).toHaveBeenCalledTimes(1);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);
    expect(deadlineWarns()).toEqual([
      { route: "DELETE /dma-users/:dma", what: "access" },
      { route: "DELETE /dma-users/:dma", what: "order-servers" },
    ]);
  });

  it("G4 GC-10 PUT order-server — 지정 재적재 무응답 → 마감 안 200 { ok, orderServer }", async () => {
    h = await startHarness({ adminDeadlineMs: DEADLINE_MS });
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    const hang = deferred<{ ok: boolean }>();
    releases.push(() => hang.resolve({ ok: true }));
    h.orderServersReload.mockClear();
    h.orderServersReload.mockImplementation(() => hang.promise);
    logs.length = 0;

    const { res, elapsed } = await within(
      call(h, "PUT", "/internal/admin/dma-users/tr01/accounts/KB/1234567801/order-server", { serverKey: "KB121" }),
      WITHIN_MS,
    );
    expect(res, `마감(${DEADLINE_MS}ms) 안 응답 — ${elapsed}ms`).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(await res!.json()).toEqual({ ok: true, orderServer: "KB121" });
    expect(h.db.orderServerOf("tr01", "KB", "1234567801")).toBe("KB121");
    expect(deadlineWarns()).toEqual([
      { route: "PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server", what: "order-servers" },
    ]);
  });

  it("G5 GC-10 재적재 거부 — 즉시(지정) · 마감 뒤(접근 맵) 둘 다 응답 200 · warn · 미처리 거부 0", async () => {
    const accessLate = deferred<{ ok: boolean; revoked: string[] }>();
    h = await startHarness({
      adminDeadlineMs: DEADLINE_MS,
      access: { reload: () => accessLate.promise, entryOf: () => undefined },
    });
    releases.push(() => accessLate.resolve({ ok: true, revoked: [] }));
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    h.orderServersReload.mockClear();
    h.orderServersReload.mockRejectedValue(new Error("boom"));
    logs.length = 0;

    const { res } = await within(call(h, "DELETE", "/internal/admin/dma-users/tr01"), WITHIN_MS);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(((await res!.json()) as { deleted: boolean }).deleted).toBe(true);
    // 지정 재적재 즉시 거부 → 종전 warn 1줄. 접근 맵은 마감에 접힘 → 마감 warn 1줄.
    expect(logs.filter((c) => c.level === "warn" && String(c.args[1]).includes("지정 재적재 실패"))).toHaveLength(1);
    expect(deadlineWarns()).toEqual([{ route: "DELETE /dma-users/:dma", what: "access" }]);

    // 마감 뒤 접근 맵 재적재가 거부돼도 응답은 이미 나갔고, 거부는 잡혀 warn 1줄 — 미처리 거부 없음(afterEach 단언).
    accessLate.reject(new Error("late boom"));
    await waitFor(
      () => logs.some((c) => c.level === "warn" && String(c.args[1]).includes("재적재 실패") && (c.args[0] as { what?: string }).what === "access"),
      "늦은 접근 맵 거부 warn",
    );
  });
});

/**
 * 잠그는 것 (Phase 30 30-01 — 주문자 IP/MAC 쓰기 경로 · IPMAC-02 · D-07 · D-10):
 *   W1  계좌명 변경 + orderEndpoint(원문) → 200 · KB120 · KB121 마지막 op 3 에 원문 그대로 · RPC p_account 에 IP/MAC 키 없음
 *   W2  교보 계좌 + orderEndpoint → 400 VALIDATION_FAILED · RPC 0 · 44 0
 *   W3  orderEndpoint 에 orderIp 만 → 400
 *   W4  형식 오류 IP("10.41.1")도 relay 가 막지 않는다 — op 3 에 그대로(gh-trade code 13 이 정본 · IPMAC-03)
 *   W5  감사 줄 orderEndpoint "set" / 두 칸 빈 값 "clear" · 로그 인자 어디에도 IP/MAC 원문 없음
 */
describe("P30 주문자 IP/MAC 쓰기 경로 (IPMAC-02 · D-07 · D-10)", () => {
  const IP = "10.41.1.124";
  const MAC = "1c:fd:08:7d:97:8e";
  const PUT_PATH = "/internal/admin/dma-users/tr01/accounts";
  let h: Harness;
  let logs: LogCall[];

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
    // 사용자 PC 식별 정보 — 어떤 로그 인자에도 원문이 없다.
    const dumped = stringify(logs.map((c) => c.args));
    for (const v of [IP, MAC, "10.41.1\""]) expect(dumped).not.toContain(v);
  });

  const total44 = (): number => h.commands("KB120").length + h.commands("KB121").length;

  it("W1 계좌명 변경 + orderEndpoint → 등록 서버 전부 op 3 에 원문 그대로 · RPC p_account 에 IP/MAC 없음", async () => {
    const res = await call(h, "PUT", PUT_PATH, {
      account: { ...KB_ACCOUNT, name: "새 이름" },
      servers: ["KB120", "KB121"],
      orderEndpoint: { orderIp: IP, orderMac: MAC },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { results: { outcome: string }[] }).results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
    for (const key of ["KB120", "KB121"]) {
      expect(h.commands(key).at(-1)).toMatchObject({
        op: 3,
        userId: "tr01",
        account: { accountNo: "1234567801", name: "새 이름", orderIp: IP, orderMac: MAC },
      });
    }
    const put = h.db.callsTo("dma_admin_put_account").at(-1)!;
    const pAccount = put.args.p_account as Record<string, unknown>;
    expect(pAccount).toMatchObject({ name: "새 이름" });
    expect(Object.keys(pAccount)).not.toContain("orderIp");
    expect(Object.keys(pAccount)).not.toContain("orderMac");
    expect(Object.keys(pAccount)).not.toContain("orderEndpoint");
    expect(stringify(put.args)).not.toContain(IP);
  });

  it("W2 교보 계좌 + orderEndpoint → 400 VALIDATION_FAILED · RPC 0 · 44 0", async () => {
    const rpcBefore = h.db.calls.length;
    const before = total44();
    const res = await call(h, "PUT", PUT_PATH, {
      account: { broker: "KYOBO", accountNo: "777", name: "교", priority: 1 },
      servers: ["KYOBO119"],
      orderEndpoint: { orderIp: IP, orderMac: MAC },
    });
    expect(res.status).toBe(400);
    const err = ((await res.json()) as { error: { code: string; message: string } }).error;
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(err.message).not.toContain(IP);
    expect(h.db.calls.length).toBe(rpcBefore);
    expect(total44()).toBe(before);
  });

  it("W3 orderEndpoint 에 orderIp 만 · orderMac 만 → 400 · RPC 0", async () => {
    const rpcBefore = h.db.calls.length;
    for (const orderEndpoint of [{ orderIp: IP }, { orderMac: MAC }]) {
      const res = await call(h, "PUT", PUT_PATH, { account: KB_ACCOUNT, servers: ["KB120", "KB121"], orderEndpoint });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect(h.db.calls.length).toBe(rpcBefore);
  });

  it("W4 형식 오류 IP 도 relay 는 막지 않는다 — op 3 에 그대로(code 13 정본은 gh-trade)", async () => {
    const res = await call(h, "PUT", PUT_PATH, {
      account: KB_ACCOUNT,
      servers: ["KB120", "KB121"],
      orderEndpoint: { orderIp: "10.41.1", orderMac: MAC },
    });
    expect(res.status).toBe(200);
    for (const key of ["KB120", "KB121"]) {
      expect(h.commands(key).at(-1)).toMatchObject({ op: 3, account: { orderIp: "10.41.1", orderMac: MAC } });
    }
  });

  it("W5 감사 줄 — orderEndpoint set / clear 플래그만 · 값 없음", async () => {
    logs.length = 0;
    expect(
      (await call(h, "PUT", PUT_PATH, { account: KB_ACCOUNT, servers: ["KB120", "KB121"], orderEndpoint: { orderIp: IP, orderMac: MAC } }))
        .status,
    ).toBe(200);
    expect(
      (await call(h, "PUT", PUT_PATH, { account: KB_ACCOUNT, servers: ["KB120", "KB121"], orderEndpoint: { orderIp: "", orderMac: "" } }))
        .status,
    ).toBe(200);
    expect((await call(h, "PUT", PUT_PATH, { account: KB_ACCOUNT, servers: ["KB120", "KB121"] })).status).toBe(200);
    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits).toHaveLength(3);
    expect(audits.map((c) => (c.args[0] as { orderEndpoint?: string }).orderEndpoint)).toEqual(["set", "clear", undefined]);
    expect(audits[0]!.args[0]).toMatchObject({ route: "PUT /dma-users/:dma/accounts", orderEndpoint: "set" });
    // 「clear」 저장은 서버에 빈 문자열 쌍(미설정으로 되돌리기)으로 나간다.
    for (const key of ["KB120", "KB121"]) {
      const ops3 = h.commands(key).filter((c) => c.op === 3);
      expect(ops3.at(-1)!.account).not.toHaveProperty("orderIp");
      expect(ops3.at(-1)!.account).not.toHaveProperty("orderMac");
    }
  });
});

/**
 * 잠그는 것 (Phase 35 범위 7 · 35-17 — 발사 계획 조회 · D-25 · D-30):
 *   L1  GET /launch-plan?servers=KB120,KYOBO119 — 실 LaunchPlanService → 실 AdminConn → 가짜 게이트웨이. KB120 은 op 9 에 같은
 *       request_id 94 로 · KYOBO119 는 구 서버(기본 handler 의 op 9 = code 1 「알 수 없는 명령입니다」) → 200 { servers: { KB120: ok,
 *       KYOBO119: failed code 1 } } · 키 순서 = 요청 순서 · 감사 줄 없음(읽기)
 *   L2  servers 누락 · 빈 값 · 9개 · 「KB 120」 → 400 VALIDATION_FAILED · 44 0건 · x-admin-email 없음 → 400(기존 관문)
 *   L3  launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE
 *   L4  read 에 deadlineAt = 도착 + LAUNCH_PLAN_READ_DEADLINE_MS(R2-WR-02)
 */
describe("P35 발사 계획 조회 GET /launch-plan (35-17 Task 1)", () => {
  const PATH = "/internal/admin/launch-plan";
  let h: Harness | undefined;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  /** 그 서버 게이트웨이가 op 9 에 같은 request_id 의 94 로 답한다(그 밖 op 는 기본 handler). */
  async function servePlan(harness: Harness, key: string, planRev: bigint): Promise<void> {
    const gw = harness.gateways[key]!;
    const sock = await gw.waitForAdminConnection();
    const base = defaultAdminHandler(harness.states[key]!);
    gw.onAdminCommand((req) => {
      if (req.op !== 9) return base(req);
      gw.sendFrame(sock, buildLaunchPlanSnapshotFrame({ requestId: req.requestId, planRev, updatedAt: "2026-10-27T22:41:00" }));
      return null;
    });
  }

  it("L1 KB120 = 94 스냅샷 ok · KYOBO119 = 구 서버 code 1 failed → 200 { servers } · 요청 순서 키", async () => {
    const logs = await spyLogs();
    h = await startHarness({ kyoboAdmin: true });
    await servePlan(h, "KB120", 3n);

    const res = await call(h, "GET", `${PATH}?servers=KB120,KYOBO119`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120", "KYOBO119"]);
    expect(body).toEqual({
      servers: {
        KB120: {
          status: "ok",
          plan_rev: 3,
          updated_at: "2026-10-27T22:41:00",
          entries: [
            { profile: "Q16", market: "K", offsets_us: [-350, -345, -325] },
            { profile: "Q16", market: "Q", offsets_us: [-340, -335, -322] },
            { profile: "N", market: "K", offsets_us: [-200] },
            { profile: "N", market: "Q", offsets_us: [-245] },
          ],
        },
        KYOBO119: { status: "failed", code: 1, message: "알 수 없는 명령입니다" },
      },
    });
    expect(h.commands("KB120").map((r) => r.op)).toEqual([9]);
    expect(h.commands("KYOBO119").map((r) => r.op)).toEqual([9]);
    expect(h.commands("KB121")).toEqual([]);
    // 읽기 — 감사 줄 없음.
    expect(logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청")).toEqual([]);
  });

  it("L2 servers 누락 · 빈 값 · 9개 · 공백 키 → 400 · 44 0건 · x-admin-email 없음 → 400", async () => {
    h = await startHarness();
    const nine = Array.from({ length: 9 }, (_, i) => `KB${120 + i}`).join(",");
    for (const q of ["", "?servers=", `?servers=${nine}`, "?servers=KB%20120", "?servers=KB120,,KB121", "?servers=NH1"]) {
      const res = await call(h, "GET", `${PATH}${q}`);
      expect(res.status, q).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code, q).toBe("VALIDATION_FAILED");
    }
    const noEmail = await call(h, "GET", `${PATH}?servers=KB120`, undefined, { "x-admin-email": "" });
    expect(noEmail.status).toBe(400);
    expect(((await noEmail.json()) as { error: { code: string } }).error.code).toBe("ADMIN_EMAIL_REQUIRED");
    expect(h.commands("KB120")).toEqual([]);
    expect(h.commands("KB121")).toEqual([]);
  });

  it("L4 read 에 deadlineAt = 도착 + LAUNCH_PLAN_READ_DEADLINE_MS 를 넘긴다(R2-WR-02 · server 6초 상한 안)", async () => {
    const read = vi.fn<NonNullable<AdminApiDeps["launchPlan"]>["read"]>(async () => ({ KB120: { status: "timeout" } }));
    h = await startHarness({
      launchPlan: { read, set: vi.fn(), setTailProbe: vi.fn(), tailProbeSettable: false },
      now: () => 1_000_000,
    });
    const res = await call(h, "GET", `${PATH}?servers=KB120`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ servers: { KB120: { status: "timeout" } } });
    expect(read).toHaveBeenCalledWith(["KB120"], { deadlineAt: 1_000_000 + LAUNCH_PLAN_READ_DEADLINE_MS });
  });

  it("L3 launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE", async () => {
    h = await startHarness({ launchPlan: null });
    const res = await call(h, "GET", `${PATH}?servers=KB120`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("LAUNCH_PLAN_UNAVAILABLE");
  });
});

/**
 * 잠그는 것 (Phase 35 범위 7 · 35-17 Task 2 — 발사 계획 저장 · D-27 · D-29 · D-30):
 *   W1  PUT /launch-plan/KB120 — 실 LaunchPlanService ↔ 가짜 게이트웨이: op 9(전) → op 8 → op 9(후) · op 8 뒤 서버가 보낸 94(op 8 의
 *       request_id)는 짝 없음으로 버려지고 후 조회는 자기 94 로 → 200 { result ok, before_us, plan(새 값) }
 *   W2  body 400 — profile 'A' · market 'X' · offsets [] · 65칸 · [1.5] · [2**31] · 추가 키 · offsets 누락 · 경로 키 형식 밖 →
 *       400 VALIDATION_FAILED · set 0회 / 순서 위반 [-340,-350] · 범위 밖 [-9000] 은 400 아님(서버 code 1 이 말한다)
 *   W3  감사 줄 1 — route 「PUT /launch-plan/:server」 · server · profile · market · n · servers[{ server, outcome, code }] ·
 *       deadlineAt = 도착 시각 + 마감
 *   W4  launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE
 */
describe("P35 발사 계획 저장 PUT /launch-plan/:server (35-17 Task 2)", () => {
  const PATH = "/internal/admin/launch-plan";
  const BODY = { profile: "Q16", market: "Q", offsets_us: [-340, -335, -322] };
  let h: Harness | undefined;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  type SetFn = NonNullable<AdminApiDeps["launchPlan"]>["set"];

  /** 라우트 검증 · 감사만 볼 때의 서비스 대역 — set 인자를 기록하고 정해 둔 응답을 돌려준다. */
  function fakeLaunchPlan(out?: Awaited<ReturnType<SetFn>>) {
    const set = vi.fn<SetFn>(async (server) => out ?? { result: { server, outcome: "ok", usersRev: "12" }, before_us: [-350], plan: null });
    // setTailProbe · tailProbeSettable — 주입 타입(Pick) 을 채운다(quick-261107-l7w 뒤 typecheck:tests 오류 · 이 경로는 부르지 않는다).
    return { read: vi.fn(async () => ({})), set, setTailProbe: vi.fn(), tailProbeSettable: false };
  }

  it("W1 실 서비스 — op 9 → op 8 → op 9 · op 8 의 94 는 버림 · 200 { result ok, before_us, plan 새 값 }", async () => {
    h = await startHarness();
    const gw = h.gateways.KB120!;
    const sock = await gw.waitForAdminConnection();
    const base = defaultAdminHandler(h.states.KB120!);
    const OLD = [
      { profile: "Q16", market: "K", offsetsUs: [-350, -345, -325] },
      { profile: "Q16", market: "Q", offsetsUs: [-350, -345, -325] },
      { profile: "N", market: "K", offsetsUs: [-200] },
      { profile: "N", market: "Q", offsetsUs: [-245] },
    ];
    let plan = { rev: 3n, entries: OLD };
    gw.onAdminCommand((req) => {
      if (req.op === 9) {
        gw.sendFrame(sock, buildLaunchPlanSnapshotFrame({ requestId: req.requestId, planRev: plan.rev, entries: plan.entries }));
        return null;
      }
      if (req.op === 8) {
        plan = { rev: 4n, entries: OLD.map((e) => (e.profile === "Q16" && e.market === "Q" ? { ...e, offsetsUs: [-340, -335, -322] } : e)) };
        // 실서버처럼 86 뒤 같은 request_id 의 94 — relay 는 짝 없음으로 버리고 후 조회(op 9)가 자기 94 로 풀린다.
        setImmediate(() =>
          gw.sendFrame(sock, buildLaunchPlanSnapshotFrame({ requestId: req.requestId, planRev: plan.rev, entries: plan.entries })),
        );
        return { resp: { requestId: req.requestId, ok: true, code: 0, message: "", usersRev: h!.states.KB120!.usersRev } };
      }
      return base(req);
    });

    const res = await call(h, "PUT", `${PATH}/KB120`, BODY);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      result: { server: "KB120", outcome: "ok", usersRev: "1" },
      before_us: [-350, -345, -325],
      plan: {
        status: "ok",
        plan_rev: 4,
        updated_at: "2026-10-27T22:41:00",
        entries: [
          { profile: "Q16", market: "K", offsets_us: [-350, -345, -325] },
          { profile: "Q16", market: "Q", offsets_us: [-340, -335, -322] },
          { profile: "N", market: "K", offsets_us: [-200] },
          { profile: "N", market: "Q", offsets_us: [-245] },
        ],
      },
    });
    expect(h.commands("KB120").map((r) => r.op)).toEqual([9, 8, 9]);
    expect(h.commands("KB121")).toEqual([]);
  });

  it("W2 body · 경로 구조 위반 → 400 · set 0회 / 순서 위반 · 범위 밖은 통과", async () => {
    const lp = fakeLaunchPlan();
    h = await startHarness({ launchPlan: lp });
    const bad: unknown[] = [
      { ...BODY, profile: "A" },
      { ...BODY, market: "X" },
      { ...BODY, offsets_us: [] },
      { ...BODY, offsets_us: Array.from({ length: 65 }, (_, i) => i) },
      { ...BODY, offsets_us: [1.5] },
      { ...BODY, offsets_us: [2 ** 31] },
      { ...BODY, offsets_us: [-(2 ** 31) - 1] },
      { ...BODY, offsets_us: ["-340"] },
      { ...BODY, extra: 1 },
      { profile: "Q16", market: "Q" },
    ];
    for (const b of bad) {
      const res = await call(h, "PUT", `${PATH}/KB120`, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    for (const key of ["KB%20120", "NH1"]) {
      const res = await call(h, "PUT", `${PATH}/${key}`, BODY);
      expect(res.status, key).toBe(400);
    }
    expect(lp.set).not.toHaveBeenCalled();

    for (const offsets of [[-340, -350], [-9000], [-(2 ** 31), 2 ** 31 - 1], Array.from({ length: 64 }, () => 0)]) {
      const res = await call(h, "PUT", `${PATH}/KB120`, { ...BODY, offsets_us: offsets });
      expect(res.status, JSON.stringify(offsets)).toBe(200);
    }
    expect(lp.set).toHaveBeenCalledTimes(4);
  });

  it("W3 감사 줄 1 · deadlineAt = 도착 + 마감 · 응답은 서비스 결과 그대로", async () => {
    const logs = await spyLogs();
    const failed = {
      result: { server: "KYOBO119", outcome: "failed" as const, code: 1, message: "같거나 커지는 순서" },
      before_us: [-350, -345, -325],
      plan: null,
    };
    const lp = fakeLaunchPlan(failed);
    h = await startHarness({ launchPlan: lp, now: () => 1_000_000 });

    const res = await call(h, "PUT", `${PATH}/KYOBO119`, { profile: "N", market: "K", offsets_us: [-200] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(failed);
    expect(lp.set).toHaveBeenCalledWith("KYOBO119", { profile: "N", market: "K", offsets_us: [-200] }, { deadlineAt: 1_010_000 });

    const audits = logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청");
    expect(audits).toHaveLength(1);
    expect(audits[0]!.args[0]).toEqual({
      admin: ADMIN,
      route: "PUT /launch-plan/:server",
      server: "KYOBO119",
      profile: "N",
      market: "K",
      n: 1,
      servers: [{ server: "KYOBO119", outcome: "failed", code: 1 }],
    });
  });

  it("W4 launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE", async () => {
    h = await startHarness({ launchPlan: null });
    const res = await call(h, "PUT", `${PATH}/KB120`, BODY);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("LAUNCH_PLAN_UNAVAILABLE");
  });

  it("W5 quick-261125-c2i — profile G2(08:30) 바디 → 200 · 서비스 set 에 G2 · 그 시장 하나 / profile A 는 여전히 400", async () => {
    const lp = fakeLaunchPlan();
    h = await startHarness({ launchPlan: lp, now: () => 1_000_000 });
    const g2 = { profile: "G2", market: "K", offsets_us: [12000] };
    const res = await call(h, "PUT", `${PATH}/KB120`, g2);
    expect(res.status).toBe(200);
    expect(lp.set).toHaveBeenCalledTimes(1);
    expect(lp.set).toHaveBeenCalledWith("KB120", g2, { deadlineAt: 1_010_000 });
    const bad = await call(h, "PUT", `${PATH}/KB120`, { ...g2, profile: "A" });
    expect(bad.status).toBe(400);
    expect(lp.set).toHaveBeenCalledTimes(1);
  });
});

/**
 * 잠그는 것 (quick-261125-lju — PUT /launch-tail-probe/:server 목록 모드):
 *   TW1 실 서비스(PENDING 기본 · 운영 주입도 canSet 거짓) → 503 LAUNCH_TAIL_PROBE_UNAVAILABLE · op 10 0건 · 감사 없음
 *   TW2 launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE
 *   TW3 바디 · 경로 구조 위반(옛 { profile, count, step_us } · market 없음/'X' · 정수 아닌 원소 · 65개 · 추가 키 · 키 형식) → 400 ·
 *       setTailProbe 0회 / 범위 밖 · 11발 · 순서 어긋남 · 빈 목록은 통과(gh-trade 86 이 말한다)
 *   TW4 settable 대역 → 200 그대로 · deadlineAt · 감사 1줄(route · server · profile · market · n · results)
 */
describe("quick-261125-lju 탐침 저장 PUT /launch-tail-probe/:server", () => {
  const PATH = "/internal/admin/launch-tail-probe";
  const BODY = { profile: "Q16", market: "Q", offsets_us: [-300, -290] };
  let h: Harness | undefined;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  type Lp = NonNullable<AdminApiDeps["launchPlan"]>;
  type SetTp = Lp["setTailProbe"];

  function fakeLaunchPlan(settable: boolean, out?: Awaited<ReturnType<SetTp>>) {
    const setTailProbe = vi.fn<SetTp>(
      async (server) => out ?? { result: { server, outcome: "ok", usersRev: "12" }, before: [-210], plan: null },
    );
    const lp: Lp = { read: vi.fn(async () => ({})), set: vi.fn(), setTailProbe, tailProbeSettable: settable };
    return { lp, setTailProbe };
  }

  it("TW1 실 서비스(PENDING) → 503 LAUNCH_TAIL_PROBE_UNAVAILABLE · op 10 0건 · 감사 없음", async () => {
    const logs = await spyLogs();
    h = await startHarness();
    const res = await call(h, "PUT", `${PATH}/KB120`, BODY);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("LAUNCH_TAIL_PROBE_UNAVAILABLE");
    expect(h.commands("KB120").map((r) => r.op)).not.toContain(10);
    expect(logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청")).toHaveLength(0);
  });

  it("TW1b 대역 settable 거짓 → 503 · setTailProbe 0회", async () => {
    const { lp, setTailProbe } = fakeLaunchPlan(false);
    h = await startHarness({ launchPlan: lp });
    const res = await call(h, "PUT", `${PATH}/KB120`, BODY);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({
      code: "LAUNCH_TAIL_PROBE_UNAVAILABLE",
      message: "탐침 설정 와이어가 아직 준비되지 않았습니다",
    });
    expect(setTailProbe).not.toHaveBeenCalled();
  });

  it("TW2 launchPlan 주입 없음 → 503 LAUNCH_PLAN_UNAVAILABLE", async () => {
    h = await startHarness({ launchPlan: null });
    const res = await call(h, "PUT", `${PATH}/KB120`, BODY);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("LAUNCH_PLAN_UNAVAILABLE");
  });

  it("TW3 구조 위반 → 400 · setTailProbe 0회 / 범위 밖 · 11발 · 순서 어긋남 · 빈 목록은 통과", async () => {
    const { lp, setTailProbe } = fakeLaunchPlan(true);
    h = await startHarness({ launchPlan: lp });
    const bad: unknown[] = [
      { profile: "Q16", count: 3, step_us: 20 },
      { profile: "Q16", offsets_us: [-200] },
      { ...BODY, market: "X" },
      { ...BODY, offsets_us: [-1.5] },
      { ...BODY, offsets_us: ["-200"] },
      { ...BODY, offsets_us: Array(65).fill(-1) },
      { ...BODY, offsets_us: [2 ** 31] },
      { ...BODY, extra: 1 },
      { ...BODY, count: -1 },
      { ...BODY, profile: "X" },
    ];
    for (const b of bad) {
      const res = await call(h, "PUT", `${PATH}/KB120`, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect((await call(h, "PUT", `${PATH}/KB%20120`, BODY)).status).toBe(400);
    expect(setTailProbe).not.toHaveBeenCalled();

    for (const b of [
      { ...BODY, offsets_us: [5000] },
      { ...BODY, offsets_us: Array(11).fill(-100) },
      { ...BODY, offsets_us: [-200, -300] },
      { ...BODY, offsets_us: [] },
    ]) {
      expect((await call(h, "PUT", `${PATH}/KB120`, b)).status, JSON.stringify(b)).toBe(200);
    }
    expect(setTailProbe).toHaveBeenCalledTimes(4);
  });

  it("TW3b quick-261125-c2i — profile G2 는 탐침 대상 아님 → 400 VALIDATION_FAILED · setTailProbe 0회", async () => {
    const { lp, setTailProbe } = fakeLaunchPlan(true);
    h = await startHarness({ launchPlan: lp });
    const res = await call(h, "PUT", `${PATH}/KB120`, { profile: "G2", market: "K", offsets_us: [] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    expect(setTailProbe).not.toHaveBeenCalled();
  });

  it("TW4 settable → 200 서비스 결과 그대로 · deadlineAt = 도착 + 마감 · 감사 1줄(market · n)", async () => {
    const logs = await spyLogs();
    const failed = {
      result: { server: "KYOBO119", outcome: "failed" as const, code: 1, message: "발 수는 0 ~ 10" },
      before: [-350],
      plan: null,
    };
    const { lp, setTailProbe } = fakeLaunchPlan(true, failed);
    h = await startHarness({ launchPlan: lp, now: () => 1_000_000 });
    const body = { profile: "N", market: "K", offsets_us: Array(11).fill(-100) };
    const res = await call(h, "PUT", `${PATH}/KYOBO119`, body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(failed);
    expect(setTailProbe).toHaveBeenCalledWith("KYOBO119", body, { deadlineAt: 1_010_000 });
    const audits = logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청");
    expect(audits).toHaveLength(1);
    expect(audits[0]!.args[0]).toEqual({
      admin: ADMIN,
      route: "PUT /launch-tail-probe/:server",
      server: "KYOBO119",
      profile: "N",
      market: "K",
      n: 11,
      servers: [{ server: "KYOBO119", outcome: "failed", code: 1 }],
    });
  });
});

/**
 * 잠그는 것 (Phase 30 30-03 — GET /order-endpoints · D-09): 머리 잠금 목록 E1~E4.
 */
describe("P30 GET /order-endpoints (D-09)", () => {
  const IP = "010041001124";
  const MAC = "1CFD087D978E";
  const PATH = "/internal/admin/order-endpoints";
  let h: Harness | undefined;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  /** tr01 을 KB120 · KB121 에 만들고 KB120 의 tr01 계좌에만 IP/MAC 을 넣은 뒤 op 5 로 KB120 캐시를 새로 받는다. */
  async function seedKb120Endpoint(harness: Harness): Promise<void> {
    expect((await call(harness, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    const account = harness.states.KB120!.users.get("tr01")![0]!;
    account.orderIp = IP;
    account.orderMac = MAC;
    await harness.conns.KB120!.command({ op: 5, userId: "" });
  }

  it("E1 켜진 서버마다 87 캐시의 모든 계좌 IP/MAC — 정규화값 그대로 · 미설정은 빈 문자열", async () => {
    h = await startHarness();
    await seedKb120Endpoint(h);

    const res = await call(h, "GET", PATH);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      servers: {
        KB120: [
          { dmaUserId: "other", accountNo: "9999999901", orderIp: "", orderMac: "" },
          { dmaUserId: "tr01", accountNo: "1234567801", orderIp: IP, orderMac: MAC },
        ],
        KB121: [
          { dmaUserId: "other", accountNo: "9999999901", orderIp: "", orderMac: "" },
          { dmaUserId: "tr01", accountNo: "1234567801", orderIp: "", orderMac: "" },
        ],
      },
    });
  });

  it("E2 꺼진 서버 · 파이프라인 없는 서버는 키가 없다", async () => {
    h = await startHarness({ disabled: ["KB121"] });
    const body = (await (await call(h, "GET", PATH)).json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120"]);
  });

  it("E2 87 미수신(재접속 중) 서버는 키가 없다", async () => {
    h = await startHarness();
    h.gateways.KB121!.sockets.forEach((sock) => sock.destroy());
    await waitFor(() => h!.conns.KB121!.currentSnapshot() === null, "KB121 87 캐시 무효");

    const body = (await (await call(h, "GET", PATH)).json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120"]);
  });

  it("(30 IN-04) 교보 서버는 87 을 받았어도 키가 없다 — 그리지 않는 증권사의 PC 식별 정보를 relay 밖으로 내보내지 않는다", async () => {
    h = await startHarness({ kyoboAdmin: true });
    const kyobo = h.states.KYOBO119!.users.get("other")![0]!;
    kyobo.orderIp = IP;
    kyobo.orderMac = MAC;
    await h.conns.KYOBO119!.command({ op: 5, userId: "" });
    expect(h.conns.KYOBO119!.currentSnapshot()).not.toBeNull();

    const res = await call(h, "GET", PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120", "KB121"]);
    expect(stringify(body)).not.toContain(IP);
  });

  it("E3 X-Relay-Secret 없음 → 401(관문)", async () => {
    h = await startHarness();
    const res = await fetch(h.url(PATH), { headers: { "x-admin-email": ADMIN } });
    expect(res.status).toBe(401);
  });

  it("E4 44 를 보내지 않는다(op 5 포함) · 로그 인자에 IP/MAC 원문 없음", async () => {
    h = await startHarness();
    await seedKb120Endpoint(h);
    const sent = (): number =>
      h!.gateways.KB120!.adminCommandRequests().length + h!.gateways.KB121!.adminCommandRequests().length;
    const before = sent();
    const logs = await spyLogs();

    const res = await call(h, "GET", PATH);
    expect(res.status).toBe(200);
    expect(stringify(await res.json())).toContain(IP);
    expect(sent()).toBe(before);
    const dumped = stringify(logs.map((c) => c.args));
    for (const v of [IP, MAC]) expect(dumped).not.toContain(v);
  });
});

/**
 * 잠그는 것 (Phase 36 36-04 — GET /account-costs · D-05): 켜진 서버 전부(KB · 교보) · 87 3필드 + hub live 주입값 · 87 없는 서버 ·
 * 꺼진 서버 키 없음 · IP/MAC 미적재.
 */
describe("P36 GET /account-costs (D-05)", () => {
  const PATH = "/internal/admin/account-costs";
  const ACC = "1234567801";
  let h: Harness | undefined;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  /** tr01 을 KB120 · KB121 에 만들고 KB120 의 그 계좌에만 87 예수금 · 비용률을 넣은 뒤 op 5 로 KB120 캐시를 새로 받는다. */
  async function seedKb120Cost(harness: Harness): Promise<void> {
    expect((await call(harness, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    harness.states.KB120!.costs = new Map([[ACC, { budgetKrw: 100_000_000n, feePpm: 100, sellTaxPpm: 2000 }]]);
    await harness.conns.KB120!.command({ op: 5, userId: "" });
  }

  it("C1 켜진 서버 KB · 교보 둘 다 키 · 87 3필드 + liveBudget 주입값(없으면 null)", async () => {
    h = await startHarness({
      kyoboAdmin: true,
      // 87(op 5 재조회 포함)보다 늦게 받은 67 — live 로 싣는다(WR-02).
      liveBudget: (k, a) => (k === "KB120" && a === ACC ? { krw: 99_000_000, atMs: Number.MAX_SAFE_INTEGER } : null),
    });
    await seedKb120Cost(h);

    const res = await call(h, "GET", PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120", "KB121", "KYOBO119"]);
    expect(body.servers.KB120).toEqual([
      { dmaUserId: "other", accountNo: "9999999901", budgetKrw: 0, feePpm: 0, sellTaxPpm: 0, liveBudgetKrw: null },
      { dmaUserId: "tr01", accountNo: ACC, budgetKrw: 100_000_000, feePpm: 100, sellTaxPpm: 2000, liveBudgetKrw: 99_000_000 },
    ]);
    expect(body.servers.KB121).toEqual([
      { dmaUserId: "other", accountNo: "9999999901", budgetKrw: 0, feePpm: 0, sellTaxPpm: 0, liveBudgetKrw: null },
      { dmaUserId: "tr01", accountNo: ACC, budgetKrw: 0, feePpm: 0, sellTaxPpm: 0, liveBudgetKrw: null },
    ]);
    expect(body.servers.KYOBO119).toEqual([
      { dmaUserId: "other", accountNo: "9999999901", budgetKrw: 0, feePpm: 0, sellTaxPpm: 0, liveBudgetKrw: null },
    ]);
  });

  it("C2 liveBudget 주입이 없으면 liveBudgetKrw 는 전부 null · live 0 은 0(해제 정당값)", async () => {
    h = await startHarness({ liveBudget: (k) => (k === "KB121" ? { krw: 0, atMs: Number.MAX_SAFE_INTEGER } : null) });
    const body = (await (await call(h, "GET", PATH)).json()) as {
      servers: Record<string, Array<{ liveBudgetKrw: number | null }>>;
    };
    expect(body.servers.KB120!.map((r) => r.liveBudgetKrw)).toEqual([null]);
    expect(body.servers.KB121!.map((r) => r.liveBudgetKrw)).toEqual([0]);
  });

  it("C2b (WR-02) 그 서버 87 보다 먼저 받은 67 live 는 싣지 않는다(null → 개요가 87 새 값) · 87 뒤에 온 67 은 싣는다", async () => {
    let liveAt = 0;
    h = await startHarness({ liveBudget: (k, a) => (k === "KB120" && a === ACC ? { krw: 99_000_000, atMs: liveAt } : null) });
    await seedKb120Cost(h);
    const kb120Live = async () => {
      const body = (await (await call(h!, "GET", PATH)).json()) as {
        servers: Record<string, Array<{ accountNo: string; budgetKrw: number; liveBudgetKrw: number | null }>>;
      };
      return body.servers.KB120!.find((r) => r.accountNo === ACC)!;
    };
    // 저장 직후 재조회 — 87(새 값 1억)은 받았고 67 은 그 전 값(옛 값)뿐 → live 를 싣지 않는다.
    liveAt = h.conns.KB120!.snapshotReceivedAtMs()! - 1;
    expect(await kb120Live()).toMatchObject({ budgetKrw: 100_000_000, liveBudgetKrw: null });
    // 체결 조정 67 이 87 뒤에 옴 → live.
    liveAt = h.conns.KB120!.snapshotReceivedAtMs()! + 1;
    expect(await kb120Live()).toMatchObject({ budgetKrw: 100_000_000, liveBudgetKrw: 99_000_000 });
  });

  it("C3 꺼진 서버 · 파이프라인(87) 없는 서버는 키가 없다", async () => {
    h = await startHarness({ disabled: ["KB121"] });
    const body = (await (await call(h, "GET", PATH)).json()) as { servers: Record<string, unknown> };
    // KYOBO119 는 이 하네스에서 admin 연결이 없다(87 모름) · KB121 은 꺼짐.
    expect(Object.keys(body.servers)).toEqual(["KB120"]);
  });

  it("C4 87 미수신(재접속 중) 서버는 키가 없다", async () => {
    h = await startHarness();
    h.gateways.KB121!.sockets.forEach((sock) => sock.destroy());
    await waitFor(() => h!.conns.KB121!.currentSnapshot() === null, "KB121 87 캐시 무효");

    const body = (await (await call(h, "GET", PATH)).json()) as { servers: Record<string, unknown> };
    expect(Object.keys(body.servers)).toEqual(["KB120"]);
  });

  it("C5 응답에 orderIp · orderMac 이 없다(개인 PC 식별 정보 — order-endpoints 전용)", async () => {
    h = await startHarness({ kyoboAdmin: true });
    const kb = h.states.KB120!.users.get("other")![0]!;
    kb.orderIp = "010041001124";
    kb.orderMac = "1CFD087D978E";
    await h.conns.KB120!.command({ op: 5, userId: "" });

    const text = await (await call(h, "GET", PATH)).text();
    expect(text).not.toContain("orderIp");
    expect(text).not.toContain("orderMac");
    expect(text).not.toContain("010041001124");
  });
});

/**
 * 잠그는 것 (Phase 36 36-04 Task 2 — account-costs op 5 스로틀 · D-05 · Pitfall 8): 서버당 15초(`ACCOUNT_COSTS_REFRESH_MS`) ·
 * 비행 공유 · 최대 800ms(`ACCOUNT_COSTS_WAIT_MS`) 대기 · 실패는 warn 후 캐시. op 5 응답 87 은 `AdminConn.#onSnapshot` 이
 * `currentSnapshot()` 을 갈아 끼우므로 라우트는 기다린 뒤 캐시를 다시 읽으면 된다.
 */
describe("P36 account-costs op 5 스로틀 (D-05 · Pitfall 8)", () => {
  const PATH = "/internal/admin/account-costs";
  /** stateWithOther 의 다른 유저 계좌 — 생성 없이(44 없이) 87 에 이미 있다. */
  const ACC = "9999999901";
  let h: Harness | undefined;
  let clock = 1_000_000;
  const now = (): number => clock;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  type CostBody = { servers: Record<string, Array<{ accountNo: string; budgetKrw: number; feePpm: number; sellTaxPpm: number }>> };
  const op5Count = (spy: { mock: { calls: unknown[][] } }): number =>
    spy.mock.calls.filter(([input]) => (input as { op: number }).op === 5).length;
  const rowOf = (body: CostBody, key: string) => body.servers[key]!.find((r) => r.accountNo === ACC);
  const get = async (harness: Harness): Promise<CostBody> => {
    const res = await call(harness, "GET", PATH);
    expect(res.status).toBe(200);
    return (await res.json()) as CostBody;
  };

  it("T1 첫 GET → 켜진 서버마다 op 5 1회 · 800ms 안에 온 87 새 값으로 응답", async () => {
    h = await startHarness({ now });
    const s120 = vi.spyOn(h.conns.KB120!, "command");
    const s121 = vi.spyOn(h.conns.KB121!, "command");
    // 서버 쪽 값만 바꾼다(87 캐시는 아직 옛 값 0) — 라우트의 op 5 가 새 87 을 받아 와야 보인다.
    h.states.KB120!.costs = new Map([[ACC, { budgetKrw: 70_000_000n, feePpm: 150, sellTaxPpm: 1800 }]]);

    const body = await get(h);
    expect(op5Count(s120)).toBe(1);
    expect(op5Count(s121)).toBe(1);
    expect(rowOf(body, "KB120")).toMatchObject({ budgetKrw: 70_000_000, feePpm: 150, sellTaxPpm: 1800 });
    expect(rowOf(body, "KB121")).toMatchObject({ budgetKrw: 0, feePpm: 0, sellTaxPpm: 0 });
  });

  it("T2 15초 안 두 번째 GET → op 5 0회 · 15초가 지나면 다시 1회", async () => {
    h = await startHarness({ now });
    const s120 = vi.spyOn(h.conns.KB120!, "command");
    await get(h);
    expect(op5Count(s120)).toBe(1);

    clock += 14_999;
    await get(h);
    expect(op5Count(s120)).toBe(1);

    clock += 1;
    await get(h);
    expect(op5Count(s120)).toBe(2);
  });

  it("T3 op 5 가 끝나지 않으면 ~800ms 뒤 캐시 값으로 200(총 2초 미만)", async () => {
    h = await startHarness({ now });
    vi.spyOn(h.conns.KB120!, "command").mockReturnValue(new Promise(() => {}));
    h.states.KB120!.costs = new Map([[ACC, { budgetKrw: 70_000_000n, feePpm: 150, sellTaxPpm: 1800 }]]);

    const t0 = performance.now();
    const body = await get(h);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeGreaterThanOrEqual(700);
    expect(elapsed).toBeLessThan(2000);
    // 캐시(옛 87) 그대로 — 서버 키도 남는다.
    expect(rowOf(body, "KB120")).toMatchObject({ budgetKrw: 0 });
    expect(Object.keys(body.servers)).toEqual(["KB120", "KB121"]);
  });

  it("T4 동시 GET 2건 → 서버당 op 5 1회(비행 공유) · 두 응답 모두 그 op 5 의 새 87", async () => {
    h = await startHarness({ now });
    const conn = h.conns.KB120!;
    const original = conn.command.bind(conn);
    const s120 = vi.spyOn(conn, "command").mockImplementation(async (input) => {
      await new Promise((r) => setTimeout(r, 200));
      return original(input);
    });
    h.states.KB120!.costs = new Map([[ACC, { budgetKrw: 70_000_000n, feePpm: 150, sellTaxPpm: 1800 }]]);

    const [a, b] = await Promise.all([get(h), get(h)]);
    expect(op5Count(s120)).toBe(1);
    expect(rowOf(a, "KB120")).toMatchObject({ budgetKrw: 70_000_000 });
    expect(rowOf(b, "KB120")).toMatchObject({ budgetKrw: 70_000_000 });
  });

  it("T5 op 5 결과 timeout · offline → 서버마다 warn 1줄(server · reason) · 응답은 캐시 · 다음 GET 은 15초 규칙대로", async () => {
    h = await startHarness({ now });
    const s120 = vi.spyOn(h.conns.KB120!, "command").mockResolvedValue({ kind: "timeout" });
    const s121 = vi.spyOn(h.conns.KB121!, "command").mockResolvedValue({ kind: "offline" });
    const logs = await spyLogs();

    const body = await get(h);
    expect(rowOf(body, "KB120")).toMatchObject({ budgetKrw: 0 });
    const warns = logs.filter((l) => l.level === "warn" && String(l.args[1]).includes("account-costs op 5"));
    expect(warns.map((w) => w.args[0])).toEqual(
      expect.arrayContaining([
        { server: "KB120", reason: "timeout" },
        { server: "KB121", reason: "offline" },
      ]),
    );
    expect(warns).toHaveLength(2);

    clock += 5_000;
    await get(h);
    expect(op5Count(s120)).toBe(1);
    expect(op5Count(s121)).toBe(1);
  });
});

describe("quick-261107-moq 「서버에만 있음」 계좌 — 연결 · 서버에서 빼기", () => {
  let h: Harness;
  let logs: LogCall[];
  const RPC = "dma_admin_adopt_server_only_account";
  const X = "1234567809";
  /** 87 원문은 앞자리 0 — 의도 키는 정규화값(X). */
  const X_RAW = "001234567809";
  const PATH = `/internal/admin/dma-users/tr01/accounts/KB/${X_RAW}/server-only`;

  const seed87 = (serverKey: string, accountNo: string, name = "서버에만"): void => {
    h.db.serverAccounts.push({ serverKey, dmaUserId: "tr01", accountNo, name, branchNo: "00077", traderId: "000077", priority: 4 });
  };

  beforeEach(async () => {
    logs = await spyLogs();
    h = await startHarness();
    expect((await call(h, "POST", "/internal/admin/dma-users", createBody({ servers: ["KB120"] }))).status).toBe(200);
    h.orderServersReload.mockClear();
  });

  afterEach(async () => {
    await h.close();
    vi.restoreAllMocks();
  });

  it("M1 link → RPC 1회(p_remove false · 정규화) · 44 0건 · 200 { results: [] } · active 등록 · 재적재 0 · 감사 1줄", async () => {
    seed87("KB121", X_RAW);
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    const res = await call(h, "POST", PATH, { action: "link" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [] });

    expect(h.db.callsTo(RPC)).toEqual([
      { name: RPC, args: { p_dma_user_id: "tr01", p_broker: "KB", p_account_no: X, p_remove: false } },
    ]);
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
    expect(h.db.intentOf("tr01").filter((r) => r.accountNo === X)).toEqual([
      expect.objectContaining({ accountNo: X, serverKey: "KB121", state: "active", name: "서버에만", priority: 4 }),
    ]);
    expect(h.orderServersReload).not.toHaveBeenCalled();

    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits.at(-1)!.args[0]).toEqual({
      admin: ADMIN,
      route: "POST /dma-users/:dma/accounts/:broker/:accountNo/server-only",
      dma: maskDmaUserId("tr01"),
      broker: "KB",
      account: "123456****",
      action: "link",
      servers: [],
    });
    const dumped = stringify(audits.at(-1)!.args);
    expect(dumped).not.toContain(X);
    expect(dumped).not.toContain('"tr01"');
  });

  it("M2 같은 호출 다시 → 409 NOT_SERVER_ONLY · 없는 유저 → 409 NO_DMA_USER", async () => {
    seed87("KB121", X_RAW);
    expect((await call(h, "POST", PATH, { action: "link" })).status).toBe(200);

    const again = await call(h, "POST", PATH, { action: "link" });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { code: string; message: string } }).error).toEqual({
      code: "NOT_SERVER_ONLY",
      message: "서버에만 있는 계좌가 아니에요 — 이미 정리됐거나 화면이 오래됐어요",
    });

    const ghost = await call(h, "POST", `/internal/admin/dma-users/ghost/accounts/KB/${X}/server-only`, { action: "link" });
    expect(ghost.status).toBe(409);
    expect(((await ghost.json()) as { error: { code: string } }).error.code).toBe("NO_DMA_USER");

    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits.slice(-2).map((c) => (c.args[0] as { rejected: string }).rejected)).toEqual(["NOT_SERVER_ONLY", "NO_DMA_USER"]);
  });

  /** KB121 대역 87 에 tr01 계좌를 넣고(정규화값 — 서버는 정규화해 저장한다) relay 캐시가 받을 때까지 기다린다. */
  const putOnKb121 = async (accountNos: string[]): Promise<void> => {
    const state = h.states.KB121!;
    state.users.set(
      "tr01",
      accountNos.map((accountNo, i) => ({ accountNo, name: "서버에만", branchNo: "00077", traderId: "000077", priority: 4 + i })),
    );
    state.usersRev += 1n;
    const gw = h.gateways.KB121!;
    gw.pushAdminSnapshot(await gw.waitForAdminConnection(), {
      usersRev: state.usersRev,
      users: [...state.users].map(([userId, accounts]) => ({ userId, accounts: [...accounts] })),
    });
    await waitFor(
      () => h.conns.KB121!.currentSnapshot()?.users.some((u) => u.userId === "tr01") === true,
      "KB121 87 에 tr01",
    );
  };

  it("M4 remove · KB121 87 에 그 계좌만 → RPC(p_remove true) → KB121 op 2 → ok · settle 이 행 · 계좌 정리 · 재적재 1회", async () => {
    seed87("KB121", X_RAW);
    await putOnKb121([X]);
    const before = h.commands("KB121").length;
    const res = await call(h, "POST", PATH, { action: "remove" });
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: { server: string; outcome: string }[] };
    expect(results.find((r) => r.server === "KB121")).toMatchObject({ server: "KB121", outcome: "ok" });

    expect(h.db.callsTo(RPC).map((c) => c.args)).toEqual([
      { p_dma_user_id: "tr01", p_broker: "KB", p_account_no: X, p_remove: true },
    ]);
    const sent = h.commands("KB121").slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ op: 2, userId: "tr01" });
    expect(h.states.KB121!.users.has("tr01")).toBe(false);
    expect(h.db.intentOf("tr01").filter((r) => r.accountNo === X)).toEqual([]);
    expect(h.db.accounts.some((a) => a.dmaUserId === "tr01" && a.accountNo === X)).toBe(false);
    expect(h.orderServersReload).toHaveBeenCalledTimes(1);

    const audits = logs.filter((c) => c.level === "info" && String(c.args[1] ?? "").startsWith("[admin-audit]"));
    expect(audits.at(-1)!.args[0]).toMatchObject({
      route: "POST /dma-users/:dma/accounts/:broker/:accountNo/server-only",
      account: "123456****",
      action: "remove",
    });
  });

  it("M5 KB121 87 에 「서버에만 있음」 X · Y → X 만 remove → op 4 X 1건 · op 2 없음 · Y 는 87 에 남는다", async () => {
    const Y = "1234567810";
    seed87("KB121", X_RAW);
    seed87("KB121", Y);
    await putOnKb121([X, Y]);
    const before = h.commands("KB121").length;
    const res = await call(h, "POST", PATH, { action: "remove" });
    expect(res.status).toBe(200);
    const sent = h.commands("KB121").slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ op: 4, userId: "tr01", account: { accountNo: X } });
    expect(h.states.KB121!.users.get("tr01")!.map((a) => a.accountNo)).toEqual([Y]);
    expect(h.db.intentOf("tr01").filter((r) => r.accountNo === X)).toEqual([]);
  });

  it("M6 KB121 BUSY → KB121 failed + 서버 문구 · X@KB121 removing 행 남음 · 200", async () => {
    seed87("KB121", X_RAW);
    await putOnKb121([X]);
    h.states.KB121!.busyAccounts.add(X);
    const res = await call(h, "POST", PATH, { action: "remove" });
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: { server: string; outcome: string; code?: number; message?: string }[] };
    expect(results.find((r) => r.server === "KB121")).toMatchObject({
      server: "KB121",
      outcome: "failed",
      code: 9,
      message: "미체결 1건 등록 — 먼저 정리",
    });
    expect(h.db.intentOf("tr01").filter((r) => r.accountNo === X)).toEqual([
      expect.objectContaining({ accountNo: X, serverKey: "KB121", state: "removing" }),
    ]);
    expect(h.states.KB121!.users.has("tr01")).toBe(true);
  });

  it("M7 remove 원천 0건 → 409 NOT_SERVER_ONLY · 44 0건 · 재적재 0회", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    const res = await call(h, "POST", PATH, { action: "remove" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NOT_SERVER_ONLY");
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
    expect(h.orderServersReload).not.toHaveBeenCalled();
  });

  it("M3 action 밖 값 · 바디 없음 · 추가 키 → 400 VALIDATION_FAILED · RPC 0회", async () => {
    seed87("KB121", X_RAW);
    for (const body of [{ action: "nuke" }, undefined, { action: "link", extra: 1 }]) {
      const res = await call(h, "POST", PATH, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
    }
    expect(h.db.callsTo(RPC)).toHaveLength(0);
  });
});

describe("P45 계좌 단위 예수금 · 기준점 · 멈춤 경로 (45-17)", () => {
  const ACC = "1234567801";
  const BASE = `/internal/admin/accounts/KB/${ACC}`;
  let h: Harness | undefined;
  let logs: LogCall[];

  /** 게이트 · 기준점 · 멈춤 · 상태 대역 — 기본 게이트 통과(KB120 · KB121 붙음) · states 빈 표. */
  function syncDouble(over: Partial<SyncDouble> = {}): SyncDouble & {
    gate: Mock<SyncDouble["gate"]>;
    prepareWrite: Mock<SyncDouble["prepareWrite"]>;
    baseline: Mock<SyncDouble["baseline"]>;
    pause: Mock<SyncDouble["pause"]>;
    states: Mock<SyncDouble["states"]>;
  } {
    return {
      gate: vi.fn<SyncDouble["gate"]>(over.gate ?? (() => Promise.resolve({ gated: true, targets: ["KB120", "KB121"], offline: [] }))),
      prepareWrite: vi.fn<SyncDouble["prepareWrite"]>(over.prepareWrite ?? (() => Promise.resolve())),
      copyOnAdd: vi.fn<SyncDouble["copyOnAdd"]>(over.copyOnAdd ?? (() => Promise.resolve("not_on" as const))),
      modeOf: vi.fn<SyncDouble["modeOf"]>(over.modeOf ?? (() => "off" as const)),
      baseline: vi.fn<SyncDouble["baseline"]>(over.baseline ?? (() => Promise.resolve({ results: [] }))),
      pause: vi.fn<SyncDouble["pause"]>(over.pause ?? (() => Promise.resolve())),
      states: vi.fn<SyncDouble["states"]>(over.states ?? (() => ({}))),
    };
  }

  const rejectWith = (reason: BudgetSyncBusyReason) => () => Promise.reject(new BudgetSyncBusyError(reason));

  /** tr01 을 KB120 · KB121 에 만든 하네스(그 계좌가 두 서버 87 에 있다). */
  async function seeded(opts: HarnessOptions = {}): Promise<Harness> {
    logs = await spyLogs();
    const harness = await startHarness(opts);
    expect((await call(harness, "POST", "/internal/admin/dma-users", createBody())).status).toBe(200);
    logs.length = 0;
    return harness;
  }

  const auditLines = () =>
    logs.filter((c) => c.level === "info" && c.args[1] === "[admin-audit] Admin 변경 요청").map((c) => c.args[0] as Record<string, unknown>);
  const sent = (harness: Harness) => [harness.commands("KB120").length, harness.commands("KB121").length];
  const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

  afterEach(async () => {
    await h?.close();
    h = undefined;
    vi.restoreAllMocks();
  });

  /** 사유 → 기대 code(검토 Warning 3 — 두 무리). */
  const REASONS: ReadonlyArray<[BudgetSyncBusyReason, string]> = [
    ["recent_fill", "BUDGET_SYNC_BUSY"],
    ["lagging", "BUDGET_SYNC_BUSY"],
    ["basis_changed", "BUDGET_SYNC_BUSY"],
    ["journal", "BUDGET_SYNC_NOT_READY"],
    ["booting", "BUDGET_SYNC_NOT_READY"],
  ];

  it("Y1 PUT …/budget → 게이트 1회 → 대상 서버마다 op 6 → 200 { results } · 감사 1줄(dma 없음 · 계좌 마스킹)", async () => {
    const sync = syncDouble();
    h = await seeded({ budgetSync: sync });
    const res = await call(h, "PUT", `${BASE}/budget`, { budgetKrw: 1000, registered: ["KB120"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { server: "KB120", outcome: "ok", usersRev: "3" },
        { server: "KB121", outcome: "ok", usersRev: "3" },
      ],
    });
    expect(sync.gate).toHaveBeenCalledTimes(1);
    expect(sync.gate).toHaveBeenCalledWith("KB", ACC, { registered: ["KB120"] });
    expect(sync.prepareWrite).toHaveBeenCalledTimes(1);
    for (const key of ["KB120", "KB121"]) {
      expect(h.commands(key).at(-1)).toMatchObject({ op: 6, budgetKrw: 1000n, account: { accountNo: ACC } });
    }
    const lines = auditLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      admin: ADMIN,
      route: "PUT /accounts/:broker/:accountNo/budget",
      broker: "KB",
      account: "123456****",
      budgetKrw: 1000,
      servers: [
        { server: "KB120", outcome: "ok" },
        { server: "KB121", outcome: "ok" },
      ],
    });
    expect(lines[0]).not.toHaveProperty("dma");
    expect(stringify(logs.map((c) => c.args))).not.toContain(ACC);
  });

  it("Y2 게이트 거절 → 사유대로 409 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY · 44 0건 · 감사 rejected 1줄(사유)", async () => {
    let reason: BudgetSyncBusyReason = "recent_fill";
    const sync = syncDouble({ gate: () => Promise.reject(new BudgetSyncBusyError(reason)) });
    h = await seeded({ budgetSync: sync });
    const before = sent(h);
    for (const [r, code] of REASONS) {
      reason = r;
      const res = await call(h, "PUT", `${BASE}/budget`, { budgetKrw: 1000, registered: ["KB120", "KB121"] });
      expect(res.status, r).toBe(409);
      expect(await codeOf(res), r).toBe(code);
    }
    expect(sent(h)).toEqual(before);
    expect(sync.prepareWrite).not.toHaveBeenCalled();
    const lines = auditLines();
    expect(lines.map((l) => l.rejected)).toEqual(REASONS.map(([, code]) => code));
    expect(lines.map((l) => l.reason)).toEqual(REASONS.map(([r]) => r));
    expect(lines[0]).toMatchObject({ route: "PUT /accounts/:broker/:accountNo/budget", account: "123456****" });
  });

  it("Y3 바디 위반(문자열 금액 · 음수 · 추가 키 · registered 아님 · basis 위반) → 400 · 게이트 0회 · 44 0건 · 감사 없음", async () => {
    const sync = syncDouble();
    h = await seeded({ budgetSync: sync });
    const before = sent(h);
    for (const body of [
      { budgetKrw: "1000", registered: ["KB120"] },
      { budgetKrw: -1, registered: ["KB120"] },
      { budgetKrw: 1.5, registered: ["KB120"] },
      { budgetKrw: 1000, registered: ["KB120"], extra: true },
      { budgetKrw: 1000, registered: "KB120" },
      { budgetKrw: 1000 },
      { budgetKrw: 1000, registered: [""] },
      { budgetKrw: 1000, registered: ["KB120"], basis: { serverKey: "KB120", budgetKrw: -1 } },
      { budgetKrw: 1000, registered: ["KB120"], basis: { serverKey: "KB120", budgetKrw: 1, extra: 1 } },
    ]) {
      const res = await call(h, "PUT", `${BASE}/budget`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(res)).toBe("VALIDATION_FAILED");
    }
    expect(sync.gate).not.toHaveBeenCalled();
    expect(sent(h)).toEqual(before);
    expect(auditLines()).toEqual([]);
  });

  it("Y3b only · basis 는 dispatcher 로 그대로 — 게이트에 basis · 전체 registered, op 6 은 only 서버만", async () => {
    const sync = syncDouble();
    h = await seeded({ budgetSync: sync });
    const before = sent(h);
    const res = await call(h, "PUT", `${BASE}/budget`, {
      budgetKrw: 500,
      registered: ["KB120", "KB121"],
      only: ["KB121"],
      basis: { serverKey: "KB120", budgetKrw: 0 },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [{ server: "KB121", outcome: "ok", usersRev: "3" }] });
    expect(sync.gate).toHaveBeenCalledWith("KB", ACC, { registered: ["KB120", "KB121"], basis: { serverKey: "KB120", budgetKrw: 0 } });
    expect(sent(h)).toEqual([before[0], before[1]! + 1]);
  });

  it("Y4 POST …/budget-gate → 통과 200 { ok: true } · 거절 409 사유대로 두 code · 44 0건", async () => {
    let gate: SyncDouble["gate"] = () => Promise.resolve({ gated: true, targets: ["KB120"], offline: [] });
    const sync = syncDouble({ gate: (...a) => gate(...a) });
    h = await seeded({ budgetSync: sync });
    const before = sent(h);

    const ok = await call(h, "POST", `${BASE}/budget-gate`, { registered: ["KB120"] });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(sync.gate).toHaveBeenCalledWith("KB", ACC, { registered: ["KB120"] });

    gate = rejectWith("recent_fill");
    const busy = await call(h, "POST", `${BASE}/budget-gate`, { registered: ["KB120"] });
    expect(busy.status).toBe(409);
    expect(await codeOf(busy)).toBe("BUDGET_SYNC_BUSY");

    gate = rejectWith("journal");
    const notReady = await call(h, "POST", `${BASE}/budget-gate`, { registered: ["KB120"] });
    expect(notReady.status).toBe(409);
    expect(await codeOf(notReady)).toBe("BUDGET_SYNC_NOT_READY");

    for (const body of [{}, { registered: ["KB120"], extra: 1 }, { registered: "KB120" }]) {
      expect((await call(h, "POST", `${BASE}/budget-gate`, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(sent(h)).toEqual(before);
    expect(sync.prepareWrite).not.toHaveBeenCalled();
    expect(auditLines().map((l) => l.rejected ?? "ok")).toEqual(["ok", "BUDGET_SYNC_BUSY", "BUDGET_SYNC_NOT_READY"]);
  });

  it("Y5 POST …/budget-sync/baseline → 200 { ok: true, results } · 받은 값 · 등록 서버 · 요청자 그대로", async () => {
    const results = [
      { server: "KB120", outcome: "ok" as const },
      { server: "KB121", outcome: "ok" as const },
    ];
    const sync = syncDouble({ baseline: () => Promise.resolve({ results }) });
    h = await seeded({ budgetSync: sync });
    const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 387_401_657, registered: ["KB120", "KB121"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, results });
    expect(sync.baseline).toHaveBeenCalledWith("KB", ACC, { budgetKrw: 387_401_657, registered: ["KB120", "KB121"], by: ADMIN });
    const lines = auditLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      route: "POST /accounts/:broker/:accountNo/budget-sync/baseline",
      account: "123456****",
      budgetKrw: 387_401_657,
      servers: [
        { server: "KB120", outcome: "ok" },
        { server: "KB121", outcome: "ok" },
      ],
    });
  });

  it("Y5b baseline — 옛 빌드 서버로 켜지지 않음 { results: [] } → 200 { ok: true, results: [] } (구 서버 규칙 ② (가))", async () => {
    h = await seeded({ budgetSync: syncDouble({ baseline: () => Promise.resolve({ results: [] }) }) });
    const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, results: [] });
  });

  it("Y5c baseline — 0 · 문자열 · 추가 키 → 400(대역 0회) · 거절 사유대로 409 · 켬 표 쓰기 실패 503 BUDGET_SYNC_STORE_FAILED", async () => {
    let baseline: SyncDouble["baseline"] = () => Promise.resolve({ results: [] });
    const sync = syncDouble({ baseline: (...a) => baseline(...a) });
    h = await seeded({ budgetSync: sync });
    for (const body of [
      { budgetKrw: 0, registered: ["KB120"] },
      { budgetKrw: "1", registered: ["KB120"] },
      { budgetKrw: 1, registered: ["KB120"], extra: 1 },
      { budgetKrw: 1 },
    ]) {
      const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(sync.baseline).not.toHaveBeenCalled();

    for (const [r, code] of REASONS) {
      baseline = rejectWith(r);
      const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] });
      expect(res.status, r).toBe(409);
      expect(await codeOf(res), r).toBe(code);
    }

    baseline = () => Promise.reject(new BudgetSyncStoreError("dma_budget_sync_accounts upsert 실패 — 비밀 원문"));
    const store = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] });
    expect(store.status).toBe(503);
    const body = (await store.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("BUDGET_SYNC_STORE_FAILED");
    expect(body.error.message).not.toContain("비밀 원문");
    expect(auditLines().at(-1)).toMatchObject({ rejected: "BUDGET_SYNC_STORE_FAILED" });
  });

  it("리뷰 WR-53 — baseline basis { serverKey, budgetKrw } 는 그대로 전달 · basis 모양 위반(추가 키 · 빈 서버 키 · 음수) 400 · basis_changed 409 BUSY", async () => {
    let baseline: SyncDouble["baseline"] = () => Promise.resolve({ results: [] });
    const sync = syncDouble({ baseline: (...a) => baseline(...a) });
    h = await seeded({ budgetSync: sync });
    const basis = { serverKey: "KB120", budgetKrw: 387_401_657 };
    const ok = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 387_401_657, registered: ["KB120"], basis });
    expect(ok.status).toBe(200);
    expect(sync.baseline).toHaveBeenCalledWith("KB", ACC, { budgetKrw: 387_401_657, registered: ["KB120"], by: ADMIN, basis });
    sync.baseline.mockClear();
    for (const bad of [
      { serverKey: "KB120", budgetKrw: 1, extra: 1 },
      { serverKey: "", budgetKrw: 1 },
      { serverKey: "KB120", budgetKrw: -1 },
      { serverKey: "KB120" },
    ]) {
      const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"], basis: bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(sync.baseline).not.toHaveBeenCalled();
    baseline = rejectWith("basis_changed");
    const busy = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"], basis });
    expect(busy.status).toBe(409);
    expect(await codeOf(busy)).toBe("BUDGET_SYNC_BUSY");
  });

  it("리뷰 WR-04 — baseline 이 서버 예수금을 바꾼 뒤 표 쓰기 실패 → 503 BUDGET_SYNC_BASELINE_STORE_FAILED(「바뀐 것 없음」 아님 · 감사에 결과) · 마스터 없음 → 409 BUDGET_SYNC_NO_MASTER", async () => {
    let baseline: SyncDouble["baseline"] = () => Promise.resolve({ results: [] });
    const sync = syncDouble({ baseline: (...a) => baseline(...a) });
    h = await seeded({ budgetSync: sync });
    baseline = () =>
      Promise.reject(
        new BudgetSyncBaselineStoreError("upsert 실패 — 비밀 원문", [
          { server: "KB120", outcome: "ok" },
          { server: "KB117", outcome: "offline" },
        ]),
      );
    const res = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("BUDGET_SYNC_BASELINE_STORE_FAILED");
    expect(body.error.message).toContain("서버 예수금은 바뀌었고");
    expect(body.error.message).not.toContain("바뀐 것 없음");
    expect(body.error.message).not.toContain("비밀 원문");
    expect(auditLines().at(-1)).toMatchObject({ rejected: "BUDGET_SYNC_BASELINE_STORE_FAILED", results: ["KB120:ok", "KB117:offline"] });

    baseline = () => Promise.reject(new BudgetSyncNoMasterError());
    const none = await call(h, "POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] });
    expect(none.status).toBe(409);
    expect(await codeOf(none)).toBe("BUDGET_SYNC_NO_MASTER");
  });

  it("Y6 POST …/budget-sync/pause {} → 200 { ok: true } · NOT_ON 409 · STORE_FAILED 503 · booting NOT_READY 409 · 추가 키 400", async () => {
    let pause: SyncDouble["pause"] = () => Promise.resolve();
    const sync = syncDouble({ pause: (...a) => pause(...a) });
    h = await seeded({ budgetSync: sync });

    const ok = await call(h, "POST", `${BASE}/budget-sync/pause`, {});
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(sync.pause).toHaveBeenCalledWith("KB", ACC, ADMIN);

    pause = () => Promise.reject(new BudgetSyncNotOnError());
    const notOn = await call(h, "POST", `${BASE}/budget-sync/pause`, {});
    expect(notOn.status).toBe(409);
    expect(await codeOf(notOn)).toBe("BUDGET_SYNC_NOT_ON");

    pause = () => Promise.reject(new BudgetSyncStoreError("표 쓰기 실패"));
    const store = await call(h, "POST", `${BASE}/budget-sync/pause`, {});
    expect(store.status).toBe(503);
    expect(await codeOf(store)).toBe("BUDGET_SYNC_STORE_FAILED");

    pause = rejectWith("booting");
    const booting = await call(h, "POST", `${BASE}/budget-sync/pause`, {});
    expect(booting.status).toBe(409);
    expect(await codeOf(booting)).toBe("BUDGET_SYNC_NOT_READY");

    expect((await call(h, "POST", `${BASE}/budget-sync/pause`, { extra: 1 })).status).toBe(400);
    expect(sync.pause).toHaveBeenCalledTimes(4);
    expect(auditLines().map((l) => l.rejected ?? "ok")).toEqual([
      "ok",
      "BUDGET_SYNC_NOT_ON",
      "BUDGET_SYNC_STORE_FAILED",
      "BUDGET_SYNC_NOT_READY",
    ]);
    expect(auditLines()[0]).toMatchObject({ route: "POST /accounts/:broker/:accountNo/budget-sync/pause", account: "123456****" });
  });

  it("Y7 budgetSync 결선 없음 → 새 경로 넷 503 BUDGET_SYNC_UNAVAILABLE · 44 0건", async () => {
    h = await seeded();
    const before = sent(h);
    for (const [method, path, body] of [
      ["PUT", `${BASE}/budget`, { budgetKrw: 1, registered: ["KB120"] }],
      ["POST", `${BASE}/budget-gate`, { registered: ["KB120"] }],
      ["POST", `${BASE}/budget-sync/baseline`, { budgetKrw: 1, registered: ["KB120"] }],
      ["POST", `${BASE}/budget-sync/pause`, {}],
    ] as const) {
      const res = await call(h, method, path, body);
      expect(res.status, path).toBe(503);
      expect(await codeOf(res), path).toBe("BUDGET_SYNC_UNAVAILABLE");
    }
    expect(sent(h)).toEqual(before);
  });

  it("Y8 옛 사용자 단위 PUT /dma-users/:dma/…/budget 의 게이트 거절 → 409 BUDGET_SYNC_BUSY · booting → BUDGET_SYNC_NOT_READY · 감사 rejected", async () => {
    let reason: BudgetSyncBusyReason = "recent_fill";
    h = await seeded({ budgetSync: syncDouble({ gate: () => Promise.reject(new BudgetSyncBusyError(reason)) }) });
    const before = sent(h);
    const OLD = `/internal/admin/dma-users/tr01/accounts/KB/${ACC}/budget`;
    const busy = await call(h, "PUT", OLD, { budgetKrw: 1000 });
    expect(busy.status).toBe(409);
    expect(await codeOf(busy)).toBe("BUDGET_SYNC_BUSY");
    reason = "booting";
    const notReady = await call(h, "PUT", OLD, { budgetKrw: 1000 });
    expect(notReady.status).toBe(409);
    expect(await codeOf(notReady)).toBe("BUDGET_SYNC_NOT_READY");
    expect(sent(h)).toEqual(before);
    expect(auditLines().map((l) => [l.route, l.dma, l.rejected, l.reason])).toEqual([
      ["PUT /dma-users/:dma/accounts/:broker/:accountNo/budget", "tr***(4)", "BUDGET_SYNC_BUSY", "recent_fill"],
      ["PUT /dma-users/:dma/accounts/:broker/:accountNo/budget", "tr***(4)", "BUDGET_SYNC_NOT_READY", "booting"],
    ]);
  });

  it("Y9 GET /account-costs — budgetSync = states 그대로 · states null 이면 키 없음 · 결선 없음도 키 없음", async () => {
    let states: ReturnType<SyncDouble["states"]> = {
      [`KB:${ACC}`]: { mode: "on", pausedAt: null, stopReasons: [], caughtUp: true },
    };
    h = await seeded({ budgetSync: syncDouble({ states: () => states }) });
    const read = async () => (await (await call(h!, "GET", "/internal/admin/account-costs")).json()) as Record<string, unknown>;
    expect((await read()).budgetSync).toEqual({ [`KB:${ACC}`]: { mode: "on", pausedAt: null, stopReasons: [], caughtUp: true } });
    states = null;
    expect(await read()).not.toHaveProperty("budgetSync");
    await h.close();
    h = await seeded();
    expect(await read()).not.toHaveProperty("budgetSync");
  });

  it("Y9b GET /account-costs — offline = 켜진 서버 중 87 을 모르는 서버 키(레지스트리 순 · 늘 실림 · 꺼진 서버 제외)", async () => {
    h = await seeded({ kyoboAdmin: true });
    const read = async () => (await (await call(h!, "GET", "/internal/admin/account-costs")).json()) as { offline?: string[] };
    expect((await read()).offline).toEqual([]);
    h.gateways.KB121!.sockets.forEach((sock) => sock.destroy());
    await waitFor(() => h!.conns.KB121!.currentSnapshot() === null, "KB121 87 캐시 무효");
    expect((await read()).offline).toEqual(["KB121"]);
    await h.close();
    // KYOBO119 는 admin 연결(파이프라인)이 없다 — 87 을 모른다 · KB121 은 꺼짐(대상 밖).
    h = await seeded({ disabled: ["KB121"] });
    expect((await read()).offline).toEqual(["KYOBO119"]);
  });

  it("Y9c liveBudget 원천 = hub 67 과 86(op 11 응답) 중 더 최근(newerLiveBudget) — 87 보다 늦을 때만 liveBudgetKrw", async () => {
    let hub67: LiveBudget | null = null;
    let sync86: LiveBudget | undefined;
    h = await seeded({ liveBudget: (k, a) => (k === "KB120" && a === ACC ? newerLiveBudget(hub67, sync86) : null) });
    h.states.KB120!.costs = new Map([[ACC, { budgetKrw: 100_000_000n, feePpm: 0, sellTaxPpm: 0 }]]);
    await h.conns.KB120!.command({ op: 5, userId: "" });
    const at87 = h.conns.KB120!.snapshotReceivedAtMs()!;
    const kb120 = async () => {
      const body = (await (await call(h!, "GET", "/internal/admin/account-costs")).json()) as {
        servers: Record<string, Array<{ accountNo: string; liveBudgetKrw: number | null }>>;
      };
      return body.servers.KB120!.find((r) => r.accountNo === ACC)!.liveBudgetKrw;
    };
    // 86 이 87 · 67 보다 최근 → 86 값.
    hub67 = { krw: 99_000_000, atMs: at87 + 1e9 };
    sync86 = { krw: 98_000_000, atMs: at87 + 2e9 };
    expect(await kb120()).toBe(98_000_000);
    // 67 이 86 보다 최근 → 67 값.
    hub67 = { krw: 97_000_000, atMs: at87 + 3e9 };
    expect(await kb120()).toBe(97_000_000);
    // 67 없음 · 86 이 87 보다 먼저 → null(87 값으로 내려간다).
    hub67 = null;
    sync86 = { krw: 98_000_000, atMs: at87 - 1 };
    expect(await kb120()).toBeNull();
    // 둘 다 없음 → null.
    sync86 = undefined;
    expect(await kb120()).toBeNull();
  });
});
