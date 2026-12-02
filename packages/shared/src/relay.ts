/**
 * Phase 15 — DMA 중계 서버(relay) 공유 계약 (RELAY-01 / RELAY-02).
 *
 * server · webapp · relay **3자**가 공유하는 wss 메시지 · 주문 DTO · 연결 상태 라벨의
 * 단일 진실 소스. 인터페이스-우선: 이후 relay(Wave 2~4) · server(주문 REST) ·
 * webapp(호가창 UI)이 서로를 탐색하지 않고 이 파일에 대해 병렬 구현한다.
 *
 * 결정 근거:
 *   D-11  브라우저 인증은 업그레이드 후 **첫 메시지** `{t:"auth", token}`. 5초 내
 *         미인증이면 close(4401). 인증 전 sub/unsub 은 close(4400). 토큰을 URL 에
 *         싣지 않는 이유가 이것이다(Caddy 액세스 로그에 남는다).
 *   D-02  **주문은 relay wss 단일 경로**다 (Phase 16). 브라우저가 `{t:"order.new"}` /
 *         `{t:"order.cancel"}` 을 보내고, 첫 접수/거부는 같은 `rid` 를 단
 *         `{t:"order.result"}` 로 최대 5초 안에 돌아온다. 이후 체결·취소확인은 relay 가
 *         주문자 wss 로 푸시한다(`{t:"order"}`). Phase 15 의 `POST /api/orders`(D-22)는
 *         16-16 에서 제거되고 `GET /api/orders`(오늘 주문 조회)만 남는다.
 *   D-33  시세 키는 `isin + exchange`. 스냅샷(58/69)과 증분(59/71)이 같은 슬롯을
 *         공유하므로 `snap` 플래그가 "전량 교체 vs 병합"을 가른다.
 *   D-34  게이트웨이의 가격·수량은 FlatBuffers `long` 이라 생성 코드가 64비트 정수를
 *         BigInt 로 낸다. **와이어(JSON) 계약은 전부 number** — relay 가 직렬화 직전
 *         Number 로 좁힌다(누적거래대금은 안전범위 확인 대상).
 *         `change_sign` 원문 1자가 부호의 정본이고, `exchange_time`("HHMMSSuuuuuu")이
 *         신선도의 원천이다. 둘 다 relay 가 해석하지 않고 그대로 흘린다.
 *   D-35  업스트림 100ms 코얼레싱은 그대로 통과, 체결 테이프만 200ms 배치.
 *   D-36  `ServerMessage(54)`는 해석 없이 `{t:"msg"}` 로 흘린다. 연결 상태도 상태
 *         프레임 하나로만 표현해 브라우저가 상태 분기를 중복 구현하지 않게 한다.
 *
 * 변경 이력(최근):
 *   Phase 28 (28-01) — 상한가 특징 85 `{t:"limit.feature"}` (`RelayLimitFeatureMsg`) 를 `RelayOutbound` 에 더한다.
 *         공개 시세 파생값 — FULL 구독 소켓에만 간다.
 *   Phase 29 (29-22 · D-10) 의 주문 서버 바뀜 프레임은 G-1 에서 없어짐 — 29-36 즉시 재수립 · 29-39 가 타입을 지웠다.
 *   quick-261017-daz (Phase 32 IN-04) — VI 슬롯 지움 `{t:"vi.slot.clear"}` (`RelayViSlotClearMsg`) 를 `RelayOutbound` 에 더한다.
 *
 * DB 는 snake_case (`dma_credentials` · `dma_orders`), 게이트웨이 필드도 snake_case 다.
 * row/프레임 → 아래 타입 변환 책임은 **server·relay 의 순수함수**에 있다 (chat.ts 규약).
 * webapp 은 변환하지 않는다.
 *
 * 하지 않는 것:
 *   - `RELAY_MAX_FRAME_SIZE` 같은 relay 내부 상수는 여기 두지 않는다 — 코덱 모듈이
 *     단일 정본이다. 여기에는 **3자가 실제로 주고받는 것**만 둔다.
 *   - 시장가 · IOC/FOK 는 v1 범위 밖이다 (D-21). 정정(order_type "M")은 Phase 18 D-21 에서
 *     열렸다 — `RelayOrderModifyMsg`.
 */

import type { JournalOrderOrigin, JournalOrderRow } from "./journal";
import type { RelayQueueProgressItem, StrategyEventRow } from "./strategy-event";
import type { LcChangeMaskField } from "./lc-change-mask";

// ============================================================
// 거래소 · 세션 상태
// ============================================================

/** 거래소 (D-04). 사용자가 토글하며, 시세 구독 키의 일부다. */
export type RelayExchange = "KRX" | "NXT";

/**
 * wss 상태 프레임의 세션 상태 9종.
 *
 * 앞 6종은 gh-trade `client/Services/DMA/EventArgs.cs` `SessionState` 이식이고,
 * `session_rejected` · `unauthorized` 는 relay 가 더한 **게이트 2종**이다
 * (각각 "로그인 거부로 재접속 중단" / "dma_credentials 미등록").
 * `manual_required` 는 재접속 10회 소진 상태다 (D-16 — 무한 재시도 금지).
 */
export type RelaySessionState =
  | "connecting"
  | "logging_in"
  | "declaring"
  | "ready"
  | "reconnecting"
  | "manual_required"
  | "failed"
  | "session_rejected"
  | "unauthorized";

/**
 * 연결 상태 배지 한글 라벨. 15-UI-SPEC.md §Copywriting Contract verbatim.
 *
 * 브라우저가 상태 → 문구 switch 를 중복 구현하지 않게 계약에 둔다
 * (`SPECIALIST_LABELS` 선례, D-36 사상). `ready` 는 계좌 수를,
 * `reconnecting` 은 시도 횟수를 UI 에서 덧붙인다.
 *
 * Phase 26 — 이 상태는 이제 주문(사용자 DMA) 세션 상태다 · 시세는 `quote.state` 축(D-01). 상태줄 주문 필이
 * 접두 「주문」 을 붙이므로 `connecting` 은 중립 「서버 연결 중…」 이고 화면에는 「주문 서버 연결 중…」 으로
 * 읽힌다(26-13 채택안 안 B · 메모 ① (b) — 접두 생략 예외 규칙 없음).
 */
export const RELAY_STATE_LABELS: Record<RelaySessionState, string> = {
  connecting: "서버 연결 중…",
  logging_in: "DMA 로그인 중…",
  declaring: "계좌 확인 중…",
  ready: "실시간",
  reconnecting: "재접속 중",
  manual_required: "다시 연결하지 못했어요",
  failed: "회선 단절",
  session_rejected: "로그인 거부",
  unauthorized: "권한 없음",
};

/**
 * wss close 코드 (D-11). 4000~4999 는 애플리케이션 정의 구간이다.
 * 브라우저는 이 코드로 "재접속할 가치가 있는가"를 판정한다 — 둘 다 재시도 무의미.
 */
export const RELAY_WS_CLOSE = {
  /** 5초 내 `{t:"auth"}` 미수신, 또는 토큰 검증 실패. */
  AUTH_TIMEOUT: 4401,
  /** 파싱 불가 / 인증 전 sub·unsub / 스키마 위반 메시지. */
  BAD_MESSAGE: 4400,
} as const;

// ============================================================
// 전략 상태 (상따 LimitChaser · VI) — 인바운드·아웃바운드 공용
// ============================================================

/** 상따 등록 구분 (D-06). `"C"`=등록·수정(upsert) / `"D"`=삭제. 게이트웨이는 **첫 글자만** 읽는다. */
export type RelayLcCrud = "C" | "D";

/** 상따 매수 감시 기준 호가. `"1"`=매수호가, 그 외(`"0"`)=매도호가. 역시 첫 글자만 읽힌다. */
export type RelayLcWatchSide = "0" | "1";

/**
 * 상따(LimitChaser) 전략 1건 — `SetLimitChaser` **활성 73필드**의 와이어 표현 + 파생 `key`.
 * (37 → 39: 17-01 재동기화로 취소 · 매수 진입 확인 래치가 합류했다.
 *  39 → 55: Phase 24 재생성 — 매수 진입 확인 래치가 봉인(deprecated, gh-trade D-25)되고
 *  매수 3종 17필드가 합류했다: 39 − 1 + 17 = 55.
 *  55 → 57: `postBuyAuto`(quick-260929-vzy) · `extraBuyAbandonQty`(quick-260930-fi4). 슬롯 24
 *  `buyWatchSide` 는 gh-trade a3610261 로 봉인됐지만 relay 가 `"0"` 으로 채워 키는 남는다.
 *  57 → 58: `postBuyUnlockQty`(quick-261002-fim).
 *  58 → 59: `extraBuyBurstRelease`(quick-261003-rc4).
 *  59 → 67: 자동매도 8필드(Phase 27 · gh-trade 2404509b) — 양방향 4(vtable 140~146) + S→C 전용 4(148~154).
 *  67 → 68: +1 extraBuyAuto(quick-261011-0yb · gh-trade 8c7d4c5c vtable 156).
 *  68 → 70: +2 sorBuy · sorSell(quick-261101-okd · gh-trade Phase 45 21d692a1 vtable 176 · 178).
 *  70 → 72: +2 sellRiskEnabled · sellRiskPct(quick-261103-n1s · gh-trade quick-261103-l41 e96aef6e vtable 180 · 182).
 *  72 → 73: +1 buyCapAmount(quick-261115-s1o · gh-trade quick-261115-ptq 8d073739 vtable 184).)
 *
 * 필드명은 FlatBuffers 생성 코드 접근자와 같은 camelCase 다(`sell_order_ratio` →
 * `sellOrderRatio`). 게이트웨이의 deprecated 8슬롯은 접근자 자체가 없으므로 여기에도 없다 —
 * 보내지도 읽지도 않는다.
 *
 * ⚠️ **S→C 전용 16필드** — `sellOrderQty` · `sellQtyTrackBaseline` · `sellEntryLatched` ·
 *    `cancelQtyTrackBaseline` · `cancelEntryLatched` · `buy3Schema` · `extraBuyAbandoned` ·
 *    `extraBuyAbandonQty` · `postBuyTriggerQty` · `postBuyReentryLeft` · `postBuyPhase` ·
 *    `postBuyUnlockQty` · `autoSellState` · `autoSellSoldQty` · `autoSellBasis` · `autoSellBasisPrice`. 서버가 계산해
 *    **에코로만** 내려주고 요청값은 무시한다. ★ 목록의 정본은 아래
 *    `LIMIT_CHASER_SERVER_ONLY_FIELDS` 다 — 여기 나열은 설명이고, 코드는 그 const 만 쓴다.
 *    브라우저가 되보내면 "값이 왕복한다"는 착각이 생겨 에코-폼 비교 로직이 오염된다
 *    (Pitfall 6). 그래서 인바운드 `lc.set` 은 `RelayLimitChaserInput` 으로 이 16개를 뺀다.
 *    (`buy3Schema` 는 relay 가 `LC_FIXED_BUY3_SCHEMA = 1` 로 못박아 싣는다 — 입력으로는 받지 않는다.)
 *
 * ⚠️ **에코의 `buyEnabled`/`sellEnabled` 는 설정값이 아니라 무장 상태**다 — 서버가
 *    `cfg.buyEnabled && buyArmed` 를 실어 보낸다. 발주가 나가 게이트가 소진되면 `false` 로
 *    온다. "내가 켰는데 서버가 껐다"가 아니라 **"발주가 나갔다"**는 뜻이므로 UI 배지는 이
 *    둘을 다른 문구로 구분해야 한다 (Pitfall 10). 같은 이유로 `cancelQtyEnabled` ·
 *    `cancelTradeEnabled` 도 `&& cancelArmed` 로 접힌 값이고, 반대로 `sellQtyTrackEnabled` ·
 *    `cancelQtyTrackEnabled` · `sellEntryLatched` · `cancelEntryLatched` 는
 *    **접지 않은 원값**이다. Phase 24 의 `preBuyEnabled` · `extraBuyEnabled` · `postBuyEnabled` 는
 *    접힌 값이다(각 필드 JSDoc 참조).
 *
 * ⚠️ **`buyOrderAmount === 0` 이 "서버가 모른다"인 것은 구서버 에코(`buy3Schema 0`)에서만이다**
 *    (한 번도 실린 적 없거나 구 클라). 그때만 금액 칸을 건드리지 않는다 — 덮어쓰면 사용자 입력이
 *    사라진다. buy3 에코(`buy3Schema 1`)의 0 은 **선매수 금액 미입력**이다(추가 · 후매수 금액 0 과 같은
 *    뜻). 판별은 webapp lib `isLegacyAmountUnknown` 한 곳이다. 수량 x 가격 역산은 어느 쪽이든
 *    금지다(나머지 손실로 왕복이 깨진다, Pitfall 11).
 *    이 문단은 `buyOrderAmount`(금액 3칸) 에만 해당한다 — 수량 임계 8칸 금액은 역산이 정본(Phase 31 D-06).
 *
 * 와이어는 전부 `number` 다 (D-34) — 64비트 정수를 계약에 넣지 않는다.
 */
