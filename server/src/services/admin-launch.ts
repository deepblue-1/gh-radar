import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LAUNCH_RANGE_DAYS,
  LAUNCH_TAIL_PROBE_PROFILES,
  launchPlanProfileOf,
  launchServerKeysOf,
  launchTailProbeProfileOf,
  type AdminServerResult,
  type DmaBroker,
  type LaunchFire,
  type LaunchMarket,
  type LaunchMapResponse,
  type LaunchOrdersResponse,
  type LaunchPlanChangeRow,
  type LaunchPlanRelaySetResponse,
  type LaunchPlanServer,
  type LaunchRange,
  type LaunchTailProbeChangeRow,
  type LaunchTailProbeFire,
  type LaunchTailProbeRelaySetResponse,
} from "@gh-radar/shared";

import { ApiError } from "../errors.js";
import { logger } from "../logger.js";
import {
  RELAY_CONNECT_TIMEOUT_CODE,
  RELAY_FAILED_MESSAGE,
  isRelayErrorBody,
  type RelayAdminClient,
  type RelayAdminResponse,
} from "./relay-admin-client.js";

/**
 * Phase 35 D-20 — 발사 경계 지도 어드민 **조회 전용** 서비스.
 *
 * 서비스롤 `SupabaseClient` 를 인자로 받는 순수 함수 모듈. 헬퍼(DbError · causeOf · shapeCause · isObject)는
 * `accum-report.ts` 에서 복제한다 — 공용화하지 않는다(서비스 모듈마다 독립 · teamflow-report 규약).
 *
 * ── 방어선 ──────────────────────────────────────────────────
 *   인가     어드민 판정은 라우트 관문(requireAuth → requireAdmin · DB role 매 요청)이 한다. 여기에는 DMA 게이트가 없다 —
 *            RPC 가 사용자 id 를 받지 않는다(어드민 전용 · 계좌 · 사용자 열 그대로 · D-02).
 *   T-19-01  RPC EXECUTE 는 service_role 전용(anon · authenticated 명시 REVOKE — 35-02 마이그레이션).
 *   T-15-07  DB 오류 원문은 응답에 싣지 않는다(고정 문구 DB_ERROR). 원문은 `cause` 로 실어 errorHandler 가 warn 로그에만 남긴다.
 *   모양     웹이 `dates` · `heads` · `pieces` 를 바로 순회한다 — 배열이 아니면 렌더 예외 대신 500 `DB_ERROR`.
 *   D-20     행은 RPC 가 실은 열 이름 그대로(snake_case) 통과한다 — 매퍼도 경계 계산도 없다(계산은 웹 shared 한 벌).
 *
 * ★ Cloud Run → Supabase 왕복이 지연을 지배하므로 요청 하나 = RPC **1회**(jsonb 스칼라 — max_rows 무관).
 */

const DbError = (msg: string, cause: unknown) => new ApiError(500, "DB_ERROR", msg, cause);

