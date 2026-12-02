/**
 * Phase 15 Plan 02 — RELAY-01. DMA `Envelope.msg_type` 상수 단일 정본 + 수신 화이트리스트.
 * Phase 16 Plan 04 — TRADE-03. 상따/VI 전략 14종(요청 7 · 응답 7) 확장.
 *
 * relay 가 실제로 주고받는 메시지 번호만 명시 상수 객체로 둔다. 생성 코드의
 * `MsgType` enum 을 재export 하지 않는 이유는 두 가지다 — ① enum 전체(47종)에는
 * 거래원·종목마스터·NXT 상따 등 relay 가 다루지 않는 값이 섞여 있어 화이트리스트로
 * 쓸 수 없고, ② "이 phase 가 무엇을 처리하는가"가 코드 한 곳에서 눈으로 읽혀야 한다.
 * 값이 생성 코드와 어긋나면 `__tests__/codec.test.ts` 의 대조 테스트가 즉시 깨진다.
 *
 * 결정 근거:
 *   D-30  루트는 `Envelope` 하나이고 `msg_type` 으로 분기한다.
 *   D-31  알 수 없는 번호는 파싱 시도 없이 드롭한다 — `INBOUND_MSG_TYPES` 가 그 관문이다.
 *   D-33  58/59(quote_state) · 66/67(account_state) · 69/71(trade_tape) 은 Envelope 슬롯
 *         **하나를** 공유한다. 스냅샷/증분 구분은 msg_type(과 본문 `is_snapshot`)이다.
 *         16-04 에서 72/73(`vi_order_list`)이 같은 규약으로 합류한다.
 *   D-01  상따/VI 전략 메시지를 relay 가 중계한다 — 아래 「유입 집합」이 그 대가다.
 *
 * 화이트리스트 확장의 대가 (PC-12 — 필터를 완화할 때는 유입 집합을 먼저 센다):
 *   16-04 에서 `INBOUND_MSG_TYPES` 에 **56 · 60 · 61 · 64 · 65 · 72 · 73** 7종을 새로 넣는다.
 *   지금까지 `drop("unknown-msg-type")` 으로 조용히 떨어지던 이 7종이 이제 파서까지 도달한다.
 *   그래서 7종은 **전부** `SubscriptionHub.#onFrame` 에 명시 `case` 를 갖고(16-06), 파싱 실패는
 *   `envelope.ts` 의 `drop`/`dropField` 가 사유·카운터를 남긴다. `default:` 로 조용히 사라지는
 *   프레임은 확장 후에도 여전히 0이다.
 *
 *   17-03 이 신규 푸시 3종 **76 `RateCrossAlert` · 77 `QueuedWindowState` · 78
 *   `RateCrossSnapshot`** 을 더한다. 셋의 하류 처리 책임은 이렇다 — 각각 `envelope.ts` 의
 *   전용 파서(`parseRateCrossAlert`/`parseQueuedWindowState`/`parseRateCrossSnapshot`)를 갖고,
 *   `SubscriptionHub.#onFrame` 에 **명시 `case`** 를 가지며, 그 case 가 **사용자별 세션 캐시**
 *   (76/78 = above 집합, 77 = 최신 창 상태 1건)에 넣은 뒤 Ready 세션에만 팬아웃한다. 76 은
 *   요청 짝 없는 Broadcast 라 **로그인 전 연결에도** 오므로 Ready 이전 프레임은 캐시만 하고
 *   팬아웃하지 않는다(T-17-07). 화이트리스트와 명시 case 는 **언제나 같은 커밋**에서 자란다.
 *
 *   19-09 가 관찰자(기록 전용) 응답 2종 **79 `ObserverLoginResp` · 80 `JournalBatch`** 를 더한다(25종 —
 *   gh-trade Phase 23 계약 8285a265). 둘의 하류 책임은 **관찰자 코덱**(`journal/codec.ts` 의
 *   `createJournalCodec` → `envelope.ts` 의 `parseObserverLoginResp`/`parseJournalBatch`)이다 — 관찰자 전용
 *   소켓 하나(`JournalObserver`)에만 온다. 게이트웨이는 둘을 **요청 연결에만 Notice** 로 보내므로 사용자
 *   세션에 올 일이 없지만, 오면 `SubscriptionHub.#onFrame` 의 **명시 `case`** 가 warn 후 무시한다
 *   (`default:` 로 떨어져 `unhandledFrameCount()` 를 올리지 않는다). 요청 **5 `ObserverLoginReq`** 는 C→S 라
 *   화이트리스트에 넣지 않는다.
 *
 *   25-06 이 잔량진행률 푸시 **83 `QueueProgress`** 를 더한다(26종 — gh-trade Phase 25 G1 · fbs 5f49cfa5).
 *   하류 책임은 이렇다 — 파서는 `envelope.ts` 의 `parseQueueProgress` 이고, `SubscriptionHub.#onFrame` 에
 *   **명시 `case`** 가 있다. 그 case 가 **세션 허용 계좌**(`HubSession.allowedAccounts`)로 항목을 거르고
 *   주문자(`dma_user_id`)를 지운 뒤 (isin, exchange) 키로 **전량 교체** 캐시하고, Ready 세션에만
 *   브라우저 `{t:"unf.progress"}` 로 팬아웃한다. 83 은 **Broadcast** 이고 계좌를 선언한 세션(relay 사용자
 *   세션 포함 — UpdateAccountNoReq 선언 ∩ users.toml 허용)과 그 종목을 시세 구독한 세션에 오므로
 *   (gh-trade D-19), 시세만 구독한 세션에는 **남의 계좌 항목**이 실린다 — 계좌 필터가 핵심 방어선이다.
 *   화이트리스트와 명시 case 는 **같은 커밋**이다(PC-12).
 *
 *   27-01 이 사용자 설정 응답 **84 `UserSettingsResp`** 를 더한다(27종 — gh-trade Phase 28 · fbs 2404509b).
 *   하류 책임은 이렇다 — 파서는 `envelope.ts` 의 `parseUserSettings` 이고, `SubscriptionHub.#onFrame` 에
 *   **명시 `case`** 가 있다. 그 case 가 **사용자별 캐시**(최신 1건 — 77 동형)에 늘 넣고 Ready 세션에만
 *   브라우저 `{t:"user.settings"}` 로 팬아웃한다. 84 는 LoginResp → 77 → 84 순으로 **계좌 선언 전**(Ready 전)
 *   에 오므로 Ready 게이트로 버리면 안 된다(캐시만). quote 연결로 오면 `#onFeedFrame` 의 명시 warn case 다.
 *   요청 **41 · 42 · 43** 은 C→S 라 화이트리스트에 넣지 않는다. 화이트리스트와 명시 case 는 **같은 커밋**이다.
 *
 *   28-01 이 상한가 특징 푸시 **85 `LimitFeature`** 를 더한다(28종 — gh-trade Phase 27 · fbs 2404509b ·
 *   Envelope 슬롯 90). 27-01 이 넣어 둔 debug 드롭을 되돌린다. 하류 책임은 이렇다 — 파서는 `envelope.ts`
 *   의 `parseLimitFeature` 이고, `SubscriptionHub.#onFeedFrame`(quote 관찰자 연결)에 **명시 `case`** 가 있다.
 *   그 case 가 (isin, exchange) **키별 마지막 1프레임 캐시**에 넣고 `"market"` 이벤트(`full: true, price: false`)
 *   로 그 키를 **FULL 로 잡은 브라우저 소켓에만** `{t:"limit.feature"}` 로 팬아웃한다(price 소켓 금지 — 접힌
 *   카드는 85 를 받지 않는다). 85 는 계좌 · 주문자가 없는 **공개 시세 파생값**이다. 사용자 세션으로 오면
 *   `#onFrame` 의 **명시 warn case** 다(사용자 세션은 종목을 구독하지 않는다 — Phase 26 D-08).
 *   화이트리스트와 명시 case 는 **같은 커밋**이다(PC-12).
 *
 *   29-02 가 admin 관리 응답 2종 **86 `AdminCommandResp`** · **87 `AdminUsersSnapshot`** 을 더한다(30종 —
 *   gh-trade Phase 29 · fbs 92cdfbff · blob 03fc8cbe · Envelope 슬롯 94/96). 하류 책임은 **admin 연결 전용
 *   파서**(`envelope.ts` 의 `parseAdminCommandResp`/`parseAdminUsersSnapshot`)다 — role 2 관찰자 연결(admin)
 *   하나에만 온다(86 = 요청 연결에만 · 87 = 변경 뒤 · op 5 뒤). 사용자 세션 · quote 연결로 오면
 *   `SubscriptionHub.#onFrame` · `#onFeedFrame` 의 **명시 warn case** 가 버린다(`unhandledFrameCount()` 불변).
 *   요청 **44 `AdminCommandReq`** 는 C→S 라 화이트리스트에 넣지 않는다. 화이트리스트와 명시 case 는
 *   **같은 커밋**이다(PC-12).
 *
 *   35-16 이 **94 `LaunchPlanSnapshot`** 을 더한다(31종 — gh-trade 43 · fbs f156cb6f · Envelope 슬롯 vtable 112 ·
 *   인박스 261028-launch-plan-contract). 하류 책임은 admin 연결 전용 파서 `parseLaunchPlanSnapshot` 이고
 *   (`AdminConn` 이 request_id 로 비행 중 op 9 와 짝짓는다), 사용자 세션 · quote 연결로 오면 86/87 과 같은
 *   **명시 warn case** 가 버린다. 화이트리스트와 명시 case 는 **같은 커밋**이다(PC-12).
 *
 *   quick-261104-nxs 가 **95 `AccumPriceBatch`** 를 더한다(32종 — gh-trade quick-261104-k9l · fbs 4695bd48 · Envelope 슬롯
 *   vtable 114 · 인박스 261104-accum-price-batch-buckets). 하류 책임은 이렇다 — 파서는 `envelope.ts` 의 `parseAccumPriceBatch`
 *   이고, `SubscriptionHub.#onFeedFrame`(quote 관찰자 연결)에 **명시 `case`** 가 있다. 그 case 가 **전역 isin 캐시**(병합 ·
 *   ready 마다 비움)에 넣고 `"accumPrices"` 이벤트로 **인증된 브라우저 소켓 전부**에 `{t:"accum.prices"}` 로 흘린다. 95 는
 *   88 과 같은 접속 연결 전부로도 오므로 사용자 세션(`#onFrame`)에도 오는데, 거기서는 **명시 `case`** 로 받아 debug 후
 *   무시한다 — 원천을 둘로 만들지 않는다(`unhandledFrameCount()` 불변). 화이트리스트와 명시 case 는 **같은 커밋**이다(PC-12).
 *
 *   quick-260923-cqj 가 **57 `SymbolMasterResp`** 를 더한다(23종). 당일 신규상장 종목은 Supabase
 *   `stocks` 에 아직 없어서(KRX 가 전 영업일 데이터를 다음 영업일 08:00 에 공개한다) 이름을 못
 *   풀었다. 57 은 그 미스를 채우는 **보조 이름 원천**이다. 하류 책임은 이렇다 — 파서는 `envelope.ts`
 *   의 `parseSymbolMasterFrame` 이고, `SubscriptionHub.#onFrame` 에 **명시 `case`** 가 있다. 그 case
 *   는 파싱 결과를 `GatewaySymbolMaster`(`store/gateway-symbols.ts`)에 넘기고, 조립은 **요청 세션
 *   userId 의 프레임만** 한다. 57 은 **브라우저로 흘리지 않는다** — 공개 마스터이고 relay 가 이름을
 *   푸는 데만 쓴다.
 *
 * 하지 않는 것:  ← **이 목록이 `OUT_OF_SCOPE_INBOUND_MSG_TYPES` 의 정본이다.**
 *   - 74/75 (MemberStatsResp/Push — 거래원) 는 본 phase 범위 밖이라 넣지 않는다.
 *     화이트리스트에 없으면 수신 시 드롭되며, 그것이 의도된 동작이다.
 *   - 27/57 은 quick-260923-cqj 부터 **보조 이름 원천**으로 받는다 — 정본은 여전히 Supabase
 *     `stocks` 다. 그래서 이 목록에서 빠졌다(위 「유입 집합」 참조).
 *   - 20 (`GetLimitChaserReq` 단건 조회) 은 24 목록 조회로 갈음한다 — 왕복이 하나면 충분하다.
 *   - 26/68 (Reconcile) · 30/31/70 (NXT 전용 상따) 도 v1 범위 밖이다.
 *   - 39/81/82 사용자 세션 전략 이벤트 경로(백필 · 푸시)는 쓰지 않는다 — 전략 이벤트 정본은 관찰자 80
 *     경로다(Phase 25 CONTEXT 재량 · Deferred). 81/82 는 호가를 구독한 세션에 Notice 로 쏟아지므로
 *     debug 드롭이다(RESEARCH Pitfall 5). 83 `QueueProgress` 는 25-06 부터 `INBOUND_MSG_TYPES` · hub 명시
 *     case 로 받는다(위 「유입 집합」 참조) — 이 목록에 없다.
 *     85 `LimitFeature` 는 28-01 부터 `INBOUND_MSG_TYPES` · hub 명시 case 로 받는다(위 「유입 집합」).
 *   - 96 `LimitChaserAlert`(gh-trade Phase 52 · S→C Broadcast — 상따 취소 · 매도 임박 표시)는 상따
 *     전략을 가진 사용자 세션에 0.5초마다 · 5초마다 전체로 온다. 인박스 노트의 「관찰자 연결에는
 *     안 온다」 는 맞지만, relay 는 lc.set · vi.set 을 **그 사용자 세션**으로 보내므로 실제로 받는다.
 *     웹은 아직 쓰지 않고(상따 임박 표시는 gh-trade 클라 전용), 정체불명 WARNING 으로 쌓으면 진짜
 *     이상 신호가 묻히므로 debug 드롭이다(quick-261202-sa7).
 *
 *   ★ **이 목록이 바뀌면 아래 `OUT_OF_SCOPE_INBOUND_MSG_TYPES` 도 같이 바꾼다.** 주석과 상수가
 *     어긋나면 로그 레벨이 조용히 틀어지고, 그 틀어짐은 「경고가 안 뜬다」로만 드러나
 *     아무도 눈치채지 못한다. 서로를 가리키게 두는 것이 유일한 방어다.
 *
 *   ★ 그 상수에는 **응답 대역(S→C)만** 담는다. 위 목록의 요청 번호(20 · 26 · 30 · 31)는
 *     **C→S** 라, 수신 경로로 들어오는 것 자체가 이상 신호다 — 아래 `INBOUND_MSG_TYPES`
 *     주석이 이미 못박아 둔 규율이고, 그 번호까지 debug 로 내리면 이번 강등이 없애려던
 *     실명(失明)을 새로 만든다. 27 은 relay 가 **보내는** C→S 요청이라 역시 수신 대역에 넣지
 *     않는다(수신 경로로 되돌아오면 정체불명과 같은 warn 이다).
 */

