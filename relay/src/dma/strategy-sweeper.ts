/**
 * Phase 29-43 — G-1 (가) 옛 주문 서버에 남은 그 계좌의 활성 전략 끄기 (프로토콜 모듈).
 *
 * 근거 — gh-trade-84 답 ② 추가 확정(2026-10-10 저녁 · 사용자 확인 · 29-29-SUMMARY §후속):
 *   A 서버로 낸 주문의 체결 통보는 B 서버로 가지 않는다. 주문 서버를 바꾼 순간부터 옛 서버의 잔고 · 미체결은 낡고, 옛 서버의
 *   상따 · VI · 자동매도는 그 낡은 잔고로 **실주문을 낼 수 있다.** 그래서 주문 서버를 바꿀 때 옛 서버에 남은 그 계좌의 활성
 *   전략을 **꺼야 한다 — 경고로는 부족하다.** 이 모듈은 그 끄기 한 번(「읽기 → 끄기 → 다시 읽어 0 확인」)만 한다. 언제 부르는지
 *   (지정 변경 → 끄기 → 새 서버 재수립 → 25→66 재동기)는 29-36, 연결 없는 사용자 · 백스톱 · 재시도는 29-44 가 결선한다.
 *
 * 와이어 무변경(gh-trade-84 ④) — relay 가 이미 쓰는 프레임만 쓴다:
 *   - 21 `GetVITriggerReq(거래소)` → 61 · 24 `GetLimitChaserListReq` → 64 전량 (조회 · 재조회 — 21 · 21 · 24 순서 · 64 가 21 답의 끝)
 *   - 14 `DisableStrategiesReq(그 키)` → 60 에코 · 65 집계(확인 = 그 키 60 에코 뒤의 65 — GC-04). **삭제가 아니라 발주 게이트만 내린다**(등록 유지) — 키 1건 = 그 상따
 *     (자동매도 포함 — 서버 `Deactivate()` 가 자동매도 상태도 꺼짐으로 내린다).
 *   - 11 `SetVITriggerReq({ 같은 값, run: false })` → 61 에코. 14 를 빈 키로 보내면 VI 도 꺼지지만 **빈 키 14 는 금지다** — 그
 *     세션의 상따 **전부**가 꺼져 같은 서버에 남는 다른 계좌의 전략까지 죽는다. 그래서 VI 는 계좌를 보고 11 로 따로 끈다.
 *
 * 되돌아옴(GC-14 · 29-45) — 14 · 11 을 보내기 **직전마다** `opts.stillStale(계좌)` 를 묻는다. 그 사이 이 서버가 다시 그 계좌의 유효 주문
 * 서버가 됐으면(거짓) 그 계좌의 14 · 11 을 보내지 않고 재조회 확인에서도 뺀다(결과 `skippedAccounts`) — 막 되살아난 주문 서버의 정상 전략을
 * 끄지 않는다. 이미 보낸 것은 되돌리지 않는다.
 *
 * 미체결은 건드리지 않는다 — 2 `DirectOrderReq`(취소 포함)를 이 모듈은 만들지 않는다. 옛 서버의 미체결 정리는 사용자 몫이다
 * (gh-trade-84 ② 추가: 「옛 서버의 미체결은 그 서버에서 정리」).
 *
 * VI 는 (계좌, 거래소) 슬롯이다 (gh-trade Phase 33 · 인박스 261016) — 21 의 key 는 거래소만 고르고(빈 키는 KRX), 답은 61 **n 프레임**이다:
 * 세션 선언 계좌마다 1프레임(선언 순서 · 등록 = 설정 값 · 미등록 = `unregistered` → `cfg: null` + `slot`) 뒤에 선언 밖 등록 슬롯(초집합)을
 * 1프레임씩. 선언 계좌 0 이면 빈 Envelope 1개. 구 서버는 거래소당 61 1프레임(본문 = 그 거래소 등록본 · 빈 Envelope = 미등록)이다.
 * 와이어에 「21 답 끝」 신호가 없으므로(32-14) 조회는 **21(KRX) · 21(NXT) · 24 를 잇달아 보내고 64 를 두 21 답의 끝**으로 쓴다 — 서버는 한
 * 연결의 요청을 순서대로 처리하므로 두 21 의 61 은 전부 그 24 의 64 보다 먼저 온다. 그 사이 61 은 거래소를 가리지 않고 슬롯 키
 * (`slot` 의 계좌 · 거래소)로 모으고(같은 슬롯은 나중 프레임이 이긴다 — 서버 처리 순서 = 도착 순서), 대상 계좌의 run 등록본만 끈다.
 * 그래서 대상 계좌가 첫 프레임이 아니어도 놓치지 않고, 21 답의 남은 프레임이 다음 단계 대기로 새지 않는다. 한 세션의 조회가 늘 한 벌씩인
 * 전제는 (사용자, 서버) sweep 직렬화(fanout `#sweepLanes` · GC-04)가 relay 안에서 지킨다.
 * 그 64 보다 앞선 요청(hub Ready 프리페치의 24 등)의 64 는 우리 21 답보다 **먼저** 온다 — 그래서 64 는 「두 거래소 모두 답을 본 뒤」 에만
 * 끝으로 받는다: 슬롯이 실린 61 로 답이 보인 거래소를 세고, 거래소를 싣지 않는 빈 Envelope 는 아직 답이 안 보인 거래소 하나씩을 메운다.
 * 덜 본 채 온 64 · 파손 61 이 하나라도 섞인 창은 끝으로 접지 않고 단계 시한(`timeout`)으로 실패한다 — 답을 확정하지 못하면 「끌 것
 * 없음」 으로 접지 않는다. 이 모듈은 hub 의 `#pendingViGets` FIFO 를 거치지 않는다(세션 프레임을 직접 듣는다 — 옛 서버가 primary 가
 * 아니면 hub 캐시에 61 이 없다). 같은 세션을 hub 도 듣고 있으면(연결 중 사용자) `opts.lend` 로 hub 에 그 세션을 빌린다(29-49 · GC-03 ·
 * GC-04) — 대여 동안 hub 는 자기 21 을 미루고(대여 전에 보낸 21 은 그 61 이 다 올 때까지 대여를 미룬다) 이 모듈의 빈 61 을 자기 대기열로
 * 귀속하지 않으며, 14 의 65 를 브라우저 「전부 정지」 로 팬아웃하지 않는다. 그래서 그 세션의 미해결 21 은 늘 한 주인의 것이다.
 *
 * 활성(켜진) 판정 — `isActiveLimitChaser` = webapp `isActiveStrategy` 의 5스위치(매수 · 매도 · 취소잔량 · 후매수 자동 · 자동매도)
 * OR `autoSellState !== 0`. 끄기 판정은 「서버가 지금 발주할 수 있는가」 라 서버 `LimitChaser::IsActive()`(gh-trade
 * `server/src/trade/strategy/LimitChaser.h` — `IsBuyArmed || IsSellArmed || IsCancelArmed || IsPostBuyAutoArmed ||
 * IsAutoSellActive`, `IsAutoSellActive = m_asState != Off`)를 비추는 것이 정본이다. `autoSellEnabled` 만으로는 자동매도 런타임 상태
 * (1 대기 · 2 감시 · 3 매도중 · 4 완료)를 포괄하지 못한다. webapp 쪽은 카드 표시 규칙이라 다르다(5스위치 부분이 갈리면 webapp 이
 * 정본). 14 뒤 서버 `Deactivate()` 가 자동매도 상태를 Off 로 내리므로 재조회에서 `autoSellState` 0 이 된다.
 *
 * 세션 — `SessionManager.acquireOn(userId, target, creds)` 로 (유저, 서버) 세션을 쥐고(있으면 참조계수 +1 · 없으면 새 로그인 —
 * gh-trade-84 ③ 「같은 서버 재로그인은 같은 세션 재부착」 이라 옛 서버 전략이 그 세션에 그대로 보인다) 끝나면 **얻은 세션 객체로**
 * 반납한다(`releaseSession` · GC-01 — 그 사이 재수립이 엔트리를 지우고 재접속이 새 엔트리를 만들었으면 반납은 무시된다. 키로 반납하면
 * 늦게 끝난 sweep 이 새 세션의 참조계수를 깎아 5분 뒤 연결 탭의 세션이 닫힌다).
 * `DmaSession.send` 는 Ready 전 송신을 거부하므로 Ready 를 기다린 뒤 보낸다.
 *
 * 로그 — 수 · 서버 키 · 소요 ms 만. DMA id · 계좌번호 · 전략 키(계좌번호가 들어 있다)는 싣지 않는다(D-19 · T-16-09).
 */
