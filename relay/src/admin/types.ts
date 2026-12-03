/**
 * Phase 29 Plan 02 — ADMIN-04/05. gh-trade admin 관리 와이어(44 · 86 · 87)의 relay 쪽 값 · 타입 정본.
 *
 * 계약: gh-trade Phase 29 D-04~D-09 · `.fbs` 확정 커밋 92cdfbff · `server/src/protocol/StockDMA.fbs`
 * blob 03fc8cbe(안정 식별자 — 병합 방식에 따라 커밋 해시는 달라져도 blob 은 같다).
 *
 * - admin 연결은 같은 관찰자 비밀로 **role 2** 를 연다(`ObserverLoginReq` 5). 어떤 Session 에도 붙지 않고
 *   4(LivePing) · 44 만 처리한다. 79 는 role 2 · accounts 빈 벡터 · journal_epoch "" · 78/80 없음.
 * - **코드 분기는 `code` 로, `message` 는 화면 표시용 한국어 그대로**(D-23 ④). message 문구를 파싱하지 않는다.
 * - 계좌번호는 서버 정규화값(NormalizeAccountNo) 그대로 둔다 — relay 가 재정규화하지 않는다(journal/access.ts Pitfall 7).
 * - 교보 서버 계좌는 `branchNo` · `traderId` 가 **빈 문자열**이다(D-23 ③) — 빈 값을 채우거나 거르지 않는다.
 * - 비밀번호는 44 의 op 1 요청에만 실리고 86/87 어디에도 없다. 로그 인자로 넘기지 않는다.
 */
import type { LaunchPlanProfile } from "@gh-radar/shared";

/** admin 관찰자 역할 번호 (`ObserverLoginReq.role` / `ObserverLoginResp.role`). 0 = journal · 1 = quote · 2 = admin. */
export const ADMIN_ROLE = 2;

/**
 * 44 `AdminCommandReq.op`.
 * - 1 UpsertUser — 신규 = 비밀번호 + 첫 계좌 필수 · 기존 = 비밀번호만(빈 값 = 유지, account 무시)
 * - 2 DeleteUser — BUSY 검사 뒤 붙은 연결에 54 INFO 후 종료
 * - 3 SetAccount — 추가 또는 같은 account_no 갱신(branch/trader 변경은 BUSY 면 9)
 * - 4 RemoveAccount — account_no 만 · 멱등 아님(없는 계좌 = 8) · 마지막 계좌 = 12
 * - 5 ListUsers — 87 만 돌아온다
 * - 6 SetAccountBudget — account_no + budget_krw(원 · 0 = 해제) · 같은 서버 그 계좌의 모든 유저 행 · user_id · password 는
 *   읽지 않는다 · BUSY 없음(gh-trade 41 · 인박스 261027-account-budget). 구 서버는 code 1(BAD_OP).
 * - 7 SetAccountFee — fee_ppm · sell_tax_ppm 두 값을 한 번에(0,0 = 해제) · 범위 밖은 code 1(gh-trade 41 · 인박스 261027-account-pnl)
 * - 8 SetLaunchPlan — launch_profile("Q16"|"N") · launch_market("K"|"Q") · launch_offsets_us(µs [int]) 한 칸 저장 ·
 *   실제 변경이면 86 뒤 94 1프레임 · 같은 값 = code 0 「변경 없음」(94 없음) · users_rev 와 무관(87 없음) · 구 서버 = code 1
 * - 9 GetLaunchPlan — request_id 만 읽는다 · **94 1프레임만**(86 없음 — op 5 → 87 선례) · 구 서버 = 86 code 1 「알 수 없는 명령입니다」
 *   (gh-trade 43 · fbs f156cb6f · 인박스 docs/inbox/from-gh-trade/261028-launch-plan-contract.md)
 * - 10 SetLaunchTailProbe — launch_profile("Q16"|"N") + 말미 append launch_tail_probe_count · launch_tail_probe_step_us ·
 *   실제 변경이면 86 뒤 94 · 같은 값 = code 0 「변경 없음」(94 없음) · users_rev 무관(87 없음) · 범위 밖 · 구 서버 = code 1
 *   (quick-261107-l7w · gh-trade-70 합의 · **와이어 조립은 후속 quick** — `LaunchTailProbeWire` 체크리스트)
 * - 11 AdjustAccountBudget — 다른 서버 체결 증감 전달 · users_rev 무관 · 87 없음 · 구 서버 = code 1
 *   (Phase 45 · gh-trade 53 · fbs b80f3117 · 인박스 docs/inbox/from-gh-trade/261203-budget-sync-op11.md)
 */
