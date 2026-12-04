import { z } from "zod";
import {
  ADMIN_MENU_KEYS,
  SERVER_KEY_RE,
  brokerOfServerKey,
  isValidAccountNoInput,
  normalizeAccountNo,
} from "@gh-radar/shared";

/**
 * Phase 29 (D-01 · D-03 · D-04) — Admin 허용 / 역할 쓰기 입력 검증.
 *
 * 허용 표(`app_users`)의 키는 **이메일(소문자 · 앞뒤 공백 없음)** — 표의 CHECK 와 같은 정규화를 여기서 먼저 한다.
 * 그래야 「Lee@Gmail.com」 과 「lee@gmail.com」 이 다른 행이 되지 않는다(DB CHECK 위반 500 대신 정상 저장).
 * DMA 필드(`dma`)는 29-13 이 `AdminUserUpsertBody` 를 넓혀 싣는다 — 형식 검사는 relay(29-11)와 같은 규칙을 여기서
 * **먼저** 한다(relay 까지 가서 400 을 받기 전에, 그리고 relay 가 없을 때도 같은 문구로).
 *
 * ★ zod 메시지에 입력값을 싣지 않는다 — 비밀번호 · 계좌번호가 400 응답 · 로그에 나가지 않게(문구는 고정 한국어).
 */

/** 역할 3단(D-02) — shared `AppRole` 과 같은 값. */
export const AppRoleSchema = z.enum(["admin", "trader", "viewer"]);

/** 이메일 정규화: trim → 소문자 → ≤ 254(RFC 5321 경로 상한) → 형식. */
const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

// ─────────────────────────────────────────────────────────────────────────────
// DMA 입력 (D-16 · D-23 ③) — relay `POST /internal/admin/dma-users` 와 같은 규칙
// ─────────────────────────────────────────────────────────────────────────────

/** 증권사 2종 — shared `DmaBroker`. */
export const DmaBrokerSchema = z.enum(["KB", "KYOBO"]);

/** 서버 키(KB120 · KYOBO119 …) — `dma_servers.key` CHECK 와 같은 정규식(shared `SERVER_KEY_RE`). */
export const ServerKeySchema = z.string().regex(SERVER_KEY_RE, "서버 키 형식이 아니에요(KB120 · KYOBO119 처럼)");

/**
 * DMA id — 1~8바이트(UTF-8 · gh-trade users.toml 키 · 서버 고정폭 필드) · 공백 불가.
 * 다듬지(trim) 않는다 — 공백이 섞인 입력은 다른 id 로 조용히 바꾸지 않고 거부한다(relay 와 같은 판정).
 */
export const DmaUserIdSchema = z
  .string()
  .min(1, "DMA id 를 입력하세요")
  .refine((s) => !/\s/.test(s), "DMA id 에는 공백을 넣을 수 없어요")
  .refine((s) => Buffer.byteLength(s, "utf8") <= 8, "DMA id 는 8바이트 이하예요");

/** DMA 비밀번호 — 1~64자. Express 는 암호화 · 저장하지 않는다(relay 로만 전달 · Phase 15 D-19). */
export const DmaPasswordSchema = z
  .string()
  .min(1, "비밀번호를 입력하세요")
  .max(64, "비밀번호는 64자 이하예요");

/**
 * 계좌 1건(`AdminAccountInput`). 계좌번호는 trim 뒤 1~12자(넘으면 자르지 않고 거부 — shared `isValidAccountNoInput`),
 * 정규화(" 00123" → "123")는 relay 가 한다. KB 는 지점 5자 · 트레이더 6자, **교보는 둘 다 빈 값으로 바꿔** 보낸다(D-23 ③ —
 * 화면이 KB 때만 입력 칸을 보이지만, 남은 값이 실려 와도 서버 users.toml 에 쓰레기가 들어가지 않게).
 */
/** 계좌 이름 — trim · ≤ 40자 · 기본 "". */
const AccountNameSchema = z.string().trim().max(40, "계좌 이름은 40자 이하예요").default("");

/** 입력 계좌번호 — trim 뒤 1~12자(넘으면 자르지 않고 거부 — shared `isValidAccountNoInput`). */
const AccountNoInputSchema = z.string().refine(isValidAccountNoInput, "계좌번호는 1~12자예요");

