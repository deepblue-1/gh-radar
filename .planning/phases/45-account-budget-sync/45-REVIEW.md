---
phase: 45-account-budget-sync
reviewed: 2026-12-04T02:01:36Z
depth: standard
files_reviewed: 76
files_reviewed_list:
  - docs/inbox/from-gh-trade/261203-budget-sync-op11.md
  - docs/relay-operations.md
  - infra/relay/README.md
  - relay/src/admin/admin-api.ts
  - relay/src/admin/admin-conn.ts
  - relay/src/admin/budget-sync-store.ts
  - relay/src/admin/budget-sync.ts
  - relay/src/admin/dispatcher.ts
  - relay/src/admin/types.ts
  - relay/src/dma/__tests__/envelope.test.ts
  - relay/src/dma/envelope.ts
  - relay/src/index.ts
  - relay/src/journal/writer.ts
  - relay/src/order/order-api.ts
  - relay/tests/admin-api.test.ts
  - relay/tests/admin-conn.test.ts
  - relay/tests/admin-dispatcher.test.ts
  - relay/tests/budget-sync-gateway.test.ts
  - relay/tests/budget-sync.test.ts
  - relay/tests/fake-gateway.test.ts
  - relay/tests/helpers/fake-gateway.ts
  - relay/tests/helpers/frames.ts
  - relay/tests/helpers/supabase-stub.ts
  - relay/tests/journal-boot.test.ts
  - relay/tests/journal-writer.test.ts
  - relay/tests/order-api.test.ts
  - relay/tests/quote-switch.test.ts
  - scripts/budget-sync-precheck.sh
  - supabase/migrations/20261203100000_budget_sync.sql
  - supabase/migrations/20261204010000_budget_sync_index.sql
  - supabase/tests/budget_sync.test.sql
  - packages/shared/src/__tests__/admin-overview.test.ts
  - packages/shared/src/__tests__/admin.test.ts
  - packages/shared/src/__tests__/settlement-reflect.test.ts
  - packages/shared/src/__tests__/settlement.test.ts
  - packages/shared/src/admin.ts
  - packages/shared/src/settlement.ts
  - server/src/routes/admin-accounts.ts
  - server/src/routes/admin-settlement.ts
  - server/src/routes/admin.ts
  - server/src/schemas/admin.ts
  - server/src/services/relay-admin-client.ts
  - server/src/services/settlement-budget.ts
  - server/tests/fixtures/fake-relay-admin.ts
  - server/tests/routes/admin-accounts.test.ts
  - server/tests/routes/admin-settlement-ledger.test.ts
  - server/tests/routes/admin-settlement-settle.test.ts
  - server/tests/routes/admin.test.ts
  - server/tests/routes/news.test.ts
  - server/tests/setup.ts
  - webapp/e2e/fixtures/admin.ts
  - webapp/e2e/fixtures/settlement.ts
  - webapp/e2e/specs/admin-accounts.spec.ts
  - webapp/e2e/specs/admin-settlement.spec.ts
  - webapp/src/components/admin/__tests__/account-budget-sync.test.tsx
  - webapp/src/components/admin/__tests__/account-editor.test.tsx
  - webapp/src/components/admin/__tests__/account-master-sheet.test.tsx
  - webapp/src/components/admin/__tests__/accounts-client.test.tsx
  - webapp/src/components/admin/account-budget-sync.tsx
  - webapp/src/components/admin/account-editor.tsx
  - webapp/src/components/admin/account-master-sheet.tsx
  - webapp/src/components/admin/accounts-client.tsx
  - webapp/src/components/settlement/__tests__/activity-card.test.tsx
  - webapp/src/components/settlement/__tests__/open-pools-card.test.tsx
  - webapp/src/components/settlement/__tests__/reflect-box.test.tsx
  - webapp/src/components/settlement/__tests__/settle-confirm.test.tsx
  - webapp/src/components/settlement/__tests__/settle-sheet.test.tsx
  - webapp/src/components/settlement/__tests__/settlement-client-ledger.test.tsx
  - webapp/src/components/settlement/account-table.tsx
  - webapp/src/components/settlement/ledger-row.tsx
  - webapp/src/components/settlement/open-pools-card.tsx
  - webapp/src/components/settlement/reflect-box.tsx
  - webapp/src/components/settlement/settle-confirm.tsx
  - webapp/src/components/settlement/settle-sheet.tsx
  - webapp/src/components/settlement/settlement-client.tsx
  - webapp/src/lib/admin-api.ts
findings:
  critical: 2
  warning: 11
  info: 7
  total: 20
  necessity: 0
status: issues_found
---

# Phase 45: Code Review Report

**Reviewed:** 2026-12-04
**Depth:** standard
**Files Reviewed:** 76
**Status:** issues_found

> 분할 리뷰 합본이다. 레인 A(relay · DB · 스크립트 · 문서 31개 · ID 01 ~ 49)와 레인 B(shared · server · webapp 45개 · ID 51 ~ 99)를 같은 기준(`git diff e8e9ee5b..HEAD` · standard)으로 따로 돌려 합쳤다. `relay/src/generated/**`(flatc 생성물)는 제외했고, 옆 세션 커밋 c269bbd1 의 `person-cards.tsx` 는 범위 밖이다.

## Summary

### 레인 A — relay · DB · 스크립트 · 문서

`git diff e8e9ee5b..HEAD` 기준으로 아래를 봤다.

- relay 예수금 동기화 본체: `budget-sync.ts` · `budget-sync-store.ts`
- 그 결선: dispatcher · admin-api · admin-conn · index · writer · envelope · order-api
- DB 마이그레이션 2개와 pgTAP
- 사전 확인 스크립트와 운영 문서

계약 노트(`261203-budget-sync-op11.md`)의 판정표 ① ~ ⑬ 과 relay 규칙 여섯에 대조했다.

평상시 경로는 계약과 맞는다. 다음을 확인했다.

- 위치의 정본은 86 · 87 이다.
- 합산은 위치 + 1 부터 시작하고, `prev_seq` 에는 위치를 싣는다.
- 87 의 자기 epoch 항목은 버린다.
- `users_rev` 로 87 을 캐시하지 않는다.
- 한도 0 대상에는 0 아닌 증감을 보내지 않는다.
- code 별 분기가 계약표와 같다.
- code 17 이면 그 자리에서 1회 다시 합산한다.
- timeout 뒤 재송신은 「이미 반영」 또는 17 로 안전하게 닫힌다(이중 반영 없음).
- epoch 변경 때 옛 꼬리를 먼저 보내고 새 epoch 위치를 0 으로 설정한다.
- 구 서버 판정이 계약대로다.
- 테스트 대역 `fake-gateway.ts` 의 op 11 흉내가 판정 순서 ② ~ ⑬ 과 문구 원문을 따른다.
- pgTAP 단언 수 29 가 `plan(29)` 와 같다.

전달받은 운영 맥락(op 11 375건 이상 code 0)과도 어긋나지 않는다.

