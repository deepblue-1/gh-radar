import { Router, type Request, type Router as RouterT } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  brokerOfServerKey,
  deriveAdminUsersOverview,
  maskDmaUserId,
  normalizeAccountNo,
  type AdminAccountCostRow,
  type AdminAccountInput,
  type AdminAccountCostsRaw,
  type AdminBudgetSyncAccount,
  type AdminOrderEndpointRow,
  type AdminOrderEndpointsRaw,
  type AdminUsersRaw,
} from "@gh-radar/shared";
import type { z } from "zod";

import { requireAuth } from "../middleware/require-auth.js";
import { requireAdmin } from "../middleware/require-admin.js";
import { ApiError, ValidationFailed } from "../errors.js";
import { logger } from "../logger.js";
import {
  AdminAccountBudgetSchema,
  AdminAccountFeeSchema,
  AdminDmaInputSchema,
  AdminOrderServerSchema,
  AdminPasswordSchema,
  AdminPutAccountSchema,
  AdminRolePatchBody,
  AdminServerOnlyAccountSchema,
  AdminUserUpsertBody,
  adminEmailParam,
  dmaAccountParam,
  dmaParam,
} from "../schemas/admin.js";
import {
  toProxyResult,
  type RelayAdminClient,
  type RelayAdminResponse,
  type RelayOrderServerResult,
} from "../services/relay-admin-client.js";
import type { AdminCommandResponse } from "@gh-radar/shared";

/**
 * Phase 29 (D-07 · D-14) — 웹 Admin 의 서버 관문. 반영 경로 = webapp → **Express(admin 역할 검증)** → relay HTTP.
 * 브라우저는 Admin 표(app_users · dma_*)에 PostgREST 로 직접 쓰지 않는다 — 표는 전부 service_role 전용이다.
 *
 * - GET    /users        : 사용자 개요(`AdminUsersOverview`) — RPC `admin_users_raw` **1회** → shared `deriveAdminUsersOverview`.
 *                          칩 판정 규칙은 shared 한 곳(relay planner 와 같은 diff)이고 server 는 파생만 부른다.
 *                          30-03(D-09 · D-10): relay `GET /internal/admin/order-endpoints`(87 캐시 IP/MAC)를 RPC 와 병렬로 받아
 *                          파생 두 번째 인자로 넘긴다. relay 없음 · 실패 · 모양 위반은 null(전 서버 「확인 전」) — 개요는 200 유지.
 *                          36-04(D-05): relay `GET /internal/admin/account-costs`(87 + 67 live 예수금 · 비용률)도 세 번째 병렬 →
 *                          파생 세 번째 인자 → `accounts[].costs`. 실패 규칙은 IP/MAC 과 같고 서로 독립이다.
 * - POST   /users        : `{ email, role, dma? }` — 사전 등록 · 승인 대기 승인 · viewer 생성(D-03). app_users upsert.
 *                          `dma` 가 있으면(trader/admin · D-16) upsert 뒤 relay `POST /internal/admin/dma-users` 1회 →
 *                          서버별 결과 배열을 그대로 `results` 로. viewer + dma 는 400. 이미 DMA 가 연결된 이메일 + dma 는
 *                          upsert 전에 409 `DMA_LINKED`(29-27 CR-01 — 정본 가드는 DB 생성 RPC).
 * - PATCH  /users/:email : `{ role?, adminMenus? }`(하나 이상) — 역할 변경(D-04 강등 즉시) · 어드민 메뉴 변경(quick 261121-n1b —
 *                          trader 에게 매매손익 · 정산만 연다). 없는 이메일 404. 메뉴만 바꾼 요청은 relay 통보 없음.
 * - DELETE /users/:email : DMA 없음 → 행 삭제 · DMA 를 다른 웹 사용자와 공유 → 이 웹 사용자 행만 삭제(서버 무접촉) ·
 *                          DMA 단독 → relay DMA 유저 삭제 → 전 서버 ok 일 때만 행 삭제(아니면 `deleted: false` · 행 유지).
 *                          `?skipDisabled=1`(29-34 WR-04 — webapp 확인 다이얼로그가 꺼진 등록 서버를 알린 뒤) → relay 같은 쿼리:
 *                          꺼진 서버는 op 없이 DB 의도만 지우고 deleted 판정에서 ok 와 같게. `1` 만 참.
 *                          (29-10 의 「DMA 있으면 409」 분기는 29-13 에서 이 relay 경로로 대체됐다.)
 * - POST   /users/:email/dma                         : 기존 사용자에 DMA 연결(`AdminDmaInput`) → `{ results }`
 * - POST   /dma-users/:dma/password                  : `{ password }` → `{ results }`
 * - PUT    /dma-users/:dma/accounts                  : `{ account, servers }` → `{ results }`
 * - DELETE /dma-users/:dma/accounts/:broker/:accountNo : 계좌 제거 → `{ results }` (마지막 계좌면 relay 409 `LAST_ACCOUNT`)
 * - POST   /dma-users/:dma/reconcile                 : 「다시 반영」 → `{ results }`
 * - POST   /dma-users/:dma/accounts/:broker/:accountNo/server-only : `{ action: "link" | "remove" }` → `{ results }` (quick 261107-moq —
 *          87 에만 있는 그 계좌를 이 사용자 의도로 들이거나(link · op 없음) 그 서버에서 뺀다(remove · op 4/op 2). 409 `NOT_SERVER_ONLY`)
 * - PUT    /dma-users/:dma/accounts/:broker/:accountNo/order-server : `{ serverKey | null }` → `{ ok, orderServer }` (29-37 G-1 ⑥ —
 *          계좌 주문 서버 지정. relay 가 RPC 저장 · 지정 적재기 즉시 재적재 · 29-36 재수립. Express 는 DB 에 직접 쓰지 않는다)
 * - PUT    /dma-users/:dma/accounts/:broker/:accountNo/budget : `{ budgetKrw }` → `{ results }` (Phase 36 op 6 · 계좌 예수금)
 * - PUT    /dma-users/:dma/accounts/:broker/:accountNo/fee    : `{ feePpm, sellTaxPpm }` → `{ results }` (Phase 36 op 7 · uint32 구조 검사만)
 *   연결 경로 3개(POST /users 의 dma · POST /users/:email/dma · PUT /dma-users/:dma/accounts)는 relay 앞에서 계좌 마스터
 *   (`dma_accounts`)를 본다(quick 261106-lwu 정합 규칙) — 없으면 409 `ACCOUNT_NOT_REGISTERED`, 있으면 계좌명 · 지점 · 트레이더를
 *   웹 값 대신 마스터 값으로 · 계좌번호는 정규화값으로 relay 에 넘긴다(`registeredAccount`).
 *   DMA 프록시는 relay 계약(29-11 표)을 1:1 로 부른다 — 409 업무 거부는 그대로, 못 닿음 · 5xx 는 502 `RELAY_FAILED`,
 *   클라이언트 없음은 503 `RELAY_UNAVAILABLE`. 비밀번호 평문은 relay 로만 전달된다(Express 암호화 · 저장 · 로그 없음).
 *
 * 쓰기는 Express 가 DB 에 직접 하고, 성공 뒤 relay `POST /internal/admin/access/reload` 를 **best-effort** 로 부른다
 * (`relayNotified`). 통보가 실패해도 200 — relay 의 60초 주기 재적재가 따라잡는다(D-04 「즉시」 는 webapp middleware 가
 * 매 요청 역할을 보는 것으로 이미 성립하고, relay 통보는 열린 wss 를 더 빨리 끊는 가속기다).
 *
 * ── 방어선 ──────────────────────────────────────────────────
 *   인증      `requireAuth()` — 미인증 · 만료 토큰 401 `UNAUTHENTICATED`
 *   역할      `requireAdmin()` — app_users role = admin 만(매 요청 DB 조회 · 강등 즉시 반영 D-04). 그 밖 403 `FORBIDDEN`
 *   권한      `admin_users_raw` · `app_users` 는 service_role 전용(anon · authenticated 명시 REVOKE) — 이 라우터가 유일한 창구
 *   오류      DB 오류는 `DB_ERROR` 고정 문구 — 원문(PostgREST code · message)은 errorHandler warn 로그에만(T-15-07)
 *   자기 보호 요청자 본인의 admin 을 내리거나 본인을 지우면 409 `SELF_LOCKOUT` — Admin 이 스스로 잠기지 않게.
 *            (본인은 늘 admin 으로 남으므로 「마지막 admin 삭제」 도 이 규칙 하나로 막힌다)
 *   입력      zod — 이메일 trim · 소문자 · 형식 · ≤ 254, 역할 enum. 위반은 DB 를 두드리기 전에 400 `VALIDATION_FAILED`
 *   비밀      비밀번호 · 공유 비밀은 로그에 남지 않는다(logger redact). 감사 로그는 요청자 · 작업 · 대상 이메일 · 역할만
 *
 * ★ Cloud Run → Supabase 왕복이 지연을 지배한다 — 개요 한 장 = 역할 조회 1회 + RPC 1회.
 */

