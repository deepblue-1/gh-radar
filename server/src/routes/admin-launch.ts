import { Router, type Router as RouterT } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  LaunchPlanChangeRow,
  LaunchPlanResponse,
  LaunchPlanSaveResponse,
  LaunchServersResponse,
  LaunchTailProbeChangeRow,
  LaunchTailProbeSaveResponse,
} from "@gh-radar/shared";

import { requireAuth } from "../middleware/require-auth.js";
import { requireAdmin } from "../middleware/require-admin.js";
import { ApiError, ValidationFailed } from "../errors.js";
import { logger } from "../logger.js";
import {
  LaunchMapQuery,
  LaunchOrdersQuery,
  LaunchPlanParams,
  LaunchPlanSaveBodySchema,
  LaunchTailProbeParams,
  LaunchTailProbeSaveBodySchema,
} from "../schemas/admin-launch.js";
import { audit } from "./admin.js";
import {
  getLaunchMap,
  getLaunchOrders,
  getLaunchPlanChanges,
  getLaunchTailProbeChanges,
  readLaunchPlanServers,
  readLaunchServerKeys,
  recordLaunchPlanChange,
  recordLaunchTailProbeChange,
  saveLaunchPlanViaRelay,
  saveLaunchTailProbeViaRelay,
} from "../services/admin-launch.js";
import type { RelayAdminClient } from "../services/relay-admin-client.js";

/**
 * Phase 35 D-20 — 발사 경계 지도 어드민(`/admin/launch`) **조회 전용** 라우트.
 *
 * - GET /launch/orders?d=YYYYMMDD : 주문 내역 하루치(`LaunchOrdersResponse`). `d` 생략 = 최신 거래일.
 * - GET /launch/map?fire=q16|n0930|g0830&range=10d|20d|all : 경계 지도(`LaunchMapResponse`). 기본 q16 · 10d.
 *   g0830 = KRX 08:30:00 G2(quick-261125-c2i).
 * - GET /launch/servers : 발사 서버 목록(`LaunchServersResponse` · quick-261203-che) — 서버 레지스트리 `dma_servers` 켜진 서버 키를
 *                      서버 관리 화면 순으로(`readLaunchServerKeys` · 상한 8). 웹 서버 칩 · 기본값이 이 목록을 따른다. 실패 = 500(정적 대체 없음).
 * - GET /launch/plan : 서버별 현재 발사 계획 + 변경 이력(`LaunchPlanResponse` · 35-13 D-25) — (레지스트리 목록 → relay 조회) ‖ 계획 이력 RPC ‖
 *                      탐침 이력 RPC `launch_tail_probe_changes_for_admin`(quick-261107-l7w)를 Promise.all 로 병렬
 *                      (relay 왕복 1 · Supabase 왕복은 병렬이라 직렬 증가 없음). 서버별 탐침 값은 relay 결과의 `tail_probes` ·
 *                      교보 16:00 합친 레인 스위치는 `kyobo_q16_combined`(quick-261125-lju).
 * - PUT /launch/plan/:gateway/:fire/:market `{ offsets_us }` : 계획 한 칸 저장(D-27 · D-29 · fire q16|n0930|g0830 — g0830 = G2 한 값 ·
 *                      그 시장 하나만) — relay 저장 1회(저장 직전 값 ·
 *                      저장 뒤 재조회 값까지) → 이력 1행 기록(결과와 무관 · 실패 포함) → `LaunchPlanSaveResponse` 200.
 * - PUT /launch/tail-probe/:gateway/:fire `{ market, offsets_us }` : 탐침 저장(quick-261125-lju · 정각 기준 시장별 µs 목록 ·
 *                      fire q16|n0930 만 — g0830 은 400 · G2 는 탐침 대상 아님) — relay 저장 1회(op 10 목록 모드 · 와이어
 *                      대기면 relay 503 → offline 확정 미반영) → 이력 1행(`launch_tail_probe_changes` 목록 모드 · 실패 포함) →
 *                      `LaunchTailProbeSaveResponse` 200. 교보 N 공통도 1건(웹이 K 로 보낸다 · gh-trade 가 두 행을 맞춘다).
 *
 * ── 방어선 ──────────────────────────────────────────────────
 *   T-15-03  `requireAuth()` — 미인증 401.
 *   D-20     `requireAdmin()` — DB role 을 매 요청 조회(토큰 클레임 아님). admin 이 아니면 403 · RPC 0회.
 *   T-19-01  RPC EXECUTE 는 service_role 전용 — 브라우저가 PostgREST 로 직접 부를 수 없다.
 *            표 `launch_pieces` · `launch_heads` 는 RLS 켬 · 정책 0 — 읽기 경로는 이 라우트 → RPC 뿐.
 *   D-02     계좌 · DMA 사용자 열을 그대로 싣는다 — 어드민 전용이라서다(이 라우터 밖으로 이 응답을 옮기지 말 것).
 *   입력     `d` 는 zod `^\d{8}$` + 실재 날짜 · `fire` · `range` 는 enum → 아니면 400(RPC 0회)
 *   T-15-07  에러는 전부 `next(e)` — `errorHandler` 가 프로덕션에서 원문을 감춘다
 *   D-25     GET /launch/plan · relay 실패(없음 · 못 닿음 · 비200 · 모양 위반)는 offline 200 — 웹이 대신 값으로 그린다.
 *            이력 RPC 실패만 500 DB_ERROR.
 *   D-29     PUT /launch/plan · 어떤 결과든(ok · failed · timeout · offline · skipped) 이력 1행 · 감사 줄 1. 이력 기록 실패는
 *            응답을 바꾸지 않고(change null) logger.error — 저장은 이미 서버에 들어갔을 수 있다(무로그 fail-safe 금지).
 *   D-30     PUT 입력은 구조만(gateway · fire · market enum · offsets_us 정수 1~64 · 추가 키 거부) → 400 · relay 0회 · RPC 0회.
 *            순서 · 범위는 웹(D-26 · D-34)과 gh-trade 서버(code 1)가 말한다.
 *   탐침     PUT /launch/tail-probe 도 같은 규칙 — 입력은 구조만(gateway · fire enum · market K|Q · offsets_us int32 0~64 · 추가 키
 *            거부) → 400 · relay 0 · RPC 0. 범위 · 발 수 · 순서는 웹 · gh-trade code 1. 어떤 결과든 이력 1행 · 감사 1줄 · 기록 실패는 change null.
 */

