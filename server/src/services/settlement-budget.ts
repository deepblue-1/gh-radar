import type { Request } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADMIN_BUDGET_SYNC_BUSY,
  ADMIN_BUDGET_SYNC_NOT_READY,
  SETTLEMENT_ACC_KEYS,
  SETTLEMENT_ACCOUNTS,
  accountCostOf,
  addEffects,
  buildSettlementAccounts,
  indexAccountCosts,
  isBudgetSyncGateCode,
  isGateRejectedPend,
  normalizeAccountNo,
  nowBudgetsOfReads,
  nowSourcesOfReads,
  pendAccKeys,
  reconcilePend,
  strandedPartials,
  type AdminAccountBudgetByAccountBody,
  type AdminAccountBudgetByAccountResponse,
  type AdminAccountCostsRaw,
  type DmaBroker,
  type SettlementAccKey,
  type SettlementAccountView,
  type SettlementEffect,
  type SettlementLedgerRow,
  type SettlementNowBudgets,
  type SettlementPend,
  type SettlementPendEntry,
  type SettlementPendReason,
  type SettlementRaw,
  type SettlementRawAccount,
  type SettlementRawRead,
} from "@gh-radar/shared";

import { ApiError } from "../errors.js";
import { DbError, audit, fetchAccountCosts } from "../routes/admin.js";
import { toProxyResult, type RelayAdminClient } from "./relay-admin-client.js";

/**
 * Phase 44 — 정산 조회의 읽기 한 벌(44-RESEARCH Pattern 1). 화면 조회 · 뒤 플랜의 쓰기 직전 읽기가 같이 쓴다.
 *
 * - DB 왕복 1(RPC `admin_settlement_raw` — 계좌 대응 · 연결 · 레지스트리 · 마지막 읽은 값 · 거래 · 정산) ∥ relay 예수금 읽기.
 * - 예수금 판정은 shared `buildSettlementAccounts`(→ `settlementBudgetOf` — 어드민 계좌 메뉴와 같은 규칙 · D-03).
 * - relay 실패 · 모양 위반은 `fetchAccountCosts` 가 null 로 접는다 → 계좌는 DB 의 마지막 읽은 값(stale · D-04).
 * - RPC 오류 · 모양 위반은 `DB_ERROR` — 빈 목록으로 감추지 않는다(0원 정산 같은 오판을 막는다).
 */

export interface SettlementRead {
  raw: SettlementRaw;
  accounts: SettlementAccountView[];
  /** 이번에 relay 로 읽은 값 — 라우트가 `settlement_record_reads` 로 남긴다. */
  reads: SettlementRawRead[];
  nowIso: string;
  /**
   * 이번 읽기의 relay 예수금 응답 원문(Phase 45) — 못 읽었으면 null. 부분 반영 다시 반영(`retryPartial`)이 「받은 서버」 한 대의
   * 지금 값을 여기서 꺼낸다(계좌 정본 값 `reads` 는 출처 서버 한 대 값뿐이라).
   */
  costs: AdminAccountCostsRaw | null;
}

const RAW_KEYS = ["accounts", "registry", "reads", "ledger", "settles"] as const;

function isSettlementRaw(v: unknown): v is SettlementRaw {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return RAW_KEYS.every((k) => Array.isArray(o[k]));
}

export async function readSettlement(req: Request): Promise<SettlementRead> {
  const supabase = req.app.locals.supabase as SupabaseClient;
  const [rpc, costs] = await Promise.all([supabase.rpc("admin_settlement_raw"), fetchAccountCosts(req)]);
  if (rpc.error) throw DbError("정산 조회에 실패했습니다.", rpc.error);
  if (!isSettlementRaw(rpc.data)) throw DbError("정산 조회에 실패했습니다.", new Error("admin_settlement_raw shape"));
  const raw = rpc.data;
  const nowIso = new Date().toISOString();
  const { accounts, reads } = buildSettlementAccounts(raw, costs, nowIso);
  return { raw, accounts, reads, nowIso, costs };
}

// ─────────────────────────────────────────────────────────────────────────────
// 예수금 반영(44-RESEARCH Pattern 2 · D-10 · D-26 · D-30) — 거래 저장 · 고치기 · 지우기 · 정산 확정 · 취소 · 다시 반영 공용
//
// op 6 은 「값 설정」 뿐이라 증감을 「이번 요청에서 읽은 값 + 증감 → 그 절댓값 보내기」 로 흉내 낸다. 틈은 여기 한 곳에서 막는다:
//   Pitfall 1  새 값 1원 미만 → 보내지 않음(below_one) — op 6 의 0 은 「해제」 다.
//   Pitfall 2  timeout 은 「모름」 — pend 에 목표값(targetKrw)을 남기고, 지금 값 = 목표값이면 들어간 것으로 본다(shared
//              `reconcilePend`). 다시 반영 · 고치기 · 지우기 · 정산 취소 넷 다 이 대조를 거친다(CR-01).
//   Pitfall 3  계좌 옮김 두 계좌는 병렬로 보낸다.
//   Pitfall 8  결과 0건(빈 fan-out)은 반영됨이 아니다 — `results.length > 0` 을 함께 본다.
// 대상 서버는 정산 RPC(`admin_settlement_raw`)가 준 링크에서 고른다 — 계좌 메뉴의 대상 조회를 계좌마다 다시 부르지 않는다.
// Phase 45(D-04 · D-06 · D-07): 계좌마다 relay 계좌 단위 경로 1회(연결 사용자마다가 아니라) — 게이트 거절(409 `BUDGET_SYNC_BUSY` ·
//   `BUDGET_SYNC_NOT_READY`)은 「안 감 · 확실」 이라 `sync_busy` · `sync_not_ready`(목표값 null), 일부 서버만 받으면 `partial` +
//   `servers { ok, missed }`. 다시 반영은 partial 을 받은 서버 값으로 못 받은 서버에만 맞춘다(`retryPartial`).
// ─────────────────────────────────────────────────────────────────────────────

/** 감사 줄 · relay 오류 로그의 작업 이름. */
export const SETTLEMENT_FANOUT_OP = "settlement-budget";