/** PostgREST 오류에서 로그에 남길 필드만 — 객체 통째로 싣지 않는다. */
const causeOf = (e: { message?: string; code?: string; details?: string | null; hint?: string | null }) => ({
  code: e.code,
  message: e.message,
  details: e.details ?? undefined,
  hint: e.hint ?? undefined,
});
/** 응답 모양 위반 — 무엇이 왔는지(타입)만. 행 값(계좌 등)은 싣지 않는다. */
const shapeCause = (what: string, v: unknown) => ({
  reason: `${what} 모양 위반`,
  type: Array.isArray(v) ? "array" : v === null ? "null" : typeof v,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 객체가 아니거나 `keys` 중 배열이 아닌 키가 있으면 500 — 첫 위반 키를 cause 에 남긴다. */
function assertArrays(fn: string, fail: string, data: unknown, keys: readonly string[]): asserts data is Record<string, unknown> {
  if (!isObject(data)) throw DbError(fail, shapeCause(fn, data));
  for (const k of keys) {
    if (!Array.isArray(data[k])) throw DbError(fail, shapeCause(`${fn}.${k}`, data[k]));
  }
}

const ORDERS_FAIL = "발사 주문 내역 조회에 실패했습니다.";

/**
 * 주문 내역 하루치. `d` 생략 = 조각이 있는 최신 거래일. 행 없는 날짜는 200 `heads: [] · pieces: []` 그대로(빈 상태).
 */
export async function getLaunchOrders(
  supabase: SupabaseClient,
  d: string | undefined,
): Promise<LaunchOrdersResponse> {
  const { data, error } = await supabase.rpc("launch_orders_for_admin", { p_date: d ?? null });
  if (error) throw DbError(ORDERS_FAIL, causeOf(error));
  assertArrays("launch_orders_for_admin", ORDERS_FAIL, data, ["dates", "heads", "pieces"]);
  return data as unknown as LaunchOrdersResponse;
}

const MAP_FAIL = "발사 경계 지도 조회에 실패했습니다.";

/**
 * 경계 지도 — 발사 기준(`fire`) 하나의 최근 거래일(`range` → `p_days` = LAUNCH_RANGE_DAYS · all = null) 조각 + 최신 머리.
 * 날·패널 분류 · 리본은 웹이 shared `launchDaysOf` 로 계산한다(server 는 계산하지 않는다 · D-20).
 */
export async function getLaunchMap(
  supabase: SupabaseClient,
  fire: LaunchFire,
  range: LaunchRange,
): Promise<LaunchMapResponse> {
  const { data, error } = await supabase.rpc("launch_map_for_admin", {
    p_fire: fire,
    p_days: LAUNCH_RANGE_DAYS[range],
  });
  if (error) throw DbError(MAP_FAIL, causeOf(error));
  assertArrays("launch_map_for_admin", MAP_FAIL, data, ["days", "heads", "pieces"]);
  return data as unknown as LaunchMapResponse;
}

// ─────────────────────────────────────────────────────────────────────────────
// 범위 7 (35-13) — 발사 계획 · 변경 이력(D-25 · D-27 · D-29 · D-30)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 발사 서버 목록 상한 — relay `LAUNCH_PLAN_MAX_SERVERS` 와 같은 값(넘으면 relay 가 계획 조회 요청 전체를 400 으로 거절한다).
 * 목록 라우트와 계획 조회가 같은 목록을 쓰므로 여기서 자른다.
 */
const LAUNCH_SERVERS_MAX = 8;

const SERVERS_FAIL = "발사 서버 목록 조회에 실패했습니다.";

/**
 * 발사 서버 목록(quick-261203-che) — 서버 레지스트리 `dma_servers` 를 1회 읽어 켜진 서버 키를 서버 관리 화면 순으로
 * (켜짐 판정 · 순서 = shared `launchServerKeysOf` 한 곳). 필터 없이 읽는다(표는 몇 행 · 판정은 shared 한 벌).
 * GET /launch/servers(칩)와 GET /launch/plan(relay 계획 조회 대상)이 이 함수 하나를 써서 칩과 계획 키가 언제나 같다.
 * - 조회 오류 · 배열 아님 → 500 DB_ERROR. 정적 목록으로 대신하지 않는다(조용한 대체 금지).
 * - 8대를 넘으면 앞 8대 + warn 1줄(키 수만 · 표 원문 금지).
 */
export async function readLaunchServerKeys(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.from("dma_servers").select("key, broker, enabled, sort_order");
  if (error) throw DbError(SERVERS_FAIL, causeOf(error));
  if (!Array.isArray(data)) throw DbError(SERVERS_FAIL, shapeCause("dma_servers", data));
  const keys = launchServerKeysOf(
    (data as { key: string; broker: DmaBroker; enabled: boolean; sort_order: number }[]).map((r) => ({
      key: r.key,
      broker: r.broker,
      enabled: r.enabled,
      sortOrder: r.sort_order,
    })),
  );
  if (keys.length <= LAUNCH_SERVERS_MAX) return keys;
  logger.warn(
    { launch: { op: "servers", total: keys.length, kept: LAUNCH_SERVERS_MAX } },
    "[admin-launch] 켜진 발사 서버가 상한을 넘어 앞 서버만 씀",
  );
  return keys.slice(0, LAUNCH_SERVERS_MAX);
}

/** relay 클라이언트가 없을 때(env 미설정 · 로컬) 서버 칸 문구. */
export const RELAY_NOT_CONFIGURED_MESSAGE = "relay 연결이 설정되지 않았어요";

/** 저장 요청을 relay 로 보낸 뒤 응답을 못 받았을 때(결과 모름 · timeout) 문구 — 반영됐을 수 있다(35 CR-01). */
export const RELAY_UNKNOWN_SAVE_MESSAGE = "relay 응답을 받지 못했어요 — 반영됐을 수 있어요. 지금 계획을 다시 읽어 확인하세요.";

/** 이력 읽기 한도 — 조합(gateway × fire × market)별 최근 N(+ 마지막 ok · 35-12 RPC). */
export const LAUNCH_PLAN_CHANGES_LIMIT = 20;

const CHANGES_FAIL = "발사 계획 이력 조회에 실패했습니다.";

/** 변경 이력 — RPC `launch_plan_changes_for_admin` 1회 → `changes`. 배열이 아니면 500(웹이 바로 순회한다). */
export async function getLaunchPlanChanges(supabase: SupabaseClient): Promise<LaunchPlanChangeRow[]> {
  const { data, error } = await supabase.rpc("launch_plan_changes_for_admin", { p_limit: LAUNCH_PLAN_CHANGES_LIMIT });
  if (error) throw DbError(CHANGES_FAIL, causeOf(error));
  assertArrays("launch_plan_changes_for_admin", CHANGES_FAIL, data, ["changes"]);
  return data.changes as LaunchPlanChangeRow[];
}

const TAIL_PROBE_CHANGES_FAIL = "발사 탐침 이력 조회에 실패했습니다.";

/**
 * 탐침 변경 이력(quick-261107-l7w · 시장별 quick-261125-lju) — RPC `launch_tail_probe_changes_for_admin` 1회 → `tail_probe_changes`.
 * 배열이 아니면 500(웹이 바로 순회한다). 계획 이력과 같은 한도(키별 최근 N + 마지막 ok).
 */
export async function getLaunchTailProbeChanges(supabase: SupabaseClient): Promise<LaunchTailProbeChangeRow[]> {
  const { data, error } = await supabase.rpc("launch_tail_probe_changes_for_admin", { p_limit: LAUNCH_PLAN_CHANGES_LIMIT });
  if (error) throw DbError(TAIL_PROBE_CHANGES_FAIL, causeOf(error));
  assertArrays("launch_tail_probe_changes_for_admin", TAIL_PROBE_CHANGES_FAIL, data, ["tail_probe_changes"]);
  return data.tail_probe_changes as LaunchTailProbeChangeRow[];
}

/** 탐침 프로파일 — shared `LAUNCH_TAIL_PROBE_PROFILES`(Q16 · N · G2 는 탐침 대상 아님 · 인박스 261125-sigan-ttaeng-g2 ⓑ). */
const TAIL_PROBE_PROFILES: readonly unknown[] = LAUNCH_TAIL_PROBE_PROFILES;

/**
 * ok 서버의 `tail_probes` — 없음(구 서버 · 와이어 대기) 또는 배열이고 원소마다 { profile Q16|N · count · step_us number } +
 * 선택 market(K|Q) · offsets_us(number 배열 · quick-261125-lju 시장별 행).
 */
const isTailProbes = (v: unknown): boolean =>
  v === undefined ||
  (Array.isArray(v) &&
    v.every(
      (t) =>
        isObject(t) &&
        TAIL_PROBE_PROFILES.includes(t.profile) &&
        typeof t.count === "number" &&
        typeof t.step_us === "number" &&
        (t.market === undefined || t.market === "K" || t.market === "Q") &&
        (t.offsets_us === undefined || isNumberArray(t.offsets_us)),
    ));

/** relay 가 준 서버 값 하나가 `LaunchPlanServer` 모양인지 — 아니면 그 서버는 offline 으로 접는다. */
function isLaunchPlanServer(v: unknown): v is LaunchPlanServer {
  if (!isObject(v)) return false;
  switch (v.status) {
    case "ok":
      return (
        Array.isArray(v.entries) &&
        isTailProbes(v.tail_probes) &&
        (v.kyobo_q16_combined === undefined || typeof v.kyobo_q16_combined === "boolean")
      );
    case "failed":
      return typeof v.code === "number" && typeof v.message === "string";
    case "offline":
    case "timeout":
    case "skipped":
      return v.message === undefined || typeof v.message === "string";
    default:
      return false;
  }
}

const allServers = (keys: readonly string[], v: LaunchPlanServer): Record<string, LaunchPlanServer> =>
  Object.fromEntries(keys.map((k) => [k, v]));

/**
 * 서버별 현재 계획(D-25) — relay `launchPlans` 1회. **실패해도 throw 하지 않는다**: relay 없음 · 못 닿음(0) · 비200 · 모양 위반 ·
 * relay 가 빠뜨린 서버는 `{ status: "offline", message }` — 웹이 대신 값(최신 머리)으로 그리고 「계획 고치기」 를 끈다.
 * 반환 키 = 레지스트리 켜진 서버 순서(`keys` = `readLaunchServerKeys`). `keys` 가 비면 relay 를 부르지 않고 `{}`.
 * 로그에는 relay status 와 offline 으로 접은 서버 키만(바디 원문 금지).
 */
export async function readLaunchPlanServers(
  relay: RelayAdminClient | undefined,
  adminEmail: string,
  keys: readonly string[],
): Promise<Record<string, LaunchPlanServer>> {
  if (keys.length === 0) return {};
  if (!relay) return allServers(keys, { status: "offline", message: RELAY_NOT_CONFIGURED_MESSAGE });
  const offline: LaunchPlanServer = { status: "offline", message: RELAY_FAILED_MESSAGE };
  let status = 0;
  try {
    const r = await relay.launchPlans(keys, adminEmail);
    status = r.status;
    const servers: unknown = r.status === 200 && isObject(r.data) ? r.data.servers : undefined;
    if (isObject(servers)) {
      const out: Record<string, LaunchPlanServer> = {};
      const folded: string[] = [];
      for (const k of keys) {
        const v = servers[k];
        if (isLaunchPlanServer(v)) out[k] = v;
        else {
          out[k] = offline;
          folded.push(k);
        }
      }
      if (folded.length > 0) {
        logger.warn(
          { relay: { op: "launch-plan-get", status, offline: folded } },
          "[admin-launch] 발사 계획 조회 일부 서버 모양 위반 · 누락 → offline",
        );
      }
      return out;
    }
  } catch {
    // 닿지 못함과 같게 본다(status 0).
  }
  logger.warn({ relay: { op: "launch-plan-get", status } }, "[admin-launch] 발사 계획 조회 실패 → offline");
  return allServers(keys, offline);
}

const RECORD_FAIL = "발사 계획 이력 기록에 실패했습니다.";

/** 이력 1행 기록(D-29 · 시도마다 · 실패 포함) — RPC `launch_plan_change_record` `{ p }` 1회 → 기록된 행. */
export async function recordLaunchPlanChange(
  supabase: SupabaseClient,
  input: Omit<LaunchPlanChangeRow, "id" | "at">,
): Promise<LaunchPlanChangeRow> {
  const { data, error } = await supabase.rpc("launch_plan_change_record", { p: input });
  if (error) throw DbError(RECORD_FAIL, causeOf(error));
  if (!isObject(data)) throw DbError(RECORD_FAIL, shapeCause("launch_plan_change_record", data));
  return data as unknown as LaunchPlanChangeRow;
}

const OUTCOMES: readonly string[] = ["ok", "failed", "timeout", "offline", "skipped"];

/** relay 저장 결과가 이 서버의 `AdminServerResult` 인지 — 다른 서버 결과 · 어휘 밖 outcome 은 모양 위반. */
function isServerResultOf(v: unknown, gateway: string): v is AdminServerResult {
  return (
    isObject(v) &&
    v.server === gateway &&
    typeof v.outcome === "string" &&
    OUTCOMES.includes(v.outcome) &&
    (v.code === undefined || typeof v.code === "number") &&
    (v.message === undefined || typeof v.message === "string")
  );
}

const isNumberArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === "number");

/**
 * 연결 단계 오류 코드 — 요청이 relay 에 닿지 않았다(확정 미반영 · 35 R2-WR-03). 타임아웃(`ECONNABORTED` · `ETIMEDOUT`) ·
 * `ECONNRESET` · `UNKNOWN` 은 보낸 뒤일 수 있어 넣지 않는다(결과 모름 = timeout).
 * `CONNECT_TIMEOUT`(35 R3-IN-04) = relay 클라이언트가 TCP 연결 전에 끊었다(relay VM 정지 · SYN 무응답) — 요청 바이트를 하나도 쓰지
 * 않았다(`RelayConnectCapAgent`). 응답 대기 타임아웃은 여전히 `ECONNABORTED`(결과 모름)다.
 */
const NOT_SENT_NET_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  RELAY_CONNECT_TIMEOUT_CODE,
]);

