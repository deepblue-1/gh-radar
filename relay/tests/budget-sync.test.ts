/**
 * Phase 45 Plan 04 Task 2 — 예수금 동기화 상태부(`BudgetSync`) · 상태 저장소(`BudgetSyncStore`).
 *
 * 대역: 가짜 pipelines(admin = `currentSnapshot` · `generation` · `command` / writer = `committedPosition` · `previousEpoch` ·
 * `queueDepth` · `health` 넷뿐 / observer = `state`) · 레지스트리 · 저장소 대역 · sum 대역 · 시계. 저장소 자체 시험은 supabase
 * 클라이언트 대역(`.from().select()` · `.upsert()` 결과 주입)으로 아래 describe 「BudgetSyncStore」.
 *
 * **87 대역 기본값(검토 pass-2 Warning 3):** `snap()` 은 서버마다 다른 형식 맞는 `journalEpoch` 을 기본으로 넣는다 — 빼면 구 서버로
 * 읽히므로 구 서버 시험만 명시적으로 null 을 준다. 45-05 · 45-06 · 45-16 의 「멈춤 0」 시험도 이 도움 함수를 그대로 쓴다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { budgetSyncKey, type AdminBudgetSyncStopReason } from "@gh-radar/shared";

import { logger } from "../src/logger.js";
import {
  BUDGET_SYNC_ADVANCE_MIN_MS,
  BUDGET_SYNC_LAG_SEQ,
  BUDGET_SYNC_QUIET_MS,
  BudgetSync,
  INT64_MAX_SEQ,
  type BudgetSyncDeps,
  type BudgetSyncSum,
} from "../src/admin/budget-sync.js";
import type { AdminCommandOutcome } from "../src/admin/admin-conn.js";
import { BudgetSyncStore, type BudgetSyncRow } from "../src/admin/budget-sync-store.js";
import { ADMIN_OP, type AdminBudgetSyncPos, type AdminCommandInput, type AdminUsersSnapshot } from "../src/admin/types.js";
import type { DmaBroker } from "../src/registry/registry.js";

// ============================================================
// 대역
// ============================================================

const ACCT = "37728502101";
const ACCT_KEY = budgetSyncKey("KB", ACCT);

/** 형식 맞는 epoch — `YYYYMMDD-` + 소문자 16진 32자. */
const epochOf = (tag: string): string => `20261203-${tag.padStart(32, "0")}`;

/** 서버마다 다른 기본 journalEpoch(87 대역 기본값). */
const SERVER_EPOCH: Record<string, string> = {
  KB120: epochOf("120"),
  KB117: epochOf("117"),
  KB121: epochOf("121"),
  KYOBO119: epochOf("119"),
};

type SnapAccount = { accountNo: string; budgetKrw?: number; budgetSync?: AdminBudgetSyncPos[] };

/**
 * 87 대역 — 기본 `journalEpoch` 은 그 서버 자기 epoch(형식 맞음). 구 서버 시험만 `{ journalEpoch: null }` 을 명시한다.
 * 계좌 `budgetKrw` 기본 1,000,000.
 */
function snap(server: string, accounts: SnapAccount[], opts: { journalEpoch?: string | null } = {}): AdminUsersSnapshot {
  const journalEpoch = "journalEpoch" in opts ? (opts.journalEpoch ?? null) : (SERVER_EPOCH[server] ?? epochOf("999"));
  return {
    usersRev: 1n,
    users: [
      {
        userId: "u1",
        accounts: accounts.map((a, i) => ({
          accountNo: a.accountNo,
          name: "위탁",
          branchNo: "00001",
          traderId: "000001",
          priority: i + 1,
          budgetKrw: a.budgetKrw ?? 1_000_000,
          budgetSync: a.budgetSync ?? [],
        })),
      },
    ],
    journalEpoch,
  };
}

class FakeAdmin {
  generation = 2;
  snapshot: AdminUsersSnapshot | null = null;
  readonly command = vi.fn(async (_input: AdminCommandInput): Promise<AdminCommandOutcome> => ({ kind: "offline" }));
  currentSnapshot(): AdminUsersSnapshot | null {
    return this.snapshot;
  }
}

class FakeWriter {
  pos: { epoch: string; seq: number } | null = null;
  prev: string | null = null;
  queueDepth = 0;
  seqRegressions = 0;
  committedPosition(): { epoch: string; seq: number } | null {
    return this.pos;
  }
  previousEpoch(): string | null {
    return this.prev;
  }
  health(): { seqRegressions: number } {
    return { seqRegressions: this.seqRegressions };
  }
}

type FakePipe = { admin: FakeAdmin; writer: FakeWriter; observer: { state: string } };

function onRow(over: Partial<BudgetSyncRow> = {}): BudgetSyncRow {
  return {
    broker: "KB",
    accountNo: ACCT,
    mode: "on",
    members: ["KB120", "KB117"],
    stopReasons: [],
    enabledAt: "2026-12-03T11:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    updatedBy: "admin",
    ...over,
  };
}

/** 저장소 대역 — 실제 계약(성공 뒤에만 메모리 교체 · 실패면 reject)을 흉내 낸다. */
function fakeStore(rows: BudgetSyncRow[] = [], ready = true) {
  const map = new Map<string, BudgetSyncRow>(rows.map((r) => [budgetSyncKey(r.broker, r.accountNo), r]));
  const state = { ready, failUpsert: false, holdUpsert: null as null | Promise<void> };
  let resolveReady: () => void = () => undefined;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  if (ready) resolveReady();
  const upsert = vi.fn(async (row: BudgetSyncRow): Promise<void> => {
    if (state.holdUpsert !== null) await state.holdUpsert;
    if (state.failUpsert) throw new Error("dma_budget_sync_accounts 쓰기 실패");
    map.set(budgetSyncKey(row.broker, row.accountNo), row);
  });
  return {
    state,
    upsert,
    /** 첫 적재 성공 흉내 — 행을 넣고 ready 를 켠 뒤 whenReady 를 푼다. */
    markReady(rowsNow: BudgetSyncRow[] = []): void {
      for (const r of rowsNow) map.set(budgetSyncKey(r.broker, r.accountNo), r);
      state.ready = true;
      resolveReady();
    },
    get ready(): boolean {
      return state.ready;
    },
    whenReady: () => readyPromise,
    all: (): BudgetSyncRow[] => [...map.values()],
    get: (broker: DmaBroker, accountNo: string): BudgetSyncRow | undefined => map.get(budgetSyncKey(broker, accountNo)),
    notReadyForMs: (): number | null => (state.ready ? null : 0),
  };
}

const SERVERS = [
  { key: "KB120", broker: "KB" as DmaBroker, enabled: true },
  { key: "KB117", broker: "KB" as DmaBroker, enabled: true },
  { key: "KB121", broker: "KB" as DmaBroker, enabled: true },
  { key: "KYOBO119", broker: "KYOBO" as DmaBroker, enabled: true },
];

function harness(opts: { rows?: BudgetSyncRow[]; ready?: boolean } = {}) {
  const pipes = new Map<string, FakePipe>();
  for (const s of SERVERS) pipes.set(s.key, { admin: new FakeAdmin(), writer: new FakeWriter(), observer: { state: "live" } });
  const store = fakeStore(opts.rows ?? [], opts.ready ?? true);
  const clock = { t: 1_800_000_000_000 };
  const sum = vi.fn(
    async (_a: Parameters<BudgetSyncSum>[0]): ReturnType<BudgetSyncSum> => ({ deltaKrw: 0n, fills: 0, lastFillSeq: null }),
  );
  const registry = { all: vi.fn(() => SERVERS.map((s) => ({ ...s }))) };
  const deps: BudgetSyncDeps = {
    pipelines: { get: (k: string) => pipes.get(k) as never },
    registry,
    store,
    sum,
    now: () => clock.t,
  };
  const sync = new BudgetSync(deps);
  const pipe = (k: string): FakePipe => {
    const p = pipes.get(k);
    if (p === undefined) throw new Error(`no pipe ${k}`);
    return p;
  };
  /** 그 서버 admin 연결이 그 세대 87 을 받은 것처럼 캐시를 맞추고 `onSnapshot` 을 부른다. */
  const deliver = (key: string, snapshot: AdminUsersSnapshot, generation = pipe(key).admin.generation): void => {
    const admin = pipe(key).admin;
    admin.generation = generation;
    admin.snapshot = snapshot;
    sync.onSnapshot(key, { generation, snapshot });
  };
  return { sync, store, clock, sum, registry, pipe, deliver };
}