/** 보내기 전에 알 수 있는 「보내지 않음」 사유. */
export type ReflectBlock = Extract<SettlementPendReason, "unreachable" | "below_one" | "no_server">;

export interface ReflectPlanItem {
  accKey: SettlementAccKey;
  deltaKrw: number;
  /** 이번 요청에서 relay 로 읽은 값(0 포함) · 못 읽었으면 null. */
  nowKrw: number | null;
  /** 보낼 값(지금 + 증감) · 보내지 않는 계좌는 null. */
  targetKrw: number | null;
  block: ReflectBlock | null;
  /** 그 계좌에 active 등록 서버가 있는 연결 사용자(DMA id 오름차순 — RPC 순서). */
  users: string[];
  /** 그 계좌 연결 링크의 active 등록 서버 키 합집합(Phase 45 · 레지스트리 순) — relay 바디 `registered`. */
  servers: string[];
  /** 이번 읽기의 출처 서버(Phase 45) — relay 바디 `basis.serverKey` · 못 읽었으면 null. */
  basisServer: string | null;
  broker: DmaBroker;
  accountNo: string;
  /**
   * 이 서버들에만 보낸다(relay 바디 `only` · WR-51 받은 서버에만 되돌림). 없으면 그 계좌의 모든 대상 서버. 이 항목의 `nowKrw` ·
   * `basisServer` 는 이번 읽기 출처가 아니라 받은 서버 한 대의 지금 값이다.
   */
  only?: string[];
}

function accLabel(acc: SettlementAccKey): string {
  return SETTLEMENT_ACCOUNTS.find((a) => a.key === acc)?.label ?? acc;
}

/** 계좌 라벨을 화면 순서로 「 · 」 이음. */
function accLabels(accs: readonly SettlementAccKey[]): string {
  return SETTLEMENT_ACC_KEYS.filter((k) => accs.includes(k)).map(accLabel).join(" · ");
}

/** 키 목록을 `order` 순으로(없는 키는 뒤 · 들어온 순) · 중복 제거. */
function sortByOrder(keys: Iterable<string>, order: readonly string[]): string[] {
  const pos = (k: string) => {
    const i = order.indexOf(k);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...new Set(keys)].sort((a, b) => pos(a) - pos(b));
}

/** 그 계좌 연결 링크들의 active 등록 서버 키 합집합(레지스트리 순) — relay 계좌 단위 경로의 `registered`. */
function activeServersOf(account: SettlementRawAccount, raw: Pick<SettlementRaw, "registry">): string[] {
  return sortByOrder(
    account.links.flatMap((l) => l.servers.filter((s) => s.state === "active").map((s) => s.serverKey)),
    raw.registry.map((r) => r.key),
  );
}

/**
 * 그 계좌에 지금 실제로 쓸 수 있는 서버 — active 등록 서버 중 레지스트리에 있고 켜진 것(WR-51 · WR-52). relay 는 꺼진 서버 ·
 * 레지스트리에 없는 서버를 `skipped` 로 둔다 — 부분 반영의 「받은 서버 · 못 받은 서버」 가 아직 이 계좌의 서버인지 이것으로 본다.
 */
function liveServersOf(account: SettlementRawAccount, raw: Pick<SettlementRaw, "registry">): string[] {
  const enabled = new Set(raw.registry.filter((r) => r.enabled).map((r) => r.key));
  return activeServersOf(account, raw).filter((k) => enabled.has(k));
}

/**
 * 계좌별 증감 → 보낼 계획. 0 이 아닌 증감 계좌마다(화면 순서):
 * 계좌 대응 없음 · active 등록 서버가 있는 사용자 0 → `no_server` / 이번 요청에서 읽은 값 없음 → `unreachable` /
 * 지금 + 증감 < 1 → `below_one` / 그 밖은 보낼 값(target).
 * 「지금 값」 은 `read.reads`(이번에 relay 로 읽은 값 · 0 포함)만 쓴다 — DB 의 마지막 값(stale)으로 계산하지 않는다.
 * 서버 없음을 못 읽음보다 먼저 본다 — active 서버가 없으면 읽은 값도 없어서, 순서를 바꾸면 늘 `unreachable` 로 보인다.
 */
export function planReflect(read: SettlementRead, deltas: SettlementEffect): ReflectPlanItem[] {
  const items: ReflectPlanItem[] = [];
  for (const def of SETTLEMENT_ACCOUNTS) {
    const accKey = def.key;
    const deltaKrw = deltas[accKey] ?? 0;
    if (deltaKrw === 0) continue;
    const raw = read.raw.accounts.find((a) => a.accKey === accKey);
    const users = raw
      ? raw.links.filter((l) => l.servers.some((s) => s.state === "active")).map((l) => l.dmaUserId)
      : [];
    const r = read.reads.find((x) => x.accKey === accKey);
    const nowKrw = r?.budgetKrw ?? null;
    const base = {
      accKey,
      deltaKrw,
      nowKrw,
      users,
      servers: raw ? activeServersOf(raw, read.raw) : [],
      basisServer: r?.serverKey ?? null,
      broker: raw?.broker ?? def.broker,
      accountNo: raw?.accountNo ?? "",
    };
    if (!raw || users.length === 0) {
      items.push({ ...base, targetKrw: null, block: "no_server" });
    } else if (nowKrw === null) {
      items.push({ ...base, targetKrw: null, block: "unreachable" });
    } else if (nowKrw + deltaKrw < 1) {
      items.push({ ...base, targetKrw: null, block: "below_one" });
    } else {
      items.push({ ...base, targetKrw: nowKrw + deltaKrw, block: null });
    }
  }
  return items;
}

/**
 * 저장 RPC 에 함께 싣는 「보낼 모든 계좌」 pend(D-26 저장 순서 ③) — 보내기 전에 server 가 죽어도 다시 반영이 목표값 대조로
 * 두 번 더하지 않게 목표값을 먼저 남긴다. 보내기 뒤 `settlement_set_pend` 가 남은 것만으로 덮는다.
 */
