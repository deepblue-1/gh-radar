/**
 * Phase 19 Plan 05 — `JournalWriter` 견고성 (D-12 · D-32 · Pitfall 2·3 · T-19-06 · T-19-09).
 *
 * 가짜는 Supabase 하나다 — rpc 호출 기록 · 응답 스크립트(성공/오류/보류) · `from().select().eq().maybeSingle()`
 * 커서 체인. 재시도 지연은 `vi.useFakeTimers` 로 당긴다. 워커의 비동기 경계는 마이크로태스크라
 * `flush()` 가 Promise 체인을 충분히 돌린다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toStrategyEventRow } from "@gh-radar/shared";
import type { JournalOrderDbRow, StrategyEventDbRow, StrategyEventRow } from "@gh-radar/shared";

import { logger } from "../src/logger.js";
import {
  JOURNAL_BATCH_SIZE,
  JOURNAL_MAX_QUEUE,
  JournalWriter,
  toApplyEvent,
  type JournalApplyEvent,
  type JournalCommitted,
  type JournalWriterDeps,
} from "../src/journal/writer.js";
import { STRATEGY_STREAM, createStrategyWriter, type StrategyApplyEvent } from "../src/journal/strategy-stream.js";
import type { JournalRecord, JournalWriterHealth, StrategyEventRecord } from "../src/journal/types.js";
import { fakeStrategyEventRecord } from "./helpers/frames.js";

const GATEWAY = "KB";

/** 오류 `details` 에 행 값이 실리는 PostgREST 오류 흉내 — 로그로 새면 안 된다. */
const PG_ERROR = {
  code: "23514",
  message: 'new row for relation "dma_journal_events" violates check constraint',
  details: "Failing row contains (KB, ep-1, 1, 11112222-01, SECRET-ROW-VALUE).",
  hint: "secret hint",
};

type RpcCall = { fn: string; args: { p_gateway: string; p_epoch: string; p_events: JournalApplyEvent[] } };

/** 응답 스크립트 1칸. `hold` 는 테스트가 `release()` 할 때까지 끝나지 않는다. */
type Step = "ok" | "error" | "throw" | "hold";

type CursorResponse = { data: unknown; error: unknown };