export type RelayLimitChaser = {
  /** 12자 ISIN. 서버가 12자로 절단하므로 클라도 12자여야 키가 일치한다. */
  isin: string;
  /** 계좌번호 (최대 12자). */
  accountNo: string;
  /** 시장 구분. 서버는 첫 글자만 읽어 `"Q"`=KOSDAQ, 그 외=KOSPI 로 본다. */
  market: OrderMarket;
  /**
   * 등록 구분. 매수·매도·취소 게이트가 **전부** 꺼지면 서버가 `"D"` 로 정규화한다.
   * 취소 게이트가 하나라도 켜져 있으면 매수·매도를 둘 다 꺼도 전략이 남으므로,
   * UI 의 "삭제됨" 판정은 스위치가 아니라 **에코의 `crud`** 를 봐야 한다 (Pitfall 7).
   */
  crud: RelayLcCrud;
  /** 매수 주문가(원). */
  buyOrderPrice: number;
  /** 매수 주문수량(주) — **발주 정본**. `floor(buyOrderAmount x 10000 / buyOrderPrice)`. */
  buyOrderQty: number;
  /** 매수 감시가(원). */
  buyWatchPrice: number;
  /** 매수 감시 잔량(주). */
  buyWatchQty: number;
  /**
   * 선매수 매도잔량 임계 금액 — **단위 만원** · 짝 `buyWatchQty`(제출 때 `floor(만원×10000÷buyWatchPrice)`). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  buyWatchAmount: number;
  /** 매수 최소 체결수량(주). */
  buyMinTradeQty: number;
  /**
   * 선매수 최소 체결수량 금액 — **단위 만원** · 짝 `buyMinTradeQty`(제출 때 `floor(만원×10000÷buyWatchPrice)`). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  buyMinTradeAmount: number;
  /**
   * 매수 감시 기준 호가 — **읽기 전용**(옛 서버 에코 호환). relay 가 늘 `"0"` 을 채운다 — gh-trade
   * 슬롯 24 봉인(a3610261)으로 생성 접근자가 없고, 새 서버(buy3) 에코에는 원래 없었다.
   * 입력(`RelayLimitChaserInput`)에서는 빠졌다(Phase 24 ⑤ · 24-03).
   */
  buyWatchSide: RelayLcWatchSide;
  /** 매수 체결수량 조건 사용 여부. */
  buyTradeQtyEnabled: boolean;
  /** 매수 게이트. **에코는 설정값이 아니라 무장 상태**다 (위 주의 참조). */
  buyEnabled: boolean;
  /** 매도 주문가(원). */
  sellOrderPrice: number;
  /**
   * 매도 주문수량(주) — **S→C 전용**. 서버가 Set 시점에 `매도가능수량 x sellOrderRatio / 100`
   * 을 스냅샷해 넣는다. 요청에 실어도 무시된다.
   */
  sellOrderQty: number;
  /** 매도 감시가(원). */
  sellWatchPrice: number;
  /** 매도 감시 호가잔량(주). **0 이면 서버가 매도 활성화를 거부**(눕힘)한다. */
  sellWatchQty: number;
  /**
   * 매도 매수잔량 금액 — **단위 만원** · 짝 `sellWatchQty`(제출 때 `floor(만원×10000÷sellWatchPrice)`). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  sellWatchAmount: number;
  /** 매도 체결 임계(주). **취소의 「체결」 항이 이 값을 재사용**한다. */
  sellMinTradeQty: number;
  /**
   * 매도 · 취소 최소 체결수량 금액 — **단위 만원** · 짝 `sellMinTradeQty`(제출 때 `floor(만원×10000÷sellWatchPrice)`). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  sellMinTradeAmount: number;
  /** 매도 게이트. 에코는 `&& sellArmed` 로 접힌 무장 상태다. */
  sellEnabled: boolean;
  /** 매도 체결수량 조건 사용 여부. */
  sellTradeQtyEnabled: boolean;
  /** 한방(sweep) 감시가(원). */
  sweepWatchPrice: number;
  /** 한방 게이트. */
  sweepEnabled: boolean;
  /** 한방 호가변경 횟수 (ubyte — 0~255). */
  sweepMinTickCount: number;
  /** 한방 재계산. 클라 고정값 `true` 로 보낸다. */
  sweepRecalcEnabled: boolean;
  /** 한방 최소 횟수 (ubyte). 클라 고정값 `0`(= Case3 비활성). */
  sweepMinCount: number;
  /**
   * 한방 최소 상승률 — **BasisPoints** 다(2950 = 29.5%). `RelayViTrigger.checkRate` 가
   * 정수 % 인 것과 **단위가 다르다** (Pitfall 5). 클라 고정값 `0` 이라 이 함정을 만나지 않는다.
   */
  sweepMinRate: number;
  /** 거래소. 화이트리스트 밖이면 **저장도 에코도 없다** — ERROR 통지만 온다. */
  exchange: RelayExchange;
  /** 매도 비율 % — **1~100**. 벗어나면 서버가 매도를 눕힌다. */
  sellOrderRatio: number;
  /** 매도 잔량추적(래칫) 사용 여부. **에코는 접지 않은 원값**이다. */
  sellQtyTrackEnabled: boolean;
  /** 잔량추적 비율 % — **1~90**(100 금지, 서버 검증). 취소 잔량추적이 같은 값을 재사용한다. */
  sellQtyTrackRatio: number;
  /** 잔량추적 기준선(주) — **S→C 전용**. */
  sellQtyTrackBaseline: number;
  /**
   * 선매수 주문금액 — **단위 만원**. 서버는 보관·에코만 한다. `0` 은 구서버 에코(`buy3Schema 0`)에서만
   * "서버가 모른다"는 뜻이고, buy3 에코의 0 은 선매수 금액 미입력이다(판별은 webapp lib
   * `isLegacyAmountUnknown` · 위 주의 참조).
   */
  buyOrderAmount: number;
  /** 매도 진입 확인 래치 — **S→C 전용**. 무장과 접지 않은 원값이다. */
  sellEntryLatched: boolean;
  /** 취소:잔량 게이트. 에코는 `&& cancelArmed`. */
  cancelQtyEnabled: boolean;
  /** 취소 감시 잔량(주). */
  cancelWatchQty: number;
  /**
   * 취소 매수잔량 임계 금액 — **단위 만원** · 짝 `cancelWatchQty`(제출 때 `floor(만원×10000÷sellWatchPrice)`). 취소 비교가 = 매도 비교가. 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  cancelWatchAmount: number;
  /** 취소:체결 게이트. 에코는 `&& cancelArmed`. */
  cancelTradeEnabled: boolean;
  /** 취소 잔량추적 사용 여부. **에코는 접지 않은 원값**. */
  cancelQtyTrackEnabled: boolean;
  /** 취소 잔량추적 기준선(주) — **S→C 전용**. */
  cancelQtyTrackBaseline: number;
  /**
   * 취소 진입 확인 래치 — **S→C 전용**. 무장(`cancelQtyEnabled || cancelTradeEnabled`)과
   * 접지 않은 **원값**이다. `false` = 잠복(매수1호가 지지벽 미관측 — 취소 판정을 아예 하지
   * 않는다), `true` = 관측 완료. 접어서 읽으면 "취소 무장 OFF 인데 래치는 살아 있음" 이라는
   * 서버 진실이 소멸한다 (D-05).
   */
  cancelEntryLatched: boolean;
  // === Phase 24 매수 3종 (gh-trade D-17 · D-24) — `buyEnabled` 가 세 매수의 **마스터**다(D-01).
  //     `buyWatchPrice` · `buyOrderPrice` 는 세 매수 공통. 기존 `buyOrderQty` · `buyOrderAmount` ·
  //     `buyWatchQty` · `buyTradeQtyEnabled` · `buyMinTradeQty` · `sweep*` 는 **선매수의 값**이다.
  /**
   * 신 클라 판정 — **S→C 전용**(런타임). 서버 에코는 늘 `1`, 구 서버(필드 부재)는 `0`.
   * 요청에는 relay 가 `postBuyAuto` · `extraBuyBurstRelease` · 자동매도 요청 4필드 · `extraBuyAuto` 존재로만 파생한
   * 1~5 를 싣는다(gh-trade D-24 · quick-260929-vzy · quick-261003-rc4 · Phase 27 · quick-261011-0yb) — 브라우저는 고르지 못한다.
   */
  buy3Schema: number;
  /** 선매수 체크(양방향). 에코는 무장과 접힌 값이다(gh-trade D-03). */
  preBuyEnabled: boolean;
  /** 줄매수 체크(양방향). 에코는 `cfg ∧ 무장 ∧ !포기` 로 접힌 값이다(gh-trade D-03 · D-08). */
  extraBuyEnabled: boolean;
  /** 줄매수 최소 매수잔량(주, C→S). `0` = 1주(gh-trade D-08). */
  extraBuyMinQty: number;
  /**
   * 줄매수 최소 매수잔량 금액 — **단위 만원** · 짝 `extraBuyMinQty`(제출 때 `floor(만원×10000÷buyWatchPrice)`). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  extraBuyMinAmount: number;
  /** 줄매수 최대 매수잔량(주, C→S). `0` = 무제한(gh-trade D-08). */
  extraBuyMaxQty: number;
  /**
   * 줄매수 최대 매수잔량 금액 — **단위 만원** · 짝 `extraBuyMaxQty`(제출 때 `floor(만원×10000÷buyWatchPrice)`). 0 = 무제한(주와 같은 뜻). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  extraBuyMaxAmount: number;
  /** 줄매수 주문금액 — **단위 만원**. 서버는 보관·에코만 한다(`buyOrderAmount` 규약). */
  extraBuyOrderAmount: number;
  /** 줄매수 주문수량(주, C→S) — **발주 정본**. */
  extraBuyOrderQty: number;
  /**
   * 줄매수 포기 — **S→C 전용**(런타임). **최대 초과(gh-trade D-08) 1종**이다 — 최소 미달인 채
   * 벗어나면 포기하던 규칙은 gh-trade lrx(2026-09-28)로 폐기됐다(D-37). 수치는 INFO 사유 줄이 말한다.
   */
  extraBuyAbandoned: boolean;
  /**
   * 줄매수 포기 수량 — **S→C 전용**(런타임 · gh-trade d303fe9f vtable 134). 줄매수 포기가 성립한 틱의
   * 매수1잔량(주). `0` = 포기 아님 또는 옛 서버. 재무장 시 서버가 0 으로 되돌린다. `extraBuyAbandoned`
   * 가 true 일 때만 의미가 있다.
   */
  extraBuyAbandonQty: number;
  /**
   * 줄매수 ☐버스트 시 해제(양방향 · gh-trade 3dabd6ff vtable 138 · quick-261003-rc4). ON 이면 버스트 상한가
   * 판정 뒤 처음 만나는 B6 틱에 켜져 있던 줄매수를 서버가 내린다 — 판정당 1회 · **포기 아님**
   * (`extraBuyAbandoned` 무접촉 · 사용자가 다시 켤 수 있다). 해제는 `extraBuyEnabled` OFF 에코 + 54 INFO 사유 줄로
   * 드러나고, 이 값의 에코는 **설정값 그대로**다. 구서버 에코(슬롯 부재) = false. 요청에는 relay 가
   * `buy3_schema` 3 과 함께 싣는다(서버는 3 이상에서만 읽는다 — 그 미만은 서버 값 유지).
   */
  extraBuyBurstRelease: boolean;
  /**
   * 줄매수 ☐자동(양방향 · gh-trade 8c7d4c5c vtable 156 · quick-261011-0yb). ON 이면 줄매수 체크가 풀린 뒤
   * (발주 · 거부 · 최대 초과 포기 · 버스트 해제) 상한가 이탈 ∧ 그 계좌 · 종목 보유 0 ∧ 재진입 잔여 > 0 인 첫 B6 에
   * 서버가 줄매수를 다시 켠다(에코 `extraBuyEnabled` 가 ON 으로 돌아온다). 재진입 칸은 후매수
   * `postBuyReentry` / `postBuyReentryLeft` 를 공유한다. 이 값의 에코는 **설정값 그대로**다. 구서버 에코(슬롯 부재) = false.
   * 요청에는 relay 가 `buy3_schema` 5 와 함께 싣는다(서버는 5 이상에서만 읽고 4 이하는 저장값 유지).
   * **게이트가 아니다** — 삭제 판정 · 켜진 전략 판정에 들어가지 않는다(C# AnyArmed · 서버 삭제 정규화 동형).
   */
  extraBuyAuto: boolean;
  /**
   * ○SOR 매수(양방향 · gh-trade Phase 45 · 21d692a1 vtable 176 · quick-261101-okd). ON 이면 매수 공통 · 선 · 줄 · 후매수
   * 그룹 설정이 KRX · NXT 공용 한 벌이 된다 — **미러는 서버**(relay · 웹은 자기 키의 Set 만 보낸다). 에코는
   * **설정값 그대로**다. 구서버 에코(슬롯 부재) = false. 요청에는 relay 가 `buy3_schema` 7 과 함께 싣는다(서버는 7 이상에서만
   * 읽고 6 이하는 서버 값 유지). **게이트가 아니다** — 삭제 판정 · 켜진 전략 판정에 들어가지 않는다.
   */
  sorBuy: boolean;
  /**
   * ○SOR 매도(양방향 · gh-trade Phase 45 · vtable 178 · quick-261101-okd). ON 이면 매도 · 취소 · 봇매도 그룹이 KRX · NXT
   * 공용이고 매도는 두 거래소 상한가 매수잔량 합산으로 판정한다. 그 밖 규율은 `sorBuy` 와 같다(에코 = 설정값 · 부재 false ·
   * 미러는 서버 · 요청은 schema 7 만 · 게이트 아님).
   */
  sorSell: boolean;
  /**
   * 상따 매도 ☐위험도(양방향 · gh-trade quick-261103-l41 · e96aef6e vtable 180 · quick-261103-n1s). ON 이면 서버가 「상한가 거래량 ×
   * 100 ≥ `sellRiskPct` × 상한가 매수잔량」(SOR 매도면 KRX+NXT 합산)일 때 매수 미체결을 모두 취소하고 매도한다. 에코는 **서버
   * 런타임 값**이다 — 발동 · 매도 송신 · 상한가 미만 체결 · 매도 OFF · 일괄매도 · 재기동이 OFF 로 내리고, **켜는 것은 사람뿐**이다.
   * 구서버 에코(슬롯 부재) = false. 요청에는 relay 가 `buy3_schema` 8 과 함께 싣는다(서버는 8 이상에서만 읽고 7 이하는 서버 값
   * 유지). **게이트가 아니다** — 삭제 판정 · 켜진 전략 판정에 들어가지 않는다.
   */
  sellRiskEnabled: boolean;
  /**
   * ☐위험도 기준 %(양방향 · vtable 182 · quick-261103-n1s). 1~999 · 기본 80(`SELL_RISK_PCT_DEFAULT` · 84 `sellRiskPct`). 에코는
   * **설정값**이다. 0 = 구서버(슬롯 부재) — 웹은 칸을 유지한다. 그 밖 규율은 `sellRiskEnabled` 와 같다(요청은 schema 8 만).
   */
  sellRiskPct: number;
  /**
   * 상따 매수 「최대금액」 — 종목 한도(양방향 · 단위 **만원** · **0 = 제한 없음** · vtable 184 · gh-trade quick-261115-ptq 8d073739 ·
   * quick-261115-s1o). 서버가 선 · 줄 · 후매수 발주 수량을 「보유 매입금액 + 매수 미체결(주문가 환산)」 이 이 금액을 넘지 않게
   * 조이고, 남은 한도가 1주 미만이면 발주하지 않는다(체크는 유지) — 판정은 전부 서버다. 에코는 **설정값**이다. 구서버 에코(슬롯
   * 부재) = 0(제한 없음과 같은 뜻). 요청에는 relay 가 `buy3_schema` 9 와 함께 싣는다(서버는 9 이상에서만 읽고 8 이하는 서버 값
   * 유지). **게이트가 아니다** — 삭제 판정 · 켜진 전략 판정에 들어가지 않는다.
   */
  buyCapAmount: number;
  /**
   * 후매수 체크(양방향). 에코는 `cfg ∧ 마스터 무장 ∧ 단계 ≠ 소진` 으로 서버가 이미 접어 보낸다
   * (gh-trade D-31 · D-32). relay · 웹은 다시 접지 않는다(D-21). 무장 여부는 `postBuyPhase`.
   */
  postBuyEnabled: boolean;
  /** 후매수 반등률 %(C→S, ubyte). 켤 때 1~100. */
  postBuyReboundPct: number;
  /** 후매수 하한잔량(주, C→S). */
  postBuyFloorQty: number;
  /**
   * 후매수 하한잔량(최소) 금액 — **단위 만원** · 짝 `postBuyFloorQty`(제출 때 `floor(만원×10000÷buyWatchPrice)`). 상따 cfg 의 이 주 필드는 살아 있는 서버 비교값이다 — UserSettings 의 봉인 `postBuyFloorQty` 와 다르다(Pitfall 11). 서버는 보관·에코만
   * 한다(`buyOrderAmount` 규약 · 평가는 주). 부재/구서버 = 0 → 클라가 주에서 역산 표시(fbs 원문 · Phase 31 D-11).
   */
  postBuyFloorAmount: number;
  /**
   * 후매수 최대 횟수(회, ubyte, C→S) — **최초 포함 총 횟수**. `0` = 사지 않음(gh-trade D-30).
   * cfg 설정값 원값이다 — 잔여는 `postBuyReentryLeft`.
   */
  postBuyReentry: number;
  /** 후매수 주문금액 — **단위 만원**. 서버는 보관·에코만 한다(`buyOrderAmount` 규약). */
  postBuyOrderAmount: number;
  /** 후매수 주문수량(주, C→S) — **발주 정본**. */
  postBuyOrderQty: number;
  /** 후매수 발동잔량(주) — **S→C 전용**(런타임). */
  postBuyTriggerQty: number;
  /** 후매수 재진입 잔여(회) — **S→C 전용**(런타임). */
  postBuyReentryLeft: number;
  /** 후매수 단계 — **S→C 전용**(런타임). `0` 꺼짐 / `1` 감시 / `2` 보유중 / `3` 소진. */
  postBuyPhase: number;
  /**
   * 후매수 ☐자동(양방향 · gh-trade dcaa78b1 · quick-260929-vzy). ON 이면 서버가 선매수 무체결
   * 전량취소나 잔고 0 전이 때 후매수를 1회 켜고(꺼진 마스터도 올림) 이 값을 `false` 로 에코한다.
   * 판정은 서버다. 구서버 에코(슬롯 부재)는 `false`. 요청에는 relay 가 `buy3_schema` 2 와 함께 싣는다.
   */
  postBuyAuto: boolean;
  /**
   * 후매수 잠금 해제선(주) — **S→C 전용**(런타임 · gh-trade 259bc869 vtable 136). 잠금 중(☐후매수 유효 ·
   * 단계 감시 · 해제 전 · peak > 0)이면 floor(peak × (100 − 반등률) / 100), 그 밖 0. 매수1잔량이 이 값
   * 이하가 되면 잠금이 풀린다. `postBuyTriggerQty` 의미는 그대로(잠금 중 0). `0` = 잠금 아님 또는
   * 미배포 서버. 웹은 발동잔량이 0 일 때만 회색으로 보인다.
   */
  postBuyUnlockQty: number;
  /**
   * ☐자동매도(양방향 · gh-trade 2404509b vtable 140 · Phase 27). 무장 토글이다 — 서버 `IsActive()` 에
   * `IsAutoSellActive()` 가 들어 있어 이것만 켠 등록도 등록이다(삭제 · 철거 아님). 킬 스위치
   * (`DisableStrategiesReq`) · 단일 행 비활성화도 이 값을 false 로 내린다(gh-trade CR-01). 구서버 에코
   * (슬롯 부재) = false. 요청에는 relay 가 `buy3_schema` 4 와 함께 싣는다(서버는 4 이상에서만 읽는다).
   */
  autoSellEnabled: boolean;
  /**
   * 자동매도 시작조건(양방향 · vtable 142 · ubyte 0~9). `0` = 기준가격 이탈 관측 뒤 다음 체결 ·
   * `N` = 기준가격 − 거래소 기준가×N%(호가단위 내림) 이하 체결. 구서버 에코(슬롯 부재) = 0.
   */
  autoSellStartCond: number;
  /**
   * 자동매도 비율 %(양방향 · vtable 144 · ubyte 1~50) — 주기 거래량 × 비율(올림). 켜는 요청은 1~50 이어야
   * 한다(서버 §9-3 ②). 구서버 에코(슬롯 부재) = 0.
   */
  autoSellRatioPct: number;
  /**
   * 자동매도 방법(양방향 · vtable 146 · ubyte) — `1` 매도1호가 · `2` 매수1호가 · `3` 양쪽(절반절반).
   * 켜는 요청은 1~3 이어야 한다. 구서버 에코(슬롯 부재) = 0.
   */
  autoSellMethod: number;
  /**
   * 자동매도 상태 — **S→C 전용**(런타임 · vtable 148). `0` 없음 · `1` 대기 · `2` 감시 · `3` 매도중 · `4` 완료
   * (StrategyEvent kind 13 과 같은 값). 구서버 에코(슬롯 부재) = 0.
   */
  autoSellState: number;
  /** 자동매도 누적 매도수량(주) — **S→C 전용**(런타임 · vtable 150). 구서버 에코 = 0. */
  autoSellSoldQty: number;
  /** 자동매도 기준 종류 — **S→C 전용**(런타임 · vtable 152). `1` 상한가 · `2` 매수가 · `0` 미정. */
  autoSellBasis: number;
  /** 자동매도 기준가격(원 — 상한가 또는 매수가) — **S→C 전용**(런타임 · vtable 154). `0` = 미정 또는 구서버. */
  autoSellBasisPrice: number;
  /**
   * 전략 키 `${isin}:${accountNo}:${exchange}` — 게이트웨이 `LimitChaser::MakeKey` 와 동형.
   * 와이어에 실려 오는 필드가 아니라 **relay 가 파싱하며 채우는 파생값**이다. 실제 최대 29B 이고
   * `strategies.disable` 의 서버 키 상한(WR-09)은 64B 다.
   */
  key: string;
  /**
   * 종목명 — **게이트웨이가 주는 값이 아니다.** relay 가 `stocks.isin` 역매핑(SymbolMap)으로
   * 채운다. `key` 와 같은 **파생값**이지 와이어 필드가 아니다.
   *
   * 마스터에 없는 ISIN(신규 상장 직후·마스터 미로딩)에서는 **없다** — 빈 문자열이나 ISIN 을
   * 이 자리에 넣지 않는다. UI 가 `name ?? isin` 으로 폴백한다.
   *
   * 잔고(`RelayAccountState.hold[].name`)·미체결·VI 주문의 이름과 **같은 맵**이 원천이다 —
   * 웹앱이 이름을 따로 조회하면 목록의 원천이 둘이 된다(T-16-02).
   */
  name?: string;
  /** 6자 단축코드 — 표시용. 같은 역매핑 산물이고 없을 수 있다(위 주의 참조). */
  code?: string;
};

/**
 * S→C 전용 **런타임 카운터** 3필드 — 서버가 스스로 움직이는 값이다(quick-260926-nr2).
 * ★ 체결(`OnExecution`)이 `sellOrderQty` 를, 호가 래칫이 두 기준선을 바꾼다 — 사용자 설정의
 *    반영이 아니므로 에코에서 이것만 바뀌었으면 「서버 반영 완료」도 「다른 단말」도 아니다.
 */
