---
phase: 45-account-budget-sync
plan: 18
subsystem: webapp
tags: [webapp, settlement, budget-sync, reflect-box, settle-confirm, vitest]
status: complete

requires:
  - phase: 45-03
    provides: "shared SettlementAccountView.sync(on · off · unknown)"
  - phase: 45-09
    provides: "지우기 · 정산 취소 되돌림 게이트 사전 확인 — 409 BUDGET_SYNC_BUSY · BUDGET_SYNC_NOT_READY + UI-SPEC ⑧ · 보충 N5 · N6 문장"
provides:
  - "ReflectLine.sync?: boolean — reflectPreviewLines 가 계좌 보기 sync === \"on\" 이면 true(그 밖은 칸 없음)"
  - "REFLECT_TEXT.marketSync — D-19 문장 글자 그대로"
  - "reflectMarketLines(lines, place) → ('sync' | 'plain')[] — UI-SPEC ⑦ 표(edit: sync · plain · sync → plain / confirm: 없음 · plain · plain · 줄 없음 [])"
  - "ReflectBoxProps.place?: 'edit' | 'confirm'(기본 edit) · type ReflectPlace · 장중 줄 data-slot reflect-market"
  - "SettleConfirm 상자 place=\"confirm\" · ⑧ 거절 문장 글자 그대로 표시를 시험으로 잠금(BUSY · NOT_READY × 지우기 · 취소)"
affects: [45-12, 45-15]

actuals:
  tokens: 6200
  tasks: 1
  commits: 2
plan_head_before: 98d7e56cf240230aadf5af7e628058f41b5a0f89
plan_head_after: ca34b3899c33af7153e56544ecd59673aae4c9ca

tech-stack:
  added: []
  patterns:
    - "장중 줄 고르기는 순수 함수(reflectMarketLines) 한 곳 — 상자는 결과대로 0 ~ 2줄을 그린다 · 호출부는 lines 만 넘긴다"
    - "ReflectLine.sync 는 켜짐일 때만 칸을 둔다 — 기존 toEqual 픽스처 · 손으로 만든 ReflectLine 리터럴이 그대로 맞는다"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-18-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-18-t1.tap
  modified:
    - webapp/src/components/settlement/reflect-box.tsx
    - webapp/src/components/settlement/settle-confirm.tsx
    - webapp/src/components/settlement/__tests__/reflect-box.test.tsx
    - webapp/src/components/settlement/__tests__/settle-confirm.test.tsx

key-decisions:
  - "장중 줄 고르기는 미리 보기 줄 전부(못 읽음 · 0 이하 줄 포함)의 sync 로 센다 — UI-SPEC ⑦ 표 「미리 보기 계좌」 그대로"
  - "sync 칸은 켜짐일 때만 둔다(off · unknown · 칸 없음 = 칸 없음) — 상태를 못 받은 계좌는 켜지지 않은 계좌로 보고 기존 문구"
  - "settle-confirm 은 ⑧ 문장을 바꾸지 않는다 — error 를 그대로 그린다. 시험은 글자 그대로 · 창 유지 · 두 단추 · 스위치 활성을 잠근다"

patterns-established:
  - "장중 줄 data-slot=\"reflect-market\" · 첫 줄 mt-2 · 둘째 줄 mt-1(미리 보기 줄과 같은 간격 규칙)"

requirements-completed: []

duration: 15min
completed: 2026-12-03
---

# Phase 45 Plan 18: 예수금에도 반영 장중 줄 자리별 · 지우기 · 취소 거절 표시 Summary

**「예수금에도 반영」 상자의 장중 줄을 상자 자리(거래 기록 · 정산하기 / 확인 창)와 계좌별 동기화 켜짐으로 고르는 `reflectMarketLines` 를 넣고, 확인 창은 `place="confirm"` 으로 켜진 계좌만이면 장중 줄을 빼며, ⑧ 거절 문장(BUSY · NOT_READY)이 확인 창 alert 줄에 글자 그대로 뜨는 것을 시험으로 잠갔다.**

## 한 일

