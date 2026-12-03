# Phase 45: 서버 간 예수금 동기화 (account-budget-sync) - Pattern Map

**Mapped:** 2026-12-03
**Files analyzed:** 47 (새 파일 11 · 바꾸는 파일 36)
**Analogs found:** 45 / 47 (나머지 2개는 「분석 대상 없음」 — 운영 절차 문서 · 생성물)

> 이 문서의 모든 기존 경로는 `git ls-files` 로 추적 파일임을 확인했다. 인용 줄 번호는 이 세션에서 `grep -n` · `sed -n` 으로 직접 연 값이다(RESEARCH 줄 번호를 그대로 옮기지 않았다). NEW = 아직 없는 파일. `relay/src/generated/**` 는 **읽기 전용 생성물**이다 — 손으로 고치지 않고 `sync-relay-schema.sh` 로만 바꾼다(D-03).

## File Classification

### relay

| 새/바뀌는 파일 | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `relay/src/generated/**` | 생성물(읽기 전용) | — | (gh-trade `sync-relay-schema.sh` 출력) | 손대지 않음 |
| `relay/src/admin/types.ts` (수정) | model/config | — | 같은 파일 op 6 · op 10 · `ADMIN_CODE` 13 추가 선례 | exact |
| `relay/src/dma/envelope.ts` (수정) | codec | transform | 같은 파일 `buildAdminCommandReq` op 6 · op 8 · op 10 갈래 · `parseAdminUsersSnapshot` | exact |
| `relay/src/admin/admin-conn.ts` (수정) | service(연결) | request-response | 같은 파일 `isLaunchPlanOp`(op 8 · 9 · 10 은 87 대기 제외) | exact |
| `relay/src/journal/writer.ts` (수정 — `committed` 이벤트) | service | event-driven | 같은 파일 `#onSuccess` 의 `emit("applied")` + 리스너 예외 격리 | exact |
| `relay/src/admin/budget-sync.ts` **NEW** | service(상태기계) | event-driven + request-response | `relay/src/admin/snapshot-sink.ts`(EventEmitter · 서버별 상태 · 세대 가드 · 재시도) + `dispatcher.ts` `#applyCost` | role-match |
| `relay/src/admin/budget-sync-store.ts` **NEW** | store | CRUD(부팅 적재 + 상태 바뀔 때 쓰기) | `relay/src/access/account-order-servers.ts`(부팅 적재 → 메모리 사본) + `relay/src/admin/intent-store.ts`(`#rpc` 오류 규약) | role-match |
| `relay/src/admin/dispatcher.ts` (수정 — 게이트 · 계좌 단위 메서드 · op 3 뒤 되싣기 게이트) | service | request-response(fan-out) | 같은 파일 `setAccountCost` · `#applyCost` · `#sendCosts` | exact |
| `relay/src/admin/admin-api.ts` (수정 — 계좌 단위 경로 4개 · account-costs 에 상태) | controller(route) | request-response | 같은 파일 `PUT /dma-users/:dma/accounts/:broker/:accountNo/budget` · `/launch-tail-probe/:server`(non-Intent 오류) · `GET /account-costs` | exact |
| `relay/src/index.ts` (수정 — 결선 · healthz deps) | config(부팅 결선) | event-driven | 같은 파일 `wirePipeline` · `adminConns: () =>` | exact |
| `relay/src/order/order-api.ts` (수정 — healthz `budgetSync` 본문) | controller | request-response | 같은 파일 `adminConns` 본문 전용 블록 | exact |
| `relay/tests/budget-sync.test.ts` **NEW** | test(unit) | — | `relay/tests/admin-dispatcher.test.ts`(대역 `FakeConn` · `snapshotOf`) + `journal-writer.test.ts`(`fakeDb`) | role-match |
| `relay/tests/budget-sync-gateway.test.ts` **NEW** | test(integration · 실 TCP 2대) | — | `relay/tests/admin-api.test.ts`(실 AdminConn 2개 ↔ 가짜 게이트웨이 2대) | exact |
| `relay/tests/helpers/fake-gateway.ts` (수정) | test helper | — | 같은 파일 `setCost` · `legacyCostOps` · `FAKE_ADMIN_CODE` | exact |
| `relay/tests/helpers/frames.ts` (수정) | test helper | — | 같은 파일 `buildFakeAdminAccount` 「주어질 때만 싣는다」 | exact |
| `relay/tests/helpers/supabase-stub.ts` (수정 가능) | test helper | — | 같은 파일 머리 경로 표 | exact |
| `relay/src/dma/__tests__/envelope.test.ts` (describe 추가) | test | — | 같은 파일 `describe("P36 admin op 6 …")` | exact |
| `relay/tests/admin-conn.test.ts` (it 추가) | test | — | 같은 파일 `TP-C` · `TP-C2` | exact |
| `relay/tests/journal-writer.test.ts` (it 추가) | test | — | 같은 파일 `WR-09` applied 단언 | exact |
| `relay/tests/admin-dispatcher.test.ts` · `admin-api.test.ts` · `order-api.test.ts` · `journal-boot.test.ts` (it 추가 · 회귀) | test | — | 각 파일 P36 블록 · `unknownRequests()` 단언 | exact |

### DB

| 새/바뀌는 파일 | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/2026120xxxxxxx_budget_sync.sql` **NEW** | migration | CRUD + batch read | 표: `20261120100000_settlement.sql`(가장 최근 새 표 · RLS · REVOKE 4줄) · 부분 인덱스: `20261028210000_dma_journal_pnl.sql`(같은 표 · 장 마감 뒤) · `RETURNS TABLE LANGUAGE sql STABLE` RPC: `20261027200100_launch_gate_apply.sql` · REVOKE 3줄: `20261125120000_launch_tail_probe_offsets.sql` | role-match(조합) |
| `supabase/tests/budget_sync.test.sql` **NEW** | test(pgTAP) | — | `supabase/tests/dma_accounts_master.test.sql`(권한 블록 245 ~ 286) | exact |

### shared

| 새/바뀌는 파일 | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `packages/shared/src/admin.ts` (수정) | model + 판정 함수 | transform | 같은 파일 `AdminAccountCostsRaw`(213) · `interpretAdminResult`(665) | exact |
| `packages/shared/src/settlement.ts` (수정 — pend 사유 · 선택 칸) | model | transform | 같은 파일 `SettlementPendReason`(141) · `reconcilePend` | exact |
| `packages/shared/src/__tests__/admin.test.ts` · `settlement-reflect.test.ts` | test | — | 각 파일 기존 describe | exact |

### server

| 새/바뀌는 파일 | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `server/src/routes/admin-accounts.ts` (수정 — 예수금 계좌 단위 1회 · 409 통과) | controller | request-response | 같은 파일 `PUT …/budget`(244) + `server/src/routes/admin-servers.ts:238` `toProxyResult` 409 통과 | exact |
| `server/src/services/relay-admin-client.ts` (수정 — 계좌 단위 메서드) | service(client) | request-response | 같은 파일 `setAccountBudget` 인터페이스(233 ~ 243) · 구현 줄 | exact |
| `server/src/services/settlement-budget.ts` (수정) | service | request-response | 같은 파일 `sendReflect`(153) · `retryPend`(236) · `assertRevertable`(268) · `pendMessage`(290) | exact |
| `server/src/routes/admin-settlement.ts` (수정 — 지우기 · 취소 사전 확인) | controller | request-response | 같은 파일 `DELETE /settlement/ledger/:id`(413) | exact |
| `server/src/routes/admin.ts` (수정 — `sanitizeAccountCosts` 가 `budgetSync` 통과) | controller | transform | 같은 파일 `sanitizeAccountCosts`(302) | exact |
| `server/tests/routes/admin-accounts.test.ts` · `admin-settlement-ledger.test.ts` · `admin-settlement-settle.test.ts` | test | — | `admin-settlement-ledger.test.ts` `relayOf`(133) · retry describe(932) · D-30 409(812) | exact |

### webapp

| 새/바뀌는 파일 | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `webapp/src/components/admin/account-budget-sync.tsx` **NEW** (① 블록 · ② 패널) | component | request-response(버튼 → 재조회) | `account-editor.tsx` `AccountCostFields`(723) · `RESULT_CHIP`(253) · `costChipOf`(585) · busy 칩(886) + `reflect-chip.tsx` + `settlement/settle-sheet.tsx` `PoolPills`(391 · radiogroup) | role-match |
| `webapp/src/components/admin/account-master-sheet.tsx` (수정 — 블록 자리) | component | — | 같은 파일 `account-sheet-costs` 구역(667 ~ 690) | exact |
| `webapp/src/components/admin/account-editor.tsx` (수정 — ③ 거절 줄 · D-15 줄 숨김) | component | — | 같은 파일 `AccountCostFieldsLines`(1041) · `EDIT_ERROR_LINE`(432) | exact |
| `webapp/src/components/admin/accounts-client.tsx` (수정 — ④ 행 칩 · 시트 열 때 재조회) | component | — | 같은 파일 `AccountRow`(69) · `admin-account-no-users` 칩 · `load`(143) | exact |
| `webapp/src/components/admin/account-linked-summary.ts` (수정 가능 — `flattenFanout`) | utility | transform | 같은 파일 `flattenFanout`(195) | exact |
| `webapp/src/components/admin/use-field-save.ts` (읽기만 — `errorCode`) | hook | — | 같은 파일 148 | exact |
| `webapp/src/lib/admin-api.ts` (수정 — 새 경로 메서드) | service(client) | request-response | 같은 파일 `setAdminAccountBudget`(311) | exact |
| `webapp/src/components/settlement/account-table.tsx` (수정 — ⑤ 링크) | component | — | 같은 파일 `settlement-acc-mismatch`(126) + `open-pools-card.tsx:154` Link | exact |
| `webapp/src/components/settlement/ledger-row.tsx` (수정 — ⑥ 사유 갈래) | component | transform | 같은 파일 `pendLines`(132) | exact |
| `webapp/src/components/settlement/reflect-box.tsx` + 호출부 `ledger-sheet.tsx:481` · `settle-sheet.tsx:356` · `settle-confirm.tsx:154` (수정 — ⑦) | component | — | 같은 파일 `REFLECT_TEXT.market`(28) · 렌더(137) | exact |
| `webapp/src/components/settlement/settle-confirm.tsx` (⑧ — 문구 자리만) | component | — | 같은 파일 `role="alert"` 줄(159) | exact |
| `webapp/src/components/admin/__tests__/account-budget-sync.test.tsx` **NEW** | test | — | `admin/__tests__/account-master-sheet.test.tsx`(`vi.mock('@/lib/admin-api')` 20 ~ 34) | exact |
| `webapp/e2e/specs/admin-accounts.spec.ts` · `admin-settlement.spec.ts` + `webapp/e2e/fixtures/admin.ts` · `settlement.ts` | test(e2e) | — | 각 spec 기존 test 블록 · fixture `applyCost`(admin.ts:483) | exact |

### 운영 · 문서

| 새/바뀌는 파일 | Role | Closest Analog | Match |
|---|---|---|---|
| 첫날 켜는 절차 문서 **NEW**(자리 예: `.planning/phases/45-account-budget-sync/45-ENABLE-RUNBOOK.md` 또는 `docs/relay-operations.md` 절) | doc | `infra/relay/README.md:1700` 「DMA 서버 추가 절차」(번호 절차 + 확인 명령) | role-match |
| `infra/relay/README.md` (수정 — `/healthz` `budgetSync` 해석 절) | doc | 같은 파일 644 「`/healthz` `.quote` 필드 해석」(키 · 읽는 법 표) | exact |
| `docs/inbox/from-gh-trade/261203-budget-sync-op11.md` (status done · done_commit) | doc | `docs/inbox/from-gh-trade/README.md` 규칙 | — (본문 미열람) |

---

## Pattern Assignments

### `relay/src/admin/types.ts` (model) — op 11 · code 14 ~ 17 · 새 칸

**Analog:** 같은 파일. op 표 머리 주석 + 상수 + 코드 이름표를 한 번에 늘린 선례가 op 10 · code 13 이다.

**op 상수** (`relay/src/admin/types.ts:37-48`):
```typescript
export const ADMIN_OP = {
  UpsertUser: 1,
  ...
  SetAccountBudget: 6,
  SetAccountFee: 7,
  SetLaunchPlan: 8,
  GetLaunchPlan: 9,
  SetLaunchTailProbe: 10,
} as const;
```
→ `AdjustAccountBudget: 11` 을 더하고, 머리 주석(26 ~ 35 꼴)에 「11 AdjustAccountBudget — … users_rev 무관(87 없음) · 구 서버 = code 1」 한 줄.

**code 상수 + 로그 이름** (`types.ts:54-96`): `BadOrderEndpoint: 13` 아래 주석 달린 항목 꼴로 14 ~ 17, `ADMIN_CODE_NAME` 에 `14: "BUDGET_SYNC_NO_POSITION"` … (노트 enum 이름 그대로 · 끝 주석에 출처).

**입력 칸** — `budgetKrw` 선례(`types.ts:138-139`):
```typescript
  /** op 6 만 싣는다 — ulong(원 · 0 = 해제). bigint 그대로(0 ≤ v < 2^64 · 밖이면 조립이 throw). */
  budgetKrw?: bigint;