import type { RelayExchange, RelayLimitChaser, RelayStateMsg, RelayViTrigger } from "@gh-radar/shared";

import { logger } from "../logger.js";
import type { TransportFrameEvent } from "./dma-client.js";
import {
  buildDisableStrategiesReq,
  buildGetLimitChaserListReq,
  buildGetVITriggerReq,
  buildSetVITriggerReq,
  parseDisableStrategiesResp,
  parseLimitChaserEcho,
  parseLimitChaserList,
  parseViTrigger,
} from "./envelope.js";
import { MSG } from "./msg-type.js";
import type { DmaSession } from "./session.js";
import type { DmaCredentials, SessionTarget } from "./session-manager.js";

/** 한 단계(Ready · 21 · 21 · 24 조회 한 벌 · 65 · 에코)를 기다리는 시한. */
export const SWEEP_STEP_TIMEOUT_MS = 5_000;
/** `sweep` 한 번 전체 시한. */
export const SWEEP_TOTAL_TIMEOUT_MS = 20_000;
/**
 * VI 조회 · 재조회 거래소 — hub `VI_PREFETCH_EXCHANGES` 와 **같은 목록**이다(import 하지 않고 두 벌 — 짝 표시). 한쪽에 거래소가
 * 늘면 다른 쪽도 늘린다.
 */
