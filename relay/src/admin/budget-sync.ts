/**
 * Phase 45 — 서버 간 예수금 동기화 (`BudgetSync`). 같은 계좌를 가진 서버끼리, 한 서버(출처)의 체결로 바뀐 예수금 증감을 다른
 * 서버(대상)에 전한다. 이 파일은 구획별로 플랜이 나눠 채운다 — **45-04 상태부(이 구획)** · 45-05 전달 · 45-06 경계 · 45-16 절차.
 *
 * 핵심(RESEARCH Key insight): 「위치의 정본은 서버(87 · 86) · 증감의 정본은 DB(저널 E 행 합산) · relay 기억은 언제든 버릴 수 있다」.
 *
 * 결정 근거:
 *   D-02 ①      깨움은 기록기 `committed`(적재 배치마다) · 기록기 `position`(출처 쌍이 생김) · 접속 직후 87 뿐 — 주기 타이머로 DB 를
 *               다시 읽지 않는다. 예외: 일시 실패로 끝난 작업만 작업 키당 늦은 다시 깨움 1개(횟수 상한 · 리뷰 WR-01 —
 *               `BUDGET_SYNC_RETRY_*`) · 게이트가 뒤처짐을 보면 그 쌍을 깨움 · 같은 세대 87 에서 대상 저널이 열리면 깨움.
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
import { ADMIN_BUDGET_SYNC_BUSY, ADMIN_BUDGET_SYNC_NOT_READY, budgetSyncKey, interpretAdminResult } from "@gh-radar/shared";
import type { AdminBudgetSyncAccount, AdminBudgetSyncMode, AdminBudgetSyncStopReason, AdminServerResult } from "@gh-radar/shared";

import { maskAccountNo } from "../dma/envelope.js";
import type { JournalCommitted, JournalCommittedPosition } from "../journal/writer.js";
import { logger } from "../logger.js";
import type { DmaBroker } from "../registry/registry.js";
import type { BudgetSyncRow, BudgetSyncStore } from "./budget-sync-store.js";
import type { AdminCommandOutcome } from "./admin-conn.js";
import type { AdminConnLike } from "./dispatcher.js";
import { ADMIN_CODE, ADMIN_CODE_NAME, ADMIN_OP, BUDGET_SYNC_EPOCH_RE, type AdminCommandInput, type AdminUsersSnapshot } from "./types.js";

// ============================================================
// 상수 정본 (45-01 실행 환경 메모 15 — 바꾸면 그 표 · 45-VALIDATION · gh-trade 알림을 함께 고친다)
// ============================================================

/** 조용함 — 마지막 체결 뒤 이 시간 동안은 「방금 체결」(relay 재시작 뒤에도 같은 시간 동안 같게 본다). */
export const BUDGET_SYNC_QUIET_MS = 10_000;
/** 위치 뒤처짐 — 체결 없이 위치가 이만큼 넘게 뒤처지면 「증감 0 + 전진」(45-06). */
export const BUDGET_SYNC_LAG_SEQ = 2_000;
/** 「증감 0 + 전진」 최소 간격((계좌, 출처)당). */
export const BUDGET_SYNC_ADVANCE_MIN_MS = 60_000;
/**
 * 일시 실패 뒤 다시 깨움(리뷰 WR-01) — 합산 RPC 실패 · 86 결과 없음(timeout · offline) · code 16 · 대상 저널 안 열림 · 작업 예외로 끝난
 * (대상, 계좌, 출처) 작업만 작업 키당 타이머 1개로 늦게 한 번 다시 돈다. 지연은 30초에서 두 배씩 5분까지 · 연속 5번이면 그만(경고
 * 1줄 · 성공하면 다시 무장). 깨울 일이 없으면 타이머도 없다 — 주기 타이머가 아니다(D-02 ①). op 11 이 늘어나는 양은 실패 1건당 많아야
 * 5회(한 번에 1건)다.
 */
export const BUDGET_SYNC_RETRY_BASE_MS = 30_000;
export const BUDGET_SYNC_RETRY_MAX_MS = 300_000;
export const BUDGET_SYNC_RETRY_MAX_ATTEMPTS = 5;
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
  store: Pick<BudgetSyncStore, "ready" | "whenReady" | "all" | "get" | "upsert" | "notReadyForMs" | "masterAccountNo">;
  sum: BudgetSyncSum;
  now?: () => number;
};

/** 전달 작업 하나 — (대상, 계좌, 출처). `accountNo` 는 상태 표 행 원문 · `key` 는 `budgetSyncKey`. */
type JobCtx = { target: string; source: string; broker: DmaBroker; accountNo: string; key: string };

/** 작업 키 하나의 비행 표시. */
type Job = { dirty: boolean; advance: boolean; waiters: Array<() => void> };

/** 실행 1회의 메모 — `retry` = 일시 실패로 끝났다(늦은 다시 깨움 대상 · 리뷰 WR-01). */
type RunNote = { retry: boolean };

/** op 11 칸(44 조립은 `#sendAdjust` 한 자리). */
type AdjustFields = Required<
  Pick<AdminCommandInput, "budgetDeltaKrw" | "budgetSyncEpoch" | "budgetSyncSeq" | "budgetSyncPrevSeq" | "budgetSyncSet">
>;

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

// ============================================================
// 45-16 절차 — 오류 · 결과 형
// ============================================================

/**
 * 게이트 거절 사유(D-05 · D-12 · 검토 Warning 3) — 두 무리로 갈린다. 체결 · 전달 중(`recent_fill` · `lagging` · `basis_changed`)은
 * 「방금 체결이 있어 …」 문구가 참인 경우, 체결 기록을 아직 확인 못 함(`booting` · `journal`)은 「확인 전」. 기계 code 는
 * `budgetSyncGateCodeOf` 한 함수가 정한다(화면은 code 로만 가른다 — 메시지 문장 대조 금지).
 */
export type BudgetSyncBusyReason = "booting" | "recent_fill" | "journal" | "lagging" | "basis_changed";

const BUSY_REASON_TEXT: Record<BudgetSyncBusyReason, string> = {
  booting: "relay 시작 직후 또는 상태 표 확인 전",
  recent_fill: "방금 체결",
  journal: "체결 기록 확인 전",
  lagging: "체결 증감 전달 중",
  basis_changed: "기준값이 바뀜",
};

/** 게이트 거절 — 아무 서버에도 보내지 않았다. 메시지는 로그용(화면에 쓰지 않는다 · 경로는 `reason` 으로 code 를 정한다). */
export class BudgetSyncBusyError extends Error {
  readonly reason: BudgetSyncBusyReason;
  constructor(reason: BudgetSyncBusyReason) {
    super(`[budget-sync] 예수금 쓰기 게이트 거절 — ${BUSY_REASON_TEXT[reason]}(${reason})`);
    this.name = "BudgetSyncBusyError";
    this.reason = reason;
  }
}

/** 멈출 동기화 행이 없다(시작 전 계좌) — 경로 409 `BUDGET_SYNC_NOT_ON`(45-17). */
export class BudgetSyncNotOnError extends Error {
  constructor() {
    super("[budget-sync] 멈출 동기화 행이 없다 — 시작 전 계좌");
    this.name = "BudgetSyncNotOnError";
  }
}

/** 켬 · 사람 멈춤의 상태 표 쓰기 실패(원인은 `cause`) — 메모리는 바꾸지 않았다. 경로 503 `BUDGET_SYNC_STORE_FAILED`(45-17). */
export class BudgetSyncStoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BudgetSyncStoreError";
  }
}

/**
 * 기준점 맞추기가 서버 예수금을 바꾼(op 6 이 나간) **뒤** 켬 표 쓰기에 실패했다(리뷰 WR-04) — 「바뀐 것 없음」 이 아니다. `results` 는 그때
 * 서버마다 결과 칩. 경로 503 `BUDGET_SYNC_BASELINE_STORE_FAILED`(「서버 예수금은 바뀌었고 동기화는 켜지지 않았다」 · 45-17).
 * `BudgetSyncStoreError` 의 하위 형이라 그 형으로 가르는 기존 자리도 503 으로 남는다 — 경로는 이 형을 먼저 본다.
 */
export class BudgetSyncBaselineStoreError extends BudgetSyncStoreError {
  readonly results: AdminServerResult[];
  constructor(message: string, results: AdminServerResult[], options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BudgetSyncBaselineStoreError";
    this.results = results;
  }
}

/** 기준점 맞추기 대상 계좌가 계좌 마스터(`dma_accounts`)에 없다 — 아무 서버에도 보내지 않았다. 경로 409 `BUDGET_SYNC_NO_MASTER`(리뷰 WR-04). */
export class BudgetSyncNoMasterError extends Error {
  constructor() {
    super("[budget-sync] 계좌 마스터에 없는 계좌 — 기준점 맞추기 거절");
    this.name = "BudgetSyncNoMasterError";
  }
}

/** 거절 사유 → 기계 code(shared 상수 값). 경로(45-17) · 시험이 같은 함수를 쓴다. */
export function budgetSyncGateCodeOf(
  reason: BudgetSyncBusyReason,
): typeof ADMIN_BUDGET_SYNC_BUSY | typeof ADMIN_BUDGET_SYNC_NOT_READY {
  return reason === "booting" || reason === "journal" ? ADMIN_BUDGET_SYNC_NOT_READY : ADMIN_BUDGET_SYNC_BUSY;
}

/** 게이트 결과 — 게이트 없음(켜지지 않은 계좌 · 방금 멈춘 계좌) 또는 허락(붙은 쓰기 대상 · 끊긴 서버 — D-09). */
export type BudgetSyncGateResult = { gated: false } | { gated: true; targets: string[]; offline: string[] };

/** 기준값 대조(재량 A-3 (가)) — 그 서버의 지금 87 예수금이 이 값과 같아야 한다. */
export type BudgetSyncBasis = { serverKey: string; budgetKrw: number };

/**
 * `/healthz` 용 진단 계수(D-16 · 사실 13) — 계좌 · 사용자 식별자 없이 계수와 서버 키 목록 하나만(서버 키는 `/healthz` 가 이미
 * `adminConns.<서버 키>` 로 싣는 운영 이름).
 */
export type BudgetSyncHealth = {
  accountsOn: number;
  accountsPaused: number;
  /** 덮개 멈춤 포함. */
  accountsStopped: number;
  inFlight: number;
  /** 마지막 op 11 송신 뒤 흐른 초(보낸 적 없으면 null). */
  lastSentAgeSec: number | null;
  codeCounts: Record<string, number>;
  /** 켜진 계좌의 참여 쌍 중 알려진 마지막 체결(같은 epoch) > 아는 대상 위치인 쌍 수(마지막 체결을 모르면 세지 않는다). */
  laggingPairs: number;
  seqRegressionSources: number;
  /** 켜진 서버 중 기록기 확정 위치 epoch 가 `BUDGET_SYNC_EPOCH_RE` 밖인 서버 수(부를 때 잰다). */
  epochInvalidSources: number;
  /** 켜져 붙어 지금 세대 87 을 받은 서버 중 87 에 `journal_epoch` 칸이 없는(옛 빌드) 서버 수 · 키(레지스트리 순). */
  legacyServers: number;
  legacyServerKeys: string[];
  /** 상태 표를 읽었는가. */
  storeReady: boolean;
};

/** 상태 표를 이만큼 넘게 못 읽으면 `health()` 가 error 로그 1줄(한 번만 · 적재되면 다시 무장). */
export const BUDGET_SYNC_STORE_ALARM_MS = 60_000;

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
  /** 받은 차례(단조 증가) — 86 예수금 기억과 「더 최근」 을 가른다(시계 ms 는 같을 수 있다). */
  order: number;
  /** code 8(그 서버에 없는 계좌)을 받은 계좌 키 — 다음 87(새 상태 객체)까지 대상에서 뺀다. */
  dropped: Set<string>;
};

