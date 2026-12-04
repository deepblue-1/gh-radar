/**
 * Phase 29 Plan 11 — ADMIN-05 · D-07. relay Admin 내부 HTTP (`/internal/admin/*`) — Express(29-10 · 29-13)만 부른다.
 *
 * 마운트: `order-api.ts` 의 **공유 비밀 관문(`X-Relay-Secret`) 뒤 · 404 앞**. 이 라우터는 관문을 다시 걸지 않는다 — 관문을
 * 통과하지 못한 요청은 여기 닿지 않는다(경로 존재 여부도 새지 않는다 — T-15-06).
 *
 * 계약(정본 — 29-11 PLAN context 표 · Express 가 1:1 로 프록시한다):
 *   - 요청자 이메일 헤더 `x-admin-email`(감사용) — 없으면 400 `ADMIN_EMAIL_REQUIRED`.
 *   - 바디 16kb(order-api `express.json`) · zod. 검증 실패 400 `VALIDATION_FAILED`.
 *   - 응답 `AdminCommandResponse = { results: AdminServerResult[] }`(shared). 업무 거부 409 `{ error: { code, message } }`
 *     (`DMA_USER_EXISTS` · `NO_APP_USER` · `NO_DMA_USER` · `NO_SUCH_ACCOUNT` · `LAST_ACCOUNT` · `SERVER_BROKER_MISMATCH` · `NO_SERVERS` ·
 *     `DMA_LINKED` — 29-27 CR-01: 이미 DMA 가 연결된 웹 사용자로 생성. DB 가드가 정본이라 Express 사전 확인과의 경합에서도 같은 코드 ·
 *     `NOT_SERVER_ONLY` — quick 261107-moq: 「서버에만 있음」 계좌 동작의 87 원천 없음).
 *   - 시세 주 서버 전환(29-23 · D-11) `POST /servers/:key/quote-primary` → 200 `{ ok: true }` · 404 `NO_SUCH_SERVER` · 409
 *     `SERVER_DISABLED` · `QUOTE_SWITCH_FAILED`(옛 서버로 되돌림 · DB 무변경) · `QUOTE_SWITCH_BUSY`(진행 중). message 는 화면이 그대로
 *     보이는 한국어 문장이다(29-18).
 *
 * 계좌 주문 서버 지정(29-37 G-1 ⑥) `PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server` body `{ serverKey: <키> | null }` →
 * RPC `dma_admin_set_account_order_server` → 지정 적재기 즉시 재적재(꼬리 — 커밋 뒤 시작한 읽기 · `changed` → 29-36 재수립) →
 * 200 `{ ok: true, orderServer }`. null = 증권사 기본 주문 서버로. 레지스트리에 없는 키 · 형식 밖은 400, 그 계좌의 active 등록
 * 서버가 아니면(등록 안 됨 · removing · 다른 증권사) 409 `ORDER_SERVER_NOT_REGISTERED` · `NO_SUCH_ACCOUNT` · `NO_DMA_USER`.
 * 44 는 보내지 않는다 — gh-trade 는 지정을 모른다(와이어 무변경). 재적재 실패는 응답을 바꾸지 않는다(warn · 60초 주기가 잡는다).
 * 계좌 put · 계좌 제거 · 유저 삭제도 성공 응답 전에 같은 재적재를 건다 — DB 가 removing 전환(또는 settle)과 함께 지정을 지운 것을
 * 60초 주기를 기다리지 않고 라우팅에. 생성 · 비밀번호 · reconcile 은 지정을 바꾸지 않아 걸지 않는다.
 *
 * 「서버에만 있음」 계좌(quick 261107-moq · D-02 · D-03) `POST /dma-users/:dma/accounts/:broker/:accountNo/server-only` body
 * `{ action: "link" | "remove" }`(추가 키 · 밖 값 400) → RPC `dma_admin_adopt_server_only_account` 가 87 원천 서버(enabled · 같은
 * 증권사 · 아직 등록 행 없음)마다 등록 행을 만든다. `link` = active · 44 0건(서버에 이미 같은 값이 있다) · 지정 재적재 없음 → 200
 * `{ results: [] }`. `remove` = removing → `dispatcher.reconcileUser`(planner 무변경 — 그 서버에 op 4, 그 서버의 그 유저 87 계좌가
 * 전부 removing 이면 op 2 · 다른 「서버에만 있음」 계좌가 남으면 op 4 만) → ok 면 settle 이 행 · 계좌를 지운다 · 거절(BUSY 등)은
 * removing 이 남고 서버별 failed 로 200 → 계좌 제거 라우트처럼 지정 재적재(남은 마감까지) → 200 `{ results }`. 원천 0건(이미
 * 정리됨 · 오래된 화면) 409 `NOT_SERVER_ONLY` · 없는 DMA id 409 `NO_DMA_USER`(재적재 없음). 감사 extra = 증권사 · 마스킹 계좌 ·
 * action. 자동 adopt 는 여전히 없다(D-23 ⑤ — Admin 이 확인한 계좌 하나씩).
 *
 * 계좌 예수금(Phase 36 · D-01 · D-07) `PUT /dma-users/:dma/accounts/:broker/:accountNo/budget` body `{ budgetKrw }`(원 · 0 = 해제 ·
 * 0..Number.MAX_SAFE_INTEGER 정수 · 그 밖 400) → `dispatcher.setAccountCost` op 6 → 그 계좌 active 등록 서버 전부 44 → 200 `{ results }`
 * (서버마다 ok · failed + code + message 원문 · timeout · offline · skipped). 의도에 없는 계좌는 409 `NO_SUCH_ACCOUNT`(계좌 라우트
 * 공통 매핑). DB 의도 저장 · `dma_admin_results` 기록 없음(D-04 — 87 이 정본 · 반영 칩 원천 밖). 감사 줄 extra = 증권사 · 마스킹 계좌 ·
 * budgetKrw. 지정 재적재 없음(지정 무변경).
 * 계좌 비용률(Phase 36 · D-02) `PUT …/accounts/:broker/:accountNo/fee` body `{ feePpm, sellTaxPpm }`(둘 다 필수 · uint32 정수) → 같은 길로
 * op 7(두 값을 한 번에). **0~10000 범위는 막지 않는다** — 범위는 클라(D-02)가 막고, 밖이면 서버 code 1 「비용률 범위 밖」 이 서버별
 * failed 로 말한다(IPMAC-03 형식 검사 없음 선례 — 막으면 서버 판정이 닿지 않는다). 감사 extra = 증권사 · 마스킹 계좌 · 두 값.
 *
 * 서버 상태 `GET /servers/status`(29-11) — 서버마다 `{ conn, journal, admin, quote, staleAccounts }`. `staleAccounts`(29-43 G-1 (가))는
 * 그 서버에 남아 끄지 못한 전략이 있는 계좌 수(deps `staleStrategies` 없으면 0 · 꺼진 서버에도 싣는다 — Admin 서버 카드 한 줄 · 29-38).
 *
 * 유저 삭제 `DELETE /dma-users/:dma?skipDisabled=1`(29-34 WR-04) — Admin 이 「꺼진 서버의 등록은 DB 에서만 지워요」 확인을 거친
 * 요청. 꺼진 · 없는 등록 서버에는 op 를 보내지 않고 그 서버 의도 행만 settle 한 결과(`skipped` + 사유)를 싣고, 켜진 서버가 전부
 * ok 면 `deleted: true`. 쿼리 값 `1` 만 참. 감사 줄에 `skipDisabled: true`.
 *
 * 요청 마감(29-32 WR-07): 변경 라우트(생성 · 비밀번호 · 계좌 put · 계좌 delete · 유저 delete · reconcile · 계좌 예수금 · 비용률 36)는 요청 도착 시각 +
 * `ADMIN_REQUEST_DEADLINE_MS`(10초)를 `deadlineAt` 으로 dispatcher 에 넘긴다(생성은 RPC 뒤 reconcile 에). 그때까지 끝나지 않은
 * 서버는 결과 배열에 `timeout`(「10초 안에 끝나지 않아 먼저 응답했어요 …」)으로 접혀 **200** 으로 나가고, 서버 반영은 뒤에서
 * 계속돼 실제 결과가 `dma_admin_results` 에 다시 기록된다(다음 재조회 칩). Express 상한(`RELAY_ADMIN_TIMEOUT_MS` 15초)이
 * 이 마감보다 길어 「relay 는 반영했는데 Express 는 502」(생성 재시도 → `DMA_USER_EXISTS`)가 생기지 않는다.
 * GC-10(29-48): 그 뒤의 재적재 대기(지정 재적재 · 유저 삭제의 접근 맵 재적재)도 같은 `deadlineAt` 의 남은 시간까지만 기다린다
 * (`awaitWithinDeadline`) — 지면 응답부터 하고 재적재는 취소 없이 뒤에서 끝까지 간다. 지정 라우트(PUT order-server)도 도착 시각 마감.
 *
 * 발사 계획(Phase 35 범위 7 · 35-17 · D-25 · D-30) — 서버 키 단위 `LaunchPlanService`(dispatcher `#serial` 밖 · DB 무관 — 이력은
 * server). `GET /launch-plan?servers=KB120,KYOBO119`(쉼표 1~8개 · 키 형식 밖 400) → 서버마다 op 9 병렬 · 요청 도착 마감
 * (`LAUNCH_PLAN_READ_DEADLINE_MS` 5초 — 넘긴 서버만 timeout · 35 R2-WR-02) → 200
 * `{ servers: Record<키, LaunchPlanServer> }`(요청 키 전부 · 순서 그대로 · 감사 없음). `PUT /launch-plan/:server` body
 * `{ profile: Q16|N, market: K|Q, offsets_us: int32[1..64] }`(추가 키 400 · **순서 · 범위는 막지 않는다** — gh-trade code 1 고정 문구가
 * 말한다 · D-26) → 그 서버 1대에 조회(전) → op 8 → 조회(후) · 요청 도착 마감(10초) → 200 `{ result, before_us, plan }`
 * (`LaunchPlanRelaySetResponse` · result.server = 경로 키) · 감사 1줄(route · server · profile · market · n · outcome · code).
 * deps `launchPlan` 이 없으면 두 라우트 503 `LAUNCH_PLAN_UNAVAILABLE`.
 *
 * 탐침(quick-261107-l7w · 시장별 정각 기준 목록 quick-261125-lju) — `PUT /launch-tail-probe/:server` body
 * `{ profile: Q16|N, market: K|Q, offsets_us: int32[0..64] }`(추가 키 · 옛 `count` · `step_us` 400 · **범위 · 개수 · 순서는 막지 않는다** —
 * gh-trade 86 code 1 이 말한다) → `launchPlan.tailProbeSettable` 이 거짓(목록 모드 와이어 대기 · 지금 운영 주입)이면 503
 * `LAUNCH_TAIL_PROBE_UNAVAILABLE`(op 10 0건 · 확정 미반영 — server 가 offline 으로 접는다) → 아니면 조회(전) → op 10 목록 모드 →
 * 조회(후) · 요청 도착 마감 → 200 `{ result, before, plan }`(`LaunchTailProbeRelaySetResponse`) · 감사 1줄(route · server · profile ·
 * market · n · outcome · code). 조회는 `GET /launch-plan` 응답의 `tail_probes` · `kyobo_q16_combined`.
 *
 * 계좌 PUT 의 주문자 IP/MAC(Phase 30 · IPMAC-02 · D-07 · D-10) — body 최상위 선택 `orderEndpoint { orderIp, orderMac }`(계좌 객체
 * 밖). **KB 계좌만**(교보면 400 — 교보 서버는 형식을 보지 않고 저장한다) · 두 키 모두 필수(하나만 오면 400) · **형식 검사 없음**
 * (막으면 gh-trade 86 code 13 이 도달하지 않는다 — IPMAC-03) · **DB 미저장**(RPC `p_account` 에 싣지 않는다 — 87 이 정본) →
 * `dispatcher.reconcileUser` 의 override 로만 쓰여 그 계좌의 active 등록 서버 전부 op 3 에 원문 그대로 실린다. 감사 줄에는 값
 * 대신 `orderEndpoint: "set" | "clear"`(두 칸 모두 빈 문자열 = clear) 플래그만.
 *
 * 주문자 IP/MAC 읽기 `GET /order-endpoints`(Phase 30 · 30-03 · D-09 · D-10) — relay 메모리 87 캐시의 서버별 계좌 IP/MAC.
 * DB 에는 열이 없다. 켜진 서버마다 그 서버 admin 연결의 `currentSnapshot()` 전 계좌를 `{ dmaUserId, accountNo, orderIp, orderMac }`
 * (87 정규화값 그대로 · 미설정 `""`)로 → 200 `AdminOrderEndpointsRaw`. 꺼진 서버 · 파이프라인 없는 서버 · 87 미수신 서버는 키가
 * 없다(= 「확인 전」). 44 를 보내지 않는다(메모리 읽기만) · 감사 · 로그 줄 없음(사용자 PC 식별 정보). 신선도 = 접속 · relay 변경 ·
 * op 1/3 직전 op 5 때(relay 밖 변경은 다음 갱신까지 옛 값 — 표시만 늦고 쓰기는 늘 새 87).
 *
 * 계좌 예수금 · 비용률 읽기 `GET /account-costs`(Phase 36 · D-05) — 켜진 서버 **전부**(KB · 교보 — order-endpoints 의 KB 전용 필터를
 * 복제하지 않는다: 예수금 · 비용률은 PC 식별 정보가 아니다) 의 87 캐시 계좌마다 `{ dmaUserId, accountNo, budgetKrw, feePpm, sellTaxPpm,
 * liveBudgetKrw }` → 200 `AdminAccountCostsRaw`. 응답 전에 서버마다 op 5 재조회(서버당 `ACCOUNT_COSTS_REFRESH_MS` 15초 1건 · 동시 GET 은
 * 비행 공유 · 최대 `ACCOUNT_COSTS_WAIT_MS` 800ms 대기 · 실패는 warn 후 캐시 — Express 2초 상한 안). `liveBudgetKrw` = hub 67 캐시(`deps.liveBudget` · 웹 세션이 없는 계좌는 null → 개요가
 * 87 값으로 내려간다). 단 그 서버 87 보다 먼저 받은 67 은 싣지 않는다(36 WR-02 — 더 최근 원천 · `freshLiveBudget`). 87 미수신 · 꺼진 서버는 키 없음(「확인 전」). orderIp/orderMac 은 싣지 않는다 · 감사 줄 없음(읽기).
 *
 * 계좌 단위 예수금 · 서버 간 동기화(Phase 45 · D-04 · D-05 · D-10 · D-12 · D-21 · 45-17) — DMA id 없는 경로 넷. 게이트는 relay 안에서
 * 계좌당 한 번(`BudgetSync.gate` — dispatcher 가 부른다)이고, 거절은 아무 서버에도 보내기 전에 409 로 돌아온다(44 0건 · 감사 rejected
 * 1줄 · 사유 포함). 거절 code 는 `budgetSyncGateCodeOf(사유)` 그대로 — 체결 · 전달 중(`recent_fill` · `lagging` · `basis_changed`) =
 * `BUDGET_SYNC_BUSY`, 체결 기록을 아직 확인 못 함(`booting` · `journal`) = `BUDGET_SYNC_NOT_READY`(화면은 code 로만 문구를 고른다).
 *   - `PUT /accounts/:broker/:accountNo/budget` body `{ budgetKrw, registered, only?, basis? }`(shared `AdminAccountBudgetByAccountBody`)
 *     → `dispatcher.setAccountBudgetByAccount` → 200 `{ results }`(서버 키 라벨 · 요청 도착 마감).
 *   - `POST /accounts/:broker/:accountNo/budget-gate` body `{ registered }` → `dispatcher.checkBudgetGate`(쓰기 없음) → 200 `{ ok: true }`.
 *   - `POST /accounts/:broker/:accountNo/budget-sync/baseline` body `{ budgetKrw ≥ 1, registered, basis? }` → 계좌 줄(`withAccountLane`)
 *     안에서 `budgetSync.baseline`(`basis` 가 있으면 그 서버 새 87 로 대조 — 다르면 409 BUSY · 리뷰 WR-53) → 200
 *     `{ ok: true, results }` — 옛 빌드 서버가 그 계좌를 가져 켜지지 않고 멈춤으로 기록됐으면 `results: []` 그대로(45-04 구 서버 규칙 ② (가)).
 *   - `POST /accounts/:broker/:accountNo/budget-sync/pause` body `{}` → `budgetSync.pause` → 200 `{ ok: true }`.
 *   오류는 형으로만 가른다(메시지 대조 금지): `BudgetSyncBusyError` → 409 위 두 code · `BudgetSyncNotOnError` → 409 `BUDGET_SYNC_NOT_ON` ·
 *   `BudgetSyncStoreError`(켬 · 멈춤 표 쓰기 실패) → 503 `BUDGET_SYNC_STORE_FAILED`(원인 문장은 응답에 싣지 않는다). deps `budgetSync`
 *   가 없으면 네 경로 503 `BUDGET_SYNC_UNAVAILABLE`. 옛 사용자 단위 예수금 경로(op 6)의 게이트 거절도 같은 409 옮김을 탄다. 감사 1줄은
 *   dma 없이 증권사 · 마스킹 계좌(+ 금액 · 거절 사유). 수수료 · 매도세(op 7)에는 게이트가 없다.
 *   `GET /account-costs` 는 `budgetSync`(states — 저장소 미적재면 키 없음 · 화면 「확인 전」)와 `offline`(켜진 서버 중 87 을 모르는
 *   서버 키 · 레지스트리 순 · 늘 실림 · 화면 「서버 연결 안 됨」)을 함께 싣는다.
 *
 * 비밀번호(D-19 · Phase 15 D-19): 평문은 이 요청 메모리 안에서만 산다 — `encryptDmaPassword(plain, dmaUserId, credKey)` 로
 * 암호화한 값만 RPC 로 가고, op 1 은 같은 요청의 평문을 44 에 싣는다. 응답 · 로그에는 어디에도 없다.
 */
import { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import { z, ZodError } from "zod";
import {
  isValidAccountNoInput,
  LAUNCH_PLAN_PROFILES,
  LAUNCH_PLAN_SERVER_MAX_PIECES,
  LAUNCH_TAIL_PROBE_PROFILES,
  maskDmaUserId,
  normalizeAccountNo,
  SERVER_KEY_RE,
  type AdminAccountCostsRaw,
  type AdminOrderEndpointsRaw,
  type AdminServerLiveStatus,
  type AdminServerResult,
} from "@gh-radar/shared";

import { logger } from "../logger.js";
import { RelayApiError } from "../order/order-api.js";
import { maskAccountNo } from "../dma/envelope.js";
import { encryptDmaPassword } from "../store/credentials.js";
import type { DmaServerRow } from "../registry/registry.js";
import type { QuoteSwitchResult } from "../quote/quote-switch.js";
import type { AdminConn } from "./admin-conn.js";
import {
  BudgetSyncBaselineStoreError,
  BudgetSyncBusyError,
  BudgetSyncNoMasterError,
  BudgetSyncNotOnError,
  BudgetSyncStoreError,
  budgetSyncGateCodeOf,
  type BudgetSync,
} from "./budget-sync.js";
import { ADMIN_REQUEST_DEADLINE_MS, type AdminDispatcher } from "./dispatcher.js";
import { IntentError, type AdminIntentStore } from "./intent-store.js";
import { LAUNCH_PLAN_READ_DEADLINE_MS, type LaunchPlanService } from "./launch-plan.js";
import { ADMIN_OP, freshLiveBudget, type AdminUsersSnapshot, type LiveBudget } from "./types.js";

// ============================================================
// 의존성
// ============================================================

export type AdminApiDeps = {
  store: Pick<
    AdminIntentStore,
    | "createDmaUser"
    | "putAccount"
    | "markAccountRemoved"
    | "setQuotePrimary"
    | "setAccountOrderServer"
    | "adoptServerOnlyAccount"
  >;
  dispatcher: Pick<
    AdminDispatcher,
    | "reconcileUser"
    | "changePassword"
    | "deleteUser"
    | "setAccountCost"
    | "setAccountBudgetByAccount"
    | "checkBudgetGate"
    | "withAccountLane"
  >;
  /** 서버 레지스트리 — 전 행(상태 · 키 검사) · 즉시 재적재(D-09 · D-17). `ServerRegistry` 가 만족한다. */
  registry: { all(): DmaServerRow[]; reload(): Promise<{ ok: boolean; changed: boolean }> };
  /** 웹 사용자 접근 맵 즉시 재적재(D-04 — 회수 사용자는 `revoked` 이벤트 → fanout 결선이 끊는다). `AppAccess` 가 만족한다. */
  access: { reload(): Promise<{ ok: boolean; revoked: string[] }> };
  /** 서버 키 → 파이프라인(admin 연결 · 저널 상태 · 87 캐시). `ServerPipelines` 가 만족한다. */
  pipelines: {
    get(key: string):
      | {
          admin: {
            health(): { state: string };
            currentSnapshot(): AdminUsersSnapshot | null;
            /**
             * 그 87 수신 시각(ms · 36 WR-02) — `GET /account-costs` 가 67 live 와 견줘 더 최근 원천을 고른다(`freshLiveBudget`).
             * 없으면(옛 목) 시각 비교 없이 live 우선(종전). `AdminConn` 이 만족한다.
             */
            snapshotReceivedAtMs?(): number | null;
            /** 44 1건 — `GET /account-costs` 의 op 5 재조회(Phase 36 D-05)만 쓴다. `AdminConn` 이 만족한다. */
            command: AdminConn["command"];
          };
          status: { health(nowMs: number): { state: string } };
        }
      | undefined;
  };
  /** `DMA_CRED_KEY` — relay 에만 있다(D-19). */
  credKey: string;
  /** 시세 전용 공유 연결 — 붙어 있는 서버 키(29-23 `QuoteSwitch.currentServerKey`) · 상태. */
  quoteStatus: { serverKey(): string | null; health(nowMs: number): { state: string } };
  /**
   * 시세 주 서버 즉시 전환(D-11 · 29-23) — `QuoteSwitch` 가 만족한다. break-then-make · 실패 복귀 · 단일 비행은 그쪽이 쥐고,
   * 라우트는 레지스트리 확인 · 성공 뒤 DB 반영 · 감사만 한다.
   */
  quoteSwitch: {
    switchTo(server: DmaServerRow): Promise<QuoteSwitchResult>;
    readonly currentServerKey: string | null;
  };
  /**
   * 발사 계획 조회 · 저장(Phase 35 범위 7 · 35-17 · `LaunchPlanService`) — 서버 키 단위. 주지 않으면 두 라우트 503
   * `LAUNCH_PLAN_UNAVAILABLE`.
   */
  launchPlan?: Pick<LaunchPlanService, "read" | "set" | "setTailProbe" | "tailProbeSettable">;
  /** 시각 주입구(ms). 기본 `Date.now`. */
  now?: () => number;
  /** 변경 요청 마감(ms · 29-32). 기본 `ADMIN_REQUEST_DEADLINE_MS` — 실 소켓 테스트만 줄인다. */
  adminDeadlineMs?: number;
  /**
   * 끄지 못한 전략 — 서버 키 → 계좌 수 (29-43 G-1 (가) · `StaleStrategyRegister.byServer()`). `servers/status` 의 서버별
   * `staleAccounts` 원천. 주지 않으면 전부 0. 결선은 29-36.
   */
  staleStrategies?: () => ReadonlyMap<string, number>;
  /**
   * 계좌 주문 서버 지정 적재기 즉시 재적재(29-37 · `AccountOrderServers.reload` — 꼬리 의미). 지정이 바뀌는 라우트(지정 ·
   * 계좌 put · 계좌 제거 · 유저 삭제) 끝에서 남은 마감까지 기다린다(GC-10). 실패는 warn 만. 주지 않으면 60초 주기에 맡긴다.
   */
  orderServers?: { reload(): Promise<{ ok: boolean }> };
  /**
   * 서버 · 계좌의 67 live 예수금 + 수신 시각(Phase 36 D-05 · `SubscriptionHub.liveBudgetOf`). `GET /account-costs` 의 `liveBudgetKrw`
   * 원천 — 그 서버 87 수신 시각보다 늦게 받은 것만 live 로 싣는다(36 WR-02 · `freshLiveBudget`). null = 그 계좌 67 을 못 받음(웹 세션
   * 없음) → 87 폴백. 주지 않으면 전부 null.
   */
  liveBudget?: (serverKey: string, accountNo: string) => LiveBudget | null;
  /**
   * 서버 간 예수금 동기화(Phase 45 · 45-17) — 기준점 맞추기 · 사람 멈춤 · 계좌별 상태(`GET /account-costs` 의 `budgetSync`). 게이트는
   * dispatcher 가 쥔다(같은 인스턴스). 주지 않으면 계좌 단위 경로 넷이 503 `BUDGET_SYNC_UNAVAILABLE` · account-costs 에 `budgetSync` 없음.
   */
  budgetSync?: Pick<BudgetSync, "baseline" | "pause" | "states">;
};

/**
 * 두 live 예수금 원천 중 **더 최근에 받은** 것(Phase 45 · 45-17) — hub 67(체결 조정)과 동기화 86(op 11 응답 · `BudgetSync.lastBudget`).
 * 같은 ms 면 앞(hub 67 — 종전 원천). 둘 다 없으면 null. 87 과의 비교는 그 뒤 `freshLiveBudget` 이 한다(기존 「더 최근 원천」 규칙).
 */
export function newerLiveBudget(
  first: LiveBudget | null | undefined,
  second: LiveBudget | null | undefined,
): LiveBudget | null {
  if (first === null || first === undefined) return second ?? null;
  if (second === null || second === undefined) return first;
  return second.atMs > first.atMs ? second : first;
}

/**
 * `GET /account-costs` 의 서버별 op 5 재조회 간격(ms · Phase 36 D-05 · Pitfall 8). 어드민 개요를 열 때마다 87 을 다시 받되 서버당
 * 15초에 1건으로 묶는다 — 개요 재조회 · 여러 탭이 44 를 쏟지 않게.
 */
export const ACCOUNT_COSTS_REFRESH_MS = 15_000;
/**
 * `GET /account-costs` 가 비행 중인 op 5 를 기다리는 상한(ms). Express `RELAY_ORDER_ENDPOINTS_TIMEOUT_MS`(2초) 안이어야 개요가
 * 「확인 전」 으로 떨어지지 않는다. 넘기면 그때 캐시로 응답하고, 늦게 온 87 은 `AdminConn` 캐시에 들어가 다음 GET 이 읽는다.
 */
export const ACCOUNT_COSTS_WAIT_MS = 800;

// ============================================================
// 입력 스키마
// ============================================================

/** DMA 유저 id — 1~8바이트(dma_users CHECK `octet_length ≤ 8` · gh-trade users.toml) · 공백 없음. */
export const DmaUserIdSchema = z
  .string()
  .min(1)
  .refine((s) => Buffer.byteLength(s, "utf8") <= 8, "dmaUserId 는 1~8바이트여야 합니다")
  .refine((s) => !/\s/.test(s), "dmaUserId 에 공백을 넣을 수 없습니다");

const PasswordSchema = z.string().min(1).max(128);

const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/**
 * 계좌 1개 — 계좌번호는 trim 뒤 1~12자(자르지 않고 거부) → gh-trade `NormalizeAccountNo` 정규화(" 00123" → "123").
 * KB 는 branch 5자 · trader 6자(서버 code 6 을 미리 막는다), 교보는 저장 전 빈 값으로 강제한다(D-23 ③ · 의도 표 CHECK).
 */
export const AccountSchema = z
  .object({
    broker: z.enum(["KB", "KYOBO"]),
    accountNo: z.string().refine(isValidAccountNoInput, "계좌번호는 1~12자여야 합니다"),
    name: z.string().max(64).default(""),
    branchNo: z.string().max(16).default(""),
    traderId: z.string().max(16).default(""),
    priority: z.number().int().min(0).max(9999).default(0),
  })
  .superRefine((a, ctx) => {
    if (a.broker !== "KB") return;
    if (a.branchNo.length !== 5) ctx.addIssue({ code: "custom", path: ["branchNo"], message: "KB 계좌의 branchNo 는 5자입니다" });
    if (a.traderId.length !== 6) ctx.addIssue({ code: "custom", path: ["traderId"], message: "KB 계좌의 traderId 는 6자입니다" });
  })
  .transform((a) => ({
    broker: a.broker,
    accountNo: normalizeAccountNo(a.accountNo.trim()),
    name: a.name,
    branchNo: a.broker === "KB" ? a.branchNo : "",
    traderId: a.broker === "KB" ? a.traderId : "",
    priority: a.priority,
  }));

/** 등록 서버 키 목록 — 1개 이상 · 레지스트리 키 형식 · 중복 제거. 레지스트리에 있는지는 라우트가 본다. */
const ServersSchema = z
  .array(z.string().regex(SERVER_KEY_RE))
  .min(1)
  .max(32)
  .transform((s) => [...new Set(s)]);

const CreateDmaUserBody = z.object({
  email: EmailSchema,
  dmaUserId: DmaUserIdSchema,
  password: PasswordSchema,
  account: AccountSchema,
  servers: ServersSchema,
});

const PasswordBody = z.object({ password: PasswordSchema });

/**
 * 주문자 IP/MAC 쌍(Phase 30) — 구조 · 길이만 본다. 형식(12자리 · a.b.c.d · 12 hex)은 gh-trade 가 정본(code 13 · IPMAC-03)이라
 * 여기서 막지 않는다. 값은 사용자 PC 식별 정보 — 오류 문구에 싣지 않는다(zod 기본 문구는 값을 싣지 않는다).
 */
const OrderEndpointSchema = z.object({ orderIp: z.string().max(64), orderMac: z.string().max(64) });

const PutAccountBody = z
  .object({ account: AccountSchema, servers: ServersSchema, orderEndpoint: OrderEndpointSchema.optional() })
  .superRefine((b, ctx) => {
    // 교보 서버는 IP/MAC 형식을 보지 않고 users.toml 에 저장한다 — 화면에 칸이 없으니 실려 오면 거부(D-03).
    if (b.orderEndpoint !== undefined && b.account.broker !== "KB") {
      ctx.addIssue({ code: "custom", path: ["orderEndpoint"], message: "주문자 IP/MAC 은 KB 계좌만입니다" });
    }
  });

/** 계좌 주문 서버 지정 — 레지스트리 키 형식 또는 null(증권사 기본값으로). 키 누락은 거부(실수로 해제되지 않게). */
const OrderServerBody = z.object({ serverKey: z.string().regex(SERVER_KEY_RE).nullable() });

/** 계좌 예수금(Phase 36 · op 6) — 원 정수 0..Number.MAX_SAFE_INTEGER(0 = 해제). 문자열 · 소수 · 음수 · 추가 키는 400. */
const BudgetBody = z.object({ budgetKrw: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();

/** 「서버에만 있음」 계좌 동작(quick 261107-moq) — `link` · `remove`(추가 키 · 밖 값 · 바디 없음 400). */
const ServerOnlyBody = z.object({ action: z.enum(["link", "remove"]) }).strict();

/** uint32 정수(0..0xFFFFFFFF) — 와이어 구조 검사만. */
const Uint32 = z.number().int().min(0).max(0xffff_ffff);

/**
 * 계좌 비용률(Phase 36 · op 7) — ppm 두 값 필수 · uint32 구조만. 0~10000 범위는 클라(D-02) · 서버 code 1 이 말한다(여기서 400 금지).
 */
const FeeBody = z.object({ feePpm: Uint32, sellTaxPpm: Uint32 }).strict();

/** 경로 `:key` — 레지스트리 서버 키 형식(있는지는 라우트가 레지스트리로 본다). */
const ServerKeyParam = z.object({ key: z.string().regex(SERVER_KEY_RE) });

/** 경로 `:dma` — 바디의 dmaUserId 와 같은 규칙(Express 5 가 퍼센트 디코딩을 이미 했다 — 다시 풀지 않는다). */
const DmaParam = z.object({ dma: DmaUserIdSchema });

/** 경로 `:broker` · `:accountNo` — 계좌번호는 입력과 같은 검사 뒤 정규화(DB 의도 키). */
const AccountParam = z.object({
  dma: DmaUserIdSchema,
  broker: z.enum(["KB", "KYOBO"]),
  accountNo: z
    .string()
    .refine(isValidAccountNoInput, "계좌번호는 1~12자여야 합니다")
    .transform((a) => normalizeAccountNo(a.trim())),
});

/** 경로 `:broker` · `:accountNo`(Phase 45 계좌 단위 — DMA id 없음) — 계좌번호 검사 · 정규화는 `AccountParam` 과 같다. */
const ByAccountParam = AccountParam.omit({ dma: true });

/** Express 가 준 그 계좌의 active 등록 서버 키(레지스트리에 있는지는 dispatcher · BudgetSync 가 본다 — 없으면 skipped). */
const RegisteredSchema = z.array(z.string().min(1)).max(16);

/** 예수금 원 — 0..Number.MAX_SAFE_INTEGER 정수(옛 `BudgetBody` 와 같은 선). */
const BudgetKrw = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** 기준값(`basis`) — 화면이 계산 · 선택에 쓴 그 서버와 그때 값(계좌 단위 예수금 · 기준점 맞추기 공통). */
const BasisSchema = z.object({ serverKey: z.string().min(1), budgetKrw: BudgetKrw }).strict();

/**
 * 계좌 단위 예수금(Phase 45 · shared `AdminAccountBudgetByAccountBody`) — `only` = 이 서버들에만(부분 반영 다시 반영) · `basis` = 화면이
 * 계산에 쓴 값과 그 서버(켜진 계좌면 새 87 로 대조). 문자열 · 음수 · 추가 키는 400.
 */
const AccountBudgetBody = z
  .object({
    budgetKrw: BudgetKrw,
    registered: RegisteredSchema,
    only: RegisteredSchema.optional(),
    basis: BasisSchema.optional(),
  })
  .strict();

/** 게이트 사전 확인(Phase 45 · shared `AdminBudgetGateBody`). */
const BudgetGateBody = z.object({ registered: RegisteredSchema }).strict();

/**
 * 기준점 맞추기(Phase 45 · shared `AdminBudgetSyncBaselineRelayBody`) — 1 이상(0 은 「해제」 라 기준점이 아니다). `basis` = 「서버 값
 * 고르기」 로 고른 서버와 그 값(리뷰 WR-53 — relay 가 그 서버 새 87 로 대조) · 직접 입력이면 없음.
 */
const BaselineBody = z.object({ budgetKrw: BudgetKrw.min(1), registered: RegisteredSchema, basis: BasisSchema.optional() }).strict();

/** 사람 멈춤(Phase 45) — 빈 객체만. */
const PauseBody = z.object({}).strict();

/** 발사 계획 조회 한 번에 묻는 서버 수 상한 — 대상은 지금 2대(`LAUNCH_PLAN_GATEWAYS`). */
const LAUNCH_PLAN_MAX_SERVERS = 8;

/**
 * `GET /launch-plan?servers=KB120,KYOBO119` — 쉼표 목록 · 각 키 레지스트리 형식 · 1~8개 · 중복 제거(순서 유지). 레지스트리에 있는지는
 * 서비스가 본다(없으면 그 서버 skipped — 400 이 아니다: server 는 응답에 요청 키가 다 있기를 기대한다).
 */
const LaunchPlanServersQuery = z.object({
  servers: z
    .string()
    .transform((s) => s.split(","))
    .pipe(z.array(z.string().regex(SERVER_KEY_RE)).min(1).max(LAUNCH_PLAN_MAX_SERVERS))
    .transform((keys) => [...new Set(keys)]),
});

/** int32 — 44 `launch_offsets_us: [int]` 구조 상한. 범위(Q16 −3000~1000 · N ±2000)는 서버 설정값이라 서버가 판정한다. */
const Int32 = z.number().int().min(-2147483648).max(2147483647);

/**
 * `PUT /launch-plan/:server` 바디(shared `LaunchPlanRelaySetBody`) — 구조만 · 추가 키 거부. 순서 · 범위는 보지 않는다(D-26 · D-30).
 * profile = shared `LAUNCH_PLAN_PROFILES`(Q16 · N · G2 — G2 = 08:30 · quick-261125-c2i · 인박스 261125-sigan-ttaeng-g2 ⓐ).
 */
const LaunchPlanSetBody = z
  .object({
    profile: z.enum(LAUNCH_PLAN_PROFILES),
    market: z.enum(["K", "Q"]),
    offsets_us: z.array(Int32).min(1).max(LAUNCH_PLAN_SERVER_MAX_PIECES),
  })
  .strict();

/**
 * `PUT /launch-tail-probe/:server` 바디(shared `LaunchTailProbeRelaySetBody` · quick-261125-lju) — 구조만 · 추가 키 거부.
 * 범위 · 발 수 10 · 순서는 보지 않는다 — gh-trade 86 code 1 이 말한다(계획 경로 D-30 결). 빈 배열 = 끔.
 * profile = shared `LAUNCH_TAIL_PROBE_PROFILES`(Q16 · N 만) — G2 는 탐침 대상 아님(인박스 261125-sigan-ttaeng-g2 ⓑ · op 10).
 */
const LaunchTailProbeSetBody = z
  .object({
    profile: z.enum(LAUNCH_TAIL_PROBE_PROFILES),
    market: z.enum(["K", "Q"]),
    offsets_us: z.array(Int32).max(LAUNCH_PLAN_SERVER_MAX_PIECES),
  })
  .strict();

/** 경로 `:server` — 레지스트리 서버 키 형식(있는지 · 켜졌는지는 서비스가 skipped 로 답한다). */
const LaunchPlanServerParam = z.object({ server: z.string().regex(SERVER_KEY_RE) });

// ============================================================
// 오류
// ============================================================

/** 업무 거부 코드 → 화면 문구 정본은 webapp. 여기 message 는 운영 로그 · 디버그용 짧은 한국어. */
const INTENT_MESSAGE: Record<string, string> = {
  NO_APP_USER: "허용 목록에 없는 이메일입니다",
  DMA_USER_EXISTS: "이미 있는 DMA id 입니다",
  NO_DMA_USER: "없는 DMA id 입니다",
  NO_SUCH_ACCOUNT: "없는 계좌입니다",
  LAST_ACCOUNT: "마지막 계좌는 제거할 수 없습니다 — 사용자 삭제로 처리하세요",
  SERVER_BROKER_MISMATCH: "계좌 증권사와 다른 서버입니다",
  NO_SERVERS: "등록 서버가 없습니다",
  SERVERS_REMAIN: "아직 반영되지 않은 서버가 남았습니다",
  DMA_LINKED: "이미 DMA 가 연결된 웹 사용자입니다",
  ORDER_SERVER_NOT_REGISTERED: "그 계좌의 등록 서버가 아닙니다",
  // quick 261107-moq — 화면에 「저장하지 못했어요 · <이 문장>」 으로 그대로 보인다.
  NOT_SERVER_ONLY: "서버에만 있는 계좌가 아니에요 — 이미 정리됐거나 화면이 오래됐어요",
};

/**
 * 예수금 동기화 오류 → 응답 오류(Phase 45 · 45-17) — 형으로만 가른다(메시지 대조 금지). 게이트 거절 code 는 `budgetSyncGateCodeOf` 결과
 * 그대로(다시 쓰지 않는다). 원인 문장(`BudgetSyncStoreError.message` · cause)은 응답에 싣지 않는다 — 로그용 짧은 고정 문장만.
 */
function budgetSyncRelayError(err: unknown): RelayApiError | null {
  if (err instanceof BudgetSyncBusyError) {
    return new RelayApiError(409, budgetSyncGateCodeOf(err.reason), `예수금 동기화 게이트 거절 — ${err.reason}`);
  }
  if (err instanceof BudgetSyncNotOnError) return new RelayApiError(409, "BUDGET_SYNC_NOT_ON", "동기화가 시작되지 않은 계좌입니다");
  if (err instanceof BudgetSyncNoMasterError) {
    return new RelayApiError(409, "BUDGET_SYNC_NO_MASTER", "계좌 목록에 없는 계좌라 기준점을 맞출 수 없습니다 — 바뀐 것 없음");
  }
  // 하위 형을 먼저 본다(리뷰 WR-04) — 기준점 맞추기가 서버 예수금을 바꾼 뒤의 표 쓰기 실패는 「바뀐 것 없음」 이 아니다.
  if (err instanceof BudgetSyncBaselineStoreError) {
    return new RelayApiError(
      503,
      "BUDGET_SYNC_BASELINE_STORE_FAILED",
      "서버 예수금은 바뀌었고 동기화는 켜지지 않았습니다 — 동기화 상태 표를 쓰지 못했습니다",
    );
  }
  if (err instanceof BudgetSyncStoreError) {
    return new RelayApiError(503, "BUDGET_SYNC_STORE_FAILED", "동기화 상태 표를 쓰지 못했습니다 — 바뀐 것 없음");
  }
  return null;
}

function toRelayError(err: unknown): unknown {
  const sync = budgetSyncRelayError(err);
  if (sync !== null) return sync;
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const where = first?.path.length ? `${first.path.join(".")}: ` : "";
    return new RelayApiError(400, "VALIDATION_FAILED", `${where}${first?.message ?? "invalid"}`);
  }
  if (err instanceof IntentError) {
    if (err.code === "INTERNAL") return new RelayApiError(500, "INTERNAL_ERROR", "Internal server error");
    return new RelayApiError(409, err.code, INTENT_MESSAGE[err.code] ?? err.code);
  }
  return err;
}

// ============================================================
// 서버 상태 (Admin 서버 카드 칩 — D-17)
// ============================================================

/** 저널 관찰자 파생 상태 → 칩. 재생 중(replaying)은 연결된 상태다. */
function journalChip(state: string): AdminServerLiveStatus["journal"] {
  if (state === "live" || state === "replaying") return "ok";
  if (state === "disabled") return "off";
  return "down";
}

/** admin 연결 상태 → 칩. 재접속 · 로그인 중은 connecting, 거부 · 역할 불일치는 down. */
function adminChip(state: string): AdminServerLiveStatus["admin"] {
  if (state === "ready") return "ok";
  if (state === "connecting" || state === "logging_in") return "connecting";
  if (state === "disabled") return "off";
  return "down";
}

/** quote 연결 상태 → 칩(시세 주 서버만). */
function quoteChip(state: string): NonNullable<AdminServerLiveStatus["quote"]> {
  if (state === "ready") return "live";
  if (state === "connecting" || state === "logging_in") return "connecting";
  return "down";
}

// ============================================================
// 감사 로그
// ============================================================

/**
 * 감사 1줄 — dmaUserId 는 shared `maskDmaUserId` 한 벌로 가린다(29-40 IN-01 — 이관 도구 · Express 감사와 같은 꼴). 누가(요청자 이메일) · 어느 라우트(**경로 패턴** — 실제 경로에는 dmaUserId · 계좌번호가 있다) · 서버별 결과(code 까지).
 * 비밀번호 · 계좌번호 원문 · dmaUserId 원문 · 서버 message 는 싣지 않는다.
 */
function audit(
  adminEmail: string,
  route: string,
  dma: string | null,
  outcome:
    | { results: readonly AdminServerResult[] }
    | { rejected: string }
    | { ok: boolean; changed: boolean }
    | { orderServer: string | null },
  extra: Record<string, unknown> = {},
): void {
  const base: Record<string, unknown> = { admin: adminEmail, route, ...extra };
  if (dma !== null) base.dma = maskDmaUserId(dma);
  if ("orderServer" in outcome) {
    base.orderServer = outcome.orderServer;
  } else if ("results" in outcome) {
    base.servers = outcome.results.map((r) => ({ server: r.server, outcome: r.outcome, ...(r.code !== undefined ? { code: r.code } : {}) }));
  } else if ("rejected" in outcome) {
    base.rejected = outcome.rejected;
  } else {
    base.ok = outcome.ok;
    base.changed = outcome.changed;
  }
  logger.info(base, "[admin-audit] Admin 변경 요청");
}

// ============================================================
// 라우터
// ============================================================

/** 요청자 이메일(감사용) — 라우트 핸들러가 `res.locals.adminEmail` 로 읽는다. */
const requireAdminEmail: RequestHandler = (req, res, next) => {
  const raw = req.get("x-admin-email")?.trim().toLowerCase() ?? "";
  if (raw === "") {
    next(new RelayApiError(400, "ADMIN_EMAIL_REQUIRED", "x-admin-email header is required"));
    return;
  }
  res.locals.adminEmail = raw;
  next();
};

export function createAdminRouter(deps: AdminApiDeps): Router {
  const router = Router();
  router.use(requireAdminEmail);

  /** 등록 서버가 레지스트리에 있는가 — 없는 키는 FK 500 이 되기 전에 400 으로. */
  const assertKnownServers = (servers: readonly string[], field = "servers"): void => {
    const known = new Set(deps.registry.all().map((r) => r.key));
    const unknown = servers.filter((s) => !known.has(s));
    if (unknown.length > 0) throw new RelayApiError(400, "VALIDATION_FAILED", `${field}: 레지스트리에 없는 서버 ${unknown.join(", ")}`);
  };

  /** 요청 도착 시각 + 마감 — 핸들러 첫 줄에서 잰다(이후 RPC · 줄 대기도 마감 안). */
  const deadlineOf = (): number => (deps.now?.() ?? Date.now()) + (deps.adminDeadlineMs ?? ADMIN_REQUEST_DEADLINE_MS);

  /**
   * 지정 적재기 즉시 재적재(29-37) — 지정이 바뀌었을 수 있는 라우트 끝에서 남은 마감까지 기다린다(`awaitWithinDeadline` —
   * 평상시엔 응답 전에 끝나 응답 뒤 첫 주문이 새 지정으로 간다). 지면 응답 먼저 · 라우팅은 그 재적재 · 60초 주기가 따라잡는다(GC-10).
   * 실패는 응답을 바꾸지 않는다 — DB 는 이미 커밋됐고 60초 주기가 따라잡는다(warn · 식별자 없음).
   */
  const reloadOrderServers = async (route: string): Promise<void> => {
    if (deps.orderServers === undefined) return;
    try {
      const r = await deps.orderServers.reload();
      if (!r.ok) logger.warn({ route }, "[admin] 계좌 주문 서버 지정 재적재 실패 — 60초 주기가 따라잡는다");
    } catch (err) {
      logger.warn(
        { route, error: err instanceof Error ? err.message : String(err) },
        "[admin] 계좌 주문 서버 지정 재적재 실패 — 60초 주기가 따라잡는다",
      );
    }
  };

  /**
   * 재적재 대기 상한(29-48 GC-10) — `work` 를 남은 마감(`deadlineAt − now`, 음수면 0)까지만 기다린다. 마감이 이기면 warn 1줄
   * (route · what · 식별자 없음)을 남기고 돌아가 응답이 먼저 나간다 — Express 15초 상한의 「반영됐는데 502」 를 막는다. `work` 는
   * 취소하지 않는다(뒤에서 끝까지 · changed → 29-36 재수립 경로 그대로). 거부는 여기서 잡아 warn — 응답 뒤 거부도 미처리 거부가
   * 되지 않는다. 같은 `deadlineAt` 을 쓰는 연속 대기(유저 삭제의 접근 맵 → 지정)는 남은 시간을 나눠 쓴다.
   */
  const awaitWithinDeadline = async (
    work: Promise<unknown>,
    deadlineAt: number,
    route: string,
    what: "order-servers" | "access",
  ): Promise<void> => {
    const settled = work.then(
      () => "done" as const,
      (err: unknown) => {
        logger.warn(
          { route, what, error: err instanceof Error ? err.message : String(err) },
          "[admin] 재적재 실패 — 60초 주기가 따라잡는다",
        );
        return "done" as const;
      },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), Math.max(0, deadlineAt - (deps.now?.() ?? Date.now())));
    });
    try {
      if ((await Promise.race([settled, expired])) === "deadline") {
        logger.warn({ route, what }, "[admin] 재적재 대기 마감 — 응답 먼저, 재적재는 뒤에서 계속");
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const respond = (res: Parameters<RequestHandler>[1], results: AdminServerResult[]): void => {
    res.status(200).json({ results });
  };

  /**
   * 변경 라우트 공통 — 핸들러가 낸 서버별 결과로 감사 1줄. 업무 거부(409)도 거부 코드로 1줄 남기고 오류는 그대로 넘긴다.
   * `dma` 는 검증을 통과한 값만 받는다(검증 실패 400 은 감사 대상이 아니다 — 아무것도 바꾸지 않았다).
   */
  const audited = async <T extends { results: AdminServerResult[] }>(
    res: Parameters<RequestHandler>[1],
    route: string,
    dma: string,
    run: () => Promise<T>,
    extra: Record<string, unknown> = {},
  ): Promise<T> => {
    const adminEmail = res.locals.adminEmail as string;
    try {
      const out = await run();
      audit(adminEmail, route, dma, out, extra);
      return out;
    } catch (err) {
      auditRejection(adminEmail, route, dma, err, extra);
      throw err;
    }
  };

  /**
   * 업무 거부 감사 1줄 — `IntentError` code · 예수금 동기화 오류(Phase 45 — 옮긴 code · 게이트 거절이면 사유 `reason`). 그 밖 오류는 줄
   * 없음(검증 400 · 내부 오류 — 바꾼 것이 없거나 errorHandler 가 남긴다).
   */
  function auditRejection(adminEmail: string, route: string, dma: string | null, err: unknown, extra: Record<string, unknown>): void {
    if (err instanceof IntentError) {
      audit(adminEmail, route, dma, { rejected: err.code }, extra);
      return;
    }
    const sync = budgetSyncRelayError(err);
    if (sync === null) return;
    const more =
      err instanceof BudgetSyncBusyError
        ? { ...extra, reason: err.reason }
        : err instanceof BudgetSyncBaselineStoreError
          ? { ...extra, results: err.results.map((r) => `${r.server}:${r.outcome}`) } // 서버마다 무엇이 바뀌었는지 감사에 남긴다
          : extra;
    audit(adminEmail, route, dma, { rejected: sync.code }, more);
  }

  /**
   * 계좌 단위 경로(Phase 45) 공통 — DMA id 가 없으므로 `audit(…, null, …)` 를 직접 부른다(발사 계획 경로와 같은 꼴). 성공은 `outcome`
   * 으로 1줄, 업무 거부(409 · 503)는 거부 code 로 1줄 남기고 오류는 그대로 넘긴다.
   */
  const accountAudited = async <T>(
    res: Parameters<RequestHandler>[1],
    route: string,
    extra: Record<string, unknown>,
    run: () => Promise<T>,
    outcome: (out: T) => Parameters<typeof audit>[3],
  ): Promise<T> => {
    const adminEmail = res.locals.adminEmail as string;
    try {
      const out = await run();
      audit(adminEmail, route, null, outcome(out), extra);
      return out;
    } catch (err) {
      auditRejection(adminEmail, route, null, err, extra);
      throw err;
    }
  };

  /** 동기화 모듈 — 결선이 없으면 503(계좌 단위 경로 넷 · 발사 계획 `launchPlanOf` 와 같은 꼴). */
  const budgetSyncOf = (): NonNullable<AdminApiDeps["budgetSync"]> => {
    if (deps.budgetSync === undefined) {
      throw new RelayApiError(503, "BUDGET_SYNC_UNAVAILABLE", "예수금 동기화 경로가 준비되지 않았습니다");
    }
    return deps.budgetSync;
  };

  // ── 생성 + 반영 (D-16 트레이서) ─────────────────────────────────────────
  router.post("/dma-users", async (req, res) => {
    const deadlineAt = deadlineOf();
    const body = CreateDmaUserBody.parse(req.body);
    assertKnownServers(body.servers);
    const adminEmail = res.locals.adminEmail as string;
    // AAD = dmaUserId(D-19) — 웹 user_id 없이도(가입 전 사전 등록) 암호화할 수 있다.
    const passwordEnc = encryptDmaPassword(body.password, body.dmaUserId, deps.credKey);
    const { results } = await audited(res, "POST /dma-users", body.dmaUserId, async () => {
      await deps.store.createDmaUser({
        email: body.email,
        dmaUserId: body.dmaUserId,
        passwordEnc,
        account: body.account,
        servers: body.servers,
      });
      return { results: await deps.dispatcher.reconcileUser(body.dmaUserId, { password: body.password, adminEmail, deadlineAt }) };
    });
    respond(res, results);
  });

  // ── 비밀번호 변경 (D-08 · D-19 — 암호문 교체 + 87 에 유저 있는 서버 op 1 + 옛 표 dual-write) ─────────
  router.post("/dma-users/:dma/password", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma } = DmaParam.parse(req.params);
    const { password } = PasswordBody.parse(req.body);
    const { results } = await audited(res, "POST /dma-users/:dma/password", dma, async () => ({
      results: await deps.dispatcher.changePassword(dma, password, res.locals.adminEmail as string, { deadlineAt }),
    }));
    respond(res, results);
  });

  // ── 계좌 upsert · 등록 서버 집합 교체 + 반영 (빠진 서버 = removing → op 4 → settle) ────────────────
  router.put("/dma-users/:dma/accounts", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma } = DmaParam.parse(req.params);
    const body = PutAccountBody.parse(req.body);
    assertKnownServers(body.servers);
    const endpoint = body.orderEndpoint;
    const { results } = await audited(
      res,
      "PUT /dma-users/:dma/accounts",
      dma,
      async () => {
        // IP/MAC 은 RPC 에 싣지 않는다(DB 변경 없음 · 87 정본) — 계좌 객체만.
        await deps.store.putAccount(dma, body.account, body.servers);
        return {
          results: await deps.dispatcher.reconcileUser(dma, {
            adminEmail: res.locals.adminEmail as string,
            deadlineAt,
            // accountNo 는 AccountSchema transform 이 이미 정규화했다.
            ...(endpoint !== undefined
              ? {
                  orderEndpoint: {
                    broker: body.account.broker,
                    accountNo: body.account.accountNo,
                    orderIp: endpoint.orderIp,
                    orderMac: endpoint.orderMac,
                  },
                }
              : {}),
          }),
        };
      },
      // 값은 싣지 않는다 — 사용자 PC 식별 정보. 두 칸 모두 빈 문자열 = 미설정으로 되돌리기.
      endpoint !== undefined ? { orderEndpoint: endpoint.orderIp === "" && endpoint.orderMac === "" ? "clear" : "set" } : {},
    );
    // 29-37 — 빠진 서버가 지정 서버였으면 RPC 가 removing 전환과 함께 지정을 지웠다 → 라우팅을 곧바로 기본 서버로(남은 마감까지 · GC-10).
    const route = "PUT /dma-users/:dma/accounts";
    await awaitWithinDeadline(reloadOrderServers(route), deadlineAt, route, "order-servers");
    respond(res, results);
  });

  // ── 계좌 제거 (removing 표시 + 반영 · 마지막 계좌는 409 LAST_ACCOUNT → 화면은 유저 삭제로 — D-15) ─────
  router.delete("/dma-users/:dma/accounts/:broker/:accountNo", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { results } = await audited(res, "DELETE /dma-users/:dma/accounts/:broker/:accountNo", dma, async () => {
      await deps.store.markAccountRemoved(dma, broker, accountNo);
      return { results: await deps.dispatcher.reconcileUser(dma, { adminEmail: res.locals.adminEmail as string, deadlineAt }) };
    });
    // 29-37 — 제거 표시가 그 계좌의 지정을 지웠다(남은 마감까지 · GC-10).
    const route = "DELETE /dma-users/:dma/accounts/:broker/:accountNo";
    await awaitWithinDeadline(reloadOrderServers(route), deadlineAt, route, "order-servers");
    respond(res, results);
  });

  // ── 「서버에만 있음」 계좌 — 이 사용자에 연결 · 서버에서 빼기 (quick 261107-moq D-02 · D-03) ──────────────────
  //   link   = RPC(active) 만 · 44 없음 · 재적재 없음(지정 무변경).
  //   remove = RPC(removing) → reconcile(planner 가 op 4 / op 2 · settle) → 지정 재적재(계좌 제거 라우트와 같은 꼬리).
  router.post("/dma-users/:dma/accounts/:broker/:accountNo/server-only", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { action } = ServerOnlyBody.parse(req.body);
    const route = "POST /dma-users/:dma/accounts/:broker/:accountNo/server-only";
    const remove = action === "remove";
    const { results } = await audited(
      res,
      route,
      dma,
      async () => {
        await deps.store.adoptServerOnlyAccount(dma, broker, accountNo, remove);
        if (!remove) return { results: [] as AdminServerResult[] };
        return { results: await deps.dispatcher.reconcileUser(dma, { adminEmail: res.locals.adminEmail as string, deadlineAt }) };
      },
      { broker, account: maskAccountNo(accountNo), action },
    );
    // remove 만 — settle 이 그 계좌의 등록 행을 지웠을 수 있다(남은 마감까지 · GC-10). link 는 지정을 바꾸지 않는다.
    if (remove) await awaitWithinDeadline(reloadOrderServers(route), deadlineAt, route, "order-servers");
    respond(res, results);
  });

  // ── 계좌 주문 서버 지정 (29-37 G-1 ⑥ — RPC → 지정 재적재 → 29-36 재수립. 44 없음) ──────────────────────
  router.put("/dma-users/:dma/accounts/:broker/:accountNo/order-server", async (req, res) => {
    const deadlineAt = deadlineOf(); // dispatcher 는 없지만 RPC + 재적재 대기를 같은 마감 안에(GC-10)
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { serverKey } = OrderServerBody.parse(req.body);
    if (serverKey !== null) assertKnownServers([serverKey], "serverKey");
    const adminEmail = res.locals.adminEmail as string;
    const route = "PUT /dma-users/:dma/accounts/:broker/:accountNo/order-server";
    const extra = { broker, account: maskAccountNo(accountNo) };
    let orderServer: string | null;
    try {
      orderServer = await deps.store.setAccountOrderServer(dma, broker, accountNo, serverKey);
    } catch (err) {
      if (err instanceof IntentError) audit(adminEmail, route, dma, { rejected: err.code }, extra);
      throw err;
    }
    await awaitWithinDeadline(reloadOrderServers(route), deadlineAt, route, "order-servers");
    audit(adminEmail, route, dma, { orderServer }, extra);
    res.status(200).json({ ok: true, orderServer });
  });

  // ── 계좌 예수금 (Phase 36 D-01 · D-07 — 그 계좌 active 등록 서버 전부 op 6 · 기록 · 의도 저장 없음 D-04) ──────────────────
  router.put("/dma-users/:dma/accounts/:broker/:accountNo/budget", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { budgetKrw } = BudgetBody.parse(req.body);
    const adminEmail = res.locals.adminEmail as string;
    const { results } = await audited(
      res,
      "PUT /dma-users/:dma/accounts/:broker/:accountNo/budget",
      dma,
      async () => ({
        results: await deps.dispatcher.setAccountCost(dma, { broker, accountNo }, { op: 6, budgetKrw }, { adminEmail, deadlineAt }),
      }),
      { broker, account: maskAccountNo(accountNo), budgetKrw },
    );
    respond(res, results);
  });

  // ── 계좌 비용률 (Phase 36 D-02 — 같은 길로 op 7 · 범위 검사 없음 · 서버 code 1 이 말한다) ───────────────────────────────
  router.put("/dma-users/:dma/accounts/:broker/:accountNo/fee", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { feePpm, sellTaxPpm } = FeeBody.parse(req.body);
    const adminEmail = res.locals.adminEmail as string;
    const { results } = await audited(
      res,
      "PUT /dma-users/:dma/accounts/:broker/:accountNo/fee",
      dma,
      async () => ({
        results: await deps.dispatcher.setAccountCost(
          dma,
          { broker, accountNo },
          { op: 7, feePpm, sellTaxPpm },
          { adminEmail, deadlineAt },
        ),
      }),
      { broker, account: maskAccountNo(accountNo), feePpm, sellTaxPpm },
    );
    respond(res, results);
  });

  // ── 계좌 단위 예수금 (Phase 45 D-04 · D-05 — 게이트 1회 → 그 계좌 서버 전부 op 6 · 거절 409 두 code · 기록 없음) ──────────────
  router.put("/accounts/:broker/:accountNo/budget", async (req, res) => {
    const deadlineAt = deadlineOf();
    budgetSyncOf();
    const { broker, accountNo } = ByAccountParam.parse(req.params);
    const body = AccountBudgetBody.parse(req.body);
    const adminEmail = res.locals.adminEmail as string;
    const results = await accountAudited(
      res,
      "PUT /accounts/:broker/:accountNo/budget",
      { broker, account: maskAccountNo(accountNo), budgetKrw: body.budgetKrw },
      () =>
        deps.dispatcher.setAccountBudgetByAccount(
          { broker, accountNo },
          {
            budgetKrw: body.budgetKrw,
            registered: body.registered,
            ...(body.only !== undefined ? { only: body.only } : {}),
            ...(body.basis !== undefined ? { basis: body.basis } : {}),
          },
          { adminEmail, deadlineAt },
        ),
      (out) => ({ results: out }),
    );
    respond(res, results);
  });

  // ── 게이트 사전 확인 (Phase 45 사실 6 ⑤ ⑦ — 거래 지우기 · 정산 취소 전 · 쓰기 없음) ─────────────────────────────────
  router.post("/accounts/:broker/:accountNo/budget-gate", async (req, res) => {
    budgetSyncOf();
    const { broker, accountNo } = ByAccountParam.parse(req.params);
    const { registered } = BudgetGateBody.parse(req.body);
    await accountAudited(
      res,
      "POST /accounts/:broker/:accountNo/budget-gate",
      { broker, account: maskAccountNo(accountNo) },
      () => deps.dispatcher.checkBudgetGate({ broker, accountNo }, registered),
      () => ({ ok: true, changed: false }),
    );
    res.status(200).json({ ok: true });
  });

  // ── 기준점 맞추기 (Phase 45 D-10 · D-11 — 서버마다 op 6 + 서로의 위치 · 켬 · 옛 빌드 서버면 results []) ───────────────
  router.post("/accounts/:broker/:accountNo/budget-sync/baseline", async (req, res) => {
    const sync = budgetSyncOf();
    const { broker, accountNo } = ByAccountParam.parse(req.params);
    const { budgetKrw, registered, basis } = BaselineBody.parse(req.body);
    const by = res.locals.adminEmail as string;
    const { results } = await accountAudited(
      res,
      "POST /accounts/:broker/:accountNo/budget-sync/baseline",
      { broker, account: maskAccountNo(accountNo), budgetKrw },
      // 계좌 단위 줄 — 같은 계좌의 예수금 쓰기 · 다른 기준점 맞추기와 op 6 순서가 섞이지 않게(리뷰 WR-03)
      () =>
        deps.dispatcher.withAccountLane({ broker, accountNo }, () =>
          sync.baseline(broker, accountNo, { budgetKrw, registered, by, ...(basis !== undefined ? { basis } : {}) }),
        ),
      (out) => out,
    );
    res.status(200).json({ ok: true, results });
  });

  // ── 동기화 멈춤 (Phase 45 D-21 — 표 쓰기 뒤에만 메모리 · relay 재시작에도 멈춘 채) ─────────────────────────────────────
  router.post("/accounts/:broker/:accountNo/budget-sync/pause", async (req, res) => {
    const sync = budgetSyncOf();
    const { broker, accountNo } = ByAccountParam.parse(req.params);
    PauseBody.parse(req.body);
    await accountAudited(
      res,
      "POST /accounts/:broker/:accountNo/budget-sync/pause",
      { broker, account: maskAccountNo(accountNo) },
      () => sync.pause(broker, accountNo, res.locals.adminEmail as string),
      () => ({ ok: true, changed: true }),
    );
    res.status(200).json({ ok: true });
  });

  // ── 유저 삭제 (D-15 — 서버마다 op 2(87 전용 계좌가 있으면 의도 계좌 op 4) · 전 서버 ok 일 때만 DB 삭제) ──
  //   `?skipDisabled=1`(29-34 WR-04 — Admin 확인 뒤): 꺼진 등록 서버는 op 없이 DB 의도만 settle · deleted 판정에서 ok 와 같게.
  //   `1` 만 참이다(`true` · `0` · 없음은 거짓 — 확인 없이 꺼진 서버 의도를 지우지 않는다).
  router.delete("/dma-users/:dma", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma } = DmaParam.parse(req.params);
    const skipDisabled = req.query.skipDisabled === "1";
    const { results, deleted } = await audited(
      res,
      "DELETE /dma-users/:dma",
      dma,
      () =>
        deps.dispatcher.deleteUser(dma, res.locals.adminEmail as string, {
          deadlineAt,
          ...(skipDisabled ? { skipDisabled: true } : {}),
        }),
      skipDisabled ? { skipDisabled: true } : {},
    );
    // D-04 즉시 반영 — DMA 연결이 사라진 웹 사용자의 wss 를 끊는다(접근 맵 revoked → fanout 결선). 실패해도 60초 주기가 잡는다.
    // 두 재적재는 같은 deadlineAt 의 남은 시간을 나눠 쓴다(GC-10 — 합이 마감을 넘지 않는다 · 지면 뒤에서 계속).
    const route = "DELETE /dma-users/:dma";
    if (deleted) await awaitWithinDeadline(deps.access.reload(), deadlineAt, route, "access");
    // 29-37 — 서버별 settle(op 2 ok · skipDisabled)이 그 서버의 등록 행(지정 포함)을 지웠다. deleted false 여도 일부 서버는
    // 지웠을 수 있어 결과와 무관하게 다시 읽는다(무변화면 changed 0 — 재수립 없음).
    await awaitWithinDeadline(reloadOrderServers(route), deadlineAt, route, "order-servers");
    res.status(200).json({ results, deleted });
  });

  // ── 「다시 반영」 — 의도 전체를 서버에 다시 맞춘다(의도 = 87 이면 44 0건) ───────────────────────────
  router.post("/dma-users/:dma/reconcile", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma } = DmaParam.parse(req.params);
    const { results } = await audited(res, "POST /dma-users/:dma/reconcile", dma, async () => ({
      results: await deps.dispatcher.reconcileUser(dma, { adminEmail: res.locals.adminEmail as string, deadlineAt }),
    }));
    respond(res, results);
  });

  // ── 레지스트리 즉시 재적재 (D-09 · D-17 — Express 가 서버 편집 직후 부른다) ───────────────────────────
  router.post("/registry/reload", async (_req, res) => {
    const r = await deps.registry.reload();
    audit(res.locals.adminEmail as string, "POST /registry/reload", null, r);
    if (!r.ok) throw new RelayApiError(502, "RELOAD_FAILED", "registry reload failed — 직전 레지스트리 유지");
    res.status(200).json({ ok: true, changed: r.changed });
  });

  // ── 접근 맵 즉시 재적재 (D-04 — 역할 변경 · 허용 해제 직후. 회수 사용자는 revoked → fanout 이 끊는다) ─────
  router.post("/access/reload", async (_req, res) => {
    const r = await deps.access.reload();
    const changed = r.revoked.length > 0;
    audit(res.locals.adminEmail as string, "POST /access/reload", null, { ok: r.ok, changed });
    if (!r.ok) throw new RelayApiError(502, "RELOAD_FAILED", "access reload failed — 직전 접근 맵 유지");
    res.status(200).json({ ok: true, changed });
  });

  // ── 시세 주 서버 즉시 전환 (D-11 — break-then-make · 성공 뒤에만 DB · 실패는 옛 서버로 되돌린 뒤 409) ──────────
  router.post("/servers/:key/quote-primary", async (req, res) => {
    const { key } = ServerKeyParam.parse(req.params);
    const adminEmail = res.locals.adminEmail as string;
    const route = "POST /servers/:key/quote-primary";
    const rejected = (status: number, code: string, message: string): RelayApiError => {
      audit(adminEmail, route, null, { rejected: code }, { server: key });
      return new RelayApiError(status, code, message);
    };
    const rows = deps.registry.all();
    const row = rows.find((r) => r.key === key);
    if (row === undefined) throw rejected(404, "NO_SUCH_SERVER", "레지스트리에 없는 서버입니다");
    if (!row.enabled) throw rejected(409, "SERVER_DISABLED", "꺼진 서버는 시세 주 서버로 고를 수 없습니다");

    const prevKey = deps.quoteSwitch.currentServerKey;
    const r = await deps.quoteSwitch.switchTo(row);
    if (!r.ok) throw rejected(409, r.code, r.message);
    const changed = r.changed;

    // 같은 서버(무동작)라도 DB 가 다른 서버를 가리키면 맞춘다 — 화면 라디오가 연결과 갈라진 채 남지 않게.
    const dbKey = rows.find((x) => x.isQuotePrimary)?.key ?? null;
    if (changed || dbKey !== key) {
      try {
        await deps.store.setQuotePrimary(key);
      } catch (err) {
        logger.error(
          { server: key, error: err instanceof Error ? err.message : String(err) },
          "[admin] 시세 주 서버 DB 반영 실패 — quote 연결을 옛 서버로 되돌린다",
        );
        // DB 는 옛 값 그대로다 — 연결만 새 서버에 남으면 다음 재적재 보정과 화면이 갈라진다. 되돌리기는 **응답 뒤 비동기**
        // (29-32 WR-07) — 전환 상한(10초)이 두 번 응답 경로에 들어가면 Express 상한(15초)을 넘어 화면이 502 를 본다.
        // 실패해도 다음 재적재 보정(registry 의 isQuotePrimary 기준)이 연결을 DB 쪽으로 맞춘다.
        const prevRow = prevKey !== null ? rows.find((x) => x.key === prevKey) : undefined;
        if (changed && prevRow !== undefined) {
          const rollbackFailed = (reason: string): void =>
            logger.error({ server: prevRow.key, reason }, "[admin] 시세 주 서버 되돌리기 실패 — 다음 재적재 보정이 맞춘다");
          void deps.quoteSwitch.switchTo(prevRow).then(
            (back) => {
              if (!back.ok) rollbackFailed(back.code);
            },
            (err: unknown) => rollbackFailed(err instanceof Error ? err.message : String(err)),
          );
        }
        throw rejected(500, "QUOTE_PRIMARY_DB_FAILED", "시세 주 서버를 기록하지 못해 옛 서버로 되돌리는 중입니다");
      }
      // 레지스트리를 바로 맞춘다(서버 카드 · 보정 기준) — 60초 주기를 기다리지 않는다. 실패해도 응답은 성공이다.
      void deps.registry.reload().catch((err: unknown) =>
        logger.warn({ error: err instanceof Error ? err.message : String(err) }, "[admin] 시세 전환 뒤 레지스트리 재적재 실패"),
      );
    }
    audit(adminEmail, route, null, { ok: true, changed }, { server: key });
    res.status(200).json({ ok: true });
  });

  // ── 서버별 상태 (Admin 서버 카드 칩 — conn · journal · admin · quote) ───────────────────────────────
  router.get("/servers/status", (_req, res) => {
    const nowMs = deps.now?.() ?? Date.now();
    const quoteKey = deps.quoteStatus.serverKey();
    // 29-43 G-1 (가) — 그 서버에 남아 끄지 못한 전략이 있는 계좌 수. 꺼진 서버에도 남아 있을 수 있어 off 행에도 싣는다.
    const stale = deps.staleStrategies?.() ?? new Map<string, number>();
    const servers: Record<string, AdminServerLiveStatus> = {};
    for (const row of deps.registry.all()) {
      const staleAccounts = stale.get(row.key) ?? 0;
      if (!row.enabled) {
        servers[row.key] = { conn: "off", journal: "off", admin: "off", quote: null, staleAccounts };
        continue;
      }
      const quote = quoteKey === row.key ? quoteChip(deps.quoteStatus.health(nowMs).state) : null;
      const p = deps.pipelines.get(row.key);
      if (p === undefined) {
        servers[row.key] = { conn: "down", journal: "down", admin: "down", quote, staleAccounts };
        continue;
      }
      const journalState = p.status.health(nowMs).state;
      const adminState = p.admin.health().state;
      const journal = journalChip(journalState);
      const admin = adminChip(adminState);
      // 연결 = relay 가 그 서버와 TCP 를 맺고 있는가(저널 · admin 어느 쪽이든). 둘 다 꺼져 있으면(비밀 없음) off.
      const linked =
        ["logging_in", "replaying", "live", "db_error"].includes(journalState) || ["logging_in", "ready"].includes(adminState);
      const conn = journal === "off" && admin === "off" ? "off" : linked ? "ok" : "down";
      servers[row.key] = { conn, journal, admin, quote, staleAccounts };
    }
    res.status(200).json({ servers });
  });

  // ── 발사 계획 (Phase 35 범위 7 · 35-17 — 서버 키 단위 · DB 무관 · 이력은 server) ─────────────────────────────
  const launchPlanOf = (): NonNullable<AdminApiDeps["launchPlan"]> => {
    if (deps.launchPlan === undefined) {
      throw new RelayApiError(503, "LAUNCH_PLAN_UNAVAILABLE", "발사 계획 경로가 준비되지 않았습니다");
    }
    return deps.launchPlan;
  };

  // 조회 — 서버마다 op 9 병렬 · 요청 키 전부를 그 순서로 싣는다(server 35-13 이 모양을 검사한다). 읽기라 감사 줄 없음.
  //   마감 = 도착 + LAUNCH_PLAN_READ_DEADLINE_MS(server 6초 상한 안 · 35 R2-WR-02) — 넘긴 서버만 timeout 으로 접는다.
  router.get("/launch-plan", async (req, res) => {
    const deadlineAt = (deps.now?.() ?? Date.now()) + LAUNCH_PLAN_READ_DEADLINE_MS;
    const launchPlan = launchPlanOf();
    const { servers } = LaunchPlanServersQuery.parse(req.query);
    res.status(200).json({ servers: await launchPlan.read(servers, { deadlineAt }) });
  });

  // 저장 — 그 서버 1대 · 조회(전) → op 8 → 조회(후) · 요청 도착 마감. relay 는 DB 를 쓰지 않는다(이력은 server · D-29).
  router.put("/launch-plan/:server", async (req, res) => {
    const deadlineAt = deadlineOf();
    const launchPlan = launchPlanOf();
    const { server } = LaunchPlanServerParam.parse(req.params);
    const body = LaunchPlanSetBody.parse(req.body);
    const out = await launchPlan.set(server, body, { deadlineAt });
    audit(res.locals.adminEmail as string, "PUT /launch-plan/:server", null, { results: [out.result] }, {
      server,
      profile: body.profile,
      market: body.market,
      n: body.offsets_us.length,
    });
    res.status(200).json(out);
  });

  // 탐침 저장(quick-261125-lju) — 목록 모드 와이어 대기(어댑터 canSet 거짓)면 op 10 을 보내지 않고 503(확정 미반영). 그 밖은 계획 저장과 같은 흐름.
  router.put("/launch-tail-probe/:server", async (req, res) => {
    const deadlineAt = deadlineOf();
    const launchPlan = launchPlanOf();
    const { server } = LaunchPlanServerParam.parse(req.params);
    const body = LaunchTailProbeSetBody.parse(req.body);
    if (!launchPlan.tailProbeSettable) {
      throw new RelayApiError(503, "LAUNCH_TAIL_PROBE_UNAVAILABLE", "탐침 설정 와이어가 아직 준비되지 않았습니다");
    }
    const out = await launchPlan.setTailProbe(server, body, { deadlineAt });
    audit(res.locals.adminEmail as string, "PUT /launch-tail-probe/:server", null, { results: [out.result] }, {
      server,
      profile: body.profile,
      market: body.market,
      n: body.offsets_us.length,
    });
    res.status(200).json(out);
  });

  // ── 계좌별 주문자 IP/MAC (Phase 30 · D-09 — relay 메모리 87 캐시 읽기만 · 44 · 감사 · 로그 없음) ─────────────────────
  // KB 서버만(30 IN-04) — 주문자 IP/MAC 은 KB 계좌에만 그린다(교보 = 「해당 없음」 · D-03). 값이 사용자 PC 식별 정보라 그리지 않는
  // 증권사 서버의 87 값은 relay 밖으로 내보내지 않는다. 교보 서버는 키 자체가 없다(개요에서 교보 계좌 orderEndpoints 는 전부 null).
  router.get("/order-endpoints", (_req, res) => {
    const servers: AdminOrderEndpointsRaw["servers"] = {};
    for (const row of deps.registry.all()) {
      if (!row.enabled || row.broker !== "KB") continue;
      // null/undefined = 그 서버 87 을 모른다(파이프라인 없음 · 재접속 중) → 키를 두지 않는다(「확인 전」).
      const snapshot = deps.pipelines.get(row.key)?.admin.currentSnapshot();
      if (snapshot == null) continue;
      servers[row.key] = snapshot.users.flatMap((u) =>
        u.accounts.map((a) => ({
          dmaUserId: u.userId,
          accountNo: a.accountNo,
          orderIp: a.orderIp ?? "",
          orderMac: a.orderMac ?? "",
        })),
      );
    }
    const body: AdminOrderEndpointsRaw = { servers };
    res.status(200).json(body);
  });

  // ── 계좌별 예수금 · 비용률 (Phase 36 · D-05 — 87 캐시 + hub 67 live · 감사 없음) ─────────────────────────────────────
  /**
   * 서버별 op 5 재조회 상태 — 마지막으로 보낸 시각 · 비행 중 약속(동시 GET 이 공유). op 5 응답 87 은 `AdminConn.#onSnapshot` 이
   * `currentSnapshot()` 을 갈아 끼우므로 별도 보관 없이 기다린 뒤 캐시를 다시 읽는다. 실패(timeout · offline · throw)는 warn 후 캐시.
   */
  const costRefresh = new Map<string, { lastAt: number; inflight: Promise<void> | null }>();
  const refreshCosts = (nowMs: number): Promise<void>[] => {
    const inflights: Promise<void>[] = [];
    for (const row of deps.registry.all()) {
      if (!row.enabled) continue;
      const admin = deps.pipelines.get(row.key)?.admin;
      if (admin === undefined) continue;
      let st = costRefresh.get(row.key);
      if (st === undefined) {
        st = { lastAt: Number.NEGATIVE_INFINITY, inflight: null };
        costRefresh.set(row.key, st);
      }
      if (st.inflight === null && nowMs - st.lastAt >= ACCOUNT_COSTS_REFRESH_MS) {
        const server = row.key;
        const state = st;
        state.lastAt = nowMs;
        state.inflight = admin
          .command({ op: ADMIN_OP.ListUsers, userId: "" })
          .then(
            (o) => {
              if (o.kind !== "result") {
                logger.warn({ server, reason: o.kind }, "[admin] account-costs op 5 재조회 실패 — 캐시로 응답");
              }
            },
            (err: unknown) => {
              logger.warn(
                { server, reason: err instanceof Error ? err.name : "unknown" },
                "[admin] account-costs op 5 재조회 실패 — 캐시로 응답",
              );
            },
          )
          .finally(() => {
            state.inflight = null;
          });
      }
      if (st.inflight !== null) inflights.push(st.inflight);
    }
    return inflights;
  };

  router.get("/account-costs", async (_req, res) => {
    const inflights = refreshCosts(deps.now?.() ?? Date.now());
    if (inflights.length > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ACCOUNT_COSTS_WAIT_MS);
      });
      try {
        await Promise.race([Promise.allSettled(inflights), waited]);
      } finally {
        clearTimeout(timer);
      }
    }
    const servers: AdminAccountCostsRaw["servers"] = {};
    // Phase 45 — 켜진 서버 중 87 을 모르는 서버(admin 연결 끊김 · 파이프라인 없음) · 레지스트리 순 · 늘 싣는다(화면 「서버 연결 안 됨」).
    const offline: string[] = [];
    for (const row of deps.registry.all()) {
      if (!row.enabled) continue;
      // null/undefined = 그 서버 87 을 모른다 → 키를 두지 않는다(「확인 전」).
      const admin = deps.pipelines.get(row.key)?.admin;
      const snapshot = admin?.currentSnapshot();
      if (snapshot == null) {
        offline.push(row.key);
        continue;
      }
      // 36 WR-02 — 67 live 는 이 87 보다 늦게 받았을 때만(저장 직후 87 = 새 값 · 67 미도착이면 87). 비교 기준은 그 서버 87 시각.
      const snapshotAtMs = admin?.snapshotReceivedAtMs?.() ?? null;
      servers[row.key] = snapshot.users.flatMap((u) =>
        u.accounts.map((a) => ({
          dmaUserId: u.userId,
          accountNo: a.accountNo,
          budgetKrw: a.budgetKrw ?? 0,
          feePpm: a.feePpm ?? 0,
          sellTaxPpm: a.sellTaxPpm ?? 0,
          liveBudgetKrw: freshLiveBudget(deps.liveBudget?.(row.key, a.accountNo), snapshotAtMs),
        })),
      );
    }
    // Phase 45 사실 10 — 계좌별 동기화 상태. 저장소 미적재(null) · 결선 없음이면 키 없음(화면 「확인 전」).
    const budgetSync = deps.budgetSync?.states() ?? null;
    res.status(200).json({ servers, ...(budgetSync !== null ? { budgetSync } : {}), offline } satisfies AdminAccountCostsRaw);
  });

  // IntentError · ZodError → RelayApiError. 나머지는 order-api errorHandler 가 500 으로 끝낸다(S-1).
  const mapErrors: ErrorRequestHandler = (err, _req, _res, next) => {
    next(toRelayError(err));
  };
  router.use(mapErrors);

  return router;
}
