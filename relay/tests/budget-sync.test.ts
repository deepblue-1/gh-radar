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
} from "../src/admin/budget-sync.js";
import { BudgetSyncStore, type BudgetSyncRow } from "../src/admin/budget-sync-store.js";
import type { AdminBudgetSyncPos, AdminUsersSnapshot } from "../src/admin/types.js";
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
  readonly command = vi.fn(async () => ({ kind: "offline" as const }));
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
  const sum = vi.fn(async () => ({ deltaKrw: 0n, fills: 0, lastFillSeq: null }));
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
