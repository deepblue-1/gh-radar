/**
 * Phase 45 — 서버 간 예수금 동기화 (`BudgetSync`). 같은 계좌를 가진 서버끼리, 한 서버(출처)의 체결로 바뀐 예수금 증감을 다른
 * 서버(대상)에 전한다. 이 파일은 구획별로 플랜이 나눠 채운다 — **45-04 상태부(이 구획)** · 45-05 전달 · 45-06 경계 · 45-16 절차.
 *
 * 핵심(RESEARCH Key insight): 「위치의 정본은 서버(87 · 86) · 증감의 정본은 DB(저널 E 행 합산) · relay 기억은 언제든 버릴 수 있다」.
 *
 * 결정 근거:
 *   D-02 ①      깨움은 기록기 `committed`(적재 배치마다) · 기록기 `position`(출처 쌍이 생김) · 접속 직후 87 뿐 — 주기 타이머로 DB 를
 *               다시 읽지 않는다.
 *   D-02 ②      대상 서버 위치는 그 서버 87(admin "snapshot")에서만 통째로 다시 읽는다. 낮은 세대의 늦은 87 은 버리고, 세대가 오르면
 *               앞 세대 위치 · 예수금 기억을 쓰지 않는다(새 87 전에는 모른다 — admin `generation` 과 같은 세대의 87 만 쓴다).
 *   D-02 ③      출처 (epoch, seq) 는 `committedPosition()` 한 쌍뿐(검토 Blocker 2) — 기록기 epoch · lastAppliedSeq 를 따로 읽어
 *               짝짓지 않는다(`BudgetSyncDeps.writer` 표면에 그 둘이 없어 타입이 막는다). 이전 epoch 는 `previousEpoch()`(seq 없는 이름표).
 *   D-02 ⑤      87 위치 중 그 서버 자기 `journalEpoch` 와 같은 항목은 버린다(노트 relay 규칙 3). 출처 판정은 epoch 가 아니라 서버 키로 한다.
 *   D-02 ⑥      빈 epoch("") · 확정 위치 null 은 「아직 모름」 — 기다리고 멈춤으로 기록하지 않는다(검토 Blocker 1).
 *   D-21        계좌별 모드는 상태 표에서 부팅 때 읽고 바뀔 때만 쓴다(`BudgetSyncStore`). 「위치 있음」 을 켜짐으로 보지 않는다.
 *   노트 규칙 1 마지막 86 위치를 재접속 뒤에 쓰지 않는다 · 규칙 4 `users_rev` 로 87 을 캐시하지 않는다(세대로만 가른다).
 *   Pattern 3   87 = 대상 상태 통째 교체 · Pattern 5 계좌별 마지막 체결 시각(게이트 · 기준점 원천) · Pattern 6 모르면 경고하지 않는 쪽.
 *   T-19-14     로그에 계좌번호 원문을 싣지 않는다 — `maskAccountNo`.
 *
 * 구 서버 규칙(정본은 45-04 PLAN must_haves — 요약):
 *   ① 구 서버(지금 세대 87 에 `journal_epoch` 칸이 없는 서버)에는 어떤 절차로도 동기화 명령을 보내지 않는다 — 송신은 한 함수(45-05)로만.
 *   ② 그 계좌를 가진 서버가 구 서버면 그 계좌는 「저절로 멈춤 · legacy_server(그 서버 키)」 — (가) 기준점 맞추기는 아무 데도 보내지 않고
 *      멈춤 기록(45-16) (나) 켜진 계좌를 가진 서버(87 에 그 계좌 · 또는 members — 참여 밖 포함)가 구 서버로 붙으면 멈춤(`#checkTargets`)
 *      (다) 계좌 추가 복사의 새 서버가 구 서버면 멈춤(45-16).
 *   ③ 기준점 맞추기 때 끊겨 있던 서버는 members 밖 — 새 빌드로 돌아오면 「값이 달라요」, 구 빌드로 돌아오면 ② (나).
 *   ④ 켜지지 않은 계좌(행 없음 · 사람 멈춤 · 다른 이유의 저절로 멈춤)는 구 서버가 붙어도 건드리지 않는다.
 *
 * 멈춤 쓰기 비대칭(의도): 멈춤은 표 쓰기가 실패해도 메모리 덮개(`#autoStopped`)로 멈춘 채 둔다(더 안전한 쪽) — 켬은 45-16 이 표 쓰기
 * 성공 뒤에만 한다.
 */
