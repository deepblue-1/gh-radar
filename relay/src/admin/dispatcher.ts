/**
 * Phase 29 Plan 11 — ADMIN-05 · D-07. Admin 반영 디스패처 (`AdminDispatcher`) — 의도 → 서버별 op → 86 → 서버별 결과.
 *
 * 흐름(유저 1명 · 「다시 반영」 과 생성 · 계좌 변경이 같은 길):
 *   의도(`dma_admin_intent`) → 등록 서버 키 집합 → **서버마다 병렬로**
 *     레지스트리에서 꺼진 · 없는 서버 → `skipped` + 사유 문구(29-34 WR-04 — 유저 삭제 · 그 밖 반영 맥락별)
 *     admin 연결 없음 · 87 미수신(`currentSnapshot()` null) → `offline`(서버 상태를 모르고 쓰지 않는다)
 *     `planServerOps`(29-04 · shared `diffServerAccounts` 한 벌) — 캐시 87 로 계획 → op 1(계좌) · op 3 이 있으면 **op 5 로 그 서버
 *       87 을 새로 받아 다시 계획**(Phase 30 R3-01 · D-15 — relay 밖에서 설정된 주문자 IP/MAC 을 되싣는다). 재조회 timeout →
 *       `timeout` · offline · 87 없음 → `offline` 이고 그 서버에는 44 를 보내지 않는다(fail closed — 캐시로 진행하지 않는다)
 *     → op 를 **순서대로** `command()` → `interpretAdminResult`
 *       첫 실패(failed · timeout · offline)에서 그 서버만 멈춘다 — 다른 서버 결과에 번지지 않는다(D-07 · D-23 ④)
 *     settle(D-23 ⑤) — op 4 가 ok(0 · 8 = 이미 없음)인 계좌 · 87 에 이미 없는 removing 계좌 · op 2 ok(0 · 4)면 **계획 때 removing
 *       이던 그 서버 행만**(29-32 WR-01 — op 2 진행 중 다른 계좌에 그 서버가 active 로 막 체크된 행은 남아 다음 반영이 op 1 로
 *       다시 올린다). 그 서버 행 **전부**는 유저 삭제 경로(`settleUserOnOk`)에서만 지운다
 *   → 서버별 결과 배열(레지스트리 순) → `dma_admin_record_results`
 *   계좌 PUT 의 주문자 IP/MAC(Phase 30 · `OrderEndpointOverride`): 그 계좌 의도 행에만 얹어 계획 — 87 값보다 이긴다 · DB 저장 없음
 *   유저 삭제 + `skipDisabled`(29-34 WR-04 — Admin 확인 뒤): 꺼진 · 없는 등록 서버는 op 없이 그 서버 의도 행만 settle(전 행) →
 *     `skipped`(`SKIPPED_SETTLED_MESSAGE`) — 켜진 서버 전부 ok 면 DB 삭제. 서버가 켜지면 87 대조가 「서버에만 있음」 으로 보인다
 *
 * 요청 마감(29-32 WR-07): 세 공개 메서드는 선택 `deadlineAt`(epoch ms — 라우트 도착 + `ADMIN_REQUEST_DEADLINE_MS`)을 받는다.
 *   서버당 op 는 순차라(op 1개 = 86 5초 + 87 1초) 계좌가 여럿이거나 느린 서버가 있으면 Express 상한을 넘는다. 그래서 마감까지
 *   끝나지 않은 서버는 응답 배열에서 `timeout`(`ADMIN_DEADLINE_MESSAGE`)으로 접어 **먼저 응답**하고 그 결과를 기록한다. 서버
 *   반영은 취소하지 않는다(진행 중 44 · 서버 FIFO 그대로) — 끝까지 가서 실제 결과로 `dma_admin_record_results` 를 한 번 더 부른다.
 *   같은 유저 줄(`#serial`)은 실제 완료에 묶인다 — 응답이 먼저 나가도 다음 요청은 앞 반영이 끝난 뒤에 op 를 보내고, 그 대기
 *   시간도 다음 요청의 마감에 들어간다(줄에서 마감을 맞으면 의도의 등록 서버 전부 `timeout`). 유저 삭제가 마감에 걸리면
 *   `deleted: false` 로 응답하고, 늦게 끝나도 DB 의 DMA 유저를 지우지 않는다 — 다음 삭제 요청이 87 대조로 마저 처리한다.
 *   마감 예산(30 IN-05 · 의도된 동작): op 1(계좌) · op 3 이 있는 서버는 그 앞에 R3-01 op 5 재조회 왕복(최대
 *   `ADMIN_COMMAND_TIMEOUT_MS` 5초)이 먼저 마감 10초를 쓴다 — 87 이 느린 서버에서는 계좌 op 하나만으로도 마감을 넘길 수 있다.
 *   그 경우 응답은 `timeout`(「응답 없음」)인데 뒤에서 op 가 끝나 실제로는 반영되는 일이 R3-01 전보다 잦다. 결과는 옳다 — 실제 결과가
 *   다시 기록되어 개요 칩이 맞춰지고, 같은 요청을 다시 보내도 재계획이 `sameValues` 로 이미 반영된 계좌를 건너뛰어 멱등이다.
 *   마감을 늘리지 않는 이유: Express `RELAY_ADMIN_TIMEOUT_MS`(15초) 안에 응답이 나가야 「relay 는 반영했는데 Express 는 502」 가 없다.
 *
 * 계좌 예수금 · 비용률(Phase 36 · `setAccountCost` · D-01 · D-02 · D-04 · D-07): 그 DMA 유저 의도에서 그 계좌(증권사 · 정규화 번호 ·
 *   active) 행의 등록 서버 전부에 44 op 6(budget_krw) 또는 op 7(fee_ppm · sell_tax_ppm)을 **서버마다 1건** 병렬로 보낸다(planner ·
 *   op 5 재조회 없음 — 서버 계좌 단위 값이라 user_id 를 읽지 않는다). 결과는 서버마다 1개(ok · failed + code + message 원문 ·
 *   timeout · offline · skipped)를 레지스트리 순으로 돌려주기만 하고 **`dma_admin_results` 에 기록하지 않는다**(반영 칩은
 *   users.toml 계좌 반영 상태 — 예수금 · 비용률은 그 원천 밖 · Pitfall 5). 의도 표도 바꾸지 않는다(DB 의도 저장 없음 — 87 이 정본).
 *   같은 DMA 유저의 계좌 PUT 과는 같은 줄(`#serial`)에 선다. 마감 접기도 기록 없이 접는다(`#answerBy` 의 `record: false`).
 *
 * 서버 간 예수금 동기화(Phase 45 · D-04 · Pattern 4 · 검토 Warning 3) — `deps.budgetSync` 가 있으면 op 6 길 네 곳이 같은 게이트 ·
 *   같은 미적재 정책(`modeOf` 한 함수)을 지난다:
 *   - 계좌 단위 예수금 쓰기 `setAccountBudgetByAccount`(계좌 시트 저장 · 다시 반영 · 정산 확정 — 경로는 45-17): 대상 = Express 가 준
 *     active 등록 서버(`registered`) ∪ 그 계좌가 지금 87 에 있는 켜진 같은 증권사 서버(WR-04 · 서버당 op 6 1건 · `only` 면 그 서버만).
 *     `gate` 를 **한 번** 부르고 거절이면 아무 서버에도 보내기 전에 `BudgetSyncBusyError` 를 그대로 던진다(사용자별 결과로 접지
 *     않는다 — 409 code 는 경로가 `budgetSyncGateCodeOf` 로 정한다). 허락이면 `prepareWrite` 뒤 게이트가 준 붙은 대상에만 op 6 ·
 *     끊긴 서버는 결과 `offline`(D-09). `prepareWrite` 가 「밀기가 닿지 않음」 으로 거절하면 그 에러도 그대로(op 6 0건 · 리뷰
 *     WR-02). 줄은 계좌 단위(`account:<증권사>:<정규화 계좌>`) · 기록 없음.
 *   - 쓰기 없는 사전 확인 `checkBudgetGate`(거래 지우기 · 정산 취소) — 같은 게이트 · 거절 throw.
 *   - 옛 사용자 단위 `setAccountCost` op 6 — 같은 게이트(거절 throw · 허락이면 `prepareWrite` 뒤 계좌 단위 경로와 같은 대상 · 계좌
 *     줄 · 리뷰 WR-05) · op 7 은 게이트 없음.
 *   - op 3 · op 1 뒤 되싣기(`#reloadCosts`) — 처음 생긴 계좌의 예수금은 늘 `copyOnAdd` 를 먼저 부른다(`not_on` 만 지금처럼 op 6 ·
 *     `copied` 끝 · `skipped` · `failed` 는 warn 1줄 · op 6 없음). 87 0 복구는 `modeOf` 가 on · unknown 이면 예수금 op 6 을 보내지
 *     않는다(자동 재시도 기각 — 기준점 맞추기 몫). 수수료 · 매도세 op 7 은 어느 경우든 그대로다.
 *   dispatcher 는 미적재 판정을 따로 하지 않는다 — 게이트 · 복사 · 87 0 복구가 모두 BudgetSync 의 `modeOf` 를 본다.
 *
 * 하지 않는 것:
 *   - **87 에만 있는 계좌 · 유저를 지우는 op 를 만들지 않는다**(D-23 ⑤ · D-16) — op 는 전부 planner 가 의도 행에서만 만든다.
 *     DB 등록 서버가 아닌 서버에는 아무것도 보내지 않는다.
 *   - op 1(계좌) · op 3 을 캐시 87 만으로 보내지 않는다(Phase 30 R3-01 · D-15) — 직전 op 5 재조회가 실패하면 그 서버는 보내지
 *     않는다. 재조회는 op 1(계좌) · op 3 이 있을 때만(비밀번호 · 제거 · 유저 삭제 · 무변경은 0회).
 *   - 평문 비밀번호를 저장 · 로그 · 응답에 남기지 않는다. op 1 직전에만 인자 평문 또는 `dma_users` 암호문 복호(AAD = dmaUserId,
 *     D-19)로 꺼내 44 에 싣는다. dmaUserId · 계좌번호도 로그 인자에 없다(서버 키 · op · code 까지만).
 *   - 같은 DMA 유저의 반영은 relay 안에서 줄 세운다(`#serial`) — 두 Admin 요청의 op 가 한 서버에서 섞이지 않게.
 */