export const adminRouter: RouterT = Router();

// 라우터 전체에 인증 → 역할. 개별 라우트에 다시 걸지 않는다(빠뜨린 라우트가 생기지 않게).
adminRouter.use(requireAuth(), requireAdmin());

/** `cause` 는 로그 전용(errorHandler warn) — 응답에는 고정 문구만. */
export const DbError = (msg: string, cause?: unknown) => new ApiError(500, "DB_ERROR", msg, cause);
const SelfLockout = () =>
  new ApiError(409, "SELF_LOCKOUT", "본인의 관리자 권한은 내리거나 지울 수 없어요.");
const DmaLinked = () => new ApiError(409, "DMA_LINKED", "이미 DMA 가 연결된 사용자예요.");
const Conflict = () =>
  new ApiError(409, "CONFLICT", "사용자 상태가 방금 바뀌었어요. 목록을 새로 고친 뒤 다시 시도하세요.");
const UserNotFound = () => new ApiError(404, "NOT_FOUND", "허용 목록에 없는 사용자예요.");
const AccountNotRegistered = () =>
  new ApiError(409, "ACCOUNT_NOT_REGISTERED", "「계좌」 메뉴에 등록되지 않은 계좌예요 — 먼저 등록하세요.");
const RelayUnavailable = () =>
  new ApiError(503, "RELAY_UNAVAILABLE", "relay 연결이 설정되지 않아 처리할 수 없어요.");

/**
 * relay DMA 프록시 응답 해석 → 200 이면 `{ results }` 를 돌려주고, 아니면 `ApiError` 로 던진다(errorHandler 가 그대로 응답).
 * relay 409 업무 거부는 409 그대로(`DMA_USER_EXISTS` · `LAST_ACCOUNT` …), 못 닿음 · 5xx · 모양 위반은 502 `RELAY_FAILED`.
 * 200 인데 `results` 배열이 없으면 계약 위반 — 빈 배열로 감추지 않고 502.
 */
