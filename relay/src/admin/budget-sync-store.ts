/**
 * Phase 45 Plan 04 — 예수금 동기화 계좌별 상태 저장소 (`BudgetSyncStore` · 표 `dma_budget_sync_accounts`).
 *
 * 계좌마다 동기화 모드(on · paused · stopped) · 기준점을 맞춘 서버 키(members) · 저절로 멈춘 이유를 담는다. 행 없음 = 시작 전(off).
 *
 * 결정 근거:
 *   D-21        부팅 때 한 번 읽어 메모리에 두고(실패하면 백오프로 다시 읽는다) 바뀔 때만 쓴다 — relay 를 다시 띄워도 사람이 누른 멈춤 ·
 *               저절로 멈춤이 그대로 남는다. 쓰는 주체가 relay 하나라 **주기 재적재는 없다**(D-02 ① — 주기 타이머로 DB 를 다시 읽지 않는다).
 *   fail closed 첫 적재 전에는 `ready` false — 게이트 · 상태 판정은 「확인 전」 으로 본다(45-16 · `notReadyForMs` 가 60초 error 로그 원천).
 *   upsert      DB 성공 뒤에만 메모리를 바꾼다. 실패하면 메모리는 그대로 두고 reject — 멈춤 덮개 · 켬 실패 처리는 호출자(BudgetSync) 몫이다.
 *   계좌 키     `budgetSyncKey`(shared — 하이픈 제거 + 정규화)로만 맞춘다. 행의 `accountNo` 는 `dma_accounts` 원문 그대로 둔다(FK).
 *   T-19-14     로그에 계좌번호 원문을 싣지 않는다 — `maskAccountNo` · `safePgError`(오류 details 의 행 값 차단).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { budgetSyncKey } from "@gh-radar/shared";
import type { AdminBudgetSyncStopKind, AdminBudgetSyncStopReason } from "@gh-radar/shared";

import { backoffDelayMs, RECONNECT_MAX_DELAY_MS } from "../dma/dma-client.js";
import { maskAccountNo } from "../dma/envelope.js";
import { journalRetryDelayMs } from "../journal/writer.js";
import { logger } from "../logger.js";
import { isDmaBroker, type DmaBroker } from "../registry/registry.js";
import { safePgError } from "../store/pg-error.js";

/** 표 이름 정본. */
export const BUDGET_SYNC_TABLE = "dma_budget_sync_accounts";

const SELECT_COLUMNS = "broker, account_no, mode, members, stop_reasons, enabled_at, paused_at, stopped_at, updated_by";

const MODES: ReadonlySet<string> = new Set(["on", "paused", "stopped"]);
const STOP_KINDS: ReadonlySet<string> = new Set<AdminBudgetSyncStopKind>(["no_position", "legacy_server", "same_epoch", "relay_error"]);

/** 표 1행(camelCase). 행 없음 = off(시작 전). */
export type BudgetSyncRow = {
  broker: DmaBroker;
  /** `dma_accounts` 원문 그대로(FK) — 비교는 `budgetSyncKey` 로만. */
  accountNo: string;
  mode: "on" | "paused" | "stopped";
  /** 기준점을 맞춘 서버 키(참여 서버). */
  members: string[];
  /** 저절로 멈춘 이유 — (kind, servers) 가 겹치지 않는다. */
  stopReasons: AdminBudgetSyncStopReason[];
  enabledAt: string | null;
  pausedAt: string | null;
  stoppedAt: string | null;
  updatedBy: string;
};

export type BudgetSyncStoreDeps = {
  /** 서비스롤 클라이언트 — 표는 service_role 만 읽고 쓴다. */
  supabase: SupabaseClient;
  /** 첫 재시도 지연(ms). 기본 `backoffDelayMs(1)`. */
  retryBaseMs?: number;
  /** 재시도 지연 상한(ms). 기본 `RECONNECT_MAX_DELAY_MS`. */
  retryMaxMs?: number;
  now?: () => number;
};

export class BudgetSyncStore {
  readonly #supabase: SupabaseClient;
  readonly #retryBaseMs: number;
  readonly #retryMaxMs: number;
  readonly #now: () => number;

  /** budgetSyncKey → 행. */
  #rows = new Map<string, BudgetSyncRow>();
  #ready = false;
  #started = false;
  #closed = false;
  #startedAtMs: number | null = null;
  #failures = 0;
  #retryTimer: NodeJS.Timeout | null = null;
  #resolveReady: () => void = () => undefined;
  readonly #readyPromise: Promise<void>;