import {
  budgetSyncKey,
  interpretAdminResult,
  normalizeAccountNo,
  resolveEffectiveOrderServer,
  type AdminAccountBudgetByAccountBody,
  type AdminIntentRow,
  type AdminServerResult,
  type DmaBroker,
} from "@gh-radar/shared";

import { maskAccountNo } from "../dma/envelope.js";
import { logger } from "../logger.js";
import type { DmaServerRow } from "../registry/registry.js";
import { decryptDmaPassword, encryptDmaPassword } from "../store/credentials.js";
import type { AdminConn } from "./admin-conn.js";
import type { BudgetSync } from "./budget-sync.js";
import type { AdminIntentStore } from "./intent-store.js";
import { IntentError } from "./intent-store.js";
import { planPasswordOps, planServerOps, type AdminSnapshotView, type PlannedOp, type ServerPlan } from "./planner.js";
import { ADMIN_OP, freshLiveBudget, type LiveBudget } from "./types.js";

/**
 * Phase 30 (IPMAC-02 · D-07 · D-10) — 웹 계좌 편집이 보낸 주문자 IP/MAC 쌍. `reconcileUser` 가 그 계좌(증권사 · 정규화 번호 ·
 * active)의 의도 행에만 얹어 planner 에 넘긴다 — planner `withServerEndpoint` 가 「의도 쌍 우선」 이라 87 값보다 이긴다.
 *   - 이 요청 메모리에만 산다(DB 저장 없음 — 87 이 정본). 실패 뒤 「다시 반영」 은 IP/MAC 을 다시 보내지 않는다 — 웹이 편집
 *     모드 · 입력값을 유지하고 사용자가 다시 「저장」 한다(D-06).
 *   - 값은 정규화 · 검증하지 않는다 — 형식 판정의 정본은 gh-trade(86 code 13 BAD_ORDER_ENDPOINT · D-07 · IPMAC-03).
 *   - 그 계좌의 active 등록 서버 **전부**에 같은 쌍이 실린다(D-10). 빈 문자열 두 개 = 미설정으로 되돌리기.
 *   - 사용자 PC 식별 정보 — 로그 · 감사 · 오류 문구에 싣지 않는다.
 */
export type OrderEndpointOverride = { broker: DmaBroker; accountNo: string; orderIp: string; orderMac: string };

/**
 * Phase 36 (D-01 · D-02) — 계좌 예수금(op 6) · 비용률(op 7) 1건. 값은 서버 계좌 단위(같은 서버 그 계좌의 모든 유저 행)라 DB 의도에
 * 저장하지 않는다 — 87 이 정본(D-04).
 *   - op 6 `budgetKrw` — 원 · 0 = 해제 · 0..Number.MAX_SAFE_INTEGER 정수(라우트가 검사 · 와이어는 bigint).
 *   - op 7 `feePpm` · `sellTaxPpm` — uint32 ppm · 두 값을 한 번에(0,0 = 해제). 0~10000 범위 판정은 서버 code 1(D-02).
 */
export type AccountCostCommand = { op: 6; budgetKrw: number } | { op: 7; feePpm: number; sellTaxPpm: number };

/** dispatcher 가 쓰는 admin 연결 표면 — 테스트가 대역을 넣을 수 있게 좁힌다. */
export type AdminConnLike = Pick<AdminConn, "currentSnapshot" | "command"> &
  Partial<Pick<AdminConn, "snapshotReceivedAtMs">>;

/** 44 입력(요청 id 는 연결이 붙인다). */
type CommandInput = Parameters<AdminConn["command"]>[0];

export type AdminDispatcherDeps = {
  store: Pick<
    AdminIntentStore,
    | "intent"
    | "recordResults"
    | "settleServer"
    | "passwordEncOf"
    | "setPassword"
    | "deleteDmaUser"
    | "legacyCredentialUserIds"
    | "updateLegacyCredential"
  >;
  /** 서버 키 → 그 서버 파이프라인의 admin 연결(`ServerPipelines.get`). */
  pipelines: { get(key: string): { admin: AdminConnLike } | undefined };
  registry: { get(key: string): DmaServerRow | undefined; all(): DmaServerRow[] };
  /** `DMA_CRED_KEY` — relay 에만 있다(D-19). */
  credKey: string;
  /**
   * 접근 맵(`AppAccess.entryOf`) — 비밀번호 변경 dual-write 대상(그 DMA id 에 **지금** 연결된 웹 사용자)을 가른다. 주지 않으면
   * dual-write 를 하지 않는다.
   */
  access?: { entryOf(userId: string): { dmaUserId: string | null } | undefined };
  /**
   * 열린 사용자 세션 훅(Phase 29-21 · `SessionManager`). 주지 않으면 세션을 건드리지 않는다(단위 테스트 · 종전).
   *   - op 2 가 ok(0 · 4)인 서버 → `closeForDmaUser(dmaUserId, "deleted", { serverKey })` — 그 서버의 그 DMA 유저 세션만
   *     `unauthorized` 로 끝낸다(재접속 루프 없음 · gh-trade-0d 통보 · CONTEXT 확정).
   *   - 비밀번호 변경 → `updatePassword(dmaUserId, 새 값)` — 열린 세션 유지 · 회선 재접속 로그인부터 새 비밀(D-08 · Pitfall 8).
   */
  sessions?: {
    closeForDmaUser(dmaUserId: string, reason: string, opts?: { serverKey?: string }): number;
    updatePassword(dmaUserId: string, password: string): number;
  };
  /**
   * 서버 · 계좌의 67 live 예수금 + 수신 시각(Phase 36 D-05 · D-07 · `SubscriptionHub.liveBudgetOf`) — op 3 뒤 되싣기의 출처 예수금은
   * 출처 87 보다 늦게 받은 live 면 그 값, 아니면 출처 87 값(36 WR-02 · `freshLiveBudget`). 주지 않으면 늘 87.
   */
  liveBudget?: (serverKey: string, accountNo: string) => LiveBudget | null;
  /**
   * 서버 간 예수금 동기화(Phase 45 · 45-07 결선) — op 6 길의 게이트 · 쓰기 직전 밀기 · op 3 뒤 복사 · 계좌 모드. 주지 않으면 게이트가
   * 없다(종전 동작 · 단위 시험 대역).
   */
  budgetSync?: Pick<BudgetSync, "gate" | "prepareWrite" | "copyOnAdd" | "modeOf">;
};

/** op 1 비밀번호 공급자 — 필요할 때 한 번만 꺼낸다(인자 평문 또는 `dma_users` 복호). */
type PasswordSource = () => Promise<string>;

/** 비밀번호를 꺼내지 못했다 — 그 서버 op 1 은 보내지 않고 실패 칩으로 남긴다. */
const PASSWORD_UNAVAILABLE = "저장된 비밀번호를 읽지 못했습니다 — 비밀번호를 다시 설정하세요";

/**
 * Admin 변경 요청 1건의 응답 마감(ms · 29-32 WR-07) — 라우트 도착부터. Express `RELAY_ADMIN_TIMEOUT_MS`(15초)보다 짧아야
 * 「relay 는 반영했는데 Express 는 502」 가 생기지 않는다.
 */
export const ADMIN_REQUEST_DEADLINE_MS = 10_000;

/** 마감까지 끝나지 않은 서버의 결과 칩 문구 — 반영은 뒤에서 계속되고 실제 결과가 다시 기록된다. */
export const ADMIN_DEADLINE_MESSAGE = "10초 안에 끝나지 않아 먼저 응답했어요 — 서버 반영은 계속돼요";

/**
 * 레지스트리에서 꺼진 · 없는 등록 서버의 `skipped` 사유(29-34 WR-04) — 화면 칩 `title` · 「<서버> 미반영: <사유>」 줄이 그대로
 * 보인다. 유저 삭제는 「켜고 다시 삭제」 또는 Admin 확인 뒤 「DB 등록만 지우고 삭제」(`skipDisabled`)로 끝낼 수 있다.
 */
export const SKIPPED_DISABLED_DELETE_MESSAGE = "사용이 꺼진 서버 — 켜고 다시 삭제하거나, DB 등록만 지우고 삭제";

/** 유저 삭제 밖의 반영(생성 · 계좌 · 비밀번호 · 다시 반영)에서 꺼진 서버의 `skipped` 사유. */
export const SKIPPED_DISABLED_RECONCILE_MESSAGE = "사용이 꺼진 서버 — 켜면 「다시 반영」 으로 맞춰요";

/**
 * 「DB 등록만 지우고 삭제」(`deleteUser({ skipDisabled })` · 29-34 WR-04) — 꺼진 서버에는 op 를 보내지 않고 그 서버 의도 행만
 * 지웠다. 서버의 실제 users.toml 은 그대로라 켜지면 87 대조가 「서버에만 있음」 으로 보인다(표시만 — D-23 ⑤).
 */
export const SKIPPED_SETTLED_MESSAGE = "사용이 꺼진 서버 — DB 등록만 지웠어요(켜면 「서버에만 있음」)";