export function planPend(plan: readonly ReflectPlanItem[]): SettlementPend {
  const pend: SettlementPend = {};
  for (const it of plan) pend[it.accKey] = { deltaKrw: it.deltaKrw, targetKrw: it.targetKrw, reason: it.block ?? "failed" };
  return pend;
}

/** relay 게이트 거절 code(Phase 45) — 어느 서버에도 안 감 · 확실. */
type GateCode = typeof ADMIN_BUDGET_SYNC_BUSY | typeof ADMIN_BUDGET_SYNC_NOT_READY;

/** relay 계좌 단위 예수금 호출 한 번의 해석 — 서버별 결과 · 게이트 거절 · 그 밖(보냈는지 모름 · 못 보냄). */
type AccountSend =
  | { kind: "results"; results: { server: string; outcome: string }[] }
  | { kind: "gate"; code: GateCode }
  | { kind: "error"; code: string };

/**
 * relay `PUT /internal/admin/accounts/:broker/:accountNo/budget` 1회(Phase 45 · D-04 — 연결 사용자마다가 아니라 계좌당 한 번).
 * 클라이언트 없음 · throw · 200 인데 results 가 배열 아님 · 그 밖 비200 은 `error`, 409 게이트 두 code 는 `gate`.
 */
async function sendAccount(
  req: Request,
  target: { broker: DmaBroker; accountNo: string },
  body: AdminAccountBudgetByAccountBody,
): Promise<AccountSend> {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  if (!relay) return { kind: "error", code: "RELAY_UNAVAILABLE" };
  let res: Awaited<ReturnType<RelayAdminClient["setAccountBudgetByAccount"]>>;
  try {
    res = await relay.setAccountBudgetByAccount(target.broker, target.accountNo, body, req.adminEmail!);
  } catch {
    return { kind: "error", code: "RELAY_FAILED" };
  }
  const r = toProxyResult(res, [400, 404, 409]);
  if (r.status === 200) {
    const results = (r.body as Partial<AdminAccountBudgetByAccountResponse> | null)?.results;
    if (!Array.isArray(results)) return { kind: "error", code: "RELAY_FAILED" };
    return {
      kind: "results",
      results: results.map((x) => ({ server: String(x?.server ?? ""), outcome: String(x?.outcome ?? "") })),
    };
  }
  const code = (r.body as { error: { code: string } }).error.code;
  if (r.status === 409 && isBudgetSyncGateCode(code)) return { kind: "gate", code };
  return { kind: "error", code };
}

/** 감사 줄 조각 — 서버별 결과(`<서버>:<outcome>`) · 게이트 거절 code · 그 밖 오류 code(계좌번호 없음). */
function sendAudit(sent: AccountSend): Record<string, unknown> {
  if (sent.kind === "results") return { results: sent.results.map((x) => `${x.server}:${x.outcome}`) };
  if (sent.kind === "gate") return { rejected: sent.code };
  return { error: sent.code };
}

/** 게이트 거절 code → pend 사유(D-07 ① · 검토 Warning 3 — 둘 다 「안 감 · 확실」 이라 목표값 없음). */
const gateReason = (code: GateCode): SettlementPendReason => (code === ADMIN_BUDGET_SYNC_BUSY ? "sync_busy" : "sync_not_ready");

/**
 * 보낸 한 계좌의 결과 → 남길 pend 항목(null = 반영됨).
 * - 게이트 거절 → `sync_busy` · `sync_not_ready`(증감 · 목표값 null).
 * - 서버별 결과 · 전부 ok(1건 이상) → 반영됨 / 일부 ok → `partial` + `servers { ok, missed }`(D-07 ② · 등록 순) /
 *   ok 0 → 결과에 timeout 이 있으면 `timeout` 아니면 `failed`(결과 0건도 반영됨이 아니다 · Pitfall 8).
 * - 그 밖(relay 없음 · throw · 다른 409 · 5xx) → `failed` + 목표값(「보냈는지 모름」 — Phase 44 뜻 · D-07 ③).
 */
function entryOfSend(it: ReflectPlanItem, budgetKrw: number, sent: AccountSend): SettlementPendEntry | null {
  if (sent.kind === "gate") return { deltaKrw: it.deltaKrw, targetKrw: null, reason: gateReason(sent.code) };
  if (sent.kind === "error") return { deltaKrw: it.deltaKrw, targetKrw: budgetKrw, reason: "failed" };
  const ok = sortByOrder(
    sent.results.filter((x) => x.outcome === "ok").map((x) => x.server),
    it.servers,
  );
  const missed = sortByOrder(
    sent.results.filter((x) => x.outcome !== "ok").map((x) => x.server),
    it.servers,
  );
  if (ok.length > 0 && missed.length === 0) return null;
  if (ok.length > 0) return { deltaKrw: it.deltaKrw, targetKrw: budgetKrw, reason: "partial", servers: { ok, missed } };
  const timeout = sent.results.some((x) => x.outcome === "timeout");
  return { deltaKrw: it.deltaKrw, targetKrw: budgetKrw, reason: timeout ? "timeout" : "failed" };
}

/** 계획 보내기의 결과 — 남은 pend + 계좌별 게이트 거절 code(다시 반영의 플래그 · 원래 기록 보존 판정용). */
interface SendOutcome {
  pend: SettlementPend;
  gate: Partial<Record<SettlementAccKey, GateCode>>;
}