```
→ `budgetDeltaKrw?: bigint` · `budgetSyncEpoch?: string` · `budgetSyncSeq?: bigint` · `budgetSyncPrevSeq?: bigint` · `budgetSyncSet?: boolean` 를 같은 주석 문형(「op 11 만 싣는다 — …」)으로.

**87 전용 칸 규율** (`types.ts:116-121`) — 「87 전용 … 의도 · drift · op 3 계획 · DB 적재(snapshot sink)에 쓰지 않는다(D-04)」. `AdminAccount.budgetSync?` · `AdminUsersSnapshot.journalEpoch?: string | null` 주석에 같은 금지 문장을 단다. `AdminUsersSnapshot`(253 ~ 257)과 `AdminCommandResult`(231 ~ 240)는 지금 필수 칸만 있다 — 새 칸은 **선택 칸**으로(손으로 87 을 만드는 시험 대역이 `typecheck:tests` 에서 깨지지 않게).

---

### `relay/src/dma/envelope.ts` (codec, transform)

**Analog:** 같은 파일 `buildAdminCommandReq`(3664 ~ 3758) · `parseAdminCommandResp`(3764 ~ 3779) · `parseAdminUsersSnapshot`(3791 ~ 3838). op 11 은 세 선례를 갈라 쓴다.

**① 범위 가드 = op 6 꼴** (`envelope.ts:3669-3672`):
```typescript
  const budgetKrw = input.op === ADMIN_OP.SetAccountBudget ? (input.budgetKrw ?? 0n) : null;
  if (budgetKrw !== null && (typeof budgetKrw !== "bigint" || budgetKrw < 0n || budgetKrw >= 1n << 64n)) {
    throw new RangeError(`admin budget_krw 가 ulong 범위가 아니다: ${String(budgetKrw)}`);
  }
