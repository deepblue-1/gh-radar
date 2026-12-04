/**
 * admin-api — Phase 29 웹 Admin(`/admin/*`) 의 Express API 클라이언트 한 벌 (D-07 · 29-13 라우트 표).
 *
 * ① 브라우저는 Admin 표를 Supabase 로 직접 읽거나 쓰지 않는다 (D-07)
 *   모든 읽기 · 쓰기는 Express `/api/admin/*` 를 지난다. Express 가 `requireAuth` → `requireAdmin` 관문을
 *   한 번 걸고, DB(service_role) · relay(내부 HTTP) 를 대신 부른다. 그래서 여기에는 `createClient()` 로
 *   표를 만지는 코드가 없다 — 있어야 할 이유도 없다.
 *
 * ② 경로 · 바디 · 응답 모양은 29-13 SUMMARY 「라우트 표」 가 정본이다
 *   타입은 `@gh-radar/shared` 의 Admin 계약을 그대로 쓴다. 뒤 플랜(29-17 · 29-18 · 29-19)은 이 파일을
 *   고치지 않고 부르기만 한다 — 그래서 표의 14경로를 지금 전부 둔다.
 *   quick 261106-lwu — 계좌 마스터 4경로(`/api/admin/accounts` GET · POST · `/:broker/:accountNo` PUT · DELETE)를 더했다.
 *   등록 · 삭제는 DB 만, 저장(PUT)은 연결된 사용자마다 relay 를 부른다(팬아웃 → `RELAY_TIMEOUT_MS`).
 *   quick 261106-ntl N-01 — `PUT /api/admin/accounts/:broker/:accountNo/budget` · `/fee`(예수금 · 수수료 · 매도세 — 연결 사용자마다 op 6/7
 *   팬아웃). per-user `…/dma-users/:dma/accounts/:b/:n/budget|fee` 는 서버에 남지만(배포 창 호환) 웹은 더 부르지 않는다.
 *   N-02 — 계좌 저장 바디에 선택 `orderEndpoint`(KB 주문자 IP/MAC · 연결 사용자마다 계좌 PUT 에 실린다).
 *   quick 261107-moq — `POST …/dma-users/:dma/accounts/:b/:n/server-only { action }`(「서버에만 있음」 계좌를 이 사용자에 연결 ·
 *   그 서버에서 빼기 — remove 는 relay 를 거쳐 서버까지 간다 → `RELAY_TIMEOUT_MS`).
 *   Phase 44 — `GET /api/admin/settlement`(정산 화면 — 계좌 4개 예수금 · 거래 · 정산 · `fetchSettlement`) ·
 *   `POST /api/admin/settlement/ledger/:id/retry`(못 보낸 예수금 다시 반영 · `retrySettlementLedger` → `SETTLEMENT_WRITE_TIMEOUT_MS`).
 *   44-10 — `POST /api/admin/settlement/ledger` · `PUT …/ledger/:id`(거래 저장 · 고치기 · `saveSettlementLedger`) ·
 *   `DELETE …/ledger/:id { reflect }`(거래 지우기 · `deleteSettlementLedger`) · `POST /api/admin/settlement/settles`(정산 확정 ·
 *   `confirmSettlement`) · `POST …/settles/:id/cancel { reflect }`(정산 취소 · `cancelSettlement`) — 넷 다 예수금 반영을 실을 수 있어
 *   `SETTLEMENT_WRITE_TIMEOUT_MS`.
 *
 *   quick 261121-n1b — `PATCH /api/admin/users/:email { adminMenus }`(trader 에게 매매손익 · 정산 메뉴 열기).
 *
 *   Phase 45 — `POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline { budgetKrw }`(서버 간 동기화 기준점 맞추기 ·
 *   `baselineAdminAccountBudgetSync`) · `POST …/budget-sync/pause`(동기화 멈춤 · `pauseAdminAccountBudgetSync`) — 둘 다 relay 를 거쳐 `RELAY_TIMEOUT_MS`.
 *
 * ③ 경로 조각은 전부 `encodeURIComponent`
 *   이메일(`@` · `+`) · DMA id · 계좌번호 · 서버 키가 경로에 들어간다. Express 5 가 퍼센트 디코딩을 한 번
 *   하므로(29-10 결정) 여기서 한 번만 인코딩한다.
 *
 * ④ relay 를 거치는 쓰기는 타임아웃을 늘린다
 *   Express → relay 왕복 상한이 15초(`RELAY_ADMIN_TIMEOUT_MS` 기본 · relay 요청 마감 10초 + 여유)라 `apiFetch` 기본 8초로는 서버가 아직
 *   결과를 모으는 중에 브라우저가 먼저 끊는다 — 그러면 반영은 됐는데 화면은 「실패」 를 말한다.
 *   relay 를 부를 수 있는 경로는 `RELAY_TIMEOUT_MS`(20초)를 쓴다.
 *
 * 오류는 `apiFetch` 의 `ApiClientError` 그대로다(`status` · `code` = 서버 `error.code` — `FORBIDDEN` ·
 * `SELF_LOCKOUT` · `LAST_ACCOUNT` · `RELAY_FAILED` …). 문구 해석은 화면 몫이다.
 */