export const ADMIN_OP = {
  UpsertUser: 1,
  DeleteUser: 2,
  SetAccount: 3,
  RemoveAccount: 4,
  ListUsers: 5,
  SetAccountBudget: 6,
  SetAccountFee: 7,
  SetLaunchPlan: 8,
  GetLaunchPlan: 9,
  SetLaunchTailProbe: 10,
  AdjustAccountBudget: 11,
} as const;

/** `ADMIN_OP` 값 유니온. */
export type AdminOp = (typeof ADMIN_OP)[keyof typeof ADMIN_OP];

/** 86 `AdminCommandResp.code` (D-05). 분기는 이 값으로만 한다. */
export const ADMIN_CODE = {
  Ok: 0,
  BadOp: 1,
  BadUserId: 2,
  BadPassword: 3,
  NoSuchUser: 4,
  BadAccountNo: 5,
  /** KB 서버만 — branch_no 5자 · trader_id 6자 위반. */
  BadBranchTrader: 6,
  AccountConflict: 7,
  NoSuchAccount: 8,
  /** 계좌 상태(상따 · VI 슬롯 · VI 감시 · 미체결 · 예약)로만 판정 — message 에 건수 문구가 실린다. */
  Busy: 9,
  PersistFailed: 10,
  NotAdmin: 11,
  LastAccount: 12,
  /**
   * op 1 · op 3 의 주문자 IP/MAC 형식 오류(gh-trade 인박스 261010) — IP 12자리 숫자 또는 a.b.c.d · MAC 12자리 16진 위반,
   * 한쪽만 적음, NUL · 잘못된 UTF-8. 실패 칩은 서버 message 원문(D-23 ④).
   */
  BadOrderEndpoint: 13,
  /** op 11 — 그 계좌에 (출처 epoch) 위치가 없다. relay 는 「기준점 맞추기 필요」 로 멈춘다(위치 설정이 먼저). */
  BudgetSyncNoPosition: 14,
  /** op 11 — 출처 epoch 가 그 서버 자기 저널 epoch 이다. 레지스트리 오설정 — 묶음 멈춤 + 경고. */
  BudgetSyncSelfEpoch: 15,
  /** op 11 — 그 서버 저널이 열리지 않았다(자기 epoch 모름). 그 서버만 대기 후 재시도. */
  BudgetSyncNoJournal: 16,
  /** op 11 — `budget_sync_prev_seq` ≠ 서버 위치. 86 이 돌려준 현재 위치부터 다시 합산한다. */
  BudgetSyncPosMismatch: 17,
} as const;

/** `ADMIN_CODE` 값 유니온. 와이어는 ushort 라 미래 값이 올 수 있어 결과 타입은 `number` 로 받는다. */
export type AdminCode = (typeof ADMIN_CODE)[keyof typeof ADMIN_CODE];

/** 로그용 영문 이름 (gh-trade 상수명). 화면 표시는 `message` 를 쓴다. */
export const ADMIN_CODE_NAME: Readonly<Record<number, string>> = {
  0: "OK",
  1: "BAD_OP",
  2: "BAD_USER_ID",
  3: "BAD_PASSWORD",
  4: "NO_SUCH_USER",
  5: "BAD_ACCOUNT_NO",
  6: "BAD_BRANCH_TRADER",
  7: "ACCOUNT_CONFLICT",
  8: "NO_SUCH_ACCOUNT",
  9: "BUSY",
  10: "PERSIST_FAILED",
  11: "NOT_ADMIN",
  12: "LAST_ACCOUNT", // op 4 마지막 계좌 제거 · op 2 서버 마지막 사용자 삭제(사용자 0명 users.toml 은 기동 거부) — gh-trade 인박스 261007
  13: "BAD_ORDER_ENDPOINT", // op 1 · op 3 주문자 IP/MAC 형식 오류 — gh-trade 인박스 261010
  14: "BUDGET_SYNC_NO_POSITION", // op 11 위치 없음 — gh-trade 인박스 261203
  15: "BUDGET_SYNC_SELF_EPOCH", // op 11 자기 서버 epoch
  16: "BUDGET_SYNC_NO_JOURNAL", // op 11 저널 안 열림
  17: "BUDGET_SYNC_POS_MISMATCH", // op 11 위치 불일치
};

