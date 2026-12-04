import {
  accountCostOf,
  budgetSyncKey,
  indexAccountCosts,
  normalizeAccountNo,
  type AdminAccountCost,
  type AdminAccountCostsRaw,
  type DmaBroker,
} from "./admin";
import { kstDateIso } from "./krxCalendar";
import { summarizeAccountCosts, type SummarizeAccountCostsInput } from "./order-endpoint";

/**
 * Phase 44 — 어드민 정산(`/admin/settlement`) 계약 · 순수 계산 한 벌(server · webapp 공용).
 *
 * 출처: 44-CONTEXT D-01(계좌 수익 = 예수금 − 넣은 돈) · D-03(예수금 = 어드민 계좌 메뉴와 같은 판정) · D-04(못 읽으면 마지막 읽은 값) ·
 * D-05 · D-07(거래 종류 네 가지뿐) · D-08(억 · 만 표기) · 목업 `.planning/sketches/033-admin-settlement-layout/a-real.html`.
 *
 * 단위: 목업은 **만원**, 이 파일은 **원**(D-09). 화면 표기는 아래 포매터 세 개로만 한다.
 * 시작값 · 경계 날짜 · 손익 보정 · 잔액 대조는 없다(D-02) — 넣은 돈은 거래 기록만으로, 수익은 예수금에서만 나온다.
 */

// ─────────────────────────────────────────────────────────────────────────────
// 상수 (R0)
// ─────────────────────────────────────────────────────────────────────────────

export type SettlementPerson = "H" | "G" | "J";

export const SETTLEMENT_PEOPLE: Readonly<Record<SettlementPerson, { name: string }>> = {
  H: { name: "김현중" },
  G: { name: "정근형" },
  J: { name: "심쥬니" },
};

export const SETTLEMENT_PERSON_ORDER: readonly SettlementPerson[] = ["H", "G", "J"];

export type SettlementAccKey = "kbG" | "kyH" | "kyG" | "kbH";
export type SettlementPoolId = "p1" | "p2";

export interface SettlementAccountDef {
  key: SettlementAccKey;
  label: string;
  /** 명의. */
  owner: SettlementPerson;
  pool: SettlementPoolId;
  broker: DmaBroker;
}

/** 계좌 4개(이 순서가 화면 순서). 계좌번호 대응은 DB `settlement_accounts` 가 쥔다. */
export const SETTLEMENT_ACCOUNTS: readonly SettlementAccountDef[] = [
  { key: "kbG", label: "KB 정근형", owner: "G", pool: "p1", broker: "KB" },
  { key: "kyH", label: "교보 김현중", owner: "H", pool: "p1", broker: "KYOBO" },
  { key: "kyG", label: "교보 정근형", owner: "G", pool: "p1", broker: "KYOBO" },
  { key: "kbH", label: "KB 김현중", owner: "H", pool: "p2", broker: "KB" },
];

export const SETTLEMENT_ACC_KEYS: readonly SettlementAccKey[] = SETTLEMENT_ACCOUNTS.map((a) => a.key);

export interface SettlementPoolDef {
  name: string;
  /** 사람별 몫(%) — 합 100. */
  ratio: Partial<Record<SettlementPerson, number>>;
  ratioLabel: string;
  /** 이 금액(원)을 넘는 수익부터 나눈다. */
  baseKrw?: number;
  /** 원금보장 — 손실을 먼저 떠안는 사람. */
  guard?: SettlementPerson;
}

export const SETTLEMENT_POOLS: Readonly<Record<SettlementPoolId, SettlementPoolDef>> = {
  p1: { name: "현중 · 근형", ratio: { H: 50, G: 50 }, ratioLabel: "5 : 5" },
  p2: {
    name: "쥬니",
    ratio: { J: 40, H: 30, G: 30 },
    ratioLabel: "4 : 3 : 3",
    baseKrw: 400_000_000,
    guard: "J",
  },
};

/** 거래 종류 — 이 네 가지뿐이다(D-05 · D-07). 손익을 손으로 더하는 종류 · 공동 비용 종류는 없다. */
export type SettlementKind = "withdraw_profit" | "withdraw_principal" | "contribute" | "move";

export const SETTLEMENT_KIND_LABEL: Readonly<Record<SettlementKind, string>> = {
  withdraw_profit: "수익 출금",
  withdraw_principal: "원금 회수",
  contribute: "출자",
  move: "계좌 옮김",
};

/** UI-SPEC ⑦ 종류 알약 순서. */
export const SETTLEMENT_KIND_ORDER: readonly SettlementKind[] = [
  "withdraw_profit",
  "withdraw_principal",
  "contribute",
  "move",
];

export type SettlementVia = "transfer" | "corp_service";

export const SETTLEMENT_VIA_LABEL: Readonly<Record<SettlementVia, string>> = {
  transfer: "계좌이체",
  corp_service: "법인 용역",
};

/** 음수 부호 — 하이픈이 아니라 U+2212(webapp `MINUS` 와 같은 글자). */
export const SETTLEMENT_MINUS = "−";

// ─────────────────────────────────────────────────────────────────────────────
// RPC `admin_settlement_raw()` 모양 — jsonb 키와 글자 그대로(pgTAP 이 키 집합을 잠근다)
// ─────────────────────────────────────────────────────────────────────────────

export interface SettlementRawServer {
  key: string;
  broker: DmaBroker;
  enabled: boolean;
  isOrderServer: boolean;
}

export interface SettlementRawAccount {
  accKey: SettlementAccKey;
  broker: DmaBroker;
  accountNo: string;
  name: string;
  /** DMA id 오름차순 · servers 는 레지스트리 순. */
  links: {
    dmaUserId: string;
    servers: { serverKey: string; state: "active" | "removing"; isOrder: boolean }[];
  }[];
}

/** 계좌별 마지막으로 읽은 예수금(D-04). */
export interface SettlementRawRead {
  accKey: SettlementAccKey;
  budgetKrw: number;
  source: "live" | "snapshot";
  serverKey: string | null;
  readAt: string;
}

/**
 * 예수금 반영을 못 한 이유 — unreachable 지금 값 모름 · below_one 목표 1원 미만 · no_server 보낼 서버 없음 · failed · timeout.
 *
 * Phase 45(D-07 ① · D-06 · 검토 Warning 3) — DB 는 자유 jsonb 라 마이그레이션 없음 · 기존 사유 · 기존 기록은 그대로 읽힌다:
 * - `sync_busy` — 게이트에 거절(방금 체결 · 전달 중) · 어느 서버에도 안 감 · 목표값 null.
 * - `sync_not_ready` — 게이트에 거절(체결 기록을 아직 확인 못 함) · 뜻과 다시 반영 계산은 `sync_busy` 와 같고 화면 사유 문장만 다르다.
 * - `partial` — 일부 서버만 받음 · `servers: { ok, missed }` 를 남긴다(D-07 ②).
 */
export type SettlementPendReason =
  | "unreachable"
  | "below_one"
  | "no_server"
  | "failed"
  | "timeout"
  | "sync_busy"
  | "sync_not_ready"
  | "partial";

/** 게이트에 거절되어 어느 서버에도 닿지 않은 미반영인가 — server 다시 반영(목표값 대조 없이 지금 값 ± 금액) · 웹 안내 줄이 같은 판정을 쓴다. */
export function isGateRejectedPend(reason: SettlementPendReason): boolean {
  return reason === "sync_busy" || reason === "sync_not_ready";
}

export interface SettlementPendEntry {
  deltaKrw: number;
  targetKrw: number | null;
  reason: SettlementPendReason;
  /** `partial` 일 때 받은 서버(ok) · 못 받은 서버(missed) 키 · 등록 순. 그 밖 사유에는 없다. */
  servers?: { ok: string[]; missed: string[] };
}