async function sendPlan(req: Request, plan: readonly ReflectPlanItem[]): Promise<SendOutcome> {
  const settled = await Promise.all(
    plan.map(async (it): Promise<[SettlementAccKey, SettlementPendEntry | null, GateCode | null]> => {
      if (it.block !== null || it.targetKrw === null) {
        audit(req, SETTLEMENT_FANOUT_OP, it.broker, { accKey: it.accKey, block: it.block, servers: it.servers.length });
        return [it.accKey, { deltaKrw: it.deltaKrw, targetKrw: null, reason: it.block ?? "no_server" }, null];
      }
      const budgetKrw = it.targetKrw;
      const body: AdminAccountBudgetByAccountBody = {
        budgetKrw,
        registered: it.servers,
        ...(it.only !== undefined ? { only: it.only } : {}),
        ...(it.basisServer !== null && it.nowKrw !== null ? { basis: { serverKey: it.basisServer, budgetKrw: it.nowKrw } } : {}),
      };
      const sent = await sendAccount(req, it, body);
      audit(req, SETTLEMENT_FANOUT_OP, it.broker, {
        accKey: it.accKey,
        budgetKrw,
        servers: it.servers.length,
        ...(it.only !== undefined ? { only: it.only } : {}),
        ...sendAudit(sent),
      });
      return [it.accKey, entryOfSend(it, budgetKrw, sent), sent.kind === "gate" ? sent.code : null];
    }),
  );
  const pend: SettlementPend = {};
  const gate: SendOutcome["gate"] = {};
  for (const [acc, entry, code] of settled) {
    if (entry) pend[acc] = entry;
    if (code) gate[acc] = code;
  }
  return { pend, gate };
}

/**
 * 계획을 보낸다(Phase 45 · D-04 · D-06 · D-07) — block 없는 계좌를 **병렬**로(Pitfall 3), 계좌마다 relay 계좌 단위 경로 1회
 * (바디 `{ budgetKrw: 지금 + 증감, registered: 그 계좌 active 서버, basis: { 이번 읽기 출처 서버, 지금 값 } }`). 남은 계좌만 pend 로
 * 돌려준다(사유는 `entryOfSend`). 감사 줄은 계좌마다 1줄(증권사 · 계좌 키 · 목표값 · 서버 수 · 결과 요약 · 거절 code — 계좌번호 없음).
 * 동기화가 켜지지 않은 계좌는 relay 가 게이트를 보지 않으므로 장중에도 지금처럼 반영된다 — server 는 시각으로 막지 않는다(D-06).
 */
export async function sendReflect(req: Request, plan: readonly ReflectPlanItem[]): Promise<SettlementPend> {
  return (await sendPlan(req, plan)).pend;
}

/** 증감 한 벌 → 계획 + 보내기. 남은 계좌 pend. */
export async function reflectDeltas(req: Request, read: SettlementRead, deltas: SettlementEffect): Promise<SettlementPend> {
  return sendReflect(req, planReflect(read, deltas));
}

/**
 * 계좌별로 합친 pend → 줄별 pend — 그 계좌에 증감이 있는 줄마다 `{ deltaKrw: 그 줄 자기 증감, targetKrw: 합친 목표값, reason,
 * servers? }`(부분 반영이면 같은 servers — 한 번의 보내기 결과다). 받은 서버에만 되돌린 계좌(WR-51 · `attribution`)는 줄 증감이
 * 0 이라 그 계좌의 부분 반영 증감을 가진 줄마다 그 줄 몫(되돌림이라 부호를 바꾼 값)으로 나눈다.
 */
function splitPend(
  rows: readonly { id: number; effect: SettlementEffect }[],
  merged: SettlementPend,
  attribution: PartialRevertPlan["attribution"] = new Map(),
): Map<number, SettlementPend> {
  const out = new Map<number, SettlementPend>();
  for (const r of rows) {
    const p: SettlementPend = {};
    for (const acc of pendAccKeys(merged)) {
      const owned = attribution.get(acc);
      const d = owned ? -(owned.find((x) => x.id === r.id)?.deltaKrw ?? 0) : (r.effect[acc] ?? 0);
      const e = merged[acc]!;
      if (d !== 0) p[acc] = { deltaKrw: d, targetKrw: e.targetKrw, reason: e.reason, ...(e.servers ? { servers: e.servers } : {}) };
    }
    out.set(r.id, p);
  }
  return out;
}

/**
 * 여러 줄(정산 바로 출금 · 취소 되돌림 — 44-08)을 계좌별로 합쳐(`addEffects`) 한 번만 보내고, 남은 계좌는 그 계좌에 증감이 있는
 * 줄마다 `{ deltaKrw: 그 줄 자기 증감, targetKrw: 합친 목표값, reason }` 으로 나눠 준다.
 * `beforeSend` 가 있으면 보내기 **전에** 「보낼 모든 계좌」 줄별 pend(목표값 포함 · reason failed)를 넘긴다 — 정산 취소가 그것을
 * 지운 줄에 먼저 남겨, 보내는 동안 server 가 죽어도 되돌릴 증감의 흔적이 남게 한다(IN-01 · 저장 경로의 D-26 ③ 과 같은 뜻).
 */
export async function reflectRows(
  req: Request,
  read: SettlementRead,
  rows: readonly { id: number; effect: SettlementEffect }[],
  opts: { beforeSend?: (planned: Map<number, SettlementPend>) => Promise<void>; extra?: PartialRevertPlan } = {},
): Promise<Map<number, SettlementPend>> {
  const plan = [...planReflect(read, addEffects(rows.map((r) => r.effect))), ...(opts.extra?.items ?? [])];
  const attribution = opts.extra?.attribution;
  if (opts.beforeSend) await opts.beforeSend(splitPend(rows, planPend(plan), attribution));
  return splitPend(rows, await sendReflect(req, plan), attribution);
}

/** 받은 서버에만 되돌릴 계획(WR-51 · `partialRevertPlan`) — 계획 항목 + 계좌별로 그 증감을 가진 줄. */
export interface PartialRevertPlan {
  items: ReflectPlanItem[];
  attribution: Map<SettlementAccKey, { id: number; deltaKrw: number }[]>;
}

