---
phase: 45-account-budget-sync
verified: 2026-12-04T03:05:00Z
status: passed
score: 13/13 must-haves verified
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
  - server/src/routes/admin.ts
  - server/src/schemas/admin.ts
  - server/src/services/settlement-budget.ts
  - supabase/migrations/20261203100000_budget_sync.sql
  - supabase/migrations/20261204010000_budget_sync_index.sql
  - webapp/src/components/admin/account-budget-sync.tsx
  - webapp/src/components/admin/account-master-sheet.tsx
  - webapp/src/components/settlement/ledger-sheet.tsx
  - webapp/src/components/settlement/open-pools-card.tsx
  - webapp/src/components/settlement/reflect-box.tsx
  - webapp/src/components/settlement/settle-sheet.tsx
  - webapp/src/components/settlement/settlement-client.tsx
  - webapp/src/lib/admin-api.ts
covered_digest: "v4:sha256:017d5b094b9570fb2711facc4ec376a84a2e3ee93ceceaca035f8b0b5a378cb9"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 11/13
  gaps_closed:
    - "일부 서버에만 반영된(partial) 정산 거래를 지우거나 정산을 취소하면, 그 거래가 ok 서버에 넣은 증감이 되돌려진다 (CR-51 · WR-51)"
    - "고치기에서 계좌를 바꿔도 옛 partial 기록이 쓰지 않는 계좌에 남지 않고, 「다시 반영」 이 지운 증감을 퍼뜨리지 않는다 (CR-52)"
  gaps_remaining: []
  regressions: []
---

# Phase 45: 서버 간 예수금 동기화 Verification Report — 라운드 2

**Phase Goal:** 같은 계좌를 둘 이상의 매매 서버가 함께 쓸 때(KB120 · KB117 · 교보 119 · 112), 한 서버에서 난 체결의 예수금 증감이 수 초 안에 그 계좌를 가진 다른 서버 예수금에도 반영되어 서버 간 예수금이 갈리지 않는다. 방식은 값 덮어쓰기(op 6)가 아니라 「체결 한 건의 증감」 전달이다.
**Verified:** 2026-12-04
**Status:** passed
**Re-verification:** Yes — 갭 닫기 이후(라운드 1 = `45-VERIFICATION.md`, 정본 파일은 건드리지 않음)

## 판정 요약 (먼저 읽을 것)

**라운드 1 의 갭 두 건(CR-51 · CR-52)은 코드에서 실제로 닫혔다.** SUMMARY · 수정 보고 문장이 아니라 수정 커밋(`77631993` · `91d1a56a` · `43bd396f`)과 현재 파일을 직접 읽고, 두 갈래를 지키는 시험을 이름 지정으로 다시 돌려 확인했다. 정상 op 11 전달 경로(gh-trade 계약 relay 규칙 1 ~ 6)는 이번 수정으로 의미가 바뀌지 않았다 — 바뀐 곳은 「일시 실패 뒤 늦은 재깨움」(추가) · 「쓰기 직전 밀기가 닿지 않으면 거절」(거절 추가) · 「기준점 직렬화」(순서 추가) · 「기준값 선택 칸」(옵션 추가)이고, 모두 정상 경로를 건드리지 않는 가장자리다.

**배포 상태.** 이 수정은 아직 운영에 올라가지 않았다(운영 `2c4b9644`). 배포 순서는 relay 먼저, 그다음 server, 마지막에 webapp push 다(아래 「배포 함의」). 이것은 배포 절차이지 검증 갭이 아니다.

## 갭 닫힘 확인 (코드를 직접 읽음)

### CR-51 — 웹 partial 판정 (닫힘)