import type {
  AdminAccountBudgetBody,
  AdminBudgetSyncBaselineBody,
  AdminBudgetSyncBaselineResponse,
  AdminAccountCreateBody,
  AdminAccountSaveBody,
  AdminAccountSaveResponse,
  AdminAccountsOverview,
  AdminAccountFeeBody,
  AdminCommandResponse,
  AdminCreateUserBody,
  AdminDmaInput,
  AdminMenu,
  AdminOrderServerBody,
  AdminOrderServerResponse,
  AdminPutAccountBody,
  AdminServerPatchBody,
  AdminServerResult,
  AdminServersOverview,
  AdminServerUpsertBody,
  AdminUsersOverview,
  AppRole,
  DmaBroker,
  SettlementCancelBody,
  SettlementDeleteBody,
  SettlementLedgerBody,
  SettlementSettleBody,
  SettlementView,
  SettlementWriteResponse,
} from "@gh-radar/shared";

import type { ApiFetchInit } from "./api";
import { authFetch } from "./auth-fetch";

/** relay 를 거칠 수 있는 요청의 브라우저 타임아웃 — 서버의 relay 상한(15초)보다 길게(위 ④). */
export const RELAY_TIMEOUT_MS = 20_000;

/** 허용 · 역할 쓰기 응답 — relay access reload 통보 결과(best-effort, 실패해도 200). */
export interface AdminWriteResponse {
  ok: true;
  relayNotified: boolean;
}

/** `POST /api/admin/users` 응답 — dma 를 실었으면 서버별 결과가 붙는다. */
export interface AdminCreateUserResponse extends AdminWriteResponse {
  results?: AdminServerResult[];
}

/**
 * `DELETE /api/admin/users/:email` 응답. 단독 DMA 사용자면 서버별 결과가 붙고, 일부 서버가 실패하면
 * `deleted: false` 로 행이 남는다(29-13 공유 판정 — 화면은 칩으로 보이고 「다시 삭제」 를 노출한다).
 */
export interface AdminDeleteUserResponse {
  ok: true;
  deleted: boolean;
  relayNotified: boolean;
  results?: AdminServerResult[];
}

/** `POST /api/admin/users/:email/dma` 응답. */
export interface AdminConnectDmaResponse extends AdminCommandResponse {
  relayNotified: boolean;
}

const enc = encodeURIComponent;

