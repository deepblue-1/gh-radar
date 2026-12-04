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
  BUDGET_SYNC_RETRY_BASE_MS,
  BUDGET_SYNC_RETRY_MAX_ATTEMPTS,
  BUDGET_SYNC_RETRY_MAX_MS,
  BudgetSync,
  BudgetSyncBaselineStoreError,
  BudgetSyncBusyError,
  BudgetSyncNoMasterError,
  BudgetSyncNotOnError,
  BudgetSyncStoreError,
  budgetSyncGateCodeOf,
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
  /** `master` — undefined = 행 원문(없으면 받은 값) · null = 마스터에 없음 · "fail" = 조회 실패(리뷰 WR-04). */
  const state = { ready, failUpsert: false, holdUpsert: null as null | Promise<void>, master: undefined as string | null | "fail" | undefined };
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
    masterAccountNo: vi.fn(async (broker: DmaBroker, accountNo: string): Promise<string | null> => {
      if (state.master === "fail") throw new Error("dma_accounts 조회 실패");
      if (state.master !== undefined) return state.master;
      return map.get(budgetSyncKey(broker, accountNo))?.accountNo ?? accountNo;
    }),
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
  return { sync, store, clock, sum, registry, pipe, deliver, deps };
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

  it("리뷰 WR-07 — 사람 멈춤 뒤 늦게 온 86 code 14 는 paused 를 stopped 로 덮지 않는다(pausedAt 그대로 · 멈춤 쓰기 0)", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    const late = deferred<AdminCommandOutcome>();
    admin.command.mockReturnValueOnce(late.promise);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    await h.sync.pause("KB", ACCT, "admin@x");
    late.resolve(result(14));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("paused");
    expect(h.store.upsert).toHaveBeenCalledTimes(1); // 사람 멈춤 1건뿐
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "paused" });
  });

  it("리뷰 WR-07 — 보낸 뒤 기준점 맞추기로 다시 켠 행(enabledAt 바뀜)은 늦은 86 code 15 로 멈추지 않는다", async () => {
    const h = base();
    const admin = h.pipe("KB117").admin;
    const late = deferred<AdminCommandOutcome>();
    admin.command.mockReturnValueOnce(late.promise);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    await h.store.upsert(onRow({ enabledAt: "2026-12-04T01:00:00.000Z" })); // 다시 켬(다른 enabledAt)
    h.store.upsert.mockClear();
    late.resolve(result(15));
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("리뷰 WR-07 — stopAccount(사람이 누른 절차의 기록)는 paused 계좌도 stopped 로 기록한다", async () => {
    const h = make({ rows: [onRow({ mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" })] });
    await h.sync.stopAccount("KB", ACCT, legacy("KB121"));
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "stopped", stopReasons: [legacy("KB121")] });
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

  // ---------------- 리뷰 WR-01 — 일시 실패 뒤 늦은 다시 깨움 ----------------

  /** 가짜 타이머(setTimeout · clearTimeout 만) 안에서 돈다 — 마이크로태스크 `flush` 는 그대로. */
  async function withFakeTimers(fn: () => Promise<void>): Promise<void> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await fn();
    } finally {
      vi.useRealTimers();
    }
  }

  it("리뷰 WR-01 — 합산 실패 뒤 같은 계좌 체결이 다시 오지 않아도 30초 뒤 한 번 다시 돌아 op 11 을 보낸다", async () => {
    await withFakeTimers(async () => {
      const h = base();
      const admin = h.pipe("KB117").admin;
      answerOk(admin);
      vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
      h.sum.mockRejectedValueOnce(new Error("rpc 순간 오류"));
      h.sum.mockResolvedValue(FILL);
      ready120(h);
      commit120(h);
      await flush();
      expect(admin.command).not.toHaveBeenCalled();
      vi.advanceTimersByTime(BUDGET_SYNC_RETRY_BASE_MS - 1);
      await flush();
      expect(admin.command).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await flush();
      expect(admin.command).toHaveBeenCalledTimes(1);
      expect(adj(admin.command.mock.calls[0]?.[0])).toMatchObject({ epoch: E120, seq: 120n, prev: 100n, delta: -5000n });
      // 성공하면 더 걸지 않는다
      vi.advanceTimersByTime(BUDGET_SYNC_RETRY_MAX_MS * 4);
      await flush();
      expect(admin.command).toHaveBeenCalledTimes(1);
    });
  });

  it("리뷰 WR-01 — 86 timeout · code 16 뒤에도 늦게 다시(같은 prev 부터) · 멈춤 아님", async () => {
    await withFakeTimers(async () => {
      const h = base();
      const admin = h.pipe("KB117").admin;
      answerOk(admin);
      admin.command.mockResolvedValueOnce({ kind: "timeout" });
      admin.command.mockResolvedValueOnce(result(16));
      h.sum.mockResolvedValue(FILL);
      ready120(h);
      commit120(h);
      await flush();
      expect(admin.command).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(BUDGET_SYNC_RETRY_BASE_MS);
      await flush();
      expect(admin.command).toHaveBeenCalledTimes(2); // code 16
      vi.advanceTimersByTime(BUDGET_SYNC_RETRY_BASE_MS * 2);
      await flush();
      expect(admin.command).toHaveBeenCalledTimes(3);
      expect(admin.command.mock.calls.map((c) => c[0].budgetSyncPrevSeq)).toEqual([100n, 100n, 100n]);
      expect(h.sync.modeOf("KB", ACCT)).toBe("on");
      expect(h.store.upsert).not.toHaveBeenCalled();
    });
  });

  it("리뷰 WR-01 — 계속 실패하면 30 · 60 · 120 · 240 · 300초로 5번까지만 · warn 1줄 · close 뒤 타이머 0", async () => {
    expect(BUDGET_SYNC_RETRY_MAX_ATTEMPTS).toBe(5);
    await withFakeTimers(async () => {
      const h = base();
      vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
      const warn = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
      h.sum.mockRejectedValue(new Error("rpc 계속 실패"));
      ready120(h);
      commit120(h);
      await flush();
      expect(h.sum).toHaveBeenCalledTimes(1);
      for (const [i, ms] of [30_000, 60_000, 120_000, 240_000, 300_000].entries()) {
        vi.advanceTimersByTime(ms - 1);
        await flush();
        expect(h.sum).toHaveBeenCalledTimes(i + 1);
        vi.advanceTimersByTime(1);
        await flush();
        expect(h.sum).toHaveBeenCalledTimes(i + 2);
      }
      vi.advanceTimersByTime(BUDGET_SYNC_RETRY_MAX_MS * 10);
      await flush();
      expect(h.sum).toHaveBeenCalledTimes(6);
      expect(warn.mock.calls.filter((c) => String(c[1]).includes("늦은 다시 깨움을 멈춤"))).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("리뷰 WR-01 — close() 는 걸린 다시 깨움을 지운다", async () => {
    await withFakeTimers(async () => {
      const h = base();
      vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
      h.sum.mockRejectedValue(new Error("rpc 실패"));
      ready120(h);
      commit120(h);
      await flush();
      expect(vi.getTimerCount()).toBe(1);
      h.sync.close();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("리뷰 WR-01 — 대상 87 journalEpoch \"\" 로 쉬던 작업을 같은 세대의 다음 87(\"\" → 값)이 바로 깨운다", async () => {
    const h = base({ journalEpoch: "" });
    const admin = h.pipe("KB117").admin;
    answerOk(admin);
    h.sum.mockResolvedValue(FILL);
    ready120(h);
    commit120(h);
    await flush();
    expect(admin.command).not.toHaveBeenCalled();
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetSync: [{ epoch: E120, seq: 100n }] }])); // 같은 세대 · 저널 열림
    await flush();
    expect(admin.command).toHaveBeenCalledTimes(1);
    expect(adj(admin.command.mock.calls[0]?.[0])).toMatchObject({ seq: 120n, prev: 100n });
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

  it("리뷰 WR-08 — 꼬리 · 평소 합산의 계좌번호: 저널 원문을 모르면(그 계좌 체결을 본 적 없음) 대상 87 원문이 아니라 상태 표 행(= 마스터) 문자열", async () => {
    const MASTER = "3772850-2101";
    const h = setup({ rows: [onRow({ accountNo: MASTER })] }); // 상태 표 행(마스터)은 하이픈 모양 · 대상 KB117 87 은 ACCT
    answerOk(h.pipe("KB117").admin);
    sumBy(h, { [`${MASTER}|${E1}`]: { deltaKrw: -300n, fills: 1, lastFillSeq: 310n } });
    firstE2Commit(h, 3, []); // 첫 E2 배치에 이 계좌 체결 없음 — position 신호로 깨어난다
    await flush(80);
    expect(h.sum.mock.calls.map((c) => [c[0].epoch, c[0].accountNo])).toEqual([
      [E1, MASTER],
      [E2, MASTER],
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

  it("prepareWrite — 예수금 0 대상만 출처별 증감 0 전진(seq = 출처 확정 위치) · 예수금 > 0 · 두 위치 없는 0 대상 · 확정 위치 null 출처 0건 · 멈춤 0 / 리뷰 WR-02 — 위치 쌍 모르는 출처(KB121)가 남아 journal 로 거절", async () => {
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
    // KB117 은 위치가 있는데 KB121 확정 위치 쌍을 모른다 — 얼어 있는 구간이 있는지 알 수 없어 쓰기를 거절한다(리뷰 WR-02).
    expect(await busyReason(h.sync.prepareWrite("KB", ACCT))).toBe("journal");
    expect(h.pipe("KB117").admin.command.mock.calls.map((c) => adj(c[0]))).toEqual([
      { account: ACCT, epoch: E120, seq: 500n, prev: 100n, set: false, delta: 0n },
    ]);
    expect(h.pipe("KB121").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
    expect(h.sum).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("리뷰 WR-02 — prepareWrite: 예수금 0 대상 KB117 로 간 전진이 86 timeout → lagging 거절 / 다음엔 닿으면 통과", async () => {
    const h = setup({ kb117Budget: 0 });
    const admin = h.pipe("KB117").admin;
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 500 };
    admin.command.mockResolvedValue({ kind: "timeout" });
    expect(await busyReason(h.sync.prepareWrite("KB", ACCT))).toBe("lagging");
    expect(adj(admin.command.mock.calls[0]?.[0])).toMatchObject({ epoch: E120, seq: 500n, prev: 100n, delta: 0n });
    answerOk(admin, 0n);
    await expect(h.sync.prepareWrite("KB", ACCT)).resolves.toBeUndefined();
  });

  it("리뷰 WR-02 — prepareWrite: 예수금 0 대상 KB117 87 journalEpoch \"\"(저널 안 열림) → 전진 0건 · journal 거절", async () => {
    const h = make({ rows: [onRow()] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: 0, budgetSync: [{ epoch: E120, seq: 100n }] }], { journalEpoch: "" }));
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 500 };
    answerOk(h.pipe("KB117").admin, 0n);
    expect(await busyReason(h.sync.prepareWrite("KB", ACCT))).toBe("journal");
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("리뷰 WR-02 — prepareWrite: 예수금 0 대상 KB117 이 epoch 변경 대기(E1 위치만)인데 새 epoch 위치 설정이 timeout → lagging 거절", async () => {
    const h = setup({ kb117Budget: 0, positions: [{ epoch: E1, seq: 300n }] });
    const w = h.pipe("KB120").writer;
    w.pos = { epoch: E2, seq: 3 };
    w.prev = E1;
    h.pipe("KB117").admin.command.mockResolvedValue({ kind: "timeout" });
    expect(await busyReason(h.sync.prepareWrite("KB", ACCT))).toBe("lagging");
  });

  it("리뷰 WR-02 — prepareWrite: 예수금 0 대상 KB117 이 두 위치 모두 없음 → 거절 아님(나중 전달은 「위치 없음」 멈춤이라 더해질 것 없음)", async () => {
    const h = setup({ kb117Budget: 0, positions: [] });
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 500 };
    await expect(h.sync.prepareWrite("KB", ACCT)).resolves.toBeUndefined();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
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

  it("리뷰 WR-04 — masterAccountNo: 그 증권사 마스터 행 중 budgetSyncKey 가 같은 원문 · 없으면 null · 조회 오류는 reject(계좌번호 로그 없음)", async () => {
    const rows = [{ account_no: "377-28502-101" }, { account_no: "55550000111" }];
    let error: unknown = null;
    const eq = vi.fn((_col: string, _val: string) => Promise.resolve({ data: error === null ? rows : null, error }));
    const from = vi.fn((_table: string) => ({ select: (_cols: string) => ({ eq }) }));
    const store = new BudgetSyncStore({ supabase: { from } as unknown as SupabaseClient });
    expect(await store.masterAccountNo("KB", ACCT)).toBe("377-28502-101");
    expect(from).toHaveBeenCalledWith("dma_accounts");
    expect(eq).toHaveBeenCalledWith("broker", "KB");
    expect(await store.masterAccountNo("KB", "99990000111")).toBeNull();
    error = { code: "57014", message: "canceling statement due to statement timeout" };
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    await expect(store.masterAccountNo("KB", ACCT)).rejects.toThrow("dma_accounts 조회 실패");
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(ACCT);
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

// ============================================================
// BudgetSync — P45 게이트 · 기준점 · 멈춤(45-16 T1)
// ============================================================

/** 기준점 값 · 다른 서버 값(화면 예시 숫자). */
const BASE_KRW = 387_401_657;
const OTHER_KRW = 383_602_554;

type H = ReturnType<typeof harness>;

/** 대역 서버 응답 — op 6 code(기본 0) · op 11 code(기본 0 · 0 이면 위치 = 요청 seq) · op 5 는 `list`(기본 지금 87)를 돌려준다. */
function serve(h: H, key: string, opts: { op6?: number; op11?: number; budget?: bigint; list?: AdminUsersSnapshot | null } = {}): void {
  const admin = h.pipe(key).admin;
  admin.command.mockImplementation(async (input: AdminCommandInput): Promise<AdminCommandOutcome> => {
    if (input.op === ADMIN_OP.SetAccountBudget) return result(opts.op6 ?? 0);
    if (input.op === ADMIN_OP.AdjustAccountBudget) {
      const code = opts.op11 ?? 0;
      if (code !== 0) return result(code);
      return result(0, { epoch: input.budgetSyncEpoch ?? "", seq: input.budgetSyncSeq ?? 0n, budgetKrw: opts.budget ?? BigInt(BASE_KRW) });
    }
    if (input.op === ADMIN_OP.ListUsers) {
      const s = opts.list === undefined ? admin.snapshot : opts.list;
      if (s === null) return { kind: "offline" };
      return { ...(result(0) as Extract<AdminCommandOutcome, { kind: "result" }>), snapshot: s };
    }
    return { kind: "offline" };
  });
}

const sentOps = (h: H, key: string, op: number): AdminCommandInput[] =>
  h.pipe(key).admin.command.mock.calls.map((c) => c[0]).filter((i) => i.op === op);
const op11Of = (h: H, key: string) => sentOps(h, key, ADMIN_OP.AdjustAccountBudget);
const op6Of = (h: H, key: string) => sentOps(h, key, ADMIN_OP.SetAccountBudget);

async function busyReason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof BudgetSyncBusyError) return err.reason;
    throw err;
  }
  throw new Error("거절되지 않았다");
}

const REG = ["KB120", "KB117"];
const REG3 = ["KB120", "KB117", "KB121"];
const BY = "admin@example.com";

/**
 * 켜진 판 — 두 서버 87(서로의 epoch 위치 · 예수금 같음)을 먼저 보내고(기록기 확정 위치 null 이라 접속 직후 작업은 쉰다) 그 뒤
 * 확정 위치를 놓는다. 부팅 뒤 20초. KB120 확정 위치 { E120, 120 } · KB117 { E117, 50 }. `make` 는 describe 의 정리 목록에 넣는다.
 */
async function boardWith(
  make: (opts: Parameters<typeof harness>[0]) => H,
  opts: { rows?: BudgetSyncRow[]; ready?: boolean; kb120?: SnapAccount | null; kb117?: SnapAccount | null; quiet?: boolean } = {},
): Promise<H> {
  const h = make({ rows: opts.rows ?? [onRow()], ready: opts.ready });
  const a120 = opts.kb120 === undefined ? { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E117, seq: 50n }] } : opts.kb120;
  const a117 = opts.kb117 === undefined ? { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E120, seq: 120n }] } : opts.kb117;
  h.deliver("KB120", snap("KB120", a120 === null ? [] : [a120]));
  h.deliver("KB117", snap("KB117", a117 === null ? [] : [a117]));
  await flush();
  h.pipe("KB120").writer.pos = { epoch: E120, seq: 120 };
  h.pipe("KB117").writer.pos = { epoch: E117, seq: 50 };
  if (opts.quiet !== false) h.clock.t += 20_000;
  serve(h, "KB120");
  serve(h, "KB117");
  return h;
}

/** KB121 을 그 계좌를 가진 채 붙인다(`legacy` 면 87 journal_epoch 칸 없음). */
function attach121(h: H, opts: { legacy?: boolean; generation?: number; positions?: AdminBudgetSyncPos[] } = {}): void {
  const s = snap("KB121", [{ accountNo: ACCT, budgetKrw: OTHER_KRW, budgetSync: opts.positions }], opts.legacy === true ? { journalEpoch: null } : {});
  h.deliver("KB121", s, opts.generation);
  h.pipe("KB121").writer.pos = { epoch: SERVER_EPOCH.KB121 as string, seq: 70 };
  serve(h, "KB121");
}

const commitFill120 = (h: H, seq = 130): void => {
  h.sum.mockResolvedValue(FILL);
  h.pipe("KB120").writer.pos = { epoch: E120, seq };
  h.sync.onCommitted("KB120", { epoch: E120, lastSeq: seq, fills: [{ accountNo: ACCT, maxSeq: seq - 2 }] });
};

describe("BudgetSync — P45 게이트 · 기준점 · 멈춤(45-16)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };
  const board = (opts: Parameters<typeof boardWith>[1] = {}) => boardWith(make, opts);

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  // ---------------- gate ----------------

  it("gate — 행 없음 · paused · stopped → { gated: false }(게이트 없음 · op 0건)", async () => {
    const h0 = await board({ rows: [] });
    expect(await h0.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
    const hp = await board({ rows: [onRow({ mode: "paused", pausedAt: "2026-12-03T12:00:00.000Z" })] });
    expect(await hp.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
    const hs = await board({ rows: [onRow({ mode: "stopped", stopReasons: [legacy("KB121")] })] });
    expect(await hs.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
    for (const h of [h0, hp, hs]) expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
  });

  it("검토 Warning 3 — 저장소 미적재 · 그 계좌 위치가 어느 붙은 87 에도 없음 → { gated: false }(켠 적 없는 계좌는 막지 않는다)", async () => {
    const h = await board({ rows: [], ready: false, kb120: { accountNo: ACCT }, kb117: { accountNo: ACCT } });
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
  });

  it("검토 Warning 3 — 저장소 미적재 · KB117 87 에 위치 있음 → booting / 저장소가 그 뒤 적재(행 on) → 다음 gate 는 on 규칙으로", async () => {
    const h = await board({ rows: [], ready: false });
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("booting");
    h.store.markReady([onRow()]);
    await flush();
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: true, targets: ["KB120", "KB117"], offline: [] });
  });

  it("relay 시작 5초 · 체결 본 적 없음 → booting(NOT_READY 무리)", async () => {
    const h = await board({ quiet: false });
    h.clock.t += 5_000;
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("booting");
  });

  it("on · 마지막 체결 3초 전 → recent_fill · 10초 지나면 통과", async () => {
    const h = await board();
    h.sync.onCommitted("KB120", { epoch: E120, lastSeq: 120, fills: [{ accountNo: ACCT, maxSeq: 118 }] });
    await flush();
    h.clock.t += 3_000;
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("recent_fill");
    h.clock.t += 8_000;
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toMatchObject({ gated: true });
  });

  it("on · KB117(참여) 관찰자 replaying(admin 붙음) → journal", async () => {
    const h = await board();
    h.pipe("KB117").observer.state = "replaying";
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("journal");
  });

  it("검토 Warning 3 — on · KB121(등록 · 참여 밖 · 새 빌드) 관찰자 replaying → 통과 · KB121 은 쓰기 대상에 든다", async () => {
    const h = await board();
    attach121(h);
    h.pipe("KB121").writer.pos = null;
    h.pipe("KB121").observer.state = "replaying";
    expect(await h.sync.gate("KB", ACCT, { registered: REG3 })).toEqual({
      gated: true,
      targets: ["KB120", "KB117", "KB121"],
      offline: [],
    });
  });

  it("검토 Blocker 2 — on · KB120 확정 위치 null(epoch 바뀜 · 새 epoch 커밋 전) → journal", async () => {
    const h = await board();
    h.pipe("KB120").writer.pos = null;
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("journal");
  });

  it("on · KB120 기록기 큐 깊이 1 → lagging(기록이 아직 DB 로 넘어가는 중)", async () => {
    const h = await board();
    h.pipe("KB120").writer.queueDepth = 1;
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("lagging");
  });

  it("on · KB117 위치(E120 120) 뒤 KB120 확정 130 · 합산에 체결 1 → lagging · 합산 인자는 (120, 130]", async () => {
    const h = await board();
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 130 };
    h.sum.mockResolvedValue(FILL);
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("lagging");
    expect(h.sum).toHaveBeenCalledWith({ gateway: "KB120", epoch: E120, accountNo: ACCT, afterSeq: 120n, uptoSeq: 130n });
  });

  it("리뷰 WR-08 — 게이트 ③ 합산 계좌번호: 저널 원문을 모르면 상태 표 행(= 마스터) 문자열 · 저널에서 본 뒤에는 저널 원문", async () => {
    const MASTER = "3772850-2101";
    const h = await board({ rows: [onRow({ accountNo: MASTER })] }); // 87 은 두 서버 모두 ACCT
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 130 };
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toMatchObject({ gated: true });
    expect(h.sum).toHaveBeenLastCalledWith({ gateway: "KB120", epoch: E120, accountNo: MASTER, afterSeq: 120n, uptoSeq: 130n });
    h.sync.onCommitted("KB120", { epoch: E120, lastSeq: 130, fills: [{ accountNo: "377-28502-101", maxSeq: 125 }] });
    h.clock.t += 20_000;
    await flush(60);
    h.sum.mockClear();
    await h.sync.gate("KB", ACCT, { registered: REG }).catch(() => undefined);
    expect(h.sum.mock.calls.map((c) => c[0].accountNo)).toContain("377-28502-101");
  });

  it("리뷰 WR-01 — 게이트 ③ 이 뒤처짐(lagging)을 보면 그 쌍 작업을 깨워 op 11 을 보낸다(다시 누르면 통과할 수 있게)", async () => {
    const h = await board();
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 130 };
    h.sum.mockResolvedValue(FILL);
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("lagging");
    await flush(60);
    expect(op11Of(h, "KB117").map((i) => [i.budgetSyncSeq, i.budgetSyncPrevSeq])).toEqual([[130n, 120n]]);
    h.sum.mockResolvedValue({ deltaKrw: 0n, fills: 0, lastFillSeq: null });
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toMatchObject({ gated: true });
  });

  it("on · 위치 뒤 합산이 체결 0 → 통과 / 합산 실패 → journal(체결 기록 확인 못 함)", async () => {
    const h = await board();
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 130 };
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toMatchObject({ gated: true });
    expect(h.sum).toHaveBeenCalledTimes(1);
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.sum.mockRejectedValueOnce(new Error(`rpc 실패 ${ACCT}`));
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("journal");
  });

  it("A-3 — basis(KB120, 387,401,657) · op 5 새 87 = 387,396,657 → basis_changed / 87 없음 · 계좌 없음 → basis_changed / 같음 → 통과", async () => {
    const h = await board();
    serve(h, "KB120", { list: snap("KB120", [{ accountNo: ACCT, budgetKrw: 387_396_657 }]) });
    const basis = { serverKey: "KB120", budgetKrw: BASE_KRW };
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG, basis }))).toBe("basis_changed");
    expect(sentOps(h, "KB120", ADMIN_OP.ListUsers)).toHaveLength(1);
    serve(h, "KB120", { list: null });
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG, basis }))).toBe("basis_changed");
    serve(h, "KB120", { list: snap("KB120", []) });
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG, basis }))).toBe("basis_changed");
    serve(h, "KB120", { list: snap("KB120", [{ accountNo: ACCT, budgetKrw: BASE_KRW }]) });
    expect(await h.sync.gate("KB", ACCT, { registered: REG, basis })).toMatchObject({ gated: true });
  });

  it("A-3 — basis 는 켜진 계좌에만(행 없음이면 op 5 를 보내지 않는다)", async () => {
    const h = await board({ rows: [] });
    expect(await h.sync.gate("KB", ACCT, { registered: REG, basis: { serverKey: "KB120", budgetKrw: 1 } })).toEqual({ gated: false });
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
  });

  it("모두 통과 → { gated: true, targets: [KB120, KB117], offline: [] } · 아무 서버에도 보내지 않는다", async () => {
    const h = await board();
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: true, targets: ["KB120", "KB117"], offline: [] });
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
  });

  it("D-09 — KB117 admin 끊김 → targets [KB120] · offline [KB117](거절 아님)", async () => {
    const h = await board();
    h.pipe("KB117").admin.snapshot = null;
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: true, targets: ["KB120"], offline: ["KB117"] });
  });

  it("D-02 · D-09 — 끊긴 참여 출처 KB117 의 확정 위치 null(재시작 뒤 아직 안 붙음)은 그 쌍을 보지 않는다 → 통과", async () => {
    const h = await board();
    h.pipe("KB117").admin.snapshot = null;
    h.pipe("KB117").writer.pos = null;
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: true, targets: ["KB120"], offline: ["KB117"] });
  });

  it("검토 참고 — on · ③ 에서 KB117 위치 없음(쌍 epoch · 이전 epoch 둘 다 · 예수금 > 0) → no_position 멈춤 기록 · { gated: false }", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: BASE_KRW } });
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "stopped", stopReasons: [{ kind: "no_position", servers: ["KB117"] }] });
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
  });

  it("검토 반영 — epoch 변경 대기(KB120 확정 { E2, 3 } · 이전 E1 · KB117 E2 없음 · E1 = 300) → lagging · 멈춤 0 · upsert 0 / 리뷰 WR-01 — 그 쌍을 깨워 E2 위치 설정을 보낸다", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E1, seq: 300n }] } });
    h.pipe("KB120").writer.pos = { epoch: E2, seq: 3 };
    h.pipe("KB120").writer.prev = E1;
    expect(await busyReason(h.sync.gate("KB", ACCT, { registered: REG }))).toBe("lagging");
    await flush(60);
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(op11Of(h, "KB117").map((i) => [i.budgetSyncEpoch, i.budgetSyncSeq, i.budgetSyncSet])).toEqual([[E2, 0n, true]]);
  });

  it("검토 pass-2 Warning 1 — 같은 상태를 relay 메모리가 빈 새 BudgetSync(E1 이벤트를 받은 적 없음)로 → 역시 lagging · 멈춤 0", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E1, seq: 300n }] } });
    // 새 BudgetSync 가 87 을 받는 동안은 확정 위치 null(접속 직후 작업은 쉰다) — 그 뒤 E2 쌍 · 이름표 E1
    h.pipe("KB120").writer.pos = null;
    const fresh = new BudgetSync(h.deps);
    syncs.push(fresh);
    for (const key of ["KB120", "KB117"]) {
      const admin = h.pipe(key).admin;
      fresh.onSnapshot(key, { generation: admin.generation, snapshot: admin.snapshot as AdminUsersSnapshot });
    }
    await flush();
    h.pipe("KB120").writer.pos = { epoch: E2, seq: 3 };
    h.pipe("KB120").writer.prev = E1;
    h.clock.t += 20_000;
    expect(await busyReason(fresh.gate("KB", ACCT, { registered: REG }))).toBe("lagging");
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("previousEpoch() null · KB117 E2 위치 없음 → no_position 멈춤 기록 · { gated: false }", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E1, seq: 300n }] } });
    h.pipe("KB120").writer.pos = { epoch: E2, seq: 3 };
    h.pipe("KB120").writer.prev = null;
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
    expect(h.store.upsert.mock.calls[0]?.[0]?.stopReasons).toEqual([{ kind: "no_position", servers: ["KB117"] }]);
  });

  it("③ 의 대상은 예수금 > 0 만 — KB117 예수금 0 · 위치 없음 → 통과 · 멈춤 0", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: 0 } });
    expect(await h.sync.gate("KB", ACCT, { registered: REG })).toMatchObject({ gated: true });
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("budgetSyncGateCodeOf — 체결 · 전달 중 = BUDGET_SYNC_BUSY · 확인 전 = BUDGET_SYNC_NOT_READY", () => {
    expect(budgetSyncGateCodeOf("recent_fill")).toBe("BUDGET_SYNC_BUSY");
    expect(budgetSyncGateCodeOf("lagging")).toBe("BUDGET_SYNC_BUSY");
    expect(budgetSyncGateCodeOf("basis_changed")).toBe("BUDGET_SYNC_BUSY");
    expect(budgetSyncGateCodeOf("booting")).toBe("BUDGET_SYNC_NOT_READY");
    expect(budgetSyncGateCodeOf("journal")).toBe("BUDGET_SYNC_NOT_READY");
    const err = new BudgetSyncBusyError("journal");
    expect(err).toBeInstanceOf(Error);
    expect(err.reason).toBe("journal");
  });

  // ---------------- baseline ----------------

  it("baseline — 마지막 체결 3초 전 → BudgetSyncBusyError(recent_fill) · 아무 op 0건 · upsert 0", async () => {
    const h = await board({ rows: [] });
    h.sync.onCommitted("KB117", { epoch: E117, lastSeq: 50, fills: [{ accountNo: ACCT, maxSeq: 49 }] });
    h.clock.t += 3_000;
    expect(await busyReason(h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }))).toBe("recent_fill");
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("검토 Blocker 2 — KB120 확정 위치 null(E2 로 바뀜 · 옛 E1 5,000) → journal · op 0건 / 첫 E2 커밋 뒤 → KB117 위치 설정 seq 는 E2 자신의 3", async () => {
    const h = await board({ rows: [], kb120: { accountNo: ACCT, budgetKrw: OTHER_KRW }, kb117: { accountNo: ACCT, budgetKrw: OTHER_KRW } });
    h.pipe("KB120").writer.pos = null;
    expect(await busyReason(h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }))).toBe("journal");
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
    expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
    h.pipe("KB120").writer.pos = { epoch: E2, seq: 3 };
    h.pipe("KB120").writer.prev = E1;
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(op11Of(h, "KB117").map(adj)).toEqual([{ account: ACCT, epoch: E2, seq: 3n, prev: 0n, set: true, delta: 0n }]);
  });

  it("baseline 통과 — 서버마다 op 6(387,401,657) → 서로의 확정 위치로 위치 설정 · 결과 둘 다 ok · 표 on · members 둘 · 이유 비움", async () => {
    const h = await board({ rows: [], kb120: { accountNo: ACCT, budgetKrw: OTHER_KRW }, kb117: { accountNo: ACCT, budgetKrw: OTHER_KRW } });
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(out.results).toEqual([
      expect.objectContaining({ server: "KB120", outcome: "ok" }),
      expect.objectContaining({ server: "KB117", outcome: "ok" }),
    ]);
    for (const key of REG) {
      expect(op6Of(h, key)).toEqual([
        {
          op: ADMIN_OP.SetAccountBudget,
          userId: "",
          account: { accountNo: ACCT, name: "", branchNo: "", traderId: "", priority: 0 },
          budgetKrw: BigInt(BASE_KRW),
        },
      ]);
    }
    expect(op11Of(h, "KB120").map(adj)).toEqual([{ account: ACCT, epoch: E117, seq: 50n, prev: 0n, set: true, delta: 0n }]);
    expect(op11Of(h, "KB117").map(adj)).toEqual([{ account: ACCT, epoch: E120, seq: 120n, prev: 0n, set: true, delta: 0n }]);
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({
      broker: "KB",
      accountNo: ACCT,
      mode: "on",
      members: ["KB120", "KB117"],
      stopReasons: [],
      pausedAt: null,
      stoppedAt: null,
      updatedBy: BY,
    });
    expect(h.store.upsert.mock.calls[0]?.[0]?.enabledAt).toBe(new Date(h.clock.t).toISOString());
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.sync.states()?.[ACCT_KEY]?.caughtUp).toBe(true);
  });

  it("baseline 뒤 KB120 체결 → KB117 로 위치 설정 seq 다음부터 평소 op 11(멈춤 0)", async () => {
    const h = await board({ rows: [], kb120: { accountNo: ACCT, budgetKrw: OTHER_KRW }, kb117: { accountNo: ACCT, budgetKrw: OTHER_KRW } });
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117").map(adj).at(-1)).toEqual({ account: ACCT, epoch: E120, seq: 130n, prev: 120n, set: false, delta: -5000n });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("리뷰 WR-03 (가) — 켜진 계좌의 비행 중 op 11 이 끝난 뒤에 기준점 op 6 · 기준점 중 깨움은 op 11 을 보내지 않고 켠 뒤 다시 깨운다", async () => {
    const h = await board();
    const a117 = h.pipe("KB117").admin;
    const order: string[] = [];
    const late = deferred<AdminCommandOutcome>();
    let firstAdjust = true;
    a117.command.mockImplementation(async (input: AdminCommandInput): Promise<AdminCommandOutcome> => {
      const tag = input.op === ADMIN_OP.AdjustAccountBudget ? (input.budgetSyncSet === true ? "set" : "adj") : `op${input.op}`;
      order.push(tag);
      if (tag === "adj" && firstAdjust) {
        firstAdjust = false;
        return late.promise;
      }
      if (input.op === ADMIN_OP.SetAccountBudget) return result(0);
      // 위치 설정 86 은 요청보다 5 뒤 위치를 돌려준다(켠 뒤 깨움이 합산하는지 보이게)
      const seq = (input.budgetSyncSeq ?? 0n) - (tag === "set" ? 5n : 0n);
      return result(0, { epoch: input.budgetSyncEpoch ?? "", seq, budgetKrw: BigInt(BASE_KRW) });
    });
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 130 };
    h.sum.mockResolvedValue(FILL);
    h.sync.onSourcePosition("KB120", { epoch: E120, seq: 130 }); // 체결 없는 깨움(조용함은 그대로)
    await flush();
    expect(order).toEqual(["adj"]);
    const p = h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    await flush(60);
    expect(order).toEqual(["adj"]); // op 6 은 비행 중 op 11 의 86 을 기다린다
    h.sync.onSourcePosition("KB120", { epoch: E120, seq: 130 }); // 기준점 중 깨움 — 보내지 않아야 한다
    late.resolve(result(0, { epoch: E120, seq: 130n, budgetKrw: BigInt(BASE_KRW) }));
    await p;
    await flush(60);
    expect(order).toEqual(["adj", "op6", "set", "adj"]); // 기준점 중 깨움은 보내지 않았고 · 켠 뒤 깨움이 (125, 130] 을 보냈다
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(h.sum).toHaveBeenLastCalledWith({ gateway: "KB120", epoch: E120, accountNo: ACCT, afterSeq: 125n, uptoSeq: 130n });
  });

  it("리뷰 WR-53 — baseline basis(KB120 · 시트를 연 때 값)가 그 서버 새 87 과 다르면 basis_changed · op 6 0건 · 같으면 켬", async () => {
    const h = await board({ rows: [] });
    const stale = { serverKey: "KB120", budgetKrw: BASE_KRW - 10_000 };
    expect(await busyReason(h.sync.baseline("KB", ACCT, { budgetKrw: stale.budgetKrw, registered: REG, by: BY, basis: stale }))).toBe(
      "basis_changed",
    );
    expect(budgetSyncGateCodeOf("basis_changed")).toBe("BUDGET_SYNC_BUSY");
    expect(op6Of(h, "KB120")).toEqual([]);
    expect(op6Of(h, "KB117")).toEqual([]);
    expect(h.store.upsert).not.toHaveBeenCalled();
    const fresh = { serverKey: "KB120", budgetKrw: BASE_KRW };
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY, basis: fresh });
    expect(out.results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
    expect(sentOps(h, "KB120", ADMIN_OP.ListUsers)).toHaveLength(2); // 두 번 모두 op 5 로 새 87 을 받아 대조했다
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("리뷰 WR-04 — 계좌 마스터에 없는 계좌(서버에만 있는 계좌) → BudgetSyncNoMasterError · op 6 · op 11 0건 · upsert 0", async () => {
    const h = await board({ rows: [] });
    h.store.state.master = null;
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    await expect(h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY })).rejects.toBeInstanceOf(BudgetSyncNoMasterError);
    for (const k of REG) expect(h.pipe(k).admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("리뷰 WR-04 — 마스터 조회 실패 → BudgetSyncStoreError(하위 형 아님 · 보낸 것 없음) · op 0건", async () => {
    const h = await board({ rows: [] });
    h.store.state.master = "fail";
    const err = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetSyncStoreError);
    expect(err).not.toBeInstanceOf(BudgetSyncBaselineStoreError);
    for (const k of REG) expect(h.pipe(k).admin.command).not.toHaveBeenCalled();
  });

  it("리뷰 WR-04 — 켬 행의 계좌번호는 마스터 원문(경로 값이 아니라 FK 가 요구하는 문자열)", async () => {
    const h = await board({ rows: [] });
    h.store.state.master = "3772850-2101";
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ accountNo: "3772850-2101", mode: "on" });
    expect(h.store.masterAccountNo).toHaveBeenCalledWith("KB", ACCT);
  });

  it("baseline — budgetKrw 0 은 받지 않는다(RangeError · op 0건)", async () => {
    const h = await board({ rows: [] });
    await expect(h.sync.baseline("KB", ACCT, { budgetKrw: 0, registered: REG, by: BY })).rejects.toBeInstanceOf(RangeError);
    expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
  });

  it("검토 반영 — 저장소 미적재면 위치 유무와 상관없이 booting · op 6 0건 · op 11 0건 · upsert 0", async () => {
    const withPos = await board({ rows: [], ready: false });
    expect(await busyReason(withPos.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }))).toBe("booting");
    const noPos = await board({ rows: [], ready: false, kb120: { accountNo: ACCT }, kb117: { accountNo: ACCT } });
    expect(await busyReason(noPos.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }))).toBe("booting");
    for (const h of [withPos, noPos]) {
      expect(h.pipe("KB120").admin.command).not.toHaveBeenCalled();
      expect(h.pipe("KB117").admin.command).not.toHaveBeenCalled();
      expect(h.store.upsert).not.toHaveBeenCalled();
    }
  });

  it("A-8 — KB117 위치 설정 code 1 → KB117 결과 failed · 모드 on · members [KB120] · 멈춤 아님", async () => {
    const h = await board({ rows: [] });
    serve(h, "KB117", { op11: 1 });
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(out.results).toEqual([
      expect.objectContaining({ server: "KB120", outcome: "ok" }),
      expect.objectContaining({ server: "KB117", outcome: "failed", code: 1 }),
    ]);
    expect(out.results[1]?.message).toBeUndefined(); // op 11 message 원문은 결과 칩에 싣지 않는다(UI-SPEC 재량 12)
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "on", members: ["KB120"], stopReasons: [] });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("리뷰 IN-02 — 대상 KB117 87 journalEpoch \"\"(저널 안 열림) → KB117 에 위치 설정 0건 · KB117 결과 failed(code 없음) · members [KB120]", async () => {
    const h = await board({ rows: [] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: BASE_KRW }], { journalEpoch: "" }));
    serve(h, "KB117");
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(op11Of(h, "KB117")).toEqual([]);
    expect(out.results).toEqual([
      expect.objectContaining({ server: "KB120", outcome: "ok" }),
      { server: "KB117", outcome: "failed" },
    ]);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "on", members: ["KB120"] });
    expect(h.sync.counters().codeCounts).toEqual({ "0": 1 });
  });

  it("리뷰 IN-02 — 출처 KB120 확정 위치 epoch 가 대상 KB117 자기 epoch → KB117 에 위치 설정 0건 · failed · warn", async () => {
    const h = await board({ rows: [] });
    h.pipe("KB120").writer.pos = { epoch: E117, seq: 120 }; // 레지스트리 오설정 흉내 — KB117 87 journalEpoch 도 E117
    const warn = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(op11Of(h, "KB117")).toEqual([]);
    expect(out.results[1]).toEqual({ server: "KB117", outcome: "failed" });
    expect(warn.mock.calls.some((c) => String(c[1]).includes("대상 자기 epoch"))).toBe(true);
  });

  it("두 서버 모두 op 6 실패 → 모드 불변 · 결과 둘 다 failed · upsert 0 · op 11 0건", async () => {
    const h = await board({ rows: [] });
    serve(h, "KB120", { op6: 1 });
    serve(h, "KB117", { op6: 8 });
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(out.results.map((r) => [r.server, r.outcome, r.code])).toEqual([
      ["KB120", "failed", 1],
      ["KB117", "failed", 8],
    ]);
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(op11Of(h, "KB120")).toHaveLength(0);
    expect(op11Of(h, "KB117")).toHaveLength(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
  });

  it("검토 pass-2 Warning 2 — 시작 전 계좌 · 켬 표 쓰기 실패 → BudgetSyncStoreError · 여전히 off · error 1줄(마스킹) · 뒤 committed op 11 0 / 다시 누르면 켜짐", async () => {
    const h = await board({ rows: [] });
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.store.state.failUpsert = true;
    const err = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetSyncStoreError);
    // 리뷰 WR-04 — op 6 이 나간 뒤라 「바뀐 것 없음」 형이 아니라 하위 형 · 서버마다 결과를 싣는다
    expect(err).toBeInstanceOf(BudgetSyncBaselineStoreError);
    expect((err as BudgetSyncBaselineStoreError).results.map((r) => `${r.server}:${r.outcome}`)).toEqual(["KB120:ok", "KB117:ok"]);
    expect((err as Error).cause).toBeInstanceOf(Error);
    expect(h.sync.modeOf("KB", ACCT)).toBe("off");
    expect(h.sync.states()?.[ACCT_KEY]?.mode).toBe("off");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(ACCT);
    const before = op11Of(h, "KB117").length;
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117")).toHaveLength(before);
    // 다시 누름(저장소 정상) — 위치 설정이 덮어쓰고 켜진다
    h.store.state.failUpsert = false;
    h.clock.t += 20_000;
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
    expect(op11Of(h, "KB117").map(adj).at(-1)).toEqual({ account: ACCT, epoch: E120, seq: 130n, prev: 0n, set: true, delta: 0n });
  });

  it("검토 pass-2 Warning 2 — 저절로 멈춘 계좌(덮개) · 켬 쓰기 실패 → BudgetSyncStoreError · 여전히 stopped(덮개 그대로)", async () => {
    const h = await board({ rows: [] });
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.store.state.failUpsert = true;
    await h.sync.stopAccount("KB", ACCT, legacy("KB121"));
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    await expect(h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY })).rejects.toBeInstanceOf(BudgetSyncStoreError);
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
  });

  it("검토 pass-2 Warning 2 — 이미 on · 다시 맞추기 · 켬 쓰기 실패 → BudgetSyncStoreError · relay_error 멈춤(upsert 시도 1회) · 뒤 committed op 11 0", async () => {
    const h = await board();
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.store.state.failUpsert = true;
    await expect(h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY })).rejects.toBeInstanceOf(BudgetSyncStoreError);
    expect(h.store.upsert).toHaveBeenCalledTimes(2);
    expect(h.store.upsert.mock.calls[1]?.[0]).toMatchObject({
      mode: "stopped",
      stopReasons: [{ kind: "relay_error", servers: ["KB120", "KB117"] }],
    });
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    const before = op11Of(h, "KB117").length;
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117")).toHaveLength(before);
  });

  it("검토 pass-2 Warning 3 — 구 서버 규칙 ② (가): KB121 이 그 계좌를 가진 채 구 서버 → op 0건(세 서버) · results: [] · stopped legacy [KB121]", async () => {
    const h = await board({ rows: [] });
    attach121(h, { legacy: true });
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY });
    expect(out).toEqual({ results: [] });
    for (const key of REG3) expect(h.pipe(key).admin.command).not.toHaveBeenCalled();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "stopped", members: [], stopReasons: [legacy("KB121")] });
    expect(h.sync.states()?.[ACCT_KEY]?.mode).toBe("stopped");
    // 같은 계좌를 다시 — 여전히 op 0건 · stopped · 겹친 이유 없음
    const again = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY });
    expect(again).toEqual({ results: [] });
    for (const key of REG3) expect(h.pipe(key).admin.command).not.toHaveBeenCalled();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
  });

  it("검토 pass-2 Warning 3 — 구 서버가 둘(KB117 · KB121) → 이유 둘(서버마다 하나 · 레지스트리 순)", async () => {
    const h = await board({ rows: [] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: OTHER_KRW }], { journalEpoch: null }));
    attach121(h, { legacy: true });
    expect(await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY })).toEqual({ results: [] });
    expect(h.store.upsert.mock.calls.at(-1)?.[0]?.stopReasons).toEqual([legacy("KB117"), legacy("KB121")]);
    expect(h.sync.states()?.[ACCT_KEY]?.stopReasons).toEqual([legacy("KB117"), legacy("KB121")]);
    for (const key of REG3) expect(h.pipe(key).admin.command).not.toHaveBeenCalled();
  });

  it("구 서버 규칙 ③ — KB121 이 끊긴 채(빌드 모름) baseline → KB121 결과 offline · KB120 · KB117 로 켜짐", async () => {
    const h = await board({ rows: [] });
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY });
    expect(out.results.map((r) => [r.server, r.outcome])).toEqual([
      ["KB120", "ok"],
      ["KB117", "ok"],
      ["KB121", "offline"],
    ]);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "on", members: ["KB120", "KB117"] });
  });

  it("검토 Warning 4 · 2대 — KB117 끊긴 채 baseline → offline · members [KB120] → KB117 다시 붙음(값 다름 · 위치 없음) → 멈춤 0 · caughtUp true · op 11 0", async () => {
    const h = await board({ rows: [] });
    h.pipe("KB117").admin.snapshot = null;
    const out = await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(out.results.map((r) => [r.server, r.outcome])).toEqual([
      ["KB120", "ok"],
      ["KB117", "offline"],
    ]);
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "on", members: ["KB120"] });
    h.deliver("KB117", snap("KB117", [{ accountNo: ACCT, budgetKrw: OTHER_KRW }]), 3);
    await flush();
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.sync.states()?.[ACCT_KEY]).toEqual({ mode: "on", pausedAt: null, stopReasons: [], caughtUp: true });
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117")).toHaveLength(0);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("검토 Warning 4 · 3대 — KB121 끊긴 채 baseline → members [KB120, KB117] → KB121 새 빌드로 복귀 → 체결 op 11 은 KB117 로만 · 멈춤 0", async () => {
    const h = await board({ rows: [] });
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY });
    expect(h.store.upsert.mock.calls[0]?.[0]?.members).toEqual(["KB120", "KB117"]);
    attach121(h);
    await flush();
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117").filter((i) => i.budgetSyncSet === false)).toHaveLength(1);
    expect(op11Of(h, "KB121")).toHaveLength(0);
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("검토 pass-2 Warning 3 — 구 빌드 쌍둥이: 같은 순서에서 KB121 이 구 서버로 복귀 → stopped legacy [KB121] · 뒤 committed op 11 0", async () => {
    const h = await board({ rows: [] });
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG3, by: BY });
    attach121(h, { legacy: true });
    await flush();
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert.mock.calls.at(-1)?.[0]?.stopReasons).toEqual([legacy("KB121")]);
    const before = op11Of(h, "KB117").length;
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117")).toHaveLength(before);
  });

  it("D-21 — 멈춘 계좌 다시 켬 → 위치 설정이 옛 위치를 덮음 · 멈춤 이유 비움 · members = 이번 ok 서버", async () => {
    const stopped = onRow({ mode: "stopped", stopReasons: [{ kind: "no_position", servers: ["KB117"] }], stoppedAt: "2026-12-03T12:00:00.000Z" });
    const h = await board({ rows: [stopped] });
    h.pipe("KB120").writer.pos = { epoch: E120, seq: 900 };
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(op11Of(h, "KB117").map(adj)).toEqual([{ account: ACCT, epoch: E120, seq: 900n, prev: 0n, set: true, delta: 0n }]);
    expect(h.store.upsert.mock.calls.at(-1)?.[0]).toMatchObject({ mode: "on", members: ["KB120", "KB117"], stopReasons: [], stoppedAt: null });
    expect(h.sync.states()?.[ACCT_KEY]).toMatchObject({ mode: "on", stopReasons: [] });
  });

  it("baseline 표 쓰기 성공은 그 계좌의 덮개 멈춤을 지운다(표 쓰기 실패로 남은 저절로 멈춤 → 다시 켬)", async () => {
    const h = await board({ rows: [] });
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.store.state.failUpsert = true;
    await h.sync.stopAccount("KB", ACCT, { kind: "no_position", servers: ["KB117"] });
    h.store.state.failUpsert = false;
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  // ---------------- pause ----------------

  it("pause — on → upsert paused · pausedAt · updatedBy · 뒤 committed op 11 0 · 같은 저장소로 새 BudgetSync 도 paused · 0건", async () => {
    const h = await board();
    await h.sync.pause("KB", ACCT, BY);
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({
      mode: "paused",
      pausedAt: new Date(h.clock.t).toISOString(),
      updatedBy: BY,
      members: ["KB120", "KB117"],
    });
    expect(h.sync.modeOf("KB", ACCT)).toBe("paused");
    commitFill120(h);
    await flush();
    expect(op11Of(h, "KB117")).toHaveLength(0);
    const fresh = new BudgetSync(h.deps);
    syncs.push(fresh);
    for (const key of ["KB120", "KB117"]) {
      const admin = h.pipe(key).admin;
      fresh.onSnapshot(key, { generation: admin.generation, snapshot: admin.snapshot as AdminUsersSnapshot });
    }
    fresh.onCommitted("KB120", { epoch: E120, lastSeq: 130, fills: [{ accountNo: ACCT, maxSeq: 128 }] });
    await flush();
    expect(fresh.modeOf("KB", ACCT)).toBe("paused");
    expect(op11Of(h, "KB117")).toHaveLength(0);
    expect(await fresh.gate("KB", ACCT, { registered: REG })).toEqual({ gated: false });
  });

  it("검토 pass-2 참고 1 — pause: 행 없음 → BudgetSyncNotOnError / upsert 실패 → BudgetSyncStoreError · 모드 그대로 / 미적재 → BudgetSyncBusyError(booting) · upsert 0", async () => {
    const none = await board({ rows: [] });
    await expect(none.sync.pause("KB", ACCT, BY)).rejects.toBeInstanceOf(BudgetSyncNotOnError);
    expect(none.store.upsert).not.toHaveBeenCalled();

    const failing = await board();
    failing.store.state.failUpsert = true;
    const err = await failing.sync.pause("KB", ACCT, BY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetSyncStoreError);
    expect(err).not.toBeInstanceOf(BudgetSyncNotOnError);
    expect(failing.sync.modeOf("KB", ACCT)).toBe("on");

    const cold = await board({ ready: false, rows: [] });
    const busy = await cold.sync.pause("KB", ACCT, BY).catch((e: unknown) => e);
    expect(busy).toBeInstanceOf(BudgetSyncBusyError);
    expect((busy as BudgetSyncBusyError).reason).toBe("booting");
    expect(cold.store.upsert).not.toHaveBeenCalled();
  });

  it("pause — 저절로 멈춘 계좌(덮개)도 사람 멈춤으로 바꾸고 덮개를 지운다", async () => {
    const h = await board();
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    h.store.state.failUpsert = true;
    await h.sync.stopAccount("KB", ACCT, legacy("KB121"));
    h.store.state.failUpsert = false;
    await h.sync.pause("KB", ACCT, BY);
    expect(h.sync.modeOf("KB", ACCT)).toBe("paused");
  });
});