/**
 * KB 지점 5자 · 트레이더 6자 판정(교보는 판정 없음) — 계좌 입력 · 계좌 마스터 등록 스키마의 superRefine 과
 * 계좌 마스터 저장 라우트(경로 broker 를 아는 곳)가 같이 쓴다. 위반을 { path, message } 목록으로 돌려준다.
 */
export function kbAccountIssues(a: {
  broker: string;
  branchNo: string;
  traderId: string;
}): { path: "branchNo" | "traderId"; message: string }[] {
  if (a.broker !== "KB") return [];
  const out: { path: "branchNo" | "traderId"; message: string }[] = [];
  if (a.branchNo.length !== 5) out.push({ path: "branchNo", message: "KB 지점번호는 5자예요" });
  if (a.traderId.length !== 6) out.push({ path: "traderId", message: "KB 트레이더 id 는 6자예요" });
  return out;
}

function refineKbAccount(a: { broker: string; branchNo: string; traderId: string }, ctx: z.RefinementCtx): void {
  for (const i of kbAccountIssues(a)) ctx.addIssue({ code: "custom", path: [i.path], message: i.message });
}

export const AdminAccountInputSchema = z
  .object({
    broker: DmaBrokerSchema,
    accountNo: AccountNoInputSchema,
    name: AccountNameSchema,
    branchNo: z.string().default(""),
    traderId: z.string().default(""),
    priority: z.number().int().min(0).max(999).default(0),
  })
  .superRefine(refineKbAccount)
  .transform((a) => (a.broker === "KYOBO" ? { ...a, branchNo: "", traderId: "" } : a));

/** 등록 서버 — 1~8개 · 서버 키 형식. 계좌 증권사와의 일치는 바깥 스키마가 본다. */
const ServerListSchema = z
  .array(ServerKeySchema)
  .min(1, "등록 서버를 1개 이상 고르세요")
  .max(8, "등록 서버는 8개 이하예요");

/** 등록 서버의 증권사 접두가 계좌 증권사와 같은가 — 다르면 path `servers` 에 이슈. */
function checkServersMatchBroker(
  v: { account: { broker: string }; servers: string[] },
  ctx: z.RefinementCtx,
): void {
  const bad = v.servers.find((k) => brokerOfServerKey(k) !== v.account.broker);
  if (bad !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["servers"],
      message: `${bad} 는 ${v.account.broker} 계좌의 서버가 아니에요`,
    });
  }
}

/** `AdminDmaInput` — DMA id · 비밀번호 · 첫 계좌 · 등록 서버(D-16 「전부 필수」). */
export const AdminDmaInputSchema = z
  .object({
    dmaUserId: DmaUserIdSchema,
    password: DmaPasswordSchema,
    account: AdminAccountInputSchema,
    servers: ServerListSchema,
  })
  .superRefine(checkServersMatchBroker);

/**
 * POST /api/admin/users — 사전 등록 · 승인 대기 승인 · viewer 생성 · (trader/admin 이면) DMA 연결 한 번에(D-16).
 * viewer 는 DMA 를 가질 수 없다 — viewer + dma 는 400. admin/trader 인데 dma 가 없으면 「DMA 연결 없음」 사용자(편집 시트에서 연결).
 */
export const AdminUserUpsertBody = z
  .object({
    email: EmailSchema,
    role: AppRoleSchema,
    dma: AdminDmaInputSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.role === "viewer" && v.dma !== undefined) {
      ctx.addIssue({ code: "custom", path: ["dma"], message: "viewer 는 DMA 를 연결할 수 없어요" });
    }
  });

/**
 * 어드민 메뉴 목록(quick 261121-n1b) — `ADMIN_MENU_KEYS` 밖 값은 400. 중복을 지우고 `ADMIN_MENU_KEYS` 순서로 고정한다
 * (DB 에 같은 집합이 늘 같은 배열로 저장되게). `[]` = 전부 끄기.
 */