찾은 문제는 모두 **실패 경로**에 있다. 영향이 큰 순서로 정리하면:

1. 일시 실패 뒤 같은 (대상, 계좌, 출처) 작업을 다시 깨우는 계기가 「그 계좌의 다음 체결」 · 「2,000 seq 뒤처짐」 · 재접속 · 출처 epoch 변화뿐이다. 일시 실패는 합산 RPC 오류 · 86 timeout · code 16 · 대상 저널 미개방이다. 그동안 대상 서버 예수금은 출처 증감이 빠진 채 남는다(WR-01).
2. 쓰기 직전 밀기(`prepareWrite`)가 실패해도 쓰기가 진행된다. 그러면 한도 0 이던 동안 얼어 있던 구간의 증감이 새로 넣은 값 위에 더해진다(WR-02).
3. 기준점 맞추기가 이미 켜진 계좌의 전달 작업, 그리고 계좌 단위 쓰기와 직렬화되지 않는다(WR-03).
4. 기준점 맞추기가 op 6 을 보낸 뒤 표 쓰기에 실패하면 「바뀐 것 없음」 이라고 거짓으로 답한다(WR-04).

리뷰 범위 메모:

- 리뷰 지시대로 `relay/src/generated/**` 는 제외했다.
- 다음 6개는 선별 확인만 했다. 신뢰성 패턴(`.only(` · `.skip(` · 고정 `setTimeout(` 대기)을 diff 에서 grep 했고 해당 없음이었다. 본문 정독은 하지 않았다.
  - `admin-api.test.ts` · `admin-conn.test.ts` · `admin-dispatcher.test.ts` · `journal-writer.test.ts` · `order-api.test.ts` · `relay/src/dma/__tests__/envelope.test.ts`
- 다음 두 파일은 지적과 관련된 시험만 골라 읽었다.
  - `budget-sync.test.ts` · `budget-sync-gateway.test.ts`
- `budget_sync.test.sql` 은 앞 80줄을 읽고 단언 수를 셌다.
- 필요성 기준(`necessity-review.md`)을 읽고 따져 봤다. 저장소에서 증명되는 필요성 지적은 없었다(`necessity: 0`).

### 레인 B — shared · server · webapp

`git diff e8e9ee5b..HEAD` 기준으로 lane B 파일 45개를 검토했다(`person-cards.tsx` 는 옆 세션 커밋 c269bbd1 이라 범위 밖). **제품 소스 20개(shared 2 · server 6 · webapp 12)는 diff 와 본문을 읽었고**, 시험 · 픽스처 25개는 `partial` · `reflect` · 시계 고정 · 타이머 패턴으로 훑고 지적과 맞닿은 부분(`admin-settlement-ledger.test.ts` 1172 ~ 1441 · 1580 ~ 1630 · `settlement-reflect.test.ts` 196 ~ 262 · `server/tests/setup.ts` 전문)만 정독했다. relay 쪽 동작(`dispatcher.setAccountBudgetByAccount` 의 `only` 거르기 · `budget-sync.baseline` 의 판정 · `states()` 모양)은 lane B 판정의 근거를 확인하려고만 읽었다. relay 결함은 이 문서에 적지 않는다.

게이트 거절(`sync_busy` · `sync_not_ready`)과 「다시 반영」 계산 바꿈(D-07 ①), 계좌 메뉴 저장 거절(D-05), 지우기 · 취소 사전 확인(D-08), 정산 다름 줄 링크(D-17), 장중 줄(D-19)은 결정과 UI-SPEC 문구 정본대로 구현됐다. UI-SPEC ④ ⑤ ⑥ ⑦ ⑧ 문구도 원문과 대조했고 맞는다. 계좌 라우터(`/accounts` 관문 `requireAdmin` · `admin-accounts.ts:77`)는 메뉴 권한만 가진 trader 에게 기준점 맞추기 · 멈춤을 열지 않는다. 장중 판정 시험은 시계를 고정했다(`account-budget-sync.test.tsx:549` · e2e `page.clock.setFixedTime`).

**문제는 새 사유 `partial`(일부 서버만 받음)이 지나가는 길에 몰려 있다.** server 는 `partial` 을 「이번 읽기 출처 서버가 ok / missed 중 어디인가」 로 판정한다(`reconcilePend(…, sources)`). 그런데 웹은 출처를 모른 채 옛 목표값 대조로 판정한다. 그래서 지우기 · 정산 취소 때 **웹이 `reflect: false` 를 보내 예수금 되돌림 자체가 빠진다(CR-51)**. 고치기에서 계좌를 바꾸면 옛 `partial` 기록이 새 줄에 딸려 가고, 「다시 반영」 이 지운 증감을 못 받은 서버에까지 보낸다(CR-52). 둘 다 드물게만 생긴다(한 서버가 미접속이거나 timeout 일 때 저장한 거래여야 함). 그래도 금액이 그대로 어긋나고 추적 기록이 사라진다.

그 밖에 고칠 것:
- 출처가 missed 일 때의 지우기 누수(WR-51)
- 못 받은 서버가 계좌에서 빠지면 `partial` 이 영원히 남는 문제(WR-52)
- 기준점 맞추기가 시트를 연 때의 값을 기준값 대조 없이 쓰는 문제(WR-53)

필요성(necessity) 기준 문서 `necessity-review.md` 를 읽고 따져 봤다. 저장소만으로 「막는 상황이 생길 수 없다」 고 증명되는 필요성 지적은 없다. 남은 relay 응답 모양 검사는 모두 신뢰 경계 위에 있다.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-51: 웹이 `partial` 을 목표값 대조로 판정해, 지우기 · 정산 취소 때 반영 끔으로 보내 되돌림이 통째로 빠진다

**File:** `webapp/src/components/settlement/settlement-client.tsx:128-131, 262, 316, 322` (같은 뿌리: `webapp/src/components/settlement/ledger-sheet.tsx:248, 252` · `packages/shared/src/settlement.ts:1016, 1026-1033`)

**Issue:**
server 는 `partial` 항목을 `reconcilePend(pend, now, sources)` 로 판정한다. 이번 읽기 출처 서버가 `servers.ok` 에 있으면 「들어감」 이다(`admin-settlement.ts:231-236` `revertOf`). 웹의 `revertApplied` 는 `appliedEffectAt(r, now, { unknownApplied: true })` 를 **`sources` 없이** 부른다. 그러면 shared `reconcilePend` 가 `partial` 분기(1016)를 건너뛰고 목표값 대조(1026 ~ 1033)로 떨어진다. `SettlementAccountView` 에 출처 서버 칸이 없어서 웹은 애초에 `sources` 를 만들 수도 없다.

재현(서버 시험 `PARTIAL_ROW` 숫자):
1. 출자 1억을 KB120 만 받음 — `partial`(ok KB120 · missed KB117 · 목표값 945,000,000)
2. 그 뒤 체결로 KB120 이 900,000,000 이 됨
3. 웹: 지금 값 900M ≠ 목표값 945M → 「안 들어감」 → `revertApplied` = `{}` → 반영 상자를 숨기고 `onConfirmDelete` 가 **`reflect = false`** 로 보냄(262)
4. server: `reflect` 가 false 라 읽기 없이 줄만 지움