/**
 * relay 가 `launchPlan.set()` 을 부르기 **전에** 거절한 응답인가 — 그렇다면 op 8 은 나가지 않았다(확정 미반영 · 35 R2-WR-03).
 *   - status 0 + 연결 단계 오류 코드(`NOT_SENT_NET_CODES` — relay 재배포 · 재기동 중 연결 거부 · relay VM 정지로 연결 단계 상한 등)
 *   - 400(zod 경로 · 바디 · 요청자 이메일) · 401(공유 비밀 불일치) · 404(라우트 없음 = 구 relay) — 모두 핸들러 앞단
 *   - 503 `LAUNCH_PLAN_UNAVAILABLE`(relay 에 발사 계획 경로가 결선되지 않음 — `launchPlanOf` 가 set 전에 던진다)
 *   - 503 `LAUNCH_TAIL_PROBE_UNAVAILABLE`(quick-261107-l7w — relay 탐침 목록 모드 와이어 대기 · setTailProbe 전에 던진다 · op 10 0건)
 *   (404 = 구 relay 가 탐침 경로를 모름 — 위 404 규칙으로 이미 미송신)
 * 그 밖(타임아웃 · 연결 리셋 · 다른 5xx · 모양 위반)은 relay 가 op 8 을 보냈을 수 있다 — 호출부가 timeout 으로 접는다.
 */
