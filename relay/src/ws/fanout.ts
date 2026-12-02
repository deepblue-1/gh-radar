/**
 * Phase 15 Plan 04 — RELAY-01. 브라우저 wss 표면 (첫 메시지 인증 · 백프레셔 · 팬아웃).
 *
 * **인터넷에 직접 노출되는 유일한 relay 표면**이다(Caddy → 127.0.0.1:8090). 그래서
 * 인증·스키마 검증·백프레셔가 전부 여기 걸린다. `server/src/routes/chat.ts` 의
 * "스트림을 쓰기 전에 인증을 끝낸다 · 정리는 finally" 규율을 wss 로 옮긴 것이다.
 *
 * 연결 수명 (D-11):
 *   1. connection 즉시 5초 authTimer — 만료되면 close(4401, "auth timeout")
 *   2. 첫 메시지가 스키마 위반이거나 `t !== "auth"` → close(4400, "auth required")
 *      **인증 전 sub/unsub 은 무시가 아니라 close 다** — 관대함이 곧 공격 표면이다
 *   3. 토큰 검증 실패 → close(4401, "invalid token")
 *   4. `dma_credentials` 매핑 없음 → **연결은 유지**하고 `{t:"state", s:"unauthorized"}`
 *      1건 전송. 이후 sub 은 구독을 만들지 않고 같은 상태 프레임을 되돌린다 (D-12) —
 *      호가창이 "권한 없음"을 표시해야 하므로 끊지 않는다
 *      Phase 29 (D-02 · D-19) — 운영 원천은 `credentials` 주입구(`createAccessCredentials`)다: 접근 맵(`AppAccess` ·
 *      역할 admin/trader + DMA 연결) → `dma_users` 복호(AAD = dma_user_id). viewer · 승인 대기 · DMA 연결 없음 = 위
 *      unauthorized 갈래, 접근 맵 미적재(`"not_ready"`) = 아래 「조회 실패」 갈래(failed + 1011). 주입이 없으면 종전
 *      `dma_credentials` 조회 그대로다(단위 테스트 하네스)
 *   5. 매핑 있음 → `brokersFor(dmaUserId)` 의 증권사마다 `sessions.acquireFor(userId, broker)` → hub 결선 → **병합 상태
 *      프레임**을 **즉시 1회** 전송. Phase 29-20 (D-18) — 세션은 (유저, 서버) 단위이고 hub 는 세션 소유 키로 결선한다
 *      (RESEARCH Pitfall 9 해소 — 교보 세션 결선이 KB 캐시를 지우지 않는다). `brokersFor` 미주입(단위 테스트)은 `["KB"]`
 *      — 종전 그대로. KB 주문 서버가 없으면(null) `failed` 프레임 + close(1011) — 재접속 가치가 있는 장애다(자격증명 조회
 *      실패와 같은 갈래). KB 밖 증권사 세션이 null 이면 warn 뒤 그 증권사만 건너뛴다(KB 화면은 그대로 선다)
 *      Phase 29-33 (G-1 계좌별 주문 서버) — 운영 결선은 `serversFor(dmaUserId)` 의 (유저, 서버) 대상마다 `sessions.acquireOn` 이다
 *      (증권사 색인 미사용 — 기본 주문 서버가 바뀐 뒤 새 인증은 새 서버). `serversFor` 가 null(지정 첫 적재 전)이면 자격증명 조회
 *      실패와 같은 갈래(failed + 1011 — 지정을 모른 채 기본 서버로 보내지 않는다). KB 대상이 없으면 위 「KB 주문 서버 없음」 갈래.
 *      미주입(단위 하네스)은 종전 `brokersFor` + `acquireFor` 다
 *      병합 상태 프레임 = 세션 전부의 허용 계좌 합집합 + 어느 세션이든 ready 면 ready(아니면 primary 상태 · `#mergedStateFrame`).
 *      세션 1개면 그 세션 프레임 그대로다(「세션 1개짜리 병합」 — 단일 세션 사용자 화면 무변경)
 *      브라우저는 이 프레임을 인증 ACK 로 삼아 구독을 시작한다(15-12 `use-relay-socket`
 *      계약). 이 프레임을 빠뜨리면 브라우저는 영원히 구독하지 않는다
 *   6. 인증 직후 **계좌 스냅샷 + 전략 스냅샷 3프레임**을 그 연결로 내린다 (D-12/D-23/D-37).
 *      브라우저는 이것을 요청하지 않는다 — 구독을 기다리면 아무 종목도 열지 않은 탭이
 *      영원히 빈 잔고·빈 전략 목록을 본다
 *   7. sub(lv full|price · 기본 full) → **전역** 참조계수 +1(level 별 · Phase 26 D-12), q 스냅샷 캐시가 있으면
 *      그 소켓에 즉시 전송 (D-37 — 캐시는 사용자 간 공유다). tape 캐시는 full 만 보낸다. 같은 소켓 재 sub 은
 *      level 갱신(같으면 무시) — price→full 승격은 q 캐시 → tape 캐시 스냅샷을 그 소켓에 준다(quick-261001-dyi). 시세는 hub `"market"` 이벤트 한 경로로 오고 `#keyConns`(키 → 그 키를 잡은 소켓)
 *      색인으로 **그 키를 잡은 소켓에만** 간다 — tape 는 full 소켓만, q 는 full 소켓 + price 플래그가 선 price
 *      소켓(D-06 · `#deliverMarket`). level 정본은 gh-trade 회신 quick-260923-exo · hub 헤더 D-33 아래 level 블록
 *      구독 한도(Phase 26 D-11 전역 2000 · D-15 사용자당 200)에 닿은 새 키는 hub 가 업스트림 송신 전에 거부하고, 그 소켓에만
 *      `{t:"sub.limit", i, x, scope}` 1건을 보낸다 — `conn.keys` · `#keyConns` 에 넣지 않는다(`{t:"msg"}` 재사용 금지).
 *   8. close → authTimer 정리, **그 소켓이 잡은 키만** 해제, 그 소켓이 잡은 서버 키마다 `sessions.release(userId, serverKey)`
 *      (증권사 세션 전부 — 각자 종전 유예)
 *   9. 권한 회수(Phase 29 D-04 · `revokeUser`) — 접근 맵 재적재가 강등 · 허용 해제 · DMA 연결 변경을 찾으면 그 사용자의
 *      **모든** 연결에 `{t:"state", s:"unauthorized"}` 1프레임 → close(1008). 세션은 8 의 `release` 로 종전 유예(5분)에
 *      맡긴다 — 서버 쪽 전략 · 미체결은 건드리지 않는다. 브라우저는 재접속하고, 인증 4 갈래(unauthorized · 연결 유지)에 선다
 *  10. G-1 주문 서버 변경 즉시 재수립 (Phase 29-36 · `resyncChangedUsers` — 사용자 확정 2026-10-10 「즉시 재접속」 이 D-10 「열린
 *      세션은 예전 서버 유지 · 재접속하면 적용 배지」 를 대체 · 29-42 가 `order.server` 송신을 지웠다). 계좌 지정 변경(적재기
 *      `changed`)과 증권사 기본 주문 서버 변경(레지스트리 `changed`) 둘 다 같은 길이다. 연결 중 사용자마다 (원하는 서버 키 집합
 *      = `serversFor` · 계좌 → 소유 세션 서버)를 마지막 동기화 서명과 견주어 달라졌을 때만, 이 순서로 간다(gh-trade-84 ② 추가 확정):
 *        (1) 옮겨지는 계좌(소유 서버가 바뀐 계좌 — 소유자 없음으로 바뀌어도)의 **옛 서버 세션에서** 그 계좌의 활성 전략(상따 ·
 *            VI · 자동매도)을 끈다 — 29-43 `StrategySweeper.sweep`(14 키별 · 11 run:false · 24/21 재조회 확인 · 전체 20초). 확인되지
 *            않으면(timeout · remaining · no-session · not-ready · send-failed · 자격증명 없음) 조용히 넘기지 않는다 — 레지스터
 *            (`StaleStrategyRegister`) · warn 1줄 · 상태 프레임 계좌 `staleStrategies` 셋 다 남기고 (2) 로 간다(라우팅은 이미 DB 지정을
 *            따르므로 되돌릴 수 없고, 재수립을 막으면 「DB 는 KB121 · relay 는 KB120」 으로 더 위험하다).
 *        (2) 그 사용자 DMA 세션을 유예 없이 닫고(`sessions.dropUser`) 그 사용자 wss 를 1012 로 닫는다(`resyncUser`).
 *        (3) 브라우저 자동 재접속(1~3초) · 인증이 새 규칙으로 세션을 다시 열고, 새 세션마다 hub `ready` → 25(account_no "") → 66
 *            스냅샷으로 계좌 상태를 다시 맞춘다(gh-trade-84 ③ — 공백 동안의 51 · 67 은 저널 seq 재생으로 회수).
 *      같은 사용자의 변경이 연달아 오면 사용자별 직렬 체인(`#resyncChain`)이 뒤 변경을 앞 재수립이 끝난 뒤 그때의 서명으로 다시
 *      판정한다 — 진행 중 sweep 의 세션을 뒤 변경이 닫지 않는다. 다른 갈래(백스톱 · 재시도 · sweepMoved)의 진행 중 sweep 도 기다린다
 *      (GC-01 · 29-45 `#userSweepsSettled` — 그 반납이 재접속의 새 세션 참조계수를 깎지 않게). 미체결은 건드리지 않는다(정리는
 *      사용자 몫 — gh-trade-84 ② 추가). 어떤 경로로도 「주문 서버 바뀜」 표식 프레임을 보내지 않는다
 *  11. G-1 (가) 보강 — 연결 유무 · 재시작 · 재시도 (Phase 29-44 · gh-trade-84 ②(가) 「세션은 연결 0 이어도 전략이 남아 옛 서버가 실주문을
 *      낼 수 있다」). 10 은 연결 중 사용자만 본다. 세 갈래를 더한다 — 셋 다 같은 `sweeper.sweep` · 같은 레지스터 · 같은 상태 프레임이다:
 *        (a) `sweepMoved(moves)` — index 의 `EffectiveOwnerTracker` 가 지정 · 레지스트리 · 87 변경마다 전 사용자 유효 주문 서버를 diff 해
 *            준 move 로, 브라우저를 닫아 둔 사용자까지 옛 서버 전략을 끈다(DMA id → `userIdOf` → 자격증명 · 세션이 없으면 sweeper 가
 *            옛 서버에만 임시 로그인 → release · 새 주문 서버 세션은 열지 않는다). 지금 그 계좌의 유효 서버인 서버는 끄지 않는다.
 *        (b) 로그인 백스톱(`#backstopSweep`) — wss 인증이 세션을 연 뒤 병행으로, 등록은 됐지만 주문 서버가 아닌 (서버, 계좌)를 끈다
 *            (relay 재시작 · 놓친 이벤트 수렴). 확인 기록(`#confirmedOwner` — 확인 당시 소유 서버)이 있고 소유 서버가 그 뒤 그대로면
 *            0회 — 매 탭마다 반복하지 않는다. 확인 기록은 relay 프로세스 수명 동안 남는다 — 끈 뒤 클라(OCX)에서 다시 켠 옛 서버 전략은
 *            relay 재시작 · 그 계좌 소유 서버 변경 전까지 다시 끄지 않는다(GC-11 · TTL 없음). 레지스터 미확인 키는 (c) 몫이라 건너뛴다
 *            (상한을 넘겨 (c) 가 멈춘 키만 그 로그인에서 1회).
 *        (c) 60초 재시도(`startStaleRetry` · `STALE_STRATEGY_RETRY_MS`) — 레지스터 미확인 항목을 다시 끈다. 성공 → 확인 · 연결 중이면
 *            상태 프레임 재송신. 그 계좌의 유효 서버가 다시 그 서버면(되돌아옴) 끄지 않고 해제(`#clearIfOwner` — (a) 의 move `to` 도 같다).
 *            (29-52 GC-09) 항목마다 지수 backoff(60초 → 최대 30분 · `staleRetryDelayMs`) · 12회 상한(`STALE_RETRY_MAX_ATTEMPTS` — 넘기면
 *            자동 재시도만 멈추고 경고는 남김) · 해소 불가(자격증명 unauthorized · dma-changed · 어느 매핑에도 없는 계좌 · 레지스트리에
 *            없는 서버) 항목은 지우고 info 1줄.
 *      같은 (사용자, 서버)의 sweep 은 한 번에 하나다 — 10 · (a) · (b) · (c) 가 (사용자, 서버) 레인(`#sweepLanes` · 29-45 GC-04)을 함께
 *      쓴다. 진행 중 계좌를 다시 요청하면 그 sweep 을 기다리고, 다른 계좌는 다음 sweep 1회에 합친다(재시도 · 백스톱은 레인 소속 계좌를
 *      건너뛴다). 그래서 한 세션에 sweeper 의 미해결 21 은 늘 하나다. sweeper 는 쥔 세션을 hub 세션 대여(29-49 — sweep 옵션
 *      `lend`)로 빌려, 그 동안 hub 가 같은 세션의 21 을 미루고 sweeper 의 빈 61 · 65 를 귀속 · 「전부 정지」 팬아웃하지 않게 한다. 미체결 취소 · 정리 프레임은 어느 갈래도 보내지 않는다. 로그에 DMA id · 계좌번호를 싣지 않는다
 *
 * 결정 근거:
 *   T-15-02  **사용자 데이터**(계좌 · 주문 · 전략 · 83)의 팬아웃 대상은 `Map<userId, …>` 로만 고른다(`#deliver`).
 *            사용자 데이터에 **전역 브로드캐스트 함수를 만들지 않는 것**이 타인 체결·잔고 유출의 구조적 방어다.
 *            공개 시세(q · tape · 85 limit.feature)는 키 구독자 색인(`#keyConns` → `#deliverMarket`)으로 간다 — 계좌
 *            필터가 없는 이유는 공개 시세라서이고, hub `HubMarketEvent.msg` 타입이 `RelayQuote | RelayTape |
 *            RelayLimitFeatureMsg`(28-01 — 계좌 · 주문자 없는 공개 시세 파생값)로 좁혀져 있어 사용자
 *            데이터가 이 경로를 탈 수 없다(Phase 26 T-26-01). 자격증명 미등록 소켓(D-09)은 sub 단계에서 막혀
 *            색인에 들어가지 않는다.
 *   T-15-04  토큰은 첫 메시지 본문 전용이다. URL·쿼리스트링에 절대 싣지 않는다 —
 *            Caddy 액세스 로그·브라우저 히스토리에 그대로 남는다. 로그에도 넣지 않는다.
 *   T-15-08  `bufferedAmount` 임계 초과가 연속 3회면 **그 연결만** terminate.
 *            `maxPayload` 64KB + perMessageDeflate 메모리 튜닝이 같은 방향의 방어다.
 *   D-32     DMA 수신 경로에서 동기 블로킹을 하지 않는다. 팬아웃은 동기 write 뿐이고
 *            느린 소켓은 기다리지 않고 버린다 — 기다리면 게이트웨이 송신 큐가 차서
 *            서버가 우리 연결을 끊는다.
 *   D-35     perMessageDeflate 는 기본값 `true` 를 쓰지 않는다. `ws` README 가 Linux 에서의
 *            메모리 단편화를 명시적으로 경고하고, 이 프로세스는 e2-micro(1GB) 위에서 돈다.
 *   D-36     세션 상태와 `ServerMessage(54)` 는 상태 프레임/`{t:"msg"}` 로 그대로 흘린다.
 *   D-02     주문(`order.new`/`order.cancel`)도 **이 소켓으로** 받는다. 세션을 쥔 프로세스가
 *            상관도 쥔다 — 요청/응답 상관(`rid`)은 주문만 하고, 그 구현은 `order-handler.ts` 다.
 *   D-01     전략 4종(`lc.set`/`vi.set`/`vi.confirm`/`strategies.disable`)을 **이 소켓으로**
 *            받아 그 사용자의 DMA 세션으로 보낸다. 「누가 무엇을 보낼 수 있는가」의 게이트가
 *            여기다 — 통과한 바이트는 실계좌 전략 등록이 된다.
 *            빈 키 `strategies.disable`(전부 정지)은 primary 증권사 세션 전부로 가고 세션별 65 를 hub 가 1건으로 모은다(N-01 · 29-54).
 *   T-16-01  전략의 `accountNo` 는 **`session.allowedAccounts` 하나만** 근거로 대조한다.
 *            상태 프레임의 계좌 사본이나 인바운드 바디를 믿으면 IDOR 이 그대로 열린다.
 *   T-16-06  전략·주문 인바운드는 server 의 `apiRateLimiter` 를 **우회하는 새 경로**다.
 *            연결당 초당 상한(토큰 버킷)을 relay 가 직접 갖는다.
 *   D-03     저널 행(`journal.rows`)은 **계좌 권한 사용자별 부분집합으로만** 전달한다
 *            (`deliverJournalRows` · T-19-02). `#broadcastNxtSnap` 과 달리 사용자 데이터라 전 사용자
 *            순회는 하되 **사용자마다** `accountsOf(entry.dmaUserId)` 로 거른 부분집합을 `#deliver(userId)`
 *            로만 보낸다 — 걸러지지 않은 원본 배열을 보내는 경로는 없다. 같은 DMA 계정을 공유하는
 *            사용자는 모두 받고, 매핑 밖·자격증명 미등록 사용자는 0 프레임이다.
 *   sas      서버 경로(`ExtraGatewayRoute`) 행 · 전략 이벤트는 **경로의 신원 원천**(`ExtraGatewayRoute.identities`)으로만
 *            라우팅한다(quick-260929-sas). Phase 29 부터 운영 결선(`index.ts`)은 **모든 서버**(KB 주문 서버 포함)를 이 경로로
 *            보내고 신원 원천은 `AppAccess` 하나다(「DMA id 는 모든 서버에 같은 문자열」). 경로 없는 주 게이트웨이 갈래
 *            (`entry.dmaUserId`)는 단위 테스트 하네스를 위해 남는다.
 *   P25      전략 이벤트(`journal.events`)도 같은 결로 사용자별 부분집합만 보낸다(`deliverStrategyEvents`) —
 *            주문 이벤트는 계좌 필터, 시세 이벤트(kind 1·2)는 그 게이트웨이 매핑을 가진 사용자 전원. 시세 판정은
 *            **kind 로만** 한다(빈 계좌번호로 하지 않는다 · T-25-01).
 *
 * 하지 않는 것:
 *   - 전략 요청의 결과를 기다리지 않는다. 반영은 60/61/64/65 에코로 오고 Hub 가
 *     `#deliver(userId)` 로 그 사용자의 전 연결에 팬아웃한다 (D-11/D-12). 요청/응답
 *     상관(`rid`)은 주문만 한다.
 *   - 주문 상관을 **여기서** 하지 않는다. `order.new`/`order.cancel` 은 같은 자리에서 갈라
 *     `ws/order-handler.ts` 로 위임한다 (D-02) — 5초 상관은 그쪽 몫이고 이 파일은 전송(`#send`)만
 *     빌려 준다. 기록은 관찰자 기록기(Phase 19 D-01)의 몫이다 — 사용자 세션 경로는 DB 에 쓰지 않는다.
 *   - 구독 상태를 소유하지 않는다. 참조계수·캐시의 정본은 `SubscriptionHub` 다.
 *   - 자격증명을 캐시하지 않는다. 매 인증마다 조회한다 — 등록 해제가 즉시 반영돼야 한다.
 */
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { RawData } from "ws";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LC_AMOUNT_PAIRS, RELAY_WS_CLOSE, VI_DEFAULT_MIN_MCAP_EOK, isMarketStrategyEvent } from "@gh-radar/shared";
import type {
  JournalOrderRow,
  LcAmountKey,
  OrderMarket,
  RelayExchange,
  RelayAccount,
  RelayAutoSellCmdMsg,
  RelayInbound,
  RelayLcArmMsg,
  RelayNxtSnapMsg,
  RelayAccumPricesMsg,
  RelayJournalStateMsg,
  RelayOutbound,
  RelayQuoteStateMsg,
  RelayServerMsg,
  RelayStateMsg,
  RelaySubLevel,
  RelayViTrigger,
  StrategyEventRow,
} from "@gh-radar/shared";

import { logger } from "../logger.js";
import { verifyToken } from "../auth/verify-token.js";
import { getDmaCredentials } from "../store/credentials.js";
import { safePgError } from "../store/pg-error.js";
import type { HubMarketEvent, HubSession, SubscriptionHub } from "../hub/subscription-hub.js";
import type { DmaSession } from "../dma/session.js";
import type { DmaCredentials, SessionTarget } from "../dma/session-manager.js";
import type {
  StaleStrategyEntry,
  StaleStrategyRegister,
  StrategySweepFailReason,
  StrategySweepOptions,
  StrategySweeper,
} from "../dma/strategy-sweeper.js";
import { STALE_RETRY_MAX_ATTEMPTS, isActiveLimitChaser, staleRetryDelayMs } from "../dma/strategy-sweeper.js";
import type { EffectiveOwnerTracker, OwnerMove, OwnerSnapshotEntry } from "../dma/effective-owner-tracker.js";
import type { DmaBroker } from "../registry/registry.js";
import {
  OrderBuildError,
  buildArmLatchReq,
  buildAutoSellCommandReq,
  buildConfirmVIOrderReq,
  buildDisableStrategiesReq,
  buildSetLimitChaserReq,
  buildSetUserSettingsReq,
  buildSetVITriggerReq,
  maskAccountNo,
  strategyKey,
  type ArmLatchMsgType,
  type AutoSellActionWire,
  type LcSetCfg,
} from "../dma/envelope.js";
import { lcChangeMaskOf } from "../dma/lc-change-mask.js";
import { MSG } from "../dma/msg-type.js";
import {
  encode,
  isRelayExchange,
  isValidAccountNo,
  isValidIsin,
  buy3CfgOf,
  LC_LEGACY_ARM_REJECT_TEXT,
  LC_LEGACY_SET_REJECT_TEXT,
  USER_SETTINGS_FLOOR_UNKNOWN_TEXT,
  USER_SETTINGS_SERVER_GONE_TEXT,
  parseInbound,
  type RelayInboundWire,
  withNeutralBuy3,
} from "./protocol.js";
import { createOrderHandler, type OrderHandler } from "./order-handler.js";
import type { SymbolLookup } from "../store/symbols.js";
import type { ExtraGatewayRoute, JournalAccessView } from "../journal/types.js";

// ============================================================
// 상수 정본
// ============================================================

/** 업그레이드 후 첫 메시지(`{t:"auth"}`) 대기 상한(ms) (D-11). */
export const AUTH_TIMEOUT_MS = 5_000;

/** ws ping/pong 하트비트 주기(ms). pong 이 없으면 다음 주기에 terminate 한다. */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** 프레임 1건 상한(byte). 인바운드는 최대 수백 바이트라 64KB 면 충분히 관대하다. */
export const MAX_PAYLOAD_BYTES = 64 * 1024;

/** 송신 대기 바이트 임계. 초과가 연속되면 그 연결을 버린다 (T-15-08). */
export const BACKPRESSURE_LIMIT_BYTES = 1024 * 1024;

/** 임계 초과를 몇 번 연속 봐야 연결을 끊는가. 순간 스파이크로 끊지 않기 위한 여유다. */
export const BACKPRESSURE_STRIKES = 3;

/** 업그레이드를 받아들이는 경로. 브라우저(`relay-url.ts`)가 쓰는 값과 같아야 한다. */
export const DEFAULT_WS_PATH = "/ws";

/**
 * 인증된 연결 1개가 보낼 수 있는 **초당 인바운드 프레임 수** (T-16-06).
 *
 * 재량 상한이다. 사람의 조작(구독 전환·전략 저장·주문)이 초당 10건을 넘을 이유가 없고,
 * 넘는다면 그것은 폭주하는 클라이언트다. 전략·주문은 server 의 `apiRateLimiter` 를 타지
 * 않으므로 여기가 유일한 상한이다 — 상수로 내보내 테스트가 값을 참조한다.
 */
export const INBOUND_RATE_LIMIT_PER_SEC = 10;

/** 토큰 버킷 용량 = 초당 상한. 순간 버스트도 같은 값으로 묶는다. */
export const INBOUND_RATE_BURST = INBOUND_RATE_LIMIT_PER_SEC;

/**
 * relay 가 만든 거부 통지의 `src` 값.
 *
 * 게이트웨이의 `ServerMessage(54)` 와 **같은 슬롯**(`{t:"msg"}`)을 쓰되 발신자를 가른다 —
 * 브라우저의 VI 주인 판정이 `src === "Account" ∧ i === ""` 이라(Pitfall 9), 게이트웨이 값을
 * 흉내 내면 relay 의 거부가 VI 통지로 오독된다.
 */
export const RELAY_MSG_SOURCE = "Relay";

/**
 * `lc.arm` 의 래치 → 게이트웨이 msg_type (D-04).
 *
 * **상수 객체 하나**로 둔다 — 분기 안에 if 사슬을 만들면 늘어날 때 갈린다.
 * 키 집합이 계약(`RelayLcArmMsg["latch"]` = `"sell" | "cancel"`)과 같아야 하므로 `Record` 로
 * 못박는다: 계약에 래치가 생기면 **여기가 먼저 컴파일 에러**다. 매수 진입 래치(38)는 Phase 24 에서
 * 폐기 · 번호 봉인 — 구 탭의 `"buy"` 는 `lc.arm` 분기가 거부 프레임으로 먼저 끝낸다.
 */
const ARM_LATCH_MSG_TYPE: Record<RelayLcArmMsg["latch"], ArmLatchMsgType> = {
  sell: MSG.ArmSellLatchReq,
  cancel: MSG.ArmCancelLatchReq,
};

/**
 * `autosell.cmd` 의 동작 → 41 `AutoSellCommandReq.action` 와이어 값 (Phase 27 — gh-trade `limit-chaser.md` §9-3 「명령 41」).
 *
 * `ARM_LATCH_MSG_TYPE` 과 같은 이유로 **상수 객체 하나**다 — 키 집합을 계약(`RelayAutoSellCmdMsg["action"]`)에 `Record` 로
 * 못박아, 계약에 동작이 생기면 여기가 먼저 컴파일 에러다. 브라우저는 와이어 숫자를 모른다.
 */
const AUTO_SELL_ACTION_WIRE = { start: 1, stop: 2 } as const satisfies Record<
  RelayAutoSellCmdMsg["action"],
  AutoSellActionWire
>;

/** relay 가 받은 `lc.arm` 프레임 — `latch` 에 구 탭 관용 `"buy"` 가 남아 있다. */
type LcArmWire = Extract<RelayInboundWire, { t: "lc.arm" }>;

/**
 * 인증 직후 VI 설정 스냅샷을 내리는 거래소 (17-05 / D-06).
 *
 * VI 전략은 서버가 **거래소별 1건**으로 관리하므로 브라우저도 두 칸을 받아야 한다. Hub 의
 * Ready 프리페치가 조회하는 거래소 집합과 같아야 한다 — 조회하지 않는 거래소는 영원히
 * `undefined`(모름)라 여기서도 나가지 않는다.
 */
const VI_SNAPSHOT_EXCHANGES: readonly RelayExchange[] = ["KRX", "NXT"];

/**
 * **전략 철거(삭제) 요청의 최종 시장 폴백** (GC-WR-04 / T-16-55).
 *
 * 등록·수정에서는 이 값을 절대 쓰지 않는다 — 기본값 `"K"` 로 메우면 코스닥 전략이 코스피로
 * 등록되고 그 오차가 반복 발주로 재생산된다(T-16-42). 삭제만 다른 이유는 **전략 키에 시장이
 * 없기 때문**이다: `strategyKey()` = `${isin}:${accountNo}:${exchange}` 이고 게이트웨이의
 * `LimitChaser::MakeKey` 도 동형이라, 철거 요청의 `market` 은 **무엇을 지울지에 관여하지
 * 않는다**. 그래서 「지어낸 값이 잘못된 대상을 지운다」는 위험이 구조적으로 없다.
 *
 * ★ 이 폴백이 쓰이는 경로는 **반드시 `logger.error` 를 남긴다**(무로그 fail-safe 금지 / S-5).
 *   조용히 메우면 「마스터가 안 떠 있다」는 운영 신호가 사라진다.
 */
const TEARDOWN_MARKET_FALLBACK: OrderMarket = "K";

/**
 * `ws` README 권고 기반 압축 튜닝 (D-35).
 *
 * 기본값 `true` 를 쓰지 않는 이유는 README 가 "increased concurrency, especially on Linux,
 * can lead to catastrophic memory fragmentation" 를 경고하기 때문이다. windowBits 는
 * 1 줄일 때마다 메모리가 절반이고, noContextTakeover 는 연결당 컨텍스트를 유지하지 않는다
 * (압축률은 소폭 떨어지지만 1GB VM 에서는 그 편이 옳다).
 */
const PERMESSAGE_DEFLATE = {
  threshold: 1024,
  concurrencyLimit: 4,
  serverNoContextTakeover: true,
  clientNoContextTakeover: true,
  serverMaxWindowBits: 12,
  zlibDeflateOptions: { level: 3, memLevel: 7 },
} as const;

// ============================================================
// 의존성 계약
// ============================================================