결과: KB120 에 들어간 1억이 되돌려지지 않은 채 남는다. 정산이 쓰는 주문 서버 예수금이 1억 부풀고, `partial` 기록은 줄과 함께 사라진다. 사용자는 확인 창에서 스위치조차 볼 수 없다.

정산 취소도 같은 갈래다(316 · 322 — 바로 출금 줄도 `reflectRows` → `partial` 이 될 수 있다). 장중 체결이 있는 계좌라면 「지금 값 ≠ 목표값」 은 평범한 상태다. 그러니 조건은 「저장 때 한 서버가 미접속 · timeout」 하나뿐이다.

고치기 미리 보기(`ledger-sheet.tsx:248`)도 같은 이유로 server 가 실제로 보낼 차이가 아니라 새 금액 전체를 「바뀌는 값」 으로 보인다. 「이전 반영분은 예수금에 그대로 남아요」 안내 판정(252)도 빠진다.

**Fix:** 웹이 server 와 같은 판정을 쓰게 출처를 화면 응답에 싣는다.
```ts
// packages/shared/src/settlement.ts — SettlementAccountView
/** 이번 조회 때 읽은 값의 출처 서버(known 일 때만) — partial 판정 입력(server nowSourcesOfReads 와 같은 값). */
source?: string | null;
// buildSettlementAccounts: known 분기에서 { ..., source: pick.source }

export function nowSourcesOfAccounts(accounts: readonly SettlementAccountView[]): SettlementNowSources {
  const out: SettlementNowSources = {};
  for (const a of accounts) if (a.state === "known" && typeof a.source === "string") out[a.accKey] = a.source;
  return out;
}

// settlement-client.tsx revertApplied · ledger-sheet.tsx 248/252
appliedEffectAt(r, now, { unknownApplied: true, sources: nowSourcesOfAccounts(accounts) })
```
방어선도 하나 더 둔다. 줄에 `partial` 항목이 있으면 웹이 `reflect` 를 강제로 false 로 바꾸지 않게 하고(`t.reflect` 그대로), 판정은 server 에 맡긴다. 시험에는 「partial · 출처 ∈ ok · 지금 값 ≠ 목표값 → 지우기 확인 창에 반영 상자 · `reflect: true` 전송」 을 추가한다. 지금 웹 시험(`settlement-client-ledger.test.tsx` · `settle-confirm.test.tsx` · e2e 두 개)에는 `partial` 줄을 지우거나 취소하는 경우가 없다. shared `settlement-reflect.test.ts:228-231` 「sources 생략 → 목표값 대조」 는 하위 호환 대체 동작을 잠근 것이니 그대로 두고, 웹이 그 대체 동작에 기대지 않게만 한다.

### CR-52: 고치기에서 계좌를 바꾸면 옛 `partial` 이 새 줄에 딸려 가고, 「다시 반영」 이 지운 증감을 못 받은 서버에 보낸다

**File:** `server/src/routes/admin-settlement.ts:218-224, 347-356`

**Issue:**
`carriedPartial` 은 「옛 pend 의 `partial` 항목 중 이번 증감 `deltas[acc]` 가 0 인 계좌」 를 새 pend 에 그대로 옮긴다. 의도는 「메모만 고침 · 출처 ∈ ok」(사용자 결정 2026-12-04)다. 하지만 같은 조건이 **출처 ∈ missed 이고 고친 줄이 그 계좌를 더는 쓰지 않을 때**도 참이 된다.

- 출처 ∈ missed → `reconcilePend` 가 「안 들어감」 으로 남김 → `appliedEffectAt` 의 그 계좌 증감 = 효과 − pend.delta = 0
- 새 효과에서 그 계좌가 빠짐(예: 출자 계좌 kbG → kyH) → `effectDiff` = 0 − 0 = 0 → `carriedPartial` 이 kbG `partial` 을 새 pend 에 옮김(348 · 352 · 356)

그 결과:
1. kbG 를 쓰지 않는 줄에 kbG 「예수금 미반영」 칩이 붙는다.
2. 「다시 반영」 → `retryPartial` 이 ok 서버(KB120, 옛 1억 포함) 값을 missed 서버(KB117)에 맞춘다. 거래에서 빠진 1억이 두 서버 모두에 들어간 채 확정된다. 되돌려야 할 돈을 오히려 퍼뜨린다.
3. 그 줄의 `appliedEffect` 는 효과에 없는 kbG 에 `0 − 1억 = −1억` 을 갖는다. 뒤의 지우기 · 고치기가 kbG 에 1억을 더 움직이는 계산을 한다.

출처 ∈ missed 는 「주문 서버가 저장 때 끊겨 있다가 돌아온」 경우라서 현실적인 경로다.

**Fix:** 옮기는 조건을 「server 가 들어간 것으로 판정했고(출처 ∈ ok) 새 효과가 여전히 그 계좌를 쓴다」 로 좁힌다. `partial` 항목의 `deltaKrw` 는 줄 전체 효과가 아니라 그때 보낸 차이일 수 있다(금액 1억 → 1.2억 고치기는 2천만을 보낸다). 그러니 금액 일치로 거르면 사용자 결정(메모만 고침 → 기록 유지)이 깨진다. 금액이 아니라 계좌가 남았는지만 본다.
```ts
function carriedPartial(
  oldPend: SettlementPend,
  deltas: SettlementEffect,
  next: SettlementEffect,           // reflectEffect(body)
  sources: SettlementNowSources,
): SettlementPend {
  const out: SettlementPend = {};
  for (const [acc, e] of Object.entries(oldPend) as [SettlementAccKey, SettlementPendEntry | undefined][]) {
    if (e?.reason !== "partial" || (deltas[acc] ?? 0) !== 0) continue;
    const src = sources[acc];
    if (src === undefined || !e.servers?.ok.includes(src)) continue; // missed 출처면 옮기지 않는다
    if ((next[acc] ?? 0) === 0) continue;                            // 고친 줄이 그 계좌를 더는 쓰지 않으면 옮기지 않는다
    out[acc] = e;
  }
  return out;
}
```
출처 ∈ missed 이면서 계좌가 빠진 경우에는 ok 서버에 들어간 옛 증감을 되돌려야 한다. 이건 WR-51 과 같은 처리(ok 서버에만 되돌림 · 또는 409 로 막고 먼저 「다시 반영」 안내)로 묶는다. 시험: 「partial · 출처 KB117(missed) · 계좌 kbG → kyH 로 고침 → 새 pend 에 kbG 없음」.

## Warnings

### WR-01: 일시 실패 뒤 그 전달 작업을 다시 깨우는 계기가 없어 대상 서버 예수금이 출처 증감 없이 남는다