- **⑦ 장중 줄(D-19 · 재량 22)** — `reflectPreviewLines` 가 계좌 보기 `sync === "on"`(값이 다름 포함)이면 그 줄에 `sync: true`. `reflectMarketLines(lines, place)` 가 UI-SPEC ⑦ 표 그대로 줄 종류를 고른다:

  | 자리 | 모두 켜짐 | 모두 아님 | 섞임 |
  |---|---|---|---|
  | edit(거래 기록 · 고치기 · 정산하기 · 기본) | D-19 | 기존 | D-19 → 기존 |
  | confirm(지우기 · 정산 취소) | 없음 | 기존 | 기존 |

  미리 보기 줄이 없으면 `[]`(E10 empty — `every` 의 빈 배열 함정 없음). 장 밖 · 꺼짐이면 어느 자리든 장중 줄 없음. 색 · 글자는 기존 `WARN` · `CAPTION` · `break-keep`.
- **호출부** — `ledger-sheet` · `settle-sheet` 는 `place` 를 넘기지 않아 기본 edit 이고 `lines` 가 `reflectPreviewLines` 에서 와서 그대로 맞는다. `settlement-client` 의 확인 창도 `reflectPreviewLines(…, state.view.accounts)` 를 넘기므로 `sync` 가 들어온다. 이 플랜에서 고치지 않았다.
- **⑧ 거절 표시** — `SettleConfirm` 은 `error` 를 그대로 `role="alert"` 줄에 그린다. 지우기 · 정산 취소 × BUSY · NOT_READY(보충 N5 · N6) 네 문장마다 글자 그대로 · 창 유지 · 닫기 · 확정 · 스위치 활성 · 스위치 끄고 다시 누름을 시험으로 잠갔다.

## Task Commits

1. **Task 1 RED** — `76ae366f` `test(45-18): 예수금에도 반영 장중 줄 자리별 · 지우기 · 취소 거절 표시 실패 시험`
2. **Task 1 GREEN** — `ca34b389` `feat(45-18): 예수금에도 반영 장중 줄 자리별 · 지우기 · 취소 거절 표시`

## TDD Gate Compliance

- **RED** — `red-evidence/45-18-t1.{json,tap}` · `RED_EVIDENCE_OK`. 대상 `장중 · 기본 자리(거래 기록 · 정산하기) · 모두 켜짐 → D-19 한 줄(warn · break-keep) · 기존 줄 없음`. 상자가 늘 기존 줄만 그려서 D-19 문장을 찾지 못해 실패했다. 같은 실행의 `marketSync` 상수 시험도 `undefined ≠ D-19 문장` 단언으로 실패했다. 기본 리포터로 돌린 실행에서는 ⑦ 시험 10건(reflect-box 9 · settle-confirm 1)이 모두 계획한 이유(이름 없음 · sync 칸 없음 · 기존 줄만 그림)로 실패했다.
  - vitest `tap-flat` 은 여러 줄 배열 diff 를 YAML 밖으로 내보내 분류기가 `invalid_record`(Non-TAP data)로 거절한다. 그래서 한 줄로 실패하는 두 시험만 `-t` 로 골라 다시 돌린 보고를 증거로 남겼다(나머지 33건은 skip). 보고를 고친 것은 없다.
  - **⑧ 시험 4건은 RED 에서도 통과한다(설계상).** `SettleConfirm` 은 Phase 44 부터 `error` 를 그대로 그린다 — 플랜도 「⑧ 오류 줄은 바꾸지 않는다 · 시험으로만 잠근다」 이다.
- **GREEN** — `src/components/settlement` 폴더 11 파일 · 174 통과 · webapp typecheck 오류 0 · `SETTLE-MARKET-OK`.
- REFACTOR 없음.

## 검증

- `pnpm --filter @gh-radar/shared build && pnpm --filter @gh-radar/webapp exec vitest run src/components/settlement --maxWorkers=2 && pnpm --filter @gh-radar/webapp run typecheck && echo SETTLE-MARKET-OK` → `SETTLE-MARKET-OK`(Test Files 11 passed · Tests 174 passed)
- 수용 기준 grep: D-19 문장(reflect-box.tsx) 1 · `export function reflectMarketLines` 1 · `place="confirm"`(settle-confirm.tsx) 2 · 「스위치를 끄면 예수금은 그대로 두고 지워요」(settle-confirm.test) 2 · 「체결 기록을 확인하지 못해 예수금을 되돌릴 수 없어요」(settle-confirm.test) 2.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 새 시험의 계좌 순서 기대값**
- **Found during:** Task 1 GREEN
- **Issue:** 제가 쓴 RED 시험이 `SETTLEMENT_ACCOUNTS` 순서를 kbG · kbH · kyG · kyH 로 가정했는데 실제 순서는 kbG · kyH · kyG · kbH 다.
- **Fix:** 순서에 기대지 않고 계좌 키로 찾아 단언하도록 고쳤다(구현은 그대로).
- **Files modified:** `webapp/src/components/settlement/__tests__/reflect-box.test.tsx`
- **Commit:** `ca34b389`