/** 요청 1건의 진행 — 마감 시각에 응답 배열을 접는 데 쓴다. */
type Progress = {
  /** 의도에서 읽은 등록 서버 키 — 줄에서 아직 시작하지 못했으면 null. */
  keys: string[] | null;
  /** 끝난 서버의 실제 결과. */
  done: Map<string, AdminServerResult>;
  /** 전 서버 반영이 끝났다(이후로는 접지 않는다). */
  finished: boolean;
  /** 마감에 접어 먼저 응답했다면 그 기록 Promise — 뒤의 실제 기록이 그 뒤에 쓰도록 기다린다. */
  folded: Promise<void> | null;
};

export class AdminDispatcher {
  readonly #deps: AdminDispatcherDeps;
  /** DMA 유저별 진행 꼬리 — 같은 유저의 반영을 줄 세운다. */
  readonly #chains = new Map<string, Promise<unknown>>();

  constructor(deps: AdminDispatcherDeps) {
    this.#deps = deps;
  }

  /**
   * 의도 전체를 서버에 맞춘다 — 생성 · 계좌 put/remove · 「다시 반영」 공통. 의도와 87 이 같으면 44 0건 · 전 서버 ok.
   * `password` 를 주면(생성 직후) op 1 에 그 평문을 쓰고, 없으면 `dma_users` 암호문을 복호한다.
   * `adminEmail` 은 감사 문맥 — 감사 로그 1줄은 라우터가 남긴다.
   * `orderEndpoint`(Phase 30 · `OrderEndpointOverride`) — 그 계좌의 의도 행에만 주문자 IP/MAC 을 얹어 계획한다(DB 저장 없음 ·
   * 등록 서버 키 집합은 원래 의도 그대로).
   */
  reconcileUser(
    dmaUserId: string,
    opts: { password?: string; adminEmail: string; deadlineAt?: number; orderEndpoint?: OrderEndpointOverride },
  ): Promise<AdminServerResult[]> {
    const progress = newProgress();
    const full = this.#serial(dmaUserId, async () => {
      const stored = await this.#deps.store.intent(dmaUserId);
      const intent = withOrderEndpoint(stored, opts.orderEndpoint);
      const password = this.#passwordSource(dmaUserId, opts.password);
      const results = await this.#fanOut(progress, this.#serverKeysOf(stored), (serverKey) =>
        this.#applyServer(dmaUserId, serverKey, (snapshot) => planServerOps({ dmaUserId, serverKey, intent, snapshot }), password, {
          reloadCostsFrom: stored,
        }),
      );
      await this.#recordFinal(dmaUserId, progress, results);
      return results;
    });
    return this.#answerBy(dmaUserId, opts.deadlineAt, progress, full, (results) => results);
  }

  /**
   * 비밀번호 변경(D-08 · D-19) — 암호문 교체(AAD = dmaUserId) → 옛 표 dual-write → 87 에 그 유저가 있는 **DB 등록 서버**마다
   * op 1(비밀번호만 · account 없음). 87 에 유저가 없는 서버는 보낼 것이 없다(계좌 경로의 op 1 신규가 새 비밀번호를 쓴다).
   * 열린 사용자 세션은 끊지 않는다 — 서버 반영 뒤 `sessions.updatePassword` 로 그 세션들의 비밀만 갈아 끼운다(29-21 · D-08 ·
   * Pitfall 8). 서버 반영이 전부 실패해도 부른다 — DB 암호문은 이미 새 값이고 다음 로그인(새 탭 · 재로그인)도 DB 값을 쓰므로
   * 회선 재접속 로그인도 같은 값이어야 한다. 서버에 아직 옛 비밀이 남은 동안의 재접속 거부는 「다시 반영」 이 op 1 로 맞춘다.
   */
  changePassword(
    dmaUserId: string,
    plain: string,
    adminEmail: string,
    opts: { deadlineAt?: number } = {},
  ): Promise<AdminServerResult[]> {
    void adminEmail;
    const progress = newProgress();
    const full = this.#serial(dmaUserId, async () => {
      await this.#deps.store.setPassword(dmaUserId, encryptDmaPassword(plain, dmaUserId, this.#deps.credKey));
      try {
        await this.#dualWrite(dmaUserId, plain);
        const intent = await this.#deps.store.intent(dmaUserId);
        const password = this.#passwordSource(dmaUserId, plain);
        const results = await this.#fanOut(progress, this.#serverKeysOf(intent), (serverKey) =>
          this.#applyServer(dmaUserId, serverKey, (snapshot) => planPasswordOps({ dmaUserId, snapshot }), password),
        );
        await this.#recordFinal(dmaUserId, progress, results);
        return results;
      } finally {
        // 서버 op 1 이 끝난 뒤(성공 · 실패 무관 · 마감 뒤 늦은 완료여도) — 그동안 열린 세션은 서버와 같은 옛 비밀을 쥔다
        // (재접속 거부 창을 줄인다).
        this.#deps.sessions?.updatePassword(dmaUserId, plain);
      }
    });
    return this.#answerBy(dmaUserId, opts.deadlineAt, progress, full, (results) => results);
  }

  /**
   * 유저 삭제(D-15) — DB 등록 서버마다 그 유저의 의도 계좌를 **전부 제거 중으로 보고** 계획한다: 그 서버에 87 전용 계좌가 없으면
   * op 2(0 · 4 = 반영됨 → 그 서버 행 settle), 있으면 의도 계좌만 op 4(87 전용 계좌 · 유저는 남긴다 — D-23 ⑤). 전 서버 ok 일 때만
   * `dma_admin_delete_dma_user` — 일부 실패(BUSY · 12 마지막 사용자 · 무응답)면 남은 서버 의도는 그대로 두고 결과 칩이 보여 준다.
   * 마감(29-32)에 걸리면 `deleted: false` 로 먼저 응답하고, 늦게 전 서버 ok 로 끝나도 DB 삭제는 부르지 않는다(화면 · DB 일치).
   *
   * `skipDisabled`(29-34 WR-04 — Admin 이 확인 다이얼로그의 「꺼진 서버의 등록은 DB 에서만 지워요」 를 보고 확인했다): 레지스트리에서
   * 꺼진 · 없는 등록 서버에는 **op 를 보내지 않고**(꺼진 서버 = 관찰자 · admin 연결 없음) 그 서버 의도 행만 전부 settle 한다 —
   * 결과 `skipped` + `SKIPPED_SETTLED_MESSAGE`. deleted 판정 = 켜진 서버 전부 ok + 꺼진 서버 전부 settle 성공(settle 이 실패한
   * 꺼진 서버는 종전 사유 그대로). 켜진 서버가 실패하면 꺼진 서버 settle 은 했어도 DMA 유저 행은 남는다(다음 삭제가 켜진 서버만).
   * 옵션이 없으면 꺼진 서버는 종전처럼 `skipped` 사유로 남고 deleted false.
   */
  deleteUser(
    dmaUserId: string,
    adminEmail: string,
    opts: { deadlineAt?: number; skipDisabled?: boolean } = {},
  ): Promise<{ results: AdminServerResult[]; deleted: boolean }> {
    void adminEmail;
    const progress = newProgress();
    const full = this.#serial(dmaUserId, async () => {
      const intent = (await this.#deps.store.intent(dmaUserId)).map((r) => ({ ...r, state: "removing" as const }));
      const password = this.#passwordSource(dmaUserId, undefined);
      // DB 등록만 지운 꺼진 서버 — deleted 판정에서 ok 와 같게 센다.
      const settledDisabled = new Set<string>();
      const results = await this.#fanOut(progress, this.#serverKeysOf(intent), async (serverKey) => {
        if (opts.skipDisabled === true && !this.#isEnabled(serverKey)) {
          if (!(await this.#settle(dmaUserId, serverKey, [], true))) {
            return { server: serverKey, outcome: "skipped", message: SKIPPED_DISABLED_DELETE_MESSAGE };
          }
          settledDisabled.add(serverKey);
          return { server: serverKey, outcome: "skipped", message: SKIPPED_SETTLED_MESSAGE };
        }
        return this.#applyServer(
          dmaUserId,
          serverKey,
          (snapshot) => planServerOps({ dmaUserId, serverKey, intent, snapshot }),
          password,
          { settleUserOnOk: true },
        );
      });
      await this.#recordFinal(dmaUserId, progress, results);
      if (progress.folded !== null) {
        // 응답은 이미 deleted false 로 나갔다 — 여기서 지우면 화면과 DB 가 갈라진다. 다음 삭제 요청이 87 대조로 마저 처리한다.
        logger.info({ servers: results.length }, "[admin] 유저 삭제 — 마감 뒤 완료 · DB 삭제는 다음 요청");
        return { results, deleted: false };
      }
      if (!results.every((r) => r.outcome === "ok" || settledDisabled.has(r.server))) return { results, deleted: false };
      try {
        await this.#deps.store.deleteDmaUser(dmaUserId);
        return { results, deleted: true };
      } catch (err) {
        // settle 실패로 등록 행이 남았다 — 다음 삭제 요청이 87 대조로 다시 settle 한다. 그 밖 오류는 위로.
        if (err instanceof IntentError && err.code === "SERVERS_REMAIN") {
          logger.warn({ servers: results.length }, "[admin] 유저 삭제 보류 — settle 되지 않은 등록 행이 남았다");
          return { results, deleted: false };
        }
        throw err;
      }
    });
    return this.#answerBy(dmaUserId, opts.deadlineAt, progress, full, (results) => ({ results, deleted: false }));
  }

  /**
   * 계좌 예수금 · 비용률(Phase 36 · D-01 · D-02 · D-07) — 그 DMA 유저 의도의 그 계좌(증권사 · 정규화 번호 · **active**) 행 등록 서버
   * 전부에 op 6/op 7 을 서버마다 1건 병렬로. 의도에 그 계좌가 없으면 `IntentError("NO_SUCH_ACCOUNT")`(라우트의 기존 매핑).
   * removing 행 서버는 대상이 아니다(곧 빠질 서버). 결과는 **기록하지 않는다**(D-04 · Pitfall 5) — 마감 접기도 `record: false`.
   *
   * Phase 45(옛 사용자 단위 경로 · 사실 6 ②) — op 6 이고 `budgetSync` 가 있으면 보내기 전에 게이트를 한 번 부른다(registered = 이
   * 사용자 그 계좌의 active 등록 서버). 거절이면 `BudgetSyncBusyError` 를 그대로 던진다(op 6 0건 · 409 는 경로 몫 · 45-17). 허락이면
   * (켜진 계좌) `prepareWrite` 뒤 계좌 단위 경로와 같은 대상 — 게이트 집합(붙은 참여 · 끊긴 서버 = `offline`) ∪ 이 사용자 등록 서버
   * (리뷰 WR-05 — 다른 사용자 등록으로 같은 계좌를 가진 참여 서버를 빼고 보내면 값이 갈린 채 동기화가 이어진다). 다른 사용자 서버의
   * op 6 계좌번호는 그 서버 87 원문. op 6 은 계좌 단위 줄(`account:` — 계좌 단위 쓰기 · 기준점 맞추기와 같은 줄)에도 선다(리뷰 WR-03).
   * 게이트 없음(`gated: false`)은 종전 대상 그대로. op 7 은 게이트가 없다.
   */
  setAccountCost(
    dmaUserId: string,
    target: { broker: DmaBroker; accountNo: string },
    cost: AccountCostCommand,
    opts: { adminEmail: string; deadlineAt?: number },
  ): Promise<AdminServerResult[]> {
    void opts.adminEmail;
    const progress = newProgress();
    const fallbackKeys = async (): Promise<string[]> =>
      this.#serverKeysOf(costTargetRows(await this.#deps.store.intent(dmaUserId), target));
    const full = this.#serial(dmaUserId, async () => {
      const rows = costTargetRows(await this.#deps.store.intent(dmaUserId), target);
      if (rows.length === 0) throw new IntentError("NO_SUCH_ACCOUNT");
      const accountNo = rows[0]!.accountNo;
      const own = this.#serverKeysOf(rows);
      const sync = this.#deps.budgetSync;
      // 기록 없음(D-04) — #recordFinal · #record 를 부르지 않는다.
      if (cost.op !== 6 || sync === undefined) return this.#fanOut(progress, own, (serverKey) => this.#applyCost(serverKey, accountNo, cost));
      return this.#serial(accountLaneKey(target.broker, accountNo), async () => {
        const gate = await sync.gate(target.broker, accountNo, { registered: own });
        if (!gate.gated) return this.#fanOut(progress, own, (serverKey) => this.#applyCost(serverKey, accountNo, cost));
        await sync.prepareWrite(target.broker, accountNo);
        const offline = new Set(gate.offline);
        const no = normalizeAccountNo(accountNo);
        return this.#fanOut(progress, this.#inRegistryOrder([...gate.targets, ...gate.offline, ...own]), (serverKey) =>
          offline.has(serverKey)
            ? Promise.resolve<AdminServerResult>({ server: serverKey, outcome: "offline" })
            : this.#applyCost(serverKey, own.includes(serverKey) ? accountNo : (this.#rawAccountOf(serverKey, no) ?? accountNo), cost),
        );
      });
    });
    return this.#answerBy(dmaUserId, opts.deadlineAt, progress, full, (results) => results, { record: false, fallbackKeys });
  }

  /**
   * 계좌 단위 예수금 쓰기(Phase 45 · D-04 · WR-04 · 사실 6 ① ③ ④ ⑥) — DMA 유저 없이 (증권사, 계좌)에 op 6 을 서버마다 1건.
   *
   * 대상 = `body.registered`(Express 가 준 active 등록 서버 — 여러 사용자가 같은 서버면 중복이 올 수 있다) ∪ 그 계좌가 지금 87 에
   * 있는 켜진 같은 증권사 서버(87 에만 있는 계좌도 — WR-04) · 레지스트리 순 · 중복 없음. `body.only` 가 있으면 그 서버들만(부분 반영
   * 다시 반영 · 45-09). 게이트(`budgetSync.gate` · `basis` 그대로)는 **한 번** — 거절이면 아무 서버에도 보내기 전에 그 에러를 그대로
   * 던진다. 허락이면 `prepareWrite` 뒤 게이트 집합이 정본이다(붙은 대상 = op 6 · 끊긴 서버 = `offline`) — 게이트 집합 밖의 등록 서버
   * (꺼짐 · 레지스트리에 없음)는 `#applyCost` 가 `skipped` 로 둔다. 게이트 없음(`gated: false` · `budgetSync` 없음)이면 위 대상에
   * 그대로 보낸다. op 6 계좌번호는 그 서버 87 원문(없으면 경로 값). 결과는 기록하지 않는다(D-04) — 마감 접기도 기록 없이.
   */
  setAccountBudgetByAccount(
    target: { broker: DmaBroker; accountNo: string },
    body: AdminAccountBudgetByAccountBody,
    opts: { adminEmail: string; deadlineAt?: number },
  ): Promise<AdminServerResult[]> {
    void opts.adminEmail;
    const progress = newProgress();
    const no = normalizeAccountNo(target.accountNo);
    const only = body.only === undefined ? null : new Set(body.only);
    const pick = (keys: readonly string[]): string[] => (only === null ? [...keys] : keys.filter((k) => only.has(k)));
    const cost: AccountCostCommand = { op: 6, budgetKrw: body.budgetKrw };
    const serialKey = accountLaneKey(target.broker, target.accountNo);
    const full = this.#serial(serialKey, async () => {
      let keys = this.#accountServers(target.broker, no, body.registered);
      let offline = new Set<string>();
      const sync = this.#deps.budgetSync;
      if (sync !== undefined) {
        const gate = await sync.gate(target.broker, target.accountNo, {
          registered: body.registered,
          ...(body.basis !== undefined ? { basis: body.basis } : {}),
        });
        if (gate.gated) {
          await sync.prepareWrite(target.broker, target.accountNo);
          offline = new Set(gate.offline);
          keys = this.#inRegistryOrder([...gate.targets, ...gate.offline, ...body.registered]);
        }
      }
      return this.#fanOut(progress, pick(keys), (serverKey) =>
        offline.has(serverKey)
          ? Promise.resolve<AdminServerResult>({ server: serverKey, outcome: "offline" })
          : this.#applyCost(serverKey, this.#rawAccountOf(serverKey, no) ?? target.accountNo, cost),
      );
    });
    return this.#answerBy(serialKey, opts.deadlineAt, progress, full, (results) => results, {
      record: false,
      fallbackKeys: async () => pick(this.#accountServers(target.broker, no, body.registered)),
    });
  }

  /**
   * 계좌 단위 줄(`account:<증권사>:<정규화 계좌>` — `setAccountBudgetByAccount` 와 같은 줄)에서 `fn` 을 돈다(리뷰 WR-03 (나)). 기준점
   * 맞추기(admin-api 가 `budgetSync.baseline` 을 이 안에서 부른다)가 같은 계좌의 예수금 쓰기 · 다른 기준점 맞추기와 서버마다 op 6 순서가
   * 엇갈리지 않게 한다. 마감 접기 · 기록은 없다(호출자 몫).
   */
  withAccountLane<T>(target: { broker: DmaBroker; accountNo: string }, fn: () => Promise<T>): Promise<T> {
    return this.#serial(accountLaneKey(target.broker, target.accountNo), fn);
  }

  /**
   * 쓰기 없는 사전 확인(Phase 45 · 사실 6 ⑤ ⑦ — 거래 지우기 · 정산 취소 전) — 계좌 단위 쓰기와 같은 게이트. 거절이면 그 에러를 그대로
   * 던지고, 허락 · 게이트 없음 · `budgetSync` 없음이면 resolve(아무것도 보내지 않는다 · `prepareWrite` 도 없음).
   */
  async checkBudgetGate(target: { broker: DmaBroker; accountNo: string }, registered: readonly string[]): Promise<void> {
    const sync = this.#deps.budgetSync;
    if (sync === undefined) return;
    await sync.gate(target.broker, target.accountNo, { registered });
  }

  // ----------------------------------------------------------
  // 서버 1대
  // ----------------------------------------------------------

  /**
   * 서버 1대에 op 6/op 7 1건 — 꺼진 서버 skipped(44 없음) · admin 연결 없음 · 87 미수신 offline · 86 이 오면
   * `interpretAdminResult`(op 6/7 은 code 0 만 ok — 「변경 없음」 포함 · D-06). 실패 · 비결과는 warn 1줄(계좌는 마스킹).
   */
  async #applyCost(serverKey: string, accountNo: string, cost: AccountCostCommand): Promise<AdminServerResult> {
    if (!this.#isEnabled(serverKey)) return { server: serverKey, outcome: "skipped", message: SKIPPED_DISABLED_RECONCILE_MESSAGE };
    const op = cost.op === 6 ? ADMIN_OP.SetAccountBudget : ADMIN_OP.SetAccountFee;
    const account = maskAccountNo(accountNo);
    const admin = this.#deps.pipelines.get(serverKey)?.admin;
    if (admin === undefined || admin.currentSnapshot() === null) {
      logger.warn({ server: serverKey, op, kind: "offline", account }, "[admin] 계좌 예수금 · 비용률 미송신 — admin 연결 없음 · 87 미수신");
      return { server: serverKey, outcome: "offline" };
    }
    const outcome = await admin.command(costCommand(accountNo, cost));
    if (outcome.kind !== "result") {
      logger.warn({ server: serverKey, op, kind: outcome.kind, account }, "[admin] 계좌 예수금 · 비용률 결과 없음");
      return { server: serverKey, outcome: outcome.kind };
    }
    const r = outcome.result;
    const usersRev = r.usersRev.toString();
    if (interpretAdminResult(cost.op, r.code) === "failed") {
      logger.warn(
        { server: serverKey, op, code: r.code, message: r.message, account },
        "[admin] 계좌 예수금 · 비용률 반영 실패",
      );
      return { server: serverKey, outcome: "failed", code: r.code, message: r.message, usersRev };
    }
    return { server: serverKey, outcome: "ok", usersRev };
  }

  /**
   * 서버 1대에 계획을 보내고 결과 1개를 만든다. op 는 순서대로 · 첫 실패에서 멈춘다. 이미 반영된 제거는 실패가 나도 settle 한다.
   *
   * `settleUserOnOk`(유저 삭제) — DB 의 등록 행은 active 그대로라 「removing 행만 지우는」 settle 이 닿지 않는다. 그래서 그 서버가
   * **끝까지 ok** 일 때만 그 서버 행 전부를 settle 한다(op 2 든 의도 계좌 op 4 든 서버에서 그 유저의 의도 계좌가 다 빠졌다).
   * 중간 실패면 아무것도 지우지 않는다 — 다음 삭제 요청이 87 대조로 남은 것만 다시 보낸다.
   *
   * `reloadCostsFrom`(Phase 36 D-07 · reconcile 만) — 의도 원본. op 3 · op 1(계좌)이 ok 이고 그 계좌가 이 서버 87(전 유저 · 보내기
   * 직전 87)에 없던 계좌면, 또는 이 유저의 active 계좌가 이 서버 87 에서 예수금 · 비용률이 전부 0 이면(36 WR-03 R2 멱등 복구)
   * `#reloadCosts` 로 다른 서버 값의 op 6 · op 7 을 이어 보낸다(비치명 · 결과 불변). 뒤 op 가 code 로 실패해도 보낸다 — 이번
   * 호출이 연결 실패(timeout · offline)로 끝났을 때만 건너뛰고, 다음 reconcile 이 87 상태로 거둔다.
   */
  async #applyServer(
    dmaUserId: string,
    serverKey: string,
    plan: (snapshot: AdminSnapshotView) => ServerPlan,
    password: PasswordSource,
    opts: { settleUserOnOk?: boolean; reloadCostsFrom?: readonly AdminIntentRow[] } = {},
  ): Promise<AdminServerResult> {
    if (!this.#isEnabled(serverKey)) {
      // 꺼진 서버 = 관찰자 · admin 연결 없음 — 44 를 보내지 않는다. 사유는 맥락별(29-34 WR-04).
      const message = opts.settleUserOnOk === true ? SKIPPED_DISABLED_DELETE_MESSAGE : SKIPPED_DISABLED_RECONCILE_MESSAGE;
      return { server: serverKey, outcome: "skipped", message };
    }
    const admin = this.#deps.pipelines.get(serverKey)?.admin;
    let snapshot = admin?.currentSnapshot() ?? null;
    if (admin === undefined || snapshot === null) return { server: serverKey, outcome: "offline" };
    let p = plan(snapshot);
    if (p.status === "no-snapshot") return { server: serverKey, outcome: "offline" };

    // IPMAC-01(R3-01 · D-15) — op 1(계좌) · op 3 은 87 의 주문자 IP/MAC 을 되싣는다(GC-02). relay 밖(gh-trade 도구)에서 바꾼 값은
    // 캐시에 없으므로 보내기 직전 그 서버 87 을 op 5 로 새로 받아 계획을 **처음부터 다시** 만든다(재계획이 op 를 없애도 따른다).
    // 비밀번호(op 1 passwordOnly) · 제거(op 4) · 유저 삭제(op 2) · 무변경은 IP/MAC 을 싣지 않으니 재조회하지 않는다.
    // 이 왕복도 요청 마감 안이다 — 느린 87 이면 「응답 없음」 뒤 실제 반영이 잦아진다(모듈 머리 「마감 예산」 · 30 IN-05).
    let refreshed = false;
    if (p.ops.some((op) => op.op === 3 || (op.op === 1 && !("passwordOnly" in op)))) {
      const fresh = await admin.command({ op: ADMIN_OP.ListUsers, userId: "" });
      if (fresh.kind !== "result" || fresh.snapshot === undefined) {
        // 새 87 없이 캐시로 보내면 relay 밖 값을 지울 수 있다 — 이 서버에는 44 를 하나도 보내지 않는다(fail closed).
        const reason = fresh.kind === "result" ? "no-snapshot" : fresh.kind;
        logger.warn({ server: serverKey, reason }, "[admin] op 1/3 직전 87 재조회 실패 — 44 미송신(relay 밖 IP/MAC 보존)");
        return { server: serverKey, outcome: fresh.kind === "timeout" ? "timeout" : "offline" };
      }
      snapshot = fresh.snapshot;
      refreshed = true;
      p = plan(snapshot);
      if (p.status === "no-snapshot") return { server: serverKey, outcome: "offline" };
    }

    let usersRev = snapshot.usersRev.toString();
    const removed = [...p.settleRemoved];
    let failure: AdminServerResult | null = null;
    // D-07 — 이 서버 87(전 유저)에 이미 있는 계좌. 같은 서버 다른 유저가 가진 계좌를 추가하면 서버가 값을 복사하므로 되싣지 않는다.
    const known = new Set(snapshot.users.flatMap((u) => u.accounts.map((a) => normalizeAccountNo(a.accountNo))));
    const firstSeen: string[] = [];

    for (const op of p.ops) {
      let input: CommandInput;
      try {
        input = await this.#toCommand(dmaUserId, op, password);
      } catch (err) {
        logger.error(
          { server: serverKey, op: op.op, reason: err instanceof Error ? err.name : "unknown" },
          "[admin] op 1 비밀번호를 꺼내지 못했다 — 그 서버는 실패로 남긴다",
        );
        failure = { server: serverKey, outcome: "failed", message: PASSWORD_UNAVAILABLE };
        break;
      }
      const outcome = await admin.command(input);
      if (outcome.kind !== "result") {
        failure = { server: serverKey, outcome: outcome.kind };
        break;
      }
      const r = outcome.result;
      usersRev = r.usersRev.toString();
      if (interpretAdminResult(op.op, r.code) === "failed") {
        failure = { server: serverKey, outcome: "failed", code: r.code, message: r.message, usersRev };
        break;
      }
      if ((op.op === 3 || (op.op === 1 && !("passwordOnly" in op))) && !known.has(normalizeAccountNo(op.account.accountNo))) {
        firstSeen.push(op.account.accountNo);
      }
      if (op.op === 4) removed.push(op.accountNo);
      if (op.op === 2) {
        // 그 서버에서 유저가 빠졌어도 settle 은 계획 때 removing 이던 행만(29-32 WR-01) — 그 사이 커밋된 active 행은 남긴다.
        removed.push(...op.accountNos);
        // 29-21 — 그 서버에서 그 유저가 사라졌다(0 · 4). 그 서버의 그 DMA 유저 세션만 재접속 루프 없이 끝낸다 — 서버는 54 뒤
        // 연결을 끊고 재로그인을 거부하므로 두면 거부 루프 · 「회선 끊김」 오표시가 된다. 다른 서버 세션은 그대로다.
        this.#deps.sessions?.closeForDmaUser(dmaUserId, "deleted", { serverKey });
      }
    }

    // D-07 되싣기 — 대상은 ① 이번 호출에서 처음 생긴 계좌(`firstSeen`)와 ② 이 서버 87 에서 예수금 · 비용률이 전부 0 인 이 유저의
    // active 계좌(36 WR-03 R2 — 87 상태 기준 멱등 조건). ② 덕분에 앞 호출이 op 3 뒤 되싣기 전에 멈췄어도(뒤 op 의 timeout ·
    // offline · relay 재기동 · admin 재접속) 다음 reconcile 이 스스로 거둔다 — 실리면 87 이 0 이 아니게 되어 다시 보내지 않는다.
    // 이번 호출이 연결 실패(timeout · offline)로 끝났으면 여기서는 보내지 않는다(응답 없는 서버에 op 를 더 쌓지 않는다 · ② 가 다음에
    // 거둔다). 뒤 op 의 code 실패(BUSY · 비밀번호)는 연결이 살아 있으니 보낸다(WR-03). 되싣기는 비치명이라 결과 · 기록은 그대로다.
    if (opts.reloadCostsFrom !== undefined && (failure === null || failure.outcome === "failed")) {
      await this.#reloadCosts(serverKey, admin, { snapshot, refreshed, firstSeen, intent: opts.reloadCostsFrom });
    }

    if (opts.settleUserOnOk === true) {
      if (failure === null) await this.#settle(dmaUserId, serverKey, [], true);
    } else if (removed.length > 0) {
      await this.#settle(dmaUserId, serverKey, removed, false);
    }
    return failure ?? { server: serverKey, outcome: "ok", usersRev };
  }

  /**
   * D-07 · 36 WR-03 R2 — 이 서버에서 예수금 · 비용률이 비어 있는 이 유저의 계좌에 다른 서버 값을 되싣는다.
   *
   * 대상 = ① `firstSeen`(이번 호출의 op 3 · op 1 로 이 서버에 처음 생긴 계좌 — 87 값 0) ② 보내기 전 87(`snapshot`)에서 그 계좌의
   * 예수금 · 매도세 · 수수료가 **전부 0** 인 이 유저의 active 의도 계좌(`costsUnsetIn` · 칸이 없는 행은 값을 모르니 대상 아님).
   * 출처 값(`#costSourceOf`)이 전부 0 이면 둘 다 보내지 않는다 — 그래서 미설정 계좌는 reconcile 마다 두드리지 않는다.
   * ② 는 캐시 87 로 고르므로, 이번 호출에서 87 을 새로 받지 않았으면(`refreshed` false) 보내기 전에 op 5 로 한 번 다시 받아 아직 0 인
   * 것만 남긴다(relay 밖에서 넣은 값을 덮지 않는다 — R3-01 재조회와 같은 결). 재조회 실패면 ② 는 이번엔 보내지 않는다(fail closed).
   * 실리면 87 이 0 이 아니게 되므로 다음 reconcile 은 아무것도 보내지 않는다(멱등).
   *
   * **비치명(A5)** — 실패(code · timeout · offline)는 warn 1줄(server · op · code | kind · 마스킹 계좌)뿐, 서버 결과 · 기록은 op 3
   * 결과 그대로다(계좌 추가는 이미 반영됐다 · 값은 어드민이 카드에서 다시 맞출 수 있다). reconcile 은 이 밖에서 예수금 · 비용률을
   * 계획하지 않는다(D-04 — planner 무관).
   */
  async #reloadCosts(
    serverKey: string,
    admin: AdminConnLike,
    ctx: {
      snapshot: CostSnapshot;
      refreshed: boolean;
      firstSeen: readonly string[];
      intent: readonly AdminIntentRow[];
    },
  ): Promise<void> {
    try {
      const broker = this.#deps.registry.get(serverKey)?.broker;
      const first = new Set(ctx.firstSeen.map(normalizeAccountNo));
      const here = new Set<string>();
      for (const r of ctx.intent) {
        if (r.state === "active" && r.serverKey === serverKey && r.broker === broker && !first.has(normalizeAccountNo(r.accountNo))) {
          here.add(r.accountNo);
        }
      }
      const targets: Array<[string, AccountCostCommand[]]> = [];
      for (const accountNo of ctx.firstSeen) {
        const costs = this.#costSourceOf(serverKey, accountNo, ctx.intent, true);
        if (costs !== null) targets.push([accountNo, costs]);
      }
      let unset: Array<[string, AccountCostCommand[]]> = [];
      for (const accountNo of here) {
        if (!costsUnsetIn(ctx.snapshot, accountNo)) continue;
        const costs = this.#costSourceOf(serverKey, accountNo, ctx.intent, false);
        // Phase 45 — 동기화 계좌(또는 켜졌는지 모름)의 예수금은 재조회 전에 뺀다(보낼 것이 없으면 재조회도 없다)
        const kept = costs === null ? [] : this.#withoutSyncedBudget(serverKey, broker, accountNo, costs);
        if (kept.length > 0) unset.push([accountNo, kept]);
      }
      if (unset.length > 0 && !ctx.refreshed) {
        const fresh = await admin.command({ op: ADMIN_OP.ListUsers, userId: "" });
        if (fresh.kind !== "result" || fresh.snapshot === undefined) {
          const reason = fresh.kind === "result" ? "no-snapshot" : fresh.kind;
          logger.warn({ server: serverKey, reason }, "[admin] 예수금·비용률 되싣기 직전 87 재조회 실패 — 이번엔 생략(다음 「다시 반영」 이 거둔다)");
          unset = [];
        } else {
          const snap = fresh.snapshot;
          unset = unset.filter(([accountNo]) => costsUnsetIn(snap, accountNo));
        }
      }
      for (const [accountNo] of unset) {
        logger.info({ server: serverKey, account: maskAccountNo(accountNo) }, "[admin] 87 예수금·비용률 0 — 다른 서버 값 되싣기(WR-03 복구)");
      }
      for (const [accountNo, costs] of targets) {
        await this.#sendCosts(serverKey, admin, accountNo, await this.#copyBudgetFirst(serverKey, accountNo, costs));
      }
      for (const [accountNo, costs] of unset) await this.#sendCosts(serverKey, admin, accountNo, costs);
    } catch (err) {
      logger.warn(
        { server: serverKey, reason: err instanceof Error ? err.name : "unknown" },
        "[admin] op 3 뒤 예수금·비용률 되싣기 실패 — 계좌 추가는 반영됨(비치명)",
      );
    }
  }

  /**
   * 되싣기 출처 값 → 보낼 op 6 · op 7(없으면 null).
   *
   * 출처 = 같은 (증권사, 정규화 계좌)의 다른 **active** 의도 행 서버 중 켜진 것(레지스트리 순) → `resolveEffectiveOrderServer`
   * (지정 주문 서버 → 증권사 기본 주문 서버 → 등록 1대)로 고르고, 못 고르면 첫 후보 — 어드민 카드 출처(36-10
   * `summarizeAccountCosts`)와 같은 규칙. 예수금 = 출처 67 live(`deps.liveBudget` · 출처 87 보다 늦게 받은 것만 · WR-02) · 아니면
   * 출처 87, 비용률 = 출처 87.
   * 예수금 > 0 이면 op 6, (수수료, 매도세) ≠ (0, 0) 이면 op 7. 출처가 없거나(다른 서버 미등록) 출처 87 을 모르면 null —
   * `warnMissing` 이면 출처 87 에 계좌가 없을 때 warn 1줄(처음 생긴 계좌만 · 상태 기준 대상은 reconcile 마다 같은 줄을 남기지 않는다).
   */
  #costSourceOf(
    serverKey: string,
    accountNo: string,
    intent: readonly AdminIntentRow[],
    warnMissing: boolean,
  ): AccountCostCommand[] | null {
    const broker = this.#deps.registry.get(serverKey)?.broker;
    const no = normalizeAccountNo(accountNo);
    const rows = intent.filter(
      (r) => r.state === "active" && r.broker === broker && normalizeAccountNo(r.accountNo) === no && r.serverKey !== serverKey,
    );
    const registry = this.#deps.registry.all();
    const order = registry.map((r) => r.key);
    const keys = new Set(rows.map((r) => r.serverKey).filter((k) => this.#isEnabled(k)));
    const candidates = [...order.filter((k) => keys.has(k)), ...[...keys].filter((k) => !order.includes(k))];
    if (candidates.length === 0) return null;
    const designated = rows.find((r) => r.isOrder === true && candidates.includes(r.serverKey))?.serverKey ?? null;
    const defaultKey = registry.find((r) => r.broker === broker && r.isOrderServer && r.enabled)?.key ?? null;
    const source = resolveEffectiveOrderServer({ designated, defaultKey, registered: candidates })?.key ?? candidates[0]!;

    const sourceAdmin = this.#deps.pipelines.get(source)?.admin;
    const src = sourceAdmin
      ?.currentSnapshot()
      ?.users.flatMap((u) => u.accounts)
      .find((a) => normalizeAccountNo(a.accountNo) === no);
    if (src === undefined) {
      if (warnMissing) {
        logger.warn(
          { server: serverKey, source, account: maskAccountNo(accountNo) },
          "[admin] op 3 뒤 예수금·비용률 되싣기 생략 — 출처 서버 87 에 계좌 없음 · 87 미수신",
        );
      }
      return null;
    }
    const live = freshLiveBudget(this.#deps.liveBudget?.(source, src.accountNo), sourceAdmin?.snapshotReceivedAtMs?.());
    const budgetKrw = live ?? src.budgetKrw ?? 0;
    const feePpm = src.feePpm ?? 0;
    const sellTaxPpm = src.sellTaxPpm ?? 0;
    const costs: AccountCostCommand[] = [];
    if (budgetKrw > 0) costs.push({ op: 6, budgetKrw });
    if (feePpm !== 0 || sellTaxPpm !== 0) costs.push({ op: 7, feePpm, sellTaxPpm });
    return costs.length > 0 ? costs : null;
  }

  /**
   * Phase 45(D-13 개정 · 검토 Warning 3) — 처음 생긴 계좌의 출처 예수금 op 6 앞에 `copyOnAdd` 를 먼저 부르고 남은 송신을 돌려준다.
   * `budgetSync` 가 없거나 op 6 이 없으면(출처 예수금 0) 그대로. `not_on` → 그대로(지금처럼 op 6) · `copied` → op 6 을 뺀다(값 · 위치는
   * 복사가 보냈다) · `skipped`(게이트 닫힘 · 상태 표 미적재인데 위치 있음) · `failed` → warn 1줄(계좌 마스킹) 뒤 op 6 을 뺀다(자동
   * 재시도 없음 — 기준점 맞추기 몫). op 7 은 어느 경우든 남긴다. 복사가 던지면 `failed` 와 같다(비치명).
   */
  async #copyBudgetFirst(serverKey: string, accountNo: string, costs: AccountCostCommand[]): Promise<AccountCostCommand[]> {
    const sync = this.#deps.budgetSync;
    const op6 = costs.find((c) => c.op === 6);
    if (sync === undefined || op6 === undefined) return costs;
    let result: Awaited<ReturnType<BudgetSync["copyOnAdd"]>>;
    try {
      result = await sync.copyOnAdd(serverKey, accountNo, op6.budgetKrw);
    } catch (err) {
      logger.warn(
        { server: serverKey, account: maskAccountNo(accountNo), result: "failed", reason: err instanceof Error ? err.name : "unknown" },
        "[admin] op 3 뒤 예수금 복사 실패 — 예수금은 보내지 않음(비치명 · 기준점 맞추기로 맞춘다)",
      );
      return costs.filter((c) => c.op !== 6);
    }
    if (result === "not_on") return costs;
    if (result === "skipped") {
      logger.warn(
        { server: serverKey, account: maskAccountNo(accountNo), result },
        "[admin] op 3 뒤 되싣기 — 게이트 닫힘 — 예수금 복사 안 함(비치명 · 기준점 맞추기로 맞춘다)",
      );
    } else if (result === "failed") {
      logger.warn(
        { server: serverKey, account: maskAccountNo(accountNo), result },
        "[admin] op 3 뒤 예수금 복사 실패 — 예수금은 보내지 않음(비치명 · 기준점 맞추기로 맞춘다)",
      );
    }
    return costs.filter((c) => c.op !== 6);
  }

  /**
   * Phase 45(검토 Warning 3) — 87 0 복구 대상에서 동기화 계좌의 예수금 op 6 을 뺀다. `modeOf` 가 on(동기화 중) 또는 unknown(상태 표
   * 미적재 · 위치 있음 — 켜졌는지 모름)이면 자동으로 채우지 않는다(자동 재시도 기각 — 사람이 기준점 맞추기로 끝낸다 · debug 1줄).
   * off · paused · stopped 와 `budgetSync` 없음은 그대로(지금 동작).
   */
  #withoutSyncedBudget(
    serverKey: string,
    broker: DmaBroker | undefined,
    accountNo: string,
    costs: AccountCostCommand[],
  ): AccountCostCommand[] {
    const sync = this.#deps.budgetSync;
    if (sync === undefined || broker === undefined || !costs.some((c) => c.op === 6)) return costs;
    const mode = sync.modeOf(broker, accountNo);
    if (mode !== "on" && mode !== "unknown") return costs;
    logger.debug(
      { server: serverKey, account: maskAccountNo(accountNo), mode },
      "[admin] 87 0 복구 — 예수금 동기화 계좌라 예수금은 되싣지 않음(기준점 맞추기 몫)",
    );
    return costs.filter((c) => c.op !== 6);
  }

  /** 되싣기 op 6 · op 7 송신 — 실패는 warn 1줄씩(비치명). */
  async #sendCosts(serverKey: string, admin: AdminConnLike, accountNo: string, costs: readonly AccountCostCommand[]): Promise<void> {
    const account = maskAccountNo(accountNo);
    try {
      for (const cost of costs) {
        const outcome = await admin.command(costCommand(accountNo, cost));
        const failed =
          outcome.kind !== "result"
            ? { kind: outcome.kind }
            : interpretAdminResult(cost.op, outcome.result.code) === "failed"
              ? { code: outcome.result.code }
              : null;
        if (failed !== null) {
          logger.warn(
            { server: serverKey, op: cost.op, ...failed, account },
            "[admin] op 3 뒤 예수금·비용률 되싣기 실패 — 계좌 추가는 반영됨(비치명)",
          );
        }
      }
    } catch (err) {
      logger.warn(
        { server: serverKey, reason: err instanceof Error ? err.name : "unknown", account },
        "[admin] op 3 뒤 예수금·비용률 되싣기 실패 — 계좌 추가는 반영됨(비치명)",
      );
    }
  }

  /** 레지스트리에 있고 켜진 서버인가 — 아니면(꺼짐 · 없음) op 를 보내지 않는다. */
  #isEnabled(serverKey: string): boolean {
    return this.#deps.registry.get(serverKey)?.enabled === true;
  }

  /**
   * settle 실패는 응답을 실패로 바꾸지 않는다 — 서버는 이미 반영됐고, 다음 「다시 반영」 이 87 에 없음을 보고 다시 settle 한다.
   * 성공 여부를 돌려준다(꺼진 서버 「DB 등록만 지우고 삭제」 의 deleted 판정 · 29-34).
   */
  async #settle(dmaUserId: string, serverKey: string, removed: string[], userRemoved: boolean): Promise<boolean> {
    try {
      await this.#deps.store.settleServer(dmaUserId, serverKey, removed, userRemoved);
      return true;
    } catch (err) {
      logger.error(
        { server: serverKey, removed: removed.length, userRemoved, reason: err instanceof Error ? err.name : "unknown" },
        "[admin] settle 실패 — 의도 행이 removing 으로 남는다(다음 다시 반영이 정리)",
      );
      return false;
    }
  }

  async #toCommand(dmaUserId: string, op: PlannedOp, password: PasswordSource): Promise<CommandInput> {
    switch (op.op) {
      case 1:
        return "passwordOnly" in op
          ? { op: 1, userId: dmaUserId, password: await password() }
          : { op: 1, userId: dmaUserId, password: await password(), account: { ...op.account } };
      case 2:
        return { op: 2, userId: dmaUserId };
      case 3:
        return { op: 3, userId: dmaUserId, account: { ...op.account } };
      case 4:
        // op 4 는 account_no 만 본다(StockDMA.fbs) — 나머지 칸은 빈 값.
        return { op: 4, userId: dmaUserId, account: { accountNo: op.accountNo, name: "", branchNo: "", traderId: "", priority: 0 } };
    }
  }

  // ----------------------------------------------------------
  // 공통
  // ----------------------------------------------------------

  /**
   * D-19 dual-write — 롤백 시 옛 relay 가 읽는다 · 이관 기간 뒤 정리(29-24). 옛 `dma_credentials` 에서 이 DMA id 를 가진 행 중
   * 접근 맵에서 **지금도 이 DMA id 에 연결된** 웹 사용자 행만 그 user_id 를 AAD 로 다시 암호화해 갈아 끼운다. 행이 없으면 건너뛴다.
   * 실패해도 요청은 성공이다(새 표는 이미 갱신됐다) — 사유만 로그에 남긴다.
   */
  async #dualWrite(dmaUserId: string, plain: string): Promise<void> {
    const access = this.#deps.access;
    if (access === undefined) return;
    try {
      const userIds = await this.#deps.store.legacyCredentialUserIds(dmaUserId);
      let updated = 0;
      for (const userId of userIds) {
        if (access.entryOf(userId)?.dmaUserId !== dmaUserId) continue;
        await this.#deps.store.updateLegacyCredential(userId, dmaUserId, encryptDmaPassword(plain, userId, this.#deps.credKey));
        updated += 1;
      }
      if (updated > 0) logger.info({ updated }, "[admin] 비밀번호 dual-write — 옛 dma_credentials 행 갱신(D-19)");
    } catch (err) {
      logger.error(
        { reason: err instanceof Error ? err.name : "unknown" },
        "[admin] 비밀번호 dual-write 실패 — 새 표는 갱신됨 · 롤백하면 옛 relay 는 옛 비밀번호를 쓴다",
      );
    }
  }

  /**
   * 서버마다 병렬 — 결과는 레지스트리 순(없는 키는 뒤 · 키 순). 끝난 서버 결과를 `progress` 에 적어 마감 접기(`#answerBy`)가
   * 읽게 한다 — 전 서버가 끝나면 `finished`(이후로는 접지 않는다).
   */
  async #fanOut(
    progress: Progress,
    serverKeys: string[],
    run: (serverKey: string) => Promise<AdminServerResult>,
  ): Promise<AdminServerResult[]> {
    progress.keys = serverKeys;
    const results = await Promise.all(
      serverKeys.map((k) =>
        run(k).then((r) => {
          progress.done.set(k, r);
          return r;
        }),
      ),
    );
    progress.finished = true;
    return this.#sorted(results);
  }

  #sorted(results: AdminServerResult[]): AdminServerResult[] {
    const order = new Map(this.#deps.registry.all().map((r, i) => [r.key, i] as const));
    const rank = (k: string): number => order.get(k) ?? Number.MAX_SAFE_INTEGER;
    return results.sort((a, b) => rank(a.server) - rank(b.server) || (a.server < b.server ? -1 : a.server > b.server ? 1 : 0));
  }

  /**
   * 요청 마감(29-32 WR-07) — `full`(줄 · 반영 · 기록 전부)이 `deadlineAt` 전에 끝나면 그 값, 아니면 마감 시각에 끝난 서버는
   * 실제 결과 · 나머지는 `timeout`(`ADMIN_DEADLINE_MESSAGE`)으로 접어 기록하고 `fold` 로 응답한다. `full` 은 취소하지 않는다 —
   * 줄 꼬리도 `full` 에 묶여 있어 다음 요청은 이 반영이 실제로 끝난 뒤에 시작한다. 줄에서 아직 시작하지 못했으면(`keys` null)
   * 의도를 따로 읽어 등록 서버 전부를 접는다.
   *
   * `opts`(Phase 36): `record: false` 면 접은 결과를 기록하지 않는다(op 6/7 — 반영 칩 원천 밖 · D-04) · `fallbackKeys` 는 줄에서
   * 아직 시작하지 못했을 때 접을 서버 키를 고르는 규칙(기본 = 그 DMA 유저 의도의 등록 서버 전부 · 계좌 비용은 그 계좌 행의 서버만 ·
   * 계좌 단위 예수금 쓰기(Phase 45)는 의도를 읽지 않고 대상 서버 집합 — 이때 `dmaUserId` 자리는 줄 키일 뿐이다).
   * 기본값은 종전 동작 그대로(기록함 · 전 등록 서버).
   */
  #answerBy<T>(
    dmaUserId: string,
    deadlineAt: number | undefined,
    progress: Progress,
    full: Promise<T>,
    fold: (results: AdminServerResult[]) => T,
    opts: { record?: boolean; fallbackKeys?: () => Promise<string[]> } = {},
  ): Promise<T> {
    const fallbackKeys = opts.fallbackKeys ?? (async () => this.#serverKeysOf(await this.#deps.store.intent(dmaUserId)));
    if (deadlineAt === undefined) return full;
    return new Promise<T>((resolve, reject) => {
      let answered = false;
      const timer = setTimeout(() => {
        void (async () => {
          if (progress.finished) return;
          const keys = progress.keys ?? (await fallbackKeys());
          // 의도를 읽는 사이 반영이 끝났거나 응답이 나갔으면 실제 결과가 이긴다.
          if (answered || progress.finished) return;
          const results = this.#sorted(
            keys.map((k) => progress.done.get(k) ?? { server: k, outcome: "timeout", message: ADMIN_DEADLINE_MESSAGE }),
          );
          progress.folded = opts.record === false ? Promise.resolve() : this.#record(dmaUserId, results);
          answered = true;
          logger.warn(
            { servers: results.filter((r) => r.message === ADMIN_DEADLINE_MESSAGE).map((r) => r.server) },
            "[admin] 요청 마감 — 끝나지 않은 서버는 timeout 으로 먼저 응답 · 반영은 계속",
          );
          resolve(fold(results));
        })().catch((err: unknown) => {
          if (answered) return;
          answered = true;
          reject(err);
        });
      }, Math.max(0, deadlineAt - Date.now()));
      full.then(
        (value) => {
          clearTimeout(timer);
          if (answered) return;
          answered = true;
          resolve(value);
        },
        (err: unknown) => {
          clearTimeout(timer);
          if (!answered) {
            answered = true;
            reject(err);
            return;
          }
          logger.error(
            { reason: err instanceof Error ? err.name : "unknown" },
            "[admin] 마감 뒤 반영 실패 — 응답은 이미 나갔다(다음 다시 반영이 87 대조로 맞춘다)",
          );
        },
      );
    });
  }

  /** 의도 행의 등록 서버 키(중복 없음). DB 등록 서버만 — 87 에만 그 유저가 있는 서버는 대상이 아니다(D-23 ⑤). */
  #serverKeysOf(intent: readonly AdminIntentRow[]): string[] {
    return [...new Set(intent.map((r) => r.serverKey))];
  }

  /**
   * 계좌 단위 쓰기 대상(Phase 45 · WR-04) — `registered` ∪ 지금 87 에 그 계좌(정규화 번호)가 있는 켜진 같은 증권사 서버 · 레지스트리 순
   * · 중복 없음. 다른 증권사 · 꺼진 서버의 87 은 대상을 늘리지 않는다(등록 서버로 온 꺼진 서버는 `#applyCost` 가 skipped).
   */
  #accountServers(broker: DmaBroker, normalizedAccountNo: string, registered: readonly string[]): string[] {
    const keys = [...registered];
    for (const s of this.#deps.registry.all()) {
      if (s.enabled && s.broker === broker && this.#rawAccountOf(s.key, normalizedAccountNo) !== null) keys.push(s.key);
    }
    return this.#inRegistryOrder(keys);
  }

  /** 그 서버 87(캐시)의 그 계좌 원문 번호 — 87 이 없거나 계좌가 없으면 null. */
  #rawAccountOf(serverKey: string, normalizedAccountNo: string): string | null {
    const snapshot = this.#deps.pipelines.get(serverKey)?.admin.currentSnapshot();
    const hit = snapshot?.users.flatMap((u) => u.accounts).find((a) => normalizeAccountNo(a.accountNo) === normalizedAccountNo);
    return hit?.accountNo ?? null;
  }

  /** 서버 키 중복 제거 · 레지스트리 순(없는 키는 뒤 · 키 순) — `#sorted` 와 같은 순서. */
  #inRegistryOrder(keys: readonly string[]): string[] {
    const order = new Map(this.#deps.registry.all().map((r, i) => [r.key, i] as const));
    const rank = (k: string): number => order.get(k) ?? Number.MAX_SAFE_INTEGER;
    return [...new Set(keys)].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  }

  #passwordSource(dmaUserId: string, plain: string | undefined): PasswordSource {
    let cached: Promise<string> | null = null;
    return () => {
      if (cached === null) {
        cached =
          plain !== undefined
            ? Promise.resolve(plain)
            : this.#deps.store.passwordEncOf(dmaUserId).then((enc) => {
                if (enc === null) throw new Error("dma_users 행 없음");
                // AAD = dmaUserId(D-19). 옛 형식 · 변조면 여기서 throw — 틀린 비밀번호를 서버에 싣지 않는다.
                return decryptDmaPassword(enc, dmaUserId, this.#deps.credKey);
              });
      }
      return cached;
    };
  }

  /** 실제 결과 기록 — 마감에 접어 먼저 기록했다면 그 기록이 끝난 뒤에 쓴다(늦은 접힌 기록이 실제 결과를 덮지 않게). */
  async #recordFinal(dmaUserId: string, progress: Progress, results: readonly AdminServerResult[]): Promise<void> {
    if (progress.folded !== null) await progress.folded;
    await this.#record(dmaUserId, results);
  }

  /** 결과 기록 실패는 응답을 막지 않는다 — 칩은 다음 기록 · 87 대조로 맞춰진다. */
  async #record(dmaUserId: string, results: readonly AdminServerResult[]): Promise<void> {
    if (results.length === 0) return;
    try {
      await this.#deps.store.recordResults(
        dmaUserId,
        results.map((r) => ({
          server: r.server,
          outcome: r.outcome,
          ...(r.code !== undefined ? { code: r.code } : {}),
          ...(r.message !== undefined ? { message: r.message } : {}),
        })),
      );
    } catch (err) {
      logger.error(
        { servers: results.length, reason: err instanceof Error ? err.name : "unknown" },
        "[admin] 결과 기록 실패 — 응답은 그대로 돌려준다",
      );
    }
  }

  /** 같은 DMA 유저의 작업을 앞 작업 뒤로 줄 세운다(앞 작업의 실패와 무관). */
  #serial<T>(dmaUserId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#chains.get(dmaUserId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.#chains.set(dmaUserId, tail);
    void tail.then(() => {
      if (this.#chains.get(dmaUserId) === tail) this.#chains.delete(dmaUserId);
    });
    return run;
  }
}