import { budgetSyncKey } from "@gh-radar/shared";
import type { AdminBudgetSyncAccount, AdminBudgetSyncMode, AdminBudgetSyncStopReason } from "@gh-radar/shared";

import { maskAccountNo } from "../dma/envelope.js";
import type { JournalCommitted, JournalCommittedPosition } from "../journal/writer.js";
import { logger } from "../logger.js";
import type { DmaBroker } from "../registry/registry.js";
import type { BudgetSyncRow, BudgetSyncStore } from "./budget-sync-store.js";
import type { AdminConnLike } from "./dispatcher.js";
import type { AdminUsersSnapshot } from "./types.js";

// ============================================================
// 상수 정본 (45-01 실행 환경 메모 15 — 바꾸면 그 표 · 45-VALIDATION · gh-trade 알림을 함께 고친다)
// ============================================================

/** 조용함 — 마지막 체결 뒤 이 시간 동안은 「방금 체결」(relay 재시작 뒤에도 같은 시간 동안 같게 본다). */
export const BUDGET_SYNC_QUIET_MS = 10_000;
/** 위치 뒤처짐 — 체결 없이 위치가 이만큼 넘게 뒤처지면 「증감 0 + 전진」(45-06). */
export const BUDGET_SYNC_LAG_SEQ = 2_000;
/** 「증감 0 + 전진」 최소 간격((계좌, 출처)당). */
export const BUDGET_SYNC_ADVANCE_MIN_MS = 60_000;
/** seq 상한(서버 판정 ④ — 0 ~ INT64_MAX). */
export const INT64_MAX_SEQ = (1n << 63n) - 1n;

// ============================================================
// 계약
// ============================================================

/** DB 합산(`dma_budget_sync_sum`) — (afterSeq, uptoSeq] 의 그 계좌 E 행 증감 합 · 건수 · 마지막 체결 seq. */
export type BudgetSyncSum = (a: {
  gateway: string;
  epoch: string;
  accountNo: string;
  afterSeq: bigint;
  uptoSeq: bigint;
}) => Promise<{ deltaKrw: bigint; fills: number; lastFillSeq: bigint | null }>;

/** 기록기 표면 — **`epoch` · `lastAppliedSeq` 는 두지 않는다**(쌍을 따로 읽어 짝짓는 길을 타입으로 막는다 · 검토 Blocker 2). */
export type BudgetSyncWriterLike = {
  committedPosition(): { epoch: string; seq: number } | null;
  /** 이전 확정 epoch 이름표 — seq 가 없어 쌍을 만들 수 없다. */
  previousEpoch(): string | null;
  readonly queueDepth: number;
  health(): { readonly seqRegressions: number };
};

export type BudgetSyncPipelineLike = {
  admin: AdminConnLike & { readonly generation: number };
  writer: BudgetSyncWriterLike;
  observer: { readonly state: string };
};

export type BudgetSyncDeps = {
  /** 서버 키 → 그 서버 파이프라인(admin · 기록기 · 관찰자). 운영 결선은 45-07 T2. */
  pipelines: { get(key: string): BudgetSyncPipelineLike | undefined };
  registry: { all(): { key: string; broker: DmaBroker; enabled: boolean }[] };
  store: Pick<BudgetSyncStore, "ready" | "whenReady" | "all" | "get" | "upsert" | "notReadyForMs">;
  sum: BudgetSyncSum;
  now?: () => number;
};

/** 진단 계수 — 45-16 `health()` · 45-17 `/healthz` 가 싣는다(계좌번호 없음). */
export type BudgetSyncCounters = {
  /** 86 을 기다리는 op 11 수. */
  inFlight: number;
  /** 마지막 op 11 송신 시각(ms) · 보낸 적 없으면 null. */
  lastSentAtMs: number | null;
  /** 86 code(문자열 키) → 횟수. */
  codeCounts: Record<string, number>;
  /** 켜진 서버 중 기록기 seq 역행 계수가 0 보다 큰 서버 수(계약 요지 5 · D-16). */
  seqRegressionSources: number;
};

/** 대상 서버 87 의 계좌 하나(같은 account_no 의 첫 행 — 노트 「같은 account_no 전 행 같은 값」). */
type TargetAccount = {
  /** 87 원문 계좌번호. */
  accountNo: string;
  budgetKrw: number;
  /** 출처 epoch → 그 epoch 에서 마지막으로 반영한 seq(그 서버 자기 epoch 항목은 버렸다). */
  positions: Map<string, bigint>;
};