/**
 * 지우기 · 정산 취소에서 받은 서버에만 되돌릴 계획(Phase 45 · WR-51). shared `strandedPartials` 가 고른 계좌(부분 반영 · 출처가
 * 못 받은 서버 · 그 계좌 되돌림 0)마다:
 * - 받은 서버(줄 기록 ok) 중 지금 이 계좌에 쓸 수 있는 서버(`liveServersOf`)만 `only` 로 — 하나도 없으면 되돌릴 곳이 없다(받은
 *   서버가 이 계좌에서 빠졌다 · 지금 계좌 서버 누구에게도 그 증감이 없다) → 항목을 만들지 않는다.
 * - 값 = 받은 서버 중 값을 아는 첫 서버(레지스트리 순)의 지금 값 − 그 증감(`basis` = 그 서버 · 그 값). 그 서버의 체결 손익은 그대로
 *   두고 이 거래 몫만 뺀다(못 받은 서버 값으로 덮지 않는다 · 다시 반영 `retryPartial` 과 같은 「받은 서버 한 대」 기준).
 * - 받은 서버 값을 모르면 `unreachable` · 1원 미만이면 `below_one` 으로 막는다 — `assertRevertable` 이 지우기 · 취소 전에 409 로 알린다.
 * - 줄끼리 받은 서버 기록이 엇갈려 교집합이 비면 어느 서버에 되돌릴지 정할 수 없어 `unreachable` 로 막는다(드묾).
 */
export function partialRevertPlan(
  read: SettlementRead,
  rows: readonly Pick<SettlementLedgerRow, "id" | "reflect" | "pend">[],
  covered: SettlementEffect,
): PartialRevertPlan {
  const stranded = strandedPartials(rows, nowSourcesOfReads(read.reads), covered);
  const costs = indexAccountCosts(read.costs);
  const items: ReflectPlanItem[] = [];
  const attribution: PartialRevertPlan["attribution"] = new Map();
  for (const def of SETTLEMENT_ACCOUNTS) {
    const s = stranded[def.key];
    const account = read.raw.accounts.find((a) => a.accKey === def.key);
    if (!s || !account) continue;
    const live = liveServersOf(account, read.raw);
    // 줄끼리 받은 서버 기록이 엇갈려 교집합이 비었다 — 아래에서 `unreachable` 로 막는다.
    const conflict = s.ok.length === 0;
    const okLive = s.ok.filter((k) => live.includes(k));
    if (!conflict && okLive.length === 0) continue;
    const base = {
      accKey: def.key,
      deltaKrw: -s.deltaKrw,
      users: account.links.filter((l) => l.servers.some((x) => x.state === "active")).map((l) => l.dmaUserId),
      servers: activeServersOf(account, read.raw),
      broker: account.broker,
      accountNo: account.accountNo,
      only: okLive,
    };
    attribution.set(def.key, s.rows);
    const from = okLive.find((k) => serverValueOf(costs, k, account) !== null);
    const v = from === undefined ? null : serverValueOf(costs, from, account);
    if (from === undefined || v === null) {
      items.push({ ...base, nowKrw: null, targetKrw: null, block: "unreachable", basisServer: null });
    } else if (v - s.deltaKrw < 1) {
      items.push({ ...base, nowKrw: v, targetKrw: null, block: "below_one", basisServer: from });
    } else {
      items.push({ ...base, nowKrw: v, targetKrw: v - s.deltaKrw, block: null, basisServer: from });
    }
  }
  return { items, attribution };
}

/** 이번 요청에서 읽은 지금 값 — 목표값 대조(shared `reconcilePend` · `appliedEffectAt`)의 입력. */
export function nowOf(read: SettlementRead): SettlementNowBudgets {
  return nowBudgetsOfReads(read.reads);
}

/**
 * 다시 반영 결과(Phase 45) — `retryPend` · `retryPartial` 공용. 이번 다시 반영 중 게이트 거절 code 가 `BUDGET_SYNC_BUSY` 였으면
 * `syncBusy`, `BUDGET_SYNC_NOT_READY` 였으면 `syncNotReady`(둘 다 나올 수 있다 · 웹이 문구를 고른다 — 문장 대조 금지).
 */
export interface RetryResult {
  pend: SettlementPend;
  syncBusy: boolean;
  syncNotReady: boolean;
}

function flagsOf(codes: Iterable<GateCode | null | undefined>): Pick<RetryResult, "syncBusy" | "syncNotReady"> {
  const list = [...codes];
  return {
    syncBusy: list.includes(ADMIN_BUDGET_SYNC_BUSY),
    syncNotReady: list.includes(ADMIN_BUDGET_SYNC_NOT_READY),
  };
}

/**
 * 다시 반영(D-26 · Phase 45 D-07 ① ② ③) — 못 보낸 계좌만.
 *
 * ① `partial` 항목은 목표값 대조 전에 따로 빼서 `retryPartial`(받은 서버 값을 못 받은 서버에만 — 받은 서버에 두 번 더하지 않음).
 * ② 나머지는 shared `reconcilePend`(이번 읽기 출처 서버 포함 — 고치기 · 지우기 · 정산 취소와 같은 판정):
 *    지금 값 = 기록된 목표값이면 앞 시도가 들어간 것이라 보내지 않고 정리(Pitfall 2 · D-07 ③ — 그 사이 체결로 값이 달라졌으면 한 번
 *    더 더해질 수 있음을 받아들인다 · 드묾 · 계좌 메뉴에서 고친다) · 보냈지만 지금 못 읽은 계좌는 원래 항목 그대로 ·
 *    게이트 거절 항목(`sync_busy` · `sync_not_ready`)은 대조 없이 누른 순간의 값 ± 금액 · 나머지는 `deltaKrw` 를 증감으로 다시 보낸다.
 *    다시 보낸 것이 또 게이트에 거절되면: 원래 게이트 거절 항목만 사유를 이번 code 쪽으로 바꾸고(증감 · 목표값 null 그대로), 그 밖
 *    항목(목표값 있는 failed · timeout 등)은 **원래 기록을 그대로 둔다** — 목표값이 지워지면 다음 다시 반영이 들어간 것을 또 더한다.
 * ③ 두 결과의 플래그를 OR 로 합친다.
 */