/** JSON 바디 요청 — Express `express.json()` 이 읽도록 Content-Type 을 단다. */
function jsonInit(method: string, body: unknown, extra: ApiFetchInit = {}): ApiFetchInit {
  return {
    ...extra,
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const userPath = (email: string) => `/api/admin/users/${enc(email)}`;
const dmaPath = (dmaUserId: string) => `/api/admin/dma-users/${enc(dmaUserId)}`;
const serverPath = (key: string) => `/api/admin/servers/${enc(key)}`;
const accountPath = (broker: DmaBroker, accountNo: string) => `/api/admin/accounts/${enc(broker)}/${enc(accountNo)}`;

// ─────────────────────────────────────────────────────────────────────────────
// 사용자 — 허용 · 역할 · 삭제 · DMA 연결
// ─────────────────────────────────────────────────────────────────────────────

/** 목록 · 칩 · 승인 대기 · 「서버에만 있음」 한 덩이(server 가 shared 파생 한 번). */
export function fetchAdminUsers(): Promise<AdminUsersOverview> {
  return authFetch<AdminUsersOverview>("/api/admin/users");
}

/** 허용 추가 · 승인(`{ email, role }`) · 생성 + DMA(`dma` 포함 — relay 경유). */
export function upsertAdminUser(body: AdminCreateUserBody): Promise<AdminCreateUserResponse> {
  return authFetch<AdminCreateUserResponse>(
    "/api/admin/users",
    jsonInit("POST", body, body.dma ? { timeoutMs: RELAY_TIMEOUT_MS } : {}),
  );
}

export function patchAdminRole(email: string, role: AppRole): Promise<AdminWriteResponse> {
  return authFetch<AdminWriteResponse>(userPath(email), jsonInit("PATCH", { role }));
}

/**
 * 어드민 메뉴 변경(quick 261121-n1b) — 같은 `PATCH /api/admin/users/:email` 에 `{ adminMenus }`. 배열 전체를 보낸다
 * (서버가 중복 제거 · `ADMIN_MENU_KEYS` 순서로 저장). trader 에게만 효력 · relay 통보 없음(`relayNotified: false`).
 */
export function patchAdminMenus(email: string, adminMenus: readonly AdminMenu[]): Promise<AdminWriteResponse> {
  return authFetch<AdminWriteResponse>(userPath(email), jsonInit("PATCH", { adminMenus }));
}

/**
 * 사용자 삭제. `skipDisabled`(29-34 WR-04) — 꺼진 서버에 등록된 사용자를 확인 다이얼로그가 「꺼진 서버의 등록은 DB 에서만
 * 지워요」 로 알린 뒤에만 켠다(`?skipDisabled=1` — relay 가 꺼진 서버에는 op 없이 DB 의도만 지운다).
 */
export function deleteAdminUser(
  email: string,
  opts: { skipDisabled?: boolean } = {},
): Promise<AdminDeleteUserResponse> {
  const path = opts.skipDisabled === true ? `${userPath(email)}?skipDisabled=1` : userPath(email);
  return authFetch<AdminDeleteUserResponse>(path, {
    method: "DELETE",
    timeoutMs: RELAY_TIMEOUT_MS,
  });
}

/** 기존 사용자에 DMA 연결 — 이미 연결돼 있으면 409 `DMA_LINKED`. */
export function connectAdminDma(email: string, dma: AdminDmaInput): Promise<AdminConnectDmaResponse> {
  return authFetch<AdminConnectDmaResponse>(
    `${userPath(email)}/dma`,
    jsonInit("POST", dma, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DMA 사용자 — relay 프록시(서버별 결과 배열)
// ─────────────────────────────────────────────────────────────────────────────

export function changeDmaPassword(dmaUserId: string, password: string): Promise<AdminCommandResponse> {
  return authFetch<AdminCommandResponse>(
    `${dmaPath(dmaUserId)}/password`,
    jsonInit("POST", { password }, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/** 계좌 추가 · 값 변경 · 등록 서버 집합 변경 — 계좌 단위로 서버 집합 전체를 보낸다. */
export function putDmaAccount(dmaUserId: string, body: AdminPutAccountBody): Promise<AdminCommandResponse> {
  return authFetch<AdminCommandResponse>(
    `${dmaPath(dmaUserId)}/accounts`,
    jsonInit("PUT", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/** 계좌 제거 — 마지막 계좌면 409 `LAST_ACCOUNT`(사용자 삭제로 가야 한다). */
export function removeDmaAccount(
  dmaUserId: string,
  broker: DmaBroker,
  accountNo: string,
): Promise<AdminCommandResponse> {
  return authFetch<AdminCommandResponse>(
    `${dmaPath(dmaUserId)}/accounts/${enc(broker)}/${enc(accountNo)}`,
    { method: "DELETE", timeoutMs: RELAY_TIMEOUT_MS },
  );
}

/** 「서버에만 있음」 계좌 동작(quick 261107-moq) — `link` = 이 사용자에 연결 · `remove` = 그 서버에서 빼기. */
export type ServerOnlyAccountAction = "link" | "remove";

/**
 * 87 에만 있는 그 계좌를 이 사용자에 연결(op 없음 · `{ results: [] }`)하거나 그 서버에서 뺀다(op 4/op 2 · 서버별 결과).
 * 이미 정리됐거나 화면이 오래됐으면 409 `NOT_SERVER_ONLY`.
 */
export function serverOnlyAccount(
  dmaUserId: string,
  broker: DmaBroker,
  accountNo: string,
  action: ServerOnlyAccountAction,
): Promise<AdminCommandResponse> {
  return authFetch<AdminCommandResponse>(
    `${dmaPath(dmaUserId)}/accounts/${enc(broker)}/${enc(accountNo)}/server-only`,
    jsonInit("POST", { action }, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/**
 * 계좌 주문 서버 지정(29-38 G-1 ⑦ · Express 29-37) — `serverKey` 는 그 계좌의 active 등록 서버 키, null 은 증권사 기본 주문 서버로
 * 되돌림. 등록 안 된 서버는 409 `ORDER_SERVER_NOT_REGISTERED`. relay 가 저장 · 지정 재적재 뒤 응답하므로 긴 타임아웃.
 */
export function setAccountOrderServer(
  dmaUserId: string,
  broker: DmaBroker,
  accountNo: string,
  serverKey: string | null,
): Promise<AdminOrderServerResponse> {
  const body: AdminOrderServerBody = { serverKey };
  return authFetch<AdminOrderServerResponse>(
    `${dmaPath(dmaUserId)}/accounts/${enc(broker)}/${enc(accountNo)}/order-server`,
    jsonInit("PUT", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/** 「다시 반영」 — DB 의도와 87 의 차이를 다시 보낸다. */
export function reconcileDmaUser(dmaUserId: string): Promise<AdminCommandResponse> {
  return authFetch<AdminCommandResponse>(`${dmaPath(dmaUserId)}/reconcile`, {
    method: "POST",
    timeoutMs: RELAY_TIMEOUT_MS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 서버 레지스트리
// ─────────────────────────────────────────────────────────────────────────────

/** 증권사 그룹 카드 — relay 상태 조회가 실패하면 각 서버 `status: null`. */
export function fetchAdminServers(): Promise<AdminServersOverview> {
  return authFetch<AdminServersOverview>("/api/admin/servers", { timeoutMs: RELAY_TIMEOUT_MS });
}

/** 「+ 서버」 — 기존 키면 409 `SERVER_EXISTS`(주소 변경은 `patchAdminServer`). */
export function upsertAdminServer(body: AdminServerUpsertBody): Promise<AdminWriteResponse> {
  return authFetch<AdminWriteResponse>("/api/admin/servers", jsonInit("POST", body));
}

/** host · port · enabled · sortOrder 중 1개 이상. 쓰는 중인 서버 끄기는 409 `SERVER_IN_USE`. */
export function patchAdminServer(key: string, body: AdminServerPatchBody): Promise<AdminWriteResponse> {
  return authFetch<AdminWriteResponse>(serverPath(key), jsonInit("PATCH", body));
}

/** 그 증권사의 주문 서버 지정 — 꺼진 서버는 409 `SERVER_DISABLED`. */
export function setOrderServer(key: string): Promise<AdminWriteResponse> {
  return authFetch<AdminWriteResponse>(`${serverPath(key)}/order-server`, { method: "PUT" });
}

/** 시세 주 서버 전환 — relay 가 실행하고 DB 도 relay 가 갱신한다(29-23). */
export function setQuotePrimary(key: string): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>(`${serverPath(key)}/quote-primary`, {
    method: "PUT",
    timeoutMs: RELAY_TIMEOUT_MS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 계좌 마스터 (quick 261106-lwu D-06 · D-07 · D-08)
// ─────────────────────────────────────────────────────────────────────────────

/** 계좌 목록 — 계좌마다 쓰는 사용자(DMA id · 이메일 · 등록 서버). */
export function fetchAdminAccounts(): Promise<AdminAccountsOverview> {
  return authFetch<AdminAccountsOverview>("/api/admin/accounts");
}

/** 「+ 계좌」 등록 — DB 마스터만(서버 전송 없음 · D-07). 같은 증권사 · 정규화 번호는 409 `ACCOUNT_EXISTS`. */
export function createAdminAccount(body: AdminAccountCreateBody): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>("/api/admin/accounts", jsonInit("POST", body));
}

/** 계좌명 · 지점 · 트레이더(+ KB 주문자 IP/MAC · N-02) 저장 — 연결된 사용자마다 relay 반영(팬아웃)이라 relay 타임아웃. */
export function saveAdminAccount(
  broker: DmaBroker,
  accountNo: string,
  body: AdminAccountSaveBody,
): Promise<AdminAccountSaveResponse> {
  return authFetch<AdminAccountSaveResponse>(
    accountPath(broker, accountNo),
    jsonInit("PUT", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/** 계좌 삭제 — 연결된 사용자가 있으면 409 `ACCOUNT_IN_USE`. */
export function deleteAdminAccount(broker: DmaBroker, accountNo: string): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>(accountPath(broker, accountNo), { method: "DELETE" });
}

/** 예수금(quick 261106-ntl N-01 · op 6) — 그 계좌를 쓰는 사용자 모두의 active 등록 서버로 팬아웃 · 원 · 0 = 해제. */
export function setAdminAccountBudget(
  broker: DmaBroker,
  accountNo: string,
  budgetKrw: number,
): Promise<AdminAccountSaveResponse> {
  const body: AdminAccountBudgetBody = { budgetKrw };
  return authFetch<AdminAccountSaveResponse>(
    `${accountPath(broker, accountNo)}/budget`,
    jsonInit("PUT", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/**
 * 서버 간 동기화 기준점 맞추기(Phase 45 · D-10 · D-11) — 고른 값(원 · 1 ~ 13자리)으로 그 계좌의 등록 서버 예수금을 맞추고 그때부터
 * 체결을 서로 전달한다. 게이트 거절은 409 `BUDGET_SYNC_BUSY` · `BUDGET_SYNC_NOT_READY`(`ApiClientError.code` — 문장 대조 금지).
 * `basis`(WR-53) = 서버 값을 골랐을 때 그 서버 · 그 값 — 그 사이 체결로 값이 바뀌었으면 relay 가 409 `BUDGET_SYNC_BUSY` 로 거절한다.
 */
export function baselineAdminAccountBudgetSync(
  broker: DmaBroker,
  accountNo: string,
  budgetKrw: number,
  basis?: { serverKey: string; budgetKrw: number },
): Promise<AdminBudgetSyncBaselineResponse> {
  const body: AdminBudgetSyncBaselineBody = { budgetKrw, ...(basis !== undefined ? { basis } : {}) };
  return authFetch<AdminBudgetSyncBaselineResponse>(
    `${accountPath(broker, accountNo)}/budget-sync/baseline`,
    jsonInit("POST", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/** 서버 간 동기화 멈춤(Phase 45 · D-21) — 확인 없이 바로 1건 · 멈춘 동안 밀린 증감은 버린다. */
export function pauseAdminAccountBudgetSync(broker: DmaBroker, accountNo: string): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>(
    `${accountPath(broker, accountNo)}/budget-sync/pause`,
    jsonInit("POST", {}, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

/**
 * 수수료 · 매도세 ppm(quick 261106-ntl N-01 · op 7 · 두 값 함께) — 같은 팬아웃. 0~10000(1%) 범위는 화면이 막고 보낸다
 * (Express · relay 는 uint32 구조 검사만 · 넘친 값은 서버 code 1 로 돌아온다).
 */
export function setAdminAccountFee(
  broker: DmaBroker,
  accountNo: string,
  feePpm: number,
  sellTaxPpm: number,
): Promise<AdminAccountSaveResponse> {
  const body: AdminAccountFeeBody = { feePpm, sellTaxPpm };
  return authFetch<AdminAccountSaveResponse>(
    `${accountPath(broker, accountNo)}/fee`,
    jsonInit("PUT", body, { timeoutMs: RELAY_TIMEOUT_MS }),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 정산 (Phase 44)
// ─────────────────────────────────────────────────────────────────────────────

/** 정산 화면 — 계좌 4개의 예수금(계좌 메뉴와 같은 판정 · 못 읽으면 마지막 읽은 값) · 거래 기록 · 정산 기록. relay 읽기는 서버 2초 상한. */
export function fetchSettlement(): Promise<SettlementView> {
  return authFetch<SettlementView>("/api/admin/settlement");
}

/**
 * 정산 쓰기(예수금 반영을 실을 수 있는 요청)의 브라우저 타임아웃.
 * server 는 계좌 옮김의 두 계좌를 병렬로 보낸다(RESEARCH Pitfall 3) — relay 쓰기 상한 15초 + 읽기 2초 + DB 왕복이면 최악 약 20초.
 * 남는 몫은 server 의 정산 쓰기 줄 세우기(앞 쓰기를 기다림 · IN-05)와 느린 망의 여유다.
 */
export const SETTLEMENT_WRITE_TIMEOUT_MS = 40_000;

/** 거래 한 줄의 못 보낸 예수금만 다시 보낸다(D-26) — 확인 없이 바로. 응답 `pend` 가 비어 있지 않으면 아직 못 보낸 계좌가 남았다. */
export function retrySettlementLedger(id: number): Promise<SettlementWriteResponse> {
  return authFetch<SettlementWriteResponse>(
    `/api/admin/settlement/ledger/${id}/retry`,
    jsonInit("POST", {}, { timeoutMs: SETTLEMENT_WRITE_TIMEOUT_MS }),
  );
}

/**
 * 거래 저장 — `id` 가 없으면 새 거래(POST) · 있으면 고치기(PUT · D-19). `reflect` 가 켜져 있으면 server 가 예수금도 고친다
 * (고치기는 옛 반영 되돌림 + 새 값을 합친 차이 한 벌 · D-23). 못 보낸 계좌는 응답 `pend` 에 남는다(거래는 저장됨 · D-26).
 * 업무 규칙 위반은 400 `VALIDATION_FAILED`(문장은 `message`) · 정산 때 만든 줄은 409 `SETTLE_LINKED`.
 */
export function saveSettlementLedger(body: SettlementLedgerBody, id?: number): Promise<SettlementWriteResponse> {
  const init = jsonInit(id === undefined ? "POST" : "PUT", body, { timeoutMs: SETTLEMENT_WRITE_TIMEOUT_MS });
  return authFetch<SettlementWriteResponse>(
    id === undefined ? "/api/admin/settlement/ledger" : `/api/admin/settlement/ledger/${id}`,
    init,
  );
}

/**
 * 거래 지우기(D-30) — `reflect` 가 켜져 있으면 그 거래가 넣어 둔 예수금 증감을 되돌린다.
 * 되돌릴 수 없다는 것을 미리 알면 409 `REVERT_UNREADABLE`(지우지 않음 · 문장은 `message`) · 지운 뒤 보내기만 실패하면
 * 200 `unreverted`(계좌 키) + `message`.
 */
export function deleteSettlementLedger(id: number, reflect: boolean): Promise<SettlementWriteResponse> {
  const body: SettlementDeleteBody = { reflect };
  return authFetch<SettlementWriteResponse>(
    `/api/admin/settlement/ledger/${id}`,
    jsonInit("DELETE", body, { timeoutMs: SETTLEMENT_WRITE_TIMEOUT_MS }),
  );
}

/**
 * 정산 확정(D-16) — 브라우저는 고른 것(묶음 · 바로 출금 사람 · 메모 · 반영 · 본 최신 정산 id)만 보낸다. 숫자는 server 가
 * 누른 순간 읽은 예수금으로 정한다. 응답 `id` = 새 정산 id.
 */
export function confirmSettlement(body: SettlementSettleBody): Promise<SettlementWriteResponse> {
  return authFetch<SettlementWriteResponse>(
    "/api/admin/settlement/settles",
    jsonInit("POST", body, { timeoutMs: SETTLEMENT_WRITE_TIMEOUT_MS }),
  );
}

/** 정산 취소(D-17) — 묶음별 가장 최근 정산만. `reflect` 가 켜져 있으면 그 정산의 바로 출금 줄 반영을 되돌린다(D-30 은 지우기와 같은 모양). */
export function cancelSettlement(id: number, reflect: boolean): Promise<SettlementWriteResponse> {
  const body: SettlementCancelBody = { reflect };
  return authFetch<SettlementWriteResponse>(
    `/api/admin/settlement/settles/${id}/cancel`,
    jsonInit("POST", body, { timeoutMs: SETTLEMENT_WRITE_TIMEOUT_MS }),
  );
}