async function flush(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

const legacy = (...servers: string[]): AdminBudgetSyncStopReason => ({ kind: "legacy_server", servers });

// ============================================================
// BudgetSync
// ============================================================

describe("BudgetSync — 상태부(45-04)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  it("상수 정본 — 조용함 10초 · 뒤처짐 2,000 seq · 전진 간격 60초 · INT64_MAX", () => {
    expect(BUDGET_SYNC_QUIET_MS).toBe(10_000);
    expect(BUDGET_SYNC_LAG_SEQ).toBe(2_000);
    expect(BUDGET_SYNC_ADVANCE_MIN_MS).toBe(60_000);
    expect(INT64_MAX_SEQ).toBe(9_223_372_036_854_775_807n);
  });

  it("세대 — 세대 2 뒤 세대 1 의 늦은 87 은 무시 · 세대 3 의 87 은 위치를 통째로 교체(세대 2 위치 사라짐)", () => {
    const h = make({ ready: false }); // 미적재 — modeOf 가 87 위치 유무로 unknown/off 를 가른다
    const withPos = snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 100n }] }]);
    h.deliver("KB117", withPos, 2);
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");

    // 세대 1 의 늦은 87(위치 없음) — admin 캐시는 세대 2 그대로라 sync 에만 넣는다.
    h.sync.onSnapshot("KB117", { generation: 1, snapshot: snap("KB117", [{ accountNo: ACCT }]) });
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");

    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]), 3);
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
  });

  it("세대 — 재접속으로 admin 세대가 올랐는데 새 87 이 아직 없으면 그 서버 위치를 모른다(앞 세대 기억을 쓰지 않는다)", () => {
    const h = make({ ready: false });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 100n }] }]), 2);
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");
    h.pipe("KB117").admin.generation = 4; // 다시 붙음 — 새 87 전
    h.pipe("KB117").admin.snapshot = null;
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
  });

  it("87 위치 중 그 서버 자기 epoch 항목은 버린다(노트 relay 규칙 3)", () => {
    const h = make({ ready: false });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB117 as string, seq: 50n }] }]));
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
  });

  it("onCommitted — 체결 계좌의 마지막 체결 시각(켜지지 않은 계좌도) · 체결을 본 적 없는 계좌는 부팅부터 잰다", () => {
    const h = make();
    h.clock.t += 7_000;
    h.sync.onCommitted("KB120", { epoch: SERVER_EPOCH.KB120 as string, lastSeq: 120, fills: [{ accountNo: ACCT, maxSeq: 118 }] });
    expect(h.sync.msSinceLastFill("KB", ACCT)).toBe(0);
    expect(h.sync.msSinceLastFill("KB", "377-28502-101")).toBe(0); // 같은 키
    expect(h.sync.msSinceLastFill("KB", "99990000111")).toBe(7_000); // 부팅을 「마지막 체결」 로 본다
    h.clock.t += 3_000;
    expect(h.sync.msSinceLastFill("KB", ACCT)).toBe(3_000);
    expect(h.sync.msSinceLastFill("KYOBO", ACCT)).toBe(10_000); // 증권사가 다르면 다른 계좌
  });

  it("구 서버 규칙 ② (나) — 켜진 계좌 · members KB117 의 87 journalEpoch null → stopped legacy_server [KB117] · upsert 1 · 같은 87 반복은 겹치지 않음", async () => {
    const h = make({ rows: [onRow()] });
    const old = snap("KB117", [{ accountNo: ACCT }], { journalEpoch: null });
    h.deliver("KB117", old);
    h.deliver("KB117", old); // 쓰기가 끝나기 전에 같은 87 이 또 와도
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "stopped", stopReasons: [legacy("KB117")] });
    expect(h.sync.states()?.[ACCT_KEY]?.stopReasons).toEqual([legacy("KB117")]);
    h.deliver("KB117", old);
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
  });

  it("구 서버 규칙 ② (나) — members 밖 KB121 이 그 계좌를 87 에 가진 채 구 서버로 붙음 → legacy_server [KB121] · upsert 1", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT }], { journalEpoch: null }));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([legacy("KB121")]);
  });

  it("members 밖 KB121 이 새 빌드(journalEpoch 값)로 붙음 → 멈춤 0 · upsert 0(화면은 값 다름)", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT }]));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("KB121 구 서버인데 그 계좌가 87 에 없고 members 도 아님 → 멈춤 0", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB121", snap("KB121", [{ accountNo: "55550000111" }], { journalEpoch: null }));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("구 서버 규칙 ② (나) — 상태 표 적재 전에 온 구 서버 87 은 멈춤 0 · 적재 직후 다시 봐서 멈춤 1(참여 밖 KB121 · 다음 87 없이)", async () => {
    const h = make({ ready: false });
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT }], { journalEpoch: null }));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }])); // 새 빌드 — 멈춤 아님
    await flush();
    expect(h.store.upsert).not.toHaveBeenCalled();
    h.store.markReady([onRow()]);
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([legacy("KB121")]);
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
  });

  it("상태 표 적재 직후 재판정은 끊긴 서버(새 87 없음)를 보지 않는다", async () => {
    const h = make({ ready: false });
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT }], { journalEpoch: null }), 2);
    h.pipe("KB121").admin.generation = 4; // 다시 붙음 — 새 87 전
    h.pipe("KB121").admin.snapshot = null;
    h.store.markReady([onRow()]);
    await flush();
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("구 서버 규칙 ④ — 행 없음 계좌 · paused 계좌를 가진 서버가 구 서버로 붙어도 멈춤 0 · upsert 0", async () => {
    const paused = onRow({ accountNo: "55550000111", mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" });
    const h = make({ rows: [paused] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }, { accountNo: "55550000111" }], { journalEpoch: null }));
    await flush();
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
    expect(h.sync.modeOf("KB", "55550000111")).toBe("paused");
  });

  it("구 서버 규칙 ② (가) 의 기록 자리 — 행 없는 계좌 stopAccount(legacy_server) → 새 행 { stopped · members [] } upsert 1", async () => {
    const h = make();
    await h.sync.stopAccount("KB", ACCT, legacy("KB121"));
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({
      broker: "KB",
      accountNo: ACCT,
      mode: "stopped",
      members: [],
      stopReasons: [legacy("KB121")],
    });
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
  });

  it("stopAccount — 이미 멈춘 계좌에 다른 이유는 더하고 같은 이유는 겹치지 않는다", async () => {
    const h = make({ rows: [onRow({ mode: "stopped", stopReasons: [legacy("KB117")], stoppedAt: "2026-12-03T12:00:00.000Z" })] });
    await h.sync.stopAccount("KB", ACCT, legacy("KB117"));
    expect(h.store.upsert).not.toHaveBeenCalled();
    await h.sync.stopAccount("KB", ACCT, { kind: "same_epoch", servers: ["KB120", "KB117"] });
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([legacy("KB117"), { kind: "same_epoch", servers: ["KB120", "KB117"] }]);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stoppedAt).toBe("2026-12-03T12:00:00.000Z"); // 처음 멈춘 시각 유지
  });

  it("same_epoch — 두 참여 서버 87 epoch 가 같은 값 → [KB120, KB117](등록 순) · warn 1줄", async () => {
    const h = make({ rows: [onRow()] });
    const warnSpy = vi.spyOn(logger, "warn");
    const shared = epochOf("abc");
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: shared }));
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }], { journalEpoch: shared }));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "same_epoch", servers: ["KB120", "KB117"] }]);
    const hits = warnSpy.mock.calls.filter((c) => String(c[1]).includes("같은 저널 epoch"));
    expect(hits).toHaveLength(1);
    expect(JSON.stringify(hits)).not.toContain(ACCT);
  });

  it("same_epoch — KB117 87 epoch == KB120 기록기 확정 위치 쌍의 epoch(KB120 admin 끊김) → 멈춤", async () => {
    const h = make({ rows: [onRow()] });
    h.pipe("KB120").writer.pos = { epoch: epochOf("abc"), seq: 10 };
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: epochOf("abc") }));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "same_epoch", servers: ["KB120", "KB117"] }]);
  });

  it("검토 Blocker 1 — 두 참여 서버 87 journalEpoch 가 모두 \"\" → 멈춤 0 · upsert 0 · on 그대로", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }], { journalEpoch: "" }));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: "" }));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("검토 Blocker 1 — KB117 87 \"\" · KB120 기록기 확정 위치 null → 비교 안 함 · upsert 0", async () => {
    const h = make({ rows: [onRow()] });
    h.pipe("KB120").writer.pos = null;
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: "" }));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
  });

  it("검토 Blocker 1 — KB117 87 epoch 값 · KB120 확정 위치 null → 87 끼리만 비교(다르면 멈춤 0)", async () => {
    const h = make({ rows: [onRow()] });
    h.pipe("KB120").writer.pos = null;
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }]));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("같은 epoch 비교는 members 끼리만 — members 밖 KB121 87 epoch 이 KB120 과 같아도 멈춤 0", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }]));
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT }], { journalEpoch: SERVER_EPOCH.KB120 as string }));
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
  });

  it("저장소 upsert 실패 → 메모리는 stopped(덮개) · error 1줄(계좌번호 마스킹)", async () => {
    const h = make({ rows: [onRow()] });
    h.store.state.failUpsert = true;
    const errorSpy = vi.spyOn(logger, "error");
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: null }));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.sync.states()?.[ACCT_KEY]).toMatchObject({ mode: "stopped", stopReasons: [legacy("KB117")] });
    const hits = errorSpy.mock.calls.filter((c) => String(c[1]).includes("멈춤 기록 실패"));
    expect(hits).toHaveLength(1);
    expect(JSON.stringify(hits)).not.toContain(ACCT);
    expect(JSON.stringify(hits)).toContain("3772850****");
  });

  it("검토 Warning 3 — modeOf: 미적재 · 붙은 KB117 87 에 위치 → unknown / 미적재 · 위치 없음 → off", () => {
    const h = make({ ready: false });
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 9n }] }]));
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");
    expect(h.sync.modeOf("KB", "377-28502-101")).toBe("unknown");
  });

  it("검토 Warning 3 — modeOf: 적재 뒤 행 paused → paused · 행 없음 → off · on → on · 덮개 → stopped", async () => {
    const h = make({ rows: [onRow({ accountNo: "55550000111", mode: "paused" }), onRow()] });
    expect(h.sync.modeOf("KB", "55550000111")).toBe("paused");
    expect(h.sync.modeOf("KB", "99990000111")).toBe("off");
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    h.store.state.failUpsert = true;
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    await h.sync.stopAccount("KB", ACCT, legacy("KB117"));
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.get("KB", ACCT)?.mode).toBe("on"); // 표는 그대로 · 덮개만
  });

  it("states — 저장소 미적재 → null", () => {
    const h = make({ ready: false });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]));
    expect(h.sync.states()).toBeNull();
  });

  it("states — 행 없음 계좌(붙은 서버 87 에 있음)는 mode off · 키는 budgetSyncKey · pausedAt 은 행 그대로", () => {
    const h = make({ rows: [onRow({ accountNo: "55550000111", mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" })] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]));
    const states = h.sync.states();
    expect(states?.[ACCT_KEY]).toEqual({ mode: "off", pausedAt: null, stopReasons: [], caughtUp: false });
    expect(states?.[budgetSyncKey("KB", "55550000111")]).toEqual({
      mode: "paused",
      pausedAt: "2026-12-03T12:00:00.000Z",
      stopReasons: [],
      caughtUp: false,
    });
  });

  /** 두 서버 모두 붙고 · 서로의 마지막 체결까지 위치가 있는 기본 판 — caughtUp 시험 바탕. */
  function caughtUpBase(over: { kb117Pos?: bigint; kb120Pos?: bigint; kb117Budget?: number } = {}) {
    const h = make({ rows: [onRow()] });
    h.sync.onCommitted("KB120", { epoch: SERVER_EPOCH.KB120 as string, lastSeq: 120, fills: [{ accountNo: ACCT, maxSeq: 118 }] });
    h.sync.onCommitted("KB117", { epoch: SERVER_EPOCH.KB117 as string, lastSeq: 40, fills: [{ accountNo: ACCT, maxSeq: 33 }] });
    h.deliver(
      "KB117",
      snap("KB117", [
        { accountNo: ACCT, budgetKrw: over.kb117Budget, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: over.kb117Pos ?? 118n }] },
      ]),
    );
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB117 as string, seq: over.kb120Pos ?? 33n }] }]));
    return h;
  }

  it("caughtUp — 붙은 참여 대상 × 다른 참여 출처 모든 쌍에서 아는 위치 ≥ 아는 마지막 체결(같은 epoch) → true", () => {
    const h = caughtUpBase();
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);
  });

  it("caughtUp — 한 쌍이라도 위치 < 마지막 체결 → false", () => {
    const h = caughtUpBase({ kb117Pos: 117n });
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(false);
  });

  it("caughtUp — 출처의 마지막 체결을 모르면 false(경고하지 않는 쪽)", () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 118n }] }]));
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB117 as string, seq: 33n }] }]));
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(false);
  });

  it("caughtUp — 마지막 체결 epoch 와 위치 epoch 가 다르면 false(다른 epoch 위치와 견주지 않는다)", () => {
    const h = caughtUpBase();
    h.sync.onCommitted("KB120", { epoch: epochOf("e2"), lastSeq: 3, fills: [{ accountNo: ACCT, maxSeq: 2 }] });
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(false);
  });

  it("caughtUp — 끊긴 서버(87 없음)는 판정에서 빠진다 · 예수금 0 대상은 빠진다", () => {
    // KB117 위치가 뒤처져 있어도 KB117 이 끊기면(대상 · 출처 모두 빠짐) 쌍 0개 → true.
    const h = caughtUpBase({ kb117Pos: 1n });
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(false);
    h.pipe("KB117").admin.snapshot = null;
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);

    // 예수금 0 인 대상(KB117)은 대상에서 빠진다 — 남은 쌍(KB120 ← KB117)은 따라잡음.
    const z = caughtUpBase({ kb117Pos: 1n, kb117Budget: 0 });
    expect(z.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);
  });

  it("검토 Warning 4 — members 가 KB120 하나뿐(쌍 0개) · on → caughtUp true", () => {
    const h = make({ rows: [onRow({ members: ["KB120"] })] });
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }]));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]));
    expect(h.sync.states()?.[ACCT_KEY]).toMatchObject({ mode: "on", caughtUp: true });
  });

  it("lastBudget — 45-05 가 86 으로 채우기 전에는 undefined", () => {
    const h = make();
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]));
    expect(h.sync.lastBudget("KB117", ACCT)).toBeUndefined();
  });

  it("resetGeneration — 그 서버 대상 상태를 비운다(새 87 전에는 위치를 모른다)", () => {
    const h = make({ ready: false });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 9n }] }]), 2);
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");
    h.sync.resetGeneration("KB117");
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
    // 새 벌은 세대 1 부터 센다 — 눈금이 지워졌으니 세대 1 87 도 받는다.
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: SERVER_EPOCH.KB120 as string, seq: 9n }] }]), 1);
    expect(h.sync.modeOf("KB", ACCT)).toBe("unknown");
  });

  it("공개 입력은 예외를 삼키고 error 로그 — 리스너가 기록기 · AdminConn 을 깨지 않는다", () => {
    const h = make({ rows: [onRow()] });
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.registry.all.mockImplementation(() => {
      throw new Error("registry boom");
    });
    expect(() => h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }]))).not.toThrow();
    expect(() =>
      h.sync.onCommitted("KB120", { epoch: SERVER_EPOCH.KB120 as string, lastSeq: 1, fills: [{ accountNo: ACCT, maxSeq: 1 }] }),
    ).not.toThrow();
    expect(() => h.sync.onSourcePosition("KB120", { epoch: SERVER_EPOCH.KB120 as string, seq: 1 })).not.toThrow();
    expect(errorSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

// ============================================================
// BudgetSync — P45 전달(45-05)
// ============================================================

const E120 = SERVER_EPOCH.KB120 as string;
const E117 = SERVER_EPOCH.KB117 as string;
const ACCT2 = "55550000111";

/** 86 대역 — code · (있으면) 위치 칸. */
function result(code: number, sync?: { epoch: string; seq: bigint; budgetKrw: bigint }): AdminCommandOutcome {
  return {
    kind: "result",
    result: { requestId: 1n, ok: code === 0, code, message: `대역 문장 ${code}`, usersRev: 1n, ...(sync ? { budgetSync: sync } : {}) },
  };
}

/** 대역 서버 — op 11 을 받으면 code 0 · 위치 = 요청 seq · 예수금 = budgetKrw. */
function answerOk(admin: FakeAdmin, budgetKrw = 99_995_000n): void {
  admin.command.mockImplementation(async (input: AdminCommandInput) =>
    result(0, { epoch: input.budgetSyncEpoch ?? "", seq: input.budgetSyncSeq ?? 0n, budgetKrw }),
  );
}

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const FILL = { deltaKrw: -5000n, fills: 1, lastFillSeq: 118n };

describe("BudgetSync — P45 전달(45-05)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  /**
   * 기본 판 — 켜진 계좌(members KB120 · KB117) · KB117 이 87 로 E120 위치(기본 100)를 알려 준 뒤. KB120 확정 위치는 아직 null 이라
   * 접속 직후 작업은 쉰다(시험이 committed 로 깨운다).
   */
  function base(opts: { rows?: BudgetSyncRow[]; kb117Pos?: bigint | null; kb117Budget?: number; journalEpoch?: string | null } = {}) {
    const h = make({ rows: opts.rows ?? [onRow()] });
    const pos = opts.kb117Pos === undefined ? 100n : opts.kb117Pos;
    const account: SnapAccount = { accountNo: ACCT, budgetKrw: opts.kb117Budget, budgetSync: pos === null ? [] : [{ epoch: E120, seq: pos }] };
    h.deliver("KB117", snap("KB117", [account], "journalEpoch" in opts ? { journalEpoch: opts.journalEpoch ?? null } : {}));
    return h;
  }

  const commit120 = (h: ReturnType<typeof harness>, maxSeq = 118, lastSeq = 120, epoch = E120): void =>
    h.sync.onCommitted("KB120", { epoch, lastSeq, fills: [{ accountNo: ACCT, maxSeq }] });

  const ready120 = (h: ReturnType<typeof harness>, seq = 120): void => {
    h.pipe("KB120").writer.pos = { epoch: E120, seq };
  };

  it("기본 — KB120 체결 → KB117 로 op 11 1건(합 · E · 상한 = 확정 위치 seq · prev = 87 위치) · 86 code 0 → 위치 · lastBudget · caughtUp", async () => {
    const h = base();
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetKrw: 0 }])); // KB120 은 예수금 0 — 대상에서 빠진다(KB117 쪽 쌍만 본다)
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    const cmd = h.pipe("KB117").admin.command;
    expect(cmd).toHaveBeenCalledTimes(1);
    expect(cmd.mock.calls[0]?.[0]).toEqual({
      op: ADMIN_OP.AdjustAccountBudget,
      userId: "",
      account: { accountNo: ACCT, name: "", branchNo: "", traderId: "", priority: 0 },
      budgetDeltaKrw: -5000n,
      budgetSyncEpoch: E120,
      budgetSyncSeq: 120n,
      budgetSyncPrevSeq: 100n,
      budgetSyncSet: false,
    });
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.sum).toHaveBeenCalledWith({ gateway: "KB120", epoch: E120, accountNo: ACCT, afterSeq: 100n, uptoSeq: 120n });
    expect(h.sync.lastBudget("KB117", ACCT)).toEqual({ krw: 99_995_000, atMs: h.clock.t });
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
  });

  it("1건 비행 — 비행 중 committed 두 번 → 비행 1건 · 끝난 뒤 정확히 1번 더(상한 = 그때 다시 읽은 확정 위치)", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    const first = deferred<AdminCommandOutcome>();
    answerOk(admin);
    admin.command.mockImplementationOnce(() => first.promise);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(h.sync.counters().inFlight).toBe(1);
    ready120(h, 130);
    commit120(h, 125, 125);
    commit120(h, 130, 130);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    first.resolve(result(0, { epoch: E120, seq: 120n, budgetKrw: 99_995_000n }));
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(admin.command.mock.calls[1]?.[0]).toMatchObject({ budgetSyncSeq: 130n, budgetSyncPrevSeq: 120n });
    expect(h.sum).toHaveBeenLastCalledWith(expect.objectContaining({ afterSeq: 120n, uptoSeq: 130n }));
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(h.sync.counters().inFlight).toBe(0);
  });

  it("합산 증감 0 · 체결 0 → op 11 없음", async () => {
    const h = base();
    ready120(h);
    commit120(h);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("합산 증감 0 · 체결 0 → 그 쌍은 따라잡음으로 기록(relay 재시작 뒤 체결 이벤트 없이도 caughtUp)", async () => {
    const h = make({ rows: [onRow()] });
    ready120(h);
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetKrw: 0 }]));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]));
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(false); // 출처 마지막 체결을 아직 모른다
    await flush();
    expect(h.sum).toHaveBeenCalledWith(expect.objectContaining({ afterSeq: 100n, uptoSeq: 120n }));
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);
  });

  it("체결 있음 · 증감 0(매수만) → 증감 0 op 11 로 위치를 민다", async () => {
    const h = base();
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue({ deltaKrw: 0n, fills: 2, lastFillSeq: 118n });
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command.mock.calls[0]?.[0]).toMatchObject({ budgetDeltaKrw: 0n, budgetSyncSeq: 120n, budgetSyncSet: false });
  });

  it("code 17 → 86 위치부터 즉시 1회 재합산 · 또 17 이면 쉼 · 다음 깨움은 두 번째 86 위치부터", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command
      .mockResolvedValueOnce(result(17, { epoch: E120, seq: 110n, budgetKrw: 1_000_000n }))
      .mockResolvedValueOnce(result(17, { epoch: E120, seq: 115n, budgetKrw: 1_000_000n }));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush(60);
    expect(h.sum.mock.calls.map((c) => [c[0].afterSeq, c[0].uptoSeq])).toEqual([
      [100n, 120n],
      [110n, 120n],
    ]);
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(admin.command.mock.calls[1]?.[0]).toMatchObject({ budgetSyncPrevSeq: 110n, budgetSyncSeq: 120n });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.store.upsert).not.toHaveBeenCalled();
    commit120(h);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(3);
    expect(admin.command.mock.calls[2]?.[0]).toMatchObject({ budgetSyncPrevSeq: 115n });
  });

  it("code 14 → 저절로 멈춤 no_position [KB117] · 뒤 committed 에도 op 11 0건", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    admin.command.mockResolvedValue(result(14));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
  });

  it("code 15 → 저절로 멈춤 same_epoch [KB120, KB117](출처 · 대상 등록 순)", async () => {
    const h = base();
    h.pipe("KB117").admin.command.mockResolvedValue(result(15));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "same_epoch", servers: ["KB120", "KB117"] }]);
  });

  it("code 16 → 멈춤 아님 · 다음 committed 에서 다시 보낸다", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command.mockResolvedValueOnce(result(16));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.store.upsert).not.toHaveBeenCalled();
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(2);
  });

  it("code 8 → 다음 87 전까지 KB117 은 그 계좌 대상 아님 · 같은 세대 87 뒤 다시 보낸다(멈춤 아님)", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command.mockResolvedValueOnce(result(8));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(h.store.upsert).not.toHaveBeenCalled();
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }])); // 같은 세대 — 작업은 안 만든다
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(2);
  });

  it.each([1, 5, 99])("code %i → error 로그 + 저절로 멈춤 relay_error [KB117](의도된 영구 멈춤)", async (code) => {
    const h = base();
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.pipe("KB117").admin.command.mockResolvedValue(result(code));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "relay_error", servers: ["KB117"] }]);
    expect(errorSpy.mock.calls.filter((c) => (c[0] as { code?: number }).code === code)).toHaveLength(1);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
  });

  it("D-02 ④ — KB117 이 E120 위치를 모름 · 예수금 > 0 → op 11 0건 · sum 0회 · no_position [KB117] 멈춤", async () => {
    const h = base({ kb117Pos: null });
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
  });

  it("D-02 ④ — KB117 위치 없음 · 예수금 0 → op 11 0건 · 멈춤 아님", async () => {
    const h = base({ kb117Pos: null, kb117Budget: 0 });
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("노트 규칙 5 — KB117 예수금 0(위치 있음) → 위치 판정 뒤 쉼 · sum 0회 · op 11 0건 · 멈춤 아님", async () => {
    const h = base({ kb117Budget: 0 });
    ready120(h);
    commit120(h);
    await flush();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("KB117 87 journalEpoch \"\"(저널 안 열림) → op 11 0건 · sum 0회 · 멈춤 아님 · upsert 0", async () => {
    const h = base({ journalEpoch: "" });
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("검토 Blocker 1 — KB120 확정 위치 null · KB117 첫 87 · KB120 committed → op 11 0 · sum 0 · upsert 0 · error 0 / 위치가 생긴 뒤 committed → 1건", async () => {
    const h = make({ rows: [onRow()] });
    const errorSpy = vi.spyOn(logger, "error");
    h.pipe("KB120").writer.pos = null;
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]));
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).toHaveBeenCalledTimes(0);
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(errorSpy).not.toHaveBeenCalled();
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
  });

  it("검토 Blocker 1 — 두 서버 확정 위치 null · 두 87 journalEpoch \"\" · 양쪽 committed → 멈춤 0 · upsert 0 · sum 0", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT }], { journalEpoch: "" }));
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT }], { journalEpoch: "" }));
    commit120(h);
    h.sync.onCommitted("KB117", { epoch: E117, lastSeq: 9, fills: [{ accountNo: ACCT, maxSeq: 9 }] });
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sum).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("출처 쌍 깨움 — 첫 87 때 쉬었던 작업을 onSourcePosition 이 체결 없이 깨운다 · 체결 없는 다른 켜진 계좌는 sum 만(증감 0 → op 11 0)", async () => {
    const h = make({ rows: [onRow(), onRow({ accountNo: ACCT2 })] });
    answerOk(h.pipe("KB117").admin);
    h.sum.mockImplementation(async (a) => (a.accountNo === ACCT ? FILL : { deltaKrw: 0n, fills: 0, lastFillSeq: null }));
    h.deliver(
      "KB117",
      snap("KB117", [
        { accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] },
        { accountNo: ACCT2, budgetSync: [{ epoch: E120, seq: 110n }] },
      ]),
    );
    await flush();
    expect(h.sum).not.toHaveBeenCalled(); // 출처 확정 위치 null — 쉼
    ready120(h);
    h.sync.onSourcePosition("KB120", { epoch: E120, seq: 120 });
    await flush();
    expect(h.sum).toHaveBeenCalledWith(expect.objectContaining({ accountNo: ACCT, afterSeq: 100n, uptoSeq: 120n }));
    expect(h.sum).toHaveBeenCalledWith(expect.objectContaining({ accountNo: ACCT2, afterSeq: 110n, uptoSeq: 120n }));
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command.mock.calls[0]?.[0]).toMatchObject({ account: { accountNo: ACCT }, budgetSyncPrevSeq: 100n });
  });

  it("출처 확정 위치 epoch 가 형식 밖(대문자) → op 11 0 · relay_error [KB120] 멈춤 · error 로그 1줄", async () => {
    const h = base();
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.pipe("KB120").writer.pos = { epoch: `20261203-${"ABC".padStart(32, "0")}`, seq: 120 };
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "relay_error", servers: ["KB120"] }]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("KB117 87 epoch == KB120 확정 위치 epoch(둘 다 값) → same_epoch [KB120, KB117] 멈춤 · op 11 0", async () => {
    const h = base({ journalEpoch: E120 }); // 87 때는 KB120 확정 위치 null 이라 같은 epoch 판정이 없다
    expect(h.store.upsert).not.toHaveBeenCalled();
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "same_epoch", servers: ["KB120", "KB117"] }]);
  });

  it("검토 Blocker 2 — KB120 확정 위치 null(새 epoch 커밋 전)인데 옛 epoch 배치 committed(lastSeq 5,000) → op 11 0 · sum 0 · 멈춤 0", async () => {
    const h = base();
    h.pipe("KB120").writer.pos = null;
    commit120(h, 4_990, 5_000, epochOf("01d"));
    await flush();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("D-09 — 끊긴 대상 KB117(87 없음)은 건너뛰고 붙은 참여 대상 KB121 에는 보낸다", async () => {
    const h = make({ rows: [onRow({ members: ["KB120", "KB117", "KB121"] })] });
    const at100 = [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }];
    h.deliver("KB117", snap("KB117", at100));
    h.deliver("KB121", snap("KB121", at100));
    answerOk(h.pipe("KB117").admin);
    answerOk(h.pipe("KB121").admin);
    h.pipe("KB117").admin.snapshot = null; // 끊김
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB121").admin.command).toHaveBeenCalledTimes(1);
  });

  it("D-09 — KB117 admin 세대가 87 기억과 다름(다시 붙음 · 새 87 전) → op 11 0", async () => {
    const h = base();
    answerOk(h.pipe("KB117").admin);
    h.pipe("KB117").admin.generation = 4;
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("노트 규칙 1 — 86 이 돌아오기 전 세대가 바뀌면 86 위치 · 예수금을 기억하지 않는다(새 87 위치부터)", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    const first = deferred<AdminCommandOutcome>();
    answerOk(admin);
    admin.command.mockImplementationOnce(() => first.promise);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    admin.generation = 4; // 다시 붙음
    admin.snapshot = null;
    first.resolve(result(0, { epoch: E120, seq: 120n, budgetKrw: 99_995_000n }));
    await flush();
    expect(h.sync.lastBudget("KB117", ACCT)).toBeUndefined();
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]), 4); // 서버가 되감겼다
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(admin.command.mock.calls[1]?.[0]).toMatchObject({ budgetSyncPrevSeq: 100n });
  });

  it("출처 판정은 서버 키 — KB117 자기 체결은 KB117 로 가지 않고 KB120 로만", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]));
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetSync: [{ epoch: E117, seq: 30n }] }]));
    answerOk(h.pipe("KB117").admin);
    answerOk(h.pipe("KB120").admin);
    h.sum.mockResolvedValue({ deltaKrw: 7000n, fills: 1, lastFillSeq: 33n });
    h.pipe("KB117").writer.pos = { epoch: E117, seq: 40 };
    h.sync.onCommitted("KB117", { epoch: E117, lastSeq: 40, fills: [{ accountNo: ACCT, maxSeq: 33 }] });
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB120").admin.command).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB120").admin.command.mock.calls[0]?.[0]).toMatchObject({ budgetSyncEpoch: E117, budgetSyncSeq: 40n, budgetSyncPrevSeq: 30n });
  });

  it("members 밖 KB121(새 빌드)은 대상도 출처도 아니다 — op 11 0 · 멈춤 0", async () => {
    const h = base();
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]));
    answerOk(h.pipe("KB117").admin);
    answerOk(h.pipe("KB121").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    h.pipe("KB121").writer.pos = { epoch: SERVER_EPOCH.KB121 as string, seq: 50 };
    h.sync.onCommitted("KB121", { epoch: SERVER_EPOCH.KB121 as string, lastSeq: 50, fills: [{ accountNo: ACCT, maxSeq: 50 }] });
    h.sync.onSourcePosition("KB121", { epoch: SERVER_EPOCH.KB121 as string, seq: 50 });
    await flush();
    expect(h.pipe("KB121").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1); // KB120 몫만
    expect(h.sum.mock.calls.every((c) => c[0].gateway === "KB120")).toBe(true);
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ["paused", [onRow({ mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" })]],
    ["stopped", [onRow({ mode: "stopped", stopReasons: [{ kind: "no_position", servers: ["KB117"] }] })]],
    ["행 없음", []],
  ] as const)("모드 %s 계좌 → op 11 0 · sum 0", async (_label, rows) => {
    const h = base({ rows: [...rows] });
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    h.sync.onSourcePosition("KB120", { epoch: E120, seq: 120 });
    await flush();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("접속 직후 — 대상 새 세대의 첫 87 → 밀린 구간 1회 · 같은 세대의 두 번째 87 → sum 0 · op 11 0(위치 · 예수금만 갱신)", async () => {
    const h = make({ rows: [onRow()] });
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]), 2);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: 777, budgetSync: [{ epoch: E120, seq: 110n }] }]), 2);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
    // 다시 붙은 새 세대 — 그 87 위치부터 한 번 더
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 110n }] }]), 4);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(2);
    expect(h.sum).toHaveBeenLastCalledWith(expect.objectContaining({ afterSeq: 110n, uptoSeq: 120n }));
  });

  it("상태 표 적재가 87 보다 늦으면 적재 직후 붙은 대상마다 접속 직후 1회를 한다", async () => {
    const h = make({ ready: false });
    answerOk(h.pipe("KB117").admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }]));
    await flush();
    expect(h.sum).not.toHaveBeenCalled();
    h.store.markReady([onRow()]);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command).toHaveBeenCalledTimes(1);
  });

  it("송신 자리 재확인 — 합산 동안 KB117 세대가 바뀌면 op 11 을 보내지 않는다", async () => {
    const h = base();
    const held = deferred<Awaited<ReturnType<BudgetSyncSum>>>();
    answerOk(h.pipe("KB117").admin);
    h.sum.mockImplementationOnce(() => held.promise);
    ready120(h);
    commit120(h);
    await flush();
    h.pipe("KB117").admin.generation = 4; // 다시 붙음 — 새 87 전
    held.resolve(FILL);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("합산 동안 계좌가 멈춤(paused)으로 바뀌면 op 11 을 보내지 않는다", async () => {
    const h = base();
    const held = deferred<Awaited<ReturnType<BudgetSyncSum>>>();
    answerOk(h.pipe("KB117").admin);
    h.sum.mockImplementationOnce(() => held.promise);
    ready120(h);
    commit120(h);
    await flush();
    await h.store.upsert(onRow({ mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" }));
    held.resolve(FILL);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("예수금은 87 값과 86 기억 중 나중 것 — 86 예수금 0 뒤 쉼 · 같은 세대 87 이 값을 주면 다시 보낸다", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin, 0n); // 86 이 한도 0 을 돌려준다
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    ready120(h, 130);
    commit120(h, 130, 130);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(1); // 86 기억(0)이 87(1,000,000)보다 나중 — ⑨ 에서 쉼
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: 500_000, budgetSync: [{ epoch: E120, seq: 120n }] }]));
    commit120(h, 130, 130);
    await flush();
    expect(h.sum).toHaveBeenCalledTimes(2);
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(admin.command.mock.calls[1]?.[0]).toMatchObject({ budgetSyncPrevSeq: 120n, budgetSyncSeq: 130n });
  });

  it("timeout · offline → 멈춤 아님 · 다음 깨움에서 다시", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command.mockResolvedValueOnce({ kind: "timeout" });
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(h.store.upsert).not.toHaveBeenCalled();
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(admin.command.mock.calls[1]?.[0]).toMatchObject({ budgetSyncPrevSeq: 100n });
  });

  it("sum 실패 → error 로그 · op 11 0 · 멈춤 아님", async () => {
    const h = base();
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.sum.mockRejectedValue(new Error(`rpc 실패 account_no=${ACCT}`));
    ready120(h);
    commit120(h);
    await flush();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(ACCT);
  });

  it("counters — 마지막 송신 시각 · code 별 횟수", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command.mockResolvedValueOnce(result(17, { epoch: E120, seq: 110n, budgetKrw: 1n }));
    h.sum.mockResolvedValue(FILL);
    expect(h.sync.counters()).toEqual({ inFlight: 0, lastSentAtMs: null, codeCounts: {}, seqRegressionSources: 0 });
    ready120(h);
    commit120(h);
    await flush(60);
    expect(h.sync.counters()).toMatchObject({ inFlight: 0, lastSentAtMs: h.clock.t, codeCounts: { "0": 1, "17": 1 } });
  });

  it("검토 Warning 7 — seqRegressionSources: KB120 기록기 seqRegressions 2 · KB117 0 → 1 / 둘 다 0 → 0", () => {
    const h = make({ rows: [onRow()] });
    expect(h.sync.counters().seqRegressionSources).toBe(0);
    h.pipe("KB120").writer.seqRegressions = 2;
    expect(h.sync.counters().seqRegressionSources).toBe(1);
    h.pipe("KB120").writer.seqRegressions = 0;
    expect(h.sync.counters().seqRegressionSources).toBe(0);
  });

  it("T-19-14 — op 11 송신 · 결과 · 거부 로그에 계좌번호 원문이 없다(마스킹만)", async () => {
    const h = base();
    const spies = (["debug", "info", "warn", "error"] as const).map((lvl) =>
      vi.spyOn(logger, lvl).mockImplementation((() => undefined) as never),
    );
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command
      .mockResolvedValueOnce(result(17, { epoch: E120, seq: 110n, budgetKrw: 1n }))
      .mockResolvedValueOnce(result(0, { epoch: E120, seq: 120n, budgetKrw: 1n }))
      .mockResolvedValueOnce(result(1));
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush(60);
    ready120(h, 130);
    commit120(h, 130, 130);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(3);
    const all = JSON.stringify(spies.flatMap((s) => s.mock.calls), (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain(ACCT);
    expect(all).toContain("3772850****");
  });
});