export function relayResults(
  res: RelayAdminResponse<AdminCommandResponse>,
  op: string,
): AdminCommandResponse["results"] {
  const r = toProxyResult(res);
  if (r.status === 200) {
    const results = (r.body as Partial<AdminCommandResponse>).results;
    if (Array.isArray(results)) return results;
    throw relayFailed(op, res.status);
  }
  const { code, message } = (r.body as { error: { code: string; message: string } }).error;
  if (code === "RELAY_FAILED") throw relayFailed(op, res.status);
  throw new ApiError(r.status, code, message);
}

/**
 * relay 계좌 주문 서버 지정 응답 해석(29-37) — 결과 배열이 아니라 `{ ok, orderServer }` 라 `relayResults` 와 따로 둔다.
 * 상태 매핑은 같다: 400 · 409 업무 거부는 그대로, 못 닿음 · 5xx · 200 인데 모양 위반은 502 `RELAY_FAILED`.
 */
export function relayOrderServer(
  res: RelayAdminResponse<RelayOrderServerResult>,
  op: string,
): { orderServer: string | null } {
  const r = toProxyResult(res);
  if (r.status === 200) {
    const body = r.body as Partial<RelayOrderServerResult>;
    const orderServer = body.orderServer;
    if (body.ok === true && (orderServer === null || typeof orderServer === "string")) return { orderServer };
    throw relayFailed(op, res.status);
  }
  const { code, message } = (r.body as { error: { code: string; message: string } }).error;
  if (code === "RELAY_FAILED") throw relayFailed(op, res.status);
  throw new ApiError(r.status, code, message);
}

/** 502 `RELAY_FAILED` — 로그(cause)에는 relay 상태코드와 작업 이름만(바디 · 비밀 없음). */
export function relayFailed(op: string, relayStatus: number): ApiError {
  return new ApiError(502, "RELAY_FAILED", "relay 처리에 실패했어요. 잠시 뒤 다시 시도하세요.", {
    relay: { op, status: relayStatus },
  });
}

/**
 * relay 의존 라우트(29-13 DMA 프록시)의 관문 — 클라이언트가 없으면(env 미설정) 503 `RELAY_UNAVAILABLE`.
 * 허용/역할 쓰기는 이것을 쓰지 않는다(best-effort 통보 — `notifyAccess`).
 */
export function requireRelayAdmin(req: Request): RelayAdminClient {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  if (!relay) throw RelayUnavailable();
  return relay;
}

export function parseOrThrow<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
  }
  return parsed.data;
}

/** 감사 로그 1줄 — 요청자 · 작업 · 대상 이메일 · 역할만(비밀번호 · 토큰 없음). */
export function audit(req: Request, op: string, target: string, extra: Record<string, unknown> = {}): void {
  logger.info(
    { audit: "admin", admin: req.adminEmail, op, target, ...extra },
    `[admin] admin=${req.adminEmail} op=${op} target=${target}`,
  );
}

/**
 * 쓰기 성공 뒤 relay 허용 표 즉시 재적재(best-effort). 클라이언트 없음 · 비200 · 닿지 못함(0) → false + warn.
 * 실패해도 throw 하지 않는다 — 쓰기는 이미 DB 에 들어갔고, relay 60초 재적재가 따라잡는다.
 */
async function notifyAccess(req: Request, op: string): Promise<boolean> {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  if (!relay) return false;
  const r = await relay.reloadAccess(req.adminEmail!);
  if (r.status === 200) return true;
  logger.warn(
    { relay: { op, status: r.status } },
    "[admin] relay access reload 실패 — relay 60초 재적재가 따라잡는다",
  );
  return false;
}

/**
 * 연결 시 계좌 마스터 검사(quick 261106-lwu 정합 규칙) — 마스터에 없으면 409 `ACCOUNT_NOT_REGISTERED`(relay · app_users 쓰기 전),
 * 있으면 계좌명 · 지점 · 트레이더를 마스터 값으로 바꾼 계좌를 돌려준다(priority 는 웹 값 · 계좌번호는 정규화값).
 */
async function registeredAccount(supabase: SupabaseClient, account: AdminAccountInput): Promise<AdminAccountInput> {
  const accountNo = normalizeAccountNo(account.accountNo);
  const { data, error } = await supabase
    .from("dma_accounts")
    .select("broker, account_no, name, branch_no, trader_id")
    .eq("broker", account.broker)
    .eq("account_no", accountNo)
    .maybeSingle();
  if (error) throw DbError("계좌 조회에 실패했습니다.", error);
  if (!data) throw AccountNotRegistered();
  const m = data as { name: string; branch_no: string; trader_id: string };
  return { ...account, accountNo, name: m.name, branchNo: m.branch_no, traderId: m.trader_id };
}

/** relay 행 하나의 모양 — 네 필드 모두 문자열. 아니면 shared 파생(`normalizeAccountNo` 등)이 throw 해 개요가 500 이 된다. */
function isOrderEndpointRow(r: unknown): r is AdminOrderEndpointRow {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  return (
    typeof o.dmaUserId === "string" &&
    typeof o.accountNo === "string" &&
    typeof o.orderIp === "string" &&
    typeof o.orderMac === "string"
  );
}

/**
 * relay `servers` 를 서버 · 행 단위로 거른다(30 WR-02) — 행 목록이 배열이 아닌 서버는 통째로 빼고(그 서버 = 「확인 전」),
 * 모양이 틀린 행은 버린다(그 계좌 = 「확인 전」). 버린 수만 로그에 남긴다 — 값은 사용자 PC 식별 정보다.
 */