| 확인 | 근거 |
|------|------|
| 웹이 server 와 같은 입력으로 판정한다 | `webapp/src/components/settlement/settlement-client.tsx:135-138` `revertApplied` 가 `nowSourcesOfAccounts(accounts)` 를 `appliedEffectAt(..., { unknownApplied: true, sources })` 에 넘긴다. 라운드 1 이 지적한 「sources 누락」 이 사라짐 |
| 출처 서버가 응답에 실려 온다 | `packages/shared/src/settlement.ts:261` `SettlementAccountView.source` · `:436-437` `buildSettlementAccounts` 가 known/unset 양쪽에 `source: pick.source` 를 싣고 `reads[].serverKey` 와 같은 값 — 시험 `nowSourcesOfAccounts(accounts) toEqual nowSourcesOfReads(reads)` 가 두 값이 같음을 고정. 서버 정산 응답은 `accounts` 를 그대로 `res.json`(`admin-settlement.ts` GET) 하므로 필드가 웹까지 간다 |
| 방어선 | `:145-146` `revertBoxShown` = 되돌릴 증감이 있거나 `hasPartialPend(rows)` 면 반영 상자를 보이고 스위치 값을 그대로 보낸다(최종 판정은 server). 지우기(`:301`) · 정산 취소(`:358`) 모두 이 한 함수 |
| 고치기 미리 보기 | `ledger-sheet.tsx:248-255` 가 같은 `sources` 를 넘김 |
| 스냅숏 모양 불변 | `poolAccountRows`(`settlement.ts:479-498`)는 필드를 명시 선택해 `source` 가 정산 스냅숏에 새지 않음 |
| 시험(이번에 다시 실행) | 웹 `settlement-client-ledger.test.tsx` · `ledger-sheet.test.tsx` `-t "CR-51\|WR-51"` → 4 통과. 핵심: partial · 출처 KB120 ∈ ok · 지금 값 ≠ 목표값 → 상자 켜짐 · 미리 보기 `7억 4,500만` · `DELETE(9, true)` / 출처 모름 → 상자 켜짐 · 스위치 값 그대로 |
| WR-51(같은 갈래, 출처 ∈ missed) | `shared strandedPartials`(`settlement.ts:1101`) + server `partialRevertPlan`(`settlement-budget.ts:~396`) 이 받은 서버(`only: okLive`)에만 「받은 서버 지금 값 − 증감」 을 쓰고 `basis` 를 붙인다. 받은 서버 값 모름 → 409 `REVERT_UNREADABLE`(지우기 전). 라우트가 지우기(`admin-settlement.ts:475-479`) · 정산 취소(`:668-686`)에서 `partialRevertPlan` 을 부른다. 옛 시험(「되돌릴 것 없음」으로 결함을 정상으로 굳혀 두었던 것)이 「받은 서버 KB120 에만 되돌림」 으로 교체됨 |

### CR-52 — 고치기 partial 승계 (닫힘)

| 확인 | 근거 |
|------|------|
| 승계 조건이 좁아졌다 | `server/src/routes/admin-settlement.ts:229-246` `carriedPartial(oldPend, deltas, next, sources)` — 증감 0 **그리고** 출처 ∈ `servers.ok` **그리고** 새 효과가 그 계좌를 여전히 씀(`next[acc] !== 0`)일 때만 옮긴다. 라운드 1 이 지적한 「`deltas[acc] === 0` 뿐」 조건이 아님 |
| 출처 ∈ missed + 계좌 이탈 | `:371-373` `assertNoStrandedPartial(read, old, deltas)` 가 저장 전에 409 `REFLECT_PARTIAL`(`settlement-budget.ts:632-646`). 저장 RPC · relay 쓰기 0. 「저장 뒤 받은 서버에 되돌리다 실패하면 흔적이 덮여 반대 방향으로 퍼뜨린다」 는 이유로 저장 전 차단을 택한 판단이 코드와 맞음 |
| 받은 서버가 이미 계좌에서 빠짐 | `partialRevertPlan` 이 `okLive` 가 비면 항목을 만들지 않아 막지 않는다 — 남은 서버엔 그 증감이 없다 |
| 시험(이번에 다시 실행) | server `admin-settlement-ledger.test.ts` · `admin-settlement-settle.test.ts` `-t "CR-52\|WR-51\|WR-52"` → 13 통과. 계좌 변경 케이스 세 가지: ① 출처 KB120 ∈ ok · kbG → kyH → kbG 에 받은 서버 값 − 1억을 두 서버에 쓰고 새 pend 에 승계 없음 ② 출처 KB117 ∈ missed · 계좌 변경 → 409 `REFLECT_PARTIAL` · 저장 RPC 0 · 쓰기 0 ③ 받은 KB120 이 계좌에서 빠짐 → 막지 않음 · kbG 쓰기 0. 「메모만 고치면 기록 유지」(사용자 결정)도 기존 시험이 계속 통과 |
| WR-52(같은 갈래) | `normalizePartial` 이 못 받은 서버가 계좌에서 빠졌거나 `skipped` 면 항목을 정리하고, 받은 서버가 모두 빠지면 「보내지 않음」 으로 바꿔 남은 서버에 지금 값 + 증감을 보낸다. 시험 5건 통과 |