/** 대상 서버 상태 — 그 서버 87 한 장(세대 하나). */
type TargetState = {
  generation: number;
  /** null = 구 서버 · "" = 저널 안 열림 · 값 = 자기 epoch. */
  journalEpoch: string | null;
  /** budgetSyncKey(그 서버 증권사, 계좌) → 계좌. */
  accounts: Map<string, TargetAccount>;
  /** 새 세대의 첫 87 인가 — 45-05 `#afterSnapshot` 이 그때만 작업을 만든다. */
  firstInGeneration: boolean;
};

/** 출처 서버 상태 — 이전 epoch 는 두지 않는다(기록기 `previousEpoch()` 가 정본 · 검토 pass-2 Warning 1). */
type SourceState = {
  /** budgetSyncKey → 그 계좌 마지막 체결 (epoch, seq) — 이벤트 자신의 쌍. */
  lastFill: Map<string, { epoch: string; seq: bigint }>;
  /** budgetSyncKey → 저널 쪽 원문 계좌번호(합산 RPC 인자). */
  journalAccountNo: Map<string, string>;
};

export class BudgetSync {
  readonly #deps: BudgetSyncDeps;
  readonly #now: () => number;
  /** 부팅 시각 — 체결을 본 적 없는 계좌의 「마지막 체결」(재시작 직후 조용함 · 45-16). */
  readonly #bootAtMs: number;

  readonly #targets = new Map<string, TargetState>();
  readonly #sources = new Map<string, SourceState>();
  /** budgetSyncKey → 마지막 체결 시각(모든 계좌 · 켜지지 않은 계좌 포함). */
  readonly #lastFillAtMs = new Map<string, number>();
  /** 서버 키 → (budgetSyncKey → 86 예수금 기억). 45-05 가 86 으로 채운다. */
  readonly #lastBudget = new Map<string, Map<string, { krw: number; atMs: number }>>();
  /**
   * 멈춤 덮개 — budgetSyncKey → 멈춘 행. 표 쓰기 전에 동기로 세워(같은 87 이 쓰기 중에 또 와도 한 번만 쓰게) 쓰기가 성공하면 걷고,
   * 실패하면 남겨 멈춘 채 둔다(멈춤은 더 안전한 쪽).
   */
  readonly #autoStopped = new Map<string, BudgetSyncRow>();
  #closed = false;

  constructor(deps: BudgetSyncDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#bootAtMs = this.#now();
    void deps.store.whenReady().then(() => this.#recheckAfterStoreReady());
  }

  // ----------------------------------------------------------
  // 45-04 상태부 — 입력
  // ----------------------------------------------------------

  /**
   * 87 1건(admin "snapshot") — 낮은 세대는 버리고, 같거나 높으면 그 서버 대상 상태를 통째로 교체한 뒤 `#checkTargets`.
   * 수신 콜백(동기)에서 부른다 — 예외는 삼킨다.
   */
  onSnapshot(serverKey: string, input: { generation: number; snapshot: AdminUsersSnapshot }): void {
    if (this.#closed) return;
    try {
      const { generation, snapshot } = input;
      const prev = this.#targets.get(serverKey);
      if (prev !== undefined && generation < prev.generation) {
        logger.debug({ serverKey, generation, latestGeneration: prev.generation }, "[budget-sync] 옛 세대의 늦은 87 — 버린다");
        return;
      }
      const broker = this.#brokerOf(serverKey);
      if (broker === undefined) {
        logger.warn({ serverKey }, "[budget-sync] 레지스트리에 없는 서버의 87 — 무시");
        return;
      }
      const journalEpoch = snapshot.journalEpoch ?? null;
      const accounts = new Map<string, TargetAccount>();
      for (const user of snapshot.users) {
        for (const a of user.accounts) {
          if (a.accountNo === "") continue;
          const key = budgetSyncKey(broker, a.accountNo);
          if (accounts.has(key)) continue; // 같은 계좌 전 행 같은 값 — 첫 행
          const positions = new Map<string, bigint>();
          for (const p of a.budgetSync ?? []) {
            // 자기 epoch 항목은 버린다(노트 relay 규칙 3 — 서버 간 users.toml 복사로 딸려 올 수 있다).
            if (journalEpoch !== null && journalEpoch !== "" && p.epoch === journalEpoch) continue;
            positions.set(p.epoch, p.seq);
          }
          accounts.set(key, { accountNo: a.accountNo, budgetKrw: a.budgetKrw ?? 0, positions });
        }
      }
      this.#targets.set(serverKey, {
        generation,
        journalEpoch,
        accounts,
        firstInGeneration: prev === undefined || prev.generation !== generation,
      });
      this.#checkTargets(serverKey);
    } catch (err) {
      logger.error({ serverKey, err: String(err) }, "[budget-sync] 87 처리 예외 — 무시하고 계속");
    }
  }

