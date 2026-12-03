---
phase: 45-account-budget-sync
plan: 12
subsystem: ui
tags: [settlement, webapp, react, next-link, budget-sync, vitest]

requires:
  - phase: 45-03
    provides: "SettlementAccountView.syncTarget · mismatch(켜진 계좌는 따라잡았을 때만) · isGateRejectedPend · SettlementPendReason sync_busy / sync_not_ready / partial · SettlementWriteResponse.syncBusy / syncNotReady"
  - phase: 45-09
    provides: "server 정산 쓰기의 게이트 거절 pend(sync_busy · sync_not_ready · 목표값 null) · partial(servers) · 다시 반영 응답 syncBusy / syncNotReady(참일 때만 실림) · pendMessage 네 문장 순서"
provides:
  - "AccountTable 선택 prop syncLink — 다름 줄 끝 「 · 계좌 메뉴에서 기준점 맞추기 ›」(data-slot settlement-acc-mismatch-link · /admin/accounts)"
  - "pendLines sync_busy · sync_not_ready 갈래(체결 중 → 체결 기록 확인 전 → 보내지 못함 → 0 이하)"
  - "펼침 예수금 줄 안내 줄 data-slot settlement-pend-guide(게이트 거절 계좌가 있을 때만)"
  - "SETTLEMENT_TEXT.retrySyncBusy · retrySyncNotReady(UI-SPEC 보충 N4) · onRetry 응답 칸 분기"
affects: [45-15, 45-18, settlement]

actuals:
  tokens: 9700
  tasks: 2
  commits: 4
plan_head_before: 98d7e56cf240230aadf5af7e628058f41b5a0f89
plan_head_after: 79954b5c211e5f958a95f61f23505cb3eb854ea4

tech-stack:
  added: []
  patterns:
    - "링크 조건(syncTarget)은 부르는 쪽이 정하고 표 컴포넌트는 boolean 만 받는다 — 다름 판정은 shared mismatch 하나"
    - "다시 반영 거절 문구는 응답 칸(syncBusy · syncNotReady)으로만 고른다 — 문장 대조 없음"

key-files:
  created:
    - .planning/phases/45-account-budget-sync/red-evidence/45-12-t1.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-12-t1.tap
    - .planning/phases/45-account-budget-sync/red-evidence/45-12-t2.json
    - .planning/phases/45-account-budget-sync/red-evidence/45-12-t2.tap
  modified:
    - webapp/src/components/settlement/account-table.tsx
    - webapp/src/components/settlement/open-pools-card.tsx
    - webapp/src/components/settlement/settle-sheet.tsx
    - webapp/src/components/settlement/ledger-row.tsx
    - webapp/src/components/settlement/settlement-client.tsx
    - webapp/src/components/settlement/__tests__/open-pools-card.test.tsx
    - webapp/src/components/settlement/__tests__/settle-sheet.test.tsx
    - webapp/src/components/settlement/__tests__/activity-card.test.tsx
    - webapp/src/components/settlement/__tests__/settlement-client-ledger.test.tsx

key-decisions:
  - "⑤ 링크 조건은 open-pools-card · settle-sheet 가 `mismatch && syncTarget === true` 계좌가 하나라도 있으면 syncLink 를 참으로 넘긴다 — AccountTable 은 스냅숏 행만 받아 syncTarget 을 모르므로 판정을 부르는 쪽에 두었다(settle-row 는 넘기지 않음 · 재량 21)"
  - "안내 줄은 MetaRow 「예수금」 값 칸 안 사유 줄들 아래 블록(오른쪽 정렬 상속) — 계좌 하나 기준은 게이트 거절 계좌 수(failed · below_one 이 섞여도 게이트 거절이 하나면 단일 문장)"
  - "사유 줄 span 에 data-slot settlement-pend-line 을 달아 시험이 줄 순서를 직접 잠근다"

patterns-established:
  - "웹 pendLines 와 server pendMessage 는 같은 네 문장 · 같은 순서 두 벌 — 각 시험이 잠근다"

requirements-completed: []

