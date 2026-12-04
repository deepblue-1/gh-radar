/**
 * Phase 29 (29-04) — Admin 계약과 판정 한 벌.
 *
 * D-05 「DB = 의도 · 87 = 반영」: Admin 이 DB 에 적은 의도(유저 · 계좌 · 계좌별 등록 서버)와 서버가 87
 * `AdminUsersSnapshot` 으로 알려 준 users.toml 의 차이가 곧 「보낼 op」 이자 「그릴 칩」 이다.
 * **판정은 이 파일 한 벌** — relay planner(`relay/src/admin/planner.ts`, 무엇을 보낼까)와 Express 개요
 * (`deriveAdminUsersOverview`, 칩을 무엇으로 그릴까)가 같은 `diffServerAccounts` 를 읽는다. 두 곳에 비교
 * 규칙을 따로 두면 「보냈는데 칩은 미반영」 같은 갈라짐이 생긴다.
 *
 * D-23: ③ 교보 계좌의 branch/trader 는 빈 문자열 그대로(「해당 없음」 표시는 화면 몫) · ④ BUSY(9) 의 한국어
 * message 는 칩에 그대로 · ⑤ op 4 는 의도에 있는 계좌만, 87 로 「서버에만 있음」 인 계좌는 지우지 않는다 ·
 * op 4 의 8(NO_SUCH_ACCOUNT)은 「이미 없음 = 반영됨」.
 *
 * 값 이름은 camelCase — 29-05 RPC(`admin_users_raw` · `admin_servers_raw`) 의 jsonb 키가 이 이름을 그대로 따른다.
 * 순수 함수만 둔다(DB · 소켓 없음).
 */

import { normalizeOrderIp, normalizeOrderMac } from "./order-endpoint";

// ─────────────────────────────────────────────────────────────────────────────
// 기본 축 — 역할 · 증권사 · 서버 키
// ─────────────────────────────────────────────────────────────────────────────

export type AppRole = "admin" | "trader" | "viewer";

/**
 * trader 에게 골라 여는 어드민 메뉴(quick 261121-n1b) — `app_users.admin_menus` CHECK 와 같은 값 · 이 순서가 저장 · 표시 순서다.
 * **role = trader 일 때만 효력**: admin 은 원래 전부, viewer 는 저장값이 있어도 없음. 역할이 바뀌어도 저장값은 남는다(효력만 없어짐).
 */
export const ADMIN_MENU_KEYS = ["pnl", "settlement"] as const;
export type AdminMenu = (typeof ADMIN_MENU_KEYS)[number];
export type DmaBroker = "KB" | "KYOBO";

/** 서버 레지스트리 키 — `dma_servers.key` CHECK 와 같은 정규식(KB120 · KYOBO119 …). */
export const SERVER_KEY_RE = /^(KB|KYOBO)[0-9]{1,3}$/;