export async function retryPend(req: Request, read: SettlementRead, pend: SettlementPend): Promise<RetryResult> {
  const partial: SettlementPend = {};
  const rest: SettlementPend = {};
  for (const acc of pendAccKeys(pend)) {
    const e = pend[acc]!;
    if (e.reason !== "partial") {
      rest[acc] = e;
      continue;
    }
    // WR-52 — 받은 · 못 받은 서버를 지금 이 계좌에 쓸 수 있는 서버로 다시 본다(빠진 · 꺼진 서버 때문에 영영 남지 않게).
    const n = normalizePartial(read, acc, e);
    if (n.kind !== "partial") audit(req, SETTLEMENT_FANOUT_OP, n.broker, { accKey: acc, partial: n.kind });
    if (n.kind === "partial") partial[acc] = n.entry;
    else if (n.kind === "orphaned") rest[acc] = { deltaKrw: e.deltaKrw, targetKrw: null, reason: "failed" };
  }
  const [p, r] = await Promise.all([retryPartial(req, read, partial), retryRest(req, read, rest)]);
  return {
    pend: { ...r.pend, ...p.pend },
    syncBusy: p.syncBusy || r.syncBusy,
    syncNotReady: p.syncNotReady || r.syncNotReady,
  };
}

/**
 * 부분 반영 항목을 지금 계좌 서버(`liveServersOf` — active 등록 · 레지스트리에 있고 켜짐)로 다시 본다(Phase 45 · WR-52):
 * - `resolved` — 못 받은 서버가 하나도 이 계좌에 남지 않음(연결 해제 · 레지스트리에서 빠짐 · 꺼짐). 받을 서버가 없으니 미반영도
 *   없다 → 항목을 지운다.
 * - `orphaned` — 못 받은 서버는 남았는데 받은 서버가 모두 빠졌다. 지금 계좌 서버 누구에게도 그 증감이 없으므로 「보내지 않음」 과
 *   같다 → 목표값 없는 `failed`(지금 값 + 증감) 항목으로 바꿔 같은 「다시 반영」 에서 남은 서버에 보낸다(받은 서버가 없어 「받은 서버
 *   값을 맞춘다」 는 할 수 없다 · 지우면 남은 서버엔 그 거래 몫이 영영 빠진다). 빠진 서버에 남은 증감은 이 계좌 밖의 일이라 손대지 않는다.
 * - `partial` — 그대로 다시 반영 · `missed` 는 남은 서버만.
 * 계좌 대응이 없으면 판단할 수 없어 그대로 둔다.
 */
type NormalizedPartial =
  | { kind: "partial"; entry: SettlementPendEntry }
  | { kind: "resolved" | "orphaned"; broker: DmaBroker };

function normalizePartial(read: SettlementRead, acc: SettlementAccKey, e: SettlementPendEntry): NormalizedPartial {
  const account = read.raw.accounts.find((a) => a.accKey === acc);
  if (!account || !e.servers) return { kind: "partial", entry: e };
  const live = liveServersOf(account, read.raw);
  const missed = e.servers.missed.filter((k) => live.includes(k));
  if (missed.length === 0) return { kind: "resolved", broker: account.broker };
  if (!e.servers.ok.some((k) => live.includes(k))) return { kind: "orphaned", broker: account.broker };
  if (missed.length === e.servers.missed.length) return { kind: "partial", entry: e };
  return { kind: "partial", entry: { ...e, servers: { ok: e.servers.ok, missed } } };
}

/** `retryPend` ② — partial 밖의 항목. */
async function retryRest(req: Request, read: SettlementRead, rest: SettlementPend): Promise<RetryResult> {
  if (pendAccKeys(rest).length === 0) return { pend: {}, syncBusy: false, syncNotReady: false };
  const { pend: left, unknown } = reconcilePend(rest, nowOf(read), nowSourcesOfReads(read.reads));
  const deltas: SettlementEffect = {};
  for (const acc of pendAccKeys(left)) {
    const e = left[acc]!;
    if (!unknown.includes(acc) && e.deltaKrw !== 0) deltas[acc] = e.deltaKrw;
  }
  const sent = await sendPlan(req, planReflect(read, deltas));
  const out: SettlementPend = {};
  for (const acc of pendAccKeys(sent.pend)) {
    const before = left[acc]!;
    out[acc] = sent.gate[acc] !== undefined && !isGateRejectedPend(before.reason) ? before : sent.pend[acc]!;
  }
  for (const acc of unknown) out[acc] = left[acc]!;
  return { pend: out, ...flagsOf(Object.values(sent.gate)) };
}

/** 한 서버 · 한 계좌의 지금 예수금(67 live 가 있으면 그것 · 없으면 87) — 모르면 null. */
function serverValueOf(
  costs: ReturnType<typeof indexAccountCosts>,
  serverKey: string,
  account: SettlementRawAccount,
): number | null {
  const rows = costs.get(serverKey)?.get(normalizeAccountNo(account.accountNo));
  const dma = account.links.find((l) => l.servers.some((s) => s.serverKey === serverKey))?.dmaUserId ?? "";
  return accountCostOf(rows, dma)?.budgetKrw ?? null;
}

/**
 * 부분 반영 다시 반영(D-07 ②) — `partial` 항목마다 받은 서버 한 대(이번 읽기 출처 서버가 ok 에 있으면 그것 · 아니면 ok 중 등록 순
 * 첫 서버)의 지금 값 V 를 못 받은 서버에만 보낸다(`only: missed` · `basis: { 그 서버, V }`) — 받은 서버에는 다시 보내지 않는다.
 * 모두 받으면 정리 · 일부면 missed 를 줄여 partial 로 남김. V 를 모르거나 1원 미만이면 보내지 않고 그대로.
 * **게이트에 거절되면(409 BUSY · NOT_READY) 항목을 손대지 않는다**(사유 · 목표값 · servers 그대로 — sync_busy 로 바꾸면 다음 다시
 * 반영이 받은 서버에도 지금 값 ± 금액을 보낸다 · 검토 pass-2 Warning 4) — code 쪽 플래그만. 그 밖 실패도 그대로.
 */
