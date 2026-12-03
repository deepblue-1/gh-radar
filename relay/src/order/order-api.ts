/**
 * Phase 15 Plan 05 → Phase 16 Plan 16 — relay 내부 HTTP 표면.
 * **`/healthz` + 공유 비밀 관문 + Phase 29 Admin 내부 경로(`/internal/admin/*` — 29-11), 그것뿐이다.**
 *
 * 이 포트(8091)는 **Cloud Run 만 부른다**. 방화벽이 서브넷 출발지로 이미 좁혀 두었고
 * (15-06/15-07), 여기서는 그 절반인 애플리케이션 측 방어 — `X-Relay-Secret` 헤더 —
 * 를 담당한다. 네트워크와 애플리케이션 어느 한쪽이 뚫려도 다른 쪽이 남는 구조다 (D-19/D-22).
 *
 * ★ **주문 라우트는 여기에 없다** (D-02). `POST /internal/orders` 와 그에 딸린 대기 큐·
 * 타이머·요청 스키마는 16-08 에서 `ws/order-handler.ts` 로 이식됐고, 16-10 이 브라우저
 * 호출부를, 16-16 이 server 의 호출부(`services/relay-client.ts`)를 지웠다. 마지막 호출자가
 * 사라진 지금 이 라우트를 남겨 두면 그것은 아무도 쓰지 않는 **주문 실행 공격면**일 뿐이다
 * (T-16-11). 판정 함수(`statusOf`/`filledQtyOf`)와 5초 상한은 `order/notice-status.ts`
 * 에 있고 wss 경로가 그것을 쓴다 — 이 파일과 함께 지워지지 않는다.
 *
 * 관문은 **남긴다.** `/healthz` 가 살아 있는 한 그 외의 모든 경로는 비밀 없이 404 조차
 * 받아서는 안 된다 — 경로 존재 여부가 새는 것도 정보다. `RELAY_ORDER_SECRET` 을 required
 * 로 두는 이유가 이것이다 (CONTEXT deferred).
 *
 * 미들웨어 순서 (`server/src/app.ts` 규약을 내부 전용으로 축약):
 *   1. `express.json({limit:"16kb"})`
 *   2. **공유 비밀 관문** — `/healthz` 만 예외
 *   3. `/healthz`
 *   4. `/internal/admin/*` (Phase 29-11 — `deps.admin` 을 줄 때만 · 관문 **뒤**라 비밀 없이는 404 조차 받지 못한다)
 *   5. 404
 *   6. errorHandler (반드시 마지막)
 *
 * 두지 않는 것과 그 이유:
 *   - 교차 출처 허용 설정(CORS): 브라우저가 이 포트를 부르지 않는다. 시세도 주문도
 *     8090 wss 다. 허용 목록을 두면 "브라우저가 직접 불러도 된다"는 잘못된 신호가 된다.
 *   - 요청량 제한: 호출자가 uptime check 뿐이라 사용자 단위 제한의 의미가 없다.
 *     외부에서 오는 요청은 방화벽에서 이미 끊긴다.
 *   - TLS: Caddy 가 종단한다 (D-05). 이 프로세스는 인증서를 다루지 않는다.
 *
 * 결정 근거:
 *   T-15-06  헤더 비교는 **`crypto.timingSafeEqual` 상수시간**이다. `===` 는 첫 불일치
 *            바이트에서 즉시 반환하므로 응답시간으로 비밀을 한 글자씩 복원할 수 있다.
 *            길이가 다르면 `timingSafeEqual` 이 throw 하므로 길이 검사를 먼저 한다.
 *   T-15-22  `/healthz` 는 비밀 없이 통과하는 **유일한 경로**다(Caddy 경유 uptime check
 *            대상). 그래서 페이로드를 `{status, vpn, dma, version, sessionCount}` 로
 *            제한한다 — 사용자 식별자·DMA user_id·계좌 정보는 어느 필드에도 넣지 않는다
 *            (RESEARCH Open Question 4 결론).
 *   S-1      에러는 `{error:{code,message}}` 단일 형식이다. 프로덕션에서 `err.message`
 *            는 노출하지 않는다.
 *   G-1      (Phase 29-43 관측 재검토) 503 축 `journal` 과 uptime 고정 경로 `brokers.{KB,KYOBO}` 는 **증권사 기본 주문 서버**
 *            저널 그대로다. 계좌별 지정 서버의 저널과 옛 서버에 남아 끄지 못한 전략은 본문 전용 `accountOrderServers.<키>`
 *            (`{ accounts, alerting, staleAccounts }` — 수뿐 · 없으면 키 생략)로만 드러낸다. 근거는 healthz 판정 근거 주석.
 *            레지스트리 꺼진 서버 항목은 `alerting: false` · `disabled: true` 다(29-55 GC-13) — 서버를 꺼도 지정은 남지만 그 계좌는
 *            기본 서버로 간다(G-1 규칙). 그 서버 저널을 볼 이유가 없으므로 경보가 아니다.
 */
import { timingSafeEqual } from "node:crypto";
import os from "node:os";
import express, { type Express, type ErrorRequestHandler, type RequestHandler, type Router } from "express";