export const LIMIT_CHASER_SERVER_COUNTER_FIELDS = [
  "sellOrderQty",
  "sellQtyTrackBaseline",
  "cancelQtyTrackBaseline",
] as const satisfies readonly (keyof RelayLimitChaser)[];

/**
 * S→C 전용 **진입 확인 래치** 2필드(quick-260926-nr2 · Phase 24 에서 매수 래치 봉인으로 3 → 2).
 * ★ 카운터와 달리 래치 ON/해제는 사용자에게 보이는 전이다(전략 로그 한 줄) — 그래서 카운터와
 *    갈라 둔다. 둘 다 S→C 전용이라 `lc.set` 이 싣지 않는 것은 같다.
 */
export const LIMIT_CHASER_SERVER_LATCH_FIELDS = [
  "sellEntryLatched",
  "cancelEntryLatched",
] as const satisfies readonly (keyof RelayLimitChaser)[];

/**
 * S→C 전용 **런타임 에코** 7필드(Phase 24 5 + quick-260930-fi4 `extraBuyAbandonQty` + quick-261002-fim
 * `postBuyUnlockQty`) — 서버가 스스로 움직이는 런타임 에코다. D-13 로그 없음(줄매수 포기 전이 줄만 수량을 읽는다 — webapp strategy-log).
 * ★ 에코에서 이것만 바뀌었으면 「서버 반영 완료」도 「다른 단말」도 아니다(카운터와 같은 규율).
 */
export const LIMIT_CHASER_SERVER_RUNTIME_FIELDS = [
  "buy3Schema",
  "extraBuyAbandoned",
  "extraBuyAbandonQty",
  "postBuyTriggerQty",
  "postBuyReentryLeft",
  "postBuyPhase",
  "postBuyUnlockQty",
] as const satisfies readonly (keyof RelayLimitChaser)[];

/**
 * S→C 전용 **자동매도 에코** 4필드(Phase 27 · gh-trade 2404509b vtable 148~154) — 서버가 스스로 움직이는
 * 자동매도 상태기계의 에코다. 서버는 요청값을 읽지 않는다.
 * ★ 런타임 에코와 같은 규율 — 에코에서 이것만 바뀌었으면(300ms 주기 매도의 누적 · 상태 전이)
 *    「서버 반영 완료」도 「다른 단말」도 아니다(webapp strategy-log `RUNTIME_ONLY_SKIP`).
 */
export const LIMIT_CHASER_SERVER_AUTO_SELL_FIELDS = [
  "autoSellState",
  "autoSellSoldQty",
  "autoSellBasis",
  "autoSellBasisPrice",
] as const satisfies readonly (keyof RelayLimitChaser)[];

/**
 * S→C 전용 16필드의 **유일한 정본** — 카운터(3) ∪ 래치(2) ∪ 런타임(7) ∪ 자동매도(4). `RelayLimitChaserInput`(Omit) 과
 * 웹앱 로그의 값 변경 판정 skip 이 모두 이 const 에서 파생된다. 목록을 두 벌 두면 언젠가 갈라진다.
 */
export const LIMIT_CHASER_SERVER_ONLY_FIELDS = [
  ...LIMIT_CHASER_SERVER_COUNTER_FIELDS,
  ...LIMIT_CHASER_SERVER_LATCH_FIELDS,
  ...LIMIT_CHASER_SERVER_RUNTIME_FIELDS,
  ...LIMIT_CHASER_SERVER_AUTO_SELL_FIELDS,
] as const satisfies readonly (keyof RelayLimitChaser)[];

/** S→C 전용 필드 이름 합집합 — `LIMIT_CHASER_SERVER_ONLY_FIELDS` 에서 파생된다. */
export type LimitChaserServerOnlyField = (typeof LIMIT_CHASER_SERVER_ONLY_FIELDS)[number];

/**
 * `lc.set` 이 실어 보내는 상따 설정 — **클라 입력 28 + 클라 고정 3 + Phase 24 C→S 12 = 43필드 + post_buy_auto = 44필드
 * + extra_buy_burst_release = 45필드 + 자동매도 요청 4 = 49필드 + extra_buy_auto = 50필드 + sor_buy · sor_sell = 52필드
 * + sell_risk_enabled · sell_risk_pct = 54필드 + buy_cap_amount = 55필드**.
 *
 * ⚠️ **`postBuyAuto` 는 새 클라 입력에서 필수다**(quick-260929-vzy). 빠뜨리면 relay 가 `buy3_schema` 1 로
 *    싣고 서버가 자동을 유지해서, 매수주문 OFF 동반 끔(D-06)이 서버에 닿지 않는다 — 컴파일이 막게 한다.
 *    relay 는 구 탭 관용으로 `postBuyAuto` 만 선택인 `LcSetCfg` 를 따로 받는다. 양방향이라
 *    `LIMIT_CHASER_SERVER_*_FIELDS` 에는 넣지 않는다.
 *
 * ⚠️ **`extraBuyBurstRelease` 도 새 클라 입력에서 필수다**(quick-261003-rc4). 빠뜨리면 relay 가 `buy3_schema` 2 로
 *    싣고 서버가 값을 유지해서, 체크가 서버에 반영되지 않는다(에코가 되돌린다). relay 는 구 탭 관용으로 이 필드도
 *    선택인 `LcSetCfg` 를 받는다. 양방향이라 `LIMIT_CHASER_SERVER_*_FIELDS` 에는 넣지 않는다.
 *
 * ⚠️ **`extraBuyAuto` 도 새 클라 입력에서 필수다**(quick-261011-0yb). 빠뜨리면 relay 가 `buy3_schema` 4 로 싣고
 *    서버가 값을 유지해 체크가 서버에 닿지 않는다. 반대로 5 로 올릴 때는 반드시 에코값을 실어야 한다(부재 = false 로
 *    읽혀 사람이 켠 자동이 꺼진다). 양방향이라 `LIMIT_CHASER_SERVER_*_FIELDS` 에 넣지 않는다.
 *
 * ⚠️ **`sorBuy` · `sorSell` 도 새 클라 입력에서 필수다**(quick-261101-okd · gh-trade Phase 45). relay 가 둘 다의 **존재**와
 *    앞 조건 전부(`changeMask` 포함)로 `buy3_schema` 7 을 파생한다 — 하나라도 빠지면 6 이하로 싣고 서버가 SOR 값을 유지해
 *    토글이 서버에 닿지 않는다. 7 로 올릴 때는 반드시 에코값을 실어야 한다(부재 = false 로 읽혀 켠 SOR 이 꺼질 수 있다 —
 *    다만 7 은 6 의 마스크 규칙을 포함하므로 비트 50 · 51 이 없으면 서버가 반영하지 않는다). 양방향이라
 *    `LIMIT_CHASER_SERVER_*_FIELDS` 에 넣지 않는다.
 *
 * ⚠️ **`sellRiskEnabled` · `sellRiskPct` 도 새 클라 입력에서 필수다**(quick-261103-n1s · gh-trade quick-261103-l41). relay 가 둘
 *    다의 **존재**와 앞 조건 전부(`changeMask` · `sorBuy` · `sorSell` 포함)로 `buy3_schema` 8 을 파생한다 — 하나라도 빠지면 7 이하로
 *    싣고 서버가 위험도 값을 유지해 체크가 서버에 닿지 않는다. 8 은 7 의 마스크 규칙을 포함하므로 비트 52 · 53 이 없는 제출은
 *    서버가 위험도를 바꾸지 않는다. 양방향이라 `LIMIT_CHASER_SERVER_*_FIELDS` 에 넣지 않는다.
 *
 * ⚠️ **`buyCapAmount` 도 새 클라 입력에서 필수다**(quick-261115-s1o · gh-trade quick-261115-ptq). relay 가 그 **존재**와 앞 조건
 *    전부(`changeMask` · `sorBuy` · `sorSell` · `sellRiskEnabled` · `sellRiskPct` 포함)로 `buy3_schema` 9 를 파생한다 — 빠지면 8 이하로
 *    싣고 서버가 최대금액을 유지해 칸이 서버에 닿지 않는다. 9 는 8 의 마스크 규칙을 포함하므로 비트 54 가 없는 제출은 서버가
 *    최대금액을 바꾸지 않는다. 값 없이 9 를 실으면 서버가 0 으로 읽어 한도를 지운다 — 그래서 relay 는 존재일 때만 9 를 싣는다.
 *    양방향이라 `LIMIT_CHASER_SERVER_*_FIELDS` 에 넣지 않는다.
 *
 * ⚠️ **자동매도 4필드(`autoSellEnabled` · `autoSellStartCond` · `autoSellRatioPct` · `autoSellMethod`)도 새 클라
 *    입력에서 필수다**(Phase 27). relay 가 넷의 **존재**로 `buy3_schema` 4 를 파생한다 — 하나라도 빠지면 3 으로
 *    싣고 서버가 저장값을 유지해서 자동매도 칸이 서버에 닿지 않는다. 옛 탭 관용은 `LcSetCfg` 의 선택 필드가
 *    맡는다. 에코 전용 4필드(`autoSellState` 등)는 `LIMIT_CHASER_SERVER_AUTO_SELL_FIELDS` 로 빠진다.
 *
 * ⚠️ **`buyWatchSide`(감시대상)를 뺀다** (Phase 24 ⑤ · 24-03). 새 서버는 읽지 않는다(gh-trade D-24 ·
 *    D-28 — 구 클라 판정에만 쓴다). 브라우저가 싣지 못하게 입력에서 뺀다. 읽기 전용
 *    `RelayLimitChaser.buyWatchSide` 는 옛 서버 에코 호환으로 남는다(파서 · 24-02 추출 도구).
 *    옛 탭이 실어 보내도 relay zod(`z.object`)가 미지 키로 떨어뜨린다.
 *
 * `RelayLimitChaser` 에서 S→C 전용 16필드와 파생 `key`, 그리고 `market` 을 뺀 것이다. 고정 3 은
 * `sweepRecalcEnabled: true` · `sweepMinCount: 0` · `sweepMinRate: 0` 으로 WinForms
 * `LimitChaserForm.Send()` 와 같은 값을 보낸다. CONTEXT 의 "29필드" 는 실측과 다르다 (Pitfall 6).
 *
 * ⚠️ **`market` 은 브라우저가 싣지 않는다** — relay 가 `SymbolMap` 으로 ISIN 을 풀어 채운다(D-28).
 *    `order.new` 와 같은 규율이다: 브라우저의 추측이 실계좌 발주 설정이 되지 않게 한다(WR-03).
 *    브라우저는 KOSDAQ 이 아닌 **모든** 값(KONEX·`null`·미확인 sentinel)을 조용히 KOSPI 로
 *    접었고, 그 추측이 반복 발주 설정으로 굳었다 — 형식 검증(`z.enum(["K","Q"])`)은 그것을
 *    잡지 못한다. 값을 검증하는 대신 **애초에 받지 않는다**.
 *
 * ⚠️ **`name`·`code` 도 브라우저가 싣지 않는다** — `market` 과 같은 규율이다. 이름의 소유자도
 *    relay 다(`SymbolMap`). 브라우저가 실어 보내면 화면이 **자기가 만든 이름을 자기가 믿는**
 *    순환이 생기고, 임의의 종목명을 서버 캐시(`getLimitChasers` → `lc.snap`)에 밀어 넣어
 *    다른 탭까지 오염시키는 표면이 열린다. 값을 검증하는 대신 **애초에 받지 않는다**.
 */
export type RelayLimitChaserInput = Omit<
  RelayLimitChaser,
  | LimitChaserServerOnlyField
  | "key"
  | "market"
  | "name"
  | "code"
  | "buyWatchSide"
>;

/**
 * VI 주문금액 상한 — **원 단위**다(만원이 아니다). 100억원 = UI 단위로 100만 만원.
 *
 * ① **원 단위**다. 화면은 만원으로 입력받으므로 UI 는 이 값을 10,000 으로 나눠 쓴다.
 *    두 단위를 헷갈리면 상한이 1만 배 어긋나 상한이 없는 것과 같아진다.
 * ② `SetVITrigger.order_amount_krw` 는 fbs 상 **`ulong`** 이다. 상한 없이 통과시키면
 *    `BigInt(1e21)` 같은 값이 `DataView.setBigUint64` 에서 **modulo 2^64 로 감싸**
 *    전혀 다른 금액이 게이트웨이로 나간다 — 상따 필드의 `toWireUint`(MAX_UINT32) 가
 *    "넘기면 조용히 감싸 전혀 다른 값이 된다"고 적어 둔 것과 같은 규율이다 (WR-07).
 * ③ 이 값이 **zod(relay 스키마) · envelope(조립기) · UI(입력·제출 가드) 세 층의 유일한
 *    정본**이다. 층마다 숫자를 따로 적으면 언젠가 갈라지고, 갈라진 순간 가장 느슨한 층이
 *    실질 상한이 된다.
 */
export const MAX_VI_ORDER_AMOUNT_KRW = 10_000_000_000;

/**
 * VI 슬롯 시총 하한 기본값 — **억 원**(200 = 200억 원). gh-trade `SetVITrigger.min_mcap_eok` 의
 * fbs 기본값과 같다(필드 부재 = 200). 미등록 화면의 초기값과 relay 의 `vi.set` 생략 채움(슬롯 캐시가
 * 없을 때)이 같이 쓴다 — 두 곳에 숫자를 따로 적지 않는다.
 */
export const VI_DEFAULT_MIN_MCAP_EOK = 200;

/**
 * VI 슬롯 시총 하한 상한 — **억 원**(1,000,000억 = 100조 원). 0 = 필터 끔.
 *
 * `SetVITrigger.min_mcap_eok` 는 fbs 상 `uint` 다. `MAX_VI_ORDER_AMOUNT_KRW` ③ 과 같은 규율로
 * 이 값이 **zod(relay 스키마) · envelope(조립기) · UI(입력·제출 가드) 세 층의 유일한 정본**이다.
 */
export const MAX_VI_MIN_MCAP_EOK = 1_000_000;

/**
 * VI 발동 감시 전략 (`SetVITrigger`, 6필드). (계좌, 거래소) 슬롯당 1건이다.
 *
 * 서버는 「거부」를 응답 코드로 주지 않는다 — `run` 인데 `orderAmountKrw === 0` 이면
 * **저장하되 `run` 을 내려서** 에코하고 `ServerMessage(level:"ERROR")` 를 따로 보낸다.
 * 계좌 화이트리스트 밖이면 아예 저장하지 않는다. 그래서 "보냈으니 됐다" 판정은 금지고
 * ERROR 통지를 반드시 사용자에게 보여야 한다 (Pitfall 8, PC-7 무로그 fail-safe 금지).
 */
export type RelayViTrigger = {
  /** 계좌번호 (최대 12자). */
  accountNo: string;
  /**
   * 거래소 — VI 전략은 세션 안 **(계좌, 거래소) 슬롯마다 1건**이다(gh-trade Phase 33 · Phase 32 D-17 — 그 전에는 세션당 거래소별
   * 1건이었다). 와이어의 빈 값·미지정은 **relay 가 `"KRX"` 로 정규화**한 뒤 올린다 (D-06).
   */
  exchange: RelayExchange;
  /**
   * 주문금액 — **원 단위**다. UI 는 만원으로 입력받아 x 10,000 해서 보낸다.
   * 게이트웨이는 64비트 정수로 주지만 와이어 계약은 `number` 다 (D-34) — relay 가 좁힌다.
   */
  orderAmountKrw: number;
  /** 발동 판정 상승률 — **정수 %**(25 = 25% 이상). `sweepMinRate` 와 단위가 다르다. */
  checkRate: number;
  /** 가격 유형. 상한가(`"U"`) 고정이고 UI 에 노출하지 않는다 — relay 가 채운다. */
  priceType: "U";
  /** 가동 여부. */
  run: boolean;
  /**
   * 시총 하한 — **억 원**(200 = 200억 원 · 0 = 필터 끔 · 61 에 필드가 없으면 200). 시총
   * (상장주식수 × 기준가) 이 이 값보다 작은 종목은 그 슬롯이 매수하지 않는다 (gh-trade a1dd879a).
   *
   * **필수**인 이유: 송신부가 이 값을 빠뜨리면 와이어에 필드가 없고 서버는 200 으로 읽어 사용자 값
   * (0 · 500 등)을 조용히 되돌린다. 필수로 두어 컴파일러가 송신 경로(vi.set · 계좌 끄기 · 스위퍼)를 강제한다.
   */
  minMcapEok: number;
};

/**
 * VI 주문 1건의 서버 상태 6종 (`VIOrderItem.state`).
 * **부분체결은 별도 상태가 아니라** `state === "Accepted" && filledQty > 0` 파생이다.
 */
export type RelayViOrderState =
  | "Pending"
  | "Accepted"
  | "Cancelling"
  | "Cancelled"
  | "Filled"
  | "Rejected";

/** VI 주문 추적 1건 (`VIOrderItem`, 15필드 + relay 가 채우는 종목명). */
export type RelayViOrderItem = {
  /** 12자 ISIN. */
  isin: string;
  /**
   * 거래소. 빈 와이어 값은 relay 가 `"KRX"` 로 정규화한다 (D-06).
   * R8 매칭 키는 **ISIN + 거래소**다 — 같은 종목이 양쪽에서 발동하면 행이 둘이다.
   */
  exchange: RelayExchange;
  /** 시장 구분 — 취소 주문의 `market` 원천이다. */
  market: OrderMarket;
  /** 계좌번호. */
  accountNo: string;
  /**
   * 주문번호. **`""` 는 접수 전(Pending)** 이라 확인 체크를 열지 않는다 —
   * 빈 주문번호의 `vi.confirm` 은 서버가 응답 없이 드롭한다.
   */
  orderNo: string;
  /** 주문수량(주). */
  orderQty: number;
  /** 주문가(원) — 발주 시 상한가. */
  orderPrice: number;
  /** VI 발동가(원). */
  triggerPrice: number;
  /** 마스터 기준가(원) — 전일대비 % 계산의 분모다. */
  basePrice: number;
  /** VI 해제 예정시각 `"HHMMSSuuu"` 9자. 마감 알림(-10초)의 원천. */
  viEndTime: string;
  /** 110초 마감 epoch ms. 와이어는 `number` 다 (D-34). */
  deadline110Ms: number;
  /** 119초 마감 epoch ms. */
  deadline119Ms: number;
  /** 확인 체크 상태 — 서버 영속이다. */
  confirmed: boolean;
  /** 확인 잠금 — **서버 계산이다. 클라가 재계산하지 않는다.** */
  confirmLocked: boolean;
  /** 서버 상태 6종. 부분체결 파생은 위 주의 참조. */
  state: RelayViOrderState;
  /** 체결수량(주). `state === "Accepted" && filledQty > 0` 이 부분체결이다. */
  filledQty: number;
  /**
   * VI 해제됨 — gh-trade 가 R8 해제 전문(viStatus '2')을 받으면 세운다(재기동 때는 해제예정 + 60초
   * 보정). 해제 뒤에도 서버 목록에 남고 이 값만 켜진다. **옵셔널인 이유:** 옛 relay 는 싣지 않는다 —
   * 없으면 `false`(해제 모름)로 읽는다. 클라가 `viEndTime` 으로 해제를 추정하지 않는다(임의종료·연장).
   */
  viReleased?: boolean;
  /**
   * 종목명 — **게이트웨이가 주는 값이 아니다.** relay 가 `stocks.isin` 역매핑(SymbolMap)으로
   * 채운다. 마스터에 없으면 UI 가 `name ?? isin` 으로 폴백한다.
   */
  name?: string;
};