export type SettlementPend = Partial<Record<SettlementAccKey, SettlementPendEntry>>;

export interface SettlementLedgerRow {
  id: number;
  /** `YYYY-MM-DD`. */
  txDate: string;
  kind: SettlementKind;
  who: SettlementPerson | null;
  fromAcc: SettlementAccKey | null;
  toAcc: SettlementAccKey | null;
  via: SettlementVia | null;
  amountKrw: number;
  memo: string;
  settleId: number | null;
  reflect: boolean;
  pend: SettlementPend;
  seeded: boolean;
  createdBy: string | null;
  createdAt: string;
  editedBy: string | null;
  editedAt: string | null;
}

/** 정산 기록 안의 계좌 한 줄(그때의 값). */
export interface SettlementSnapshotAccount {
  accKey: SettlementAccKey;
  budgetKrw: number | null;
  putKrw: number;
  inKrw: number;
  outKrw: number;
  profitKrw: number | null;
  stale: boolean;
  readAt: string | null;
}

export interface SettlementSettleRow {
  id: number;
  pool: SettlementPoolId;
  profitKrw: number;
  shares: Partial<Record<SettlementPerson, number>>;
  snapshot: { accounts: SettlementSnapshotAccount[]; cumKrw: number; prevKrw: number };
  readAt: string;
  memo: string;
  createdBy: string;
  createdAt: string;
}

export interface SettlementRaw {
  accounts: SettlementRawAccount[];
  registry: SettlementRawServer[];
  reads: SettlementRawRead[];
  /** 지운 줄 제외 · id 오름차순. */
  ledger: SettlementLedgerRow[];
  /** 취소한 정산 제외 · id 내림차순. */
  settles: SettlementSettleRow[];
}

// ─────────────────────────────────────────────────────────────────────────────
// API 계약 — GET /api/admin/settlement 응답 · 쓰기 요청 · 응답
// ─────────────────────────────────────────────────────────────────────────────

/** known 방금 읽음 · stale 못 읽어 마지막 읽은 값 · unset 미설정(값 0 · 한 번도 못 읽음). */
export type SettlementAccountState = "known" | "stale" | "unset";

export interface SettlementAccountView {
  accKey: SettlementAccKey;
  label: string;
  owner: SettlementPerson;
  pool: SettlementPoolId;
  state: SettlementAccountState;
  /** unset 이면 null. */
  budgetKrw: number | null;
  readAt: string | null;
  /**
   * 다른 (사용자, 서버) 자리의 예수금이 다르다(known 일 때만). Phase 45(D-17): 동기화가 켜진 계좌는 relay 가 따라잡았다고 할 때만
   * 참이다 — 전달 중 수 초의 차이로 「서버마다 예수금이 다름」 줄을 띄우지 않는다.
   */
  mismatch: boolean;
  /**
   * 서버 간 예수금 동기화(Phase 45 · D-17 · D-19 · UI-SPEC ⑤ ⑦) — on 켜짐(값이 다름 포함) · off 켜지지 않음(시작 전 · 멈춤) ·
   * unknown 상태를 못 받음(켜지지 않은 계좌처럼 지금 규칙 그대로). 선택 칸(옛 픽스처 호환) — `buildSettlementAccounts` 는 늘 채운다.
   */
  sync?: "on" | "off" | "unknown";
  /** active 등록 서버(연결 사용자 합집합)가 2대 이상 — 「계좌 메뉴에서 기준점 맞추기 ›」 링크 조건(상태와 무관 · UI E8 error). */
  syncTarget?: boolean;
  /**
   * 이번 조회 때 relay 로 읽은 값의 출처 서버 키(Phase 45 · CR-51) — server `nowSourcesOfReads` 와 같은 값(값이 0 이라 unset 으로
   * 보이는 계좌 포함). 못 읽었으면 없다. 웹이 `partial` 항목을 server 와 같은 판정(출처 서버가 받았나)으로 보려고 싣는다.
   */
  source?: string;
}

export interface SettlementView {
  /** 서버가 값을 만든 시각 — 화면 시각 계산의 기준. */
  now: string;
  accounts: SettlementAccountView[];
  ledger: SettlementLedgerRow[];
  settles: SettlementSettleRow[];
}

export interface SettlementLedgerBody {
  txDate: string;
  kind: SettlementKind;
  who: SettlementPerson | null;
  fromAcc: SettlementAccKey | null;
  toAcc: SettlementAccKey | null;
  via: SettlementVia | null;
  amountKrw: number;
  memo: string;
  reflect: boolean;
}

export interface SettlementDeleteBody {
  reflect: boolean;
}

export interface SettlementSettleBody {
  pool: SettlementPoolId;
  outs: SettlementPerson[];
  memo: string;
  reflect: boolean;
  expectPrev: number | null;
}

export interface SettlementCancelBody {
  reflect: boolean;
}

