/**
 * Phase 29 Plan 20 — ADMIN-06 트레이서. 증권사별 세션 acquire · hub 세션 소유 키 · 병합 상태 프레임 · 교보 계좌 주문 라우팅.
 *
 * 경로: 브라우저 wss `{t:"auth"}` → 토큰 검증 → 자격증명(주입 스텁) → `brokersFor(dmaUserId)`(교보 저널 매핑 스텁) 의
 * 증권사마다 `SessionManager.acquireFor` → `hub.attach`(세션 소유 키 `${userId}|${serverKey}`) → 병합 상태 프레임.
 *
 * 실 `WsFanout` · 실 `SessionManager`(레지스트리 흉내 `resolveTarget` — KB120 · KYOBO119) · 실 `SubscriptionHub` · TCP 로
 * 붙는 스텁 게이트웨이 2대. 가짜는 Supabase 토큰 검증 · 자격증명 공급자 · 교보 매핑(`brokersFor`) 셋뿐이다.
 *
 * 검증 대상 (29-20 Task 1 behavior):
 *   ① KB · 교보 계좌를 모두 가진 사용자 → 세션 2(KB120 · KYOBO119) · 두 스텁이 각자 LoginReq 1건 · 상태 프레임 accounts 합집합
 *      · 교보 세션은 24(상따 목록)만, 21 · 34 · 43 은 primary(KB) 만(D-18)
 *   ② 교보 매핑에 없으면 교보 LoginReq 0 · KB 세션 1개만(종전과 같다)
 *   ③ KB 만 ready(교보 로그인 무응답)여도 상태 프레임 s = ready
 *   ④ 잔고 66 — 두 스텁의 계좌를 브라우저가 둘 다 받고, 교보 세션 결선 뒤에도 KB 계좌 캐시가 남는다(재접속 탭 스냅샷에 둘 다)
 *   ⑤ `order.new` — 교보 계좌는 교보 스텁으로만, KB 계좌는 KB 스텁으로만
 *   ⑥ 탭 닫힘 → 두 세션 모두 release(유예) → 유예 만료 뒤 세션 0
 *
 * Phase 29-35 (G-1 ④) — 같은 증권사 두 서버(KB120 · KB121) 스텁 · 운영 결선(`serversFor` · `acquireOn` · `ownerOf`)으로 아래
 * `describe` 가 「같은 사용자의 두 서버 세션이 hub 에 함께 결선되고, 계좌 프레임은 그 계좌 주문 서버 세션 것만 브라우저로 간다」 를 본다.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as flatbuffers from "flatbuffers";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  RelayAccountState,
  RelayLimitChaserSnapMsg,
  RelayOutbound,
  RelayStateMsg,
  RelayViSlotMsg,
} from "@gh-radar/shared";

import { SESSION_GRACE_MS, SessionManager, type DmaCredentials, type SessionTarget } from "../src/dma/session-manager.js";
import { createOrderServerRouting } from "../src/access/account-order-servers.js";
import { resetDroppedEnvelopeCount } from "../src/dma/envelope.js";
import { MSG } from "../src/dma/msg-type.js";
import { Envelope } from "../src/generated/stock-dma/envelope.js";
import { ACCOUNT_DISABLE_UNCONFIRMED_TEXT, WsFanout } from "../src/ws/fanout.js";
import { USER_SETTINGS_FLOOR_UNKNOWN_TEXT, USER_SETTINGS_SERVER_GONE_TEXT } from "../src/ws/protocol.js";
import { SubscriptionHub } from "../src/hub/subscription-hub.js";
import { logger } from "../src/logger.js";
import type { DmaBroker, DmaServerRow } from "../src/registry/registry.js";
import type { SymbolInfo, SymbolLookup } from "../src/store/symbols.js";
import {
  readDisableStrategiesKey,
  readGetVITriggerExchange,
  readSetUserSettingsRequest,
  readViConfirmRequest,
  readViSetRequest,
  startFakeGateway,
  type FakeGateway,
} from "./helpers/fake-gateway.js";
import { connectWs, type TestWs } from "./helpers/ws-client.js";
import {
  SAMPLE_ACCOUNT_NO,
  SAMPLE_ISIN,
  buildAccountStateFrame,
  buildLimitChaserListRespFrame,
  buildSetVITriggerRespFrame,
  buildViOrderListFrame,
} from "./helpers/frames.js";

const USER_A = "3f1c2b7a-9d40-4a11-8e55-0000000020a1";
const CREDS: DmaCredentials = { dmaUserId: "dma-d1", password: "pw-절대노출금지" };
/** KB 스텁 계좌 = `SAMPLE_ACCOUNT_NO`(A1). 교보 스텁 계좌(B1) — 겹치지 않는다(같은 계좌번호 두 증권사는 다루지 않는다). */
const A1 = SAMPLE_ACCOUNT_NO;
const B1 = "7777777701";

const SYMBOLS: SymbolLookup = {
  lookup: (isin: string): SymbolInfo | undefined =>
    isin === SAMPLE_ISIN ? { code: "005930", name: "삼성전자", market: "K" } : undefined,
};

async function flushIo(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function waitFor(predicate: () => boolean, label: string, turns = 400): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    if (predicate()) return;
    await flushIo(1);
  }
  throw new Error(`조건이 서지 않았습니다: ${label}`);
}

function envOf(p: Buffer): Envelope {
  return Envelope.getRootAsEnvelope(new flatbuffers.ByteBuffer(new Uint8Array(p.buffer, p.byteOffset, p.length)));
}

function countOf(payloads: Buffer[], msgType: number): number {
  return payloads.filter((p) => envOf(p).msgType() === msgType).length;
}

/** 게이트웨이가 받은 `DirectOrderReq(2)` 의 계좌번호들. */
function orderAccountsOf(payloads: Buffer[]): string[] {
  return payloads
    .map(envOf)
    .filter((env) => env.msgType() === MSG.DirectOrderReq)
    .map((env) => env.directOrderReq()?.accountNo() ?? "");
}

function orderNew(accountNo: string, rid: string) {
  return {
    t: "order.new" as const,
    rid,
    isin: SAMPLE_ISIN,
    exchange: "KRX" as const,
    side: "B" as const,
    qty: 10,
    price: 70_000,
    accountNo,
  };
}

/** 게이트웨이가 받은 `GetVITriggerReq(21)` 의 요청 거래소들(보낸 순). */
function viGetsOf(payloads: Buffer[]): string[] {
  return payloads
    .filter((p) => envOf(p).msgType() === MSG.GetVITriggerReq)
    .map((p) => readGetVITriggerExchange(MSG.GetVITriggerReq, p) ?? "<bare>");
}

/** 브라우저가 받은 VI 슬롯 프레임 (P32 D-17 slot-only — 구 거래소 병합 `vi` 는 더 오지 않는다). */
function vis(inbox: RelayOutbound[]): RelayViSlotMsg[] {
  return inbox.filter((m): m is RelayViSlotMsg => m.t === "vi.slot");
}

/** 게이트웨이가 받은 `SetVITriggerReq(11)` 내용들. */
function viSetsOf(payloads: Buffer[]): NonNullable<ReturnType<typeof readViSetRequest>>[] {
  return payloads
    .map((p) => readViSetRequest(envOf(p).msgType(), p))
    .filter((r): r is NonNullable<typeof r> => r !== null);
}

/** 게이트웨이가 받은 `ConfirmVIOrderReq(33)` 의 주문번호들. */
function viConfirmsOf(payloads: Buffer[]): string[] {
  return payloads
    .map((p) => readViConfirmRequest(envOf(p).msgType(), p))
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .map((r) => r.orderNo);
}

/** 게이트웨이가 받은 **빈 키** `DisableStrategiesReq(14)` 수 — 「전부 정지」(29-54 · N-01). */
function allStopsOf(payloads: Buffer[]): number {
  return payloads.filter((p) => readDisableStrategiesKey(envOf(p).msgType(), p) === "").length;
}

/** 브라우저가 받은 `strategies.disabled` 들. */
function disabledOf(inbox: RelayOutbound[]): RelayOutbound[] {
  return inbox.filter((m) => m.t === "strategies.disabled");
}

/** relay 가 낸 거부 프레임(`msg` ERROR) 중 그 명령 몫. */
function rejectsOf(inbox: RelayOutbound[], kind: string): RelayOutbound[] {
  return inbox.filter((m) => m.t === "msg" && m.lv === "ERROR" && m.kind === kind);
}

function statesOf(inbox: RelayOutbound[]): RelayStateMsg[] {
  return inbox.filter((m): m is RelayStateMsg => m.t === "state");
}