/** 출처 서버 상태 — 이전 epoch 는 두지 않는다(기록기 `previousEpoch()` 가 정본 · 검토 pass-2 Warning 1). */
type SourceState = {
  /**
   * budgetSyncKey → 그 계좌 마지막 체결 (epoch, seq) — 이벤트 자신의 쌍(정확). `inferred` 는 합산이 알려 준 상한(「그 epoch 의 마지막
   * 체결은 이 seq 이하」 · 45-05 — 체결을 본 적 없을 때만 채우고 더 낮은 추정으로만 내린다).
   */
  lastFill: Map<string, { epoch: string; seq: bigint; inferred?: boolean }>;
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
  /** 서버 키 → (budgetSyncKey → 86 예수금 기억 · 받은 세대 · 받은 차례). 45-05 가 86 으로 채운다 — 같은 세대일 때만 쓴다. */
  readonly #lastBudget = new Map<string, Map<string, { krw: number; atMs: number; generation: number; order: number }>>();
  /** 87 · 86 받은 차례(단조 증가). */
  #order = 0;
  /**
   * 전달 작업 — `대상|계좌 키|출처` → 비행 중 표시(1건 비행 · 다시 표시 하나로 접는다). `advance` = 다음 실행은 「증감 0 + 전진」 표시
   * (45-06) · `waiters` = 다음 실행이 끝나면 풀 기다림(`prepareWrite`).
   */
  readonly #jobs = new Map<string, Job>();
  /** `대상|계좌 키|출처` → 마지막 뒤처짐 전진 예약 시각(ms · `BUDGET_SYNC_ADVANCE_MIN_MS` 간격). */
  readonly #lastAdvanceAt = new Map<string, number>();
  #sendsInFlight = 0;
  #lastSentAtMs: number | null = null;
  readonly #codeCounts: Record<string, number> = {};
  /**
   * 멈춤 덮개 — budgetSyncKey → 멈춘 행. 표 쓰기 전에 동기로 세워(같은 87 이 쓰기 중에 또 와도 한 번만 쓰게) 쓰기가 성공하면 걷고,
   * 실패하면 남겨 멈춘 채 둔다(멈춤은 더 안전한 쪽).
   */
  readonly #autoStopped = new Map<string, BudgetSyncRow>();
  /**
   * `대상|budgetSyncKey` → 그 대상이 그 계좌에 가진 적 있는 출처 epoch(45-06). 87 에서 위치를 볼 때 · 86 이 위치 칸을 줄 때 더하고
   * 세대가 바뀌어도 지우지 않는다(위치 **값**이 아니라 「가진 적 있음」 사실 — 값은 여전히 새 87 에서만 읽는다).
   */
  readonly #heldEpochs = new Map<string, Set<string>>();
  /**
   * 기준점 맞추기 중인 계좌 키(리뷰 WR-03 (가)) — 이 동안 `#jobRow` 가 null 이라 그 계좌 전달 작업은 보내지 않는다(이미 켜진 계좌의 op 11
   * 이 기준점 op 6 과 위치 설정 사이에 끼면 고른 값 위에 증감이 더해진다).
   */
  readonly #baselining = new Set<string>();
  /** 작업 키 → 일시 실패 뒤 다시 깨움(시도 횟수 · 걸린 타이머 — 리뷰 WR-01). 성공하면 지운다. */
  readonly #retries = new Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> | null }>();
  /** 상태 표 60초 미적재 error 로그를 이미 냈는가(적재되면 다시 무장 · 45-16 `health()`). */
  #storeAlarmed = false;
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
          const held = this.#heldOf(serverKey, key);
          for (const epoch of positions.keys()) held.add(epoch);
          accounts.set(key, { accountNo: a.accountNo, budgetKrw: a.budgetKrw ?? 0, positions });
        }
      }
      const firstInGeneration = prev === undefined || prev.generation !== generation;
      // 같은 세대에서 대상 저널이 열림("" → 값) — 「저널 안 열림」 으로 쉬던 작업을 깨운다(리뷰 WR-01 · 첫 87 이 아니어도).
      const journalOpened = !firstInGeneration && prev?.journalEpoch === "" && journalEpoch !== null && journalEpoch !== "";
      // 세대가 바뀌면 앞 세대 86 예수금 기억을 버린다(노트 relay 규칙 1).
      if (firstInGeneration) this.#lastBudget.delete(serverKey);
      this.#targets.set(serverKey, {
        generation,
        journalEpoch,
        accounts,
        firstInGeneration,
        order: ++this.#order,
        dropped: new Set(),
      });
      this.#checkTargets(serverKey);
      if (journalOpened) this.#wakeTarget(serverKey);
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

  /** 그 서버 · 계좌의 86 예수금 기억 — 지금 붙은 세대에서 받은 것만(아니면 undefined). */
  lastBudget(serverKey: string, accountNo: string): { krw: number; atMs: number } | undefined {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined) return undefined;
    const m = this.#lastBudget.get(serverKey)?.get(budgetSyncKey(broker, accountNo));
    if (m === undefined || m.generation !== this.#live(serverKey)?.generation) return undefined;
    return { krw: m.krw, atMs: m.atMs };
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
    return this.#stop(broker, accountNo, this.#effectiveRow(broker, accountNo) ?? null, reason, { allowPaused: true });
  }

  /**
   * 진단 계수(45-16 `health()` 가 쓴다). `seqRegressionSources` 는 레지스트리의 켜진 서버 중 그 서버 기록기의 실제 역행 계수가 0 보다
   * 큰 수다(검토 Warning 7 — 다른 원천 · 대체값 없음).
   */
  counters(): BudgetSyncCounters {
    let seqRegressionSources = 0;
    for (const s of this.#deps.registry.all()) {
      if (!s.enabled) continue;
      const pipe = this.#deps.pipelines.get(s.key);
      if (pipe !== undefined && pipe.writer.health().seqRegressions > 0) seqRegressionSources += 1;
    }
    return {
      inFlight: this.#sendsInFlight,
      lastSentAtMs: this.#lastSentAtMs,
      codeCounts: { ...this.#codeCounts },
      seqRegressionSources,
    };
  }

  /**
   * 예수금 쓰기 직전 밀기(45-06 · 게이트를 통과한 쓰기 직전에 45-07 이 부른다). 붙은 참여 대상 중 87 에 그 계좌가 있고 예수금 0 인
   * 대상 × 다른 참여 출처마다 「전진」 표시 작업을 걸고 끝날 때까지 기다린다. 작업은 평소 `#runJob` 이라 ⑧ 이 (필요하면 epoch 변경
   * 위치 설정 seq 0 을 먼저 보내고) 위치 p 를 정하면 ⑨ 가 증감 0 전진(seq = 출처 지금 epoch 확정 위치)을 보낸다 — 나중에 그 서버에
   * 값을 넣어도 얼어 있던 구간이 그 값 위에 또 더해지지 않는다.
   *
   * 리뷰 WR-02 — 기다린 뒤 그 전진이 **닿았는지** 다시 본다(`#frozenLeft`). 걸기 전에 읽은 출처 확정 위치 쌍까지 대상 위치가 오지
   * 않았으면(대상 저널 안 열림 · 86 timeout · 출처 쌍 모름 · epoch 변경 대기 등) `BudgetSyncBusyError` 로 거절한다 — 호출자는 op 6 을
   * 보내지 않는다(아니면 얼어 있던 구간의 증감이 새 값 위에 더해진다). 두 위치가 다 없는 대상은 나중 전달이 「위치 없음」 멈춤이라
   * 더해질 것이 없어 거절하지 않는다.
   */
  async prepareWrite(broker: DmaBroker, accountNo: string): Promise<void> {
    if (this.#closed || !this.#deps.store.ready) return;
    const row = this.#deps.store.get(broker, accountNo);
    if (row === undefined || !this.#isOnRow(row)) return;
    const key = budgetSyncKey(row.broker, row.accountNo);
    const waits: Promise<void>[] = [];
    const pairs: Array<{ target: string; source: string; pos: { epoch: string; seq: number } | null; prev: string | null }> = [];
    for (const target of row.members) {
      const t = this.#live(target);
      const acct = t?.accounts.get(key);
      if (t === undefined || acct === undefined || t.dropped.has(key)) continue;
      if (this.#budgetOf(target, t, key, acct) !== 0) continue;
      for (const source of row.members) {
        if (source === target || !this.#isEnabled(source) || !this.#isEnabled(target)) continue;
        const writer = this.#deps.pipelines.get(source)?.writer;
        pairs.push({ target, source, pos: writer?.committedPosition() ?? null, prev: writer?.previousEpoch() ?? null });
        waits.push(this.#schedule(target, row, source, true));
      }
    }
    await Promise.all(waits);
    for (const p of pairs) {
      const reason = this.#frozenLeft(key, p);
      if (reason === null) continue;
      logger.warn(
        { target: p.target, source: p.source, account: maskAccountNo(row.accountNo), reason },
        "[budget-sync] 쓰기 직전 밀기가 대상에 닿지 않음 — 예수금 쓰기 거절",
      );
      throw new BudgetSyncBusyError(reason);
    }
  }

  /**
   * 예수금 0 대상 T 에 출처 S 의 얼어 있는 구간이 남았는가(리뷰 WR-02) — 남았으면 거절 사유, 아니면 null. `pos` · `prev` 는 전진을
   * 걸기 전에 읽은 S 확정 위치 쌍 · 이전 epoch 이름표. T 가 지금 끊겼거나 87 에 그 계좌가 없으면(op 6 이 닿지 않는다) · 그 사이
   * 예수금이 0 이 아니게 됐으면 null.
   */
  #frozenLeft(
    key: string,
    p: { target: string; pos: { epoch: string; seq: number } | null; prev: string | null },
  ): BudgetSyncBusyReason | null {
    const t = this.#live(p.target);
    const acct = t?.accounts.get(key);
    if (t === undefined || acct === undefined || t.dropped.has(key) || this.#budgetOf(p.target, t, key, acct) !== 0) return null;
    if (p.pos === null || p.pos.epoch === "") return acct.positions.size > 0 ? "journal" : null; // S 저널 위치를 모른다
    const at = acct.positions.get(p.pos.epoch);
    if (at === undefined) {
      // 쌍 epoch 위치가 없다 — epoch 변경 대기(이전 epoch 위치가 있음)면 아직 못 민 것, 아니면 나중 전달이 「위치 없음」 멈춤.
      return this.#epochSwitchOf(p.target, key, acct, p.pos, p.prev).kind === "switch" ? "lagging" : null;
    }
    if (at >= BigInt(p.pos.seq)) return null;
    return t.journalEpoch === "" ? "journal" : "lagging";
  }

  // ----------------------------------------------------------
  // 45-16 절차 — 게이트 · 기준점 맞추기 · 멈춤
  // ----------------------------------------------------------

  /**
   * 예수금 쓰기 게이트(D-04 · Pattern 4 · 검토 Warning 3) — 거절이면 아무 서버에도 보내지 않고 `BudgetSyncBusyError(reason)`.
   * 모드는 `modeOf` 한 함수로 본다: off · paused · stopped → 게이트 없음 · unknown(상태 표 미적재 · 위치 있음) → `booting`.
   * on 이면 ① 붙은 **참여** 서버의 저널(관찰자 live · 출처 확정 위치 쌍 · 기록기 큐) ② relay 시작 · 마지막 체결 뒤 조용함
   * ③ 붙은 참여 대상(예수금 > 0) × 다른 참여 출처 쌍의 합산 따라잡음 ④ `basis` 가 있으면 그 서버의 새 87 예수금 대조(켜진 계좌에만).
   * ③ 이 「위치 없음 · epoch 변경 대기도 아님」 을 만나면 45-05 와 같은 멈춤을 기록하고 `{ gated: false }` — 쓰기 없는 사전 확인에서도
   * 같다(위치가 없으면 전달이 이미 불가능해 멈춤이 맞는 상태다 · 의도).
   */
  async gate(
    broker: DmaBroker,
    accountNo: string,
    opts: { registered: readonly string[]; basis?: BudgetSyncBasis },
  ): Promise<BudgetSyncGateResult> {
    const mode = this.modeOf(broker, accountNo);
    if (mode === "unknown") throw new BudgetSyncBusyError("booting");
    if (mode !== "on") return { gated: false };
    const row = this.#deps.store.get(broker, accountNo);
    if (row === undefined) return { gated: false };
    const open = await this.#gateOn(row, opts.registered);
    if (open === null) return { gated: false };
    if (opts.basis !== undefined) await this.#checkBasis(broker, accountNo, opts.basis);
    return { gated: true, targets: open.attached, offline: open.offline };
  }

  /**
   * 기준점 맞추기(D-10 ~ D-13 · D-21 · A-8 · 검토 Blocker 2 · pass-2 Warning 2 · 3). 대상 = `registered` ∪ 그 계좌가 87 에 있는 켜진
   * 같은 증권사 서버. 순서: (1) 상태 표 미적재 → `booting`(켬을 표에 못 쓰면 끝나지 않는 절차) (2) 붙은 서버 중 구 서버가 있으면
   * op 0건 · 구 서버마다 `legacy_server` 멈춤 · `{ results: [] }`(45-04 구 서버 규칙 ② (가) · 끊긴 서버는 빌드를 모르니 ③)
   * (3) 붙은 서버 전부(새 참여 서버가 될 서버)의 게이트 ① ②(③ 따라잡음은 보지 않는다 — 위치 없는 시작 전 계좌도 켤 수 있어야
   * 한다 · 확정 위치 쌍 null 은 `journal` — 옛 epoch 의 seq 를 새 epoch 위치로 찍지 않는다) (4) 서버마다 op 6 → op 6 ok 서버끼리
   * 서로의 확정 위치 쌍(한 번 읽음)으로 위치 설정(`#sendAdjust` 로만 · 증감 0) (5) ok(op 6 · 받은 위치 설정 모두 ok) 서버 = members.
   *
   * op 6 전에 계좌 마스터 행을 본다 — 없으면 `BudgetSyncNoMasterError`(보낸 것 없음) · 조회 실패는 `BudgetSyncStoreError`(보낸 것 없음)
   * (리뷰 WR-04). 켬 표 쓰기에 실패하면 켜지지 않은 것이다(메모리 · 덮개 그대로 · `BudgetSyncBaselineStoreError` — 서버 예수금은 이미
   * 바뀌었다는 뜻 · 결과 칩을 싣는다). 이미 나간 op 6 · 위치 설정은 해가 없다 —
   * 시작 모드가 off · paused · stopped 면 값만 같아지고 위치만 찍힌 채 모드가 그대로라 전달 0 이고, 다시 누르면 위치를 덮어쓴다.
   * 단 이미 on 이던 계좌는 옛 members 로 전달을 이으면 이번에 op 6 이 실패한 옛 참여 서버에서 밀린 증감이 고른 값 위에 한 번 더
   * 들어갈 수 있어 `relay_error` 로 멈춘다(덮개 · 표에도 써 본다).
   */
  async baseline(
    broker: DmaBroker,
    accountNo: string,
    opts: { budgetKrw: number; registered: readonly string[]; by: string; basis?: BudgetSyncBasis },
  ): Promise<{ results: AdminServerResult[] }> {
    if (!Number.isSafeInteger(opts.budgetKrw) || opts.budgetKrw < 1) throw new RangeError("[budget-sync] 기준점 값은 1 이상 정수다");
    if (!this.#deps.store.ready) throw new BudgetSyncBusyError("booting");
    const key = budgetSyncKey(broker, accountNo);
    const account = maskAccountNo(accountNo);
    const startRow = this.#effectiveRow(broker, accountNo) ?? null;
    const wasOn = this.modeOf(broker, accountNo) === "on";
    const set = this.#writeSet(broker, key, opts.registered);

    // (2) 구 서버 규칙 ② (가) — 아무 데도 보내지 않고 구 서버마다 이유 하나(레지스트리 순)로 멈춤 기록
    const legacyServers = set.attached.filter((k) => this.#live(k)?.journalEpoch === null);
    if (legacyServers.length > 0) {
      for (const k of legacyServers) {
        await this.#stop(broker, accountNo, this.#effectiveRow(broker, accountNo) ?? null, { kind: "legacy_server", servers: [k] }, {
          allowPaused: true, // 사람이 누른 기준점 맞추기 — 멈춘 계좌라도 왜 켜지지 않았는지를 이유로 남긴다
        });
      }
      logger.warn({ broker, account, servers: legacyServers }, "[budget-sync] 기준점 맞추기 — 옛 빌드 서버가 그 계좌를 가져 켜지 않고 멈춤");
      return { results: [] };
    }

    // (3) 게이트 ① ② — 이번 대상의 붙은 서버 전부
    this.#checkJournals(set.attached);
    this.#checkQuiet(broker, accountNo);

    // 리뷰 WR-03 (가) — 그 계좌 전달 작업을 막고(`#jobRow` null) 이미 비행 중인 작업이 끝나기를 기다린 뒤에 op 6 을 보낸다. 같은 계좌의
    // 계좌 단위 쓰기 · 다른 기준점 맞추기와는 호출자(admin-api)가 dispatcher 계좌 줄(`withAccountLane`)로 줄 세운다((나)).
    this.#baselining.add(key);
    try {
      await this.#drainJobs(key);
      return await this.#baselineLocked(broker, accountNo, opts, { key, account, startRow, wasOn, set });
    } finally {
      this.#baselining.delete(key);
      // 켜졌으면(또는 켜진 채 남았으면) 막혀 있던 동안의 체결을 위해 참여 쌍마다 한 번 깨운다(리뷰 WR-03 — 새 멈춤 고리를 만들지 않게).
      const now = this.#deps.store.ready ? this.#deps.store.get(broker, accountNo) : undefined;
      if (now !== undefined && this.#isOnRow(now)) for (const m of now.members) this.#wakeAsSource(now, m);
    }
  }

  /** 기준점 맞추기 (4) ~ (5) — `#baselining` 안에서만 부른다(리뷰 WR-03). */
  async #baselineLocked(
    broker: DmaBroker,
    accountNo: string,
    opts: { budgetKrw: number; registered: readonly string[]; by: string; basis?: BudgetSyncBasis },
    c: {
      key: string;
      account: string;
      startRow: BudgetSyncRow | null;
      wasOn: boolean;
      set: { all: string[]; attached: string[]; offline: string[] };
    },
  ): Promise<{ results: AdminServerResult[] }> {
    const { key, account, startRow, wasOn, set } = c;
    // 리뷰 WR-04 — 켬은 표(`dma_accounts` FK)에 써야 끝나는 절차다. op 6 을 보내기 전에 마스터 행이 있는지 보고(서버에만 있는 계좌면
    // 아무것도 보내지 않고 409), 표에 쓸 계좌번호는 마스터 원문으로 정한다. 조회 실패도 보내기 전이라 「바뀐 것 없음」 503 이 참이다.
    let master: string | null;
    try {
      master = await this.#deps.store.masterAccountNo(broker, accountNo);
    } catch (err) {
      throw new BudgetSyncStoreError("[budget-sync] 기준점 맞추기 — 계좌 마스터 조회 실패(보낸 것 없음)", { cause: err });
    }
    if (master === null) {
      logger.warn({ broker, account }, "[budget-sync] 기준점 맞추기 — 계좌 마스터에 없는 계좌 · 보내지 않는다");
      throw new BudgetSyncNoMasterError();
    }
    // 리뷰 WR-53 — 화면이 「서버 값 고르기」 로 고른 값이면 `basis`(그 서버 · 그때 값)가 온다. 계좌 단위 쓰기 게이트 ④ 와 같은 대조로
    // 그 서버의 새 87 예수금이 그 값과 같아야 보낸다 — 시트를 연 뒤의 체결 손익을 옛 값으로 되감지 않게(다르면 `basis_changed` →
    // 409 BUDGET_SYNC_BUSY · op 6 0건). 모드와 상관없이 본다(게이트 ④ 는 켜진 계좌에만이지만 기준점은 시작 전 계좌도 덮는다).
    // 직접 입력(`basis` 없음)은 대조하지 않는다. 전달 작업을 막은 뒤(`#baselining`)라 대조와 op 6 사이에 op 11 이 끼지 않는다.
    if (opts.basis !== undefined) await this.#checkBasis(broker, accountNo, opts.basis);
    // (4) op 6 → 위치 설정. 대상 세대는 op 6 전에 잡는다(op 6 의 87 이 같은 세대 대상 상태를 바꿔도 세대는 같다).
    const generations = new Map<string, number>();
    for (const k of set.attached) generations.set(k, this.#live(k)?.generation ?? -1);
    const budgetKrw = BigInt(opts.budgetKrw);
    const op6 = new Map<string, AdminServerResult>();
    await Promise.all(
      set.attached.map(async (k) => {
        op6.set(k, await this.#sendBudget(k, broker, accountNo, budgetKrw));
      }),
    );
    const okOp6 = set.attached.filter((k) => op6.get(k)?.outcome === "ok");
    // 출처 확정 위치 쌍 — 서버마다 한 번만 읽는다(검토 Blocker 2 · 같은 쌍으로 모든 대상에 찍는다)
    const pairs = new Map<string, { epoch: string; seq: number } | null>();
    for (const k of okOp6) pairs.set(k, this.#deps.pipelines.get(k)?.writer.committedPosition() ?? null);
    const setFailed = new Map<string, AdminServerResult>();
    await Promise.all(
      okOp6.map(async (target) => {
        for (const source of okOp6) {
          if (source === target) continue;
          const failure = await this.#sendPositionSet(target, source, broker, accountNo, generations.get(target) ?? -1, pairs.get(source) ?? null);
          if (failure !== null) {
            setFailed.set(target, failure);
            return;
          }
        }
      }),
    );
    const results: AdminServerResult[] = set.all.map(
      (k) => setFailed.get(k) ?? op6.get(k) ?? { server: k, outcome: "offline" },
    );

    // (5) members = ok 서버. 0 이면 모드를 바꾸지 않는다.
    const members = okOp6.filter((k) => !setFailed.has(k));
    if (members.length === 0) {
      logger.warn({ broker, account }, "[budget-sync] 기준점 맞추기 — ok 서버 0 · 모드 그대로");
      return { results };
    }
    const next: BudgetSyncRow = {
      broker,
      accountNo: master,
      mode: "on",
      members,
      stopReasons: [],
      enabledAt: new Date(this.#now()).toISOString(),
      pausedAt: null,
      stoppedAt: null,
      updatedBy: opts.by,
    };
    try {
      await this.#deps.store.upsert(next);
    } catch (err) {
      if (wasOn && startRow !== null) {
        const servers = startRow.members.length > 0 ? this.#registryOrder(startRow.members) : members;
        await this.#stop(broker, accountNo, startRow, { kind: "relay_error", servers });
      }
      logger.error(
        { broker, account, wasOn, members, err: String(err) },
        "[budget-sync] 기준점 맞추기 — 서버 예수금은 바뀜 · 켬 표 쓰기 실패 · 켜지 않는다",
      );
      throw new BudgetSyncBaselineStoreError("[budget-sync] 기준점 맞추기 — 서버 예수금은 바뀌고 켬 표 쓰기 실패", results, { cause: err });
    }
    // 쓰기 성공 뒤에만 — 메모리(저장소 행)는 켜졌고, 그 계좌의 덮개 멈춤을 지운다(지우지 않으면 modeOf 가 stopped 로 남는다).
    this.#autoStopped.delete(key);
    logger.info({ broker, account, members }, "[budget-sync] 기준점 맞추기 — 켬");
    return { results };
  }

  /**
   * 사람 멈춤(D-21 · 검토 pass-2 참고 1) — 상태 표 미적재 `BudgetSyncBusyError(booting)` · 행 없음 `BudgetSyncNotOnError` · 표 쓰기
   * 실패 `BudgetSyncStoreError`(메모리 그대로). 쓰기가 성공한 뒤에만 메모리가 바뀐다(덮개 멈춤도 지운다). 멈춘 계좌는 op 11 0건 ·
   * 게이트 없음이고 relay 를 다시 띄워도 멈춘 채다 — 다시 켜는 길은 기준점 맞추기뿐이다.
   */
  async pause(broker: DmaBroker, accountNo: string, by: string): Promise<void> {
    if (!this.#deps.store.ready) throw new BudgetSyncBusyError("booting");
    const key = budgetSyncKey(broker, accountNo);
    const row = this.#effectiveRow(broker, accountNo);
    if (row === undefined) throw new BudgetSyncNotOnError();
    const next: BudgetSyncRow = {
      ...row,
      members: [...row.members],
      stopReasons: row.stopReasons.map((r) => ({ kind: r.kind, servers: [...r.servers] })),
      mode: "paused",
      pausedAt: new Date(this.#now()).toISOString(),
      updatedBy: by,
    };
    try {
      await this.#deps.store.upsert(next);
    } catch (err) {
      logger.error({ broker, account: maskAccountNo(row.accountNo), err: String(err) }, "[budget-sync] 멈춤 표 쓰기 실패 — 모드 그대로");
      throw new BudgetSyncStoreError("[budget-sync] 멈춤 표 쓰기 실패", { cause: err });
    }
    this.#autoStopped.delete(key);
    logger.info({ broker, account: maskAccountNo(row.accountNo) }, "[budget-sync] 사람 멈춤");
  }

  /**
   * 계좌 추가 뒤 복사(D-13 개정 · B-2 (가) · 검토 Warning 3) — 새 서버 `serverKey` 에 그 계좌가 처음 생겼을 때 dispatcher 되싣기가
   * op 6 보다 먼저 부른다(45-07). 결과: `not_on`(off · paused · stopped — 호출자가 지금처럼 op 6 · 새 서버가 구 서버라 그 자리에서
   * 멈춘 계좌 포함 — 45-04 구 서버 규칙 ② (다)) · `skipped`(unknown · 게이트 닫힘 · 새 서버 확정 위치 쌍 null — 아무것도 보내지
   * 않았다 · 새 서버 예수금은 0 으로 남고 members 밖이라 멈춤이 아니라 화면에 값 다름 · 자동 재시도 없음) · `copied`(쓰기 직전 밀기
   * → 새 서버 op 6(출처 값) → 새 서버 ← 다른 참여 출처마다 위치 설정 · 다른 참여 서버 ← 새 서버 출처 위치 설정 → members 에 더함)
   * · `failed`(하나라도 실패 — members 불변). op 7 은 다루지 않는다(호출자 몫).
   */
  async copyOnAdd(serverKey: string, accountNo: string, sourceBudgetKrw: number): Promise<"not_on" | "skipped" | "copied" | "failed"> {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined) return "not_on";
    const key = budgetSyncKey(broker, accountNo);
    const account = maskAccountNo(accountNo);
    const mode = this.modeOf(broker, accountNo);
    if (mode === "unknown") {
      logger.warn({ server: serverKey, account }, "[budget-sync] 계좌 추가 복사 건너뜀 — 상태 표 확인 전 · 위치 있는 계좌");
      return "skipped";
    }
    if (mode !== "on") return "not_on";
    const row = this.#deps.store.get(broker, accountNo);
    if (row === undefined) return "not_on";
    const tN = this.#live(serverKey);
    if (tN === undefined) {
      logger.warn({ server: serverKey, account }, "[budget-sync] 계좌 추가 복사 건너뜀 — 새 서버 87 모름");
      return "skipped";
    }
    // 구 서버 규칙 ② (다) — 새 서버가 옛 빌드면 그 계좌를 멈춘다(멈춘 계좌라 호출자가 지금처럼 op 6 값 복사 · op 11 0건)
    if (tN.journalEpoch === null) {
      await this.#stop(broker, accountNo, row, { kind: "legacy_server", servers: [serverKey] });
      return "not_on";
    }
    const generation = tN.generation;
    try {
      if ((await this.#gateOn(row, [serverKey])) === null) return "not_on"; // ③ 이 멈춤을 기록했다
    } catch (err) {
      if (!(err instanceof BudgetSyncBusyError)) throw err;
      logger.warn({ server: serverKey, account, reason: err.reason }, "[budget-sync] 계좌 추가 복사 건너뜀 — 게이트 닫힘");
      return "skipped";
    }
    const writerN = this.#deps.pipelines.get(serverKey)?.writer;
    const pairN0 = writerN?.committedPosition() ?? null;
    if (pairN0 === null || pairN0.epoch === "") {
      logger.warn({ server: serverKey, account }, "[budget-sync] 계좌 추가 복사 건너뜀 — 새 서버 확정 위치 쌍 모름");
      return "skipped";
    }
    try {
      await this.prepareWrite(broker, accountNo);
    } catch (err) {
      if (!(err instanceof BudgetSyncBusyError)) throw err;
      logger.warn({ server: serverKey, account, reason: err.reason }, "[budget-sync] 계좌 추가 복사 건너뜀 — 쓰기 직전 밀기가 닿지 않음");
      return "skipped";
    }
    const r6 = await this.#sendBudget(serverKey, broker, accountNo, BigInt(sourceBudgetKrw));
    if (r6.outcome !== "ok") {
      logger.warn({ server: serverKey, account, outcome: r6.outcome, code: r6.code }, "[budget-sync] 계좌 추가 복사 실패 — op 6");
      return "failed";
    }
    // 새 서버 출처 쌍은 한 번만 읽어 모든 참여 서버에 같은 값으로 찍는다(검토 Blocker 2)
    const pairN = writerN?.committedPosition() ?? null;
    const others = this.#registryOrder(row.members.filter((m) => m !== serverKey && this.#isEnabled(m)));
    for (const source of others) {
      const pairS = this.#deps.pipelines.get(source)?.writer.committedPosition() ?? null;
      const toNew = await this.#sendPositionSet(serverKey, source, broker, accountNo, generation, pairS);
      const genS = this.#live(source)?.generation;
      const toOld =
        toNew !== null
          ? toNew
          : genS === undefined
            ? { server: source, outcome: "offline" as const }
            : await this.#sendPositionSet(source, serverKey, broker, accountNo, genS, pairN);
      if (toOld !== null) {
        logger.warn({ server: serverKey, other: source, account, outcome: toOld.outcome, code: toOld.code }, "[budget-sync] 계좌 추가 복사 실패 — 위치 설정");
        return "failed";
      }
    }
    const latest = this.#deps.store.get(broker, accountNo);
    if (latest === undefined || !this.#isOnRow(latest)) {
      logger.warn({ server: serverKey, account }, "[budget-sync] 계좌 추가 복사 — 그 사이 계좌가 켜짐이 아니게 됨 · members 불변");
      return "failed";
    }
    const members = this.#registryOrder([...new Set([...latest.members, serverKey])]);
    try {
      await this.#deps.store.upsert({ ...latest, members, stopReasons: [], updatedBy: "relay" });
    } catch (err) {
      logger.warn({ server: serverKey, account, err: String(err) }, "[budget-sync] 계좌 추가 복사 — 참여 서버 표 쓰기 실패 · members 불변");
      return "failed";
    }
    logger.info({ server: serverKey, account, members }, "[budget-sync] 계좌 추가 복사 — 값 · 위치 복사 · 참여");
    return "copied";
  }

  /**
   * 진단 계수(D-16 · 사실 13 · 검토 Warning 7 · pass-2 Warning 3 · 참고 2) — 계좌 · 사용자 식별자 없이 계수와 서버 키 목록 하나만.
   * 부를 때 기록기 쌍 · 대상 87 을 잰다. 상태 표를 `BUDGET_SYNC_STORE_ALARM_MS` 넘게 못 읽으면 error 로그 1줄(한 번만 · 적재되면
   * 다시 무장 — 타이머 아님).
   */
  health(): BudgetSyncHealth {
    const store = this.#deps.store;
    if (store.ready) {
      this.#storeAlarmed = false;
    } else {
      const ms = store.notReadyForMs();
      if (ms !== null && ms > BUDGET_SYNC_STORE_ALARM_MS && !this.#storeAlarmed) {
        this.#storeAlarmed = true;
        logger.error({ notReadyForMs: ms }, "[budget-sync] 상태 표를 60초 넘게 못 읽음 — 기준점을 맞춘 적 있는 계좌의 예수금 쓰기가 거절된다");
      }
    }
    let accountsOn = 0;
    let accountsPaused = 0;
    let accountsStopped = this.#autoStopped.size;
    const onRows: BudgetSyncRow[] = [];
    for (const row of store.ready ? store.all() : []) {
      if (this.#autoStopped.has(budgetSyncKey(row.broker, row.accountNo))) continue;
      if (row.mode === "on") {
        accountsOn += 1;
        onRows.push(row);
      } else if (row.mode === "paused") accountsPaused += 1;
      else accountsStopped += 1;
    }
    let laggingPairs = 0;
    for (const row of onRows) laggingPairs += this.#laggingPairsOf(row);
    let epochInvalidSources = 0;
    const legacyServerKeys: string[] = [];
    for (const s of this.#deps.registry.all()) {
      if (!s.enabled) continue;
      const pos = this.#deps.pipelines.get(s.key)?.writer.committedPosition() ?? null;
      if (pos !== null && pos.epoch !== "" && !BUDGET_SYNC_EPOCH_RE.test(pos.epoch)) epochInvalidSources += 1;
      if (this.#live(s.key)?.journalEpoch === null) legacyServerKeys.push(s.key);
    }
    const c = this.counters();
    return {
      accountsOn,
      accountsPaused,
      accountsStopped,
      inFlight: c.inFlight,
      lastSentAgeSec: c.lastSentAtMs === null ? null : Math.max(0, Math.floor((this.#now() - c.lastSentAtMs) / 1000)),
      codeCounts: c.codeCounts,
      laggingPairs,
      seqRegressionSources: c.seqRegressionSources,
      epochInvalidSources,
      legacyServers: legacyServerKeys.length,
      legacyServerKeys,
      storeReady: store.ready,
    };
  }

  close(): void {
    this.#closed = true;
    for (const r of this.#retries.values()) if (r.timer !== null) clearTimeout(r.timer);
    this.#retries.clear();
    this.#targets.clear();
    this.#sources.clear();
    this.#heldEpochs.clear();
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
   * 서버마다 한 번 다시 본다(그 서버 다음 87 을 기다리면 참여 밖 구 서버는 끝내 잡히지 않는다). 같은 까닭으로 그 87 의 「접속 직후 1회」
   * 작업도 못 만들었으니, 멈춤 판정을 다 본 뒤 붙은 대상마다 그 1회를 여기서 한다(45-05 · 한 번뿐 — 타이머 아님).
   */
  #recheckAfterStoreReady(): void {
    if (this.#closed) return;
    try {
      const live: string[] = [];
      for (const serverKey of [...this.#targets.keys()]) {
        const t = this.#live(serverKey);
        if (t === undefined) continue;
        this.#checkStops(serverKey, t);
        live.push(serverKey);
      }
      for (const serverKey of live) this.#wakeTarget(serverKey);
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
   *
   * 바탕 행은 지금 행(덮개 → 저장소)이고 없을 때만 `row` 다(작업이 들고 있던 옛 사본으로 덮지 않는다 · 리뷰 WR-07). 지금 행이
   * 사람 멈춤(paused)이면 저절로 멈춤으로 덮지 않는다 — 멈춤 전에 나간 op 11 의 늦은 86 · 늦은 작업이 `pausedAt` 의 뜻을 바꾸지
   * 않게(`allowPaused` = 사람이 누른 기준점 맞추기 · `stopAccount` 만). `enabledAt` 을 주면(늦은 86) 지금 행의 `enabledAt` 이 그
   * 값과 같을 때만 멈춘다 — 그 사이 기준점 맞추기로 다시 켠 행을 옛 결과로 멈추지 않는다.
   */
  #stop(
    broker: DmaBroker,
    accountNo: string,
    row: BudgetSyncRow | null,
    reason: AdminBudgetSyncStopReason,
    opts: { allowPaused?: boolean; enabledAt?: string | null } = {},
  ): Promise<void> {
    const key = budgetSyncKey(broker, accountNo);
    const base = this.#effectiveRow(broker, accountNo) ?? row;
    if (base?.mode === "paused" && opts.allowPaused !== true) {
      logger.info({ broker, account: maskAccountNo(base.accountNo), kind: reason.kind }, "[budget-sync] 사람 멈춤 계좌 — 저절로 멈춤으로 덮지 않는다");
      return Promise.resolve();
    }
    if (opts.enabledAt !== undefined && base !== null && base.enabledAt !== opts.enabledAt) {
      logger.info(
        { broker, account: maskAccountNo(base.accountNo), kind: reason.kind },
        "[budget-sync] 보낸 뒤 다시 켜진 계좌 — 옛 결과로 멈추지 않는다",
      );
      return Promise.resolve();
    }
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
  // 45-16 절차 — 판정 · 송신
  // ----------------------------------------------------------

  /**
   * 쓰기 대상 집합 — 켜진 같은 증권사 서버 중 `registered` 에 있거나 붙은 87 에 그 계좌가 있는 서버(레지스트리 순). 붙음 = admin 이
   * 87 을 갖고 그 세대가 지금 연결 세대와 같음(`#live`) · 아니면 끊김(D-09 — 결과 칩 「서버 연결 안 됨」).
   */
  #writeSet(broker: DmaBroker, key: string, registered: readonly string[]): { all: string[]; attached: string[]; offline: string[] } {
    const all: string[] = [];
    const attached: string[] = [];
    const offline: string[] = [];
    for (const s of this.#deps.registry.all()) {
      if (!s.enabled || s.broker !== broker) continue;
      const t = this.#live(s.key);
      if (!registered.includes(s.key) && t?.accounts.has(key) !== true) continue;
      all.push(s.key);
      (t === undefined ? offline : attached).push(s.key);
    }
    return { all, attached, offline };
  }

  /**
   * 게이트 ① — 서버마다 저널 관찰자 live · 출처 확정 위치 쌍 있음(아니면 `journal` — 빈 epoch 도 「아직 모름」) · 기록기 큐 빔
   * (아니면 `lagging` — 기록이 아직 DB 로 넘어가는 중). 「확인 전」 을 먼저 다 본 뒤 큐를 본다.
   */
  #checkJournals(servers: readonly string[]): void {
    let queued = false;
    for (const k of servers) {
      const pipe = this.#deps.pipelines.get(k);
      const pos = pipe?.writer.committedPosition() ?? null;
      if (pipe === undefined || pipe.observer.state !== "live" || pos === null || pos.epoch === "") {
        throw new BudgetSyncBusyError("journal");
      }
      if (pipe.writer.queueDepth > 0) queued = true;
    }
    if (queued) throw new BudgetSyncBusyError("lagging");
  }

  /** 게이트 ② — relay 시작 뒤 조용함 안이면 `booting` · 그 계좌 마지막 체결(어느 출처든) 뒤 조용함 안이면 `recent_fill`. */
  #checkQuiet(broker: DmaBroker, accountNo: string): void {
    if (this.#now() - this.#bootAtMs < BUDGET_SYNC_QUIET_MS) throw new BudgetSyncBusyError("booting");
    if (this.msSinceLastFill(broker, accountNo) < BUDGET_SYNC_QUIET_MS) throw new BudgetSyncBusyError("recent_fill");
  }

  /**
   * 켜진 계좌의 게이트 ① ~ ③ — 거절은 throw · ③ 이 멈춤을 기록했으면 null · 열리면 쓰기 대상 집합. 저널 판정 ① 은 붙은 서버 ∩
   * members 만 본다(참여 밖 서버의 저널은 보지 않는다 · 검토 Warning 3).
   */
  async #gateOn(row: BudgetSyncRow, registered: readonly string[]): Promise<{ attached: string[]; offline: string[] } | null> {
    const key = budgetSyncKey(row.broker, row.accountNo);
    const set = this.#writeSet(row.broker, key, registered);
    this.#checkJournals(set.attached.filter((k) => row.members.includes(k)));
    this.#checkQuiet(row.broker, row.accountNo);
    if ((await this.#checkCaughtUp(row)) === "stopped") return null;
    return { attached: set.attached, offline: set.offline };
  }

  /**
   * 게이트 ③ — 붙은 참여 대상(예수금 > 0 · 87 에 그 계좌) × 다른 참여 출처 쌍마다 출처 확정 위치 쌍과 `previousEpoch()` 를 같은
   * 동기 구간에서 한 번 읽어 (대상 위치, 쌍 seq] 합산 — 체결 ≥ 1 이면 `lagging`. 대상에 쌍 epoch 위치가 없으면 45-06
   * `#epochSwitchOf` 한 함수로: `switch` 면 `lagging`(epoch 변경 전달 대기 — 곧 보낸다 · 멈춤 아님 · 재시작 뒤에도 기록기 이름표로
   * 같다) · `none` 이면 45-05 와 같은 멈춤(no_position)을 기록하고 "stopped". 끊긴 출처의 확정 위치 쌍이 null(재시작 뒤 아직 안
   * 붙음 등)이면 그 쌍은 보지 않는다(D-02 · D-09 — 「붙어 있는 서버가 모두 따라잡음」). 합산 실패는 `journal`(체결 기록 확인 못 함).
   */
  async #checkCaughtUp(row: BudgetSyncRow): Promise<"ok" | "stopped"> {
    const key = budgetSyncKey(row.broker, row.accountNo);
    const members = this.#registryOrder(row.members.filter((m) => this.#isEnabled(m)));
    for (const target of members) {
      const t = this.#live(target);
      const acct = t?.accounts.get(key);
      if (t === undefined || acct === undefined || t.dropped.has(key)) continue;
      if (this.#budgetOf(target, t, key, acct) <= 0) continue;
      for (const source of members) {
        if (source === target) continue;
        const writer = this.#deps.pipelines.get(source)?.writer;
        const pos = writer?.committedPosition() ?? null;
        const prev = writer?.previousEpoch() ?? null;
        if (pos === null || pos.epoch === "") {
          if (this.#live(source) !== undefined) throw new BudgetSyncBusyError("journal");
          continue;
        }
        if (!BUDGET_SYNC_EPOCH_RE.test(pos.epoch)) throw new BudgetSyncBusyError("journal");
        const p = acct.positions.get(pos.epoch);
        if (p === undefined) {
          if (this.#epochSwitchOf(target, key, acct, pos, prev).kind === "switch") {
            void this.#schedule(target, row, source); // 전달을 기다리는 쌍을 깨운다(멈춘 작업이면 409 만 거듭된다 · 리뷰 WR-01)
            throw new BudgetSyncBusyError("lagging");
          }
          await this.#stop(row.broker, row.accountNo, row, { kind: "no_position", servers: [target] });
          return "stopped";
        }
        const upto = BigInt(pos.seq);
        if (upto <= p) continue;
        const ctx: JobCtx = { target, source, broker: row.broker, accountNo: row.accountNo, key };
        let s: Awaited<ReturnType<BudgetSyncSum>>;
        try {
          s = await this.#deps.sum({
            gateway: source,
            epoch: pos.epoch,
            accountNo: this.#sumAccountNo(source, key, row.accountNo),
            afterSeq: p,
            uptoSeq: upto,
          });
        } catch (err) {
          logger.error(
            { target, source, account: maskAccountNo(row.accountNo), err: this.#scrub(err, ctx) },
            "[budget-sync] 게이트 합산 실패 — 체결 기록 확인 전으로 거절",
          );
          throw new BudgetSyncBusyError("journal");
        }
        if (s.fills > 0) {
          void this.#schedule(target, row, source); // 위와 같다 — 게이트가 뒤처짐을 보면 그 쌍을 깨운다(리뷰 WR-01)
          throw new BudgetSyncBusyError("lagging");
        }
      }
    }
    return "ok";
  }

  /**
   * 게이트 ④ 기준값 대조(재량 A-3 (가) — 정산의 「지금 값」 이 최대 15초 묵을 수 있어서) — 그 서버에 op 5 로 새 87 을 받아 그 계좌
   * 예수금이 `basis.budgetKrw` 와 같아야 한다. 결과 없음 · 87 없음 · 계좌 없음이면 `basis_changed`(모르는 값으로 덮지 않는다).
   */
  async #checkBasis(broker: DmaBroker, accountNo: string, basis: BudgetSyncBasis): Promise<void> {
    const admin = this.#deps.pipelines.get(basis.serverKey)?.admin;
    if (admin === undefined || this.#brokerOf(basis.serverKey) !== broker) throw new BudgetSyncBusyError("basis_changed");
    const out = await admin.command({ op: ADMIN_OP.ListUsers, userId: "" });
    if (out.kind !== "result" || out.result.code !== ADMIN_CODE.Ok || out.snapshot === undefined) {
      throw new BudgetSyncBusyError("basis_changed");
    }
    const key = budgetSyncKey(broker, accountNo);
    const a = out.snapshot.users
      .flatMap((u) => u.accounts)
      .find((x) => x.accountNo !== "" && budgetSyncKey(broker, x.accountNo) === key);
    if (a === undefined || a.budgetKrw !== basis.budgetKrw) throw new BudgetSyncBusyError("basis_changed");
  }

  /** 서버 1대에 op 6(그 서버 87 원문 계좌번호 · 44 계좌 칸은 번호만) — 결과 칩 꼴(dispatcher `#applyCost` 와 같은 해석). */
  async #sendBudget(serverKey: string, broker: DmaBroker, accountNo: string, budgetKrw: bigint): Promise<AdminServerResult> {
    const admin = this.#deps.pipelines.get(serverKey)?.admin;
    const t = this.#live(serverKey);
    const account = maskAccountNo(accountNo);
    if (admin === undefined || t === undefined) return { server: serverKey, outcome: "offline" };
    const raw = t.accounts.get(budgetSyncKey(broker, accountNo))?.accountNo ?? accountNo;
    const outcome = await admin.command({
      op: ADMIN_OP.SetAccountBudget,
      userId: "",
      account: { accountNo: raw, name: "", branchNo: "", traderId: "", priority: 0 },
      budgetKrw,
    });
    if (outcome.kind !== "result") {
      logger.warn({ server: serverKey, account, kind: outcome.kind }, "[budget-sync] 기준점 op 6 결과 없음");
      return { server: serverKey, outcome: outcome.kind };
    }
    const r = outcome.result;
    const usersRev = r.usersRev.toString();
    if (interpretAdminResult(ADMIN_OP.SetAccountBudget, r.code) === "failed") {
      logger.warn({ server: serverKey, account, code: r.code, message: r.message }, "[budget-sync] 기준점 op 6 실패");
      return { server: serverKey, outcome: "failed", code: r.code, message: r.message, usersRev };
    }
    return { server: serverKey, outcome: "ok", usersRev };
  }

  /**
   * 대상 1대에 위치 설정 1건(기준점 · 계좌 추가 복사 — `#sendAdjust` 로만 · 증감 0 · seq = 출처 확정 위치 쌍). 성공이면 null, 실패면
   * 결과 칩(op 11 message 원문은 싣지 않는다 — UI-SPEC 재량 12). code 0 이면 같은 세대일 때 대상 위치를 기억한다(다음 전달의 시작).
   * 여기서는 86 code 로 계좌를 멈추지 않는다 — 실패는 그 서버 결과 실패일 뿐이다(`#applyResult` 를 쓰지 않는 까닭). 성공하면 「그 출처
   * 그 epoch 의 마지막 체결은 쌍 seq 이하」 를 추정으로 남긴다(합산 0 과 같은 뜻 · 따라잡음 판정 바탕 — 체결이 아니다).
   */
  async #sendPositionSet(
    target: string,
    source: string,
    broker: DmaBroker,
    accountNo: string,
    generation: number,
    pair: { epoch: string; seq: number } | null,
  ): Promise<AdminServerResult | null> {
    const key = budgetSyncKey(broker, accountNo);
    const account = maskAccountNo(accountNo);
    if (pair === null || pair.epoch === "" || !BUDGET_SYNC_EPOCH_RE.test(pair.epoch)) {
      logger.warn({ target, account }, "[budget-sync] 위치 설정 — 출처 확정 위치 쌍을 모름 · 보내지 않는다");
      return { server: target, outcome: "failed" };
    }
    // 노트 「op 11 을 보내기 전에 87 로 거를 것」(리뷰 IN-02) — 대상 저널 안 열림("")은 서버가 code 16 으로, 대상 자기 epoch 는
    // code 15 로 거부할 요청이라 보내지 않는다(실패 칩 · codeCounts 를 흐리지 않게). 구 서버(null)는 `#sendAdjust` 가 거른다.
    const tNow = this.#live(target);
    if (tNow !== undefined && tNow.generation === generation && tNow.journalEpoch === "") {
      logger.warn({ target, source, account }, "[budget-sync] 위치 설정 — 대상 저널이 아직 안 열림 · 보내지 않는다");
      return { server: target, outcome: "failed" };
    }
    if (tNow !== undefined && tNow.generation === generation && tNow.journalEpoch === pair.epoch) {
      logger.warn({ target, source, account }, "[budget-sync] 위치 설정 — 출처 epoch 가 대상 자기 epoch · 보내지 않는다(레지스트리 오설정 의심)");
      return { server: target, outcome: "failed" };
    }
    const sent = await this.#sendAdjust(target, broker, accountNo, generation, {
      budgetDeltaKrw: 0n,
      budgetSyncEpoch: pair.epoch,
      budgetSyncSeq: BigInt(pair.seq),
      budgetSyncPrevSeq: 0n,
      budgetSyncSet: true,
    });
    if (sent.kind === "skipped") return { server: target, outcome: "offline" };
    if (sent.kind === "legacy") return { server: target, outcome: "failed" };
    const o = sent.outcome;
    if (o.kind !== "result") {
      logger.warn({ target, account, kind: o.kind }, "[budget-sync] 위치 설정 결과 없음");
      return { server: target, outcome: o.kind };
    }
    const r = o.result;
    const codeKey = String(r.code);
    this.#codeCounts[codeKey] = (this.#codeCounts[codeKey] ?? 0) + 1;
    if (r.code !== ADMIN_CODE.Ok) {
      logger.warn(
        { target, account, code: r.code, codeName: ADMIN_CODE_NAME[r.code] ?? "UNKNOWN", message: r.message },
        "[budget-sync] 위치 설정 거부",
      );
      return { server: target, outcome: "failed", code: r.code };
    }
    const t = this.#live(target);
    if (t !== undefined && t.generation === generation) {
      if (r.budgetSync !== undefined) this.#remember86(target, t, key, r.budgetSync);
      else t.accounts.get(key)?.positions.set(pair.epoch, BigInt(pair.seq));
    }
    this.#heldOf(target, key).add(pair.epoch);
    this.#learnFills(source, key, pair.epoch, BigInt(pair.seq), null);
    return null;
  }

  /**
   * 켜진 계좌 하나의 뒤처진 참여 쌍 수(`health().laggingPairs`) — 붙은 참여 대상(87 에 그 계좌 · 예수금 > 0) × 다른 참여 출처 중
   * relay 가 아는 그 출처의 그 계좌 마지막 체결 seq(이벤트로 안 정확한 값 · 같은 epoch)가 relay 가 아는 대상 위치보다 큰 쌍. 마지막
   * 체결을 모르거나 합산이 알려 준 추정(`inferred` — 체결이 아니다)뿐이거나 그 epoch 위치를 모르면 세지 않는다(`caughtUp` 의
   * 「모름 = false」 와 다르다).
   */
  #laggingPairsOf(row: BudgetSyncRow): number {
    const key = budgetSyncKey(row.broker, row.accountNo);
    const members = row.members.filter((m) => this.#isEnabled(m));
    let n = 0;
    for (const target of members) {
      const t = this.#live(target);
      const acct = t?.accounts.get(key);
      if (t === undefined || acct === undefined || t.dropped.has(key) || this.#budgetOf(target, t, key, acct) <= 0) continue;
      for (const source of members) {
        if (source === target) continue;
        const fill = this.#sources.get(source)?.lastFill.get(key);
        if (fill === undefined || fill.inferred === true) continue;
        const p = acct.positions.get(fill.epoch);
        if (p !== undefined && fill.seq > p) n += 1;
      }
    }
    return n;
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

  /** `#heldEpochs` 의 (대상, 계좌) 칸 — 없으면 만든다. */
  #heldOf(target: string, key: string): Set<string> {
    const k = `${target}|${key}`;
    let s = this.#heldEpochs.get(k);
    if (s === undefined) {
      s = new Set();
      this.#heldEpochs.set(k, s);
    }
    return s;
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
  // 45-05 전달 — 깨움
  // ----------------------------------------------------------

  /**
   * 기록기 `committed` 뒤 — 체결 계좌마다 켜진 계좌 · 출처 S ∈ members 이면 다른 참여 대상 T 마다 작업. 이벤트의 (epoch, lastSeq) 는
   * 상한으로 쓰지 않는다(깨움 · 체결 계좌 신호뿐 — 상한은 작업이 `committedPosition()` 으로 다시 읽는다 · 검토 Blocker 2).
   */
  #afterCommitted(serverKey: string, e: JournalCommitted): void {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined || !this.#deps.store.ready) return;
    const fillKeys = new Set(e.fills.map((f) => budgetSyncKey(broker, f.accountNo)));
    // 뒤처짐 전진(45-06) — 그 배치에 체결이 없던 켜진 계좌도 훑는다(계좌 · 서버 수가 작다). 출처 확정 위치 쌍은 이 깨움에서 한 번만
    // 읽고, null 이면 전진을 보내지 않는다(옛 epoch seq 와 새 epoch 위치를 빼서 뒤처짐을 재지 않는다 · 검토 Blocker 2).
    const pos = this.#deps.pipelines.get(serverKey)?.writer.committedPosition() ?? null;
    for (const row of this.#deps.store.all()) {
      if (row.broker !== broker || !this.#isOnRow(row) || !row.members.includes(serverKey)) continue;
      const key = budgetSyncKey(row.broker, row.accountNo);
      const hasFill = fillKeys.has(key);
      for (const target of row.members) {
        if (target === serverKey) continue;
        const advance = this.#lagDue(target, key, serverKey, pos);
        if (hasFill || advance) void this.#schedule(target, row, serverKey, advance);
      }
    }
  }

  /**
   * 뒤처짐 전진 판정(D-02 · gh-trade 에 알린 양) — 출처 확정 위치 쌍이 있고 · 대상 T 가 그 쌍 epoch 위치를 가졌고 · (쌍 seq − 위치) 가
   * `BUDGET_SYNC_LAG_SEQ` 를 넘고 · (T, 계좌, S) 의 마지막 전진 예약 뒤 `BUDGET_SYNC_ADVANCE_MIN_MS` 가 지났을 때만 true(그 시각을
   * 기록한다). 쌍 epoch 위치가 없는 대상(이전 epoch 위치만)은 재지 않는다 — 그 대상의 새 epoch 위치 설정은 평소 깨움 ⑧ 몫이다.
   */
  #lagDue(target: string, key: string, source: string, pos: { epoch: string; seq: number } | null): boolean {
    if (pos === null || pos.epoch === "") return false;
    const t = this.#live(target);
    if (t === undefined || t.dropped.has(key)) return false;
    const p = t.accounts.get(key)?.positions.get(pos.epoch);
    if (p === undefined || BigInt(pos.seq) - p <= BigInt(BUDGET_SYNC_LAG_SEQ)) return false;
    const k = `${target}|${key}|${source}`;
    const now = this.#now();
    const last = this.#lastAdvanceAt.get(k);
    if (last !== undefined && now - last < BUDGET_SYNC_ADVANCE_MIN_MS) return false;
    this.#lastAdvanceAt.set(k, now);
    return true;
  }

  /** 출처 쌍이 생긴 뒤 — 그 출처가 참여한 켜진 계좌마다 1회(「아직 모름」 으로 쉬던 접속 직후 몫을 체결 없이 깨운다). */
  #afterSourcePosition(serverKey: string): void {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined || !this.#deps.store.ready) return;
    for (const row of this.#deps.store.all()) if (row.broker === broker) this.#wakeAsSource(row, serverKey);
  }

  /** 대상 87 판정 뒤 — 새 세대의 첫 87 일 때만 접속 직후 1회(같은 세대의 뒤 87 은 위치 · 예수금만 갱신 · D-02 ①). */
  #afterSnapshot(serverKey: string): void {
    if (this.#targets.get(serverKey)?.firstInGeneration !== true) return;
    this.#wakeTarget(serverKey);
  }

  /** 대상 T 가 참여한 켜진 계좌마다 다른 참여 출처 S 별 작업 1회(접속 직후 · 상태 표 적재 직후). */
  #wakeTarget(serverKey: string): void {
    const broker = this.#brokerOf(serverKey);
    if (broker === undefined || !this.#deps.store.ready) return;
    for (const row of this.#deps.store.all()) {
      if (row.broker !== broker || !this.#isOnRow(row) || !row.members.includes(serverKey)) continue;
      for (const source of row.members) void this.#schedule(serverKey, row, source);
    }
  }

  #wakeAsSource(row: BudgetSyncRow, source: string): void {
    if (!this.#isOnRow(row) || !row.members.includes(source)) return;
    for (const target of row.members) void this.#schedule(target, row, source);
  }

  #isOnRow(row: BudgetSyncRow): boolean {
    return row.mode === "on" && !this.#autoStopped.has(budgetSyncKey(row.broker, row.accountNo));
  }

  /**
   * 작업 키 `T|계좌 키|S` — 비행 중이면 「다시」 표시 하나로 접고(쌓지 않는다 · FIFO 굶김 방지), 아니면 바로 돌린다. 끝났을 때 표시가
   * 있으면 한 번 더. 대상 = 출처 · 레지스트리 밖 · 꺼진 서버는 작업을 만들지 않는다(바로 풀린 Promise). `advance` 는 다음 실행에
   * 「증감 0 + 전진」 표시를 얹는다(45-06). 돌려주는 Promise 는 이 요청을 반영한 실행(비행 중이면 그다음 실행)이 끝나면 풀린다 —
   * reject 하지 않는다.
   */
  #schedule(target: string, row: BudgetSyncRow, source: string, advance = false): Promise<void> {
    if (this.#closed || target === source || !this.#isEnabled(target) || !this.#isEnabled(source)) return Promise.resolve();
    const key = budgetSyncKey(row.broker, row.accountNo);
    const jobKey = `${target}|${key}|${source}`;
    return new Promise<void>((resolve) => {
      const running = this.#jobs.get(jobKey);
      if (running !== undefined) {
        running.dirty = true;
        if (advance) running.advance = true;
        running.waiters.push(resolve);
        return;
      }
      const job: Job = { dirty: false, advance, waiters: [resolve] };
      this.#jobs.set(jobKey, job);
      void this.#drive(jobKey, job, { target, source, broker: row.broker, accountNo: row.accountNo, key });
    });
  }

  /**
   * 한 작업 키의 실행 — 예외는 여기서 끝난다(reject 하지 않는다) · 끝나면 비행 표시를 걷는다. 실행마다 그 시작 때까지 쌓인 표시
   * (전진 · 기다림)를 가져가고, 끝나면 그 기다림을 푼다(실행 중 들어온 요청은 다음 실행 몫 — 이미 읽은 위치 · 예수금으로 끝나지 않게).
   */
  async #drive(jobKey: string, job: Job, ctx: JobCtx): Promise<void> {
    try {
      do {
        job.dirty = false;
        const advance = job.advance;
        job.advance = false;
        const waiters = job.waiters;
        job.waiters = [];
        const note: RunNote = { retry: false };
        try {
          await this.#runJob(ctx, advance, note);
        } catch (err) {
          note.retry = true;
          logger.error(
            { target: ctx.target, source: ctx.source, account: maskAccountNo(ctx.accountNo), err: this.#scrub(err, ctx) },
            "[budget-sync] 전달 작업 예외 — 늦게 다시 깨운다",
          );
        } finally {
          if (note.retry) this.#armRetry(jobKey, ctx);
          else this.#clearRetry(jobKey);
          for (const w of waiters) w();
        }
      } while (job.dirty && !this.#closed);
    } finally {
      this.#jobs.delete(jobKey);
      for (const w of job.waiters) w(); // 닫힘으로 끝났으면 남은 기다림도 푼다
    }
  }

  /**
   * 일시 실패 뒤 늦은 다시 깨움 1개(리뷰 WR-01) — 이미 걸렸으면 그대로 · 연속 `BUDGET_SYNC_RETRY_MAX_ATTEMPTS` 번이면 경고 1줄 뒤
   * 그만(성공하면 `#clearRetry` 가 다시 무장). 타이머가 울리면 그 작업이 아직 돌아도 되는 행일 때만 `#schedule` 로 다시 들어간다.
   */
  #armRetry(jobKey: string, ctx: JobCtx): void {
    if (this.#closed) return;
    const r = this.#retries.get(jobKey) ?? { attempts: 0, timer: null };
    this.#retries.set(jobKey, r);
    if (r.timer !== null) return;
    if (r.attempts >= BUDGET_SYNC_RETRY_MAX_ATTEMPTS) {
      if (r.attempts === BUDGET_SYNC_RETRY_MAX_ATTEMPTS) {
        r.attempts += 1;
        logger.warn(
          { target: ctx.target, source: ctx.source, account: maskAccountNo(ctx.accountNo), attempts: BUDGET_SYNC_RETRY_MAX_ATTEMPTS },
          "[budget-sync] 일시 실패가 이어져 늦은 다시 깨움을 멈춤 — 다음 체결 · 재접속 · 저장 시도에서 다시",
        );
      }
      return;
    }
    r.attempts += 1;
    const delay = Math.min(BUDGET_SYNC_RETRY_BASE_MS * 2 ** (r.attempts - 1), BUDGET_SYNC_RETRY_MAX_MS);
    const timer = setTimeout(() => {
      r.timer = null;
      if (this.#closed) return;
      const row = this.#jobRow(ctx);
      if (row === null) {
        this.#retries.delete(jobKey); // 멈춤 · 사람 멈춤 · 참여 밖 — 다시 켤 때 새로 시작
        return;
      }
      void this.#schedule(ctx.target, row, ctx.source);
    }, delay);
    timer.unref?.();
    r.timer = timer;
  }

  /**
   * 그 계좌 키의 비행 중 작업이 모두 끝나기를 기다린다(리뷰 WR-03 · 기준점 맞추기 op 6 전). 「다시」 표시는 세우지 않고 기다림만 얹는다
   * — 지금 실행이 끝나면(뒤에 다른 깨움이 「다시」 를 세웠으면 그 실행까지) 풀린다. `#baselining` 이 서 있어 뒤 실행은 보내지 않는다.
   */
  async #drainJobs(key: string): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const [jobKey, job] of this.#jobs) {
      if (jobKey.split("|")[1] !== key) continue;
      waits.push(new Promise<void>((resolve) => job.waiters.push(resolve)));
    }
    await Promise.all(waits);
  }

  /** 성공(일시 실패 아님)으로 끝난 작업 — 걸린 다시 깨움을 지우고 횟수를 되돌린다. */
  #clearRetry(jobKey: string): void {
    const r = this.#retries.get(jobKey);
    if (r === undefined) return;
    if (r.timer !== null) clearTimeout(r.timer);
    this.#retries.delete(jobKey);
  }

  // ----------------------------------------------------------
  // 45-05 전달 — 작업
  // ----------------------------------------------------------

  /**
   * (T, 계좌, S) 작업 1회. 전제는 이 순서다 — 「아직 모름」(쉼)은 늘 「형식 오류」(멈춤)보다 먼저 거른다(검토 Blocker 1).
   * 한 작업 안에서 출처 확정 위치 `pos` 는 한 번만 읽는다(같은 쌍으로 합산 · 송신 — 검토 Blocker 2). `advance` = 「증감 0 + 전진」
   * 표시(뒤처짐 · `prepareWrite` — 45-06): 합산이 0 이어도 위치를 `pos.seq` 까지 민다.
   */
  async #runJob(ctx: JobCtx, advance = false, note: RunNote = { retry: false }): Promise<void> {
    const { target, source, broker, accountNo, key } = ctx;
    const account = maskAccountNo(accountNo);
    // ① 모드 on · T, S ∈ members
    const row = this.#jobRow(ctx);
    if (row === null) return;
    // ② T 가 붙어 있고 87 세대가 지금 연결 세대와 같다(아니면 쉼 — 돌아와 새 87 을 받은 뒤 자기 위치부터)
    const t = this.#live(target);
    if (t === undefined) return;
    const generation = t.generation;
    // ③ 구 서버면 45-04 멈춤 규칙 ② (나) · 저널 안 열림("")이면 쉼
    if (t.journalEpoch === null) {
      void this.#stop(broker, accountNo, row, { kind: "legacy_server", servers: [target] });
      return;
    }
    if (t.journalEpoch === "") {
      note.retry = true; // 저널이 열리면 87("" → 값)이 깨우지만 87 이 안 올 수도 있어 늦게 한 번 더(리뷰 WR-01)
      return;
    }
    // ④ 출처 확정 위치 한 쌍 — null(아직 모름)이면 쉼 · 멈춤 기록 0. 이전 확정 epoch 이름표도 같은 동기 구간에서 한 번 읽는다
    //   (사이에 await 없음 · 원천은 relay 메모리가 아니라 기록기 — 재시작 뒤에도 커서에서 이어진다 · 검토 pass-2 Warning 1).
    const writer = this.#deps.pipelines.get(source)?.writer;
    const pos = writer?.committedPosition() ?? null;
    const prev = writer?.previousEpoch() ?? null;
    if (pos === null || pos.epoch === "") {
      logger.debug({ target, source, account }, "[budget-sync] 출처 확정 위치 아직 모름 — 쉰다");
      return;
    }
    // ⑤ 비어 있지 않은 형식 밖 epoch — 서버 code 1 을 부르지 않고 멈춘다(A-10)
    if (!BUDGET_SYNC_EPOCH_RE.test(pos.epoch)) {
      logger.error(
        { target, source, account, epochLength: pos.epoch.length },
        "[budget-sync] 출처 저널 epoch 형식 밖 — 그 계좌 동기화 멈춤",
      );
      void this.#stop(broker, accountNo, row, { kind: "relay_error", servers: [source] });
      return;
    }
    // ⑥ 같은 epoch(③ ④ 덕분에 두 값 모두 비어 있지 않다)
    if (t.journalEpoch === pos.epoch) {
      void this.#stop(broker, accountNo, row, { kind: "same_epoch", servers: this.#registryOrder([source, target]) });
      return;
    }
    // ⑦ T 87 에 계좌가 없거나 code 8 로 뺐으면 쉼 · 예수금은 이 작업에서 한 번 읽는다
    const acct = t.accounts.get(key);
    if (acct === undefined || t.dropped.has(key)) return;
    const budget = this.#budgetOf(target, t, key, acct);
    // ⑧ 위치 판정 · 출처 epoch 변경 절차(45-06 — 예수금 0 대상도 여기 닿는다: ⑨ 는 늘 ⑧ 뒤)
    let after = await this.#positionOrEpochSwitch(ctx, row, acct, pos, budget === 0, prev, generation, note);
    if (after === null || this.#closed) return;
    // ⑨ 예수금 0(미설정) 대상에는 0 이 아닌 증감을 보내지 않는다 — 늘 ⑧ 뒤(노트 relay 규칙 5). 전진 표시가 없으면 쉼, 있으면 ⑧ 의
    //    위치 p 에서 증감 0 전진만(합산을 부르지 않는다 · seq = 이 작업의 pos.seq · 45-06 T2).
    if (budget === 0) {
      const upto0 = BigInt(pos.seq);
      if (!advance || upto0 <= after || this.#jobRow(ctx) === null) return;
      const sent0 = await this.#sendAdjust(target, broker, accountNo, generation, {
        budgetDeltaKrw: 0n,
        budgetSyncEpoch: pos.epoch,
        budgetSyncSeq: upto0,
        budgetSyncPrevSeq: after,
        budgetSyncSet: false,
      });
      if (sent0.kind === "sent" && !this.#closed) this.#applyResult(ctx, sent0, pos.epoch, { note });
      return;
    }
    // ⑩ ~ ⑬ — code 17 이면 같은 pos 로 즉시 1회 더(작업당 1회)
    const upto = BigInt(pos.seq);
    for (let round = 0; round < 2; round += 1) {
      if (upto <= after) {
        this.#learnFills(source, key, pos.epoch, upto, null);
        return;
      }
      let s: Awaited<ReturnType<BudgetSyncSum>>;
      try {
        s = await this.#deps.sum({
          gateway: source,
          epoch: pos.epoch,
          accountNo: this.#sumAccountNo(source, key, accountNo),
          afterSeq: after,
          uptoSeq: upto,
        });
      } catch (err) {
        logger.error({ target, source, account, err: this.#scrub(err, ctx) }, "[budget-sync] 증감 합산 실패 — 늦게 다시 깨운다");
        note.retry = true;
        return;
      }
      if (this.#closed) return;
      this.#learnFills(source, key, pos.epoch, after, s.fills > 0 ? (s.lastFillSeq ?? upto) : null);
      if (s.fills === 0 && s.deltaKrw === 0n && !advance) return; // 전진 표시면 증감 0 op 11 로 위치를 민다(45-06)
      if (this.#jobRow(ctx) === null) return; // 합산 동안 멈춤 · 사람 멈춤
      const sent = await this.#sendAdjust(target, broker, accountNo, generation, {
        budgetDeltaKrw: s.deltaKrw,
        budgetSyncEpoch: pos.epoch,
        budgetSyncSeq: upto,
        budgetSyncPrevSeq: after,
        budgetSyncSet: false,
      });
      if (sent.kind !== "sent" || this.#closed) return;
      const next = this.#applyResult(ctx, sent, pos.epoch, { note });
      if (next === null) return;
      after = next;
    }
  }

  /**
   * ① — 그 작업이 지금 돌아도 되는 행(모드 on · 덮개 멈춤 아님 · 기준점 맞추기 중 아님 · T, S ∈ members · 둘 다 켜진 서버) 또는 null.
   */
  #jobRow(ctx: JobCtx): BudgetSyncRow | null {
    if (!this.#deps.store.ready || this.#autoStopped.has(ctx.key) || this.#baselining.has(ctx.key)) return null;
    const row = this.#deps.store.get(ctx.broker, ctx.accountNo);
    if (row === undefined || row.mode !== "on") return null;
    if (!row.members.includes(ctx.target) || !row.members.includes(ctx.source)) return null;
    if (!this.#isEnabled(ctx.target) || !this.#isEnabled(ctx.source)) return null;
    return row;
  }

  /**
   * ⑧ 위치 판정 — 그 대상의 출처 epoch 위치(합산 시작 = 위치 다음 · 노트 relay 규칙 2). 없으면 「위치 없음 = 0」 으로 보지 않는다
   * (Pitfall 2). 대신 `#epochSwitchOf` 가 「출처 epoch 변경」 이라 하면 그 절차(옛 꼬리 → 새 epoch 위치 설정 seq 0)를 밟고 0 을
   * 돌려준다 — `#runJob` 은 같은 `pos` 로 잇는다(다시 읽지 않는다). 그 밖은 진짜 「시작 위치 없음」: 예수금 > 0 이면
   * 「저절로 멈춤 · no_position」(code 14 와 같은 뜻 · D-18), 0 이면 멈춤도 송신도 없이 쉼.
   *
   * 확정 위치가 새 epoch 로 생기는 때 = 새 epoch 첫 커밋 = 옛 epoch 큐가 비었을 때(FIFO) — 그래서 꼬리 합산이 완전하다.
   * 잃은 위치를 seq 0 으로 되살리면 이중 반영 — 그래서 가진 적 있으면 멈춤(`#heldEpochs`).
   */
  async #positionOrEpochSwitch(
    ctx: JobCtx,
    row: BudgetSyncRow,
    acct: TargetAccount,
    pos: { epoch: string; seq: number },
    zero: boolean,
    prev: string | null,
    generation: number,
    note: RunNote,
  ): Promise<bigint | null> {
    const p = acct.positions.get(pos.epoch);
    if (p !== undefined) return p;
    const sw = this.#epochSwitchOf(ctx.target, ctx.key, acct, pos, prev);
    if (sw.kind === "switch") return this.#epochSwitch(ctx, acct, pos, sw.prev, sw.p, zero, generation, note);
    if (!zero) void this.#stop(ctx.broker, ctx.accountNo, row, { kind: "no_position", servers: [ctx.target] });
    return null;
  }

  /**
   * epoch 변경 대기 판정 한 함수(45-16 게이트 ③ 도 쓴다) — 대상 T 에 출처 쌍 epoch 위치가 없고 · 기록기 이전 확정 epoch 이름표
   * `prev` 가 있고(형식 맞음) · T 에 그 `prev` 위치 p 가 있고 · T 가 쌍 epoch 위치를 가진 적이 없으면 `switch`. 그 밖은 `none`
   * (두 위치가 다 없음 · 이름표 없음 · 쌍 epoch 위치를 가졌다가 잃음 — 노트 「추가 — 리뷰 수정」 의 같은 epoch 중복 위치 버림 · 손편집).
   */
  #epochSwitchOf(
    target: string,
    key: string,
    acct: TargetAccount,
    pos: { epoch: string },
    prev: string | null,
  ): { kind: "switch"; prev: string; p: bigint } | { kind: "none" } {
    if (acct.positions.has(pos.epoch)) return { kind: "none" };
    if (prev === null || prev === pos.epoch || !BUDGET_SYNC_EPOCH_RE.test(prev)) return { kind: "none" };
    const p = acct.positions.get(prev);
    if (p === undefined) return { kind: "none" };
    if (this.#heldEpochs.get(`${target}|${key}`)?.has(pos.epoch) === true) return { kind: "none" };
    return { kind: "switch", prev, p };
  }

  /**
   * 출처 epoch 변경 절차(D-02 ③ · 노트 「출처 epoch 변경(seq 0 명시)」) — ① 예수금 > 0 이면 앞 epoch 꼬리 (p, INT64 최댓값] 를 합산해
   * 체결이 있으면 평소 op 11(여기까지 = 마지막 체결 seq) ② 새 epoch 위치 설정 seq 0. 예수금 0 대상은 꼬리 없이 ② 만(계기 규칙).
   * 꼬리 합산 실패 · 꼬리 송신이 code 0 이 아님 · 송신 쉼이면 위치 설정을 보내지 않고 쉰다(꼬리를 건너뛰지 않게). 성공하면 0.
   */
  async #epochSwitch(
    ctx: JobCtx,
    acct: TargetAccount,
    pos: { epoch: string; seq: number },
    prev: string,
    p: bigint,
    zero: boolean,
    generation: number,
    note: RunNote,
  ): Promise<bigint | null> {
    const { target, source, broker, accountNo, key } = ctx;
    const account = maskAccountNo(accountNo);
    if (!zero) {
      let s: Awaited<ReturnType<BudgetSyncSum>>;
      try {
        s = await this.#deps.sum({
          gateway: source,
          epoch: prev,
          // 평소 합산(⑩)과 같은 한 함수 — 저널 원문을 모르면(relay 재시작 뒤) 상태 표 행(= 계좌 마스터) 문자열
          accountNo: this.#sumAccountNo(source, key, accountNo),
          afterSeq: p,
          uptoSeq: INT64_MAX_SEQ,
        });
      } catch (err) {
        logger.error({ target, source, account, err: this.#scrub(err, ctx) }, "[budget-sync] 앞 epoch 꼬리 합산 실패 — 늦게 다시 깨운다");
        note.retry = true;
        return null;
      }
      if (this.#closed || this.#jobRow(ctx) === null) return null;
      if (s.fills > 0) {
        if (s.lastFillSeq === null || s.lastFillSeq <= p) {
          logger.warn({ target, source, account, fills: s.fills }, "[budget-sync] 앞 epoch 꼬리 합산에 마지막 체결 seq 없음 — 쉰다");
          return null;
        }
        const tail = await this.#sendAdjust(target, broker, accountNo, generation, {
          budgetDeltaKrw: s.deltaKrw,
          budgetSyncEpoch: prev,
          budgetSyncSeq: s.lastFillSeq,
          budgetSyncPrevSeq: p,
          budgetSyncSet: false,
        });
        if (tail.kind !== "sent" || this.#closed) return null;
        this.#applyResult(ctx, tail, prev, { note });
        if (!isOkResult(tail.outcome)) return null;
        if (this.#jobRow(ctx) === null) return null;
      }
    }
    const set = await this.#sendAdjust(target, broker, accountNo, generation, {
      budgetDeltaKrw: 0n,
      budgetSyncEpoch: pos.epoch,
      budgetSyncSeq: 0n,
      budgetSyncPrevSeq: 0n,
      budgetSyncSet: true,
    });
    if (set.kind !== "sent" || this.#closed) return null;
    this.#applyResult(ctx, set, pos.epoch, { restOnBadOp: true, note });
    if (!isOkResult(set.outcome)) return null;
    const t = this.#live(target);
    if (t === undefined || t.generation !== generation) return null;
    if (set.outcome.result.budgetSync === undefined) t.accounts.get(key)?.positions.set(pos.epoch, 0n);
    this.#heldOf(target, key).add(pos.epoch);
    logger.info({ target, source, account, from: prev, to: pos.epoch, zero }, "[budget-sync] 출처 epoch 변경 — 새 epoch 위치 설정 0");
    return 0n;
  }

  /** 대상 예수금 — 87 값과 같은 세대 86 기억 중 더 나중에 받은 것. */
  #budgetOf(target: string, t: TargetState, key: string, acct: TargetAccount): number {
    const m = this.#lastBudget.get(target)?.get(key);
    if (m !== undefined && m.generation === t.generation && m.order > t.order) return m.krw;
    return acct.budgetKrw;
  }

  /**
   * op 11 송신 한 자리(구 서버 규칙 ① — 45-06 전진 · epoch 변경 · 45-16 기준점 · 복사 위치 설정도 이 함수만 쓴다). 보내기 직전 대상이
   * 붙어 있고 87 세대가 `generation` 과 같은지 · 지금 87 이 구 서버(`journal_epoch` 칸 없음)가 아닌지 다시 본다.
   */
  async #sendAdjust(
    target: string,
    broker: DmaBroker,
    accountNo: string,
    generation: number,
    fields: AdjustFields,
  ): Promise<
    { kind: "skipped" } | { kind: "legacy" } | { kind: "sent"; generation: number; enabledAt: string | null; outcome: AdminCommandOutcome }
  > {
    const t = this.#live(target);
    const admin = this.#deps.pipelines.get(target)?.admin;
    if (t === undefined || admin === undefined || t.generation !== generation) return { kind: "skipped" };
    if (t.journalEpoch === null) {
      void this.#stop(broker, accountNo, this.#effectiveRow(broker, accountNo) ?? null, { kind: "legacy_server", servers: [target] });
      return { kind: "legacy" };
    }
    const acct = t.accounts.get(budgetSyncKey(broker, accountNo));
    if (acct === undefined) return { kind: "skipped" };
    // 보낼 때 행의 enabledAt — 86 이 늦게 와 멈출 때 그 사이 다시 켠 행인지 가른다(리뷰 WR-07).
    const enabledAt = this.#effectiveRow(broker, accountNo)?.enabledAt ?? null;
    this.#sendsInFlight += 1;
    this.#lastSentAtMs = this.#now();
    logger.debug(
      {
        target,
        account: maskAccountNo(accountNo),
        epoch: fields.budgetSyncEpoch,
        seq: fields.budgetSyncSeq.toString(),
        prevSeq: fields.budgetSyncPrevSeq.toString(),
        set: fields.budgetSyncSet,
      },
      "[budget-sync] op 11 송신",
    );
    try {
      const outcome = await admin.command({
        op: ADMIN_OP.AdjustAccountBudget,
        userId: "",
        account: { accountNo: acct.accountNo, name: "", branchNo: "", traderId: "", priority: 0 },
        ...fields,
      });
      // 「가진 적 있음」(45-06 `#heldEpochs`) — 86 이 위치 칸을 주면(code 0 · 17) 그 대상은 그 epoch 위치를 가졌다. 전달 · 전진 ·
      // epoch 변경 · 45-16 기준점 · 복사 위치 설정이 모두 이 함수를 지나므로 여기 한 자리에서 더한다.
      if (outcome.kind === "result" && outcome.result.budgetSync !== undefined) {
        this.#heldOf(target, budgetSyncKey(broker, accountNo)).add(outcome.result.budgetSync.epoch);
      }
      return { kind: "sent", generation, enabledAt, outcome };
    } finally {
      this.#sendsInFlight -= 1;
    }
  }

  /**
   * 86 code 로만 가른다(D-01 · 노트 relay 규칙 6 — message 문장은 code ≠ 0 의 warn 로그에만). 반환 = code 17 의 다시 합산 시작
   * 위치(그 밖에는 null). 86 이 오기 전 세대가 바뀌었으면 결과를 버린다(노트 relay 규칙 1).
   */
  #applyResult(
    ctx: JobCtx,
    sent: { generation: number; enabledAt: string | null; outcome: AdminCommandOutcome },
    epoch: string,
    opts: { restOnBadOp?: boolean; note?: RunNote } = {},
  ): bigint | null {
    const { target, source, broker, accountNo, key } = ctx;
    const account = maskAccountNo(accountNo);
    const { outcome } = sent;
    if (outcome.kind !== "result") {
      logger.info({ target, source, account, kind: outcome.kind }, "[budget-sync] op 11 결과 없음 — 늦게 다시 깨운다");
      if (opts.note !== undefined) opts.note.retry = true;
      return null;
    }
    const r = outcome.result;
    const codeKey = String(r.code);
    this.#codeCounts[codeKey] = (this.#codeCounts[codeKey] ?? 0) + 1;
    const t = this.#live(target);
    if (t === undefined || t.generation !== sent.generation) {
      logger.info({ target, source, account, code: r.code }, "[budget-sync] 86 전에 대상 세대가 바뀜 — 결과를 버린다");
      return null;
    }
    const seq = r.budgetSync?.seq.toString();
    if (r.code === ADMIN_CODE.Ok) {
      logger.debug({ target, source, account, code: r.code, seq }, "[budget-sync] op 11 결과");
    } else {
      logger.warn(
        { target, source, account, code: r.code, codeName: ADMIN_CODE_NAME[r.code] ?? "UNKNOWN", seq, message: r.message },
        "[budget-sync] op 11 거부",
      );
    }
    const row = this.#effectiveRow(broker, accountNo) ?? null;
    const late = { enabledAt: sent.enabledAt }; // 늦은 86 — 보낸 뒤 다시 켠 행 · 사람 멈춤은 덮지 않는다(리뷰 WR-07)
    switch (r.code) {
      case ADMIN_CODE.Ok:
        if (r.budgetSync !== undefined) this.#remember86(target, t, key, r.budgetSync);
        return null;
      case ADMIN_CODE.BudgetSyncPosMismatch:
        if (r.budgetSync === undefined) return null;
        this.#remember86(target, t, key, r.budgetSync);
        return r.budgetSync.epoch === epoch ? r.budgetSync.seq : null;
      case ADMIN_CODE.BudgetSyncNoPosition:
        void this.#stop(broker, accountNo, row, { kind: "no_position", servers: [target] }, late);
        return null;
      case ADMIN_CODE.BudgetSyncSelfEpoch:
        void this.#stop(broker, accountNo, row, { kind: "same_epoch", servers: this.#registryOrder([source, target]) }, late);
        return null;
      case ADMIN_CODE.BudgetSyncNoJournal:
        if (opts.note !== undefined) opts.note.retry = true; // 그 대상만 기다렸다 다시(멈춤 아님 · 노트 relay 규칙 6 · 리뷰 WR-01)
        return null;
      case ADMIN_CODE.NoSuchAccount:
        t.dropped.add(key); // 다음 87 까지 그 대상의 그 계좌는 대상 아님
        return null;
      default:
        // 위치 설정(epoch 변경 · 45-06)의 code 1 은 그 작업만 쉰다 — 위치를 기억하지 않고 다음 깨움에서 다시(플랜 45-06 T1).
        if (opts.restOnBadOp === true && r.code === ADMIN_CODE.BadOp) {
          if (opts.note !== undefined) opts.note.retry = true;
          return null;
        }
        // 1 · 5 · 모르는 code — 의도된 영구 멈춤: 1 은 relay 가 형식 · 범위를 먼저 막으므로 오면 relay 결함, 5 · 모르는 code 는 사람이
        // 원인을 봐야 하는 신호라 자동 재시도하지 않는다(풀기 = 기준점 맞추기).
        logger.error({ target, source, account, code: r.code }, "[budget-sync] op 11 예상 밖 code — 그 계좌 동기화 멈춤");
        void this.#stop(broker, accountNo, row, { kind: "relay_error", servers: [target] }, late);
        return null;
    }
  }

  /** 86 위치 · 예수금 기억 — 지금 대상 상태(같은 세대)의 위치에 쓰고 예수금은 받은 차례와 함께 둔다. */
  #remember86(target: string, t: TargetState, key: string, sync: { epoch: string; seq: bigint; budgetKrw: bigint }): void {
    t.accounts.get(key)?.positions.set(sync.epoch, sync.seq);
    let m = this.#lastBudget.get(target);
    if (m === undefined) {
      m = new Map();
      this.#lastBudget.set(target, m);
    }
    m.set(key, { krw: Number(sync.budgetKrw), atMs: this.#now(), generation: t.generation, order: ++this.#order });
  }

  /**
   * 합산이 알려 준 출처 체결 지식(따라잡음 판정 바탕) — `exact` 는 (bound, …] 의 마지막 체결 seq, null 이면 그 epoch 의 마지막 체결이
   * `bound` 이하라는 뜻. 이벤트로 안 정확한 체결은 추정으로 덮지 않고, 추정은 더 낮은 추정으로만 내린다.
   */
  #learnFills(source: string, key: string, epoch: string, bound: bigint, exact: bigint | null): void {
    const src = this.#sourceOf(source);
    const cur = src.lastFill.get(key);
    if (exact !== null) {
      if (cur === undefined || cur.inferred === true || cur.epoch !== epoch || cur.seq < exact) src.lastFill.set(key, { epoch, seq: exact });
      return;
    }
    if (cur === undefined || (cur.inferred === true && cur.epoch === epoch && cur.seq > bound)) {
      src.lastFill.set(key, { epoch, seq: bound, inferred: true });
    }
  }

  /**
   * 합산 RPC 계좌번호 한 함수(게이트 ③ · 평소 합산 · epoch 변경 꼬리 — 리뷰 WR-08). 합산은 저널 행 `account_no` 와 문자열이 정확히
   * 같아야 행을 찾는다(다르면 0 행 — 게이트가 따라잡음으로 열리고 전진 · 꼬리가 체결을 건너뛴다). 그래서 ① 그 출처 저널에서 본 원문
   * ② 없으면(relay 재시작 뒤 그 계좌 체결을 아직 못 봄) 상태 표 행 문자열 — 행은 `dma_accounts` FK 라 계좌 마스터 원문과 같고,
   * 켜기 전 사전 확인 ③(`scripts/budget-sync-precheck.sh`)이 「저널 체결 문자열 = 마스터」 를 대조한다. 대상 서버 87 원문은 쓰지
   * 않는다 — 다른 서버의 표기라 그 대조 밖이다.
   */
  #sumAccountNo(source: string, key: string, rowAccountNo: string): string {
    return this.#sources.get(source)?.journalAccountNo.get(key) ?? rowAccountNo;
  }

  #isEnabled(serverKey: string): boolean {
    return this.#deps.registry.all().some((s) => s.key === serverKey && s.enabled);
  }

  /** 로그용 오류 문장 — 계좌번호 원문을 마스킹으로 바꾼다(T-19-14). */
  #scrub(err: unknown, ctx: JobCtx): string {
    let text = String(err);
    const raws = [ctx.accountNo, this.#sources.get(ctx.source)?.journalAccountNo.get(ctx.key)];
    for (const raw of raws) if (raw !== undefined && raw !== "") text = text.split(raw).join(maskAccountNo(raw));
    return text;
  }
}

/** 86 이 code 0 으로 왔는가(timeout · offline · 다른 code 는 아니다). */
function isOkResult(outcome: AdminCommandOutcome): outcome is Extract<AdminCommandOutcome, { kind: "result" }> {
  return outcome.kind === "result" && outcome.result.code === ADMIN_CODE.Ok;
}

function sameServers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}
