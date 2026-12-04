---
phase: 45-account-budget-sync
verified: 2026-12-04T02:15:00Z
status: gaps_found
score: 11/13 must-haves verified
covered_files:
  - .planning/phases/45-account-budget-sync/45-01-PLAN.md
  - .planning/phases/45-account-budget-sync/45-01-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-02-PLAN.md
  - .planning/phases/45-account-budget-sync/45-02-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-03-PLAN.md
  - .planning/phases/45-account-budget-sync/45-03-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-04-PLAN.md
  - .planning/phases/45-account-budget-sync/45-04-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-05-PLAN.md
  - .planning/phases/45-account-budget-sync/45-05-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-06-PLAN.md
  - .planning/phases/45-account-budget-sync/45-06-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-07-PLAN.md
  - .planning/phases/45-account-budget-sync/45-07-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-08-PLAN.md
  - .planning/phases/45-account-budget-sync/45-08-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-09-PLAN.md
  - .planning/phases/45-account-budget-sync/45-09-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-10-PLAN.md
  - .planning/phases/45-account-budget-sync/45-10-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-11-PLAN.md
  - .planning/phases/45-account-budget-sync/45-11-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-12-PLAN.md
  - .planning/phases/45-account-budget-sync/45-12-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-13-PLAN.md
  - .planning/phases/45-account-budget-sync/45-13-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-14-PLAN.md
  - .planning/phases/45-account-budget-sync/45-14-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-15-PLAN.md
  - .planning/phases/45-account-budget-sync/45-15-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-16-PLAN.md
  - .planning/phases/45-account-budget-sync/45-16-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-17-PLAN.md
  - .planning/phases/45-account-budget-sync/45-17-SUMMARY.md
  - .planning/phases/45-account-budget-sync/45-18-PLAN.md
  - .planning/phases/45-account-budget-sync/45-18-SUMMARY.md
  - packages/shared/src/admin.ts
  - packages/shared/src/settlement.ts
  - relay/src/admin/admin-api.ts
  - relay/src/admin/admin-conn.ts
  - relay/src/admin/budget-sync-store.ts
  - relay/src/admin/budget-sync.ts
  - relay/src/admin/dispatcher.ts
  - relay/src/index.ts
  - relay/src/journal/writer.ts
  - server/src/routes/admin-accounts.ts
  - server/src/routes/admin-settlement.ts
  - server/src/services/settlement-budget.ts
  - supabase/migrations/20261203100000_budget_sync.sql
  - supabase/migrations/20261204010000_budget_sync_index.sql
  - webapp/src/components/admin/account-budget-sync.tsx
  - webapp/src/components/admin/account-master-sheet.tsx
  - webapp/src/components/settlement/settlement-client.tsx