function sanitizeOrderEndpoints(servers: object): AdminOrderEndpointsRaw {
  const out: AdminOrderEndpointsRaw["servers"] = {};
  let droppedServers = 0;
  let droppedRows = 0;
  for (const [key, rows] of Object.entries(servers)) {
    if (!Array.isArray(rows)) {
      droppedServers += 1;
      continue;
    }
    const kept = rows.filter(isOrderEndpointRow);
    droppedRows += rows.length - kept.length;
    out[key] = kept;
  }
  if (droppedServers > 0 || droppedRows > 0) {
    logger.warn(
      { relay: { op: "order-endpoints", status: 200, droppedServers, droppedRows } },
      "[admin] relay 주문자 IP/MAC 응답 일부가 모양 위반 — 해당 서버 · 계좌는 「확인 전」 으로",
    );
  }
  return { servers: out };
}

/**
 * relay 87 캐시의 계좌별 주문자 IP/MAC(30-03 · D-09) — 클라이언트 없음 · 비200 · 모양 위반 · throw 면 null(화면은 「확인 전」).
 * 서버 · 행 단위 모양 위반은 그 부분만 버린다(`sanitizeOrderEndpoints`) — 개요는 어떤 relay 응답에도 200 이다.
 * 로그에는 relay status 만 — 값은 사용자 PC 식별 정보다.
 */
async function fetchOrderEndpoints(req: Request): Promise<AdminOrderEndpointsRaw | null> {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  if (!relay) return null;
  let status = 0;
  try {
    const r = await relay.orderEndpoints(req.adminEmail!);
    status = r.status;
    const servers: unknown = r.status === 200 ? r.data?.servers : undefined;
    if (servers && typeof servers === "object" && !Array.isArray(servers)) return sanitizeOrderEndpoints(servers);
  } catch {
    // 닿지 못함과 같게 본다(status 0) — 개요는 200 으로 「확인 전」.
  }
  logger.warn(
    { relay: { op: "order-endpoints", status } },
    "[admin] relay 주문자 IP/MAC 조회 실패 — 개요는 「확인 전」 으로",
  );
  return null;
}

/** 예수금 · 비용률 행의 모양(Phase 36 · D-05) — 문자열 2개 · 유한 숫자 3개 · liveBudgetKrw 유한 숫자 | null. */
function isAccountCostRow(r: unknown): r is AdminAccountCostRow {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  const finite = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
  return (
    typeof o.dmaUserId === "string" &&
    typeof o.accountNo === "string" &&
    finite(o.budgetKrw) &&
    finite(o.feePpm) &&
    finite(o.sellTaxPpm) &&
    (o.liveBudgetKrw === null || finite(o.liveBudgetKrw))
  );
}

const BUDGET_SYNC_MODES: ReadonlySet<unknown> = new Set(["off", "on", "paused", "stopped"]);
const BUDGET_SYNC_STOP_KINDS: ReadonlySet<unknown> = new Set(["no_position", "legacy_server", "same_epoch", "relay_error"]);

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * 계좌 하나의 동기화 상태 모양(Phase 45 · shared `AdminBudgetSyncAccount`) — mode 넷 · pausedAt 문자열|null · stopReasons 배열
 * (원소 kind 넷 · servers 문자열 배열) · caughtUp 불리언.
 */
function isBudgetSyncAccount(v: unknown): v is AdminBudgetSyncAccount {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    BUDGET_SYNC_MODES.has(o.mode) &&
    (o.pausedAt === null || typeof o.pausedAt === "string") &&
    Array.isArray(o.stopReasons) &&
    o.stopReasons.every((r) => {
      if (!r || typeof r !== "object") return false;
      const x = r as Record<string, unknown>;
      return BUDGET_SYNC_STOP_KINDS.has(x.kind) && isStringArray(x.servers);
    }) &&
    typeof o.caughtUp === "boolean"
  );
}

/**
 * relay `servers` 를 서버 · 행 단위로 거른다(`sanitizeOrderEndpoints` 와 같은 규칙) — 버린 그 서버 · 계좌는 「확인 전」.
 * Phase 45 — `budgetSync` 가 객체면 계좌 항목별로 걸러 그대로 싣고(키 = `budgetSyncKey` · 모양 위반 항목만 버림), 객체가 아니면
 * 키를 싣지 않는다(키 없음 = 「확인 전」). `offline` 은 문자열 배열일 때만. 버린 동기화 항목 수는 같은 warn 줄에 `droppedSync`
 * 로 더한다 — 계좌 키(계좌번호)는 로그에 싣지 않는다. 버린 항목의 계좌 키는 `budgetSyncUnknown` 으로 응답에 실어(IN-52) 화면이
 * 그 계좌를 「시작 전」 이 아니라 「확인 전」 으로 판정하게 한다.
 */
function sanitizeAccountCosts(servers: object, budgetSync?: unknown, offline?: unknown): AdminAccountCostsRaw {
  const out: AdminAccountCostsRaw["servers"] = {};
  let droppedServers = 0;
  let droppedRows = 0;
  for (const [key, rows] of Object.entries(servers)) {
    if (!Array.isArray(rows)) {
      droppedServers += 1;
      continue;
    }
    const kept = rows.filter(isAccountCostRow);
    droppedRows += rows.length - kept.length;
    out[key] = kept;
  }
  let sync: Record<string, AdminBudgetSyncAccount> | undefined;
  // IN-52 — 버린 항목의 계좌 키는 응답에 싣는다(화면이 「시작 전」 이 아니라 「확인 전」 으로) · 로그에는 수만.
  const unknownSync: string[] = [];
  if (budgetSync && typeof budgetSync === "object" && !Array.isArray(budgetSync)) {
    sync = {};
    for (const [key, state] of Object.entries(budgetSync)) {
      if (isBudgetSyncAccount(state)) sync[key] = state;
      else unknownSync.push(key);
    }
  }
  const droppedSync = unknownSync.length;
  if (droppedServers > 0 || droppedRows > 0 || droppedSync > 0) {
    logger.warn(
      {
        relay: {
          op: "account-costs",
          status: 200,
          droppedServers,
          droppedRows,
          ...(droppedSync > 0 ? { droppedSync } : {}),
        },
      },
      "[admin] relay 예수금·비용률 응답 일부가 모양 위반 — 해당 서버 · 계좌는 「확인 전」 으로",
    );
  }
  return {
    servers: out,
    ...(sync ? { budgetSync: sync } : {}),
    ...(unknownSync.length > 0 ? { budgetSyncUnknown: unknownSync } : {}),
    ...(isStringArray(offline) ? { offline } : {}),
  };
}