**분류:** WARNING (가장 먼저 고칠 것 — 돈 한도 값이 틀린 채 머문다)
**File:** `relay/src/admin/budget-sync.ts:1452-1455`, `:1669-1672`, `:1705-1706`, `:1390`, `:1289-1292`, `:1029`, `:1052`
**Issue:** `#runJob` 이 아래 경우에 「다음 깨움까지 쉰다」 로 끝난다. 다시 돌지 않고, 재시도 표시(`dirty`)도 세우지 않는다.

- 합산 RPC 실패(1452-1455)
- 86 이 결과 없이 끝남 — timeout · offline(1669-1672)
- code 16(1705-1706)
- 대상 87 의 `journalEpoch === ""`(1390)

그 (대상 T, 계좌, 출처 S) 를 다시 돌리는 계기는 다섯이다.

1. S 에서 **같은 계좌**의 다음 체결 커밋(`#afterCommitted` 의 `hasFill`)
2. S 저널이 T 위치보다 2,000 seq 넘게 앞서고 60초가 지났을 때(`#lagDue`)
3. S 확정 위치 쌍이 새로 생기거나 epoch 가 바뀔 때(기록기 `position` → `#afterSourcePosition` → `#wakeAsSource`, 1282-1286 · 1304-1307)
4. T 새 연결 세대의 첫 87(`#afterSnapshot` — `firstInGeneration` 일 때만, 1289-1292)
5. 상태 표 첫 적재

그래서 다음 일이 생긴다.

- 장 마감 직전 그 계좌의 마지막 체결에서 합산 RPC 가 한 번 실패한다(Supabase 순간 오류). 그러면 T 예수금은 그 증감이 빠진 채 밤을 넘긴다. 다음 날 S 에서 그 계좌 체결이 나거나, S 저널이 2,000 seq 쌓이거나, T 가 다시 접속할 때까지 그대로다. 그 사이 T 에서만 매매하면 T 쪽 한도는 계속 틀린 값이다.
- T 가 재기동 직후 87 에 `journal_epoch: ""` 를 싣고, 같은 세대의 뒤 87 에서 값으로 바뀌어도 아무것도 깨우지 않는다. `#afterSnapshot` 이 `firstInGeneration` 만 보기 때문이다.
- 그동안 어드민 저장은 게이트 ③ 이 그 쌍을 「전달 중」 으로 보고 `lagging`(409 BUSY)을 던진다(1052 · epoch 변경 대기면 1029). 그런데 게이트는 작업을 만들지 않는다. 그래서 다시 눌러도 계속 409 이고, 화면 문구도 실제 상황과 맞지 않는다(BUSY 문구는 「방금 체결 · 전달 중」 이 참일 때를 전제로 한다, 주석 122-124). 빠져나가는 길은 기준점 맞추기나 멈춤뿐이다.

계약 노트 relay 규칙 6 은 code 16 을 「그 서버만 대기 후 재시도」 로 적었다. D-02 ① 「주기 타이머 없음」 은 DB 를 주기적으로 다시 읽지 말라는 결정으로 읽힌다. 실패 1건 뒤 한 번 다시 시도하는 것까지 막는 문구는 아니다(리뷰어 해석).

시험은 「다음 committed 에서 다시 보낸다」 를 같은 계좌 체결이 다시 올 때만 확인한다. `commit120` 은 늘 `ACCT` 체결을 싣는다(`relay/tests/budget-sync.test.ts:623-624`). 해당 시험은 `:768-782` · `:1128-1142`, 합산 실패 시험 `:1144-1155` 는 다시 커밋하지 않는다. 체결이 다시 오지 않는 경우는 시험이 없다.

**Fix:**
```ts
// ① 게이트가 뒤처짐을 발견하면 그 쌍을 깨운다(1029 · 1052 직전)
if (s.fills > 0) {
  void this.#schedule(target, row, source);
  throw new BudgetSyncBusyError("lagging");
}

// ② 일시 실패(합산 실패 · 결과 없음 · code 16 · 저널 미개방)는 작업 키당 한 번만 늦게 다시 — 성공하면 지운다
#retryLater(jobKey: string, ctx: JobCtx): void {
  if (this.#retryTimers.has(jobKey) || this.#closed) return;
  const t = setTimeout(() => {
    this.#retryTimers.delete(jobKey);
    const row = this.#jobRow(ctx);
    if (row !== null) void this.#schedule(ctx.target, row, ctx.source);
  }, BUDGET_SYNC_RETRY_MS /* 예: 30_000 */);
  t.unref?.();
  this.#retryTimers.set(jobKey, t);
}

// ③ onSnapshot — 같은 세대여도 journalEpoch 가 "" → 값으로 바뀌면 #wakeTarget(serverKey)
```
gh-trade 에 알린 호출 양(실패 1건당 많아야 1회 추가)도 함께 고쳐 알린다.

### WR-02: `prepareWrite` 실패를 무시하고 op 6 을 보내 얼어 있던 구간의 증감이 새 값 위에 더해진다

**분류:** WARNING
**File:** `relay/src/admin/budget-sync.ts:479-493`, `:1386-1434`, `:1437-1466` · `relay/src/admin/dispatcher.ts:356`, `:396`
**Issue:** 한도 0(미설정) 대상 T 는 평소 증감을 받지 않는다. 위치도 「2,000 seq · 60초」 전진 때만 민다(1423-1434). 그래서 S 의 체결 증감이 T 위치 뒤에 「얼어」 있는 것이 정상 상태다.

`prepareWrite` 는 쓰기 직전에 그 구간을 증감 0 전진으로 건너뛰려는 장치다(주석 473-478: 「나중에 그 서버에 값을 넣어도 얼어 있던 구간이 그 값 위에 또 더해지지 않는다」). 그런데 문제가 둘 있다.

- `prepareWrite` 는 reject 하지 않고 성공 여부도 돌려주지 않는다(492 `await Promise.all(waits)` 뿐).
- dispatcher 두 길(356 · 396)은 그 뒤 무조건 op 6 을 보낸다.

전진 op 11 이 서버에 닿지 않는 경우는 코드상 다음과 같다.

- ③ `journalEpoch === ""` 로 쉼(1390)
- ④ 출처 확정 위치 쌍 null 로 쉼(1396-1399) — 끊긴 출처는 게이트 ③ 이 일부러 건너뛴다(1022-1025)
- 86 timeout · offline
- `#sendAdjust` 가 `skipped` 를 돌려줌(세대 바뀜 · 87 에 계좌 없음)

그러면 op 6 으로 T 에 X 가 들어간다. 그 뒤 S 체결로 깨어난 작업은 `budget > 0` 갈래(1437 ~)로 간다. 그리고 옛 위치부터 `(after, upto]` 를 합산해, 한도 0 이던 동안의 체결 증감까지 X 위에 더한다. 게이트 ③ 은 한도 0 대상을 건너뛰므로(1016) 이 상태를 막지 못한다.