export const SWEEP_VI_EXCHANGES: readonly RelayExchange[] = ["KRX", "NXT"];

/** 끌 대상 — 그 사용자의 그 서버 세션에서 `accountNos` 계좌의 전략만. */
export type StrategySweepTarget = {
  userId: string;
  serverKey: string;
  broker: string;
  accountNos: readonly string[];
};

export type StrategySweepFailReason = "no-session" | "not-ready" | "timeout" | "send-failed" | "remaining";

export type StrategySweepResult =
  | {
      ok: true;
      /** 14 를 보내 65 를 받은 상따 수. */
      disabledLimitChasers: number;
      /** 11 을 보내 run:false 에코를 받은 **VI 슬롯 수**((계좌, 거래소) — 대상 계좌 하나면 거래소 수 0~2). */
      viDisabled: number;
      /** 이 호출이 새 세션을 열었는가(로그인 1회). */
      sessionCreated: boolean;
      /** 송신 직전 `stillStale` 이 거짓이라 14 · 11 을 보내지 않은 계좌(GC-14 · 29-45). 확인 대상이 아니다. */
      skippedAccounts: string[];
    }
  | {
      ok: false;
      reason: StrategySweepFailReason;
      /** 마지막으로 읽은 대상 계좌의 켜진 수(상따 + run VI 거래소). 조회를 마치지 못했으면 null. */
      remaining: number | null;
      disabledLimitChasers: number;
      viDisabled: number;
      /** 송신 직전 `stillStale` 이 거짓이라 14 · 11 을 보내지 않은 계좌(GC-14 · 29-45). */
      skippedAccounts: string[];
    };

/**
 * `sweep` 호출 옵션 (29-45). `stillStale(accountNo)` — 그 계좌가 **아직** 이 서버에서 끌 대상인가(그 사이 이 서버가 다시 그 계좌의 유효
 * 주문 서버가 됐으면 거짓). 14 · 11 송신 직전마다 묻는다. 미주입 = 늘 참(종전).
 */
export type StrategySweepOptions = {
  stillStale?: (accountNo: string) => boolean;
  /**
   * hub 세션 대여 (29-49 · GC-03 · GC-04) — `acquireOn` 이 준 세션을 hub 에 빌린다(fanout 이 `hub.lendSession` 을 넘긴다). 대여 동안 hub 는
   * 그 세션 몫 21 을 미루고 빈 61 · 65 를 귀속 · 팬아웃하지 않는다. 반납은 finally 에서 세션 반납(`releaseSession`)보다 먼저다. 대여
   * 대기도 전체 시한 안이다. 미주입 = 종전. 대여가 `noteDisableSent` 를 주면 14 송신 성공 직후마다 부른다(29-54 · N-01 — hub 가 이 세션의
   * 65 를 송신 순서로 sweeper 몫으로 귀속한다).
   */
  lend?: (session: DmaSession) => Promise<{ release(): void; noteDisableSent?(): void }>;
};

/** `SessionManager` 의 이 모듈이 쓰는 면 — 테스트가 갈아 끼울 수 있게 구조 타입으로 둔다. */
export type SweeperSessions = {
  acquireOn(userId: string, target: SessionTarget, creds: DmaCredentials): DmaSession | null;
  /** 얻은 세션 객체로 반납한다(GC-01) — 맵 엔트리가 그 객체가 아니면 무시. 키 반납(`release`)은 브라우저 close 경로 전용이다. */
  releaseSession(userId: string, session: DmaSession): boolean;
  sessionsOf(userId: string): DmaSession[];
};

export type StrategySweeperOptions = {
  sessions: SweeperSessions;
  /** 레지스트리 서버 키 → 연결 대상. 없으면 `no-session`. */
  targetOf: (serverKey: string) => SessionTarget | undefined;
  stepTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** 소요 ms 로그용 시계. */
  now?: () => number;
};