// ============================================================
// 인바운드 (브라우저 → relay)
// ============================================================

/** 첫 메시지 필수 (D-11). Supabase 액세스 토큰. */
export type RelayAuthMsg = { t: "auth"; token: string };

/**
 * 구독 수준 (quick-260923-ge2).
 *
 * - `full`  = 게이트웨이 59 호가 + 71 체결 + 75 거래원 — 종전 그대로.
 * - `price` = 59 만. 가격 섹션(체결·VI·종가) 갱신 때만, 키당 ≥100ms 간격이다. 호가 배열은
 *   그대로 실린다 — 개수 문제이지 크기 문제가 아니다.
 *
 * 정본은 gh-trade 회신 `tasks/gh-trade-price-only-quote-subscription-reply.md`
 * (quick-260923-exo) 와 fbs `SubscribeQuoteReq.level` 주석이다.
 */
export type RelaySubLevel = "full" | "price";

/**
 * 시세+체결 구독. 키는 `isin + ex` (D-33).
 *
 * `lv` (quick-260923-ge2) — 생략하면 `full`. 같은 소켓·같은 키로 다시 보내면 level 갱신이다
 * (같은 level 이면 무시 · 참조계수는 늘지 않는다). `price` 로 잡은 키에는 `tape` 프레임이 오지
 * 않고, `q` 는 호가 배열까지 그대로 온다. 옛 relay 는 zod strip 으로 `lv` 를 버려 full 로
 * 동작한다 — 배포 순서에 안전하다.
 */
export type RelaySubMsg = { t: "sub"; isin: string; ex: RelayExchange; lv?: RelaySubLevel };

/**
 * 구독 해제. 마지막 구독자가 빠지면 relay 가 업스트림 `subscribe:false` 를 보낸다.
 * level 무관 — 그 소켓이 잡은 키를 놓는다.
 */
export type RelayUnsubMsg = { t: "unsub"; isin: string; ex: RelayExchange };

/**
 * 상따 등록·수정·삭제 (`SetLimitChaserReq(10)`, D-01).
 *
 * D-06 「전체 필드를 현재 표시값으로 전송」이라 부분 갱신이 없다 — `cfg` 는 항상 33필드
 * 전부다. 반영 판정은 **60 에코 수신**이고, 에코가 오지 않는 것 자체가 거부 신호다
 * (Pitfall 8). 자동 재전송은 하지 않는다 — 사용자가 누르지 않은 두 번째 등록이 된다.
 *
 * `changed`(gh-trade Phase 44 · quick-261030-kpg) — `cfg` 는 여전히 전체이고, `changed` 는 **이번 제출에서 사람이 손댄
 * 칸 이름**이다(gh-trade D-05 — 값이 같아도 · 에코 diff 아님). relay 가 짝 수량 비트(D-10)를 더해 `change_mask` 를 만들고
 * `buy3_schema` 6 으로 보낸다 — 서버는 비트 있는 칸만 반영한다(금액만 고친 재제출이 소진된 선·줄매수를 다시 열지 않는다).
 * 새 클라 계약이라 필수다(「shared 는 새 클라 계약, relay 와이어는 구 탭 관용」 — relay zod 는 선택).
 */
export type RelayLcSetMsg = { t: "lc.set"; cfg: RelayLimitChaserInput; changed: LcChangeMaskField[] };

/**
 * VI 전략 설정 (`SetVITriggerReq(11)`, D-01).
 * `priceType` 은 싣지 않는다 — 서버 규약상 `"U"` 고정이라 relay 가 채운다.
 */
export type RelayViSetMsg = {
  t: "vi.set";
  accountNo: string;
  /**
   * 대상 거래소. **미지정 = `"KRX"`** 다 (D-06 · D-18) — 기존 브라우저가 싣지 않던 값이라
   * optional 로 둔다. relay 가 `buildSetVITriggerReq` 에 그대로 실어 보낸다.
   */
  exchange?: RelayExchange;
  /** **원 단위**. UI 의 만원 입력을 x 10,000 한 값이다. */
  orderAmountKrw: number;
  /** 정수 %. */
  checkRate: number;
  run: boolean;
  /**
   * 시총 하한 — **억 원**(0 = 끔). 선택인 이유는 구 탭 관용이다 — 생략하면 relay 가 그 슬롯의
   * 현재값(hub 캐시)을 싣고, 캐시가 없을 때만 `VI_DEFAULT_MIN_MCAP_EOK`(200) 를 싣는다.
   */
  minMcapEok?: number;
};

/**
 * 상따 진입 확인 래치 **수동 점등** (`ArmSellLatchReq(36)` · `ArmCancelLatchReq(37)`, D-04).
 *
 * `latch` 가 두 msg_type 중 하나를 고른다 — 본문은 둘 다 `get_strategy_req{key}` 를
 * 재사용한다(서버가 35·36 선례로 슬롯을 공유한다).
 *
 * 매수 진입 래치는 Phase 24 에서 폐기(38 봉인) — 매수 LED 는 클릭 불가(D-12).
 *
 * ⚠️ **요청은 토글이다.** 서버가 현재 래치값을 보고 켜거나 끈다 — 브라우저가 목표 상태를
 *    지정하지 않는다. 같은 키를 두 번 보내면 켜졌다 꺼진다.
 * ⚠️ **별도 ack 프레임이 없다.** 성공은 기존 `lc`(60 에코)가 새 래치값으로 말하고, 실패는
 *    기존 `msg`(`ServerMessage(54)` WARN) 한글 사유로 온다. 타임아웃 UI 를 만들지 않는다.
 * ⚠️ **빈 키는 보내지 않는다** — 서버가 `등록된 상따 전략이 없습니다` 로 거부한다.
 */
export type RelayLcArmMsg = {
  t: "lc.arm";
  /**
   * 상따 전략 키 `ISIN:accountNo:exchange` — `GetLimitChaserReq(20)` 과 **같은 값**이고
   * `RelayLimitChaser.key` 가 그 원천이다.
   */
  key: string;
  /**
   * 어느 래치인가. `"sell"`=36 · `"cancel"`=37. 매수 진입 래치는 Phase 24 에서 폐기(38 봉인) —
   * 매수 LED 는 클릭 불가(D-12).
   */
  latch: "sell" | "cancel";
};

/**
 * 자동매도 바로시작 / 중지 (`AutoSellCommandReq(41)` · Phase 27 — gh-trade `limit-chaser.md` §9-3).
 *
 * 바로시작 = `"start"` · 중지 = `"stop"` — relay 가 41 `action` 1/2 로 바꾼다. 브라우저는 와이어 숫자를 모른다
 * (`lc.arm` 의 `latch` 문자열 선례).
 *
 * ⚠️ **별도 ack 프레임이 없다.** 응답은 그 키의 `lc`(60 에코 — Start → `autoSellState` 3 · Stop → `autoSellEnabled`
 *    false), 실패는 `msg`(54 ERROR `src="AutoSellCommand"`) + isin · 계좌다.
 * ⚠️ 계좌는 세션 선언 계좌여야 한다 — relay 가 화이트리스트 밖이면 게이트웨이에 보내지 않는다(IDOR · D-09).
 */
export type RelayAutoSellCmdMsg = {
  t: "autosell.cmd";
  isin: string;
  accountNo: string;
  exchange: RelayExchange;
  action: "start" | "stop";
};

/**
 * 사용자 설정 저장 (`SetUserSettingsReq(42)` · Phase 27 · Phase 31 · quick-261012-u04 14값). 14값 **전체 교체** — 부분 갱신이 아니다.
 * 봉인 `postBuyFloorQty` 는 relay 42 조립기가 입력과 무관하게 늘 0 을 싣는다(Phase 32 D-08).
 * 선매수 2필드(`preBuyWatchAmount` · `preBuyAutoAddBuy`)는 웹이 **늘 싣는다**(gh-trade 261012 — 부재 = 서버 저장값 유지라
 * 0 · false 로 지우려면 실어야 한다).
 * `burstRatioPct`(quick-261102-epl · gh-trade quick-261101-t7c)는 **반대**다 — 84 값이 1~100 일 때만 싣고 0(구 서버 · 모름)이면
 * 키를 싣지 않는다(부재 = 서버 저장값 유지 · 0 은 서버가 범위 밖으로 42 전체를 거부한다).
 * `sellRiskPct`(quick-261103-n1s · gh-trade quick-261103-l41)도 `burstRatioPct` 와 같다 — 84 값이 1~999 일 때만 싣고 0 이면 키 없음.
 *
 * 조립 기준은 서버 캐시(84 `user.settings`) + 바꾼 1칸이다(화면 로컬 값 금지 · T-20-03 동형). 범위는
 * `USER_SETTINGS_RANGES` 하나 — 밖이면 relay zod 가 소켓을 닫으므로(4400) 웹이 같은 범위로 먼저 막는다.
 *
 * ⚠️ **별도 ack 프레임이 없다.** 성공 신호는 서버의 84 브로드캐스트(`user.settings`, 같은 사용자 전 세션)이고,
 *    거부는 54 ERROR `src="SetUserSettings"`(첫 위반 문구 하나)다. 계좌 축은 없고 **서버 축**이 있다(Phase 32) — 서버마다
 *    `user_settings.toml` 이 따로다.
 */
export type RelayUserSettingsSetMsg = {
  t: "user.settings.set";
  /**
   * Phase 32 D-14a — 저장할 서버(게이트웨이)의 서버키. 부재 = primary(구 탭 관용 · Phase 31 D-14 보정과 같은 결).
   * 있는데 그 서버 세션이 없거나 준비되지 않았으면 relay 는 primary 로 떨어뜨리지 않고 거부 프레임으로 답한다.
   */
  serverKey?: string;
  s: RelayUserSettingsValues;
};

/**
 * VI 주문 확인 체크 토글 (`ConfirmVIOrderReq(33)`).
 *
 * `orderNo` 가 비면 서버가 **응답 없이 드롭**하므로 애초에 보내지 않는다(스키마가 거부).
 * 반영되면 서버가 전 연결로 73(`vi.list` 델타)을 푸시한다 — 별도 확인 응답은 없으므로
 * 브라우저는 낙관 반영 후 73 으로 정정한다. 타임아웃 UI 를 만들지 않는다.
 */
export type RelayViConfirmMsg = { t: "vi.confirm"; orderNo: string; confirmed: boolean };

/**
 * 전략 일괄 비활성화 (`DisableStrategiesReq(14)`).
 *
 * `key` 생략·`""` 는 **세션의 상따 전부 + VI**, 값이 있으면 그 한 건이다. 어느 쪽이든
 * **등록은 유지하고 발주 게이트만 내린다**(삭제가 아니다). 서버 상한과 같은 64B 를
 * relay 에서 먼저 자른다 (T-16-06).
 */
export type RelayStrategiesDisableMsg = { t: "strategies.disable"; key?: string };

/**
 * 계좌 하나 끄기 `strategies.disable.account` (Phase 32 D-09 보정 · D-21) — 그 계좌의 켜진 상따(14 `DisableStrategiesReq(key)` 건별) + 그 계좌가 등록 계좌인
 * 거래소의 가동 VI(11 run:false). relay 가 그 계좌 **소유 세션**으로 풀어 보내고 65 · 61 에코를 모아 `strategies.disabled` 1건을 낸다.
 * 등록은 남고 발주 게이트만 내려간다(`lc.set` 스위치 off 가 아니다 — 서버가 crud D 로 등록을 지운다 · Pitfall 1).
 *
 * ⚠️ **새 타입인 이유(Pitfall 2):** 구 relay 는 모르는 `t` 라 판별 실패로 4400 을 내고 **아무것도 끄지 않는다**(fail-safe).
 *    `strategies.disable` 에 `accountNo` 를 붙이면 구 relay 의 zod 가 그 인자를 strip 해 「전부 정지」 가 된다.
 * ⚠️ `accountNo` 는 형식만 여기서 본다 — 소유권 대조(`session.allowedAccounts`)는 relay 가 한다(IDOR).
 */
export type RelayStrategiesDisableAccountMsg = { t: "strategies.disable.account"; accountNo: string };

/**
 * 신규 주문 (`DirectOrderReq(2)` 신규, D-02).
 *
 * ⚠️ **`market` 은 브라우저가 보내지 않는다.** relay 가 `SymbolMap` 으로 ISIN → 단축코드·
 *    시장을 채운다 — 단축코드/시장을 클라가 정하면 D-28(산술 유도 금지)이 깨지고, 브라우저가
 *    보낸 시장 구분으로 엉뚱한 시장에 주문이 나갈 수 있다.
 * ⚠️ **`accountNo` 는 여기서 형식만 본다.** 소유권 대조(`session.allowedAccounts`)는 세션을
 *    쥔 핸들러의 책임이다 (T-16-01) — 스키마를 통과했다고 권한이 있는 것이 아니다.
 *
 * `rid` 는 브라우저가 만드는 상관 키다. 응답은 같은 `rid` 를 단 `order.result` 로 온다.
 */
export type RelayOrderNewMsg = {
  t: "order.new";
  /** 요청 상관 키 (브라우저 생성). `order.result.rid` 와 짝이다. */
  rid: string;
  /** 12자 ISIN — 게이트웨이 주문 키 (D-28). */
  isin: string;
  exchange: RelayExchange;
  side: OrderSide;
  qty: number;
  /**
   * 주문가(원). **정수**다. `0` 은 `krxSession` 이 G2/G3 일 때만 허용된다 — 시간외종가는 서버가
   * 결정가를 정한다(D-23). 그 밖의 0 은 webapp 번역기 · relay zod · 조립기 · DB CHECK 네 겹에서 거부다.
   */
  price: number;
  accountNo: string;
  /**
   * 예약구간(15:20~16:00) 발사 조각 수 — `DirectOrderReq.piece_count` (Phase 18 D-22).
   * **부재 = 1.** 1 이하는 와이어에 싣지 않으므로 기존 수동주문 바이트가 한 글자도 바뀌지 않는다.
   * 정수 1..64 만 허용(fbs 허용 범위) — relay zod 가 먼저 좁힌다. Phase 17 이 미송신으로 두었던
   * 슬롯이 Phase 18 에서 **조건부 송신**으로 열렸다.
   */
  pieceCount?: number;
  /**
   * KRX 시간외종가 세션 — `DirectOrderReq.krx_session` (Phase 18 D-23). **부재 = 서버 자동 판정.**
   * 값이 있을 때만 와이어에 싣는다(Phase 17 미송신 → Phase 18 조건부 송신).
   */
  krxSession?: RelayKrxSession;
};

/**
 * KRX 시간외종가 세션 지정 (Phase 18 D-23). `"G2"` = 장개시전 시간외종가 · `"G3"` = 장종료후 시간외종가.
 * 게이트웨이는 그 밖의 값을 브로커 전에 거부하지만, relay 가 먼저 이 두 값으로 좁힌다 (T-18-05).
 */
export type RelayKrxSession = "G2" | "G3";

/**
 * 취소 주문 (`DirectOrderReq(2)` 취소, D-02).
 * `qty` 는 미체결 잔량 전부다 — `0` 은 조립 단계에서 거부된다 (D-21).
 * `market` 을 싣지 않는 이유와 `accountNo` 의 책임 경계는 `RelayOrderNewMsg` 와 같다.
 * `price` 는 원주문 가격 그대로다 — 시간외종가(G2/G3) `close_price_mode="zero"` 원주문은 0 이다.
 * 네 층(webapp 번역기 · relay zod · 조립기 · DB CHECK)이 취소에 한해 0 이상 정수를 받는다 (CR-01).
 */
export type RelayOrderCancelMsg = {
  t: "order.cancel";
  rid: string;
  isin: string;
  exchange: RelayExchange;
  /** 원주문번호 — 취소는 필수다. */
  orgOrderNo: string;
  qty: number;
  price: number;
  accountNo: string;
};

/**
 * 정정 주문 (`DirectOrderReq(2)` 정정 — `order_type "M"` + `org_order_no`, Phase 18 D-21).
 *
 * 와이어 근거: 게이트웨이 `DirectOrderReq` 는 신규·정정·취소를 **한 테이블**로 받고
 * `order_type` 1자로 가른다. 정정은 취소처럼 `org_order_no` 가 필수이고, 신규처럼
 * `side`·`qty`·`price` 를 싣는다 — 정정 후 가격·수량이 그 값이다.
 *
 * ⚠️ **거래소는 원주문을 승계한다.** `exchange` 는 원주문의 것을 그대로 싣는다 — 정정으로
 *    거래소를 바꿀 수 없다(바꾸려면 취소 후 재주문이다).
 * ⚠️ **예약(Q-ID)·시간외종가(G2/G3) 원주문은 서버가 정정을 거부한다.** 그 판정은 UI 가
 *    `RelayUnfilled.queuedStatus`/`board` 로 **잠그는** 것이고 relay 는 판정하지 않는다 —
 *    relay 가 두 번째 판정을 들면 서버 규칙과 갈린다. 잠금이 빠져도 서버 거부로 끝난다.
 * ⚠️ `side` 는 **요청 값을 그대로** 기록한다. 취소가 `"S"` 로 적는 이유(원주문 방향을 모른다)가
 *    정정에는 없다 — 정정 요청은 방향을 실어 온다.
 *
 * `pieceCount`/`krxSession` 을 싣지 않는다 — 정정은 조각 수·세션을 바꾸지 않는다.
 * `market` 을 싣지 않는 이유와 `accountNo` 의 책임 경계는 `RelayOrderNewMsg` 와 같다.
 */
