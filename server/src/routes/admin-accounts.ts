import { Router, type Request, type Router as RouterT } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isBudgetSyncGateCode,
  maskDmaUserId,
  type AdminAccountBudgetByAccountResponse,
  type AdminAccountFanout,
  type AdminAccountSaveResponse,
  type AdminAccountsOverview,
  type AdminBudgetSyncBaselineResponse,
  type AdminCommandResponse,
  type AdminServerResult,
  type DmaBroker,
} from "@gh-radar/shared";

import { requireAuth } from "../middleware/require-auth.js";
import { requireAdmin } from "../middleware/require-admin.js";
import { ApiError, ValidationFailed } from "../errors.js";
import {
  AdminAccountBudgetSchema,
  AdminAccountCreateSchema,
  AdminAccountFeeSchema,
  AdminAccountSaveSchema,
  AdminBudgetSyncBaselineSchema,
  AdminBudgetSyncPauseSchema,
  accountMasterParam,
  kbAccountIssues,
} from "../schemas/admin.js";
import {
  RELAY_FAILED_MESSAGE,
  toProxyResult,
  type RelayAdminClient,
  type RelayAdminResponse,
  type RelayErrorBody,
} from "../services/relay-admin-client.js";
import { DbError, audit, parseOrThrow, relayFailed, relayResults, requireRelayAdmin } from "./admin.js";

/**
 * quick 261106-lwu (D-03 · D-06 · D-07 · D-08) — 어드민 계좌 마스터 API. `/admin/accounts` 화면이 부른다.
 *
 * - GET    /accounts                     : RPC `admin_accounts_raw` 1회 → `AdminAccountsOverview` 그대로(파생 없음).
 * - POST   /accounts                     : 등록 — `{ broker, accountNo, name, branchNo, traderId }` → RPC
 *                                          `dma_admin_create_account`. 계좌번호는 shared `normalizeAccountNo` 정규화값으로.
 *                                          **DB 마스터에만 쓴다 — relay · 증권사 서버를 부르지 않는다(D-07).**
 *                                          중복 409 `ACCOUNT_EXISTS` · CHECK 위반 400.
 * - PUT    /accounts/:broker/:accountNo  : 저장 — `{ name, branchNo, traderId }` → RPC `dma_admin_update_account`(마스터 +
 *                                          모든 연결 행 한 트랜잭션) → 연결된 DMA 사용자마다 기존 relay
 *                                          `PUT /internal/admin/dma-users/:dma/accounts` 로 같은 값 반영(그 사용자의 지금 active
 *                                          등록 서버 · priority 그대로 · orderEndpoint 없음 = 87 IP/MAC 보존). 한 사용자 relay
 *                                          거부 · 실패는 그 항목 `error` 로 접고 나머지는 계속한다 — 응답은 200 `{ ok, fanout }`.
 *                                          active 서버가 없는 링크(removing 만)는 부르지 않는다(relay 는 빈 servers 를 거부).
 *                                          quick 261106-ntl N-02 — 바디에 `orderEndpoint`(KB 만 · 교보면 400)가 있으면 각 사용자
 *                                          putAccount 바디에 그대로 싣는다(없으면 키 자체를 넣지 않는다 = 87 IP/MAC 보존).
 * - PUT    /accounts/:broker/:accountNo/budget : 예수금(quick 261106-ntl N-01 → Phase 45 D-04 · D-05) — `{ budgetKrw }` → RPC
 *                                          `admin_accounts_raw` 1회로 연결 사용자와 그 active 등록 서버를 모아 relay 계좌 단위 경로
 *                                          `PUT /internal/admin/accounts/:broker/:accountNo/budget`(`{ budgetKrw, registered: 합집합 }`)
 *                                          **계좌당 1회**(게이트가 사용자 수만큼 판정되면 일부 서버만 쓰인 상태가 생긴다) → 서버 결과를
 *                                          사용자마다 되접어 200 `{ ok, fanout }`(응답 모양은 그대로). relay 409 `BUDGET_SYNC_BUSY` ·
 *                                          `BUDGET_SYNC_NOT_READY` 는 409 code 그대로(fanout 으로 접지 않는다 · 웹이 code 로 문구를 고른다).
 * - POST   /accounts/:broker/:accountNo/budget-sync/baseline : 기준점 맞추기(Phase 45 · D-10 · D-11) — `{ budgetKrw }`(1 ~ 13자리)
 *                                          → relay `…/budget-sync/baseline`(`{ budgetKrw, registered }`) → 200 `{ ok, results }`.
 * - POST   /accounts/:broker/:accountNo/budget-sync/pause    : 동기화 멈춤(Phase 45) → relay `…/budget-sync/pause` → 200 `{ ok }`.
 *                                          두 경로 모두 relay 409(게이트 두 code · `BUDGET_SYNC_NOT_ON`)만 code 그대로, 그 밖 relay 비200 은
 *                                          502 `RELAY_FAILED` · relay 클라이언트 없음 503.
 * - PUT    /accounts/:broker/:accountNo/fee    : 수수료 · 매도세(quick 261106-ntl N-01) — `{ feePpm, sellTaxPpm }` → 같은 팬아웃(op 7).
 *                                          0~10000 범위 검사는 하지 않는다(gh-trade code 1 경로 — per-user 경로와 같은 계약).
 * - DELETE /accounts/:broker/:accountNo  : 삭제 — 연결 0명만. 연결 있으면 409 `ACCOUNT_IN_USE`(RPC · FK 23503 모두).
 *
 * 감사 줄에는 계좌번호를 넣지 않는다(증권사만) · DMA id 는 `maskDmaUserId`.
 *
 * ★ 관문은 `/accounts` 경로에만 건다 — 이 라우터는 adminRouter 앞에 마운트된다(app.ts). 경로 없이 걸면 /users 요청도
 *   여기서 역할 조회를 한 번 더 해 Cloud Run → Supabase 왕복이 늘어난다(admin-servers.ts 와 같은 규칙).
 */

