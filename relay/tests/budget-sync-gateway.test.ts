/**
 * Phase 45 Plan 01 — 트레이서: op 11 AdjustAccountBudget 한 길을 실 `AdminConn` ↔ 가짜 게이트웨이(실 TCP)로 끝까지.
 *
 * 계약: gh-trade 53 · fbs b80f3117 · 인박스 docs/inbox/from-gh-trade/261203-budget-sync-op11.md(판정 ① ~ ⑬ · 86/87 칸 규칙).
 * 가짜는 게이트웨이 소켓 스텁뿐이다 — relay 가 조립한 44 바이트를 스텁이 생성 리더로 되읽고, 스텁이 낸 86 · 87 바이트를
 * `parseAdminCommandResp` · `parseAdminUsersSnapshot` 이 푼다.
 *
 * 잠그는 것:
 *   T1  87 journal_epoch 값 · 계좌 budget_sync 빈 배열 → op 11 위치 설정(seq 30) → 86 code 0 + 위치 칸 → op 5 의 87 계좌 행에 같은 위치 →
 *       op 11 증감 −5,000 · 여기까지 45 · prev 30 → code 0 · 위치 45 · 예수금 5,000 감소 → 같은 범위 재전송 → 「이미 반영」 · 같은 값 →
 *       틀린 prev → code 17 + 현재 위치 · 예수금
 *   T2  구 서버(87 칸 없음) → journalEpoch null · op 11 → code 1 · budgetSync 키 없음
 *   공통 — 비밀은 어떤 로그 인자에도 없다 · admin 연결이 보낸 msg_type ⊆ {4, 5, 44}.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetSyncKey } from "@gh-radar/shared";

import { AdminConn, type AdminCommandOutcome } from "../src/admin/admin-conn.js";
import { BudgetSync, type BudgetSyncSum } from "../src/admin/budget-sync.js";
import type { BudgetSyncRow } from "../src/admin/budget-sync-store.js";
import { ADMIN_CODE, ADMIN_OP, type AdminCommandInput, type AdminCommandResult } from "../src/admin/types.js";
import { MSG } from "../src/dma/msg-type.js";
import { resetDroppedEnvelopeCount } from "../src/dma/envelope.js";
import type { DmaBroker } from "../src/registry/registry.js";
import {
  defaultAdminHandler,
  setBudgetSyncPos,
  startFakeGateway,
  type FakeAdminState,
  type FakeGateway,
} from "./helpers/fake-gateway.js";

const SECRET = "test-admin-secret-DO-NOT-LOG";
/** 대상 서버 자기 epoch(가짜 값). */
const SELF_EPOCH = `20261130-${"a".repeat(32)}`;
/** 출처 서버 epoch(가짜 값). */
const SRC_EPOCH = `20260925-${"b".repeat(32)}`;
const ACCOUNT_NO = "37728502101";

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

/** 계좌 1개(예수금 1억) 서버 — `journalEpoch` 생략 = 구 서버. */
function oneAccountServer(journalEpoch?: string): FakeAdminState {
  return {
    usersRev: 7n,
    users: new Map([["dma-user-1", [{ accountNo: ACCOUNT_NO, name: "위탁", branchNo: "00001", traderId: "000001", priority: 1 }]]]),
    busyAccounts: new Set(),
    costs: new Map([[ACCOUNT_NO, { budgetKrw: 100_000_000n, feePpm: 0, sellTaxPpm: 0 }]]),
    ...(journalEpoch !== undefined ? { journalEpoch } : {}),
  };
}

function resultOf(out: AdminCommandOutcome): AdminCommandResult {
  if (out.kind !== "result") throw new Error(`결과가 아니다: ${out.kind}`);
  return out.result;
}