function fakeDb(
  opts: {
    cursor?: CursorResponse;
    defaultStep?: Step;
    rowsOf?: (events: JournalApplyEvent[]) => unknown[];
    /** 적용 RPC 반환 `errors`(투영 실패 · 포이즌 격리) — 19-REVIEW WR-05. */
    errorsOf?: (events: JournalApplyEvent[]) => Array<{ seq: number; error: string }>;
    /** 이전 확정 epoch 조회(`dma_journal_events` — 리뷰 WR-06) 응답. 기본 행 없음 · "throw" 면 예외. */
    prevEpoch?: CursorResponse | "throw";
  } = {},
) {
  const calls: RpcCall[] = [];
  const script: Step[] = [];
  const holds: Array<() => void> = [];
  let active = 0;
  let maxActive = 0;
  const cursorQueries: Array<{ table: string; cols: string; col: string; val: string }> = [];
  /** 이전 epoch 조회 — 걸린 조건을 모은다(리뷰 WR-06). */
  const prevQueries: Array<Record<string, unknown>> = [];

  const okResult = (events: JournalApplyEvent[]) => ({
    data: {
      applied: events.length,
      skipped: 0,
      errors: opts.errorsOf?.(events) ?? [],
      last_seq: events.length > 0 ? String(Math.max(...events.map((e) => e.seq))) : 0,
      rows: (opts.rowsOf?.(events) ?? []) as JournalOrderDbRow[],
    },
    error: null,
  });

  const supabase = {
    rpc: async (fn: string, args: RpcCall["args"]) => {
      calls.push({ fn, args: { ...args, p_events: [...args.p_events] } });
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        const step = script.shift() ?? opts.defaultStep ?? "ok";
        if (step === "hold") {
          await new Promise<void>((resolve) => holds.push(resolve));
          return okResult(args.p_events);
        }
        if (step === "error") return { data: null, error: PG_ERROR };
        if (step === "throw") throw new Error("fetch failed");
        return okResult(args.p_events);
      } finally {
        active -= 1;
      }
    },
    from: (table: string) => {
      if (table === "dma_journal_events") {
        const q: Record<string, unknown> = {};
        const chain = {
          select: (cols: string) => ((q.select = cols), chain),
          eq: (col: string, val: unknown) => ((q[`eq.${col}`] = val), chain),
          neq: (col: string, val: unknown) => ((q[`neq.${col}`] = val), chain),
          gte: (col: string, val: unknown) => ((q[`gte.${col}`] = val), chain),
          order: (col: string, o: { ascending: boolean }) => ((q.order = `${col}.${o.ascending ? "asc" : "desc"}`), chain),
          limit: (n: number) => ((q.limit = n), chain),
          maybeSingle: () => {
            prevQueries.push(q);
            if (opts.prevEpoch === "throw") return Promise.reject(new Error("fetch failed"));
            return Promise.resolve(opts.prevEpoch ?? { data: null, error: null });
          },
        };
        return chain;
      }
      return {
        select: (cols: string) => ({
          eq: (col: string, val: string) => ({
            maybeSingle: () => {
              cursorQueries.push({ table, cols, col, val });
              return Promise.resolve(opts.cursor ?? { data: null, error: null });
            },
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;

  return {
    supabase,
    calls,
    script,
    cursorQueries,
    prevQueries,
    get maxActive() {
      return maxActive;
    },
    get holding() {
      return holds.length;
    },
    release(): void {
      holds.shift()?.();
    },
  };
}

function record(seq: number): JournalRecord {
  return {
    seq,
    tradeDate: "2026-09-25",
    gwTimeMs: 1_790_000_000_000 + seq,
    dmaUserId: "dma-shared",
    accountNo: "11112222-01",
    isin: "KR7005930003",
    side: "2",
    sideTrusted: true,
    orderNo: `000${seq}`,
    orgOrderNo: "",
    noticeType: "A",
    requestKind: "new",
    requester: "web",
    origin: "manual",
    exchange: "KRX",
    board: "",
    orderPrice: 70_000,
    orderQty: 10,
    execPrice: 0,
    execQty: 0,
    resultCode: 0,
    message: "",
    localReject: false,
    avgPrice: 0,
    feeKrw: 0,
    taxKrw: 0,
    realizedPnlKrw: 0,
  };
}

function range(from: number, to: number): JournalRecord[] {
  const out: JournalRecord[] = [];
  for (let s = from; s <= to; s += 1) out.push(record(s));
  return out;
}

/** 워커의 Promise 체인을 충분히 돌린다. */
async function flush(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function writerWith(db: ReturnType<typeof fakeDb>, extra: Partial<JournalWriterDeps> = {}): JournalWriter {
  const w = new JournalWriter({ supabase: db.supabase, gateway: GATEWAY, ...extra });
  return w;
}

describe("JournalWriter", () => {
  const writers: JournalWriter[] = [];
  const make = (db: ReturnType<typeof fakeDb>, extra: Partial<JournalWriterDeps> = {}): JournalWriter => {
    const w = writerWith(db, extra);
    writers.push(w);
    return w;
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    for (const w of writers) w.close();
    writers.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("상수 정본 — 배치 200 · 큐 상한 5,000", () => {
    expect(JOURNAL_BATCH_SIZE).toBe(200);
    expect(JOURNAL_MAX_QUEUE).toBe(5_000);
  });

  it("36-05 D-15 — toApplyEvent 키 27종 · 손익 4키(avg_price · fee_krw · tax_krw · realized_pnl_krw)가 레코드 값 그대로(음수 실현손익 포함)", () => {
    const sell: JournalRecord = {
      ...record(77),
      noticeType: "E",
      side: "S",
      execPrice: 9_000,
      execQty: 10,
      avgPrice: 10_000,
      feeKrw: 150,
      taxKrw: 2_000,
      realizedPnlKrw: -12_150,
    };
    const ev = toApplyEvent(sell);
    // 키 이름은 relay ↔ DB 계약(one-way) — dma_journal_apply 가 이 이름으로 읽는다.
    expect(Object.keys(ev)).toHaveLength(27);
    expect(Object.keys(ev)).toEqual(expect.arrayContaining(["avg_price", "fee_krw", "tax_krw", "realized_pnl_krw"]));
    expect(ev).toMatchObject({ avg_price: 10_000, fee_krw: 150, tax_krw: 2_000, realized_pnl_krw: -12_150 });
    // 접수(A) 레코드 = 4값 0.
    expect(toApplyEvent(record(78))).toMatchObject({ avg_price: 0, fee_krw: 0, tax_krw: 0, realized_pnl_krw: 0 });
    // 배치 JSON 직렬화가 그대로 숫자를 싣는다(bigint 누출 없음).
    expect(JSON.parse(JSON.stringify(ev)).realized_pnl_krw).toBe(-12_150);
  });

  it("① 450건 push → rpc 3회(200·200·50) · seq 오름차순 · 두 번째 호출은 첫 호출이 끝난 뒤에만", async () => {
    const db = fakeDb({ defaultStep: "hold" });
    const w = make(db);
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    // 두 번에 나눠 넣는다 — 첫 호출이 진행 중일 때 들어온 push 가 두 번째 호출을 동시에 열면 안 된다.
    expect(w.push(range(1, 200))).toBe("ok");
    await flush();
    expect(w.push(range(201, 450))).toBe("ok");
    await flush();
    expect(db.calls).toHaveLength(1); // 첫 호출이 보류 중이면 두 번째는 시작하지 않는다
    db.release();
    await flush();
    expect(db.calls).toHaveLength(2);
    db.release();
    await flush();
    expect(db.calls).toHaveLength(3);
    db.release();
    await flush();

    expect(db.maxActive).toBe(1);
    expect(db.calls.map((c) => c.fn)).toEqual(["dma_journal_apply", "dma_journal_apply", "dma_journal_apply"]);
    expect(db.calls.map((c) => c.args.p_events.length)).toEqual([200, 200, 50]);
    const seqs = db.calls.flatMap((c) => c.args.p_events.map((e) => e.seq));
    expect(seqs).toEqual(range(1, 450).map((r) => r.seq));
    expect(db.calls.every((c) => c.args.p_gateway === GATEWAY && c.args.p_epoch === "ep-1")).toBe(true);
    expect(w.queueDepth).toBe(0);
    expect(w.lastAppliedSeq).toBe(450);
  });

  it("② rpc 오류 2회 뒤 성공 → 같은 배치 재전송 · 실패 동안 lastAppliedSeq 불변 · 로그는 safePgError 필드만", async () => {
    const db = fakeDb();
    db.script.push("error", "throw", "ok");
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    w.push(range(1, 3));
    await flush();
    expect(db.calls).toHaveLength(1);
    expect(w.lastAppliedSeq).toBeNull();

    await vi.advanceTimersByTimeAsync(1_000); // backoffDelayMs(1)
    await flush();
    expect(db.calls).toHaveLength(2);
    expect(w.lastAppliedSeq).toBeNull();

    await vi.advanceTimersByTimeAsync(1_999);
    await flush();
    expect(db.calls).toHaveLength(2); // backoffDelayMs(2) = 2초 — 아직
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(db.calls).toHaveLength(3);

    for (const c of db.calls) expect(c.args.p_events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(w.lastAppliedSeq).toBe(3);
    expect(w.queueDepth).toBe(0);

    const failLogs = errorSpy.mock.calls.filter((c) => String(c[1]).includes("dma_journal_apply 실패"));
    expect(failLogs).toHaveLength(2);
    const first = failLogs[0]?.[0] as { pgError: Record<string, unknown>; batch: number; firstSeq: number; lastSeq: number };
    expect(first.pgError).toEqual({ code: PG_ERROR.code, message: PG_ERROR.message });
    expect(first).toMatchObject({ batch: 3, firstSeq: 1, lastSeq: 3 });
    expect(JSON.stringify(failLogs)).not.toContain("SECRET-ROW-VALUE");
    expect(JSON.stringify(failLogs)).not.toContain("secret hint");
  });

  it("③ 연속 3회 실패 → health().dbError true + health 이벤트 · 성공 1회 → false + 이벤트", async () => {
    const db = fakeDb();
    db.script.push("error", "error", "error", "ok");
    const w = make(db);
    const events: JournalWriterHealth[] = [];
    w.on("health", (h) => events.push(h));
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    w.push([record(1)]);
    await flush();
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(w.health().dbError).toBe(false); // 2회 — 아직
    await vi.advanceTimersByTimeAsync(2_000);
    await flush();
    expect(db.calls).toHaveLength(3);
    expect(w.health()).toMatchObject({ dbError: true, consecutiveFailures: 3, queueDepth: 1 });
    expect(events).toHaveLength(1);
    expect(events[0]?.dbError).toBe(true);

    await vi.advanceTimersByTimeAsync(4_000);
    await flush();
    expect(db.calls).toHaveLength(4);
    expect(w.health()).toMatchObject({ dbError: false, consecutiveFailures: 0, queueDepth: 0, lastAppliedSeq: 1 });
    expect(w.health().lastAppliedAtMs).not.toBeNull();
    expect(events).toHaveLength(2);
    expect(events[1]?.dbError).toBe(false);
  });

  it("④ lastReceivedSeq 5 에서 [7] → gap(큐 불변) · [4,5] → 중복 건너뜀 ok · [6,7,9] → 6·7 적재 후 gap", async () => {
    const db = fakeDb({ defaultStep: "hold" });
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });
    expect(w.push(range(1, 5))).toBe("ok");
    expect(w.lastReceivedSeq).toBe(5);
    const depth = w.queueDepth;

    expect(w.push([record(7)])).toBe("gap");
    expect(w.queueDepth).toBe(depth);
    expect(w.lastReceivedSeq).toBe(5);
    expect(errorSpy.mock.calls.some((c) => (c[0] as { expected?: number }).expected === 6 && (c[0] as { got?: number }).got === 7)).toBe(true);

    expect(w.push([record(4), record(5)])).toBe("ok");
    expect(w.queueDepth).toBe(depth);
    expect(w.lastReceivedSeq).toBe(5);

    expect(w.push([record(6), record(7), record(9)])).toBe("gap");
    expect(w.queueDepth).toBe(depth + 2);
    expect(w.lastReceivedSeq).toBe(7);

    // 적재된 것은 6·7 까지 — 9 는 게이트웨이에서 since_seq=7 로 다시 받는다.
    for (let i = 0; i < 3; i += 1) {
      db.release();
      await flush();
    }
    const sent = db.calls.flatMap((c) => c.args.p_events.map((e) => e.seq));
    expect(sent).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("⑤ maxQueue 10 · 큐 8 에서 push 3건 → overflow · 아무것도 적재하지 않는다", () => {
    const db = fakeDb({ defaultStep: "hold" });
    const w = make(db, { maxQueue: 10 });
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });
    expect(w.push(range(1, 8))).toBe("ok");
    expect(w.queueDepth).toBe(8);

    expect(w.push(range(9, 11))).toBe("overflow");
    expect(w.queueDepth).toBe(8);
    expect(w.lastReceivedSeq).toBe(8); // 커서도 그대로 — 다시 받으면 9 부터 이어진다
    expect(w.push(range(9, 10))).toBe("ok");
    expect(w.queueDepth).toBe(10);
  });

  it("⑥ readCursor — 행 있음 {ep-1, 42} · 행 없음 {'' , 0} · 오류 throw", async () => {
    const db = fakeDb({ cursor: { data: { journal_epoch: "ep-1", last_seq: 42 }, error: null } });
    const w = make(db);
    await expect(w.readCursor()).resolves.toEqual({ epoch: "ep-1", lastSeq: 42 });
    expect(db.cursorQueries).toEqual([
      { table: "dma_journal_cursor", cols: "journal_epoch, last_seq", col: "gateway", val: GATEWAY },
    ]);
    expect(w.epoch).toBe("ep-1");
    expect(w.lastReceivedSeq).toBe(42);
    expect(w.lastAppliedSeq).toBe(42);

    const empty = make(fakeDb({ cursor: { data: null, error: null } }));
    await expect(empty.readCursor()).resolves.toEqual({ epoch: "", lastSeq: 0 });
    expect(empty.epoch).toBe("");
    expect(empty.lastReceivedSeq).toBeNull();

    const errorSpy = vi.spyOn(logger, "error");
    const broken = make(fakeDb({ cursor: { data: null, error: PG_ERROR } }));
    await expect(broken.readCursor()).rejects.toThrow(/dma_journal_cursor 조회 실패/);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("SECRET-ROW-VALUE");
  });

  it("⑦ beginEpoch — 같은 epoch 는 lastReceivedSeq 유지 · resync 는 새 epoch · 옛 epoch 항목이 먼저 · 배치에 epoch 혼합 없음", async () => {
    const db = fakeDb({
      cursor: { data: { journal_epoch: "ep-1", last_seq: 42 }, error: null },
      defaultStep: "hold",
    });
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    await w.readCursor();

    w.beginEpoch("ep-1", { resync: false, headSeq: 42 });
    expect(w.lastReceivedSeq).toBe(42);
    expect(w.push([record(43)])).toBe("ok"); // 첫 배치 [43] 이 보류 중
    await flush();
    expect(w.push([record(44)])).toBe("ok"); // ep-1 로 큐에 남는다

    w.beginEpoch("ep-2", { resync: true, headSeq: 0 });
    expect(w.epoch).toBe("ep-2");
    expect(w.lastReceivedSeq).toBeNull();
    expect(
      errorSpy.mock.calls.some((c) => {
        const o = c[0] as { from?: string; to?: string };
        return o.from === "ep-1" && o.to === "ep-2";
      }),
    ).toBe(true);
    // 새 epoch 첫 레코드는 갭 판정 없이 받는다(1 ≤ 44 여도 중복이 아니다).
    expect(w.push([record(1), record(2)])).toBe("ok");
    expect(w.lastReceivedSeq).toBe(2);

    for (let i = 0; i < 3; i += 1) {
      db.release();
      await flush();
    }
    expect(db.calls.map((c) => [c.args.p_epoch, c.args.p_events.map((e) => e.seq)])).toEqual([
      ["ep-1", [43]],
      ["ep-1", [44]],
      ["ep-2", [1, 2]],
    ]);
  });

  it.each([true, false])("⑦b seq 역행(같은 epoch · head < 받은 seq · resync=%s) → lastReceivedSeq 유지 · error 1 · health 카운터", async (resync) => {
    const db = fakeDb({ cursor: { data: { journal_epoch: "ep-1", last_seq: 42 }, error: null } });
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    await w.readCursor();
    expect(w.health()).toMatchObject({ seqRegressions: 0, lastSeqRegressionAtMs: null });

    w.beginEpoch("ep-1", { resync, headSeq: 40 });

    expect(w.epoch).toBe("ep-1");
    expect(w.lastReceivedSeq).toBe(42);
    const hits = errorSpy.mock.calls.filter((c) => typeof c[1] === "string" && c[1].includes("저널 seq 역행"));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.[0]).toMatchObject({ gateway: GATEWAY, epoch: "ep-1", headSeq: 40, lastReceivedSeq: 42, resync });
    expect(w.health().seqRegressions).toBe(1);
    expect(w.health().lastSeqRegressionAtMs).not.toBeNull();
    // 게이트웨이가 since+1 부터 보내면 갭 없이 이어진다.
    expect(w.push([record(43)])).toBe("ok");
    expect(w.lastReceivedSeq).toBe(43);
  });

  it("19-REVIEW WR-03 — 역행 뒤 잃은 구간(head 41..42)의 seq 로 온 레코드 = 게이트웨이 seq 재사용 의심 · error · healthz 계수 · 재생 중복(≤ head)은 세지 않는다", async () => {
    const db = fakeDb({ cursor: { data: { journal_epoch: "ep-1", last_seq: 42 }, error: null } });
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    await w.readCursor();
    w.beginEpoch("ep-1", { resync: true, headSeq: 40 }); // 41..42 를 게이트웨이가 잃었다
    expect(w.health()).toMatchObject({ duplicatesAfterRegression: 0, lastDuplicateAfterRegressionAtMs: null });

    // 게이트웨이가 보관분을 재생(39 · 40 — 정상 중복)하고, 합의를 어겨 새 레코드를 41 · 42 로 매겼다.
    expect(w.push([record(39), record(40), record(41), record(42)])).toBe("ok");
    expect(w.lastReceivedSeq).toBe(42);
    expect(w.queueDepth).toBe(0); // 아무것도 적재되지 않았다 — 그래서 드러내야 한다
    const hits = errorSpy.mock.calls.filter((c) => typeof c[1] === "string" && c[1].includes("게이트웨이 seq 재사용 의심"));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.[0]).toMatchObject({ reused: 2, firstReusedSeq: 41, lostAfterSeq: 40, lostThroughSeq: 42 });
    expect(w.health().duplicatesAfterRegression).toBe(2);
    expect(w.health().lastDuplicateAfterRegressionAtMs).not.toBeNull();

    // 합의대로 since+1(43)부터 오면 정상 적재 · 계수 불변.
    expect(w.push([record(43)])).toBe("ok");
    expect(w.health().duplicatesAfterRegression).toBe(2);
  });

  it("19-REVIEW WR-03 — 역행이 없던 epoch 의 재생 중복 · 새 epoch 로 바뀐 뒤의 같은 seq 는 계수하지 않는다", async () => {
    const db = fakeDb({ cursor: { data: { journal_epoch: "ep-1", last_seq: 42 }, error: null } });
    const w = make(db);
    await w.readCursor();
    w.beginEpoch("ep-1", { resync: false, headSeq: 45 });
    expect(w.push([record(41), record(42), record(43)])).toBe("ok"); // 겹친 재생 — 정상
    expect(w.health().duplicatesAfterRegression).toBe(0);

    w.beginEpoch("ep-1", { resync: false, headSeq: 40 }); // 역행 — 잃은 구간 41..43
    w.beginEpoch("ep-2", { resync: true, headSeq: 50 }); // 새 epoch — 구간 폐기
    expect(w.push([record(41)])).toBe("ok");
    expect(w.push([record(41)])).toBe("ok"); // 새 epoch 안의 단순 중복
    expect(w.health().duplicatesAfterRegression).toBe(0);
  });

  it("19-REVIEW WR-05 — 투영 실패(errors) 누적 → health().projectionErrors · lastProjectionErrorAtMs · health 이벤트 · 커서는 전진(dbError 아님)", async () => {
    const db = fakeDb({
      errorsOf: (events) =>
        events.filter((e) => e.seq % 2 === 0).map((e) => ({ seq: e.seq, error: "dma_journal_project: 알 수 없는 notice_type X" })),
    });
    const w = make(db);
    const healths: number[] = [];
    w.on("health", (h) => healths.push(h.projectionErrors));
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });
    expect(w.health()).toMatchObject({ projectionErrors: 0, lastProjectionErrorAtMs: null });

    w.push([record(1), record(2), record(3), record(4)]);
    await flush();
    expect(w.health().projectionErrors).toBe(2);
    expect(w.health().lastProjectionErrorAtMs).not.toBeNull();
    expect(w.health().dbError).toBe(false);
    expect(w.lastAppliedSeq).toBe(4);
    expect(healths).toEqual([2]);

    w.push([record(5)]); // 실패 없는 배치 — 계수 불변 · health 이벤트 없음
    await flush();
    expect(w.health().projectionErrors).toBe(2);
    expect(healths).toEqual([2]);
  });

  it("19-REVIEW WR-09 — 커밋 뒤 응답 유실 → 같은 배치 재시도가 전부 skipped 여도 RPC 가 돌려준 행을 applied 로 1회 푸시한다", async () => {
    const dbRow = (seq: number): JournalOrderDbRow => ({
      id: "00000000-0000-4000-8000-000000000901",
      trade_date: "2026-09-28",
      account_no: "11112222-01",
      isin: "KR7005930003",
      stock_code: "005930",
      exchange: "KRX",
      board: null,
      side: "B",
      order_type: "N",
      org_order_no: null,
      qty: 10,
      price: 70_000,
      order_no: "0000100001",
      filled_qty: 10,
      modified_qty: 0,
      status: "filled",
      result_code: 0,
      notice_type: "E",
      message: null,
      origin: "manual",
      requester: null,
      request_kind: null,
      last_seq: seq,
      created_at: "2026-09-28T00:00:01+00:00",
      updated_at: "2026-09-28T00:00:02+00:00",
    });
    // 첫 호출은 DB 에서 커밋됐지만 응답이 유실됐다(throw). 재시도는 DB 기준 전부 skipped 이고, WR-09 마이그레이션 뒤로는
    // 그 이벤트가 가리키는 행을 rows 로 돌려준다(applied 0 · skipped 1 · rows 1).
    const db = fakeDb({ rowsOf: (events) => events.map((e) => dbRow(e.seq)) });
    db.script.push("throw", "ok");
    const w = make(db);
    const applied: Array<Array<{ id: string; status: string; lastSeq: number }>> = [];
    w.on("applied", (rows) => applied.push(rows.map((r) => ({ id: r.id, status: r.status, lastSeq: r.lastSeq }))));
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    w.push([record(1)]);
    await flush();
    expect(applied).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(db.calls.map((c) => c.args.p_events.map((e) => e.seq))).toEqual([[1], [1]]); // 같은 배치 재시도
    expect(applied).toEqual([[{ id: "00000000-0000-4000-8000-000000000901", status: "filled", lastSeq: 1 }]]);
    expect(w.lastAppliedSeq).toBe(1);
  });

  it("⑧ drain — 큐가 비면 true · 시간 초과면 false", async () => {
    const db = fakeDb({ defaultStep: "hold" });
    const w = make(db);
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    await expect(w.drain(2_000)).resolves.toBe(true); // 이미 비어 있다

    w.push(range(1, 3));
    await flush();
    const drained = w.drain(2_000);
    db.release();
    await flush();
    await expect(drained).resolves.toBe(true);
    expect(w.queueDepth).toBe(0);

    w.push(range(4, 5));
    await flush();
    const timedOut = w.drain(2_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(timedOut).resolves.toBe(false);
    expect(w.queueDepth).toBe(2);
    db.release();
    await flush();
  });

  it("⑨ close() 뒤 재시도 타이머 없음 · 이후 push 거부", async () => {
    const db = fakeDb({ defaultStep: "error" });
    const w = make(db);
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });
    w.push([record(1)]);
    await flush();
    expect(db.calls).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1); // 재시도 예약

    w.close();
    expect(vi.getTimerCount()).toBe(0);
    // 종료된 기록기는 큐 상한이 아니라 not_ready 다(19-REVIEW WR-02 — 사유 분리).
    expect(w.push([record(2)])).toBe("not_ready");
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(db.calls).toHaveLength(1);
  });

  it("19-REVIEW WR-02 — epoch 미설정(beginEpoch 전) push 는 overflow 가 아니라 not_ready · 적재 0 · RPC 0", async () => {
    const db = fakeDb({});
    const w = make(db);
    expect(w.push([record(1)])).toBe("not_ready");
    expect(w.queueDepth).toBe(0);
    await flush();
    expect(db.calls).toHaveLength(0);
  });
});

// ============================================================
// Phase 25 — 전략 스트림 서술자 (25-02 Task 1)
// ============================================================

/** 적용 RPC 가 전략 이벤트 1건을 공개 행으로 되돌리는 가짜 — `dma_user_id` 를 빼고 게이트웨이 · epoch · 종목코드를 붙인다. */
function strategyDbRowOf(ev: StrategyApplyEvent, epoch: string): StrategyEventDbRow {
  const { dma_user_id: _dmaUserId, ...rest } = ev;
  void _dmaUserId;
  return { ...rest, gateway: GATEWAY, journal_epoch: epoch, stock_code: "005930" };
}

describe("전략 스트림 서술자 (Phase 25) — 커서 칸 · 적용 RPC · 재시도 · 반환 매퍼 · 로그 문맥", () => {
  type StrategyWriter = ReturnType<typeof createStrategyWriter>;
  const writers: StrategyWriter[] = [];
  const make = (db: ReturnType<typeof fakeDb>): StrategyWriter => {
    const w = createStrategyWriter({ supabase: db.supabase, gateway: GATEWAY });
    writers.push(w);
    return w;
  };
  const ev = (seq: number): StrategyEventRecord => fakeStrategyEventRecord({ seq });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    for (const w of writers) w.close();
    writers.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("서술자 정본 — name strategy · rpc dma_strategy_apply · 커서 칸 strategy_journal_epoch / strategy_last_seq", () => {
    expect(STRATEGY_STREAM).toMatchObject({
      name: "strategy",
      rpc: "dma_strategy_apply",
      cursorEpochColumn: "strategy_journal_epoch",
      cursorSeqColumn: "strategy_last_seq",
    });
  });

  it("readCursor — select 는 전략 두 칸만 · 행 {ep-1, 42} → 커서 적재 · 주문 칸은 읽지 않는다", async () => {
    const db = fakeDb({
      cursor: {
        data: { strategy_journal_epoch: "ep-1", strategy_last_seq: 42 },
        error: null,
      },
    });
    const w = make(db);
    await expect(w.readCursor()).resolves.toEqual({ epoch: "ep-1", lastSeq: 42 });
    expect(db.cursorQueries).toEqual([
      { table: "dma_journal_cursor", cols: "strategy_journal_epoch, strategy_last_seq", col: "gateway", val: GATEWAY },
    ]);
    expect(w.epoch).toBe("ep-1");
    expect(w.lastReceivedSeq).toBe(42);
    expect(w.lastAppliedSeq).toBe(42);
  });

  it("readCursor — 주문 스트림만 적용된 행(strategy_journal_epoch null) → 커서 없음(epoch '' · lastReceivedSeq null) · 로그 stream strategy", async () => {
    const infoSpy = vi.spyOn(logger, "info");
    const db = fakeDb({
      // 실제 PostgREST 는 select 한 칸만 돌려주지만, 여분 칸이 섞여 와도 주문 칸을 읽으면 안 된다.
      cursor: { data: { journal_epoch: "ep-1", last_seq: 42, strategy_journal_epoch: null, strategy_last_seq: 0 }, error: null },
    });
    const w = make(db);
    await expect(w.readCursor()).resolves.toEqual({ epoch: "", lastSeq: 0 });
    expect(w.epoch).toBe("");
    expect(w.lastReceivedSeq).toBeNull();
    const noCursor = infoSpy.mock.calls.find((c) => String(c[1]).includes("커서 없음"));
    expect(noCursor?.[0]).toMatchObject({ gateway: GATEWAY, stream: "strategy" });
  });

  it("적용 — rpc dma_strategy_apply · 실패 1회 뒤 같은 배치 재호출(p_events seq 동일) · 실패 동안 커서 불변 · applied 는 toStrategyEventRow 모양 · 로그 stream strategy", async () => {
    const db = fakeDb({
      rowsOf: (events) => (events as unknown as StrategyApplyEvent[]).map((e) => strategyDbRowOf(e, "ep-1")),
    });
    db.script.push("error", "ok");
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    const applied: StrategyEventRow[][] = [];
    w.on("applied", (rows) => applied.push(rows));
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 });

    expect(w.push([ev(1), ev(2)])).toBe("ok");
    await flush();
    expect(db.calls).toHaveLength(1);
    expect(w.lastAppliedSeq).toBeNull();
    expect(applied).toEqual([]);

    await vi.advanceTimersByTimeAsync(1_000); // backoffDelayMs(1)
    await flush();
    expect(db.calls).toHaveLength(2);
    expect(db.calls.map((c) => c.fn)).toEqual(["dma_strategy_apply", "dma_strategy_apply"]);
    for (const c of db.calls) {
      expect(c.args.p_gateway).toBe(GATEWAY);
      expect(c.args.p_epoch).toBe("ep-1");
      expect(c.args.p_events.map((e) => e.seq)).toEqual([1, 2]);
    }
    expect(w.lastAppliedSeq).toBe(2);
    expect(w.queueDepth).toBe(0);

    // 반환 행은 스트림 매퍼(toStrategyEventRow)를 지난다 — 공개 행 모양 · dmaUserId 없음.
    const sent = db.calls[1]?.args.p_events as unknown as StrategyApplyEvent[];
    expect(applied).toEqual([sent.map((e) => toStrategyEventRow(strategyDbRowOf(e, "ep-1")))]);
    expect(JSON.stringify(applied)).not.toMatch(/dmaUserId|dma_user_id/);

    const failLogs = errorSpy.mock.calls.filter((c) => String(c[1]).includes("dma_strategy_apply 실패"));
    expect(failLogs).toHaveLength(1);
    expect(failLogs[0]?.[0]).toMatchObject({ gateway: GATEWAY, stream: "strategy", rpc: "dma_strategy_apply", batch: 2, firstSeq: 1, lastSeq: 2 });
    // 이 기록기의 모든 로그 인자에 stream: "strategy" 가 있다(두 기록기 로그 판독 분리 · T-25-06).
    const logged = errorSpy.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(logged.length).toBeGreaterThan(0);
    for (const o of logged) expect(o.stream).toBe("strategy");
  });

  it("모든 로그 인자에 stream strategy — 커서 · epoch 시작 · 갭 · 상한 · 재동기화", async () => {
    const calls: Array<{ level: string; arg: unknown }> = [];
    for (const level of ["debug", "info", "warn", "error"] as const) {
      vi.spyOn(logger, level).mockImplementation(((arg: unknown) => {
        calls.push({ level, arg });
      }) as never);
    }
    const db = fakeDb({ defaultStep: "hold" });
    const w = createStrategyWriter({ supabase: db.supabase, gateway: GATEWAY, maxQueue: 3 });
    writers.push(w);
    await w.readCursor(); // 커서 없음
    w.beginEpoch("ep-1", { resync: false, headSeq: 0 }); // epoch 시작
    expect(w.push([ev(1), ev(2)])).toBe("ok");
    expect(w.push([ev(1)])).toBe("ok"); // 중복(debug)
    expect(w.push([ev(4)])).toBe("gap");
    expect(w.push([ev(3), ev(4)])).toBe("overflow");
    w.beginEpoch("ep-2", { resync: true, headSeq: 0 }); // 재동기화

    expect(calls.length).toBeGreaterThanOrEqual(6);
    for (const c of calls) expect(c.arg).toMatchObject({ gateway: GATEWAY, stream: "strategy" });
    db.release();
    await flush();
  });
});