/**
 * relay 가 사용하는 `msg_type` 값. 생성 코드 `stock-dma/msg-type.ts` 의 부분집합이다.
 *
 * 요청(C→S)은 1~44, 응답/푸시(S→C)는 50~87 대역이다.
 */
export const MSG = {
  // --- 요청 (relay → 게이트웨이) ---
  /** 로그인. 세션 수립의 첫 프레임. */
  LoginReq: 1,
  /** 직접 주문 (신규/취소). D-25 게이트 뒤 plan 소관. */
  DirectOrderReq: 2,
  /** 계좌번호 선언. D-25 게이트 뒤 plan 소관. */
  UpdateAccountNoReq: 3,
  /** 30초 주기 핑. */
  LivePing: 4,
  /** 관찰자(기록 전용) 로그인 (`observer_login_req` 슬롯). 관찰자 연결 전용 · gh-radar 19 D-09. 응답은 79. */
  ObserverLoginReq: 5,
  /** 상따 설정 upsert/삭제 (`set_limit_chaser` 슬롯, 33필드). 응답은 60 에코. */
  SetLimitChaserReq: 10,
  /** VI 발동 감시 설정 (`set_vi_trigger` 슬롯, 6필드 — 말미 min_mcap_eok). 응답은 61 에코. */
  SetVITriggerReq: 11,
  /** 전략 일괄/단건 비활성화 (`disable_strategies_req` 슬롯). 응답은 60/61 에코 뒤 65. */
  DisableStrategiesReq: 14,
  /** VI 전략 조회. **요청 본문 없음** — 서버가 `get_strategy_req` 를 파싱하되 무시한다. */
  GetVITriggerReq: 21,
  /** 상따 목록 조회. **요청 테이블 자체가 없다 — 빈 Envelope**. 응답은 64. */
  GetLimitChaserListReq: 24,
  /** 계좌 상태 조회. D-25 게이트 뒤 plan 소관. */
  GetAccountStateReq: 25,
  /** 종목마스터 전량 요청 — 요청 테이블 없음, 로그인 세션 필수, 같은 연결 60초 내 재요청은 게이트웨이가 응답 없이 흡수. */
  GetSymbolMasterReq: 27,
  /** 호가 스냅샷 조회. */
  GetQuoteReq: 28,
  /** 호가 구독/해제. */
  SubscribeQuoteReq: 29,
  /** 체결 테이프 스냅샷 조회. */
  GetTradeTapeReq: 32,
  /** VI 주문 확인 체크 on/off (`confirm_vi_order_req` 슬롯). 반영되면 73 푸시로만 돌아온다. */
  ConfirmVIOrderReq: 33,
  /** VI 주문 목록 조회. **요청 테이블 없음 — 빈 Envelope**. 응답은 72. */
  GetVIOrderListReq: 34,
  /** 상따 **매도** 진입 확인 래치 수동 점등(토글). 본문 `get_strategy_req{key}` 재사용. 응답은 60 에코, 실패는 54 WARN. */
  ArmSellLatchReq: 36,
  /** 상따 **취소** 진입 확인 래치 수동 점등(토글). 본문 `get_strategy_req{key}` 재사용. 응답은 60 에코, 실패는 54 WARN. */
  ArmCancelLatchReq: 37,
  // 38 = 구 ArmBuyLatchReq — gh-trade Phase 24 D-25 로 폐기 · 번호 봉인, 재사용 금지.
  //      서버는 수신 시 ERROR 로 거부한다(§9-2 ⑥). relay 는 이 번호를 조립할 수 없다(키 없음).
  //      생성 enum `MsgType` 에는 번호 봉인 기록으로 남는다.
  /**
   * 자동매도 바로시작 1 / 중지 2 (`auto_sell_command_req` 슬롯 86 · C→S · Phase 27 — gh-trade 2404509b).
   * 성공 = 60 에코, 실패 = 54 ERROR `src="AutoSellCommand"`(isin 동반).
   */
  AutoSellCommandReq: 41,
  /** 사용자 설정 11값 **전체 교체** (`user_settings` 슬롯 88 · C→S · Phase 27). 성공 = 84 브로드캐스트, 실패 = 54 ERROR `src="SetUserSettings"`. */
  SetUserSettingsReq: 42,
  /** 사용자 설정 조회. **요청 테이블 없음 — 빈 Envelope** (C→S · Phase 27). 응답은 84. */
  GetUserSettingsReq: 43,
  /**
   * admin 유저 · 계좌 관리 명령 (`admin_command_req` 슬롯 92 · C→S · Phase 29 — gh-trade 92cdfbff).
   * **admin 연결(role 2) 전용** — op 1 UpsertUser · 2 DeleteUser · 3 SetAccount · 4 RemoveAccount · 5 ListUsers.
   * `request_id` 는 86 에 에코된다.
   */
  AdminCommandReq: 44,

  // --- 응답 · 푸시 (게이트웨이 → relay) ---
  /** 로그인 응답. */
  LoginResp: 50,
  /** 주문 통보 (접수/체결/취소확인/거부). */
  OrderResp: 51,
  /** 주문 확인. */
  OrderConfirm: 52,
  /** 체결 통보. */
  TradeExecution: 53,
  /** 서버 통지 — 해석 없이 브라우저로 흘린다 (D-36). */
  ServerMessage: 54,
  /** 계좌번호 선언 응답. */
  UpdateAccountNoResp: 55,
  /** VI 발주 통보 (`vi_order_notice` 슬롯). **Notice** — 발주 세션의 전 연결. */
  VIOrderNotice: 56,
  /** 종목마스터 분할 응답 (`symbol_master` 슬롯) — 요청 연결에만 Notice, 500종목/프레임, is_last 로 완료. */
  SymbolMasterResp: 57,
  /** 호가 스냅샷 응답 (`quote_state` 슬롯, is_snapshot=true). */
  GetQuoteResp: 58,
  /** 호가 증분 푸시 (`quote_state` 슬롯, is_snapshot=false). */
  QuoteUpdate: 59,
  /**
   * 상따 에코 (`set_limit_chaser` 슬롯).
   * **Set 에코는 Notice**(`SendToSession` 2인자), 300ms 런타임 푸시만 Broadcast 다.
   */
  SetLimitChaserResp: 60,
  /**
   * VI 에코 (`set_vi_trigger` 슬롯).
   * **Set 에코는 Notice**, 15:40 서버 자동중지 푸시만 Broadcast 다(드롭 가능 — Pitfall 19).
   */
  SetVITriggerResp: 61,
  /** 상따 목록 응답 (`limit_chaser_list` 슬롯). Notice — **요청 연결에만** 온다. */
  GetLimitChaserListResp: 64,
  /**
   * 전략 비활성화 집계 (`disable_strategies_resp` 슬롯). Notice — **요청 연결에만**.
   * 60/61 에코가 **먼저** 나간 뒤라 웹은 이것을 「완료 신호」로만 쓴다.
   */
  DisableStrategiesResp: 65,
  /** 계좌 상태 스냅샷 (`account_state` 슬롯). */
  GetAccountStateResp: 66,
  /** 계좌 상태 증분 (`account_state` 슬롯). */
  AccountStateDelta: 67,
  /** 체결 테이프 스냅샷 (`trade_tape` 슬롯, is_snapshot=true). */
  TradeTapeResp: 69,
  /** 체결 테이프 증분 (`trade_tape` 슬롯, is_snapshot=false). */
  TradeTapePush: 71,
  /** VI 주문 목록 스냅샷 (`vi_order_list` 슬롯, is_snapshot=true). Notice — **요청 연결에만**. */
  GetVIOrderListResp: 72,
  /** VI 주문 목록 증분 (`vi_order_list` 슬롯, is_snapshot=false). **Notice** — 세션 전 연결. */
  VIOrderListPush: 73,
  /**
   * 등락률 돌파 알림 단건 (`rate_cross_alert` 슬롯). **Broadcast — 로그인 전 연결에도 온다.**
   * 요청 짝이 없고 snapshot 플래그도 없다.
   */
  RateCrossAlert: 76,
  /** 예약/장전/시간외종가 발주 창 상태 (`queued_window_state` 슬롯). 로그인 직후 1프레임 + 창 마스크 전이마다 Notice. */
  QueuedWindowState: 77,
  /** 등락률 돌파 above 집합 전량 (`rate_cross_snapshot` 슬롯). **로그인 성공 직후 그 연결에만** Notice 1프레임(빈 벡터 포함). */
  RateCrossSnapshot: 78,
  /** 관찰자 로그인 응답 (`observer_login_resp` 슬롯). 관찰자 연결 전용 · gh-radar 19 D-09 — 요청 연결에만 Notice. */
  ObserverLoginResp: 79,
  /** 주문 저널 배치 (`journal_batch` 슬롯). 관찰자 연결 전용 · gh-radar 19 D-09 — 관찰자 연결에만 Notice + 펌프 스로틀. */
  JournalBatch: 80,
  /**
   * 잔량진행률 (`queue_progress` 슬롯 · Phase 25). **Broadcast** · (isin, exchange) 당 1초 스로틀 ·
   * 그 종목 · 거래소 대기 주문 **전량**(빈 벡터 = 전부 사라짐). 수신 = 계좌를 선언한 세션 + 그 종목을
   * 시세 구독한 세션(gh-trade D-19) — 남의 계좌 항목이 실릴 수 있어 **계좌 필터는 hub** 가 한다.
   */
  QueueProgress: 83,
  /**
   * 사용자 설정 (`user_settings` 슬롯 88 — 42 와 공유 · Phase 27). 로그인 직후 77 뒤 1프레임 ·
   * 43 응답 · 42 성공 뒤 같은 사용자 전 세션 브로드캐스트. `present` 는 이 응답 전용.
   */
  UserSettingsResp: 84,
  /**
   * 상한가 특징 (`limit_feature` 슬롯 90 · Phase 28 — gh-trade Phase 27 · fbs 2404509b). **S→C Broadcast** ·
   * (isin, exchange) 당 **1초 스로틀** · 값이 바뀐(dirty) 키만 · 그 키를 **FULL 구독**한 연결에만 온다
   * (quote 관찰자 연결 포함). 요청 짝 없음 — 새 구독에 재송신하지 않으므로 hub 가 키별 마지막 1프레임을 캐시한다.
   */
  LimitFeature: 85,
  /**
   * admin 명령 응답 (`admin_command_resp` 슬롯 94 · Phase 29). **요청 연결에만** Notice ·
   * `request_id` 에코 · 분기는 `code`(0~12), `message` 는 화면 표시용 한국어.
   */
  AdminCommandResp: 86,
  /**
   * users.toml 전체 스냅샷 (`admin_users_snapshot` 슬롯 96 · Phase 29). **비밀번호 없음** ·
   * 실제 변경 뒤(86 다음) · op 5 뒤 1프레임. **`request_id` 없음** — 86 직후 같은 연결 순서로 짝짓는다.
   */
  AdminUsersSnapshot: 87,
  /**
   * 발사 계획 스냅샷 (`launch_plan_snapshot` Envelope 슬롯 vtable 112 · Phase 35-16 — gh-trade 43 · fbs f156cb6f).
   * **요청 연결(admin)에만** Notice · `request_id` 에코 · op 9 뒤 1프레임(86 없음) · op 8 실제 변경 뒤 86 다음 1프레임.
   */
  LaunchPlanSnapshot: 94,
  /**
   * 매집 현재가 묶음 (`accum_price_batch` Envelope 슬롯 vtable 114 · quick-261104-nxs — gh-trade quick-261104-k9l ·
   * fbs 4695bd48). 정기 묶음 = 300ms 마다 직전 송신 뒤 값이 바뀐 매집 감시 종목만 **Broadcast**(quote 관찰자도 받는다),
   * 로그인 스냅샷 = 로그인 89 뒤 그 연결에만 `is_snapshot` Notice · 512개씩 여러 프레임. relay 원천은 **quote 연결 하나**다.
   */
  AccumPriceBatch: 95,
} as const;