const RELAY_NOT_SENT_503: ReadonlySet<string> = new Set(["LAUNCH_PLAN_UNAVAILABLE", "LAUNCH_TAIL_PROBE_UNAVAILABLE"]);

function relayNotSent(r: RelayAdminResponse<unknown>): boolean {
  if (r.status === 0) return r.netCode !== undefined && NOT_SENT_NET_CODES.has(r.netCode);
  if (r.status === 400 || r.status === 401 || r.status === 404) return true;
  return r.status === 503 && isRelayErrorBody(r.data) && RELAY_NOT_SENT_503.has(r.data.error.code);
}

/** 이력 · 화면에 실어도 되는 오류 코드 모양 — 대문자 · 숫자 · 밑줄만(relay 오류 code · 네트워크 오류 코드). 아니면 싣지 않는다. */
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * `relayNotSent` 저장의 offline 문구 — 원인을 싣는다(35 R3-IN-02). 이 문구가 이력 `message` 로 남아(D-29) 「relay 재기동 중 거부」 와
 * 「공유 비밀 어긋남」 을 이력만으로 가를 수 있고, 화면 결과 줄은 「KB120 미반영: <이 문구>」 다(gh-trade 서버 연결 문제로 읽히지 않게).
 *   - status 0(연결 단계에서 막힘 — `ECONNREFUSED` 등) → 「relay 에 연결하지 못했어요(<코드>). 잠시 뒤 다시 시도하세요.」
 *     relay 재배포 · 재기동 중이면 시간이 지나 풀린다.
 *   - 400 · 401 · 404 · 503 → 「relay 가 거부했어요(<status> <relay 오류 code>). relay 설정 · 배포를 확인하세요.」 — 다시 시도로는
 *     풀리지 않는 설정 · 배포 결함(비밀 불일치 · 스키마 어긋남 · 구 relay).
 * 바디 원문(message)은 싣지 않는다 — code 만(`SAFE_CODE` 모양일 때).
 */