// ============================================================
// BudgetSync — P45 epoch 변경(45-06 T1)
// ============================================================

/** KB120 의 옛 저널 epoch(= 87 기본 E120) · 새 epoch. */
const E1 = E120;
const E2 = epochOf("e2");

/** op 11 칸만 뽑는다(순서 단언용). */
function adj(input: AdminCommandInput | undefined) {
  return {
    account: input?.account?.accountNo,
    epoch: input?.budgetSyncEpoch,
    seq: input?.budgetSyncSeq,
    prev: input?.budgetSyncPrevSeq,
    set: input?.budgetSyncSet,
    delta: input?.budgetDeltaKrw,
  };
}

describe("BudgetSync — P45 epoch 변경(45-06)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  /** KB117 이 87 로 위치(기본 E1 = 300)를 알려 준 판 — KB120 확정 위치는 아직 null(접속 직후 작업은 쉰다). */
  function setup(opts: { rows?: BudgetSyncRow[]; accounts?: SnapAccount[]; kb117Budget?: number } = {}) {
    const h = make({ rows: opts.rows ?? [onRow()] });
    h.deliver("KB117", snap("KB117", opts.accounts ?? [{ accountNo: ACCT, budgetKrw: opts.kb117Budget, budgetSync: [{ epoch: E1, seq: 300n }] }]));
    return h;
  }

  /** KB120 저널이 E2 로 다시 열린 뒤 첫 E2 배치 커밋 — 확정 위치 { E2, seq } · 이전 이름표 E1 · committed + position 신호. */
  function firstE2Commit(h: ReturnType<typeof harness>, seq = 3, fills: { accountNo: string; maxSeq: number }[] = [{ accountNo: ACCT, maxSeq: seq }]) {
    const w = h.pipe("KB120").writer;
    w.pos = { epoch: E2, seq };
    w.prev = E1;
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: seq, fills });
    h.sync.onSourcePosition("KB120", { epoch: E2, seq });
  }

  /** sum 대역 — (계좌, epoch) 별 정해 둔 값 · 없으면 0. */
  function sumBy(h: ReturnType<typeof harness>, table: Record<string, Awaited<ReturnType<BudgetSyncSum>>>) {
    h.sum.mockImplementation(async (a) => table[`${a.accountNo}|${a.epoch}`] ?? { deltaKrw: 0n, fills: 0, lastFillSeq: null });
  }

  it("검토 Blocker 2 — 확정 위치 null 동안 옛 E1 배치 committed → 아무것도 안 감 · 첫 E2 커밋 뒤 옛 꼬리 → E2 위치 설정 0 → E2 평소 순서", async () => {
    const h = setup();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    sumBy(h, {
      [`${ACCT}|${E1}`]: { deltaKrw: -2000n, fills: 2, lastFillSeq: 340n },
      [`${ACCT}|${E2}`]: { deltaKrw: -1000n, fills: 1, lastFillSeq: 3n },
    });
    // 저널이 E2 로 다시 열림(확정 위치 null) · 큐에 남았던 E1 배치가 적재됨
    h.pipe("KB120").writer.pos = null;
    h.sync.onCommitted("KB120", { epoch: E1, lastSeq: 5_040, fills: [{ accountNo: ACCT, maxSeq: 5_030 }] });
    await flush();
    expect(admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
    // 첫 E2 배치 커밋
    firstE2Commit(h);
    await flush(80);
    expect(h.sum.mock.calls.map((c) => c[0])).toEqual([
      { gateway: "KB120", epoch: E1, accountNo: ACCT, afterSeq: 300n, uptoSeq: INT64_MAX_SEQ },
      { gateway: "KB120", epoch: E2, accountNo: ACCT, afterSeq: 0n, uptoSeq: 3n },
    ]);
    expect(admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E1, seq: 340n, prev: 300n, set: false, delta: -2000n },
      { account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E2, seq: 3n, prev: 0n, set: false, delta: -1000n },
    ]);
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("wait 깨움 — 첫 E2 배치에 체결 없던 계좌 B 도 position 신호로 옛 꼬리 → E2 위치 설정 0 → E2 합산", async () => {
    const h = setup({
      rows: [onRow(), onRow({ accountNo: ACCT2 })],
      accounts: [
        { accountNo: ACCT, budgetSync: [{ epoch: E1, seq: 300n }] },
        { accountNo: ACCT2, budgetSync: [{ epoch: E1, seq: 200n }] },
      ],
    });
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    sumBy(h, {
      [`${ACCT}|${E1}`]: { deltaKrw: -2000n, fills: 2, lastFillSeq: 340n },
      [`${ACCT}|${E2}`]: { deltaKrw: -1000n, fills: 1, lastFillSeq: 3n },
      [`${ACCT2}|${E1}`]: { deltaKrw: -700n, fills: 1, lastFillSeq: 250n },
    });
    h.pipe("KB120").writer.pos = null;
    firstE2Commit(h, 3, [{ accountNo: ACCT, maxSeq: 3 }]);
    await flush(120);
    expect(h.sum).toHaveBeenCalledWith({ gateway: "KB120", epoch: E1, accountNo: ACCT2, afterSeq: 200n, uptoSeq: INT64_MAX_SEQ });
    expect(h.sum).toHaveBeenCalledWith({ gateway: "KB120", epoch: E2, accountNo: ACCT2, afterSeq: 0n, uptoSeq: 3n });
    const forB = admin.command.mock.calls.map((c) => adj(c[0])).filter((c) => c.account === ACCT2);
    expect(forB).toEqual([
      { account: ACCT2, epoch: E1, seq: 250n, prev: 200n, set: false, delta: -700n },
      { account: ACCT2, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
    ]);
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("검토 pass-2 Warning 1 — relay 재시작 뒤 이전 epoch: 기록기 이름표로 옛 꼬리 → 위치 설정 → 평소 / 첫 E2 커밋 전에는 0건", async () => {
    // 새 BudgetSync — KB120 의 E1 committed · position 을 한 번도 받지 않았다. 기록기는 커서 (E1, 50) 적재 → beginEpoch(E2).
    const h = setup({ accounts: [{ accountNo: ACCT, budgetSync: [{ epoch: E1, seq: 40n }] }] });
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    sumBy(h, {
      [`${ACCT}|${E1}`]: { deltaKrw: -300n, fills: 1, lastFillSeq: 48n },
      [`${ACCT}|${E2}`]: { deltaKrw: -100n, fills: 1, lastFillSeq: 2n },
    });
    const w = h.pipe("KB120").writer;
    w.pos = null;
    w.prev = null;
    h.sync.onCommitted("KB120", { epoch: E1, lastSeq: 50, fills: [{ accountNo: ACCT, maxSeq: 49 }] });
    await flush();
    expect(admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
    firstE2Commit(h);
    await flush(80);
    expect(h.sum.mock.calls[0]?.[0]).toEqual({ gateway: "KB120", epoch: E1, accountNo: ACCT, afterSeq: 40n, uptoSeq: INT64_MAX_SEQ });
    expect(admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E1, seq: 48n, prev: 40n, set: false, delta: -300n },
      { account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E2, seq: 3n, prev: 0n, set: false, delta: -100n },
    ]);
    expect(h.store.upsert).toHaveBeenCalledTimes(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("꼬리 합산의 계좌번호 — 저널 원문을 모르면(그 계좌 체결을 본 적 없음) 평소 합산과 같은 대상 87 원문을 쓴다", async () => {
    const h = setup({ rows: [onRow({ accountNo: "3772850-2101" })] }); // 상태 표 행은 하이픈 모양 · 87 은 원문 ACCT
    answerOk(h.pipe("KB117").admin);
    sumBy(h, { [`${ACCT}|${E1}`]: { deltaKrw: -300n, fills: 1, lastFillSeq: 310n } });
    firstE2Commit(h, 3, []); // 첫 E2 배치에 이 계좌 체결 없음 — position 신호로 깨어난다
    await flush(80);
    expect(h.sum.mock.calls.map((c) => [c[0].epoch, c[0].accountNo])).toEqual([
      [E1, ACCT],
      [E2, ACCT],
    ]);
    expect(adj(h.pipe("KB117").admin.command.mock.calls[0]?.[0])).toMatchObject({ epoch: E1, seq: 310n, prev: 300n, delta: -300n });
  });

  it("앞 epoch 꼬리에 체결 0 → 꼬리 op 11 없이 위치 설정만 · 이어서 E2 평소", async () => {
    const h = setup();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    sumBy(h, { [`${ACCT}|${E2}`]: { deltaKrw: -1000n, fills: 1, lastFillSeq: 3n } });
    firstE2Commit(h);
    await flush(80);
    expect(h.sum.mock.calls[0]?.[0]).toMatchObject({ epoch: E1, afterSeq: 300n, uptoSeq: INT64_MAX_SEQ });
    expect(admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E2, seq: 3n, prev: 0n, set: false, delta: -1000n },
    ]);
  });

  it("KB117 이 E1 · E2 둘 다 위치 없음(예수금 > 0) → no_position 멈춤 · op 11 0", async () => {
    const h = setup({ accounts: [{ accountNo: ACCT, budgetSync: [{ epoch: epochOf("0dd"), seq: 9n }] }] });
    answerOk(h.pipe("KB117").admin);
    firstE2Commit(h);
    await flush(60);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
  });

  it("기록기 previousEpoch() null(쌍의 epoch 가 첫 epoch) · KB117 에 E2 위치 없음 → no_position 멈춤 · op 11 0", async () => {
    const h = setup();
    answerOk(h.pipe("KB117").admin);
    const w = h.pipe("KB120").writer;
    w.pos = { epoch: E2, seq: 3 };
    w.prev = null;
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: 3, fills: [{ accountNo: ACCT, maxSeq: 3 }] });
    await flush(60);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
  });

  it("잃은 위치 — 이 프로세스가 KB117 의 E2 위치를 본 뒤 새 세대 87 에서 E2 가 사라지고 E1 만 남음 → 위치 설정 0 · no_position 멈춤", async () => {
    const h = setup({ accounts: [{ accountNo: ACCT, budgetSync: [{ epoch: E1, seq: 300n }, { epoch: E2, seq: 5n }] }] });
    answerOk(h.pipe("KB117").admin);
    // 새 세대 87 — 같은 epoch 중복 위치를 서버가 버렸다(노트 「추가 — 리뷰 수정」)
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E1, seq: 300n }] }]), 4);
    firstE2Commit(h);
    await flush(60);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
  });

  it("계기 규칙 — 예수금 0 · E1 위치만 → 평소 깨움에서 꼬리 없이 위치 설정 1건 · E2 sum 0 / 뒤 committed 0건 / 첫 E2 커밋 전 0건", async () => {
    const h = setup({ kb117Budget: 0 });
    const admin = h.pipe("KB117").admin;
    answerOk(admin, 0n);
    h.sum.mockResolvedValue(FILL);
    h.pipe("KB120").writer.pos = null;
    h.sync.onCommitted("KB120", { epoch: E1, lastSeq: 400, fills: [{ accountNo: ACCT, maxSeq: 399 }] });
    await flush();
    expect(admin.command).not.toHaveBeenCalled();
    firstE2Commit(h);
    await flush(80);
    expect(h.sum).not.toHaveBeenCalled();
    expect(admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([{ account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n }]);
    expect(h.store.upsert).not.toHaveBeenCalled();
    // E2 위치를 가진 뒤의 평소 committed → ⑨ 쉼
    h.pipe("KB120").writer.pos = { epoch: E2, seq: 5 };
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: 5, fills: [{ accountNo: ACCT, maxSeq: 5 }] });
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(h.sum).not.toHaveBeenCalled();
  });

  it("예수금 0 · E1 · E2 둘 다 위치 없음 / previousEpoch() null → op 11 0 · sum 0 · 멈춤 0 · upsert 0", async () => {
    const h = setup({ kb117Budget: 0, accounts: [{ accountNo: ACCT, budgetKrw: 0, budgetSync: [] }] });
    answerOk(h.pipe("KB117").admin, 0n);
    firstE2Commit(h);
    await flush(60);
    const h2 = setup({ kb117Budget: 0 });
    answerOk(h2.pipe("KB117").admin, 0n);
    const w = h2.pipe("KB120").writer;
    w.pos = { epoch: E2, seq: 3 };
    w.prev = null;
    h2.sync.onCommitted("KB120", { epoch: E2, lastSeq: 3, fills: [{ accountNo: ACCT, maxSeq: 3 }] });
    await flush(60);
    for (const x of [h, h2]) {
      expect(x.pipe("KB117").admin.command).not.toHaveBeenCalled();
      expect(x.sum).not.toHaveBeenCalled();
      expect(x.store.upsert).not.toHaveBeenCalled();
      expect(x.sync.modeOf("KB", ACCT)).toBe("on");
    }
  });

  it("위치 설정 86 code 1 → 그 작업 쉼(위치 기억 안 함 · 멈춤 아님) · 다음 committed 에서 다시 위치 설정", async () => {
    const h = setup();
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    admin.command.mockResolvedValueOnce(result(1));
    sumBy(h, { [`${ACCT}|${E2}`]: { deltaKrw: -1000n, fills: 1, lastFillSeq: 3n } });
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    firstE2Commit(h);
    await flush(80);
    expect(admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([{ account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n }]);
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: 3, fills: [{ accountNo: ACCT, maxSeq: 3 }] });
    await flush(80);
    expect(admin.command.mock.calls.map((c) => adj(c[0])).slice(1)).toEqual([
      { account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E2, seq: 3n, prev: 0n, set: false, delta: -1000n },
    ]);
  });

  it.each([
    [14, { kind: "no_position", servers: ["KB117"] }],
    [15, { kind: "same_epoch", servers: ["KB120", "KB117"] }],
  ] as const)("위치 설정 86 code %i → 45-05 분기 그대로 멈춤 · 평소 op 11 없음", async (code, reason) => {
    const h = setup();
    const admin = h.pipe("KB117").admin;
    admin.command.mockResolvedValue(result(code));
    firstE2Commit(h);
    await flush(80);
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(adj(admin.command.mock.calls[0]?.[0])).toMatchObject({ epoch: E2, seq: 0n, set: true });
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([reason]);
  });
});