**Fix:** `prepareWrite` 가 「전진이 모두 닿았는가」 를 돌려주게 하고, 닿지 않았으면 쓰기를 거절한다.
```ts
async prepareWrite(broker: DmaBroker, accountNo: string): Promise<boolean> {
  // 대상 T × 출처 S 마다 송신 전 S 확정 위치(epoch, seq)를 적어 두고 기존처럼 전진 작업을 기다린 뒤,
  // T 의 그 epoch 위치(같은 세대 87 · 86)가 적어 둔 seq 이상인지 다시 본다 — 하나라도 아니면 false.
}
// dispatcher(356 · 396)
if (gate.gated && !(await sync.prepareWrite(broker, accountNo))) throw new BudgetSyncBusyError("lagging");
```

### WR-03: 기준점 맞추기가 이미 켜진 계좌의 전달 작업 · 계좌 단위 쓰기와 직렬화되지 않는다

**분류:** WARNING
**File:** `relay/src/admin/budget-sync.ts:536-628`(특히 `:568-589`) · `relay/src/admin/admin-api.ts:920-929` · `relay/src/admin/dispatcher.ts:386`
**Issue:** 두 가지 겹침이 있다.

**(가) 이미 켜진 계좌에서 기준점 맞추기 중에 전달 작업이 계속 돈다.**

- 이미 `on` 인 계좌에서 기준점 맞추기를 하는 동안(`wasOn`), 상태 표 행은 옛 members 로 `on` 그대로다. 그래서 `#runJob` 이 계속 돈다.
- `baseline` 은 게이트 ③(따라잡음)을 보지 않는다.
- T 가 밀려 있으면(WR-01 의 일시 실패 뒤가 바로 그 상태다) 전달 작업이 이미 합산을 끝내고 op 11 을 보내려는 참일 수 있다.
- 그 op 11 이 T 의 op 6(X) 뒤, 위치 설정 앞에 서버 FIFO 에 들어가면 T 는 X + d 가 된다. 이어지는 위치 설정은 위치만 덮고 한도는 되돌리지 않는다.
- 운영 문서가 「값이 달라요는 기준점 맞추기로 푼다」 고 안내하므로, 값이 어긋난 계좌일수록 이 경로를 탄다.

**(나) 같은 계좌의 동시 요청끼리 직렬화되지 않는다.**

- `baseline` 은 라우트에서 바로 불린다(admin-api 929).
- 반면 계좌 단위 쓰기는 `#serial("account:<증권사>:<계좌>")` 로 줄을 선다(dispatcher 386).
- 그래서 같은 계좌의 기준점 맞추기 둘, 또는 기준점 맞추기와 예수금 저장이 동시에 오면(두 탭 · 두 어드민 · 더블클릭) 서버마다 op 6 순서가 엇갈린다.
- 결과적으로 서버마다 X 와 Y 가 섞인 채 `on` 이 될 수 있다.

**Fix:**
- 계좌 키 단위 「기준점 진행 중」 집합을 둔다. `#jobRow` 는 그 계좌에 대해 null 을 돌려준다.
- op 6 을 보내기 전에 그 계좌의 비행 중 작업(`#jobs` 의 `*|key|*`)이 끝나기를 기다린다.
- `baseline` 을 dispatcher 의 같은 `account:` 줄 안에서 부른다. 또는 같은 잠금을 공유한다.
```ts
this.#baselining.add(key);
try { await this.#drainJobs(key); /* op 6 → 위치 설정 → 표 쓰기 */ }
finally { this.#baselining.delete(key); }
```

### WR-04: 기준점 맞추기가 서버 예수금을 바꾼 뒤 표 쓰기에 실패하면 「바뀐 것 없음」 이라고 답한다

**분류:** WARNING
**File:** `relay/src/admin/budget-sync.ts:568-589`, `:611-623` · `relay/src/admin/admin-api.ts:471` · `supabase/migrations/20261203100000_budget_sync.sql:93`
**Issue:** `baseline` 의 순서는 이렇다.

1. 서버마다 op 6 으로 예수금을 덮어쓴다.
2. 위치 설정을 보낸다.
3. 마지막에 `store.upsert` 로 표에 쓴다.

표에는 `dma_accounts(broker, account_no)` FK 가 있다. 그런데 쓰기 대상 집합 `#writeSet` 은 87 에만 있는 계좌(마스터 행 없음, 즉 「서버에만 있는 계좌」)도 받는다(952-964). relay 내부 경로는 마스터 존재를 확인하지 않는다. 그런 계좌에 기준점 맞추기가 오면 다음이 일어난다.

1. 모든 서버의 예수금이 이미 바뀐다.
2. upsert 가 23503 으로 실패한다.
3. `BudgetSyncStoreError` 가 503 `BUDGET_SYNC_STORE_FAILED` 「동기화 상태 표를 쓰지 못했습니다 — **바뀐 것 없음**」 으로 나간다.

네트워크 순간 오류로 upsert 가 실패할 때도 같다. 이 문구는 같은 오류 형을 쓰는 `pause` 에서는 맞지만 `baseline` 에서는 거짓이다. 사용자는 값이 그대로라고 믿고 다른 판단을 할 수 있다.

**Fix:**
- op 6 전에 표에 들어갈 수 있는 계좌인지(마스터 행 존재) 먼저 확인한다. 없으면 아무것도 보내지 않고 409 를 낸다(예: `BUDGET_SYNC_NO_MASTER`).
- `baseline` 의 표 쓰기 실패는 별도 오류 형으로 옮긴다. 예: `BudgetSyncBaselineStoreError` → 「서버 예수금은 바뀌었고 동기화는 켜지지 않았습니다」. 결과 칩(`results`)도 함께 싣는다.

### WR-05: 옛 사용자 단위 예수금 경로가 게이트를 통과한 켜진 계좌에 다른 참여 서버를 빼고 op 6 을 보낸다

**분류:** WARNING
**File:** `relay/src/admin/dispatcher.ts:355-359`
**Issue:** `setAccountCost` 는 켜진 계좌에서도 `gate(...)` 와 `prepareWrite` 를 부른다. 그런데 op 6 은 `this.#serverKeysOf(rows)`(그 DMA 사용자의 등록 서버)에만 보낸다. `gate.targets` · `gate.offline` 은 쓰지 않는다.

같은 계좌를 다른 사용자 등록으로 가진 참여 서버는 새 값을 받지 못한다. 그런데도 동기화는 `on` 으로 증감을 계속 주고받으므로 「값이 달라요」 가 쌓인다.

웹은 이 경로를 더 부르지 않는다(`webapp/src/lib/admin-api.ts:15`). 하지만 server `PUT /dma-users/:dma/accounts/:broker/:accountNo/budget`(`server/src/routes/admin.ts:732`)과 relay 경로(`admin-api.ts:837`)는 살아 있다.

**Fix:** 두 방법 중 하나.
- `gate.gated` 면 `setAccountBudgetByAccount` 와 같게 `gate.targets ∪ gate.offline` 으로 팬아웃한다.
- 켜진 계좌에 대한 이 경로의 op 6 을 409 로 거절하고 계좌 단위 경로로 보낸다.