  constructor(deps: BudgetSyncStoreDeps) {
    this.#supabase = deps.supabase;
    this.#retryBaseMs = deps.retryBaseMs ?? backoffDelayMs(1);
    this.#retryMaxMs = deps.retryMaxMs ?? RECONNECT_MAX_DELAY_MS;
    this.#now = deps.now ?? Date.now;
    this.#readyPromise = new Promise<void>((resolve) => {
      this.#resolveReady = resolve;
    });
  }

  /** 부팅 적재를 1회 시작한다(실패하면 백오프 재시도 — 성공할 때까지). 두 번 불러도 한 번이다. */
  start(): void {
    if (this.#started || this.#closed) return;
    this.#started = true;
    this.#startedAtMs = this.#now();
    void this.#load();
  }

  /** 첫 적재가 성공했는가. false 면 상태는 「확인 전」 이다(fail closed). */
  get ready(): boolean {
    return this.#ready;
  }

  /** 첫 적재 성공 시 풀린다. 거부하지 않는다. */
  whenReady(): Promise<void> {
    return this.#readyPromise;
  }

  /** 첫 적재 전이면 `start()` 뒤 흐른 ms(시작 전이면 0), 적재됐으면 null — 45-16 health · 60초 error 로그 원천. */
  notReadyForMs(): number | null {
    if (this.#ready) return null;
    return this.#startedAtMs === null ? 0 : this.#now() - this.#startedAtMs;
  }

  /** 행 전부(사본). */
  all(): BudgetSyncRow[] {
    return [...this.#rows.values()].map(copyRow);
  }

  /** 그 계좌 행(사본) — 계좌번호는 `budgetSyncKey` 로 맞춘다(`377-28502-101` == `37728502101`). */
  get(broker: DmaBroker, accountNo: string): BudgetSyncRow | undefined {
    const row = this.#rows.get(budgetSyncKey(broker, accountNo));
    return row === undefined ? undefined : copyRow(row);
  }

  /** 1행 쓰기 — DB 성공 뒤에만 메모리를 바꾼다. 실패면 메모리 불변 · error 로그 1줄 · reject. */
  async upsert(row: BudgetSyncRow): Promise<void> {
    const payload = {
      broker: row.broker,
      account_no: row.accountNo,
      mode: row.mode,
      members: [...row.members],
      stop_reasons: row.stopReasons.map((r) => ({ kind: r.kind, servers: [...r.servers] })),
      enabled_at: row.enabledAt,
      paused_at: row.pausedAt,
      stopped_at: row.stoppedAt,
      updated_at: new Date(this.#now()).toISOString(),
      updated_by: row.updatedBy,
    };
    let failure: unknown = null;
    try {
      const { error } = await this.#supabase.from(BUDGET_SYNC_TABLE).upsert(payload, { onConflict: "broker,account_no" });
      if (error) failure = error;
    } catch (err) {
      failure = err;
    }
    if (failure !== null) {
      const pgError = safePgError(failure);
      logger.error(
        { broker: row.broker, account: maskAccountNo(row.accountNo), mode: row.mode, pgError },
        "[budget-sync] 상태 표 쓰기 실패 — 메모리는 바꾸지 않는다",
      );
      throw new Error(`[budget-sync] ${BUDGET_SYNC_TABLE} 쓰기 실패${pgError.code ? ` (${pgError.code})` : ""}`);
    }
    this.#rows.set(budgetSyncKey(row.broker, row.accountNo), copyRow(row));
  }

  /**
   * 계좌 마스터(`dma_accounts`) 원문 계좌번호 — 그 증권사 마스터 행 중 `budgetSyncKey` 가 같은 행의 `account_no`, 없으면 null(리뷰 WR-04
   * — 기준점 맞추기가 op 6 을 보내기 **전에** 표에 쓸 수 있는 계좌인지 본다 · 표 FK 가 이 원문을 요구한다). 조회 실패는 reject
   * (호출자가 아무것도 보내지 않고 거절한다). 메모리에 두지 않는다 — 기준점 맞추기 때만 부르는 드문 조회다.
   */
  async masterAccountNo(broker: DmaBroker, accountNo: string): Promise<string | null> {
    const key = budgetSyncKey(broker, accountNo);
    let data: unknown = null;
    let failure: unknown = null;
    try {
      const out = await this.#supabase.from("dma_accounts").select("account_no").eq("broker", broker);
      if (out.error) failure = out.error;
      else data = out.data;
    } catch (err) {
      failure = err;
    }
    if (failure !== null) {
      const pgError = safePgError(failure);
      logger.error({ broker, account: maskAccountNo(accountNo), pgError }, "[budget-sync] 계좌 마스터 조회 실패");
      throw new Error(`[budget-sync] dma_accounts 조회 실패${pgError.code ? ` (${pgError.code})` : ""}`);
    }
    for (const r of Array.isArray(data) ? data : []) {
      const raw = (r as { account_no?: unknown } | null)?.account_no;
      if (typeof raw === "string" && raw !== "" && budgetSyncKey(broker, raw) === key) return raw;
    }
    return null;
  }

  /** 재시도 타이머를 지우고 이후 적재를 멈춘다. */
  close(): void {
    this.#closed = true;
    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  async #load(): Promise<void> {
    try {
      const { data, error } = await this.#supabase.from(BUDGET_SYNC_TABLE).select(SELECT_COLUMNS);
      if (error) throw error;
      if (this.#closed) return;
      if (data !== null && !Array.isArray(data)) throw new Error(`${BUDGET_SYNC_TABLE} 조회 반환 형식 위반 — 배열이 아니다`);
      this.#replace((data ?? []) as unknown[]);
      this.#ready = true;
      this.#failures = 0;
      this.#resolveReady();
    } catch (err) {
      if (this.#closed) return;
      this.#failures += 1;
      const delay = journalRetryDelayMs(this.#failures, this.#retryBaseMs, this.#retryMaxMs);
      logger.error(
        { pgError: safePgError(err), attempt: this.#failures, retryInMs: delay },
        "[budget-sync] 상태 표 첫 적재 실패 — 백오프 뒤 다시 읽는다(그동안 「확인 전」)",
      );
      this.#retryTimer = setTimeout(() => {
        this.#retryTimer = null;
        void this.#load();
      }, delay);
      this.#retryTimer.unref?.();
    }
  }

  /** 사본을 통째로 교체한다. 모양 위반 행은 버리고 수만 warn 한다. */
  #replace(raw: readonly unknown[]): void {
    const next = new Map<string, BudgetSyncRow>();
    let skipped = 0;
    for (const r of raw) {
      const row = parseRow(r);
      if (row === null) {
        skipped += 1;
        continue;
      }
      next.set(budgetSyncKey(row.broker, row.accountNo), row);
    }
    this.#rows = next;
    if (skipped > 0) logger.warn({ skipped }, "[budget-sync] 상태 표 모양 위반 행 — 버린다");
    const modes = { on: 0, paused: 0, stopped: 0 };
    for (const row of next.values()) modes[row.mode] += 1;
    logger.info({ rows: next.size, ...modes }, "[budget-sync] 상태 표 적재");
  }
}

function copyRow(r: BudgetSyncRow): BudgetSyncRow {
  return {
    ...r,
    members: [...r.members],
    stopReasons: r.stopReasons.map((s) => ({ kind: s.kind, servers: [...s.servers] })),
  };
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isNullableString(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

function parseRow(raw: unknown): BudgetSyncRow | null {
  if (raw === null || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const { broker, account_no: accountNo, mode, members, stop_reasons: stopReasons } = o;
  if (!isDmaBroker(broker) || typeof accountNo !== "string" || accountNo === "") return null;
  if (typeof mode !== "string" || !MODES.has(mode)) return null;
  if (!isStringArray(members) || !Array.isArray(stopReasons)) return null;
  const reasons: AdminBudgetSyncStopReason[] = [];
  for (const s of stopReasons) {
    if (s === null || typeof s !== "object") return null;
    const { kind, servers } = s as Record<string, unknown>;
    if (typeof kind !== "string" || !STOP_KINDS.has(kind) || !isStringArray(servers)) return null;
    reasons.push({ kind: kind as AdminBudgetSyncStopKind, servers: [...servers] });
  }
  const enabledAt = o.enabled_at ?? null;
  const pausedAt = o.paused_at ?? null;
  const stoppedAt = o.stopped_at ?? null;
  if (!isNullableString(enabledAt) || !isNullableString(pausedAt) || !isNullableString(stoppedAt)) return null;
  const updatedBy = typeof o.updated_by === "string" ? o.updated_by : "";
  return {
    broker,
    accountNo,
    mode: mode as BudgetSyncRow["mode"],
    members: [...members],
    stopReasons: reasons,
    enabledAt,
    pausedAt,
    stoppedAt,
    updatedBy,
  };
}