export type RelayOrderModifyMsg = {
  t: "order.modify";
  rid: string;
  isin: string;
  exchange: RelayExchange;
  /** 원주문번호 — 정정은 필수다. 빈 문자열은 zod · 조립기 두 층에서 거부된다. */
  orgOrderNo: string;
  side: OrderSide;
  /** 정정 후 수량. */
  qty: number;
  /** 정정 후 가격(원). */
  price: number;
  accountNo: string;
};

/** 브라우저가 보내는 모든 메시지. `t` 로 분기하는 discriminated union. */
export type RelayInbound =
  | RelayAuthMsg
  | RelaySubMsg
  | RelayUnsubMsg
  | RelayLcSetMsg
  | RelayLcArmMsg
  | RelayAutoSellCmdMsg
  | RelayUserSettingsSetMsg
  | RelayViSetMsg
  | RelayViConfirmMsg
  | RelayStrategiesDisableMsg
  | RelayStrategiesDisableAccountMsg
  | RelayOrderNewMsg
  | RelayOrderModifyMsg
  | RelayOrderCancelMsg;

// ============================================================
// 아웃바운드 (relay → 브라우저)
// ============================================================

/**
 * 로그인 응답으로 받은 허용 계좌 1건 (`AccountEntry{account_no,name}`).
 * 주문 패널 계좌 선택의 원천이다 (D-14).
 *
 * gh-trade 17 재동기화(D-25 게이트 통과)로 **실제 계좌 목록이 온다**. relay 는 이
 * 목록을 전부 `UpdateAccountNoReq` 로 선언하고 서버 목록과 대조한 뒤에만 `ready` 로
 * 간다 — 따라서 `ready` 상태의 `accounts` 는 **항상 1건 이상**이다.
 *
 * ⚠️ 계좌 0건은 정상 상태가 아니라 세션 실패다 (17 D-12). relay 가
 *    `session_rejected` + `서버에 등록된 계좌가 없습니다` 로 확정하므로 UI 는
 *    "ready 인데 계좌가 없는" 경우를 다룰 필요가 없다.
 * ⚠️ 다만 `ready` 이전 상태(`connecting`/`logging_in`/`declaring`)와 실패 상태에서는
 *    빈 배열이 정상이다 — UI 는 빈 배열을 오류로 렌더하지 않는다.
 *
 * 계좌번호는 **화면에 전체 표시**한다. 마스킹은 relay 로그에서만 한다 (UI-SPEC D2).
 */
export type RelayAccount = {
  accountNo: string;
  name: string;
  /**
   * Phase 29-36 G-1 — 이 계좌 주문이 나가는 서버 키(그 계좌를 소유한 세션의 서버 · 계좌별 유효 주문 서버). 브라우저 **표시용**이다 —
   * 판정 근거가 아니다(주문 라우팅은 relay 세션 소유 뷰가 정한다). 선택 필드 — 소비자는 없으면 무시한다.
   */
  serverKey?: string;
  /**
   * Phase 29-36 G-1 — 이번 재수립으로 주문 서버가 바뀐 계좌의 **옛 서버 키**. 작업대가 「주문 서버 KB121 → KB120 — 옛 서버 잔고 ·
   * 미체결은 클라(OCX) 대사로 맞추세요」 를 보이는 원천이다(gh-trade-84 ② 추가 — 다른 서버로 낸 주문의 체결 통보는 오지 않아 옛
   * 서버로 되돌아오면 낡은 잔고에서 시작한다 · 29-39). 다음 재수립 또는 그 사용자 세션 전부 소멸까지 유지된다. 옮겨지지 않은 계좌는 없다.
   */
  movedFrom?: string;
  /**
   * Phase 29-36 G-1 (가) — 주문 서버를 바꿀 때 옛 서버에 남은 이 계좌의 활성 전략(상따 · VI · 자동매도)을 끄지 못했다(확인 안 됨).
   * 작업대가 「옛 서버 KB120 활성 전략 N건 — 끄지 못했어요 · 클라(OCX)에서 끄세요」 를 보이는 원천이다(29-39). `count` null = 수를
   * 모른다(조회 전 실패 · 자격증명 없음 · 여러 계좌를 한 번에 끄다 실패). 끄기가 확인될 때까지(29-44 재시도) 남는다. 선택 필드 —
   * 없으면 미확인 항목 없음.
   *
   * 한 계좌가 여러 옛 서버에 남기면(29-52 GC-12) `serverKey` 는 서버 키 순 첫 서버 · 세 번째 필드는 나머지 서버 키(서버 키 순)다.
   * 그때 `count` 는 모든 서버의 수가 알려졌으면 합 · 하나라도 모르면 null 이다. 세 번째 필드가 없으면 옛 서버 하나다 — relay 가
   * webapp 보다 먼저 배포되므로 선택 필드다(옛 웹은 첫 서버만 그린다).
   */
  staleStrategies?: { serverKey: string; count: number | null; otherServers?: string[] };
};

/** 상태 프레임 — 배지·상태 문구·계좌 목록의 원천 (D-36). */
export type RelayStateMsg = {
  t: "state";
  s: RelaySessionState;
  /** 보조 문구. 게이트웨이 원문(거부 사유 등)이 있을 때만. */
  msg?: string;
  /** `reconnecting` 의 시도 회차 (1-based). */
  attempt?: number;
  /**
   * 허용 계좌 목록. `ready` 에서는 **비지 않는다**(비면 세션이 실패한다).
   * 주문 패널 계좌 선택의 원천이다. 위 `RelayAccount` 주의 참조.
   */
  accounts?: RelayAccount[];
};

/**
 * 호가 10단 스냅샷/증분 (`QuoteState`, D-33/D-34).
 * 배열 4종은 **길이 10 고정**(1~10단계). 가격·수량은 전부 number.
 */
export type RelayQuote = {
  t: "q";
  /** 12자 ISIN. */
  i: string;
  x: RelayExchange;
  /** true=전량 교체(58 스냅샷), false=증분 병합(59 푸시). */
  snap: boolean;
  /** 현재가. */
  p: number;
  /** 시가 / 고가 / 저가. */
  o: number;
  h: number;
  l: number;
  /** 전일대비 (부호 판정은 `cs` 가 정본). */
  c: number;
  /** 전일대비구분 원문 1자 — relay 가 해석하지 않는다 (D-34). */
  cs: string;
  /** 등락률 (%). */
  cr: number;
  /** 누적거래량(주) / 누적거래대금(원). 대금은 값이 커 Number 안전범위 확인 대상. */
  v: number;
  va: number;
  /** 매도호가 1~10단계 가격 / 잔량. */
  ap: number[];
  aq: number[];
  /** 매수호가 1~10단계 가격 / 잔량. */
  bp: number[];
  bq: number[];
  /** 총 매도잔량 / 총 매수잔량. */
  ta: number;
  tb: number;
  /** 상한가 / 하한가 / 기준가(전일 종가). */
  ul: number;
  ll: number;
  base: number;
  /** VI 발동예상가 (상승/하락). */
  viu: number;
  vid: number;
  /**
   * KRX 정규장 종가 (`QuoteState.krx_close_price`). **오늘 종가가 아니면 `0`** 이다.
   *
   * ⚠️ **NXT 프레임에도 KRX 값이 실린다** — 거래소별로 다른 값이 오지 않는다(C# 동일).
   * ⚠️ **벽시계로 판정하지 않는다.** "지금이 장 마감 뒤인가"를 클라가 계산해 라벨을 바꾸면
   *    서버 진실과 갈린다. `kc > 0` 하나가 「종가가 확정됐다」의 유일한 신호다.
   * ⚠️ **`0` 도 권위값**이라 거르지 않는다 — 같은 값이면 no-op 일 뿐, 「모른다」가 아니다.
   */
  kc: number;
  /**
   * 버스트 상한가 (`QuoteState.burst_upper_limit` · gh-trade 3dabd6ff · quick-261003-rc4). 상한 매도잔량이 버스트
   * 조각(매도1 · 매수1호가 0/0 조각 연속 + 마지막 조각)만으로 소진된 상태 — **서버 판정**이다.
   *
   * ⚠️ **거래소별**이다 — 이 프레임의 `x` 값이다(`kc` 와 달리 NXT 프레임에 KRX 값이 실리지 않는다).
   * 58/59 매 프레임에 실리고, 상한가 이탈(B6) · 06:00 에 false 로 돌아간다. 구 서버(필드 부재) = false.
   * ⚠️ **`false` 도 권위값**이다. 웹은 `=== true` 로만 판정한다 — 아직 갱신 안 된 relay 프레임(키 없음)에도 안전하다.
   */
  bul: boolean;
  /**
   * 버스트 **비율 판정** % (`QuoteState.burst_ratio_pct` · ubyte · gh-trade quick-261101-t7c). 상한 매도벽이 사라진 순간,
   * 그 상한가 창의 유효 버스트(한 가격 2조각 이상) 상한가 수량 ÷ 창 안 상한가 매수체결 전체 × 100 — **서버 판정**이다.
   * 1~100 · `0` = 판정 없음 · 구 서버(필드 부재) · 엄격 잠김(`bul` true)이면 100.
   *
   * ⚠️ **거래소별**이다(`bul` 과 같다 — 이 프레임의 `x` 값). 58/59 매 프레임에 실린다.
   * ⚠️ 사용자 기준(84 `burstRatioPct` · 기본 70)과의 비교는 **소비자 몫**이다 — relay 는 계산 · 클램프하지 않는다.
   * ⚠️ 웹은 `typeof === 'number'` 로만 읽는다 — 아직 갱신 안 된 relay 프레임(키 없음)에도 안전하다.
   */
  brp: number;
  /** 상장주식수. */
  ls: number;
  /** 거래소 체결·처리시각 "HHMMSSuuuuuu" 12자 — 신선도 원천 (D-34). */
  et: string;
};

/** 체결 테이프 1건 (`TradeTapeEntry`). */
export type RelayTapeEntry = {
  /** 체결시각 (거래소 원문). */
  t: string;
  /** 체결가. */
  p: number;
  /** 전일대비구분 원문 1자. */
  cs: string;
  /** 전일대비. */
  c: number;
  /** 체결수량(주). */
  q: number;
  /** 누적거래량(주). */
  cv: number;
  /**
   * 서버 체결구분 (`TradeTapeEntry.bs_code`) — `"1"` 매도 · `"2"` 매수 · `""` 미상.
   *
   * 거래소 원문이라 **추정이 아니다**. `""` 인 원소만 기존 호가 비교 추정으로 폴백하고,
   * 그 경우에만 화면이 「추정」이라고 말한다 (D-10).
   */
  bs: "" | "1" | "2";
};

/**
 * 체결 테이프 배치 (`TradeTape`, D-35).
 * 200ms 배치로 묶어 보낸다 — 시세 구독에 편승하며 별도 구독이 없다 (D-33).
 */
export type RelayTape = {
  t: "tape";
  i: string;
  x: RelayExchange;
  /** true=전량 교체(69 스냅샷), false=뒤에 이어붙임(71 증분). */
  snap: boolean;
  e: RelayTapeEntry[];
};

/** 보유 종목 1건 (`HoldingState`). 평단가는 double 이라 내림하지 않는다. */
export type RelayHolding = {
  isin: string;
  /** 보유수량 / 매도가능수량. */
  qty: number;
  sellableQty: number;
  /** 평단가. */
  avgPrice: number;
  /**
   * 종목명 — **게이트웨이가 주는 값이 아니다.** relay 가 `stocks.isin` 역매핑으로
   * 채운다(`store/symbols.ts`). 마스터에 없는 ISIN(신규 상장 직후 등)에서는 없다.
   * UI 는 `name ?? isin` 으로 폴백한다.
   */
  name?: string;
  /** 6자 단축코드. 같은 역매핑 산물이다. */
  code?: string;
};

/** 미체결 주문 1건 (`UnfilledState`). 취소 대상의 원천이다. */
export type RelayUnfilled = {
  orderNo: string;
  /** 원주문번호 (정정·취소 승계). 신규는 "". */
  orgOrderNo: string;
  isin: string;
  side: OrderSide;
  price: number;
  orderQty: number;
  filledQty: number;
  /** 미체결 잔량 — 취소 수량이 곧 이 값이다 (D-21, 0 은 즉시 거부). */
  unfilledQty: number;
  /** 거래소. 구 서버의 미지정은 relay 가 "KRX" 로 정규화한다. */
  exchange: RelayExchange;
  /** 주문시각 `"HHMMSS"` (거래소 원문). 스키마에는 전부터 있었고 17-01 에서 비로소 소비한다. */
  orderTime: string;
  /**
   * 예약 주문 상태 문구 (`UnfilledState.queued_status`). `""` = 일반 행.
   * 값이 있으면 **예약 요약 행**이고 `orderNo` 가 Q-ID(`Q`+HHMMSS+3자리 = 10자)다.
   *
   * ⚠️ **서버 문구를 표시만 한다.** 「예약대기/발사중/발사완료/실패: 사유」를 클라가 다시
   *    계산하거나 문구를 파싱해 분기하지 않는다 (D-07 · gh-trade 교훈 24).
   */
  queuedStatus: string;
  /**
   * 증권사 접수대기 문구 (`UnfilledState.pending_status`). `""` = 일반 행.
   * 「증권사 보관 · 09:00 처리」 같은 값이 온다 — 역시 **표시만** 한다.
   *
   * ⚠️ 이 문구로 회색·취소 제외를 판정하지 않는다. 그 근거는 `pendingCancelSent` 하나다.
   */
  pendingStatus: string;
  /** 시간외종가 구분 — `"G2"` · `"G3"` · `""` **셋뿐**이다. 그 밖의 값은 서버가 보내지 않는다. */
  board: string;
  /**
   * 취소 보관 여부 (`UnfilledState.pending_cancel_sent`) — 서버 원장 `'X'` 행만 `true`.
   *
   * ⚠️ **회색 표시·취소 버튼 숨김 판정의 유일한 근거**다 (D-14 · gh-trade 교훈 24).
   *    `pendingStatus` 문구 비교로 대신하면 서버가 문구를 바꾸는 순간 조용히 틀어진다.
   * ⚠️ 단, relay `order.cancel` 은 이 값으로 **거부하지 않는다** — 서버가 브로커 앞에서
   *    'R' 로 답하므로 이중 판정을 만들지 않는다 (D-07). 화면이 버튼을 감추는 것으로 충분하다.
   */
  pendingCancelSent: boolean;
  /** 발주 주체 (`UnfilledState.origin` · gh-trade 204e505d). relay 가 원문을 3종으로 좁힌다 —
   *  VITrigger→"vi" · LimitChaser→"limit_chaser" · Manual→"manual" · 그 밖(빈 값 · OpenArb · 미지)→null.
   *  키 없음 = 옛 relay. 화면은 이 값만 쓰고 짐작하지 않는다 (quick-261112-w2q D-02). */
  origin?: JournalOrderOrigin | null;
  /** 종목명 — relay 가 `stocks.isin` 역매핑으로 채운다. 없으면 UI 가 ISIN 을 보여준다. */
  name?: string;
  /**
   * 6자 단축코드 — 표시용이다. D-02 이후 취소는 `RelayOrderCancelMsg` 가 **`isin` 을**
   * 키로 쓰므로(단축코드→ISIN 산술 유도 금지, D-28) 이 값이 없어도 취소할 수 있다.
   * 없으면 UI 가 ISIN 을 대신 보여준다.
   */
  code?: string;
};

/** 계좌 상태 (`AccountState`) — 잔고·미체결 전량/델타. */
export type RelayAccountState = {
  t: "acct";
  /** 계좌번호. */
  a: string;
  /**
   * true=전량 교체, false=키 upsert + 0행/`rm` 제거.
   *
   * 서버가 0/0 원소를 맵에서 지우므로 **수량 0 행이 곧 삭제 신호**다
   * (gh-trade quick-260906-e8b): 델타의 `hold[].qty === 0` 은 그 종목 삭제,
   * `unf[].unfilledQty === 0` 은 그 주문 삭제다. 잔고에는 `rm` 에 해당하는
   * 삭제 표식이 없으므로 톰스톤 행이 유일한 통보 수단이다.
   */
  snap: boolean;
  hold: RelayHolding[];
  unf: RelayUnfilled[];
  /** 델타 전용 삭제 표식 — **미체결 주문번호 전용**이다(잔고는 톰스톤 행). 스냅샷에서는 빈 배열. */
  rm: string[];
  /** 갱신시각 (표시용). */
  st: string;
  /**
   * 예수금(원 · 와이어 `budget_krw`) — 66/67 매번 그 시점 값을 싣는다 → 항목 병합과 달리
   * 마지막 값으로 덮는다(Phase 36 D-14). 0/없음 = 미설정. 구 relay 프레임은 키 없음.
   */
  budgetKrw?: number;
};

/**
 * 주문 통보 (`OrderResp` 파생, D-02).
 * 접수("A")는 요청의 상관 응답(`RelayOrderResultMsg`)으로도 나가지만, 체결("E")·
 * 취소확인("C")·거부("R")는 이 푸시가 유일 경로다.
 *
 * ⚠️ 판별자를 `"order"` 로 **유지**한다. 인바운드는 `order.new`/`order.cancel`, 상관 응답은
 *    `order.result` 로 접미사가 다르다 — 셋이 같은 `t` 를 쓰면 로그·테스트에서 구분이
 *    사라진다 (Pitfall 15).
 */