/** `SessionManager` 중 wss 가 쓰는 부분만. 테스트가 스텁을 넣을 수 있게 좁혀 둔다. */
export interface FanoutSessions {
  /** 그 사용자 · 증권사 세션을 얻는다(29-16). 그 증권사 주문 서버가 없으면 null. */
  acquireFor(userId: string, broker: string, creds: DmaCredentials): DmaSession | null;
  /**
   * 그 사용자 · **그 서버** 세션을 얻는다(29-33 G-1 — (유저, 서버) 키만). `serversFor` 와 함께 운영 결선이 쓴다. 선택이다 —
   * 기존 단위 하네스 스텁은 `acquireFor` 만 둔다(그때는 종전 경로).
   */
  acquireOn?(userId: string, target: SessionTarget, creds: DmaCredentials): DmaSession;
  release(userId: string, serverKey: string): void;
  /**
   * 전략(그리고 16-08 의 주문) 인바운드가 쓰는 세션 조회 — 계좌가 있는 명령은 `forAccount`, 사용자 단위 명령은
   * `primaryOf`(선호 서버(KB 기본 주문 서버) → 첫 KB → 첫 세션 · D-18 · 29-35).
   *
   * `acquireFor` 와 갈라 두는 이유: **여기서 대신 로그인하지 않는다** (D-15). 세션이 없다는 것은
   * 「호가창을 아직 열지 않았다」이고, 그 상태의 전략 요청은 만들어 주는 것이 아니라 거부다.
   */
  forAccount(userId: string, accountNo: string): DmaSession | undefined;
  primaryOf(userId: string): DmaSession | undefined;
  /**
   * 그 사용자 세션 전부를 유예 없이 닫고 지운다 (Phase 29-36 — 주문 서버 변경 재수립). 선택이다 — 기존 단위 하네스 스텁은 두지
   * 않는다(그때 재수립은 연결 close 뒤 종전 release · 유예).
   */
  dropUser?(userId: string, reason: string): number;
}

/**
 * NXT 거래가능 ISIN 집합 원천의 최소 표면(quick-260923-pq2). `HubSymbolMasterFeed` 선례처럼
 * 구조적 타입이다 — `GatewaySymbolMaster` 가 그대로 만족하고, 테스트는 스텁을 넣는다.
 * `nxtTradableIsins()` 의 `null` 은 「아직 모른다(57 미적재)」다.
 */
export type NxtTradableFeed = {
  nxtTradableIsins(): readonly string[] | null;
  on(event: "updated", listener: () => void): unknown;
  off(event: "updated", listener: () => void): unknown;
};

export type WsFanoutDeps = {
  /**
   * HTTP 서버와 포트를 공유한다(`noServer` + `handleUpgrade`).
   *
   * **선택이다.** 주면 생성자가 `upgrade` 리스너를 스스로 붙인다(테스트 편의 — 15-04
   * 하네스가 쓰는 경로). 주지 않으면 호출자가 `handleUpgrade()` 를 직접 결선해야 한다.
   *
   * `index.ts`(15-05)는 **주지 않는 쪽**을 쓴다: 8090 서버는 업그레이드만 받는 게 아니라
   * Caddy 가 넘기는 평문 HTTP 요청에도 응답해야 하므로 `request` 핸들러를 함께 소유한다.
   * 한 포트의 라우팅 결정을 두 모듈이 나눠 갖지 않도록 부팅 결선이 전부 쥔다.
   */
  server?: HttpServer;
  /** 토큰 검증 + `dma_credentials` 조회를 겸하는 서비스롤 클라이언트. */
  supabase: SupabaseClient;
  sessions: FanoutSessions;
  hub: SubscriptionHub;
  /** base64 32B AES-256-GCM 키 (`DMA_CRED_KEY`). */
  credKey: string;
  /**
   * 자격증명 공급자 (Phase 29 · D-02 · D-19 — `createAccessCredentials`). 주면 wss 인증이 이것만 쓴다:
   * `null` = 권한 없음(unauthorized · 연결 유지) · `"not_ready"` = 접근 맵 미적재(조회 실패 갈래 — failed + 1011) ·
   * throw = 조회 · 복호 실패(같은 갈래). **주지 않으면 종전 `dma_credentials` 조회**(`getDmaCredentials` · AAD = user_id)다 —
   * 기존 단위 테스트 하네스가 그 스텁에 기대고 있어 기본값을 바꾸지 않는다. 운영 결선(`index.ts`)은 늘 주입한다.
   */
  credentials?: (userId: string) => Promise<DmaCredentials | null | "not_ready">;
  /**
   * 그 DMA id 로 세션을 열 증권사 목록 (Phase 29-20 · D-18). 인증마다 부른다 — 증권사마다 `acquireFor` 후 hub 에 결선한다.
   * **주지 않으면 `["KB"]`**(종전 단일 세션 · 기존 단위 테스트 하네스). 운영 결선(`index.ts`)은 KB 늘 + 교보 주문 서버 저널
   * 매핑에 그 DMA id 계좌가 있을 때만 교보(RESEARCH Pattern 5 — 서버에 없는 유저로 로그인 거부 루프를 만들지 않는다).
   * 인자 DMA id 는 로그에 싣지 않는다(D-19).
   */
  brokersFor?: (dmaUserId: string) => readonly DmaBroker[];
  /**
   * 그 DMA id 로 열 (유저, 서버) 세션 대상 (Phase 29-33 G-1 — 계좌별 주문 서버). 주면(그리고 `sessions.acquireOn` 이 있으면)
   * 인증 · `refreshUserSessions` 가 `brokersFor` 대신 이 대상마다 `acquireOn` 한다. null = 지정 첫 적재 전 — 인증은 자격증명
   * 조회 실패와 같은 갈래(failed + 1011). 운영 결선(`index.ts`)은 늘 주입한다. 인자 DMA id 는 로그에 싣지 않는다(D-19).
   */
  serversFor?: (dmaUserId: string) => readonly SessionTarget[] | null;
  /** 업그레이드 경로. 기본 `/ws`. */
  path?: string;
  /** 첫 메시지 대기 상한(ms). 기본 `AUTH_TIMEOUT_MS`. */
  authTimeoutMs?: number;
  /** 하트비트 주기(ms). 기본 `HEARTBEAT_INTERVAL_MS`. */
  heartbeatMs?: number;
  /** 백프레셔 임계(byte). 기본 `BACKPRESSURE_LIMIT_BYTES`. */
  backpressureLimitBytes?: number;
  /**
   * ISIN → 단축코드·시장 (D-28). 브라우저가 보내지 않는 두 값을 여기서 푼다.
   * **이것 하나로 주문 분기가 열린다** — Phase 19 D-01 로 기록 창구가 사라져 주문 결선의 조건은
   * 종목맵뿐이다.
   */
  symbols?: SymbolLookup;
  /** 첫 주문 통보 대기 상한(ms). 테스트가 줄여 쓴다. */
  orderTimeoutMs?: number;
  /**
   * NXT 거래가능 ISIN 집합 원천(quick-260923-pq2). 없으면 `nxt.snap` 을 내리지 않고
   * 브라우저는 둘 다 그린다.
   */
  nxtTradable?: NxtTradableFeed;
  /**
   * 저널 계좌 매핑(Phase 19 D-06 — 관찰자 로그인 스냅샷). `deliverJournalRows` 의 라우팅 원천이다.
   * 없으면 저널 행을 아무에게도 보내지 않는다(warn 1회).
   */
  journalAccess?: JournalAccessView;
  /**
   * 기록 연결 상태 원천(Phase 19 D-04 (a) — `JournalStatus`). 인증 직후 스냅샷 1프레임의 출처다.
   * 없거나 `frame()` 이 null(관찰자 비활성 · 아직 판정 전)이면 보내지 않는다 — 브라우저는 부재를
   * 「표식 없음」 으로 읽는다.
   */
  journalState?: { frame(): RelayJournalStateMsg | null };
  /**
   * 시세 전용 공유 연결 상태 원천(Phase 26 D-01 — `QuoteStatus`). 인증 직후 `quote.state` 스냅샷 1프레임의 출처다.
   * 없거나 `frame()` 이 null(quote 연결 disabled · 아직 판정 전)이면 보내지 않는다 — `journalState` 와 같은 규율이다.
   */
  quoteState?: { frame(): RelayQuoteStateMsg | null };
  /**
   * 옛 주문 서버 전략 끄기 (Phase 29-36 G-1 (가) · 29-43 `StrategySweeper`). 주문 서버 변경 재수립(`resyncChangedUsers`)이 세션을
   * 닫기 **전에** 옮겨지는 계좌의 옛 서버 세션에서 부른다. 미주입 = 끄기 생략(단위 하네스 종전 규율) — 운영 index 는 반드시 주입한다.
   */
  sweeper?: Pick<StrategySweeper, "sweep"> & Partial<Pick<StrategySweeper, "knowsServer">>;
  /** 끄지 못한(미확인) 계좌 레지스터 (Phase 29-36 · 29-43). 상태 프레임 계좌 `staleStrategies` 의 원천이기도 하다. */
  staleStrategies?: StaleStrategyRegister;
  /**
   * 시계 (29-52 GC-09) — 미확인 기록 시각 · 재시도 backoff 판정. 미주입 = `Date.now`(운영). 하네스는 가짜 타이머 시계를 준다.
   */
  now?: () => number;
  /**
   * DMA id → 웹 user id (Phase 29-44 · `AppAccess.userIdOf`). 연결 없는 사용자의 옛 서버 전략 끄기(`sweepMoved`)가 자격증명 ·
   * 레지스터 키를 찾는 원천. 미주입 = `sweepMoved` 는 아무 사용자도 찾지 못한다(warn).
   */
  userIdOf?: (dmaUserId: string) => string | undefined;
  /**
   * 전 사용자 유효 주문 서버의 지금 값 (Phase 29-44 · `EffectiveOwnerTracker.snapshotOf`). `sweepMoved` 가 「지금 주문 서버인 서버는
   * 끄지 않는다」 를 다시 확인하는 원천. 미주입 = 그 재확인 없음(단위 하네스).
   */
  owners?: Pick<EffectiveOwnerTracker, "snapshotOf">;
};

/** `/healthz` 용 요약. 식별자를 담지 않는다. */
export type WsFanoutStats = {
  connectionCount: number;
  authedUserCount: number;
};

/** 계좌의 소유 세션 서버 (29-36 서명 원소). */
type AccountOwner = { serverKey: string; broker: string };

/**
 * 사용자의 마지막 동기화 서명 (Phase 29-36). `servers` = 그때 연 (유저, 서버) 대상 키(정렬 · 쉼표) · `owners` = 계좌 → 소유 세션
 * 서버. 소유 계좌는 **처음 본 값만** 기록한다(재수립 · 연결 소멸 때만 지운다) — 지정 변경이 이벤트보다 먼저 사본에 반영돼도 옮겨짐을
 * 삼키지 않게.
 */
type UserSignature = { servers: string; owners: Map<string, AccountOwner> };

/** 지금 서명 — 계좌를 선언한 세션이 있는지(`known`)도 함께. 선언 목록에서 빠진 계좌는 옮겨짐이 아니다. */
type CurrentSignature = UserSignature & { known: Set<string> };

/**
 * 이번 재수립으로 서버가 바뀐 계좌 → 옛 서버 키 (29-36 · 상태 프레임 계좌 `movedFrom`). `sessions` = 재수립 뒤 처음 결선된 그 사용자
 * 세션들(첫 결선 전 null) — 결선 때 그중 하나도 남아 있지 않으면(유예 만료로 전부 소멸 → 새 로그인) 지운다.
 */
type MovedFrom = { accounts: Map<string, string>; sessions: WeakSet<DmaSession> | null };

/** 소유 서버가 바뀐 계좌 1건 (29-36). `to` undefined = 지금 그 계좌를 소유한 세션이 없다(새 서버 세션 전 · 지정 서버 매핑 미반영). */
type OrderServerMove = { accountNo: string; broker: string; from: string; to: string | undefined };

/** 권한 회수 close 코드 — RFC 6455 `1008 policy violation`. 브라우저는 재시도(재접속)하고 인증에서 unauthorized 를 받는다. */
export const WS_CLOSE_ACCESS_REVOKED = 1008;

/**
 * 주문 서버 변경 재수립 close 코드 — RFC 6455 `1012 service restart` (Phase 29-36 G-1). 브라우저는 1~3초 안에 재접속하고 재인증이
 * 새 규칙(계좌별 유효 주문 서버)으로 세션을 다시 연다.
 */
export const WS_CLOSE_ORDER_SERVER_CHANGED = 1012;

/**
 * 끄지 못한(미확인) 옛 서버 전략 재시도 주기 (Phase 29-44). 레지스터의 미확인 항목을 이 주기로 다시 끈다 — 성공하면 확인 · 연결 중이면
 * 상태 프레임 재송신. sweep 전체 시한(20초 · 29-43)보다 길어 한 틱의 sweep 이 다음 틱과 겹치지 않는다(겹쳐도 진행 중 키는 건너뛴다).
 */
export const STALE_STRATEGY_RETRY_MS = 60_000;

/**
 * 재수립 전 그 사용자의 진행 중 sweep 을 다시 모으는 최대 바퀴 (29-45 GC-01 · `#userSweepsSettled`). 기다리는 사이 다른 갈래가 새 sweep 을
 * 붙일 수 있어 한 번으로 끝내지 않는다 — 바퀴를 넘기면 warn 1줄로 재수립을 진행한다.
 */
const USER_SWEEP_SETTLE_ROUNDS = 3;

/**
 * sweep 레인 키 (29-45 GC-04) — (사용자, 서버). 같은 세션의 미해결 21 은 sweeper 몫 하나다(빈 61 귀속 전제 — 레인이 그 세션 sweep 을
 * 직렬화한다 · hub FIFO 쪽은 29-49).
 */
function sweepLaneKey(userId: string, serverKey: string): string {
  return `${userId}|${serverKey}`;
}

/** 레인의 다음 sweep (29-45) — 진행 중 sweep 이 끝난 뒤 시작한다. 계좌는 시작 시점까지 붙은 것 전부 · 자격증명은 마지막 요청 값. */
type SweepNext = {
  accounts: Set<string>;
  run: Promise<void>;
  creds: DmaCredentials;
  broker: string;
};

/** (사용자, 서버) sweep 레인 (29-45 GC-04). */
type SweepLane = {
  current: Promise<void>;
  currentAccounts: Set<string>;
  next: SweepNext | null;
};

/** sweep 확인 기록 키 (29-44) — (사용자, 서버, 계좌). 레지스터 키와 같은 모양이다. */
function sweepKey(userId: string, serverKey: string, accountNo: string): string {
  return `${userId}|${serverKey}|${accountNo}`;
}

/** 스냅샷에서 계좌번호로 항목을 찾는다 (29-44 재시도 — 레지스터 항목에는 증권사가 없다 · 계좌번호는 증권사를 가로질러 유일 · 29-20 가정). */
function snapshotEntryOf(
  snap: ReadonlyMap<string, OwnerSnapshotEntry> | undefined,
  accountNo: string,
): OwnerSnapshotEntry | undefined {
  if (snap === undefined) return undefined;
  for (const e of snap.values()) if (e.accountNo === accountNo) return e;
  return undefined;
}

