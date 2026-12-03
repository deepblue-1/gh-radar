import {
  relayAdminClientFrom,
  type RelayAdminClient,
  type RelayAdminMethod,
  type RelayAdminResponse,
} from "../../src/services/relay-admin-client";

/**
 * Phase 29 (29-13) — 가짜 relay. 실제 `relayAdminClientFrom` 래퍼를 쓰고 저수준 `request` 만 갈아 끼운다 —
 * 그래서 테스트가 단언하는 경로 · 바디는 운영 클라이언트가 실제로 보낼 문자열 그대로다(29-11 계약 표 1:1).
 *
 * `handler` 가 없거나 `undefined` 를 돌려주면 기본 응답:
 *   dma-users 계열 → 200 `{ results: [KB120 ok] }` (DELETE /dma-users/:dma 는 `deleted: true` 포함)
 *   reload        → 200 `{ ok: true, changed: true }`
 *   servers/status → 200 `{ servers: {} }`
 *   order-endpoints → 200 `{ servers: {} }` (30-03 — 전 서버 「확인 전」)
 *   account-costs   → 200 `{ servers: {} }` (36-04 — 전 서버 「확인 전」)
 *   quote-primary → 200 `{ ok: true }`
 *   GET launch-plan → 200 `{ servers: { KB120, KYOBO119, KYOBO112 } }` 셋 다 ok 4칸(35-13 · quick-261107-iep · `LAUNCH_PLAN_DEFAULT`)
 *                    — `opts.tailProbes` 면 서버마다 `tail_probes`(`LAUNCH_TAIL_PROBES_DEFAULT` 시장별 4행 · quick-261125-lju). 기본은 없음(구 서버).
 *   PUT launch-tail-probe/:server → 200 `{ result: { server, outcome: "ok" }, before: 그 (profile, market) 기본 목록, plan: 그 서버 기본 계획 +
 *                    tail_probes(보낸 profile · market 행만 바디 목록) }`(quick-261125-lju — relay 가 목록 모드 와이어를 붙인 뒤의 모양 ·
 *                    대기 503 은 handler 로 주입)
 *   PUT launch-plan/:server → 200 `{ result: { server, outcome: "ok" }, before_us: [-350,-345,-325], plan: 그 서버 기본 계획 }`
 *   (45-08) PUT accounts/:broker/:accountNo/budget → 200 `{ results: [KB120 ok] }` · POST …/budget-gate → 200 `{ ok: true }` ·
 *           POST …/budget-sync/baseline → 200 `{ ok: true, results: [KB120 ok] }` · POST …/budget-sync/pause → 200 `{ ok: true }`
 */

export type FakeRelayCall = {
  method: RelayAdminMethod;
  path: string;
  adminEmail: string;
  body?: unknown;
};

export type FakeRelayHandler = (
  call: FakeRelayCall,
) => RelayAdminResponse<unknown> | undefined | Promise<RelayAdminResponse<unknown> | undefined>;

export const OK_RESULTS = [{ server: "KB120", outcome: "ok", usersRev: "2" }];

/** 서버 1대의 기본 계획(ok · 4칸) — N 값만 서버마다 다르다. */
const planOf = (n: number) => ({
  status: "ok",
  plan_rev: 3,
  updated_at: "2026-10-27T22:41:00",
  entries: [
    { profile: "Q16", market: "K", offsets_us: [-340, -335, -320] },
    { profile: "Q16", market: "Q", offsets_us: [-350, -345, -325] },
    { profile: "N", market: "K", offsets_us: [n] },
    { profile: "N", market: "Q", offsets_us: [n] },
  ],
});

/** 가짜 relay 의 기본 발사 계획(35-13) — GET 기본 응답의 `servers`. */
export const LAUNCH_PLAN_DEFAULT: Record<string, ReturnType<typeof planOf>> = {
  KB120: planOf(-245),
  KYOBO119: planOf(-200),
  KYOBO112: planOf(-200),
};

/** 가짜 relay 의 기본 탐침(quick-261125-lju) — 4행 [Q16·K, N·K, Q16·Q, N·Q] · Q16 두 시장 2발 · N 꺼짐. */
export const LAUNCH_TAIL_PROBES_DEFAULT = [
  { profile: "Q16", count: 2, step_us: 0, market: "K", offsets_us: [-210, -200] },
  { profile: "N", count: 0, step_us: 0, market: "K", offsets_us: [] as number[] },
  { profile: "Q16", count: 2, step_us: 0, market: "Q", offsets_us: [-310, -300] },
  { profile: "N", count: 0, step_us: 0, market: "Q", offsets_us: [] as number[] },
];

export type FakeRelayOpts = {
  /** GET launch-plan 기본 응답의 ok 서버마다 `tail_probes` 를 싣는다(기본 false = 구 서버 · 와이어 대기). */
  tailProbes?: boolean;
};