### WR-06: 이전 epoch 이름표가 메모리에만 있어 relay 재시작이 출처 epoch 전환 사이에 끼면 그 계좌가 「시작 위치 없음」 으로 멈춘다

**분류:** WARNING (안전한 쪽으로 멈추지만 사람이 기준점 맞추기를 해야 한다)
**File:** `relay/src/journal/writer.ts:355`, `:410`, `:420-422` · `relay/src/admin/budget-sync.ts:1515-1528`
**Issue:** `previousEpoch()` 의 원천 `#previousAppliedEpoch` 는 이 프로세스 안에서 확정 epoch 가 X → Y 로 바뀌는 순간에만 정해진다(422). 부팅 때 커서 적재(410)는 이전 표지를 만들지 않는다.

다음 순서가 생기면 문제가 된다.

1. S 의 저널이 새 epoch 로 열리고 그 epoch 첫 커밋까지 끝난다.
2. T 가 그 전환을 처리하기 전에(T 가 끊겨 있음 · 작업 실패 — WR-01) relay 가 재시작된다.
3. 커서가 이미 새 epoch 라 `previousEpoch()` 는 null 이다.
4. `#epochSwitchOf` 가 `none` 을 돌려준다(1523).
5. 한도 > 0 인 T 는 `no_position` 으로 저절로 멈춘다.

옛 epoch 꼬리 `(p, ∞)` 는 전달되지 않는다. 기준점 맞추기로 값을 덮기 전까지 그 계좌 동기화는 꺼진다.

얼마나 자주 겹칠지는 gh-trade 서버가 언제 새 epoch 를 여는지(재기동마다인지 등)에 달려 있다. 이 저장소에서는 증명할 수 없는 조건이다. 게이트 주석(1003-1007 「재시작 뒤에도 기록기 이름표로 같다」)은 이 경우를 덮지 못한다.

**Fix:** 부팅 때 이전 epoch 를 DB 에서 복원한다. 두 방법이 있다.
- 커서 적재 직후 그 gateway 의 현재 epoch 를 뺀 가장 최근 epoch 를 읽는다. `dma_journal_events` 에서 `gw_time` 최댓값 기준으로 1건.
- 커서 표에 `prev_journal_epoch` 열을 두고, 적용 RPC 가 epoch 가 바뀔 때 갱신한다.

### WR-07: 저절로 멈춤 기록이 지금 모드를 보지 않아 사람 멈춤 뒤 늦게 온 86 이 paused 를 stopped 로 바꾼다

**분류:** WARNING (돈 영향 없음 — 상태 의미가 바뀐다)
**File:** `relay/src/admin/budget-sync.ts:908-925`, `:1690`, `:1700-1716`
**Issue:** `#stop` 은 `base.mode` 가 `stopped` 가 아니면 어떤 모드든 `stopped` 로 덮는다.

예를 들어 사람이 「멈춤」(paused)을 누른 직후, 그 전에 나간 op 11 의 86 이 code 14 · 15 · 1 로 돌아온다. 그러면 `#applyResult` 가 `#effectiveRow`(paused)를 base 로 `stopped` 를 쓴다. 사람 멈춤이 「저절로 멈춤」 으로 바뀌고 `pausedAt` 의 의미가 흐려진다. 같은 방식으로, 늦은 86 이 방금 기준점으로 켠 행을 옛 이유로 멈출 수도 있다.

**Fix:**
- `#stop` 맨 앞에서 `if (base !== null && base.mode === "paused") return Promise.resolve();`
- `#applyResult` 의 멈춤은 송신 때 읽은 행의 `enabledAt` 이 지금 행과 같을 때만 적용한다.

### WR-08: 합산 계좌번호 대체값이 대상 서버 87 원문이라 문자열이 다르면 0 행으로 조용히 넘어가고 전진이 체결을 건너뛴다

**분류:** WARNING (조건부 — 문자열이 다를 때만)
**File:** `relay/src/admin/budget-sync.ts:1041`, `:1448`, `:1458`, `:1553` · `supabase/migrations/20261203100000_budget_sync.sql:65`
**Issue:** 합산 RPC 는 `account_no = p_account_no` 로 문자열이 정확히 같은 행만 찾는다. relay 재시작 뒤 그 출처에서 아직 체결을 보지 못한 계좌는 저널 원문을 모른다. 그래서 **대상 T 의 87 원문**을 대신 넘긴다.

출처 저널 문자열과 대상 87 문자열이 다르면 합산은 0 행이 된다. 그러면:

- 게이트 ③ 은 「따라잡음」 으로 통과한다.
- 뒤처짐 전진(`advance`)은 증감 0 으로 위치를 밀어(1458) 실제 체결을 영구히 건너뛴다.
- epoch 변경 꼬리도 0 으로 넘어간다.

사전 확인 스크립트 ③ 은 저널 문자열을 마스터(`dma_accounts`)와만 대조하고, 대상 87 문자열과는 대조하지 않는다. 운영에서 증감이 전달되고 있다는 전달받은 맥락으로 보아 지금은 같은 것으로 짐작한다. 다만 이 리뷰에서 데이터로 확인하지는 않았다.

**Fix:**
- 대체값을 출처 S 의 87 원문(`this.#live(source)?.accounts.get(key)?.accountNo`)으로 바꾼다. 그것도 없으면 마스터 문자열을 쓴다.
- 대체값을 쓰는 동안에는 「전진」(증감 0 · 위치만)을 보내지 않는다.

### WR-51: 출처가 missed 인 `partial` 줄을 지우거나 정산을 취소하면, ok 서버에 들어간 증감이 남고 기록만 사라진다

**File:** `server/src/routes/admin-settlement.ts:231-236, 449-466` (취소 640 ~ 669 같은 갈래) · 이 동작을 굳힌 시험 `server/tests/routes/admin-settlement-ledger.test.ts:1432-1441`

**Issue:**
`revertOf` 는 출처 ∈ missed 인 `partial` 계좌를 「안 들어감」 으로 보고 되돌림에서 뺀다. 그러면 계획이 비어 relay 쓰기 없이 줄만 지워진다. 하지만 ok 서버(예: KB120)에는 그 증감이 이미 들어가 있다. 지운 거래의 돈이 ok 서버 예수금에 그대로 남고, 어느 서버가 받았는지의 기록(`servers.ok`)도 줄과 함께 사라진다.

시험 「지우기 · 출처 KB117 ∈ missed → 되돌릴 것 없음 · relay 쓰기 0」 이 이 누수를 정상으로 굳혀 두었다. 동기화가 켜져 있으면 나중에 「값이 달라요」 가 떠 기준점 맞추기로 사람이 고칠 수는 있다. 하지만 켜지지 않은 계좌는 기존 불일치 줄 하나뿐이다. 왜 달라졌는지 연결할 근거도 없다. D-07 ② 는 「다시 반영」 만 정했다. 45-09 PLAN(27) · SUMMARY(80)도 「missed 면 안 들어감」 판정만 정했고, 그때 ok 서버에 남는 증감을 받아들인다는 기록은 CONTEXT · DISCUSSION-LOG · 45-08 / 45-09 어디에도 없다.