function relayNotSentMessage(r: RelayAdminResponse<unknown>): string {
  if (r.status === 0) {
    const code = r.netCode !== undefined && SAFE_CODE.test(r.netCode) ? `(${r.netCode})` : "";
    return `relay 에 연결하지 못했어요${code}. 잠시 뒤 다시 시도하세요.`;
  }
  const code = isRelayErrorBody(r.data) && SAFE_CODE.test(r.data.error.code) ? ` ${r.data.error.code}` : "";
  return `relay 가 거부했어요(${r.status}${code}). relay 설정 · 배포를 확인하세요.`;
}

/**
 * 계획 저장(D-27) — relay `setLaunchPlan` 1회. **throw 하지 않는다** — 호출부가 이 결과로 이력 1행을 남긴다(D-29).
 *   - relay 미설정 → `offline`(`RELAY_NOT_CONFIGURED_MESSAGE`) — 요청을 보내지 않았으니 확정 미반영.
 *   - relay 에 닿지 못했거나 relay 가 핸들러 앞단에서 거절(`relayNotSent` — 연결 거부 · 400 · 401 · 404 · 503
 *     `LAUNCH_PLAN_UNAVAILABLE`) → `offline`(`relayNotSentMessage` — 원인 · 35 R3-IN-02) — op 8 이 나가지 않은 것이 확실하다(35 R2-WR-03). timeout 으로
 *     적으면 이력이 「반영됐을 수 있음」 으로 쌓여(relay 롤백 중이면 모든 저장) D-29 대조에 잡음이 된다.
 *   - 그 밖 요청을 보낸 뒤의 실패(타임아웃 · 연결 리셋(status 0) · 다른 비200 · 모양 위반) → `timeout`(= 결과 모름 ·
 *     `RELAY_UNKNOWN_SAVE_MESSAGE`) — relay 가 op 8 을 이미 보냈을 수 있다(35 CR-01). offline 으로 적으면 이력에 「서버 연결 안 됨」
 *     으로 굳어 D-29 대조가 틀어진다. 웹은 timeout 이면 계획을 다시 읽는다.
 *   `before_us` · `plan` 은 둘 다 null. relay 의 plan 은 op 8 뒤 재조회 값 — 그대로 싣는다. 로그에는 relay status 만(바디 원문 금지).
 */