function acctsOf(inbox: RelayOutbound[]): RelayAccountState[] {
  return inbox.filter((m): m is RelayAccountState => m.t === "acct");
}

function supabaseStub(): SupabaseClient {
  return {
    auth: {
      getUser: (token: string) =>
        Promise.resolve(
          token === "token-a"
            ? { data: { user: { id: USER_A } }, error: null }
            : { data: { user: null }, error: { message: "invalid JWT" } },
        ),
    },
  } as unknown as SupabaseClient;
}

describe("WsFanout — 증권사별 세션 · hub 세션 소유 키 · 병합 상태 프레임 (29-20 트레이서)", () => {
  let kb: FakeGateway;
  let kyobo: FakeGateway;
  let kbPayloads: Buffer[];
  let kyoboPayloads: Buffer[];
  let server: http.Server;
  let port: number;
  let hub: SubscriptionHub;
  let manager: SessionManager;
  let fanout: WsFanout;
  /** 교보 저널 매핑에 d1 이 있는가 — `brokersFor` 스텁의 원천(운영 = 교보 주문 서버 파이프라인 access.accountsOf). */
  let kyoboMapped: boolean;
  const sockets: TestWs[] = [];

  async function setup(kyoboOpts: { autoLogin?: boolean } = {}): Promise<void> {
    kb = await startFakeGateway({ autoLogin: true, loginResp: { success: true } });
    kyobo = await startFakeGateway({
      autoLogin: kyoboOpts.autoLogin ?? true,
      loginResp: { success: true, accounts: [{ accountNo: B1, name: "교보 위탁" }] },
    });
    kbPayloads = [];
    kyoboPayloads = [];
    kb.onFrame((_t, payload) => kbPayloads.push(Buffer.from(payload)));
    kyobo.onFrame((_t, payload) => kyoboPayloads.push(Buffer.from(payload)));
    const orderServers = new Map<string, SessionTarget>([
      ["KB", { serverKey: "KB120", host: "127.0.0.1", port: kb.port, broker: "KB" }],
      ["KYOBO", { serverKey: "KYOBO119", host: "127.0.0.1", port: kyobo.port, broker: "KYOBO" }],
    ]);
    manager = new SessionManager({ host: "127.0.0.1", port: 1, broker: "KB", resolveTarget: (b) => orderServers.get(b) });
    hub = new SubscriptionHub();
    server = http.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as AddressInfo).port;
    fanout = new WsFanout({
      server,
      supabase: supabaseStub(),
      sessions: manager,
      hub,
      credKey: randomBytes(32).toString("base64"),
      credentials: (userId) => Promise.resolve(userId === USER_A ? CREDS : null),
      brokersFor: (dmaUserId): DmaBroker[] => (dmaUserId === CREDS.dmaUserId && kyoboMapped ? ["KB", "KYOBO"] : ["KB"]),
      path: "/ws",
      symbols: SYMBOLS,
    });
  }

  async function tab(): Promise<{ ws: TestWs; inbox: RelayOutbound[] }> {
    const ws = await connectWs(port, "/ws");
    sockets.push(ws);
    const inbox: RelayOutbound[] = [];
    ws.raw.on("message", (data) => inbox.push(JSON.parse(data.toString()) as RelayOutbound));
    ws.sendAuth("token-a");
    await waitFor(() => statesOf(inbox).length > 0, "인증 상태 프레임");
    return { ws, inbox };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    resetDroppedEnvelopeCount();
    kyoboMapped = true;
  });

  afterEach(async () => {
    for (const ws of sockets.splice(0)) await ws.close();
    await fanout?.close();
    await manager?.closeAll();
    hub?.closeAll();
    await new Promise<void>((r) => server.close(() => r()));
    await kb.close();
    await kyobo.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("① 두 증권사 계좌 사용자 — 세션 2 · 스텁마다 LoginReq 1 · 상태 프레임 accounts 합집합 · 24 · 21 · 34 · 43 은 세션마다(P32 D-14a · D-17)", async () => {
    await setup();
    const acquireSpy = vi.spyOn(manager, "acquireFor");
    const { inbox } = await tab();

    await waitFor(
      () => statesOf(inbox).some((f) => f.s === "ready" && (f.accounts ?? []).length === 2),
      "병합 상태 프레임(두 계좌)",
    );
    expect(acquireSpy.mock.calls.map((c) => c[1])).toEqual(["KB", "KYOBO"]);
    expect(manager.sessionsOf(USER_A).map((s) => s.serverKey)).toEqual(["KB120", "KYOBO119"]);
    expect(countOf(kbPayloads, MSG.LoginReq)).toBe(1);
    expect(countOf(kyoboPayloads, MSG.LoginReq)).toBe(1);

    const merged = statesOf(inbox).find((f) => f.s === "ready" && (f.accounts ?? []).length === 2);
    // primary(KB) 계좌가 먼저다.
    expect(merged?.accounts?.map((a) => a.accountNo)).toEqual([A1, B1]);

    // 두 세션 모두 Ready 프리페치 — 계좌(25) · 상따 목록(24) · 사용자 설정(43 · P32 D-14a 서버별) · VI(21 · 34 · P32 D-17 모든 세션)는 세션마다.
    await waitFor(
      () => countOf(kbPayloads, MSG.GetUserSettingsReq) === 1 && countOf(kyoboPayloads, MSG.GetUserSettingsReq) === 1,
      "두 세션 Ready 프리페치",
    );
    await flushIo(10);
    expect(countOf(kbPayloads, MSG.GetAccountStateReq)).toBe(1);
    expect(countOf(kyoboPayloads, MSG.GetAccountStateReq)).toBe(1);
    expect(countOf(kbPayloads, MSG.GetVITriggerReq)).toBe(2);
    expect(countOf(kyoboPayloads, MSG.GetVITriggerReq)).toBe(2);
    expect(countOf(kyoboPayloads, MSG.GetVIOrderListReq)).toBe(1);
    expect(countOf(kyoboPayloads, MSG.GetUserSettingsReq)).toBe(1);
  });

  it("P32 vi.set 소유 세션 — 교보 계좌 B1 의 vi.set(run:true) 은 교보 스텁으로 11 1건 · KB 11 0 · 거부 0 · 에코 vi.slot B1 (D-17)", async () => {
    await setup();
    kb.respondViSlots([{ accountNo: A1, exchange: "KRX", run: true }]);
    kyobo.respondViSlots([]);
    const { ws, inbox } = await tab();
    await waitFor(
      () => statesOf(inbox).some((f) => f.s === "ready" && (f.accounts ?? []).length === 2),
      "병합 상태 프레임(두 계좌)",
    );
    await flushIo(10);

    ws.sendRaw({ t: "vi.set", accountNo: B1, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, run: true });
    await waitFor(() => countOf(kyoboPayloads, MSG.SetVITriggerReq) === 1, "교보 11");
    await waitFor(() => inbox.some((m) => m.t === "vi.slot" && m.a === B1 && m.cfg?.run === true), "교보 에코 vi.slot");
    await flushIo(10);
    expect(countOf(kbPayloads, MSG.SetVITriggerReq)).toBe(0);
    expect(viSetsOf(kyoboPayloads).map((r) => [r.accountNo, r.exchange, r.run])).toEqual([[B1, "KRX", true]]);
    expect(rejectsOf(inbox, "vi.set")).toEqual([]);
    // KB 계좌 A1 의 KRX VI 도 그대로 가동 — 두 증권사 동시 가동(가드 없음).
    expect(hub.getViSlot(USER_A, A1, "KRX")).toMatchObject({ run: true });
    expect(hub.getViSlot(USER_A, B1, "KRX")).toMatchObject({ run: true });
  });

  it("② 교보 매핑에 없으면 교보 LoginReq 0 · KB 세션 1개만(종전과 같다)", async () => {
    kyoboMapped = false;
    await setup();
    const acquireSpy = vi.spyOn(manager, "acquireFor");
    const { inbox } = await tab();

    await waitFor(() => statesOf(inbox).some((f) => f.s === "ready"), "KB ready");
    await flushIo(10);
    expect(acquireSpy.mock.calls.map((c) => c[1])).toEqual(["KB"]);
    expect(manager.sessionsOf(USER_A).map((s) => s.serverKey)).toEqual(["KB120"]);
    expect(kyobo.sockets).toHaveLength(0);
    expect(countOf(kyoboPayloads, MSG.LoginReq)).toBe(0);
    // 단일 세션 = 그 세션 프레임 그대로(「세션 1개짜리 병합」).
    expect(statesOf(inbox).find((f) => f.s === "ready")?.accounts?.map((a) => a.accountNo)).toEqual([A1]);
  });

  it("③ KB 만 ready(교보 로그인 무응답)여도 상태 프레임 s = ready — 계좌는 Ready 세션 몫", async () => {
    await setup({ autoLogin: false });
    const { inbox } = await tab();

    await waitFor(() => statesOf(inbox).some((f) => f.s === "ready"), "병합 ready");
    expect(manager.sessionsOf(USER_A).map((s) => s.state)).toEqual(["ready", "logging_in"]);
    const last = statesOf(inbox).at(-1);
    expect(last?.s).toBe("ready");
    expect(last?.accounts?.map((a) => a.accountNo)).toEqual([A1]);
  });

  it("④ 잔고 66 — 두 증권사 계좌를 둘 다 받고, 교보 세션 결선 뒤에도 KB 계좌 캐시가 남는다(새 탭 스냅샷에 둘 다)", async () => {
    // 첫 탭은 교보 매핑 전 — KB 세션만. KB 계좌 캐시를 먼저 채운다.
    kyoboMapped = false;
    await setup();
    const first = await tab();
    await waitFor(() => statesOf(first.inbox).some((f) => f.s === "ready"), "KB ready");
    const kbSock = kb.sockets[0];
    if (kbSock === undefined) throw new Error("KB 소켓 없음");
    kb.sendFrame(kbSock, buildAccountStateFrame({ accountNo: A1, holdings: [{ isin: SAMPLE_ISIN, stockQty: 3 }] }));
    await waitFor(() => acctsOf(first.inbox).some((a) => a.a === A1), "KB 66 A1");

    // 교보 매핑이 생긴 뒤 둘째 탭 — 교보 세션이 결선된다(Pitfall 9: 같은 userId 다른 세션 = 캐시 폐기 규칙이 사라졌다).
    kyoboMapped = true;
    const second = await tab();
    await waitFor(() => manager.sessionsOf(USER_A).every((s) => s.isReady) && manager.sessionsOf(USER_A).length === 2, "두 세션 ready");
    // 둘째 탭의 인증 스냅샷에 KB A1 이 있다 — 교보 결선이 KB 캐시를 지우지 않았다.
    expect(acctsOf(second.inbox).map((a) => a.a)).toContain(A1);

    const kySock = kyobo.sockets[0];
    if (kySock === undefined) throw new Error("교보 소켓 없음");
    kyobo.sendFrame(kySock, buildAccountStateFrame({ accountNo: B1, holdings: [{ isin: SAMPLE_ISIN, stockQty: 7 }] }));
    await waitFor(
      () => acctsOf(first.inbox).some((a) => a.a === B1) && acctsOf(second.inbox).some((a) => a.a === B1),
      "교보 66 B1 — 두 탭 모두",
    );

    // hub 합집합 · 셋째 탭(재접속)의 스냅샷에 둘 다.
    expect(hub.getAccountStates(USER_A).map((s) => s.a).sort()).toEqual([A1, B1].sort());
    const third = await tab();
    await waitFor(() => acctsOf(third.inbox).length >= 2, "재접속 스냅샷");
    expect(acctsOf(third.inbox).map((a) => a.a).sort()).toEqual([A1, B1].sort());
    expect(acctsOf(third.inbox).find((a) => a.a === A1)?.hold[0]?.qty).toBe(3);
    expect(acctsOf(third.inbox).find((a) => a.a === B1)?.hold[0]?.qty).toBe(7);
    // 상태 프레임은 합집합.
    expect(statesOf(third.inbox)[0]?.accounts?.map((a) => a.accountNo)).toEqual([A1, B1]);
  });

  it("⑤ order.new — 교보 계좌 B1 은 교보 스텁으로만, KB 계좌 A1 은 KB 스텁으로만", async () => {
    await setup();
    const { ws } = await tab();
    await waitFor(() => manager.sessionsOf(USER_A).length === 2 && manager.sessionsOf(USER_A).every((s) => s.isReady), "두 세션 ready");

    ws.sendRaw(orderNew(B1, "rid-b1"));
    await waitFor(() => orderAccountsOf(kyoboPayloads).length === 1, "교보 스텁 DirectOrderReq");
    expect(orderAccountsOf(kyoboPayloads)).toEqual([B1]);
    expect(orderAccountsOf(kbPayloads)).toEqual([]);

    ws.sendRaw(orderNew(A1, "rid-a1"));
    await waitFor(() => orderAccountsOf(kbPayloads).length === 1, "KB 스텁 DirectOrderReq");
    expect(orderAccountsOf(kbPayloads)).toEqual([A1]);
    expect(orderAccountsOf(kyoboPayloads)).toEqual([B1]);
  });

  it("⑥ 탭 닫힘 → 두 세션 모두 release(유예) → 유예 만료 뒤 세션 0", async () => {
    await setup();
    const releaseSpy = vi.spyOn(manager, "release");
    const { ws, inbox } = await tab();
    await waitFor(() => statesOf(inbox).some((f) => f.s === "ready" && (f.accounts ?? []).length === 2), "병합 ready");

    await ws.close();
    sockets.splice(sockets.indexOf(ws), 1);
    await waitFor(() => releaseSpy.mock.calls.length === 2, "release 2건");
    expect(releaseSpy.mock.calls).toEqual([
      [USER_A, "KB120"],
      [USER_A, "KYOBO119"],
    ]);
    // 유예 중엔 세션이 산다(새로고침 왕복 흡수 · D-15).
    expect(manager.sessionsOf(USER_A)).toHaveLength(2);
    vi.advanceTimersByTime(SESSION_GRACE_MS + 1);
    await flushIo();
    expect(manager.sessionsOf(USER_A)).toHaveLength(0);
  });

  describe("P32 42 지정 서버 · replay (D-14a)", () => {
    /** 새 웹 14값(범위 안). */
    const S = {
      preBuyAmount: 5000,
      addBuyAmount: 3000,
      postBuyAmount: 2000,
      postBuyMaxCount: 4,
      postBuyFloorQty: 0,
      postBuyReboundPct: 25,
      sellQtyTrackRatio: 40,
      autoSellPeriodSec: 3,
      auctionSellRatioPct: 20,
      autoSellRatioDefaultPct: 10,
      autoSellMethodDefault: 3,
      postBuyFloorAmount: 84,
      preBuyWatchAmount: 50,
      preBuyAutoAddBuy: true,
    };
    /** 구 탭(Phase 31 이전) 11값 — 후매수 최소 · 선매수 2필드 없음. */
    const { postBuyFloorAmount: _f, preBuyWatchAmount: _w, preBuyAutoAddBuy: _a, ...LEGACY } = S;

    function settingsReqsOf(payloads: Buffer[]): NonNullable<ReturnType<typeof readSetUserSettingsRequest>>[] {
      return payloads
        .map((p) => readSetUserSettingsRequest(p))
        .filter((r): r is NonNullable<typeof r> => r !== null);
    }

    function userSettingsOf(inbox: RelayOutbound[]): Extract<RelayOutbound, { t: "user.settings" }>[] {
      return inbox.filter((m): m is Extract<RelayOutbound, { t: "user.settings" }> => m.t === "user.settings");
    }

    async function bothReadyTab(): Promise<{ ws: TestWs; inbox: RelayOutbound[] }> {
      const t = await tab();
      await waitFor(
        () => manager.sessionsOf(USER_A).length === 2 && manager.sessionsOf(USER_A).every((x) => x.isReady),
        "KB · 교보 세션 ready",
      );
      await waitFor(
        () => countOf(kbPayloads, MSG.GetUserSettingsReq) >= 1 && countOf(kyoboPayloads, MSG.GetUserSettingsReq) >= 1,
        "두 세션 43",
      );
      await flushIo(10);
      return t;
    }

    /** 두 스텁이 각자 84 를 민다(KB 먼저) — hub 소유 키 캐시가 찰 때까지. */
    async function push84(kbInput: Record<string, unknown>, kyoboInput: Record<string, unknown>): Promise<void> {
      const kbSock = kb.sockets[0];
      const kySock = kyobo.sockets[0];
      if (kbSock === undefined || kySock === undefined) throw new Error("게이트웨이 소켓 없음");
      kb.sendUserSettings(kbSock, kbInput);
      kyobo.sendUserSettings(kySock, kyoboInput);
      await waitFor(
        () => hub.getUserSettings(USER_A, "KB120") !== undefined && hub.getUserSettings(USER_A, "KYOBO119") !== undefined,
        "두 서버 84 캐시",
      );
    }

    it("인증 replay — 서버마다 user.settings 1프레임 · primary(KB120) 것이 마지막(RESEARCH A3) · 값 · serverKey 각각", async () => {
      await setup();
      await bothReadyTab();
      await push84({ present: true, preBuyAmount: 1000 }, { present: true, preBuyAmount: 2000 });

      const second = await tab();
      await waitFor(() => second.inbox.some((m) => m.t === "vi.list"), "둘째 탭 스냅샷");
      await flushIo(20);

      expect(userSettingsOf(second.inbox).map((m) => [m.serverKey, m.preBuyAmount])).toEqual([
        ["KYOBO119", 2000],
        ["KB120", 1000],
      ]);
    });

    it("42 serverKey KYOBO119 → 교보 스텁으로만 1건 · KB 0바이트 · serverKey 부재 → primary(KB) 로만 1건", async () => {
      await setup();
      const { ws, inbox } = await bothReadyTab();

      ws.sendRaw({ t: "user.settings.set", serverKey: "KYOBO119", s: S });
      await waitFor(() => countOf(kyoboPayloads, MSG.SetUserSettingsReq) === 1, "교보 42");
      await flushIo(20);
      expect(countOf(kbPayloads, MSG.SetUserSettingsReq)).toBe(0);
      expect(settingsReqsOf(kyoboPayloads)[0]).toMatchObject({ preBuyAmount: 5000, postBuyFloorAmount: 84 });

      ws.sendRaw({ t: "user.settings.set", s: S });
      await waitFor(() => countOf(kbPayloads, MSG.SetUserSettingsReq) === 1, "KB 42(구 탭 — primary)");
      await flushIo(20);
      expect(countOf(kyoboPayloads, MSG.SetUserSettingsReq)).toBe(1);
      expect(inbox.filter((m) => m.t === "msg")).toEqual([]);
      expect(ws.closeInfo).toBeNull();
    });

    it("지정 서버(KYOBO119) 세션 미준비 → primary 로 떨어뜨리지 않는다 — 거부 프레임 1건(USER_SETTINGS_SERVER_GONE_TEXT) · 두 스텁 42 0바이트 · 소켓 유지", async () => {
      await setup({ autoLogin: false });
      const { ws, inbox } = await tab();
      await waitFor(() => statesOf(inbox).some((f) => f.s === "ready"), "KB ready");
      await flushIo(10);
      expect(manager.sessionsOf(USER_A).find((x) => x.serverKey === "KYOBO119")?.isReady).toBe(false);

      ws.sendRaw({ t: "user.settings.set", serverKey: "KYOBO119", s: S });
      await waitFor(() => rejectsOf(inbox, "user.settings.set").length === 1, "거부 프레임");
      await flushIo(20);

      expect(countOf(kbPayloads, MSG.SetUserSettingsReq)).toBe(0);
      expect(countOf(kyoboPayloads, MSG.SetUserSettingsReq)).toBe(0);
      expect(rejectsOf(inbox, "user.settings.set")[0]).toMatchObject({ t: "msg", lv: "ERROR", m: USER_SETTINGS_SERVER_GONE_TEXT });
      expect(ws.closeInfo).toBeNull();
    });

    it("구 탭 되싣기(최소 없음) + serverKey KYOBO119 → 교보 84 의 금액(500) · KB 84(300) 로 채우지 않는다", async () => {
      await setup();
      const { ws } = await bothReadyTab();
      await push84({ present: true, postBuyFloorAmount: 300 }, { present: true, postBuyFloorAmount: 500 });

      ws.sendRaw({ t: "user.settings.set", serverKey: "KYOBO119", s: LEGACY });
      await waitFor(() => countOf(kyoboPayloads, MSG.SetUserSettingsReq) === 1, "교보 42");
      await flushIo(20);

      expect(settingsReqsOf(kyoboPayloads)[0]?.postBuyFloorAmount).toBe(500);
      expect(countOf(kbPayloads, MSG.SetUserSettingsReq)).toBe(0);
    });

    it("구 탭 되싣기 + serverKey KYOBO119 · 교보 84 없음(KB 84 만 있음) → 기존 FLOOR_UNKNOWN 거부 · 두 스텁 42 0바이트", async () => {
      await setup();
      const { ws, inbox } = await bothReadyTab();
      const kbSock = kb.sockets[0];
      if (kbSock === undefined) throw new Error("KB 소켓 없음");
      kb.sendUserSettings(kbSock, { present: true, postBuyFloorAmount: 300 });
      await waitFor(() => hub.getUserSettings(USER_A, "KB120") !== undefined, "KB 84 캐시");
      expect(hub.getUserSettings(USER_A, "KYOBO119")).toBeUndefined();

      ws.sendRaw({ t: "user.settings.set", serverKey: "KYOBO119", s: LEGACY });
      await waitFor(() => rejectsOf(inbox, "user.settings.set").length === 1, "거부 프레임");
      await flushIo(20);

      expect(rejectsOf(inbox, "user.settings.set")[0]).toMatchObject({ m: USER_SETTINGS_FLOOR_UNKNOWN_TEXT });
      expect(countOf(kyoboPayloads, MSG.SetUserSettingsReq)).toBe(0);
      expect(countOf(kbPayloads, MSG.SetUserSettingsReq)).toBe(0);
      expect(ws.closeInfo).toBeNull();
    });
  });

  it("N-01 (29-54) 운영 보존 — KB120 + KYOBO119 사용자의 전부 정지는 오늘과 같다: KB 스텁 빈 키 14 = 1 · 교보 스텁 14 = 0 · strategies.disabled 1건 { count 1 } · msg 0", async () => {
    await setup();
    // 두 스텁 모두 14 를 처리한다(교보로 갔다면 count 가 늘어 드러난다).
    kb.respondLimitChaserList([{ isin: SAMPLE_ISIN, accountNo: A1 }]);
    kyobo.respondLimitChaserList([{ isin: SAMPLE_ISIN, accountNo: B1 }]);
    kb.handleDisableStrategies({});
    kyobo.handleDisableStrategies({});
    const { ws, inbox } = await tab();
    await waitFor(
      () => manager.sessionsOf(USER_A).length === 2 && manager.sessionsOf(USER_A).every((s) => s.isReady),
      "KB · 교보 세션 ready",
    );
    await flushIo(10);
    const from = inbox.length;
    const since = (): RelayOutbound[] => inbox.slice(from);

    ws.sendRaw({ t: "strategies.disable" });
    await waitFor(() => disabledOf(since()).length === 1, "strategies.disabled");
    await flushIo(20);
    expect(allStopsOf(kbPayloads)).toBe(1);
    expect(countOf(kyoboPayloads, MSG.DisableStrategiesReq)).toBe(0);
    expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 1, viDisabled: false }]);
    expect(since().filter((m) => m.t === "msg")).toEqual([]);
  });
});