/** `MSG` 의 값 유니온. */
export type MsgTypeValue = (typeof MSG)[keyof typeof MSG];

/**
 * 수신 허용 목록 (D-31). 여기에 없는 `msg_type` 은 파싱 시도 없이 드롭한다.
 *
 * JS 런타임에 FlatBuffers Verifier 가 없어 잘린 버퍼가 예외 없이 깨진 값을 반환하므로,
 * "알려진 번호인가"가 구조 레벨의 실질 방어선이다. 요청 계열(1~38)이 수신 경로로
 * 들어오는 것 자체가 이상 신호이므로 응답 대역만 담는다.
 *
 * 16-04 에서 56/60/61/64/65/72/73 을 더해 **19종**이 됐다. 파일 상단 「유입 집합」 주석이
 * 이 7종의 하류 처리 책임을 명시한다 — 넓힌 만큼 명시 `case` 로 받는 것이 조건이다.
 *
 * ★ 17-03 이 76·77·78 을 더해 **22종**이 됐다. quick-260923-cqj 가 57 을 더해 **23종**, 19-09 가 관찰자
 *   응답 79·80 을 더해 **25종**, 25-06 이 잔량진행률 83 을 더해 **26종**, 27-01 이 사용자 설정 84 를
 *   더해 **27종**, 28-01 이 상한가 특징 85 를 더해 **28종**, 29-02 가 admin 응답 86·87 을 더해
 *   **30종**, 35-16 이 발사 계획 스냅샷 94 를 더해 **31종**, quick-261104-nxs 가 매집 현재가 묶음 95 를 더해
 *   **32종**이다. 이 집합은
 *   `SubscriptionHub.#onFrame` 의 명시 `case` 와 **한 커밋에서만** 함께 자란다 — 번호 하나를
 *   먼저 넣고 case 를 다음 커밋으로 미루면 그 사이의 빌드에서 프레임이 `default:` 로 조용히
 *   떨어져 「조용히 사라지는 프레임 0」(PC-12) 불변식이 깨진다.
 */