export type RelayOrderMsg = {
  t: "order";
  /** 주문번호. */
  no: string;
  /** 통보 종류 "A"=접수 "E"=체결 "C"=취소확인 "R"=거부. */
  nt: string;
  /** 결과코드 (0=성공, 그 외=거부코드). */
  rc: number;
  /**
   * 결과 메시지 (거부 사유 등).
   *
   * ⚠️ **이 문구를 어디서도 파싱하지 않는다** (D-08). 정정·취소 804 거부에서 서버가 문구를
   *    `이미 체결·취소돼 취소(정정)할 잔량 없음` 으로 **교체**하므로, 문구 매칭으로 만든
   *    분기는 서버가 말을 바꾸는 순간 조용히 틀어진다. 행위 판정은 `nt`(notice_type) 와
   *    `rk`(request_kind) 로 한다.
   */
  msg: string;
  /** 원주문번호. 신규 통보는 "". */
  org: string;
  /** 주문가격 / 주문수량. */
  p: number;
  q: number;
  x: RelayExchange;
  /** 시간외종가 구분 (`OrderResp.board`) — `"G2"` · `"G3"` 만. 빈 값은 생략한다. */
  bd?: string;
  /**
   * 요청 종류 (`OrderResp.request_kind`) — `"New"` · `"Modify"` · `"Cancel"`.
   * **행위 단어의 원천**이다(문구가 아니라 이 값). 빈 값은 생략한다.
   */
  rk?: string;
  /**
   * 요청 주체 (`OrderResp.requester`) — `"Manual"` 뿐이다. 빈 값은 생략한다.
   * **표시 전용**이다 — `dma_orders.origin` 은 원주문 주체 그대로 둔다 (D-08).
   */
  rq?: string;
};

/*
 * ★ `side`·`isin` 은 계속 싣지 않는다 (Pitfall 8 규율 유지). 주문번호로 브라우저가
 *   자기 주문 목록과 맞춘다 — 통보에 방향·종목을 실으면 두 원천이 갈린다.
 */

/**
 * 서버 통지 (`ServerMessage(54)`) — 해석 없이 그대로 흘린다 (D-36).
 * UI 는 상태 영역에 최근 N개를 누적한다.
 */
export type RelayServerMsg = {
  t: "msg";
  /** "INFO" / "WARN" / "ERROR". */
  lv: string;
  m: string;
  /** 관련 종목 ISIN. **비면 브로드캐스트**(종목 미지정). */
  i: string;
  /** 관련 계좌번호. */
  a: string;
  /**
   * 발신 맥락. 어휘는 `"SetLimitChaser"` · `"SetVITrigger"` · `"Account"` · `"System"` 에
   * **`"LimitChaser"` · `"VITrigger"` 둘이 더해졌다**(상따·VI 런타임 사유 줄, D-09).
   *
   * ⚠️ 판정은 **동등 비교만** 한다. 부분일치·정규식·대소문자 접기 같은 자유문 해석은
   *    금지다 — 서버가 어휘를 늘리면 알 수 없는 값은 조용히 기본 분기로 떨어져야 한다.
   */
  src: string;
  /**
   * 사건 종류. 갈래는 `src` 로 먼저 나뉜다:
   * - 게이트웨이 54 — `"SessionJoin"` / `"Restore"` / `"Purge"`. 그 외 빈 값.
   * - `src === "Relay"`(relay 발 거부) — **거부된 인바운드의 `t`**(`RelayInbound["t"]`, 예: `"autosell.cmd"` ·
   *   `"lc.set"` · `"lc.arm"`). relay 거부는 전략 키를 싣지 않아 이 값이 「어느 요청의 답인가」의 유일한 근거다
   *   (27-REVIEW IN-01). 이 태그 이전 relay 는 빈 값을 보낸다 — 소비처는 빈 값을 「출처 모름」으로 다룬다.
   *
   * ⚠️ `src` 와 같은 규율 — **동등 비교만** 한다.
   */
  kind: string;
};

/**
 * 상따 설정 에코 1건 (`SetLimitChaserResp(60)`).
 *
 * **반영의 유일한 증거**다 — 서버는 거부를 응답 코드로 주지 않으므로, 에코가 오지 않으면
 * 거부(계좌·거래소)이고 눕혀진 값으로 오면 부분 거부다 (Pitfall 8). `crud: "D"` 도 이 프레임으로
 * 온다 — 「삭제됨」은 스위치가 아니라 이 값으로 판정한다 (Pitfall 7).
 */
export type RelayLimitChaserMsg = { t: "lc"; item: RelayLimitChaser };

/**
 * 상따 전략 전량 스냅샷 (`LimitChaserList(64)`).
 * 원소는 60 에코와 **같은 바이트**라 두 경로가 갈리지 않는다. 새 탭이 붙었을 때 이 1프레임으로
 * 목록을 복원한다 — `RelayAccountState.snap === true` 와 같은 「전량 교체」 규약이다.
 *
 * **relay 는 게이트웨이 64 를 받은 뒤에만 이 프레임을 내린다** (18-26 / GC-IN-02) — 받은
 * `lc.snap` 은 언제나 확정 목록이다(빈 배열 = 등록 전략 없음). 64 전(콜드 세션 · 세션 교체
 * 직후)에는 인증 직후에도 프레임이 없고, 곧 오는 64 팬아웃이 그 연결의 첫 `lc.snap` 이 된다.
 */
export type RelayLimitChaserSnapMsg = { t: "lc.snap"; items: RelayLimitChaser[] };

/**
 * VI 전략 에코 (`SetVITriggerResp(61)`) — 거래소 병합값 1건.
 *
 * ⚠️ **Phase 32 D-17(slot-only) 부터 relay 는 이 프레임을 내지 않고 웹도 읽지 않는다** — VI 는 `RelayViSlotMsg`(`vi.slot`)로만 간다.
 *    웹 리듀서에는 이 `t` 의 갈래가 없어 모르는 프레임으로 무시된다(32-13). 타입은 relay 테스트가 「이 프레임이 나가지 않는다」 를
 *    단언하는 데만 남아 있다.
 *
 * **`cfg: null` 은 미등록**이다(서버가 빈 응답을 보낸다 — 무응답이 아니다). 이때 UI 는
 * 입력값을 그대로 두고 가동 스위치만 내린다.
 *
 * ⚠️ 15:40 서버 자동 비활성화의 `run=false` 는 **Broadcast 라 드롭될 수 있다** (Pitfall 19).
 *    드롭되면 화면이 「가동」으로 남으므로 장 마감 표시로 오해를 막는다.
 */
export type RelayViTriggerMsg = {
  t: "vi";
  /**
   * 이 프레임이 말하는 거래소. VI 전략이 거래소별 1건이라 **프레임도 거래소별**이다 (D-06).
   * 빈 61(그 거래소 미등록)에는 거래소 정보가 없으므로 relay 가 21 요청 거래소 FIFO 로
   * 귀속한다 — 브라우저는 그 결과인 이 값만 믿는다.
   */
  x: RelayExchange;
  cfg: RelayViTrigger | null;
};

/**
 * VI 전략 (계좌, 거래소) 슬롯 1건 (Phase 32 D-17 · gh-trade Phase 33 — 61 이 계좌별 슬롯이 됐다).
 *
 * 브라우저 칸 키는 `${a}|${x}` 다. 3상태는 칸마다 독립이다:
 *  - 키 부재 : 그 슬롯을 아직 모른다(프레임을 받은 적 없음 — relay 는 모르면 보내지 않는다 — 또는 `vi.slot.clear` 로 모름으로 되돌아왔다)
 *  - `cfg: null` : 미등록(61 `unregistered` 프레임 · 구 서버의 빈 61 · 구 서버 21 답의 다른 소유 계좌)
 *  - 객체 : 등록돼 있다(`cfg.accountNo === a` · `cfg.exchange === x`)
 *
 * 같은 거래소의 다른 계좌 슬롯을 덮지 않는다 — 거래소 칸 하나로 접으면 21 답의 마지막 계좌 건만 남는다(인박스 261016).
 * relay 는 슬롯마다 받은 61 을 그대로 이 프레임 1건으로 낸다(같은 값이어도 — 웹 VI 행은 에코 도착으로 송신 잠금을 푼다).
 */
export type RelayViSlotMsg = {
  t: "vi.slot";
  /** 계좌번호 — 슬롯 키의 앞. */
  a: string;
  /** 거래소 — 슬롯 키의 뒤. */
  x: RelayExchange;
  cfg: RelayViTrigger | null;
};

/**
 * VI (계좌, 거래소) 슬롯을 「모름」(키 부재)으로 되돌린다 (quick-261017-daz · Phase 32 IN-04).
 *
 * relay 가 그 슬롯을 아는 세션을 잃었을 때(세션 분리 `retainSessions` · 세션 교체 `attach` · 주문 서버 재수립) hub 캐시에서 지운
 * 슬롯마다 1건 낸다. 같은 슬롯을 다른 결선 세션이 아직 알면 이 프레임 대신 그 값의 `vi.slot` 이 간다(지운 직후 브라우저 = relay 병합 뷰).
 * 브라우저는 그 키를 **지운다** — `null` 로 바꾸지 않는다(D-17 3상태: 키 부재 = 모름 · `null` = 미등록. 미등록이면 VI 행이 빈 행이 돼
 * 소유 세션 없는 계좌에 저장을 부른다).
 *
 * 새 `t` 를 고른 이유: 구 webapp 은 모르는 `t` 를 리듀서 default 로 무시해 깨지지 않는다. `cfg` 를 뺀 `vi.slot` 은 JSON 에서 키가 빠져
 * 구 리듀서가 `undefined` 를 슬롯에 넣고 구 번들 사이드바가 `.exchange` 를 읽다 TypeError 로 앱 셸이 깨진다. 구 relay 는 이 프레임을
 * 내지 않는다(새 webapp + 구 relay 는 지금 동작 그대로).
 */
export type RelayViSlotClearMsg = {
  t: "vi.slot.clear";
  /** 계좌번호 — 슬롯 키의 앞. */
  a: string;
  /** 거래소 — 슬롯 키의 뒤. */
  x: RelayExchange;
};

/**
 * VI 주문 추적 목록 (`VIOrderList` 72 스냅샷 / 73 델타).
 * `snap` 규약은 `RelayAccountState.snap` 과 **동형**이다 — true=전량 교체,
 * false=`orderNo` 키 upsert. 0건도 길이 0 배열로 온다.
 */
export type RelayViListMsg = { t: "vi.list"; snap: boolean; items: RelayViOrderItem[] };

/**
 * VI 발동 통지 (`VIOrderNotice(56)`) — 발주 세션의 전 연결로 온다.
 * 해석 없이 그대로 흘린다. 전일대비 %는 `basePrice` 로 브라우저가 계산한다.
 */
export type RelayViNoticeMsg = {
  t: "vi.notice";
  /** 발동 종목 12자 ISIN. */
  isin: string;
  /** 발동 거래소. 빈 와이어 값은 relay 가 `"KRX"` 로 정규화한다 (D-06). */
  exchange: RelayExchange;
  /** 발주 계좌. */
  accountNo: string;
  /** VI 발동가(원). */
  triggerPrice: number;
  /** 마스터 기준가(원) — 전일대비 % 계산의 분모다. */
  basePrice: number;
  /** 서버 판정에 쓴 상승률 — **정수 %**(내림). */
  changeRate: number;
  /** 주문가(원) = 상한가(`priceType: "U"`). */
  orderPrice: number;
  /** 주문수량(주) — 상한수량 클램프 후 값. */
  orderQty: number;
  /** 시장 구분 — 취소 주문의 `market` 원천이다. */
  market: OrderMarket;
  /** 발동당 주문 순번. 현재 항상 1이고 장래 확장 슬롯이다. */
  orderSeq: number;
  /** VI 해제 예정시각 `"HHMMSSuuu"` 9자. */
  viEndTime: string;
  /** 종목명 — relay 가 `stocks.isin` 역매핑으로 채운다. 없으면 UI 가 ISIN 을 보여준다. */
  name?: string;
};

/**
 * 등락률 돌파 알림 1건 (`RateCrossAlert`, D-03). 76 단건과 78 스냅샷 원소가 **같은 바이트**다.
 *
 * ⚠️ 스냅샷 원소에서 `lastPrice`/`changeRate`/`basePrice` 는 **마지막 판정 A3** 이고,
 *    `exchangeTime` 은 above 구간을 **연** A3(또는 장중 기동 시드 A3)이다 — 셋의 시각이
 *    같지 않다. 「이 값들이 이 시각의 스냅샷」이라고 읽으면 틀린다.
 */
export type RelayRateCrossItem = {
  /** 12자 ISIN. */
  isin: string;
  /**
   * 거래소 — 76 = 발화한 판정 대상 체결의 거래소 · 78 원소 = above 구간을 연 거래소 — KRX/NXT 모두
   * 가능(gh-trade quick-260923-cfo · KRX 접속매매 세션이 닫힌 시간의 NXT 접속매매도 판정). 종목당
   * 1원소라 원소 동일성은 ISIN 이고 이 값은 행의 피드 거래소다 (quick-260926-rcc).
   */
  exchange: RelayExchange;
  /** 판정 시점 현재가(원). */
  lastPrice: number;
  /** 등락률 — **double %** 다(내림하지 않는다). `RelayViTrigger.checkRate` 의 정수 % 와 다르다. */
  changeRate: number;
  /** 서버가 쓴 임계 %(돌파 기준). 재무장 폭 2%p 는 서버가 관리한다. */
  thresholdPct: number;
  /** 등락률 계산의 분모가 된 기준가(원). */
  basePrice: number;
  /** 거래소 체결시각 `"HHMMSSuuuuuu"` **12자 원문** — 해석하지 않고 그대로 흘린다. */
  exchangeTime: string;
  /** 서버 시각 `"HH:MM:SS"`. 표시 전용이다. */
  serverTime: string;
  /**
   * 종목명 — relay 가 `SymbolMap`(`stocks.isin` 역매핑)으로 채운다 (Phase 18 D-30).
   * lookup 실패 시 **필드 부재**이고, 그때 웹은 ISIN 을 그대로 표시하며 종목정보 팝업을 비활성한다.
   * relay 는 ISIN 을 이 자리에 넣지 않는다 — 넣으면 UI 가 「이름이 없다」와 「이름이 ISIN 이다」를 가르지 못한다.
   */
  name?: string;
  /**
   * 6자 단축코드 — relay 가 `SymbolMap` 으로 채운다 (Phase 18 D-30). lookup 실패 시 **필드 부재**.
   * 브라우저는 ISIN 에서 코드를 **만들지 않는다**(D-28 산술 유도 금지) — 이 필드가 없으면 코드도 없다.
   */
  code?: string;
};

/**
 * 등락률 돌파 알림 단건 (76 — `RateCrossAlert`). **above 집합 upsert** 다.
 *
 * ⚠️ 서버가 **로그인 전 연결에도** Broadcast 한다 — 요청 짝도 snapshot 플래그도 없다.
 *    relay 는 Ready 이전 프레임을 캐시만 하고 팬아웃은 Ready 뒤에 한다(기존 규율).
 *
 * upsert 키 = isin(거래소 무관) — 서버 상태가 ISIN 당 1개라 뒤에 온 76 이 거래소째 덮는다
 * (gh-trade quick-260923-cfo 결정 A · quick-260926-rcc).
 */
export type RelayRateCrossMsg = { t: "rate.cross"; item: RelayRateCrossItem };

/**
 * 등락률 돌파 above 집합 **전량 교체** (78 — `RateCrossSnapshot`).
 *
 * 로그인 성공 직후 그 연결에만 1프레임 오고(빈 벡터도 온다), 재로그인마다 다시 온다.
 * 게이트웨이 78 원순서는 오름차순이지만 **relay 가 내리는 순서는 `exchangeTime` 내림차순(최신
 * 돌파가 맨 위) · 동률이면 `isin` 오름차순**이다 — 사용자 결정 2026-09-22. 브라우저 리듀서도
 * 같은 축으로 다시 정렬한다.
 *
 * ISIN 당 1원소다(gh-trade quick-260923-cfo 결정 A) — relay 캐시 키가 ISIN 이라 계약 위반으로
 * 같은 ISIN 이 두 번 와도 뒤 원소 하나만 내린다 (quick-260926-rcc).
 *
 * ⚠️ relay 는 **서버 above 집합을 그대로 보관**한다. 하루 1회 알림 규칙과 임계−2%p 이탈
 *    삭제는 클라(Phase 18) 몫이다 — relay 가 집합을 가공하면 서버 재무장 폭과 갈린다.
 */
export type RelayRateCrossSnapMsg = { t: "rate.cross.snap"; items: RelayRateCrossItem[] };

/**
 * 예약·장전·시간외종가 발주 창 상태 (77 — `QueuedWindowState`). **최신 1건만** 보관한다.
 *
 * ⚠️ 여섯 값 전부 **표시 힌트**다. relay 도 브라우저도 **벽시계로 창을 판정하지 않는다** —
 *    fbs 주석(예약창 `[15:20,16:00)`)과 `docs/features/queued-order.md`(15:30 시작)의 시각이
 *    서로 엇갈린다. 엇갈리는 두 문서 대신 서버가 보내는 플래그 하나를 믿는다.
 */
export type RelayQueuedWindowMsg = {
  t: "queued.window";
  /** 예약 발주 창이 열려 있는가. */
  open: boolean;
  /** 조각 주문 최대 개수. */
  maxPieces: number;
  /** 장전 시간외 창. */
  preopenOpen: boolean;
  /** 시간외종가 G2 창. */
  g2Open: boolean;
  /** 시간외종가 G3 창. */
  g3Open: boolean;
  /** NXT 장전 창. */
  nxtPreopenOpen: boolean;
};

/**
 * 사용자 설정 14값 + 선택 2값 (42/84 `UserSettings` 본문 · Phase 27 — gh-trade 2404509b · Phase 31 — 후매수 최소 Phase 32 D-08 ·
 * quick-261012-u04 — 선매수 2필드 gh-trade 261012 · quick-261102-epl — 선택 `burstRatioPct` gh-trade quick-261101-t7c ·
 * quick-261103-n1s — 선택 `sellRiskPct` gh-trade quick-261103-l41).
 * 사용자(DMA 로그인 id)별 상따 기본설정이다. 범위는 fbs 주석 그대로(서버가 42 에서 범위 밖 하나면 요청 전체를 거부한다).
 * 금액 4칸은 **단위 만원**(C# `LimitChaserDefaults` 와 같다).
 */