**delete/cancel 의 partial 시험 공백도 메워졌다.** 라운드 1 이 짚은 「웹 시험 · e2e 에 partial 줄 지우기 · 취소 없음」 중 웹 시험 · server 시험은 이제 있다. Playwright e2e 에는 partial 줄 지우기 시나리오가 아직 없다(단위 · 라우트 통합 시험으로만 보호) — 정보 수준으로만 기록한다.

## 정상 op 11 경로 회귀 점검 (gh-trade 노트 `261203-budget-sync-op11.md` relay 규칙 1 ~ 6)

수정 커밋의 `relay/src` diff 를 읽고 노트의 규칙과 하나씩 대조했다.

| 규칙 | 결과 | 근거 |
|------|------|------|
| 1. 위치 정본은 86, 재접속 뒤 87 에서 다시 읽는다 · 마지막 86 을 기억해 쓰지 않는다 | 유지 | 재깨움(`#armRetry` → `#schedule` → `#runJob`)은 항상 `#positionOrEpochSwitch` 로 현재 세대 87 의 `acct.positions` 를 읽는다. 재깨움이 들고 다니는 것은 ctx(대상 · 출처 · 계좌)뿐 위치가 아니다. 세대가 바뀌면 `#lastBudget` 을 버리는 기존 줄 그대로 |
| 2. 합산 시작 = 위치 + 1 · `prev_seq` = 위치 | 유지 | `#runJob` ⑩ ~ ⑬ 의 `budgetSyncPrevSeq: after`, 합산 `afterSeq` 는 diff 가 건드리지 않음 |
| 3. 87 의 자기 epoch 항목 무시 | 유지 | 변경 없음. IN-02 는 위치 설정 송신 전에 「자기 epoch」 · 「저널 안 열림」 을 87 로 먼저 걸러 code 15 · 16 이 쌓이지 않게 한다(계약과 같은 방향) |
| 4. `users_rev` 로 87 을 캐시하지 않는다 | 유지 | 변경 없음 |
| 5. 한도 미설정(0) 대상은 증감을 보내지 않는다 | 유지 | ⑨ 변경 없음. WR-02 는 0 대상에 대한 「쓰기 직전 밀기」 가 닿지 않으면 op 6 을 **거절**하도록 보강했을 뿐 0 대상에 증감을 보내지 않는다 |
| 6. code 별 동작(14 멈춤 · 15 멈춤+경고 · 16 대기 후 재시도 · 17 같은 위치로 재합산 · 1 relay 버그 · 8 계좌 없음) | 유지 + 16 이 계약에 더 가까워짐 | `#applyResult` 의 14 · 15 · 17 · 1 · 8 분기는 그대로이고, code 16 은 전에는 「다음 깨움까지 기다림」 이었으나 이제 `note.retry = true` 로 늦은 재시도에 들어간다. 노트의 「그 서버만 대기 후 재시도」 문구와 일치 |

**WR-01 재깨움 — 정상 경로를 바꾸지 않는 이유.** 재깨움은 일시 실패(`note.retry`)로 끝난 작업 키에만 걸린다(합산 RPC 실패 · 86 timeout/offline · code 16 · 저널 미개방 · 위치 설정 code 1 · 작업 예외). 정상 완료 · 멈춤 · code 8 · 송신 `skipped` 는 `#clearRetry` 로 타이머를 지운다. 지연은 `BUDGET_SYNC_RETRY_BASE_MS` 30초에서 두 배씩, 상한 300초, 연속 5번이면 warn 1줄 뒤 중단(`#armRetry`)이라 작업 키당 타이머 1개 · `unref` · `close()` 에서 정리. 주기 타이머가 아니라 「실패한 쌍에만」 이라 D-02 ① 의 취지(주기로 DB 를 읽지 않는다)와 충돌하지 않는다. 호출 양은 실패 1건당 많아야 5회 더 — 이는 gh-trade 가 앞서 답받은 「op 11 호출 주기」 에 덧붙여야 할 사실이다(아래 「후속」).