export const INBOUND_MSG_TYPES: ReadonlySet<number> = new Set<number>([
  MSG.LoginResp,
  MSG.OrderResp,
  MSG.OrderConfirm,
  MSG.TradeExecution,
  MSG.ServerMessage,
  MSG.UpdateAccountNoResp,
  MSG.VIOrderNotice,
  MSG.SymbolMasterResp,
  MSG.GetQuoteResp,
  MSG.QuoteUpdate,
  MSG.SetLimitChaserResp,
  MSG.SetVITriggerResp,
  MSG.GetLimitChaserListResp,
  MSG.DisableStrategiesResp,
  MSG.GetAccountStateResp,
  MSG.AccountStateDelta,
  MSG.TradeTapeResp,
  MSG.TradeTapePush,
  MSG.GetVIOrderListResp,
  MSG.VIOrderListPush,
  MSG.RateCrossAlert,
  MSG.QueuedWindowState,
  MSG.RateCrossSnapshot,
  MSG.ObserverLoginResp,
  MSG.JournalBatch,
  MSG.QueueProgress,
  MSG.UserSettingsResp,
  MSG.LimitFeature,
  MSG.AdminCommandResp,
  MSG.AdminUsersSnapshot,
  MSG.LaunchPlanSnapshot,
  MSG.AccumPriceBatch,
]);