export type RelayUserSettingsValues = {
  /** 선매수 주문금액 — **만원** · 0~999999999. */
  preBuyAmount: number;
  /** 줄매수 주문금액 — **만원** · 0~999999999. */
  addBuyAmount: number;
  /** 후매수 주문금액 — **만원** · 0~999999999. */
  postBuyAmount: number;
  /** 후매수 최대 횟수(최초 포함) · 0~255. */
  postBuyMaxCount: number;
  /**
   * 후매수 하한잔량(주) · 0~99999999 — **봉인**(Phase 32 D-08 · fbs). 새 웹 · relay 42 조립기는 0 을 싣고
   * 84 값은 읽지 않는다. 그 자리의 값은 `postBuyFloorAmount`(만원)다.
   */
  postBuyFloorQty: number;
  /** 후매수 반등률 % · 0~100. */
  postBuyReboundPct: number;
  /** 매도잔량 추적 비율 % · 0~90. */
  sellQtyTrackRatio: number;
  /** 자동매도 매도 주기(초) · 1~60 · 기본 3 — 서버가 전략 실행 때 직접 읽는다(폼에 칸 없음). */
  autoSellPeriodSec: number;
  /** 장전 동시호가 매도비율 % · 1~50 · 기본 20 — 서버 전용(폼에 칸 없음). */
  auctionSellRatioPct: number;
  /** 상따창 자동매도 비율 기본값 % · 1~50 · 기본 10. */
  autoSellRatioDefaultPct: number;
  /** 상따창 자동매도 방법 기본값 — `1` 매도1호가 · `2` 매수1호가 · `3` 양쪽 · 기본 3. */
  autoSellMethodDefault: number;
  /** 후매수 최소(하한금액) — **만원** · 0~999999999 · fbs vtable 28(Phase 32 D-08). 42 12값 전체 교체에 포함. */
  postBuyFloorAmount: number;
  /**
   * 선매수 매도잔량 기본값 — **만원** · 0~999999999 · fbs vtable 30(gh-trade 261012). 0 = 종전(상따 폼이 상장주식수 × 0.3%
   * 로 시딩), > 0 = 서버 전략 없는 폼의 선매수 매도잔량 칸을 그 값으로(그 칸만 상장주식수 시딩 생략 · 서버 에코가 이김).
   */
  preBuyWatchAmount: number;
  /**
   * 「줄매수도 같이 켜기」 · fbs vtable 32(gh-trade 261012). 켜 두면 사람이 상따 폼 ☐선매수를 켤 때 ☐줄매수(+☐버스트 취소)를
   * 같은 제출로 켠다. 서버는 보관 · 에코만 — 동작은 클라 몫.
   */
  preBuyAutoAddBuy: boolean;
  /**
   * 버스트 판정 비율 % · 1~100 · 기본 70 · fbs vtable 34 (`= null` · gh-trade quick-261101-t7c). 호가창 「버스트 NN%」 판정과
   * 서버 상따 ☐버스트 취소(`burst_ratio_pct ≥ 이 값` 일 때 판정당 1회)의 기준이다.
   *
   * ⚠️ **선택**인 이유: 42 부재 = 서버 저장값 유지이고, 0 은 서버가 범위 밖으로 **요청 전체를 거부**한다 — 모르는 값은 0 이
   *    아니라 **부재**로 보낸다. 웹은 84 값이 1~100 일 때만 싣는다.
   */
  burstRatioPct?: number;
  /**
   * 상따 ☐위험도 기준 % · 1~999 · 기본 80(`SELL_RISK_PCT_DEFAULT`) · fbs vtable 36 (`= null` · ushort · gh-trade quick-261103-l41 ·
   * quick-261103-n1s). 상따 새 창 ☐위험도 값 칸의 초기값이다(체크는 늘 꺼짐 — 켜는 것은 사람뿐).
   *
   * ⚠️ **선택**인 이유는 `burstRatioPct` 와 같다: 42 부재 = 서버 저장값 유지이고, 0 은 서버가 범위 밖으로 **요청 전체를 거부**한다
   *    — 모르는 값은 부재로 보낸다. 웹은 84 값이 1~999 일 때만 싣는다.
   */
  sellRiskPct?: number;
};

/**
 * `RelayUserSettingsValues` 중 값이 숫자인 키 — 범위 표(`USER_SETTINGS_RANGES`) · 숫자 칸 키의 정본(파생 · 손 목록 금지).
 * 선택 숫자 키(`burstRatioPct?` · `sellRiskPct?`)도 포함한다 — `-?` 로 선택성을 벗기고 `NonNullable` 로 `undefined` 를 뺀 뒤 판정한다.
 */
export type UserSettingsNumericKey = {
  [K in keyof RelayUserSettingsValues]-?: NonNullable<RelayUserSettingsValues[K]> extends number ? K : never;
}[keyof RelayUserSettingsValues];

/**
 * 사용자 설정 응답 (84 — `UserSettingsResp`). **서버마다 최신 1건만** 보관한다(Phase 32 — relay 캐시 키 = 세션 소유 키 ·
 * 77 동형 3상태 규율 — relay 는 84 를 받기 전에는 아무것도 내리지 않는다. 지어낸 기본값 금지).
 *
 * `present` 는 84 전용 — `false` 면 서버 저장값이 없어 서버가 **내장 기본값**을 실은 것이다(42 요청값은
 * 서버가 읽지 않는다).
 *
 * `postBuyFloorAmount` 는 타입에서 **선택**이다 — 새 relay 는 늘 싣는다(84 슬롯 부재 = 0). 키 부재 = 구 relay 이고,
 * 웹은 그 섹션을 「불러오는 중」 으로 둔다(Pitfall 10 — 모르는 금액으로 42 전체 교체를 하면 C# 원값이 지워진다).
 *
 * `preBuyWatchAmount` · `preBuyAutoAddBuy` 도 타입에서 **선택**이지만 부재의 뜻이 다르다 — **0 · false 로 읽는다**
 * (gh-trade 261012 「84 에 없으면 0·false」). 새 relay 는 늘 싣고(84 슬롯 부재 = 구 서버 = 0 · false), 키 부재는 이
 * 동기화보다 오래된 relay 뿐이다. 「불러오는 중」 으로 두지 않는다.
 *
 * `burstRatioPct` 도 **선택**이다(quick-261102-epl) — 새 relay 는 늘 싣고 84 슬롯 부재(구 서버) = 0, 키 부재는 이 동기화 이전
 * relay 뿐이다. 웹은 0 · 부재 · 범위 밖을 「모름」 으로 읽어 **표시는 내장 70 · 42 에는 싣지 않는다**(「불러오는 중」 으로 두지
 * 않는다 · gh-trade 「부재 = 0 → 클라 내장 70」).
 *
 * `sellRiskPct` 도 같은 규칙이다(quick-261103-n1s) — 84 슬롯 부재(구 서버) = 0 → 웹 표시는 80 · 42 에는 싣지 않는다.
 */
export type RelayUserSettingsMsg = {
  t: "user.settings";
  present: boolean;
  /**
   * 이 84 를 보낸 서버(게이트웨이)의 서버키 (Phase 32 D-14a — 84 는 서버마다 따로다). 새 relay 는 늘 싣는다 · 부재 = 구 relay
   * (그때 값은 primary 서버 것이다).
   */
  serverKey?: string;
} & Omit<
  RelayUserSettingsValues,
  "postBuyFloorAmount" | "preBuyWatchAmount" | "preBuyAutoAddBuy"
> & { postBuyFloorAmount?: number; preBuyWatchAmount?: number; preBuyAutoAddBuy?: boolean };

/**
 * 상따 ☐위험도 기준 % 범위 1~999(gh-trade quick-261103-l41 · fbs `SetLimitChaser.sell_risk_pct` · `UserSettings.sell_risk_pct` 주석 ·
 * quick-261103-n1s). relay `lc.set` zod · `user.settings.set` zod(`USER_SETTINGS_RANGES.sellRiskPct`) · 웹 상따 lc 행 · `/me` 가
 * 이 한 벌을 읽는다. 범위 밖 ON 요청은 서버가 위험도만 끄고 54 ERROR 로 알린다.
 */
export const SELL_RISK_PCT_RANGE = { min: 1, max: 999 } as const;

/** 상따 ☐위험도 기준 기본값 % — 서버 내장 기본(84 슬롯 부재 · 0 · 범위 밖일 때 웹이 보이는 값 · quick-261103-n1s). */
export const SELL_RISK_PCT_DEFAULT = 80;

/**
 * 사용자 설정 숫자 15칸의 서버 42 검증 범위 (Phase 27 · Phase 31 · quick-261012-u04 · quick-261102-epl · quick-261103-n1s — bool `preBuyAutoAddBuy` 는 범위 없음) — **fbs `table UserSettings` 주석 원문 그대로**.
 *
 * relay zod(`user.settings.set`)와 webapp `/me` 시트가 이 한 벌을 읽는다 — 두 곳에 적으면 언젠가 갈라진다.
 * `lc.set` 범위와 다르다(잔량추적 · 반등은 여기서 0 허용) — 새 폼 시딩은 lc 범위 밖이면 D-04 상수로 폴백한다(27-07).
 */
export const USER_SETTINGS_RANGES = {
  preBuyAmount: { min: 0, max: 999_999_999 },
  addBuyAmount: { min: 0, max: 999_999_999 },
  postBuyAmount: { min: 0, max: 999_999_999 },
  postBuyMaxCount: { min: 0, max: 255 },
  postBuyFloorQty: { min: 0, max: 99_999_999 },
  postBuyReboundPct: { min: 0, max: 100 },
  sellQtyTrackRatio: { min: 0, max: 90 },
  autoSellPeriodSec: { min: 1, max: 60 },
  auctionSellRatioPct: { min: 1, max: 50 },
  autoSellRatioDefaultPct: { min: 1, max: 50 },
  autoSellMethodDefault: { min: 1, max: 3 },
  postBuyFloorAmount: { min: 0, max: 999_999_999 },
  preBuyWatchAmount: { min: 0, max: 999_999_999 },
  burstRatioPct: { min: 1, max: 100 },
  sellRiskPct: SELL_RISK_PCT_RANGE,
} as const satisfies Readonly<Record<UserSettingsNumericKey, { readonly min: number; readonly max: number }>>;

/**
 * 상따 `lc.set` 자동매도 요청 3칸의 범위 (Phase 27 · 서버 §9-3 ② 동형 · 27-REVIEW IN-06).
 *
 * relay zod(`RelayLcSetSchema`) · `.superRefine` 과 webapp lc 행 범위(`webapp/src/lib/lc-ranges.ts`)가 이 한 벌을 읽는다 —
 * 세 곳에 숫자로 적으면 한쪽만 고쳐졌을 때 웹이 통과시킨 cfg 를 relay 가 close(4400)로 끊는다.
 *   - `autoSellStartCond` 0~9 — **늘** 본다.
 *   - `autoSellRatioPct` 1~50 · `autoSellMethod` 1~3 — **자동매도 ON 일 때만** 본다. 꺼진 채 실린 옛 에코 0 은 와이어
 *     UByte(0~255) 범위로 통과한다(Pitfall 5). 방법 값의 화면 순서 · 표시명은 `AUTO_SELL_METHOD_ORDER` · `AUTO_SELL_METHOD_LABELS`.
 * `USER_SETTINGS_RANGES` 의 `autoSellRatioDefaultPct` · `autoSellMethodDefault`(42 저장 범위)와는 별개 표다.
 */
export const LC_AUTO_SELL_RANGES = {
  autoSellStartCond: { min: 0, max: 9 },
  autoSellRatioPct: { min: 1, max: 50 },
  autoSellMethod: { min: 1, max: 3 },
} as const satisfies Readonly<
  Record<"autoSellStartCond" | "autoSellRatioPct" | "autoSellMethod", { readonly min: number; readonly max: number }>
>;

/**
 * NXT 거래가능 종목 ISIN 집합 스냅샷(quick-260923-pq2). 원천은 게이트웨이 종목마스터 57 의
 * `nxt_tradable`(서버가 NXT A0 수신으로 판정 · fbs D-12) 하나다 — Supabase `stocks` 에는 NXT
 * 정보가 없다. relay 는 집합이 **적재돼 있을 때만** 인증 직후 1프레임을 내리고(적재 전엔 보내지
 * 않는다 — 브라우저는 「모름」으로 둘 다 그린다), 일일 재적재가 끝나면 인증된 모든 연결에 다시
 * 내린다. 전량 교체 의미다(병합 아님). 사용자 데이터가 없는 공개 마스터 파생값이다.
 */
export type RelayNxtSnapMsg = { t: "nxt.snap"; isins: string[] };

/**
 * 매집 현재가 원소 1건(quick-261104-nxs · gh-trade 95 `AccumPriceItem`).
 *   - `i` ISIN(12자).
 *   - `p` KRX 마지막 체결가(원) — 59 `QuoteState.last_price` 와 같은 원천.
 *   - `r` 등락률(%) — 59 `change_rate` 와 같은 값(서버가 마스터 기준가로 센다).
 *   - `b` 마스터 기준가(원). **0 = 미상**.
 */
export type RelayAccumPriceItem = { i: string; p: number; r: number; b: number };

/**
 * 매집 현재가 묶음(quick-261104-nxs). 원천은 gh-trade 95 `AccumPriceBatch` 이고, relay 는 **quote 관찰자
 * 연결 하나**에서만 받는다(사용자 세션으로 온 95 는 무시 — 원천을 둘로 만들지 않는다).
 *   - `snap: true` = relay 가 만든 **전량 교체**다. 웹 소켓 인증 직후 relay 캐시 전체 1프레임(비어 있어도 보낸다 —
 *     빈 배열 = 「95 값 아는 종목 없음」 확정), quote 연결이 새로 ready 될 때(재접속 · 시세 주 서버 전환) 빈 배열 1프레임.
 *   - `snap: false` = **병합**이다. 95 정기 묶음(300ms 마다 값이 바뀐 매집 감시 종목만)과 로그인 스냅샷 프레임
 *     (`is_snapshot` — 512개씩 여러 프레임이라 프레임마다 병합해야 한다) 모두 이쪽이다.
 *   - 키는 `i`(isin). 제거 의미는 없다 — 95 는 값을 덮을 뿐 원소를 빼지 않는다.
 *   - 수신 = **인증된 소켓 전부**(시세와 같은 인증 규칙). 계좌 · 주문 필드가 없는 공개 시세 파생값이다.
 *   - 구 relay 는 보내지 않는다 — 웹은 「95 값 없음」 으로 읽어 매집 패널을 전부 종목별 구독으로 폴백한다.
 */
export type RelayAccumPricesMsg = { t: "accum.prices"; snap: boolean; items: RelayAccumPriceItem[] };

/**
 * 전략 일괄 비활성화 집계 (`DisableStrategiesResp(65)`).
 *
 * ⚠️ **완료 신호로만 쓴다.** 서버가 키별 60/61 에코를 세션 전 연결에 먼저 보낸 뒤 이 집계를
 *    요청 연결에만 보내므로, 이 프레임을 받은 시점에는 이미 모든 행이 에코로 갱신돼 있다.
 *    여기 담긴 숫자로 화면 상태를 만들면 에코와 두 벌이 갈린다.
 */
export type RelayStrategiesDisabledMsg = {
  t: "strategies.disabled";
  /** 내려간 상따 개수. `StrategyManager` 가 없어도 `0` 으로 정상 응답한다. */
  count: number;
  /** VI 도 함께 내려갔는지. */
  viDisabled: boolean;
  /**
   * 「이 계좌 끄기」(`strategies.disable.account`) 집계의 완료면 **그 계좌**(Phase 32 WR-01). 웹은 이 값으로 그 계좌의 대기를 짝짓는다 —
   * 맨 앞 대기를 풀면 relay 가 0프레임으로 끝낸 끄기 · 다른 탭의 끄기 완료가 엉뚱한 계좌를 푼다. 부재 = 계좌 없는 완료(전부 정지 ·
   * 서버 발 65 · 구 relay) — 웹은 종전대로 보낸 순서 맨 앞을 푼다.
   */
  accountNo?: string;
};

/**
 * 주문 요청의 상관 응답 (D-02) — `order.new`/`order.cancel` 의 `rid` 를 그대로 되돌린다.
 *
 * 첫 `OrderResp(51)` 까지 최대 5초 기다린 결과다. 5초를 넘기면 `status: "timeout"` 인데
 * 이는 **"실패"가 아니라 "결과를 모름"** 이다 — 주문이 이미 나갔을 수 있으므로 UI 는
 * 미체결 목록 확인을 안내하고 재주문을 유도하지 않는다 (Pitfall 9).
 *
 * 이후 체결·취소확인은 이 프레임이 아니라 `RelayOrderMsg`(`t: "order"`) 푸시로 온다.
 */
export type RelayOrderResultMsg = {
  t: "order.result";
  /** 요청의 `rid` 를 그대로 되돌린다. */
  rid: string;
  /** 주문번호. 접수 전 거부·타임아웃이면 "". */
  orderNo: string;
  /** 결과코드 (0=성공, 그 외=거부코드). */
  resultCode: number;
  message: string;
  /** `"timeout"` 을 포함한 수명주기 상태. 위 주의 참조. */
  status: DmaOrderStatus;
};

/**
 * 계좌 기준 주문 저널 행 푸시 (Phase 19 D-03). 원천은 relay **관찰자 기록기**(19-05)가
 * `dma_journal_apply` 적용 RPC 에서 돌려받은 행이다 — 세션 51 `{t:"order"}` 와 다른 원천이다.
 *
 * - **그 계좌에 접근할 수 있는 사용자의 연결에만** 보낸다(D-06 매핑 · T-15-02 사용자 스코프).
 *   다른 사용자의 계좌 행은 절대 섞지 않는다.
 * - 적용 배치마다 건드린 행을 모아 보낸다. 행 모양은 `GET /api/orders` 와 **같은 매퍼**
 *   (`toJournalOrderRow`)를 거친 `JournalOrderRow` 다 — 카드는 `id` 로 병합하고 같은 id 면
 *   `lastSeq` 큰 쪽을 남긴다.
 * - 행이 **완전한 행**이라 카드가 이 프레임만으로 행을 **만들 수 있다.** 구 「라이브는 행을 못
 *   만든다(REST 로 복원된 행에만 덧칠)」 규율은 이 프레임에서 폐기한다.
 * - `{t:"order"}` 는 토스트·전략 로그 표면 전용으로 남고 카드 병합에서 빠진다(D-03).
 */
export type RelayJournalRowsMsg = { t: "journal.rows"; rows: JournalOrderRow[] };

/** 기록 연결 상태 (D-04). `live` = 관찰자 저널 펌프가 따라잡은 상태 · `delayed` = 끊김/지연. */
export type RelayJournalState = "live" | "delayed";