export const adminAccountsRouter: RouterT = Router();

adminAccountsRouter.use("/accounts", requireAuth(), requireAdmin());

type PgError = { code?: string; message?: string };

const NoSuchAccount = () => new ApiError(404, "NOT_FOUND", "등록되지 않은 계좌예요.");
const AccountInUse = () =>
  new ApiError(
    409,
    "ACCOUNT_IN_USE",
    "연결된 사용자가 있어 삭제할 수 없어요 — 「사용자」 에서 먼저 연결을 해제하세요",
  );

/** RPC `dma_admin_update_account` 의 링크 1개 — 팬아웃 대상. */
type AccountLink = { dmaUserId: string; priority: number; servers: string[] };

function isAccountLink(v: unknown): v is AccountLink {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.dmaUserId === "string" &&
    typeof o.priority === "number" &&
    Array.isArray(o.servers) &&
    o.servers.every((s) => typeof s === "string")
  );
}

// --- GET /accounts — 계좌 목록 (D-06) ---
adminAccountsRouter.get("/accounts", async (req, res, next) => {
  try {
    const supabase = req.app.locals.supabase as SupabaseClient;
    const { data, error } = await supabase.rpc("admin_accounts_raw");
    if (error) throw DbError("계좌 목록 조회에 실패했습니다.", error);
    // RPC 는 늘 { accounts: [] } 를 준다(coalesce '[]'). 아니면 계약 위반 — 빈 목록으로 감추지 않는다.
    const raw = data as Partial<AdminAccountsOverview> | null;
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.accounts)) {
      throw DbError("계좌 목록 조회에 실패했습니다.");
    }
    res.json(raw);
  } catch (e) {
    next(e);
  }
});