/**
 * 「범위 밖인 줄 알면서 받는」 유입 번호 (quick-260910-jce).
 *
 * `INBOUND_MSG_TYPES` 에 없다는 점에서는 정체불명 번호와 같지만, **왜 없는지를 우리가
 * 알고 있다**는 점이 다르다(위 「하지 않는 것」). 게이트웨이는 74/75(MemberStats)를
 * 25~55초마다 밀어 넣으므로, 이것을 정체불명과 같은 WARNING 으로 쌓으면 진짜 이상 신호가
 * 그 사이에 묻힌다. 드롭 자체는 설계대로 옳다 — 틀린 것은 로그 레벨 하나였다.
 *
 * 원소는 **응답 대역 7종뿐**이다(생성 코드 `stock-dma/msg-type.ts` 의 enum 이름을 인용한다.
 * 리터럴을 지어내지 않는다). 57 `SymbolMasterResp` 는 quick-260923-cqj 에서 `INBOUND_MSG_TYPES`
 * 로 옮겨 갔다:
 *   - `ReconcileAccountStateResp` = 68
 *   - `SetLimitChaserNXTResp` = 70
 *   - `MemberStatsResp` = 74
 *   - `MemberStatsPush` = 75
 *   - `StrategyEventsResp` = 81 (Phase 25 — 전략 이벤트 정본은 관찰자 80 경로)
 *   - `StrategyEventPush` = 82 (Phase 25 — 같은 이유 · 호가 구독 세션에 Notice 로 쏟아진다)
 *   - `LimitChaserAlert` = 96 (quick-261202-sa7 — 상따 전략 세션 Broadcast · 웹 미사용)
 *
 * 85 `LimitFeature` 는 28-01 에서 `INBOUND_MSG_TYPES` 로 옮겨 갔다(27-01 의 debug 드롭을 되돌림).
 *
 * 요청 대역(20 · 26 · 30 · 31)은 **의도적으로 뺐다** — 위 주석의 ★ 참조.
 */
export const OUT_OF_SCOPE_INBOUND_MSG_TYPES: ReadonlySet<number> = new Set<number>([
  68, 70, 74, 75, 81, 82, 96,
]);