**Fix:** 둘 중 하나를 고른다.
- (가) 미리 막기: 출처 ∈ missed 인 `partial` 이 있으면 지우기 · 취소 전에 409(예: `REVERT_PARTIAL`, 「일부 서버에만 반영된 기록이 있어요 — 다시 반영한 뒤 지워 주세요」).
- (나) ok 서버에만 되돌림: `sendAccount(…, { budgetKrw: okNow − delta, registered, only: ok, basis: { serverKey: okFirst, budgetKrw: okNow } })` 로 ok 서버에만 되돌린다.

(가)가 단순하고, CR-52 의 「계좌가 빠진 고치기」 에도 같은 막기를 쓸 수 있다. 1432 시험은 바뀐 기대값으로 고친다.

### WR-52: 못 받은 서버가 그 계좌에서 빠지면 `partial` 이 영원히 「미반영」 으로 남는다

**File:** `server/src/services/settlement-budget.ts:456-486`

**Issue:**
`retryPartial` 은 `only: missed` 로 보내고, 결과에서 ok 가 된 서버만 `missed` 에서 뺀다. relay `dispatcher.setAccountBudgetByAccount` 는 `only` 를 그 계좌의 현재 대상 서버 집합으로 거른다(`pick(keys)`). 그래서 못 받은 서버가 다음 중 하나가 되면 그 서버의 결과 자체가 없거나 `skipped` 다:
- 그 계좌에서 연결이 해제됨
- 레지스트리에서 빠짐
- 꺼짐

그러면 `still.length === missed.length` → `keep`(484)으로 남는다. 그 줄의 「예수금 미반영」 칩과 「다시 반영」 단추는 영영 사라지지 않는다. 금액을 바꾸는 고치기 말고는 지울 길이 없다.

ok 서버가 계좌에서 빠진 경우도 `serverValueOf` 가 null → `value_unknown` → `keep` 이라 같은 막다른 길이다.

**Fix:** 보내기 전에 `missed` 를 이번 `registered`(= `activeServersOf(account, read.raw)`)와 교집합한다. 교집합이 비면 항목을 정리(null)한다. 받을 서버가 더는 없으니 미반영도 없다. `from` 후보도 `ok ∩ registered` 로 좁힌다.
```ts
const registered = activeServersOf(account, read.raw);
const target = missed.filter((s) => registered.includes(s));
if (target.length === 0) return [acc, null, null];           // 못 받은 서버가 더는 이 계좌에 없음
const okLive = ok.filter((s) => registered.includes(s));
if (okLive.length === 0) return keep;                          // 받은 서버가 없음 — 아래 참고
```
ok 서버가 모두 빠진 둘째 막다른 길은 이 수정으로도 풀리지 않는다. 기준 값을 줄 서버가 없으니 자동으로 고칠 수 없다. 사유를 `failed`(목표값 그대로)로 바꿔 목표값 대조 · 지금 값 ± 금액 경로로 넘기거나, 감사 줄과 함께 「계좌 메뉴에서 맞춰 주세요」 안내로 정리하는 것 중 사람이 고를 일로 남긴다.

### WR-53: 기준점 맞추기가 시트를 연 때의 서버 값을 기준값 대조 없이 모든 서버에 쓴다 — 그 사이 체결 손익이 지워질 수 있다

**File:** `webapp/src/components/admin/account-budget-sync.tsx:325-334, 388` · `server/src/routes/admin-accounts.ts:361-366` · `packages/shared/src/admin.ts`(`AdminBudgetSyncBaselineRelayBody` — `basis` 칸 없음)

**Issue:**
패널의 「서버 값 고르기」 는 개요를 읽은 때(시트를 연 순간 `openAccount → load()`, 그 뒤 상시 폴링 없음)의 `budgetKrw` 를 그대로 보낸다. 시트를 연 채 몇 분 동안 체결이 이어진 뒤 실행하면 어떻게 되나. relay 게이트는 「최근 약 10초 체결 없음 · 저널 따라잡음」 만 본다. 그래서 통과하고, 주문 서버를 포함한 모든 서버가 **몇 분 전 값으로 되감긴다**.

정산 경로는 같은 위험을 막으려고 `basis: { serverKey, budgetKrw }` 를 보낸다. relay 가 새 87 로 대조해 `basis_changed` → `BUSY` 로 거절한다. 기준점 경로만 이 장치를 쓰지 않는다. D-12 가 받아들인 위험은 「맞추는 순간 체결이 겹치면」(수 초)이다. 시트를 열어 둔 시간만큼의 손익이 지워지는 위험은 아니다. 계좌 메뉴 예수금 칸이 「칸 값은 시트를 연 시점의 값이라 … 옛 값으로 되감는다」(`account-editor.tsx` `saveBudget` 주석)고 안 고친 Enter 를 막는 것과도 어긋난다.

**Fix:** 서버 값을 골랐을 때는 `basis` 를 함께 보내 relay 가 그 서버의 지금 값과 대조하게 한다(직접 입력은 `basis` 없음).
```ts
// shared
export interface AdminBudgetSyncBaselineBody { budgetKrw: number; basis?: { serverKey: string; budgetKrw: number } }
export interface AdminBudgetSyncBaselineRelayBody { budgetKrw: number; registered: string[]; basis?: { serverKey: string; budgetKrw: number } }
// account-budget-sync.tsx run()
baselineAdminAccountBudgetSync(account.broker, account.accountNo, value,
  choice?.kind === "server" ? { serverKey: choice.key, budgetKrw: value } : undefined)
// server schema · 라우트는 basis 를 그대로 전달
```
relay `baseline` 이 `basis` 를 받아 `#checkBasis` 를 부르는 일은 lane A 몫이다(포인터만 둔다). 45-10 ~ 45-12 PLAN · RESEARCH(A-2) 어디에도 「기준점은 basis 없이」 를 받아들인 기록은 없다. relay 변경 전에 할 수 있는 최소 조치는 두 가지다. 패널을 열 때 `onChanged()` 로 개요를 한 번 다시 읽고, 실행 단추 위에 「읽은 시각」 을 보인다.

## Info

### IN-01: 새 epoch 첫 기록 전까지 확정 위치가 null 이라 그 서버가 낀 켜진 계좌의 저장 · 기준점이 「확인 전」 으로 막힌다

**분류:** Info (조건부 — gh-trade 서버가 epoch 를 연 뒤 첫 저널 기록이 늦게 나올 때만)
**File:** `relay/src/journal/writer.ts:343-348`, `:453-485` · `relay/src/admin/budget-sync.ts:970-981`
**Issue:** `beginEpoch` 로 새 epoch 가 되면 `committedPosition()` 은 그 epoch 첫 커밋까지 null 이다(343-348). 게이트 ① 은 이 상태를 `journal`(409 NOT_READY)로 거절하고(975-976), 기준점 맞추기도 같다.