// --- POST /accounts — 계좌 등록 (D-07 · DB 마스터만) ---
adminAccountsRouter.post("/accounts", async (req, res, next) => {
  try {
    const body = parseOrThrow(AdminAccountCreateSchema, req.body ?? {});
    const supabase = req.app.locals.supabase as SupabaseClient;
    const { error } = await supabase.rpc("dma_admin_create_account", { p_account: body });
    if (error) {
      const e = error as PgError;
      if (e.message === "ACCOUNT_EXISTS") throw new ApiError(409, "ACCOUNT_EXISTS", "이미 등록된 계좌예요.");
      if (e.code === "23514") throw ValidationFailed("계좌 값이 증권사 규칙에 맞지 않아요.");
      throw DbError("계좌 등록에 실패했습니다.", error);
    }
    audit(req, "account-create", body.broker);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

/**
 * 사용자 1명 relay 호출 → 팬아웃 1건. 거부(409) · 실패(502) · 클라이언트 없음은 그 항목 `error` 로 접는다(D-08 — 전체 실패로
 * 만들지 않는다). 계좌 저장(putAccount) · 수수료(op 7) 팬아웃이 함께 쓴다(quick 261106-ntl).
 * 예수금(계좌 메뉴 · 정산 반영)은 Phase 45 부터 이 팬아웃을 쓰지 않고 계좌 단위 1회 경로로 간다(아래 · `services/settlement-budget.ts`).
 */
export async function fanoutOne(
  relay: RelayAdminClient | undefined,
  dmaUserId: string,
  op: string,
  call: (relay: RelayAdminClient) => Promise<RelayAdminResponse<AdminCommandResponse>>,
): Promise<AdminAccountFanout> {
  if (!relay) {
    return {
      dmaUserId,
      results: [],
      error: { code: "RELAY_UNAVAILABLE", message: "relay 연결이 설정되지 않아 처리할 수 없어요." },
    };
  }
  try {
    const results = relayResults(await call(relay), op);
    return { dmaUserId, results, error: null };
  } catch (e) {
    const err =
      e instanceof ApiError
        ? { code: e.code, message: e.message }
        : { code: "RELAY_FAILED", message: "relay 처리에 실패했어요. 잠시 뒤 다시 시도하세요." };
    return { dmaUserId, results: [], error: err };
  }
}

/** 감사 줄의 팬아웃 요약 — `<마스킹 DMA id>:<서버>:<outcome>` · 항목 오류는 `<마스킹 DMA id>:error:<code>`(계좌번호 없음). */
export function fanoutAudit(fanout: AdminAccountFanout[]): string[] {
  return fanout.flatMap((f) =>
    f.error
      ? [`${maskDmaUserId(f.dmaUserId)}:error:${f.error.code}`]
      : f.results.map((r) => `${maskDmaUserId(f.dmaUserId)}:${r.server}:${r.outcome}`),
  );
}

/** 계좌를 쓰는 사용자 1명과 그 사용자의 active 등록 서버 키(RPC 순). */
type ActiveLink = { dmaUserId: string; servers: string[] };

/**
 * quick 261106-ntl N-01 → Phase 45 — 계좌를 쓰는 사용자 중 active 등록 서버가 있는 사용자와 그 active 서버 키(RPC 정렬 = DMA id
 * 오름차순). 기존 RPC `admin_accounts_raw` 1회를 재사용한다(새 RPC · 표 직접 조회 없음). 목록에 없는 계좌 → 404.
 */
async function activeLinksOf(supabase: SupabaseClient, broker: DmaBroker, accountNo: string): Promise<ActiveLink[]> {
  const { data, error } = await supabase.rpc("admin_accounts_raw");
  if (error) throw DbError("계좌 조회에 실패했습니다.", error);
  const raw = data as Partial<AdminAccountsOverview> | null;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.accounts)) throw DbError("계좌 조회에 실패했습니다.");
  const account = raw.accounts.find((a) => a.broker === broker && a.accountNo === accountNo);
  if (!account) throw NoSuchAccount();
  return account.users
    .map((u) => ({
      dmaUserId: u.dmaUserId,
      servers: u.servers.filter((s) => s.state === "active").map((s) => s.serverKey),
    }))
    .filter((l) => l.servers.length > 0);
}

/** relay 계좌 경로에 넘길 `registered` — 연결 사용자들의 active 서버 합집합(중복 없음 · 처음 나온 순 = RPC 순). */
function registeredOf(links: ActiveLink[]): string[] {
  return [...new Set(links.flatMap((l) => l.servers))];
}

/**
 * relay 의 서버 키별 결과 → 그 서버가 active 인 연결 사용자마다 복제해 되접는다(Phase 45 · A-14 — 응답 모양 `{ ok, fanout }` 과
 * 칩 라벨 「<DMA id> · <서버>」 유지). 순서는 relay 결과 순. 그 사용자에게 없는 서버 결과는 싣지 않는다.
 */
function refoldByUsers(results: AdminServerResult[], links: ActiveLink[]): AdminAccountFanout[] {
  return links.map((l) => ({
    dmaUserId: l.dmaUserId,
    results: results.filter((r) => l.servers.includes(r.server)),
    error: null,
  }));
}

/** 계좌 단위 호출이 통째로 실패했을 때 — 사용자 항목마다 같은 error 로 접는다(지금 `fanoutOne` 과 같은 모양). */
function failEach(links: ActiveLink[], error: { code: string; message: string }): AdminAccountFanout[] {
  return links.map((l) => ({ dmaUserId: l.dmaUserId, results: [], error }));
}

/** relay 비200 해석 결과의 오류 본문(`toProxyResult` 가 늘 이 모양으로 준다). */
const errorOf = (body: unknown) => (body as RelayErrorBody).error;

// --- PUT /accounts/:broker/:accountNo — 계좌 저장 + 연결 사용자 팬아웃 (D-08) ---
adminAccountsRouter.put("/accounts/:broker/:accountNo", async (req, res, next) => {
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const body = parseOrThrow(AdminAccountSaveSchema, req.body ?? {});
    const issue = kbAccountIssues({ broker, ...body })[0];
    if (issue) throw ValidationFailed(`${issue.path}: ${issue.message}`);
    // N-02 — 주문자 IP/MAC 은 KB 계좌만(per-user 계좌 PUT 과 같은 규칙) · RPC 전에 거부한다.
    const orderEndpoint = body.orderEndpoint;
    if (orderEndpoint && broker === "KYOBO") {
      throw ValidationFailed("orderEndpoint: 주문자 IP · MAC 은 KB 계좌만이에요");
    }
    // 교보는 지점 · 트레이더 없음(D-03) — 남은 값이 실려 와도 빈 값으로.
    const values = {
      name: body.name,
      branchNo: broker === "KYOBO" ? "" : body.branchNo,
      traderId: broker === "KYOBO" ? "" : body.traderId,
    };

    const supabase = req.app.locals.supabase as SupabaseClient;
    const { data, error } = await supabase.rpc("dma_admin_update_account", {
      p_broker: broker,
      p_account_no: accountNo,
      p_name: values.name,
      p_branch_no: values.branchNo,
      p_trader_id: values.traderId,
    });
    if (error) {
      const e = error as PgError;
      if (e.message === "NO_SUCH_ACCOUNT") throw NoSuchAccount();
      if (e.code === "23514") throw ValidationFailed("계좌 값이 증권사 규칙에 맞지 않아요.");
      throw DbError("계좌 저장에 실패했습니다.", error);
    }
    const links = (data as { links?: unknown } | null)?.links;
    if (!Array.isArray(links) || !links.every(isAccountLink)) throw DbError("계좌 저장에 실패했습니다.");

    const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
    const account = { broker, accountNo, ...values };
    const fanout = await Promise.all(
      links
        .filter((l) => l.servers.length > 0)
        .map((l) =>
          fanoutOne(relay, l.dmaUserId, "account-save", (r) =>
            r.putAccount(
              l.dmaUserId,
              {
                account: { ...account, priority: l.priority },
                servers: l.servers,
                ...(orderEndpoint ? { orderEndpoint } : {}),
              },
              req.adminEmail!,
            ),
          ),
        ),
    );

    audit(req, "account-save", broker, {
      users: links.length,
      fanout: fanoutAudit(fanout),
      // 값은 싣지 않는다 — 사용자 PC 식별 정보(로그 금지).
      ...(orderEndpoint
        ? { orderEndpoint: orderEndpoint.orderIp === "" && orderEndpoint.orderMac === "" ? "clear" : "set" }
        : {}),
    });
    const out: AdminAccountSaveResponse = { ok: true, fanout };
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// --- PUT /accounts/:broker/:accountNo/budget — 예수금 계좌 단위 1회 (quick 261106-ntl N-01 → Phase 45 D-04 · D-05 · op 6) ---
adminAccountsRouter.put("/accounts/:broker/:accountNo/budget", async (req, res, next) => {
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const { budgetKrw } = parseOrThrow(AdminAccountBudgetSchema, req.body ?? {});
    const supabase = req.app.locals.supabase as SupabaseClient;
    const links = await activeLinksOf(supabase, broker, accountNo);
    const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;

    let fanout: AdminAccountFanout[];
    if (links.length === 0) {
      fanout = [];
    } else if (!relay) {
      fanout = failEach(links, { code: "RELAY_UNAVAILABLE", message: "relay 연결이 설정되지 않아 처리할 수 없어요." });
    } else {
      const res0 = await relay.setAccountBudgetByAccount(
        broker,
        accountNo,
        { budgetKrw, registered: registeredOf(links) },
        req.adminEmail!,
      );
      const r = toProxyResult(res0, [400, 404, 409]);
      if (r.status === 200) {
        const results = (r.body as Partial<AdminAccountBudgetByAccountResponse>).results;
        fanout = Array.isArray(results)
          ? refoldByUsers(results, links)
          : failEach(links, { code: "RELAY_FAILED", message: RELAY_FAILED_MESSAGE });
      } else {
        const { code, message } = errorOf(r.body);
        // 게이트 거절(방금 체결 · 체결 기록 확인 전) = 어느 서버에도 안 감 → 409 code 그대로(웹 `useFieldSave.errorCode` 가 문구를 고른다).
        if (r.status === 409 && isBudgetSyncGateCode(code)) {
          audit(req, "account-budget", broker, { budgetKrw, users: links.length, rejected: code });
          throw new ApiError(409, code, message);
        }
        fanout = failEach(links, { code, message });
      }
    }
    audit(req, "account-budget", broker, { budgetKrw, users: links.length, fanout: fanoutAudit(fanout) });
    const out: AdminAccountSaveResponse = { ok: true, fanout };
    res.json(out);
  } catch (e) {
    next(e);
  }
});

/** 기준점 · 멈춤 공통 — relay 409 만 code 그대로(감사 rejected), 그 밖 비200(400 · 404 포함)은 502 `RELAY_FAILED`. 200 이면 본문. */
function budgetSyncProxy<T>(req: Request, op: string, broker: DmaBroker, res0: RelayAdminResponse<T>): T {
  const r = toProxyResult(res0, [409]);
  if (r.status === 200) return r.body as T;
  const { code, message } = errorOf(r.body);
  if (code === "RELAY_FAILED") throw relayFailed(op, res0.status);
  audit(req, op, broker, { rejected: code });
  throw new ApiError(r.status, code, message);
}

// --- POST /accounts/:broker/:accountNo/budget-sync/baseline — 기준점 맞추기 (Phase 45 · D-10 · D-11 · D-21) ---
adminAccountsRouter.post("/accounts/:broker/:accountNo/budget-sync/baseline", async (req, res, next) => {
  const op = "account-budget-sync-baseline";
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const { budgetKrw, basis } = parseOrThrow(AdminBudgetSyncBaselineSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const supabase = req.app.locals.supabase as SupabaseClient;
    // registered 는 예수금 저장과 같은 합집합 — 연결 사용자가 없어도 relay 에 넘긴다(relay 가 87 기준 서버를 더한다).
    const links = await activeLinksOf(supabase, broker, accountNo);
    const res0 = await relay.budgetSyncBaseline(
      broker,
      accountNo,
      // WR-53 — basis 는 그대로 넘긴다(relay 가 그 서버의 지금 값과 대조 · 바뀌었으면 409 BUDGET_SYNC_BUSY).
      { budgetKrw, registered: registeredOf(links), ...(basis !== undefined ? { basis } : {}) },
      req.adminEmail!,
    );
    const body = budgetSyncProxy(req, op, broker, res0);
    const results = (body as Partial<AdminBudgetSyncBaselineResponse> | null)?.results;
    // 빈 배열은 정상(옛 빌드 서버로 켜지지 않음 — relay 가 이유를 상태에 싣는다). 배열이 아니면 계약 위반.
    if (!Array.isArray(results)) throw relayFailed(op, res0.status);
    audit(req, op, broker, {
      budgetKrw,
      ...(basis !== undefined ? { basis: basis.serverKey } : {}),
      results: results.map((x) => `${x.server}:${x.outcome}`),
    });
    const out: AdminBudgetSyncBaselineResponse = { ok: true, results };
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// --- POST /accounts/:broker/:accountNo/budget-sync/pause — 동기화 멈춤 (Phase 45) ---
//   registered 가 필요 없어 RPC 를 부르지 않는다(Supabase 왕복 0) — 켜져 있지 않은 계좌는 relay 가 409 BUDGET_SYNC_NOT_ON.
adminAccountsRouter.post("/accounts/:broker/:accountNo/budget-sync/pause", async (req, res, next) => {
  const op = "account-budget-sync-pause";
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    parseOrThrow(AdminBudgetSyncPauseSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    budgetSyncProxy(req, op, broker, await relay.budgetSyncPause(broker, accountNo, req.adminEmail!));
    audit(req, op, broker, { result: "ok" });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// --- PUT /accounts/:broker/:accountNo/fee — 수수료 · 매도세 팬아웃 (quick 261106-ntl N-01 · op 7 · 범위 검사 없음) ---
adminAccountsRouter.put("/accounts/:broker/:accountNo/fee", async (req, res, next) => {
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const { feePpm, sellTaxPpm } = parseOrThrow(AdminAccountFeeSchema, req.body ?? {});
    const supabase = req.app.locals.supabase as SupabaseClient;
    const users = (await activeLinksOf(supabase, broker, accountNo)).map((l) => l.dmaUserId);
    const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
    const fanout = await Promise.all(
      users.map((dma) =>
        fanoutOne(relay, dma, "account-fee", (r) =>
          r.setAccountFee(dma, broker, accountNo, { feePpm, sellTaxPpm }, req.adminEmail!),
        ),
      ),
    );
    audit(req, "account-fee", broker, { feePpm, sellTaxPpm, users: users.length, fanout: fanoutAudit(fanout) });
    const out: AdminAccountSaveResponse = { ok: true, fanout };
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// --- DELETE /accounts/:broker/:accountNo — 계좌 삭제 (D-08 · 연결 0명만) ---
adminAccountsRouter.delete("/accounts/:broker/:accountNo", async (req, res, next) => {
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const supabase = req.app.locals.supabase as SupabaseClient;
    const { error } = await supabase.rpc("dma_admin_delete_account", {
      p_broker: broker,
      p_account_no: accountNo,
    });
    if (error) {
      const e = error as PgError;
      if (e.message === "ACCOUNT_IN_USE" || e.code === "23503") throw AccountInUse();
      if (e.message === "NO_SUCH_ACCOUNT") throw NoSuchAccount();
      throw DbError("계좌 삭제에 실패했습니다.", error);
    }
    audit(req, "account-delete", broker);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