covered_digest: "v4:sha256:2c29c94c8bf76ad3566bcd2fb091a5382bbc7488868b9f31cec99197fb681031"
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "일부 서버에만 반영된(partial) 정산 거래를 지우거나 정산을 취소하면, 그 거래가 ok 서버에 넣은 증감이 되돌려진다 (D-07 ② · D-08 의 partial 갈래)"
    status: failed
    reason: "CR-51 — 웹 revertApplied 가 partial 판정에 필요한 출처 서버(sources)를 넘기지 않아 shared reconcilePend 가 partial 분기를 건너뛰고 옛 목표값 대조로 떨어진다. 지금 값 ≠ 목표값(장중 체결로 값이 움직인 상태 — 평범한 상태)이면 「안 들어감」 으로 판정해 반영 상자를 숨기고 reflect=false 를 보낸다. server 는 reflect=false 면 읽기 없이 줄만 지운다. 직접 코드로 확인함(settlement-client.tsx 128-131 · 262 · shared settlement.ts 1016 의 `sources !== undefined` 조건)."
    artifacts:
      - path: "webapp/src/components/settlement/settlement-client.tsx"
        issue: "revertApplied 가 appliedEffectAt(r, now, { unknownApplied: true }) 를 sources 없이 부른다 (128-131) — server revertOf(sources 넘김)와 판정이 갈린다. 지우기(262) · 정산 취소(316 · 322) 모두 같은 갈래"
      - path: "webapp/src/components/settlement/ledger-sheet.tsx"
        issue: "고치기 미리 보기(248 · 252)도 같은 이유로 server 가 실제로 보낼 차이와 다르게 보인다"
      - path: "packages/shared/src/settlement.ts"
        issue: "SettlementAccountView 에 출처 서버 칸이 없어 웹이 sources 를 만들 수 없다"
    missing:
      - "SettlementAccountView 에 known 일 때의 출처 서버 칸 + nowSourcesOfAccounts 를 두고 웹 revertApplied · ledger-sheet 가 sources 를 넘긴다"
      - "줄에 partial 항목이 있으면 웹이 reflect 를 false 로 강제하지 않고 server 판정에 맡긴다"
      - "시험: partial · 출처 ∈ ok · 지금 값 ≠ 목표값 → 지우기 확인 창에 반영 상자 · reflect:true 전송 (지금 웹 시험 · e2e 에 partial 줄 지우기 · 취소 경우 없음)"
  - truth: "고치기에서 계좌를 바꿔도 옛 partial 기록이 쓰지 않는 계좌에 남지 않고, 「다시 반영」 이 지운 증감을 퍼뜨리지 않는다 (사용자 결정 2026-12-04 의 partial 승계 · D-07 ②)"
    status: failed
    reason: "CR-52 — server carriedPartial 은 「이번 증감 deltas[acc] 가 0 인 계좌의 옛 partial」 을 새 pend 로 무조건 옮긴다. 출처 ∈ missed 이고 고친 줄이 그 계좌를 더는 쓰지 않으면 증감이 0 이 되어 조건이 참이 되고, 쓰지 않는 계좌에 「예수금 미반영」 칩이 붙는다. 이어 「다시 반영」 이 ok 서버 값을 missed 서버에 맞춰, 거래에서 빠진 금액이 두 서버 모두에 들어간 채 확정된다. 직접 코드로 확인함(admin-settlement.ts 217-224 의 조건이 `reason === partial && deltas[acc] === 0` 뿐 — 출처 · 새 효과 확인 없음)."
    artifacts:
      - path: "server/src/routes/admin-settlement.ts"
        issue: "carriedPartial(oldPend, deltas) 가 출처 ∈ ok 인지 · 새 효과가 그 계좌를 여전히 쓰는지 보지 않는다 (218-224 · 347-356)"
    missing:
      - "옮기는 조건을 「출처 ∈ ok 이고 새 효과가 그 계좌를 여전히 쓴다」 로 좁힌다 (리뷰 CR-52 Fix 의 carriedPartial(oldPend, deltas, next, sources))"
      - "출처 ∈ missed 이면서 계좌가 빠진 고치기는 WR-51 과 같은 처리(409 로 먼저 다시 반영 안내 또는 ok 서버에만 되돌림)로 묶는다"
      - "시험: partial · 출처 KB117(missed) · 계좌 kbG → kyH 로 고침 → 새 pend 에 kbG 없음"
---

# Phase 45: 서버 간 예수금 동기화 Verification Report

**Phase Goal:** 같은 계좌를 둘 이상의 매매 서버가 함께 쓸 때(KB120 · KB117 · 교보 119 · 112), 한 서버에서 난 체결의 예수금 증감이 수 초 안에 그 계좌를 가진 다른 서버 예수금에도 반영되어 서버 간 예수금이 갈리지 않는다. 방식은 값 덮어쓰기(op 6)가 아니라 「체결 한 건의 증감」 전달이다 — relay 가 `dma_journal_events` 의 E 레코드 `realized_pnl_krw` 를 (계좌, 출처 서버)별로 합쳐 44 op 11 로 보내고, 서버가 (계좌, 출처 `journal_epoch`)별 위치를 쥔다.
**Verified:** 2026-12-04
**Status:** gaps_found
**Re-verification:** No — initial verification

## 판정 요약 (먼저 읽을 것)

**phase 목표 자체는 달성됐다.** 체결 증감이 op 11 로 전달되고, 서버가 위치를 쥐며, 운영에서 네 계좌가 켜져 서버 간 예수금이 원 단위까지 같다. 코드(relay · DB · 게이트 · 어드민 · 정산)가 계획 결정 D-01 ~ D-21 대로 존재하고 결선돼 있으며, 배포된 커밋 `2c4b9644` 이후 phase 코드는 바뀐 것이 없다(그 뒤 커밋은 옆 세션 `person-cards` 뿐).