// ============================================================
// Phase 45 Plan 04 Task 1 — committed 깨움 · committedPosition 확정 위치 한 쌍 · position · previousEpoch
// ============================================================

describe("Phase 45 — committed 이벤트 · 확정 위치 한 쌍 · position · previousEpoch", () => {
  const E1 = `20261203-${"1".repeat(32)}`;
  const E2 = `20261203-${"2".repeat(32)}`;
  const E3 = `20261203-${"3".repeat(32)}`;
  const writers: JournalWriter[] = [];
  const make = (db: ReturnType<typeof fakeDb>): JournalWriter => {
    const w = writerWith(db);
    writers.push(w);
    return w;
  };
  /** 체결(E) 레코드 — 계좌만 바꾼다. */
  const fill = (seq: number, accountNo = "11112222-01"): JournalRecord => ({ ...record(seq), noticeType: "E", accountNo });
  const cursorOf = (epoch: string | null, lastSeq: number): { cursor: CursorResponse } => ({
    cursor: { data: { journal_epoch: epoch, last_seq: lastSeq }, error: null },
  });
  const collect = (w: JournalWriter) => {
    const committed: JournalCommitted[] = [];
    const positions: Array<{ epoch: string; seq: number }> = [];
    w.on("committed", (e) => committed.push(e));
    w.on("position", (p) => positions.push(p));
    return { committed, positions };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    for (const w of writers) w.close();
    writers.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("P45-W1 투영 행 0개 배치(E 두 건 · A 한 건)도 committed 1회 · fills 계좌별 maxSeq · applied 0회", async () => {
    const db = fakeDb(); // rows: [] 기본
    const w = make(db);
    const { committed } = collect(w);
    const applied: unknown[] = [];
    w.on("applied", (rows) => applied.push(rows));
    w.beginEpoch(E1, { resync: false, headSeq: 0 });
    w.push([fill(1, "37728502101"), record(2), fill(3, "37728502101")]);
    await flush();
    expect(committed).toEqual([{ epoch: E1, lastSeq: 3, fills: [{ accountNo: "37728502101", maxSeq: 3 }] }]);
    expect(applied).toHaveLength(0);
  });

  it("P45-W2 같은 계좌 E 3건(seq 5 · 7 · 9) → maxSeq 9 하나 · 다른 계좌는 따로", async () => {
    const db = fakeDb(cursorOf(E1, 4));
    const w = make(db);
    await w.readCursor();
    const { committed } = collect(w);
    w.beginEpoch(E1, { resync: false, headSeq: 4 });
    // seq 는 연속이어야 하므로 계좌를 섞는다 — A 계좌 5 · 7 · 9, B 계좌 6 · 8.
    w.push([fill(5, "A1"), fill(6, "B1"), fill(7, "A1"), fill(8, "B1"), fill(9, "A1")]);
    await flush();
    expect(committed).toHaveLength(1);
    const fills = [...(committed[0]?.fills ?? [])].sort((a, b) => a.accountNo.localeCompare(b.accountNo));
    expect(fills).toEqual([
      { accountNo: "A1", maxSeq: 9 },
      { accountNo: "B1", maxSeq: 8 },
    ]);
  });

  it("P45-W3 적용 실패 배치 → committed 없음 · 재시도 성공 뒤 1회 · lastSeq 는 RPC 반환 last_seq 숫자", async () => {
    const db = fakeDb();
    db.script.push("error", "ok");
    const w = make(db);
    const { committed } = collect(w);
    w.beginEpoch(E1, { resync: false, headSeq: 0 });
    w.push([fill(1)]);
    await flush();
    expect(committed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(committed).toHaveLength(1);
    expect(committed[0]?.lastSeq).toBe(1); // 가짜 RPC 는 문자열 "1" 을 준다
  });

  it("P45-W4 committed 리스너 throw → error 1줄 · 재전송 없음 · applied 리스너도 불림 · 다음 배치 정상", async () => {
    const dbRow = (seq: number): JournalOrderDbRow => ({
      id: "00000000-0000-4000-8000-000000000451",
      trade_date: "2026-12-03",
      account_no: "11112222-01",
      isin: "KR7005930003",
      stock_code: "005930",
      exchange: "KRX",
      board: null,
      side: "B",
      order_type: "N",
      org_order_no: null,
      qty: 10,
      price: 70_000,
      order_no: "0000100001",
      filled_qty: 10,
      modified_qty: 0,
      status: "filled",
      result_code: 0,
      notice_type: "E",
      message: null,
      origin: "manual",
      requester: null,
      request_kind: null,
      last_seq: seq,
      created_at: "2026-12-03T00:00:01+00:00",
      updated_at: "2026-12-03T00:00:02+00:00",
    });
    const db = fakeDb({ rowsOf: (events) => events.map((e) => dbRow(e.seq)) });
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    let throws = 0;
    w.on("committed", () => {
      throws += 1;
      throw new Error("listener boom");
    });
    const applied: unknown[] = [];
    w.on("applied", (rows) => applied.push(rows));
    w.beginEpoch(E1, { resync: false, headSeq: 0 });
    w.push([fill(1)]);
    await flush();
    expect(throws).toBe(1);
    expect(applied).toHaveLength(1);
    expect(w.queueDepth).toBe(0);
    const hits = errorSpy.mock.calls.filter((c) => String(c[1]).includes("committed 리스너 예외"));
    expect(hits).toHaveLength(1);
    expect(JSON.stringify(hits)).not.toContain("11112222-01");
    w.push([fill(2)]);
    await flush();
    expect(db.calls.map((c) => c.args.p_events.map((e) => e.seq))).toEqual([[1], [2]]); // 재전송 없음
    expect(throws).toBe(2);
    expect(applied).toHaveLength(2);
  });

  it("P45-W5 committedPosition — 커서 (E1, 50) → 그 쌍 · 커서 행 없음 → null · epoch 칸 빈 값 → null", async () => {
    const w = make(fakeDb(cursorOf(E1, 50)));
    expect(w.committedPosition()).toBeNull();
    await w.readCursor();
    expect(w.committedPosition()).toEqual({ epoch: E1, seq: 50 });

    const none = make(fakeDb({ cursor: { data: null, error: null } }));
    await none.readCursor();
    expect(none.committedPosition()).toBeNull();

    const blank = make(fakeDb(cursorOf("", 50)));
    await blank.readCursor();
    expect(blank.committedPosition()).toBeNull();
  });

  it("P45-W6 beginEpoch(E2) 뒤 → null · 큐의 옛 E1 배치 커밋도 null · 첫 E2 커밋 → (E2, 3) · committed 쌍과 같은 저장", async () => {
    const db = fakeDb({ ...cursorOf(E1, 5_037), defaultStep: "hold" });
    const w = make(db);
    await w.readCursor();
    const { committed } = collect(w);
    const seen: unknown[] = [];
    w.on("committed", () => seen.push(w.committedPosition()));
    w.beginEpoch(E1, { resync: false, headSeq: 5_037 });
    w.push([fill(5_038)]); // 보류 중
    await flush();
    w.push([fill(5_039), fill(5_040)]); // E1 로 큐에 남는다
    w.beginEpoch(E2, { resync: false, headSeq: 0 });
    expect(w.committedPosition()).toBeNull();
    expect(w.lastAppliedSeq).toBe(5_037); // 게터는 옛 값 그대로 — 그래서 쌍을 게터로 짝지으면 안 된다
    w.push([fill(1), fill(2), fill(3)]);

    db.release();
    await flush();
    expect(w.committedPosition()).toBeNull();
    db.release();
    await flush();
    expect(committed[1]).toMatchObject({ epoch: E1, lastSeq: 5_040 });
    expect(w.committedPosition()).toBeNull(); // 옛 epoch 의 큰 seq 가 새 epoch 위치로 찍히지 않는다
    db.release();
    await flush();
    expect(committed[2]).toMatchObject({ epoch: E2, lastSeq: 3 });
    expect(w.committedPosition()).toEqual({ epoch: E2, seq: 3 });
    expect(seen[2]).toEqual({ epoch: E2, seq: 3 }); // committed 리스너 안에서 이미 새 쌍
  });

  it("P45-W7 같은 epoch resync(head ≥ 받은 seq) → 쌍 그대로 · seq 역행 → 쌍 그대로 · seqRegressions 1", async () => {
    const w = make(fakeDb(cursorOf(E1, 42)));
    await w.readCursor();
    w.beginEpoch(E1, { resync: true, headSeq: 50 });
    expect(w.committedPosition()).toEqual({ epoch: E1, seq: 42 });

    const r = make(fakeDb(cursorOf(E1, 42)));
    await r.readCursor();
    r.beginEpoch(E1, { resync: false, headSeq: 40 });
    expect(r.committedPosition()).toEqual({ epoch: E1, seq: 42 });
    expect(r.health().seqRegressions).toBe(1);
  });

  it("P45-W8 position — 커서 적재 1회 · 행 없음 0 · beginEpoch 0 · 옛 E1 커밋 0 · 첫 E2 커밋 1(committed 뒤) · 두 번째 E2 0", async () => {
    const none = make(fakeDb({ cursor: { data: null, error: null } }));
    const noneEv = collect(none);
    await none.readCursor();
    expect(noneEv.positions).toEqual([]);

    const db = fakeDb({ ...cursorOf(E1, 50), defaultStep: "hold" });
    const w = make(db);
    const order: string[] = [];
    const ev = collect(w);
    w.on("committed", () => order.push("committed"));
    w.on("position", () => order.push("position"));
    await w.readCursor();
    expect(ev.positions).toEqual([{ epoch: E1, seq: 50 }]);

    w.beginEpoch(E1, { resync: false, headSeq: 50 });
    w.push([fill(51)]);
    await flush();
    w.beginEpoch(E2, { resync: false, headSeq: 0 });
    expect(ev.positions).toHaveLength(1);
    w.push([fill(1), fill(2), fill(3)]);
    db.release(); // 옛 E1 배치
    await flush();
    expect(ev.positions).toHaveLength(1);
    db.release(); // 첫 E2 배치
    await flush();
    expect(ev.positions).toEqual([
      { epoch: E1, seq: 50 },
      { epoch: E2, seq: 3 },
    ]);
    expect(order.slice(-2)).toEqual(["committed", "position"]);
    w.push([fill(4)]);
    await flush();
    db.release(); // 두 번째 E2 배치
    await flush();
    expect(ev.committed).toHaveLength(3);
    expect(ev.positions).toHaveLength(2);
  });

  it("P45-W9 position 리스너 throw → error 1줄 · 다음 배치 정상", async () => {
    const db = fakeDb();
    const errorSpy = vi.spyOn(logger, "error");
    const w = make(db);
    const { committed } = collect(w);
    w.on("position", () => {
      throw new Error("boom");
    });
    w.beginEpoch(E1, { resync: false, headSeq: 0 });
    w.push([fill(1)]);
    await flush();
    const hits = errorSpy.mock.calls.filter((c) => String(c[1]).includes("position 리스너 예외"));
    expect(hits).toHaveLength(1);
    w.push([fill(2)]);
    await flush();
    expect(committed).toHaveLength(2);
    expect(w.queueDepth).toBe(0);
  });

  it("P45-W10 previousEpoch — 커서 E1 null · beginEpoch(E2) null · 옛 E1 커밋 null · 첫 E2 커밋 리스너 안에서 E1 · 두 번째 E2 도 E1", async () => {
    const db = fakeDb({ ...cursorOf(E1, 50), defaultStep: "hold" });
    const w = make(db);
    const inListener: Array<{ prev: string | null; pos: unknown }> = [];
    w.on("committed", () => inListener.push({ prev: w.previousEpoch(), pos: w.committedPosition() }));
    await w.readCursor();
    expect(w.previousEpoch()).toBeNull();
    w.beginEpoch(E1, { resync: false, headSeq: 50 });
    w.push([fill(51)]);
    await flush();
    w.beginEpoch(E2, { resync: false, headSeq: 0 });
    expect(w.previousEpoch()).toBeNull();
    w.push([fill(1), fill(2), fill(3)]);
    db.release();
    await flush();
    expect(w.previousEpoch()).toBeNull();
    db.release();
    await flush();
    expect(inListener[1]).toEqual({ prev: E1, pos: { epoch: E2, seq: 3 } });
    w.push([fill(4)]);
    await flush();
    db.release();
    await flush();
    expect(w.previousEpoch()).toBe(E1);
  });

  it("리뷰 WR-06 — 재시작 때 커서가 이미 E2(전환을 이 프로세스가 못 봄) → DB 의 가장 최근 E 행 epoch E1 을 이전 표지로 · 조회 조건", async () => {
    vi.setSystemTime(new Date("2026-12-04T03:00:00.000Z"));
    const db = fakeDb({ ...cursorOf(E2, 7), prevEpoch: { data: { journal_epoch: E1 }, error: null } });
    const w = make(db);
    await w.readCursor();
    expect(w.committedPosition()).toEqual({ epoch: E2, seq: 7 });
    expect(w.previousEpoch()).toBe(E1);
    expect(db.prevQueries).toEqual([
      {
        select: "journal_epoch",
        "eq.gateway": GATEWAY,
        "eq.notice_type": "E",
        "neq.journal_epoch": E2,
        "gte.trade_date": "2026-11-20",
        order: "gw_time.desc",
        limit: 1,
      },
    ]);
    // 그 뒤 이 프로세스가 본 전환이 표지를 바꾼다(E2 → E3 첫 커밋 → E2)
    w.beginEpoch(E3, { resync: false, headSeq: 0 });
    w.push([fill(1)]);
    await flush();
    expect(w.previousEpoch()).toBe(E2);
  });

  it("리뷰 WR-06 — 이전 epoch 조회 오류 · 예외 · 행 없음 → 표지 null(종전) · 커서 적재는 그대로 · warn", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    for (const prevEpoch of [{ data: null, error: PG_ERROR }, "throw" as const, { data: null, error: null }]) {
      const w = make(fakeDb({ ...cursorOf(E2, 7), prevEpoch }));
      await expect(w.readCursor()).resolves.toEqual({ epoch: E2, lastSeq: 7 });
      expect(w.committedPosition()).toEqual({ epoch: E2, seq: 7 });
      expect(w.previousEpoch()).toBeNull();
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET-ROW-VALUE");
  });

  it("리뷰 WR-06 — 전략 스트림 커서 적재는 이전 epoch 를 조회하지 않는다 · 커서 없음도 조회하지 않는다", async () => {
    const db = fakeDb({ cursor: { data: { strategy_journal_epoch: E2, strategy_last_seq: 3 }, error: null } });
    const sw = createStrategyWriter({ supabase: db.supabase, gateway: GATEWAY });
    await sw.readCursor();
    sw.close();
    const empty = fakeDb({ cursor: { data: null, error: null } });
    await make(empty).readCursor();
    expect(db.prevQueries).toEqual([]);
    expect(empty.prevQueries).toEqual([]);
  });

  it("P45-W11 previousEpoch — 재시작(새 기록기 · E1 커밋 0건): 커서 E1 → beginEpoch(E2) → 첫 E2 커밋 → E1", async () => {
    const w = make(fakeDb(cursorOf(E1, 50)));
    await w.readCursor();
    w.beginEpoch(E2, { resync: false, headSeq: 0 });
    w.push([fill(1)]);
    await flush();
    expect(w.committedPosition()).toEqual({ epoch: E2, seq: 1 });
    expect(w.previousEpoch()).toBe(E1);
  });

  it("P45-W12 previousEpoch — 커밋 없이 지나간 epoch 는 표지가 아니다: 커서 E1 → E2(커밋 0) → E3 첫 커밋 → E1", async () => {
    const w = make(fakeDb(cursorOf(E1, 50)));
    await w.readCursor();
    w.beginEpoch(E2, { resync: false, headSeq: 0 });
    w.beginEpoch(E3, { resync: false, headSeq: 0 });
    expect(w.previousEpoch()).toBeNull();
    w.push([fill(1)]);
    await flush();
    expect(w.committedPosition()).toEqual({ epoch: E3, seq: 1 });
    expect(w.previousEpoch()).toBe(E1);
  });
});