export async function retryPartial(req: Request, read: SettlementRead, pend: SettlementPend): Promise<RetryResult> {
  const sources = nowSourcesOfReads(read.reads);
  const costs = indexAccountCosts(read.costs);
  const registry = read.raw.registry.map((r) => r.key);
  const settled = await Promise.all(
    pendAccKeys(pend).map(async (acc): Promise<[SettlementAccKey, SettlementPendEntry | null, GateCode | null]> => {
      const e = pend[acc]!;
      const keep: [SettlementAccKey, SettlementPendEntry, null] = [acc, e, null];
      const account = read.raw.accounts.find((a) => a.accKey === acc);
      const ok = e.servers?.ok ?? [];
      const missed = e.servers?.missed ?? [];
      if (!account || ok.length === 0 || missed.length === 0) return keep;
      // WR-52 — 받은 서버 중 지금 이 계좌에 있는 서버만 값의 출처 후보(이번 읽기 출처가 그중 하나면 먼저) · 값을 아는 첫 서버.
      const live = liveServersOf(account, read.raw);
      const okLive = ok.filter((k) => live.includes(k));
      const src = sources[acc];
      const order = src !== undefined && okLive.includes(src) ? [src, ...okLive.filter((k) => k !== src)] : okLive;
      const from = order.find((k) => serverValueOf(costs, k, account) !== null) ?? order[0] ?? ok[0]!;
      const v = serverValueOf(costs, from, account);
      if (v === null || v < 1) {
        audit(req, SETTLEMENT_FANOUT_OP, account.broker, { accKey: acc, partial: "value_unknown", from });
        return keep;
      }
      const registered = activeServersOf(account, read.raw);
      const sent = await sendAccount(req, account, {
        budgetKrw: v,
        registered,
        only: missed,
        basis: { serverKey: from, budgetKrw: v },
      });
      audit(req, SETTLEMENT_FANOUT_OP, account.broker, {
        accKey: acc,
        budgetKrw: v,
        partial: { from, only: missed },
        ...sendAudit(sent),
      });
      if (sent.kind === "gate") return [acc, e, sent.code];
      if (sent.kind !== "results") return keep;
      const outcome = new Map(sent.results.map((x) => [x.server, x.outcome]));
      const landed = new Set(missed.filter((s) => outcome.get(s) === "ok"));
      // WR-52 — relay 가 `skipped`(꺼짐 · 레지스트리에 없음)로 둔 서버는 이제 이 계좌의 대상이 아니다 — 못 받은 서버에서 뺀다.
      const still = missed.filter((s) => !landed.has(s) && outcome.get(s) !== "skipped");
      if (still.length === 0) return [acc, null, null];
      if (still.length === missed.length) return keep;
      const nowOk = sortByOrder([...ok, ...landed], registry);
      return [acc, { ...e, servers: { ok: nowOk, missed: still } }, null];
    }),
  );
  const out: SettlementPend = {};
  for (const [acc, entry] of settled) if (entry) out[acc] = entry;
  return { pend: out, ...flagsOf(settled.map(([, , code]) => code)) };
}

/**
 * 거래 고치기(반영 켬) 전에 — 보냈지만 지금 못 읽어 들어갔는지 모르는 계좌가 있으면 409 `REFLECT_UNKNOWN`(아무것도 바꾸지 않음).
 * 그대로 고치면 옛 증감을 「안 들어감」 으로 보고 새 값을 통째로 다시 보내거나(두 번 들어감), 새 pend 가 목표값 기록을 덮어 다음
 * 대조의 근거가 사라진다(CR-01).
 */
export function assertReconcilable(read: SettlementRead, pend: SettlementPend): void {
  // Phase 45 — partial 은 이번 읽기 출처 서버로 판정한다(체결로 값이 움직여도 흔들리지 않는다 · D-07).
  const { unknown } = reconcilePend(pend, nowOf(read), nowSourcesOfReads(read.reads));
  if (unknown.length === 0) return;
  throw new ApiError(
    409,
    "REFLECT_UNKNOWN",
    `${accLabels(unknown)} 예수금을 읽지 못해 앞서 보낸 반영이 들어갔는지 알 수 없어요 — 예수금이 읽힌 뒤 다시 저장해 주세요`,
  );
}

/**
 * 거래 고치기(반영 켬) 전에(Phase 45 · CR-52) — 옛 줄의 부분 반영 증감이 받은 서버에만 남는데 이번 고치기가 그 계좌에 아무것도
 * 보내지 않으면(출처가 못 받은 서버라 「안 들어감」 · 그 계좌 증감 0 — 계좌를 바꾸거나 금액이 우연히 맞을 때) 409 `REFLECT_PARTIAL`
 * (아무것도 바꾸지 않음). 그대로 저장하면 받은 서버에 옛 증감이 남고, 옛 partial 기록을 옮기면 「다시 반영」 이 지운 증감을 못 받은
 * 서버에까지 퍼뜨린다. 저장 뒤 받은 서버에만 되돌리다 실패하면 흔적을 안전하게 남길 자리가 없어 미리 막는다 — 먼저 「다시 반영」 으로
 * 서버를 맞춘 뒤 고치면 보통 고치기 경로(모든 서버에 같은 값)로 간다. 받은 서버가 이 계좌에서 빠졌으면 막지 않는다(남은 서버엔 없다).
 */
export function assertNoStrandedPartial(
  read: SettlementRead,
  old: Pick<SettlementLedgerRow, "id" | "reflect" | "pend">,
  deltas: SettlementEffect,
): void {
  const { items } = partialRevertPlan(read, [old], deltas);
  if (items.length === 0) return;
  throw new ApiError(
    409,
    "REFLECT_PARTIAL",
    `${accLabels(items.map((it) => it.accKey))} 예수금이 일부 서버에만 반영돼 있어요 — 먼저 「다시 반영」 을 누른 뒤 고쳐 주세요`,
  );
}

/**
 * D-30 「미리 막고 안내」 — 지우기 · 정산 취소의 되돌림이 막힐 것을 미리 알 수 있으면(못 읽음 · 계좌 대응 · 등록 서버 없음 ·
 * 1원 미만) 아무것도 바꾸기 전에 409 `REVERT_UNREADABLE`. 못 읽음 · 서버 없음이 하나라도 있으면 그 계좌들로 「읽지 못해」 문장,
 * 전부 1원 미만이면 「0 이하가 되어」 문장. 막히지 않으면 계획을 돌려준다(이어서 `sendReflect`).
 */