// ============================================================
// BudgetSync — P45 복사 · 진단(45-16 T2)
// ============================================================

describe("BudgetSync — P45 복사 · 진단(45-16)", () => {
  const syncs: BudgetSync[] = [];
  const make = (opts: Parameters<typeof harness>[0] = {}) => {
    const h = harness(opts);
    syncs.push(h.sync);
    return h;
  };
  const board = (opts: Parameters<typeof boardWith>[1] = {}) => boardWith(make, opts);

  afterEach(() => {
    for (const s of syncs) s.close();
    syncs.length = 0;
    vi.restoreAllMocks();
  });

  const E121 = SERVER_EPOCH.KB121 as string;

  /** 새 서버 KB121 에 그 계좌가 방금 생겼다(예수금 0 · 위치 없음 · 새 빌드 · 확정 위치 { E121, 70 }). */
  function added(h: H, opts: { legacy?: boolean } = {}): void {
    h.deliver("KB121", snap("KB121", [{ accountNo: ACCT, budgetKrw: 0 }], opts.legacy === true ? { journalEpoch: null } : {}));
    h.pipe("KB121").writer.pos = { epoch: E121, seq: 70 };
    serve(h, "KB121");
  }

  const anyOps = (h: H): number => REG3.reduce((n, k) => n + h.pipe(k).admin.command.mock.calls.length, 0);

  // ---------------- copyOnAdd ----------------

  it("copyOnAdd — 행 없음 → not_on · 아무 op 0건", async () => {
    const h = await board({ rows: [] });
    added(h);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("not_on");
    expect(anyOps(h)).toBe(0);
  });

  it("검토 Warning 3 — 저장소 미적재 · 위치 없음 → not_on / 미적재 · 위치 있음 → skipped · op 0건 · warn 1줄(마스킹)", async () => {
    const cold = await board({ rows: [], ready: false, kb120: { accountNo: ACCT }, kb117: { accountNo: ACCT } });
    added(cold);
    expect(await cold.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("not_on");

    const held = await board({ rows: [], ready: false });
    added(held);
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await held.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("skipped");
    expect(anyOps(held)).toBe(0);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(ACCT);
  });

  it("검토 pass-2 Warning 3 — 구 서버 규칙 ② (다): on · 새 서버 KB121 87 칸 없음 → stopped legacy [KB121] · not_on · op 11 0건", async () => {
    const h = await board();
    added(h, { legacy: true });
    await flush();
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("not_on");
    expect(h.sync.modeOf("KB", ACCT)).toBe("stopped");
    expect(h.store.upsert.mock.calls.at(-1)?.[0]?.stopReasons).toEqual([legacy("KB121")]);
    for (const k of REG3) expect(op11Of(h, k)).toHaveLength(0);
  });

  it("on · 마지막 체결 3초 전 → skipped · op 0건 · members 불변 · warn 1줄", async () => {
    const h = await board();
    added(h);
    h.sync.onCommitted("KB117", { epoch: E117, lastSeq: 50, fills: [{ accountNo: ACCT, maxSeq: 49 }] });
    await flush();
    h.clock.t += 3_000;
    const before = anyOps(h);
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("skipped");
    expect(anyOps(h)).toBe(before);
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.store.get("KB", ACCT)?.members).toEqual(["KB120", "KB117"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("on · 새 서버 확정 위치 쌍 null → skipped · op 0건", async () => {
    const h = await board();
    added(h);
    h.pipe("KB121").writer.pos = null;
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("skipped");
    expect(anyOps(h)).toBe(0);
  });

  it("on · 게이트 통과 → 새 서버 op 6(출처 값) → 새 서버 ← 출처별 위치 설정 · 기존 서버 ← 새 서버 위치 설정 · members 에 KB121 → copied", async () => {
    const h = await board();
    added(h);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("copied");
    expect(op6Of(h, "KB121")).toEqual([
      { op: ADMIN_OP.SetAccountBudget, userId: "", account: { accountNo: ACCT, name: "", branchNo: "", traderId: "", priority: 0 }, budgetKrw: BigInt(BASE_KRW) },
    ]);
    expect(op11Of(h, "KB121").map(adj)).toEqual([
      { account: ACCT, epoch: E120, seq: 120n, prev: 0n, set: true, delta: 0n },
      { account: ACCT, epoch: E117, seq: 50n, prev: 0n, set: true, delta: 0n },
    ]);
    expect(op11Of(h, "KB120").map(adj)).toEqual([{ account: ACCT, epoch: E121, seq: 70n, prev: 0n, set: true, delta: 0n }]);
    expect(op11Of(h, "KB117").map(adj)).toEqual([{ account: ACCT, epoch: E121, seq: 70n, prev: 0n, set: true, delta: 0n }]);
    expect(op6Of(h, "KB120")).toHaveLength(0);
    expect(h.store.upsert).toHaveBeenCalledTimes(1);
    expect(h.store.upsert.mock.calls[0]?.[0]).toMatchObject({ mode: "on", members: ["KB120", "KB117", "KB121"] });
    // 이어서 KB121 체결 → KB120 · KB117 로 평소 전달(멈춤 0)
    h.sum.mockResolvedValue(FILL);
    h.pipe("KB121").writer.pos = { epoch: E121, seq: 80 };
    h.sync.onCommitted("KB121", { epoch: E121, lastSeq: 80, fills: [{ accountNo: ACCT, maxSeq: 79 }] });
    await flush();
    expect(op11Of(h, "KB117").map(adj).at(-1)).toEqual({ account: ACCT, epoch: E121, seq: 80n, prev: 70n, set: false, delta: -5000n });
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("위치 설정 하나 실패(KB117 ← KB121 code 16) → failed · members 불변 · upsert 0", async () => {
    const h = await board();
    added(h);
    serve(h, "KB117", { op11: 16 });
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("failed");
    expect(h.store.upsert).not.toHaveBeenCalled();
    expect(h.store.get("KB", ACCT)?.members).toEqual(["KB120", "KB117"]);
    expect(h.sync.modeOf("KB", ACCT)).toBe("on");
  });

  it("리뷰 WR-02 — 쓰기 직전 밀기가 닿지 않으면(예수금 0 KB117 · 전진 timeout) 새 서버 op 6 없이 skipped · members 불변", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: 0, budgetSync: [{ epoch: E120, seq: 100n }] } });
    added(h);
    h.pipe("KB117").admin.command.mockResolvedValue({ kind: "timeout" });
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("skipped");
    expect(op6Of(h, "KB121")).toEqual([]);
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it("새 서버 op 6 실패 → failed · 위치 설정 0건", async () => {
    const h = await board();
    added(h);
    serve(h, "KB121", { op6: 1 });
    vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    expect(await h.sync.copyOnAdd("KB121", ACCT, BASE_KRW)).toBe("failed");
    for (const k of REG3) expect(op11Of(h, k)).toHaveLength(0);
  });

  // ---------------- health ----------------

  it("health — 키 전부 · 계좌 · 사용자 식별자 없음", async () => {
    const h = await board();
    const health = h.sync.health();
    expect(Object.keys(health).sort()).toEqual(
      [
        "accountsOn",
        "accountsPaused",
        "accountsStopped",
        "codeCounts",
        "epochInvalidSources",
        "inFlight",
        "lastSentAgeSec",
        "laggingPairs",
        "legacyServerKeys",
        "legacyServers",
        "seqRegressionSources",
        "storeReady",
      ].sort(),
    );
    expect(health).toMatchObject({ accountsOn: 1, accountsPaused: 0, accountsStopped: 0, inFlight: 0, lastSentAgeSec: null, storeReady: true });
    expect(JSON.stringify(health)).not.toMatch(/accountNo|userId|account_no|user_id/);
    expect(JSON.stringify(health)).not.toContain(ACCT);
  });

  it("health — 모드별 계좌 수(덮개 멈춤은 stopped) · lastSentAgeSec · codeCounts", async () => {
    const h = await board({ rows: [onRow(), onRow({ accountNo: ACCT2, mode: "paused" })] });
    vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    await h.sync.baseline("KB", ACCT, { budgetKrw: BASE_KRW, registered: REG, by: BY });
    h.clock.t += 5_000;
    expect(h.sync.health()).toMatchObject({ accountsOn: 1, accountsPaused: 1, accountsStopped: 0, lastSentAgeSec: 5, codeCounts: { "0": 2 } });
    h.store.state.failUpsert = true;
    await h.sync.stopAccount("KB", ACCT, { kind: "relay_error", servers: ["KB120"] });
    expect(h.sync.health()).toMatchObject({ accountsOn: 0, accountsPaused: 1, accountsStopped: 1 });
  });

  it("검토 Warning 7 — KB120 기록기 seqRegressions 1 → seqRegressionSources 1", async () => {
    const h = await board();
    expect(h.sync.health().seqRegressionSources).toBe(0);
    h.pipe("KB120").writer.seqRegressions = 1;
    expect(h.sync.health().seqRegressionSources).toBe(1);
  });

  it("저장소 미적재 → storeReady false · 61초 지나면 error 로그 1줄(한 번만) · 적재되면 다시 무장", async () => {
    const h = await board({ rows: [], ready: false });
    const errorSpy = vi.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    let notReady = 30_000;
    h.store.notReadyForMs = () => (h.store.state.ready ? null : notReady);
    expect(h.sync.health().storeReady).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();
    notReady = 61_000;
    h.sync.health();
    h.sync.health();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    h.store.markReady([]);
    expect(h.sync.health().storeReady).toBe(true);
    h.store.state.ready = false;
    h.sync.health();
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("검토 pass-2 Warning 3 · 참고 2 — 붙은 켜진 서버 중 87 칸 없는 서버만 legacy(끊긴 KYOBO119 는 분모 밖) · 키는 레지스트리 순", async () => {
    const h = await board();
    h.deliver("KB121", snap("KB121", [], { journalEpoch: null }));
    expect(h.sync.health()).toMatchObject({ legacyServers: 1, legacyServerKeys: ["KB121"] });
  });

  it("epochInvalidSources — KB120 확정 위치 epoch 대문자(형식 밖) · 멈춘 계좌 0 → 1 / relay_error 멈춤 1 · 모든 epoch 형식 안 → 0 · accountsStopped 1", async () => {
    const h = await board();
    h.pipe("KB120").writer.pos = { epoch: `20261203-${"A".repeat(32)}`, seq: 1 };
    expect(h.sync.health()).toMatchObject({ epochInvalidSources: 1, accountsStopped: 0 });
    const h2 = await board({ rows: [onRow({ mode: "stopped", stopReasons: [{ kind: "relay_error", servers: ["KB120"] }] })] });
    expect(h2.sync.health()).toMatchObject({ epochInvalidSources: 0, accountsStopped: 1 });
  });

  it("laggingPairs — 알려진 마지막 체결 seq 118 > 대상 위치 100 → 1 / 마지막 체결 모름 → 0", async () => {
    const h = await board({ kb117: { accountNo: ACCT, budgetKrw: BASE_KRW, budgetSync: [{ epoch: E120, seq: 100n }] } });
    expect(h.sync.health().laggingPairs).toBe(0);
    h.pipe("KB120").writer.pos = null; // 전달 작업은 쉰다(확정 위치 모름) — 쌍만 본다
    h.sync.onCommitted("KB120", { epoch: E120, lastSeq: 120, fills: [{ accountNo: ACCT, maxSeq: 118 }] });
    await flush();
    expect(h.sync.health().laggingPairs).toBe(1);
  });
});