/** 서버 키의 증권사 접두. 형식이 아니면 null. */
export function brokerOfServerKey(key: string): DmaBroker | null {
  const m = SERVER_KEY_RE.exec(key);
  return m ? (m[1] as DmaBroker) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 로그 마스킹 — DMA id
// ─────────────────────────────────────────────────────────────────────────────

/**
 * DMA id 마스킹 — **로그 전용 한 벌**(29-40 IN-01). relay admin-api 감사 · relay 이관 도구(`dma-users-migrate`) ·
 * Express Admin 감사 로그가 모두 이것을 써서 같은 id 가 세 로그에서 같게 가려진다.
 *
 * 규칙: 코드포인트 기준 앞 `min(2, floor(길이/2))` 자 + `***` + `(길이)`. 절반을 넘겨 보이지 않으므로 짧은 id 가
 * 통째로 드러나지 않는다(`kim01` → `ki***(5)` · `abc` → `a***(3)` · `ab` → `a***(2)` · `a` → `***(1)`).
 * 한글처럼 UTF-16 2단위가 아닌 문자도 글자 단위로 센다(`김철` → `김***(2)`).
 */
export function maskDmaUserId(id: string): string {
  const chars = [...id];
  const shown = Math.min(2, Math.floor(chars.length / 2));
  return `${chars.slice(0, shown).join("")}***(${chars.length})`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 계좌번호 — gh-trade `NormalizeAccountNo` 이식
// ─────────────────────────────────────────────────────────────────────────────

/** 서버 `kMaxAccountNoLen` — 이보다 긴 입력은 자르지 않고 거부한다(`isValidAccountNoInput`). */
const MAX_ACCOUNT_NO_LEN = 12;

/**
 * gh-trade `server/src/broker/base/AccountUtil.h` `NormalizeAccountNo` 이식 — Admin 입력 · DB 의도 저장 ·
 * 87 대조가 같은 키를 쓴다. 앞뒤 공백/탭 제거 → 좌측 '0' 제거 → 전부 '0' 이면 "0" → 빈 값은 "".
 * 원본의 maxLen 절단은 옮기지 않는다(고정폭 C 필드용 — 웹 입력은 길이 검사로 거부한다).
 */
export function normalizeAccountNo(raw: string): string {
  let begin = 0;
  let end = raw.length;
  while (begin < end && (raw[begin] === " " || raw[begin] === "\t")) begin++;
  while (end > begin && (raw[end - 1] === " " || raw[end - 1] === "\t")) end--;
  if (begin === end) return "";
  let digits = begin;
  while (digits < end && raw[digits] === "0") digits++;
  if (digits === end) return "0";
  return raw.slice(digits, end);
}

/** Admin 입력 계좌번호 검사 — trim 뒤 1~12자. 12자 초과는 잘라 내지 않고 거부한다. */
export function isValidAccountNoInput(raw: string): boolean {
  const t = raw.trim();
  return t.length >= 1 && t.length <= MAX_ACCOUNT_NO_LEN;
}

// ─────────────────────────────────────────────────────────────────────────────
// 원자료 행 — 29-05 RPC jsonb 키
// ─────────────────────────────────────────────────────────────────────────────

/** 계좌 1행의 값 — 44 `AdminAccount` · 87 `AdminUser.accounts` 와 같은 5필드. */
export interface AdminAccountFields {
  accountNo: string;
  name: string;
  /** KB 5자 · 교보 빈 문자열(D-23 ③). */
  branchNo: string;
  /** KB 6자 · 교보 빈 문자열(D-23 ③). */
  traderId: string;
  /** 작을수록 앞(users.toml priority). */
  priority: number;
  /**
   * 계좌별 주문자 IP · MAC(gh-trade 인박스 261010 · 슬롯 14 · 16) — **87 전용**. 서버 정규화값 그대로(재정규화 금지),
   * 빈 값(= 미설정)은 키를 두지 않는다. DB 의도는 지금 두 필드를 갖지 않는다 — 의도에 값이 없으면 relay 는 87 값을 되싣고
   * diff 도 비교하지 않는다(서버 값 보존 · GC-02 · 29-47). 사용자 PC 식별 정보 — 로그 금지.
   */
  orderIp?: string;
  orderMac?: string;
}

/** DB 의도 1행 = (DMA 유저, 계좌, 등록 서버). `removing` 은 제거 의도가 서버에 아직 반영되지 않은 행. */
export interface AdminIntentRow extends AdminAccountFields {
  dmaUserId: string;
  broker: DmaBroker;
  serverKey: string;
  state: "active" | "removing";
  /**
   * 이 등록 서버가 그 계좌의 주문 서버 지정인가(29-29 G-1 · `dma_account_servers.is_order`). active 행만 참이다(DB CHECK).
   * 옛 RPC 본문 · 옛 픽스처는 키가 없다 — 없으면 지정 없음.
   */
  isOrder?: boolean;
}

/** 서버별 87 반영 상태 1행(`dma_server_user_accounts`). */
export interface AdminSnapshotAccountRow extends AdminAccountFields {
  serverKey: string;
  dmaUserId: string;
}

export type AdminOutcome = "ok" | "failed" | "timeout" | "offline" | "skipped";

/** (DMA 유저, 서버) 의 최근 반영 결과(`dma_admin_results`). */
export interface AdminResultRow {
  dmaUserId: string;
  serverKey: string;
  outcome: AdminOutcome;
  code: number | null;
  message: string | null;
  at: string;
}

/** `admin_users_raw()` 반환 — 개요 파생의 유일한 입력. */
export interface AdminUsersRaw {
  /** `adminMenus` 는 선택 필드(기존 픽스처 · 옛 RPC 본문 호환 — quick 261121-n1b). */
  appUsers: { email: string; role: AppRole; dmaUserId: string | null; signedUp: boolean; adminMenus?: AdminMenu[] }[];
  pending: { email: string; signedUpAt: string }[];
  intent: AdminIntentRow[];
  /** 87 을 받은 서버 목록 — 여기 없는 서버는 「아직 모름」 이다. users_rev 는 ulong 이라 문자열. */
  snapshots: { serverKey: string; usersRev: string; receivedAt: string }[];
  snapshotAccounts: AdminSnapshotAccountRow[];
  results: AdminResultRow[];
  /**
   * 레지스트리 순(sort_order). `isOrderServer` = 그 증권사 기본 주문 서버(`dma_servers.is_order_server` · 29-29) — 화면 「기본(KB120)」
   * 원천. 옛 RPC 본문은 키가 없다.
   */
  servers: { key: string; broker: DmaBroker; enabled: boolean; isOrderServer?: boolean }[];
}

/**
 * 계좌 하나 · 서버 하나의 주문자 IP/MAC(Phase 30 · D-09). `""` = 미설정(서버 NIC 값). 87 정규화값 그대로(재정규화 금지).
 * 사용자 PC 식별 정보 — 로그 금지.
 */
export interface AdminOrderEndpoint {
  orderIp: string;
  orderMac: string;
}

/** relay 87 캐시의 계좌 1행 — 계좌 존재까지 싣는다(「그 서버 87 은 아는데 이 계좌는 없음」 = 「확인 전」 을 「미설정」 과 가른다). */
export interface AdminOrderEndpointRow extends AdminOrderEndpoint {
  dmaUserId: string;
  accountNo: string;
}

/**
 * relay `GET /internal/admin/order-endpoints` 응답(Phase 30 · D-09 · D-10) — relay 메모리 87 캐시를 읽는다. DB 에는 IP/MAC 열이
 * 없다(DB 변경 없음 · 87 정본). `servers` 에 키가 없는 서버 = 그 서버 87 을 모름(꺼짐 · 미수신). 값 `""` = 미설정 · 87 정규화값 그대로
 * (재정규화 금지). 사용자 PC 식별 정보 — 로그 금지.
 */
export interface AdminOrderEndpointsRaw {
  servers: Record<string, AdminOrderEndpointRow[]>;
}

/**
 * 계좌 하나 · 서버 하나의 예수금 · 비용률(Phase 36 · D-03 · D-05). 예수금은 원 · 비용률은 ppm(100 = 0.01%).
 * `budgetSource` — live = 그 서버 66/67 마지막 예수금(relay hub) · snapshot = 87 `AdminAccount.budget_krw`.
 *
 * D-04: **DB 의도 저장 없음 · 87/67 이 정본 · drift 판정 밖** — planner `sameValues` · 개요 반영 칩에 들어가지 않는다.
 */
export interface AdminAccountCost {
  budgetKrw: number;
  feePpm: number;
  sellTaxPpm: number;
  budgetSource: "live" | "snapshot";
}

/** relay 87 캐시의 계좌 1행 + 그 서버 67 live 예수금(`null` = 아직 못 받음 → 87 값으로 내려간다). 0 은 「해제」 정당값. */
export interface AdminAccountCostRow {
  dmaUserId: string;
  accountNo: string;
  budgetKrw: number;
  feePpm: number;
  sellTaxPpm: number;
  liveBudgetKrw: number | null;
}

/**
 * relay `GET /internal/admin/account-costs` 응답(Phase 36 · D-05) — `AdminOrderEndpointsRaw` 와 같은 꼴. `servers` 에 키가 없는 서버 =
 * 그 서버 87 을 모름. 교보 포함(IP/MAC 과 달리 개인 PC 식별 정보가 아니다 — 그래서 엔드포인트를 분리했다).
 */
export interface AdminAccountCostsRaw {
  servers: Record<string, AdminAccountCostRow[]>;
  /**
   * 계좌별 서버 간 예수금 동기화 상태(Phase 45 · 사실 10) — 키 = `budgetSyncKey(broker, accountNo)` · 행이 없는 계좌는 「시작 전」.
   * **키 자체가 없음 = relay 가 상태를 못 읽음(실패 · 옛 relay) → 화면 「확인 전」.** Supabase · relay 왕복을 늘리지 않고 이 응답에 싣는다.
   */
  budgetSync?: Record<string, AdminBudgetSyncAccount>;
  /**
   * 동기화 상태 항목이 모양 위반이라 server 가 버린 계좌 키(`budgetSyncKey` · IN-52) — 화면이 그 계좌를 「시작 전」 이 아니라
   * 「확인 전」 으로 판정하게 한다(예: relay 에 새 멈춤 이유가 생겼는데 server 가 모를 때). relay 는 싣지 않는다 — server 가 거를 때 채운다.
   */
  budgetSyncUnknown?: string[];
  /**
   * 켜진 서버 중 admin 연결이 지금 끊겨 87 을 모르는 서버 키(Phase 45 · UI-SPEC 재량 4 — 화면 「서버 연결 안 됨」).
   * 키 없음 = 모름(옛 relay).
   */
  offline?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 서버 간 예수금 동기화(Phase 45) — relay 상태 · 계좌 키 · 게이트 code
// ─────────────────────────────────────────────────────────────────────────────

/** 계좌 동기화 모드 — off 시작 전 · on 켜짐 · paused 사람이 멈춤 · stopped 저절로 멈춤(이유 있음). */
export type AdminBudgetSyncMode = "off" | "on" | "paused" | "stopped";

/**
 * 저절로 멈춘 이유 종류 — no_position 위치를 모름 · legacy_server op 11 을 모르는 구 서버 · same_epoch 같은 체결 기록 세대 ·
 * relay_error relay 오류. 화면 문구는 webapp 이 UI-SPEC 문구 정본으로 고른다(여기는 종류만).
 */
export type AdminBudgetSyncStopKind = "no_position" | "legacy_server" | "same_epoch" | "relay_error";

export interface AdminBudgetSyncStopReason {
  kind: AdminBudgetSyncStopKind;
  /** 관련 서버 키 · 등록 순. */
  servers: string[];
}

/** relay 가 주는 계좌 하나의 동기화 상태(`AdminAccountCostsRaw.budgetSync` 의 값). */
export interface AdminBudgetSyncAccount {
  mode: AdminBudgetSyncMode;
  /** 사람이 멈춘 시각(ISO) · 멈춤이 아니면 null. */
  pausedAt: string | null;
  /** 저절로 멈춘 이유 — relay 가 준 순서 그대로. */
  stopReasons: AdminBudgetSyncStopReason[];
  /**
   * 모드 on 일 때 붙어 있는 대상 서버가 모두 출처 서버의 마지막 체결까지 받았는가 — relay 메모리 판정 · 모르면 false.
   * 참일 때만 「값이 달라요」 를 띄운다(D-15 — 전달 중 수 초의 차이는 경고하지 않는다).
   */
  caughtUp: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// 개요 뷰 — Express GET /api/admin/users 응답
// ─────────────────────────────────────────────────────────────────────────────

/** ok 반영됨 · warn 미반영 · err 실패 · BUSY · only 서버에만 있음. */
export type ReflectTone = "ok" | "warn" | "err" | "only";

/** 칩 문구(specifics). err 의 상세는 칩의 `message`(서버 한국어 문장 그대로, D-23 ④). */
export const REFLECT_LABEL: Readonly<Record<ReflectTone, string>> = {
  ok: "반영됨",
  warn: "미반영",
  err: "실패 · BUSY",
  only: "서버에만 있음",
};

export interface AdminReflectChip {
  serverKey: string;
  tone: ReflectTone;
  /** err 일 때 최근 결과의 서버 message 그대로 — 그 밖은 null. */
  message: string | null;
}

export interface AdminAccountView {
  broker: DmaBroker;
  accountNo: string;
  name: string;
  branchNo: string;
  traderId: string;
  priority: number;
  /** 의도에 등록된 서버별 칩. */
  servers: (AdminReflectChip & { state: "active" | "removing" })[];
  /** 의도에는 없는데 87 에 이 계좌가 있는 서버(지우지 않는다 — 보기만). */
  serverOnlyOn: string[];
  /**
   * 계좌 주문 서버 지정(29-37 G-1 ⑥) — active 등록 행 중 `isOrder` 인 서버 키 · 없으면 null(= 증권사 기본값). 87 전용 계좌는 null.
   * 선택 필드(기존 픽스처 호환) — `deriveAdminUsersOverview` 는 늘 채운다.
   */
  orderServer?: string | null;
  /** 그 계좌 증권사의 기본 주문 서버 키(`servers[].isOrderServer`) · 없으면 null. 87 전용 계좌는 null. 파생은 늘 채운다. */
  defaultOrderServer?: string | null;
  /**
   * 서버별 주문자 IP/MAC(Phase 30 · D-09 · D-10) — 키 = 그 계좌의 active 등록 서버 · 값 = 그 서버 87 값(`""` = 미설정) ·
   * null = 그 서버 87 을 모르거나 그 서버 87 에 이 계좌가 없음(화면 「확인 전」). 87 전용 계좌는 `{}`.
   * 선택 필드(기존 픽스처 호환) — `deriveAdminUsersOverview` 는 늘 채운다. 표시 판정은 `summarizeOrderEndpoint`.
   */
  orderEndpoints?: Record<string, AdminOrderEndpoint | null>;
  /**
   * 서버별 예수금 · 비용률(Phase 36 · D-03 · D-05) — 키 = 그 계좌의 active 등록 서버 · 값 = 그 서버 값(예수금은 67 live 우선 ·
   * 없으면 87) · null = 그 서버 87 을 모르거나 그 서버 87 에 이 계좌가 없음(화면 「확인 전」). 87 전용 계좌는 `{}`.
   * 선택 필드(기존 픽스처 호환) — `deriveAdminUsersOverview` 는 늘 채운다. 표시 판정은 `summarizeAccountCosts`. drift 판정 밖(D-04).
   */
  costs?: Record<string, AdminAccountCost | null>;
}

export interface AdminUserView {
  email: string;
  role: AppRole;
  dmaUserId: string | null;
  signedUp: boolean;
  /**
   * 열어 준 어드민 메뉴(quick 261121-n1b · `ADMIN_MENU_KEYS` 순서) — trader 일 때만 효력. 선택 필드(기존 픽스처 호환) —
   * `deriveAdminUsersOverview` 는 늘 채운다. 소비처는 `?? []` 로 읽는다.
   */
  adminMenus?: AdminMenu[];
  /** active 계좌 수. */
  accountCount: number;
  /** 유저 행의 서버별 칩. */
  servers: AdminReflectChip[];
  accounts: AdminAccountView[];
}

export interface AdminPendingUser {
  email: string;
  signedUpAt: string;
}

/** 87 에만 있고 어떤 웹 사용자에도 연결되지 않은 DMA id — 편집 대상 아님(보기만). */
export interface AdminServerOnlyUser {
  dmaUserId: string;
  servers: string[];
  accountCount: number;
}

export interface AdminUsersOverview {
  users: AdminUserView[];
  pending: AdminPendingUser[];
  serverOnly: AdminServerOnlyUser[];
  servers: AdminUsersRaw["servers"];
  /**
   * 계좌별 동기화 상태(Phase 45) — relay `account-costs` 의 `budgetSync` 를 그대로 넘긴다(키 = `budgetSyncKey`).
   * 키 없음 = 상태를 못 읽음(「확인 전」 · `budgetSyncViewOf` 의 `unknown`).
   */
  budgetSync?: Record<string, AdminBudgetSyncAccount>;
  /** 상태 항목을 읽지 못한 계좌 키(`AdminAccountCostsRaw.budgetSyncUnknown` 그대로 · IN-52) — 그 계좌는 「확인 전」. */
  budgetSyncUnknown?: string[];
  /** admin 연결이 지금 끊긴 켜진 서버 키(relay `account-costs` 의 `offline` 그대로) · 키 없음 = 모름. */
  offlineServers?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 서버 레지스트리 개요 — Express GET /api/admin/servers 응답
// ─────────────────────────────────────────────────────────────────────────────

/** `admin_servers_raw()` 반환. */
export interface AdminServersRaw {
  servers: {
    key: string;
    broker: DmaBroker;
    host: string;
    port: number;
    enabled: boolean;
    isOrderServer: boolean;
    isQuotePrimary: boolean;
    sortOrder: number;
  }[];
  /** 그 서버 87 의 DMA id 수. */
  userCounts: { serverKey: string; users: number }[];
  snapshots: { serverKey: string; usersRev: string; receivedAt: string }[];
}

/** relay `GET /internal/admin/servers/status` 의 서버 1대 상태. */
export interface AdminServerLiveStatus {
  conn: "ok" | "down" | "off";
  journal: "ok" | "down" | "off";
  admin: "ok" | "connecting" | "down" | "off";
  quote: "live" | "connecting" | "down" | null;
  /**
   * G-1 (가) — 이 서버(옛 주문 서버)에 남아 끄지 못한 전략이 있는 계좌 수(29-43 · relay `StaleStrategyRegister`). 옛 relay 는
   * 싣지 않아 선택 필드다. 소비(서버 카드 한 줄)는 29-38.
   */
  staleAccounts?: number;
}

export interface AdminServerView {
  key: string;
  broker: DmaBroker;
  host: string;
  port: number;
  enabled: boolean;
  isOrderServer: boolean;
  isQuotePrimary: boolean;
  sortOrder: number;
  userCount: number;
  /** relay 상태 조회 실패 · 그 서버 항목 없음이면 null. */
  status: AdminServerLiveStatus | null;
}

export interface AdminServersOverview {
  /** KB → KYOBO 고정 순 · 그룹 안은 sortOrder → key. 빈 그룹도 둔다. */
  groups: { broker: DmaBroker; servers: AdminServerView[] }[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 명령 결과 · 요청 바디 — webapp ↔ Express ↔ relay
// ─────────────────────────────────────────────────────────────────────────────

/** 서버 1대의 반영 결과. usersRev 는 ulong 이라 문자열. */
export interface AdminServerResult {
  server: string;
  outcome: AdminOutcome;
  code?: number;
  message?: string;
  usersRev?: string;
}

export interface AdminCommandResponse {
  results: AdminServerResult[];
}

export interface AdminAccountInput {
  broker: DmaBroker;
  accountNo: string;
  name: string;
  branchNo: string;
  traderId: string;
  priority: number;
}

export interface AdminDmaInput {
  dmaUserId: string;
  password: string;
  account: AdminAccountInput;
  servers: string[];
}

export interface AdminCreateUserBody {
  email: string;
  role: AppRole;
  dma?: AdminDmaInput;
}

export interface AdminRoleBody {
  role: AppRole;
}

export interface AdminPasswordBody {
  password: string;
}

export interface AdminPutAccountBody {
  account: AdminAccountInput;
  servers: string[];
  /**
   * 주문자 IP/MAC 설정(Phase 30) — 계좌 객체 **밖**에 둔다(RPC `p_account` 로 가지 않게 · DB 저장 없음 · 87 정본). KB 계좌만.
   * 웹 입력 원문(trim)을 그대로 보낸다(D-07 — 정규화는 서버 몫). 둘 다 빈 문자열 = 미설정으로 되돌리기(D-04).
   * 없으면 서버 값 보존 — relay 가 op 5 로 새 87 을 받아 되싣는다(IPMAC-01).
   */
  orderEndpoint?: AdminOrderEndpoint;
}

/**
 * PUT /api/admin/dma-users/:dma/accounts/:broker/:accountNo/order-server 바디(29-37 G-1 ⑥) — 계좌 주문 서버 지정.
 * null = 증권사 기본 주문 서버로 되돌림. 그 계좌의 active 등록 서버만(아니면 409 `ORDER_SERVER_NOT_REGISTERED`).
 */
export interface AdminOrderServerBody {
  serverKey: string | null;
}

/** 위 요청의 200 응답 — 저장된 지정(null = 기본값). relay 가 지정 적재기를 재적재한 뒤에 온다. */
export interface AdminOrderServerResponse {
  ok: true;
  orderServer: string | null;
}

/**
 * `PUT …/accounts/:accountNo/budget`(Phase 36 · op 6 SetAccountBudget) — 원 · 0 = 해제 · 정수 0..Number.MAX_SAFE_INTEGER.
 * 입력 상한 999,999,999만원(≈ 1e13)이 안전 정수 범위 안이라 number 로 싣는다(relay 가 bigint 로 바꿔 보낸다).
 */
export interface AdminAccountBudgetBody {
  budgetKrw: number;
}

/**
 * relay `PUT /internal/admin/accounts/:broker/:accountNo/budget`(Phase 45 · 계좌 단위 예수금 저장 · relay · Express 공용 바디).
 * - `registered` = Express 가 DB 에서 고른 그 계좌의 active 등록 서버 키.
 * - `only` = 이 서버들에만 보낸다(없으면 `registered` 전부).
 * - `basis` = 화면이 계산에 쓴 값과 그 서버 — 동기화가 켜진 계좌면 relay 가 새 87 로 대조한다.
 */
export interface AdminAccountBudgetByAccountBody {
  budgetKrw: number;
  registered: string[];
  only?: string[];
  basis?: { serverKey: string; budgetKrw: number };
}

/** 위 요청의 응답 — 서버별 결과. */
export interface AdminAccountBudgetByAccountResponse {
  results: AdminServerResult[];
}

/** relay `POST …/budget-gate` 바디 — 그 계좌의 active 등록 서버 키(정산 반영 전 게이트 확인). */
export interface AdminBudgetGateBody {
  registered: string[];
}

/**
 * 웹 → Express `POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline` — 기준점 값(원).
 * `basis`(Phase 45 · WR-53) = 서버 값을 골랐을 때 그 서버와 화면이 읽은 그 값 — relay 가 그 서버의 지금 값(새 87)과 대조해, 시트를
 * 연 뒤 체결로 값이 바뀌었으면 409 `BUDGET_SYNC_BUSY` 로 거절한다(옛 값으로 되감지 않게). 직접 입력은 싣지 않는다.
 */
export interface AdminBudgetSyncBaselineBody {
  budgetKrw: number;
  basis?: { serverKey: string; budgetKrw: number };
}

/** Express → relay `POST /internal/admin/accounts/:broker/:accountNo/budget-sync/baseline` — 기준점 값 + active 등록 서버 키 + 웹이 준 `basis` 그대로. */
export interface AdminBudgetSyncBaselineRelayBody {
  budgetKrw: number;
  registered: string[];
  basis?: { serverKey: string; budgetKrw: number };
}

/** 기준점 맞추기 응답 — 서버별 결과. */
export interface AdminBudgetSyncBaselineResponse {
  ok: true;
  results: AdminServerResult[];
}

/**
 * `PUT …/accounts/:accountNo/fee`(Phase 36 · op 7 SetAccountFee) — 수수료 · 매도세 ppm(uint32 정수). 0~10000(1%) 범위는 클라가
 * 막는다(D-02) — relay · Express 는 uint32 구조 검사만(범위로 400 금지 — gh-trade code 1 「범위 밖」 경로가 닿게 둔다).
 */
export interface AdminAccountFeeBody {
  feePpm: number;
  sellTaxPpm: number;
}

export interface AdminServerUpsertBody {
  key: string;
  broker: DmaBroker;
  host: string;
  port: number;
  sortOrder?: number;
}

export interface AdminServerPatchBody {
  broker?: DmaBroker;
  host?: string;
  port?: number;
  enabled?: boolean;
  sortOrder?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// 계좌 마스터 — /admin/accounts (quick 261106-lwu D-03 · D-06 · D-08)
//   계좌 = (broker, accountNo) 독립 엔티티. 사용자와는 「연결」(dma_user_accounts) 관계다.
//   RPC admin_accounts_raw 의 jsonb 키가 이 이름 그대로다(Express 는 파생 없이 통과).
// ─────────────────────────────────────────────────────────────────────────────

/** 계좌 마스터를 쓰는 DMA 사용자 1명(quick 261106-lwu D-06 · D-08). */
export interface AdminAccountMasterUser {
  dmaUserId: string;
  /** app_users.dma_user_id 가 이 id 인 이메일(오름차순 · 없으면 []). */
  emails: string[];
  /** 그 사용자 연결 행의 priority. */
  priority: number;
  /** 등록 서버 — dma_servers.sort_order, key 순. */
  servers: { serverKey: string; state: "active" | "removing" }[];
}

/** 계좌 마스터 1행(D-03). accountNo = normalizeAccountNo 정규화값. */
export interface AdminAccountMaster {
  broker: DmaBroker;
  accountNo: string;
  name: string;
  branchNo: string;
  traderId: string;
  updatedAt: string;
  /** dmaUserId 오름차순 · 연결 없으면 []. */
  users: AdminAccountMasterUser[];
}

/** GET /api/admin/accounts — broker, accountNo 순. */
export interface AdminAccountsOverview {
  accounts: AdminAccountMaster[];
}

/** POST /api/admin/accounts — 등록(D-07 · DB 마스터만 · 증권사 서버 전송 없음). */
export interface AdminAccountCreateBody {
  broker: DmaBroker;
  accountNo: string;
  name: string;
  branchNo: string;
  traderId: string;
}

/** PUT /api/admin/accounts/:broker/:accountNo — 계좌명 · 지점 · 트레이더 저장(D-08) + 주문자 IP/MAC(quick 261106-ntl N-02). */
export interface AdminAccountSaveBody {
  name: string;
  branchNo: string;
  traderId: string;
  /** KB 만 · 웹 입력 원문(trim) · 있으면 연결 사용자마다 relay 계좌 PUT 에 그대로 싣는다 · 둘 다 "" = 미설정으로 되돌리기 · 로그 금지. */
  orderEndpoint?: AdminOrderEndpoint;
}

/** PUT /api/admin/accounts/:broker/:accountNo 팬아웃 1건 — results 는 relay 원문, error 는 그 사용자 relay 거부/실패. */
export interface AdminAccountFanout {
  dmaUserId: string;
  results: AdminServerResult[];
  error: { code: string; message: string } | null;
}

/**
 * PUT /api/admin/accounts/:broker/:accountNo 응답. PUT …/budget · …/fee 팬아웃 응답도 같은 모양(quick 261106-ntl N-01 —
 * 바디는 `AdminAccountBudgetBody` · `AdminAccountFeeBody`).
 */
export interface AdminAccountSaveResponse {
  ok: true;
  fanout: AdminAccountFanout[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 판정 — 의도 대 87 (서버 1대 · 유저 1명)
// ─────────────────────────────────────────────────────────────────────────────

export interface ServerAccountsDiffInput {
  /** 그 유저 · 그 서버의 active 의도 계좌. */
  active: AdminAccountFields[];
  /** 그 유저 · 그 서버의 removing 의도 계좌. */
  removing: AdminAccountFields[];
  /** 87 의 그 유저 — 87 에 유저가 없으면 null. */
  snapshotUser: { accounts: AdminAccountFields[] } | null;
  /** 그 서버 87 을 받은 적이 있는가 — false 면 아무것도 판정하지 않는다. */
  snapshotKnown: boolean;
}

export type ServerAccountsDiff =
  | { known: false }
  | {
      known: true;
      /** 87 에 그 유저가 있는가. */
      userPresent: boolean;
      /** active 인데 87 에 없는 계좌(op 1 첫 계좌 · op 3). priority → accountNo 순. */
      missing: AdminAccountFields[];
      /**
       * active 이고 87 에 있지만 값(name · branchNo · traderId · priority · 의도에 있을 때만 주문자 IP/MAC)이 다른 계좌(op 3). 의도 값.
       * 주문자 IP/MAC 은 정규화 비교(Phase 30 — `10.41.1.124` 와 `010041001124` 는 같다).
       */
      changed: AdminAccountFields[];
      /** removing 인데 87 에 아직 있는 계좌(op 4 · 전부면 op 2). */
      toRemove: AdminAccountFields[];
      /** removing 인데 87 에 이미 없는 계좌 — 보낼 것 없이 의도에서 정리(settle). */
      settledRemovals: AdminAccountFields[];
      /** 87 에만 있는 계좌 — 절대 지우지 않는다(D-23 ⑤). */
      serverOnly: AdminAccountFields[];
    };

/** 비교 키 = 정규화 계좌번호. 반환 계좌도 정규화 번호로 싣는다(op 에 그대로 실린다). */
function withKey(a: AdminAccountFields): AdminAccountFields {
  const accountNo = normalizeAccountNo(a.accountNo);
  return accountNo === a.accountNo ? a : { ...a, accountNo };
}

/** priority 오름차순 → accountNo — 87 계좌 순서(gh-trade LoadUsers)와 같은 기준. */
export function compareAccounts(a: AdminAccountFields, b: AdminAccountFields): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.accountNo < b.accountNo ? -1 : a.accountNo > b.accountNo ? 1 : 0;
}

/**
 * 인자 순서는 **의도 → 87**(`diffServerAccounts` 호출부가 그 순서). 주문자 IP/MAC 은 87 전용이라 의도 쪽에 값이 있을 때만
 * 87 값(없음 = 빈 문자열)과 비교한다 — 의도에 없으면 「서버 값 보존」(relay planner 가 87 값을 되싣는다 · GC-02).
 * 정규화 비교(Phase 30 · IPMAC-02): 의도 값(웹 원문)이 정규화에 성공하면 정규화값으로, 실패하면 원문으로 87 값과 비교한다 —
 * gh-trade Gateway.cpp op 3 멱등과 같다(실패 값을 빈 값으로 바꾸면 미설정 계좌와 같아 보여 code 13 경로를 막는다).
 */
function sameValues(intent: AdminAccountFields, snap: AdminAccountFields): boolean {
  return (
    intent.name === snap.name &&
    intent.branchNo === snap.branchNo &&
    intent.traderId === snap.traderId &&
    intent.priority === snap.priority &&
    (intent.orderIp === undefined || (normalizeOrderIp(intent.orderIp) ?? intent.orderIp) === (snap.orderIp ?? "")) &&
    (intent.orderMac === undefined || (normalizeOrderMac(intent.orderMac) ?? intent.orderMac) === (snap.orderMac ?? ""))
  );
}

/**
 * 의도(active · removing)와 87 의 그 유저를 비교한다 — relay planner 와 개요 칩의 공통 판정.
 * 주문자 IP/MAC(`orderIp` · `orderMac`)은 87 전용 — 의도에 값이 없으면 보존(비교 제외 · GC-02). IP/MAC 이 설정된 계좌도
 * 나머지 4값이 같으면 반영됨. 의도에 값이 있으면 정규화 비교(Phase 30 — `sameValues`).
 */
export function diffServerAccounts(input: ServerAccountsDiffInput): ServerAccountsDiff {
  if (!input.snapshotKnown) return { known: false };

  const active = input.active.map(withKey);
  const snap = new Map<string, AdminAccountFields>();
  for (const a of input.snapshotUser?.accounts ?? []) {
    const k = withKey(a);
    if (!snap.has(k.accountNo)) snap.set(k.accountNo, k);
  }

  const missing: AdminAccountFields[] = [];
  const changed: AdminAccountFields[] = [];
  const intentKeys = new Set<string>();
  for (const a of active) {
    if (intentKeys.has(a.accountNo)) continue;
    intentKeys.add(a.accountNo);
    const s = snap.get(a.accountNo);
    if (!s) missing.push(a);
    else if (!sameValues(a, s)) changed.push(a);
  }

  // 같은 계좌가 active 와 removing 에 다 있으면 active 가 이긴다 — 지우는 쪽으로 기울지 않는다.
  const toRemove: AdminAccountFields[] = [];
  const settledRemovals: AdminAccountFields[] = [];
  for (const a of input.removing.map(withKey)) {
    if (intentKeys.has(a.accountNo)) continue;
    intentKeys.add(a.accountNo);
    if (snap.has(a.accountNo)) toRemove.push(a);
    else settledRemovals.push(a);
  }

  // 의도 어디에도 없는 87 계좌 — 표시만, 절대 지우지 않는다(D-23 ⑤ · D-16).
  const serverOnly = [...snap.values()].filter((s) => !intentKeys.has(s.accountNo));

  return {
    known: true,
    userPresent: input.snapshotUser !== null,
    missing: missing.sort(compareAccounts),
    changed: changed.sort(compareAccounts),
    toRemove: toRemove.sort(compareAccounts),
    settledRemovals: settledRemovals.sort(compareAccounts),
    serverOnly: serverOnly.sort(compareAccounts),
  };
}

/**
 * 86 `AdminCommandResp.code` 해석 — 화면 칩과 relay settle 이 같이 쓴다(D-23 ⑤).
 *   - 0 은 언제나 반영됨.
 *   - op 4 의 8(NO_SUCH_ACCOUNT) = 이미 없음 → 반영됨(오류 칩 아님).
 *   - op 2 의 4(NO_SUCH_USER) = 유저 없음 → 반영됨.
 *   - 그 밖(9 BUSY · 12 LAST_ACCOUNT · 3 · 5 · 7 …)은 실패 — 칩은 서버 한국어 message 를 그대로 싣는다(D-23 ④).
 *     12 는 op 4 의 마지막 계좌 제거와 op 2 의 서버 마지막 사용자 삭제 둘 다에 온다(gh-trade 인박스 261007) —
 *     둘 다 서버별 실패 칩이고, relay HTTP 409 `LAST_ACCOUNT`(DB 의도 업무 거부)와는 이름만 같다.
 *   - 13 BAD_ORDER_ENDPOINT(op 1 · op 3 주문자 IP/MAC 형식 오류 · gh-trade 인박스 261010)도 실패 — 칩은 서버 문구 그대로.
 *   - op 6 SetAccountBudget · op 7 SetAccountFee(gh-trade 41 · 인박스 261027-account-budget/pnl) — code 0 만 반영됨. 서버 「변경 없음」 도
 *     code 0. code 1 = 구 서버(op 모름) 또는 범위 밖 — 화면은 「서버 미지원 · <message 원문>」(D-06 · 문장 대조 없음).
 *   - op 8 SetLaunchPlan · op 9 GetLaunchPlan(gh-trade 43 · 인박스 261028-launch-plan-contract) — code 0 만 ok · 같은 값 = code 0
 *     「변경 없음」 · 범위 · 순서 · 대상 밖 · 폭 거부는 code 1 + 고정 문구(화면 「KB120 실패: <message>」 · 구 서버 「알 수 없는 명령입니다」 만
 *     「서버 미지원」 — 웹 `saveResultViewOf`) · 10 · 11 도 실패.
 *   - op 10 SetLaunchTailProbe(quick-261107-l7w · gh-trade-70 합의) — code 0 만 ok · 같은 값 = code 0 「변경 없음」 · 범위 밖 ·
 *     구 서버(op 모름 「알 수 없는 명령입니다」)는 code 1.
 *   - op 11 AdjustAccountBudget(Phase 45 · gh-trade 인박스 261203-budget-sync-op11) — code 0 만 ok · 14 ~ 17(위치 없음 · 같은 epoch ·
 *     저널 없음 · 위치 불일치)과 구 서버 code 1 은 실패.
 */
export function interpretAdminResult(op: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11, code: number): "ok" | "failed" {
  if (code === 0) return "ok";
  if (op === 4 && code === 8) return "ok";
  if (op === 2 && code === 4) return "ok";
  return "failed";
}

// ─────────────────────────────────────────────────────────────────────────────
// 개요 파생 — Express GET /api/admin/users · GET /api/admin/servers
// ─────────────────────────────────────────────────────────────────────────────

const ROLE_ORDER: Readonly<Record<AppRole, number>> = { admin: 0, trader: 1, viewer: 2 };
const BROKER_ORDER: readonly DmaBroker[] = ["KB", "KYOBO"];

/**
 * 서버 레지스트리 정렬 한 벌 — 증권사(KB → KYOBO · 목록 밖 증권사는 맨 뒤) → `sortOrder` 오름차순 → `key` 사전순.
 * 서버 관리 화면(`deriveAdminServersOverview`)과 발사 서버 목록(`launchServerKeysOf` · quick-261203-che)이 함께 쓴다 —
 * 두 화면의 서버 순서가 갈라지지 않게 정렬 규칙을 두 벌 두지 않는다.
 */
export function compareRegistryServers(
  a: { key: string; broker: DmaBroker; sortOrder: number },
  b: { key: string; broker: DmaBroker; sortOrder: number },
): number {
  const rank = (broker: DmaBroker): number => {
    const i = BROKER_ORDER.indexOf(broker);
    return i === -1 ? BROKER_ORDER.length : i;
  };
  return rank(a.broker) - rank(b.broker) || a.sortOrder - b.sortOrder || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

function pairKey(dmaUserId: string, serverKey: string): string {
  return `${dmaUserId}\u0000${serverKey}`;
}

function fieldsOf(r: AdminAccountFields): AdminAccountFields {
  return {
    accountNo: r.accountNo,
    name: r.name,
    branchNo: r.branchNo,
    traderId: r.traderId,
    priority: r.priority,
  };
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** raw 를 한 번 색인해 두고 (유저, 서버) 마다 판정한다. */
interface RawIndex {
  /** 87 을 받은 서버. */
  known: Set<string>;
  snapByPair: Map<string, AdminAccountFields[]>;
  /** DMA id → 87 에 그 유저가 있는 서버들. */
  snapServersByUser: Map<string, Set<string>>;
  intentByUser: Map<string, AdminIntentRow[]>;
  resultByPair: Map<string, AdminResultRow>;
  serverOrder: Map<string, number>;
  /** 증권사 → 기본 주문 서버 키(`servers[].isOrderServer` 첫 행 · 29-37). 없는 증권사는 키 없음. */
  defaultOrderServer: Map<DmaBroker, string>;
}

function indexRaw(raw: AdminUsersRaw): RawIndex {
  const snapByPair = new Map<string, AdminAccountFields[]>();
  const snapServersByUser = new Map<string, Set<string>>();
  for (const r of raw.snapshotAccounts) {
    pushTo(snapByPair, pairKey(r.dmaUserId, r.serverKey), fieldsOf(r));
    const set = snapServersByUser.get(r.dmaUserId);
    if (set) set.add(r.serverKey);
    else snapServersByUser.set(r.dmaUserId, new Set([r.serverKey]));
  }
  const intentByUser = new Map<string, AdminIntentRow[]>();
  for (const r of raw.intent) pushTo(intentByUser, r.dmaUserId, r);
  const defaultOrderServer = new Map<DmaBroker, string>();
  for (const s of raw.servers) {
    if (s.isOrderServer === true && !defaultOrderServer.has(s.broker)) defaultOrderServer.set(s.broker, s.key);
  }
  // (dma_user_id, server_key) PK 라 1행이지만, 섞여 오면 가장 최근 것.
  const resultByPair = new Map<string, AdminResultRow>();
  for (const r of raw.results) {
    const k = pairKey(r.dmaUserId, r.serverKey);
    const prev = resultByPair.get(k);
    if (!prev || prev.at < r.at) resultByPair.set(k, r);
  }
  return {
    known: new Set(raw.snapshots.map((s) => s.serverKey)),
    snapByPair,
    snapServersByUser,
    intentByUser,
    resultByPair,
    serverOrder: new Map(raw.servers.map((s, i) => [s.key, i])),
    defaultOrderServer,
  };
}

/** 레지스트리 순 — 레지스트리에 없는 키는 뒤로, 키 순. */
function serverComparator(order: Map<string, number>) {
  return (a: string, b: string): number => {
    const ia = order.get(a) ?? Number.MAX_SAFE_INTEGER;
    const ib = order.get(b) ?? Number.MAX_SAFE_INTEGER;
    if (ia !== ib) return ia - ib;
    return a < b ? -1 : a > b ? 1 : 0;
  };
}

/** 그 서버에서 아직 할 일이 남았는가 — 87 을 모르면 남은 것으로 본다. */
function hasPendingWork(diff: ServerAccountsDiff): boolean {
  if (!diff.known) return true;
  return diff.missing.length > 0 || diff.changed.length > 0 || diff.toRemove.length > 0;
}

/**
 * 할 일이 남은 칩 — 최근 결과가 failed 면 err(서버 한국어 message 그대로, D-23 ④) · timeout 이면 err 「응답 없음」
 * (시트 응답 칩과 같은 색 · 문구 — 29-40 IN-02) · 그 밖은 warn.
 */
function pendingTone(idx: RawIndex, dmaUserId: string, serverKey: string): Omit<AdminReflectChip, "serverKey"> {
  const r = idx.resultByPair.get(pairKey(dmaUserId, serverKey));
  if (r?.outcome === "failed") return { tone: "err", message: r.message };
  if (r?.outcome === "timeout") return { tone: "err", message: "응답 없음" };
  return { tone: "warn", message: null };
}

/** (유저, 서버) 1개의 판정 — planner 와 같은 diffServerAccounts 입력 구성. */
interface ServerJudgement {
  serverKey: string;
  rows: AdminIntentRow[];
  diff: ServerAccountsDiff;
  /** 아직 반영되지 않은 정규화 계좌번호(missing · changed · toRemove). */
  pendingKeys: Set<string>;
}

function judgeUser(idx: RawIndex, dmaUserId: string): ServerJudgement[] {
  const rowsByServer = new Map<string, AdminIntentRow[]>();
  for (const r of idx.intentByUser.get(dmaUserId) ?? []) pushTo(rowsByServer, r.serverKey, r);
  const keys = new Set([...rowsByServer.keys(), ...(idx.snapServersByUser.get(dmaUserId) ?? [])]);
  return [...keys].sort(serverComparator(idx.serverOrder)).map((serverKey) => {
    const rows = rowsByServer.get(serverKey) ?? [];
    const snapAccounts = idx.snapByPair.get(pairKey(dmaUserId, serverKey));
    const diff = diffServerAccounts({
      active: rows.filter((r) => r.state === "active").map(fieldsOf),
      removing: rows.filter((r) => r.state === "removing").map(fieldsOf),
      snapshotUser: snapAccounts ? { accounts: snapAccounts } : null,
      snapshotKnown: idx.known.has(serverKey),
    });
    const pendingKeys = new Set(
      diff.known ? [...diff.missing, ...diff.changed, ...diff.toRemove].map((a) => a.accountNo) : [],
    );
    return { serverKey, rows, diff, pendingKeys };
  });
}

/** 유저 행 칩 — 의도가 있는 서버는 diff 판정, 87 에만 그 유저가 있는 서버는 only. */
function userChips(idx: RawIndex, dmaUserId: string, judged: ServerJudgement[]): AdminReflectChip[] {
  return judged.map(({ serverKey, rows, diff }) => {
    if (rows.length === 0) return { serverKey, tone: "only", message: null };
    if (!hasPendingWork(diff)) return { serverKey, tone: "ok", message: null };
    return { serverKey, ...pendingTone(idx, dmaUserId, serverKey) };
  });
}

interface AccountDraft {
  broker: DmaBroker;
  fields: AdminAccountFields;
  hasActive: boolean;
  /** 의도 행이 있는 계좌인가 — 87 전용 계좌는 주문 서버 두 필드가 null. */
  hasIntent: boolean;
  /** active 행의 `isOrder` 서버(removing 행의 isOrder 는 비정상 — 보지 않는다). */
  orderServer: string | null;
  servers: AdminAccountView["servers"];
  serverOnlyOn: string[];
}

/** 주문자 IP/MAC 색인 — serverKey → (dmaUserId + "\u0000" + 정규화 계좌번호) → 87 값. 서버 키 없음 = 그 서버 87 모름. */
type OrderEndpointIndex = Map<string, Map<string, AdminOrderEndpoint>>;

const endpointKey = (dmaUserId: string, accountNo: string) => `${dmaUserId}\u0000${normalizeAccountNo(accountNo)}`;

function indexOrderEndpoints(endpoints: AdminOrderEndpointsRaw | null | undefined): OrderEndpointIndex {
  const idx: OrderEndpointIndex = new Map();
  for (const [serverKey, rows] of Object.entries(endpoints?.servers ?? {})) {
    const byAccount = new Map<string, AdminOrderEndpoint>();
    for (const r of rows) {
      const k = endpointKey(r.dmaUserId, r.accountNo);
      if (!byAccount.has(k)) byAccount.set(k, { orderIp: r.orderIp, orderMac: r.orderMac });
    }
    idx.set(serverKey, byAccount);
  }
  return idx;
}

/**
 * 예수금 · 비용률 색인 — serverKey → 정규화 계좌번호 → 87 행들(입력 순). 서버 키 없음 = 그 서버 87 모름.
 * IP/MAC 과 달리 키에 dmaUserId 를 넣지 않는다 — 예수금 · 비용률은 서버의 **계좌** 값이다(op 3 이 다른 유저가 가진 계좌를 더하면 그
 * 값을 복사한다 · 인박스 261027-account-budget). 그래서 그 DMA 유저 행을 우선하되, 없으면 같은 계좌의 다른 유저 행을 쓴다.
 */
export type AccountCostIndex = Map<string, Map<string, AdminAccountCostRow[]>>;

export function indexAccountCosts(costs: AdminAccountCostsRaw | null | undefined): AccountCostIndex {
  const idx: AccountCostIndex = new Map();
  for (const [serverKey, rows] of Object.entries(costs?.servers ?? {})) {
    const byAccount = new Map<string, AdminAccountCostRow[]>();
    for (const r of rows) {
      const k = normalizeAccountNo(r.accountNo);
      const list = byAccount.get(k);
      if (list) list.push(r);
      else byAccount.set(k, [r]);
    }
    idx.set(serverKey, byAccount);
  }
  return idx;
}

/** 한 서버 · 한 계좌의 값 — 그 DMA 유저 행 우선 · 예수금은 67 live(null 아님) 우선 · 없으면 87. 행이 없으면 null. */
export function accountCostOf(rows: AdminAccountCostRow[] | undefined, dmaUserId: string): AdminAccountCost | null {
  const r = rows?.find((x) => x.dmaUserId === dmaUserId) ?? rows?.[0];
  if (!r) return null;
  const fee = { feePpm: r.feePpm, sellTaxPpm: r.sellTaxPpm };
  return r.liveBudgetKrw !== null
    ? { budgetKrw: r.liveBudgetKrw, ...fee, budgetSource: "live" }
    : { budgetKrw: r.budgetKrw, ...fee, budgetSource: "snapshot" };
}

/** 계좌 줄 — 의도 계좌의 등록 서버별 칩 + 87 에만 있는 서버(serverOnlyOn). 의도에 없는 87 계좌도 줄로 보인다. */
function userAccounts(
  idx: RawIndex,
  dmaUserId: string,
  judged: ServerJudgement[],
  endpoints: OrderEndpointIndex,
  costs: AccountCostIndex,
): { accounts: AdminAccountView[]; accountCount: number } {
  const drafts = new Map<string, AccountDraft>();
  const keyOf = (broker: DmaBroker, accountNo: string) => `${broker}\u0000${normalizeAccountNo(accountNo)}`;

  for (const j of judged) {
    for (const r of j.rows) {
      const fields = { ...fieldsOf(r), accountNo: normalizeAccountNo(r.accountNo) };
      const k = keyOf(r.broker, r.accountNo);
      let d = drafts.get(k);
      if (!d) {
        d = { broker: r.broker, fields, hasActive: false, hasIntent: true, orderServer: null, servers: [], serverOnlyOn: [] };
        drafts.set(k, d);
      }
      if (r.state === "active" && !d.hasActive) {
        d.fields = fields; // 값은 active 행이 정본
        d.hasActive = true;
      }
      if (r.state === "active" && r.isOrder === true) d.orderServer = r.serverKey;
      const reflected = j.diff.known && !j.pendingKeys.has(fields.accountNo);
      const chip = reflected
        ? { tone: "ok" as const, message: null }
        : pendingTone(idx, dmaUserId, j.serverKey);
      d.servers.push({ serverKey: j.serverKey, ...chip, state: r.state });
    }
  }

  // 87 에만 있는 계좌 — 그 서버 의도에 없는 것(diff.serverOnly). 표시만, 지우지 않는다(D-23 ⑤).
  for (const j of judged) {
    if (!j.diff.known) continue;
    const broker = brokerOfServerKey(j.serverKey);
    if (!broker) continue;
    for (const a of j.diff.serverOnly) {
      const k = keyOf(broker, a.accountNo);
      const d = drafts.get(k);
      if (d) d.serverOnlyOn.push(j.serverKey);
      else {
        drafts.set(k, {
          broker,
          fields: a,
          hasActive: false,
          hasIntent: false,
          orderServer: null,
          servers: [],
          serverOnlyOn: [j.serverKey],
        });
      }
    }
  }

  const bySrv = serverComparator(idx.serverOrder);
  const list = [...drafts.values()].sort(
    (a, b) => BROKER_ORDER.indexOf(a.broker) - BROKER_ORDER.indexOf(b.broker) || compareAccounts(a.fields, b.fields),
  );
  /** 의도 계좌의 active 등록 서버마다 87 값 · 모르면 null(D-09 · D-10). 87 전용 계좌는 {}. */
  const orderEndpointsOf = (d: AccountDraft): Record<string, AdminOrderEndpoint | null> => {
    const out: Record<string, AdminOrderEndpoint | null> = {};
    if (!d.hasIntent) return out;
    const k = endpointKey(dmaUserId, d.fields.accountNo);
    for (const s of d.servers) {
      if (s.state === "active") out[s.serverKey] = endpoints.get(s.serverKey)?.get(k) ?? null;
    }
    return out;
  };
  /** 의도 계좌의 active 등록 서버마다 예수금 · 비용률 · 모르면 null(D-05). 87 전용 계좌는 {}. 칩 · drift 와 무관(D-04). */
  const costsOf = (d: AccountDraft): Record<string, AdminAccountCost | null> => {
    const out: Record<string, AdminAccountCost | null> = {};
    if (!d.hasIntent) return out;
    const k = normalizeAccountNo(d.fields.accountNo);
    for (const s of d.servers) {
      if (s.state === "active") out[s.serverKey] = accountCostOf(costs.get(s.serverKey)?.get(k), dmaUserId);
    }
    return out;
  };
  return {
    accounts: list.map((d) => {
      const servers = d.servers.sort((a, b) => bySrv(a.serverKey, b.serverKey));
      return {
        broker: d.broker,
        ...d.fields,
        servers,
        serverOnlyOn: d.serverOnlyOn.sort(bySrv),
        orderServer: d.hasIntent ? d.orderServer : null,
        defaultOrderServer: d.hasIntent ? (idx.defaultOrderServer.get(d.broker) ?? null) : null,
        orderEndpoints: orderEndpointsOf(d),
        costs: costsOf(d),
      };
    }),
    accountCount: list.filter((d) => d.hasActive).length,
  };
}

/** 87 에만 있고 어떤 웹 사용자에도 연결되지 않은 DMA id 행. */
function serverOnlyUsers(raw: AdminUsersRaw, idx: RawIndex): AdminServerOnlyUser[] {
  const linked = new Set(raw.appUsers.map((u) => u.dmaUserId).filter((id): id is string => id !== null));
  const accounts = new Map<string, Set<string>>();
  for (const r of raw.snapshotAccounts) {
    if (linked.has(r.dmaUserId)) continue;
    const set = accounts.get(r.dmaUserId) ?? new Set<string>();
    set.add(`${brokerOfServerKey(r.serverKey) ?? r.serverKey}\u0000${normalizeAccountNo(r.accountNo)}`);
    accounts.set(r.dmaUserId, set);
  }
  const bySrv = serverComparator(idx.serverOrder);
  return [...accounts.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((dmaUserId) => ({
      dmaUserId,
      servers: [...(idx.snapServersByUser.get(dmaUserId) ?? [])].sort(bySrv),
      accountCount: accounts.get(dmaUserId)?.size ?? 0,
    }));
}

function timeDesc(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return tb - ta;
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * `admin_users_raw()` 한 덩이 → 목록 행 · 칩 · 계좌 줄 · 「서버에만 있음」 행 · 승인 대기(D-03 · D-14).
 * 칩 판정은 `diffServerAccounts` 그대로 — relay planner 가 같은 diff 로 op 를 만든다.
 *
 * `endpoints`(Phase 30 · D-09) = relay 87 캐시의 주문자 IP/MAC(`GET /internal/admin/order-endpoints`) — 의도 계좌마다 active 등록
 * 서버별 `orderEndpoints` 를 채운다. null/생략(relay 조회 실패 · 옛 호출)이면 전부 null(「확인 전」) — 두 경우 출력이 같다.
 *
 * `costs`(Phase 36 · D-05) = relay 87 캐시의 예수금 · 비용률 + 67 live 예수금(`GET /internal/admin/account-costs`) — 같은 규칙으로
 * 계좌마다 `costs` 를 채운다(null/생략 = 전부 null). 칩 · drift 판정은 costs 유무와 무관하다(D-04).
 *
 * Phase 45: `costs.budgetSync` 가 객체면 `budgetSync` 로, `costs.offline` 이 배열이면 `offlineServers` 로 그대로 넘긴다(없으면 키 없음).
 */
export function deriveAdminUsersOverview(
  raw: AdminUsersRaw,
  endpoints?: AdminOrderEndpointsRaw | null,
  costs?: AdminAccountCostsRaw | null,
): AdminUsersOverview {
  const idx = indexRaw(raw);
  const endpointIdx = indexOrderEndpoints(endpoints);
  const costIdx = indexAccountCosts(costs);
  const users: AdminUserView[] = [...raw.appUsers]
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (a.email < b.email ? -1 : a.email > b.email ? 1 : 0))
    .map((u) => {
      const head = {
        email: u.email,
        role: u.role,
        dmaUserId: u.dmaUserId,
        signedUp: u.signedUp,
        adminMenus: u.adminMenus ?? [],
      };
      if (!u.dmaUserId) return { ...head, accountCount: 0, servers: [], accounts: [] };
      const judged = judgeUser(idx, u.dmaUserId);
      const { accounts, accountCount } = userAccounts(idx, u.dmaUserId, judged, endpointIdx, costIdx);
      return { ...head, accountCount, servers: userChips(idx, u.dmaUserId, judged), accounts };
    });
  return {
    users,
    pending: raw.pending
      .map((p) => ({ email: p.email, signedUpAt: p.signedUpAt }))
      .sort((a, b) => timeDesc(a.signedUpAt, b.signedUpAt)),
    serverOnly: serverOnlyUsers(raw, idx),
    servers: raw.servers,
    // Phase 45 — relay 상태를 그대로 넘긴다. 키가 없으면 개요에도 키가 없다(「확인 전」 · 빈 값으로 채우지 않는다).
    ...(costs?.budgetSync != null && typeof costs.budgetSync === "object" ? { budgetSync: costs.budgetSync } : {}),
    ...(Array.isArray(costs?.budgetSyncUnknown) && costs.budgetSyncUnknown.length > 0
      ? { budgetSyncUnknown: costs.budgetSyncUnknown }
      : {}),
    ...(Array.isArray(costs?.offline) ? { offlineServers: costs.offline } : {}),
  };
}

/**
 * 계좌 하나가 87(users.toml)에 있다고 볼 수 있는 서버(30 IN-02 · `findSharedAccountHolders` 전용) — 판정 근거는 그 함수 주석.
 * removing 칩 ok = 87 에서 이미 지워짐(`userAccounts` 의 reflected) · ok 아님 = 아직 있음(toRemove) 또는 87 모름.
 */
function presentOn87(a: Pick<AdminAccountView, "servers" | "serverOnlyOn" | "orderEndpoints">): Set<string> {
  const out = new Set(a.serverOnlyOn);
  for (const s of a.servers) {
    const present =
      s.state === "active" ? s.tone === "ok" || a.orderEndpoints?.[s.serverKey] != null : s.tone !== "ok";
    if (present) out.add(s.serverKey);
  }
  return out;
}

/** 같은 계좌를 함께 쓰는 다른 DMA 사용자(Phase 30 · D-18) — `servers` = 이 계좌 저장이 가는 서버 중 그 사용자도 그 계좌를 가진 서버. */
export interface SharedAccountHolder {
  dmaUserId: string;
  servers: string[];
}

/**
 * 공유 계좌 판정(Phase 30 · D-18 · UI-SPEC Addendum A2) — 개요 사용자 중 **다른** DMA 사용자가 같은 증권사 · 같은 정규화 계좌번호
 * (`normalizeAccountNo`)의 계좌를 가지고 있고, 그 계좌가 **87 에 있는 서버**(아래 `presentOn87`)가 입력 `servers`(이 계좌의 active
 * 등록 서버 = 저장이 가는 서버)와 하나 이상 겹치면 그 사용자를 돌려준다. 결과는 dmaUserId 오름차순(코드 단위) · 같은 dmaUserId 는
 * 서버를 합쳐 한 항목 · 각 `servers` 는 입력 순서. 자기 자신 · DMA 없는 웹 사용자는 넣지 않는다. 순수 함수 · 개요 데이터만 읽는다.
 *
 * - gh-trade 전파(op 3 이 orderIp/orderMac 을 바꾸면 같은 계좌번호를 가진 다른 사용자에 같은 값)는 서버별 users.toml 안에서만
 *   일어난다(D-18) — 겹치는 서버가 없으면 함께 바뀌지 않으므로 넣지 않는다.
 * - 서버 집합은 의도가 아니라 **87 반영 상태**다(30 IN-02) — gh-trade 는 users.toml 에 지금 있는 계좌에만 전파한다.
 *   `serverOnlyOn` · active 이고 반영됨(칩 ok) · active 이고 relay 87 캐시에 값이 있음(`orderEndpoints[서버]` non-null — 칩이 이름 등
 *   다른 필드 미반영으로 ok 가 아니어도 계좌는 87 에 있다) · removing 인데 아직 지워지지 않음(칩 ok 아님 = toRemove 대기 · 87 을
 *   모르면 있다고 본다). active 미반영 계좌(87 에 아직 없음)와 지워진 removing 행은 넣지 않는다.
 *   남는 근사: active 미반영 칩이 「87 에 있지만 다른 필드가 다름」 이고 relay 87 조회도 실패한 경우는 빠진다(개요가 둘을 가르지 않는다).
 * - gh-trade 가 함께 쓰는 사용자에게 옮기는 값은 주문자 IP · MAC 뿐이다(지점번호 · 거래자ID · 계좌명은 옮기지 않는다) — 안내 문구도
 *   IP · MAC 만 말한다.
 * - 한계: 웹 사용자에 연결되지 않은 87 전용 DMA id(「서버에만 있음」 사용자 행)는 개요에 계좌번호가 없어 나오지 않는다 — gh-trade
 *   전파는 그 사용자에게도 적용된다.
 */
export function findSharedAccountHolders(input: {
  users: readonly Pick<AdminUserView, "dmaUserId" | "accounts">[];
  dmaUserId: string;
  broker: DmaBroker;
  accountNo: string;
  servers: readonly string[];
}): SharedAccountHolder[] {
  const no = normalizeAccountNo(input.accountNo);
  const byUser = new Map<string, Set<string>>();
  for (const u of input.users) {
    if (u.dmaUserId === null || u.dmaUserId === input.dmaUserId) continue;
    for (const a of u.accounts) {
      if (a.broker !== input.broker || normalizeAccountNo(a.accountNo) !== no) continue;
      const theirs = presentOn87(a);
      const overlap = input.servers.filter((k) => theirs.has(k));
      if (overlap.length === 0) continue;
      const set = byUser.get(u.dmaUserId) ?? new Set<string>();
      for (const k of overlap) set.add(k);
      byUser.set(u.dmaUserId, set);
    }
  }
  return [...byUser.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dmaUserId, set]) => ({ dmaUserId, servers: input.servers.filter((k) => set.has(k)) }));
}

/**
 * `admin_servers_raw()` + relay 상태 → 증권사 그룹 카드(D-17). KB → KYOBO 고정 순 · 그룹 안은 sortOrder → key ·
 * userCount = 그 서버 87 의 DMA id 수(87 이 없으면 0) · relay 상태가 없으면(조회 실패 · 항목 없음) status null.
 */
export function deriveAdminServersOverview(
  raw: AdminServersRaw,
  live: Record<string, AdminServerLiveStatus> | null,
): AdminServersOverview {
  const counts = new Map(raw.userCounts.map((c) => [c.serverKey, c.users]));
  const views: AdminServerView[] = raw.servers.map((s) => ({
    key: s.key,
    broker: s.broker,
    host: s.host,
    port: s.port,
    enabled: s.enabled,
    isOrderServer: s.isOrderServer,
    isQuotePrimary: s.isQuotePrimary,
    sortOrder: s.sortOrder,
    userCount: counts.get(s.key) ?? 0,
    status: live?.[s.key] ?? null,
  }));
  return {
    groups: BROKER_ORDER.map((broker) => ({
      broker,
      servers: views
        .filter((v) => v.broker === broker)
        .sort(compareRegistryServers),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 서버 간 예수금 동기화 판정(Phase 45 · D-14 · D-15 · D-18 · UI-SPEC 「상태 판정표」)
//   계좌 시트 블록 · 목록 행 칩 · (정산은 settlement.ts 가 같은 키로) 한 벌을 쓴다.
//   판정은 상태 종류 · 숫자만 돌려준다 — 화면 문구는 webapp 이 UI-SPEC 문구 정본으로 고른다.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 계좌 동기화 상태 맵의 키 — `${증권사}:${정규화 계좌번호}`. relay(상태를 실음) · webapp(블록 · 행 칩) · 정산이 같은 키를 쓴다.
 * 계좌번호는 구분 기호 `-` 를 뺀 뒤 `normalizeAccountNo`(앞뒤 공백 · 앞 0) — 화면에 하이픈을 넣어 보이는 번호도 같은 키가 된다.
 * `normalizeAccountNo` 자체는 gh-trade 이식본이라 바꾸지 않는다.
 */
export function budgetSyncKey(broker: DmaBroker, accountNo: string): string {
  return `${broker}:${normalizeAccountNo(accountNo.replace(/-/g, ""))}`;
}

/**
 * 게이트 거절 code(relay · Express 409 · 웹 `errorCode` 분기 — **문장 대조 금지** · 검토 Warning 3).
 * BUSY = 방금 체결 · 전달 중 · NOT_READY = 체결 기록을 아직 확인 못 함. 둘 다 「어느 서버에도 안 감」 이다.
 */
export const ADMIN_BUDGET_SYNC_BUSY = "BUDGET_SYNC_BUSY" as const;
export const ADMIN_BUDGET_SYNC_NOT_READY = "BUDGET_SYNC_NOT_READY" as const;

/** 게이트 거절 code 둘 중 하나인가 — server 는 둘 다 「어느 서버에도 안 감」 으로 다루고, 웹은 code 로 문구를 고른다. */
export function isBudgetSyncGateCode(
  code: unknown,
): code is typeof ADMIN_BUDGET_SYNC_BUSY | typeof ADMIN_BUDGET_SYNC_NOT_READY {
  return code === ADMIN_BUDGET_SYNC_BUSY || code === ADMIN_BUDGET_SYNC_NOT_READY;
}

/**
 * 블록 상태 — none 대상 아님(블록 없음) · unknown 확인 전 · off 시작 전 · on 켜짐(전달 중 포함) · diverged 값이 달라요 ·
 * paused 사람이 멈춤 · stopped 저절로 멈춤. 「시작 전」 의 값 같음 / 다름 두 갈래는 `sameValues` 로 가른다(합쳐 9종).
 */
export type BudgetSyncStatus = "none" | "unknown" | "off" | "on" | "diverged" | "paused" | "stopped";

export interface BudgetSyncViewInput {
  /**
   * relay 상태 — `undefined` = 상태 맵을 못 읽음(「확인 전」) · `null` = 맵은 읽었는데 그 계좌 행이 없음(「시작 전」).
   * 호출부는 `overview.budgetSync === undefined ? undefined : (overview.budgetSync[budgetSyncKey(…)] ?? null)` 로 만든다.
   */
  state: AdminBudgetSyncAccount | null | undefined;
  /** 그 계좌의 active 등록 서버 · 등록 순. budgetKrw null = 값 모름 · 0 = 미설정(아는 값 0). connected false = admin 연결 끊김. */
  servers: { serverKey: string; budgetKrw: number | null; connected: boolean }[];
  /** 유효 주문 서버 — 기존 `resolveEffectiveOrderServer` 결과(새 판정을 만들지 않는다). 정할 수 없으면 null. */
  orderServer: string | null;
}

export interface BudgetSyncView {
  status: BudgetSyncStatus;
  orderServer: string | null;
  /** 입력 서버를 주문 서버 먼저 · 나머지 등록 순으로 다시 늘어놓은 것. */
  servers: BudgetSyncViewInput["servers"];
  /** 붙어 있고 값을 아는 서버가 모두 주문 서버 값과 같은가 — 기준(주문 서버 값)을 모르면 true(경고하지 않는다). */
  sameValues: boolean;
  /** 주문 서버와 값이 다른 서버(등록 순) · deltaKrw = 그 서버 − 주문 서버. */
  differs: { serverKey: string; budgetKrw: number; deltaKrw: number }[];
  /** paused 일 때만 그 시각 · 그 밖 null. */
  pausedAt: string | null;
  /** stopped 일 때만 relay 가 준 이유(순서 · 서버 키 그대로) · 그 밖 빈 배열. */
  stopReasons: AdminBudgetSyncStopReason[];
}

/**
 * 계좌 시트 「서버 간 동기화」 블록 판정(UI-SPEC 상태 판정표). 평가 순서: **none → unknown → 모드**.
 *
 * 1. 대상 아님(`none`) — 등록 서버 2대 미만이거나 예수금 값이 0 보다 큰 서버가 없다. 상태를 못 읽어도 none 이 먼저다.
 * 2. 상태 맵을 못 읽음(`state === undefined`) → `unknown`(「확인 전」).
 * 3. 행 없음(`null`) · 모드 off → `off`(시작 전) · 모드 on → 따라잡았고(`caughtUp`) 값이 다르면 `diverged`, 아니면 `on`
 *    (전달 중 수 초의 차이는 경고하지 않는다 · D-15) · paused → `paused` · stopped → `stopped`.
 *
 * 값 비교(`sameValues` · `differs`)는 상태와 무관하게 늘 계산한다 — 멈춤 · 확인 전 상태에서도 화면이 다른 값 글자색을 칠한다.
 * 붙어 있고(`connected`) 값을 아는(`budgetKrw !== null`) 서버만 주문 서버 값과 견준다(끊긴 서버는 돌아온 뒤 대조 · D-09).
 * 예수금 0 은 아는 값 0 이다. 주문 서버가 없거나 · 목록에 없거나 · 끊겼거나 · 값을 모르면 기준이 없으므로 `sameValues` true ·
 * `differs` 빈 배열(경고하지 않는다).
 */
export function budgetSyncViewOf(input: BudgetSyncViewInput): BudgetSyncView {
  const { state, servers } = input;
  const order = input.orderServer !== null ? servers.find((s) => s.serverKey === input.orderServer) : undefined;
  const ordered = order ? [order, ...servers.filter((s) => s !== order)] : [...servers];

  const differs: BudgetSyncView["differs"] = [];
  if (order && order.connected && order.budgetKrw !== null) {
    const base = order.budgetKrw;
    for (const s of servers) {
      if (s === order || !s.connected || s.budgetKrw === null) continue;
      if (s.budgetKrw !== base) differs.push({ serverKey: s.serverKey, budgetKrw: s.budgetKrw, deltaKrw: s.budgetKrw - base });
    }
  }
  const sameValues = differs.length === 0;

  const isTarget = servers.length >= 2 && servers.some((s) => s.budgetKrw !== null && s.budgetKrw > 0);
  let status: BudgetSyncStatus;
  if (!isTarget) status = "none";
  else if (state === undefined) status = "unknown";
  else if (state === null || state.mode === "off") status = "off";
  else if (state.mode === "on") status = state.caughtUp && !sameValues ? "diverged" : "on";
  else status = state.mode;

  return {
    status,
    orderServer: input.orderServer,
    servers: ordered,
    sameValues,
    differs,
    pausedAt: status === "paused" ? (state?.pausedAt ?? null) : null,
    stopReasons: status === "stopped" ? (state?.stopReasons ?? []) : [],
  };
}

/** 목록 행 칩(UI-SPEC ④) — 값이 달라요 · 사람이 멈춤 · 저절로 멈춤만. 멈춘 계좌는 값이 달라도 멈춤 칩만(상태가 하나라서). */
export function budgetSyncRowChipOf(view: BudgetSyncView):"diverged" | "paused" | "stopped" | null {
  switch (view.status) {
    case "diverged":
    case "paused":
    case "stopped":
      return view.status;
    default:
      return null;
  }
}