// ============================================================
// BudgetSync — P45 전진 · 예수금 0(45-06 T2)
// ============================================================

describe("BudgetSync — P45 전진 · 예수금 0(45-06)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  /** KB117 이 87 로 위치를 알려 준 판(기본 E120 = 100 · 예수금 1,000,000) — KB120 확정 위치는 아직 null. */
  function setup(opts: { positions?: AdminBudgetSyncPos[]; kb117Budget?: number; rows?: BudgetSyncRow[] } = {}) {
    const h = make({ rows: opts.rows ?? [onRow()] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: opts.kb117Budget, budgetSync: opts.positions ?? [{ epoch: E120, seq: 100n }] }]));
    return h;
  }

  /** KB120 확정 위치를 { epoch, seq } 로 두고 그 계좌 체결 없는 committed 1건. */
  function quietCommit(h: ReturnType<typeof harness>, seq: number, epoch = E120) {
    h.pipe("KB120").writer.pos = { epoch, seq };
    h.sync.onCommitted("KB120", { epoch, lastSeq: seq, fills: [{ accountNo: "99990000111", maxSeq: seq }] });
  }

  it("뒤처짐 > 2,000 → 증감 0 전진 1건(seq = 확정 위치 · prev = 위치) · 60초 안 0건 · 60초 뒤 다시 1건", async () => {
    const h = setup();
    const admin = h.pipe("KB117").admin;
    admin.command.mockResolvedValue({ kind: "timeout" }); // 위치를 기억하지 않게 — 뒤처짐이 남는다
    quietCommit(h, 100 + BUDGET_SYNC_LAG_SEQ + 100);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(adj(admin.command.mock.calls[0]?.[0])).toEqual({ account: ACCT, epoch: E120, seq: 2_200n, prev: 100n, set: false, delta: 0n });
    h.clock.t += BUDGET_SYNC_ADVANCE_MIN_MS - 1_000;
    quietCommit(h, 2_300);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(1);
    h.clock.t += 2_000;
    quietCommit(h, 2_400);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(2);
    expect(adj(admin.command.mock.calls[1]?.[0])).toMatchObject({ seq: 2_400n, prev: 100n, delta: 0n });
  });

  it("뒤처짐 ≤ 2,000 → 0건", async () => {
    const h = setup();
    answerOk(h.pipe("KB117").admin);
    quietCommit(h, 100 + BUDGET_SYNC_LAG_SEQ);
    await flush(60);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("검토 Blocker 2 — 확정 위치 null(E2 커밋 전 · 옛 E1 seq 5,000) · KB117 E2 = 0 · E1 = 300 · 체결 없는 E1 committed → 전진 0건", async () => {
    const h = setup({ positions: [{ epoch: E1, seq: 300n }, { epoch: E2, seq: 0n }] });
    answerOk(h.pipe("KB117").admin);
    h.pipe("KB120").writer.pos = null;
    h.sync.onCommitted("KB120", { epoch: E1, lastSeq: 5_000, fills: [{ accountNo: "99990000111", maxSeq: 5_000 }] });
    await flush(60);
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
  });

  it("예수금 0 · 쌍 epoch 위치 있음 — 체결 committed → 0건 / 뒤처짐 > 2,000 → 증감 0 전진 1건(sum 0회)", async () => {
    const h = setup({ kb117Budget: 0 });
    const admin = h.pipe("KB117").admin;
    answerOk(admin, 0n);
    h.sum.mockResolvedValue(FILL);
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 120 };
    h.sync.onCommitted("KB120", { epoch: E120, lastSeq: 120, fills: [{ accountNo: ACCT, maxSeq: 118 }] });
    await flush(60);
    expect(admin.command).not.toHaveBeenCalled();
    quietCommit(h, 2_500);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(adj(admin.command.mock.calls[0]?.[0])).toEqual({ account: ACCT, epoch: E120, seq: 2_500n, prev: 100n, set: false, delta: 0n });
    expect(h.sum).not.toHaveBeenCalled();
  });

  it("prepareWrite — 예수금 0 대상만 출처별 증감 0 전진(seq = 출처 확정 위치) · 예수금 > 0 · 두 위치 없는 0 대상 · 확정 위치 null 출처 0건 · 멈춤 0", async () => {
    const h = make({ rows: [onRow({ members: ["KB120", "KB117", "KB121"] })] });
    const E121 = SERVER_EPOCH.KB121 as string;
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 500 };
    h.pipe("KB117").writer.pos = { epoch: E117, seq: 50 };
    h.pipe("KB121").writer.pos = null;
    for (const k of ["KB120", "KB117", "KB121"]) answerOk(h.pipe(k).admin, 0n);
    answerOk(h.pipe("KB121").admin);
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: 0, budgetSync: [{ epoch: E120, seq: 100n }, { epoch: E121, seq: 10n }] }]));
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 500n }, { epoch: E117, seq: 50n }] }]));
    h.deliver("KB120", snap("KB120", [{ accountNo: ACCT, budgetKrw: 0, budgetSync: [] }]));
    await flush(60);
    for (const k of ["KB120", "KB117", "KB121"]) h.pipe(k).admin.command.mockClear();
    h.sum.mockClear();
    await h.sync.prepareWrite("KB", ACCT);
    expect(h.pipe("KB117").admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E120, seq: 500n, prev: 100n, set: false, delta: 0n },
    ]);
    expect(h.pipe("KB121").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("계기 규칙 — 평소 깨움의 위치 설정이 쉰 뒤: 체결 없는 committed 0건 · prepareWrite 가 위치 설정 → 증감 0 전진 · 뒤 예수금 > 0 이면 E2 만 합산", async () => {
    const h = setup({ kb117Budget: 0, positions: [{ epoch: E1, seq: 300n }] });
    const admin = h.pipe("KB117").admin;
    admin.command.mockResolvedValue({ kind: "timeout" });
    h.sum.mockResolvedValue({ deltaKrw: -500n, fills: 1, lastFillSeq: 44n });
    const w = h.pipe("KB120").writer;
    w.pos = { epoch: E2, seq: 3 };
    w.prev = E1;
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: 3, fills: [{ accountNo: ACCT, maxSeq: 3 }] });
    h.sync.onSourcePosition("KB120", { epoch: E2, seq: 3 });
    await flush(60);
    const afterWake = admin.command.mock.calls.length;
    expect(afterWake).toBeGreaterThan(0);
    expect(admin.command.mock.calls.every((c) => c[0].budgetSyncSet === true)).toBe(true);
    quietCommit(h, 40, E2);
    await flush(60);
    expect(admin.command).toHaveBeenCalledTimes(afterWake);
    answerOk(admin, 0n);
    await h.sync.prepareWrite("KB", ACCT);
    expect(admin.command.mock.calls.slice(afterWake).map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E2, seq: 0n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E2, seq: 40n, prev: 0n, set: false, delta: 0n },
    ]);
    expect(h.sum).not.toHaveBeenCalled();
    expect(admin.command.mock.calls.every((c) => c[0].budgetDeltaKrw === 0n)).toBe(true);
    // 그 뒤 KB117 예수금 > 0 — 새 세대 87(E2 = 40) · 확정 위치 { E2, 45 } · 그 계좌 체결 committed
    answerOk(admin);
    const before = admin.command.mock.calls.length;
    w.pos = { epoch: E2, seq: 45 };
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E1, seq: 300n }, { epoch: E2, seq: 40n }] }]), 4);
    h.sync.onCommitted("KB120", { epoch: E2, lastSeq: 45, fills: [{ accountNo: ACCT, maxSeq: 44 }] });
    await flush(60);
    expect(h.sum.mock.calls.length).toBeGreaterThan(0);
    expect(h.sum.mock.calls.every((c) => c[0].epoch === E2 && c[0].afterSeq === 40n && c[0].uptoSeq === 45n)).toBe(true);
    expect(admin.command.mock.calls.slice(before).every((c) => c[0].budgetSyncSet === false && c[0].budgetSyncEpoch === E2)).toBe(true);
  });
});