import { logger } from "../logger.js";
import { isGatewayLinkUp } from "../dma/link-health.js";
import type { SessionStats } from "../dma/session-manager.js";
import type { JournalHealth } from "../journal/types.js";
import { journalAlerting } from "../journal/status.js";
import { quoteAlerting, type QuoteHealth } from "../quote/status.js";
import type { BudgetSyncHealth } from "../admin/budget-sync.js";

// ============================================================
// 계약
// ============================================================

/** 비밀 없이 통과하는 유일한 경로. 값을 두 곳에 적지 않으려고 상수로 둔다. */
const HEALTH_PATH = "/healthz";

/** `SessionManager` 중 이 모듈이 쓰는 부분만. 테스트가 스텁을 넣을 수 있게 좁힌다. */
export interface OrderApiSessions {
  stats(): SessionStats;
}

/**
 * 추가 게이트웨이 관찰자 요약 (quick-260929-c8e). `JournalHealth` 9키(Phase 25 `strategy` 포함) + `alerting`(주 게이트웨이였다면
 * 503 이었을 조건 — `journalAlerting`) 뿐이다. 식별자는 없다.
 */
export type JournalGatewayHealth = JournalHealth & { alerting: boolean };

/** 서버별 admin 연결 요약 (Phase 29-08 — healthz `adminConns.<서버 키>`). 상태와 users_rev(문자열)뿐 — 식별자 없음. */
export type AdminConnHealthBody = { state: string; usersRev: string | null };

/** 증권사별 주문 서버 저널 요약 (Phase 29 — healthz `brokers.<증권사>`). 서버 키와 알림 판정뿐이다. */
export type BrokerJournalHealth = { server: string; alerting: boolean };

/**
 * 계좌 지정 주문 서버 요약 (Phase 29-43 G-1 — healthz `accountOrderServers.<서버 키>`). 수와 알림 판정뿐 — 계좌 · 사용자 식별자 없음.
 * `accounts` = 그 서버를 주문 서버로 지정한 계좌 수, `alerting` = 그 서버 저널이 「주 게이트웨이였다면 503」 인가(파이프라인이 없으면
 * true), `staleAccounts` = 그 서버에 남아 끄지 못한 전략이 있는 계좌 수(G-1 (가)). `disabled` = 레지스트리에서 꺼진 서버(29-55 GC-13
 * — 그때 `alerting` 은 늘 false · 켜진 서버 항목에는 키 자체가 없다).
 */
export type AccountOrderServerHealth = { accounts: number; alerting: boolean; staleAccounts: number; disabled?: true };