**WR-03 직렬화의 교착 여부.** `baseline` 은 `#baselining` 을 세우고 `#drainJobs` 로 비행 중 작업을 기다린 뒤 `#baselineLocked` 에서 op 6 을 `#sendBudget` 으로 **직접** 보낸다. dispatcher 의 계좌 줄(`withAccountLane`)은 admin-api 가 `baseline` 전체를 감싸는 한 겹뿐이고 `baseline` 내부는 다시 그 줄을 잡지 않는다 → 재진입 교착 없음. `#drainJobs` 가 건 대기자는 작업 루프의 바깥 `finally` 가 풀므로 「다시」 표시 없이도 멈추지 않는다. 기준점이 끝나면 `finally` 에서 참여 쌍마다 깨워 막혀 있던 동안의 체결이 새 멈춤 고리가 되지 않게 한다.

**WR-53 `basis` 선택 칸.** relay `BaselineBody` 의 `basis` 는 `.optional()` 이고 라우트는 없을 때 `basis` 키를 넘기지 않는다(`admin-api.ts:962-965`, `...(basis !== undefined ? { basis } : {})`). `baseline` 도 `opts.basis !== undefined` 일 때만 `#checkBasis` 를 부른다 — **basis 없는 요청은 이전과 같이 동작한다.** 직접 입력 경로(웹이 basis 를 싣지 않음)도 같다. 다르면 `basis_changed` → 409 `BUDGET_SYNC_BUSY` · op 6 0건(한 번도 쓰이지 않은 새 거절).

**WR-02 쓰기 거절.** `prepareWrite` 가 쓰기 직전 밀기가 대상에 닿지 않았음을 확인하면 `BudgetSyncBusyError` 로 거절 → dispatcher 의 `await prepareWrite` 가 그대로 409. 예수금 0 대상이 없는 평상시 계좌(이번 운영 네 계좌처럼 모든 서버가 값을 가진 계좌)에서는 `pairs` 가 비어 거절이 발동하지 않는다(코드: `if (this.#budgetOf(...) !== 0) continue`).

**WR-08 합산 계좌번호.** 우선순위가 「① 그 출처 저널에서 본 원문 → ② 상태 표 행(= 마스터)」 이다. 운영 정상 경로(체결을 본 뒤)는 ① 이라 라운드 1 에서 라이브로 증감이 전달된 경로와 같다. 대체값만 「대상 87 원문」 에서 「마스터 원문」 으로 바뀌었고, 마스터 = 저널 문자열은 켜기 전 사전 확인 ③ 이 대조한 값이다.

**WR-06.** `readCursor` 가 주문 스트림에 한해 이전 확정 epoch 를 DB 체결(E) 행에서 되살린다. 조회 실패 · 행 없음은 null(종전 동작 = 「위치 없음」 으로 멈춤)이고 reject 하지 않는다. 돈이 틀리는 쪽이 아니라 멈추는 쪽으로 실패하며, 건너뛴 epoch 는 체결이 없던 epoch 라 꼬리 합산 결과가 같다는 논거가 코드와 맞다. 마이그레이션은 없고, 쓰는 인덱스 `idx_dma_journal_events_fill_day` 는 기존 마이그레이션(`20261028210000_dma_journal_pnl.sql` 등)에 있다.

## Observable Truths (라운드 1 의 13개 재판정)