/**
 * 예수금 동기화 출처 epoch 형식 — `YYYYMMDD-` + 소문자 16진 32자(41바이트 · 서버와 같은 엄격 형식 · 인박스 261203 「epoch 형식」).
 * 형식 밖이면 서버가 code 1 로 거부하므로 relay 가 보내기 전에 막는다(`buildAdminCommandReq` RangeError).
 */
export const BUDGET_SYNC_EPOCH_RE = /^\d{8}-[0-9a-f]{32}$/;

/** 87 `AdminAccount.budget_sync` 원소 — (출처 epoch, 그 epoch 에서 마지막으로 반영한 seq). seq 는 ulong 이라 bigint 그대로. */
export interface AdminBudgetSyncPos {
  epoch: string;
  seq: bigint;
}

/** `AdminAccount` 테이블 — 44 의 `account` · 87 의 `users[].accounts[]`. */
export type AdminAccount = {
  /** 서버 정규화값 그대로(재정규화 금지). */
  accountNo: string;
  name: string;
  /** KB = 5자 · 교보 = 빈 문자열. */
  branchNo: string;
  /** KB = 6자 · 교보 = 빈 문자열. */
  traderId: string;
  priority: number;
  /**
   * 계좌별 주문자 IP(슬롯 14 · gh-trade 인박스 261010) — 서버 정규화값(12자리 숫자) 그대로 둔다(재정규화 · 검증 금지).
   * 미설정 = 빈 문자열(교보 · 구 서버 = 필드 없음 = 빈 문자열). 87 파서는 빈 값을 키로 두지 않는다.
   * 서버는 op 3 의 빈 값을 「미설정」 으로 되돌리므로 relay 는 87 값을 되싣는다(GC-02 · 29-47). 사용자 PC 식별 정보 — 로그 금지.
   */
  orderIp?: string;
  /** 계좌별 주문자 MAC(슬롯 16) — 서버 정규화값(대문자 12자리 16진) 그대로. 규칙은 `orderIp` 와 같다(둘은 함께 적거나 함께 비운다). */
  orderMac?: string;
  /**
   * 계좌 한도(원 · 슬롯 18 · Phase 36 · gh-trade 41) — **87 전용**(44 의 account 에는 싣지 않는다 — op 6 은 요청 최상위 `budgetKrw`).
   * ulong 을 `toNum` 으로 number 화. 같은 서버 같은 account_no 의 모든 유저 행이 같은 값이다. 숫자라 0 = 미설정 · 구 서버(필드 없음)
   * 도 **키를 둔다**(orderIp 의 「빈 값 = 키 없음」 규칙과 다름). 의도 · drift · op 3 계획 · DB 적재(snapshot sink)에 쓰지 않는다(D-04).
   */
  budgetKrw?: number;
  /** 수수료 ppm(슬롯 20 · uint32) — 87 전용 · 0 = 미설정도 키를 둔다. 규칙은 `budgetKrw` 와 같다. */
  feePpm?: number;
  /** 매도세 ppm(슬롯 22 · uint32) — 87 전용 · 0 = 미설정도 키를 둔다. 규칙은 `budgetKrw` 와 같다. */
  sellTaxPpm?: number;
  /**
   * 예수금 동기화 위치 목록(슬롯 24 · Phase 45 · gh-trade 53) — **87 전용**(44 의 account 에는 싣지 않는다 — op 11 은 요청 최상위 칸).
   * 87 전용 — planner · snapshot-sink · session-sync 는 읽지 않는다. 길이 0 = 위치 없음(구 서버 · 위치 없는 계좌 모두 빈 배열 —
   * 벡터 없음과 길이 0 은 바이트로 구별되지 않는다). 그 서버 자기 `journalEpoch` 와 같은 원소는 소비자가 무시한다(노트 relay 규칙 3).
   * 선택 칸인 이유: 87 을 손으로 만드는 기존 시험 대역이 깨지지 않게 — 파서는 늘 키를 둔다.
   */
  budgetSync?: AdminBudgetSyncPos[];
};