/**
 * 계좌 단위 줄 키(Phase 45 · 리뷰 WR-03) — 계좌 단위 예수금 쓰기 · 기준점 맞추기 · 옛 사용자 단위 op 6 이 같은 줄에 선다. 계좌 키는
 * 동기화 상태와 같은 `budgetSyncKey`(하이픈 제거 + 정규화) — 표기가 달라도 같은 계좌면 같은 줄.
 */
function accountLaneKey(broker: DmaBroker, accountNo: string): string {
  return `account:${budgetSyncKey(broker, accountNo)}`;
}

function newProgress(): Progress {
  return { keys: null, done: new Map(), finished: false, folded: null };
}

/**
 * 의도 행 중 override 계좌(active · 같은 증권사 · 같은 정규화 번호)에만 주문자 IP/MAC 을 얹은 새 배열(Phase 30 · D-10 — 그 계좌의
 * 등록 서버 행 전부). override 가 없으면 그대로. 값은 원문 그대로 — 정규화 · 검증은 gh-trade 몫(D-07).
 */
function withOrderEndpoint(intent: AdminIntentRow[], override: OrderEndpointOverride | undefined): AdminIntentRow[] {
  if (override === undefined) return intent;
  const no = normalizeAccountNo(override.accountNo);
  return intent.map((r) =>
    r.state === "active" && r.broker === override.broker && normalizeAccountNo(r.accountNo) === no
      ? { ...r, orderIp: override.orderIp, orderMac: override.orderMac }
      : r,
  );
}