| # | Truth | 라운드 1 | 라운드 2 | 근거 |
|---|-------|----------|----------|------|
| 1 | relay 가 `dma_journal_events` E 행 `realized_pnl_krw` 를 (계좌, 출처, epoch)별로 합산해 op 11 로 보낸다 | ✓ | ✓ VERIFIED | `dma_budget_sync_sum` · `#runJob` 합산 경로 diff 에서 불변. 관련 시험 4개 파일 412 통과 |
| 2 | 위치의 정본은 서버(86 · 87), relay 는 위치 뒤만 읽는다 | ✓ | ✓ VERIFIED | 규칙 1 · 2 대조(위) |
| 3 | 체결 전달은 증감(op 11)이며 op 6 값 덮어쓰기로 하지 않는다 | ✓ | ✓ VERIFIED | WR-05 는 **옛 사용자 단위 op 6 경로**를 계좌 단위와 같은 대상 · 줄로 맞춘 것이고 체결 전달 경로는 여전히 op 11 뿐 |
| 4 | 운영에서 수 초 안에 전달 · 서버 간 예수금이 갈리지 않는다 | ✓ (라이브) | ✓ VERIFIED (라운드 1 라이브 증거 유효) | 라이브 증거는 `2c4b9644` 기준이다. 이번 수정은 그 경로의 의미를 바꾸지 않음을 코드 · 시험으로 확인했으나 수정본이 라이브에서 돈 적은 없다 — 「배포 함의」 의 배포 뒤 점검으로 보완 |
| 5 | 켜진 계좌 op 6 은 「모두 따라잡음 + 약 10초 조용」 일 때만, 아니면 409 | ✓ | ✓ VERIFIED | 게이트 diff 는 뒤처짐 시 그 쌍을 깨우는 `#schedule` 한 줄 추가뿐 · 거절 조건 불변. WR-02 는 거절을 더할 뿐 통과 조건을 완화하지 않음 |
| 6 | 「기준점 맞추기」가 켜기이며 서버별 값 선택 · 직접 입력으로 모든 서버에 쓰고 위치를 찍는다 | ✓ | ✓ VERIFIED | basis 선택 칸 · 마스터 사전 확인 · 직렬화가 추가됐으나 basis 없는 요청 · 마스터가 있는 계좌(운영 네 계좌)는 이전과 같은 절차. 켬 행의 `accountNo` 는 마스터 원문(FK 문자열) |
| 7 | 계좌별 「멈춤」은 그 계좌만 멈추고 재시작 뒤에도 유지, 재개는 기준점 맞추기 | ✓ (자동 시험만) | ✓ VERIFIED (자동 시험만 — UAT 생략은 사용자 결정, 재질문하지 않음) | WR-07 이 사람 멈춤을 늦은 86 이 `stopped` 로 덮지 못하게 했다 — 이 truth 를 강화하는 쪽. 시험 「사람 멈춤 뒤 늦은 code 14 → paused 그대로」 |
| 8 | 어드민 계좌 메뉴: 블록 · 칩 · 저장 거절 안내 | ✓ | ✓ VERIFIED | IN-52(어긋난 항목은 「확인 전」) · IN-55(서버 수 문구) 는 표시 정확도 개선. 웹 시험 통과(전체 6,780) |
| 9 | 정산: 체결 겹침 시 거래 저장 · 예수금 「미반영」 · 「다시 반영」 | ✓ | ✓ VERIFIED | IN-53 이 admin 이 아닌 사용자에게 기준점 링크를 감춤(403 화면 방지) |
| 10 | partial 거래를 지우거나 정산 취소하면 ok 서버 증감이 되돌려진다 | ✗ FAILED | ✓ VERIFIED | CR-51 · WR-51 (위) |
| 11 | 고치기로 계좌가 바뀌어도 옛 partial 이 쓰지 않는 계좌에 남지 않고 증감을 퍼뜨리지 않는다 | ✗ FAILED | ✓ VERIFIED | CR-52 (위) |
| 12 | 계약 오류는 돈이 틀리는 쪽이 아니라 멈추는 쪽으로 간다 | ✓ | ✓ VERIFIED | 14 · 15 · 구 서버 · 같은 epoch · 형식 밖 epoch 분기 불변. WR-07 은 오래된 86 이 새로 켠 행(`enabledAt` 다름)을 멈추지 못하게 함 — 멈춤을 줄이는 방향이지만 「영구 멈춤으로 가야 할 신호」 는 현재 행에 대해서만 적용되므로 안전 방향 유지 |
| 13 | 계약 · 운영 정합: 생성물 `b80f3117` · 인계 노트 done · 운영 규칙 문서 · healthz 는 503 밖 | ✓ | ✓ VERIFIED | 와이어(op 11 · 86 · 87 칸 · code) 변경 없음 — 생성물 · 노트 · 문서 모두 영향 없음 |