/** 44 조립 입력. */
export type AdminCommandInput = {
  /** ulong — 86 에 에코된다. bigint 그대로(정밀도 손실 금지). */
  requestId: bigint;
  op: AdminOp;
  userId: string;
  /** op 1 일 때만 싣는다. 그 밖 op 에서는 무시하고 빈 문자열을 싣는다. */
  password?: string;
  /** 주어질 때만 싣는다(op 1 신규 · op 3 · op 4 · op 6 · op 7 — op 6/7 은 account_no 만 읽는다). */
  account?: AdminAccount;
  /** op 6 만 싣는다 — ulong(원 · 0 = 해제). bigint 그대로(0 ≤ v < 2^64 · 밖이면 조립이 throw). */
  budgetKrw?: bigint;
  /** op 7 만 싣는다 — uint32 ppm(0 = 해제). 0~10000 범위는 서버가 판정(code 1) — 조립은 uint32 구조만 본다. */
  feePpm?: number;
  /** op 7 만 싣는다 — uint32 ppm(0 = 해제). 규칙은 `feePpm` 과 같다(두 값은 늘 함께 나간다). */
  sellTaxPpm?: number;
  /**
   * op 8 · op 10 이 싣는다 — Q16 · N · G2(08:30 · quick-261125-c2i). op 10 은 뒤탐침 바디가 Q16 | N 으로 좁힌다
   * (shared `LaunchTailProbeRelaySetBody`). 대상 판정은 서버(code 1 「발사 계획 대상 밖…」 · G2 꺼짐은 「G2 발사 계획 대상 아님…」).
   */
  launchProfile?: LaunchProfile;
  /** op 8 · op 10 목록 모드가 싣는다 — "K" | "Q"(op 10 목록 모드는 필수 · 빠지면 86 거부). */
  launchMarket?: LaunchMarket;
  /**
   * op 8 만 싣는다 — µs 정수(int32) 목록 · 기준 16:00:00.000000 / 09:00:30.000000 / 08:30:00.000000(G2) · 음수 = 앞당김.
   * Q16 = 조각 목록 · N · G2 = 길이 1.
   * 길이 · 범위 · 순서는 서버 설정값(119/120 = Q16 −3000~1000 · 10조각 · N ±2000 · G2 −3000~20000)으로 서버가 판정한다 —
   * relay 는 int32 구조만 본다.
   */
  launchOffsetsUs?: readonly number[];
  /**
   * op 10 만 — 옛 개수 · 간격 모드의 발 수(0..10 · 0 = 끔) · 간격 µs(1..100) — `buildAdminCommandReq` 가 싣는다(gh-trade Phase 47).
   * 목록 모드(아래 `launchTailProbeOffsetsUs`)에서는 count = −1 · step 은 쓰지 않는다. 범위는 서버가 판정한다(code 1).
   */
  launchTailProbeCount?: number;
  launchTailProbeStepUs?: number;
  /**
   * op 10 목록 모드(quick-261125-lju) — 정각 기준 µs 목록(int32 · 빈 배열 = 끔 · **필드 존재로 판정**) · 이때 `launchTailProbeCount` = −1
   * (구 서버 보호 — 구 서버는 CountOutOfRange 거부) · `launchMarket` 필수. 범위 · 개수 · 순서는 서버가 판정한다(code 1).
   * **지금 `buildAdminCommandReq` 는 이 칸을 싣지 않는다**(relay 생성물에 새 칸이 없다 — gh-trade Phase 50 .fbs 대기). 후속 연결 전까지
   * `LaunchPlanService` 는 어댑터 `canSet` 거짓으로 op 10 을 보내지 않는다(라우트 503 LAUNCH_TAIL_PROBE_UNAVAILABLE).
   */
  launchTailProbeOffsetsUs?: readonly number[];
  /**
   * op 11 만 싣는다 — long(원 · 부호 있는 증감 · 출처 서버 저널 E 레코드 `realized_pnl_krw` 합). −2^63 ≤ v < 2^63 · 밖이면 조립이 throw.
   * 위치 설정(`budgetSyncSet`)이면 0 이어야 한다(아니면 RangeError — 서버 code 1 고정 문구를 relay 가 먼저 막는다).
   */
  budgetDeltaKrw?: bigint;
  /** op 11 만 싣는다 — 출처 서버 저널 epoch(`BUDGET_SYNC_EPOCH_RE` · 밖이면 RangeError). */
  budgetSyncEpoch?: string;
  /** op 11 만 싣는다 — 「여기까지」 seq(ulong · 0 ~ INT64_MAX · 밖이면 RangeError). */
  budgetSyncSeq?: bigint;
  /** op 11 만 싣는다 — relay 가 아는 서버 위치(「여기부터」 대조 · 0 ~ INT64_MAX). 위치 설정에서는 서버가 읽지 않는다. */
  budgetSyncPrevSeq?: bigint;
  /** op 11 만 싣는다 — 참 = 위치 설정 전용(위치 = `budgetSyncSeq` · 증감 0 필수). */
  budgetSyncSet?: boolean;
};