export type OrderApiDeps = {
  /** `RELAY_ORDER_SECRET` — 내부 HTTP 표면의 공유 비밀 (D-22). */
  relayOrderSecret: string;
  /** 이미지 빌드 시 주입된 `APP_VERSION`(GIT_SHA). */
  appVersion: string;
  nodeEnv: string;
  sessions: OrderApiSessions;
  /**
   * 게이트웨이 주소. `/healthz` 의 회선 판정 기준이다(패킷을 보내지 않는다). Phase 29 — **요청마다** 부른다:
   * index 는 레지스트리의 KB 주문 서버 host(없으면 "127.0.0.1")를 돌려준다(서버 전환이 재배포 없이 반영된다).
   */
  dmaHost: () => string;
  /** 인터페이스 목록 주입구 — 테스트가 VPN 유무를 흉내낸다. */
  networkInterfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  /**
   * 관찰자 기록 연결 요약(Phase 19 D-04 (b) — `JournalStatus`). 주면 `/healthz` 가 `journal` 필드를
   * **항상** 싣는다. 주지 않으면 필드가 없다(기존 페이로드 그대로).
   */
  journal?: { health(nowMs: number): JournalHealth | undefined };
  /**
   * 추가 게이트웨이 관찰자 요약 (quick-260929-c8e — 주 게이트웨이 외). 주면 `/healthz` 본문에
   * `journalGateways.<키>` 로 싣는다. **503 판정에는 넣지 않는다**(아래 판정 근거 ★ 2026-09-29).
   * 주지 않거나 빈 배열이면 키 자체가 없다(KB 단독 페이로드가 바이트 단위로 같다).
   * Phase 29 — **요청마다** 부르는 함수다(레지스트리 키 · 현재 enabled 서버 목록 — 서버 추가 · 삭제가 다음 요청부터 반영).
   */
  journalGateways?: () => ReadonlyArray<{ gateway: string; health(nowMs: number): JournalHealth }>;
  /**
   * 증권사별 주문 서버 저널 요약 (Phase 29 — RESEARCH Pitfall 3). 주면 본문 `brokers.<증권사> = { server, alerting }` 를 싣는다.
   * uptime JSONPath 가 서버 키 개명(KYOBO → KYOBO119)에 흔들리지 않게 하는 **고정 이름** 필드다. **본문 전용**(503 판정 밖).
   * 요청마다 부른다. 그 증권사 주문 서버 파이프라인이 없으면 그 증권사 키가 없다. 비어 있으면 `brokers` 키 자체가 없다.
   */
  brokers?: () => ReadonlyArray<{ broker: "KB" | "KYOBO"; server: string; health(nowMs: number): JournalHealth }>;
  /**
   * 시세 전용 공유 연결 요약(Phase 26 D-02 — `QuoteStatus`). 주면 `/healthz` 가 `quote` 필드를 **항상**(24시간) 싣고
   * `quoteAlerting` 으로 503 판정에 **합류**한다(`journalGateways` 와 달리 본문 전용이 아니다). 주지 않으면 필드가 없다.
   */
  quote?: { health(nowMs: number): QuoteHealth };
  /**
   * 서버별 admin 관리 연결 요약 (Phase 29-08 — `AdminConn.health()`). 주면 본문 `adminConns.<서버 키> = { state, usersRev }` 를
   * 싣는다. **본문 전용**(503 판정 밖 — admin 연결이 죽어도 시세 · 주문 · 저널은 멀쩡하다). 요청마다 부른다. 비어 있으면 키가 없다.
   */
  adminConns?: () => ReadonlyArray<{ serverKey: string; health(): AdminConnHealthBody }>;
  /**
   * 계좌 지정 주문 서버 (Phase 29-43 G-1). 서버마다 지정 계좌 수와 그 서버 저널 요약(파이프라인이 없으면 undefined → alerting true).
   * 주면 본문 `accountOrderServers.<서버 키>` 의 원천이다. **본문 전용**(503 판정 밖). 요청마다 부른다(결선은 29-36).
   */
  accountOrderServers?: () => ReadonlyArray<{
    serverKey: string;
    accounts: number;
    health(nowMs: number): JournalHealth | undefined;
  }>;
  /**
   * 끄지 못한 전략 — 서버 키 → 계좌 수 (Phase 29-43 G-1 (가) · `StaleStrategyRegister.byServer()`). 본문 전용. 요청마다 부른다.
   */
  staleStrategies?: () => ReadonlyMap<string, number>;
  /**
   * 레지스트리에서 꺼진 서버인가 (Phase 29-55 GC-13). 참인 서버의 `accountOrderServers` 항목은 `alerting: false` · `disabled: true` —
   * 꺼진 서버로의 지정은 남지만 그 계좌는 기본 서버로 간다(G-1 규칙)라 거짓 경보다. 미주입 = 모두 켜짐(종전). 요청마다 부른다.
   */
  serverDisabled?: (serverKey: string) => boolean;
  /**
   * 서버 간 예수금 동기화 진단 계수 (Phase 45 · 45-17 · `BudgetSync.health()`). 주면 본문 `budgetSync` 로 그대로 싣는다 — 계수 ·
   * `storeReady` · 옛 빌드 서버 키 목록(`legacyServerKeys` — `adminConns` 와 같은 운영 이름)뿐, 계좌번호 · 사용자 식별자 없음.
   * **본문 전용 · 503 판정 밖 · D-16 — uptime 알림 정책과 연결하지 않는다**(동기화가 멈춰도 시세 · 주문 · 저널은 멀쩡하다 · 멈춤은
   * 계좌 메뉴가 보인다). 요청마다 부른다. 주지 않으면 키가 없다.
   */
  budgetSync?: () => BudgetSyncHealth;
  /** 시각 주입구 — 테스트가 장중/장 밖을 흉내낸다. 기본 `new Date()`. */
  now?: () => Date;
  /**
   * Phase 29-11 — Admin 내부 HTTP(`createAdminRouter`). 주면 관문 뒤 · 404 앞에 `/internal/admin` 으로 마운트한다.
   * Express(29-10 · 29-13)만 부른다 — 브라우저 경로가 아니다(D-07).
   */
  admin?: { router: Router };
};

/**
 * `/healthz` 응답. **식별자를 담지 않는다** — 공개 경로이므로 필드를 늘릴 때마다
 * "이 값이 인터넷에 나가도 되는가"를 먼저 물어야 한다.
 */