/**
 * Phase 29-35 (G-1 ④) — 같은 증권사 두 서버 세션 hub 공존 · 계좌 소유 필터.
 *
 * 레지스트리 KB120(KB 기본) · KB121(enabled) 두 스텁. 두 서버 users.toml(매핑) 모두에 계좌 A · B 가 있고 A 는 KB121 로 지정(B 는
 * 기본 KB120). 운영 결선 모양 그대로 — `createOrderServerRouting` 의 `serversFor` · `ownerOf` 를 `WsFanout` · `SessionManager` 에 준다.
 */
describe("WsFanout — G-1 같은 증권사 두 서버 · 계좌 프레임은 소유 서버 세션에서만 (29-35)", () => {
  const ALL_STOP_COLLECT_MS = 300;
  const A = "1234567801";
  const B = "1234567802";
  let kb120: FakeGateway;
  let kb121: FakeGateway;
  let p120: Buffer[];
  let p121: Buffer[];
  let server: http.Server;
  let port: number;
  let hub: SubscriptionHub;
  let manager: SessionManager;
  let fanout: WsFanout;
  let rows: DmaServerRow[];
  /** 계좌 → 지정 서버 키(가변 — 지정 변경 시나리오). 기본: A → KB121. */
  let chosen: Map<string, string>;
  const sockets: TestWs[] = [];

  function row(key: string, gwPort: number, isOrderServer: boolean, sortOrder: number): DmaServerRow {
    return { key, broker: "KB", host: "127.0.0.1", port: gwPort, enabled: true, isOrderServer, isQuotePrimary: false, sortOrder };
  }

  function lcSnapsOf(inbox: RelayOutbound[]): RelayLimitChaserSnapMsg[] {
    return inbox.filter((m): m is RelayLimitChaserSnapMsg => m.t === "lc.snap");
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    resetDroppedEnvelopeCount();
    const accounts = [
      { accountNo: A, name: "계좌A" },
      { accountNo: B, name: "계좌B" },
    ];
    kb120 = await startFakeGateway({ autoLogin: true, loginResp: { success: true, accounts } });
    kb121 = await startFakeGateway({ autoLogin: true, loginResp: { success: true, accounts } });
    p120 = [];
    p121 = [];
    kb120.onFrame((_t, payload) => p120.push(Buffer.from(payload)));
    kb121.onFrame((_t, payload) => p121.push(Buffer.from(payload)));
    rows = [row("KB120", kb120.port, true, 1), row("KB121", kb121.port, false, 2)];
    chosen = new Map([[A, "KB121"]]);
    const registry = {
      get: (key: string) => rows.find((r) => r.key === key),
      enabled: () => rows.filter((r) => r.enabled),
      orderServerOf: (broker: string) => rows.find((r) => r.broker === broker && r.isOrderServer && r.enabled),
    };
    const routing = createOrderServerRouting({
      loaded: () => true,
      chosenOf: (_dma, _broker, acct) => chosen.get(acct),
      registry,
      accountsOf: (serverKey, dma) =>
        dma === CREDS.dmaUserId && (serverKey === "KB120" || serverKey === "KB121") ? new Set([A, B]) : undefined,
    });
    // 29-35 — primary 선호 = KB 기본 주문 서버(운영 index 와 같은 주입을 SessionManager · hub 둘 다에).
    const preferredPrimaryServerKey = (): string | undefined => registry.orderServerOf("KB")?.key;
    manager = new SessionManager({
      host: "127.0.0.1",
      port: 1,
      broker: "KB",
      ownerOf: routing.ownerOf,
      preferredPrimaryServerKey,
    });
    // 29-54 — 「전부 정지」 집계 시한을 짧게(가짜 타이머 — 부분 실패 케이스만 시한까지 민다).
    hub = new SubscriptionHub({ preferredPrimaryServerKey, allStopCollectMs: ALL_STOP_COLLECT_MS });
    server = http.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as AddressInfo).port;
    fanout = new WsFanout({
      server,
      supabase: supabaseStub(),
      sessions: manager,
      hub,
      credKey: randomBytes(32).toString("base64"),
      credentials: (userId) => Promise.resolve(userId === USER_A ? CREDS : null),
      serversFor: routing.serversFor,
      path: "/ws",
      symbols: SYMBOLS,
    });
  });

  afterEach(async () => {
    for (const ws of sockets.splice(0)) await ws.close();
    await fanout?.close();
    await manager?.closeAll();
    hub?.closeAll();
    await new Promise<void>((r) => server.close(() => r()));
    await kb120.close();
    await kb121.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function tab(): Promise<{ ws: TestWs; inbox: RelayOutbound[] }> {
    const ws = await connectWs(port, "/ws");
    sockets.push(ws);
    const inbox: RelayOutbound[] = [];
    ws.raw.on("message", (data) => inbox.push(JSON.parse(data.toString()) as RelayOutbound));
    ws.sendAuth("token-a");
    await waitFor(() => statesOf(inbox).length > 0, "인증 상태 프레임");
    return { ws, inbox };
  }

  async function bothReady(): Promise<void> {
    await waitFor(
      () => manager.sessionsOf(USER_A).length === 2 && manager.sessionsOf(USER_A).every((s) => s.isReady),
      "KB120 · KB121 세션 ready",
    );
    await flushIo(10);
  }

  it("같은 증권사 두 서버 · A 프레임은 KB121 것만 브라우저로 — KB120 의 A 66 · 64 항목은 0 · B 는 KB120 것만", async () => {
    const { inbox } = await tab();
    await bothReady();
    // hub 에 두 세션이 함께 결선돼 있다(옛 D-10 대체 규칙이면 KB121 이 KB120 을 떼어 냈다).
    expect(hub.stats().sessionCount).toBe(2);
    const s120 = kb120.sockets[0];
    const s121 = kb121.sockets[0];
    if (s120 === undefined || s121 === undefined) throw new Error("스텁 소켓 없음");
    const from = inbox.length;
    const sinceAuth = (): RelayOutbound[] => inbox.slice(from);

    // KB120(A 의 주문 서버 아님)이 A 잔고 · A/B 섞인 64 를 보낸 뒤 B 잔고(표지)를 보낸다.
    kb120.sendFrame(s120, buildAccountStateFrame({ accountNo: A, holdings: [{ isin: SAMPLE_ISIN, stockQty: 99 }] }));
    kb120.sendFrame(
      s120,
      buildLimitChaserListRespFrame([
        { isin: SAMPLE_ISIN, accountNo: A },
        { isin: SAMPLE_ISIN, accountNo: B },
      ]),
    );
    kb120.sendFrame(s120, buildAccountStateFrame({ accountNo: B, holdings: [{ isin: SAMPLE_ISIN, stockQty: 1 }] }));
    await waitFor(() => acctsOf(sinceAuth()).some((a) => a.a === B), "KB120 66 B");
    expect(acctsOf(sinceAuth()).map((a) => [a.a, a.hold[0]?.qty])).toEqual([[B, 1]]);
    expect(lcSnapsOf(sinceAuth()).at(-1)?.items.map((i) => i.accountNo)).toEqual([B]);

    // KB121(A 의 주문 서버)의 A 는 가고, KB121 의 B 는 버린다.
    kb121.sendFrame(s121, buildAccountStateFrame({ accountNo: B, holdings: [{ isin: SAMPLE_ISIN, stockQty: 77 }] }));
    kb121.sendFrame(s121, buildAccountStateFrame({ accountNo: A, holdings: [{ isin: SAMPLE_ISIN, stockQty: 5 }] }));
    await waitFor(() => acctsOf(sinceAuth()).some((a) => a.a === A), "KB121 66 A");
    expect(acctsOf(sinceAuth()).map((a) => [a.a, a.hold[0]?.qty])).toEqual([
      [B, 1],
      [A, 5],
    ]);

    // 캐시도 소유 서버 몫만 — 새 탭 스냅샷에 A=5(KB121) · B=1(KB120) 각 1건.
    const second = await tab();
    await waitFor(() => acctsOf(second.inbox).length >= 2, "재접속 스냅샷");
    expect(
      acctsOf(second.inbox)
        .map((a) => [a.a, a.hold[0]?.qty])
        .sort(),
    ).toEqual([
      [A, 5],
      [B, 1],
    ]);
    expect(hub.getLimitChasers(USER_A).map((i) => i.accountNo)).toEqual([B]);
  });

  it("생성 순서와 무관하게 primary = KB 기본 주문 서버 세션 — KB121 을 먼저 만들어도 SessionManager · hub · 병합 상태 프레임이 모두 KB120", async () => {
    // KB121 세션을 먼저 만든다(SessionManager 생성 순서 KB121 → KB120).
    const pre = manager.acquireOn(
      USER_A,
      { serverKey: "KB121", host: "127.0.0.1", port: kb121.port, broker: "KB" },
      CREDS,
    );
    await waitFor(() => pre.isReady, "KB121 선행 세션 ready");
    const { inbox } = await tab();
    await bothReady();
    expect(manager.sessionsOf(USER_A).map((s) => s.serverKey)).toEqual(["KB121", "KB120"]);

    // ① SessionManager — 사용자 단위 명령 세션.
    expect(manager.primaryOf(USER_A)?.serverKey).toBe("KB120");
    // ② hub — 43(사용자 설정)은 KB120 으로만. 21 · 34 는 모든 세션이 VI 원천이다(P32 D-17) — 단 이 시나리오의 KB121 은
    //    hub 결선 전에 이미 Ready 라 hub Ready 프리페치가 없다(그 세션 몫 21 수는 아래 트레이서가 본다).
    await waitFor(() => countOf(p120, MSG.GetUserSettingsReq) === 1, "KB120 사용자 단위 프리페치");
    await flushIo(10);
    expect(countOf(p120, MSG.GetVITriggerReq)).toBe(2);
    expect(countOf(p121, MSG.GetUserSettingsReq)).toBe(0);
    // ③ 병합 상태 프레임 — primary(KB120) 소유 계좌(B)가 먼저.
    const merged = statesOf(inbox).filter((f) => f.s === "ready" && (f.accounts ?? []).length === 2).at(-1);
    expect(merged?.accounts?.map((a) => a.accountNo)).toEqual([B, A]);

    // VI 61 — 소유 뷰 안이면 그 세션 슬롯(KB121 의 A · KB120 의 B) · 소유 뷰 밖(KB121 의 B)은 0.
    const s120 = kb120.sockets[0];
    const s121 = kb121.sockets[0];
    if (s120 === undefined || s121 === undefined) throw new Error("스텁 소켓 없음");
    const from = inbox.length;
    kb121.sendFrame(s121, buildSetVITriggerRespFrame({ accountNo: B, exchange: "KRX", run: true }));
    kb121.sendFrame(s121, buildSetVITriggerRespFrame({ accountNo: A, exchange: "NXT" }));
    kb120.sendFrame(s120, buildSetVITriggerRespFrame({ accountNo: B, exchange: "KRX" }));
    await waitFor(() => vis(inbox.slice(from)).length >= 2, "KB121 · KB120 61");
    await flushIo(10);
    expect(vis(inbox.slice(from)).map((m) => [m.a, m.x, m.cfg?.accountNo])).toEqual([
      [A, "NXT", A],
      [B, "KRX", B],
    ]);
  });

  it("GC-05 (29-51 → P32 D-17) 트레이서 — vi.set(A) 는 계좌 소유 KB121 세션으로 · KB121 61 에코 → 브라우저 vi.slot A|KRX · 두 세션 각각 21 KRX · NXT · vi.set(B, NXT) 는 KB120", async () => {
    // 스텁은 거래소별 모드 — 21 은 그 슬롯(미등록 = 빈 61), 11 은 저장 뒤 61 에코(서버 Set 에코 흉내).
    for (const g of [kb120, kb121]) {
      g.respondViTriggerFor("KRX", null);
      g.respondViTriggerFor("NXT", null);
    }
    const { ws, inbox } = await tab();
    await bothReady();

    // VI 원천 = 사용자의 모든 결선 세션 — 두 세션 모두 21(KRX → NXT).
    await waitFor(
      () => countOf(p120, MSG.GetVITriggerReq) === 2 && countOf(p121, MSG.GetVITriggerReq) === 2,
      "두 KB 세션 Ready 21",
    );
    expect(viGetsOf(p120)).toEqual(["KRX", "NXT"]);
    expect(viGetsOf(p121)).toEqual(["KRX", "NXT"]);
    // 두 세션 모두 미등록으로 답했다 → 그 세션 소유 계좌 슬롯마다 null 이 브라우저로(A · B × KRX · NXT).
    await waitFor(() => vis(inbox).filter((m) => m.cfg === null).length === 4, "슬롯별 미등록");

    const from = inbox.length;
    const since = (): RelayOutbound[] => inbox.slice(from);
    ws.sendRaw({ t: "vi.set", accountNo: A, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, run: true });
    await waitFor(() => countOf(p121, MSG.SetVITriggerReq) === 1, "KB121 11");
    await waitFor(() => vis(since()).some((m) => m.a === A && m.x === "KRX" && m.cfg?.accountNo === A), "브라우저 vi.slot A|KRX");
    await flushIo(10);
    expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
    expect(rejectsOf(since(), "vi.set")).toEqual([]);
    expect(vis(since()).map((m) => [m.a, m.x, m.cfg?.run])).toEqual([[A, "KRX", true]]);
    expect(hub.getViSlot(USER_A, A, "KRX")).toMatchObject({ accountNo: A, run: true });

    // B(KB120 소유)의 VI 는 종전대로 KB120 으로.
    ws.sendRaw({ t: "vi.set", accountNo: B, exchange: "NXT", orderAmountKrw: 3_000_000, checkRate: 20, run: false });
    await waitFor(() => countOf(p120, MSG.SetVITriggerReq) === 1, "KB120 11");
    await waitFor(() => vis(since()).some((m) => m.a === B && m.x === "NXT" && m.cfg?.accountNo === B), "브라우저 vi.slot B|NXT");
    expect(countOf(p121, MSG.SetVITriggerReq)).toBe(1);
    expect(rejectsOf(since(), "vi.set")).toEqual([]);
  });

  it("소유 계좌 0 세션은 병합 상태 프레임의 any-ready · accounts 에 기여하지 않는다 — KB120 이 ready 여도 계좌가 전부 KB121 이면 s 는 KB121 상태", async () => {
    const { inbox } = await tab();
    await bothReady();
    // B 도 KB121 로 지정 — KB120 은 두 계좌를 선언했지만 소유 0 이 된다(재로그인 없이 소유 뷰가 따라간다).
    chosen.set(B, "KB121");
    const k120 = manager.sessionsOf(USER_A).find((s) => s.serverKey === "KB120");
    expect(k120?.allowedAccounts).toEqual([]);
    expect(k120?.isReady).toBe(true);

    // KB121 회선이 끊긴다 → 그 세션 상태 이벤트가 병합 상태 프레임을 보낸다.
    const from = inbox.length;
    const s121 = kb121.sockets[0];
    if (s121 === undefined) throw new Error("KB121 소켓 없음");
    s121.destroy();
    await waitFor(() => statesOf(inbox.slice(from)).length > 0, "KB121 끊김 상태 프레임");
    const last = statesOf(inbox.slice(from)).at(-1);
    // 소유 0 인 KB120 의 ready 가 화면을 「연결됨」 으로 덮지 않는다.
    expect(last?.s).toBe("reconnecting");
    expect(last?.accounts?.map((a) => a.accountNo).sort()).toEqual([A, B].sort());
  });

  /** 두 스텁이 받은 11 을 도착 순서대로 한 줄에 쌓는다(서버 키 · 계좌 · run). */
  function viSetLog(): { log: [string, string, boolean][] } {
    const out: { log: [string, string, boolean][] } = { log: [] };
    kb120.onFrame((t, payload) => {
      const r = readViSetRequest(t, Buffer.from(payload));
      if (r !== null) out.log.push(["KB120", r.accountNo, r.run]);
    });
    kb121.onFrame((t, payload) => {
      const r = readViSetRequest(t, Buffer.from(payload));
      if (r !== null) out.log.push(["KB121", r.accountNo, r.run]);
    });
    return out;
  }

  /** 인증 · 두 세션 Ready 뒤 KB120 의 KRX 칸에 켜진 B(가동 중)를 심는다(61 에코). 스텁은 기본 모드(21 = 빈 61 · 11 은 기록만). */
  async function withRunningBOnKb120(): Promise<{ ws: TestWs; inbox: RelayOutbound[]; s120: NonNullable<(typeof kb120.sockets)[0]>; s121: NonNullable<(typeof kb121.sockets)[0]> }> {
    const { ws, inbox } = await tab();
    await bothReady();
    const s120 = kb120.sockets[0];
    const s121 = kb121.sockets[0];
    if (s120 === undefined || s121 === undefined) throw new Error("스텁 소켓 없음");
    kb120.sendFrame(s120, buildSetVITriggerRespFrame({ accountNo: B, exchange: "KRX", run: true, orderAmountKrw: 7_000_000n, checkRate: 22 }));
    await waitFor(() => vis(inbox).some((m) => m.a === B && m.x === "KRX" && m.cfg?.run === true), "KB120 KRX 켜진 B");
    return { ws, inbox, s120, s121 };
  }

  // 29-51 의 「GC-05 가드 — 다른 서버의 켜진 VI 를 먼저 끈다」 는 P32 D-17 로 없어졌다 — 반대 단언(11 이 소유 세션 하나뿐 · 두 슬롯 모두
  // run 유지)은 아래 「P32 vi.set 소유 세션 · 가드 없음 (D-17)」 이 본다.

  it("GC-05 가드 없음 — run:false 로 보내는 vi.set 은 다른 세션에 11 을 보내지 않는다", async () => {
    const { ws } = await withRunningBOnKb120();
    ws.sendRaw({ t: "vi.set", accountNo: A, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, run: false });
    await waitFor(() => countOf(p121, MSG.SetVITriggerReq) === 1, "KB121 11");
    await flushIo(10);
    expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
  });

  it("GC-05 가드 없음 — 같은 세션(B 도 KB121 소유)의 켜진 VI 는 서버가 슬롯을 갈아 끼운다 · 다른 세션 송신 0", async () => {
    const { ws, inbox } = await tab();
    await bothReady();
    // B 도 KB121 로 지정 — 재로그인 없이 소유 뷰가 따라간다(KB120 은 소유 0 · 세션은 남는다).
    chosen.set(B, "KB121");
    const s121 = kb121.sockets[0];
    if (s121 === undefined) throw new Error("KB121 소켓 없음");
    kb121.sendFrame(s121, buildSetVITriggerRespFrame({ accountNo: B, exchange: "KRX", run: true }));
    await waitFor(() => vis(inbox).some((m) => m.a === B && m.x === "KRX" && m.cfg?.accountNo === B), "KB121 KRX 켜진 B");

    ws.sendRaw({ t: "vi.set", accountNo: A, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, run: true });
    await waitFor(() => countOf(p121, MSG.SetVITriggerReq) === 1, "KB121 11");
    await flushIo(10);
    expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
    expect(viSetsOf(p121).map((r) => [r.accountNo, r.run])).toEqual([[A, true]]);
  });

  it("GC-05 vi.confirm — 그 주문번호가 든 VI 주문 추적의 소유 세션(KB121)으로 · 모르는 주문번호는 primary(KB120 · 종전)", async () => {
    const { ws, inbox } = await tab();
    await bothReady();
    const s120 = kb120.sockets[0];
    const s121 = kb121.sockets[0];
    if (s120 === undefined || s121 === undefined) throw new Error("스텁 소켓 없음");
    kb120.sendFrame(s120, buildViOrderListFrame([{ orderNo: "O1", accountNo: B }], true));
    kb121.sendFrame(s121, buildViOrderListFrame([{ orderNo: "O2", accountNo: A }], true));
    await waitFor(
      () => inbox.some((m) => m.t === "vi.list" && m.items.some((i) => i.orderNo === "O2")),
      "KB121 72 O2",
    );

    ws.sendRaw({ t: "vi.confirm", orderNo: "O2", confirmed: true });
    await waitFor(() => viConfirmsOf(p121).length === 1, "KB121 33");
    expect(viConfirmsOf(p120)).toEqual([]);

    ws.sendRaw({ t: "vi.confirm", orderNo: "O9", confirmed: true });
    await waitFor(() => viConfirmsOf(p120).length === 1, "KB120 33(모르는 주문번호)");
    expect(viConfirmsOf(p120)).toEqual(["O9"]);
    expect(viConfirmsOf(p121)).toEqual(["O2"]);
  });

  /** KB120 에 B 상따 · KB121 에 A 상따를 심고 두 스텁 모두 14 를 처리하게 한다(29-54 · N-01). */
  function seedAllStop(): void {
    kb120.respondLimitChaserList([{ isin: SAMPLE_ISIN, accountNo: B }]);
    kb121.respondLimitChaserList([{ isin: SAMPLE_ISIN, accountNo: A }]);
    kb120.handleDisableStrategies({});
    kb121.handleDisableStrategies({});
  }

  it("N-01 (29-54) 트레이서 — 전부 정지(빈 키)는 KB120 · KB121 두 세션에 빈 키 14 각 1 · 브라우저 strategies.disabled 정확히 1건 { count 2 } · 두 서버 lc 에코(A · B) 뒤 · msg 0", async () => {
    seedAllStop();
    const { ws, inbox } = await tab();
    await bothReady();
    const from = inbox.length;
    const since = (): RelayOutbound[] => inbox.slice(from);

    ws.sendRaw({ t: "strategies.disable" });
    await waitFor(() => allStopsOf(p120) === 1 && disabledOf(since()).length >= 1, "KB120 14 · strategies.disabled");
    await flushIo(20);
    // KB121 로 지정한 계좌 A 의 전략도 멈춘다 — 오늘은 primary(KB120) 하나로만 갔다(N-01).
    expect(allStopsOf(p121)).toBe(1);
    expect(allStopsOf(p120)).toBe(1);
    expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 2, viDisabled: false }]);
    // 완료 신호는 두 서버의 60 에코 뒤다 — 웹 in-flight 창의 「전부 정지 때문에 꺼짐」 귀속이 KB121 에코까지 덮는다.
    const frames = since();
    const at = frames.findIndex((m) => m.t === "strategies.disabled");
    const echoA = frames.findIndex((m) => m.t === "lc" && m.item.accountNo === A);
    const echoB = frames.findIndex((m) => m.t === "lc" && m.item.accountNo === B);
    expect(echoA).toBeGreaterThanOrEqual(0);
    expect(echoB).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(Math.max(echoA, echoB));
    expect(frames.filter((m) => m.t === "msg")).toEqual([]);
  });

  it("N-01 (29-54) 부분 실패 — KB121 65 없음 → 시한 뒤 strategies.disabled 1건(KB120 count) · 요청 탭 msg ERROR 1건 kind strategies.disable · 문구에 KB121", async () => {
    seedAllStop();
    kb121.handleDisableStrategies({ respond65: false });
    const { ws, inbox } = await tab();
    await bothReady();
    const from = inbox.length;
    const since = (): RelayOutbound[] => inbox.slice(from);

    ws.sendRaw({ t: "strategies.disable" });
    await waitFor(
      () => allStopsOf(p120) === 1 && allStopsOf(p121) === 1 && since().some((m) => m.t === "lc" && m.item.accountNo === A),
      "두 서버 14 · KB121 에코",
    );
    await flushIo(20);
    expect(disabledOf(since())).toEqual([]);
    vi.advanceTimersByTime(ALL_STOP_COLLECT_MS);
    await waitFor(() => rejectsOf(since(), "strategies.disable").length === 1, "부분 실패 ERROR");
    await flushIo(10);
    expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 1, viDisabled: false }]);
    const rejects = rejectsOf(since(), "strategies.disable");
    expect(rejects).toHaveLength(1);
    expect(rejects[0]).toMatchObject({ t: "msg", lv: "ERROR", kind: "strategies.disable" });
    expect(rejects[0]?.t === "msg" ? rejects[0].m : "").toContain("KB121");
    expect(rejects[0]?.t === "msg" ? rejects[0].m : "").not.toContain("KB120");
  });

  it("N-01 (29-54) KB121 미준비(로그인 무응답) → KB121 14 0 · KB120 정상 1건 · 같은 ERROR(KB121)", async () => {
    seedAllStop();
    kb121.silenceLogin();
    const { ws, inbox } = await tab();
    await waitFor(
      () =>
        manager.sessionsOf(USER_A).length === 2 &&
        manager.sessionsOf(USER_A).find((s) => s.serverKey === "KB120")?.isReady === true,
      "KB120 ready · KB121 로그인 중",
    );
    await flushIo(10);
    expect(manager.sessionsOf(USER_A).find((s) => s.serverKey === "KB121")?.isReady).toBe(false);
    const from = inbox.length;
    const since = (): RelayOutbound[] => inbox.slice(from);

    ws.sendRaw({ t: "strategies.disable" });
    await waitFor(() => disabledOf(since()).length === 1 && rejectsOf(since(), "strategies.disable").length === 1, "1건 · ERROR");
    await flushIo(10);
    expect(allStopsOf(p120)).toBe(1);
    expect(countOf(p121, MSG.DisableStrategiesReq)).toBe(0);
    expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 1, viDisabled: false }]);
    const reject = rejectsOf(since(), "strategies.disable")[0];
    expect(reject?.t === "msg" ? reject.m : "").toContain("KB121");
  });

  describe("P32 vi.set 소유 세션 · 가드 없음 (D-17)", () => {
    function slotsOf(inbox: RelayOutbound[]): Extract<RelayOutbound, { t: "vi.slot" }>[] {
      return inbox.filter((m): m is Extract<RelayOutbound, { t: "vi.slot" }> => m.t === "vi.slot");
    }

    it("KB120 에 KRX 켜진 B 인 채 vi.set(A, KRX, run:true) → KB121 에 11{A} 하나뿐 · KB120 11 0 · 두 슬롯 모두 run 유지", async () => {
      for (const g of [kb120, kb121]) g.respondViSlots([]);
      const { ws, inbox } = await tab();
      await bothReady();
      const s120 = kb120.sockets[0];
      if (s120 === undefined) throw new Error("KB120 소켓 없음");
      kb120.sendFrame(s120, buildSetVITriggerRespFrame({ accountNo: B, exchange: "KRX", run: true, orderAmountKrw: 7_000_000n }));
      await waitFor(() => slotsOf(inbox).some((m) => m.a === B && m.x === "KRX" && m.cfg?.run === true), "KB120 KRX 켜진 B");

      ws.sendRaw({ t: "vi.set", accountNo: A, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, run: true });
      await waitFor(() => countOf(p121, MSG.SetVITriggerReq) === 1, "KB121 11");
      await waitFor(() => slotsOf(inbox).some((m) => m.a === A && m.x === "KRX" && m.cfg?.run === true), "A 에코");
      await flushIo(10);
      // 서버 간 거래소당 1건 가드가 없다 — 다른 서버 VI 를 먼저 끄는 11 이 나가지 않는다.
      expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
      expect(viSetsOf(p121).map((r) => [r.accountNo, r.run])).toEqual([[A, true]]);
      expect(hub.getViSlot(USER_A, A, "KRX")).toMatchObject({ run: true });
      expect(hub.getViSlot(USER_A, B, "KRX")).toMatchObject({ run: true, orderAmountKrw: 7_000_000 });
      expect(rejectsOf(inbox, "vi.set")).toEqual([]);
    });
  });

  describe("P32 계좌 끄기 다세션 (G-1 · D-09 보정)", () => {
    const OTHER = "KR7000660001";
    const VI_A = { accountNo: A, exchange: "KRX" as const, orderAmountKrw: 5_000_000n, checkRate: 25, run: true };

    /** 그 페이로드들 중 14 의 키(빈 키 포함). */
    function disableKeysOf(payloads: Buffer[]): string[] {
      return payloads
        .map((p) => readDisableStrategiesKey(envOf(p).msgType(), p))
        .filter((k): k is string => k !== null);
    }

    /**
     * KB121(A 소유)에 A 켜진 상따 `aOn` 건 · KB120(B 소유)에 B 켜진 상따 1건 · 두 스텁 14 처리 · 거래소별 VI 모드(11 → 61 에코).
     * `viA` 면 KB121 KRX 칸에 가동 중인 A 의 VI.
     */
    function seed(aOn: number, viA: boolean): void {
      const aItems = [
        { isin: SAMPLE_ISIN, accountNo: A, buyEnabled: true },
        { isin: OTHER, accountNo: A, exchange: "NXT", sellEnabled: true },
      ].slice(0, aOn);
      kb121.respondLimitChaserList(aItems);
      kb120.respondLimitChaserList([{ isin: SAMPLE_ISIN, accountNo: B, buyEnabled: true }]);
      kb120.handleDisableStrategies({});
      kb121.handleDisableStrategies({});
      kb120.respondViTriggerFor("KRX", null);
      kb120.respondViTriggerFor("NXT", null);
      kb121.respondViTriggerFor("KRX", viA ? VI_A : null);
      kb121.respondViTriggerFor("NXT", null);
    }

    async function ready(viA: boolean): Promise<{ ws: TestWs; inbox: RelayOutbound[] }> {
      const t = await tab();
      await bothReady();
      await waitFor(() => countOf(p121, MSG.GetVITriggerReq) === 2 && countOf(p120, MSG.GetVITriggerReq) === 2, "두 세션 21");
      if (viA) await waitFor(() => hub.getViSlot(USER_A, A, "KRX")?.run === true, "A KRX VI 가동 슬롯");
      await flushIo(10);
      return t;
    }

    it("A(KB121 지정) 끄기 — 14 는 KB121 로만 A 키 건별 · KB120 14 0바이트 · B 전략 켜짐 · strategies.disabled 1건 { count 2 }", async () => {
      seed(2, false);
      const { ws, inbox } = await ready(false);
      const from = inbox.length;
      const since = (): RelayOutbound[] => inbox.slice(from);

      ws.sendRaw({ t: "strategies.disable.account", accountNo: A });
      await waitFor(() => disabledOf(since()).length === 1, "strategies.disabled 1건");
      await flushIo(20);

      expect([...disableKeysOf(p121)].sort()).toEqual([`${SAMPLE_ISIN}:${A}:KRX`, `${OTHER}:${A}:NXT`].sort());
      expect(countOf(p120, MSG.DisableStrategiesReq)).toBe(0);
      expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
      expect(countOf(p121, MSG.SetVITriggerReq)).toBe(0);
      expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 2, viDisabled: false, accountNo: A }]);
      expect(hub.getLimitChasers(USER_A).find((c) => c.accountNo === B)?.buyEnabled).toBe(true);
      expect(since().filter((m) => m.t === "msg")).toEqual([]);
    });

    it("A 의 KRX VI 가동 — KB121 에 11 1건(캐시 값 그대로 · run:false) · KB120 11 0 · 61 에코 뒤 strategies.disabled 1건 { count 2, viDisabled: true }", async () => {
      seed(2, true);
      const { ws, inbox } = await ready(true);
      const from = inbox.length;
      const since = (): RelayOutbound[] => inbox.slice(from);

      ws.sendRaw({ t: "strategies.disable.account", accountNo: A });
      await waitFor(() => disabledOf(since()).length === 1, "strategies.disabled 1건");
      await flushIo(20);

      expect(viSetsOf(p121)).toEqual([
        { accountNo: A, exchange: "KRX", orderAmountKrw: 5_000_000, checkRate: 25, priceType: "U", run: false, minMcapEok: 200 },
      ]);
      expect(countOf(p120, MSG.SetVITriggerReq)).toBe(0);
      expect(countOf(p121, MSG.DisableStrategiesReq)).toBe(2);
      expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 2, viDisabled: true, accountNo: A }]);
      // 완료 신호는 VI 에코(브라우저 vi.slot A|KRX run:false) 뒤다.
      const frames = since();
      const at = frames.findIndex((m) => m.t === "strategies.disabled");
      const viOff = frames.findIndex((m) => m.t === "vi.slot" && m.a === A && m.x === "KRX" && m.cfg?.run === false);
      expect(viOff).toBeGreaterThanOrEqual(0);
      expect(at).toBeGreaterThan(viOff);
    });

    it("A 켜진 전략 0 ∧ VI 만 가동 — 14 0 · 11 1 · 61 에코 뒤 strategies.disabled 1건 { count 0, viDisabled: true }", async () => {
      seed(0, true);
      const { ws, inbox } = await ready(true);
      const from = inbox.length;
      const since = (): RelayOutbound[] => inbox.slice(from);

      ws.sendRaw({ t: "strategies.disable.account", accountNo: A });
      await waitFor(() => disabledOf(since()).length === 1, "strategies.disabled 1건");
      await flushIo(20);

      expect(countOf(p121, MSG.DisableStrategiesReq)).toBe(0);
      expect(countOf(p121, MSG.SetVITriggerReq)).toBe(1);
      expect(disabledOf(since())).toEqual([{ t: "strategies.disabled", count: 0, viDisabled: true, accountNo: A }]);
    });

    it("A 켜진 전략 0 ∧ VI 없음 — 게이트웨이 0바이트 · 거부 프레임 「이 계좌에 끌 전략이 없어요」 · warn 1줄 · strategies.disabled 0", async () => {
      const warns: unknown[][] = [];
      vi.spyOn(logger, "warn").mockImplementation(((...args: unknown[]) => {
        warns.push(args);
      }) as never);
      seed(0, false);
      const { ws, inbox } = await ready(false);
      const from = inbox.length;
      const since = (): RelayOutbound[] => inbox.slice(from);
      const before120 = p120.length;
      const before121 = p121.length;

      ws.sendRaw({ t: "strategies.disable.account", accountNo: A });
      await waitFor(() => rejectsOf(since(), "strategies.disable.account").length === 1, "거부 프레임");
      await flushIo(20);

      expect(p120.length).toBe(before120);
      expect(p121.length).toBe(before121);
      expect(rejectsOf(since(), "strategies.disable.account")[0]).toMatchObject({
        t: "msg",
        lv: "ERROR",
        m: "이 계좌에 끌 전략이 없어요",
        a: A,
      });
      expect(disabledOf(since())).toEqual([]);
      const nothing = warns.filter((w) => String(w[1]).includes("끌 것 없음"));
      expect(nothing).toHaveLength(1);
      expect(JSON.stringify(nothing[0]?.[0] ?? {})).not.toContain(A);
    });

    it("WR-02 0답 종료 — KB121 65 없음 → 시한 뒤 strategies.disabled 0 · 요청 탭 거부 1건 { a: A · 미확인 문구 } (웹이 8초 백스톱을 기다리지 않는다)", async () => {
      seed(2, false);
      kb121.handleDisableStrategies({ respond65: false });
      const { ws, inbox } = await ready(false);
      const from = inbox.length;
      const since = (): RelayOutbound[] => inbox.slice(from);

      ws.sendRaw({ t: "strategies.disable.account", accountNo: A });
      await waitFor(() => countOf(p121, MSG.DisableStrategiesReq) === 2, "KB121 14 두 건");
      await flushIo(20);
      // 시한 전 — 아무 끝 신호도 없다(받은 것이 0 이라 지어내지 않는다).
      expect(rejectsOf(since(), "strategies.disable.account")).toEqual([]);
      expect(disabledOf(since())).toEqual([]);

      vi.advanceTimersByTime(ALL_STOP_COLLECT_MS);
      await waitFor(() => rejectsOf(since(), "strategies.disable.account").length === 1, "0답 거부 프레임");
      await flushIo(10);
      expect(rejectsOf(since(), "strategies.disable.account")).toEqual([
        {
          t: "msg",
          lv: "ERROR",
          m: ACCOUNT_DISABLE_UNCONFIRMED_TEXT,
          i: "",
          a: A,
          src: "Relay",
          kind: "strategies.disable.account",
        },
      ]);
      expect(disabledOf(since())).toEqual([]);
    });
  });
});