/**
 * 계좌 비용(op 6/7) 대상 의도 행 — 그 계좌(같은 증권사 · 같은 정규화 번호)의 **active** 행만(Phase 36 · D-07). removing 행 서버는
 * 곧 빠질 서버라 보내지 않는다.
 */
/** op 6/7 44 입력 — account_no 만(user_id · 나머지 칸 빈 값 · gh-trade 41). `#applyCost` · `#reloadCosts` 공통. */
function costCommand(accountNo: string, cost: AccountCostCommand): CommandInput {
  return {
    op: cost.op === 6 ? ADMIN_OP.SetAccountBudget : ADMIN_OP.SetAccountFee,
    userId: "",
    account: { accountNo, name: "", branchNo: "", traderId: "", priority: 0 },
    ...(cost.op === 6 ? { budgetKrw: BigInt(cost.budgetKrw) } : { feePpm: cost.feePpm, sellTaxPpm: cost.sellTaxPpm }),
  };
}

/** 되싣기 판정에 쓰는 87 의 모양(계좌 비용 칸만) — `AdminUsersSnapshot` · `AdminSnapshotView` 둘 다 맞는다. */
type CostSnapshot = {
  users: readonly { accounts: readonly { accountNo: string; budgetKrw?: number; feePpm?: number; sellTaxPpm?: number }[] }[];
};

/**
 * 이 87 에서 그 계좌(정규화 번호 · 전 유저 행)의 예수금 · 수수료 · 매도세가 **전부 0** 인가(36 WR-03 R2 되싣기 조건). 계좌가 없거나,
 * 칸이 없는 행(값을 모른다)이 하나라도 있거나, 하나라도 0 이 아니면 false — 모르는 상태로 덮지 않는다.
 */
function costsUnsetIn(snapshot: CostSnapshot, accountNo: string): boolean {
  const no = normalizeAccountNo(accountNo);
  const rows = snapshot.users.flatMap((u) => u.accounts).filter((a) => normalizeAccountNo(a.accountNo) === no);
  return rows.length > 0 && rows.every((a) => a.budgetKrw === 0 && a.feePpm === 0 && a.sellTaxPpm === 0);
}

function costTargetRows(
  intent: readonly AdminIntentRow[],
  target: { broker: DmaBroker; accountNo: string },
): AdminIntentRow[] {
  const no = normalizeAccountNo(target.accountNo);
  return intent.filter((r) => r.state === "active" && r.broker === target.broker && normalizeAccountNo(r.accountNo) === no);
}