**Score:** 13/13 (0 present-but-behavior-unverified). 라운드 1 의 FAILED 두 줄(#10 · #11)이 VERIFIED 로 바뀌었고 나머지 11줄에 회귀는 없다.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `packages/shared/src/settlement.ts` | ✓ VERIFIED | `source` · `nowSourcesOfAccounts` · `hasPartialPend` · `strandedPartials` — 웹 · server 가 사용(고아 아님) |
| `server/src/routes/admin-settlement.ts` · `services/settlement-budget.ts` | ✓ VERIFIED | 라운드 1 의 ⚠️ 부분 → 해소(`carriedPartial` · `assertNoStrandedPartial` · `partialRevertPlan` · `normalizePartial`). `reflectDeltas` 죽은 코드 제거(IN-51) |
| `webapp/src/components/settlement/settlement-client.tsx` · `ledger-sheet.tsx` | ✓ VERIFIED | 라운드 1 의 ⚠️ 부분 → 해소 |
| `relay/src/admin/budget-sync.ts` · `dispatcher.ts` · `admin-api.ts` · `budget-sync-store.ts` · `journal/writer.ts` | ✓ VERIFIED | 재깨움 · 쓰기 거절 · 직렬화 · basis · 마스터 사전 확인 · 이전 epoch 복원 — 각각 시험 동반 |
| `webapp/src/components/admin/account-budget-sync.tsx` · `lib/admin-api.ts` | ✓ VERIFIED | `basis` 를 서버 값 선택일 때만 실음 · 패널 열 때 개요 다시 읽기 · BUSY 뒤 다시 읽기 |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| 웹 `revertApplied` | server `revertOf` 와 같은 partial 판정 | `sources` 인자 (`nowSourcesOfAccounts`) | **WIRED** (라운드 1 NOT_WIRED 해소) |
| 웹 기준점 | relay 기준점 | `basis`(선택) → server zod strict → relay `BasisSchema.optional()` | WIRED |
| server 지우기 · 취소 | relay 계좌 단위 경로 `only` · `basis` | `partialRevertPlan` → `sendPlan` | WIRED |
| admin-api 기준점 | `BudgetSync.baseline` | `withAccountLane` → `baseline` (직렬화) | WIRED |
| 일시 실패 | 늦은 재깨움 | `note.retry` → `#armRetry` → `#schedule` | WIRED |

### Behavioral Spot-Checks (이번에 직접 실행)

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| 서버 CR-52 · WR-51 · WR-52 | `npx vitest run tests/routes/admin-settlement-ledger.test.ts tests/routes/admin-settlement-settle.test.ts --maxWorkers=2 -t "CR-52\|WR-51\|WR-52"` (server) | 13 passed · 142 skipped | ✓ PASS |
| 웹 CR-51 | `npx vitest run src/components/settlement/__tests__/settlement-client-ledger.test.tsx src/components/settlement/__tests__/ledger-sheet.test.tsx --maxWorkers=2 -t "CR-51\|WR-51"` (webapp) | 4 passed · 51 skipped | ✓ PASS |
| relay 동기화 · 게이트웨이 · API · dispatcher | `npx vitest run tests/budget-sync-gateway.test.ts tests/budget-sync.test.ts tests/admin-api.test.ts tests/admin-dispatcher.test.ts --maxWorkers=2` (relay) | 4 files · 412 passed | ✓ PASS |
| 전체 회귀 | 오케스트레이터 보고 — shared 1,557 · relay 2,309 · server 1,298 · webapp 6,780 통과 · 타입체크 · Playwright admin-accounts + admin-settlement 18 통과 | 이번에 재실행하지 않음(동시 세션 메모리 고갈 이력 — 이름 지정 시험만 돌림) | 인용 |

### Probe Execution

해당 없음 — 선언된 `probe-*.sh` 없음(라운드 1 과 같음).

### Requirements Coverage

ROADMAP Requirements 가 `TBD` 라 매핑할 요구사항 ID 가 없다(라운드 1 과 같음). 계약은 PLAN `must_haves` + 45-CONTEXT D-01 ~ D-21 이고, D-07 ② · D-08 의 partial 갈래가 이번에 이행됐다.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (수정 커밋이 건드린 소스 39개) | — | `TBD` / `FIXME` / `XXX` | — | 0건 — 부채 표지 게이트 통과 |

## 배포 함의 (갭 아님 — 배포 절차)

- **운영은 아직 `2c4b9644`.** 이 검증의 수정(`1bcbf503..HEAD` 의 `fix(45):` 커밋)은 배포되지 않았다.
- **순서: relay → server → webapp(push).** 웹이 기준점 맞추기에서 `basis` 를 싣기 시작하므로(WR-53), relay 의 현재(옛) `BaselineBody` 는 `.strict()` 라 `basis` 를 400 으로 거부한다(server 에서는 502 `RELAY_FAILED`). relay 가 먼저 올라가야 한다. 반대로 relay 가 새 빌드이고 server · webapp 이 옛 빌드인 구간은 안전하다(relay 가 basis 없이도 받는다).
- **DB 는 변경 없음.** 새 마이그레이션이 없다(WR-04 · WR-06 모두 기존 표 · 인덱스 읽기).
- **배포 뒤 확인 권고(검증 갭이 아니라 수정본이 라이브에서 처음 도는 지점).** healthz `accountsOn 4` · `accountsStopped 0` · `laggingPairs 0` · `codeCounts` 가 code 0 뿐(code 14 · 15 · 16 · 17 없음)인지, 그리고 WR-06 때문에 relay 재시작 직후 로그에 「이전 확정 epoch 를 DB 에서 되살림」 이 한 줄씩 보이고 멈춤이 새로 생기지 않는지. 라이브 재시작을 거친 확인(UAT)은 사용자 결정으로 생략된 채 이어진다.

## 후속 · 정보 (갭으로 올리지 않음)

1. **gh-trade 에 알릴 것.** WR-01 이 op 11 호출량에 「일시 실패 1건당 대상마다 최대 5회 더(30초 ~ 5분 간격 · 한 번에 1건)」 · 「어드민 저장 · 사전 확인이 뒤처짐을 볼 때 그 쌍 1회」 · 「같은 세대 87 에서 저널이 열릴 때 1회」 를 더한다. 와이어 · code 는 불변이라 계약 변경이 아니고, 앞서 답한 「주기 타이머 없음」 에 예외를 덧붙이는 정보 공유다(수정 보고 레인 A 가 같은 문구를 이미 적어 둠 — 인박스 전달은 사람이 정함).
2. **새 relay 응답의 화면 문구 공백.** 409 `BUDGET_SYNC_NO_MASTER` 는 code · 문장이 그대로 넘어가지만 웹 전용 문구가 없다. 503 `BUDGET_SYNC_BASELINE_STORE_FAILED` 는 server `budgetSyncProxy` 가 409 만 통과시키므로 502 `RELAY_FAILED` 로 보인다. 「바뀐 것 없음」 이라는 거짓은 가지 않지만 「서버 값은 바뀌었다」 는 문장도 화면까지는 안 간다. 수정 보고가 server · webapp 후속으로 이미 적어 둔 한계다.
3. **IN-01 건너뜀의 타당성.** 새 epoch 첫 기록 전까지 확정 위치가 null 이라 저장 · 기준점이 「확인 전」 409 로 막히는 것은 안전한 쪽으로의 실패다. 불변식을 약화하는 수정 (가) 를 하지 않고 gh-trade 요청 (나) 로 풀자는 처분 근거에 동의한다.
4. **WR-01 상한 소진 뒤.** 연속 5번 일시 실패가 이어지면 이후 실패는 성공 한 번이 `#clearRetry` 로 무장을 되돌릴 때까지 새 타이머를 걸지 않는다(경고 1줄을 남김). 의도된 유한 설계이고, 다음 체결 · 재접속 · 어드민 저장 시도가 다시 깨운다.
5. **Playwright e2e 에 partial 줄 지우기 · 취소 시나리오 없음.** 웹 · server 단위 · 통합 시험은 있다.

## Human Verification Required

없음. 라운드 1 과 같이 멈춤의 relay 재시작 생존 확인(UAT 가-4 · 가-5 · 나-1 ~ 나-3)은 **2026-12-04 사용자 결정으로 생략**된 것이며 열린 갭이 아니다 — 다시 묻지 않는다. 다만 truth #7 의 근거는 자동 시험(스텁 저장소 + DB 표 계약)뿐이라는 기록은 유지한다.

## Gaps Summary

갭 없음. 라운드 1 의 갭 두 건(CR-51 · CR-52)과 같은 갈래의 WR-51 · WR-52 가 코드 · 시험으로 닫혔고, 정상 op 11 전달 경로의 계약(규칙 1 ~ 6)은 유지됐으며, 나머지 리뷰 경고(WR-01 ~ WR-08 · WR-53)는 정상 경로를 건드리지 않는 가장자리 수정으로 확인됐다. 남은 일은 배포(relay → server → webapp)와 배포 뒤 healthz · 로그 확인이다.

---

_Verified: 2026-12-04_
_Verifier: Claude (gsd-verifier) — 라운드 2_