/**
 * relay 계좌별 예수금 · 비용률(Phase 36 · D-05 — 67 live 우선 · 87 폴백은 shared 파생이 한다). `fetchOrderEndpoints` 와 같은 꼴:
 * 클라이언트 없음 · 비200 · 모양 위반 · throw 면 null(카드는 「— · 확인 전」) — 개요는 어떤 relay 응답에도 200 이다. 로그엔 status 만.
 */
export async function fetchAccountCosts(req: Request): Promise<AdminAccountCostsRaw | null> {
  const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
  if (!relay) return null;
  let status = 0;
  try {
    const r = await relay.accountCosts(req.adminEmail!);
    status = r.status;
    const servers: unknown = r.status === 200 ? r.data?.servers : undefined;
    if (servers && typeof servers === "object" && !Array.isArray(servers)) {
      // Phase 45 — 동기화 상태 · 끊긴 서버도 같은 응답에서 함께(왕복 추가 없음 · 정산 readSettlement 도 이 함수를 쓴다).
      return sanitizeAccountCosts(servers, r.data?.budgetSync, r.data?.offline);
    }
  } catch {
    // 닿지 못함과 같게 본다(status 0) — 개요는 200 으로 「확인 전」.
  }
  logger.warn(
    { relay: { op: "account-costs", status } },
    "[admin] relay 예수금·비용률 조회 실패 — 개요는 「확인 전」 으로",
  );
  return null;
}

// --- GET /users — 사용자 개요 (D-14) ---
adminRouter.get("/users", async (req, res, next) => {
  try {
    const supabase = req.app.locals.supabase as SupabaseClient;
    // relay 왕복 2개(IP/MAC · 예수금·비용률)는 RPC 와 병렬 — 서로 독립(한쪽 실패가 다른 쪽을 지우지 않는다).
    const [{ data, error }, endpoints, costs] = await Promise.all([
      supabase.rpc("admin_users_raw"),
      fetchOrderEndpoints(req),
      fetchAccountCosts(req),
    ]);
    if (error) throw DbError("사용자 목록 조회에 실패했습니다.", error);
    // RPC 는 늘 7키 객체를 준다(coalesce '[]'). 객체가 아니면 계약 위반 — 빈 목록으로 감추지 않는다.
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw DbError("사용자 목록 조회에 실패했습니다.");
    }
    res.json(deriveAdminUsersOverview(data as AdminUsersRaw, endpoints, costs));
  } catch (e) {
    next(e);
  }
});

// --- POST /users — 사전 등록 · 승인 대기 승인 · 생성 (D-03) · DMA 연결 한 번에 (D-16) ---
// DMA 덮어쓰기 금지(29-27 CR-01): 정본 가드는 DB(20261010200000 — 생성 RPC 의 DMA_LINKED). 여기는 쓰기 전에 거르는 앞단이다.
adminRouter.post("/users", async (req, res, next) => {
  try {
    const body = parseOrThrow(AdminUserUpsertBody, req.body ?? {});
    if (body.email === req.adminEmail && body.role !== "admin") throw SelfLockout();
    // DMA 를 함께 만들 때는 relay 가 필수 — 설정이 없으면 **쓰기 전에** 503(허용 행만 남는 반쪽 상태를 만들지 않는다).
    const relay = body.dma ? requireRelayAdmin(req) : undefined;

    const supabase = req.app.locals.supabase as SupabaseClient;
    if (body.dma) {
      // 이미 DMA 가 연결된 사용자면 upsert(역할 변경) · relay 호출 전에 409 — 아무것도 바꾸지 않는다.
      const { data: cur, error: curError } = await supabase
        .from("app_users")
        .select("dma_user_id")
        .eq("email", body.email)
        .maybeSingle();
      if (curError) throw DbError("사용자 조회에 실패했습니다.", curError);
      if ((cur as { dma_user_id: string | null } | null)?.dma_user_id) throw DmaLinked();
      // 마스터에 없는 계좌면 upsert 전에 409 — 허용 행만 남는 반쪽 상태를 만들지 않는다(quick 261106-lwu).
      body.dma.account = await registeredAccount(supabase, body.dma.account);
    }

    const { error } = await supabase
      .from("app_users")
      .upsert(
        { email: body.email, role: body.role, updated_at: new Date().toISOString() },
        { onConflict: "email" },
      );
    if (error) throw DbError("사용자 저장에 실패했습니다.", error);

    audit(req, "upsert", body.email, { role: body.role, ...(body.dma ? { dma: true } : {}) });
    if (!relay || !body.dma) {
      res.json({ ok: true, relayNotified: await notifyAccess(req, "upsert") });
      return;
    }

    // DMA 유저 + 첫 계좌 → 등록 서버마다 op 1 (relay 가 비밀번호 암호화 · 의도 저장 · 반영 · 결과 기록).
    // 비밀번호 평문은 여기서 relay 로만 간다(VPC 내부) — Express 는 암호화 · 저장 · 로그하지 않는다(Phase 15 D-19).
    // relay 가 거부(409) · 실패(502)하면 위 app_users 행은 남는다 — 「DMA 연결 없음」 사용자로 보이고, 편집 시트의
    // 「DMA 연결」(POST /users/:email/dma)로 다시 시도한다(되돌리면 승인 대기 사용자의 허용까지 사라진다).
    const results = relayResults(
      await relay.createDmaUser({ email: body.email, ...body.dma }, req.adminEmail!),
      "dma-create",
    );
    audit(req, "dma-create", body.email, { servers: results.map((r) => `${r.server}:${r.outcome}`) });
    // 생성 RPC 가 app_users.dma_user_id 를 채웠다 — 접근 맵을 바로 다시 읽혀 새 trader 의 DMA 가 60초를 기다리지 않게.
    res.json({ ok: true, relayNotified: await notifyAccess(req, "dma-create"), results });
  } catch (e) {
    next(e);
  }
});