/** 키별 목록에 하나 더한다 (29-52 GC-09 — 해소 불가 항목을 서버 키별로 모은다). */
function pushTo(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

/** 브라우저 소켓 1개의 상태. */
type Conn = {
  ws: WebSocket;
  /** 인증 전에는 null. 한 번 정해지면 **바뀌지 않는다**(재인증 금지). */
  userId: string | null;
  /** `dma_credentials` 미등록 사용자 — 연결은 유지하되 구독을 만들지 않는다 (D-12). */
  unauthorized: boolean;
  /** 인증 왕복 중 도착한 추가 메시지를 무시하기 위한 표식. */
  authInFlight: boolean;
  /**
   * 이 소켓이 `acquireFor` 로 잡은 서버 키(29-16). close 에서 키마다 `release(userId, key)` 를 부른다 — 빈 배열이면
   * 반납할 것이 없다(인증 전 · 권한 없음 · 주문 서버 없음).
   */
  acquiredServers: string[];
  isAlive: boolean;
  authTimer: NodeJS.Timeout | null;
  /** **이 소켓이** 잡은 구독 키. 다른 탭의 구독을 끊지 않기 위한 소유권 기록이다. */
  keys: Map<string, { isin: string; ex: RelayExchange; lv: RelaySubLevel }>;
  /** 백프레셔 연속 초과 횟수. 정상 전송이 성공하면 0 으로 되돌린다. */
  overflows: number;
  /** 인바운드 토큰 버킷 잔량. 경과 시간에 비례해 차므로 소수를 허용한다 (T-16-06). */
  rateTokens: number;
  /** 버킷을 마지막으로 보충한 시각(epoch ms). */
  rateRefilledAtMs: number;
  /** 이 초과 구간에서 경고를 이미 남겼는가 — 연속 경고 폭주를 1회로 묶는다. */
  rateWarned: boolean;
};

/**
 * 「전부 정지」 부분 실패 문구 (29-54 · N-01) — 확인하지 못한 서버 키를 그대로 싣는다(계좌 · 전략 키 없음). 요청 탭에 기존 `msg` ERROR
 * 프레임(`kind: "strategies.disable"`)으로 간다 — 브라우저 계약 무변경.
 */
export const ALL_STOP_PARTIAL_TEXT = (serverKeys: readonly string[]): string =>
  `전부 정지를 확인하지 못한 서버가 있습니다(${serverKeys.join(", ")}) — 그 서버 계좌의 전략이 아직 켜져 있을 수 있습니다. 전략 목록을 확인해 주세요.`;

/**
 * 「이 계좌 끄기」 끌 것 없음 문구 (Phase 32 D-09 보정) — relay 캐시 기준 그 계좌에 켜진 상따도 가동 VI 도 없을 때 요청 탭에 가는 거부
 * 프레임(`kind: "strategies.disable.account"` · `a` = 그 계좌 · 게이트웨이 0바이트). 웹 버튼은 끌 것이 없으면 비활성이라 경합 때만 나는
 * 경로다. 웹은 이 프레임을 그 계좌 끄기의 **끝 신호**로 읽어 대기를 풀고 원문을 오류 줄에 보인다(WR-02).
 */
export const ACCOUNT_DISABLE_NOTHING_TEXT = "이 계좌에 끌 전략이 없어요";

/**
 * 「이 계좌 끄기」 0답 종료 문구 (Phase 32 WR-02) — 집계가 받은 것 0 으로 끝났을 때(시한 · 소유 세션 교체 · 분리) 요청 탭에 가는 거부
 * 프레임(`kind: "strategies.disable.account"` · `a` = 그 계좌). hub 는 받은 것이 없으면 `strategies.disabled` 를 지어내지 않으므로, 이
 * 프레임이 없으면 웹은 8초 백스톱까지 그 계좌를 대기로 두고 킬 스위치 in-flight 창을 열어 둔다(무관한 60 에코가 「킬 스위치」 원인으로
 * 읽힌다). 「실패」 가 아니라 「확인하지 못했다」 다 — 14 · 11 은 나갔을 수 있다.
 */
export const ACCOUNT_DISABLE_UNCONFIRMED_TEXT = "이 계좌 끄기 요청의 반영을 확인하지 못했어요. 전략 목록을 확인해 주세요.";

/** 전략 요청 송신 실패 문구 — `#onStrategySendFailed` 와 계좌 끄기 0답 종료(전부 송신 실패)가 같은 문장을 쓴다. */
const STRATEGY_SEND_FAILED_TEXT = "전략 요청을 전송하지 못했습니다. 연결 상태를 확인해 주세요.";

/**
 * relay 발 거부 통지 1건. 게이트웨이 통지와 같은 `{t:"msg"}` 슬롯이고 `src` 만 다르다.
 *
 * **조용한 거부를 만들지 않기 위한 프레임**이다 (PC-7). 전략은 서버가 거부를 응답 코드로
 * 주지 않으므로(Pitfall 8), relay 단계에서 막았다는 사실을 말해 주지 않으면 사용자에게는
 * 「눌렀는데 아무 일도 일어나지 않음」으로만 보인다.
 *
 * `origin` = **거부된 인바운드의 `t`**(예: `"autosell.cmd"`)를 `kind` 에 싣는다 (27-REVIEW IN-01).
 * relay 거부는 전략 키를 싣지 않아(i 빈 · a 는 계좌 대조 거부에서만) 모양만으로는 어느 요청의 답인지
 * 가를 수 없다 — 다른 카드의 lc.set 조립 실패가 41 대기 창 안에 오면 41 의 답으로 읽혔다. 브라우저는
 * 이 값의 **동등 비교만** 한다. 게이트웨이 54 의 `kind`(SessionJoin · Restore · Purge)와는 `src` 로 갈린다.
 */
function rejectFrame(
  reason: string,
  accountNo: string,
  isin: string,
  origin: RelayInbound["t"],
): RelayServerMsg {
  return { t: "msg", lv: "ERROR", m: reason, i: isin, a: accountNo, src: RELAY_MSG_SOURCE, kind: origin };
}

/** 사용자 1명의 증권사 세션 1개와 그 세션에 건 상태 리스너 (Phase 29-20). */
type EntrySession = {
  session: DmaSession;
  /**
   * 이 entry 가 `session` 에 건 `"state"` · `"accounts"`(29-21) 리스너의 **핸들**(같은 함수). entry 를 버리는 모든 경로가
   * 이것으로 리스너를 뗀다 (`#register` 의 세션 교체 · 분리 갈래 · `#onClose` 의 마지막 소켓 갈래).
   *
   * 핸들을 entry 가 들고 있어야 하는 이유: `session.on("state", (f) => ...)` 처럼 익명
   * 함수를 인라인으로 넘기면 **참조가 남지 않아 영원히 뗄 수 없다**. 리스너를 만든 주체가
   * 그 수명을 소유한다.
   */
  onState: (frame: RelayStateMsg) => void;
};

/** 사용자 1명의 팬아웃 대상 집합. */
type UserEntry = {
  /**
   * 서버 키 → 증권사 세션 (Phase 29-20 · D-18 — 옛 단일 `session`). 상태 프레임은 이 세션들의 병합이다(`#mergedStateFrame`).
   * 삽입 순서 = 결선 순서 — primary 는 `sessions.primaryOf`(선호 서버 → 첫 KB → 첫 세션 · 29-35)가 정하고, 그 세션이 이 맵에 없을
   * 때만 이 순서로 첫 KB → 첫 세션을 고른다(`#mergedStateFrame`).
   */
  sessions: Map<string, EntrySession>;
  conns: Set<Conn>;
  /**
   * 이 사용자의 `dma_credentials.dma_user_id` — 저널 행 계좌 권한 라우팅 키 (Phase 19 D-03).
   * 인증마다 다시 조회한 값으로 덮는다. **로그·프레임에 싣지 않는다**(T-19-14 · T-19-08).
   */
  dmaUserId: string;
};

/**
 * 인증 · 세션 추가가 열 세션 1건 (29-33). `target` 이 있으면 (유저, 서버) 경로(`acquireOn`), 없으면 종전 증권사 경로(`acquireFor`).
 */
type SessionPlanItem = { broker: string; target?: SessionTarget };

function keyOf(isin: string, ex: RelayExchange): string {
  return `${isin}|${ex}`;
}

/**
 * 브라우저 wss 표면.
 *
 * 생성과 동시에 업그레이드 핸들러·하트비트가 붙는다. 종료는 `close()` 로 한다 —
 * 타이머를 남기면 프로세스가 내려가지 않고 테스트가 멈춘다.
 */
export class WsFanout {
  readonly #wss: WebSocketServer;
  /** 생성자가 `upgrade` 리스너를 붙인 서버. 결선을 호출자가 쥐면 `undefined` 다. */
  readonly #server: HttpServer | undefined;
  readonly #supabase: SupabaseClient;
  readonly #sessions: FanoutSessions;
  readonly #hub: SubscriptionHub;
  readonly #credKey: string;
  /** 자격증명 공급자 (Phase 29). 없으면 종전 `dma_credentials` 조회. */
  readonly #credentials: ((userId: string) => Promise<DmaCredentials | null | "not_ready">) | null;
  /** 세션을 열 증권사 목록 (Phase 29-20). 미주입 = `["KB"]`. */
  readonly #brokersFor: (dmaUserId: string) => readonly DmaBroker[];
  /** (유저, 서버) 대상 (Phase 29-33). null = 종전 `brokersFor` 경로(미주입 · `acquireOn` 없는 스텁). */
  readonly #serversFor: ((dmaUserId: string) => readonly SessionTarget[] | null) | null;
  readonly #path: string;
  readonly #authTimeoutMs: number;
  readonly #backpressureLimit: number;

  /** 살아 있는 모든 소켓(미인증 포함). 하트비트가 훑는 집합이다. */
  readonly #conns = new Set<Conn>();
  /** userId → 팬아웃 대상. **여기 없는 사용자에게는 아무것도 가지 않는다** (T-15-02). */
  readonly #users = new Map<string, UserEntry>();
  /**
   * 시세 키(`keyOf` = `${isin}|${ex}`) → 그 키를 잡은 소켓 집합 (Phase 26 — 키 구독자 색인). `#deliverMarket` 의 대상이다.
   * `conn.keys` 와 **같은 자리**(`#indexKey` · `#unindexKey` — sub 신규 · unsub · `#onClose`)에서만 고친다. 빈 Set 은 지운다.
   */
  readonly #keyConns = new Map<string, Set<Conn>>();

  readonly #heartbeat: NodeJS.Timeout;
  readonly #onUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  /** 주문 상관 핸들러 (D-02). 종목맵이 없으면 `null` 이고 주문 분기가 사유를 돌려준다. */
  readonly #orders: OrderHandler<Conn> | null;
  /**
   * ISIN → 단축코드·시장 (D-28). `lc.set` 의 시장 구분을 **여기서** 푼다 (WR-03).
   *
   * 주문 분기(`#orders`)도 전략 분기도 종목맵 하나로 열린다 — 전략 분기가 직접 읽으므로
   * 인스턴스에 따로 보관한다.
   */
  readonly #symbols: SymbolLookup | null;
  /** NXT 거래가능 집합 원천(quick-260923-pq2). 없으면 `nxt.snap` 을 보내지 않는다. */
  readonly #nxtTradable: NxtTradableFeed | null;
  /** `updated` 리스너 — `closeAll` 이 같은 참조로 뗀다. */
  readonly #onNxtUpdated: () => void;
  /** 저널 계좌 매핑 (Phase 19 D-06). 없으면 `deliverJournalRows` 는 아무것도 보내지 않는다. */
  readonly #journalAccess: JournalAccessView | null;
  /** 매핑 미주입 경고를 이미 남겼는가 — 저널 배치마다 반복하지 않는다. */
  #journalAccessWarned = false;
  /** 기록 연결 상태 원천 (Phase 19 D-04 (a)). 없으면 `journal.state` 스냅샷을 보내지 않는다. */
  readonly #journalState: { frame(): RelayJournalStateMsg | null } | null;
  /** 시세 전용 공유 연결 상태 원천 (Phase 26 D-01). 없으면 `quote.state` 스냅샷을 보내지 않는다. */
  readonly #quoteState: { frame(): RelayQuoteStateMsg | null } | null;
  /** 옛 주문 서버 전략 끄기 (29-36 · 29-43). 없으면 재수립 때 끄기를 생략한다(단위 하네스). */
  readonly #sweeper: (Pick<StrategySweeper, "sweep"> & Partial<Pick<StrategySweeper, "knowsServer">>) | null;
  /** 끄지 못한 계좌 레지스터 (29-36 · 29-43). 상태 프레임 계좌 `staleStrategies` 원천. */
  readonly #stale: StaleStrategyRegister | null;
  /** DMA id → 웹 user id (29-44). 없으면 `sweepMoved` 가 사용자를 찾지 못한다. */
  readonly #userIdOf: ((dmaUserId: string) => string | undefined) | null;
  /** 전 사용자 유효 주문 서버 지금 값 (29-44). */
  readonly #owners: Pick<EffectiveOwnerTracker, "snapshotOf"> | null;
  /**
   * (사용자|서버) → sweep 레인 (29-45 GC-04 · 29-44 계좌 키 진행 중 맵 대체). 29-36 연결 중 경로 · `sweepMoved` · 로그인 백스톱 · 60초
   * 재시도가 **함께** 쓴다 — 같은 (사용자, 서버) 세션의 sweep 은 한 번에 하나(`current`)이고, 진행 중이 아닌 계좌는 다음 sweep 1회
   * (`next`)에 합친다. 재시도 · 백스톱은 레인 소속 계좌(`#sweepPending`)를 건너뛰고, 재수립은 그 사용자 레인이 빌 때까지 기다린다
   * (`#userSweepsSettled` · GC-01).
   */
  readonly #sweepLanes = new Map<string, SweepLane>();
  /**
   * (사용자|서버|계좌) → 끄기가 확인됐을 때 그 계좌의 소유 서버 (29-44 확인 기록 · relay 프로세스 수명). 로그인 백스톱은 기록이 있고
   * 소유 서버가 그 뒤 그대로면 다시 끄지 않는다. 미확인 · 되돌아옴(그 서버가 다시 주문 서버)이면 지운다.
   */
  readonly #confirmedOwner = new Map<string, string | undefined>();
  /** 미확인 재시도 타이머 (29-44 · `startStaleRetry`). `closeAll` 이 정리한다. */
  #staleRetryTimer: NodeJS.Timeout | null = null;
  /** 재시도 틱 간격 (29-52 GC-09) — backoff 의 바탕(`staleRetryDelayMs` 의 baseMs)과 틱 단위 판정. */
  #staleRetryIntervalMs: number = STALE_STRATEGY_RETRY_MS;
  /** 시계 (29-52 GC-09). */
  readonly #now: () => number;
  /** userId → 마지막 동기화 서명 (29-36). 인증 · 세션 추가 · 세션 상태 이벤트가 쌓고, 재수립 · 연결 소멸이 지운다. */
  readonly #syncedSig = new Map<string, UserSignature>();
  /**
   * userId → 그 사용자 재수립 직렬 체인의 꼬리 (29-36 · 체커 W3). 같은 사용자의 판정 · 끄기 · 재수립은 한 번에 하나다 — 뒤 변경은 앞
   * 재수립이 끝난 뒤 **그때의** 서명으로 다시 판정한다(진행 중 sweep 의 세션을 뒤 변경의 dropUser 가 닫지 않는다).
   */
  readonly #resyncChain = new Map<string, Promise<void>>();
  /** userId → 이번 재수립으로 서버가 바뀐 계좌 → 옛 서버 키 (29-36). 다음 재수립이 교체하고, 세션 전부 소멸이면 지운다. */
  readonly #movedFrom = new Map<string, MovedFrom>();

  constructor(deps: WsFanoutDeps) {
    this.#server = deps.server;
    this.#supabase = deps.supabase;
    this.#sessions = deps.sessions;
    this.#hub = deps.hub;
    this.#credKey = deps.credKey;
    this.#credentials = deps.credentials ?? null;
    this.#brokersFor = deps.brokersFor ?? (() => ["KB"]);
    this.#serversFor = deps.serversFor !== undefined && deps.sessions.acquireOn !== undefined ? deps.serversFor : null;
    if (deps.serversFor !== undefined && this.#serversFor === null) {
      logger.warn({}, "[WS] serversFor 주입됐지만 sessions.acquireOn 이 없다 — 종전 증권사 경로로 연다");
    }
    this.#path = deps.path ?? DEFAULT_WS_PATH;
    this.#authTimeoutMs = deps.authTimeoutMs ?? AUTH_TIMEOUT_MS;
    this.#backpressureLimit = deps.backpressureLimitBytes ?? BACKPRESSURE_LIMIT_BYTES;
    this.#symbols = deps.symbols ?? null;
    this.#journalAccess = deps.journalAccess ?? null;
    this.#journalState = deps.journalState ?? null;
    this.#quoteState = deps.quoteState ?? null;
    this.#sweeper = deps.sweeper ?? null;
    this.#stale = deps.staleStrategies ?? null;
    this.#userIdOf = deps.userIdOf ?? null;
    this.#owners = deps.owners ?? null;
    this.#now = deps.now ?? Date.now;

    this.#wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
      perMessageDeflate: PERMESSAGE_DEFLATE,
    });

    this.#onUpgrade = (req, socket, head): void => this.handleUpgrade(req, socket, head);
    this.#server?.on("upgrade", this.#onUpgrade);

    // Hub 는 사용자 데이터를 **userId 를 지정해서만** 내보낸다. 여기서 그 사용자의 소켓 집합으로 좁힌다.
    this.#hub.on("fanout", (e) => this.#deliver(e.userId, e.msg));
    // 공개 시세는 키 단위다 (Phase 26 D-12) — 그 키를 잡은 소켓에만, 소켓 level 로 거른다.
    this.#hub.on("market", (e) => this.#deliverMarket(e));
    // 95 매집 현재가(quick-261104-nxs)는 키 구독과 무관하게 인증된 소켓 전부로 간다.
    this.#hub.on("accumPrices", (msg) => this.#broadcastAccumPrices(msg));

    // 주문 상관 (D-02). `send` 로 `#send` 를 넘기는 것이 핵심이다 — 핸들러가 소켓을 직접
    // 잡으면 전송 경로가 두 벌이 되고, 한쪽이 대상 선택을 틀리는 순간 타인의 체결이 샌다.
    // Phase 19 D-01 — 기록 창구 없이 종목맵 하나로 열린다(기록은 관찰자 기록기 단독).
    this.#orders =
      deps.symbols !== undefined
        ? createOrderHandler<Conn>({
            sessions: deps.sessions,
            hub: deps.hub,
            symbols: deps.symbols,
            send: (conn, msg) => this.#send(conn, msg),
            timeoutMs: deps.orderTimeoutMs,
          })
        : null;
    if (this.#orders === null) {
      logger.warn({}, "[WS] 종목맵 미주입 — 주문 인바운드를 받지 않는다");
    }

    this.#heartbeat = setInterval(() => this.#sweep(), deps.heartbeatMs ?? HEARTBEAT_INTERVAL_MS);

    // 일일 재적재가 끝나면 인증된 모든 연결에 새 집합을 내린다 (quick-260923-pq2).
    this.#nxtTradable = deps.nxtTradable ?? null;
    this.#onNxtUpdated = (): void => this.#broadcastNxtSnap();
    this.#nxtTradable?.on("updated", this.#onNxtUpdated);
  }

  /** `/healthz` 요약. */
  stats(): WsFanoutStats {
    return { connectionCount: this.#conns.size, authedUserCount: this.#users.size };
  }

  /**
   * HTTP 업그레이드 1건을 wss 로 승격한다.
   *
   * `deps.server` 를 준 경우 생성자가 이 메서드를 `upgrade` 리스너로 붙인다. 주지 않은
   * 경우(=`index.ts`) 호출자가 직접 결선한다 — 어느 쪽이든 경로 판정은 여기 한 곳이다.
   */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    // 경로가 다르면 업그레이드하지 않는다. `URL` 로 파싱해 쿼리스트링이 붙어도 안전하게.
    const pathname = new URL(req.url ?? "/", "http://relay.invalid").pathname;
    if (pathname !== this.#path) {
      logger.warn({ pathname }, "[WS] 알 수 없는 경로 업그레이드 — 거부");
      socket.destroy();
      return;
    }
    this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onConnection(ws));
  }

  /**
   * 종료 — 하트비트·소켓·서버를 전부 정리한다.
   *
   * `code` 를 주면 **정상 close 프레임**을 먼저 보낸다(프로세스 graceful shutdown 은
   * `1001 going away`). 프레임 없이 `terminate()` 하면 브라우저에는 비정상 단절로 보여
   * `use-relay-socket`(15-12)이 즉시 재접속을 시도하는데, 그때 컨테이너는 아직 내려가는
   * 중이라 재접속이 실패하고 백오프만 벌어진다. 코드를 주지 않으면 즉시 terminate 다.
   *
   * close 프레임이 실제로 나가려면 이벤트 루프 한 바퀴가 필요하므로 `graceMs` 만큼만
   * 기다린 뒤 남은 소켓은 강제 종료한다 — 종료가 소켓 사정에 매달리지 않게 한다.
   */
  async closeAll(code?: number, reason = "server shutting down", graceMs = 250): Promise<void> {
    clearInterval(this.#heartbeat);
    this.stopStaleRetry();
    this.#nxtTradable?.off("updated", this.#onNxtUpdated);
    this.#server?.removeListener("upgrade", this.#onUpgrade);

    const conns = [...this.#conns];
    for (const conn of conns) {
      this.#clearAuthTimer(conn);
      if (code !== undefined && conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.close(code, reason);
      } else {
        conn.ws.terminate();
      }
    }

    if (code !== undefined && conns.length > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, graceMs));
      for (const conn of conns) conn.ws.terminate();
    }

    this.#conns.clear();
    // 여기서는 세션 리스너를 따로 떼지 않는다 — `closeAll()` 은 프로세스 종료 경로이고
    // 같은 종료에서 `SessionManager.closeAll()` 이 세션 객체 자체를 끊는다(`index.ts`).
    // 끊길 객체의 리스너를 떼는 것은 정리가 아니라 소음이다. **살아 있는 세션에 죽은
    // entry 의 리스너가 남는 경로는 `#register`·`#onClose` 두 곳뿐**이고, 그 둘만 뗀다.
    this.#users.clear();
    // 남은 주문 대기 타이머를 전부 끈다 — 하나라도 남으면 프로세스가 안 내려간다.
    this.#orders?.close();
    await new Promise<void>((resolve) => {
      this.#wss.close(() => resolve());
    });
  }

  /**
   * 권한 회수 (Phase 29 D-04) — 그 사용자의 **모든** 연결(인증 완료 · unauthorized 둘 다)에 `{t:"state", s:"unauthorized"}`
   * 1프레임을 보내고 close(1008) 한다. 세션 반납 · 구독 해제는 close 경로(`#onClose` → `sessions.release`)가 그대로 한다 —
   * DMA 세션은 즉시 끊지 않고 종전 유예로 끝난다(서버 쪽 전략 · 미체결 무접촉). 다른 사용자 연결은 건드리지 않는다.
   * 연결이 없으면 아무것도 하지 않는다. 로그는 userId · reason · 연결 수만이다(dmaUserId · 이메일 없음).
   */
  revokeUser(userId: string, reason: string): void {
    const targets = [...this.#conns].filter((c) => c.userId === userId);
    if (targets.length === 0) return;
    for (const conn of targets) {
      // close 가 처리되기 전에 도착한 인바운드도 구독 · 전략을 만들지 못하게 먼저 막는다.
      conn.unauthorized = true;
      this.#send(conn, { t: "state", s: "unauthorized" });
      if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) {
        conn.ws.close(WS_CLOSE_ACCESS_REVOKED, reason);
      }
    }
    logger.warn({ userId, reason, conns: targets.length }, "[WS] 권한 회수 — 연결 종료(세션은 유예 후 종료)");
  }

  /**
   * 주문 서버 변경 즉시 재수립 (Phase 29-36 G-1 · 머리 10). 연결 중 사용자마다 사용자별 직렬 체인에 판정을 넣고, 서명이 달라진
   * 사용자만 「옛 서버 전략 끄기 → 세션 drop · wss 1012」 로 간다. 무변화 재적재 · 다른 사용자 지정 변경에는 0 이다.
   * 거부하지 않는다(실패는 체인 안에서 error 1줄로 끝난다). 호출자(index)는 `void` 로 둔다.
   *
   * @returns 재수립한 사용자 수
   */
  async resyncChangedUsers(reason: string): Promise<number> {
    const runs = [...this.#users.keys()].map((userId) =>
      this.#enqueueResync(userId, () => this.#resyncIfChanged(userId, reason)),
    );
    const done = await Promise.all(runs);
    return done.filter(Boolean).length;
  }

  /**
   * 유효 주문 서버가 바뀐 계좌의 옛 서버 전략 끄기 — **연결 유무와 무관** (Phase 29-44 · 머리 11 · gh-trade-84 ②(가)). 운영 index 가
   * 지정 적재기 · 레지스트리 `changed` · 87 `applied` 뒤 `EffectiveOwnerTracker.refresh()` 의 move 로 부른다(29-36
   * `resyncChangedUsers` 호출 **뒤**).
   *
   * move 마다 `from` 이 있고 `from !== to` 이며 `from` 이 지금 그 계좌의 유효 서버가 아닐 때(되돌아온 서버는 끄지 않는다) 대상이다.
   * DMA id → 웹 user id(`userIdOf`) → 자격증명(`credentials(userId)`) → 같은 사용자 · 같은 옛 서버의 계좌를 묶어 `sweeper.sweep`
   * 1회(세션이 없으면 sweeper 가 임시 로그인 → 끝나면 release — 새 주문 서버 세션은 열지 않는다). 결과는 29-36 과 같은 자리로 간다:
   * ok = 레지스터 확인, 아니면 레지스터 · warn 1줄 · (연결 중이면) 상태 프레임 `staleStrategies`. 자격증명이 없으면(null ·
   * not_ready · throw) 그 계좌들을 `no-session` 으로 남긴다(다음 로그인 상태 프레임에 보인다). 웹 사용자를 못 찾는 DMA 유저는 레지스터
   * 키가 없어 warn 1줄(수만)로 끝난다. 사용자끼리는 병렬 · 사용자 안 서버는 순차. 거부하지 않는다.
   *
   * @returns sweep 을 시도한 계좌 수
   */
  async sweepMoved(moves: readonly OwnerMove[], reason: string): Promise<number> {
    if (this.#sweeper === null || moves.length === 0) return 0;
    const byDma = new Map<string, OwnerMove[]>();
    for (const m of moves) {
      if (m.from === undefined || m.from === m.to) continue;
      const list = byDma.get(m.dmaUserId) ?? [];
      list.push(m);
      byDma.set(m.dmaUserId, list);
    }
    let unknownUsers = 0;
    const runs: Array<Promise<number>> = [];
    for (const [dmaUserId, list] of byDma) {
      const userId = this.#userIdOf?.(dmaUserId);
      if (userId === undefined) {
        unknownUsers += 1;
        continue;
      }
      runs.push(this.#sweepMovedUser(userId, dmaUserId, list));
    }
    if (unknownUsers > 0) {
      logger.warn(
        { users: unknownUsers, reason },
        "[WS] 주문 서버가 바뀐 계좌의 웹 사용자 없음 — 옛 서버 전략을 끄지 못함(클라(OCX)에서 꺼야 한다)",
      );
    }
    const counts = await Promise.all(runs);
    return counts.reduce((a, b) => a + b, 0);
  }

  /**
   * 미확인 재시도를 시작한다 (Phase 29-44 · 머리 11). `intervalMs` 마다 레지스터의 미확인 항목을 (사용자, 서버)로 묶어 다시 끈다 —
   * 그 계좌의 유효 서버가 다시 그 서버면(되돌아옴) 끄지 않고 항목을 해제한다. 성공하면 확인(레지스터 · 확인 기록), 실패면 `attempts`
   * +1 · warn. 그 사용자가 연결 중이면 상태 프레임을 다시 보낸다. 레지스터 · sweeper 가 없거나 이미 시작했으면 아무것도 하지 않는다.
   * 종료는 `stopStaleRetry` · `closeAll`.
   *
   * (29-52 GC-09) 항목마다 지수 backoff(`staleRetryDelayMs(attempts, intervalMs)` — 60초 → 최대 30분)가 지나야 다시 시도하고,
   * `STALE_RETRY_MAX_ATTEMPTS` 이상이면 자동 재시도를 멈춘다(항목 · 경고는 남는다 — 그 사용자 다음 로그인 백스톱이 1회 더). 해소할 수
   * 없는 항목(자격증명 unauthorized · dma-changed · 어느 매핑에도 없는 계좌 · 레지스트리에 없는 서버)은 지우고 info 1줄을 남긴다.
   */
  startStaleRetry(intervalMs: number = STALE_STRATEGY_RETRY_MS): void {
    if (this.#staleRetryTimer !== null || this.#stale === null || this.#sweeper === null) return;
    this.#staleRetryIntervalMs = intervalMs;
    this.#staleRetryTimer = setInterval(() => {
      void this.#retryStale().catch((err: unknown) =>
        logger.error({ error: err instanceof Error ? err.message : String(err) }, "[WS] 옛 서버 전략 재시도 예외"),
      );
    }, intervalMs);
    this.#staleRetryTimer.unref?.();
  }

  /** 미확인 재시도 타이머를 멈춘다 (29-44). 진행 중 sweep 은 끝까지 간다. */
  stopStaleRetry(): void {
    if (this.#staleRetryTimer === null) return;
    clearInterval(this.#staleRetryTimer);
    this.#staleRetryTimer = null;
  }

  /**
   * 재시도 1틱 (29-44) — 진행 중 키는 건너뛰고 (사용자, DMA id)별 병렬. 기한(backoff) 전 · 상한 넘김 항목도 넘기되 sweep 만 하지
   * 않는다 — 되돌아옴 해제와 비용 없는 해소 불가 판정(매핑 · 레지스트리)은 모든 항목에 매 틱 한다(29-52 GC-09).
   */
  async #retryStale(): Promise<void> {
    const stale = this.#stale;
    if (stale === null) return;
    const now = this.#now();
    const byUser = new Map<string, StaleStrategyEntry[]>();
    for (const e of stale.all()) {
      if (this.#sweepPending(e.userId, e.serverKey, e.accountNo)) continue;
      const k = `${e.userId}\u0000${e.dmaUserId}`;
      const list = byUser.get(k) ?? [];
      list.push(e);
      byUser.set(k, list);
    }
    await Promise.all([...byUser.values()].map((entries) => this.#retryUser(entries, now)));
  }

  /**
   * 그 항목을 이번 틱에 다시 끌 차례인가 (29-52 GC-09). 상한(`STALE_RETRY_MAX_ATTEMPTS`) 이상이면 아니다. 아니면 마지막 시도 +
   * `staleRetryDelayMs(attempts, 틱 간격)` 을 **틱 단위로** 본다 — 다음 틱이 오기 전에 기한이 지나면 이번 틱에 시도한다(시도 소요 ·
   * 틱 위상 때문에 한 틱씩 밀리지 않게). 그래서 연속 실패의 재시도 간격은 60 · 120 · 240 · 480 · 960 · 1800 · 1800 …초다.
   */
  #staleRetryDue(e: StaleStrategyEntry, now: number): boolean {
    if (e.attempts >= STALE_RETRY_MAX_ATTEMPTS) return false;
    const interval = this.#staleRetryIntervalMs;
    return now - e.lastAttemptAt > staleRetryDelayMs(e.attempts, interval) - interval;
  }

  /**
   * 한 사용자 · 한 DMA id 몫 재시도 (29-44). 해소 불가 항목은 지우고 info 1줄(29-52 GC-09 · `#discardStale`) — 레지스트리에 없는 서버 ·
   * 어느 매핑에도 없는 계좌는 매 틱, 자격증명 unauthorized · dma-changed 는 기한이 와 자격증명을 물었을 때. not_ready · lookup-failed 는
   * 일시 실패라 종전대로 남기고 `attempts` +1.
   */
  async #retryUser(entries: readonly StaleStrategyEntry[], at: number): Promise<void> {
    const first = entries[0];
    if (first === undefined) return;
    const { userId, dmaUserId } = first;
    const now = this.#owners?.snapshotOf(dmaUserId);
    const groups = new Map<string, { broker: string; accountNos: string[] }>();
    const unknownServer = new Map<string, string[]>();
    const unmapped = new Map<string, string[]>();
    let cleared = 0;
    for (const e of entries) {
      const cur = snapshotEntryOf(now, e.accountNo);
      if (cur !== undefined && cur.effective === e.serverKey) {
        // 되돌아옴 — 그 서버가 다시 이 계좌의 주문 서버다. 끄지 않고 해제한다.
        if (this.#clearIfOwner(userId, e.serverKey, e.accountNo)) cleared += 1;
        continue;
      }
      // 레지스트리에서 지운 서버 — sweep 이 늘 no-session 이라 끌 수 없다(29-52 GC-09).
      if (this.#sweeper?.knowsServer?.(e.serverKey) === false) {
        pushTo(unknownServer, e.serverKey, e.accountNo);
        continue;
      }
      if (cur === undefined) {
        // 계좌가 지금 어느 매핑에도 없다 — 증권사를 몰라 끌 수 없다(29-52 GC-09 지우기). 트래커가 없으면(단위 하네스) 판정하지 않는다.
        if (now !== undefined) pushTo(unmapped, e.serverKey, e.accountNo);
        continue;
      }
      if (!this.#staleRetryDue(e, at)) continue;
      const g = groups.get(e.serverKey) ?? { broker: cur.broker, accountNos: [] };
      g.accountNos.push(e.accountNo);
      groups.set(e.serverKey, g);
    }
    let discarded = 0;
    for (const [serverKey, accountNos] of unknownServer) discarded += this.#discardStale(userId, serverKey, accountNos, "unknown-server");
    for (const [serverKey, accountNos] of unmapped) discarded += this.#discardStale(userId, serverKey, accountNos, "unmapped");
    if (groups.size > 0) {
      const creds = await this.#credentialsFor(userId, dmaUserId, "옛 서버 전략 재시도");
      if (creds === "unauthorized" || creds === "dma-changed") {
        // 웹 사용자 삭제 · 강등 · DMA 연결 변경 — 그 DMA id 의 전략을 끌 자격증명이 없다(29-52 GC-09 지우기).
        for (const [serverKey, g] of groups) discarded += this.#discardStale(userId, serverKey, g.accountNos, creds);
      } else if (typeof creds === "string") {
        for (const [serverKey, g] of groups) this.#markStale(userId, dmaUserId, serverKey, g.accountNos, "no-session", null, creds);
      } else {
        for (const [serverKey, g] of groups) await this.#sweepAccounts(userId, creds, serverKey, g.broker, g.accountNos);
      }
    }
    if ((groups.size > 0 || cleared > 0 || discarded > 0) && this.#users.has(userId)) {
      this.#deliver(userId, this.#mergedStateFrame(userId));
    }
  }

  /**
   * 해소할 수 없는 미확인 항목 지우기 (29-52 GC-09) — 레지스터 `discard` · 확인 기록도 지운다 · info 1줄(userId · 서버 키 · 계좌 수 ·
   * 사유 — 계좌번호 · DMA id 없음). 그 뒤 healthz `staleAccounts` · Admin 카드 · 상태 프레임에서 사라진다. 지운 수를 돌려준다.
   */
  #discardStale(
    userId: string,
    serverKey: string,
    accountNos: readonly string[],
    reason: "unauthorized" | "dma-changed" | "unmapped" | "unknown-server",
  ): number {
    let n = 0;
    for (const accountNo of accountNos) {
      this.#confirmedOwner.delete(sweepKey(userId, serverKey, accountNo));
      if (this.#stale?.discard(userId, serverKey, accountNo) === true) n += 1;
    }
    if (n > 0) {
      logger.info(
        { userId, serverKey, accounts: n, reason },
        "[WS] 끄기 미확인 항목 지움 — 해소 불가(자격증명 · 매핑 · 레지스트리) · 그 옛 서버 전략은 클라(OCX)에서 확인",
      );
    }
    return n;
  }

  /**
   * 자격증명 (29-44 공통) — 쓸 수 있으면 그 값, 아니면 사유 문자열(`no-session` 레지스터 detail). 그 사이 DMA 연결이 바뀌었으면(옛 DMA id
   * 의 전략은 새 자격증명으로 끌 수 없다) `dma-changed`.
   */
  async #credentialsFor(userId: string, dmaUserId: string, what: string): Promise<DmaCredentials | string> {
    try {
      const creds = await this.#lookupCredentials(userId);
      if (creds === null) return "unauthorized";
      if (creds === "not_ready") return "not_ready";
      if (creds.dmaUserId !== dmaUserId) return "dma-changed";
      return creds;
    } catch (err) {
      logger.error({ pgError: safePgError(err), userId }, `[WS] ${what} — 자격증명 조회 실패`);
      return "lookup-failed";
    }
  }

  /**
   * 로그인 백스톱 (Phase 29-44 · 머리 11) — wss 인증이 세션을 연 **뒤** 병행으로(fire-and-forget) 그 사용자 계좌 X 가 서버 S 매핑에
   * 있는데 X 의 유효 서버가 S 가 아닌 (S, X)(= 등록은 됐지만 주문 서버가 아닌 서버)의 전략을 끈다 — relay 재시작 · 놓친 변경을 다음
   * 로그인에 수렴시킨다. 매 탭마다 반복하지 않는다: 확인 기록이 있고 소유 서버가 그 뒤 그대로면 0회. 확인 기록은 프로세스 수명 동안
   * 남는다 — 끈 뒤 클라(OCX)에서 다시 켠 전략은 relay 재시작 · 소유 서버 변경 전까지 다시 끄지 않는다(GC-11 · TTL 없음).
   * 레지스터에 미확인으로 남은 키는 60초 재시도 몫이라 건너뛰고(상한을 넘겨 재시도가 멈춘 키는 이 로그인에서 1회 — 29-52 GC-09),
   * 진행 중 키도 건너뛴다. 인증이 연 세션이 있으면 sweeper 가 그 세션을 재사용한다(새 로그인 0). 결과는 다른 경로와 같다(확인 ·
   * 레지스터 · 상태 프레임).
   */
  async #backstopSweep(userId: string, creds: DmaCredentials): Promise<void> {
    if (this.#sweeper === null || this.#owners === null) return;
    // 미확인 키는 재시도 몫이라 건너뛴다 — 단 상한(STALE_RETRY_MAX_ATTEMPTS)을 넘겨 자동 재시도가 멈춘 키는 이 로그인에서 1회 대상(29-52 GC-09).
    const pending = new Set(
      (this.#stale?.pendingFor(userId) ?? [])
        .filter((e) => e.attempts < STALE_RETRY_MAX_ATTEMPTS)
        .map((e) => sweepKey(userId, e.serverKey, e.accountNo)),
    );
    const groups = new Map<string, { broker: string; accountNos: string[] }>();
    for (const e of this.#owners.snapshotOf(creds.dmaUserId).values()) {
      for (const serverKey of e.servers) {
        if (serverKey === e.effective) continue; // 지금 주문 서버 — 끄지 않는다.
        const key = sweepKey(userId, serverKey, e.accountNo);
        if (pending.has(key) || this.#sweepPending(userId, serverKey, e.accountNo)) continue;
        if (this.#confirmedOwner.has(key) && this.#confirmedOwner.get(key) === e.owner) continue;
        const g = groups.get(serverKey) ?? { broker: e.broker, accountNos: [] };
        g.accountNos.push(e.accountNo);
        groups.set(serverKey, g);
      }
    }
    if (groups.size === 0) return;
    logger.info(
      { userId, servers: [...groups.keys()], accounts: [...groups.values()].reduce((n, g) => n + g.accountNos.length, 0) },
      "[WS] 로그인 백스톱 — 주문 서버가 아닌 서버의 그 계좌 전략 끄기",
    );
    for (const [serverKey, g] of groups) await this.#sweepAccounts(userId, creds, serverKey, g.broker, g.accountNos);
    if (this.#users.has(userId)) this.#deliver(userId, this.#mergedStateFrame(userId));
  }

  /**
   * 되돌아옴 해제 (29-44) — 그 서버가 다시 그 계좌의 주문 서버가 됐다. 그 (사용자, 서버, 계좌)의 미확인 항목 · 확인 기록을 지운다(그
   * 서버 전략은 이제 끄면 안 된다 · 다음에 다시 옮겨지면 처음부터 판정). 지웠으면 true.
   */
  #clearIfOwner(userId: string, serverKey: string, accountNo: string): boolean {
    this.#confirmedOwner.delete(sweepKey(userId, serverKey, accountNo));
    return this.#stale?.confirm(userId, serverKey, accountNo) ?? false;
  }

  /**
   * 레인을 거치는 sweep (29-44 · 29-45 GC-04) — 29-36 연결 중 경로 · `sweepMoved` · 백스톱 · 재시도 공통. (사용자, 서버) 레인이 비어
   * 있으면 그 계좌들로 바로 시작한다. 진행 중이면 그 sweep 의 계좌는 진행 중 sweep 을 기다리고, 나머지는 다음 sweep 1회에 합친다(진행 중
   * sweep 이 끝난 뒤 시작 — 그때까지 붙은 계좌 전부 · 자격증명은 마지막 요청 값). 호출자는 자기 계좌가 든 sweep 만 기다린다.
   */
  async #sweepAccounts(
    userId: string,
    creds: DmaCredentials,
    serverKey: string,
    broker: string,
    accountNos: readonly string[],
  ): Promise<void> {
    if (accountNos.length === 0) return;
    const key = sweepLaneKey(userId, serverKey);
    const lane = this.#sweepLanes.get(key);
    if (lane === undefined) {
      const fresh: SweepLane = { current: Promise.resolve(), currentAccounts: new Set(accountNos), next: null };
      this.#sweepLanes.set(key, fresh);
      fresh.current = this.#laneSweep(key, fresh, userId, creds, serverKey, broker);
      await fresh.current;
      return;
    }
    const waits = new Set<Promise<void>>();
    const extra: string[] = [];
    for (const accountNo of accountNos) {
      if (lane.currentAccounts.has(accountNo)) waits.add(lane.current);
      else extra.push(accountNo);
    }
    if (extra.length > 0) {
      let next = lane.next;
      if (next === null) {
        const created: SweepNext = { accounts: new Set(), run: Promise.resolve(), creds, broker };
        // 진행 중 sweep 이 끝나면(레인 정리 뒤) 다음 sweep 을 current 로 올린다 — 그때까지 붙은 계좌를 한 번에.
        created.run = lane.current.then(() => {
          lane.next = null;
          lane.currentAccounts = created.accounts;
          lane.current = this.#laneSweep(key, lane, userId, created.creds, serverKey, created.broker);
          return lane.current;
        });
        lane.next = created;
        next = created;
      }
      for (const accountNo of extra) next.accounts.add(accountNo);
      next.creds = creds;
      next.broker = broker;
      waits.add(next.run);
    }
    await Promise.all(waits);
  }

  /**
   * 레인의 sweep 1회 (29-45) — `currentAccounts` 로 `#sweepServer` 를 돌리고, 끝났을 때 다음 sweep 이 없으면 레인을 지운다(있으면 다음
   * sweep 이 current 로 올라간다). 거부하지 않는다(`#sweepServer` 는 예외를 미확인으로 접는다).
   */
  #laneSweep(
    key: string,
    lane: SweepLane,
    userId: string,
    creds: DmaCredentials,
    serverKey: string,
    broker: string,
  ): Promise<void> {
    const settle = (): void => {
      if (lane.next === null && this.#sweepLanes.get(key) === lane) this.#sweepLanes.delete(key);
    };
    return this.#sweepServer(userId, creds, serverKey, broker, [...lane.currentAccounts]).then(settle, (err: unknown) => {
      logger.error(
        { userId, serverKey, error: err instanceof Error ? err.message : String(err) },
        "[WS] 옛 서버 전략 끄기 레인 예외",
      );
      settle();
    });
  }

  /** 그 계좌가 (사용자, 서버) 레인에 들었는가 (29-45) — 진행 중 sweep 또는 다음 sweep 대기. 재시도 · 백스톱의 「진행 중이면 건너뜀」. */
  #sweepPending(userId: string, serverKey: string, accountNo: string): boolean {
    const lane = this.#sweepLanes.get(sweepLaneKey(userId, serverKey));
    if (lane === undefined) return false;
    return lane.currentAccounts.has(accountNo) || (lane.next?.accounts.has(accountNo) ?? false);
  }

  /** 한 사용자 몫 `sweepMoved` (29-44). 옛 서버마다 계좌를 묶어 순차로 끈다. */
  async #sweepMovedUser(userId: string, dmaUserId: string, moves: readonly OwnerMove[]): Promise<number> {
    const now = this.#owners?.snapshotOf(dmaUserId);
    const groups = new Map<string, { broker: string; accountNos: string[] }>();
    let cleared = 0;
    for (const m of moves) {
      // 되돌아옴 — 새 소유 서버의 그 계좌 미확인 항목 · 확인 기록을 해제한다(그 서버는 이제 주문 서버라 끄지 않는다).
      if (m.to !== undefined && this.#clearIfOwner(userId, m.to, m.accountNo)) cleared += 1;
      const from = m.from;
      if (from === undefined || from === m.to) continue;
      // 되돌아옴 경합 — 지금 그 계좌의 유효 서버가 옛 서버 자신이면 끄지 않는다(그 서버가 주문 서버다).
      if (now?.get(`${m.broker}|${m.accountNo}`)?.effective === from) continue;
      // 이번 변경을 다른 경로(29-36 연결 중 경로 · 백스톱)가 이미 끄고 확인했다 — 같은 소유 서버 기준이면 다시 끄지 않는다.
      const key = sweepKey(userId, from, m.accountNo);
      if (this.#confirmedOwner.has(key) && this.#confirmedOwner.get(key) === m.to) continue;
      const g = groups.get(from) ?? { broker: m.broker, accountNos: [] };
      if (!g.accountNos.includes(m.accountNo)) g.accountNos.push(m.accountNo);
      groups.set(from, g);
    }
    if (cleared > 0) logger.info({ userId, cleared }, "[WS] 주문 서버 되돌아옴 — 그 서버의 끄기 미확인 항목 해제");
    let attempted = 0;
    if (groups.size > 0) {
      const creds = await this.#credentialsFor(userId, dmaUserId, "옛 서버 전략 끄기(연결 무관)");
      if (typeof creds === "string") {
        for (const [serverKey, g] of groups) this.#markStale(userId, dmaUserId, serverKey, g.accountNos, "no-session", null, creds);
      } else {
        for (const [serverKey, g] of groups) {
          await this.#sweepAccounts(userId, creds, serverKey, g.broker, g.accountNos);
          attempted += g.accountNos.length;
        }
      }
    }
    // 연결 중이면 상태 프레임을 다시 — 계좌 `staleStrategies` 가 레지스터를 따른다.
    if ((groups.size > 0 || cleared > 0) && this.#users.has(userId)) this.#deliver(userId, this.#mergedStateFrame(userId));
    return attempted;
  }

  /**
   * 그 사용자를 재수립한다 (29-36 (2)) — 그 사용자 연결들의 쥔 서버 목록을 비우고(close 경로가 지운 세션을 release 하지 않게) ·
   * entry · 서명 · hub 결선을 버리고 · DMA 세션을 유예 없이 닫은 뒤(`sessions.dropUser`) · 연결마다 close(1012). 브라우저는 재접속하고
   * 인증이 새 규칙(계좌별 유효 주문 서버)으로 세션을 연다. 옛 서버 전략 끄기는 이 호출 **전에** 끝나 있어야 한다(`#sweepThenResync`).
   */
  resyncUser(userId: string, reason: string): void {
    const conns = [...this.#conns].filter((c) => c.userId === userId);
    for (const conn of conns) conn.acquiredServers = [];
    // 그 사용자 몫 hub 결선 · 캐시를 버린다 — 재접속 뒤 새 세션 ready → 25 → 66 이 다시 채운다(옛 서버 몫 캐시가 새 탭 스냅샷으로
    // 새지 않게). **`#users` entry 를 지우기 전에** 부른다(quick-261017-daz · IN-04) — hub 정리가 내는 사용자 프레임(VI 슬롯 지움
    // `vi.slot.clear` 등)이 아직 등록된 연결로 1012 close 전에 가야 한다(ws 는 send 를 close 프레임보다 먼저 흘린다). 같은 정리가 내는
    // 다른 프레임(vi.list 스냅 · unf.progress 스냅 · 전부 정지 집계 strategies.disabled)도 close 전에 가지만, 모두 브라우저가 재접속
    // replay 로 같은 값을 다시 받는 프레임이라 무해하다.
    this.#hub.retainSessions(userId, new Set());
    const entry = this.#users.get(userId);
    if (entry !== undefined) {
      for (const es of entry.sessions.values()) this.#unlisten(es);
      this.#users.delete(userId);
    }
    this.#syncedSig.delete(userId);
    const dropped = this.#sessions.dropUser?.(userId, reason) ?? 0;
    for (const conn of conns) {
      if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) {
        conn.ws.close(WS_CLOSE_ORDER_SERVER_CHANGED, "order server changed");
      }
    }
    logger.info(
      { userId, reason, conns: conns.length, sessions: dropped },
      "[WS] 주문 서버 변경 — 세션 재수립(wss 1012 · 재접속이 새 서버 세션을 연다)",
    );
  }

  /** 사용자별 직렬 체인 뒤에 판정 1건을 붙인다(체커 W3). 끝나면 같은 꼬리일 때만 지운다. 거부하지 않는다(false). */
  #enqueueResync(userId: string, run: () => Promise<boolean>): Promise<boolean> {
    const prev = this.#resyncChain.get(userId) ?? Promise.resolve();
    const result = prev.then(run, run);
    const tail = result.then(
      () => undefined,
      (err: unknown) => {
        logger.error(
          { userId, error: err instanceof Error ? err.message : String(err) },
          "[WS] 주문 서버 변경 재수립 예외 — 이 사용자 판정 건너뜀",
        );
      },
    );
    this.#resyncChain.set(userId, tail);
    void tail.then(() => {
      if (this.#resyncChain.get(userId) === tail) this.#resyncChain.delete(userId);
    });
    return result.catch(() => false);
  }

  /**
   * 실행 시점의 서명으로 판정한다 (29-36). 기록이 없으면(인증 진행 중 · 첫 판정) 지금 값을 기록만 한다. 옮겨진 계좌가 있거나 원하는
   * 서버 집합이 바뀌었으면 끄기 → 재수립, 아니면 새로 본 계좌만 기록에 더한다.
   */
  async #resyncIfChanged(userId: string, reason: string): Promise<boolean> {
    const now = this.#currentSignature(userId);
    if (now === null) return false;
    const synced = this.#syncedSig.get(userId);
    if (synced === undefined) {
      this.#recordSignature(userId, { servers: true });
      return false;
    }
    const moves = this.#movesOf(synced, now);
    if (moves.length === 0 && synced.servers === now.servers) {
      this.#recordSignature(userId, { servers: false });
      return false;
    }
    await this.#sweepThenResync(userId, moves, reason);
    return true;
  }

  /**
   * 지금 서명 (29-36) — 원하는 서버 키 집합(`#sessionPlan` · 지정 첫 적재 전이면 null) · 계좌 → 소유 세션 서버(`allowedAccounts` —
   * 호출마다 소유 술어를 다시 묻는다) · 선언 계좌(`declaredAccounts`). 연결 중이 아니면 null.
   */
  #currentSignature(userId: string): CurrentSignature | null {
    const entry = this.#users.get(userId);
    if (entry === undefined) return null;
    const plan = this.#sessionPlan(entry.dmaUserId);
    if (plan === null) return null;
    const servers = [...new Set(plan.map((i) => i.target?.serverKey ?? i.broker))].sort().join(",");
    const owners = new Map<string, AccountOwner>();
    const known = new Set<string>();
    for (const es of entry.sessions.values()) {
      const s = es.session;
      for (const a of s.declaredAccounts) known.add(a.accountNo);
      for (const a of s.allowedAccounts) {
        known.add(a.accountNo);
        if (!owners.has(a.accountNo)) owners.set(a.accountNo, { serverKey: s.serverKey, broker: s.broker });
      }
    }
    return { servers, owners, known };
  }

  /**
   * 서명을 기록한다 (29-36). 계좌 소유는 **처음 본 계좌만** 더한다(이미 기록된 계좌의 옮겨짐을 덮지 않는다). `servers` 는 세션을 실제로
   * 연 자리(인증 · 세션 추가)에서만 갱신한다 — 세션 상태 이벤트가 바꾸면 「원하는 서버가 늘었는데 세션은 그대로」 를 삼킨다.
   */
  #recordSignature(userId: string, opts: { servers: boolean }): void {
    const now = this.#currentSignature(userId);
    if (now === null) return;
    const synced = this.#syncedSig.get(userId);
    if (synced === undefined) {
      this.#syncedSig.set(userId, { servers: now.servers, owners: now.owners });
      return;
    }
    if (opts.servers) synced.servers = now.servers;
    for (const [accountNo, owner] of now.owners) {
      if (!synced.owners.has(accountNo)) synced.owners.set(accountNo, owner);
    }
  }

  /** 기록 ↔ 지금에서 소유 서버가 바뀐 계좌 (29-36). 지금 어느 세션도 선언하지 않는 계좌는 옮겨짐이 아니다(87 축소 등). */
  #movesOf(synced: UserSignature, now: CurrentSignature): OrderServerMove[] {
    const moves: OrderServerMove[] = [];
    for (const [accountNo, owner] of synced.owners) {
      if (!now.known.has(accountNo)) continue;
      const to = now.owners.get(accountNo)?.serverKey;
      if (to === owner.serverKey) continue;
      moves.push({ accountNo, broker: owner.broker, from: owner.serverKey, to });
    }
    return moves;
  }

  /**
   * (1) 옛 서버 전략 끄기 → (2) 재수립 (29-36 · gh-trade-84 ②(가)). 옮겨지는 계좌를 옛 서버 키로 묶어 서버마다 `sweeper.sweep` —
   * ok 면 레지스터에서 지우고, 아니면 레지스터 · warn 1줄(수 · 서버 키 · 사유 — 계좌 · DMA id 없음)로 남긴다. 자격증명을 얻지 못하면
   * (null · "not_ready" · throw) sweep 을 부를 수 없으므로 그 계좌들을 `no-session`(remaining null)으로 남긴다 — 조용히 건너뛰지
   * 않는다. 어느 경우든 재수립(2)은 진행한다.
   */
  async #sweepThenResync(userId: string, moves: readonly OrderServerMove[], reason: string): Promise<void> {
    const dmaUserIdBefore = this.#users.get(userId)?.dmaUserId ?? "";
    if (moves.length > 0 && this.#sweeper !== null) {
      const groups = new Map<string, { broker: string; accountNos: string[] }>();
      for (const m of moves) {
        const g = groups.get(m.from) ?? { broker: m.broker, accountNos: [] };
        g.accountNos.push(m.accountNo);
        groups.set(m.from, g);
      }
      let creds: DmaCredentials | null | "not_ready";
      let credFailure: string | null = null;
      try {
        creds = await this.#lookupCredentials(userId);
      } catch (err) {
        logger.error({ pgError: safePgError(err), userId }, "[WS] 옛 서버 전략 끄기 — 자격증명 조회 실패");
        creds = null;
        credFailure = "lookup-failed";
      }
      if (creds === null || creds === "not_ready") {
        const why = credFailure ?? (creds === "not_ready" ? "not_ready" : "unauthorized");
        for (const [serverKey, g] of groups) {
          this.#markStale(userId, dmaUserIdBefore, serverKey, g.accountNos, "no-session", null, why);
        }
      } else {
        for (const [serverKey, g] of groups) {
          await this.#sweepAccounts(userId, creds, serverKey, g.broker, g.accountNos);
        }
      }
    }
    // GC-01(29-45) — 그 사용자의 다른 갈래(로그인 백스톱 · 60초 재시도 · sweepMoved) 진행 중 sweep 이 세션을 쥐고 있으면 끝날 때까지
    // 기다린다. 그 sweep 의 반납이 재접속이 만든 새 세션을 건드리지 않게 하는 1차 방어(2차는 sweeper 의 객체 반납). 끝나기만 기다린다 —
    // 실패해도 재수립은 진행한다(fail closed 규율).
    await this.#userSweepsSettled(userId);
    // 상태 프레임 계좌 `movedFrom` — 이번 재수립의 옮겨짐으로 교체한다(옮겨지지 않은 계좌는 지운다).
    this.#movedFrom.set(userId, { accounts: new Map(moves.map((m) => [m.accountNo, m.from])), sessions: null });
    this.resyncUser(userId, reason);
  }

  /**
   * 그 사용자의 진행 중 sweep 이 전부 끝날 때까지 (Phase 29-45 GC-01). 기다리는 사이 새로 붙은 sweep 이 있으면 다시 모은다 — 최대
   * `USER_SWEEP_SETTLE_ROUNDS` 바퀴, 넘으면 warn 1줄(userId · 수만)로 그대로 진행한다(재수립을 무기한 막지 않는다). 거부하지 않는다.
   */
  async #userSweepsSettled(userId: string): Promise<void> {
    const prefix = `${userId}|`;
    for (let round = 0; round < USER_SWEEP_SETTLE_ROUNDS; round += 1) {
      const running = new Set<Promise<void>>();
      for (const [key, lane] of this.#sweepLanes) {
        if (!key.startsWith(prefix)) continue;
        running.add(lane.current);
        if (lane.next !== null) running.add(lane.next.run);
      }
      if (running.size === 0) return;
      await Promise.allSettled(running);
    }
    let left = 0;
    for (const key of this.#sweepLanes.keys()) if (key.startsWith(prefix)) left += 1;
    if (left > 0) {
      logger.warn({ userId, sweeps: left }, "[WS] 진행 중 sweep 이 계속 생김 — 재수립 진행");
    }
  }

  /**
   * 서버 하나에서 끄기 (29-36). 결과를 레지스터에 반영한다 — 예외도 미확인(send-failed · 수 모름)으로 접는다.
   *
   * GC-14(29-45) — 트래커가 있으면 sweeper 에 `stillStale` 을 넘긴다: 그 계좌의 유효 서버가 지금 이 서버면(되돌아옴) 거짓 · 스냅샷에
   * 항목이 없으면 참. sweeper 가 건너뛴 계좌(`skippedAccounts`)는 확인 기록 · 레지스터 확인 대신 `#clearIfOwner` 로 해제한다(다음에 다시
   * 옮겨지면 처음부터 판정). 확인 · 미확인 기록은 건너뛰지 않은 계좌만.
   */
  async #sweepServer(
    userId: string,
    creds: DmaCredentials,
    serverKey: string,
    broker: string,
    accountNos: readonly string[],
  ): Promise<void> {
    const sweeper = this.#sweeper;
    if (sweeper === null) return;
    const owners = this.#owners;
    const opts: StrategySweepOptions = {
      // hub 세션 대여(29-49 · GC-03 · GC-04) — 연결 중 사용자의 세션이면 sweep 동안 hub 가 21 을 미루고 빈 61 · 65 를 귀속 · 팬아웃하지
      // 않는다. 결선되지 않은 임시 세션이면 hub 가 무동작 대여를 준다.
      lend: (s) => this.#hub.lendSession(s),
      ...(owners === null
        ? {}
        : {
            stillStale: (accountNo: string) =>
              owners.snapshotOf(creds.dmaUserId).get(`${broker}|${accountNo}`)?.effective !== serverKey,
          }),
    };
    try {
      const res = await sweeper.sweep({ userId, serverKey, broker, accountNos }, creds, opts);
      const skipped = new Set(res.skippedAccounts);
      if (skipped.size > 0) {
        for (const accountNo of skipped) this.#clearIfOwner(userId, serverKey, accountNo);
        logger.info(
          { userId, serverKey, skipped: skipped.size },
          "[WS] 끄는 사이 그 서버가 다시 주문 서버 — 그 계좌 끄기 생략 · 해제 (GC-14)",
        );
      }
      const swept = accountNos.filter((a) => !skipped.has(a));
      if (res.ok) {
        // 확인 기록(29-44) — 그때 그 계좌의 소유 서버를 남긴다(로그인 백스톱 · sweepMoved 중복 판정 원천).
        const now = owners?.snapshotOf(creds.dmaUserId);
        for (const accountNo of swept) {
          this.#stale?.confirm(userId, serverKey, accountNo);
          if (now !== undefined) {
            this.#confirmedOwner.set(sweepKey(userId, serverKey, accountNo), snapshotEntryOf(now, accountNo)?.owner);
          }
        }
        return;
      }
      if (swept.length > 0) this.#markStale(userId, creds.dmaUserId, serverKey, swept, res.reason, res.remaining, res.reason);
    } catch (err) {
      logger.error(
        { userId, serverKey, error: err instanceof Error ? err.message : String(err) },
        "[WS] 옛 서버 전략 끄기 예외",
      );
      this.#markStale(userId, creds.dmaUserId, serverKey, accountNos, "send-failed", null, "exception");
    }
  }

  /**
   * 끄지 못한 계좌를 레지스터에 남기고 warn 1줄 (29-36 fail closed). `remaining` 은 그 서버 대상 계좌 전체의 켜진 수라 계좌별로는
   * 대상이 1개일 때만 그대로 싣고, 여럿이면 null(계좌별 수를 모른다)이다. 로그는 userId · 서버 키 · 수 · 사유만(계좌 · DMA id 없음).
   */
  #markStale(
    userId: string,
    dmaUserId: string,
    serverKey: string,
    accountNos: readonly string[],
    reason: StrategySweepFailReason,
    remaining: number | null,
    detail: string,
  ): void {
    const at = this.#now();
    for (const accountNo of accountNos) {
      this.#confirmedOwner.delete(sweepKey(userId, serverKey, accountNo));
      this.#stale?.set({
        userId,
        dmaUserId,
        serverKey,
        accountNo,
        remaining: accountNos.length === 1 ? remaining : null,
        reason,
        at,
      });
    }
    logger.warn(
      { userId, serverKey, count: remaining, accounts: accountNos.length, reason, detail },
      `[WS] 옛 서버 ${serverKey} 활성 전략 ${remaining ?? "?"}건 — 끄지 못함 (재수립은 진행 · 클라(OCX)에서 꺼야 한다)`,
    );
  }

  /**
   * 연결 중(인증 완료 · DMA 세션 보유) 사용자 요약 (Phase 29-21). `AdminSessionSync` 가 87 에 그 DMA 유저 계좌가 처음 실린 서버를
   * 쥐지 않은 사용자를 고를 때 쓴다. **내부 결선 전용** — dmaUserId 를 로그 · 프레임에 싣지 않는다(D-19 · T-19-14).
   */
  connectedUsers(): Array<{ userId: string; dmaUserId: string; serverKeys: string[] }> {
    return [...this.#users].map(([userId, entry]) => ({
      userId,
      dmaUserId: entry.dmaUserId,
      serverKeys: [...entry.sessions.keys()],
    }));
  }

  /**
   * 연결 중 사용자의 증권사 세션을 지금 `brokersFor` 에 맞춰 **더한다** (Phase 29-21 · CONTEXT 「87 에 처음 나타난 증권사 →
   * 연결 중 사용자에게 그 증권사 세션 acquire」). 인증 경로(5)와 같은 규율이다: 그 사용자의 살아 있는 연결마다 `acquireFor`
   * (참조계수 · `conn.acquiredServers` — close 가 반납) → `hub.attach` → entry 결선 → 병합 상태 프레임 재송신.
   *
   * - 빠진 증권사가 없으면 아무것도 하지 않는다(자격증명 조회도 없다). 세션을 닫지 않는다 — 증권사 매핑에서 빠진 세션은 다음
   *   인증의 `retainSessions` 몫이다(세션 수명은 SessionManager).
   * - 자격증명을 다시 조회한다(비밀번호는 fanout 에 남기지 않는다 · D-19). 권한 없음 · 미적재 · 조회 실패 · DMA 연결이 그 사이
   *   바뀜이면 건너뛴다(권한 회수는 `revokeUser` 경로 몫).
   * - 그 증권사 주문 서버가 없으면(acquire null) warn 뒤 그 증권사만 건너뛴다.
   *
   * @returns 새로 결선한 세션 수
   */
  async refreshUserSessions(userId: string): Promise<number> {
    const entry = this.#users.get(userId);
    if (entry === undefined) return 0;
    if (this.#missingSessions(entry).length === 0) return 0;

    let creds: DmaCredentials | null | "not_ready";
    try {
      creds = await this.#lookupCredentials(userId);
    } catch (err) {
      logger.error({ pgError: safePgError(err), userId }, "[WS] 세션 갱신 — 자격증명 조회 실패, 건너뜀");
      return 0;
    }
    // await 사이에 연결이 다 닫혔거나(entry 교체) DMA 연결이 바뀌었으면 손대지 않는다.
    const current = this.#users.get(userId);
    if (creds === null || creds === "not_ready" || current === undefined || current.dmaUserId !== creds.dmaUserId) return 0;

    const added: DmaSession[] = [];
    for (const item of this.#missingSessions(current)) {
      let session: DmaSession | null = null;
      for (const conn of current.conns) {
        const s = this.#acquireItem(userId, item, creds);
        if (s === null) break;
        conn.acquiredServers.push(s.serverKey);
        session = s;
      }
      if (session === null) {
        logger.warn(
          { userId, broker: item.broker, ...(item.target !== undefined ? { serverKey: item.target.serverKey } : {}) },
          "[WS] 세션 갱신 — 주문 서버 없음, 그 증권사만 건너뜀",
        );
        continue;
      }
      this.#hub.attach(session);
      added.push(session);
    }
    if (added.length === 0) return 0;
    this.#bindSessions(current, userId, added);
    this.#deliver(userId, this.#mergedStateFrame(userId));
    logger.info(
      { userId, added: added.map((s) => s.serverKey), conns: current.conns.size },
      "[WS] 87 반영 — 연결 중 사용자에 증권사 세션 추가 (재접속 없음)",
    );
    return added.length;
  }

  /**
   * 열 세션 목록 (29-33). `serversFor` 경로면 (유저, 서버) 대상(null = 지정 첫 적재 전), 아니면 종전 `brokersFor` 증권사 목록.
   */
  #sessionPlan(dmaUserId: string): SessionPlanItem[] | null {
    if (this.#serversFor === null) return this.#brokersFor(dmaUserId).map((broker) => ({ broker }));
    const targets = this.#serversFor(dmaUserId);
    return targets === null ? null : targets.map((target) => ({ broker: target.broker, target }));
  }

  /** 열 세션 1건을 얻는다 — 대상이 있으면 `acquireOn`, 없으면 종전 `acquireFor`(그 증권사 주문 서버 없음 = null). */
  #acquireItem(userId: string, item: SessionPlanItem, creds: DmaCredentials): DmaSession | null {
    if (item.target !== undefined && this.#sessions.acquireOn !== undefined) {
      return this.#sessions.acquireOn(userId, item.target, creds);
    }
    return this.#sessions.acquireFor(userId, item.broker, creds);
  }

  /**
   * 열라는데 entry 가 아직 쥐지 않은 세션 — `serversFor` 경로는 빠진 **서버 키**(대상 키 − 쥔 키 · 29-33), 종전 경로는 빠진 증권사.
   * 지정 첫 적재 전(null)이면 없다.
   */
  #missingSessions(entry: UserEntry): SessionPlanItem[] {
    const plan = this.#sessionPlan(entry.dmaUserId) ?? [];
    if (this.#serversFor !== null) {
      return plan.filter((i) => i.target !== undefined && !entry.sessions.has(i.target.serverKey));
    }
    const have = new Set([...entry.sessions.values()].map((es) => es.session.broker));
    return plan.filter((i) => !have.has(i.broker));
  }

  /** `closeAll()` 별칭(즉시 terminate). 15-04 테스트 하네스가 쓰는 이름이다. */
  async close(): Promise<void> {
    await this.closeAll();
  }

  // ----------------------------------------------------------
  // 연결 수명
  // ----------------------------------------------------------

  #onConnection(ws: WebSocket): void {
    const conn: Conn = {
      ws,
      userId: null,
      unauthorized: false,
      authInFlight: false,
      acquiredServers: [],
      isAlive: true,
      authTimer: null,
      keys: new Map(),
      overflows: 0,
      rateTokens: INBOUND_RATE_BURST,
      rateRefilledAtMs: Date.now(),
      rateWarned: false,
    };
    this.#conns.add(conn);

    // 인증 전에는 아무 상태도 만들지 않는다 — 미인증 연결이 붙들 수 있는 자원이 타이머 1개뿐이다.
    conn.authTimer = setTimeout(() => {
      conn.authTimer = null;
      logger.warn({ timeoutMs: this.#authTimeoutMs }, "[WS] 인증 시간 초과 — 연결 종료");
      ws.close(RELAY_WS_CLOSE.AUTH_TIMEOUT, "auth timeout");
    }, this.#authTimeoutMs);

    ws.on("pong", () => {
      conn.isAlive = true;
    });
    ws.on("error", (err) => {
      logger.warn({ err, userId: conn.userId }, "[WS] 소켓 오류");
    });
    ws.on("message", (raw: RawData, isBinary: boolean) => {
      void this.#onMessage(conn, raw, isBinary);
    });
    ws.on("close", (code) => this.#onClose(conn, code));
  }

  async #onMessage(conn: Conn, raw: RawData, isBinary: boolean): Promise<void> {
    if (isBinary) {
      // 계약은 JSON 텍스트뿐이다. 바이너리는 프로토콜 위반이다.
      this.#reject(conn, "binary frame");
      return;
    }

    const msg = parseInbound(raw.toString());
    if (msg === null) {
      this.#reject(conn, "bad message");
      return;
    }

    if (conn.userId === null) {
      await this.#onFirstMessage(conn, msg);
      return;
    }
    this.#onAuthedMessage(conn, conn.userId, msg);
  }

  /** 첫 메시지는 반드시 `{t:"auth"}` 다 (D-11). */
  async #onFirstMessage(conn: Conn, msg: RelayInboundWire): Promise<void> {
    if (msg.t !== "auth") {
      // 인증 전 구독은 무시가 아니라 종료다.
      this.#reject(conn, "auth required");
      return;
    }
    if (conn.authInFlight) {
      logger.warn("[WS] 인증 진행 중 추가 메시지 — 무시");
      return;
    }
    conn.authInFlight = true;
    this.#clearAuthTimer(conn);

    const userId = await verifyToken(this.#supabase, msg.token);
    if (userId === null) {
      conn.ws.close(RELAY_WS_CLOSE.AUTH_TIMEOUT, "invalid token");
      return;
    }
    if (conn.ws.readyState !== WebSocket.OPEN) {
      logger.info({ userId }, "[WS] 인증 왕복 중 연결 종료 — 세션을 만들지 않는다");
      return;
    }

    let creds: DmaCredentials | null | "not_ready";
    try {
      creds = await this.#lookupCredentials(userId);
    } catch (err) {
      // 장애다 — "권한 없음"으로 위장하지 않는다. 브라우저는 재접속 가치가 있는 close 로 받는다.
      // `err` 는 `getDmaCredentials` 가 던진 **PostgREST 원문**이다 (16-38 / R2-CR-03).
      // `dma_credentials` 행에는 `dma_password_enc` 가 있으므로 `details` 를 싣지 않는다.
      logger.error({ pgError: safePgError(err), userId }, "[WS] 자격증명 조회 실패 — 연결 종료");
      this.#send(conn, { t: "state", s: "failed", msg: "자격증명 확인에 실패했습니다" });
      conn.ws.close(1011, "credential lookup failed");
      return;
    }
    if (creds === "not_ready") {
      // 접근 맵 첫 적재 전 · 적재 실패 지속(Phase 29) — 위 조회 실패와 같은 장애다. 「권한 없음」 으로 위장하지 않는다.
      logger.error({ userId }, "[WS] 접근 맵 미적재 — 연결 종료(재접속 가치 있는 장애)");
      this.#send(conn, { t: "state", s: "failed", msg: "자격증명 확인에 실패했습니다" });
      conn.ws.close(1011, "credential lookup failed");
      return;
    }
    if (conn.ws.readyState !== WebSocket.OPEN) return;

    conn.userId = userId;

    if (creds === null) {
      // 연결을 끊지 않는다 — 호가창이 "권한 없음" 배지를 그려야 한다 (D-12).
      conn.unauthorized = true;
      logger.warn({ userId }, "[WS] DMA 권한 없음(자격증명 미등록 · viewer · 승인 대기 · DMA 연결 없음) — 연결 유지, 구독 거부");
      this.#send(conn, { t: "state", s: "unauthorized" });
      return;
    }

    // 29-20 (D-18) — 증권사마다 세션을 연다(`brokersFor` · 미주입 = KB 만). 증권사 안 주문 서버는 SessionManager 가 세션
    // 생성 때 고른다(D-10). 29-33 (G-1) — `serversFor` 결선이면 (유저, 서버) 대상마다 `acquireOn` 이다(계좌별 주문 서버).
    // 열린 세션은 바로 `conn.acquiredServers` 에 적는다 — 중간에 끝나도 close 가 전부 반납한다.
    const plan = this.#sessionPlan(creds.dmaUserId);
    if (plan === null) {
      // 계좌별 주문 서버 지정 첫 적재 전(29-33) — 지정을 모른 채 기본 서버로 열면 다른 서버로 지정한 계좌 주문이 샌다.
      // 접근 맵 미적재와 같은 장애 갈래다(「권한 없음」 으로 위장하지 않는다 · 재접속 가치 있음).
      logger.error({ userId }, "[WS] 계좌별 주문 서버 미적재 — 연결 종료(재접속 가치 있는 장애)");
      this.#send(conn, { t: "state", s: "failed", msg: "자격증명 확인에 실패했습니다" });
      conn.ws.close(1011, "credential lookup failed");
      return;
    }
    const failNoKbOrderServer = (): void => {
      // 레지스트리에 KB 주문 서버가 없다 — 세션 없이 연결을 붙잡아 두면 구독 · 주문이 전부 「세션 없음」으로 막힌 채
      // 화면이 멎는다. 자격증명 조회 실패와 같은 갈래(failed + 1011 · 재접속 가치 있는 장애)로 끝낸다.
      logger.error({ userId, broker: "KB" }, "[WS] 주문 서버 없음 — 세션을 열지 못해 연결 종료");
      this.#send(conn, { t: "state", s: "failed", msg: "실시간 세션이 없습니다. 주문 서버가 지정되지 않았습니다." });
      conn.ws.close(1011, "no order server");
    };
    // 29-33 — (유저, 서버) 대상에 KB 가 없다 = KB 기본 주문 서버도 없다(serversFor 는 KB 를 늘 넣는다). 종전 KB null 갈래.
    if (this.#serversFor !== null && !plan.some((i) => i.broker === "KB")) {
      failNoKbOrderServer();
      return;
    }
    const sessions: DmaSession[] = [];
    for (const item of plan) {
      const session = this.#acquireItem(userId, item, creds);
      if (session === null) {
        if (item.broker !== "KB") {
          // 그 증권사 주문 서버가 그 사이 빠졌다 — 그 증권사만 건너뛴다(KB 화면은 그대로 선다).
          logger.warn({ userId, broker: item.broker }, "[WS] 주문 서버 없음 — 그 증권사 세션만 건너뜀");
          continue;
        }
        failNoKbOrderServer();
        return;
      }
      conn.acquiredServers.push(session.serverKey);
      sessions.push(session);
    }
    if (sessions.length === 0) {
      // `brokersFor` 가 빈 목록을 줬다(계약 위반 — 운영 결선은 KB 를 늘 넣는다). 「세션 없음」 화면으로 멎지 않게 같은 갈래.
      logger.error({ userId }, "[WS] 열 증권사 세션 없음 — 연결 종료");
      this.#send(conn, { t: "state", s: "failed", msg: "실시간 세션이 없습니다. 주문 서버가 지정되지 않았습니다." });
      conn.ws.close(1011, "no order server");
      return;
    }
    for (const session of sessions) this.#hub.attach(session);
    this.#register(conn, userId, sessions, creds.dmaUserId);
    // 29-44 — 로그인 백스톱(등록은 됐지만 주문 서버가 아닌 서버의 그 계좌 전략 끄기). 세션을 연 뒤라 그 세션을 재사용한다 ·
    // 인증 응답을 기다리게 하지 않는다(병행).
    const backstopCreds = creds;
    void this.#backstopSweep(userId, backstopCreds).catch((err: unknown) =>
      logger.error({ userId, error: err instanceof Error ? err.message : String(err) }, "[WS] 로그인 백스톱 예외"),
    );

    // 인증 ACK 겸 배지 초기값. **브라우저는 이 프레임을 받은 뒤에야 구독을 보낸다**
    // (15-12 `use-relay-socket` 계약) — 빠뜨리면 화면이 영원히 비어 있다.
    // 증권사 세션이 여럿이면 병합 프레임이다(계좌 합집합 · 어느 세션이든 ready 면 ready — D-18).
    this.#send(conn, this.#mergedStateFrame(userId));

    // 잔고·미체결 캐시가 있으면 즉시 내린다 (D-23/D-37). 계좌 데이터는 종목 구독과
    // 무관하므로 `sub` 을 기다리지 않는다 — 기다리면 아무 종목도 열지 않은 탭이
    // 영원히 빈 잔고를 본다. 캐시가 없으면(첫 세션) 곧 오는 66 스냅샷이 채운다.
    for (const acct of this.#hub.getAccountStates(userId)) this.#send(conn, acct);

    // 전략 스냅샷도 **같은 이유로 구독을 기다리지 않는다** (D-12). 상따·VI 는 계좌 단위라
    // 종목과 무관하고, 브라우저는 이것을 따로 요청하지도 않는다 — 기다리면 아무 종목도
    // 열지 않은 탭이 영원히 스켈레톤을 본다. 캐시는 16-06 이 Ready 프리페치(24/21/34)로
    // 채워 두었고, 여기서는 **방금 인증한 그 연결에만** 내린다(계좌 스냅샷과 동일).
    //
    // ⚠️ `lc.snap` 은 hub 가 게이트웨이 64 를 **받았을 때만** 캐시에서 내린다 (18-26 /
    //    GC-IN-02) — 그때의 빈 배열은 「등록 전략 없음」의 확정 정보다. 모르면(콜드 세션 ·
    //    세션 교체 직후) **보내지 않고**, 곧 오는 64 팬아웃이 이 연결의 첫 `lc.snap` 이 된다.
    //    VI 설정의 3상태 규율과 같다. 빈 캐시를 `lc.snap []` 으로 내리면 브라우저가 「모름」을
    //    「없음」으로 읽고 포커스 보류를 거짓 확정 위에서 판정한다.
    // ⚠️ `vi.list` 는 **비어 있어도 1프레임 보낸다** — 안 보내면 브라우저는 「아직 안 왔다」와
    //    구분하지 못해 계속 스켈레톤이다. (이 규율은 18-26 에서 바꾸지 않았다 — `vi.list`
    //    에는 「모름」 으로 판정을 내리는 소비처가 없다.)
    // ⚠️ VI 설정은 슬롯 3상태 — 모르는 슬롯(61 을 아직 못 받았다)은 **보내지 않는다.** 지어낸
    //    「미등록」을 내리면 브라우저가 사용자가 입력 중인 금액을 지운다(16-06 결정 2). `null`(조회
    //    결과 미등록)은 확정이므로 보낸다.
    if (this.#hub.hasLimitChaserList(userId)) {
      this.#send(conn, { t: "lc.snap", items: this.#hub.getLimitChasers(userId) });
    }
    // VI 설정은 **(계좌, 거래소) 슬롯마다 1건**이다 (Phase 32 D-17 · slot-only) — hub 가 아는 슬롯 전량을 `vi.slot` 으로 내린다.
    // 3상태 규율은 슬롯마다 **독립**이다 — 아는 슬롯만 싣는다. 구 거래소 병합 `vi` 는 더 내지 않는다(구 탭은 VI 「모름」 — 사용자 결정).
    // 지운 슬롯은 hub 가 연결 중 브라우저에 `vi.slot.clear` 로 이미 알렸다(quick-261017-daz · IN-04) — replay 는 아는 슬롯만이다.
    for (const { a, x, cfg } of this.#hub.getViSlotsAll(userId)) this.#send(conn, { t: "vi.slot", a, x, cfg });
    this.#send(conn, { t: "vi.list", snap: true, items: this.#hub.getViOrders(userId) });

    // 신규 푸시 3종의 스냅샷 (17-03 / D-03). **두 프레임의 규율이 다르다:**
    // ⚠️ `rate.cross.snap` 은 `vi.list` 와 같다 — **비어 있어도 1프레임 보낸다.** (18-26 의
    //    `lc.snap` 게이트를 여기 넓히지 않는다 — 76 은 로그인 전 연결에도 오고, 이 결함과 무관하다.)
    //    빈 배열은 「지금 돌파한 종목이 없다」는 확정 정보이고, 안 보내면 브라우저는
    //    「아직 안 왔다」와 구분하지 못해 계속 스켈레톤이다. 76 은 로그인 전 연결에도 오므로
    //    이 캐시에는 인증이 끝나기 전에 열린 돌파도 이미 들어 있다 (T-17-07).
    // ⚠️ `queued.window` 는 `vi` 와 같다 — `getQueuedWindow` 가 `undefined`(77 을 한 번도
    //    못 받았다)면 **보내지 않는다.** 지어낸 창 상태를 내리면 브라우저가 「예약 가능」
    //    같은 거짓 라벨을 그리고, 그것을 보고 낸 주문은 서버가 거부한다.
    this.#send(conn, { t: "rate.cross.snap", items: this.#hub.getRateCrossItems(userId) });
    const queuedWindow = this.#hub.getQueuedWindow(userId);
    if (queuedWindow !== undefined) this.#send(conn, queuedWindow);
    // ⚠️ `user.settings` 도 `queued.window` 와 같다 (Phase 27) — 84 를 한 번도 못 받았으면(`undefined`) **보내지 않는다.**
    //    모르면 보내지 않는다 — 지어낸 `present=false` 를 내리면 `/me` 가 「서버 저장값 없음」 거짓 칩을 그린다.
    //    Phase 32 D-14a — 84 는 서버마다 따로다: 84 를 받은 서버마다 1프레임(`serverKey` 실림)이고 **primary 서버 것이 마지막**이다
    //    (RESEARCH A3 — 구 webapp 은 마지막 프레임을 쓰므로 relay 배포 ~ push 사이 구 /me 가 primary 값, 곧 구 탭 42 가 가는 곳을 본다).
    for (const userSettings of this.#hub.getUserSettingsAll(userId)) this.#send(conn, userSettings);
    // ⚠️ `unf.progress` snap:true 는 `rate.cross.snap` 과 같다 — **비어 있어도 1프레임 보낸다** (25-06).
    //    빈 배열은 「지금 보이는 진행 중 대기 없음」의 확정 정보이고, 웹은 snap 이면 Map 을 전량 교체한다
    //    (새 탭 · 재접속 뒤 옛 진행률이 남지 않는다). 83 은 Broadcast 라 캐시에는 hub 가 세션 허용 계좌로
    //    거르고 주문자를 뺀 항목만 있다(T-25-24 · T-25-25). 라이브 83 은 hub `fanout` 이벤트 경로 그대로다.
    this.#send(conn, { t: "unf.progress", snap: true, entries: this.#hub.getQueueProgressEntries(userId) });

    // ⚠️ `nxt.snap` 은 `lc.snap` 과 같다 — 집합이 **적재돼 있을 때만** 보낸다 (quick-260923-pq2).
    //    적재 전(콜드 부팅 · 57 미수신)의 「모름」을 빈 배열로 내리면 브라우저가 모든 종목에서
    //    NXT 를 지우는 거짓 확정이 된다. `vi.list`·`rate.cross.snap` 의 「비어도 보낸다」와
    //    **다르다** — 저쪽 빈 배열은 확정 정보다. 적재가 뒤에 끝나면 `updated` 재전송이 이
    //    연결의 첫 `nxt.snap` 이 된다.
    const nxtSnap = this.#nxtSnapFrame();
    if (nxtSnap !== null) this.#send(conn, nxtSnap);

    // `journal.state` 도 `nxt.snap` 과 같다 — relay 가 기록 연결 상태를 **알 때만** 보낸다
    // (Phase 19 D-04 (a)). 관찰자 비활성·판정 전의 「모름」 을 live/delayed 로 지어내지 않는다.
    const journalFrame = this.#journalState?.frame() ?? null;
    if (journalFrame !== null) this.#send(conn, journalFrame);
    // `quote.state` 도 `journal.state` 와 같다 — relay 가 시세 연결 상태를 **알 때만** 보낸다(Phase 26 D-01).
    // quote 연결 disabled · 판정 전의 「모름」 을 live/down 으로 지어내지 않는다.
    const quoteFrame = this.#quoteState?.frame() ?? null;
    if (quoteFrame !== null) this.#send(conn, quoteFrame);
    // ⚠️ `accum.prices` snap:true 는 `rate.cross.snap` 과 같다 — **비어 있어도 1프레임 보낸다** (quick-261104-nxs).
    //    빈 배열은 「95 값을 아는 종목 없음」 의 확정 정보다 — 웹은 snap 이면 Map 을 전량 교체하므로 옛 소켓의 값이
    //    지워지고 매집 패널은 그 종목들을 구독 폴백으로 돌린다(구 서버 = 95 부재 = 늘 빈 배열).
    this.#send(conn, { t: "accum.prices", snap: true, items: this.#hub.getAccumPrices() });
  }

  /** 현재 NXT 거래가능 집합 프레임. 원천이 없거나 아직 모르면 `null` (quick-260923-pq2). */
  #nxtSnapFrame(): RelayNxtSnapMsg | null {
    const isins = this.#nxtTradable?.nxtTradableIsins() ?? null;
    if (isins === null) return null;
    // 전송용 복사 1회 — 원천이 보관하는 배열 참조를 프레임에 싣지 않는다.
    return { t: "nxt.snap", isins: [...isins] };
  }

  /**
   * 재적재된 NXT 집합을 인증된 모든 연결에 내린다 (quick-260923-pq2).
   *
   * 전 사용자 순회는 여기뿐이다 — 내리는 값이 사용자 데이터가 아니라 공개 마스터 파생 집합이라
   * T-15-02(사용자 격리)와 무관하다. `#users` 만 돌므로 미인증·자격증명 미등록 연결에는 가지
   * 않는다. 크기 ≈ NXT 종목 수백~천 개 × 12자 ≈ 10~15KB, 연결당 하루 1회 — 백프레셔 규율은
   * `#send` 가 쥔다.
   */
  #broadcastNxtSnap(): void {
    const frame = this.#nxtSnapFrame();
    if (frame === null) return;
    for (const entry of this.#users.values()) {
      for (const conn of entry.conns) this.#send(conn, frame);
    }
  }

  /**
   * 95 매집 현재가 묶음을 인증된 모든 연결에 내린다 (quick-261104-nxs).
   *
   * `#broadcastNxtSnap` 과 같은 순회다 — `#users` 만 돌므로 미인증 · 자격증명 미등록 연결에는 가지 않는다. 싣는 것은
   * isin · 가격 · 등락률뿐인 공개 시세 파생값이라 T-15-02(사용자 격리)와 무관하다(사용자 데이터 경로 `"fanout"` 과 섞지
   * 않는다). 정기 묶음은 300ms 마다 값이 바뀐 종목만이라 프레임이 작다 — 백프레셔 규율은 `#send` 가 쥔다.
   */
  #broadcastAccumPrices(msg: RelayAccumPricesMsg): void {
    for (const entry of this.#users.values()) {
      for (const conn of entry.conns) this.#send(conn, msg);
    }
  }

  #onAuthedMessage(conn: Conn, userId: string, msg: RelayInboundWire): void {
    // ④ 인바운드 상한을 **가장 먼저** 본다 (T-16-06). sub/unsub 도 같은 버킷을 쓴다 —
    //    경로마다 버킷이 갈리면 합계 상한이 없는 것과 같다.
    if (!this.#allowInbound(conn, userId, msg.t)) return;

    if (msg.t === "auth") {
      // 재인증으로 사용자를 바꾸는 경로를 열지 않는다 (T-15-03). 무시하되 기록은 남긴다.
      logger.warn({ userId }, "[WS] 이미 인증된 연결의 재인증 시도 — 무시");
      return;
    }

    if (conn.unauthorized) {
      // 구독을 만들지 않고 같은 상태를 되돌린다 — 브라우저가 이유를 계속 표시할 수 있게 (D-12).
      logger.warn({ userId, t: msg.t }, "[WS] 권한 없는 사용자의 구독 요청 — 거부");
      this.#send(conn, { t: "state", s: "unauthorized" });
      return;
    }

    // ------------------------------------------------------------------
    // 전략 4종 (D-01). **`keyOf` 앞**이다 — `isin`/`ex` 가 없는 메시지들이므로 시세 구독
    // 좁히기보다 먼저 갈라야 한다 (16-RESEARCH Pitfall 14).
    //
    // 네 분기 모두 `order-api.ts` 의 ①②③ 순서를 그대로 이식한다:
    //   ① Ready 세션 확인 → ② 계좌 화이트리스트 대조 → ③ 조립·송신.
    // 어느 단계에서 멈추든 **로그 + 거부 프레임**을 남긴다. `vi.confirm`/`strategies.disable`
    // 은 계좌 필드가 없으므로 ② 를 건너뛴다.
    //
    // ★ `lc.set` 만 **②-1 ISIN → 시장 해석** 단계가 하나 더 있다 (WR-03 / D-28). 브라우저가
    //   `market` 을 싣지 않으므로 relay 가 `SymbolMap` 으로 풀어 채운다 — 등록·수정은 못 풀면
    //   거부다. `order.new` 가 이미 같은 규율이고(`order-handler.ts` 게이트 ③-1) `lc.set` 만
    //   예외였다. **단, 철거(삭제)는 이 관문을 지나지 않는다** (GC-WR-04, 아래 참조).
    // ★ 이어서 **②-2 무장 조건 검사** — 발주가·수량 0 인 게이트는 켤 수 없다 (WR-06).
    // ------------------------------------------------------------------
    if (msg.t === "lc.set") {
      const session = this.#strategySession(conn, userId, msg.t, msg.cfg.accountNo);
      if (session === null) return;
      if (!this.#accountAllowed(conn, session, userId, msg.t, msg.cfg.accountNo)) return;
      // ②-0 구 탭 관용 (F-4 · Pitfall 3 · 24-03). 세션 · 계좌 가드 **뒤**다 — 허용 목록 밖 계좌는
      //      종전 거부 문구 그대로 끝난다(판정 순서 불변 · T-24-14).
      //
      //   · 신필드 12개가 전부 있다 → 새 클라. 그대로 간다.
      //   · 없고 게이트 4종이 전부 OFF(철거) → 12키를 중립값으로 채워 `buy3_schema=1` 로 중계한다.
      //     삭제는 설정값과 무관하고, 막으면 옛 탭이 무장을 풀 수 없다(T-16-44 · T-24-42).
      //   · 없고 게이트가 하나라도 켜짐 → 게이트웨이 0바이트 · 거부 프레임 1건 · **소켓 유지**
      //     (`#reject` 금지 — 끊으면 재접속 → 재확정 → 재종료 루프가 된다 · T-24-11).
      //
      //   ★ 구 탭 프레임을 `buy3_schema=0` 레거시로 중계하는 분기는 두지 않는다 — 그 경로가 서버에서
      //     「선매수만 켠 등록」이 된다(RESEARCH A1 · T-24-15).
      let cfg = buy3CfgOf(msg.cfg);
      if (cfg === null) {
        if (!this.#isTeardown(msg.cfg)) {
          // 계좌번호는 싣지 않는다 (T-16-45).
          logger.warn(
            { userId, t: msg.t, isin: msg.cfg.isin },
            "[WS] 구 탭 lc.set(신필드 없음) — 거부 프레임으로 답하고 소켓 유지",
          );
          this.#send(conn, rejectFrame(LC_LEGACY_SET_REJECT_TEXT, "", msg.cfg.isin, msg.t));
          return;
        }
        cfg = withNeutralBuy3(msg.cfg);
      }
      // ②-0′ 구 탭 금액 8필드 되싣기 (Phase 31 WR-01) — 금액 키가 없는 칸만 그 키의 최신 에코로 채운다.
      //      부재를 0 으로 지어 보내면 서버가 0 을 저장해 C# 상따창의 만원 원값이 지워진다(`#withEchoAmounts`).
      cfg = this.#withEchoAmounts(userId, cfg);
      // ②-1 시장 해석은 **게이트 상태로 갈린다** (R2-CR-01 / GC-WR-04 / T-16-55).
      //
      // 갈림의 근거는 클라이언트가 자칭하는 `crud` 가 **아니라** 게이트 4종의 실제 상태다
      // (`#isTeardown`). `crud` 는 인바운드 필드라 브라우저·옛 탭·임의 wss 가 값을 정하고,
      // 자칭을 가드 면제 조건으로 쓰면 한 프레임이 이 관문과 아래 ②-2 를 **동시에** 지난다
      // (R2-CR-01). 계약의 정본도 게이트다 — `packages/shared/src/relay.ts:136-141`.
      //
      // `#isTeardown(cfg)` 인 요청은 「전략을 내린다」는 뜻이고, 그것을 시장 해석 실패로 막으면
      // 상장폐지·마스터 미로딩 종목의 전략을 **영원히 못 지우는** 상태가 만들어진다. UI 가
      // `gateBlocked` 에 「끄는 것은 언제나 허용한다 — 무장 해제를 막으면 그게 더 위험하다」
      // (T-16-44)고 적어 둔 규율의 **서버측 대응**이 이 분기다.
      //
      // 반대로 등록·수정(게이트가 **하나라도** 켜짐)은 `crud` 가 무엇으로 오든 **완전히
      // 그대로**다 — `#strategyMarket` 이고, 못 풀면 거부다. 여기를 함께 느슨하게 하면 기본값
      // `"K"` 로 코스닥 전략을 코스피로 등록하는 경로가 열린다 (16-25 truth 41 / T-16-42) —
      // 그래서 두 경로가 같은 함수를 쓰지 않는다.
      const teardown = this.#isTeardown(cfg);
      // `crud:"D"` 인데 게이트가 켜져 있는 프레임은 계약과 어긋난다 — 정상 브라우저는 `crud` 를
      // `crudOf(gates)` 로 파생시키므로 이 조합을 만들 수 없다. 조용히 통과시키지 않고 운영
      // 신호를 남긴다(S-5). 계좌번호는 싣지 않는다 (T-16-45) — `isin`·`crud` 와 사유만.
      if (!teardown && cfg.crud === "D") {
        logger.error(
          { userId, t: msg.t, isin: cfg.isin, crud: cfg.crud },
          '[WS] crud:"D" 인데 게이트가 켜져 있다 — 철거로 보지 않고 등록 경로 가드를 적용한다',
        );
      }
      const market = teardown
        ? this.#teardownMarket(userId, msg.t, cfg)
        : this.#strategyMarket(conn, userId, msg.t, cfg.isin);
      if (market === null) return;
      // ②-2 무장 가드도 철거에는 걸리지 않는다 — 판정은 `#strategyArmable` 안에 있다(호출부가
      // 아니라 함수가 소유해야 나중에 호출부가 늘어도 규율이 갈리지 않는다).
      if (!this.#strategyArmable(conn, userId, msg.t, cfg)) return;
      // ②-3 change_mask (gh-trade Phase 44 · quick-261030-kpg). `changed` 없음(구 탭 · 배포 전 webapp) → 마스크 없음 =
      //      종전 schema(≤5 = 서버 전체 반영). 있으면 비트 표 + 짝 수량 규칙(gh-trade D-10)으로 uint64 를 만든다 → schema 6.
      //      철거 · 구 탭 withNeutralBuy3 경로도 이 줄을 지난다(구 탭은 changed 가 없고, 새 탭 철거는 서버가 마스크 무관 — D-07).
      //
      //   ★ 비트 표 밖 이름이 하나라도 있으면 **마스크 없이 종전 전체 반영으로 폴백 + warn 1줄**이다(거부하지 않는다):
      //     ① 사용자 편집이 버려지지 않는다(전체 반영이 그 값을 싣는다 — 일부 비트만 세우면 그 칸이 조용히 버려진다)
      //     ② 실패 모양 = 지금 운영 동작(서버도 D-14 warn 으로 관측)
      //     ③ 거부하면 배포 순서가 어긋난 날(webapp 이 새 비트 이름을 relay 보다 먼저 보냄) 웹 상따 수정이 전면 차단된다
      //     ④ 무로그 fail-safe 금지 — warn 1줄(userId · isin · 이름 최대 5개 · 개수). 계좌번호 · 값 · bigint 는 싣지 않는다(T-16-45).
      let changeMask: bigint | undefined;
      if (msg.changed !== undefined) {
        const { mask, unknown } = lcChangeMaskOf(msg.changed, cfg);
        if (unknown.length > 0) {
          logger.warn(
            { userId, t: msg.t, isin: cfg.isin, unknown: unknown.slice(0, 5), unknownCount: unknown.length },
            "[WS] lc.set changed 에 비트 표 밖 이름 — change_mask 없이 종전 전체 반영(buy3_schema ≤5)",
          );
        } else {
          changeMask = mask;
        }
      }
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        // ★ 시장 구분은 **여기서** 얹는다. 조립기에 기본값을 두지 않는 것이 규율이다 —
        //   기본값 "K" 는 코스닥 전략을 코스피로 등록시킨다 (Pitfall 7).
        buildSetLimitChaserReq({ ...cfg, market, ...(changeMask === undefined ? {} : { changeMask }) }),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    // ★ `lc.arm` 은 `lc.set` **바로 뒤**다 — 같은 전략 표면이고 같은 4단 형식을 쓴다.
    //
    //   다만 `lc.set` 의 ②-1 시장 해석과 ②-2 무장 가드는 **적용하지 않는다**. 래치 요청에는
    //   `market` 도 게이트 값도 실리지 않고(본문은 전략 키 하나다), 무장 전제
    //   (36 `IsSellArmed` · 37 `IsCancelArmed ∧ HasPendingBuy`)
    //   의 정본은 **서버가 쥔 전략 상태**다. relay 가 에코 캐시로 그것을 재판정하면 판정이
    //   두 벌이 되고, 캐시가 한 틱 낡은 순간 「서버는 켤 수 있는데 relay 가 막는」 상태가
    //   된다. 전제 불충족은 서버가 한글 사유(54)로 거부하고 그 문구가 기존 `msg` 경로로
    //   그대로 내려간다 — 17-CONTEXT 「서버 진실은 클라이언트가 재계산하지 않는다」.
    //
    //   **pending-key FIFO 에 넣지 않는다.** 응답이 본문에 키가 있는 60 에코라 귀속이
    //   필요 없고, 넣으면 head 를 아무도 꺼내지 않아 다음 빈 응답이 옛 키로 귀속되는
    //   회귀가 생긴다 (Pitfall 3 / C# `Client.cs:779-784` 동형).
    if (msg.t === "lc.arm") {
      // 세션 선택용 계좌는 키의 둘째 조각을 **그대로** 쓴다(조회일 뿐이다) — 형식 관문은 아래 `#armLatchAccount` 하나다.
      // 관문을 앞으로 당기면 판정 순서(세션 → 키 형식 → 계좌)가 바뀐다.
      const session = this.#strategySession(conn, userId, msg.t, msg.key.split(":")[1]);
      if (session === null) return;
      const accountNo = this.#armLatchAccount(conn, userId, msg);
      if (accountNo === null) return;
      // ② 계좌 대조는 `lc.set` 과 **같은 메서드**다 — 가드가 두 벌이면 한쪽만 고쳐진다.
      if (!this.#accountAllowed(conn, session, userId, msg.t, accountNo)) return;
      // ③′ 구 탭 관용 (F-4 · Pitfall 3). 매수 진입 래치는 폐기됐다(38 봉인) — 새로고침 전 옛 JS 만
      //    `"buy"` 를 보낸다. 게이트웨이로 0바이트 · 거부 프레임 1건 · **소켓 유지**(`#reject` 금지 —
      //    끊으면 옛 탭이 시세 · 에코 · 수동주문까지 잃고 재접속 루프가 된다). 세션 · 키 · 계좌 가드
      //    **뒤**에 둬서 판정 순서는 종전과 같다.
      if (msg.latch === "buy") {
        logger.warn(
          { userId, t: msg.t },
          "[WS] 구 탭 lc.arm buy — 매수 진입 래치 폐기(38 봉인), 거부 프레임으로 답하고 소켓 유지",
        );
        this.#send(conn, rejectFrame(LC_LEGACY_ARM_REJECT_TEXT, "", "", msg.t));
        return;
      }
      const latch = msg.latch;
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildArmLatchReq(ARM_LATCH_MSG_TYPE[latch], msg.key),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    // ★ `autosell.cmd`(41 · Phase 27)는 `lc.arm` **바로 뒤**다 — 같은 전략 표면 · 같은 ①②③ 형식.
    //
    //   ② 계좌 대조를 한다 — 41 은 계좌를 싣는다(IDOR · D-09). 남의 계좌면 게이트웨이 0바이트.
    //   전제(등록 전략 · 보유 · 단일가 · 저장 설정 범위)의 정본은 서버다 — 불충족은 54 ERROR
    //   `src="AutoSellCommand"` 한글 사유로 기존 `msg` 경로를 그대로 탄다(relay 는 54 본문을 해석하지 않는다).
    //
    //   **pending-key FIFO 에 넣지 않는다** (`lc.arm` 과 같은 이유) — 답이 본문에 키를 담은 60 에코이고,
    //   실패는 isin + 계좌를 담은 54 라 귀속이 필요 없다. 넣으면 head 를 아무도 꺼내지 않아 다음 빈 응답이
    //   옛 키로 귀속되는 회귀가 생긴다. 재전송 경로도 만들지 않는다(T-16-10).
    if (msg.t === "autosell.cmd") {
      const session = this.#strategySession(conn, userId, msg.t, msg.accountNo);
      if (session === null) return;
      if (!this.#accountAllowed(conn, session, userId, msg.t, msg.accountNo)) return;
      const { isin, accountNo, exchange } = msg;
      const action = AUTO_SELL_ACTION_WIRE[msg.action];
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildAutoSellCommandReq({ isin, accountNo, exchange, action }),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    // `user.settings.set`(42 · Phase 27) — ② 계좌 대조가 **없다**: 계좌 축이 없고 서버가 세션 신원(`GetId()`)으로
    // 저장한다. 14값 범위는 zod 가 이미 봤다(`USER_SETTINGS_RANGES`). 성공 신호는 서버가 같은 사용자의 그 서버 세션에
    // 브로드캐스트하는 84 다 — relay 는 84 를 받은 대로 팬아웃할 뿐 **42 에 대해 지어낸 84 를 내지 않는다.**
    // 거부는 54 ERROR `src="SetUserSettings"` 가 기존 `msg` 경로로 간다. pending FIFO · 재전송 없음(T-16-10).
    //
    // Phase 32 D-14a — **서버 축**이 있다(서버마다 `user_settings.toml` 이 따로). `serverKey` 부재(구 탭) = primary(종전).
    // 지정했는데 그 사용자 세션 맵에 그 서버가 없거나 준비되지 않았으면 **primary 로 떨어뜨리지 않는다**(사용자가 KYOBO119 에
    // 저장한다고 믿는 값이 KB120 을 덮는다) — 거부 프레임 1건 · 게이트웨이 0바이트 · 소켓 유지. 42 를 다른 서버로 복제하지 않는다
    // (2026-10-12 결정 · Deferred).
    //
    // 12값 · 구 탭은 84 캐시 금액 되싣기(D-14 보정 · Pitfall 3) — 후매수 최소(`postBuyFloorAmount`)가 없는 구 탭 11값은
    // **그 서버**의 마지막 84 금액으로 채운다(다른 서버 값으로 채우지 않는다). 42 는 전체 교체라 0 을 지어 보내면 C# 「최소 [ ]만」
    // 원값이 지워진다.
    // 캐시도 없으면 게이트웨이 0바이트 · 거부 프레임 1건 · **소켓 유지**(`#reject` 금지 — 끊으면 시세 · 에코 · 수동주문까지
    // 끊기고 재접속 루프가 된다 · 구 탭 lc.set 선례).
    // 선매수 2필드(quick-261012-u04)는 그대로 통과 — 부재 = 42 슬롯 부재 = 서버 저장값 유지(되싣기 불필요).
    // burstRatioPct(quick-261102-epl)도 통과 — 부재 = 서버 저장값 유지 · 84 캐시로 채우지 않는다(0 을 지어 싣지 않는다).
    // sellRiskPct(quick-261103-n1s)도 통과 — 부재 = 서버 저장값 유지 · 84 캐시로 채우지 않는다.
    if (msg.t === "user.settings.set") {
      const target =
        msg.serverKey === undefined
          ? this.#sessions.primaryOf(userId)
          : this.#users.get(userId)?.sessions.get(msg.serverKey)?.session;
      if (msg.serverKey !== undefined && (target === undefined || !target.isReady)) {
        // 값은 싣지 않는다(서버키 · 상태만).
        logger.warn(
          { userId, t: msg.t, serverKey: msg.serverKey, state: target?.state ?? "none" },
          "[WS] user.settings.set 지정 서버 세션 없음 · 미준비 — primary 로 보내지 않고 거부 프레임 · 소켓 유지",
        );
        this.#send(conn, rejectFrame(USER_SETTINGS_SERVER_GONE_TEXT, "", "", msg.t));
        return;
      }
      const session = this.#readySession(conn, userId, msg.t, target);
      if (session === null) return;
      const amount =
        msg.s.postBuyFloorAmount ?? this.#hub.getUserSettings(userId, session.serverKey)?.postBuyFloorAmount;
      if (amount === undefined) {
        // 값 · 계좌는 싣지 않는다.
        logger.warn(
          { userId, t: msg.t },
          "[WS] 구 탭 user.settings.set(후매수 최소 없음) · 84 캐시 없음 — 거부 프레임으로 답하고 소켓 유지",
        );
        this.#send(conn, rejectFrame(USER_SETTINGS_FLOOR_UNKNOWN_TEXT, "", "", msg.t));
        return;
      }
      const settings = { ...msg.s, postBuyFloorAmount: amount };
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildSetUserSettingsReq(settings),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    if (msg.t === "vi.set") {
      const { accountNo, orderAmountKrw, checkRate, run } = msg;
      // **미지정 = KRX** (D-06 · D-18). 기존 브라우저가 싣지 않던 값이라 optional 이고,
      // 기본값을 여기서 한 번만 정한다 — 조립기에 두면 호출부마다 다른 기본값이 생긴다.
      const exchange = msg.exchange ?? "KRX";
      // Phase 32 D-17 — VI 설정의 세션은 **그 계좌의 소유 세션**이다(증권사 무관 — 교보 계좌는 교보 세션 · G-1 로 KB121 에 지정한 계좌는
      // KB121). 어느 세션에도 없으면 primary 로 가서 계좌 대조(②)가 종전 「사용할 수 없는 계좌」 로 끝낸다(`#strategySession` 판정 순서 · 문구).
      const session = this.#strategySession(conn, userId, msg.t, accountNo);
      if (session === null) return;
      if (!this.#accountAllowed(conn, session, userId, msg.t, accountNo)) return;
      // 시총 하한(억 원 · quick-261202-r2d). **생략 = 그 슬롯의 현재값 유지**(hub 캐시 = 마지막 61 에코) — 구 탭이 금액만 고쳐
      // 저장해도 사용자의 0 · 500 이 200 으로 되돌아가지 않게 한다. 캐시가 없는(미등록 · 아직 못 받은) 슬롯만 200 을 싣는다.
      // 기본값은 zod 가 아니라 여기 한 곳에서만 정한다(exchange 와 같은 이유).
      const minMcapEok =
        msg.minMcapEok ?? this.#hub.getViSlot(userId, accountNo, exchange)?.minMcapEok ?? VI_DEFAULT_MIN_MCAP_EOK;
      // `priceType` 은 싣지 않는다 — 상한가("U") 고정이라 조립기가 채운다 (하한가 경로 봉쇄).
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildSetVITriggerReq({ accountNo, exchange, orderAmountKrw, checkRate, run, minMcapEok }),
      );
      if (payload === null) return;
      // Phase 32 D-17 — 서버 간 거래소당 1건 가드(29-51 · 다른 서버 VI 먼저 끄기)는 없다. 서버가 VI 를 (계좌, 거래소) 슬롯으로 관리하고
      // 두 계좌 · 두 서버 동시 가동을 허용한다(gh-trade Phase 33 D-03) — 다른 계좌 슬롯을 relay 가 끄지 않는다.
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    if (msg.t === "vi.confirm") {
      // 계좌 필드가 없다 — 확인 체크는 **이미 그 세션이 낸 주문**에 대한 토글이고, 대조의
      // 정본은 서버의 주문번호 소유권이다. 여기서 계좌를 지어내 대조하면 근거가 두 벌이 된다.
      // 29-51 (GC-05) — 세션은 그 주문번호가 든 VI 주문 추적의 소유 세션(hub `viOrderSessionOf`)이다. 모르면 primary(종전).
      const { orderNo, confirmed } = msg;
      const owning = this.#entrySessionOf(userId, this.#hub.viOrderSessionOf(userId, orderNo));
      const session =
        owning === undefined ? this.#strategySession(conn, userId, msg.t) : this.#readySession(conn, userId, msg.t, owning);
      if (session === null) return;
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildConfirmVIOrderReq({ orderNo, confirmed }),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      return;
    }

    if (msg.t === "strategies.disable") {
      // `key` 생략·`""` 는 그 세션의 상따 전부 + VI 다. 대상은 언제나 **그 세션** 안이므로
      // 계좌 대조 대상이 없다. 64B 상한은 조립기가 던진다 (T-16-06).
      //
      // 빈 키 = primary 증권사 세션 전부 (N-01 · 29-54) — G-1 로 같은 증권사 다른 서버(KB121)에 지정한 계좌의 전략도 멈춘다. 다른
      // 증권사 세션(KB primary 사용자의 교보)은 오늘처럼 대상이 아니다(D-18 증권사 축 유지). 대상이 1개(지정 0 — 운영)면 종전 경로
      // 그대로이고, 2개 이상이면 hub 가 세션별 65 를 모아 `strategies.disabled` 1건을 낸다(`#allStop`). 키 지정은 종전 primary(D-09).
      const key = msg.key ?? "";
      const primary = key === "" ? this.#sessions.primaryOf(userId) : undefined;
      const targets = primary === undefined ? [] : this.#allStopTargets(userId, primary);
      if (targets.length >= 2 && targets.some((s) => s.isReady)) {
        this.#allStop(conn, userId, targets);
        return;
      }
      const session = this.#strategySession(conn, userId, msg.t);
      if (session === null) return;
      const payload = this.#buildStrategyPayload(conn, userId, msg.t, () =>
        buildDisableStrategiesReq(key),
      );
      if (payload === null) return;
      if (!session.send(payload)) this.#onStrategySendFailed(conn, userId, msg.t);
      // hub 가 이 14 의 65 를 사용자 몫으로 귀속한다(29-54 — sweep 대여 중이어도 사용자에게 간다).
      else this.#hub.noteUserDisable(session);
      return;
    }

    if (msg.t === "strategies.disable.account") {
      this.#disableAccount(conn, userId, msg.accountNo);
      return;
    }

    // ------------------------------------------------------------------
    // 주문 3종 (D-02 · 정정은 Phase 18 D-21). 전략과 **같은 자리**다 — `isin` 은 있지만 `ex`/`isin` 조합으로
    // 시세 키를 만드는 메시지가 아니므로 `keyOf` 좁히기보다 먼저 갈라야 한다 (Pitfall 14).
    //
    // ①②③ 순서는 핸들러 안에 그대로 있다. 여기서 다시 검사하지 않는 이유는 대조가 두 벌이
    // 되면 갈리기 때문이다 — 계좌 화이트리스트의 근거는 `session.allowedAccounts` 하나다.
    // ------------------------------------------------------------------
    if (msg.t === "order.new" || msg.t === "order.modify" || msg.t === "order.cancel") {
      if (this.#orders === null) {
        // 결선이 반쪽인 채로 조용히 버리지 않는다 (PC-7 무로그 fail-safe 금지). 프로토콜
        // 위반이 아니므로 연결은 끊지 않고, 사용자에게는 `rid` 를 단 거부로 답한다 —
        // 침묵하면 브라우저의 제출 버튼이 영원히 잠긴다.
        logger.error({ userId, t: msg.t }, "[WS] 주문 핸들러 미결선 — 주문을 받지 않는다");
        this.#send(conn, {
          t: "order.result",
          rid: msg.rid,
          orderNo: "",
          resultCode: -1,
          message: "지금은 주문을 받을 수 없습니다. 잠시 후 다시 시도해 주세요.",
          status: "rejected",
        });
        return;
      }
      // 거부·타임아웃까지 전부 프레임으로 드러나므로 여기서 예외를 기다리지 않는다.
      void this.#orders.handle(conn, userId, msg);
      return;
    }

    if (msg.t === "sub") {
      // `keyOf` 는 **분기 안에서** 계산한다. 가드 직후 무조건 부르면 `isin`/`ex` 가 없는
      // 전략·주문 메시지가 `undefined|undefined` 키를 만든다 (16-RESEARCH Pitfall 14).
      const key = keyOf(msg.isin, msg.ex);
      const lv: RelaySubLevel = msg.lv ?? "full";
      const held = conn.keys.get(key);
      if (held !== undefined && held.lv === lv) {
        // 같은 소켓의 중복 구독을 참조계수에 반영하면 close 때 하나가 남아 샌다.
        logger.info(
          { userId, isin: msg.isin, ex: msg.ex, lv },
          "[WS] 이 소켓의 중복 구독 — 무시",
        );
        return;
      }
      if (held !== undefined) {
        // 같은 소켓·같은 키의 level 갱신 (quick-260923-ge2). **새 level 을 먼저 올리고 옛 level 을
        // 내린다** — 반대 순서면 합계가 0 을 지나 29(false) 뒤 재구독이 나간다.
        const prev = held.lv;
        held.lv = lv;
        const result = this.#hub.subscribe(userId, msg.isin, msg.ex, lv);
        if (result !== "ok") {
          // 이미 가진 키라 한도(D-11 · D-15)에 걸릴 수 없다 — 걸렸다면 회계 불일치다. 옛 level 을 지키고 해제를 생략한다.
          held.lv = prev;
          logger.warn(
            { userId, isin: msg.isin, ex: msg.ex, prev, lv, result },
            "[WS] level 갱신이 구독 한도에 걸림 — 옛 level 유지 (회계 불일치 신호)",
          );
          return;
        }
        this.#hub.unsubscribe(userId, msg.isin, msg.ex, prev);
        logger.info(
          { userId, isin: msg.isin, ex: msg.ex, prev, lv },
          "[WS] 같은 소켓 재구독 — level 갱신",
        );
        if (lv === "full") {
          // price→full 승격 (quick-261001-dyi). price 소켓은 가격 섹션이 바뀐 59 만 받았으므로 그 사이
          // 호가 틱(매수1잔량 등)이 빠져 있다. 업스트림이 이미 FULL 이면(다른 소비자) hub 승격도 없어 58 이
          // 오지 않는다 — 캐시(`#onQuote` 가 모든 59 로 갱신)를 즉시 준다. 업스트림이 PRICE 였으면 hub 승격
          // 28 의 58 이 곧 덮는다. 순서는 q → tape → 85(새 키 분기와 같다).
          const snapshot = this.#hub.getSnapshot(msg.isin, msg.ex);
          if (snapshot !== undefined) this.#send(conn, snapshot);
          // 이 소켓은 price 동안 tape · 85 를 받은 적이 없다 — 링버퍼 · 키 캐시를 스냅샷으로 준다.
          this.#sendTapeSnapshot(conn, msg.isin, msg.ex);
          this.#sendLimitFeatureSnapshot(conn, msg.isin, msg.ex);
        }
        return;
      }
      // hub 판정이 **먼저**다 (D-11 · D-15) — 거부된 키는 이 소켓의 소유권 기록 · 키 구독자 색인에 넣지 않는다.
      const result = this.#hub.subscribe(userId, msg.isin, msg.ex, lv);
      if (result !== "ok") {
        this.#send(conn, {
          t: "sub.limit",
          i: msg.isin,
          x: msg.ex,
          scope: result === "limit-user" ? "user" : "global",
        });
        return;
      }
      conn.keys.set(key, { isin: msg.isin, ex: msg.ex, lv });
      this.#indexKey(key, conn);

      // 캐시가 있으면 게이트웨이 응답을 기다리지 않고 즉시 그린다 (D-37 — 전역 캐시라 다른 사용자가 먼저 연 종목도).
      const snapshot = this.#hub.getSnapshot(msg.isin, msg.ex);
      if (snapshot !== undefined) this.#send(conn, snapshot);
      // tape · 85 캐시는 full 만 — price 소켓은 둘 다 받지 않는다 (quick-260923-ge2 · Phase 28 D-05).
      if (lv === "full") {
        this.#sendTapeSnapshot(conn, msg.isin, msg.ex);
        this.#sendLimitFeatureSnapshot(conn, msg.isin, msg.ex);
      }
      return;
    }

    const key = keyOf(msg.isin, msg.ex);
    if (!conn.keys.has(key)) {
      logger.warn({ userId, isin: msg.isin, ex: msg.ex }, "[WS] 잡지 않은 키 해제 요청 — 무시");
      return;
    }
    const held = conn.keys.get(key);
    conn.keys.delete(key);
    this.#unindexKey(key, conn);
    this.#hub.unsubscribe(userId, msg.isin, msg.ex, held?.lv ?? "full");
  }

  /**
   * hub 전역 링버퍼 캐시가 있으면 그 소켓에 tape 스냅샷 1프레임을 보낸다 (D-37). **플러시된 부분만** 준다 — 200ms 배치
   * 대기분은 곧 나갈 증분이 이 소켓에도 주므로, 넣으면 같은 체결이 두 번 그려진다(26-REVIEW WR-02 · `getFlushedTape`).
   */
  #sendTapeSnapshot(conn: Conn, isin: string, ex: RelayExchange): void {
    const tape = this.#hub.getFlushedTape(isin, ex);
    if (tape !== undefined && tape.length > 0) {
      this.#send(conn, { t: "tape", i: isin, x: ex, snap: true, e: tape });
    }
  }

  /**
   * hub 키 캐시에 마지막 85 가 있으면 그 소켓에 `limit.feature` 1프레임을 보낸다 (Phase 28 D-23). 서버는 값이 바뀐
   * 키만 85 를 보내고 새 구독에 재송신하지 않는다 — 이 스냅샷이 없으면 조용한 키는 새로 펼친 카드에서 최대 60초
   * 「—」 로 남는다(RESEARCH Pitfall 1). **full 소켓만** 부른다 — price 소켓은 85 를 받지 않는다(D-05 · P-1).
   * 부르는 자리(새 키 full · price→full 승격)의 순서는 q → tape → 85.
   */
  #sendLimitFeatureSnapshot(conn: Conn, isin: string, ex: RelayExchange): void {
    const lf = this.#hub.getLimitFeature(isin, ex);
    if (lf !== undefined) this.#send(conn, lf);
  }

  /**
   * 키 구독자 색인에 넣는다 (Phase 26). **`conn.keys` 를 바꾸는 같은 자리에서만** 부른다 — sub 신규 등록 ·
   * unsub · `#onClose`. 두 벌 자료를 다른 자리에서 고치면 한쪽만 갱신돼 시세가 새거나 끊긴다.
   */
  #indexKey(key: string, conn: Conn): void {
    let conns = this.#keyConns.get(key);
    if (conns === undefined) {
      conns = new Set<Conn>();
      this.#keyConns.set(key, conns);
    }
    conns.add(conn);
  }

  /** 키 구독자 색인에서 뺀다. 빈 Set 은 지운다(키 수만큼 빈 Set 이 쌓이지 않게). */
  #unindexKey(key: string, conn: Conn): void {
    const conns = this.#keyConns.get(key);
    if (conns === undefined) return;
    conns.delete(conn);
    if (conns.size === 0) this.#keyConns.delete(key);
  }

  // ----------------------------------------------------------
  // 전략 인바운드 (D-01) — order-api.ts ①②③ 이식
  // ----------------------------------------------------------

  /**
   * ① 활성 Ready 세션 확인. **여기서 대신 로그인하지 않는다** (D-15).
   *
   * 세션이 없거나 준비되지 않았는데 조용히 무시하면, 서버가 거부를 응답 코드로 주지 않는
   * 전략에서는(Pitfall 8) 사용자에게 「눌렀는데 아무 일도 일어나지 않음」으로만 보인다.
   * 그래서 반드시 로그 + 프레임 양쪽으로 드러낸다 (PC-7).
   */
  #strategySession(
    conn: Conn,
    userId: string,
    t: RelayInbound["t"],
    accountNo?: string,
  ): DmaSession | null {
    // 29-16 — 계좌가 있는 명령은 그 계좌가 든 세션(`forAccount`), 없으면(또는 어느 세션에도 그 계좌가 없으면)
    // primary(KB 우선 · D-18). 후자는 뒤의 `#accountAllowed` 가 종전 「사용할 수 없는 계좌」 거부로 끝낸다 —
    // 판정 순서(세션 없음 → 미준비 → 계좌 밖)와 문구는 종전 그대로다.
    const session =
      (accountNo !== undefined ? this.#sessions.forAccount(userId, accountNo) : undefined) ??
      this.#sessions.primaryOf(userId);
    return this.#readySession(conn, userId, t, session);
  }

  /**
   * 「전부 정지」 대상 (29-54 · N-01) — primary 먼저, 그다음 그 사용자가 쥔 세션(`UserEntry.sessions` · 결선 순) 중 primary 와 **같은
   * 증권사**인 것 전부(소유 계좌 0 세션 포함 — 끄는 방향이라 넓게). 같은 객체는 한 번만. 다른 증권사 세션은 대상이 아니다(오늘과 같다).
   */
  #allStopTargets(userId: string, primary: DmaSession): DmaSession[] {
    const out: DmaSession[] = [primary];
    for (const { session } of this.#users.get(userId)?.sessions.values() ?? []) {
      if (session.broker === primary.broker && !out.includes(session)) out.push(session);
    }
    return out;
  }

  /**
   * 「전부 정지」 다중 대상 경로 (29-54 · N-01 — 대상 ≥ 2 · Ready ≥ 1). 빈 키 14 를 한 번 조립해 대상마다 즉시 보낸다(대여 · sweep · 레인을
   * 기다리지 않는다 — kill switch). hub 집계(`beginAllStop`)가 세션별 65 를 모아 `strategies.disabled` 1건을 낸다. 끝나면 info 1줄
   * (userId · 대상 수 · 답 수 · 실패 서버 키 · 사유 — 계좌 · 전략 키 없음).
   */
  #allStop(conn: Conn, userId: string, targets: readonly DmaSession[]): void {
    const payload = this.#buildStrategyPayload(conn, userId, "strategies.disable", () => buildDisableStrategiesReq(""));
    if (payload === null) return;
    const all = this.#hub.beginAllStop(userId, targets);
    for (const s of targets) {
      if (!s.isReady) all.failed(s, "not-ready");
      else if (s.send(payload)) all.sent(s);
      else all.failed(s, "send-failed");
    }
    void all.done.then((result) => {
      logger.info(
        {
          userId,
          targets: targets.length,
          answered: result.answered.length,
          failed: result.failed.map((f) => `${f.serverKey}:${f.reason}`),
        },
        "[WS] 전부 정지 — primary 증권사 세션 전부 (29-54 · N-01)",
      );
      if (result.failed.length === 0) return;
      // 부분 실패 — 멈추지 못했을 수 있는 서버를 이름으로 알린다(kill switch 의 거짓 안심 방지). 연결이 이미 닫혔으면 `#send` 가 버린다.
      logger.warn(
        { userId, failed: result.failed.map((f) => `${f.serverKey}:${f.reason}`) },
        "[WS] 전부 정지 부분 실패 — 확인하지 못한 서버 알림 (29-54 · N-01)",
      );
      const keys = result.failed.map((f) => f.serverKey);
      this.#send(conn, rejectFrame(ALL_STOP_PARTIAL_TEXT(keys), "", "", "strategies.disable"));
    });
  }

  /**
   * 「이 계좌 끄기」 (Phase 32 D-09 보정 · D-21 — `strategies.disable.account`). 서버 와이어(14 · 65)는 세션 단위라 계좌 필터는 relay 몫이다.
   *
   * ① 소유 세션 = `#strategySession(accountNo)`(= `forAccount` · 없으면 primary → ② 에서 거부). **primary 로 보내지 않는다** — G-1 로 다른
   *    서버에 지정한 계좌의 키를 엉뚱한 서버로 보내게 된다. ② `#accountAllowed` — 그 세션 소유 뷰 밖이면 거부 프레임 · 게이트웨이 0바이트
   *    (IDOR). ③ 그 계좌의 켜진 상따(`isActiveLimitChaser`)마다 14 `DisableStrategiesReq(key)` — 등록은 남고 게이트만 내려간다(`DisableOne`).
   *    **`lc.set` 스위치 off 로 끄지 않는다** — 서버가 전부 꺼진 Set 을 crud D 로 정규화해 등록을 지운다(Pitfall 1). ④ hub
   *    `beginAccountStop` 이 65 k건을 모아 `strategies.disabled` 1건을 낸다(Pitfall 3). 로그는 계좌 마스킹 · 키 수만.
   */
  #disableAccount(conn: Conn, userId: string, accountNo: string): void {
    const t = "strategies.disable.account";
    const session = this.#strategySession(conn, userId, t, accountNo);
    if (session === null) return;
    if (!this.#accountAllowed(conn, session, userId, t, accountNo)) return;
    const masked = maskAccountNo(accountNo);
    const keys = this.#hub
      .getLimitChasers(userId)
      .filter((c) => c.accountNo === accountNo && isActiveLimitChaser(c))
      .map((c) => c.key);
    // VI 몫(Phase 32 D-17) — 그 계좌의 (계좌, 거래소) 슬롯 중 run 인 거래소마다 캐시 값 그대로 run 만 false. 세션은 14 와 같은 소유 세션이다
    // (VI 도 그 계좌 소유 세션의 슬롯이다 — 다른 계좌 슬롯은 건드리지 않는다).
    const viCfgs: RelayViTrigger[] = [];
    for (const ex of VI_SNAPSHOT_EXCHANGES) {
      const cfg = this.#hub.getViSlot(userId, accountNo, ex);
      if (cfg != null && cfg.run) viCfgs.push(cfg);
    }
    if (keys.length === 0 && viCfgs.length === 0) {
      // 끌 것 0 — 게이트웨이 0바이트. 웹 버튼은 이때 비활성이라 경합(다른 탭 · 서버 15:40 정리)에서만 난다.
      logger.warn({ userId, t, accountNo: masked }, "[WS] 계좌 끄기 — 끌 것 없음(켜진 상따 0 · 가동 VI 0) · 게이트웨이 0바이트 (Phase 32)");
      this.#send(conn, rejectFrame(ACCOUNT_DISABLE_NOTHING_TEXT, accountNo, "", t));
      return;
    }
    const viExchanges = viCfgs.map((c) => c.exchange);
    logger.info(
      { userId, t, accountNo: masked, keys: keys.length, vi: viExchanges },
      "[WS] 계좌 끄기 — 소유 세션으로 14 건별 · VI 11 run:false (Phase 32)",
    );
    const stop = this.#hub.beginAccountStop(userId, session, { accountNo, keys: keys.length, viExchanges });
    let sendFailed = false;
    for (const key of keys) {
      const payload = this.#buildStrategyPayload(conn, userId, t, () => buildDisableStrategiesReq(key));
      if (payload === null) {
        stop.failed();
        continue;
      }
      if (session.send(payload)) {
        stop.sent();
      } else {
        stop.failed();
        sendFailed = true;
      }
    }
    for (const cfg of viCfgs) {
      // 시총 하한도 캐시값 그대로 — 끄기가 사용자의 하한을 200 으로 되돌리지 않게 한다(quick-261202-r2d).
      const { orderAmountKrw, checkRate, exchange, minMcapEok } = cfg;
      const payload = this.#buildStrategyPayload(conn, userId, t, () =>
        buildSetVITriggerReq({ accountNo, exchange, orderAmountKrw, checkRate, run: false, minMcapEok }),
      );
      if (payload === null) {
        stop.viFailed(exchange);
      } else if (!session.send(payload)) {
        stop.viFailed(exchange);
        sendFailed = true;
      }
    }
    // 송신 실패 알림은 1건 — 같은 세션이라 한 번 실패하면 뒤도 실패한다(거부 프레임 폭주 방지).
    if (sendFailed) this.#onStrategySendFailed(conn, userId, t);
    void stop.done.then((r) => {
      logger.info(
        { userId, t, accountNo: masked, answered: r.answered, expected: r.expected, viDisabled: r.viDisabled, ended: r.ended },
        "[WS] 계좌 끄기 집계 끝 (Phase 32)",
      );
      // 0답 종료(WR-02) — hub 가 `strategies.disabled` 를 내지 않았다. 계좌를 실은 거부 1건으로 끝을 알린다(웹이 8초 백스톱을 기다리지
      // 않게 · 킬 스위치 in-flight 창이 그동안 열려 있지 않게). `closed`(hub 종료)는 연결도 끝나는 중이라 보내지 않는다.
      if (r.ended === "closed" || r.answered > 0 || r.viDisabled) return;
      logger.warn({ userId, t, accountNo: masked, ended: r.ended, sendFailed }, "[WS] 계좌 끄기 0답 종료 — 요청 탭에 거부 1건 (WR-02)");
      this.#send(
        conn,
        rejectFrame(sendFailed ? STRATEGY_SEND_FAILED_TEXT : ACCOUNT_DISABLE_UNCONFIRMED_TEXT, accountNo, "", t),
      );
    });
  }

  /** hub 가 돌려준 세션(`HubSession`)을 이 사용자 entry 의 `DmaSession` 으로 (같은 객체만 · 29-51). 없으면 undefined. */
  #entrySessionOf(userId: string, hubSession: HubSession | undefined): DmaSession | undefined {
    if (hubSession === undefined) return undefined;
    for (const es of this.#users.get(userId)?.sessions.values() ?? []) if (es.session === hubSession) return es.session;
    return undefined;
  }

  /** ① 확인 본체 — 세션 없음 · 미준비면 로그 + 거부 프레임 뒤 null (`#strategySession` 공용). */
  #readySession(conn: Conn, userId: string, t: RelayInbound["t"], session: DmaSession | undefined): DmaSession | null {
    if (session === undefined) {
      logger.warn({ userId, t }, "[WS] 세션 없음 — 전략 요청 거부");
      this.#send(conn, {
        t: "state",
        s: "failed",
        msg: "실시간 세션이 없습니다. 호가창을 먼저 열어 주세요.",
      });
      return null;
    }
    if (!session.isReady) {
      // **현재 상태**를 그대로 되돌린다 — 배지와 거부 사유가 한 프레임으로 맞는다.
      logger.warn({ userId, t, state: session.state }, "[WS] 세션 미준비 — 전략 요청 거부");
      this.#send(conn, session.stateFrame("세션이 준비되지 않아 전략 요청을 보내지 못했습니다"));
      return null;
    }
    return session;
  }

  /**
   * ② **계좌 화이트리스트 대조** — relay 쪽 최후 방어선이다 (T-16-01 / D-20).
   *
   * 원천은 `session.allowedAccounts`(게이트웨이 응답과 대조된 목록)**뿐**이다. 상태 프레임의
   * 계좌 사본이나 인바운드 바디를 근거로 삼으면 IDOR 이 그대로 열린다. 게이트웨이의
   * `CheckSessionAccount` 가 2중 차단이지만 그것은 **조용하므로**, relay 가 먼저 막고 사유를
   * 돌려준다 — 막힌 줄 모르는 사용자가 같은 요청을 반복하는 것이 더 나쁘다.
   */
  #accountAllowed(
    conn: Conn,
    session: DmaSession,
    userId: string,
    t: RelayInbound["t"],
    accountNo: string,
  ): boolean {
    if (session.allowedAccounts.some((a) => a.accountNo === accountNo)) return true;
    // 로그는 마스킹, 화면은 전체 표시가 규율이다 (S-5 / T-16-09). 인바운드 원문은 싣지 않는다.
    logger.error(
      { userId, t, accountNo: maskAccountNo(accountNo) },
      "[WS] 세션 계좌 목록 밖의 전략 요청 — 거부",
    );
    this.#send(conn, rejectFrame("이 세션에서 사용할 수 없는 계좌입니다.", accountNo, "", t));
    return false;
  }

  /**
   * ②′ **`lc.arm` 전략 키 분해** — `ISIN:accountNo:exchange` 를 세 조각으로 가른다 (D-04).
   *
   * `lc.set` 은 세 값을 **필드로** 받아 zod 가 각각을 검증하지만, 래치 요청은 셋이 한
   * 문자열에 붙어 온다(서버 `LimitChaser::MakeKey` 가 정본이라 그 모양 그대로 보내야 한다).
   * 그래서 **여기가 형식 관문**이고, 파싱은 **이 함수 하나**에 둔다 — 두 벌이 되면 한쪽만
   * 고쳐져 「토막 수는 보는데 ISIN 길이는 안 보는」 반쪽 가드가 생긴다.
   *
   * 조각 판정은 `protocol.ts` 의 zod 스키마를 그대로 재사용한다(`isValidIsin` ·
   * `isValidAccountNo` · `isRelayExchange`) — 정규식과 상한을 여기 다시 적으면 `lc.set`
   * 경로와 갈린다.
   *
   * ⚠️ **거부 로그에 계좌번호를 싣지 않는다** (T-16-45). 키 전체도 싣지 않는다 — 그 안에
   *    계좌번호가 들어 있다. 남기는 것은 `latch` 와 사유뿐이다.
   *
   * ⚠️ 형식을 통과했다고 **그 계좌에 대한 권한이 있는 것이 아니다.** 소유권 대조는 호출부가
   *    `#accountAllowed` 로 한다 (T-17-11) — `protocol.ts` 가 `accountNo` 를 형식만 보고
   *    흘리는 것과 같은 분업이다.
   *
   * @returns 형식이 맞으면 대조할 `accountNo`, 아니면 `null`(거부 프레임을 이미 보냈다)
   */
  #armLatchAccount(conn: Conn, userId: string, msg: LcArmWire): string | null {
    const parts = msg.key.split(":");
    const [isin, accountNo, exchange] = parts;
    if (
      parts.length !== 3 ||
      isin === undefined ||
      accountNo === undefined ||
      exchange === undefined ||
      !isValidIsin(isin) ||
      !isValidAccountNo(accountNo) ||
      !isRelayExchange(exchange)
    ) {
      logger.warn(
        { userId, t: msg.t, latch: msg.latch },
        "[WS] 래치 요청의 전략 키 형식 위반 — 게이트웨이로 나가지 않았다",
      );
      this.#send(
        conn,
        rejectFrame("전략 키 형식이 올바르지 않아 래치 요청을 보내지 못했습니다.", "", "", msg.t),
      );
      return null;
    }
    return accountNo;
  }

  /**
   * **철거(삭제) 요청인가** — 판정의 정본은 **게이트 4종 + 자동(quick-260929-vzy)**이다 (R2-CR-01 / GC-WR-04 / T-16-55).
   *
   * 계약 원문(`packages/shared/src/relay.ts:136-141` `RelayLimitChaser.crud`)이 못박은 문장은
   * 「매수·매도·취소 게이트가 **전부** 꺼지면 **서버가** `"D"` 로 정규화한다」이다. 즉 삭제의
   * 정본은 **게이트 상태**이고 `crud` 는 그 정규화의 결과를 말하는 힌트일 뿐이다 —
   * `webapp/src/lib/limit-chaser.ts` 의 `crudOf()` 도 자기 docstring 에 「전송용 힌트일
   * 뿐이다」라고 적어 두었고, 그 값은 `isDeleteIntent(gates)` 의 파생값이다.
   *
   * ⚠️ 그래서 `cfg.crud === "D"` 를 **판정의 단독 근거로 쓰지 않는다.** `crud` 는 **인바운드
   *   필드**라(`relay/src/ws/protocol.ts` `crud: z.enum(["C","D"])`, `RelayLimitChaserInput` 이
   *   `crud` 를 Omit 하지 않는다) 브라우저·옛 탭·임의의 wss 클라이언트가 값을 정한다.
   *   클라이언트의 자칭을 서버 가드의 면제 조건으로 쓰면 그것은 가드가 아니다 —
   *   `{crud:"D", buyEnabled:true, buyOrderPrice:0, buyOrderQty:0, isin:<마스터에 없는 ISIN>}`
   *   한 프레임이 시장 해석 엄격성(T-16-42)과 무장 가드(T-16-43)를 **동시에** 지나
   *   「시장이 틀리고 무장까지 걸린 반복 발주 설정」으로 게이트웨이에 나갔다 (R2-CR-01).
   *
   * 그래서 갈래는 **하나**다 — 게이트 4종이 전부 꺼졌는가. 16-29 의 ② 갈래(「`crud` 가 `"C"`
   * 로 와도 게이트가 다 꺼졌으면 게이트웨이가 `"D"` 로 정규화하므로 사실상 삭제」)는 **여전히
   * 참이고 이제 유일한 갈래**다. `crudOf` 를 안 태운 경로(옛 탭·직접 wss)의 전 게이트 OFF 도
   * 그대로 삭제로 온다.
   *
   * ★ 게이트 4종에 **`sweepEnabled` 는 없다** — 한방만 켠 전략도 서버가 삭제로 정규화한다.
   *   `webapp/src/lib/limit-chaser.ts` 의 `isDeleteIntent()` 와 **같은 여섯 항**이다(그쪽이
   *   원본이고 여기가 서버측 사본이다 — 항이 갈리면 「지운 줄 알았는데 남는」 전략이 생긴다).
   * ★ 다섯째 항 = 후매수 ☐자동(quick-260929-vzy · P-1). gh-trade dcaa78b1 `ProcessSetLimitChaser` 는 게이트가
   *   전부 꺼져도 자동이 살아 있는 등록을 삭제로 정규화하지 않는다 — 나중에 서버가 스스로 매수를 켜는 무장이라
   *   계좌 가드를 지나는 **등록**이다. 그래서 엄격 시장 해석(T-16-42) · 무장 가드(T-16-43)를 적용해야 한다.
   *   옛 탭은 자동 필드가 없어(`undefined`) 판정이 종전과 같다.
   * ★ 여섯째 항 = ☐자동매도(Phase 27 · gh-trade 2404509b). 서버 `IsActive()` 에 `IsAutoSellActive()` 가 들어 있어
   *   자동매도만 켠 등록도 삭제로 정규화되지 않는다(WinForms `AnyArmed` 동형) — 철거가 아니라 등록이다.
   *   웹 `isDeleteIntent` 와 **같은 커밋**에서 바뀐다. 옛 탭은 필드가 없어(`undefined`) 판정이 종전과 같다.
   *
   * ★ **부수효과 없는 순수 판정**이다. `crud` 불일치 로그는 프레임이 들어오는 지점(`lc.set`
   *   분기) 한 곳에서만 남긴다 — 이 함수는 한 프레임당 최대 두 번(`lc.set` · `#strategyArmable`)
   *   호출되므로 여기에 로그를 두면 사고 1건이 두 줄로 새어 운영 신호가 부풀려진다.
   */
  #isTeardown(
    cfg: Pick<
      LcSetCfg,
      | "buyEnabled"
      | "sellEnabled"
      | "cancelQtyEnabled"
      | "cancelTradeEnabled"
      | "postBuyAuto"
      | "autoSellEnabled"
    >,
  ): boolean {
    // 웹 `isDeleteIntent` 와 같은 여섯 항.
    return (
      !cfg.buyEnabled &&
      !cfg.sellEnabled &&
      !cfg.cancelQtyEnabled &&
      !cfg.cancelTradeEnabled &&
      cfg.postBuyAuto !== true &&
      cfg.autoSellEnabled !== true
    );
  }

  /**
   * ②-0′ **구 탭 금액 8필드 되싣기** — `lc.set` 전용 (Phase 31 WR-01 · D-11 · Pitfall 3).
   *
   * 금액 키가 **없는** 쌍만 채운다 — 새 탭이 보낸 값은 0 이어도 그대로 간다(사용자가 0 을 넣은 것이다).
   *   · 그 키의 최신 에코(`lc.snap` 캐시 · `getLimitChasers`)가 있고 보낼 주 == 에코 주 ∧ 보낼 그룹 비교가 == 에코 비교가
   *     (짝을 만든 두 입력이 그대로) → 에코 금액 원값. 서버에 선 값을 그대로 되싣는 것이라 「keep」 과 같다.
   *   · 아니면 0 — gh-trade 인계 노트 ⓑ 가 허용한 값이다(C# 칸이 주에서 역산한다). 주나 비교가가 바뀐 칸에 옛 원값을
   *     실으면 금액 ↔ 주 짝이 어긋난 채 저장된다(R2-IN-01 — 주만 보면 비교가만 바꾼 구 탭 재제출이 옛 원값을 싣는다).
   *
   * 서버는 「0 이 오면 0 을 저장한다(keep 아님)」 — 부재를 0 으로 지어 보내면 C# 상따창에서 사람이 넣은 만원 원값이
   * 지워지고 C# 칸이 역산값으로 떨어진다. `user.settings.set` 이 84 캐시로 `postBuyFloorAmount` 를 되싣는 것과
   * 같은 정책이다. 키 대조는 `strategyKey()` 한 곳이다(`#teardownMarket` 과 같은 이유).
   */
  #withEchoAmounts(userId: string, cfg: LcSetCfg): LcSetCfg {
    const missing = LC_AMOUNT_PAIRS.filter((p) => cfg[p.amount] === undefined);
    if (missing.length === 0) return cfg;
    const wanted = strategyKey(cfg.isin, cfg.accountNo, cfg.exchange);
    const echo = this.#hub.getLimitChasers(userId).find((lc) => lc.key === wanted);
    const filled: Partial<Record<LcAmountKey, number>> = {};
    for (const p of missing) {
      const paired = echo !== undefined && echo[p.qty] === cfg[p.qty] && echo[p.price] === cfg[p.price];
      filled[p.amount] = paired ? echo[p.amount] : 0;
    }
    return { ...cfg, ...filled };
  }

  /**
   * ②-1′ **철거 요청의 시장 해석** — 실패해도 **거부하지 않는다** (GC-WR-04 / T-16-55).
   *
   * `#strategyMarket` 과 이름이 아니라 **정책이** 다르다. 여기서 `null` 은 절대 나오지 않는다 —
   * 사용자가 자기 전략을 내리지 못하는 상태를 만드는 것이, 철거 프레임의 `market` 한 글자가
   * 틀리는 것보다 나쁘다는 판단이다(T-16-44 의 서버측). 그 판단이 안전한 이유는 **전략 키에
   * 시장이 없다**는 사실이다 — `strategyKey()` = `${isin}:${accountNo}:${exchange}`.
   *
   * 폴백 사슬(근거가 강한 순):
   *   ① **서버가 에코한 전략의 `market`** — 게이트웨이가 그 값으로 저장했다는 1차 증거다.
   *      `lc.snap` 이 쓰는 바로 그 캐시(`getLimitChasers`)를 읽는다.
   *   ② `SymbolMap` 해석 — 캐시에 없을 때(다른 세션이 등록했거나 재시작 직후)의 2차 근거.
   *   ③ `TEARDOWN_MARKET_FALLBACK` — **`logger.error` 를 남기고** 통과시킨다(S-5).
   */
  #teardownMarket(
    userId: string,
    t: RelayInbound["t"],
    cfg: LcSetCfg,
  ): OrderMarket {
    // ① 키 조립 지점은 `strategyKey()` 하나뿐이다 — 세 필드를 여기서 손으로 비교하면
    //    12자 절단·거래소 정규화 중 한쪽만 반영돼 「에코가 영원히 안 맞는」 실패가 된다.
    const wanted = strategyKey(cfg.isin, cfg.accountNo, cfg.exchange);
    const echoed = this.#hub.getLimitChasers(userId).find((lc) => lc.key === wanted);
    if (echoed !== undefined) return echoed.market;

    // ② 캐시에 없으면 종목맵. 여기서 실패해도 거부로 이어지지 않는다.
    const info = this.#symbols?.lookup(cfg.isin);
    if (info !== undefined && info.market !== null) return info.market;

    // ③ 조용히 메우지 않는다 — 이 줄이 곧 「마스터가 안 떠 있다/상장폐지됐다」는 운영 신호다.
    //    계좌번호는 싣지 않는다 (T-16-45).
    logger.error(
      { userId, t, isin: cfg.isin, fallbackMarket: TEARDOWN_MARKET_FALLBACK },
      "[WS] 시장 미해석 상태의 전략 삭제 — 폴백 시장으로 송신 (전략 키에 시장이 없어 대상은 정확하다)",
    );
    return TEARDOWN_MARKET_FALLBACK;
  }

  /**
   * ②-1 **ISIN → 시장 구분 해석** — `lc.set` 의 **등록·수정 전용** (WR-03 / D-28).
   *
   * 브라우저는 `market` 을 싣지 않는다(스키마에서 지웠다). 시장의 정본은 `SymbolMap` 하나이고
   * relay 가 그것을 소유한다 — `order.new` 의 게이트 ③-1 과 **동형**이다.
   *
   * ★ **철거 요청은 이 함수를 지나지 않는다**(`#teardownMarket` 이 받는다). 삭제를 해석 실패로
   *   막으면 사용자의 자산을 인질로 잡는다 — 상장폐지·마스터 미로딩 종목의 전략을 영원히
   *   내리지 못하게 된다 (GC-WR-04 / T-16-44 의 서버측).
   *
   * ★ 못 풀면 **거부**다. 기본값 `"K"` 로 메우면 코스닥 전략이 코스피로 등록되고, 전략은
   *   한 번의 주문이 아니라 **반복 발주 설정**이라 그 오차가 계속 재생산된다 (T-16-42).
   * ★ `#symbols` 가 없으면(테스트 하네스가 결선하지 않은 경우) 역시 거부다 — 종목맵 없이
   *   전략을 조립하면 결국 시장을 지어내게 된다. 프로덕션 부팅은 항상 결선한다(`index.ts`).
   * ★ 로그에 계좌번호를 싣지 않는다 (`maskAccountNo` 규율 / T-16-45) — `isin` 과 사유만 남긴다.
   */
  #strategyMarket(
    conn: Conn,
    userId: string,
    t: RelayInbound["t"],
    isin: string,
  ): OrderMarket | null {
    if (this.#symbols === null) {
      logger.error({ userId, t, isin }, "[WS] 종목맵 미결선 — 전략 요청 거부 (시장을 지어내지 않는다)");
      this.#send(conn, rejectFrame("이 종목은 지금 전략을 등록할 수 없습니다.", "", isin, t));
      return null;
    }
    const info = this.#symbols.lookup(isin);
    if (info === undefined || info.market === null) {
      logger.error(
        { userId, t, isin, known: info !== undefined },
        "[WS] ISIN → 시장 해석 실패 — 전략 요청 거부 (게이트웨이로 나가지 않았다)",
      );
      this.#send(conn, rejectFrame("이 종목은 지금 전략을 등록할 수 없습니다.", "", isin, t));
      return null;
    }
    return info.market;
  }

  /**
   * ②-2 **무장 조건 검사** — `lc.set` 전용 (WR-06).
   *
   * 발주가나 발주 수량이 0 인데 게이트가 켜져 있으면 그 전략은 **영원히 발주하지 않는다**.
   * 그런데 화면에는 「무장」 배지가 뜬다 — 사용자는 무장했다고 믿는 조용한 실패다.
   *
   * ★ UI 가 먼저 막지만(`limit-chaser-form.tsx` `gateBlocked`) **조립 단계가 모든 호출 경로의
   *   마지막 관문**이어야 한다. `UIntSchema` 는 `min(0)` 이라 0 을 통과시키므로 스키마는
   *   이것을 잡지 못한다 — UI 를 우회한 경로(직접 wss, 옛 탭)가 있어도 무장 상태가 만들어지면
   *   안 된다 (T-16-43).
   * ★ 그래서 이 함수는 UI 의 `canArmOf`/`armBlockOf` **식과 동형**이어야 한다 (GC-WR-05). 마지막 관문이
   *   첫 관문보다 느슨하면 위 문장이 성립하지 않는다 — 아래 여섯 갈래(buy · preBuy · extraBuy · postBuy ·
   *   sweep · sell)가 각각 `limit-chaser-form.tsx` 의 짝 식의 부정이다(갈래마다 주석으로 짝을 적었다).
   * ★ 매도 수량(`sellOrderQty`)은 **S→C 전용**이라 요청에 없다. 매도가 대신 보는 것은
   *   `sellWatchQty` 이고, 계약이 「**0 이면 서버가 매도 활성화를 거부**(눕힘)한다」고 못박은
   *   값이다(`packages/shared/src/relay.ts`). 그것을 통과시키면 조용한 부분 거부가 재현된다.
   * ★ **철거(삭제) 요청에는 걸지 않는다** (GC-WR-04 와 같은 규율). 무장이 아니라 해제이므로
   *   막으면 사용자의 자산을 인질로 잡는다 (T-16-44 의 서버측). 판정을 호출부가 아니라 이
   *   함수가 소유해 호출부가 늘어도 규율이 갈리지 않게 한다.
   * ★ 그 면제의 조건은 이제 **게이트 4종의 실제 상태**다 — 클라이언트가 보낸 `crud:"D"` 가
   *   아니다 (R2-CR-01). 자칭으로 면제되면 이 가드는 「끄고 싶은 사람은 D 라고 쓰세요」가 된다.
   */
  #strategyArmable(
    conn: Conn,
    userId: string,
    t: RelayInbound["t"],
    cfg: LcSetCfg,
  ): boolean {
    // ★ 이 줄을 지우면 안 된다 — 무용지물이 아니다. 게이트 4종이 **전부 꺼져 있어도**
    //   선매수 · 한방 체크나 그룹 수량 0 이 남아 있으면 아래 갈래가 **철거를 거부**한다.
    //   세 그룹 · 한방은 삭제 판정 4종(`#isTeardown`)에 들어 있지 않기 때문이다. 이 면제가
    //   없으면 「체크만 남은 전략을 영원히 못 지우는」 상태가 만들어진다 (T-16-55 / T-16-44).
    if (this.#isTeardown(cfg)) return true;
    // Phase 24 — **그룹별**이다(Pitfall 5 · 서버 §9-2 ③~⑤). 웹 `limit-chaser-form.tsx` 의
    // `canArmOf`/`armBlockOf` 와 **같은 커밋**에서 바뀐다 — 첫 관문이 마지막 관문과 같거나 더 엄격해야
    // 한다(GC-WR-05). 옛 식(마스터 ON ∧ `buyOrderQty === 0` → 전 프레임 거부)은 선매수 금액이 빈
    // 정상 후매수 전략까지 게이트웨이에 닿지 못하게 했다.
    // UI 는 그룹 수량을 `buyOrderQtyFromAmount(그룹 금액, 공통 주문가격)` 로 **산출**하지만 relay 가
    // 받는 것은 이미 산출된 값이다 — 그래서 여기서는 `…OrderQty === 0` 을 본다(같은 식의 양 끝).
    const reason =
      // 웹 `canArmOf.buyEnabled = buyOrderPrice > 0 && buyWatchPrice > 0` — 서버는 주문가격 · 비교가격
      // 0 이면 마스터를 눕힌다. 마스터는 수량을 보지 않는다(수량은 그룹 몫).
      cfg.buyEnabled && (cfg.buyOrderPrice === 0 || cfg.buyWatchPrice === 0)
        ? "buy"
        : // 웹 `canArmOf.preBuyEnabled = buy && buyOrderQtyFromAmount(buyOrderAmount, 주문가격) > 0`
          cfg.buyEnabled && cfg.preBuyEnabled && cfg.buyOrderQty === 0
          ? "preBuy"
          : // 웹 `canArmOf.extraBuyEnabled = buy && buyOrderQtyFromAmount(extraBuyOrderAmount, 주문가격) > 0`
            cfg.buyEnabled && cfg.extraBuyEnabled && cfg.extraBuyOrderQty === 0
            ? "extraBuy"
            : // 웹 `canArmOf.postBuyEnabled = buy && buyOrderQtyFromAmount(postBuyOrderAmount, 주문가격) > 0`
              cfg.buyEnabled && cfg.postBuyEnabled && cfg.postBuyOrderQty === 0
              ? "postBuy"
              : // 웹 `armBlockOf` 「선매수 한방」 = `preBuyEnabled && sweepEnabled && sweepWatchPrice === 0`
                // (웹은 마스터를 보지 않아 더 엄격하다). 한방은 선매수 안 체크라 선매수가 꺼져 있으면
                // 판정되지 않는 값이다 — 막을 이유가 없다.
                cfg.buyEnabled && cfg.preBuyEnabled && cfg.sweepEnabled && cfg.sweepWatchPrice === 0
                ? "sweep"
                : // 웹 `canArmOf.sellEnabled = sellOrderPrice > 0 && sellWatchQty > 0`
                  cfg.sellEnabled && (cfg.sellOrderPrice === 0 || cfg.sellWatchQty === 0)
                  ? "sell"
                  : null;
    if (reason === null) return true;
    // 계좌번호는 싣지 않는다 (`maskAccountNo` 규율 / T-16-45) — `isin` 과 사유만 남긴다.
    logger.error(
      { userId, t, isin: cfg.isin, gate: reason },
      "[WS] 발주가·수량 0 인 게이트 무장 — 전략 요청 거부 (게이트웨이로 나가지 않았다)",
    );
    // 문구는 **갈래별로 가르지 않는다.** UI 의 `ARM_BLOCKED_TEXT` · 그룹 사전 검증 줄이 이미 필드 단위로
    // 정확하게 안내하고(첫 관문), 이 프레임은 그 UI 를 우회한 경로에만 도달한다 — 여기서
    // 필드명을 따로 적으면 두 벌의 문구가 갈려 언젠가 서로 모순된다. 갈래는 로그의
    // `gate` 로 구분한다.
    this.#send(
      conn,
      rejectFrame(
        "가격이나 수량이 0 인 게이트가 있어 전략을 켤 수 없습니다. 값을 확인해 주세요.",
        "",
        cfg.isin,
        t,
      ),
    );
    return false;
  }

  /**
   * ③-a 조립. `OrderBuildError` 를 포함한 **모든 예외**를 로그 + 거부 프레임으로 드러낸다.
   * 삼키면 형식 위반이 「보냈는데 반응 없음」으로 둔갑한다 (PC-7).
   */
  #buildStrategyPayload(
    conn: Conn,
    userId: string,
    t: RelayInbound["t"],
    build: () => Uint8Array,
  ): Uint8Array | null {
    try {
      return build();
    } catch (err) {
      const code = err instanceof OrderBuildError ? err.code : "BUILD_FAILED";
      const reason =
        err instanceof OrderBuildError ? err.message : "전략 요청을 만들지 못했습니다.";
      logger.error({ err, userId, t, code }, "[WS] 전략 요청 조립 거부 — 게이트웨이로 나가지 않았다");
      this.#send(conn, rejectFrame(reason, "", "", t));
      return null;
    }
  }

  /** ③-b 송신 실패. 전송 계층 사유는 `DmaSession.send` 가 이미 남겼고 여기는 사용자 통지다. */
  #onStrategySendFailed(conn: Conn, userId: string, t: RelayInbound["t"]): void {
    logger.error({ userId, t }, "[WS] 전략 요청 송신 실패 — 게이트웨이로 나가지 않았다");
    this.#send(conn, rejectFrame(STRATEGY_SEND_FAILED_TEXT, "", "", t));
  }

  /**
   * ④ 인바운드 토큰 버킷 — 연결당 초당 `INBOUND_RATE_LIMIT_PER_SEC` 건 (T-16-06).
   *
   * 초과분은 **드롭**이다(연결을 끊지 않는다) — 폭주는 프로토콜 위반이 아니라 과속이고,
   * 끊으면 브라우저가 재접속으로 되돌아와 같은 부하를 다시 만든다. 경고는 초과 구간당 1회로
   * 묶는다: 초당 수백 건이 오는 상황에서 건마다 로그하면 로그가 곧 두 번째 DoS 다.
   */
  #allowInbound(conn: Conn, userId: string, t: RelayInbound["t"]): boolean {
    const now = Date.now();
    const refilled = ((now - conn.rateRefilledAtMs) * INBOUND_RATE_LIMIT_PER_SEC) / 1000;
    conn.rateRefilledAtMs = now;
    conn.rateTokens = Math.min(INBOUND_RATE_BURST, conn.rateTokens + refilled);

    if (conn.rateTokens < 1) {
      if (!conn.rateWarned) {
        conn.rateWarned = true;
        logger.warn(
          { userId, t, limitPerSec: INBOUND_RATE_LIMIT_PER_SEC },
          "[WS] 인바운드 상한 초과 — 프레임을 버린다 (연속 경고는 1회로 묶는다)",
        );
      }
      return false;
    }

    conn.rateTokens -= 1;
    conn.rateWarned = false;
    return true;
  }

  /** close 핸들러 = `finally`. 타이머·참조계수·세션 참조를 **전부** 되돌린다. */
  #onClose(conn: Conn, code: number): void {
    this.#clearAuthTimer(conn);
    this.#conns.delete(conn);
    // 그 연결의 주문 대기열·타이머를 걷는다 (타이머 누수 0). 인증 전 종료도 안전하다 —
    // 대기열이 없으면 no-op 이다.
    this.#orders?.closeConn(conn);

    const userId = conn.userId;
    if (userId === null) {
      logger.info({ code }, "[WS] 미인증 연결 종료");
      return;
    }

    // **이 소켓이 잡은 키만** 해제한다 — 다른 탭 · 다른 사용자의 구독을 끊으면 안 된다.
    for (const [key, { isin, ex, lv }] of conn.keys) {
      this.#unindexKey(key, conn);
      this.#hub.unsubscribe(userId, isin, ex, lv);
    }
    conn.keys.clear();

    const entry = this.#users.get(userId);
    if (entry !== undefined) {
      entry.conns.delete(conn);
      if (entry.conns.size === 0) {
        // entry 를 버리기 **전에** 그 리스너를 뗀다 (R2-WR-05). 여기를 빼먹으면
        // `DmaSession` 이 유예 5분 동안 살아 있으므로(D-15) 리스너만 세션에 남고,
        // 같은 세션으로 재접속한 `#register` 가 하나 더 걸어 새로고침마다 누적된다.
        // `#register` 의 세션 교체 갈래로는 이 경로를 못 막는다 — 그때는 `existing` 이
        // 이미 없기 때문이다. 증권사 세션이 여럿이면(29-20) 전부 뗀다.
        for (const es of entry.sessions.values()) this.#unlisten(es);
        this.#users.delete(userId);
        this.#syncedSig.delete(userId);
      }
    }

    for (const serverKey of conn.acquiredServers) this.#sessions.release(userId, serverKey);
    conn.acquiredServers = [];
    logger.info({ userId, code }, "[WS] 연결 종료 — 구독 해제 + 세션 참조 반납");
  }

  // ----------------------------------------------------------
  // 팬아웃
  // ----------------------------------------------------------

  /**
   * 사용자를 팬아웃 대상 표에 등록한다. 세션 상태 리스너는 **사용자당 1개**다 —
   * 탭마다 붙이면 세션 하나에 리스너가 쌓인다.
   *
   * ★ 이 불변식은 **오랫동안 주석에만 있었다** (R2-WR-05). 성립하지 않았던 이유:
   *   `#onClose` 가 마지막 소켓에서 `#users.delete(userId)` 를 하는데 `DmaSession` 은
   *   유예 5분 동안 살아 있다(D-15 — 새로고침 왕복 흡수). 그래서 탭 1개짜리 사용자가
   *   새로고침하면 close 로 entry 만 사라지고(리스너는 세션에 남는다) 재접속 때
   *   `acquire` 가 **같은 세션**을 돌려주므로 여기 `existing === undefined` 로 들어와
   *   같은 세션에 리스너를 하나 더 건다. 옛 리스너는 아래 침묵 가드로도 안 막힌다 —
   *   `current.session === session` 이기 때문이다. 결과: 새로고침 k 번이면 상태 프레임이
   *   브라우저로 k 번 나가고 11회째부터 `MaxListenersExceededWarning` 이 뜬다.
   *
   *   `SubscriptionHub.attach` 는 같은 함정을 `prev === session` 조기 반환으로 피했다
   *   (`subscription-hub.ts`) — 그쪽 `#sessions` 는 소켓이 닫혀도 지워지지 않아 조기
   *   반환이 실제로 걸리기 때문이다. 여기 `#users` 는 지워지므로 조기 반환만으로는
   *   부족하고, **entry 를 버리는 경로가 리스너도 함께 버려야** 한다.
   */
  #register(conn: Conn, userId: string, sessions: readonly DmaSession[], dmaUserId: string): void {
    let entry = this.#users.get(userId);
    if (entry === undefined) {
      entry = { sessions: new Map(), conns: new Set(), dmaUserId };
      this.#users.set(userId, entry);
    }
    entry.conns.add(conn);
    // 인증마다 다시 조회한 값이 정본이다 — 등록 변경이 저널 라우팅에 즉시 반영돼야 한다.
    entry.dmaUserId = dmaUserId;

    this.#bindSessions(entry, userId, sessions);
  }

  /**
   * 세션들을 사용자 entry 에 결선하고(상태 · 계좌 리스너) 살아 있는 연결 누구도 쥐지 않은 세션은 뗀다(hub 도 같은 집합으로).
   * `#register`(인증) · `refreshUserSessions`(29-21 — 87 로 새 증권사가 열림) 공통.
   */
  #bindSessions(entry: UserEntry, userId: string, sessions: readonly DmaSession[]): void {
    for (const session of sessions) {
      const existing = entry.sessions.get(session.serverKey);
      if (existing !== undefined && existing.session === session) continue;
      if (existing !== undefined) {
        // 세션이 재생성됐다 — 기존 소켓들도 새 세션의 상태를 받아야 한다.
        // 버려질 세션의 리스너를 **여기서 뗀다.** 옛 세션이 살아 있는 동안(유예·재접속
        // 경합) 죽은 entry 의 리스너가 그 세션에 남아 있으면 그것이 곧 누수다.
        //
        // ⚠️ 정직하게 적는다: **이 갈래는 오늘의 코드로는 도달하지 않는다.** `SessionManager`
        //    가 세션을 새로 세우는 유일한 조건이 `refCount === 0` 인데(`acquire` 의 죽은 세션
        //    폐기 갈래), 여기 `existing` 이 있다는 것은 그 사용자의 소켓이 아직 살아 있다는
        //    뜻이라 `refCount >= 1` 이다. 그래서 16-44 의 회귀 실증에서 이 줄만 지웠을 때는
        //    빨개지는 테스트가 **0건**이었다(㉓㉔ 를 깨는 것은 `#onClose` 쪽이다).
        //    그럼에도 남긴다 — 이 `if` 블록 자체가 이미 있는 갈래이고(「세션 교체」 로그),
        //    `acquire` 의 재생성 조건이 언젠가 완화되면 리스너 누수가 **조용히** 되살아난다.
        //    갈래를 두면서 정리만 빼는 것은 버그를 예약해 두는 것이다.
        this.#unlisten(existing);
        logger.info({ userId, serverKey: session.serverKey, conns: entry.conns.size }, "[WS] 세션 교체 — 상태 리스너 재결선");
      }
      entry.sessions.set(session.serverKey, { session, onState: this.#stateListener(userId, session) });
    }

    // 29-20 — 이 사용자의 살아 있는 연결 누구도 쥐지 않은 세션(증권사 매핑에서 빠졌거나 유예 · 종료)은 병합 뷰에서
    // 뗀다. hub 도 같은 집합으로 맞춘다(그 세션 몫 계좌 · 전략이 합집합에 남지 않게). 세션 수명은 SessionManager 몫이다.
    const held = new Set<string>();
    for (const c of entry.conns) for (const key of c.acquiredServers) held.add(key);
    for (const [serverKey, es] of [...entry.sessions]) {
      if (held.has(serverKey)) continue;
      this.#unlisten(es);
      entry.sessions.delete(serverKey);
      logger.info({ userId, serverKey }, "[WS] 쥔 연결이 없는 세션 — 병합 뷰에서 분리");
    }
    this.#hub.retainSessions(userId, held);
    // 29-36 — 세션을 실제로 연 자리라 원하는 서버 집합까지 기록한다(소유 계좌는 처음 본 것만).
    this.#recordSignature(userId, { servers: true });
    this.#bindMovedFrom(entry, userId);
  }

  /**
   * `movedFrom` 의 수명 (29-36) — 재수립 뒤 첫 결선의 세션들을 기억하고, 뒤 결선에서 그 세션이 하나라도 남아 있으면(탭 다시 열기 ·
   * 세션 재사용 · 세션 추가) 유지, 하나도 없으면(유예 만료로 전부 소멸 → 새 로그인) 지운다.
   */
  #bindMovedFrom(entry: UserEntry, userId: string): void {
    const moved = this.#movedFrom.get(userId);
    if (moved === undefined) return;
    const live = [...entry.sessions.values()].map((es) => es.session);
    if (moved.sessions !== null && !live.some((s) => moved.sessions?.has(s) === true)) {
      this.#movedFrom.delete(userId);
      return;
    }
    moved.sessions ??= new WeakSet();
    for (const s of live) moved.sessions.add(s);
  }

  /**
   * 세션 하나에 거는 상태 리스너 — 그 세션 상태가 바뀌면 사용자 소켓 전부에 **병합 상태 프레임**을 보낸다(D-18).
   * 핸들을 반환해 entry 가 수명을 소유한다(뗄 수 있어야 한다 · R2-WR-05).
   */
  #stateListener(userId: string, session: DmaSession): (frame: RelayStateMsg) => void {
    const onState = (frame: RelayStateMsg): void => {
      // 정본이 바뀌었으면 옛 리스너는 침묵한다 (15-03 generation 규율 동형).
      //
      // ★ `#register` · `#onClose` 의 `off` 가 있어도 **이 가드를 지우면 안 된다.** 둘은 서로 다른 시점의
      //   방어다: `off` 는 「entry 를 버리는 순간」에 걸고, 이 가드는 「이벤트가 발행되는
      //   순간」에 건다. `DmaSession.emit` 은 리스너 배열의 **사본**을 순회하므로, 어떤
      //   리스너가 실행되는 도중에 `off` 가 걸려도 같은 emit 안의 나머지 리스너는 그대로
      //   호출된다 — 그 창에서 정본 대조가 없으면 이미 버려진 entry 가 프레임을 흘린다.
      //   반대로 가드만 있고 `off` 가 없으면(= R2-WR-05 이전 상태) **같은 세션**으로
      //   재접속했을 때 정본이 같은 세션이라 가드가 통과해 버린다.
      const current = this.#users.get(userId);
      if (current === undefined || current.sessions.get(session.serverKey)?.session !== session) return;
      this.#deliver(userId, this.#mergedStateFrame(userId, session, frame));
      // 29-36 — Ready · 계좌 갱신으로 새로 보인 소유 계좌를 서명에 더한다(인증 시점엔 세션이 아직 계좌를 모른다).
      this.#recordSignature(userId, { servers: false });
    };
    session.on("state", onState);
    // 29-21 — 상태는 그대로 · 허용 계좌만 바뀜(Ready 중 선언 · 87 축소). 페이로드가 그 세션의 지금 상태 프레임이라 같은
    // 리스너로 병합 상태 프레임을 다시 보낸다(재로그인 없이 브라우저 계좌 목록 갱신).
    session.on("accounts", onState);
    return onState;
  }

  /** entry 를 버리는 모든 경로의 리스너 정리 — `state` · `accounts`(29-21) 둘 다 뗀다(R2-WR-05). */
  #unlisten(es: EntrySession): void {
    es.session.off("state", es.onState);
    es.session.off("accounts", es.onState);
  }

  /**
   * 사용자의 **병합 상태 프레임** (Phase 29-20 · D-18).
   *
   * - 세션 1개: 그 세션 프레임 그대로(이벤트로 온 프레임이면 그것 — `msg` · `attempt` 보존). 단일 세션 사용자 화면 무변경.
   * - 여럿: `accounts` = 세션 전부의 허용 계좌 합집합(primary 먼저 · 계좌번호 중복 제거), `s` = 어느 세션이든 ready 면
   *   ready(문구는 primary 가 ready 면 primary 의 것, 아니면 첫 ready 세션의 것), 아니면 primary 상태(문구 · 시도 횟수 포함).
   *   primary = `sessions.primaryOf(userId)`(29-35 — 선호 서버(KB 기본 주문 서버) → 첫 KB → 첫 세션 · hub `#primaryOwner` 와 같은
   *   주입). 그 세션이 병합 대상에 없으면 대상 안에서 첫 KB → 첫 세션.
   * - G-1 소유 0 세션(29-35): 계좌를 선언했지만 소유한 계좌가 0 인 세션(계좌가 전부 다른 서버로 지정됨)은 any-ready 판정과
   *   `accounts` 에 기여하지 않는다 — 그 세션이 ready 라고 화면이 「연결됨」 이 되면 실제 계좌 서버 상태를 가린다. 남는 세션이 하나면
   *   그 세션 프레임 그대로, 전부 소유 0 이면 종전 병합 그대로다. 지정 없는 사용자는 소유 뷰 = 원본이라 결과가 종전과 같다.
   *
   * 같은 계좌번호 문자열이 두 증권사에 동시에 있는 경우는 다루지 않는다(29-20 가정) — 중복 제거가 primary 쪽 항목을 남긴다.
   * `unauthorized`(DeleteUser · 29-21) 세션은 다른 세션이 남아 있으면 병합에서 뺀다 — 화면은 남은 세션 기준이다.
   *
   * @param trigger 상태 이벤트를 낸 세션과 그 프레임(있으면 그 세션 몫은 이 프레임을 쓴다).
   */
  #mergedStateFrame(userId: string, trigger?: DmaSession, frame?: RelayStateMsg): RelayStateMsg {
    const entry = this.#users.get(userId);
    const all = entry === undefined ? (trigger === undefined ? [] : [trigger]) : [...entry.sessions.values()].map((e) => e.session);
    // 29-21 — DeleteUser 로 끝난(`unauthorized`) 세션은 남은 세션이 있으면 병합에서 뺀다(그 서버에서 지워진 유저의 계좌 · 상태가
    // 화면을 덮지 않게). 전부 끝났으면 그대로 두어 primary 의 `unauthorized` 프레임이 간다.
    const live = all.filter((s) => s.state !== "unauthorized");
    const alive = live.length > 0 ? live : all;
    // 29-35 (G-1) — 선언 계좌는 있는데 소유 계좌가 0 인 세션은 병합에서 뺀다(전부 그렇다면 종전 그대로).
    const owning = alive.filter((s) => !(s.allowedAccounts.length === 0 && s.declaredAccounts.length > 0));
    const sessions = owning.length > 0 ? owning : alive;
    const frameOf = (s: DmaSession): RelayStateMsg => (s === trigger && frame !== undefined ? frame : s.stateFrame());
    const preferred = this.#sessions.primaryOf(userId);
    const primary =
      (preferred !== undefined && sessions.includes(preferred) ? preferred : undefined) ??
      sessions.find((s) => s.broker === "KB") ??
      sessions[0];
    if (primary === undefined) return { t: "state", s: "connecting" };
    if (sessions.length === 1) return this.#withAccountExtras(userId, frameOf(primary), () => primary.serverKey);

    const ready = primary.isReady ? primary : sessions.find((s) => s.isReady);
    const base = frameOf(ready ?? primary);
    const ownerOf = new Map<string, string>();
    const accounts: RelayAccount[] = [];
    for (const s of [primary, ...sessions.filter((x) => x !== primary)]) {
      for (const a of s.allowedAccounts) {
        if (ownerOf.has(a.accountNo)) continue;
        ownerOf.set(a.accountNo, s.serverKey);
        accounts.push(a);
      }
    }
    return this.#withAccountExtras(userId, { ...base, accounts }, (accountNo) => ownerOf.get(accountNo));
  }

  /**
   * 상태 프레임 계좌 항목에 G-1 부가 정보를 붙인 **사본** (29-36) — 세션 프레임 객체를 바꾸지 않는다(계좌 항목도 새 객체).
   *   - `serverKey` — 그 계좌를 소유한 세션의 서버 키(그 계좌 주문이 나가는 서버 · 표시용).
   *   - `movedFrom` — 이번 재수립으로 서버가 바뀐 계좌의 옛 서버 키(「옛 서버 잔고 · 미체결은 클라(OCX) 대사로」 안내 원천).
   *   - `staleStrategies` — 끄지 못한 전략(레지스터 `pendingFor`)이 있는 계좌의 `{ serverKey, count, otherServers? }`. 계좌마다 서버를
   *     전부 묶는다(29-52 GC-12): 서버 키 순 첫 서버가 `serverKey` · 나머지가 `otherServers`(2대 이상일 때만 키) · `count` 는 모든
   *     서버 수가 알려졌으면 합 · 하나라도 모르면 null. 옛 서버 하나면 종전 `{ serverKey, count }` 그대로다(옛 웹 하위 호환).
   * 계좌가 없으면(ready 전 · 실패) 그 프레임 그대로.
   */
  #withAccountExtras(
    userId: string,
    frame: RelayStateMsg,
    serverKeyOf: (accountNo: string) => string | undefined,
  ): RelayStateMsg {
    const accounts = frame.accounts;
    if (accounts === undefined || accounts.length === 0) return frame;
    const moved = this.#movedFrom.get(userId)?.accounts;
    const byAccount = new Map<string, Array<{ serverKey: string; remaining: number | null }>>();
    for (const e of this.#stale?.pendingFor(userId) ?? []) {
      const list = byAccount.get(e.accountNo) ?? [];
      list.push({ serverKey: e.serverKey, remaining: e.remaining });
      byAccount.set(e.accountNo, list);
    }
    const stale = new Map<string, NonNullable<RelayAccount["staleStrategies"]>>();
    for (const [accountNo, list] of byAccount) {
      list.sort((a, b) => (a.serverKey < b.serverKey ? -1 : a.serverKey > b.serverKey ? 1 : 0));
      const [first, ...rest] = list;
      if (first === undefined) continue;
      const count = list.some((x) => x.remaining === null) ? null : list.reduce((n, x) => n + (x.remaining ?? 0), 0);
      stale.set(accountNo, {
        serverKey: first.serverKey,
        count,
        ...(rest.length > 0 ? { otherServers: rest.map((x) => x.serverKey) } : {}),
      });
    }
    return {
      ...frame,
      accounts: accounts.map((a) => {
        const serverKey = serverKeyOf(a.accountNo);
        const movedFrom = moved?.get(a.accountNo);
        const st = stale.get(a.accountNo);
        return {
          ...a,
          ...(serverKey !== undefined ? { serverKey } : {}),
          ...(movedFrom !== undefined ? { movedFrom } : {}),
          ...(st !== undefined ? { staleStrategies: st } : {}),
        };
      }),
    };
  }

  /**
   * 저널 적용 행을 **그 계좌에 접근할 수 있는 사용자에게만** 보낸다 (Phase 19 D-03 · T-19-02).
   *
   * 사용자마다 `accountsOf(entry.dmaUserId)` 로 행을 걸러 부분집합이 비어 있지 않을 때만
   * `#deliver(userId, …)` 한다. 같은 DMA 계정을 공유하는 사용자는 각자 같은 부분집합을 받는다.
   * `#users` 에 없는 연결(미인증·자격증명 미등록)은 애초에 대상이 아니다.
   *
   * `extra` (quick-260929-c8e · 260929-sas) — 추가 게이트웨이 행은 **그 게이트웨이의 매핑과 명시 신원 연결로만**
   * 거른다. 주면 그것만 쓰고 주입된 주 게이트웨이 매핑은 보지 않는다. 생략하면 종전대로 주입된 매핑(+ 미주입 warn)이다.
   * 신원 규칙(REST `dma_visible_accounts` 와 같다 — 정본은 DB 뷰 `dma_visibility_identities`):
   *   - 주 게이트웨이 = 자격증명 신원 — `entry.dmaUserId`(`dma_credentials.dma_user_id`) ↔ 매핑 `dma_user_id`.
   *   - 추가 게이트웨이 = 명시 연결 신원 — `extra.identities.dmaUserIdOf(userId)` ↔ 그 게이트웨이 매핑 `dma_user_id`.
   *     자격증명 문자열은 보지 않는다 — 같은 문자열이 KB 와 교보에 있어도 연결 없이는 0 프레임이다.
   * 그래서 복원 행(REST)과 푸시 행이 어긋나지 않는다.
   */
  deliverJournalRows(
    rows: readonly JournalOrderRow[],
    extra?: ExtraGatewayRoute,
  ): void {
    if (rows.length === 0) return;
    if (extra !== undefined) {
      this.#pushExtraGatewayJournalRows(rows, extra);
      return;
    }
    const primary = this.#journalAccess;
    if (primary === null) {
      if (!this.#journalAccessWarned) {
        this.#journalAccessWarned = true;
        logger.warn({ rows: rows.length }, "[WS] 저널 매핑 미주입 — journal.rows 를 보내지 않는다");
      }
      return;
    }
    this.#pushJournalRows(rows, primary);
  }

  /** 사용자마다 `access` 로 계좌 부분집합을 걸러 비어 있지 않을 때만 그 사용자에게 보낸다 (T-19-02). */
  #pushJournalRows(rows: readonly JournalOrderRow[], access: JournalAccessView): void {
    for (const [userId, entry] of this.#users) {
      const accounts = access.accountsOf(entry.dmaUserId);
      if (accounts === undefined || accounts.size === 0) continue;
      const subset = rows.filter((row) => accounts.has(row.accountNo));
      if (subset.length === 0) continue;
      this.#deliver(userId, { t: "journal.rows", rows: subset });
    }
  }

  /**
   * 추가 게이트웨이 행 (quick-260929-sas) — 사용자마다 **명시 연결 신원**으로 계좌 부분집합을 걸러 보낸다.
   * 신원이 없는 사용자(연결 없음 · 신원 첫 적재 전 fail closed)는 건너뛴다. `entry.dmaUserId` 는 보지 않는다.
   */
  #pushExtraGatewayJournalRows(rows: readonly JournalOrderRow[], extra: ExtraGatewayRoute): void {
    for (const userId of this.#users.keys()) {
      const accounts = this.#extraGatewayAccounts(userId, extra);
      if (accounts === undefined) continue;
      const subset = rows.filter((row) => accounts.has(row.accountNo));
      if (subset.length === 0) continue;
      this.#deliver(userId, { t: "journal.rows", rows: subset });
    }
  }

  /**
   * 전략 기록기가 적용한 이벤트 행을 사용자별 부분집합으로 보낸다 (Phase 25 · T-19-02 · T-25-01).
   *
   * 사용자마다 `accountsOf(entry.dmaUserId)` 가 없거나 비면 건너뛴다(그 게이트웨이 매핑이 없는 사용자 ·
   * 자격증명 미등록 연결은 대상이 아니다). 부분집합 = **시세 이벤트(kind 1·2)** 전부 + 그 사용자가 접근할 수
   * 있는 계좌의 **주문 이벤트**. 시세 공개 판정은 `isMarketStrategyEvent(kind)` 로만 한다 — 빈 계좌번호로 판정하면
   * 계좌번호가 빠진 형식 이상 주문 이벤트가 전 사용자에게 샌다(RESEARCH Security).
   *
   * 경로 선택 · 신원 규칙은 `deliverJournalRows` 와 같다 — `extra` 를 주면 그 게이트웨이의 매핑 + **명시 연결 신원**
   * (`extra.identities`)만 쓰고(추가 게이트웨이 · quick-260929-sas), 생략하면 주입된 주 게이트웨이 매핑을 자격증명
   * 신원(`entry.dmaUserId`)으로 쓴다(+ 미주입 warn 1회). REST 조회 RPC 의 `dma_visible_accounts` 와 같은 규칙이라
   * 복원 행과 푸시 행이 어긋나지 않는다 — 추가 게이트웨이 시세 이벤트도 그 게이트웨이 신원 · 가시 계좌가 있는 사용자만.
   */
  deliverStrategyEvents(rows: readonly StrategyEventRow[], extra?: ExtraGatewayRoute): void {
    if (rows.length === 0) return;
    if (extra !== undefined) {
      this.#pushExtraGatewayStrategyEvents(rows, extra);
      return;
    }
    const view = this.#journalAccess;
    if (view === null) {
      if (!this.#journalAccessWarned) {
        this.#journalAccessWarned = true;
        logger.warn({ rows: rows.length }, "[WS] 저널 매핑 미주입 — journal.events 를 보내지 않는다");
      }
      return;
    }
    for (const [userId, entry] of this.#users) {
      const accounts = view.accountsOf(entry.dmaUserId);
      if (accounts === undefined || accounts.size === 0) continue;
      // 시세 공개는 kind 로만 — 계좌번호가 비었다는 사실로 공개하지 않는다(T-25-01).
      const subset = rows.filter((row) => isMarketStrategyEvent(row.kind) || accounts.has(row.accountNo));
      if (subset.length === 0) continue;
      this.#deliver(userId, { t: "journal.events", rows: subset });
    }
  }

  /**
   * 추가 게이트웨이에서 그 사용자가 볼 수 있는 계좌 집합 (quick-260929-sas) — 명시 연결 신원 → 그 신원의 매핑.
   * 신원이 없거나(연결 없음 · 신원 첫 적재 전) 계좌가 비면 undefined. 자격증명 문자열(`entry.dmaUserId`)은 보지 않는다.
   */
  #extraGatewayAccounts(userId: string, extra: ExtraGatewayRoute): ReadonlySet<string> | undefined {
    const dmaUserId = extra.identities.dmaUserIdOf(userId);
    if (dmaUserId === undefined) return undefined;
    const accounts = extra.access.accountsOf(dmaUserId);
    return accounts === undefined || accounts.size === 0 ? undefined : accounts;
  }

  /**
   * 추가 게이트웨이 전략 이벤트 (quick-260929-sas) — 사용자마다 **명시 연결 신원**의 계좌 집합으로 거른다. 신원이 없거나
   * 그 신원의 계좌가 없으면 건너뛴다(시세 이벤트도 받지 않는다). `entry.dmaUserId` 는 보지 않는다.
   */
  #pushExtraGatewayStrategyEvents(rows: readonly StrategyEventRow[], extra: ExtraGatewayRoute): void {
    for (const userId of this.#users.keys()) {
      const accounts = this.#extraGatewayAccounts(userId, extra);
      if (accounts === undefined) continue;
      // 시세 공개는 kind 로만 — 계좌번호가 비었다는 사실로 공개하지 않는다(T-25-01).
      const subset = rows.filter((row) => isMarketStrategyEvent(row.kind) || accounts.has(row.accountNo));
      if (subset.length === 0) continue;
      this.#deliver(userId, { t: "journal.events", rows: subset });
    }
  }

  /**
   * 기록 연결 상태 프레임을 인증된 **모든** 연결에 내린다 (Phase 19 D-04 (a)).
   *
   * 전 사용자 순회는 `#broadcastNxtSnap` 과 같은 근거다 — 내리는 값이 사용자 데이터가 아니라 relay
   * **운영 상태**(관찰자 연결이 따라잡았는가)라 T-15-02(사용자 격리)와 무관하다. `#users` 만 돌므로
   * 미인증·자격증명 미등록 연결에는 가지 않는다. 프레임에는 계좌·사용자 식별자가 없다.
   */
  deliverJournalState(frame: RelayJournalStateMsg): void {
    for (const entry of this.#users.values()) {
      for (const conn of entry.conns) this.#send(conn, frame);
    }
  }

  /**
   * 시세 전용 공유 연결 상태 프레임을 인증된 **모든** 연결에 내린다 (Phase 26 D-01 — 배지 「시세」 축).
   *
   * `deliverJournalState` 와 같은 근거다 — 내리는 값이 사용자 데이터가 아니라 relay **운영 상태**(공유 시세 연결이
   * 살아 있는가)라 T-15-02(사용자 격리)와 무관하다. `#users` 만 돌므로 미인증 · 자격증명 미등록 연결에는 가지 않는다
   * (D-09 — 시세를 못 보는 사용자에게 시세 축을 알리지 않는다). 프레임에는 계좌 · 사용자 식별자가 없다(T-26-21).
   */
  deliverQuoteState(frame: RelayQuoteStateMsg): void {
    for (const entry of this.#users.values()) {
      for (const conn of entry.conns) this.#send(conn, frame);
    }
  }

  /**
   * **그 사용자의 소켓 집합에만** 보낸다 — 사용자 데이터 전용 경로다. 전역 순회 경로를 만들지 않는다 (T-15-02).
   * 시세(q · tape)는 Phase 26 부터 이 경로로 오지 않는다 — `#deliverMarket` 한 경로다.
   */
  #deliver(userId: string, msg: RelayOutbound): void {
    const entry = this.#users.get(userId);
    if (entry === undefined) return;
    for (const conn of entry.conns) this.#send(conn, msg);
  }

  /**
   * 공개 시세 1건을 **그 키를 잡은 소켓에만** 보낸다 (Phase 26 D-06 · D-12).
   *
   * - 대상은 `#keyConns`(키 구독자 색인)다 — 사용자 · 탭 수와 무관하게 키 단위 1회 순회.
   * - 소켓 level 로만 거른다: tape 와 85 `limit.feature` 는 full 소켓만(71 은 price 소켓에 가지 않는다 — quick-260923-ge2
 *   규칙 이관 · 85 는 FULL 구독 전용 · 접힌 카드 = price 구독은 받지 않는다 — 28-01 · UI-SPEC P-1),
   *   full 소켓은 `e.full`, price 소켓은 `e.price` 일 때만. 판정(D-05)은 hub 가 키 단위로 이미 했다.
   * - 계좌 필터가 없다 — 공개 시세이고, `HubMarketEvent.msg` 타입이 사용자 데이터를 싣지 못한다(T-26-01).
   * - 색인과 `conn.keys` 가 어긋나면(방어) 그 소켓은 건너뛴다.
   */
  #deliverMarket(e: HubMarketEvent): void {
    const conns = this.#keyConns.get(e.key);
    if (conns === undefined) return;
    for (const conn of conns) {
      const lv = conn.keys.get(e.key)?.lv;
      if (lv === undefined) continue;
      if ((e.msg.t === "tape" || e.msg.t === "limit.feature") && lv !== "full") continue;
      if (lv === "full" ? !e.full : !e.price) continue;
      this.#send(conn, e.msg);
    }
  }

  /**
   * 소켓 1개로 전송. **동기 write 만** 한다 — 여기서 기다리면 DMA 수신 경로가 멎는다 (D-32).
   *
   * 느린 클라이언트는 기다려 주지 않고 버린다. 임계 초과가 연속 3회면 그 연결만 끊는다.
   */
  #send(conn: Conn, msg: RelayOutbound): void {
    if (conn.ws.readyState !== WebSocket.OPEN) return;

    const buffered = conn.ws.bufferedAmount;
    if (buffered > this.#backpressureLimit) {
      conn.overflows += 1;
      logger.warn(
        { userId: conn.userId, bufferedAmount: buffered, strikes: conn.overflows },
        "[WS] 백프레셔 — 이 프레임을 버린다",
      );
      if (conn.overflows >= BACKPRESSURE_STRIKES) {
        logger.warn(
          { userId: conn.userId, bufferedAmount: buffered, limit: this.#backpressureLimit },
          "[WS] 백프레셔 연속 초과 — 이 연결만 종료",
        );
        conn.ws.terminate();
      }
      return;
    }

    conn.overflows = 0;
    try {
      conn.ws.send(encode(msg));
    } catch (err) {
      // 인코딩 가드(64비트 정수)나 소켓 오류. 조용히 넘기지 않는다 (S-5).
      logger.error({ err, userId: conn.userId, t: msg.t }, "[WS] 아웃바운드 전송 실패");
    }
  }

  // ----------------------------------------------------------
  // 내부 보조
  // ----------------------------------------------------------

  /** `ws` README 의 isAlive 패턴 — pong 이 없으면 다음 주기에 정리한다. */
  #sweep(): void {
    for (const conn of [...this.#conns]) {
      if (conn.ws.readyState !== WebSocket.OPEN) continue;
      if (!conn.isAlive) {
        logger.warn({ userId: conn.userId }, "[WS] pong 미수신 — 연결 정리");
        conn.ws.terminate();
        continue;
      }
      conn.isAlive = false;
      conn.ws.ping();
    }
  }

  async #lookupCredentials(userId: string): Promise<DmaCredentials | null | "not_ready"> {
    // Phase 29 — 주입된 공급자(접근 맵 + dma_users)가 있으면 그것이 정본이다.
    if (this.#credentials !== null) return this.#credentials(userId);
    const record = await getDmaCredentials(this.#supabase, userId, this.#credKey);
    if (record === null) return null;
    // 평문은 여기서 세션으로만 넘어간다. 로그·상태 프레임에 싣지 않는다 (D-19).
    return { dmaUserId: record.dmaUserId, password: record.password };
  }

  #reject(conn: Conn, reason: string): void {
    logger.warn({ userId: conn.userId, reason }, "[WS] 프로토콜 위반 — 연결 종료");
    this.#clearAuthTimer(conn);
    conn.ws.close(RELAY_WS_CLOSE.BAD_MESSAGE, reason);
  }

  #clearAuthTimer(conn: Conn): void {
    if (conn.authTimer === null) return;
    clearTimeout(conn.authTimer);
    conn.authTimer = null;
  }
}