/**
 * 서버가 지금 발주할 수 있는 상따인가 — 5스위치 OR 자동매도 런타임 상태(서버 `LimitChaser::IsActive()` 동형 · 머리 주석).
 */
export function isActiveLimitChaser(item: RelayLimitChaser): boolean {
  return (
    item.buyEnabled ||
    item.sellEnabled ||
    item.cancelQtyEnabled ||
    item.postBuyAuto ||
    item.autoSellEnabled ||
    item.autoSellState !== 0
  );
}

/** 이름 붙은 실패 — `sweep` 이 결과로 접는다. */
class SweepFailure extends Error {
  constructor(readonly reason: StrategySweepFailReason) {
    super(reason);
  }
}

/** Ready 를 포기하는 세션 상태 — 이 상태가 되면 기다려도 Ready 가 오지 않는다(`DmaSession` 종료 상태). */
const NOT_READY_STATES: ReadonlySet<string> = new Set(["failed", "session_rejected", "unauthorized"]);

type Pending = {
  reject: (err: SweepFailure) => void;
  cleanup: () => void;
};

/**
 * 세션 프레임을 직접 듣는 대기 창구 — 기다림마다 단계 시한을 걸고, 전체 시한(`abort`)이 오면 걸린 기다림을 전부 그 reason 으로
 * 끝낸다. 이후 기다림은 즉시 실패한다.
 */
class FrameTap {
  readonly #session: DmaSession;
  readonly #stepMs: number;
  readonly #pending = new Set<Pending>();
  readonly #frameWaiters = new Set<{ pick: (e: TransportFrameEvent) => boolean; done: () => void }>();
  #aborted: SweepFailure | null = null;
  readonly #onFrame = (e: TransportFrameEvent): void => {
    for (const w of [...this.#frameWaiters]) {
      if (w.pick(e)) w.done();
    }
  };