export const adminLaunchRouter: RouterT = Router();

// 관문은 /launch 경로에만 — adminRouter 의 전역 관문과 겹치면 역할 조회 왕복 +1(이 라우터는 adminRouter 앞에 마운트된다 · app.ts).
adminLaunchRouter.use("/launch", requireAuth(), requireAdmin());

adminLaunchRouter.get("/launch/orders", async (req, res, next) => {
  try {
    const parsed = LaunchOrdersQuery.safeParse(req.query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const supabase = req.app.locals.supabase as SupabaseClient;
    res.json(await getLaunchOrders(supabase, parsed.data.d));
  } catch (e) {
    next(e);
  }
});

adminLaunchRouter.get("/launch/map", async (req, res, next) => {
  try {
    const parsed = LaunchMapQuery.safeParse(req.query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const supabase = req.app.locals.supabase as SupabaseClient;
    res.json(await getLaunchMap(supabase, parsed.data.fire, parsed.data.range));
  } catch (e) {
    next(e);
  }
});

adminLaunchRouter.get("/launch/servers", async (req, res, next) => {
  try {
    const supabase = req.app.locals.supabase as SupabaseClient;
    const servers = await readLaunchServerKeys(supabase);
    res.json({ servers } satisfies LaunchServersResponse);
  } catch (e) {
    next(e);
  }
});

adminLaunchRouter.get("/launch/plan", async (req, res, next) => {
  try {
    const supabase = req.app.locals.supabase as SupabaseClient;
    const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
    const adminEmail = req.adminEmail!;
    // 레지스트리 목록은 이력 RPC 2개와 병렬 — relay 호출 앞에만 붙는다(앞에 따로 한 왕복 두지 않는다 · quick-261203-che).
    const [servers, changes, tail_probe_changes] = await Promise.all([
      readLaunchServerKeys(supabase).then((keys) => readLaunchPlanServers(relay, adminEmail, keys)),
      getLaunchPlanChanges(supabase),
      getLaunchTailProbeChanges(supabase),
    ]);
    res.json({ servers, changes, tail_probe_changes } satisfies LaunchPlanResponse);
  } catch (e) {
    next(e);
  }
});

adminLaunchRouter.put("/launch/plan/:gateway/:fire/:market", async (req, res, next) => {
  try {
    const params = LaunchPlanParams.safeParse(req.params);
    if (!params.success) {
      const issue = params.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const body = LaunchPlanSaveBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      const issue = body.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const { gateway, fire, market } = params.data;
    const { offsets_us } = body.data;
    const supabase = req.app.locals.supabase as SupabaseClient;

    const saved = await saveLaunchPlanViaRelay(
      req.app.locals.relayAdmin as RelayAdminClient | undefined,
      req.adminEmail!,
      gateway,
      fire,
      market,
      offsets_us,
    );
    const { result, plan } = saved;

    let change: LaunchPlanChangeRow | null = null;
    try {
      change = await recordLaunchPlanChange(supabase, {
        admin_email: req.adminEmail!,
        gateway,
        fire,
        market,
        before_us: saved.before_us,
        after_us: offsets_us,
        outcome: result.outcome,
        code: result.code ?? null,
        message: result.message ?? null,
        plan_rev: plan?.status === "ok" ? plan.plan_rev : null,
      });
    } catch (e) {
      logger.error(
        { gateway, fire, market, outcome: result.outcome, cause: e instanceof ApiError ? e.cause : undefined },
        "[admin-launch] 발사 계획 이력 기록 실패",
      );
    }

    audit(req, "launch-plan-put", `${gateway}/${fire}/${market}`, { outcome: result.outcome, code: result.code ?? null });
    res.json({ result, plan, change } satisfies LaunchPlanSaveResponse);
  } catch (e) {
    next(e);
  }
});

adminLaunchRouter.put("/launch/tail-probe/:gateway/:fire", async (req, res, next) => {
  try {
    const params = LaunchTailProbeParams.safeParse(req.params);
    if (!params.success) {
      const issue = params.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const body = LaunchTailProbeSaveBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      const issue = body.error.issues[0];
      throw ValidationFailed(`${issue.path.join(".")}: ${issue.message}`);
    }
    const { gateway, fire } = params.data;
    const { market, offsets_us } = body.data;
    const supabase = req.app.locals.supabase as SupabaseClient;

    const saved = await saveLaunchTailProbeViaRelay(
      req.app.locals.relayAdmin as RelayAdminClient | undefined,
      req.adminEmail!,
      gateway,
      fire,
      market,
      offsets_us,
    );
    const { result, plan } = saved;

    let change: LaunchTailProbeChangeRow | null = null;
    try {
      change = await recordLaunchTailProbeChange(supabase, {
        admin_email: req.adminEmail!,
        gateway,
        fire,
        market,
        before_count: null,
        before_step_us: null,
        after_count: null,
        after_step_us: null,
        before_offsets_us: saved.before,
        after_offsets_us: offsets_us,
        outcome: result.outcome,
        code: result.code ?? null,
        message: result.message ?? null,
        plan_rev: plan?.status === "ok" ? plan.plan_rev : null,
      });
    } catch (e) {
      logger.error(
        { gateway, fire, market, outcome: result.outcome, cause: e instanceof ApiError ? e.cause : undefined },
        "[admin-launch] 발사 탐침 이력 기록 실패",
      );
    }

    audit(req, "launch-tail-probe-put", `${gateway}/${fire}/${market}`, { outcome: result.outcome, code: result.code ?? null });
    res.json({ result, plan, change } satisfies LaunchTailProbeSaveResponse);
  } catch (e) {
    next(e);
  }
});