coverage:
  - id: D1
    description: "⑤ 정산 전 수익 카드 · 정산하기 시트의 서버 간 다름 줄에 syncTarget 계좌가 있으면 「 · 계좌 메뉴에서 기준점 맞추기 ›」 링크 한 번 · 없으면 기존 문장 · 전달 중(mismatch false)이면 줄 없음 · 확정한 순간의 계좌 표는 링크 없음 · 확정은 막지 않음"
    verification:
      - kind: unit
        ref: "webapp/src/components/settlement/__tests__/open-pools-card.test.tsx#OpenPoolsCard — 서버 간 다름 줄 링크(45-12 T1 · UI-SPEC ⑤)"
        status: pass
      - kind: unit
        ref: "webapp/src/components/settlement/__tests__/settle-sheet.test.tsx#서버 간 다름 줄 링크(45-12 T1 · UI-SPEC ⑤ · D-17)"
        status: pass
    human_judgment: false
  - id: D2
    description: "⑥ 거래 줄 미반영 사유 — 체결 중(sync_busy) · 체결 기록 확인 전(sync_not_ready · 보충 N3) 갈래 · 줄 순서 체결 중 → 확인 전 → 보내지 못함(partial 포함) → 0 이하 · 안내 줄(계좌 하나 빼기/더하기 · 둘 이상 고정 문장 · partial 이면 없음)"
    verification:
      - kind: unit
        ref: "webapp/src/components/settlement/__tests__/activity-card.test.tsx#예수금 미반영 — 체결 중 · 체결 기록 확인 전 사유 · 다시 반영 안내(45-12 T2 · UI-SPEC ⑥)"
        status: pass
    human_judgment: false
  - id: D3
    description: "⑥ 다시 반영이 또 거절됨 — 응답 syncBusy → 「방금 체결이 있어 …」 · syncNotReady 만 → 보충 N4 · 둘 다 → BUSY 한 줄 · 둘 다 없음 + pend → 기존 「다시 반영하지 못했어요 · <message>」"
    verification:
      - kind: unit
        ref: "webapp/src/components/settlement/__tests__/settlement-client-ledger.test.tsx#「다시 반영」 이 또 게이트에 거절됨(45-12 T2 · D-07 · 재량 15 · 보충 N4)"
        status: pass
    human_judgment: false
  - id: D4
    description: "(backstop) 폰 320 · 360 · 390 · 본문 768 에서 ⑤ 다름 줄이 링크 앞에서만 꺾이고 링크 자체는 꺾이지 않는다 · ⑥ 펼침의 사유 줄 · 「다시 반영」 · 안내 줄 · 오류 줄이 겹치지 않고 줄바꿈된다"
    verification: []
    human_judgment: true
    rationale: "실제 폭에서의 줄바꿈 · 겹침은 jsdom 이 레이아웃을 계산하지 않아 단위 시험으로 증명할 수 없다 — 플랜이 backstop(눈으로 확인)으로 지정"

duration: 약 9분
completed: 2026-12-03
status: complete
---

# Phase 45 Plan 12: 정산 화면 동기화 문구(⑤ 다름 줄 링크 · ⑥ 미반영 사유 · 다시 반영 안내 · 거절 문구) Summary

**정산 다름 줄에 `/admin/accounts` 「계좌 메뉴에서 기준점 맞추기 ›」 링크(syncTarget 계좌만)와 예수금 미반영의 체결 중 · 체결 기록 확인 전 사유 · 다시 반영 안내 줄 · 다시 반영 거절 두 문장(응답 칸 분기)**

## Performance

- **Duration:** 약 9분(측정 시작 14:41:57Z 는 계획 · 계약 읽기 뒤 — 읽기 시간은 빠져 있다)
- **Started:** 2026-12-03T14:41:57Z
- **Completed:** 2026-12-03T14:50:57Z
- **Tasks:** 2
- **Files modified:** 9(+ RED 증거 4)

## Accomplishments

- ⑤ `AccountTable` 선택 prop `syncLink` — 다름 줄 끝에 「 · 」 + Next `Link` 「계좌 메뉴에서 기준점 맞추기 ›」(`--accent-fg` · hover 밑줄 · 굵기 400 · `whitespace-nowrap` · `data-slot="settlement-acc-mismatch-link"`). 정산 전 수익 카드 · 정산하기 시트만 넘기고 「확정한 순간의 계좌」 표(settle-row)는 바꾸지 않았다.
- ⑥ `pendLines` 가 server `pendMessage` 와 같은 네 문장 · 같은 순서(체결 중 → 체결 기록 확인 전 → 보내지 못함 → 0 이하) · 사유 줄마다 `data-slot="settlement-pend-line"`.
- ⑥ 펼침 예수금 줄 아래 안내 줄 `settlement-pend-guide`(12 `--muted-fg` · `break-keep` · 금액+조사 `whitespace-nowrap`) — `formatEokMan` · `josaEulReul`(account-editor export 그대로 import).
- ⑥ `onRetry` — `syncBusy` 면 `T.retrySyncBusy`, 아니고 `syncNotReady` 면 `T.retrySyncNotReady`. 둘 다 접두 · server message 없이 그 문장만 `settlement-retry-error` 자리에 띄운다. 그 밖 실패는 기존 문구 그대로.