/** 발사 계획 프로파일 — 94 의 `profile` · 44 의 `launch_profile`. 목록 정본 = shared `LaunchPlanProfile`(Q16 · N · G2). */
export type LaunchProfile = LaunchPlanProfile;

/** 발사 계획 시장 — 94 의 `market` · 44 의 `launch_market`. */
export type LaunchMarket = "K" | "Q";

/** 94 의 한 칸. 서버 문자열을 그대로 둔다(미래 값이 와도 거르지 않는다 — 판정은 소비자). */
export type LaunchPlanEntry = {
  profile: string;
  market: string;
  /** µs 정수 — Q16 은 목록 = 조각 수 · N 은 길이 1. */
  offsetsUs: number[];
};

/**
 * 94 `LaunchPlanSnapshot` 파싱 결과 (gh-trade 43). **`request_id` 를 에코한다** — 87 과 달리 다음 프레임 순서로 짝짓지 않고
 * request_id 로만 짝짓는다(op 8 저장 뒤 서버가 보내는 94 는 짝이 없어 버린다).
 */
export type LaunchPlanSnapshot = {
  /** 44 의 request_id 에코(ulong · bigint 그대로). */
  requestId: bigint;
  /** 계획 rev — 첫 생성 1 · 변경마다 +1 · 파일에 남아 재기동해도 이어진다(users_rev 와 별도). bigint 그대로. */
  planRev: bigint;
  /** `YYYY-MM-DDTHH:MM:SS` 서버 벽시계(KST) — **빈 문자열일 수 있다**(손으로 만든 파일 · 키 없음). */
  updatedAt: string;
  /** 서버 순서 그대로 — 4행 고정 순서 Q16/K · Q16/Q · N/K · N/Q(relay 는 정렬 · 보정하지 않는다). */
  entries: LaunchPlanEntry[];
  /**
   * 94 말미 `tail_probes`(quick-261107-l7w · gh-trade-70 합의) — 옛 서버 = 프로파일별 개수 · 간격(Q16 · N 두 행) ·
   * 새 서버(quick-261125-lju) = 시장별 4행(market · offsetsUs).
   * `parseLaunchPlanSnapshot` 이 94 `tail_probes`(vtable 12 · gh-trade Phase 47)에서 채운다 · 칸 없음(구 서버) = undefined.
   * 소비는 `LaunchPlanService` 의 와이어 어댑터(`LaunchTailProbeWire.tailProbesOf`)를 거친다.
   */
  tailProbes?: LaunchTailProbeWireRow[];
  /**
   * 94 말미 bool `kyobo_q16_combined`(quick-261125-lju · gh-trade Phase 50) — 교보 16:00 합친 레인 스위치 실제 값(KB 는 늘 false).
   * `parseLaunchPlanSnapshot` 이 채운다 — 칸 없음(구 서버)은 false = 꺼짐.
   */
  kyoboQ16Combined?: boolean;
};

/** 94 `tail_probes` 한 행(파싱 결과 · camelCase). 서버 문자열 · 숫자를 그대로 둔다 — 판정은 소비자(`LaunchPlanService`). */
export type LaunchTailProbeWireRow = {
  profile: string;
  /** 0..10(0 = 끔) — 범위는 서버가 판정한다. */
  count: number;
  /** 옛 서버 1..100µs · 새 서버 0(「등간격 아님」) — 범위는 서버가 판정한다. */
  stepUs: number;
  /**
   * 새 서버 행 말미(quick-261125-lju) — "K" | "Q" · 빈 문자열(또는 없음) = 옛 서버 행. 4행 순서 [Q16·K, N·K, Q16·Q, N·Q].
   * `parseLaunchPlanSnapshot` 이 채운다(gh-trade Phase 50 · 마커 63e7632a).
   */
  market?: string;
  /** 새 서버 행 — 정각 기준 µs 목록(flatbuffers 는 빈 벡터와 칸 없음을 못 가른다 — market 이 있으면 없음 = []). */
  offsetsUs?: readonly number[];
};