const AdminMenusSchema = z
  .array(z.enum(ADMIN_MENU_KEYS))
  .max(8)
  .transform((arr) => ADMIN_MENU_KEYS.filter((k) => arr.includes(k)));

/**
 * PATCH /api/admin/users/:email — 역할 · 어드민 메뉴 변경. 둘 중 하나는 있어야 한다(`{}` 는 400).
 * 메뉴는 trader 에게만 효력이 있지만 역할과 상관없이 저장한다(역할이 바뀌어도 값은 남는다 — 효력만 없어짐).
 */
export const AdminRolePatchBody = z
  .object({
    role: AppRoleSchema.optional(),
    adminMenus: AdminMenusSchema.optional(),
  })
  .refine((v) => v.role !== undefined || v.adminMenus !== undefined, {
    message: "role 또는 adminMenus 가 필요해요",
  });

/**
 * 경로 `:email`. Express 5 라우터가 경로 파라미터의 퍼센트 인코딩을 이미 풀어 준다(`%40` → `@`) —
 * 여기서 다시 decode 하면 이메일에 든 `%` 가 두 번 풀린다. 정규화(trim · 소문자) · 형식만 본다.
 */
export const adminEmailParam = z.object({
  email: EmailSchema,
});

// ─────────────────────────────────────────────────────────────────────────────
// DMA 프록시 (D-15 필드별 즉시 저장 — 각각 한 요청)
// ─────────────────────────────────────────────────────────────────────────────

/** 경로 `:dma` — Express 5 가 이미 디코딩했다(다시 풀지 않는다). */
export const dmaParam = z.object({ dma: DmaUserIdSchema });

/** 경로 `:dma/accounts/:broker/:accountNo` — 계좌번호는 relay 가 정규화한다. */
export const dmaAccountParam = z.object({
  dma: DmaUserIdSchema,
  broker: DmaBrokerSchema,
  accountNo: AccountNoInputSchema,
});

/**
 * PUT /api/admin/dma-users/:dma/accounts/:broker/:accountNo/order-server — 계좌 주문 서버 지정(29-37 G-1 ⑥).
 * `serverKey` = 레지스트리 키 형식 또는 null(증권사 기본 주문 서버로). 키 누락은 거부 — 실수로 해제되지 않게.
 * 키의 증권사 접두는 경로 `:broker` 와 같아야 한다(라우트가 본다). 등록 여부 · 레지스트리 존재는 relay · DB 가 본다.
 */
export const AdminOrderServerSchema = z.object({ serverKey: ServerKeySchema.nullable() });

/**
 * PUT /api/admin/dma-users/:dma/accounts/:broker/:accountNo/budget — 계좌 예수금(Phase 36 · op 6 · D-01 · D-02). 원 단위 정수 ·
 * 0 = 해제. 상한은 안전 정수(웹 입력 상한 9자리 만원 ≈ 1e13원 이 그 안). 추가 키는 거부(strict) — 다른 필드가 실려 오지 않게.
 */