export function assertRevertable(
  read: SettlementRead,
  deltas: SettlementEffect,
  verb: "지워요" | "취소해요",
  extra: readonly ReflectPlanItem[] = [],
): ReflectPlanItem[] {
  // WR-51 — 받은 서버에만 되돌릴 항목(`partialRevertPlan`)도 같은 막기를 거친다(값 모름 · 1원 미만이면 지우기 · 취소 전에 409).
  const plan = [...planReflect(read, deltas), ...extra];
  const blocked = plan.filter((it) => it.block !== null);
  if (blocked.length === 0) return plan;
  const unreadable = blocked.filter((it) => it.block !== "below_one").map((it) => it.accKey);
  const message =
    unreadable.length > 0
      ? `${accLabels(unreadable)} 예수금을 읽지 못해 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 ${verb}`
      : `${accLabels(blocked.map((it) => it.accKey))} 예수금이 0 이하가 되어 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 ${verb}`;
  throw new ApiError(409, "REVERT_UNREADABLE", message);
}

/**
 * D-08 「지우기 전에 확인」(Phase 45 · A-4 재량) — 지우기 · 정산 취소에서 예수금을 되돌릴 계좌(block 없는 계획)마다 relay 게이트
 * 사전 확인(`POST …/budget-gate` · 바디 `{ registered }` · 쓰기 없음)을 **병렬**로 부르고, 하나라도 409 `BUDGET_SYNC_BUSY` 면
 * 409 `BUDGET_SYNC_BUSY`(UI-SPEC ⑧), BUSY 없이 409 `BUDGET_SYNC_NOT_READY` 가 있으면 409 `BUDGET_SYNC_NOT_READY`(보충 N5 · N6)를
 * 던진다 — 지우기 · 취소 RPC 0 · relay 쓰기 0. 그 밖의 결과(200 · relay 없음 · 5xx · 다른 409 · throw)는 막지 않는다(되돌림이
 * 실패하면 기존 「예수금은 되돌리지 못했어요」 경로). 사전 확인과 실제 되돌림 사이에 체결이 끼어 되돌림만 거절되는 좁은 경합도 그
 * 경로로 떨어진다(잔여 위험). `REVERT_UNREADABLE`(`assertRevertable`)이 이것보다 먼저 판정된다 — 호출 순서는 라우트가 지킨다.
 * relay 게이트가 위치 없음을 만나면 사전 확인도 그 계좌 멈춤을 기록한다(45-16 — 의도).
 * `read` 는 같은 읽기 한 벌에서 나온 계획임을 시그니처로 묶는다(호출부가 다른 읽기의 계획을 넘기지 않게).
 */
export async function assertGateOpen(
  req: Request,
  read: SettlementRead,
  plan: readonly ReflectPlanItem[],
  verb: "지워요" | "취소해요",
): Promise<void> {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  const targets = plan.filter((it) => it.block === null && it.targetKrw !== null);
  if (!relay || targets.length === 0) return;
  const codes = await Promise.all(
    targets.map(async (it): Promise<GateCode | null> => {
      try {
        const res = await relay.checkAccountBudgetGate(it.broker, it.accountNo, { registered: it.servers }, req.adminEmail!);
        const r = toProxyResult(res, [409]);
        if (r.status !== 409) return null;
        const code = (r.body as { error: { code: string } }).error.code;
        return isBudgetSyncGateCode(code) ? code : null;
      } catch {
        return null;
      }
    }),
  );
  const rejected = targets.flatMap((it, i) => (codes[i] ? [`${it.accKey}:${codes[i]}`] : []));
  if (rejected.length === 0) return;
  audit(req, "settlement-revert-gate", verb === "지워요" ? "ledger" : "settle", { rejected, now: read.nowIso });
  if (codes.includes(ADMIN_BUDGET_SYNC_BUSY)) {
    throw new ApiError(
      409,
      ADMIN_BUDGET_SYNC_BUSY,
      `지금은 체결 중이라 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 ${verb}`,
    );
  }
  throw new ApiError(
    409,
    ADMIN_BUDGET_SYNC_NOT_READY,
    `지금은 체결 기록을 확인하지 못해 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 ${verb}`,
  );
}

/** 지운 · 취소한 뒤 보내기만 실패한 계좌의 문장(D-30) — 거래 지우기 · 정산 취소(44-08)가 같이 쓴다. */
export function unrevertedMessage(accKeys: readonly SettlementAccKey[]): string {
  return `${accLabels(accKeys)} 예수금은 되돌리지 못했어요 — 계좌 메뉴에서 맞춰 주세요`;
}

/**
 * 남은 pend 의 화면 문장(UI-SPEC 문구 정본 ⑥ · 보충 N3) — 사유별 한 문장씩 · 문장끼리는 「 / 」. 순서(재량 32 · 웹 `pendLines` 와 같은
 * 문장 · 같은 순서): 체결 중(sync_busy) → 체결 기록 확인 전(sync_not_ready) → 보내지 못함(failed · timeout · partial · 못 읽음 ·
 * 서버 없음) → 1원 미만.
 */
export function pendMessage(pend: SettlementPend): string {
  const keys = pendAccKeys(pend);
  const of = (reason: SettlementPendReason) => keys.filter((k) => pend[k]!.reason === reason);
  const busy = of("sync_busy");
  const notReady = of("sync_not_ready");
  const below = of("below_one");
  const other = keys.filter((k) => !busy.includes(k) && !notReady.includes(k) && !below.includes(k));
  const parts: string[] = [];
  if (busy.length > 0) parts.push(`${accLabels(busy)} 미반영 — 체결 중이라 반영하지 못했어요`);
  if (notReady.length > 0) parts.push(`${accLabels(notReady)} 미반영 — 체결 기록을 확인하지 못해 반영하지 못했어요`);
  if (other.length > 0) parts.push(`${accLabels(other)} 미반영 — 매매 서버에 보내지 못했어요`);
  if (below.length > 0) parts.push(`${accLabels(below)} 미반영 — 예수금이 0 이하가 되어 보내지 않았어요`);
  return parts.join(" / ");
}