  constructor(session: DmaSession, stepMs: number) {
    this.#session = session;
    this.#stepMs = stepMs;
    session.on("frame", this.#onFrame);
  }

  /** `pick` 이 true 인 첫 프레임을 기다린다. 등록은 송신 **전에** 한다(응답이 송신 직후 와도 놓치지 않는다). */
  wait(pick: (e: TransportFrameEvent) => boolean): Promise<void> {
    return this.#arm("timeout", (resolve) => {
      const w = { pick, done: resolve };
      this.#frameWaiters.add(w);
      return () => this.#frameWaiters.delete(w);
    });
  }

  /** Ready 를 기다린다(이미 Ready 면 즉시). 종료 상태로 가거나 단계 시한이 지나면 `not-ready`. */
  ready(): Promise<void> {
    if (this.#aborted !== null) return Promise.reject(this.#aborted);
    if (this.#session.isReady) return Promise.resolve();
    if (NOT_READY_STATES.has(this.#session.state)) return Promise.reject(new SweepFailure("not-ready"));
    return this.#arm("not-ready", (resolve, fail) => {
      const onReady = (): void => resolve();
      const onState = (frame: RelayStateMsg): void => {
        if (NOT_READY_STATES.has(frame.s)) fail(new SweepFailure("not-ready"));
      };
      this.#session.on("ready", onReady);
      this.#session.on("state", onState);
      return () => {
        this.#session.off("ready", onReady);
        this.#session.off("state", onState);
      };
    });
  }

  /**
   * 단계 시한 없는 외부 기다림(hub 대여 · 29-49) — 전체 시한(`abort`)이 오면 그 reason 으로 끝난다(대여 대기가 길어도 전체 시한 안에
   * timeout 으로 접힌다). hub 의 배수 대기는 스스로 5초 상한이 있다.
   */
  hold<T>(p: Promise<T>): Promise<T> {
    if (this.#aborted !== null) return Promise.reject(this.#aborted);
    return new Promise<T>((resolve, reject) => {
      const pend: Pending = {
        cleanup: () => {
          this.#pending.delete(pend);
        },
        reject: (err) => {
          pend.cleanup();
          reject(err);
        },
      };
      this.#pending.add(pend);
      p.then(
        (v) => {
          pend.cleanup();
          resolve(v);
        },
        (err: unknown) => {
          pend.cleanup();
          reject(err);
        },
      );
    });
  }

  /** 전체 시한 — 걸린 기다림을 전부 그 reason 으로 끝내고 이후 기다림을 막는다. */
  abort(err: SweepFailure): void {
    if (this.#aborted !== null) return;
    this.#aborted = err;
    for (const p of [...this.#pending]) p.reject(err);
  }

  dispose(): void {
    this.#session.off("frame", this.#onFrame);
    for (const p of [...this.#pending]) p.cleanup();
    this.#pending.clear();
    this.#frameWaiters.clear();
  }

  /**
   * 시한 하나를 건 기다림. `subscribe` 가 성공 · 실패 콜백을 받아 구독하고 해제 함수를 돌려준다. 성공 · 실패 · 시한 · 해제 중
   * 무엇이 먼저 오든 구독과 타이머를 한 번만 정리한다.
   */
  #arm(
    timeoutReason: StrategySweepFailReason,
    subscribe: (resolve: () => void, fail: (err: SweepFailure) => void) => () => void,
  ): Promise<void> {
    if (this.#aborted !== null) return Promise.reject(this.#aborted);
    return new Promise<void>((resolve, reject) => {
      let unsubscribe: () => void = () => undefined;
      const p: Pending = {
        cleanup: () => {
          clearTimeout(timer);
          unsubscribe();
          this.#pending.delete(p);
        },
        reject: (err) => {
          p.cleanup();
          reject(err);
        },
      };
      const timer = setTimeout(() => p.reject(new SweepFailure(timeoutReason)), this.#stepMs);
      this.#pending.add(p);
      unsubscribe = subscribe(
        () => {
          p.cleanup();
          resolve();
        },
        (err) => p.reject(err),
      );
    });
  }
}

/**
 * 조립 · 송신. 조립 예외(서버가 준 값이 조립 상한 밖 등)와 `send` false(Ready 를 잃음)는 둘 다 `send-failed` 다 — 보내지 못한
 * 요청의 응답을 시한까지 기다리지 않는다.
 */
function send(session: DmaSession, build: () => Uint8Array): void {
  let payload: Uint8Array;
  try {
    payload = build();
  } catch {
    throw new SweepFailure("send-failed");
  }
  if (!session.send(payload)) throw new SweepFailure("send-failed");
}

/** 한 번 읽은 대상 계좌의 켜진 전략. */
type ActiveRead = {
  chasers: RelayLimitChaser[];
  vis: RelayViTrigger[];
};

export class StrategySweeper {
  readonly #sessions: SweeperSessions;
  readonly #targetOf: (serverKey: string) => SessionTarget | undefined;
  readonly #stepMs: number;
  readonly #totalMs: number;
  readonly #now: () => number;

  constructor(opts: StrategySweeperOptions) {
    this.#sessions = opts.sessions;
    this.#targetOf = opts.targetOf;
    this.#stepMs = opts.stepTimeoutMs ?? SWEEP_STEP_TIMEOUT_MS;
    this.#totalMs = opts.totalTimeoutMs ?? SWEEP_TOTAL_TIMEOUT_MS;
    this.#now = opts.now ?? Date.now;
  }

  /**
   * 그 서버 키를 레지스트리가 아는가 (29-52 GC-09) — `targetOf` 가 접속 대상을 주면 true. 꺼진(enabled false) 서버도 레지스트리에
   * 있으면 true 다. false = 레지스트리에서 지운 서버 — 그 서버의 미확인 항목은 끌 수 없어(sweep 이 늘 no-session) 재시도가 지운다.
   */
  knowsServer(serverKey: string): boolean {
    return this.#targetOf(serverKey) !== undefined;
  }

  /**
   * 그 서버 세션에서 `accountNos` 계좌의 켜진 전략(상따 · 두 거래소 VI)을 끄고 다시 읽어 0 임을 확인한다.
   * 확인되지 않은 모든 경우는 이름 붙은 실패다 — 조용히 성공으로 접지 않는다.
   */
  async sweep(
    target: StrategySweepTarget,
    creds: DmaCredentials,
    opts: StrategySweepOptions = {},
  ): Promise<StrategySweepResult> {
    const startedAt = this.#now();
    const accounts = new Set(target.accountNos);
    let disabledLimitChasers = 0;
    let viDisabled = 0;
    let lastRemaining: number | null = null;
    // GC-14 — 송신 직전마다 묻는다. 한 번 거짓이면 그 계좌는 이 sweep 에서 끝까지 건너뛴다(이미 보낸 것은 되돌리지 않는다).
    const skipped = new Set<string>();
    const stillStale = (accountNo: string): boolean => {
      if (skipped.has(accountNo)) return false;
      if (opts.stillStale?.(accountNo) === false) {
        skipped.add(accountNo);
        return false;
      }
      return true;
    };

    const conn = this.#targetOf(target.serverKey);
    if (conn === undefined || conn.broker !== target.broker) {
      return this.#fail(target, "no-session", null, 0, 0, skipped);
    }
    const sessionCreated = !this.#sessions.sessionsOf(target.userId).some((s) => s.serverKey === target.serverKey);
    const session = this.#sessions.acquireOn(target.userId, conn, creds);
    if (session === null) return this.#fail(target, "no-session", null, 0, 0, skipped);

    const tap = new FrameTap(session, this.#stepMs);
    // 전체 시한 — 그 시점에 걸린 기다림을 timeout 으로 끝낸다(remaining 은 그때까지 마지막으로 읽은 값).
    const total = setTimeout(() => tap.abort(new SweepFailure("timeout")), this.#totalMs);
    // hub 대여(29-49) — 이 세션을 hub 도 듣고 있으면 대여 동안 hub 는 21 을 미루고 빈 61 · 65 를 귀속 · 팬아웃하지 않는다.
    let leasing: Promise<{ release(): void; noteDisableSent?(): void }> | undefined;
    let lease: { release(): void; noteDisableSent?(): void } | undefined;
    try {
      leasing = opts.lend?.(session);
      if (leasing !== undefined) lease = await tap.hold(leasing);
      await tap.ready();

      const before = await this.#readActive(session, tap, accounts);
      lastRemaining = before.chasers.length + before.vis.length;

      for (const item of before.chasers) {
        if (!stillStale(item.accountNo)) continue;
        // 확인 = 그 키의 60 에코 **뒤의** 65 (GC-04 · 29-45). 65 는 키를 싣지 않으므로, 그 키 에코를 보기 전의 65(다른 갈래 · 사용자
        // 조작의 14 응답)로는 이 키를 「확인됨」 으로 접지 않는다. 에코의 스위치 값은 보지 않는다 — 꺼졌는지는 재조회가 판정한다
        // (내리지 않는 서버는 `remaining` 으로 남는다).
        let echoed = false;
        const done = tap.wait((e) => {
          if (e.msgType === MSG.SetLimitChaserResp) {
            if (parseLimitChaserEcho(e.env)?.key === item.key) echoed = true;
            return false;
          }
          return echoed && e.msgType === MSG.DisableStrategiesResp && parseDisableStrategiesResp(e.env) !== null;
        });
        send(session, () => buildDisableStrategiesReq(item.key));
        // hub 가 이 세션의 65 를 송신 순서로 귀속한다 — 사용자 전부 정지의 65 와 섞이지 않게(29-54 · N-01).
        lease?.noteDisableSent?.();
        await done;
        disabledLimitChasers += 1;
      }

      for (const cfg of before.vis) {
        if (!stillStale(cfg.accountNo)) continue;
        const echoed = tap.wait((e) => {
          if (e.msgType !== MSG.SetVITriggerResp) return false;
          const echo = parseViTrigger(e.env)?.cfg ?? null;
          return echo !== null && echo.exchange === cfg.exchange && echo.accountNo === cfg.accountNo && !echo.run;
        });
        send(session, () =>
          buildSetVITriggerReq({
            accountNo: cfg.accountNo,
            exchange: cfg.exchange,
            orderAmountKrw: cfg.orderAmountKrw,
            checkRate: cfg.checkRate,
            run: false,
            // 에코의 시총 하한 그대로 — 빠지면 서버가 200 으로 읽어 사용자 값을 되돌린다(quick-261202-r2d).
            minMcapEok: cfg.minMcapEok,
          }),
        );
        await echoed;
        viDisabled += 1;
      }

      // 재조회는 건너뛴 계좌를 빼고 센다 — 그 서버가 다시 그 계좌의 주문 서버라 켜져 있는 것이 정상이다(GC-14).
      const confirmFor = new Set([...accounts].filter((a) => !skipped.has(a)));
      const after = await this.#readActive(session, tap, confirmFor);
      lastRemaining = after.chasers.length + after.vis.length;
      if (lastRemaining !== 0) {
        return this.#fail(target, "remaining", lastRemaining, disabledLimitChasers, viDisabled, skipped);
      }

      logger.info(
        {
          serverKey: target.serverKey,
          accounts: accounts.size,
          disabledLimitChasers,
          viDisabled,
          sessionCreated,
          skipped: skipped.size,
          ms: this.#now() - startedAt,
        },
        "[DMA] 옛 서버 계좌 전략 끄기 완료 — 재조회 0 확인",
      );
      return { ok: true, disabledLimitChasers, viDisabled, sessionCreated, skippedAccounts: [...skipped] };
    } catch (err) {
      if (err instanceof SweepFailure) {
        return this.#fail(target, err.reason, lastRemaining, disabledLimitChasers, viDisabled, skipped);
      }
      throw err;
    } finally {
      clearTimeout(total);
      tap.dispose();
      // 대여 반납은 세션 반납보다 먼저다 — 반납 때 hub 가 미룬 21 을 보내려면 세션이 아직 살아 있어야 한다. 대여 대기 중 전체 시한이면
      // 대여가 늦게 오는 대로 곧장 반납한다(hub 에 표식이 남지 않게).
      if (lease !== undefined) lease.release();
      else if (leasing !== undefined) {
        void leasing.then(
          (late) => late.release(),
          () => undefined,
        );
      }
      this.#sessions.releaseSession(target.userId, session);
    }
  }

  /**
   * 21(KRX) · 21(NXT) · 24 를 잇달아 보내고 64 를 두 21 답의 끝으로 읽는다 (32-14 · 머리 주석) — 대상 계좌의 켜진 상따와 run VI 슬롯.
   */
  async #readActive(session: DmaSession, tap: FrameTap, accounts: ReadonlySet<string>): Promise<ActiveRead> {
    /** 슬롯 키 `계좌|거래소` → 그 슬롯의 마지막 61(null = 미등록 프레임). */
    const slots = new Map<string, RelayViTrigger | null>();
    /** 슬롯이 실린 61 로 답이 보인 거래소. */
    const seen = new Set<RelayExchange>();
    /** 거래소를 싣지 않는 빈 Envelope 61 수(구 서버 미등록 · 선언 계좌 0). */
    let bare = 0;
    /** 파손 61 이 섞였는가 — 그 프레임이 대상 슬롯이었는지 알 수 없다. */
    let corrupt = false;
    const got: { list: RelayLimitChaser[] } = { list: [] };
    const done = tap.wait((e) => {
      if (e.msgType === MSG.SetVITriggerResp) {
        const parsed = parseViTrigger(e.env);
        if (parsed === null) corrupt = true;
        else if (parsed.slot === undefined) bare += 1;
        else {
          seen.add(parsed.slot.exchange);
          slots.set(`${parsed.slot.accountNo}|${parsed.slot.exchange}`, parsed.cfg);
        }
        return false;
      }
      if (e.msgType !== MSG.GetLimitChaserListResp) return false;
      // 두 거래소 답을 다 보기 전의 64 는 앞선 요청의 답이다 · 파손 61 이 섞인 창은 끝으로 접지 않는다 — 계속 기다린다(시한이 fail closed).
      const unseen = SWEEP_VI_EXCHANGES.filter((ex) => !seen.has(ex)).length;
      if (corrupt || unseen > bare) return false;
      const list = parseLimitChaserList(e.env);
      if (list === null) return false; // 파손 — 계속 기다린다(시한이 fail closed).
      got.list = list;
      return true;
    });
    for (const ex of SWEEP_VI_EXCHANGES) send(session, () => buildGetVITriggerReq(ex));
    send(session, buildGetLimitChaserListReq);
    await done;

    const chasers = got.list.filter((c) => accounts.has(c.accountNo) && isActiveLimitChaser(c));
    const vis: RelayViTrigger[] = [];
    for (const cfg of slots.values()) {
      if (cfg !== null && accounts.has(cfg.accountNo) && cfg.run) vis.push(cfg);
    }
    return { chasers, vis };
  }

  #fail(
    target: StrategySweepTarget,
    reason: StrategySweepFailReason,
    remaining: number | null,
    disabledLimitChasers: number,
    viDisabled: number,
    skipped: ReadonlySet<string>,
  ): StrategySweepResult {
    logger.warn(
      { serverKey: target.serverKey, reason, remaining },
      "[DMA] 옛 서버 계좌 전략 끄기 미확인",
    );
    return { ok: false, reason, remaining, disabledLimitChasers, viDisabled, skippedAccounts: [...skipped] };
  }
}

/**
 * 미확인 재시도 상한 (29-52 GC-09) — `attempts` 가 이 값 이상인 항목은 60초 재시도가 더 시도하지 않는다. 항목(경고)은 남는다 — 그
 * 서버에 전략이 켜져 있을 수 있는 실제 위험이다. 그 사용자의 다음 로그인 백스톱이 한 번 더 시도한다(fanout).
 */
export const STALE_RETRY_MAX_ATTEMPTS = 12;

/** 미확인 재시도 지연의 최대값 (29-52 GC-09) — 30분. */
export const STALE_RETRY_MAX_DELAY_MS = 30 * 60_000;

/**
 * 미확인 항목의 다음 재시도까지 지연 (29-52 GC-09 · 지수 backoff) — `min(baseMs × 2^(attempts − 1), 30분)`. `attempts` 0 은 1 과
 * 같다. 기본 60초면 60 · 120 · 240 · 480 · 960 · 1800 · 1800 …초. 꺼진 · 죽은 옛 서버에 60초마다 임시 로그인하지 않게 한다.
 */
export function staleRetryDelayMs(attempts: number, baseMs: number = 60_000): number {
  return Math.min(baseMs * 2 ** (Math.max(1, attempts) - 1), STALE_RETRY_MAX_DELAY_MS);
}

/** 끄지 못한(미확인) 계좌 1건 — (userId, serverKey, accountNo) 마다 하나. */
export type StaleStrategyEntry = {
  userId: string;
  /** 재시도 때 로그인할 DMA id. 메모리에만 있고 로그 · 응답에 싣지 않는다. */
  dmaUserId: string;
  serverKey: string;
  accountNo: string;
  /** 마지막 시도에서 남은 켜진 수(모르면 null). */
  remaining: number | null;
  reason: StrategySweepFailReason;
  /** 처음 끄지 못한 시각(ms) — 다시 실패해도 유지한다. */
  since: number;
  attempts: number;
  lastAttemptAt: number;
};

/** `StaleStrategyRegister.set` 입력 — 이번 시도의 결과와 시각. */
export type StaleStrategyInput = Omit<StaleStrategyEntry, "since" | "attempts" | "lastAttemptAt"> & { at: number };

/**
 * 끄지 못한 계좌 레지스터 (G-1 (가)). 순수 자료다 — 타이머 · 재시도 · 상태 프레임 송신을 갖지 않는다(결선은 29-36 · 재시도는
 * 29-44). healthz `accountOrderServers.<키>.staleAccounts` 와 Admin `servers/status` 의 `staleAccounts` 가 `byServer()` 를 읽는다.
 * 해소 불가 항목 지우기(`discard`) · 재시도 backoff(`staleRetryDelayMs`) · 상한(`STALE_RETRY_MAX_ATTEMPTS`) 판정은 fanout 재시도
 * 몫이다(29-52 GC-09) — 이 레지스터는 만료를 갖지 않는다.
 */
export class StaleStrategyRegister {
  readonly #entries = new Map<string, StaleStrategyEntry>();

  /** 미확인 1건을 기록한다. 같은 (userId, serverKey, accountNo) 면 `attempts` +1 · `since` 유지 · 나머지는 이번 값. */
  set(input: StaleStrategyInput): StaleStrategyEntry {
    const key = registerKey(input.userId, input.serverKey, input.accountNo);
    const prev = this.#entries.get(key);
    const { at, ...rest } = input;
    const next: StaleStrategyEntry = {
      ...rest,
      since: prev?.since ?? at,
      attempts: (prev?.attempts ?? 0) + 1,
      lastAttemptAt: at,
    };
    this.#entries.set(key, next);
    return { ...next };
  }

  /** 끄기가 확인됐다 — 그 항목을 지운다. 있었으면 true. */
  confirm(userId: string, serverKey: string, accountNo: string): boolean {
    return this.#entries.delete(registerKey(userId, serverKey, accountNo));
  }

  /**
   * 해소할 수 없는 항목을 지운다 (29-52 GC-09) — 끄기 확인이 아니다(`confirm` 과 이름을 갈라 로그 · 의미가 섞이지 않게). 사유
   * (자격증명 unauthorized · dma-changed · 어느 매핑에도 없는 계좌 · 레지스트리에 없는 서버) 판정과 info 로그는 fanout 몫. 있었으면 true.
   */
  discard(userId: string, serverKey: string, accountNo: string): boolean {
    return this.#entries.delete(registerKey(userId, serverKey, accountNo));
  }

  /** 그 사용자의 미확인 항목(사본). */
  pendingFor(userId: string): StaleStrategyEntry[] {
    return this.all().filter((e) => e.userId === userId);
  }

  /** 서버 키 → 끄지 못한 계좌 수. 0 인 서버는 싣지 않는다. */
  byServer(): Map<string, number> {
    const out = new Map<string, number>();
    for (const e of this.#entries.values()) out.set(e.serverKey, (out.get(e.serverKey) ?? 0) + 1);
    return out;
  }

  /** 전부(사본 · 기록 순서). */
  all(): StaleStrategyEntry[] {
    return [...this.#entries.values()].map((e) => ({ ...e }));
  }
}

function registerKey(userId: string, serverKey: string, accountNo: string): string {
  return `${userId}|${serverKey}|${accountNo}`;
}