export type HealthPayload = {
  status: "ok" | "degraded";
  /** 게이트웨이로 가는 회선(VPN 포함)이 통하는가. */
  vpn: boolean;
  /** DMA 세션이 운용 가능한 상태인가. */
  dma: boolean;
  version: string;
  /** 활성 세션 **수**. 누구인지는 담지 않는다. */
  sessionCount: number;
  /**
   * **한 번이라도 Ready 였던** 세션 수. 누구인지는 담지 않는다 (식별자가 아니므로
   * T-15-22 위반이 아니다).
   *
   * `sessionCount:1, everReadyCount:0`(게이트웨이 부재) 과 `sessionCount:1,
   * everReadyCount:1`(게이트웨이 장애) 은 운영상 전혀 다른 상황인데 `sessionCount`
   * 만으로는 구분되지 않는다. 판정의 근거를 응답에서 읽을 수 있어야 한다 (16-21).
   */
  everReadyCount: number;
  /**
   * 생성 후 `STALE_SESSION_MS` 가 지나도록 **한 번도** Ready 가 아닌 세션 수. 누구인지는
   * 담지 않는다 — `sessionCount` 와 같은 취급이다(수는 있고 식별자는 없다).
   *
   * `everReadyCount:0` 하나만으로는 「게이트웨이가 아직 없는 환경」과 「장애 중에 relay 가
   * 재시작해 래치가 지워진 상태」가 같은 값으로 보인다. 이 필드가 그 둘을 응답에서 바로
   * 읽게 해 준다 (16-30 / GC-WR-07).
   */
  stalledCount: number;
  /**
   * 관찰자 기록 연결 상태 (Phase 19 D-04 (b)). 키는 `state · lastSeq · headSeq · lagSeq ·
   * disconnectedSec · lastAppliedAgeSec` 뿐이다 — **이름에도 값에도 계좌·사용자 식별자가 없다**
   * (T-15-22 · T-19-07 · smoke `health_probe` 가 식별자 키를 grep 해 FAIL 처리한다).
   */
  journal?: JournalHealth;
  /**
   * 추가 게이트웨이 관찰자 상태 (quick-260929-c8e). 키는 게이트웨이 키(예: 교보), 값은 `journal` 과 같은
   * 9키 + `alerting` 뿐이다 — **계좌·사용자 식별자 · 호스트 · 비밀이 없다**(T-c8e-05). 503 판정 밖이다.
   * 추가 게이트웨이가 없으면 필드 자체가 없다.
   */
  journalGateways?: Record<string, JournalGatewayHealth>;
  /**
   * 증권사별 주문 서버 저널 (Phase 29 · Pitfall 3). 값은 `{ server: 서버 키, alerting }` 뿐이다 — 호스트 · 식별자 · 비밀이 없다.
   * uptime check 의 고정 JSONPath(`$.brokers.KYOBO.alerting`) 원천. 503 판정 밖. 주문 서버가 없으면 필드 자체가 없다.
   */
  brokers?: Partial<Record<"KB" | "KYOBO", BrokerJournalHealth>>;
  /**
   * 시세 전용 공유 연결 상태 (Phase 26 D-02 · D-16). 키는 `state · keyCount · lingerCount · lastFrameAgeSec · reconnects ·
   * subLimitRejects · disconnectedSec` **7개 고정**이다 — 상태 · 계수 · 경과초뿐이고 **계좌·사용자 식별자 · 호스트 · 비밀이
   * 없다**(T-15-22 · T-26-18 · smoke `health_probe` 가 식별자 키를 grep 한다). 503 판정에 들어간다(`quoteAlerting`).
   * quote 소스가 없으면 필드 자체가 없다.
   */
  quote?: QuoteHealth;
  /**
   * 서버별 admin 관리 연결 (Phase 29-08). 값은 `{ state, usersRev }` 뿐이다 — 유저 · 계좌 · 호스트 · 비밀이 없다.
   * 503 판정 밖(본문 전용). admin 연결 소스가 없거나 비어 있으면 필드 자체가 없다.
   */
  adminConns?: Record<string, AdminConnHealthBody>;
  /**
   * 계좌 지정 주문 서버 · 끄지 못한 전략 (Phase 29-43 G-1). 값은 `{ accounts, alerting, staleAccounts }` 뿐이다 — 계좌 · 사용자
   * 식별자 · 호스트가 없다. 지정 1건 이상이거나 끄지 못한 계좌가 있는 서버만 싣고, **그런 서버가 하나도 없으면 필드 자체가
   * 없다**(`{}` 를 싣지 않는다 — 종전 본문과 같다 · 29-41 운영 확인 `jq .accountOrderServers` = null). 503 판정 밖.
   * 레지스트리 꺼진 서버 항목은 `{ …, alerting: false, disabled: true }` — 경보 아님(29-55 GC-13).
   */
  accountOrderServers?: Record<string, AccountOrderServerHealth>;
  /**
   * 서버 간 예수금 동기화 진단 계수 (Phase 45 · D-16 · 사실 13) — `BudgetSyncHealth` 12키 그대로(계좌 · 사용자 식별자 없음 · 서버 키
   * 목록 `legacyServerKeys` 하나). 503 판정 밖 · uptime 알림과 무관. 원천이 없으면 필드 자체가 없다. 읽는 법은 `infra/relay/README.md`.
   */
  budgetSync?: BudgetSyncHealth;
};

// ============================================================
// 에러 (S-1 — server 와 동일 envelope)
// ============================================================

export class RelayApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RelayApiError";
  }
}

// ============================================================
// 공유 비밀 관문 (T-15-06)
// ============================================================

/**
 * 상수시간 문자열 비교.
 *
 * `timingSafeEqual` 은 **길이가 다르면 throw** 한다. 그래서 길이 검사를 먼저 하는데,
 * 길이 자체는 상수시간으로 감출 수 없는 정보다(응답 크기·연결 수명으로도 샌다).
 * 감춰야 하는 것은 **내용**이고, 그것을 이 함수가 보장한다.
 */
function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * `X-Relay-Secret` 검사 미들웨어.
 *
 * 실패 응답에 **기대값도, 받은 값도, 요청 본문도 싣지 않는다.** 로그에도 넣지 않는다 —
 * 실패 사유를 친절하게 알려 주는 것이 곧 오라클이 된다. 남기는 것은 경로와 헤더 유무뿐이다.
 */
function relaySecretGuard(expected: string): RequestHandler {
  return (req, _res, next) => {
    if (req.path === HEALTH_PATH) {
      next();
      return;
    }

    const header = req.get("x-relay-secret");
    if (header === undefined || !secretMatches(header, expected)) {
      logger.warn(
        { path: req.path, method: req.method, hasHeader: header !== undefined },
        "[order-api] 공유 비밀 불일치 — 401",
      );
      next(new RelayApiError(401, "UNAUTHORIZED_RELAY", "Unauthorized"));
      return;
    }

    next();
  };
}