**다만 `gaps_found` 다.** 리뷰의 critical 두 건(CR-51 · CR-52)을 SUMMARY 나 리뷰 문장에 기대지 않고 코드로 다시 읽어 **둘 다 실재함을 확인**했다. 둘은 phase 목표(체결 증감 전달)의 결함이 아니라 **부분 반영(partial) 정산 줄**이라는 좁은 갈래의 결함이다. 그래서 「목표 미달성 · 다음 phase 진행 불가」 급이 아니라 **금액이 틀릴 수 있는 알려진 결함이라 닫아야 하는 후속 수정**으로 판정한다. 근거와 한계는 아래 「리뷰 critical 의 목표 영향 판정」 에 적었다.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | relay 가 `dma_journal_events` E 행의 `realized_pnl_krw` 를 (계좌, 출처 서버, epoch)별로 합산해 44 op 11 로 보낸다 | ✓ VERIFIED | `supabase/migrations/20261203100000_budget_sync.sql:40-69` RPC `dma_budget_sync_sum` (notice_type='E' · seq 범위 합 · REVOKE anon/authenticated 명시). `relay/src/admin/budget-sync.ts:1375-1472` `#runJob` 이 합산 → `#sendAdjust`(op `AdjustAccountBudget` 1609-1654) · `index.ts:228-241` 가 RPC 를 주입 · `index.ts:629` 가 기록기 `committed` 이벤트로 깨움. 원격 스키마에 RPC · 상태 표 · 인덱스 존재(45-ENABLE-RUNBOOK 「배포 기록」) |
| 2 | 위치의 정본은 서버(86 · 87)이고 relay 는 서버가 알려 준 위치 뒤만 DB 에서 읽는다 | ✓ VERIFIED | `#positionOrEpochSwitch`(1493-1508)가 대상 87 의 `acct.positions` 에서 위치를 얻고 없으면 「위치 없음 = 0」 으로 보지 않고 멈춤 또는 epoch 전환 절차. `#remember86`(1722)은 같은 연결 세대의 86 결과를 대상 상태에 덮을 뿐 relay 가 독자 정본을 갖지 않는다. 합산 시작 = 위치 + 1, `prev_seq` = 위치 |
| 3 | 체결 한 건의 증감 전달이며 op 6 값 덮어쓰기로 체결을 전하지 않는다 | ✓ VERIFIED | 체결 전달 경로는 op 11 만 쓴다(`#sendAdjust`). op 6 은 게이트를 통과한 어드민 저장 · 기준점 맞추기 · op 3 뒤 복사에만 있다(`dispatcher.ts` 게이트 41-53 · 335-396) |
| 4 | 운영에서 증감이 수 초 안에 전달되고 서버 간 예수금이 갈리지 않는다 | ✓ VERIFIED | 이번 검증에서 `https://dma.jx1.io/healthz` 를 읽기 전용으로 다시 조회: version `2c4b9644` · `accountsOn 4` · `accountsStopped 0` · `codeCounts {"0": 377}`(code 0 밖 응답 0) · `laggingPairs 0` · `inFlight 0` · `epochInvalidSources 0` · `legacyServers 0` · `storeReady true`. 이미 수집된 증거: 12-04 10:26 켠 계좌 체결 604건이 모두 상대 서버 위치 안으로 들어갔고 gh-trade 서버 로그 「동기화 반영」 KB120 2 · KB117 305 · KYOBO119 5 · KYOBO112 36 · 거부 · 덮어씀 · 1원 고정 · 증감 버림 0 · 다섯 방향 모두 보낸 합 = 받은 delta 합(원 단위) · users.toml `budget_krw` 가 두 서버에서 같음(gh-trade 64015f7c). 관측 창은 켠 날 장중 한 번이다 — 장기 안정은 아직 증명되지 않았다 |
| 5 | 켜진 계좌의 예수금 쓰기(op 6)는 「붙은 서버 모두 따라잡음 + 약 10초 체결 없음」 일 때만 나가고 아니면 줄 세우지 않고 409 (D-04 · D-05) | ✓ VERIFIED | `budget-sync.ts:507-` `gate` · 거절 사유 `booting`/`journal`/`recent_fill`/`lagging`/`basis_changed`(976-1073) · `dispatcher.ts` op 6 길 네 곳이 게이트 한 번 호출 · `admin-api.ts:462-477` 409 두 code. 라이브: UAT 가-2 통과(사용자 확인 12-04 장중) · 자동 시험 통과 |
| 6 | 「기준점 맞추기」가 곧 그 계좌의 켜기이며 계좌 하나씩 서버별 값을 고르거나 직접 입력해 모든 서버에 쓰고 시작 위치를 찍는다 (D-10 ~ D-13 · D-20) | ✓ VERIFIED | `budget-sync.ts:536-628` `baseline` (op 6 → 위치 설정 → 표 upsert, members = ok 서버) · `admin-api.ts:920` · `server/src/routes/admin-accounts.ts:352` · 웹 `account-budget-sync.tsx`(699줄) 가 `account-master-sheet.tsx:701` 에 결선. 운영 기록: 12-04 02:40 KST KB …7101 · …2101 · 교보 …8101 · …3302 네 계좌 `on` · 멈춤 이유 0. D-20 켜기 전 확인(런북 표) 7개 항목 기록됨 |
| 7 | 계좌별 「멈춤」은 그 계좌 전달만 멈추고 relay 재시작 뒤에도 유지되며, 다시 켜려면 기준점 맞추기 (D-21) | ✓ VERIFIED (자동 시험만 — 운영 UAT 는 사용자 결정으로 생략) | 상태가 DB 표 `dma_budget_sync_accounts.mode in (on, paused, stopped)` 에 있고(`...budget_sync.sql:79-94`) 부팅 때 적재한다(`budget-sync-store.ts`). 자동 시험(이번 검증에서 `budget-sync.test.ts` · `budget-sync-gateway.test.ts` 167건 통과 재실행): 적재 뒤 행 paused → `modeOf` paused(444-447) · paused 행을 가진 구 서버 접속에도 멈춤 0(330-337) · 합산 동안 paused 가 되면 op 11 안 보냄(1093-1102). **한계:** 실제 relay 재시작을 거친 확인(UAT 가-4 · 가-5 · 나-1 ~ 나-3)은 2026-12-04 사용자 결정으로 생략됐다 — 열린 갭이 아니라 기록된 사용자 판단이며, 이 항목의 근거는 자동 시험(스텁 저장소 + pgTAP 표 계약)뿐이다 |
| 8 | 어드민 계좌 메뉴: 「서버 간 동기화」 블록(상태 · 서버별 값 · 기준점 맞추기 · 멈춤) · 목록 행 칩 · 저장 거절 안내 (D-05 · D-14 · D-15 · D-18) | ✓ VERIFIED | `account-budget-sync.tsx` · `account-master-sheet.tsx:701` · 시험 42건 통과(이번 재실행). UAT 가-6 폰 화면 통과(사용자 확인). UI 감사 19/24(코드 전용 감사 · 사용자 폰 확인을 재주장하지 않음) |
| 9 | 정산 화면: 켜진 계좌에서 체결과 겹치면 거래는 저장하고 예수금은 「미반영」, 「다시 반영」은 누른 순간의 값 ± 금액 (D-06 · D-07 ① · D-17 · D-19) | ✓ VERIFIED | `ledger-row.tsx:135-149` 사유 줄 순서(체결 중 → 체결 기록 확인 전 → 보내지 못함) · `account-table.tsx:145-156` 링크 · server `sync_busy`/`sync_not_ready`. UAT 가-3 통과(사용자 확인). server 정산 시험 98건 통과(이번 재실행) |
| 10 | 일부 서버에만 반영된(partial) 거래를 지우거나 정산 취소하면 ok 서버에 들어간 증감이 되돌려진다 | ✗ FAILED | **CR-51 실재 확인.** `settlement-client.tsx:128-131` `revertApplied` 가 `sources` 없이 `appliedEffectAt` 호출 → `packages/shared/src/settlement.ts:1016` `if (e.reason === "partial" && sources !== undefined)` 를 건너뛰어 목표값 대조(1026-1033)로 떨어짐 → 지금 값 ≠ 목표값이면 「안 들어감」 → `onConfirmDelete`(262) 가 `reflect=false` 전송 → server 는 읽기 없이 줄만 지움. 조건은 「저장 때 한 서버 미접속/timeout」 하나 + 그 뒤 체결 1건. 웹 시험 · e2e 에 partial 줄 지우기 · 취소가 없다(리뷰 확인, 이번에도 파일 확인) |
| 11 | 고치기로 계좌가 바뀌어도 옛 partial 기록이 쓰지 않는 계좌에 남아 증감을 퍼뜨리지 않는다 | ✗ FAILED | **CR-52 실재 확인.** `server/src/routes/admin-settlement.ts:218-224` `carriedPartial` 의 조건은 `reason === "partial" && deltas[acc] === 0` 뿐 — 출처 ∈ ok 인지 · 새 효과가 그 계좌를 쓰는지 안 본다. 출처 ∈ missed 이고 계좌가 빠진 고치기에서 옛 partial 이 새 줄에 딸려가고 「다시 반영」 이 ok 서버 값을 missed 서버에 맞춰 빠진 금액이 두 서버에 들어간 채 확정된다 |
| 12 | 계약 오류는 돈이 틀리는 쪽이 아니라 멈추는 쪽으로 간다 (code 14 · 15 · 구 서버 · 같은 epoch · 형식 밖 epoch) | ✓ VERIFIED | `#applyResult`(1660-1719) code 로만 분기(message 대조 없음) · `#runJob` ③ ~ ⑥ 의 멈춤 · `#stop`. 라이브: `legacyServers 0` · `accountsStopped 0` |
| 13 | 계약 · 운영 정합: 생성물 `b80f3117` 동기화 · 인계 노트 done · 운영 규칙 문서 · healthz 는 503 판정과 uptime 알림에 연결하지 않는다 (D-03 · D-16) | ✓ VERIFIED | `relay/src/generated/StockDMA.fbs:3` `server-repo-commit: b80f3117` · 노트 `status: done` · `done_commit: 2c4b9644` · `docs/relay-operations.md` 절 존재 · `infra/relay/README.md:692` 해석 절 · `index.ts:742` 「본문 `budgetSync` 전용 · 503 판정 · uptime 알림 밖」. healthz status `ok` |