```
→ op 11 은 `delta` 는 int64(부호 있음) · seq/prev 는 0 ~ INT64_MAX · `set && delta !== 0n` 이면 RangeError.

**② 문자열은 start 앞에서 = op 8 꼴** (`envelope.ts:3714-3722`):
```typescript
  // 문자열 · 벡터는 startAdminCommandReq **앞에서** 만든다(FlatBuffers 중첩 제약).
  const launch =
    launchOffsets !== null
      ? {
          profile: b.createString(input.launchProfile ?? ""),
          ...
```
→ `budget_sync_epoch` 도 `AdminCommandReq.startAdminCommandReq(b)`(3727) 앞에서 `createString`.

**③ add 갈래** (`envelope.ts:3733` · `3743-3750`): `if (budgetKrw !== null) AdminCommandReq.addBudgetKrw(b, budgetKrw);` 꼴로 `if (sync !== null) { AdminCommandReq.addBudgetDeltaKrw(…) … }`. 생성 메서드 이름은 생성물 동기화 뒤 `relay/src/generated/stock-dma/admin-command-req.ts` 에서 확인(읽기만).

**④ 86 파싱** (`envelope.ts:3769-3775`):
```typescript
    return {
      requestId: r.requestId(),
      ok: r.ok(),
      code: r.code(),
      message: r.message() ?? "",
      usersRev: r.usersRev(),
    };
```
→ 끝에 `...(epoch !== null ? { budgetSync: { epoch, seq: r.budgetSyncSeq(), budgetKrw: r.budgetKrw() } } : {})`. **「위치 있음」 판정은 epoch 문자열 칸 존재로만**(정수 칸은 0 과 없음이 같다).

**⑤ 87 파싱** (`envelope.ts:3816-3834`):
```typescript
        const orderIp = a.orderIp() ?? "";
        ...
          budgetKrw: toNum(a.budgetKrw(), "admin_account.budget_krw"),
    ...
    return { usersRev: r.usersRev(), users };
```
⚠️ **따라 하지 말 것:** `a.orderIp() ?? ""` 습관을 `journal_epoch` 에 쓰면 구 서버(null)와 저널 안 열림("")이 같아진다(RESEARCH Pitfall 7). `journalEpoch: r.journalEpoch()`(null 보존). 계좌 행 `budget_sync` 벡터의 원소 null 은 3812 ~ 3815 의 「건너뜀 + warn(인덱스만)」 규율.

**테스트 analog** — `relay/src/dma/__tests__/envelope.test.ts:2864-2912` `describe("P36 admin op 6 SetAccountBudget …")`:
```typescript
  it("op 6 — ulong 범위 밖(−1n · 2n**64n)은 RangeError · 경계 2n**64n − 1n 은 통과", () => {
    for (const budgetKrw of [-1n, 2n ** 64n]) {
      expect(() =>
        buildAdminCommandReq({ requestId: 13n, op: ADMIN_OP.SetAccountBudget, userId: "", account: ACCOUNT, budgetKrw }),
      ).toThrow(RangeError);
    }
```
→ 「P45 admin op 11 AdjustAccountBudget」 describe 를 같은 모양(`readBack` → 생성 accessor 로 되읽기 · 범위 밖 RangeError · 다른 op 에는 안 실림)으로.

---

### `relay/src/admin/admin-conn.ts` (service, request-response) — op 11 을 87 대기에서 뺀다

**Analog:** 같은 파일 `isLaunchPlanOp` (`admin-conn.ts:560-570`):
```typescript
    // op 8 · 9 · 10(발사 계획 · 뒤탐침)은 users.toml 과 무관하다 — 서버는 87 을 쓰지 않으므로 rev 변경 판정(87 대기 · 보정 op 5)에서
    // 뺀다(35-16 · 노트 「BUSY · 54 · 87 은 없다」 · quick-261107-l7w). …
    const isLaunchPlanOp =
      f.input.op === ADMIN_OP.SetLaunchPlan ||
      f.input.op === ADMIN_OP.GetLaunchPlan ||
      f.input.op === ADMIN_OP.SetLaunchTailProbe;
    const changed = !isLaunchPlanOp && result.ok && (prevRev === null || prevRev !== result.usersRev);
```
→ `ADMIN_OP.AdjustAccountBudget` 을 더하고 이름을 「87 없는 op」 뜻으로(예: `noSnapshotOp`). 감사 로그 `"[ADMIN] 명령 결과(86)"`(이 블록 바로 위 info)는 op 11 code 0 만 debug 로 내리는 것이 Open A-7 권고.

**세대 · 캐시 원천** (BudgetSync 가 붙을 자리):
- `AdminSnapshotEvent = { serverKey; generation; snapshot }` — `admin-conn.ts:149`.
- `currentSnapshot()` 은 ready + 같은 세대일 때만 값 — `admin-conn.ts:245-250`.
- `#handleDown` 이 `this.#snapshot = null` 로 비움 — `admin-conn.ts:356-364`(세대 바뀜 = 위치 캐시 폐기 신호).
- 상수 `ADMIN_COMMAND_TIMEOUT_MS = 5_000` · `ADMIN_SNAPSHOT_WAIT_MS = 1_000` — `admin-conn.ts:99-102`.

**테스트 analog** — `relay/tests/admin-conn.test.ts:743-772` `TP-C` · `TP-C2`:
```typescript
    const p10 = c.command({ op: ADMIN_OP.SetLaunchTailProbe, userId: "", launchProfile: "Q16" });
    await waitFor(() => commands().length === 1, "op 10");
    gateway.respondAdminCommand(sock, { requestId: commands()[0]!.requestId, ok: true, code: 0, message: "저장", usersRev: 9n });
    const o10 = await p10;
    expect(o10.kind).toBe("result");
    expect("snapshot" in o10).toBe(false);
    await sleep(200);
    expect(gateway.adminCommandRequests().map((r) => r.op)).toEqual([ADMIN_OP.ListUsers, 10]);
```
→ op 11 로 같은 두 케이스(prevRev 있음 · null).

---

### `relay/src/journal/writer.ts` (service, event-driven) — 새 `committed` 이벤트

**Analog:** 같은 파일 `#onSuccess` (`writer.ts:618-649`):
```typescript
  #onSuccess(result: ApplyResult): void {
    this.#lastAppliedSeq = Number(result.last_seq);
    this.#lastAppliedAtMs = Date.now();
    ...
    const rows = result.rows.map((row) => this.#stream.toOut(row));
    if (rows.length === 0) return;
    // 리스너(푸시) 예외가 워커를 멈추거나 성공한 배치를 재전송하게 두지 않는다.
    try {
      this.emit("applied", rows);
    } catch (err) {
      logger.error(
        { gateway: this.#gateway, stream: this.#stream.name, err: String(err), rows: rows.length },
        "[journal] applied 리스너 예외 — 적용은 이미 확정됐다",
      );
    }
  }
```
배치 epoch · 레코드는 `#runBatch` (`writer.ts:551-588`) 에 있다:
```typescript
    const epoch = head.epoch;
    let n = 0;
    while (n < this.#batchSize && n < this.#queue.length && this.#queue[n]?.epoch === epoch) n += 1;
    const batch = this.#queue.slice(0, n).map((item) => item.record);
    ...
    this.#queue.splice(0, n);
    this.#onSuccess(result);
```
→ `#onSuccess(result, { epoch, batch })` 로 넘겨 **`rows.length === 0` 조기 반환보다 앞에서** `committed { epoch, lastSeq, fillAccounts }` 를 같은 try/catch 꼴로 낸다(행 0개 배치에도). `applied` 는 그대로 둔다. 큐 깊이 게터 `get queueDepth()` — `writer.ts:298-300`.

**결선 analog** (`relay/src/index.ts:568-579` `wirePipeline`):
```typescript
  p.writer.on("applied", (rows) => fanout.deliverJournalRows(rows, { access: p.access, identities: appAccess }));
  ...
  // Phase 40 — 체결 앱 푸시. fanout 줄 **뒤**에 붙인다(RESEARCH Pitfall 1 — writer 는 emit 전체를 한 번만 감싸 앞 리스너가 throw
  // 하면 뒤 리스너가 안 불린다). 리스너는 동기 enqueue 만 하고 예외를 스스로 삼킨다 …
  p.writer.on("applied", (rows) => pushNotifier.enqueueOrders(p, rows));
  ...
  p.admin.on("snapshot", (e) => adminSnapshotSink.onSnapshot(p.server.key, e));
```
→ `p.writer.on("committed", (e) => budgetSync.onCommitted(p.server.key, e))` · `p.admin.on("snapshot", (e) => budgetSync.onSnapshot(p.server.key, e))` 를 같은 함수에. 전략 기록기(`p.strategyWriter`)에는 걸지 않는다.

**테스트 analog** — `relay/tests/journal-writer.test.ts:43` `fakeDb(opts)`(스텁 RPC · `rowsOf` 로 rows 0 을 기본) · 498 ~ 541 `WR-09` 의 `w.on("applied", …)` 수집 단언 꼴.

---

### `relay/src/admin/budget-sync.ts` **NEW** (service, event-driven 상태기계)

**Analog A — 구조:** `relay/src/admin/snapshot-sink.ts` (EventEmitter · 서버별 상태 · 세대 가드 · 재시도 대기 1건).

머리 주석 꼴(`snapshot-sink.ts:1-31`): 「결정 근거:」 아래 `D-xx` · `Pitfall n` · `T-19-14`(로그에 식별자 금지) 항목을 줄 맞춤으로 적는다. 이 파일도 「노트 규칙 1 ~ 6 · D-02 ① ~ ⑥ · Pattern 3 · 6」 을 같은 표로.

import 꼴 (`snapshot-sink.ts:32-42`):
```typescript
import { EventEmitter } from "node:events";
import type { SupabaseClient } from "@supabase/supabase-js";

import { backoffDelayMs, RECONNECT_MAX_DELAY_MS } from "../dma/dma-client.js";
import { logger } from "../logger.js";
import { safePgError } from "../store/pg-error.js";
...
import type { AdminUsersSnapshot } from "./types.js";
```

세대 가드 (`snapshot-sink.ts:145-157`):
```typescript
  onSnapshot(serverKey: string, input: AdminSnapshotInput): void {
    if (this.#closed) return;
    const { generation, snapshot } = input;
    const st = this.#state(serverKey);
    if (generation < st.generation) {
      logger.debug(
        { serverKey, generation, latestGeneration: st.generation },
        "[ADMIN] 옛 세대의 늦은 87 — 버린다(재접속 op 5 의 87 이 정본)",
      );
      return;
    }
    st.generation = generation;
```
→ 대상 서버 T 의 위치 캐시는 `onSnapshot` 에서 **통째로 다시** 채우고, 세대가 오르면 옛 위치를 버린다(Pitfall 1). `resetGeneration(serverKey)`(`snapshot-sink.ts:187`)도 그대로 둔다(파이프라인 재생성 시 index.ts 가 부름).

**Analog B — 서버 1대 송신:** `relay/src/admin/dispatcher.ts:341-365` `#applyCost`:
```typescript
    const admin = this.#deps.pipelines.get(serverKey)?.admin;
    if (admin === undefined || admin.currentSnapshot() === null) {
      logger.warn({ server: serverKey, op, kind: "offline", account }, "[admin] 계좌 예수금 · 비용률 미송신 — admin 연결 없음 · 87 미수신");
      return { server: serverKey, outcome: "offline" };
    }
    const outcome = await admin.command(costCommand(accountNo, cost));
    if (outcome.kind !== "result") { ... return { server: serverKey, outcome: outcome.kind }; }
```
→ op 11 송신 전에 같은 「연결 · 같은 세대 87」 검사, 결과는 `outcome.kind` 로 가른 뒤 `code` switch(RESEARCH Code Examples 「86 code 분기」). 로그 계좌는 `maskAccountNo(accountNo)`. 44 입력은 `costCommand`(`dispatcher.ts:874-881`) 꼴로 `account: { accountNo, name: "", branchNo: "", traderId: "", priority: 0 }` · `userId: ""`.

**deps 대역 꼴:** `AdminConnLike = Pick<AdminConn, "currentSnapshot" | "command"> & Partial<Pick<AdminConn, "snapshotReceivedAtMs">>` (`dispatcher.ts:89-90`) · `pipelines: { get(key): { admin: AdminConnLike } | undefined }`(108). BudgetSync deps 도 이 좁힌 표면 + `sum()`(RPC 대역 가능) · `store` · `now()` 를 받아 시험이 주입한다.

**healthz 요약:** `AdminConnHealth`(`admin-conn.ts:143`) 처럼 식별자 없는 계수 타입 하나(`BudgetSyncHealth`)를 export.

---

### `relay/src/admin/budget-sync-store.ts` **NEW** (store, CRUD)

**Analog A — 부팅 적재 + 메모리 사본:** `relay/src/access/account-order-servers.ts:123-188`:
```typescript
  start(): void {
    if (this.#closed || this.#started) return;
    this.#started = true;
    void this.#reloader.shared();
    ...
  async #load(): Promise<AccountOrderServersReloadResult> {
    try {
      const { data, error } = await this.#supabase.rpc("dma_account_order_servers");
      if (error) throw error;
      if (this.#closed) return { ok: false };
      if (data !== null && !Array.isArray(data)) throw new Error("dma_account_order_servers 반환 형식 위반 — 배열이 아니다");
      this.#replace((data ?? []) as ChosenRow[]);
      return { ok: true };
    } catch (err) {
      this.#failures += 1;
      logger.error({ pgError: safePgError(err), attempt: this.#failures, loaded: this.#loaded }, …);
```
`ready()` 가 첫 적재 성공 시 풀리는 fail closed 규율(132 ~ 134)도 그대로 — 첫 적재 전에는 「켜짐 모름」 → op 11 · 게이트 판정을 하지 않는다. 주기 재적재는 필요 없다(쓰는 주체가 relay 하나).

**Analog B — 표 직접 select / 오류 로그:** `relay/src/journal/writer.ts:328-340`(`dma_journal_cursor` `.from().select().eq().maybeSingle()` · `safePgError` 후 throw) · `relay/src/admin/intent-store.ts:188-197`. 쓰기(upsert)는 relay 안 선례가 거의 없다 — 작은 RPC 로 하든 `.upsert` 로 하든, `#rpc` 오류 규약(`intent-store.ts:232-245` P0001 → `IntentError`)을 따를지 플래너가 정한다.

---

### `relay/src/admin/dispatcher.ts` (수정) — 계좌 단위 메서드 · 게이트 · op 3 뒤 되싣기 게이트

**Analog:** 같은 파일 `setAccountCost` (`dispatcher.ts:314-331`):
```typescript
  setAccountCost(
    dmaUserId: string,
    target: { broker: DmaBroker; accountNo: string },
    cost: AccountCostCommand,
    opts: { adminEmail: string; deadlineAt?: number },
  ): Promise<AdminServerResult[]> {
    void opts.adminEmail;
    const progress = newProgress();
    const keysOf = (intent: readonly AdminIntentRow[]): string[] => this.#serverKeysOf(costTargetRows(intent, target));
    const full = this.#serial(dmaUserId, async () => {
      const rows = costTargetRows(await this.#deps.store.intent(dmaUserId), target);
      if (rows.length === 0) throw new IntentError("NO_SUCH_ACCOUNT");
      const accountNo = rows[0]!.accountNo;
      // 기록 없음(D-04) — #recordFinal · #record 를 부르지 않는다.
      return this.#fanOut(progress, this.#serverKeysOf(rows), (serverKey) => this.#applyCost(serverKey, accountNo, cost));
    });
    return this.#answerBy(dmaUserId, opts.deadlineAt, progress, full, (results) => results, { record: false, keysOf });
  }
```
⚠️ 이 메서드는 **사용자(dmaUserId) 단위**다. 계좌 단위 새 메서드는 대상 서버 집합을 「Express 가 준 등록 서버 ∪ 87 에 그 계좌가 있는 서버」 로 받고(RESEARCH 사실 7), `#serial` 키도 계좌 키로. 게이트 거절은 **아무 서버에도 보내기 전에** 던진다(Pitfall 8).

**op 3 뒤 되싣기 자리** (`dispatcher.ts:598-622` `#sendCosts`) — 비치명 warn 1줄 꼴:
```typescript
        if (failed !== null) {
          logger.warn(
            { server: serverKey, op: cost.op, ...failed, account },
            "[admin] op 3 뒤 예수금·비용률 되싣기 실패 — 계좌 추가는 반영됨(비치명)",
          );
        }
```
→ D-13 개정: 동기화 켜진 계좌면 op 6 앞에서 게이트, 닫혀 있으면 **보내지 않고** 같은 꼴 warn 1줄(「게이트 닫힘 — 복사 안 함」) · 통과하면 op 6 뒤 출처마다 op 11 set.

**테스트 analog** — `relay/tests/admin-dispatcher.test.ts:115` `class FakeConn implements AdminConnLike`(스텁 `defaultAdminHandler` 를 프로세스 안에서 돌림 · `mode: "normal" | "timeout" | "offline"`) · `snapshotOf`(85) · 머리 「잠그는 것 P36 setAccountCost …」 줄 꼴로 「P45 게이트」 항목을 더한다.

---

### `relay/src/admin/admin-api.ts` (수정) — 계좌 단위 경로 4개 · account-costs 에 상태

**Analog 1 — 바디 스키마** (`admin-api.ts:289-290`):
```typescript
/** 계좌 예수금(Phase 36 · op 6) — 원 정수 0..Number.MAX_SAFE_INTEGER(0 = 해제). 문자열 · 소수 · 음수 · 추가 키는 400. */
const BudgetBody = z.object({ budgetKrw: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
```
→ 증감 바디 `{ deltaKrw, basisKrw, basisServer }` · 기준점 바디 `{ budgetKrw(≥ 1) }` 도 `.strict()`.

**Analog 2 — 변경 라우트 + 감사** (`admin-api.ts:700-715`):
```typescript
  router.put("/dma-users/:dma/accounts/:broker/:accountNo/budget", async (req, res) => {
    const deadlineAt = deadlineOf();
    const { dma, broker, accountNo } = AccountParam.parse(req.params);
    const { budgetKrw } = BudgetBody.parse(req.body);
    const adminEmail = res.locals.adminEmail as string;
    const { results } = await audited(
      res,
      "PUT /dma-users/:dma/accounts/:broker/:accountNo/budget",
      dma,
      async () => ({ results: await deps.dispatcher.setAccountCost(dma, { broker, accountNo }, { op: 6, budgetKrw }, { adminEmail, deadlineAt }) }),
      { broker, account: maskAccountNo(accountNo), budgetKrw },
    );
    respond(res, results);
  });
```
`audited`(548 ~ 563)는 `dma` 인자를 받는다 — 계좌 단위 경로엔 dma 가 없으니 `/launch-tail-probe/:server`(915 ~ 932)처럼 `audit(adminEmail, route, null, { results }, extra)` 로 직접 부른다.

**Analog 3 — IntentError 가 아닌 업무 거부** (`admin-api.ts:920-922`):
```typescript
    if (!launchPlan.tailProbeSettable) {
      throw new RelayApiError(503, "LAUNCH_TAIL_PROBE_UNAVAILABLE", "탐침 설정 와이어가 아직 준비되지 않았습니다");
    }
```
→ 게이트 거절 = `throw new RelayApiError(409, "BUDGET_SYNC_BUSY", "<로그용 문장>")`. 또는 `toRelayError`(385 ~ 396) 에 새 오류 클래스 갈래를 하나 더한다. 감사 rejected 1줄은 `audited` 의 `catch` 꼴(557 ~ 561).

**Analog 4 — account-costs 응답에 얹기** (`admin-api.ts:1001-1035`):
```typescript
    const servers: AdminAccountCostsRaw["servers"] = {};
    for (const row of deps.registry.all()) {
      if (!row.enabled) continue;
      // null/undefined = 그 서버 87 을 모른다 → 키를 두지 않는다(「확인 전」).
      ...
          liveBudgetKrw: freshLiveBudget(deps.liveBudget?.(row.key, a.accountNo), snapshotAtMs),
    ...
    res.status(200).json({ servers } satisfies AdminAccountCostsRaw);
```
→ `{ servers, budgetSync }`(선택 키) · `liveBudget` 원천에 op 11 의 86 `budget_krw`(서버 · 계좌 → `{ krw, atMs }`)를 `freshLiveBudget`(types.ts:273-277) 규칙 그대로 합친다.

**테스트 analog** — `relay/tests/admin-api.test.ts:697-788` `describe("P36 계좌 예수금 · 비용률 …")`: 실 http + 실 AdminConn 2개 ↔ 가짜 게이트웨이 2대 · `h.commands(key)` · `auditLines()`:
```typescript
  it("B3 의도에 없는 계좌 → 409 NO_SUCH_ACCOUNT(계좌 라우트 공통 매핑) · 44 0건 · 감사 rejected", async () => {
    const before = [h.commands("KB120").length, h.commands("KB121").length];
    const res = await call(h, "PUT", "/internal/admin/dma-users/tr01/accounts/KB/5555555555/budget", { budgetKrw: 1 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NO_SUCH_ACCOUNT");
    expect([h.commands("KB120").length, h.commands("KB121").length]).toEqual(before);
```
→ 게이트 409 는 같은 단언 꼴(「44 0건」).

---

### `relay/src/order/order-api.ts` · `relay/src/index.ts` (healthz `budgetSync`)

**Analog:** `adminConns` 본문 전용 블록.
- deps 타입 (`order-api.ts:131-135`) — 「**본문 전용**(503 판정 밖 …). 요청마다 부른다. 비어 있으면 키가 없다.」
- 본문 조립 (`order-api.ts:461-470`):
```typescript
    // Phase 29-08 — 서버별 admin 연결(본문 전용 · 판정 밖). 없으면 키도 없다.
    const adminList = deps.adminConns?.() ?? [];
    let adminConns: HealthPayload["adminConns"];
    if (adminList.length > 0) {
      adminConns = {};
      ...
```
- payload 펼침 (`order-api.ts:491-492`) `...(adminConns !== undefined ? { adminConns } : {}),`
- 결선 (`relay/src/index.ts:662-663`) `adminConns: () => pipelines.all().map(…)`.
→ `budgetSync?: () => BudgetSyncHealth` · 계수만 · `healthy` 판정 식에는 넣지 않는다(D-16). 시험은 `relay/tests/order-api.test.ts:61` deps 대역 꼴로 「식별자 키 없음」 grep 단언.

---

### `relay/tests/helpers/fake-gateway.ts` · `frames.ts` (test helper)

**fake-gateway 요청 파서** (`fake-gateway.ts:1001-1036` `readAdminCommandRequest`) — 새 칸을 `budgetKrw: req.budgetKrw(),` 줄 옆에 같은 꼴로(문자열 칸은 `?? ""` 가 아니라 **null 보존** — 서버 code 1 흉내 판정에 필요). 요청 타입 `AdminCommandRequest`(155 ~ 179)에 칸 추가.

**상태 + 구 서버 플래그** (`fake-gateway.ts:195-212`):
```typescript
  costs?: Map<string, FakeAdminAccountCost>;
  /** Phase 36 — op 6/7 을 모르는 구 서버 흉내(86 code 1 BAD_OP). */
  legacyCostOps?: boolean;
```
→ `journalEpoch?: string | null`(null = 87 칸 없음) · `budgetSync?: Map<accountNo, Map<epoch, bigint>>`.

**op 판정 갈래** (`fake-gateway.ts:1126-1149`):
```typescript
  const setCost = (req: AdminCommandRequest): FakeAdminReply => {
    if (state.legacyCostOps === true) return fail(req, FAKE_ADMIN_CODE.BadOp, "알 수 없는 명령입니다");
    const accountNo = req.account?.accountNo ?? "";
    if (accountNo === "") return fail(req, FAKE_ADMIN_CODE.BadAccountNo, "계좌번호가 비어 있습니다");
    if (ownerOf(accountNo) === null) return fail(req, FAKE_ADMIN_CODE.NoSuchAccount, "이 서버에 없는 계좌");
    ...
  return (req) => {
    if (req.op === 5) return { snapshot: adminSnapshotOf(state) };
    if (req.op === 6 || req.op === 7) return setCost(req);
    if (req.op < 1 || req.op > 5) return fail(req, FAKE_ADMIN_CODE.BadOp, "알 수 없는 명령입니다");
```
→ `if (req.op === 11) return adjustBudget(req);` 를 `op > 5` 줄 **앞에**(구 서버 흉내는 `journalEpoch === null` 일 때 지금의 code 1 그대로). `adjustBudget` 은 노트 판정 ⑨ ~ ⑬ + ③ ~ ⑧ 를 `setCost` 문형으로. op 11 은 rev 를 올리지 않고 87 도 내지 않는다(`unchanged` 꼴 + 86 세 칸). `FAKE_ADMIN_CODE`(1039 ~ 1050)에 14 ~ 17.

**frames 86/87 입력** (`frames.ts:2044-2099`):
```typescript
  /** 계좌 한도(원 · 슬롯 18 · Phase 36) — 주어질 때만 싣는다(생략 = 구 서버 · 필드 없음 = 0). */
  budgetKrw?: number | bigint;
  ...
  if (a.budgetKrw !== undefined) AdminAccount.addBudgetKrw(b, BigInt(a.budgetKrw));
```
→ `FakeAdminCommandRespInput`(2064) · `FakeAdminUsersSnapshotInput`(2076) · `FakeAdminAccountInput` 에 새 칸 · 「주어질 때만 싣는다」 문형. 문자열은 `startAdminAccount` 앞에서 `createString`(2083 ~ 2088 꼴).

**supabase-stub** (`relay/tests/helpers/supabase-stub.ts:1-30` 머리 표): 새 표 · RPC 를 relay 부팅이 읽으면 그 경로를 표에 한 줄 더하고 기본 응답을 준다. 이유 — 표 밖 경로는 `unknownRequests()` 에 기록되고 `relay/tests/journal-boot.test.ts:264` · `393` · `673` 이 `toEqual([])` 로 단언한다(부팅 적재를 넣으면 이 시험이 깨진다).

---

### `relay/tests/budget-sync-gateway.test.ts` **NEW** (integration · fake 2대)

**Analog:** `relay/tests/admin-api.test.ts` 머리(4 ~ 5): 「실 `http.Server` … + 실 `AdminConn` 2개 ↔ 가짜 게이트웨이 2대(admin 모드 · `defaultAdminHandler`)」. 단일 AdminConn 수명 관리는 `relay/tests/admin-conn.test.ts:83-127`:
```typescript
  beforeEach(async () => {
    resetDroppedEnvelopeCount();
    logs = await spyLogs();
    gateway = await startFakeGateway({ autoLogin: false, autoAccount: false });
    ...
  afterEach(async () => {
    conn?.stop();
    conn = null;
    await gateway.close();
    vi.restoreAllMocks();
    // T-19-03: 비밀은 어떤 로그 인자에도 없다.
    expect(JSON.stringify(logs.map((c) => c.args), …)).not.toContain(SECRET);
```
`startConn(over)`(113 ~ 127) — `new AdminConn({ serverKey: "KB120", broker: "KB", secret: SECRET, host: "127.0.0.1", port: gateway.port, ...over })`. 2대면 `startFakeGateway()` 두 번 · serverKey 두 개. 기록기 · 합산은 대역(RESEARCH A-12).

---

### `supabase/migrations/2026120xxxxxxx_budget_sync.sql` **NEW** (migration)

**머리 주석 꼴:** `20261028210000_dma_journal_pnl.sql:1-28` — 「무엇을 바꾸는가 ① ② ③ / 결정 근거 / 배포: 08:00~20:00 KST 밖 / 되돌리기(수동)」. 같은 표(`dma_journal_events`)에 부분 인덱스를 장 마감 뒤 만든 선례라 「배포」 줄을 그대로 옮긴다. 버전은 적용 직전 원격 머리 확인(lessons 2026-11-13 · 지금 로컬 마지막 = `20261125120000`).

**새 표 + 권한 4줄** — 가장 최근 새 표 `20261120100000_settlement.sql:39-51`:
```sql
CREATE TABLE IF NOT EXISTS public.settlement_accounts (
  acc_key     text        PRIMARY KEY CHECK (acc_key IN ('kbG','kyH','kyG','kbH')),
  broker      text        NOT NULL,
  account_no  text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broker, account_no),
  FOREIGN KEY (broker, account_no) REFERENCES public.dma_accounts (broker, account_no) ON DELETE RESTRICT
);

ALTER TABLE public.settlement_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.settlement_accounts FROM PUBLIC;
REVOKE ALL ON public.settlement_accounts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settlement_accounts TO service_role;
```
→ `dma_budget_sync_accounts`: `(broker, account_no)` FK → `dma_accounts` 는 `ON DELETE CASCADE`(RESEARCH 사실 9) · `mode CHECK (mode IN ('on','paused','stopped'))` · 정책 0개. 같은 4줄 꼴은 `20261106300000_dma_accounts_master.sql:57-60` 에도 있다.

**부분 인덱스** — `20261028210000_dma_journal_pnl.sql:43-45`:
```sql
CREATE INDEX idx_dma_journal_events_fill_day
  ON public.dma_journal_events (trade_date, account_no)
  WHERE notice_type = 'E';
```

**합산 RPC (`RETURNS TABLE · LANGUAGE sql · STABLE · INVOKER`)** — `20261027200100_launch_gate_apply.sql:279-287` · `338-340`:
```sql
CREATE OR REPLACE FUNCTION public.dma_order_events_for_user(p_user_id uuid, p_order_id uuid, p_order_nos text[])
RETURNS TABLE (
  source     text,
  ...
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
...
REVOKE EXECUTE ON FUNCTION public.dma_order_events_for_user(uuid, uuid, text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dma_order_events_for_user(uuid, uuid, text[]) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dma_order_events_for_user(uuid, uuid, text[]) TO service_role;
```
jsonb 래퍼로 감싸지 않는다(lessons 2026-11-04). 가장 최근 REVOKE 3줄 선례는 `20261125120000_launch_tail_probe_offsets.sql:138-140` · `190-192`(주석 22 「플랫폼 auto-grant 가 REVOKE FROM PUBLIC 을 덮는다」). `sum(bigint)` 는 `::bigint` 캐스트(RESEARCH Pattern 2).

### `supabase/tests/budget_sync.test.sql` **NEW** (pgTAP)

**Analog:** `supabase/tests/dma_accounts_master.test.sql` — 머리 「잠그는 것 / 실행」 주석(1 ~ 24) · `BEGIN; CREATE EXTENSION IF NOT EXISTS pgtap …; SELECT plan(N);`(27 ~ 32) · 권한 블록(245 ~ 286):
```sql
SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['anon', 'authenticated']) AS r(role),
          unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv)
    WHERE has_table_privilege(r.role, 'public.dma_accounts', p.priv)),
  0, '(dma_accounts × anon · authenticated, 표 권한 없음)'
);
...
SELECT * FROM finish();
ROLLBACK;
```
단언 설명은 「(대상, 기대)」 튜플. 저널 행을 넣는 꼴은 `supabase/tests/dma_journal_apply.test.sql`(218 · 276 에서 `dma_journal_events` 를 gateway · epoch · seq 로 조회)을 참고. 실행은 `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql`.

---

### `packages/shared/src/admin.ts` (model + 판정 함수)

**응답 모양** (`admin.ts:208-215`):
```typescript
/**
 * relay `GET /internal/admin/account-costs` 응답(Phase 36 · D-05) — `AdminOrderEndpointsRaw` 와 같은 꼴. `servers` 에 키가 없는 서버 =
 * 그 서버 87 을 모름. …
 */
export interface AdminAccountCostsRaw {
  servers: Record<string, AdminAccountCostRow[]>;
}
```
→ 선택 키 `budgetSync?: Record<"<broker>|<accountNo>", AdminBudgetSyncState>`(이름 재량). 키 없음 = 「확인 전」(UI-SPEC 재량 5 · 기존 불일치 줄 유지).

**op 유니온** (`admin.ts:665-670`):
```typescript
export function interpretAdminResult(op: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10, code: number): "ok" | "failed" {
  if (code === 0) return "ok";
```
→ `| 11` 추가 · 머리 주석(655 ~ 664 의 op 별 줄 꼴)에 op 11 한 줄.

**주문 서버 · 서버별 값 한 벌** — `summarizeAccountCosts` 는 `admin.ts` 가 아니라 **`packages/shared/src/order-endpoint.ts:211`** 에 있다(RESEARCH 표기와 다름). 「주문 서버 먼저 · 값이 다른 서버」 판정은 이것과 `resolveEffectiveOrderServer`(`order-server.ts:35`)를 재사용하고, 상태 9종 판정 함수만 새로 둔다.

**테스트:** `packages/shared/src/__tests__/admin.test.ts`(판정 함수) · `admin-overview.test.ts`(개요 파생이 새 키를 통과시키면).

### `packages/shared/src/settlement.ts` (model)

**Analog** (`settlement.ts:140-149`):
```typescript
/** 예수금 반영을 못 한 이유 — unreachable 지금 값 모름 · below_one 목표 1원 미만 · no_server 보낼 서버 없음 · failed · timeout. */
export type SettlementPendReason = "unreachable" | "below_one" | "no_server" | "failed" | "timeout";

export interface SettlementPendEntry {
  deltaKrw: number;
  targetKrw: number | null;
  reason: SettlementPendReason;
}
```
→ 사유 `"sync_busy"`(게이트 거절 · targetKrw null) · `"partial"` + 선택 칸 `servers?: { ok: string[]; missed: string[] }`(D-07 개정 ②). DB 는 자유 jsonb 라 마이그레이션 없음(RESEARCH 사실 8).

`reconcilePend`(`settlement.ts:933-950`) — `targetKrw !== null` 인 항목만 목표값 대조:
```typescript
    if (e.targetKrw !== null) {
      const v = now[acc];
      if (v === undefined) unknown.push(acc);
      else if (v === e.targetKrw) {
        landed.push(acc);
        continue;
      }
    }
```
→ `sync_busy` 는 `targetKrw: null` 로 남기면 이 함수를 손대지 않아도 「안 들어감」 이 된다. `partial` 은 다시 반영 경로가 따로 다룬다(받은 서버 값을 못 받은 서버에만).

---

### `server/src/routes/admin-accounts.ts` (controller) — 예수금 저장을 계좌 단위 1회 + 409 통과

**지금 모양** (`admin-accounts.ts:244-264`):
```typescript
adminAccountsRouter.put("/accounts/:broker/:accountNo/budget", async (req, res, next) => {
  try {
    const { broker, accountNo } = parseOrThrow(accountMasterParam, req.params);
    const { budgetKrw } = parseOrThrow(AdminAccountBudgetSchema, req.body ?? {});
    const supabase = req.app.locals.supabase as SupabaseClient;
    const users = await activeLinkUsers(supabase, broker, accountNo);
    const relay = req.app.locals.relayAdmin as RelayAdminClient | undefined;
    const fanout = await Promise.all(
      users.map((dma) =>
        fanoutOne(relay, dma, "account-budget", (r) =>
          r.setAccountBudget(dma, broker, accountNo, { budgetKrw }, req.adminEmail!),
        ),
      ),
    );
    audit(req, "account-budget", broker, { budgetKrw, users: users.length, fanout: fanoutAudit(fanout) });
    const out: AdminAccountSaveResponse = { ok: true, fanout };
    res.json(out);
```
⚠️ **따라 하지 말 것:** `fanoutOne`(`admin-accounts.ts:124-147`)은 relay `ApiError`(409 포함)를 항목 `{ code, message }` 로 접어 200 을 돌려준다 — 게이트 거절이 화면 `errorCode` 까지 못 간다. 사용자마다 relay 를 부르는 것도 게이트를 사용자 수만큼 판정한다(Pitfall 8).

**409 를 그대로 던지는 analog** — `server/src/routes/admin-servers.ts:232-249`:
```typescript
    const res0 = await relay.setQuotePrimary(key, req.adminEmail!);
    // 400 · 404(NO_SUCH_SERVER) · 409(꺼진 서버 · 새 서버 로그인 실패로 되돌림 · 전환 중) 은 relay 오류 그대로.
    const r = toProxyResult(res0, [400, 404, 409]);
    if (r.status !== 200) {
      const { code, message } = (r.body as { error: { code: string; message: string } }).error;
      if (code === "RELAY_FAILED") throw relayFailed("quote-primary", res0.status);
      audit(req, "quote-primary", key, { rejected: code });
      throw new ApiError(r.status, code, message);
    }
```
`toProxyResult` 정의 — `server/src/services/relay-admin-client.ts:312-324`. 등록 서버 목록은 `activeLinkUsers`(`admin-accounts.ts:162-170`)가 이미 부르는 `admin_accounts_raw` 1회에서 만든다(새 RPC 없음 · 왕복 1회). 응답은 Open A-14 대로 지금의 `fanout` 모양으로 되접는다(서버 결과를 그 서버가 active 인 연결 사용자마다 복제).

**relay 클라이언트 메서드** — `relay-admin-client.ts:233-243` 인터페이스 · 구현 줄:
```typescript
    setAccountBudget: (dma, broker, accountNo, body, adminEmail) =>
      request<AdminCommandResponse>("PUT", `${account(dma, broker, accountNo)}/budget`, adminEmail, body),
```
→ 계좌 단위 경로 메서드(사용자 없는 경로)를 같은 꼴로.

**테스트** — `server/tests/routes/admin-accounts.test.ts:423-428` 예수금 바디 검증 표(op `"budget"` · good/bad 행)에 게이트 409 통과 케이스 추가.

---

### `server/src/services/settlement-budget.ts` (service) — 정산 돈 경로

**보내기** (`settlement-budget.ts:153-188` `sendReflect`) — 계좌마다 사용자별 `fanoutOne`:
```typescript
      const budgetKrw = it.targetKrw;
      const fanout = await Promise.all(
        it.users.map((dma) =>
          fanoutOne(relay, dma, SETTLEMENT_FANOUT_OP, (r) =>
            r.setAccountBudget(dma, it.broker, it.accountNo, { budgetKrw }, req.adminEmail!),
          ),
        ),
      );
      ...
      const timeout = fanout.some((f) => f.results.some((x) => x.outcome === "timeout"));
      return [it.accKey, { deltaKrw: it.deltaKrw, targetKrw: budgetKrw, reason: timeout ? "timeout" : "failed" }];
```
→ 계좌당 relay 증감 경로 1회(`{ deltaKrw, basisKrw: it.nowKrw, basisServer }`)로 바꾸고: 409 `BUDGET_SYNC_BUSY` → `{ deltaKrw, targetKrw: null, reason: "sync_busy" }` · 서버별 결과가 일부 ok → `reason: "partial"` + `servers` · 전부 실패 → 지금 그대로(`timeout`/`failed` + 목표값).

**다시 반영** (`settlement-budget.ts:236-247` `retryPend`) — `reconcilePend` → 남은 증감 → `reflectDeltas`. `partial` 항목만 「못 받은 서버에만 받은 서버 지금 값」 으로 가르는 갈래를 여기 더한다.

**지우기 · 취소 사전 거절 문형** (`settlement-budget.ts:268-282` `assertRevertable`):
```typescript
  const message =
    unreadable.length > 0
      ? `${accLabels(unreadable)} 예수금을 읽지 못해 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 ${verb}`
      : …;
  throw new ApiError(409, "REVERT_UNREADABLE", message);
```
→ D-08: relay 게이트 「확인만」 경로가 거절하면 같은 꼴 `ApiError(409, "<게이트 code>", "지금은 체결 중이라 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 지워요")`.

**사유 문장** (`settlement-budget.ts:290-298` `pendMessage`) — 사유별 한 문장 · 「 / 」 이음. 새 갈래 「○○ 미반영 — 체결 중이라 반영하지 못했어요」 를 **맨 앞에**(UI-SPEC ⑥ 순서). 웹 `pendLines`(아래 Shared Patterns)와 같은 문장 · 같은 순서.

### `server/src/routes/admin-settlement.ts` (controller)

**Analog** (`admin-settlement.ts:413-461` 지우기):
```typescript
    if (reflect) {
      const read = await readSettlement(req);
      ...
      const revert = revertOf(read, [old]);
      if (accountsOf(revert).length > 0) plan = assertRevertable(read, revert, "지워요");
    }

    await remove();
    let pend: SettlementPend = {};
    if (plan.length > 0) {
      await recordPend(req, [{ id, pend: planPend(plan) }]);
      pend = await sendReflect(req, plan);
      await recordPend(req, [{ id, pend }]);
    }
```
→ `assertRevertable` 뒤 · `await remove()` 앞에 relay 게이트 사전 확인 1회(거절이면 409 · 지우기 RPC 0 · relay 쓰기 0). 정산 취소(`POST /settlement/settles/:id/cancel`)도 같은 자리. 다시 반영 라우트(468 ~ 494)는 `retryPend` 만 바뀌고 라우트 모양 그대로.

**테스트 analog** — `server/tests/routes/admin-settlement-ledger.test.ts`:
- 하네스 `makeApp`(170 ~ 186) · `relayOf`(133 ~ 148 — `COSTS_PATH` · `BUDGET_RE` 로 relay 경로를 가로챈다) · `budgetCalls`(150 ~ 156). 계좌 단위 경로를 쓰면 `BUDGET_RE` · `relayOf` 를 새 경로 정규식으로 늘린다(`admin-settlement-settle.test.ts:128` · `140` 에 같은 복사본이 있다 — 둘 다).
- D-30 409 꼴(812 ~ 821):
```typescript
    const res = await del(app, 12);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: "REVERT_UNREADABLE", message: UNREADABLE_KBG });
    expect(fns(rec)).not.toContain("settlement_ledger_delete");
    expect(fns(rec)).not.toContain("settlement_set_pend");
    expect(budgetCalls(relay.calls)).toHaveLength(0);
```
- 다시 반영 꼴(932 ~ 968 · 「지금 = 목표 → 보내지 않음」 · 「지금 + 증감 보냄」 · 「다시 실패 → message」).

### `server/src/routes/admin.ts` (`sanitizeAccountCosts`)

**Analog** (`admin.ts:302-323`):
```typescript
function sanitizeAccountCosts(servers: object): AdminAccountCostsRaw {
  const out: AdminAccountCostsRaw["servers"] = {};
  ...
  return { servers: out };
}
```
⚠️ 지금은 `servers` 만 만든다 — `budgetSync` 키를 따로 검사해 통과시키지 않으면 개요 · 정산(`readSettlement` 가 같은 `fetchAccountCosts` 를 쓴다 · `settlement-budget.ts:53-55`)에 상태가 안 간다. 모양 위반 행 버림 + warn 1줄(312 ~ 320) 규율 그대로.

---

### `webapp/src/components/admin/account-budget-sync.tsx` **NEW** (① 블록 · ② 패널)

**칩:** `webapp/src/components/admin/reflect-chip.tsx:16-36`:
```typescript
export const ADMIN_CHIP_BASE =
  "inline-block rounded-[5px] px-1.5 py-0.5 text-[11px] leading-[1.4] font-semibold whitespace-nowrap";
export const ADMIN_BUTTON_PRIMARY = "text-[12px] font-semibold text-[var(--primary-fg)]";
export const ADMIN_BUTTON_SECONDARY = "text-[12px] font-semibold text-[var(--secondary-fg)]";
export const ADMIN_TONE_CLASS: Readonly<Record<ReflectTone, string>> = {
  ok: "bg-[color-mix(in_srgb,var(--led-armed)_16%,transparent)] text-[var(--led-armed)]",
  warn: …, err: …,
  only: "border border-dashed border-[var(--border-subtle)] bg-transparent py-px text-[var(--faint)]",
};
```
UI-SPEC 「dim」 = `cn(ADMIN_TONE_CLASS.only, "text-[var(--muted-fg)]")`(새 토큰 없음).

**실행 결과 칩:** `account-editor.tsx:253-264` `RESULT_CHIP` · `chipOfResult`, 비용 칩 `costChipOf`(585 ~ 594 — ok = 키만 · failed = 「키 · 실패」 · code 1 이면 title 「서버 미지원 · <message>」). 보내는 중 칩(`account-editor.tsx:886-892`):
```typescript
  const busyChips: CostChip[] = active.map((k) => ({
    server: k,
    tone: "only",
    text: `${k} · ${T.costBusy}`,
    title: null,
    busy: true,
  }));
```
`costChipOf` 는 지금 파일 안 함수(export 아님)다 — 패널에서 쓰려면 export 하거나 같은 규칙을 새 파일에 둔다(재량 · 두 벌이 되지 않게 export 권장).

**줄 모양 상수** (`account-editor.tsx:430-432`): `WARN_LINE = "mt-1.5 text-[12px] leading-[1.5] break-keep text-[var(--led-latent)]"` · `EDIT_ERROR_LINE = "… text-[var(--destructive)]"`. 둘 다 파일 안 const 라 export 가 필요하다.

**직접 입력 칸 정리:** `AccountCostFields` 의 예수금 칸(`useCostDraft` 646 ~ 688 · `budgetFieldText`)과 shared `parseBudgetKrw`(`packages/shared/src/account-budget.ts:136` — 빈 칸이 0 ok 로 나오므로 0 · 빈 칸을 따로 막는다).

**radiogroup 방향키:** `webapp/src/components/settlement/settle-sheet.tsx:391-450` `PoolPills`:
```typescript
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = POOL_ORDER.indexOf(value);
    let to: number;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (at + 1) % POOL_ORDER.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (at - 1 + POOL_ORDER.length) % POOL_ORDER.length;
    ...
    rowRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[to]?.focus();
  };
  ...
          <button key={p} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} …
```
→ 값을 모르는 · 끊긴 서버 옵션은 `aria-disabled` 로 두고 이동에서 건너뛴다(UI-SPEC ②).

**장중 판정:** shared `isSettlementMarketHours`(`packages/shared/src/settlement.ts:1074`).

**테스트 analog** — `webapp/src/components/admin/__tests__/account-master-sheet.test.tsx:20-36`:
```typescript
const setAdminAccountBudgetMock = vi.fn();
...
vi.mock('@/lib/admin-api', () => ({
  ...
  setAdminAccountBudget: (...args: unknown[]) => setAdminAccountBudgetMock(...args),
  setAdminAccountFee: (...args: unknown[]) => setAdminAccountFeeMock(...args),
  setAccountOrderServer: vi.fn(),
}));
```
→ 새 메서드(기준점 · 멈춤)를 mock 목록에 더한다. **이 mock 목록은 `account-master-sheet.test.tsx` 에도 같이 더해야 한다** — 블록이 시트 안에서 렌더되므로 mock 에 없는 함수는 undefined 다.

### `webapp/src/components/admin/account-master-sheet.tsx` (블록 자리)

**Analog** (`account-master-sheet.tsx:667-690`):
```tsx
      <section data-slot="account-sheet-costs" className="flex flex-col gap-1">
        <h3 className="text-[13px] font-semibold text-[var(--fg)]">
          {T.costTitle}
          ...
        </h3>
        <AccountCostFields
          ...
          saveBudget={(krw) => setAdminAccountBudget(account.broker, account.accountNo, krw).then(flattenFanout)}
          ...
          onChanged={onSaved}
        />
        {!settable && ( <p data-slot="account-sheet-costs-not-linked" …> )}
      </section>

      <div className={HR} />

      <section data-slot="account-sheet-users" …>
```
→ 블록은 `AccountCostFields` 다음 · 같은 `<section>` 안(「쓰는 사용자」 구역 앞 · D-14). 재조회는 기존 `onSaved` 경로. 서버별 값은 `summarizeLinkedCosts`(`account-linked-summary.ts:92-136`)가 이미 사용자별 값을 모은다 — 블록의 서버 값 줄은 서버 키 단위라 같은 원천(`l.views` · `costs[serverKey]`)을 서버 키로 다시 접는다.

### `webapp/src/components/admin/account-editor.tsx` (③ 거절 줄 · D-15)

**Analog** (`account-editor.tsx:1041-1102` `AccountCostFieldsLines`):
```tsx
      {summary.budgetMismatches.map((m) => (
        <p key={`b-${m.serverKey}`} data-slot="admin-account-cost-mismatch" data-server={m.serverKey} className={WARN_LINE}>
          {T.costMismatchBudget(m.serverKey, budgetMismatchText(m.budgetKrw), T.mismatchTailSheet)}
        </p>
      ))}
      ...
      {errors.map((err, i) =>
        err ? (
          <p key={i} role="alert" data-slot="admin-account-cost-error" className={EDIT_ERROR_LINE}>
            {err}
          </p>
        ) : null,
      )}
```
→ D-15: 동기화 상태를 읽은 대상 계좌면 **예수금** 불일치 줄(1064 ~ 1068)만 숨긴다(새 prop · 수수료 줄 1069 ~ 1073 은 그대로). ③: `budget.errorCode === "BUDGET_SYNC_BUSY"` 면 `admin-account-cost-error` 대신 `data-slot="admin-account-cost-sync-busy"` 고정 문구. 거절 뒤 Enter 재전송은 `useCostDraft.settle(keep=true)`(`hold`) 경로로(`account-editor.tsx:646-688` 주석 「`hold` = 마지막 시도가 전부 반영되지 않음 … 입력값을 유지」).

**errorCode 원천** — `webapp/src/components/admin/use-field-save.ts:148`:
```typescript
          setErrorCode(err instanceof ApiClientError ? err.code : null);
```
`errorCode` 를 화면에서 분기하는 기존 소비자는 **없다**(`grep errorCode webapp/src/components` 결과 훅 안뿐) — ③ 이 첫 소비자다. 그래서 save 가 **throw** 해야 한다(Express 409 → `ApiClientError`). `flattenFanout` 이 섞이면 code 가 사라진다:

⚠️ **따라 하지 말 것** — `account-linked-summary.ts:195-203`:
```typescript
export function flattenFanout(res: AdminAccountSaveResponse): AdminCommandResponse {
  return {
    results: res.fanout.flatMap((f) =>
      f.error
        ? [{ server: f.dmaUserId, outcome: "failed" as const, message: f.error.message }]
        : …
```
`f.error.code` 를 버린다. 게이트 거절은 fanout 항목이 아니라 409 throw 로 와야 ③ 이 선다(RESEARCH 사실 6).

### `webapp/src/components/admin/accounts-client.tsx` (④ 행 칩 · 시트 열 때 재조회)

**칩 자리 analog** (`accounts-client.tsx:120-130`):
```tsx
            <span data-slot="admin-account-no-users" className={cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.only)}>
              {T.noUsers}
            </span>
          )}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 flex-none text-[var(--faint)]" />
```
→ 글자 묶음과 `ChevronRight` 사이 `flex-none` 칩 1개(UI-SPEC ④). 상태는 `load`(143 ~ 160)가 이미 받는 `fetchAdminUsers()` 개요(account-costs 에 얹힌 `budgetSync`)에서. 시트 열 때 재조회는 `openAccount`(176 ~ 179)에 `void load()` 1회(재량 19).

### `webapp/src/components/settlement/*` (⑤ ~ ⑧)

- ⑤ `account-table.tsx:125-129`:
```tsx
      {mismatchNames.length > 0 && (
        <span data-slot="settlement-acc-mismatch" className={WARN_LINE}>
          {mismatchNames.join(" · ")} — 서버마다 예수금이 달라 주문 서버 값으로 계산했어요
        </span>
      )}
```
  링크 analog `open-pools-card.tsx:154-156`:
```tsx
            <Link href="/admin/accounts" className="text-[var(--accent-fg)] hover:underline">
              계좌 메뉴에서 설정
            </Link>
```
- ⑥ `ledger-row.tsx:132-141` `pendLines` — 사유별 문장 · 새 갈래를 맨 앞에(Shared Patterns 「사유 문장 두 벌」).
- ⑦ `reflect-box.tsx:28-39` `REFLECT_TEXT`(`market: '체결과 겹치면 어긋날 수 있어요'`) · 렌더 137 `{marketHours && lines.length > 0 && <div …>{REFLECT_TEXT.market}</div>}`. 호출부가 고른다 → 호출부 3곳도 바뀐다: `ledger-sheet.tsx:481` · `settle-sheet.tsx:356` · `settle-confirm.tsx:154`(⑨ 는 장중 줄 없음 갈래).
- ⑧ `settle-confirm.tsx:157-164` — 기존 `role="alert"` 줄에 server 409 문구가 그대로 뜬다(컴포넌트 변경은 거의 없음 · 문구는 server 가 만든다).

**렌더 테스트(lessons 2026-11-12 — 범위에 넣을 것):**

| 바뀌는 컴포넌트 | 렌더하는 테스트(`grep -rl`) |
|---|---|
| `AccountMasterSheet` | `webapp/src/components/admin/__tests__/account-master-sheet.test.tsx` (+ 시트를 띄우는 `accounts-client.test.tsx`) |
| `AccountCostFields` | `webapp/src/components/admin/__tests__/account-editor.test.tsx` |
| `AccountsClient` | `webapp/src/components/admin/__tests__/accounts-client.test.tsx` |
| `flattenFanout` | `webapp/src/components/admin/__tests__/account-linked-summary.test.ts` |
| `AccountTable` | `webapp/src/components/settlement/__tests__/open-pools-card.test.tsx` |
| `LedgerRow` · `pendLines` | `settlement/__tests__/` 의 `name-vs-transfer` · `settle-sheet` · `person-cards` · `settlement-client-settle` · `settlement-client-ledger` · `settlement-client` · `ledger-sheet` · `activity-card` · `open-pools-card` (9개 `.test.tsx`) |
| `ReflectBox` | `settlement/__tests__/reflect-box.test.tsx` · `settle-confirm.test.tsx` |
| `SettleConfirm` | `settlement/__tests__/settle-confirm.test.tsx` |

e2e: `webapp/e2e/specs/admin-accounts.spec.ts` · `admin.spec.ts`(계좌 비용 slot grep 일치) · `admin-settlement.spec.ts`(P44-E1 ~ F4) · 목 `webapp/e2e/fixtures/admin.ts`(`applyCost` 483 · 계좌 비용 목 298 ~ 302) · `webapp/e2e/fixtures/settlement.ts`. 계좌 단위 새 경로를 쓰면 **fixture 목 경로도 바꿔야** e2e 가 산다.

---

## Shared Patterns

### 87/86 새 칸은 「주어질 때만 · null 보존」
**Source:** `relay/src/admin/types.ts:116-121` · `relay/src/dma/envelope.ts:3816-3834` · `relay/tests/helpers/frames.ts:2055-2060`
**Apply to:** types · envelope · fake-gateway · frames
- 숫자 칸은 0 과 없음이 같다 → 위치 판정은 epoch 문자열 칸으로만.
- `?? ""` 로 뭉개지 않는다(구 서버 신호 소실).
- planner · snapshot-sink · session-sync 는 새 칸을 읽지 않는다(Phase 36 `budgetKrw` 규율).

### 서버별 결과 칩
**Source:** `relay/src/admin/dispatcher.ts:341-365`(relay 쪽 outcome) · `webapp/src/components/admin/account-editor.tsx:253-264`(`RESULT_CHIP`) · `585-594`(`costChipOf`)
**Apply to:** 계좌 단위 경로 응답 · 기준점 패널 결과 칩
outcome 5종 `ok · failed(code · message) · timeout · offline · skipped`. 꺼진 서버 skipped 사유 `SKIPPED_DISABLED_RECONCILE_MESSAGE`(`dispatcher.ts:156`).

### 업무 거부 409 를 code 로 끝까지
**Source:** relay `toRelayError`(`admin-api.ts:385-396`) · `RelayApiError(503, "LAUNCH_TAIL_PROBE_UNAVAILABLE", …)`(`admin-api.ts:921`) → Express `toProxyResult(res, [400, 404, 409])` + `throw new ApiError(r.status, code, message)`(`admin-servers.ts:238-244`) → web `useFieldSave.errorCode`(`use-field-save.ts:148`)
**Apply to:** 예수금 저장 · 정산 반영 · 다시 반영 · 지우기 · 정산 취소 · 기준점 맞추기
화면 문구는 code 로 고른 고정 문구(문장 대조 금지 · D-01 / Phase 29 D-23 ④). `fanoutOne` · `flattenFanout` 경로에 실으면 code 가 사라진다.

### 감사 · 로그 위생
**Source:** `relay/src/admin/admin-api.ts:548-563`(`audited` — 성공 1줄 · IntentError 면 `rejected` 1줄) · 로그 계좌 `maskAccountNo(accountNo)`(`dispatcher.ts:344`) · `relay/src/admin/snapshot-sink.ts:28` 「T-19-14 로그에는 serverKey · 수 · rev 만」 · Express `audit(req, op, broker, {...})`(`admin-accounts.ts:258`)
**Apply to:** relay 새 경로 · BudgetSync 로그 · Express 새/바뀐 경로

### 사유 문장 두 벌 (server · web)
**Source:** `server/src/services/settlement-budget.ts:290-298` `pendMessage` ↔ `webapp/src/components/settlement/ledger-row.tsx:132-141` `pendLines`
**Apply to:** 새 사유 `sync_busy`(· `partial`)
두 함수가 같은 문장 · 같은 순서를 따로 들고 있다. 새 갈래(「○○ 미반영 — 체결 중이라 반영하지 못했어요」)를 **둘 다 같은 자리(맨 앞)**에 넣고, server 라우트 시험과 web `ledger-row` 계열 시험에서 같은 문장을 단언한다.

### 새 표 · RPC 권한
**Source:** `supabase/migrations/20261120100000_settlement.sql:48-51`(표 4줄) · `20261125120000_launch_tail_probe_offsets.sql:138-140`(RPC 3줄) · pgTAP `supabase/tests/dma_accounts_master.test.sql:245-286`
**Apply to:** 새 마이그레이션 전부 · pgTAP

### healthz 는 본문 전용 계수
**Source:** `relay/src/order/order-api.ts:131-135` · `461-470` · `491-492`
**Apply to:** `budgetSync` 블록 — 식별자 금지 · 503 판정 밖(D-16) · `infra/relay/README.md:644` 해석 표 꼴로 한 절.

---

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| 첫날 켜는 절차 문서(NEW · 자리 재량) | doc | — | 「계좌 켜기」 런북 선례 없음. 번호 절차 + 확인 명령 꼴만 `infra/relay/README.md:1700` 을 따른다. 확인 SQL 은 RESEARCH 사실 14 |
| `relay/src/generated/**` | 생성물 | — | 손으로 쓰지 않는다 — `sync-relay-schema.sh`(gh-trade 소유) 출력. 플랜 첫 태스크(D-03) |

「상태기계 + 증감 합산 → 원격 명령」 꼴(BudgetSync 핵심 루프)은 저장소에 정확한 짝이 없다 — 구조는 snapshot-sink, 송신은 `#applyCost`, 판정 순서는 RESEARCH Code Examples 「86 code 분기」 를 함께 쓴다.

## 읽지 못한 것

아래는 이 세션에서 **열지 않았거나 grep 한 줄만 본 것**이다. 플래너 · 실행자가 해당 태스크에서 직접 연다.

- `docs/inbox/from-gh-trade/261203-budget-sync-op11.md`(확정본 노트 — op 11 칸 · code 문구 원문 · 판정 순서 ① ~ ⑬) — 미열람. 코덱 · fake 판정 · 문구는 이 노트가 정본.
- `.planning/phases/45-account-budget-sync/reference/mockup-budget-sync.html`(채택 목업 B) — 미열람. UI-SPEC 「표면별 계약」 만 읽었다.
- `relay/src/generated/stock-dma/admin-command-req.ts` · `admin-command-resp.ts` · `admin-users-snapshot.ts` — 미열람(동기화 전이라 새 메서드도 아직 없다).
- `relay/src/journal/observer.ts` · `relay/src/journal/status.ts` · `relay/src/registry/pipelines.ts` · `relay/src/registry/registry.ts` — 미열람(게이트의 「관찰자 live」 · 파이프라인 짝짓기 판정 원천).
- `relay/src/admin/admin-conn.ts` 의 `#failAll` · `#requestSnapshot` 본문 — 미열람(줄 번호만 RESEARCH).
- `relay/src/admin/dispatcher.ts` `#reloadCosts`(490 ~ 595) 본문 — 미열람(op 3 뒤 되싣기 출처 고르기).
- `relay/tests/journal-boot.test.ts` — `unknownRequests()` 단언 줄(264 · 393 · 673)만 grep.
- `server/tests/routes/admin-accounts.test.ts` — 예수금 바디 표(423 ~ 428)만 grep. `admin-settlement-settle.test.ts` — `relayOf` · `budgetCalls` 줄만 grep.
- `server/src/routes/admin-settlement.ts` 정산 확정 · 취소 라우트(516 ~ 656) — 미열람(지우기 · 다시 반영만 읽음).
- `webapp/src/components/admin/__tests__/account-editor.test.tsx` · `accounts-client.test.tsx` · `account-linked-summary.test.ts` · settlement 계열 9개 시험 — 파일 존재만 확인(본문 미열람).
- `webapp/src/components/settlement/ledger-sheet.tsx:481` · `settle-sheet.tsx:356` — `<ReflectBox` 호출 줄만 grep.
- `webapp/e2e/specs/admin-settlement.spec.ts` · `admin-accounts.spec.ts` · `webapp/e2e/fixtures/admin.ts` · `settlement.ts` — test 이름 · 목 함수 줄만 grep.
- `docs/relay-operations.md` — 머리 목차만.
- gh-trade 저장소 문서(`53-CONTEXT.md` · `account-budget.md` · `protocol.md`) — 미열람.

## Metadata

**Analog search scope:** `relay/src/{admin,dma,journal,access,order}` · `relay/src/index.ts` · `relay/tests/{,helpers/}` · `supabase/migrations` · `supabase/tests` · `packages/shared/src` · `server/src/{routes,services}` · `server/tests/routes` · `webapp/src/components/{admin,settlement}` · `webapp/src/lib` · `webapp/e2e` · `infra/relay/README.md`
**Files scanned:** 약 60개(직접 연 것 약 40 · grep 만 한 것 약 20)
**Tracked-source gate:** 인용한 기존 경로 전부 `git ls-files` 비어 있지 않음 확인 · 생성물은 「읽기 전용」 으로만 표기
**Pattern extraction date:** 2026-12-03