예를 들어 서버가 장 마감 뒤 새 epoch 를 열었는데 첫 기록이 다음 날 첫 주문 때 생긴다고 하자. 그러면 장 전에 어드민이 그 서버가 낀 계좌의 예수금을 고치지 못한다. 이 전제는 gh-trade 서버 동작이라 이 저장소에서는 증명할 수 없다.
**Fix:** 두 방법이 있다.
- 다음 두 조건을 모두 만족하면 `(새 epoch, 0)` 을 확정 쌍으로 인정한다. ① 관찰자 로그인 head seq 가 0 이다. ② 옛 epoch 큐가 비었다.
- gh-trade 에 epoch 시작 때 기록 1건을 요청한다.

### IN-02: 기준점 · 계좌 추가 복사의 위치 설정이 대상 저널 미개방 · 같은 epoch 를 보내기 전에 거르지 않는다

**분류:** Info (서버가 code 16 · 15 로 거부해 해는 없다)
**File:** `relay/src/admin/budget-sync.ts:1108-1130`, `:1609-1622`
**Issue:** 계약 노트 「op 11 을 보내기 전에 87 로 거를 것」 은 빈 문자열이면 대기, 출처 epoch 와 같은 값이면 보내지 않는다고 정한다. `#runJob` 은 ③ · ⑥ 에서 이를 지킨다.

그러나 `#sendPositionSet` → `#sendAdjust` 는 구 서버(null)만 거른다. 그래서 기준점 맞추기 · 계좌 추가 복사가 `journalEpoch === ""` 이거나 자기 epoch 인 대상에도 op 11 을 보낸다. 결과는 「위치 설정 거부」 실패 칩이고, `codeCounts` 의 15 · 16 이 늘어 진단을 흐린다.
**Fix:** `#sendPositionSet` 앞에서 거른다.
- `t.journalEpoch === ""` 이면 `{ outcome: "offline" }` 꼴 「대기」 를 돌려준다.
- `t.journalEpoch === pair.epoch` 이면 보내지 않고 실패 칩과 경고 1줄을 남긴다.

---

_Reviewed: 2026-12-04T02:01:36Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

### IN-51: 이 phase 로 쓰이지 않게 된 내보내기와 틀린 주석

**File:** `server/src/services/settlement-budget.ts:319-322` · `server/src/routes/admin-accounts.ts:141-142`

**Issue:** `reflectDeltas` 는 Phase 44 의 `retryPend` 만 썼는데, 이번에 `retryRest → sendPlan` 으로 바뀌어 production 호출부가 0 이다(시험도 안 씀). `fanoutOne` 주석의 「Phase 44 정산 예수금 반영(`services/settlement-budget.ts`)도 그대로 쓴다」 도 이제 거짓이다. 정산은 계좌 단위 경로를 쓴다.

**Fix:** `reflectDeltas` 를 지우고 `fanoutOne` 주석에서 정산 문장을 뺀다.

### IN-52: 모양이 어긋난 동기화 상태 항목을 버리면 화면이 「확인 전」 이 아니라 「시작 전」 이 된다

**File:** `server/src/routes/admin.ts:347-353` · `packages/shared/src/admin.ts`(`budgetSyncViewOf` 의 `state === null → off`)

**Issue:** `sanitizeAccountCosts` 는 모양 위반 항목만 맵에서 뺀다. 맵은 있으니 webapp 은 그 계좌를 `null` = 「시작 전」 으로 판정한다. 예를 들어 relay 에 새 멈춤 이유 kind 가 생기면 stopped 계좌가 「꺼짐 · 기준점 맞추기」 로 보인다. 정산은 `sync: "off"` 라 다름 줄을 그대로 보여 안전 쪽이다. 지금은 relay 와 server 가 같은 shared 타입을 써서 실제로 갈릴 일은 적다.

**Fix:** 버린 항목 키를 응답에 `budgetSyncUnknown: string[]` 로 싣거나, 항목을 `{ mode: "unknown" }` 표식으로 남겨 webapp 이 `unknown` 으로 판정하게 한다.

### IN-53: 정산 다름 줄의 「계좌 메뉴에서 기준점 맞추기 ›」 링크가 메뉴 권한만 가진 trader 에게 403 화면으로 간다

**File:** `webapp/src/components/settlement/account-table.tsx:145-156` (관문: `server/src/routes/admin-accounts.ts:77` `requireAdmin()` · 정산은 `requireAdminOrMenu("settlement")`)

**Issue:** 정산 화면은 `admin_menus` 에 `settlement` 가 있는 trader 도 쓴다(quick 261121-n1b). 그런데 `/admin/accounts` 는 admin 전용이라 링크를 누르면 「관리자만 사용할 수 있어요.」 만 보인다.

**Fix:** 화면이 역할을 알면 admin 일 때만 링크를 그리거나, trader 에게는 「관리자에게 기준점 맞추기를 요청하세요」 같은 글자로 바꾼다.

### IN-54: 시험 설정이 supertest 내부 API(`Test.prototype.serverAddress`)를 덮어쓰고 IPv6 루프백을 전제한다

**File:** `server/tests/setup.ts:14-25`

**Issue:** 문서화되지 않은 비공개 메서드를 몽키패치한다. supertest 가 올라가 이름이나 시그니처가 바뀌면 조용히 원래 동작으로 돌아가거나(패치 무효) 전 시험이 깨진다. `::1` 이 없는 환경(IPv6 를 끈 컨테이너 등)에서는 모든 라우트 시험이 연결 실패한다. 지금은 CI 가 없어 이 맥 한 곳에서만 돈다.

**Fix:** `request(app)` 대신 시험마다 `app.listen(0, "127.0.0.1")` 로 연 서버를 넘기는 작은 도우미(`listening(app)`)를 쓰거나, 패치 앞에 `typeof originalServerAddress === "function"` 단언을 두어 버전이 바뀌면 바로 실패하게 한다.

### IN-55: 기준점 패널 설명의 서버 수에 끊긴 · 값 모르는 서버도 들어간다

**File:** `webapp/src/components/admin/account-budget-sync.tsx:423`

**Issue:** `T.panelDesc(servers.length)` 는 「서버 연결 안 됨」 서버까지 센다. 그래서 「고른 값으로 네 서버의 예수금을 맞추고 …」 라고 하지만 실제로 맞춰지는 것은 붙어 있는 서버뿐이다(끊긴 서버는 결과 `offline`).

**Fix:** 붙어 있는 서버 수(`servers.filter((s) => s.connected).length`)로 세거나, 끊긴 서버가 있으면 「붙어 있는 N 서버」 로 바꾼다(UI-SPEC 재량 13 확인).

---

_Reviewed: 2026-12-04T01:57:19Z_
_Reviewer: Claude (gsd-code-reviewer) — lane B_
_Depth: standard_