describe("P45 트레이서 — op 11 왕복(실 AdminConn ↔ 가짜 게이트웨이)", () => {
  let gateway: FakeGateway;
  let conn: AdminConn | null = null;
  let logs: LogCall[];
  let received: number[];
  let snapshotCount: number;

  beforeEach(async () => {
    resetDroppedEnvelopeCount();
    logs = await spyLogs();
    gateway = await startFakeGateway({ autoLogin: false, autoAccount: false });
    received = [];
    gateway.onFrame((msgType) => received.push(msgType));
    snapshotCount = 0;
  });

  afterEach(async () => {
    conn?.stop();
    conn = null;
    await gateway.close();
    vi.restoreAllMocks();
    expect(JSON.stringify(logs.map((c) => c.args), (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(
      SECRET,
    );
    expect(
      received.filter((t) => t !== MSG.ObserverLoginReq && t !== MSG.LivePing && t !== MSG.AdminCommandReq),
    ).toEqual([]);
  });

  async function readyConn(state: FakeAdminState): Promise<AdminConn> {
    gateway.respondAdminLogin({});
    gateway.onAdminCommand(defaultAdminHandler(state));
    const c = new AdminConn({ serverKey: "KB120", broker: "KB", secret: SECRET, host: "127.0.0.1", port: gateway.port });
    c.on("snapshot", () => {
      snapshotCount += 1;
    });
    conn = c;
    c.start();
    await waitFor(() => snapshotCount === 1, "접속 87");
    return c;
  }

  const account = { accountNo: ACCOUNT_NO, name: "", branchNo: "", traderId: "", priority: 0 };
  const op11 = (over: Partial<Omit<AdminCommandInput, "requestId">>): Omit<AdminCommandInput, "requestId"> => ({
    op: ADMIN_OP.AdjustAccountBudget,
    userId: "",
    account,
    budgetSyncEpoch: SRC_EPOCH,
    ...over,
  });

  it("T1 위치 설정 → 87 위치 → 반영(−5,000) → 이미 반영 → 위치 불일치(17)", async () => {
    const state = oneAccountServer(SELF_EPOCH);
    const c = await readyConn(state);

    // 접속 87 — 새 서버: journal_epoch 값 · 계좌 행 위치 없음(빈 배열).
    const first = c.currentSnapshot()!;
    expect(first.journalEpoch).toBe(SELF_EPOCH);
    expect(first.users[0]?.accounts[0]?.budgetSync).toEqual([]);

    // ⑨ 위치 설정(seq 30 · 증감 0).
    const set = resultOf(await c.command(op11({ budgetSyncSet: true, budgetSyncSeq: 30n, budgetDeltaKrw: 0n })));
    expect(set).toMatchObject({ ok: true, code: ADMIN_CODE.Ok, message: "예수금 동기화 위치 설정", usersRev: 7n });
    expect(set.budgetSync).toEqual({ epoch: SRC_EPOCH, seq: 30n, budgetKrw: 100_000_000n });
    // 44 에 실린 다섯 칸(스텁이 생성 리더로 되읽음) · 계좌는 번호만.
    const sent = gateway.adminCommandRequests().at(-1)!;
    expect(sent).toMatchObject({
      op: 11,
      budgetSyncEpoch: SRC_EPOCH,
      budgetSyncSeq: 30n,
      budgetSyncPrevSeq: 0n,
      budgetSyncSet: true,
      budgetDeltaKrw: 0n,
      account: { accountNo: ACCOUNT_NO, name: "", branchNo: "", traderId: "" },
    });

    // op 5 → 87 계좌 행에 같은 위치.
    const listed = await c.command({ op: ADMIN_OP.ListUsers, userId: "" });
    expect(listed.kind).toBe("result");
    expect(c.currentSnapshot()?.users[0]?.accounts[0]?.budgetSync).toEqual([{ epoch: SRC_EPOCH, seq: 30n }]);

    // ⑬ 반영 — 증감 −5,000 · 여기까지 45 · prev 30.
    const apply = op11({ budgetDeltaKrw: -5_000n, budgetSyncSeq: 45n, budgetSyncPrevSeq: 30n });
    const applied = resultOf(await c.command(apply));
    expect(applied).toMatchObject({ ok: true, code: ADMIN_CODE.Ok, message: "예수금 동기화 반영" });
    expect(applied.budgetSync).toEqual({ epoch: SRC_EPOCH, seq: 45n, budgetKrw: 99_995_000n });

    // ⑪ 같은 범위 재전송 → 이미 반영 · 같은 위치 · 같은 예수금(이중 반영 없음).
    const again = resultOf(await c.command(apply));
    expect(again).toMatchObject({ ok: true, code: ADMIN_CODE.Ok, message: "예수금 동기화 이미 반영" });
    expect(again.budgetSync).toEqual({ epoch: SRC_EPOCH, seq: 45n, budgetKrw: 99_995_000n });
    expect(state.costs?.get(ACCOUNT_NO)?.budgetKrw).toBe(99_995_000n);

    // ⑫ 틀린 prev(40) → code 17 + 현재 위치 · 현재 예수금.
    const mismatch = resultOf(await c.command(op11({ budgetDeltaKrw: -1_000n, budgetSyncSeq: 60n, budgetSyncPrevSeq: 40n })));
    expect(mismatch).toMatchObject({ ok: false, code: ADMIN_CODE.BudgetSyncPosMismatch });
    expect(mismatch.message).toBe("예수금 동기화 위치 불일치 — 응답의 위치부터 다시 합산하세요");
    expect(mismatch.budgetSync).toEqual({ epoch: SRC_EPOCH, seq: 45n, budgetKrw: 99_995_000n });

    // op 11 은 users_rev 를 올리지 않는다(어느 갈래든).
    expect(state.usersRev).toBe(7n);

    // op 11 뒤 보정 op 5 없음 — 요청 목록은 접속 op 5 · 명시 op 5 와 op 11 네 건뿐이다(노트 relay 규칙 4).
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    expect(gateway.adminCommandRequests().map((r) => r.op)).toEqual([ADMIN_OP.ListUsers, 11, ADMIN_OP.ListUsers, 11, 11, 11]);
  });

  it("T2 구 서버(87 journal_epoch 칸 없음) → journalEpoch null · op 11 → code 1 · budgetSync 키 없음", async () => {
    const state = oneAccountServer();
    const c = await readyConn(state);
    expect(c.currentSnapshot()?.journalEpoch).toBeNull();

    const out = resultOf(await c.command(op11({ budgetSyncSet: true, budgetSyncSeq: 30n })));
    expect(out).toMatchObject({ ok: false, code: ADMIN_CODE.BadOp, message: "알 수 없는 명령입니다" });
    expect("budgetSync" in out).toBe(false);
  });
});

// ============================================================
// P45 2대 — 체결 증감 전달(45-06 T3 · 45-05 T2 에서 옮김)
// ============================================================

/** 대역 기록기 — 확정 위치 쌍 · 이전 이름표를 시험이 조작한다(`health().seqRegressions` 0). */
class RigWriter {
  pos: { epoch: string; seq: number } | null = null;
  prev: string | null = null;
  readonly queueDepth = 0;
  committedPosition(): { epoch: string; seq: number } | null {
    return this.pos;
  }
  previousEpoch(): string | null {
    return this.prev;
  }
  health(): { seqRegressions: number } {
    return { seqRegressions: 0 };
  }
}

/** 상태 표 대역 — 적재 끝 · 메모리 행(성공 뒤 교체). */
function memStore(rows: BudgetSyncRow[]) {
  const map = new Map<string, BudgetSyncRow>(rows.map((r) => [budgetSyncKey(r.broker, r.accountNo), r]));
  const upsert = vi.fn(async (row: BudgetSyncRow): Promise<void> => {
    map.set(budgetSyncKey(row.broker, row.accountNo), row);
  });
  return {
    ready: true,
    whenReady: (): Promise<void> => Promise.resolve(),
    all: (): BudgetSyncRow[] => [...map.values()],
    get: (broker: DmaBroker, accountNo: string): BudgetSyncRow | undefined => map.get(budgetSyncKey(broker, accountNo)),
    upsert,
    notReadyForMs: (): number | null => null,
  };
}

describe("P45 2대 — 체결 증감 전달(실 AdminConn ↔ 가짜 게이트웨이 2대)", () => {
  const E120 = `20261203-${"1".repeat(32)}`;
  const E117 = `20261203-${"7".repeat(32)}`;
  const E120B = `20261204-${"c".repeat(32)}`;
  const BUDGET = 383_602_554n;
  const ROW: BudgetSyncRow = {
    broker: "KB",
    accountNo: ACCOUNT_NO,
    mode: "on",
    members: ["KB120", "KB117"],
    stopReasons: [],
    enabledAt: "2026-12-03T11:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    updatedBy: "admin",
  };

  type Rig = Awaited<ReturnType<typeof rig>>;
  let logs: LogCall[];
  const gateways: FakeGateway[] = [];
  const conns: AdminConn[] = [];
  const syncs: BudgetSync[] = [];

  beforeEach(async () => {
    resetDroppedEnvelopeCount();
    logs = await spyLogs();
  });

  afterEach(async () => {
    for (const s of syncs) s.close();
    for (const c of conns) c.stop();
    for (const g of gateways) await g.close();
    syncs.length = 0;
    conns.length = 0;
    gateways.length = 0;
    vi.restoreAllMocks();
    const all = JSON.stringify(logs.map((c) => c.args), (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(ACCOUNT_NO); // 계좌번호 원문 0 — 마스킹만(T-19-14)
  });

  /** 서버 하나 — 계좌 1개 · 예수금 · (있으면) 위치. `journalEpoch` 생략 = 구 서버. */
  function serverState(journalEpoch: string | undefined, budgetKrw: bigint, positions?: [string, bigint][]): FakeAdminState {
    const state = oneAccountServer(journalEpoch);
    state.costs = new Map([[ACCOUNT_NO, { budgetKrw, feePpm: 0, sellTaxPpm: 0 }]]);
    if (positions !== undefined) state.budgetSyncPos = new Map([[ACCOUNT_NO, new Map(positions)]]);
    return state;
  }

  /**
   * KB120(E120) · KB117(E117) 가짜 게이트웨이 + 실 AdminConn 2개 + BudgetSync(대역 기록기 · sum · 상태 표). 87 "snapshot" →
   * `onSnapshot` 결선. 두 연결이 87 을 받고 BudgetSync 가 KB117 을 붙은 대상으로 볼 때까지 기다린다.
   */
  async function rig(opts: { kb117Positions?: [string, bigint][]; kb117Budget?: bigint } = {}) {
    const state120 = serverState(E120, 100_000_000n);
    const state117 = serverState(E117, opts.kb117Budget ?? BUDGET, "kb117Positions" in opts ? opts.kb117Positions : [[E120, 100n]]);
    const servers = { KB120: state120, KB117: state117 } as const;
    const gw: Record<string, FakeGateway> = {};
    const hold: Record<string, boolean> = { KB120: false, KB117: false };
    const writers = { KB120: new RigWriter(), KB117: new RigWriter() };
    const pipes = new Map<string, { admin: AdminConn; writer: RigWriter; observer: { state: string } }>();
    const store = memStore([{ ...ROW }]);
    const sum = vi.fn(async (_a: Parameters<BudgetSyncSum>[0]): ReturnType<BudgetSyncSum> => ({ deltaKrw: 0n, fills: 0, lastFillSeq: null }));
    const sync = new BudgetSync({
      pipelines: { get: (k: string) => pipes.get(k) },
      registry: { all: () => [{ key: "KB120", broker: "KB" as DmaBroker, enabled: true }, { key: "KB117", broker: "KB" as DmaBroker, enabled: true }] },
      store,
      sum,
    });
    syncs.push(sync);
    for (const key of ["KB120", "KB117"] as const) {
      const g = await startFakeGateway({ autoLogin: false, autoAccount: false });
      gateways.push(g);
      gw[key] = g;
      g.respondAdminLogin({});
      const handler = defaultAdminHandler(servers[key]);
      // hold[key] 이면 op 5 에 답하지 않는다 — 재접속 뒤 「새 87 전」 구간을 관찰한다.
      g.onAdminCommand((req) => (hold[key] === true && req.op === ADMIN_OP.ListUsers ? null : handler(req)));
      const c = new AdminConn({ serverKey: key, broker: "KB", secret: SECRET, host: "127.0.0.1", port: g.port });
      c.on("snapshot", (e) => sync.onSnapshot(key, { generation: e.generation, snapshot: e.snapshot }));
      conns.push(c);
      pipes.set(key, { admin: c, writer: writers[key], observer: { state: "live" } });
      c.start();
    }
    for (const key of ["KB120", "KB117"]) await waitFor(() => pipes.get(key)?.admin.currentSnapshot() != null, `${key} 접속 87`);
    const op11 = (key: string) => (gw[key] as FakeGateway).adminCommandRequests().filter((r) => r.op === ADMIN_OP.AdjustAccountBudget);
    const budget117 = (): bigint | undefined => state117.costs?.get(ACCOUNT_NO)?.budgetKrw;
    const pos117 = (epoch: string): bigint | undefined => state117.budgetSyncPos?.get(ACCOUNT_NO)?.get(epoch);
    const commit120 = (epoch: string, lastSeq: number, maxSeq: number | null): void =>
      sync.onCommitted("KB120", { epoch, lastSeq, fills: maxSeq === null ? [] : [{ accountNo: ACCOUNT_NO, maxSeq }] });
    return { state120, state117, gw, hold, writers, sync, sum, store, op11, budget117, pos117, commit120 };
  }

  const settle = (ms = 200): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms));

  /** KB117 을 끊고 다시 붙게 한다 — `hold` 면 재접속 뒤 op 5 에 답하지 않는다. 재접속 op 5 까지 기다린다. */
  async function reconnect117(r: Rig): Promise<void> {
    const g = r.gw.KB117 as FakeGateway;
    const before = g.adminCommandRequests().filter((q) => q.op === ADMIN_OP.ListUsers).length;
    g.hardClose(await g.waitForAdminConnection());
    await waitFor(() => g.adminCommandRequests().filter((q) => q.op === ADMIN_OP.ListUsers).length > before, "KB117 재접속 op 5", 5000);
  }

  it("KB120 체결 → KB117 예수금 · 위치가 따라오고 · 같은 범위 재전송은 이중 반영이 없다", async () => {
    const r = await rig();
    r.sum.mockResolvedValue({ deltaKrw: -3_799_103n, fills: 1, lastFillSeq: 118n });
    r.writers.KB120.pos = { epoch: E120, seq: 120 };
    r.commit120(E120, 120, 118);
    await waitFor(() => r.sync.lastBudget("KB117", ACCOUNT_NO) !== undefined, "86 예수금 기억");
    expect(r.op11("KB117")).toHaveLength(1);
    expect(r.op11("KB117")[0]).toMatchObject({ budgetSyncEpoch: E120, budgetSyncSeq: 120n, budgetSyncPrevSeq: 100n, budgetDeltaKrw: -3_799_103n, budgetSyncSet: false });
    expect(r.budget117()).toBe(379_803_451n);
    expect(r.pos117(E120)).toBe(120n);
    expect(r.sync.lastBudget("KB117", ACCOUNT_NO)?.krw).toBe(379_803_451);
    expect(r.op11("KB120")).toHaveLength(0);
    // 같은 committed 를 다시 — 위치가 이미 120 이라 합산 · 송신이 없다(있어도 「이미 반영」)
    r.commit120(E120, 120, 118);
    await settle();
    expect(r.sum).toHaveBeenCalledTimes(1);
    expect(r.budget117()).toBe(379_803_451n);
    expect(r.op11("KB117")).toHaveLength(1);
  });

  it("KB117 재접속 — 새 87 전에는 op 11 0건 · 새 87 뒤 밀린 구간 1회", async () => {
    const r = await rig();
    r.hold.KB117 = true;
    await reconnect117(r);
    r.sum.mockResolvedValue({ deltaKrw: -5_000n, fills: 1, lastFillSeq: 128n });
    r.writers.KB120.pos = { epoch: E120, seq: 130 };
    r.commit120(E120, 130, 128);
    await settle();
    expect(r.op11("KB117")).toHaveLength(0);
    expect(r.sum).not.toHaveBeenCalled();
    // 새 87 — 서버 상태 그대로(위치 E120 = 100)
    r.hold.KB117 = false;
    const g = r.gw.KB117 as FakeGateway;
    g.pushAdminSnapshot(await g.waitForAdminConnection(), {
      usersRev: r.state117.usersRev,
      users: [
        {
          userId: "dma-user-1",
          accounts: [
            {
              accountNo: ACCOUNT_NO,
              name: "위탁",
              branchNo: "00001",
              traderId: "000001",
              priority: 1,
              budgetKrw: BUDGET,
              feePpm: 0,
              sellTaxPpm: 0,
              budgetSync: [{ epoch: E120, seq: 100n }],
            },
          ],
        },
      ],
      journalEpoch: E117,
    });
    await waitFor(() => r.op11("KB117").length === 1 && r.budget117() === BUDGET - 5_000n, "밀린 구간 1회");
    expect(r.op11("KB117")[0]).toMatchObject({ budgetSyncPrevSeq: 100n, budgetSyncSeq: 130n });
    await settle();
    expect(r.op11("KB117")).toHaveLength(1);
  });

  it("setBudgetSyncPos 로 KB117 위치를 110 으로 바꾼 뒤 committed → code 17 → 110 부터 1회 재합산 → code 0", async () => {
    const r = await rig();
    setBudgetSyncPos(r.state117, ACCOUNT_NO, E120, 110n);
    r.sum.mockImplementation(async (a) =>
      a.afterSeq === 100n ? { deltaKrw: -5_000n, fills: 2, lastFillSeq: 118n } : { deltaKrw: -3_000n, fills: 1, lastFillSeq: 118n },
    );
    r.writers.KB120.pos = { epoch: E120, seq: 120 };
    r.commit120(E120, 120, 118);
    await waitFor(() => r.op11("KB117").length === 2 && r.pos117(E120) === 120n, "17 뒤 재합산 반영");
    expect(r.sum.mock.calls.map((c) => [c[0].afterSeq, c[0].uptoSeq])).toEqual([
      [100n, 120n],
      [110n, 120n],
    ]);
    expect(r.op11("KB117").map((q) => q.budgetSyncPrevSeq)).toEqual([100n, 110n]);
    expect(r.budget117()).toBe(BUDGET - 3_000n);
    expect(r.sync.counters().codeCounts).toMatchObject({ "17": 1, "0": 1 });
    expect(r.sync.modeOf("KB", ACCOUNT_NO)).toBe("on");
  });

  it("KB117 가 구 서버(journalEpoch 생략)로 다시 뜸 → 계좌 stopped · legacy_server · KB117 로 op 11 0건", async () => {
    const r = await rig();
    delete r.state117.journalEpoch;
    await reconnect117(r);
    await waitFor(() => r.store.upsert.mock.calls.length > 0, "멈춤 기록");
    expect(r.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "legacy_server", servers: ["KB117"] }]);
    expect(r.sync.modeOf("KB", ACCOUNT_NO)).toBe("stopped");
    r.sum.mockResolvedValue({ deltaKrw: -5_000n, fills: 1, lastFillSeq: 118n });
    r.writers.KB120.pos = { epoch: E120, seq: 120 };
    r.commit120(E120, 120, 118);
    await settle();
    expect(r.op11("KB117")).toHaveLength(0);
    expect(r.budget117()).toBe(BUDGET);
  });

  it("KB117 위치 없음 · 예수금 > 0 → stopped · no_position · op 11 0건", async () => {
    const r = await rig({ kb117Positions: undefined });
    r.sum.mockResolvedValue({ deltaKrw: -5_000n, fills: 1, lastFillSeq: 118n });
    r.writers.KB120.pos = { epoch: E120, seq: 120 };
    r.commit120(E120, 120, 118);
    await waitFor(() => r.store.upsert.mock.calls.length > 0, "멈춤 기록");
    expect(r.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
    expect(r.op11("KB117")).toHaveLength(0);
  });

  it("KB117 위치 없음 · 예수금 0 → 멈춤 아님 · op 11 0건", async () => {
    const r = await rig({ kb117Positions: undefined, kb117Budget: 0n });
    r.sum.mockResolvedValue({ deltaKrw: -5_000n, fills: 1, lastFillSeq: 118n });
    r.writers.KB120.pos = { epoch: E120, seq: 120 };
    r.commit120(E120, 120, 118);
    await settle();
    expect(r.store.upsert).not.toHaveBeenCalled();
    expect(r.sync.modeOf("KB", ACCOUNT_NO)).toBe("on");
    expect(r.op11("KB117")).toHaveLength(0);
  });

  it("검토 Blocker 2 — KB120 저널이 새 epoch 로: 첫 커밋 전 0건 · 첫 커밋 뒤 옛 꼬리 → 위치 설정 0 → 평소 순서 · KB117 위치 E120b = 2", async () => {
    const r = await rig({ kb117Positions: [[E120, 120n]] });
    r.sum.mockImplementation(async (a) =>
      a.epoch === E120 ? { deltaKrw: -1_000n, fills: 1, lastFillSeq: 125n } : { deltaKrw: -500n, fills: 1, lastFillSeq: 2n },
    );
    // 저널이 E120b 로 다시 열림(확정 위치 null) · 큐에 남았던 옛 E120 배치 적재
    r.writers.KB120.pos = null;
    r.commit120(E120, 130, 125);
    await settle();
    expect(r.op11("KB117")).toHaveLength(0);
    expect(r.pos117(E120B)).toBeUndefined();
    // 첫 E120b 배치 커밋
    r.writers.KB120.pos = { epoch: E120B, seq: 2 };
    r.writers.KB120.prev = E120;
    r.commit120(E120B, 2, 2);
    r.sync.onSourcePosition("KB120", { epoch: E120B, seq: 2 });
    await waitFor(() => r.op11("KB117").length === 3 && r.pos117(E120B) === 2n, "꼬리 → 위치 설정 → 평소");
    expect(
      r.op11("KB117").map((q) => ({ epoch: q.budgetSyncEpoch, seq: q.budgetSyncSeq, prev: q.budgetSyncPrevSeq, set: q.budgetSyncSet, delta: q.budgetDeltaKrw })),
    ).toEqual([
      { epoch: E120, seq: 125n, prev: 120n, set: false, delta: -1_000n },
      { epoch: E120B, seq: 0n, prev: 0n, set: true, delta: 0n },
      { epoch: E120B, seq: 2n, prev: 0n, set: false, delta: -500n },
    ]);
    expect(r.pos117(E120)).toBe(125n);
    expect(r.budget117()).toBe(BUDGET - 1_500n);
    expect(r.store.upsert).not.toHaveBeenCalled();
  });
});