export interface SettlementWriteResponse {
  ok: true;
  id?: number;
  pend: SettlementPend;
  unreverted?: SettlementAccKey[];
  message?: string;
  /**
   * 이번 요청에서 게이트에 거절된 계좌가 있고 그 code 가 `BUDGET_SYNC_BUSY`(방금 체결 · 전달 중)면 true — 웹 「다시 반영도 거절」
   * 문구 분기용(문장 대조 금지 · Phase 45).
   */
  syncBusy?: boolean;
  /** 같은 자리에서 code 가 `BUDGET_SYNC_NOT_READY`(체결 기록을 아직 확인 못 함)면 true. */
  syncNotReady?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// 예수금 선택(D-03) — 어드민 계좌 메뉴(webapp `summarizeLinkedCosts`)와 같은 판정
// ─────────────────────────────────────────────────────────────────────────────

export type SettlementBudgetPick =
  | {
      state: "known";
      budgetKrw: number;
      /** 출처 서버 키. */
      source: string;
      /** 출처 서버 값의 출처 — live = 67 · snapshot = 87. */
      budgetSource: AdminAccountCost["budgetSource"];
      mismatch: boolean;
    }
  | { state: "unknown" };

/**
 * 계좌 하나의 예수금 정본(D-03). 규칙은 webapp `summarizeLinkedCosts` 와 같다:
 *
 * - 자리 = 연결 사용자(RPC 가 DMA id 오름차순) × 그 사용자의 active 등록 서버. removing 은 자리가 아니다.
 * - 사용자마다 shared `summarizeAccountCosts`(유효 주문 서버 출처 · 67 live 우선 · 없으면 87)를 적용하고,
 *   그 판정이 known 인 **첫 사용자**의 출처 값이 정본이다. 아무도 모르면 unknown.
 * - 불일치 = 정본 자리를 뺀 값-아는 자리 중 예수금이 다른 것이 하나라도 있으면 true(같은 서버 · 다른 사용자도 자리다).
 */
export function settlementBudgetOf(
  account: SettlementRawAccount,
  registry: SettlementRawServer[],
  costs: AdminAccountCostsRaw | null,
): SettlementBudgetPick {
  const idx = indexAccountCosts(costs);
  const key = normalizeAccountNo(account.accountNo);
  const reg = registry.filter((r) => r.broker === account.broker);
  const defaultOrderServer = reg.find((r) => r.isOrderServer)?.key ?? null;

  const slots: { dmaUserId: string; serverKey: string; cost: AdminAccountCost | null }[] = [];
  let canon: { dmaUserId: string; serverKey: string; cost: AdminAccountCost } | null = null;

  for (const link of account.links) {
    const active = link.servers.filter((s) => s.state === "active");
    if (active.length === 0) continue;
    const costsBySrv: Record<string, AdminAccountCost | null> = {};
    for (const s of active) {
      const cost = accountCostOf(idx.get(s.serverKey)?.get(key), link.dmaUserId);
      costsBySrv[s.serverKey] = cost;
      slots.push({ dmaUserId: link.dmaUserId, serverKey: s.serverKey, cost });
    }
    if (canon !== null) continue;
    const view: SummarizeAccountCostsInput["account"] = {
      servers: link.servers.map((s) => ({ serverKey: s.serverKey, state: s.state })),
      orderServer: active.find((s) => s.isOrder)?.serverKey ?? null,
      defaultOrderServer,
      costs: costsBySrv,
    };
    const sum = summarizeAccountCosts({ account: view, registry: reg });
    if (sum.state === "known" && sum.source !== null) {
      const cost = costsBySrv[sum.source];
      if (cost) canon = { dmaUserId: link.dmaUserId, serverKey: sum.source, cost };
    }
  }

  if (canon === null) return { state: "unknown" };
  const c = canon;
  const mismatch = slots.some(
    (s) =>
      s.cost !== null &&
      !(s.dmaUserId === c.dmaUserId && s.serverKey === c.serverKey) &&
      s.cost.budgetKrw !== c.cost.budgetKrw,
  );
  return {
    state: "known",
    budgetKrw: c.cost.budgetKrw,
    source: c.serverKey,
    budgetSource: c.cost.budgetSource,
    mismatch,
  };
}

/**
 * 계좌 4개의 화면 값(D-03 · D-04) + 이번에 DB 에 남길 읽은 값.
 *
 * - raw 에 그 계좌가 없으면(계좌 대응 전) unset.
 * - relay 로 읽음(known) → reads 에 기록 · 값이 0 이면 unset(D-25 「미설정」 · readAt 은 지금) 아니면 known.
 *   음수(실현손익으로 깎인 실제 손실 상태)도 known 이다 — 「미설정」 으로 바꾸면 손실이 「설정 안 됨」 으로 보인다(IN-03).
 *   DB 기록은 라우트가 음수를 빼고 남긴다(`settlement_budget_reads` CHECK ≥ 0).
 * - 못 읽음 → DB 의 마지막 값 — 0 보다 크면 stale(그 값 · 그 시각) · 0 이면 unset(그 시각) · 없으면 unset(시각 없음).
 * - Phase 45(D-17 · D-19): `sync` = `costs.budgetSync` 가 없으면 unknown · 그 계좌 행이 없거나 모드가 on 이 아니면 off · on 이면 on.
 *   `mismatch` = 기존 판정 && (sync 가 on 이 아니거나 relay 가 따라잡았다고 함). `syncTarget` = 연결 사용자들의 active 등록 서버 합집합 ≥ 2.
 */
export function buildSettlementAccounts(
  raw: SettlementRaw,
  costs: AdminAccountCostsRaw | null,
  nowIso: string,
): { accounts: SettlementAccountView[]; reads: SettlementRawRead[] } {
  const reads: SettlementRawRead[] = [];
  const syncMap = costs?.budgetSync;
  const accounts = SETTLEMENT_ACCOUNTS.map((def): SettlementAccountView => {
    const acc = raw.accounts.find((a) => a.accKey === def.key);
    const syncKey = acc ? budgetSyncKey(acc.broker, acc.accountNo) : null;
    const syncState = syncKey !== null && syncMap ? syncMap[syncKey] : undefined;
    // IN-52 — server 가 모양 위반으로 버린 항목(`budgetSyncUnknown`)은 「켜지지 않음」 이 아니라 「모름」.
    const unreadable = syncKey !== null && (costs?.budgetSyncUnknown ?? []).includes(syncKey);
    const sync: NonNullable<SettlementAccountView["sync"]> =
      syncMap == null || unreadable ? "unknown" : syncState?.mode === "on" ? "on" : "off";
    const activeServers = new Set(
      (acc?.links ?? []).flatMap((l) => l.servers.filter((s) => s.state === "active").map((s) => s.serverKey)),
    );
    const base = { accKey: def.key, label: def.label, owner: def.owner, pool: def.pool, sync, syncTarget: activeServers.size >= 2 };
    if (!acc) return { ...base, state: "unset", budgetKrw: null, readAt: null, mismatch: false };

    const pick = settlementBudgetOf(acc, raw.registry, costs);
    if (pick.state === "known") {
      // 켜진 계좌는 따라잡았을 때만 「서버마다 예수금이 다름」(전달 중 수 초에는 뜨지 않는다 · D-17).
      const mismatch = pick.mismatch && (sync !== "on" || syncState?.caughtUp === true);
      reads.push({
        accKey: def.key,
        budgetKrw: pick.budgetKrw,
        source: pick.budgetSource,
        serverKey: pick.source,
        readAt: nowIso,
      });
      return pick.budgetKrw !== 0
        ? { ...base, state: "known", budgetKrw: pick.budgetKrw, readAt: nowIso, mismatch, source: pick.source }
        : { ...base, state: "unset", budgetKrw: null, readAt: nowIso, mismatch: false, source: pick.source };
    }

    const last = raw.reads.find((r) => r.accKey === def.key);
    if (!last) return { ...base, state: "unset", budgetKrw: null, readAt: null, mismatch: false };
    return last.budgetKrw > 0
      ? { ...base, state: "stale", budgetKrw: last.budgetKrw, readAt: last.readAt, mismatch: false }
      : { ...base, state: "unset", budgetKrw: null, readAt: last.readAt, mismatch: false };
  });
  return { accounts, reads };
}

// ─────────────────────────────────────────────────────────────────────────────
// 넣은 돈 · 계좌 표 행 (R1 ~ R3)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 넣은 돈(R1) — 들어온 돈(출자 · 옮겨 온 돈 = `toAcc` 가 그 계좌) − 나간 돈(수익 출금 · 원금 회수 · 옮겨 간 돈 = `fromAcc` 가 그 계좌).
 * 입력 ledger 는 지운 줄이 빠진 목록(RPC 가 뺀다).
 */
export function ledgerFlows(
  ledger: readonly SettlementLedgerRow[],
  acc: SettlementAccKey,
): { inKrw: number; outKrw: number; putKrw: number } {
  let inKrw = 0;
  let outKrw = 0;
  for (const t of ledger) {
    if (t.toAcc === acc) inKrw += t.amountKrw;
    if (t.fromAcc === acc) outKrw += t.amountKrw;
  }
  return { inKrw, outKrw, putKrw: inKrw - outKrw };
}

function poolDefs(pool: SettlementPoolId): readonly SettlementAccountDef[] {
  return SETTLEMENT_ACCOUNTS.filter((a) => a.pool === pool);
}

function budgetOf(accounts: readonly SettlementAccountView[], acc: SettlementAccKey): number | null {
  return accounts.find((a) => a.accKey === acc)?.budgetKrw ?? null;
}

/** 묶음의 계좌 표 행(목업 `accRows`) — 수익(R2) = 예수금이 null 이면 null 아니면 예수금 − 넣은 돈. */
export function poolAccountRows(
  pool: SettlementPoolId,
  accounts: readonly SettlementAccountView[],
  ledger: readonly SettlementLedgerRow[],
): SettlementSnapshotAccount[] {
  return poolDefs(pool).map((def) => {
    const view = accounts.find((a) => a.accKey === def.key);
    const budgetKrw = view?.budgetKrw ?? null;
    const f = ledgerFlows(ledger, def.key);
    return {
      accKey: def.key,
      budgetKrw,
      putKrw: f.putKrw,
      inKrw: f.inKrw,
      outKrw: f.outKrw,
      profitKrw: budgetKrw === null ? null : budgetKrw - f.putKrw,
      stale: view?.state === "stale",
      readAt: view?.readAt ?? null,
    };
  });
}

/** 묶음 계좌 전부 예수금을 안다(R3). */
export function poolOk(pool: SettlementPoolId, accounts: readonly SettlementAccountView[]): boolean {
  return poolDefs(pool).every((def) => budgetOf(accounts, def.key) !== null);
}

/** 묶음 누적 수익(R3) = Σ(예수금 − 넣은 돈) — 예수금 null 은 0 으로 더한다(목업 그대로 · 화면은 poolOk 로 가린다). */
export function cumProfit(
  pool: SettlementPoolId,
  accounts: readonly SettlementAccountView[],
  ledger: readonly SettlementLedgerRow[],
): number {
  let sum = 0;
  for (const def of poolDefs(pool)) sum += (budgetOf(accounts, def.key) ?? 0) - ledgerFlows(ledger, def.key).putKrw;
  return sum;
}

// ─────────────────────────────────────────────────────────────────────────────
// 정산 계산(R3 ~ R11 · R15) — 목업 settledSum · openProfit · dist · share · caps · person · hgOf · hgSum · nameVs · payAcc · outRows
//
// 목업과 달라진 점:
// - 몫은 0 쪽 버림(Math.trunc · R6) — 목업의 반올림 식은 4 : 3 : 3 에서 몫 합이 수익을 넘는다.
// - 원금은 그 묶음 칸에 없는 사람(현중 · 근형 묶음의 심쥬니)을 더하지 않는다(R7 — 목업은 숫자 아님 값).
// - 남겨 둔 돈은 저장된 정산 몫을 더한다(다시 계산하지 않는다 — D-01 Reversibility).
// - 바로 출금 금액은 만원 미만 버림이고 0 이면 줄을 만들지 않는다(R15).
// ─────────────────────────────────────────────────────────────────────────────

/** 정산 계산 입력 — GET /api/admin/settlement 응답(`SettlementView`)에서 바로 만든다. */
export interface SettlementCtx {
  accounts: SettlementAccountView[];
  /** 지운 줄 제외. */
  ledger: SettlementLedgerRow[];
  /** 취소한 정산 제외. */
  settles: SettlementSettleRow[];
}

/** 사람별 원금(R7) — 묶음마다 그 묶음 비율에 있는 사람 칸만. */
export type SettlementCaps = Record<SettlementPoolId, Partial<Record<SettlementPerson, number>>>;

const POOL_IDS: readonly SettlementPoolId[] = ["p1", "p2"];

function poolOfAcc(acc: SettlementAccKey): SettlementPoolId {
  return SETTLEMENT_ACCOUNTS.find((a) => a.key === acc)!.pool;
}

function ownerOfAcc(acc: SettlementAccKey): SettlementPerson {
  return SETTLEMENT_ACCOUNTS.find((a) => a.key === acc)!.owner;
}

/** 그 묶음 비율의 사람 순서(p1 H · G / p2 J · H · G). */
function poolMembers(pool: SettlementPoolId): SettlementPerson[] {
  return Object.keys(SETTLEMENT_POOLS[pool].ratio) as SettlementPerson[];
}

/** 취소 안 된 정산 수익의 합(R3) — 입력 settles 는 이미 취소 제외. */
export function settledSum(pool: SettlementPoolId, settles: readonly SettlementSettleRow[]): number {
  let sum = 0;
  for (const s of settles) if (s.pool === pool) sum += s.profitKrw;
  return sum;
}

/** 정산 전 수익(D-01 · 규칙 2) = 묶음 누적 수익 − 그 묶음 정산 수익의 합. */
export function openProfit(pool: SettlementPoolId, ctx: SettlementCtx): number {
  return cumProfit(pool, ctx.accounts, ctx.ledger) - settledSum(pool, ctx.settles);
}

/** 나눌 수익 — 원금 기준(`baseKrw`)이 있는 묶음은 0 이하면 0(회복할 때까지 이월 · D-06). */
export function distributable(pool: SettlementPoolId, ctx: SettlementCtx): number {
  const open = openProfit(pool, ctx);
  return SETTLEMENT_POOLS[pool].baseKrw !== undefined ? Math.max(0, open) : open;
}

/**
 * 원금 기준 묶음(쥬니)의 손실 이월 문장 「<기준>까지 X 남음」 의 기준(IN-02). 남은 금액 X = −정산 전 수익이므로:
 * - 정산한 적이 있으면 「지난 정산 수준」 — 정산 전 수익 = 누적 − 이미 정산한 수익이라 X 는 마지막 정산 뒤 수준까지의 거리다.
 * - 없으면 「원금 N」 — N = 그 묶음 계좌의 넣은 돈 합(X = 넣은 돈 − 예수금과 같은 기준). 처음 4억 그대로면 「원금 4억」.
 */
export function carryBasisLabel(pool: SettlementPoolId, ctx: Pick<SettlementCtx, "ledger" | "settles">): string {
  if (settledSum(pool, ctx.settles) > 0) return "지난 정산 수준";
  let put = 0;
  for (const def of poolDefs(pool)) put += ledgerFlows(ctx.ledger, def.key).putKrw;
  return `원금 ${formatEokMan(put)}`;
}

/** 이월 문장을 보일 금액인가 — 만으로 내린 값이 0 이면 「… 0만 남음」 대신 「나눌 수익이 없습니다」(44-11 결정 · 화면 · 시트 · server 공통). */
export function carryShown(carryKrw: number): boolean {
  return carryKrw > 0 && manOf(carryKrw) > 0;
}

/** 한 사람 몫(R6) = trunc(수익 × 비율 / 100) — 원 미만 0 쪽 버림 · 비율에 없으면 0. */
export function shareOf(pool: SettlementPoolId, profitKrw: number, person: SettlementPerson): number {
  const ratio = SETTLEMENT_POOLS[pool].ratio[person];
  if (ratio === undefined) return 0;
  return Math.trunc((profitKrw * ratio) / 100);
}

/** 정산 몫 한 벌 — 정산 수익 = 몫의 합(끝전 1 ~ 2원은 정산 전 수익에 남는다 · D-09). */
export function settleShares(
  pool: SettlementPoolId,
  distKrw: number,
): { shares: Partial<Record<SettlementPerson, number>>; profitKrw: number } {
  const shares: Partial<Record<SettlementPerson, number>> = {};
  let profitKrw = 0;
  for (const p of poolMembers(pool)) {
    const v = shareOf(pool, distKrw, p);
    shares[p] = v;
    profitKrw += v;
  }
  return { shares, profitKrw };
}

/**
 * 사람별 원금(R7 · 목업 `caps`).
 * 출자 = 받은 계좌 묶음 + · 원금 회수 = 뺀 계좌 묶음 − · 계좌 옮김이 묶음을 넘으면 김현중 · 정근형 각 금액 / 2 를 보낸 묶음에서 빼고 받은 묶음에 더한다.
 * 그 묶음 칸에 없는 사람은 더하지 않는다(DB CHECK 가 막지만 계산도 방어).
 */
export function principalCaps(ledger: readonly SettlementLedgerRow[]): SettlementCaps {
  const caps = {} as SettlementCaps;
  for (const pool of POOL_IDS) {
    caps[pool] = {};
    for (const p of poolMembers(pool)) caps[pool][p] = 0;
  }
  const add = (pool: SettlementPoolId, p: SettlementPerson, v: number) => {
    const cur = caps[pool][p];
    if (cur !== undefined) caps[pool][p] = cur + v;
  };
  for (const t of ledger) {
    if (t.kind === "contribute") {
      if (t.toAcc && t.who) add(poolOfAcc(t.toAcc), t.who, t.amountKrw);
    } else if (t.kind === "withdraw_principal") {
      if (t.fromAcc && t.who) add(poolOfAcc(t.fromAcc), t.who, -t.amountKrw);
    } else if (t.kind === "move") {
      if (!t.fromAcc || !t.toAcc) continue;
      const a = poolOfAcc(t.fromAcc);
      const b = poolOfAcc(t.toAcc);
      if (a === b) continue;
      for (const p of ["H", "G"] as const) {
        add(a, p, -t.amountKrw / 2);
        add(b, p, t.amountKrw / 2);
      }
    }
  }
  return caps;
}

export interface PersonSummary {
  /** 남겨 둔 돈 = 정산 몫 합 − 수익 출금 합. */
  dueKrw: number;
  /** 몫이 있는 묶음마다 정산 전 몫 — 그 묶음 예수금 미설정이면 null. */
  open: Partial<Record<SettlementPoolId, number | null>>;
  openSum: number;
  /** 원금 칸이 있는 묶음마다 원금. */
  cap: Partial<Record<SettlementPoolId, number>>;
  capSum: number;
  /** 원금보장 묶음의 손실 몫(D-06). */
  lossKrw: number;
  /** 예수금 미설정 계좌가 낀 묶음에 몫이 있다(D-25 · 화면 「—」). */
  unk: boolean;
  totalKrw: number;
  /** 지금 몫 전체 = 원금 + 남겨 둔 돈 + 정산 전 몫 − 손실. */
  stakeKrw: number;
}

/** 사람 한 명의 정산 요약(R8 · 목업 `person`). */
export function personSummary(person: SettlementPerson, ctx: SettlementCtx): PersonSummary {
  const caps = principalCaps(ctx.ledger);

  let settled = 0;
  for (const s of ctx.settles) settled += s.shares[person] ?? 0;
  let taken = 0;
  for (const t of ctx.ledger) if (t.kind === "withdraw_profit" && t.who === person) taken += t.amountKrw;
  const dueKrw = settled - taken;

  const open: PersonSummary["open"] = {};
  const cap: PersonSummary["cap"] = {};
  let unk = false;
  let openSum = 0;
  let capSum = 0;
  let lossKrw = 0;
  for (const pool of POOL_IDS) {
    const def = SETTLEMENT_POOLS[pool];
    const ok = poolOk(pool, ctx.accounts);
    if (def.ratio[person] !== undefined) {
      if (ok) {
        const v = shareOf(pool, distributable(pool, ctx), person);
        open[pool] = v;
        openSum += v;
      } else {
        open[pool] = null;
        unk = true;
      }
    }
    const c = caps[pool][person];
    if (c !== undefined) {
      cap[pool] = c;
      capSum += c;
      // 원금보장: 손실은 guard 가 자기 원금까지 혼자 지고, 넘는 부분만 나머지가 똑같이 나눈다(D-06).
      if (def.guard !== undefined && ok) {
        const L = Math.max(0, -openProfit(pool, ctx));
        const own = Math.min(L, Math.max(0, caps[pool][def.guard] ?? 0));
        const slots = Object.keys(caps[pool]).length;
        lossKrw += person === def.guard ? own : Math.trunc((L - own) / (slots - 1));
      }
    }
  }

  const totalKrw = dueKrw + openSum;
  return { dueKrw, open, openSum, cap, capSum, lossKrw, unk, totalKrw, stakeKrw: capSum + dueKrw + openSum - lossKrw };
}

/**
 * 김현중 ↔ 정근형 사이에 명의가 바뀐 돈(R9 · 목업 `hgOf`).
 * 출자 = 넣은 사람 → 받은 계좌 명의 · 계좌 옮김 = 보낸 계좌 명의 → 받은 계좌 명의 · 수익 출금 · 원금 회수 = 뺀 계좌 명의 → 받는 사람.
 * 같은 사람이거나 심쥬니가 끼면 null. corp = 법인 용역(개인 이체가 아니다).
 */
export function hgOf(
  row: Pick<SettlementLedgerRow, "kind" | "who" | "fromAcc" | "toAcc" | "via">,
): { from: "H" | "G"; to: "H" | "G"; corp: boolean } | null {
  let from: SettlementPerson | null;
  let to: SettlementPerson | null;
  if (row.kind === "contribute") {
    from = row.who;
    to = row.toAcc ? ownerOfAcc(row.toAcc) : null;
  } else if (row.kind === "move") {
    from = row.fromAcc ? ownerOfAcc(row.fromAcc) : null;
    to = row.toAcc ? ownerOfAcc(row.toAcc) : null;
  } else {
    from = row.fromAcc ? ownerOfAcc(row.fromAcc) : null;
    to = row.who;
  }
  if (from === null || to === null || from === to || from === "J" || to === "J") return null;
  return { from, to, corp: row.via === "corp_service" };
}

export interface HgSummary {
  /** 김현중 → 정근형 개인 이체 합 · 건수. */
  hgKrw: number;
  hgCount: number;
  /** 정근형 → 김현중 개인 이체 합 · 건수. */
  ghKrw: number;
  ghCount: number;
  /** 법인 용역(방향 무관) 합 · 건수 — 개인 이체 합에서 뺀다. */
  corpKrw: number;
  corpCount: number;
}

/** 계좌이체 누적(R9 · 목업 `hgSum`). */
export function hgSum(ledger: readonly SettlementLedgerRow[]): HgSummary {
  const r: HgSummary = { hgKrw: 0, hgCount: 0, ghKrw: 0, ghCount: 0, corpKrw: 0, corpCount: 0 };
  for (const t of ledger) {
    const x = hgOf(t);
    if (!x) continue;
    if (x.corp) {
      r.corpKrw += t.amountKrw;
      r.corpCount += 1;
    } else if (x.from === "H") {
      r.hgKrw += t.amountKrw;
      r.hgCount += 1;
    } else {
      r.ghKrw += t.amountKrw;
      r.ghCount += 1;
    }
  }
  return r;
}

export interface NameVs {
  /** 명의 계좌 예수금 합(미설정은 더하지 않는다). */
  balKrw: { H: number; G: number };
  /** 그 명의 계좌 중 미설정이 있다. */
  unkBal: { H: boolean; G: boolean };
  people: Record<SettlementPerson, PersonSummary>;
  unk: boolean;
  /** 정근형 지금 몫 전체 − 정근형 명의 예수금 — 양수면 김현중 명의 계좌에 정근형 몫 x(김현중 → 정근형). */
  xKrw: number;
}

/** 명의 대 몫(R10 · 규칙 6 · 목업 `nameVs`). */
export function nameVs(ctx: SettlementCtx): NameVs {
  const balKrw = { H: 0, G: 0 };
  const unkBal = { H: false, G: false };
  for (const def of SETTLEMENT_ACCOUNTS) {
    if (def.owner === "J") continue;
    const v = budgetOf(ctx.accounts, def.key);
    if (v === null) unkBal[def.owner] = true;
    else balKrw[def.owner] += v;
  }
  const people = {
    H: personSummary("H", ctx),
    G: personSummary("G", ctx),
    J: personSummary("J", ctx),
  };
  return {
    balKrw,
    unkBal,
    people,
    unk: unkBal.H || unkBal.G || people.H.unk || people.G.unk,
    xKrw: people.G.stakeKrw - balKrw.G,
  };
}

/** 「바로 출금」 을 뺄 계좌(R11 · D-15) — 묶음 계좌를 예수금 내림차순(미설정 0)으로 줄 세운 뒤 본인 명의 첫 계좌, 없으면 첫 계좌. */
export function payAccount(
  pool: SettlementPoolId,
  person: SettlementPerson,
  accounts: readonly SettlementAccountView[],
): SettlementAccKey {
  const xs = poolDefs(pool)
    .slice()
    .sort((a, b) => (budgetOf(accounts, b.key) ?? 0) - (budgetOf(accounts, a.key) ?? 0));
  return (xs.find((a) => a.owner === person) ?? xs[0]!).key;
}

/** 바로 출금 금액(R15) — 몫에서 만원 미만을 버린 값 · 0 이하는 0. */
export function withdrawAmount(shareKrw: number): number {
  if (!(shareKrw > 0)) return 0;
  return Math.floor(shareKrw / 10_000) * 10_000;
}

/** 확정할 수 없는 이유 — unset 예수금 미설정 · carry 쥬니 손실 이월 · none 나눌 수익 없음(UI-SPEC ⑧). */
export type SettlePlanBlock = "unset" | "carry" | "none";

export interface SettlePlan {
  can: boolean;
  block: SettlePlanBlock | null;
  /** 정산 전 수익 — unset 이면 null. */
  openKrw: number | null;
  distKrw: number;
  /** carry 일 때 원금 기준까지 남은 금액. */
  carryKrw: number;
  shares: Partial<Record<SettlementPerson, number>>;
  /** 정산 수익 = 몫의 합. */
  profitKrw: number;
  /** 바로 출금 줄(그 묶음 비율 순서 · 금액 0 인 줄 없음). */
  outs: { who: SettlementPerson; fromAcc: SettlementAccKey; amountKrw: number }[];
}

/**
 * 정산 계획(D-16 · D-17 · 목업 `settle-ok` · `outRows`) — server 확정과 webapp 정산 시트가 같은 함수를 쓴다.
 * outs = 「바로 출금」 을 고른 사람(그 묶음 비율에 없는 사람은 무시).
 */
export function settlePlan(pool: SettlementPoolId, ctx: SettlementCtx, outs: readonly SettlementPerson[]): SettlePlan {
  const blocked = (block: SettlePlanBlock, openKrw: number | null, distKrw: number, carryKrw: number): SettlePlan => ({
    can: false,
    block,
    openKrw,
    distKrw,
    carryKrw,
    shares: {},
    profitKrw: 0,
    outs: [],
  });
  if (!poolOk(pool, ctx.accounts)) return blocked("unset", null, 0, 0);
  const open = openProfit(pool, ctx);
  const distKrw = distributable(pool, ctx);
  if (SETTLEMENT_POOLS[pool].baseKrw !== undefined && open <= 0) return blocked("carry", open, distKrw, -open);
  if (distKrw <= 0) return blocked("none", open, distKrw, 0);

  const { shares, profitKrw } = settleShares(pool, distKrw);
  const rows: SettlePlan["outs"] = [];
  for (const p of poolMembers(pool)) {
    if (!outs.includes(p)) continue;
    const amountKrw = withdrawAmount(shares[p] ?? 0);
    if (amountKrw === 0) continue;
    rows.push({ who: p, fromAcc: payAccount(pool, p, ctx.accounts), amountKrw });
  }
  return { can: true, block: null, openKrw: open, distKrw, carryKrw: 0, shares, profitKrw, outs: rows };
}

/**
 * 사람-묶음 규칙(D-29) — 출자 · 원금 회수는 그 계좌 묶음 비율에 있는 사람만(현중 · 근형 묶음의 심쥬니 불가).
 * 계좌 옮김 · 수익 출금은 늘 true. 출자 · 원금 회수인데 사람이 아직 없으면(null) false.
 */
export function personAllowedFor(
  kind: SettlementKind,
  accKey: SettlementAccKey,
  person: SettlementPerson | null,
): boolean {
  if (kind !== "contribute" && kind !== "withdraw_principal") return true;
  if (person === null) return false;
  return SETTLEMENT_POOLS[poolOfAcc(accKey)].ratio[person] !== undefined;
}

/** 거래 줄 화면 순서(목업 `ledgerList`) — 날짜 내림차순 · 같은 날은 id 내림차순(나중에 적은 줄이 위). 새 배열. */
export function sortLedgerRows<T extends Pick<SettlementLedgerRow, "id" | "txDate">>(ledger: readonly T[]): T[] {
  return ledger.slice().sort((a, b) => {
    if (a.txDate !== b.txDate) return a.txDate < b.txDate ? 1 : -1;
    return b.id - a.id;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 예수금 반영 증감(R12 ~ R14 · D-10 · D-19 · D-23 · D-26) — 목업 eff · applied · diff · addMap
// server 반영(거래 저장 · 고치기 · 지우기 · 정산 확정 · 취소)과 webapp 미리 보기가 같은 함수를 쓴다.
// ─────────────────────────────────────────────────────────────────────────────

/** 계좌별 예수금 증감(원). 0 인 계좌는 넣지 않는다. */
export type SettlementEffect = Partial<Record<SettlementAccKey, number>>;

/** 거래가 예수금에 주는 증감(R12 · 목업 `eff`) — 출자 = 받은 계좌 + · 수익 출금 · 원금 회수 = 뺀 계좌 − · 계좌 옮김 = 보낸 계좌 − · 받은 계좌 +. */
export function reflectEffect(
  row: Pick<SettlementLedgerBody, "kind" | "fromAcc" | "toAcc" | "amountKrw">,
): SettlementEffect {
  const e: SettlementEffect = {};
  if (row.kind === "contribute") {
    if (row.toAcc) e[row.toAcc] = row.amountKrw;
  } else if (row.kind === "move") {
    if (row.fromAcc && row.toAcc && row.fromAcc !== row.toAcc) {
      e[row.fromAcc] = -row.amountKrw;
      e[row.toAcc] = row.amountKrw;
    }
  } else if (row.fromAcc) {
    e[row.fromAcc] = -row.amountKrw;
  }
  return e;
}

/**
 * 그 거래로 지금 예수금에 실제 들어가 있는 증감(R13 · 목업 `applied`) — 반영한 거래의 증감 − 못 보낸 증감(`pend[acc].deltaKrw`).
 * 0 인 계좌는 결과에서 뺀다 — 「반영했던 것이 있나」(D-23 상자 표시)는 결과 키가 하나라도 있는지로 판정한다.
 */
export function appliedEffect(
  row: Pick<SettlementLedgerRow, "kind" | "fromAcc" | "toAcc" | "amountKrw" | "reflect" | "pend"> | null,
): SettlementEffect {
  const m: SettlementEffect = {};
  if (!row || !row.reflect) return m;
  const e = reflectEffect(row);
  for (const acc of SETTLEMENT_ACC_KEYS) {
    const v = (e[acc] ?? 0) - (row.pend[acc]?.deltaKrw ?? 0);
    if (v !== 0) m[acc] = v;
  }
  return m;
}

/** 예수금을 cur → want 로 맞출 때 계좌별로 보낼 차이(R14 · 목업 `diff`) — 새 값 − 지금 값 · 0 이 아닌 계좌만. */
export function effectDiff(cur: SettlementEffect, want: SettlementEffect): SettlementEffect {
  const m: SettlementEffect = {};
  for (const acc of SETTLEMENT_ACC_KEYS) {
    const v = (want[acc] ?? 0) - (cur[acc] ?? 0);
    if (v !== 0) m[acc] = v;
  }
  return m;
}

/** 증감 여러 벌의 계좌별 합(목업 `addMap`) — 정산 바로 출금 여러 줄 · 취소 되돌림. 합이 0 인 계좌는 뺀다. */
export function addEffects(list: readonly SettlementEffect[]): SettlementEffect {
  const m: SettlementEffect = {};
  for (const acc of SETTLEMENT_ACC_KEYS) {
    let v = 0;
    for (const x of list) v += x[acc] ?? 0;
    if (v !== 0) m[acc] = v;
  }
  return m;
}

/** 못 보낸 항목이 있는 계좌 키(SETTLEMENT_ACCOUNTS 순서 · 목업 `hasPend`). */
export function pendAccKeys(pend: SettlementPend): SettlementAccKey[] {
  return SETTLEMENT_ACC_KEYS.filter((acc) => pend[acc] !== undefined && pend[acc] !== null);
}

/** 계좌별 지금 예수금(원) — 목표값 대조(Pitfall 2)의 「지금 값」. 지금 읽지 못한 계좌는 키가 없다. */
export type SettlementNowBudgets = Partial<Record<SettlementAccKey, number>>;

/** server — 이번 요청에서 relay 로 읽은 값(0 포함)만. DB 의 마지막 값(stale)은 넣지 않는다. */
export function nowBudgetsOfReads(reads: readonly Pick<SettlementRawRead, "accKey" | "budgetKrw">[]): SettlementNowBudgets {
  const now: SettlementNowBudgets = {};
  for (const r of reads) now[r.accKey] = r.budgetKrw;
  return now;
}

/** 계좌별 이번 읽기의 출처 서버 키(Phase 45 · 부분 반영 판정 입력). 출처를 모르는 계좌는 키가 없다. */
export type SettlementNowSources = Partial<Record<SettlementAccKey, string>>;

/** server — 이번 요청에서 relay 로 읽은 값의 출처 서버. `serverKey` 가 문자열인 읽기만(null 은 뺀다). */
export function nowSourcesOfReads(reads: readonly Pick<SettlementRawRead, "accKey" | "serverKey">[]): SettlementNowSources {
  const out: SettlementNowSources = {};
  for (const r of reads) if (typeof r.serverKey === "string") out[r.accKey] = r.serverKey;
  return out;
}

/** webapp — 화면 응답에서 이번 조회 때 읽은(known) 계좌만. 못 읽어 마지막 값을 보이는(stale) 계좌는 넣지 않는다. */
export function nowBudgetsOfAccounts(accounts: readonly SettlementAccountView[]): SettlementNowBudgets {
  const now: SettlementNowBudgets = {};
  for (const a of accounts) if (a.state === "known" && a.budgetKrw !== null) now[a.accKey] = a.budgetKrw;
  return now;
}

/**
 * webapp — 화면 응답에서 이번 조회 때 읽은 값의 출처 서버(Phase 45 · CR-51). server `nowSourcesOfReads` 와 같은 값이라, 웹이
 * `partial` 항목을 server 와 같은 판정으로 본다(목표값 대조로 떨어지지 않게). `source` 가 없는 계좌는 넣지 않는다.
 */
export function nowSourcesOfAccounts(accounts: readonly SettlementAccountView[]): SettlementNowSources {
  const out: SettlementNowSources = {};
  for (const a of accounts) if (typeof a.source === "string") out[a.accKey] = a.source;
  return out;
}

/** 줄 pend 에 `partial`(일부 서버만 받음) 항목이 하나라도 있나 — 웹이 지우기 · 정산 취소의 반영 상자를 늘 보이는 방어선(CR-51). */
export function hasPartialPend(rows: readonly Pick<SettlementLedgerRow, "pend">[]): boolean {
  return rows.some((r) => pendAccKeys(r.pend).some((acc) => r.pend[acc]?.reason === "partial"));
}

/** 목표값 대조 결과. */
export interface SettlementPendReconcile {
  /** 들어간 것으로 판정한 계좌를 뺀 pend — 아직 안 들어갔거나 들어갔는지 모르는 항목이 남는다. */
  pend: SettlementPend;
  /** 지금 값 = 기록된 목표값 — 앞 시도가 실제로 들어간 계좌(pend 에서 뺐다). */
  landed: SettlementAccKey[];
  /** 보냈지만(목표값 있음) 지금 값을 못 읽어 들어갔는지 모르는 계좌(pend 에 남겨 둔다). */
  unknown: SettlementAccKey[];
}

/**
 * 목표값 대조(Pitfall 2 · CR-01) — op 6 은 「값 설정」 이라 timeout · 결과 기록 실패는 「들어갔는지 모름」 이다. 저장 때 남긴
 * 목표값(`targetKrw`)과 지금 값이 같으면 실제로 들어간 것으로 보고 pend 에서 뺀다. 목표값이 없는 항목(보내지 않음 — 못 읽음 ·
 * 1원 미만 · 서버 없음)은 늘 안 들어간 것이다. 다시 반영 · 고치기 · 지우기 · 정산 취소가 모두 이 한 판정을 쓴다.
 *
 * Phase 45(D-07 ① ② ③) — 네 소비처(다시 반영 · 고치기 · 지우기 · 정산 취소)가 같은 선택 인자 `sources` 를 넘긴다:
 * - 게이트 거절(`sync_busy` · `sync_not_ready`)은 어느 서버에도 안 갔으므로 늘 안 들어간 것이다(`sources` 와 무관).
 * - `partial` 이고 `sources` 가 주어지면 **기록된 사실로** 판정한다 — 이번 읽기의 출처 서버가 `servers.ok` 에 있으면 들어감 ·
 *   `missed` 에 있으면 안 들어감 · 출처를 모르거나 어디에도 없거나 기록이 없으면 모름(남김). 체결로 값이 움직여도 흔들리지 않는다.
 * - `sources` 를 안 주면 지금처럼 목표값 대조. `partial` 이 아닌 항목(목표값 있는 `failed` · `timeout` = 「보냈는데 결과 기록만
 *   실패」 포함)은 Phase 44 규칙 그대로다(D-07 ③).
 * 다시 반영은 `partial` 을 이 판정 전에 따로 뺀다(45-08 `retryPartial` — 못 받은 서버에만 받은 서버 값을 맞춘다).
 */
export function reconcilePend(
  pend: SettlementPend,
  now: SettlementNowBudgets,
  sources?: SettlementNowSources,
): SettlementPendReconcile {
  const out: SettlementPend = {};
  const landed: SettlementAccKey[] = [];
  const unknown: SettlementAccKey[] = [];
  for (const acc of pendAccKeys(pend)) {
    const e = pend[acc]!;
    if (isGateRejectedPend(e.reason)) {
      out[acc] = e;
      continue;
    }
    if (e.reason === "partial" && sources !== undefined) {
      const src = sources[acc];
      if (src !== undefined && e.servers?.ok.includes(src)) {
        landed.push(acc);
        continue;
      }
      if (src === undefined || !e.servers?.missed.includes(src)) unknown.push(acc);
      out[acc] = e;
      continue;
    }
    if (e.targetKrw !== null) {
      const v = now[acc];
      if (v === undefined) unknown.push(acc);
      else if (v === e.targetKrw) {
        landed.push(acc);
        continue;
      }
    }
    out[acc] = e;
  }
  return { pend: out, landed, unknown };
}

/**
 * 목표값 대조를 거친 `appliedEffect` — 그 거래로 지금 예수금에 들어가 있는 증감. 들어간 것으로 판정한 계좌는 「들어감」 으로 센다.
 * `unknownApplied` 가 true 면 들어갔는지 모르는 계좌도 「들어갔을 수 있음」 으로 센다 — 지우기 · 정산 취소는 그 계좌를 되돌림에
 * 넣어 「읽지 못해 되돌릴 수 없어요」(D-30)로 막고, 확인 창은 반영 상자를 보인다. 고치기 · 미리 보기는 false(기본).
 * `sources`(Phase 45)는 `reconcilePend` 에 그대로 넘긴다 — `partial` 항목을 출처 서버로 판정한다.
 */
export function appliedEffectAt(
  row: Pick<SettlementLedgerRow, "kind" | "fromAcc" | "toAcc" | "amountKrw" | "reflect" | "pend"> | null,
  now: SettlementNowBudgets,
  opts: { unknownApplied?: boolean; sources?: SettlementNowSources } = {},
): SettlementEffect {
  if (!row) return {};
  const r = reconcilePend(row.pend, now, opts.sources);
  let pend = r.pend;
  if (opts.unknownApplied && r.unknown.length > 0) {
    pend = { ...pend };
    for (const acc of r.unknown) delete pend[acc];
  }
  return appliedEffect({ ...row, pend });
}

/** 받은 서버에만 남은 부분 반영 한 계좌(`strandedPartials` 결과). */
export interface SettlementStrandedPartial {
  /** 받은 서버에 들어가 있는 증감 합(줄들의 `partial` 항목 `deltaKrw` 합 · 되돌릴 때는 이 값을 뺀다). */
  deltaKrw: number;
  /** 받은 서버 — 줄마다 기록한 `servers.ok` 의 교집합(기록 순). 줄끼리 엇갈려 비면 빈 배열. */
  ok: string[];
  /** 그 증감을 가진 줄(줄별 `deltaKrw`) — 정산 취소가 줄마다 남은 것을 나눠 적는다. */
  rows: { id: number; deltaKrw: number }[];
}

/**
 * 받은 서버에만 남은 부분 반영(Phase 45 · WR-51) — 지우기 · 정산 취소에서 `partial` 항목의 이번 읽기 출처 서버가 못 받은 서버
 * (`servers.missed`)라 「안 들어감」 으로 판정됐고, 그 계좌의 줄 전체 되돌림(`covered`)이 0 이라 어느 서버에도 쓰지 않는 계좌.
 * 받은 서버(ok)에는 그 증감이 들어가 있으므로 그대로 두면 지운 거래의 돈이 받은 서버 예수금에 남는다 — server 는 받은 서버에만
 * 되돌리고(`only: ok`), 웹은 그 되돌림을 미리 보기에 보인다.
 * `covered` 가 0 이 아닌 계좌는 되돌림이 그 계좌의 모든 서버에 같은 값을 쓰므로 받은 서버도 함께 맞춰진다 — 여기에 넣지 않는다.
 * 출처를 모르는 계좌는 `reconcilePend` 가 「모름」 으로 두어 되돌림(covered)에 들어가므로 여기에 오지 않는다.
 */
export function strandedPartials(
  rows: readonly Pick<SettlementLedgerRow, "id" | "reflect" | "pend">[],
  sources: SettlementNowSources,
  covered: SettlementEffect,
): Partial<Record<SettlementAccKey, SettlementStrandedPartial>> {
  const out: Partial<Record<SettlementAccKey, SettlementStrandedPartial>> = {};
  for (const r of rows) {
    if (!r.reflect) continue;
    for (const acc of pendAccKeys(r.pend)) {
      const e = r.pend[acc]!;
      if (e.reason !== "partial" || e.deltaKrw === 0 || (covered[acc] ?? 0) !== 0) continue;
      const src = sources[acc];
      if (src === undefined || !e.servers?.missed.includes(src)) continue;
      const okOfRow = e.servers.ok;
      const cur = out[acc];
      out[acc] = cur
        ? {
            deltaKrw: cur.deltaKrw + e.deltaKrw,
            ok: cur.ok.filter((k) => okOfRow.includes(k)),
            rows: [...cur.rows, { id: r.id, deltaKrw: e.deltaKrw }],
          }
        : { deltaKrw: e.deltaKrw, ok: [...okOfRow], rows: [{ id: r.id, deltaKrw: e.deltaKrw }] };
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// 표기(D-08 · UI-SPEC 「숫자 · 날짜 표기 계약」) — 입력은 원
// ─────────────────────────────────────────────────────────────────────────────

/** 만 미만 버림 뒤의 만 단위 절댓값. */
function manOf(krw: number): number {
  return Math.floor(Math.abs(krw) / 10_000);
}

function eokManOfMan(n: number): string {
  const e = Math.floor(n / 10_000);
  const m = n % 10_000;
  if (e > 0) return m > 0 ? `${e}억 ${m.toLocaleString("ko-KR")}만` : `${e}억`;
  return `${m.toLocaleString("ko-KR")}만`;
}

/** 부호 없음(목업 `won`) — 924,500,000 → 「9억 2,450만」 · 9,999 → 「0만」. */
export function formatEokMan(krw: number): string {
  return eokManOfMan(manOf(krw));
}

/** 음수만 −(목업 `fm`) — 만으로 내린 값이 0 이면 「0」. */
export function formatEokManMinus(krw: number): string {
  const n = manOf(krw);
  if (n === 0) return "0";
  return (krw < 0 ? SETTLEMENT_MINUS : "") + eokManOfMan(n);
}

/** + / −(목업 `sg`) — 만으로 내린 값이 0 이면 「0」(부호 · 색 없음). */
export function formatEokManSigned(krw: number): string {
  const n = manOf(krw);
  if (n === 0) return "0";
  return (krw > 0 ? "+" : SETTLEMENT_MINUS) + eokManOfMan(n);
}

/** 방향색 — 글자와 같은 판정(만으로 내린 값이 0 이면 색 없음). */
export function profitTone(krw: number): "up" | "down" | null {
  if (manOf(krw) === 0) return null;
  return krw > 0 ? "up" : "down";
}

// ─────────────────────────────────────────────────────────────────────────────
// 날짜 · 시각 라벨(KST · 24시) — `+9h → getUTC*`(krxCalendar.ts 와 같은 방식)
// ─────────────────────────────────────────────────────────────────────────────

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function kstParts(iso: string): { y: number; mo: number; d: number; hh: string; mm: string; date: string } {
  const t = new Date(iso);
  const k = new Date(t.getTime() + KST_OFFSET_MS);
  return {
    y: k.getUTCFullYear(),
    mo: k.getUTCMonth() + 1,
    d: k.getUTCDate(),
    hh: String(k.getUTCHours()).padStart(2, "0"),
    mm: String(k.getUTCMinutes()).padStart(2, "0"),
    date: kstDateIso(t),
  };
}

/** 거래 날짜(`YYYY-MM-DD`) — 올해(KST) 「M/D」 · 올해가 아닌 해의 12/31 「YY년 말」 · 그 밖 다른 해 「YY/M/D」. */
export function settlementDateLabel(isoDate: string, nowIso: string): string {
  const y = Number(isoDate.slice(0, 4));
  const mo = Number(isoDate.slice(5, 7));
  const d = Number(isoDate.slice(8, 10));
  if (y === kstParts(nowIso).y) return `${mo}/${d}`;
  const yy = isoDate.slice(2, 4);
  if (mo === 12 && d === 31) return `${yy}년 말`;
  return `${yy}/${mo}/${d}`;
}

/** 예수금 읽은 시각 — KST 오늘 「오늘 HH:MM」 · 어제 「어제 HH:MM」 · 그 전 「M/D HH:MM」. */
export function settlementReadLabel(iso: string, nowIso: string): string {
  const p = kstParts(iso);
  const now = new Date(nowIso);
  const hm = `${p.hh}:${p.mm}`;
  if (p.date === kstDateIso(now)) return `오늘 ${hm}`;
  if (p.date === kstDateIso(new Date(now.getTime() - DAY_MS))) return `어제 ${hm}`;
  return `${p.mo}/${p.d} ${hm}`;
}

/** 적은 · 고친 시각 「M/D HH:MM」(KST). */
export function settlementStampLabel(iso: string): string {
  const p = kstParts(iso);
  return `${p.mo}/${p.d} ${p.hh}:${p.mm}`;
}

/** 「HH:MM」(KST). */
export function settlementTimeLabel(iso: string): string {
  const p = kstParts(iso);
  return `${p.hh}:${p.mm}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 장중 판정(R16 · D-13) — 평일 KST 08:00 ~ 20:00(NXT 포함)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 정산 반영 경고용 장중 판정 — 평일(월 ~ 금) KST 08:00 이상 20:00 미만이면 true. 휴장일은 따지지 않는다(경고 문구일 뿐).
 * 기존 marketHours.ts 의 장 판정(08:00 ~ 15:30)은 부르지도 감싸지도 않는다 — 15:30 뒤 NXT 체결 시간에 경고가 사라진다(Pitfall 6).
 */
export function isSettlementMarketHours(now: Date = new Date()): boolean {
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  const day = k.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minutes = k.getUTCHours() * 60 + k.getUTCMinutes();
  return minutes >= 480 && minutes < 1200;
}