const withTailProbes = (servers: Record<string, ReturnType<typeof planOf>>) =>
  Object.fromEntries(Object.entries(servers).map(([k, v]) => [k, { ...v, tail_probes: LAUNCH_TAIL_PROBES_DEFAULT }]));

function defaultResponse(call: FakeRelayCall, opts: FakeRelayOpts = {}): RelayAdminResponse<unknown> {
  if (/\/reload$/.test(call.path)) return { status: 200, data: { ok: true, changed: true } };
  if (call.path === "/internal/admin/servers/status") return { status: 200, data: { servers: {} } };
  if (call.path === "/internal/admin/order-endpoints") return { status: 200, data: { servers: {} } };
  if (call.path === "/internal/admin/account-costs") return { status: 200, data: { servers: {} } };
  if (/\/quote-primary$/.test(call.path)) return { status: 200, data: { ok: true } };
  if (call.method === "GET" && call.path.startsWith("/internal/admin/launch-plan")) {
    return { status: 200, data: { servers: opts.tailProbes ? withTailProbes(LAUNCH_PLAN_DEFAULT) : LAUNCH_PLAN_DEFAULT } };
  }
  if (call.method === "PUT" && call.path.startsWith("/internal/admin/launch-plan/")) {
    const server = decodeURIComponent(call.path.slice("/internal/admin/launch-plan/".length));
    return {
      status: 200,
      data: {
        result: { server, outcome: "ok" },
        before_us: [-350, -345, -325],
        plan: LAUNCH_PLAN_DEFAULT[server] ?? null,
      },
    };
  }
  if (call.method === "PUT" && call.path.startsWith("/internal/admin/launch-tail-probe/")) {
    const server = decodeURIComponent(call.path.slice("/internal/admin/launch-tail-probe/".length));
    const b = call.body as { profile: string; market: string; offsets_us: number[] };
    const base = LAUNCH_PLAN_DEFAULT[server];
    const prev = LAUNCH_TAIL_PROBES_DEFAULT.find((t) => t.profile === b.profile && t.market === b.market);
    return {
      status: 200,
      data: {
        result: { server, outcome: "ok" },
        before: prev ? [...prev.offsets_us] : null,
        plan:
          base === undefined
            ? null
            : {
                ...base,
                plan_rev: base.plan_rev + 1,
                tail_probes: LAUNCH_TAIL_PROBES_DEFAULT.map((t) =>
                  t.profile === b.profile && t.market === b.market
                    ? { ...t, count: b.offsets_us.length, offsets_us: [...b.offsets_us] }
                    : t,
                ),
              },
      },
    };
  }
  // Phase 45 (45-08) — 계좌 단위 경로 넷(relay 45-17 계약 · 이름 그대로). budget-gate · pause 는 `{ results }` 가 아니다.
  if (/^\/internal\/admin\/accounts\/[^/]+\/[^/]+\/budget-gate$/.test(call.path)) return { status: 200, data: { ok: true } };
  if (/^\/internal\/admin\/accounts\/[^/]+\/[^/]+\/budget-sync\/pause$/.test(call.path)) {
    return { status: 200, data: { ok: true } };
  }
  if (/^\/internal\/admin\/accounts\/[^/]+\/[^/]+\/budget-sync\/baseline$/.test(call.path)) {
    return { status: 200, data: { ok: true, results: OK_RESULTS } };
  }
  if (call.method === "PUT" && /^\/internal\/admin\/accounts\/[^/]+\/[^/]+\/budget$/.test(call.path)) {
    return { status: 200, data: { results: OK_RESULTS } };
  }
  if (call.method === "DELETE" && /^\/internal\/admin\/dma-users\/[^/]+$/.test(call.path)) {
    return { status: 200, data: { results: OK_RESULTS, deleted: true } };
  }
  return { status: 200, data: { results: OK_RESULTS } };
}

export function makeFakeRelay(handler?: FakeRelayHandler, opts: FakeRelayOpts = {}): {
  client: RelayAdminClient;
  calls: FakeRelayCall[];
} {
  const calls: FakeRelayCall[] = [];
  const request = async <T>(
    method: RelayAdminMethod,
    path: string,
    adminEmail: string,
    body?: unknown,
  ): Promise<RelayAdminResponse<T>> => {
    const call: FakeRelayCall = { method, path, adminEmail, ...(body === undefined ? {} : { body }) };
    calls.push(call);
    const r = (await handler?.(call)) ?? defaultResponse(call, opts);
    return r as RelayAdminResponse<T>;
  };
  return { client: relayAdminClientFrom(request), calls };
}

/** relay 업무 거부 본문(29-11 errorHandler 모양). */
export const relayReject = (status: number, code: string, message = `${code} 거부`) => ({
  status,
  data: { error: { code, message } },
});