export async function saveLaunchPlanViaRelay(
  relay: RelayAdminClient | undefined,
  adminEmail: string,
  gateway: string,
  fire: LaunchFire,
  market: LaunchMarket,
  offsets_us: number[],
): Promise<LaunchPlanRelaySetResponse> {
  if (!relay) {
    return { result: { server: gateway, outcome: "offline", message: RELAY_NOT_CONFIGURED_MESSAGE }, before_us: null, plan: null };
  }
  let status = 0;
  try {
    const r = await relay.setLaunchPlan(gateway, { profile: launchPlanProfileOf(fire), market, offsets_us }, adminEmail);
    status = r.status;
    if (relayNotSent(r)) {
      logger.warn(
        { relay: { op: "launch-plan-put", status, ...(r.netCode !== undefined ? { code: r.netCode } : {}) } },
        "[admin-launch] 발사 계획 저장 relay 가 보내기 전에 막힘 → offline(확정 미반영)",
      );
      return { result: { server: gateway, outcome: "offline", message: relayNotSentMessage(r) }, before_us: null, plan: null };
    }
    const d: unknown = r.data;
    if (
      r.status === 200 &&
      isObject(d) &&
      isServerResultOf(d.result, gateway) &&
      (d.before_us === null || isNumberArray(d.before_us)) &&
      (d.plan === null || isLaunchPlanServer(d.plan))
    ) {
      return { result: d.result, before_us: d.before_us, plan: d.plan };
    }
  } catch {
    // 닿지 못함과 같게 본다(status 0).
  }
  logger.warn({ relay: { op: "launch-plan-put", status } }, "[admin-launch] 발사 계획 저장 relay 실패 → timeout(결과 모름)");
  return { result: { server: gateway, outcome: "timeout", message: RELAY_UNKNOWN_SAVE_MESSAGE }, before_us: null, plan: null };
}