**Score:** 11/13 truths verified (0 present-but-behavior-unverified). FAILED 는 #10 · #11 두 줄이다 — 같은 partial 갈래에서 나왔지만 수정 위치(웹 · server)와 결함이 달라 두 줄로 센다.

### Deferred Items

없음. 이후 milestone phase 중 partial 정산 줄의 되돌림 · 승계를 다루는 phase 가 ROADMAP 에 없다(Phase 45 가 이 milestone 의 끝이거나 관련 목표가 없다). 후속 phase 로 미룰 근거가 없어 갭으로 둔다.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/20261203100000_budget_sync.sql` | 합산 RPC + 상태 표 | ✓ VERIFIED | 114줄 · RPC · 표 · RLS · REVOKE 모두 실체. 원격 적용됨 |
| `supabase/migrations/20261204010000_budget_sync_index.sql` | 합산용 부분 인덱스 | ✓ VERIFIED | 원격에 `idx_dma_journal_events_budget_sync` 존재(런북 기록) |
| `relay/src/admin/budget-sync.ts` | 동기화 모듈 | ✓ VERIFIED | 1,768줄 · 게이트 · 기준점 · 멈춤 · 전달 · 86 분기 실체 |
| `relay/src/admin/budget-sync-store.ts` | 상태 표 저장소 | ✓ VERIFIED | 254줄 · 적재 · upsert |
| `relay/src/admin/dispatcher.ts` · `admin-api.ts` · `admin-conn.ts` · `index.ts` · `journal/writer.ts` | 결선 | ✓ VERIFIED | `committed` · `position` · `snapshot` 구독(index.ts:629-631) · 게이트 deps · 경로 넷 · healthz |
| `server/src/routes/admin-accounts.ts` · `admin-settlement.ts` · `services/settlement-budget.ts` | server 경로 · 정산 재계산 | ⚠️ 부분 | 경로 · 게이트 · 다시 반영 실체. `carriedPartial`(CR-52) 결함 |
| `webapp/src/components/admin/account-budget-sync.tsx` · `account-master-sheet.tsx` | 동기화 블록 | ✓ VERIFIED | 699줄 · 시트에 결선 |
| `webapp/src/components/settlement/settlement-client.tsx` | 정산 지우기 · 취소 | ⚠️ 부분 | 정상 경로 실체. `revertApplied`(CR-51) 결함 |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| 기록기 `committed` | `BudgetSync.onCommitted` | `index.ts:629` | WIRED | 투영 행 0개여도 깨움 |
| `BudgetSync.#runJob` | RPC `dma_budget_sync_sum` | `index.ts:228` 주입 | WIRED | 응답 행 없음 · 오류는 던짐 |
| `#sendAdjust` | gateway op 11 → 86 | `AdminConn.command` | WIRED | 라이브 code 0 377건 |
| 86 · 87 | 대상 위치 | `#remember86` · `onSnapshot` | WIRED | 같은 연결 세대로 한정 |
| dispatcher op 6 길 | `BudgetSync.gate` | `deps.budgetSync` | WIRED | 네 곳 모두 게이트 한 번 |
| admin-api 경로 | `baseline` · `pause` · `states` | `deps.budgetSync` | WIRED | 503 UNAVAILABLE 대체 경로 있음 |
| server 정산 | relay 계좌 단위 경로 | `relay-admin-client` | WIRED | 409 두 code → `sync_busy`/`sync_not_ready` |
| 웹 `revertApplied` | server `revertOf` 와 같은 partial 판정 | `sources` 인자 | **NOT_WIRED** | CR-51 — 웹은 `sources` 를 안 넘긴다 |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| 합산 → op 11 증감 | `s.deltaKrw` | `dma_budget_sync_sum` ← `dma_journal_events.realized_pnl_krw`(E 행) | 예 — 라이브에서 0 아닌 증감이 code 0 으로 받아짐 · 보낸 합 = 받은 합 | ✓ FLOWING |
| 시트 서버별 값 | `servers[].budgetKrw` | relay `/account-costs` ← 87 · 86 live | 예 — UAT 가-1 에서 서버별 값이 같아진 것 확인 | ✓ FLOWING |
| 정산 지우기 되돌림 판정(웹) | `revertApplied` | `nowBudgetsOfAccounts`(목표값 대조) | partial 에서 출처 없이 판정 | ✗ 판정이 server 와 갈림(CR-51) |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| relay 동기화 · 2대 게이트웨이 시나리오 | `npx vitest run tests/budget-sync-gateway.test.ts tests/budget-sync.test.ts --maxWorkers=2` (relay) | 2 files · 167 passed | ✓ PASS |
| 웹 동기화 블록 | `npx vitest run src/components/admin/__tests__/account-budget-sync.test.tsx --maxWorkers=2` (webapp) | 42 passed | ✓ PASS |
| server 정산 장부 라우트 | `npx vitest run tests/routes/admin-settlement-ledger.test.ts --maxWorkers=2` (server) | 98 passed | ✓ PASS |
| 운영 relay 상태(읽기 전용) | `curl -s https://dma.jx1.io/healthz` | version 2c4b9644 · accountsOn 4 · code 0 만 377 · laggingPairs 0 | ✓ PASS |
| partial 지우기 · 취소 | (시험 없음) | 웹 시험 · e2e 에 partial 줄 지우기 · 취소가 없음 | ✗ 시험 공백(CR-51 이 숨은 이유) |