export const AdminAccountBudgetSchema = z
  .object({ budgetKrw: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
  .strict();

/**
 * POST /api/admin/accounts/:broker/:accountNo/budget-sync/baseline — 기준점 맞추기 값(Phase 45 · D-10 · D-11). 원 단위 정수 ·
 * 1 ~ 13자리(웹 입력 상한 9자리 만원 = 13자리 원). **0 은 거부** — 0 은 예수금 해제라 맞출 값이 아니다(UI-SPEC 재량 14). 추가 키 거부.
 */
export const AdminBudgetSyncBaselineSchema = z
  .object({
    budgetKrw: z.number().int().min(1).max(9_999_999_999_999),
    // WR-53 — 서버 값을 골랐을 때 그 서버 · 화면이 읽은 값(relay 가 지금 값과 대조 · 바뀌었으면 409 BUSY). 직접 입력은 없음.
    basis: z
      .object({ serverKey: ServerKeySchema, budgetKrw: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
      .strict()
      .optional(),
  })
  .strict();

/** POST /api/admin/accounts/:broker/:accountNo/budget-sync/pause — 바디 없음(빈 객체 · 추가 키 거부). */
export const AdminBudgetSyncPauseSchema = z.object({}).strict();

/** uint32 정수(gh-trade 86 op 7 필드 폭) — 구조 검사만. */
const Uint32Schema = z.number().int().min(0).max(0xffff_ffff);

/**
 * PUT /api/admin/dma-users/:dma/accounts/:broker/:accountNo/fee — 수수료 · 매도세 ppm(Phase 36 · op 7 · D-02). 두 값을 늘 함께.
 * **0~10000(1%) 범위 검사는 하지 않는다** — 범위는 웹이 막고, 넘어온 값은 gh-trade code 1 「범위 밖」 경로가 말하게 둔다(36-02 계약).
 */
export const AdminAccountFeeSchema = z.object({ feePpm: Uint32Schema, sellTaxPpm: Uint32Schema }).strict();

/**
 * POST /api/admin/dma-users/:dma/accounts/:broker/:accountNo/server-only — 「서버에만 있음」 계좌 동작(quick 261107-moq · D-04).
 * `link` = 이 사용자에 연결(op 없음) · `remove` = 그 서버에서 빼기(op 4 / op 2). 프록시는 action 을 가리지 않는다 — 판정은 relay · DB.
 * 추가 키는 거부(strict).
 */
export const AdminServerOnlyAccountSchema = z.object({ action: z.enum(["link", "remove"]) }).strict();

/** POST /api/admin/dma-users/:dma/password — `AdminPasswordBody`. */
export const AdminPasswordSchema = z.object({ password: DmaPasswordSchema });

/**
 * 주문자 IP/MAC 쌍(Phase 30 · IPMAC-02) — 구조(두 키 모두) · 길이만 본다. **형식 검사는 하지 않는다** — 정본은 gh-trade 86 code 13
 * (BAD_ORDER_ENDPOINT · IPMAC-03)이고, 여기서 막으면 그 문구가 화면에 도달하지 않는다. 표기도 바꾸지 않는다(D-07 — 정규화는
 * gh-trade). trim 은 무해하다(gh-trade 는 trim 하지 않아 앞뒤 공백이 code 13 이 된다).
 */
export const OrderEndpointSchema = z.object({
  orderIp: z.string().trim().max(64, "주문자 IP 가 너무 길어요"),
  orderMac: z.string().trim().max(64, "MAC 주소가 너무 길어요"),
});

/**
 * PUT /api/admin/dma-users/:dma/accounts — `AdminPutAccountBody { account, servers, orderEndpoint? }`.
 * `orderEndpoint`(Phase 30)는 KB 계좌만 — relay 가 그 계좌 op 3 의 override 로만 쓴다(DB 미저장).
 * ★ zod 기본 strip 이라 이 키가 스키마에 없으면 webapp 이 보낸 IP/MAC 이 **조용히 사라지고** 화면은 「반영됨」 을 보인다 →
 *   배포 순서 relay → server → webapp(30-RESEARCH Pitfall 1).
 */
export const AdminPutAccountSchema = z
  .object({
    account: AdminAccountInputSchema,
    servers: ServerListSchema,
    orderEndpoint: OrderEndpointSchema.optional(),
  })
  .superRefine(checkServersMatchBroker)
  .superRefine((v, ctx) => {
    if (v.orderEndpoint !== undefined && v.account.broker !== "KB") {
      ctx.addIssue({ code: "custom", path: ["orderEndpoint"], message: "주문자 IP · MAC 은 KB 계좌만이에요" });
    }
  });

// ─────────────────────────────────────────────────────────────────────────────
// 계좌 마스터 (quick 261106-lwu D-03 · D-07 · D-08) — /api/admin/accounts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/admin/accounts — `AdminAccountCreateBody`. 계좌번호는 검사 뒤 shared `normalizeAccountNo` 정규화값으로 바꾼다
 * (마스터 키는 정규화값 한 벌 — D-03). KB 는 지점 5 · 트레이더 6, 교보는 둘 다 빈 값으로(입력 계좌와 같은 규칙).
 */
export const AdminAccountCreateSchema = z
  .object({
    broker: DmaBrokerSchema,
    accountNo: AccountNoInputSchema.transform(normalizeAccountNo),
    name: AccountNameSchema,
    branchNo: z.string().default(""),
    traderId: z.string().default(""),
  })
  .superRefine(refineKbAccount)
  .transform((a) => (a.broker === "KYOBO" ? { ...a, branchNo: "", traderId: "" } : a));

/**
 * PUT /api/admin/accounts/:broker/:accountNo — `AdminAccountSaveBody`. 증권사별 길이 판정은 경로 broker 를 아는 라우트가
 * `kbAccountIssues` 로 한다(바디에는 증권사가 없다).
 * quick 261106-ntl N-02 — `orderEndpoint`(KB 만 · 라우트가 교보를 거부)는 연결 사용자마다 relay 계좌 PUT 에 그대로 싣는다.
 * 형식 검사는 하지 않는다(gh-trade code 13 정본 · `OrderEndpointSchema` 와 같은 계약). ★ 키가 없으면 zod strip 으로 조용히
 * 사라진다 → 배포는 server 먼저.
 */
export const AdminAccountSaveSchema = z.object({
  name: AccountNameSchema,
  branchNo: z.string().default(""),
  traderId: z.string().default(""),
  orderEndpoint: OrderEndpointSchema.optional(),
});

/** 경로 `:broker/:accountNo`(계좌 마스터) — 계좌번호는 검사 뒤 정규화값으로. */
export const accountMasterParam = z.object({
  broker: DmaBrokerSchema,
  accountNo: AccountNoInputSchema.transform(normalizeAccountNo),
});

// ─────────────────────────────────────────────────────────────────────────────
// 서버 레지스트리 (D-09 · D-17)
// ─────────────────────────────────────────────────────────────────────────────

const IPV4_OCTET = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4_RE = new RegExp(`^${IPV4_OCTET}(\\.${IPV4_OCTET}){3}$`);
/** RFC 1123 호스트명 — 라벨 1~63자(영숫자 · 가운데 하이픈) · 전체 ≤ 253. */
const HOSTNAME_RE =
  /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/**
 * 서버 주소 — IPv4 점 표기 또는 RFC 1123 호스트명. 공백 · 스킴 · 포트 · 경로가 섞이면 거부한다
 * (relay 가 이 값으로 TCP 를 연다 — `http://` 나 `:9100` 이 붙은 값은 조용히 실패한다).
 * 숫자와 점만으로 된 값은 IPv4 로만 판정한다(`999.1.1.1` 이 호스트명으로 통과하지 않게).
 */
export const ServerHostSchema = z
  .string()
  .trim()
  .min(1, "주소를 입력하세요")
  .refine(
    (h) => (/^[\d.]+$/.test(h) ? IPV4_RE.test(h) : HOSTNAME_RE.test(h)),
    "주소는 IPv4(예: 10.41.1.120) 또는 호스트명이어야 해요",
  );

export const ServerPortSchema = z.number().int().min(1, "포트는 1~65535 예요").max(65535, "포트는 1~65535 예요");
export const ServerSortOrderSchema = z.number().int().min(0).max(100000);

/** 경로 `:key`. */
export const serverKeyParam = z.object({ key: ServerKeySchema });

/** POST /api/admin/servers — `AdminServerUpsertBody`. 키 접두와 증권사가 같아야 한다(`dma_servers` CHECK 와 같은 규칙). */
export const AdminServerUpsertSchema = z
  .object({
    key: ServerKeySchema,
    broker: DmaBrokerSchema,
    host: ServerHostSchema,
    port: ServerPortSchema,
    sortOrder: ServerSortOrderSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (brokerOfServerKey(v.key) !== v.broker) {
      ctx.addIssue({ code: "custom", path: ["broker"], message: "서버 키의 증권사 접두와 증권사가 달라요" });
    }
  });

/** PATCH /api/admin/servers/:key — `AdminServerPatchBody`(필드별 즉시 저장 — 보통 한 필드). 최소 1필드. */
export const AdminServerPatchSchema = z
  .object({
    broker: DmaBrokerSchema.optional(),
    host: ServerHostSchema.optional(),
    port: ServerPortSchema.optional(),
    enabled: z.boolean().optional(),
    sortOrder: ServerSortOrderSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "바꿀 값이 없어요");