  /**
   * 기록기 `committed` 1건 — 체결 계좌마다 마지막 체결 시각(모든 계좌) · 마지막 체결 (epoch, seq) · 저널 원문 계좌번호를 남긴다.
   * 출처 확정 위치(상한 · 위치 설정 seq)는 여기 두지 않는다 — 쓸 때마다 `writer.committedPosition()` 을 한 번 부른다.
   */
  onCommitted(serverKey: string, e: JournalCommitted): void {
    if (this.#closed) return;
    try {
      const broker = this.#brokerOf(serverKey);
      if (broker === undefined) return;
      const src = this.#sourceOf(serverKey);
      const at = this.#now();
      for (const f of e.fills) {
        const key = budgetSyncKey(broker, f.accountNo);
        this.#lastFillAtMs.set(key, at);
        src.lastFill.set(key, { epoch: e.epoch, seq: BigInt(f.maxSeq) });
        src.journalAccountNo.set(key, f.accountNo);
      }
      this.#afterCommitted(serverKey, e);
    } catch (err) {
      logger.error({ serverKey, err: String(err) }, "[budget-sync] committed 처리 예외 — 무시하고 계속");
    }
  }

  /** 출처 쌍이 생기거나 epoch 가 바뀐 신호(기록기 `position` · 결선은 45-07 T2). 상태는 바꾸지 않는다. */
  onSourcePosition(serverKey: string, pair: JournalCommittedPosition): void {
    if (this.#closed) return;
    try {
      void pair;
      this.#afterSourcePosition(serverKey);
    } catch (err) {
      logger.error({ serverKey, err: String(err) }, "[budget-sync] position 처리 예외 — 무시하고 계속");
    }
  }

  /** 그 서버 대상 상태를 비운다 — 파이프라인 재생성(새 `DmaClient` 세대는 1 부터)에서 index.ts 가 부른다(45-07 T2). */
  resetGeneration(serverKey: string): void {
    this.#targets.delete(serverKey);
    this.#lastBudget.delete(serverKey);
  }

  // ----------------------------------------------------------
  // 45-04 상태부 — 읽기
  // ----------------------------------------------------------

  /**
   * 계좌 모드 한 함수(검토 Warning 3 — 게이트 · 계좌 추가 복사 · 옛 사용자 경로 · 87 0 복구가 모두 이것을 쓴다).
   * 덮개 멈춤 → "stopped" · 저장소 적재 뒤 → 행 mode ?? "off" · 미적재 → 그 계좌 위치가 붙은 서버 87 어디든 있으면 "unknown"
   * (켜졌는지 모름) · 없으면 "off"(위치는 기준점 맞추기 · 계좌 추가 복사로만 생긴다 — 맞춘 적 없다).
   */
  modeOf(broker: DmaBroker, accountNo: string): AdminBudgetSyncMode | "unknown" {
    const key = budgetSyncKey(broker, accountNo);
    if (this.#autoStopped.has(key)) return "stopped";
    if (this.#deps.store.ready) return this.#deps.store.get(broker, accountNo)?.mode ?? "off";
    for (const s of this.#deps.registry.all()) {
      if (!s.enabled || s.broker !== broker) continue;
      const acct = this.#live(s.key)?.accounts.get(key);
      if (acct !== undefined && acct.positions.size > 0) return "unknown";
    }
    return "off";
  }

  /** 그 계좌의 마지막 체결(또는 relay 부팅)부터 흐른 ms — 게이트 「방금 체결」 · 기준점 판정(45-16). */
  msSinceLastFill(broker: DmaBroker, accountNo: string): number {
    const at = this.#lastFillAtMs.get(budgetSyncKey(broker, accountNo)) ?? this.#bootAtMs;
    return this.#now() - at;
  }

  /** 그 서버 · 계좌의 86 예수금 기억 — 45-05 가 채우기 전에는 undefined. */
  lastBudget(serverKey: string, accountNo: string): { krw: number; atMs: number } | undefined {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined) return undefined;
    return this.#lastBudget.get(serverKey)?.get(budgetSyncKey(broker, accountNo));
  }

  /**
   * 계좌 키(`budgetSyncKey`)마다 동기화 상태 — 저장소 미적재면 null(「확인 전」). 대상 = 상태 표 행 ∪ 덮개 ∪ 붙은 켜진 서버 87 계좌.
   * `caughtUp` 은 모드 on 일 때만 `#caughtUp`(모르면 false · 쌍 0개면 true).
   */
  states(): Record<string, AdminBudgetSyncAccount> | null {
    if (!this.#deps.store.ready) return null;
    const keys = new Map<string, { broker: DmaBroker; accountNo: string }>();
    for (const row of this.#deps.store.all()) keys.set(budgetSyncKey(row.broker, row.accountNo), row);
    for (const [key, row] of this.#autoStopped) keys.set(key, row);
    for (const s of this.#deps.registry.all()) {
      if (!s.enabled) continue;
      const t = this.#live(s.key);
      if (t === undefined) continue;
      for (const [key, acct] of t.accounts) if (!keys.has(key)) keys.set(key, { broker: s.broker, accountNo: acct.accountNo });
    }
    const out: Record<string, AdminBudgetSyncAccount> = {};
    for (const [key, { broker, accountNo }] of keys) {
      const row = this.#effectiveRow(broker, accountNo);
      const mode: AdminBudgetSyncMode = this.#autoStopped.has(key) ? "stopped" : (row?.mode ?? "off");
      out[key] = {
        mode,
        pausedAt: row?.pausedAt ?? null,
        stopReasons: (row?.stopReasons ?? []).map((r) => ({ kind: r.kind, servers: [...r.servers] })),
        caughtUp: mode === "on" && row !== undefined && this.#caughtUp(key, row),
      };
    }
    return out;
  }

  /**
   * 그 계좌를 저절로 멈춤으로 기록한다(구 서버 규칙 ② (가) · (다)의 기록 자리 — 45-16 이 부른다 · 행이 없으면 `members: []` 새 행).
   * 쓰기 실패해도 reject 하지 않는다 — 덮개로 멈춘 채 두고 error 로그(계좌 마스킹).
   */
  stopAccount(broker: DmaBroker, accountNo: string, reason: AdminBudgetSyncStopReason): Promise<void> {
    return this.#stop(broker, accountNo, this.#effectiveRow(broker, accountNo) ?? null, reason);
  }

  /** 진단 계수(45-16 `health()` 가 쓴다). */
  counters(): BudgetSyncCounters {
    return { inFlight: 0, lastSentAtMs: null, codeCounts: {}, seqRegressionSources: 0 };
  }

  close(): void {
    this.#closed = true;
    this.#targets.clear();
    this.#sources.clear();
  }

  // ----------------------------------------------------------
  // 45-04 상태부 — 판정
  // ----------------------------------------------------------

  /**
   * 대상 서버 T 의 87 이 들어온 직후 — 켜진 계좌(행 on · 덮개 아님 · T 와 같은 증권사)마다 구 서버 규칙 ② (나) · 같은 epoch 를 본다.
   * 켜지지 않은 계좌는 보지 않는다(구 서버 규칙 ④). 그 뒤 `#afterSnapshot`(45-05).
   */
  #checkTargets(serverKey: string): void {
    const t = this.#targets.get(serverKey);
    if (t === undefined) return;
    this.#checkStops(serverKey, t);
    this.#afterSnapshot(serverKey);
  }

  /**
   * 저장소 첫 적재가 87 보다 늦으면(부팅 · 백오프 재적재) 그 사이 87 에는 켜진 계좌를 몰라 멈춤 판정을 못 했다 — 적재 직후 붙어 있는
   * 서버마다 한 번 다시 본다(그 서버 다음 87 을 기다리면 참여 밖 구 서버는 끝내 잡히지 않는다). 작업 훅(`#afterSnapshot`)은 다시 부르지 않는다.
   */
  #recheckAfterStoreReady(): void {
    if (this.#closed) return;
    try {
      for (const serverKey of [...this.#targets.keys()]) {
        const t = this.#live(serverKey);
        if (t !== undefined) this.#checkStops(serverKey, t);
      }
    } catch (err) {
      logger.error({ err: String(err) }, "[budget-sync] 상태 표 적재 뒤 재판정 예외 — 무시하고 계속");
    }
  }

  /** 켜진 계좌마다 구 서버 규칙 ② (나) · 같은 epoch 판정(저장소 미적재면 아무것도 하지 않는다 — 켜진 계좌를 모른다). */
  #checkStops(serverKey: string, t: TargetState): void {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined || !this.#deps.store.ready) return;
    for (const row of this.#deps.store.all()) {
      if (row.mode !== "on" || row.broker !== broker) continue;
      const key = budgetSyncKey(row.broker, row.accountNo);
      if (this.#autoStopped.has(key)) continue;
      const isMember = row.members.includes(serverKey);
      // ② (나) — 그 계좌를 가진 서버(87 에 있거나 members · 참여 밖 포함)가 구 서버로 붙었다.
      if ((t.accounts.has(key) || isMember) && t.journalEpoch === null) {
        void this.#stop(row.broker, row.accountNo, row, { kind: "legacy_server", servers: [serverKey] });
        continue;
      }
      if (!isMember) continue;
      const twin = this.#sameEpochMember(serverKey, t.journalEpoch, row.members);
      if (twin !== null) {
        const servers = this.#registryOrder([serverKey, twin]);
        logger.warn(
          { servers, epoch: t.journalEpoch, account: maskAccountNo(row.accountNo) },
          "[budget-sync] 참여 서버 둘이 같은 저널 epoch — 레지스트리 오설정 의심 · 그 계좌 동기화 멈춤",
        );
        void this.#stop(row.broker, row.accountNo, row, { kind: "same_epoch", servers });
      }
    }
  }

  /**
   * T 의 87 epoch 와 같은 epoch 를 가진 다른 참여 서버 — 그 서버 87(붙어 있으면) 또는 그 서버 기록기 확정 위치 쌍의 epoch.
   * **두 값이 모두 비어 있지 않은 문자열일 때만** 견준다("" · null = 아직 모름 · 검토 Blocker 1). T 자기 기록기와는 견주지 않는다.
   */
  #sameEpochMember(serverKey: string, epoch: string | null, members: readonly string[]): string | null {
    if (epoch === null || epoch === "") return null;
    for (const m of members) {
      if (m === serverKey) continue;
      const other = this.#live(m)?.journalEpoch ?? null;
      if (other !== null && other !== "" && other === epoch) return m;
      const pos = this.#deps.pipelines.get(m)?.writer.committedPosition() ?? null;
      if (pos !== null && pos.epoch !== "" && pos.epoch === epoch) return m;
    }
    return null;
  }

  /**
   * 따라잡음(UI-SPEC · D-15 · 검토 Warning 4) — 붙은 참여 대상(그 계좌가 87 에 있고 예수금 > 0) × 다른 붙은 참여 출처 모든 쌍에서
   * 아는 위치 ≥ 아는 그 출처의 그 계좌 마지막 체결(같은 epoch 의 seq — 다른 epoch 위치와 견주지 않는다). 모르면 false · 쌍 0개면 true.
   */
  #caughtUp(key: string, row: BudgetSyncRow): boolean {
    const live = row.members.filter((m) => this.#live(m) !== undefined);
    for (const tKey of live) {
      const acct = this.#live(tKey)?.accounts.get(key);
      if (acct === undefined || acct.budgetKrw <= 0) continue;
      for (const sKey of live) {
        if (sKey === tKey) continue;
        const fill = this.#sources.get(sKey)?.lastFill.get(key);
        if (fill === undefined) return false;
        const pos = acct.positions.get(fill.epoch);
        if (pos === undefined || pos < fill.seq) return false;
      }
    }
    return true;
  }

  /**
   * 멈춤 기록 — 이유를 (kind, servers) 로 겹치지 않게 더하고 `mode: "stopped"` 로 표에 쓴다(행이 없으면 `members: []` 새 행).
   * 쓰기 전에 덮개를 동기로 세우고, 성공하면 걷고, 실패하면 남긴 채 error 로그(계좌 마스킹). reject 하지 않는다.
   */
  #stop(broker: DmaBroker, accountNo: string, row: BudgetSyncRow | null, reason: AdminBudgetSyncStopReason): Promise<void> {
    const key = budgetSyncKey(broker, accountNo);
    const base = this.#autoStopped.get(key) ?? row;
    const reasons = (base?.mode === "stopped" ? base.stopReasons : []).map((r) => ({ kind: r.kind, servers: [...r.servers] }));
    const dup = reasons.some((r) => r.kind === reason.kind && sameServers(r.servers, reason.servers));
    if (base?.mode === "stopped" && dup) return Promise.resolve();
    reasons.push({ kind: reason.kind, servers: [...reason.servers] });
    const next: BudgetSyncRow = {
      broker,
      accountNo: base?.accountNo ?? accountNo,
      mode: "stopped",
      members: [...(base?.members ?? [])],
      stopReasons: reasons,
      enabledAt: base?.enabledAt ?? null,
      pausedAt: base?.pausedAt ?? null,
      stoppedAt: base?.mode === "stopped" && base.stoppedAt !== null ? base.stoppedAt : new Date(this.#now()).toISOString(),
      updatedBy: "relay",
    };
    this.#autoStopped.set(key, next);
    logger.warn(
      { broker, account: maskAccountNo(next.accountNo), kind: reason.kind, servers: reason.servers },
      "[budget-sync] 계좌 동기화 저절로 멈춤",
    );
    return this.#deps.store.upsert(next).then(
      () => {
        if (this.#autoStopped.get(key) === next) this.#autoStopped.delete(key);
      },
      (err: unknown) => {
        logger.error(
          { broker, account: maskAccountNo(next.accountNo), kind: reason.kind, err: String(err) },
          "[budget-sync] 멈춤 기록 실패 — 메모리 덮개로 멈춘 채 둔다",
        );
      },
    );
  }

  // ----------------------------------------------------------
  // 도움
  // ----------------------------------------------------------

  /** 덮개 → 저장소 행 순. */
  #effectiveRow(broker: DmaBroker, accountNo: string): BudgetSyncRow | undefined {
    return this.#autoStopped.get(budgetSyncKey(broker, accountNo)) ?? this.#deps.store.get(broker, accountNo);
  }

  /**
   * 붙어 있는 서버의 대상 상태 — admin 연결이 87 을 갖고(`currentSnapshot() !== null`) 기억한 세대가 지금 연결 세대와 **같을** 때만
   * (세대는 재접속당 2 오를 수 있다 — 같음만 본다). 아니면 undefined(그 서버 위치를 모른다).
   */
  #live(serverKey: string): TargetState | undefined {
    const t = this.#targets.get(serverKey);
    if (t === undefined) return undefined;
    const admin = this.#deps.pipelines.get(serverKey)?.admin;
    if (admin === undefined || admin.currentSnapshot() === null || admin.generation !== t.generation) return undefined;
    return t;
  }

  #brokerOf(serverKey: string): DmaBroker | undefined {
    return this.#deps.registry.all().find((s) => s.key === serverKey)?.broker;
  }

  #registryOrder(keys: string[]): string[] {
    const order = this.#deps.registry.all().map((s) => s.key);
    const rank = (k: string): number => {
      const i = order.indexOf(k);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...keys].sort((a, b) => rank(a) - rank(b));
  }

  #sourceOf(serverKey: string): SourceState {
    let s = this.#sources.get(serverKey);
    if (s === undefined) {
      s = { lastFill: new Map(), journalAccountNo: new Map() };
      this.#sources.set(serverKey, s);
    }
    return s;
  }

  // ----------------------------------------------------------
  // 45-05 전달 · 45-06 경계 · 45-16 절차 — 훅(뒤 플랜이 채운다)
  // ----------------------------------------------------------

  /** 기록기 `committed` 뒤(45-05 — 체결 계좌의 대상마다 작업). */
  #afterCommitted(serverKey: string, e: JournalCommitted): void {
    void serverKey;
    void e;
  }

  /** 출처 쌍이 생긴 뒤(45-05 — 「아직 모름」 으로 쉬던 작업 깨움). */
  #afterSourcePosition(serverKey: string): void {
    void serverKey;
  }

  /** 대상 87 판정 뒤(45-05 — 새 세대의 첫 87 일 때만 작업). */
  #afterSnapshot(serverKey: string): void {
    void serverKey;
  }
}

function sameServers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}