// ============================================================
// BudgetSyncStore
// ============================================================

type SelectResult = { data: unknown; error: unknown };

function fakeSupabase() {
  const selects: SelectResult[] = [];
  const upserts: Array<{ payload: Record<string, unknown>; opts: unknown }> = [];
  const state = { upsertError: null as unknown, selectCalls: 0 };
  const supabase = {
    from: (table: string) => {
      if (table !== "dma_budget_sync_accounts") throw new Error(`unexpected table ${table}`);
      return {
        select: (_cols: string) => {
          state.selectCalls += 1;
          return Promise.resolve(selects.shift() ?? { data: [], error: null });
        },
        upsert: (payload: Record<string, unknown>, opts: unknown) => {
          upserts.push({ payload, opts });
          return Promise.resolve({ data: null, error: state.upsertError });
        },
      };
    },
  } as unknown as SupabaseClient;
  return { supabase, selects, upserts, state };
}

const DB_ROW = {
  broker: "KB",
  account_no: "37728502101",
  mode: "on",
  members: ["KB120", "KB117"],
  stop_reasons: [],
  enabled_at: "2026-12-03T11:00:00+00:00",
  paused_at: null,
  stopped_at: null,
  updated_by: "admin",
};

describe("BudgetSyncStore", () => {
  const stores: BudgetSyncStore[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    for (const s of stores) s.close();
    stores.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("부팅 select 실패 → ready false · 백오프 뒤 재시도 성공 → ready true · whenReady 풀림", async () => {
    const db = fakeSupabase();
    db.selects.push({ data: null, error: { code: "57014", message: "timeout", details: "SECRET" } }, { data: [DB_ROW], error: null });
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    const store = new BudgetSyncStore({ supabase: db.supabase, retryBaseMs: 100, retryMaxMs: 1_000 });
    stores.push(store);
    let readyResolved = false;
    void store.whenReady().then(() => {
      readyResolved = true;
    });
    store.start();
    await flush();
    expect(store.ready).toBe(false);
    expect(store.notReadyForMs()).not.toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("SECRET");
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(db.state.selectCalls).toBe(2);
    expect(store.ready).toBe(true);
    expect(store.notReadyForMs()).toBeNull();
    expect(readyResolved).toBe(true);
    expect(store.all()).toHaveLength(1);
  });

  it("get — 하이픈 계좌번호 377-28502-101 이 37728502101 행을 찾는다 · 모양 위반 행은 버리고 warn", async () => {
    const db = fakeSupabase();
    db.selects.push({ data: [DB_ROW, { ...DB_ROW, account_no: "1", mode: "weird" }], error: null });
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    const store = new BudgetSyncStore({ supabase: db.supabase });
    stores.push(store);
    store.start();
    await flush();
    expect(store.ready).toBe(true);
    expect(store.get("KB", "377-28502-101")).toMatchObject({ broker: "KB", accountNo: "37728502101", mode: "on", members: ["KB120", "KB117"] });
    expect(store.get("KB", "1")).toBeUndefined();
    expect(store.all()).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("upsert — 성공 뒤에만 메모리 교체(onConflict broker,account_no · snake_case) · 실패면 reject 하고 메모리 불변", async () => {
    const db = fakeSupabase();
    db.selects.push({ data: [DB_ROW], error: null });
    const store = new BudgetSyncStore({ supabase: db.supabase });
    stores.push(store);
    store.start();
    await flush();

    const stopped: BudgetSyncRow = { ...onRow(), mode: "stopped", stopReasons: [legacy("KB117")], stoppedAt: "2026-12-03T12:00:00.000Z" };
    await store.upsert(stopped);
    expect(db.upserts[0]?.opts).toEqual({ onConflict: "broker,account_no" });
    expect(db.upserts[0]?.payload).toMatchObject({
      broker: "KB",
      account_no: ACCT,
      mode: "stopped",
      members: ["KB120", "KB117"],
      stop_reasons: [legacy("KB117")],
      stopped_at: "2026-12-03T12:00:00.000Z",
      updated_by: "admin",
    });
    expect(store.get("KB", ACCT)?.mode).toBe("stopped");

    db.state.upsertError = { code: "23503", message: "fk", details: "Failing row contains (KB, 37728502101)" };
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    await expect(store.upsert({ ...stopped, mode: "paused" })).rejects.toThrow(/dma_budget_sync_accounts/);
    expect(store.get("KB", ACCT)?.mode).toBe("stopped");
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(ACCT);
  });
});