### 범위 밖 발견 — ⑧ 이 끝까지 이어지지 않음(고치지 않음 · 보고)

**must_haves 둘째 truth(⑧)는 컴포넌트 단위로만 충족한다.** 확인 창(`SettleConfirm`)은 받은 문장을 그대로 그린다. 그런데 그 문장을 만드는 `webapp/src/components/settlement/settlement-client.tsx` `onConfirmDelete`(259 ~ 264행) · `onConfirmCancel`(318 ~ 323행)은 server 문장을 그대로 넘기는 갈래가 `err.code === "REVERT_UNREADABLE"` 하나뿐이다. 그래서 409 `BUDGET_SYNC_BUSY` · `BUDGET_SYNC_NOT_READY` 를 받으면 화면에는 다음처럼 뜬다.

- 「지우지 못했어요 · 지금은 체결 중이라 예수금을 되돌릴 수 없어요 — …」
- 「정산을 취소하지 못했어요 · …」

이렇게 접두가 붙으면 prohibition 「server 문구를 화면이 다시 쓰지 않는다」 와 truth 「server 문구가 그대로 뜬다」 에 어긋난다.

- 이 파일은 같은 웨이브 45-12 의 `files_modified` 다(45-12 는 `onRetry` 만 고친다). 오케스트레이터 지시(「자기 플랜 files_modified 안에서만」)에 따라 고치지 않았다. 이 갈래를 맡은 플랜은 45 phase 에 없다(`45-*-PLAN.md` 에서 `onConfirmDelete|onConfirmCancel|deleteFailed|cancelFailed` grep 0건).
- **고칠 내용(병합 뒤 메인 세션 또는 후속 quick):** 두 catch 자리의 조건을 `err.code === "REVERT_UNREADABLE" || isBudgetSyncGateCode(err.code)`(shared `isBudgetSyncGateCode` · 45-03)로 넓힌다. 그리고 `settlement-client-ledger.test.tsx`(또는 settle 쪽 시험)에 「409 BUDGET_SYNC_BUSY · NOT_READY → alert 줄 = server 문장 그대로(접두 없음) · 창 유지」 시험을 더한다.

## 결함 대장(WINDOWS.md)

`gsd-tools windows append` 로 두 건(위 ⑧ 미충족 `unmet-truth` · 폰 시각 확인 미실행 `unrun-verify`)을 기록하려 했다. 그런데 대장 자체가 `Ledger counts disagree with entries: frontmatter open/waived/fixed/total=4/0/13/17 but entries yield 3/0/14/17` 로 거절했다. 이 플랜 전부터 있던 불일치이고 대장은 공유 파일이라 고치지 않았다. 두 건은 이 SUMMARY 가 정본이다.

## Known Stubs

없음.

## 남은 확인(backstop · 실행 안 함)

- (E10 overflow) 섞임일 때 장중 줄 두 줄이 폰 시트(안 폭 328)에서 넘치거나 미리 보기 줄과 겹치지 않는지 — 폰 360 · 390 눈으로 확인.
- (E11 overflow) 확인 창 거절 문구(두 줄)가 떠도 두 단추가 밀리거나 가려지지 않는지 — 폰 360 · 390 눈으로 확인.
- 둘 다 `break-keep` · 캡션 12 · 기존 상자 · 확인 창 흐름 안에 블록 줄로 쌓이는 구조라 넘침 위험은 낮다. 그래도 executor 는 브라우저 확인을 하지 않았다.

## Self-Check: PASSED

- FOUND: webapp/src/components/settlement/reflect-box.tsx · settle-confirm.tsx · __tests__/reflect-box.test.tsx · __tests__/settle-confirm.test.tsx · red-evidence/45-18-t1.json · red-evidence/45-18-t1.tap
- FOUND: 76ae366f · ca34b389 (HEAD 조상)