### UI-SPEC 보충 6줄 — 「체결 기록 확인 전」 거절 문구(플랜 objective 표 · 사용자 보고용)

BUSY 문구는 기존 그대로 두었다. 아래는 NOT_READY(`BUDGET_SYNC_NOT_READY` · relay 막 시작 · 체결 기록 관찰 비정상) 때 쓰는 새 문구다. 이 플랜은 N3 · N4 를 구현했다.

| 번호 | 자리 | 기존(BUSY · 그대로) | 보충(NOT_READY) | 구현 |
|------|------|--------------------|-----------------|------|
| N1 | ③ 계좌 시트 예수금 저장 거절 줄 | 「방금 체결이 있어 지금은 고칠 수 없어요 — 체결이 멈춘 뒤 다시 저장해 주세요(장 마감 뒤 권장).」 | 「체결 기록을 아직 확인하지 못해 지금은 고칠 수 없어요 — 잠시 뒤 다시 저장해 주세요.」 | 45-11 |
| N2 | ② 기준점 맞추기 거절 줄 | 「방금 체결이 있어 지금은 맞출 수 없어요 — 체결이 멈춘 뒤 다시 눌러 주세요」 | 「체결 기록을 아직 확인하지 못해 지금은 맞출 수 없어요 — 잠시 뒤 다시 눌러 주세요」 | 45-10 |
| **N3** | ⑥ 거래 줄 미반영 사유(server `pendMessage` · 웹 `pendLines`) | 「KB 정근형 미반영 — 체결 중이라 반영하지 못했어요」 | 「KB 정근형 미반영 — 체결 기록을 확인하지 못해 반영하지 못했어요」 | 45-09 · **45-12** |
| **N4** | ⑥ 다시 반영이 또 거절됨(`settlement-retry-error`) | 「방금 체결이 있어 지금은 반영할 수 없어요 — 체결이 멈춘 뒤 다시 눌러 주세요」 | 「체결 기록을 아직 확인하지 못해 지금은 반영할 수 없어요 — 잠시 뒤 다시 눌러 주세요」 | **45-12** |
| N5 | ⑧ 거래 지우기 거절 | 「지금은 체결 중이라 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 지워요」 | 「지금은 체결 기록을 확인하지 못해 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 지워요」 | 45-09 · 45-18 |
| N6 | ⑧ 정산 취소 거절 | 「… 그대로 두고 취소해요」 | 「지금은 체결 기록을 확인하지 못해 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 취소해요」 | 45-09 · 45-18 |

### 금지 사항(플랜 prohibitions) 확인

- 미반영 칩은 기존 err 톤 그대로이고 「다시 반영」 도 기존 글자 링크 그대로다(warn 톤 · 채움 버튼으로 바꾸지 않았다 · 재량 18).
- 갈린 계좌가 낀 묶음의 정산 확정을 잠그지 않았다. settle-sheet 시험 「kbG mismatch · syncTarget → … 정산 확정은 그대로 누를 수 있다」가 `confirmBtn().disabled === false` 를 잠근다(D-17).

## Task Commits

1. **Task 1: ⑤ 서버 간 다름 줄 + 기준점 맞추기 링크**
   - RED `c353ad43` (test) · GREEN `8e870225` (feat)
2. **Task 2: ⑥ 체결 중 사유 · 다시 반영 안내 줄 · 다시 반영 거절 문구**
   - RED `1cbcca03` (test) · GREEN `79954b5c` (feat)

## TDD 증거