// ─────────────────────────────────────────────────────────────────────────────
// quick-261107-l7w · quick-261125-lju — 탐침 저장 · 이력 기록
// ─────────────────────────────────────────────────────────────────────────────

const TAIL_PROBE_RECORD_FAIL = "발사 탐침 이력 기록에 실패했습니다.";

/** 탐침 이력 1행 기록(시도마다 · 실패 포함 · 목록 모드) — RPC `launch_tail_probe_change_record` `{ p }` 1회 → 기록된 행. */
export async function recordLaunchTailProbeChange(
  supabase: SupabaseClient,
  input: Omit<LaunchTailProbeChangeRow, "id" | "at">,
): Promise<LaunchTailProbeChangeRow> {
  const { data, error } = await supabase.rpc("launch_tail_probe_change_record", { p: input });
  if (error) throw DbError(TAIL_PROBE_RECORD_FAIL, causeOf(error));
  if (!isObject(data)) throw DbError(TAIL_PROBE_RECORD_FAIL, shapeCause("launch_tail_probe_change_record", data));
  return data as unknown as LaunchTailProbeChangeRow;
}

/**
 * 탐침 저장(quick-261125-lju) — relay `setLaunchTailProbe` 1회 · 바디 { profile, market, offsets_us }. 규칙은 `saveLaunchPlanViaRelay`
 * 와 같다(**throw 하지 않는다** — 호출부가 이력 1행):
 *   - relay 미설정 → offline(`RELAY_NOT_CONFIGURED_MESSAGE`).
 *   - `relayNotSent`(연결 거부 · 400 · 401 · 404 = 구 relay · 503 `LAUNCH_TAIL_PROBE_UNAVAILABLE` = 와이어 대기 · 503
 *     `LAUNCH_PLAN_UNAVAILABLE`) → offline(`relayNotSentMessage` — 원인) · op 10 은 나가지 않았다(확정 미반영).
 *   - 200 모양(result 가 이 서버 · before null 또는 number 배열 · plan null 또는 `LaunchPlanServer`) → 그대로.
 *   - 그 밖(타임아웃 · 리셋 · 다른 5xx · 모양 위반) → timeout(`RELAY_UNKNOWN_SAVE_MESSAGE` — 결과 모름).
 * 로그에는 relay status 만(바디 원문 금지).
 */
export async function saveLaunchTailProbeViaRelay(
  relay: RelayAdminClient | undefined,
  adminEmail: string,
  gateway: string,
  fire: LaunchTailProbeFire,
  market: LaunchMarket,
  offsets: number[],
): Promise<LaunchTailProbeRelaySetResponse> {
  if (!relay) {
    return { result: { server: gateway, outcome: "offline", message: RELAY_NOT_CONFIGURED_MESSAGE }, before: null, plan: null };
  }
  let status = 0;
  try {
    const r = await relay.setLaunchTailProbe(
      gateway,
      { profile: launchTailProbeProfileOf(fire), market, offsets_us: offsets },
      adminEmail,
    );
    status = r.status;
    if (relayNotSent(r)) {
      logger.warn(
        { relay: { op: "launch-tail-probe-put", status, ...(r.netCode !== undefined ? { code: r.netCode } : {}) } },
        "[admin-launch] 발사 탐침 저장 relay 가 보내기 전에 막힘 → offline(확정 미반영)",
      );
      return { result: { server: gateway, outcome: "offline", message: relayNotSentMessage(r) }, before: null, plan: null };
    }
    const d: unknown = r.data;
    if (
      r.status === 200 &&
      isObject(d) &&
      isServerResultOf(d.result, gateway) &&
      (d.before === null || isNumberArray(d.before)) &&
      (d.plan === null || isLaunchPlanServer(d.plan))
    ) {
      return {
        result: d.result,
        before: d.before === null ? null : [...d.before],
        plan: d.plan,
      };
    }
  } catch {
    // 닿지 못함과 같게 본다(status 0).
  }
  logger.warn({ relay: { op: "launch-tail-probe-put", status } }, "[admin-launch] 발사 탐침 저장 relay 실패 → timeout(결과 모름)");
  return { result: { server: gateway, outcome: "timeout", message: RELAY_UNKNOWN_SAVE_MESSAGE }, before: null, plan: null };
}