// --- PATCH /users/:email — 역할 변경 (D-04 강등 즉시) · 어드민 메뉴 변경 (quick 261121-n1b) ---
adminRouter.patch("/users/:email", async (req, res, next) => {
  try {
    const { email } = parseOrThrow(adminEmailParam, req.params);
    const { role, adminMenus } = parseOrThrow(AdminRolePatchBody, req.body ?? {});
    if (role !== undefined && email === req.adminEmail && role !== "admin") throw SelfLockout();

    const supabase = req.app.locals.supabase as SupabaseClient;
    const { data, error } = await supabase
      .from("app_users")
      .update({
        ...(role !== undefined ? { role } : {}),
        ...(adminMenus !== undefined ? { admin_menus: adminMenus } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("email", email)
      .select("email");
    if (error) throw DbError(role !== undefined ? "역할 변경에 실패했습니다." : "어드민 메뉴 변경에 실패했습니다.", error);
    if (!Array.isArray(data) || data.length === 0) throw UserNotFound();

    if (role !== undefined) audit(req, "role", email, { role });
    if (adminMenus !== undefined) audit(req, "admin-menus", email, { adminMenus });
    // relay 는 app_users 를 dma_app_access_map() 의 명시 열(role 등)로만 읽고 admin_menus 는 읽지 않는다 —
    // 메뉴만 바꾼 요청은 통보할 것이 없다(false). 메뉴 관문은 server requireAdminOrMenu · webapp middleware 가 매 요청 DB 를 본다.
    res.json({ ok: true, relayNotified: role !== undefined ? await notifyAccess(req, "role") : false });
  } catch (e) {
    next(e);
  }
});

// --- DELETE /users/:email — DMA 없음 · 공유 · 단독(relay 유저 삭제) (D-15) ---
adminRouter.delete("/users/:email", async (req, res, next) => {
  try {
    const { email } = parseOrThrow(adminEmailParam, req.params);
    if (email === req.adminEmail) throw SelfLockout();

    const supabase = req.app.locals.supabase as SupabaseClient;
    // ① DMA 없는 사용자 — 「DMA 없음」 조건을 삭제 문장 자체에 건다(조회와 삭제 사이에 DMA 가 연결되는 경합에도
    //   연결된 행은 이 문장으로 지워지지 않는다). 흔한 경로가 왕복 1회로 끝난다.
    const { data, error } = await supabase
      .from("app_users")
      .delete()
      .eq("email", email)
      .is("dma_user_id", null)
      .select("email");
    if (error) throw DbError("사용자 삭제에 실패했습니다.", error);
    if (Array.isArray(data) && data.length > 0) {
      audit(req, "delete", email);
      res.json({ ok: true, deleted: true, relayNotified: await notifyAccess(req, "delete") });
      return;
    }

    // 0행 = 없는 사용자 또는 DMA 연결 있음.
    const { data: row, error: e2 } = await supabase
      .from("app_users")
      .select("dma_user_id")
      .eq("email", email)
      .maybeSingle();
    if (e2) throw DbError("사용자 삭제에 실패했습니다.", e2);
    if (!row) throw UserNotFound();
    const dma = (row as { dma_user_id: string | null }).dma_user_id;
    if (!dma) throw Conflict(); // ① 와 이 조회 사이에 연결이 풀렸다 — 다시 시도하면 ① 로 지워진다.

    // ② 공유 판정 — 같은 DMA id 를 쓰는 웹 사용자 수(이 사용자 포함). 2 이상이면 서버 users.toml 은 건드리지 않는다.
    const { count, error: e3 } = await supabase
      .from("app_users")
      .select("email", { count: "exact", head: true })
      .eq("dma_user_id", dma);
    if (e3 || typeof count !== "number") throw DbError("사용자 삭제에 실패했습니다.", e3 ?? undefined);

    if (count >= 2) {
      const { data: gone, error: e4 } = await supabase
        .from("app_users")
        .delete()
        .eq("email", email)
        .eq("dma_user_id", dma)
        .select("email");
      if (e4) throw DbError("사용자 삭제에 실패했습니다.", e4);
      if (!Array.isArray(gone) || gone.length === 0) throw Conflict();
      audit(req, "delete", email, { dma: maskDmaUserId(dma), shared: true });
      res.json({ ok: true, deleted: true, relayNotified: await notifyAccess(req, "delete") });
      return;
    }

    // ③ 단독 DMA — relay 가 서버마다 유저 삭제(op 2) → 전 서버 ok 일 때만 DB 의 DMA 유저를 지운다(`deleted`).
    //   그때만 웹 사용자 행도 지운다. 일부 서버 실패면 행을 남겨 「다시 삭제」 를 같은 화면에서 할 수 있게 한다.
    //   `?skipDisabled=1`(29-34) — 꺼진 등록 서버는 DB 의도만 지운다(Admin 이 확인 다이얼로그에서 안내를 보고 확인했다).
    const skipDisabled = req.query.skipDisabled === "1";
    const relay = requireRelayAdmin(req);
    const r = await relay.deleteDmaUser(dma, req.adminEmail!, skipDisabled ? { skipDisabled: true } : {});
    const results = relayResults(r, "dma-delete");
    const relayDeleted = (r.data as { deleted?: unknown } | null)?.deleted === true;
    audit(req, "dma-delete", email, {
      dma: maskDmaUserId(dma),
      deleted: relayDeleted,
      ...(skipDisabled ? { skipDisabled: true } : {}),
      servers: results.map((x) => `${x.server}:${x.outcome}`),
    });
    if (!relayDeleted) {
      res.json({ ok: true, deleted: false, results, relayNotified: false });
      return;
    }

    // DMA 유저 삭제로 app_users.dma_user_id 는 FK ON DELETE SET NULL 로 이미 비었다 — 이메일로 행을 지운다.
    const { error: e5 } = await supabase.from("app_users").delete().eq("email", email);
    if (e5) throw DbError("사용자 삭제에 실패했습니다.", e5);
    res.json({ ok: true, deleted: true, results, relayNotified: await notifyAccess(req, "delete") });
  } catch (e) {
    next(e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DMA 프록시 (D-15 필드별 즉시 저장 — 각각 한 요청 · relay 계약 29-11 1:1)
// ─────────────────────────────────────────────────────────────────────────────

// --- POST /users/:email/dma — 기존 사용자에 DMA 연결 (편집 시트 「DMA 연결」) ---
adminRouter.post("/users/:email/dma", async (req, res, next) => {
  try {
    const { email } = parseOrThrow(adminEmailParam, req.params);
    const dma = parseOrThrow(AdminDmaInputSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);

    const supabase = req.app.locals.supabase as SupabaseClient;
    const { data: row, error } = await supabase
      .from("app_users")
      .select("role, dma_user_id")
      .eq("email", email)
      .maybeSingle();
    if (error) throw DbError("사용자 조회에 실패했습니다.", error);
    if (!row) throw UserNotFound();
    const cur = row as { role: string; dma_user_id: string | null };
    if (cur.role === "viewer") throw ValidationFailed("role: viewer 는 DMA 를 연결할 수 없어요");
    // 이미 연결된 사용자를 다른 DMA id 로 갈아 끼우지 않는다 — 정본 가드는 DB(생성 RPC 의 DMA_LINKED · 29-27), 여기는 앞단.
    if (cur.dma_user_id) throw DmaLinked();
    const account = await registeredAccount(supabase, dma.account);

    const results = relayResults(
      await relay.createDmaUser({ email, ...dma, account }, req.adminEmail!),
      "dma-link",
    );
    audit(req, "dma-link", email, { dma: maskDmaUserId(dma.dmaUserId), servers: results.map((x) => `${x.server}:${x.outcome}`) });
    res.json({ results, relayNotified: await notifyAccess(req, "dma-link") });
  } catch (e) {
    next(e);
  }
});

// --- POST /dma-users/:dma/password — 비밀번호 변경 (D-08 · 열린 세션 무통지) ---
adminRouter.post("/dma-users/:dma/password", async (req, res, next) => {
  try {
    const { dma } = parseOrThrow(dmaParam, req.params);
    const { password } = parseOrThrow(AdminPasswordSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const results = relayResults(await relay.changePassword(dma, password, req.adminEmail!), "dma-password");
    audit(req, "dma-password", maskDmaUserId(dma), { servers: results.map((x) => `${x.server}:${x.outcome}`) });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- PUT /dma-users/:dma/accounts — 계좌 추가 · 값 변경 · 등록 서버 토글 ---
adminRouter.put("/dma-users/:dma/accounts", async (req, res, next) => {
  try {
    const { dma } = parseOrThrow(dmaParam, req.params);
    const parsed = parseOrThrow(AdminPutAccountSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const supabase = req.app.locals.supabase as SupabaseClient;
    // 계좌 값은 마스터가 정본(quick 261106-lwu) — orderEndpoint · servers 는 웹 값 그대로.
    const body = { ...parsed, account: await registeredAccount(supabase, parsed.account) };
    const results = relayResults(await relay.putAccount(dma, body, req.adminEmail!), "dma-account-put");
    audit(req, "dma-account-put", maskDmaUserId(dma), {
      broker: body.account.broker,
      servers: results.map((x) => `${x.server}:${x.outcome}`),
      // 30-03 — 주문자 IP/MAC 은 값 대신 플래그만(사용자 PC 식별 정보). 두 칸 모두 빈 값 = 미설정으로 되돌리기.
      ...(body.orderEndpoint
        ? { orderEndpoint: body.orderEndpoint.orderIp === "" && body.orderEndpoint.orderMac === "" ? "clear" : "set" }
        : {}),
    });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- DELETE /dma-users/:dma/accounts/:broker/:accountNo — 계좌 제거 (마지막 계좌는 relay 409 LAST_ACCOUNT) ---
adminRouter.delete("/dma-users/:dma/accounts/:broker/:accountNo", async (req, res, next) => {
  try {
    const { dma, broker, accountNo } = parseOrThrow(dmaAccountParam, req.params);
    const relay = requireRelayAdmin(req);
    const results = relayResults(
      await relay.removeAccount(dma, broker, accountNo, req.adminEmail!),
      "dma-account-remove",
    );
    audit(req, "dma-account-remove", maskDmaUserId(dma), {
      broker,
      servers: results.map((x) => `${x.server}:${x.outcome}`),
    });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- POST /dma-users/:dma/accounts/:broker/:accountNo/server-only — 「서버에만 있음」 계좌 연결 · 서버에서 빼기 (quick 261107-moq) ---
//   relay 계약 1:1 — action 판정 · 원천 확인은 relay · DB(409 NOT_SERVER_ONLY · NO_DMA_USER 그대로).
adminRouter.post("/dma-users/:dma/accounts/:broker/:accountNo/server-only", async (req, res, next) => {
  try {
    const { dma, broker, accountNo } = parseOrThrow(dmaAccountParam, req.params);
    const { action } = parseOrThrow(AdminServerOnlyAccountSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const results = relayResults(
      await relay.serverOnlyAccount(dma, broker, accountNo, action, req.adminEmail!),
      "dma-account-server-only",
    );
    audit(req, "dma-account-server-only", maskDmaUserId(dma), {
      broker,
      action,
      servers: results.map((x) => `${x.server}:${x.outcome}`),
    });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server — 계좌 주문 서버 지정 (29-37 G-1 ⑥) ---
//   쓰기는 relay → RPC 한 길(D-07) — 지정 적재기 즉시 재적재가 같은 relay 프로세스에서 일어나야 라우팅 · 재수립이 곧바로 따른다.
adminRouter.put("/dma-users/:dma/accounts/:broker/:accountNo/order-server", async (req, res, next) => {
  try {
    const { dma, broker, accountNo } = parseOrThrow(dmaAccountParam, req.params);
    const { serverKey } = parseOrThrow(AdminOrderServerSchema, req.body ?? {});
    if (serverKey !== null && brokerOfServerKey(serverKey) !== broker) {
      throw ValidationFailed(`serverKey: ${serverKey} 는 ${broker} 계좌의 서버가 아니에요`);
    }
    const relay = requireRelayAdmin(req);
    const r = await relay.setAccountOrderServer(dma, broker, accountNo, serverKey, req.adminEmail!);
    let orderServer: string | null;
    try {
      ({ orderServer } = relayOrderServer(r, "dma-order-server"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        audit(req, "dma-order-server", maskDmaUserId(dma), { broker, rejected: e.code });
      }
      throw e;
    }
    audit(req, "dma-order-server", maskDmaUserId(dma), { broker, orderServer });
    res.json({ ok: true, orderServer });
  } catch (e) {
    next(e);
  }
});

// --- PUT /dma-users/:dma/accounts/:broker/:accountNo/budget — 계좌 예수금 (Phase 36 · op 6 · D-01 · D-06) ---
//   relay 가 active 등록 서버마다 op 6 fan-out → { results } 그대로. 결과 해석(code 0 만 ok)은 웹 몫 · 감사 줄에 계좌번호 없음.
adminRouter.put("/dma-users/:dma/accounts/:broker/:accountNo/budget", async (req, res, next) => {
  try {
    const { dma, broker, accountNo } = parseOrThrow(dmaAccountParam, req.params);
    const { budgetKrw } = parseOrThrow(AdminAccountBudgetSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const results = relayResults(
      await relay.setAccountBudget(dma, broker, accountNo, { budgetKrw }, req.adminEmail!),
      "dma-account-budget",
    );
    audit(req, "dma-account-budget", maskDmaUserId(dma), {
      broker,
      budgetKrw,
      servers: results.map((x) => `${x.server}:${x.outcome}`),
    });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- PUT /dma-users/:dma/accounts/:broker/:accountNo/fee — 계좌 수수료 · 매도세 (Phase 36 · op 7 · D-02 · D-06) ---
//   두 값을 함께 보낸다 · 0~10000 범위는 웹이 막는다(여기서 400 을 내면 gh-trade code 1 「범위 밖」 이 화면에 닿지 않는다).
adminRouter.put("/dma-users/:dma/accounts/:broker/:accountNo/fee", async (req, res, next) => {
  try {
    const { dma, broker, accountNo } = parseOrThrow(dmaAccountParam, req.params);
    const { feePpm, sellTaxPpm } = parseOrThrow(AdminAccountFeeSchema, req.body ?? {});
    const relay = requireRelayAdmin(req);
    const results = relayResults(
      await relay.setAccountFee(dma, broker, accountNo, { feePpm, sellTaxPpm }, req.adminEmail!),
      "dma-account-fee",
    );
    audit(req, "dma-account-fee", maskDmaUserId(dma), {
      broker,
      feePpm,
      sellTaxPpm,
      servers: results.map((x) => `${x.server}:${x.outcome}`),
    });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});

// --- POST /dma-users/:dma/reconcile — 「다시 반영」(의도 대 87 차이만) ---
adminRouter.post("/dma-users/:dma/reconcile", async (req, res, next) => {
  try {
    const { dma } = parseOrThrow(dmaParam, req.params);
    const relay = requireRelayAdmin(req);
    const results = relayResults(await relay.reconcile(dma, req.adminEmail!), "dma-reconcile");
    audit(req, "dma-reconcile", maskDmaUserId(dma), { servers: results.map((x) => `${x.server}:${x.outcome}`) });
    res.json({ results });
  } catch (e) {
    next(e);
  }
});
