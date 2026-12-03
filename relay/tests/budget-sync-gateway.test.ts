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

import { AdminConn, type AdminCommandOutcome } from "../src/admin/admin-conn.js";
import { ADMIN_CODE, ADMIN_OP, type AdminCommandInput, type AdminCommandResult } from "../src/admin/types.js";
import { MSG } from "../src/dma/msg-type.js";
import { resetDroppedEnvelopeCount } from "../src/dma/envelope.js";
import { defaultAdminHandler, startFakeGateway, type FakeAdminState, type FakeGateway } from "./helpers/fake-gateway.js";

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