/** 86 파싱 결과. */
export type AdminCommandResult = {
  requestId: bigint;
  ok: boolean;
  /** `ADMIN_CODE` 값 — 미래 값이 올 수 있어 `number`. */
  code: number;
  /** 화면 표시용 한국어 문장 그대로. */
  message: string;
  /** 서버 메모리 카운터 — **재기동 시 1 로 돌아간다.** 신선도 비교 키로 쓰지 않는다. */
  usersRev: bigint;
  /**
   * op 11 응답의 위치 칸(86 말미 · Phase 45) — 86 `budget_sync_epoch` 칸이 있을 때만 키를 둔다(빈 문자열 포함). **위치 있음 판정은
   * 이 키 존재로만** 한다 — seq · budgetKrw 가 0 이면 FlatBuffers 기본값이라 바이트에 없을 수 있다(0 과 「없음」 은 구별되지 않는다).
   * 실리는 갈래: 위치 설정 · 이미 반영 · 위치 불일치(17) · 반영. 위치 없음(14) · 형식 거부(1) 등에는 없다.
   */
  budgetSync?: { epoch: string; seq: bigint; budgetKrw: bigint };
};

/** 87 의 유저 1명. 비밀번호 없음. */
export type AdminSnapshotUser = {
  userId: string;
  /** priority 오름차순(서버 순서 그대로 보존). */
  accounts: AdminAccount[];
};

/**
 * 87 파싱 결과 — users.toml **전체**(WinForms 전용 유저 포함 · 파일 순). `request_id` 가 없다 —
 * 86 직후 같은 연결 순서로 짝짓는다(29-08).
 */
export type AdminUsersSnapshot = {
  /** 서버 메모리 카운터 — **재기동 시 1 로 돌아간다.** 신선도 비교 키로 쓰지 않는다(접속마다 op 5 로 전체 대조). */
  usersRev: bigint;
  users: AdminSnapshotUser[];
  /**
   * 그 서버 자기 저널 epoch(87 말미 · Phase 45) — **null = 구 서버(칸 없음 · op 11 을 보내지 않는다) · "" = 새 서버인데 저널 안 열림(대기)
   * · 값 = 그 서버 자기 epoch**(출처 epoch 와 같으면 보내지 않는다). `undefined` 는 null 과 같게 본다(손으로 만든 87 대역).
   * 87 전용 — planner · snapshot-sink · session-sync 는 읽지 않는다. 빈 문자열로 뭉개지 않는다(구 서버 신호가 사라진다 · Pitfall 7).
   */
  journalEpoch?: string | null;
};

/**
 * 서버 · 계좌의 66/67 마지막 예수금(원)과 그 프레임을 받은 시각(`Date.now()` ms) — `SubscriptionHub.liveBudgetOf` 반환(Phase 36 D-05).
 * `atMs` 는 87 캐시 수신 시각(`AdminConn.snapshotReceivedAtMs`)과 견줘 더 최근 원천을 고르는 데만 쓴다(36 WR-02 · `freshLiveBudget`).
 */
export type LiveBudget = { krw: number; atMs: number };

/**
 * 67 live 와 87 중 **더 최근에 받은** 예수금 원천 고르기(36 WR-02) — live 가 87 수신 시각보다 늦게(같은 ms 포함) 왔으면 live 원 값,
 * 아니면 null(= 호출자가 87 값으로 내려간다). 87 시각을 모르면(null) live 를 그대로 쓴다(D-05 「live 우선」 종전).
 *
 * 왜 시각인가: 체결 조정은 87 없이 한도 전용 67 로만 오므로(D-14 · D-29) 평소엔 live 가 새롭다. 그러나 op 6 저장 · op 5 재조회의 87
 * 은 서버 **현재 값**을 싣고(인박스 261027-account-pnl 「다음 87(op 5 등)은 현재 값」), live 원천 67 은 다른 연결(사용자 세션)로 와
 * 87 과 도착 순서가 보장되지 않는다. live 를 무조건 앞세우면 저장 직후 재조회에 옛 값 · 거짓 불일치 줄이 뜬다.
 */
export function freshLiveBudget(live: LiveBudget | null | undefined, snapshotAtMs: number | null | undefined): number | null {
  if (live === null || live === undefined) return null;
  if (snapshotAtMs === null || snapshotAtMs === undefined) return live.krw;
  return live.atMs >= snapshotAtMs ? live.krw : null;
}