/**
 * 기록 연결 상태 표식 (Phase 19 D-04 (a)). 원천은 relay 관찰자 연결의 상태 기계다.
 *
 * - 인증 직후 그 연결에 **스냅샷 1프레임**, 이후 상태가 바뀔 때(전이) 해당 사용자 연결에 보낸다.
 * - `since` 는 기록 연결이 `live` 를 벗어난 시각(ISO). `live` 이면 생략한다.
 * - relay 가 상태를 **모르면**(관찰자 비활성·미설정) **보내지 않는다** — 브라우저는 프레임 부재를
 *   「표식 없음」 으로 읽는다(지연 표식을 추측으로 띄우지 않는다).
 */
export type RelayJournalStateMsg = {
  t: "journal.state";
  s: RelayJournalState;
  /** `live` 를 벗어난 시각(ISO). `live` 이면 없다. */
  since?: string;
};

/** 시세 전용 공유 연결 상태 (Phase 26 D-01 · D-02). `live` = quote 연결 Ready · `down` = 끊김/재접속 중/거부. */
export type RelayQuoteState = "live" | "down";

/**
 * 시세 전용 공유 연결 상태 표식 (Phase 26 D-01 배지 「시세」 축 원천 · D-02). 원천은 relay quote 연결(관찰자 role 1)의
 * 상태 기계다 — 사용자 DMA 세션 상태(`RelayStateMsg`)와 별개 축이다.
 *
 * - 인증 직후 그 연결에 **스냅샷 1프레임**, 이후 상태가 바뀔 때(전이) 보낸다. `down` 은 3초 디바운스 뒤에만 나간다
 *   (짧은 재접속 깜빡임은 배지에 드러나지 않는다).
 * - `since` 는 quote 연결이 `live` 를 벗어난 시각(ISO). `live` 이면 생략한다.
 * - relay 가 상태를 **모르면**(quote 연결 비활성) **보내지 않는다** — 브라우저는 프레임 부재를 「표식 없음」 으로 읽는다.
 * - 계좌 · 사용자 식별자를 담지 않는다(공개 연결 상태).
 */
export type RelayQuoteStateMsg = {
  t: "quote.state";
  s: RelayQuoteState;
  /** `live` 를 벗어난 시각(ISO). `live` 이면 없다. */
  since?: string;
};

/**
 * relay 구독 한도 거부 (Phase 26 D-11 · D-15). 브라우저의 `sub` 이 한도에 닿아 구독이 **만들어지지 않았음**을 알린다.
 *
 * - `scope: "global"` — 시세 공유 연결의 업스트림 키(2000 · 서버 `kMaxObserverSubsPerConn`)가 찼다(D-11).
 * - `scope: "user"` — 이 사용자(모든 탭 합산)가 참조하는 서로 다른 종목 키가 200 에 닿았다(D-15).
 * - **거부한 그 소켓에만** 1건 간다. 같은 사용자의 다른 탭 · 다른 사용자에게는 가지 않는다.
 * - 서버는 초과 구독을 조용히 무시하므로 relay 가 송신 전에 막고 이 프레임으로 드러낸다 — 없으면 「구독했는데 시세가 안
 *   온다」 로만 보인다.
 * - `{t:"msg"}` 를 재사용하지 않는 이유: 그 슬롯은 전략 카드가 같은 ISIN 오류로 소비한다(relay 발 거부 `src:"Relay"`).
 *   구독 한도는 전략 오류가 아니므로 별도 프레임이다. 모르는 `t` 는 옛 webapp 리듀서가 무시한다.
 */
export type RelaySubLimitMsg = {
  t: "sub.limit";
  i: string;
  x: RelayExchange;
  scope: "global" | "user";
};

/**
 * 상따 전략 이벤트 푸시 (Phase 25). 원천은 relay **전략 기록기**가 `dma_strategy_apply` 에서 돌려받은
 * 삽입 행이다(관찰자 80 두 번째 스트림 — 주문 저널 `journal.rows` 와 별도 기록기 · 별도 커서).
 *
 * - **주문 이벤트(kind 3~8)** 는 그 계좌에 접근할 수 있는 사용자의 연결에만 보낸다(T-19-02 · T-25-01) —
 *   `journal.rows` 와 같은 계좌 필터 · REST 조회 RPC 와 같은 신원 규칙.
 * - **시세 이벤트(kind 1 상한가노출 · 2 상한가진입)** 는 계좌가 없다 — 그 게이트웨이 매핑을 가진 사용자
 *   전원에게 간다(D-07 시세 공개 규칙). 판정은 kind 로만 한다(빈 계좌번호로 하지 않는다).
 * - 행은 불변 원문이다 — 브라우저는 `strategyEventKey`(`gateway|journalEpoch|seq`)로 멱등 병합한다
 *   (같은 키 재수신 = 무시). 주문자(`dmaUserId`)는 없다(T-19-08).
 */
export type RelayJournalEventsMsg = { t: "journal.events"; rows: StrategyEventRow[] };

/** 미체결 잔량진행률 한 종목 · 거래소분 (83 `QueueProgress` · 25-06 이 소비). */
export type RelayUnfProgressEntry = {
  /** ISIN. */
  i: string;
  x: RelayExchange;
  /** 그 (isin, exchange) 의 대기 · 첫 체결 뒤 주문 **전량** — 빈 배열 = 해당 주문이 모두 사라졌다(G1 ⓕ). */
  items: RelayQueueProgressItem[];
};

/**
 * 미체결 잔량진행률 (Phase 25 · 25-06 이 결선). 게이트웨이 83 은 Broadcast 라 relay 가
 * `items[].accountNo` 로 **계좌 권한 사용자에게만** 부분집합을 내린다(T-19-02).
 *
 * - `snap: false` — 한 (isin, exchange) 의 전량 교체 1건.
 * - `snap: true` — 인증 직후 스냅샷. `entries` 가 그 사용자에게 보이는 전 (isin, exchange) 전량이다.
 */
export type RelayUnfProgressMsg =
  | ({ t: "unf.progress"; snap: false } & RelayUnfProgressEntry)
  | { t: "unf.progress"; snap: true; entries: RelayUnfProgressEntry[] };

/**
 * 상한가 특징 창구 1건 (85 `MemberDelta` · gh-trade Phase 27). 이 분 B9 증분 상위 3 중 하나 —
 * **출처 추정(분 단위)** 이다.
 */
export type RelayLimitFeatureMember = {
  /** 회원사 번호(원문 — 「00050」 식). 빈 문자열 = 서버가 비워 보냄. */
  memberNo: string;
  /** 이 분 증분 수량(주) = 현재 전량 − 분 시작 전량. */
  dQty: number;
  /** 이 분 증분 금액(원). */
  dValue: number;
  /** 그 쪽(매수/매도) 양수 증분 금액 합 대비 비중 bp(0~10000). */
  shareBp: number;
};

/**
 * 상한가 특징 (85 `LimitFeature` · gh-trade Phase 27 · fbs 2404509b · ea8d9171 말미 append 2필드 · Envelope 슬롯 90 ·
 * Phase 28 28-01 · quick-261006-ide).
 *
 * S→C **Broadcast** · (isin, 거래소) 키당 **1초 스로틀** · 값이 바뀐 키만 · 그 키를 **FULL 구독**한
 * 연결에만 온다. relay 는 키별 마지막 1프레임을 캐시하고 그 키를 FULL 로 잡은 브라우저 소켓에만
 * 내린다(price 소켓 금지 — 접힌 카드는 받지 않는다). **공개 시세 파생값**이라 계좌 · 주문자 필드가 없다.
 *
 * 값은 서버 진실 원본이다 — 웹은 단위 변환 · 비율만 한다(D-19). 소수는 bp(1% = 100), 초는 정수.
 * `list_shares` · `team_sim` 은 싣지 않는다(표시 자리가 없다 — team_sim 은 승격 전 빈 벡터).
 */
export type RelayLimitFeatureMsg = {
  t: "limit.feature";
  /** ISIN. */
  i: string;
  x: RelayExchange;
  /** 관측 시각 epoch ms(1초 틱 시각). */
  gwTimeMs: number;
  /** 특징 사전 판 번호(v1 = 1). */
  featureSchema: number;
  /** 상한가(원). 0 = 미상. */
  upperPx: number;
  /** 현재가(원). */
  lastPx: number;
  /** 등락률 bp(하락 음수). */
  rateBp: number;
  /** 기준가(원). */
  basePx: number;
  /** 상한가 매수잔량(주). */
  qQty: number;
  /** 상한가 매수잔량 금액(원) = qQty × upperPx. */
  qKrw: number;
  /** 상한가까지 남은 매도벽 금액(원, 보이는 10단계). */
  wallKrwVisible: number;
  /** 10호가 밖 매도 수량(주, 가격 미상). */
  wallQtyHidden: number;
  /** 상한가가 10호가 밖이라 매도벽이 잘림. */
  wallTruncated: boolean;
  /** 지난 10초 매도 주도 체결량(주). */
  sellLed10s: number;
  /** 지난 10초 매수 주도 체결량(주). */
  buyLed10s: number;
  /** 지난 10초 상한가 잔량 취소(주, 하한). */
  cancel10s: number;
  /** 지난 10초 상한가 잔량 신규(주, 하한). */
  new10s: number;
  /** 지난 10초 단일가 체결로 빠진 상한가 잔량(주). */
  auctionFill10s: number;
  /** 소진 예상(정수 초). −1 = ∞. */
  drainS: number;
  /** 0 미도달 · 1 잠김 · 2 도달 뒤 비잠김. */
  lockState: number;
  /** 이번 잠김 경과(정수 초). lockState ≠ 1 이면 0. */
  lockElapsedS: number;
  /** 버스트 상한가(58/59 `burst_upper_limit` 과 같은 판정). */
  burstUpperLimit: boolean;
  /** 단일가 구간(VI · 동시호가 · NXT 단일가). */
  auction: boolean;
  /** 이 분 B9 매수 증분 상위 3 — 출처 추정(분 단위). */
  memberBuy: RelayLimitFeatureMember[];
  /** 이 분 B9 매도 증분 상위 3 — 출처 추정(분 단위). */
  memberSell: RelayLimitFeatureMember[];
  /** 창구 증분 일부 미상(분 시작 기준 없음 · 5단계 밖 출입). */
  memberDeltaPartial: boolean;
  /** 0 관찰 중 · 1 적용. */
  modelState: number;
  /** 적용 중 모델 파일 schema_version(modelState 0 이면 0). */
  modelSchemaVersion: number;
  /** N초 안 깨짐 확률 bp. −1 = 없음(modelState 0). */
  pBreakBp: number;
  /** 확률의 창 N(초). modelState 0 이면 0. */
  pHorizonS: number;
  /**
   * 이번 잠김 누적 매도 주도 **상한가** 체결 금액(원 · fbs ea8d9171 `lock_sell_krw`). 잠김이 끝나면 마지막 값 유지(lockState 2),
   * 오늘 잠김이 없으면 0, 06:00 리셋에 0, 구 서버(필드 없음)도 0.
   */
  lockSellKrw: number;
  /**
   * 같은 창의 상한가 매수잔량 취소 금액(원, 하한 · fbs ea8d9171 `lock_cancel_krw` — cancel10s 와 같은 접속매매 음수 순유입 ×
   * upperPx). 유지 · 0 규칙은 `lockSellKrw` 와 같다.
   */
  lockCancelKrw: number;
  /**
   * 상한가 거래량(주 · fbs nd7 8f284735 `limit_vol_qty` — A3 누적거래량 − 기준점(직전 매도 체결 직후 누적)). 위험도 분자
   * (÷ `qQty`). 이 relay(quick-261101-0r3)부터는 늘 실린다 — 구 gh-trade 서버(필드 부재)는 0.
   * **키 없음** = 이 필드를 모르는 구 relay 또는 kind 15 다리(`limitFeatureOfStrategyEvent`) — 「없음」 과 「0」 을 가르는
   * 유일한 신호라 optional 로 둔다(required 로 바꾸지 말 것). 표시 갈래는 `limitFeatureCells` 누적 행 위험도 칸.
   */
  limitVolQty?: number;
  /**
   * 상한가 최대 체결금액(원 · fbs nbu bac82294 `upper_max_fill_krw` — 한 주문 묶음 안 상한가 매수 체결 금액 합의 오늘 최대,
   * 그날 첫 잠김에 동결). 오늘 값이 0 이면 그 키가 마지막으로 잠긴 날의 기록, 기록 없음 · 구 gh-trade 서버는 0.
   * **키 없음** = 구 relay 또는 kind 15 다리 — `limitVolQty` 와 같은 이유로 optional. 표시는 `limitFeatureCells` 창구 셋째 칸.
   */
  upperMaxFillKrw?: number;
  /** 위 값의 KST 거래일 yyyymmdd(fbs nbu `upper_max_fill_date`). 0 = 없음 · 구 서버, 키 없음 = 구 relay · kind 15 다리. */
  upperMaxFillDate?: number;
  /**
   * 위 금액의 출처(fbs f1x 681fb854 `upper_max_fill_auction`) — `true` = 단일가(시가 · VI 단일가) 상한가 체결로 바로 잠긴 날의 그
   * 단일가 체결 금액, `false` = 한 주문 묶음 최대(기존 규칙) · 구 gh-trade 서버. 키 없음 = 구 relay · kind 15 다리(= false).
   * 표시는 창구 셋째 칸 · 툴팁 기록 줄의 앞말 「단일가」/「최대」.
   */
  upperMaxFillAuction?: boolean;
};

/** relay 가 브라우저로 보내는 모든 메시지. `t` 로 분기한다. */
export type RelayOutbound =
  | RelayStateMsg
  | RelayQuote
  | RelayTape
  | RelayAccountState
  | RelayOrderMsg
  | RelayServerMsg
  | RelayLimitChaserMsg
  | RelayLimitChaserSnapMsg
  | RelayViTriggerMsg
  | RelayViSlotMsg
  | RelayViSlotClearMsg
  | RelayViListMsg
  | RelayViNoticeMsg
  | RelayStrategiesDisabledMsg
  | RelayOrderResultMsg
  | RelayRateCrossMsg
  | RelayRateCrossSnapMsg
  | RelayQueuedWindowMsg
  | RelayUserSettingsMsg
  | RelayNxtSnapMsg
  | RelayJournalRowsMsg
  | RelayJournalStateMsg
  | RelayQuoteStateMsg
  | RelaySubLimitMsg
  | RelayJournalEventsMsg
  | RelayUnfProgressMsg
  | RelayLimitFeatureMsg
  | RelayAccumPricesMsg;

// ============================================================
// 주문 DTO (webapp → server → relay)
// ============================================================

/** 매매 구분 ("B"=매수, "S"=매도). */
export type OrderSide = "B" | "S";

/**
 * 주문 유형 ("N"=신규, "M"=정정, "C"=취소). 정정("M")은 Phase 18 D-21 에서 열림 —
 * `dma_orders.order_type` CHECK 도 `20260921120000_dma_orders_modify_offhours.sql` 에서 함께 넓혔다.
 */
export type OrderType = "N" | "M" | "C";

/** 시장 구분 ("K"=KOSPI, "Q"=KOSDAQ). server 가 `stocks.market` 으로 채운다 (D-21). */
export type OrderMarket = "K" | "Q";

/**
 * 주문조건 "0"(보통) 고정 (D-21). 시장가·IOC("1")·FOK("2")는 v1 범위 밖이다.
 * 단일 문자 필드 변환은 한 함수에서만 한다 — 이 상수가 그 함수의 유일한 입력이다.
 */
export const ORDER_CONDITION_NORMAL = "0";

/**
 * Phase 15 의 `POST /api/orders` 요청 바디 (webapp → server).
 *
 * ⚠️ **D-02 로 대체됐다** — 주문은 relay wss 단일 경로(`RelayOrderNewMsg` /
 *    `RelayOrderCancelMsg`)로 올린다. 이 타입은 라우트가 살아 있는 동안만 남는 잔여물이고
 *    16-16 에서 라우트와 함께 제거된다. **새 코드는 참조하지 않는다.**
 *
 * `code` 는 사용자에게 보이는 6자 단축코드다 — server 가 `stocks` 에서 ISIN·market 을
 * 채워 relay 로 넘긴다(D-28: 단축코드→ISIN 산술 유도 금지).
 * 취소는 `orderType:"C"` + `orgOrderNo` 필수이며 `qty` 는 미체결 잔량 전부다(0 은 거부).
 */
export type CreateOrderRequest = {
  /** 6자 단축코드. */
  code: string;
  accountNo: string;
  exchange: RelayExchange;
  side: OrderSide;
  orderType: OrderType;
  /** `orderType:"C"` 일 때 필수. */
  orgOrderNo?: string;
  qty: number;
  price: number;
};

/**
 * DMA 주문의 수명주기 상태 (`dma_orders.status`).
 *
 * `"modified"` 는 **원주문 행 전용 종결 상태**다 — 잔량이 정정확인(M)으로 새 주문번호에 옮겨가
 * 마지막 이동으로 닫힌 행(quick-260923-m23). 새 정정 행은 쓰지 않는다. 통보에서 직접 오지 않고
 * relay store 가 `filled_qty + modified_qty >= qty` 에서 파생한다.
 */
export type DmaOrderStatus =
  | "requested"
  | "accepted"
  | "rejected"
  | "filled"
  | "partially_filled"
  | "cancelled"
  | "timeout"
  | "modified";

/**
 * Phase 15 의 `POST /api/orders` 응답 (server → webapp).
 *
 * ⚠️ **D-02 로 대체됐다** — 같은 내용이 `RelayOrderResultMsg` 로 wss 를 통해 온다.
 *    16-16 에서 라우트와 함께 제거된다. **새 코드는 참조하지 않는다.**
 *
 * 첫 `OrderResp(51)` 까지 최대 5초 대기한 결과다. 5초를 넘기면 `status:"timeout"` 으로
 * 응답한다 — **"실패"가 아니다**. 주문이 이미 나갔을 수 있으므로 UI 는 미체결 목록 확인을
 * 안내한다 (UI-SPEC §주문 CTA · 결과).
 */
export type CreateOrderResponse = {
  /** 주문번호. 접수 전 거부·타임아웃이면 "". */
  orderNo: string;
  /** 결과코드 (0=성공, 그 외=거부코드). */
  resultCode: number;
  message: string;
  status: DmaOrderStatus;
};