// ============================================================
// 팩토리
// ============================================================

export function createOrderApi(deps: OrderApiDeps): Express {
  const app = express();
  const isProd = deps.nodeEnv === "production";

  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use(relaySecretGuard(deps.relayOrderSecret));

  /**
   * 공개 상태 점검.
   *
   * `degraded` 판정 (15-05 원문 — 아래 ★ 2026-09-09 문단이 **대체한다**. 이 문단은
   * 판정의 유래를 남기기 위해 보존한다): 활성 세션이 하나라도 있는데 **그중 Ready 가
   * 0개**면 회선/게이트웨이 쪽 문제로 본다. 세션이 0개면 게이트웨이에 아무것도 요구하지
   * 않은 상태라 `ok` 다 (아무도 접속하지 않은 장 시작 전이 정상 상태여야 한다 — 테스트 ⑦).
   *
   * `vpn` 은 **회선 실측**이다 (2026-09-06 변경). 예전에는 `dma` 와 같은 신호(세션 Ready)
   * 에서 파생했는데, 그러면 **접속자가 0명일 때 VPN 이 완전히 죽어도 `ok`** 였다. uptime
   * check 는 본문이 아니라 상태코드만 보므로 알림이 영원히 울리지 않는다 — 그날 11:41 KST
   * VPN 정지를 아무 신호 없이 통과시킨 것이 이 결함이다.
   *
   * 능동 프로브(주기적 TCP connect)는 여전히 두지 않는다. 아무도 안 쓰는 시간에 KB 사내망
   * 트래픽을 만들면 D-27 과 어긋난다. 대신 `isGatewayLinkUp` 이 **로컬 인터페이스만** 읽어
   * (순수 syscall, 송신 0) 터널 유무를 본다. 그래서 접속자 0명이어도 즉시 감지된다.
   *
   * uptime check 규약(RESEARCH Assumption A7): **degraded 는 HTTP 503 으로 내려야 한다.**
   * 200 으로 내리면서 본문에만 "degraded" 를 적으면 Cloud Monitoring 의 기본 uptime check
   * 는 본문을 보지 않으므로 컨테이너 내부 장애가 영원히 감지되지 않는다.
   *
   * ★ 2026-09-09 변경 (16-21, gap 4) — **이 문단이 15-05 의 계약(「세션이 0건이거나
   * Ready 가 1건 이상이면 ok」)을 대체한다.** 판정의 기준축이 `sessionCount` 에서
   * `everReadyCount` 로 옮겨간다.
   *
   * 판정에서 **「한 번도 Ready 인 적 없는 세션」을 제외**한다. `DMA_HOST` 가 뜨지 않은
   * 환경(D-27 상 로컬 mock)에서는 로그인 사용자가 붙는 즉시 세션이 만들어지고 영원히
   * Ready 가 되지 않는다 — 그것은 relay 의 장애가 아니라 **게이트웨이가 애초에 없는
   * 상태**다. 그 구간을 503 으로 보고하면 uptime 이 상시 적색이 되고, 상시 적색은 곧
   * 알림 무시다. 그러면 진짜 장애도 함께 놓친다.
   *
   * **Ready 였다가 죽은 세션은 여전히 degraded 다.** `DmaSession#hasBeenReady` 래치가
   * 그 구분의 유일한 근거다 — 이것을 지우거나 되돌리면 진짜 게이트웨이 장애 탐지가
   * 함께 죽는다 (T-16-26).
   *
   * `vpn`(회선 실측)은 **바뀌지 않았다.** 접속자 0명일 때 터널이 죽으면 여전히
   * degraded 다 (2026-09-06 변경 유지). 세션 판정 완화가 회선 신호를 가리지 않는다.
   *
   * `sessionCount` 는 **판정에서 빠지고 페이로드에만 남는다**(진단용).
   *
   * ★ 2026-09-09 보강 (16-30 / GC-WR-07) — `hasBeenReady` 는 **프로세스 메모리 래치**다.
   * 게이트웨이 장애 중에 relay 가 재배포·OOM·크래시로 한 번 재시작하면 `everReadyCount`
   * 가 0 으로 초기화되어, 그 뒤로는 사용자가 아무리 붙어도 진짜 장애가 **영원히 `ok`** 로
   * 보고된다. 예전 규칙(`sessionCount > 0 && readyCount === 0` → degraded)이 잡던 사례가
   * 통째로 빠지는 자리다. `vpn` 은 인터페이스 존재만 보므로(터널은 살아 있고 게이트웨이
   * 프로세스만 죽은 경우) 이를 대체하지 못한다.
   *
   * 그래서 「생성 후 `STALE_SESSION_MS` 가 지나도록 한 번도 Ready 가 아닌 세션」
   * (`stalledCount`)을 함께 센다. 부팅 직후의 정상 구간은 그 유예가 흡수하므로 16-21 이
   * 얻은 면제는 그대로이고, 그 시간을 넘긴 미Ready 만 degraded 다.
   *
   * **이 문단은 위 16-21 문단을 되돌리지 않는다.** `everReadyCount === 0` 유예는 유지되고
   * 거기에 **시간 상한**이 붙을 뿐이다. 「Ready 였다가 죽은 세션은 여전히 degraded」와
   * 「`vpn` 은 세션과 독립」 두 문장도 그대로다.
   *
   * ★ 2026-09-09 보강 (16-37 / R2-CR-02) — `stalledCount` 는 **사용자 자격증명 원인을
   * 제외한** 수치다. 자격증명이 거부된 세션(`session_rejected`·`unauthorized`)은 재로그인해도
   * 결과가 같아 `acquire` 가 재생성하지 않고, 탭이 열려 있는 한 `refCount > 0` 이라 유예
   * 소멸도 걸리지 않아 무기한 남는다 — 그것까지 세면 사용자 **한 명**의 잘못된 DMA
   * 비밀번호가 서비스 전체를 영구 503 으로 만든다. 그 세션의 사유는 `/healthz` 가 아니라
   * **그 사용자의 상태 프레임**이 직접 말한다.
   *
   * **판정식(`sessionsOk`)은 바뀌지 않는다.** 이번 변경은 입력값(`stalledCount`)의 정의를
   * 「게이트웨이가 원인일 수 있는 미Ready」로 **좁히는** 것이지 판정을 느슨하게 하는 것이
   * 아니다. 응답 없는 게이트웨이는 `connecting`·`logging_in`·`failed` 로 남아 여전히
   * `stalledCount` 에 들어가므로 GC-WR-07 은 그대로 산다. 제외의 정본 목록은
   * `session-manager.ts` 의 `NO_RETRY_STATES` 한 벌뿐이다 — 여기에 복제하지 않는다.
   *
   * ★ 2026-09-24 보강 (Phase 19 D-04 (b)) — 기록 연결 판정을 **AND 로 더한다.** 기존 vpn·세션
   * 판정을 되돌리지 않는다(`linkUp`·`sessionsOk` 의 정의와 두 필드의 의미는 그대로다 — 503 이어도
   * 본문의 `vpn`·`dma` 는 각자의 사실만 말한다). 관찰자 기록 연결(`journal`)이 **장중**(평일 · KRX 휴장일
   * 아님 · 08:00~20:00 KST — `inTradingWindow`)에 rejected 이거나 live 가 아닌 지 180초 이상이면
   * degraded 503 이다. 장 밖에서는 본문에만 드러낸다(D-13 — 운영 알림은 장중 끊김에만). 관찰자
   * 비활성(disabled — 개발·테스트 전용)은 판정 대상이 아니다. 판정식의 정본은 `journal/status.ts`
   * 의 `journalAlerting` 한 벌이다. 알림 경로는 기존 uptime `gh-radar-relay-healthz` + 정책
   * `gh-radar-relay-down`(끊김 후 알림까지 ≈ 3분 + 5분 창) — relay 로그는 Cloud Logging 에 없으므로
   * 로그 기반 알림을 새로 두지 않는다(RESEARCH Pattern G).
   *
   * ★ 2026-09-29 보강 (quick-260929-c8e) — 추가 게이트웨이 관찰자(`journalGateways`)는 **503 판정에 넣지
   * 않는다.** 판정식(`healthy`)은 한 글자도 바뀌지 않았다. 이유 셋:
   *   1. 교보 터널은 약 4시간마다 재로그인하고 데스크톱 SecuwaySSL 과 상호배제된다 — 그 끊김이 KB
   *      relay-down 알림(`gh-radar-relay-healthz`)을 울리면 알림의 의미가 흐려진다.
   *   2. `deploy-relay.sh` 기동 확인이 `curl -sf` 다 — 장중 추가 게이트웨이 때문에 503 이면 KB 배포가 실패한다.
   *   3. 롤아웃 중 거부(게이트웨이 쪽 비밀 미배치)는 KB 가용성과 무관하다.
   * 상태는 본문 `journalGateways.<키>.alerting` 으로 드러낸다(같은 `journalAlerting` · 같은 `now`).
   *
   * ★ 2026-10-01 보강 (Phase 26 D-02 · D-16) — 시세 전용 공유 연결(`quote`)은 **503 축이다.** 사용자 DMA 세션
   * stalled 와 **같은 등급**으로 `healthy` 에 AND 로 더한다(`quoteOk`). 위 `journalGateways` 를 본문 전용으로 둔 것과
   * 다른 이유: quote 연결에는 **폴백이 없다**(D-03 — 사용자 세션으로 시세를 재구독하지 않는다). 끊기면 **전 사용자의
   * 시세가 함께 멈추는** 단일 장애점이므로 기존 uptime `gh-radar-relay-healthz` 가 정책 변경 없이 그대로 울려야 한다.
   *   - `rejected` · `role_mismatch` 는 설정 오류(관찰자 비밀 · 서버 관문)라 기다려도 풀리지 않는다 — 시각과 무관하게 즉시 503.
   *   - 그 밖 not-live 는 **장중 창**(`inTradingWindow` · KST 평일 · 비휴장 · 08:00~20:00) 안에서 60초
   *     (`QUOTE_ALERT_AFTER_MS`) 를 넘을 때만 503 이다. 장 밖 · 유예 안은 200 이고 본문 `quote` 는 24시간 실린다.
   *   - 그 유예가 `deploy-relay.sh` 의 `curl -sf` 기동 확인과 e2e `waitForRelay` 를 지킨다(RESEARCH Pitfall 7 — 기동 직후
   *     quote 는 `connecting` 이다). 배포는 20:00 이후라 애초에 창 밖이다.
   *   - `disabled`(관찰자 비밀 미설정 — 개발 · 테스트 전용)는 판정 대상이 아니다.
   * 판정식의 정본은 `quote/status.ts` 의 `quoteAlerting` 한 벌이다 — 여기에 복제하지 않는다. 기존 `linkUp` · `sessionsOk`
   * · `journalOk` 의 정의는 그대로다.
   *
   * ★ Phase 29 — brokers 는 uptime 고정 경로용 본문 전용이다. 서버 레지스트리(D-09)로 서버 키가 `KB120` · `KYOBO119` 처럼
   * 바뀌면 `journalGateways.<키>` 를 보는 uptime JSONPath 가 조용히 사라진다(RESEARCH Pitfall 3). 그래서 증권사별 주문 서버
   * 저널의 `alerting` 을 고정 이름 `brokers.KB` · `brokers.KYOBO` 로 함께 싣는다(값 = `{ server, alerting }` · 같은
   * `journalAlerting` · 같은 `now`). **503 판정식(`healthy`)은 한 글자도 바뀌지 않았다** — `journal` 은 KB 주문 서버 저널
   * 그대로 503 축이고, `journalGateways` · `brokers` 는 본문 전용이다. `dmaHost` · `journalGateways` · `brokers` 는 요청마다
   * 부르는 함수라 레지스트리 변경(서버 추가 · 삭제 · 전환)이 재배포 없이 다음 요청부터 보인다.
   *
   * ★ Phase 29-43 — G-1 계좌 지정 서버 · (가) 끄지 못한 전략도 **본문 전용**이다(추가 서버 규율 그대로 · 503 축 불변).
   * 계좌마다 주문 서버를 고를 수 있게 되면(G-1) 「KB 주문 서버 저널」 하나로는 지정 서버들의 저널을 다 못 본다. 그렇다고 지정
   * 서버를 503 축에 넣으면 위 `journalGateways` 를 본문 전용으로 둔 세 이유(교보 터널 재로그인 · `deploy-relay.sh` 의 `curl -sf`
   * · 롤아웃 거부)가 그대로 되살아난다. 그래서 `journal`(503 축) · `brokers.{KB,KYOBO}`(uptime 고정 경로)는 **증권사 기본 주문
   * 서버** 저널 그대로 두고, 지정 서버마다 `{ accounts, alerting, staleAccounts }` 를 `accountOrderServers.<키>` 로 싣는다
   * (같은 `journalAlerting` · 같은 `now` · 파이프라인 없음 = alerting). 옛 서버에 남아 끄지 못한 전략(gh-trade-84 ② (가) —
   * 낡은 잔고로 실주문을 낼 수 있다)은 그 서버 항목의 `staleAccounts` 로 보인다. 둘 다 없으면 키 자체를 생략한다.
   */
  const readInterfaces = deps.networkInterfaces ?? (() => os.networkInterfaces());

  app.get(HEALTH_PATH, (_req, res) => {
    const stats = deps.sessions.stats();
    // 두 신호를 **분리**한다. 회선은 접속자 수와 무관한 사실이고, 세션은 접속자가 있을
    // 때만 의미가 있다. 하나로 합치면 접속자 0명이 회선 장애를 가려 버린다.
    const linkUp = isGatewayLinkUp(deps.dmaHost(), readInterfaces());
    // 「게이트웨이가 애초에 없는 환경」(everReadyCount 0) 은 장애가 아니다.
    // 「Ready 였다가 죽은 세션」(everReadyCount > 0, readyCount 0) 만 장애다 (16-21).
    // 단, 그 면제에는 **시간 상한**이 있다 — 재시작으로 래치가 지워진 진짜 장애가
    // 영원히 초록으로 남지 않도록 `stalledCount` 를 함께 본다 (16-30 / GC-WR-07).
    // `stalledCount` 는 **사용자 자격증명 원인을 제외한** 수치다 — 그 사유는 여기가 아니라
    // 그 사용자의 상태 프레임이 말한다 (16-37 / R2-CR-02). 판정식은 바뀌지 않았다.
    const sessionsOk =
      (stats.everReadyCount === 0 && stats.stalledCount === 0) || stats.readyCount > 0;
    // 기록 연결(Phase 19 D-04 (b)) — 소스가 없으면 판정에서 빠진다. 장 밖이면 알림 대상이 아니다.
    const now = deps.now?.() ?? new Date();
    const journal = deps.journal?.health(now.getTime());
    const journalOk = journal === undefined || !journalAlerting(journal, now);
    // 시세 전용 공유 연결(Phase 26 D-02 · D-16) — 폴백이 없어 503 축이다. 소스가 없으면 판정에서 빠진다.
    const quote = deps.quote?.health(now.getTime());
    const quoteOk = quote === undefined || !quoteAlerting(quote, now);
    const healthy = linkUp && sessionsOk && journalOk && quoteOk;
    // 추가 게이트웨이 — 본문에만 싣는다(판정 밖). 없으면 키도 없다.
    const extra = deps.journalGateways?.() ?? [];
    let journalGateways: Record<string, JournalGatewayHealth> | undefined;
    if (extra.length > 0) {
      journalGateways = {};
      for (const g of extra) {
        const health = g.health(now.getTime());
        journalGateways[g.gateway] = { ...health, alerting: journalAlerting(health, now) };
      }
    }
    // Phase 29 — 증권사별 주문 서버 저널(고정 이름 · 본문 전용). 없으면 키도 없다.
    const brokerList = deps.brokers?.() ?? [];
    let brokers: HealthPayload["brokers"];
    if (brokerList.length > 0) {
      brokers = {};
      for (const b of brokerList) {
        brokers[b.broker] = { server: b.server, alerting: journalAlerting(b.health(now.getTime()), now) };
      }
    }

    // Phase 29-08 — 서버별 admin 연결(본문 전용 · 판정 밖). 없으면 키도 없다.
    const adminList = deps.adminConns?.() ?? [];
    let adminConns: HealthPayload["adminConns"];
    if (adminList.length > 0) {
      adminConns = {};
      for (const a of adminList) {
        const h = a.health();
        adminConns[a.serverKey] = { state: h.state, usersRev: h.usersRev };
      }
    }

    // Phase 29-43 — 계좌 지정 주문 서버 · 끄지 못한 전략(본문 전용 · 판정 밖). 두 원천의 서버 키 합집합이 비면 키도 없다.
    const accountOrderServers = buildAccountOrderServers(
      deps.accountOrderServers?.() ?? [],
      deps.staleStrategies?.(),
      now,
      deps.serverDisabled,
    );

    const payload: HealthPayload = {
      status: healthy ? "ok" : "degraded",
      vpn: linkUp,
      dma: sessionsOk,
      version: deps.appVersion,
      sessionCount: stats.sessionCount,
      everReadyCount: stats.everReadyCount,
      stalledCount: stats.stalledCount,
      ...(journal !== undefined ? { journal } : {}),
      ...(journalGateways !== undefined ? { journalGateways } : {}),
      ...(brokers !== undefined ? { brokers } : {}),
      ...(quote !== undefined ? { quote } : {}),
      ...(adminConns !== undefined ? { adminConns } : {}),
      ...(accountOrderServers !== undefined ? { accountOrderServers } : {}),
      // Phase 45 — 예수금 동기화 계수(본문 전용 · 위 healthy 식 밖 · D-16).
      ...(deps.budgetSync !== undefined ? { budgetSync: deps.budgetSync() } : {}),
    };

    res.status(healthy ? 200 : 503).json(payload);
  });

  // Phase 29-11 — Admin 내부 경로. 관문을 통과한 요청만 닿는다(관문은 이 라우터 앞에 있다).
  if (deps.admin !== undefined) app.use("/internal/admin", deps.admin.router);

  // 404 — 관문을 통과한 요청이 갈 곳이 없는 경우. 주문 경로도 여기로 떨어진다 (D-02).
  app.use((_req, _res, next) => {
    next(new RelayApiError(404, "NOT_FOUND", "Route not found"));
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof RelayApiError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }

    logger.error({ err }, "[order-api] 처리되지 않은 오류");
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        // 프로덕션에서 내부 메시지를 호출자에게 흘리지 않는다 (S-1).
        message: isProd ? "Internal server error" : ((err as Error)?.message ?? "unknown"),
      },
    });
  };
  app.use(errorHandler);

  return app;
}