전체 회귀(오케스트레이터가 직접 돌린 값, 이번에 재실행하지 않음): shared 1,552 · relay 2,278 · server 1,281 · webapp 6,770 통과. 동시 세션 메모리 고갈 이력(맥 멈춤)이 있어 전체 재실행 대신 이름 지정 시험만 돌렸다.

### Probe Execution

해당 없음 — 이 phase 는 `scripts/*/tests/probe-*.sh` 를 선언하지 않았다. 대신 `scripts/budget-sync-precheck.sh`(읽기 전용 켜기 전 확인)를 쓰며, 결과는 런북 「켜기 전 확인 결과 (D-20)」 에 기록돼 있다(`PRECHECK-DONE` 2026-12-04 01:24). 이번에 재실행하지 않았다(운영 DB 읽기이므로 기록을 인용).

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| (없음) | — | ROADMAP Requirements 가 `TBD` 이고 REQUIREMENTS.md 에 이 phase ID 가 없다 | N/A | 결함 아님(요청서에 명시). 계약은 PLAN `must_haves` + 45-CONTEXT D-01 ~ D-21 |

고아 요구사항: 없음.

### 결정(D-01 ~ D-21) 이행 대조

| 결정 | 상태 | 근거 |
|------|------|------|
| D-01 · D-02 · D-03 (계약 · 생성물) | ✓ | 생성물 `b80f3117` · 분기는 code 로만 · 노트 done |
| D-04 · D-05 (게이트 · 저장 거절) | ✓ | 위 #5 · UAT 가-2 |
| D-06 (미반영로 저장) | ✓ | UAT 가-3 |
| D-07 (다시 반영 계산 · partial) | ✓ ① · ⚠️ ② | ① 누른 순간의 값 ± 금액 구현. ② partial 의 지우기 · 고치기 갈래에서 CR-51 · CR-52 |
| D-08 (지우기 · 취소 사전 확인) | ✓ 게이트 갈래 · ⚠️ partial 갈래 | 사전 확인 `budget-gate` 구현. partial 은 CR-51 |
| D-09 (끊긴 서버 두고 계속 · 자동 덮어쓰기 없음) | ✓ | `registered`/`offline` 처리 · 기준점으로만 맞춤 |
| D-10 ~ D-13 (기준점 · 복사) | ✓ | `baseline` · `copyOnAdd`. 복사는 자동 시험만(라이브 계좌 추가 없음) |
| D-14 ~ D-19 (블록 · 경고 · 알림 없음 · 문구) | ✓ | 시험 · UAT 가-6 · 화면 밖 알림 0 · healthz 는 503 밖 |
| D-20 (네 서버 첫날 켬 · 선행 확인) | ✓ | 네 계좌 12-04 02:40 켬 · 런북 확인 표. 켜기 전 확인 중 비용률 · 예수금 설정은 켜기 직전 시트 확인으로 옮겨졌고 KYOBO112 …3302 는 비용률 미설정 판단을 사용자가 받아들여 켬(런북 기록) |
| D-21 (멈춤 · 재시작 유지) | ✓ 자동 시험 / UAT 생략 | #7 |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (phase 가 바꾼 소스 52개) | — | `TBD` / `FIXME` / `XXX` | — | 0건 — 부채 표지 게이트 통과 |
| `server/src/routes/admin-settlement.ts` | 218-224 | 승계 조건이 너무 넓음(CR-52) | 🛑 Blocker(갭 #11) | 쓰지 않는 계좌에 미반영 · 다시 반영이 금액을 퍼뜨림 |
| `webapp/src/components/settlement/settlement-client.tsx` | 128-131 | partial 판정에 필요한 인자 누락(CR-51) | 🛑 Blocker(갭 #10) | 지우기 · 취소에서 되돌림이 통째로 빠짐 |
| `server/src/services/settlement-budget.ts` | 319-322 | 호출부 0 인 `reflectDeltas` · 틀린 주석(IN-51) | ℹ️ Info | 죽은 코드 |

### 리뷰 critical 의 목표 영향 판정 (요청받은 명시 판정)

**CR-51 · CR-52: phase 목표 미달성 사유는 아니다. 그러나 닫아야 하는 후속 수정이다.**

- **목표와의 거리.** 목표는 「체결 증감이 다른 서버 예수금에 수 초 안에 반영된다」 이다. 이 경로(출처 저널 → 합산 → op 11 → 위치 전진)는 CR-51 · CR-52 가 닿지 않는다. 두 건은 정산 장부 줄이 **일부 서버에만 반영되었던 거래**(저장 때 한 서버가 미접속 · timeout)를 나중에 지우거나 고칠 때만 발동한다. 평상시 체결 전달과 서버 간 값 일치는 라이브 증거(#4)로 독립 확인됐다.
- **그래도 정직하게 `gaps_found` 인 이유.** 둘 다 코드로 재확인했고, 금액이 틀리는 결과다(CR-51: ok 서버에 들어간 금액이 되돌려지지 않음 · CR-52: 빠진 금액이 두 서버 모두에 들어감). 계획 결정 D-07 ② (partial 의 「다시 반영」 · 판정)와 D-08 의 지우기 · 취소가 약속한 것의 일부라, `must_haves` 에서 파생되는 truth 둘(#10 · #11)이 실패한다. 웹 시험 · e2e 에 이 경우가 없어 「전체 회귀 통과」 가 이 결함을 가렸다. 회귀 통과 ≠ 이 갈래가 맞음.
- **심각도 보정.** 발동 조건이 좁다(한 서버 미접속 상태에서 「예수금에도 반영」 으로 저장한 거래 + 그 뒤 체결 + 지우기 · 취소 또는 계좌 바꾸는 고치기). 발동해도 CR-52 는 두 서버를 같게 유지해(값이 갈리지 않음) 정산 금액 오차 쪽이고, CR-51 은 이미 D-09 가 받아들인 「일부 서버만 받음」 상태(「값이 달라요」 경고 → 기준점 맞추기)의 연장이다. 따라서 phase 의 핵심 약속인 「서버 간 예수금이 갈리지 않는다」 를 무너뜨리지는 않는다.
- **권고.** 리뷰 Fix 가 구체적이고 작다(shared 필드 1 · 웹 인자 1 · server 조건 1 · 시험 2 ~ 3). `/gsd-plan-phase --gaps` 보다 작은 quick 수정(`gsd-fast` 규모)이 맞다. 되돌리기가 필요하면 partial 줄을 만들지 않는 평상시에는 무해하므로 **서두를 이유는 없지만 방치할 이유도 없다.**

### 나머지 리뷰 경고 11건 — 목표 영향 판정 (갭으로 올리지 않음)

모두 `open`(처분 전)이다. 아래는 이번 검증이 코드를 읽고 판단한 분류이며 **실재 여부를 항목마다 다시 재현한 것은 아니다**(CR-51 · CR-52 만 코드로 재확인).

| ID | 요지 | 이 검증의 판단 |
|----|------|----------------|
| WR-01 | 일시 실패(합산 RPC 오류 · 86 timeout · code 16 · 저널 미개방) 뒤 그 쌍을 다시 깨우는 계기가 없음 | ⚠️ WARNING — 가장 먼저 고칠 것. 위치가 서버에 남고 합산이 위치 뒤 전체를 읽으므로 **증감이 영구히 사라지지는 않고 다음 깨움(같은 계좌 다음 체결 · 2,000 seq · 재접속)까지 지연**된다고 코드(`#runJob` 합산이 `(after, upto]`)에서 읽힌다(이 검증의 해석, 시험으로 재현하지 않음). 지연 동안 어드민 저장은 `lagging` 409 에 갇힌다. 라이브 `laggingPairs 0` 이라 지금 발동 중이 아님 |
| WR-02 | `prepareWrite` 실패를 무시하고 op 6 | ⚠️ WARNING — 한도 0 서버에 값을 처음 넣을 때만 · 드묾 |
| WR-03 | 기준점 맞추기가 전달 작업 · 계좌 단위 쓰기와 직렬화되지 않음 | ⚠️ WARNING — 어드민 동시 조작 · 값이 어긋난 계좌에서 더 쉬움 |
| WR-04 | 기준점 맞추기가 op 6 뒤 표 쓰기 실패 시 「바뀐 것 없음」 거짓 문구 | ⚠️ WARNING — 문구가 사실과 반대. 서버에만 있는 계좌(마스터 행 없음)에서 재현 가능 |
| WR-05 | 옛 사용자 단위 예수금 경로가 다른 참여 서버를 빼고 op 6 | ⚠️ WARNING — 웹은 이 경로를 더 부르지 않음(살아 있는 API 만) |
| WR-06 | 이전 epoch 이름표가 메모리만 → epoch 전환 사이 relay 재시작 시 멈춤 | ⚠️ WARNING — 돈이 틀리지 않는 쪽으로 멈춤 · 발생 빈도는 gh-trade epoch 정책에 달림 |
| WR-07 | 늦은 86 이 사람 멈춤(paused)을 stopped 로 덮음 | ⚠️ WARNING — 돈 영향 없음 · 상태 의미만 |
| WR-08 | 합산 계좌번호 대체값이 대상 87 원문 → 문자열 다르면 0 행 · 전진이 체결을 건너뜀 | ⚠️ WARNING(조건부) — 라이브에서 증감이 전달되므로 지금 문자열은 같은 것으로 보임. 사전 확인 ③ 은 마스터와만 대조 |
| WR-51 | 출처가 missed 인 partial 줄 지우기 · 취소 시 ok 서버에 증감 잔존 | ⚠️ WARNING — CR-51 · CR-52 와 같은 partial 갈래. 시험이 이 동작을 정상으로 굳혀 둠(`admin-settlement-ledger.test.ts:1432-1441`). 같은 수정 묶음에서 닫기를 권고 |
| WR-52 | 못 받은 서버가 계좌에서 빠지면 partial 이 영원히 미반영 | ⚠️ WARNING — 막다른 길 · 고치기로만 해소 |
| WR-53 | 기준점 맞추기가 시트를 연 때의 값을 기준값 대조(`basis`) 없이 씀 | ⚠️ WARNING — 시트를 오래 연 채 체결이 이어지면 되감김. 정산 경로는 `basis` 가 있는데 기준점 경로만 없음 |

Info 7건(IN-01 · 02 · 51 ~ 55)은 해가 없거나 표시 문구 수준이다.

## Human Verification Required

없음. 사용자가 **2026-12-04 에 UAT 가-4 · 가-5 · 나-1 ~ 나-3(멈춤 · relay 재시작 생존)을 명시적으로 생략**했으며, 이는 열린 갭이 아니라 사용자 결정이므로 다시 묻지 않는다. 다만 아래를 정직하게 기록해 둔다: **멈춤의 재시작 생존(truth #7)은 운영에서 관측된 적이 없고 근거는 자동 시험과 DB 표 계약뿐이다.**

## Gaps Summary

phase 의 핵심(체결 증감 전달 · 위치 소유 · 게이트 · 기준점 · 어드민 · 정산 정상 경로)은 코드 · 시험 · 운영 관측 세 겹으로 확인됐다. 남은 것은 **부분 반영(partial) 정산 줄** 한 갈래의 두 결함이다 — 웹이 지우기 · 취소에서 출처 서버 없이 판정해 되돌림이 빠지고(CR-51), server 가 고치기에서 옛 partial 을 너무 넓게 승계해 다시 반영이 금액을 퍼뜨린다(CR-52). 뿌리는 「partial 은 이번 읽기 출처 서버로 판정한다」(D-07)는 규칙이 server 에만 적용되고 웹 · 승계 갈래에는 닿지 않은 것이다. WR-51 · WR-52 가 같은 갈래라 한 번에 묶어 닫는 것이 낫다. 나머지 경고(특히 WR-01 일시 실패 뒤 재깨움 · WR-04 거짓 문구 · WR-53 기준값 대조)는 별도 처분 대상으로 `45-REVIEW-DISPOSITION.md` 에 `open` 으로 남아 있다.

SUMMARY.md 의 「18/18 plans executed」 는 증거로 쓰지 않았다. 본 검증은 코드 · DB 마이그레이션 · 운영 healthz(독립 조회) · 이름 지정 시험 재실행으로 판단했다.

---

_Verified: 2026-12-04_
_Verifier: Claude (gsd-verifier)_