- **Task 1 RED** `c353ad43` — 대상 `open-pools-card.test.tsx > … > 두 계좌 중 하나만 대상 → 「KB 정근형 · 교보 김현중 — …」 + 링크 1개` · `gsd-tools check tdd-red-evidence` → `RED_EVIDENCE_OK`(target_test_failed · `-t` 로 대상만 · 12 중 1 실패). 의미 판정은 AssertionError, actual 「KB 정근형 · 교보 김현중 — 서버마다 예수금이 달라 주문 서버 값으로 계산했어요」(링크 꼬리 없음)이다. 계획한 바로 그 틈이며 import · 수집 오류가 아니다. 세 파일 실행에서는 3 실패 · 30 통과였다.
- **Task 2 RED** `1cbcca03` — 대상 `activity-card.test.tsx > … > pendLines — sync_busy 한 계좌 → 체결 중 문장` · `RED_EVIDENCE_OK`. 의미 판정은 actual 「KB 정근형 미반영 — 매매 서버에 보내지 못했어요」다. sync_busy 가 기존 「보내지 못함」 묶음으로 빨려 들어가는 바로 그 틈이다. 두 파일 실행에서는 14 실패 · 33 통과였다. 처음부터 통과한 두 시험(미반영 없는 줄 · 둘 다 없음 + pend)은 회귀 잠금이다.
- 증거 파일: `red-evidence/45-12-t1.{json,tap}` · `45-12-t2.{json,tap}`.
- **GREEN 확인:** `src/components/settlement` 폴더 11 파일 179 통과 · webapp typecheck 오류 0 · 바꾼 소스 5개 eslint 경고 0. 최종 HEAD(`79954b5c` 뒤)에서 두 태스크의 `<automated>` 명령을 `&&` 그대로 다시 돌렸고 `SETTLE-LINK-OK` · `SETTLE-PEND-OK` 가 나왔다(플랜 `<verification>`).

## Files Created/Modified

- `webapp/src/components/settlement/account-table.tsx` — `syncLink` prop · 다름 줄 링크
- `webapp/src/components/settlement/open-pools-card.tsx` · `settle-sheet.tsx` — `mismatch && syncTarget` 계좌가 있으면 `syncLink`
- `webapp/src/components/settlement/ledger-row.tsx` — `pendLines` 네 갈래 · `PendGuide` 안내 줄 · 사유 줄 data-slot
- `webapp/src/components/settlement/settlement-client.tsx` — `retrySyncBusy` · `retrySyncNotReady` · `onRetry` 응답 칸 분기
- 시험 4개 — 위 behavior 전부

## Decisions Made

- 링크 조건 판정을 부르는 쪽에 두었다. `AccountTable` 의 `rows` 는 `SettlementSnapshotAccount`(정산 기록에도 쓰는 스냅숏 꼴)라 `syncTarget` 이 없다. 플랜의 「줄에 오른 계좌 중 syncTarget 이 하나라도」는 두 호출자가 `view.accounts` 에서 `mismatch` 를 고르는 같은 집합으로 계산한다. 그래서 줄에 오른 계좌와 판정 집합이 일치한다.
- 안내 줄 「계좌 하나 / 둘 이상」은 게이트 거절 계좌 수로만 센다(failed · below_one 은 세지 않는다).

## Deviations from Plan

None - plan executed exactly as written.

(참고: 플랜 behavior 의 「KB 정근형 · KB 김현중」 두 계좌 예시는 묶음이 달라(kbH 는 p2) 한 표에 같이 오르지 않는다. 시험은 같은 p1 묶음인 「KB 정근형 · 교보 김현중」으로 같은 이어 붙이기를 잠갔다 — 문구 꼴은 동일.)

## Issues Encountered

- 이 worktree 격리 환경은 `.git/worktrees/<id>/` 밖으로 보이는 경로 쓰기와 복합 git 명령을 막는다. 그래서 커밋 장부 파일(`gsd-plan-head-before-45-12`)을 만들지 못했다. `commits:` 는 알려진 기준 `98d7e56c…` 로 `git rev-list --count` 를 재서 4 다(요약 커밋 전).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- ⑦ ⑧(예수금에도 반영 장중 줄 · 지우기 · 취소 거절)은 같은 웨이브의 45-18 몫이다. 이 플랜과 겹치는 파일은 없다.
- 남은 확인은 backstop 두 개다(⑤ 폰 320 ~ 768 줄 꺾임 · ⑥ 폰 360 · 390 펼침 겹침). 사람이 눈으로 본다(45-15 UAT).

## Self-Check: PASSED

- 파일: `45-12-SUMMARY.md` · `red-evidence/45-12-t1.{json,tap}` · `45-12-t2.{json,tap}` 있음
- 커밋: `c353ad43` · `8e870225` · `1cbcca03` · `79954b5c` 모두 HEAD 조상
- 수락 기준: T1 링크 문구 grep 3 · syncLink 4 · settle-row 변경 없음 / T2 여섯 grep 각 1 · 폴더 시험 179 통과 · typecheck 0

---
*Phase: 45-account-budget-sync*
*Completed: 2026-12-03*