/**
 * healthz `accountOrderServers` 조립 (Phase 29-43). 지정 계좌가 1건 이상인 서버와 끄지 못한 계좌가 있는 서버의 합집합 — 지정만
 * 있으면 `staleAccounts` 0, 끄지 못한 계좌만 있으면 `accounts` 0 · `alerting` false(지정이 없어 그 서버 저널을 볼 이유가 없다).
 * 합집합이 비면 `undefined` — 키 자체를 싣지 않는다(`{}` 금지). 레지스트리 꺼진 서버(`serverDisabled` 참)는 두 갈래 모두
 * `alerting: false` · `disabled: true`(29-55 GC-13 — 지정은 남지만 그 계좌는 기본 서버로 간다 · 경보 아님).
 */
function buildAccountOrderServers(
  designated: ReadonlyArray<{ serverKey: string; accounts: number; health(nowMs: number): JournalHealth | undefined }>,
  stale: ReadonlyMap<string, number> | undefined,
  now: Date,
  serverDisabled?: (serverKey: string) => boolean,
): Record<string, AccountOrderServerHealth> | undefined {
  const out: Record<string, AccountOrderServerHealth> = {};
  const off = (serverKey: string) => serverDisabled?.(serverKey) === true;
  for (const d of designated) {
    if (d.accounts <= 0) continue;
    if (off(d.serverKey)) {
      out[d.serverKey] = { accounts: d.accounts, alerting: false, staleAccounts: 0, disabled: true };
      continue;
    }
    const health = d.health(now.getTime());
    out[d.serverKey] = {
      accounts: d.accounts,
      alerting: health === undefined || journalAlerting(health, now),
      staleAccounts: 0,
    };
  }
  for (const [serverKey, n] of stale ?? []) {
    if (n <= 0) continue;
    const prev = out[serverKey];
    if (prev !== undefined) out[serverKey] = { ...prev, staleAccounts: n };
    else if (off(serverKey)) out[serverKey] = { accounts: 0, alerting: false, staleAccounts: n, disabled: true };
    else out[serverKey] = { accounts: 0, alerting: false, staleAccounts: n };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
