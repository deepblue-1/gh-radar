---
phase: 45-account-budget-sync
fixed_at: 2026-12-04T03:10:00Z
review_path: .planning/phases/45-account-budget-sync/45-REVIEW.md
iteration: 1
findings_in_scope: 20
fixed: 19
skipped: 1
status: partial
---

# Phase 45: 코드 리뷰 수정 보고

> 두 레인 합본이다. 레인 A(relay)와 레인 B(shared · server · webapp)를 따로 격리 worktree 에서 고친 뒤 master 에 cherry-pick 했다. 아래 커밋 해시는 cherry-pick 뒤 master 의 해시로 바꿨다. WR-53 은 두 레인이 나눠 고쳐 한 절에 합쳤다.

## 레인 A 머리

# Phase 45: 코드 리뷰 수정 보고 — 레인 A(relay)

**수정 시각:** 2026-12-04
**원본 리뷰:** .planning/phases/45-account-budget-sync/45-REVIEW.md
**반복:** 1
**레인:** A — WR-01 ~ WR-08 · IN-01 · IN-02 · WR-53 의 relay 쪽. 레인 B 소관(CR-51 · CR-52 · WR-51 · WR-52 · IN-51 ~ IN-55 · WR-53 의 shared · server · webapp 쪽)은 건드리지 않았다. `packages/shared/` · `server/` · `webapp/` 변경 0.

**요약:**
- 범위 안 지적: 11
- 고침: 10(모두 논리 변경이라 「fixed: requires human verification」)
- 건너뜀: 1(IN-01)

**검증 위치:** 모두 이 레인의 격리 worktree(`/Users/alex/repos/gh-radar/.claude/worktrees/agent-aa2c4138e3d6e850f` · 브랜치 `worktree-agent-aa2c4138e3d6e850f`)에서 돌렸다. 메인 체크아웃에서 돌린 것이 아니다 — 병합 뒤 메인 트리에서 한 번 더 돌려야 같은 숫자를 재현할 수 있다.
- `pnpm --filter @gh-radar/relay exec vitest run --maxWorkers=2` → 파일 67 통과 · 시험 2308 통과 · 1 건너뜀(원래 있던 `lc-change-mask` 의 `skipIf` — gh-trade 파일이 없을 때만)
- `pnpm --filter @gh-radar/relay run typecheck` → 오류 0
- `pnpm --filter @gh-radar/relay run typecheck:tests` → 오류 0
- worktree 에 `node_modules` 가 없어 `pnpm install --frozen-lockfile` 뒤 `@gh-radar/shared` 를 한 번 빌드했다(`dist` 는 git 무시 대상 · 작업 트리 변경 없음).

**gh-trade 계약:** 와이어(op 11 · 86 · 87 칸 · code)는 바꾸지 않았다. 노트의 relay 규칙 1 ~ 6 안이다. 호출 양만 늘어난다 — 아래 WR-01 「gh-trade 에 알릴 것」.


## 레인 B 머리

# Phase 45: 코드 리뷰 수정 보고 — 레인 B(shared · server · webapp)

**수정 시각:** 2026-12-04
**원본 리뷰:** .planning/phases/45-account-budget-sync/45-REVIEW.md
**반복:** 1
**작업 위치:** 워크트리 `/Users/alex/repos/gh-radar/.claude/worktrees/agent-add3da0d5edc90dab` · 브랜치 `worktree-agent-add3da0d5edc90dab`. relay · supabase 는 건드리지 않았다(레인 A 몫).

**요약:**
- 범위 안 지적: 10건. CR-51 · CR-52 · WR-51 · WR-52 · IN-51 · IN-52 · IN-53 · IN-54 · IN-55 와 WR-53 의 shared · server · webapp 절반.
- 고침: 10건. 커밋 11개(WR-53 은 본 커밋과 e2e 기대값 커밋 둘).
- 건너뜀: 0건.
- 사람 확인이 필요한 고침: CR-51 · CR-52 · WR-51 · WR-52 · WR-53. 돈 경로의 판정 · 계산을 바꿨다. 시험은 통과했지만 판단이 맞는지는 사람이 봐야 한다.

## 검증 — 어디서 돌렸나

모든 게이트는 **이 워크트리**에서 돌렸다. `pnpm install --frozen-lockfile` 로 이 워크트리 안에 node_modules 를 깔았다. 메인 체크아웃에서는 돌리지 않았다. 워크트리를 지운 뒤에는 이 숫자를 메인 체크아웃에서 그대로 다시 만들 수 없다. 병합한 뒤 메인에서 한 번 더 돌려야 한다.

| 게이트 | 결과 |
|---|---|
| `pnpm --filter @gh-radar/shared build` | 성공 |
| shared `vitest run --maxWorkers=2` | 52 파일 · 1557 통과 · 2 건너뜀 |
| server `typecheck`(`tsc --noEmit`) | 통과 |
| server `vitest run --maxWorkers=2` | 61 파일 · 1298 통과 |
| `pnpm --filter @gh-radar/webapp run typecheck`(e2e tsconfig 포함) | 통과 |
| webapp `vitest run --maxWorkers=2` | 274 파일 · 6780 통과 · 1 건너뜀 |
| `pnpm --filter @gh-radar/relay run typecheck`(shared 변경 확인용 · 읽기만) | 통과 |

Playwright e2e 는 돌리지 않았다(지시대로 오케스트레이터 몫). WR-53 때문에 e2e 기대값 한 곳(`admin-accounts.spec.ts` P45-A1 요청 바디)을 고쳤다.

## 공통 판단 — 부분 반영(`partial`) 판정 표

`partial` 계좌의 값은 이렇다. 받은 서버(ok)에는 줄 효과 E 가 전부 들어가 있다. 못 받은 서버(missed)에는 E − d 가 들어가 있다. d 는 그 항목의 `deltaKrw`, 곧 그때 보낸 차이다.

보통의 계획 항목은 그 계좌의 모든 등록 서버에 같은 절댓값을 쓴다. 그래서 그 계좌에 보낼 증감이 0 이 아니면 받은 서버와 못 받은 서버가 함께 맞춰진다. 새는 칸은 하나뿐이다. 출처가 못 받은 서버이고, 그 계좌에 보낼 증감이 0 인 경우다. 이때는 계획 항목이 없어서 받은 서버에 d 가 남는다. CR-52 와 WR-51 은 이 한 칸을 막고, CR-51 은 웹이 같은 판정에 이르게 한다.


## Fixed Issues

### CR-51: 웹이 `partial` 을 목표값 대조로 판정해, 지우기 · 정산 취소 때 반영 끔으로 보내 되돌림이 통째로 빠진다

**상태:** fixed: requires human verification
**고친 파일:** `packages/shared/src/settlement.ts`, `webapp/src/components/settlement/settlement-client.tsx`, `webapp/src/components/settlement/ledger-sheet.tsx`, 시험 4개
**커밋:** 77631993

**바꾼 것:**
- `SettlementAccountView` 에 선택 칸 `source` 를 더했다. 이번 읽기 출처 서버이고, 값이 0 이라 unset 인 계좌도 포함한다. server `nowSourcesOfReads` 와 같은 값이다.
- shared 에 `nowSourcesOfAccounts` · `hasPartialPend` 를 더했다.
- 웹 지우기 · 정산 취소(`revertApplied`)와 고치기 미리 보기 · 「이전 반영분」 안내(`ledger-sheet.tsx`)가 `sources` 를 넘겨 server 와 같은 판정을 쓴다.
- 방어선을 하나 더 뒀다. 줄에 `partial` 항목이 있으면 ⑩ 상자를 늘 보이고 스위치 값을 그대로 보낸다. 최종 판정은 server 가 한다.
- `poolAccountRows` 는 계좌 보기를 펼치지 않는다. 그래서 정산 스냅숏 모양은 바뀌지 않는다.

**시험:**
- 웹: partial · 출처 ∈ ok · 지금 값 ≠ 목표값이면 상자가 보이고, 되돌림 미리 보기와 함께 `DELETE(9, true)` 를 보낸다.
- 웹: 출처를 모를 때도 상자가 보인다.
- 고치기 미리 보기가 server 가 실제로 보낼 차이와 같다.
- shared: `source` 와 `nowSourcesOfReads` 가 같은 값이다.

### CR-52: 고치기에서 계좌를 바꾸면 옛 `partial` 이 새 줄에 딸려 가고, 「다시 반영」 이 지운 증감을 못 받은 서버에 보낸다

**상태:** fixed: requires human verification
**고친 파일:** `server/src/routes/admin-settlement.ts`, `server/src/services/settlement-budget.ts`, `server/tests/routes/admin-settlement-ledger.test.ts`
**커밋:** 91d1a56a

**바꾼 것:**
- `carriedPartial` 은 세 조건을 모두 만족할 때만 옛 partial 을 옮긴다.
  - 그 계좌에 보낼 증감이 0 이다.
  - 이번 읽기 출처가 받은 서버(ok)다.
  - 고친 줄이 그 계좌를 계속 쓴다.
- 금액 일치로 거르지 않는다. 사용자 결정 ②(메모만 고치면 기록을 유지)는 그대로이고, 그 시험도 통과한다.
- 출처가 못 받은 서버인데 그 계좌에 보낼 증감이 0 이면(계좌를 바꿈 등) 새는 칸이다. 이때는 저장 전에 409 `REFLECT_PARTIAL` 로 막는다(`assertNoStrandedPartial`). 문구는 「KB 정근형 예수금이 일부 서버에만 반영돼 있어요 — 먼저 「다시 반영」 을 누른 뒤 고쳐 주세요」.
- 받은 서버가 이미 계좌에서 빠졌으면 막지 않는다. 남은 서버에는 그 증감이 없기 때문이다.

**판단 근거:** 저장한 뒤 받은 서버에만 되돌리는 방법도 따져 봤다. 하지만 그 쓰기가 실패하면 새 pend 가 옛 partial 기록을 덮어, 「누가 받았는지」 라는 흔적이 사라진다. 그 뒤 「다시 반영」 은 반대 방향으로 퍼뜨린다. 그래서 저장 전에 막는 쪽을 골랐다. 「다시 반영」 한 번이면 보통의 고치기 경로로 풀린다.

**시험:**
- 출처 ∈ ok 에서 계좌를 바꾸면, 옛 계좌는 받은 서버 값 − 1억을 두 서버에 쓰고 partial 을 옮기지 않는다.
- 출처 ∈ missed 에서 계좌를 바꾸면 409 이고, 저장 RPC 와 쓰기는 0 이다.
- 받은 서버가 빠진 계좌는 막지 않고 옛 계좌 쓰기도 0 이다.

### WR-01: 일시 실패 뒤 그 전달 작업을 다시 깨우는 계기가 없어 대상 서버 예수금이 출처 증감 없이 남는다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/tests/budget-sync.test.ts`
**커밋:** 0d428d4f
**적용한 수정:**
- **늦은 다시 깨움:** (대상, 계좌, 출처) 작업이 일시 실패로 끝나면 작업 키당 타이머 1개로 늦게 다시 돈다(`#armRetry` · `#clearRetry`).
  - 일시 실패로 보는 것: 합산 RPC 실패 · 86 결과 없음(timeout · offline) · code 16 · 대상 87 `journal_epoch` 가 빈 값 · epoch 변경 꼬리 합산 실패 · 위치 설정 code 1(`restOnBadOp`) · 작업 예외.
  - 다시 깨우지 않는 것: 멈춤 · code 8 · 송신 `skipped`.
- **지연:** `BUDGET_SYNC_RETRY_BASE_MS` 30초에서 두 배씩 늘려 `BUDGET_SYNC_RETRY_MAX_MS` 5분에서 멈춘다(30 · 60 · 120 · 240 · 300초).
- **횟수:** 연속 `BUDGET_SYNC_RETRY_MAX_ATTEMPTS` 5번이면 그만두고 warn 1줄을 남긴다. 성공하면 다시 무장한다.
- **타이머:** `unref` 한다. `close()` 가 모두 지운다. 울리면 `#jobRow` 가 아직 그 작업을 허락할 때만 `#schedule` 로 다시 들어간다.
- 실패가 없으면 타이머도 없다. 주기 타이머가 아니다(D-02 ①).
- **게이트 깨움:** 게이트 ③ 이 뒤처짐(`s.fills > 0`)이나 epoch 변경 대기(`switch`)를 보고 `lagging` 을 던지기 직전에 그 쌍을 `#schedule` 한다. 다시 누르면 통과할 수 있다.
- **저널 열림 깨움:** `onSnapshot` 에서 같은 세대의 87 이 `journal_epoch` 를 `""` 에서 값으로 바꾸면 그 대상을 `#wakeTarget` 한다.

**시험:**
- 합산 실패 → 30초 뒤 같은 상한으로 op 11 · 성공 뒤 더 걸지 않음
- timeout · code 16 → 늦게 다시 · 같은 prev · 멈춤 아님
- 계속 실패 → 30 · 60 · 120 · 240 · 300초 5번뿐 · warn 1 · 타이머 0
- `close()` 가 타이머를 지움
- `""` → 값 87 이 바로 깨움
- 게이트 lagging 이 쌍을 깨워 op 11 → 다시 게이트 통과
- 기존 「epoch 변경 대기 → lagging」 시험은 「op 11 0건」 대신 「깨운 작업이 E2 위치 설정을 보냄」 으로 바꿨다(의도된 동작 변화).

**gh-trade 에 알릴 것(이 레인은 gh-trade 저장소에 쓰지 않았다):** 노트 「질문」 의 op 11 호출 주기 답에 덧붙인다.
- 일시 실패 1건 뒤 (계좌, 출처) → 대상마다 많아야 5회 더(30초 ~ 5분 간격 · 한 번에 1건)
- 어드민 저장 · 사전 확인이 뒤처짐을 볼 때 그 쌍 1회
- 같은 세대 87 에서 저널이 열릴 때 1회

### WR-02: `prepareWrite` 실패를 무시하고 op 6 을 보내 얼어 있던 구간의 증감이 새 값 위에 더해진다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/src/admin/dispatcher.ts`(주석), `relay/tests/budget-sync.test.ts`, `relay/tests/admin-dispatcher.test.ts`
**커밋:** 457887c0
**적용한 수정:**
- `prepareWrite` 는 전진을 걸기 전에 (예수금 0 대상 T, 출처 S) 쌍마다 S 확정 위치 쌍과 이전 epoch 이름표를 적어 둔다.
- 기다린 뒤 `#frozenLeft` 로 T 위치가 그 쌍 seq 이상인지 다시 본다. 닿지 않았으면 `BudgetSyncBusyError` 를 던진다.
  - S 쌍을 모르는데 T 에 위치가 있음 → `journal`
  - T 저널 안 열림 → `journal`
  - 그 밖 → `lagging`
  - epoch 변경 대기가 남음 → `lagging`
- 두 위치가 다 없는 T 는 거절하지 않는다. 나중 전달이 「위치 없음」 멈춤이라 더해질 것이 없다.
- T 가 끊겼거나 87 에 그 계좌가 없거나 예수금이 이미 0 이 아니면 거절하지 않는다. op 6 이 닿지 않는다.
- dispatcher 의 두 길(계좌 단위 · 옛 사용자 단위)은 `await prepareWrite` 라 거절이 그대로 409 가 되고 op 6 은 0건이다.
- `copyOnAdd` 는 이 거절을 `skipped` 로 받는다(새 서버 op 6 없음 · members 불변).
- 기존 「prepareWrite … 확정 위치 null 출처 0건」 시험은 이제 `journal` 거절을 기대한다. 그 출처(KB121)가 붙어 있어 실제 흐름에서는 게이트 ① 이 먼저 `journal` 로 막는 상태다.

**판단:** `prepareWrite` 가 boolean 을 돌려주는 대신 직접 던지게 했다. 기존 시험 대역(`Promise.resolve()`)이 그대로 맞고, 사유(`journal` · `lagging`)가 409 code 로 바로 이어진다.

### WR-03: 기준점 맞추기가 이미 켜진 계좌의 전달 작업 · 계좌 단위 쓰기와 직렬화되지 않는다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/src/admin/dispatcher.ts`, `relay/src/admin/admin-api.ts`, `relay/tests/budget-sync.test.ts`, `relay/tests/admin-dispatcher.test.ts`, `relay/tests/quote-switch.test.ts`(대역에 새 메서드)
**커밋:** 46e5e073
**적용한 수정:**
- **(가)** `#baselining` 집합을 둔다. 기준점 맞추기가 게이트 ① ② 를 통과하면 그 계좌 키를 세운다.
  - 서 있는 동안 `#jobRow` 가 null 이라 그 계좌 전달 작업은 op 11 을 보내지 않는다.
  - `#drainJobs` 는 비행 중 작업에 「다시」 표시 없이 기다림만 얹어 끝나기를 기다린다. 그 뒤에 op 6 을 보낸다.
  - `finally` 에서 키를 내리고, 행이 켜져 있으면 참여 쌍마다 한 번 깨운다. 막혀 있던 동안의 체결이 새 멈춤 고리가 되지 않게 하려는 것이다.
  - 본문 (4) ~ (5) 는 `#baselineLocked` 로 옮겼다.
- **(나)** `AdminDispatcher.withAccountLane(target, fn)` 를 더했다.
  - 계좌 단위 줄 키는 `accountLaneKey` 하나로 정한다. `account:` + `budgetSyncKey` 라 하이픈 표기가 달라도 같은 줄이다.
  - admin-api 기준점 경로는 이 줄 안에서 `budgetSync.baseline` 을 부른다.
  - `setAccountBudgetByAccount` 도 같은 키 함수를 쓴다.

**시험:**
- 켜진 계좌에서 비행 중인 op 11 의 86 이 오기 전에는 기준점 op 6 이 나가지 않는다.
- 기준점 중 깨움은 보내지 않는다.
- 켠 뒤 깨움이 (125, 130] 을 보낸다.
- `withAccountLane` 은 같은 계좌의 계좌 단위 쓰기 뒤에 돌고, 다른 계좌는 기다리지 않는다.

### WR-04: 기준점 맞추기가 서버 예수금을 바꾼 뒤 표 쓰기에 실패하면 「바뀐 것 없음」 이라고 답한다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/src/admin/budget-sync-store.ts`, `relay/src/admin/admin-api.ts`, `relay/tests/budget-sync.test.ts`, `relay/tests/admin-api.test.ts`, `relay/tests/budget-sync-gateway.test.ts`(저장소 대역)
**커밋:** 8c9d9afe
**적용한 수정:**
- **마스터 사전 확인:** `BudgetSyncStore.masterAccountNo(broker, accountNo)` 를 더했다.
  - `dma_accounts` 에서 그 증권사 행을 읽어 `budgetSyncKey` 가 같은 원문을 돌려준다. 없으면 null, 조회 실패면 reject.
  - 기준점 맞추기는 op 6 **전에** 이것을 부른다(전달 작업을 막은 뒤).
  - 없음 → `BudgetSyncNoMasterError` → 409 `BUDGET_SYNC_NO_MASTER`. 보낸 것 없음.
  - 조회 실패 → `BudgetSyncStoreError` → 기존 503 「바뀐 것 없음」. 보내기 전이라 이 문구가 참이다.
  - 켬 행의 `accountNo` 는 이 마스터 원문으로 쓴다. FK 가 요구하는 문자열이고, WR-08 의 대체값도 이 문자열이다.
- **op 6 뒤 표 쓰기 실패:** 새 하위 형 `BudgetSyncBaselineStoreError extends BudgetSyncStoreError` 를 쓰고 결과 칩(`results`)을 싣는다.
  - 경로는 하위 형을 먼저 본다 → 503 `BUDGET_SYNC_BASELINE_STORE_FAILED` 「서버 예수금은 바뀌었고 동기화는 켜지지 않았습니다 — …」.
  - 감사 줄에 서버별 결과(`KB120:ok` 꼴)를 남긴다.
  - 하위 형이라 `instanceof BudgetSyncStoreError` 로 가르던 기존 자리는 그대로 맞는다.
- 새 DB 마이그레이션은 없다. 기존 표 읽기만 한다.

**한계(레인 B · 후속):**
- server `budgetSyncProxy` 는 relay 409 만 code 그대로 넘긴다.
  - 새 503 `BUDGET_SYNC_BASELINE_STORE_FAILED` 는 server 에서 지금처럼 502 `RELAY_FAILED` 가 된다. 사용자에게 「바뀐 것 없음」 이라는 거짓은 가지 않지만, 「서버 값은 바뀌었다」 는 문장도 화면까지는 안 간다.
  - 409 `BUDGET_SYNC_NO_MASTER` 는 code · 문장 그대로 넘어가지만, 웹에 전용 문구는 없다.
- 둘 다 server · webapp 몫이라 이 레인에서는 고치지 않았다.

### WR-05: 옛 사용자 단위 예수금 경로가 게이트를 통과한 켜진 계좌에 다른 참여 서버를 빼고 op 6 을 보낸다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/dispatcher.ts`, `relay/tests/admin-dispatcher.test.ts`
**커밋:** ed0dcd99
**적용한 수정:**
- `setAccountCost` op 6 이 게이트 허락(`gated: true` — 켜진 계좌)이면, 계좌 단위 경로와 같은 대상으로 보낸다. 대상 = 게이트 집합(붙은 참여 서버 ∪ 끊긴 서버) ∪ 그 사용자 등록 서버.
  - 끊긴 서버는 결과 `offline` 이다.
  - 다른 사용자 등록 서버의 op 6 계좌번호는 그 서버 87 원문으로 쓴다.
- op 6 은 사용자 줄 안에서 계좌 단위 줄(`withAccountLane` 과 같은 키)에도 선다. 계좌 단위 줄을 쥔 쪽은 사용자 줄을 잡지 않으니 교착은 없다.
- 게이트 없음(`gated: false`) · op 7 · `budgetSync` 없음은 지금과 같다.
- server 코드는 바꾸지 않았다.

**판단:** 리뷰가 낸 두 방법 중 「팬아웃」 을 골랐다. 거절(409)을 고르면 이 경로를 아직 부르는 server 옛 경로가 켜진 계좌에서 늘 실패한다. 그리고 거절 사유로 쓸 수 있는 기존 `BudgetSyncBusyReason` 문장은 이 경우에 맞지 않는다.

### WR-06: 이전 epoch 이름표가 메모리에만 있어 relay 재시작이 출처 epoch 전환 사이에 끼면 그 계좌가 「시작 위치 없음」 으로 멈춘다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/journal/writer.ts`, `relay/tests/journal-writer.test.ts`, `relay/tests/helpers/supabase-stub.ts`
**커밋:** d76dbb09
**적용한 수정:**
- 주문 스트림(`fillAccountOf` 가 있는 서술자)만 `readCursor` 에서 이전 확정 epoch 를 DB 로 되살린다. 메모리 표지가 비어 있을 때만 하고, 커서 쌍을 저장 · `position` 내기 전에 한다.
- 조회(`#lookupPreviousEpoch`):
  - 대상: 그 게이트웨이의 체결(E) 행 중 `journal_epoch ≠ 지금 커서 epoch` 이고 최근 `PREVIOUS_EPOCH_LOOKBACK_DAYS`(14)일 안인 행
  - 고르는 행: `gw_time` 이 가장 큰 1행의 epoch
  - 인덱스: trade_date 가 선두인 체결 부분 인덱스(`idx_dma_journal_events_fill_day`)로 그 기간만 훑는다. 매 부팅 전 표를 훑지 않는다.
- 조회 오류 · 예외 · 행 없음이면 null 이다. 종전 동작(「위치 없음」 멈춤)과 같다. warn 1줄을 남기고 reject 하지 않는다 — 커서 적재 · 연결을 막지 않는다.
- 전략 스트림 · 커서 없음은 조회하지 않는다.
- 새 마이그레이션은 없다. 기존 표 읽기 하나뿐이다.

**판단 근거 — 틀린 표지가 null 보다 나쁘다는 조건을 지키는가:**
- 게이트웨이 저널은 한 번에 한 epoch 라, 「지금이 아닌 가장 최근 체결 행의 epoch」 는 지금 바로 앞의 **체결 있던** epoch 다.
- 그 사이 체결 없던 epoch 를 건너뛰어도, 건너뛴 epoch 에는 전달할 체결이 없다. 그래서 꼬리 합산 결과가 같다.
- 그보다 앞 epoch 만 가진 대상은 `#epochSwitchOf` 가 `none` 으로 둔다. 종전처럼 멈추고 조용히 건너뛰지 않는다.
- 14일 넘게 체결이 없던 출처는 표지를 못 찾고 null(종전)이다.

**시험:**
- 커서 E2 · DB E1 → `previousEpoch()` E1 · 조회 조건 전부 · 그 뒤 이 프로세스가 본 전환이 표지를 바꿈
- 오류 · 예외 · 행 없음 → null · 커서 적재 그대로 · warn 2 · 비밀 원문 없음
- 전략 스트림 · 커서 없음 → 조회 0
- `journal-boot` 의 `unknownRequests() == []` 가 이어지도록 Supabase 스텁에 경로를 더했다.

### WR-07: 저절로 멈춤 기록이 지금 모드를 보지 않아 사람 멈춤 뒤 늦게 온 86 이 paused 를 stopped 로 바꾼다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/tests/budget-sync.test.ts`
**커밋:** 79cbdb15
**적용한 수정:**
- `#stop` 의 바탕 행을 지금 행(덮개 → 저장소)으로 바꿨다. 작업이 들고 있던 옛 사본으로 덮지 않는다.
- 지금 행이 paused 면 저절로 멈춤으로 덮지 않는다(info 1줄). 예외는 `allowPaused` 둘이다.
  - 공개 `stopAccount`
  - 기준점 맞추기의 구 서버 (가) 기록 — 사람이 누른 절차라 왜 켜지지 않았는지를 남긴다
- `#sendAdjust` 가 보낼 때 행의 `enabledAt` 을 결과에 싣는다. `#applyResult` 의 멈춤(code 14 · 15 · 1 · 모르는 code)은 지금 행 `enabledAt` 이 그 값과 같을 때만 적용한다. 그 사이 기준점 맞추기로 다시 켠 행은 멈추지 않는다.

**시험:**
- 사람 멈춤 뒤 늦은 code 14 → paused 그대로 · 쓰기 1(멈춤만)
- 다시 켠 행(enabledAt 바뀜)에 늦은 code 15 → on · 쓰기 0
- `stopAccount` 는 paused 도 stopped 로

### WR-08: 합산 계좌번호 대체값이 대상 서버 87 원문이라 문자열이 다르면 0 행으로 조용히 넘어가고 전진이 체결을 건너뛴다

**상태:** fixed: requires human verification
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/tests/budget-sync.test.ts`
**커밋:** d3389824
**적용한 수정:**
- 합산 계좌번호를 한 함수 `#sumAccountNo` 로 모았다. 게이트 ③ · 평소 합산 · epoch 변경 꼬리가 모두 이것을 쓴다.
  1. 그 출처 저널에서 본 원문
  2. 없으면(relay 재시작 뒤 그 계좌 체결을 아직 못 봄) 상태 표 행 문자열
- 행은 `dma_accounts` FK 라 마스터 원문과 같다. WR-04 뒤로는 켬 때 마스터 원문으로 쓴다.
- 켜기 전 사전 확인 ③(`scripts/budget-sync-precheck.sh`)이 「저널 체결 문자열 = 마스터」 를 대조한다.
- 대상 서버 87 원문은 더 쓰지 않는다.

**시험:**
- 기존 「꼬리 합산 계좌번호」 시험은 대상 87 원문 대신 상태 표 행(마스터) 문자열을 기대하게 바꿨다.
- 게이트 ③: 저널을 모르면 마스터 · 저널에서 본 뒤에는 저널 원문.

**판단:**
- 리뷰는 「출처 87 원문 → 마스터」 순서를 제안했다. 이 수정은 「저널 → 마스터」 로 했다. 사전 확인이 대조해 준 문자열이 마스터이고, 출처 87 원문은 그 대조 밖이기 때문이다.
- 「대체값을 쓰는 동안 전진을 보내지 않는」 추가 막기는 넣지 않았다. 대체값이 검증된 문자열이 됐고, 막으면 재시작 뒤 그 계좌 체결이 올 때까지 epoch 변경 · 전진이 멈춰 게이트가 오래 닫힌다.
- 운영 데이터는 조회하지 않았다.

### WR-51: 출처가 missed 인 `partial` 줄을 지우거나 정산을 취소하면, ok 서버에 들어간 증감이 남고 기록만 사라진다

**상태:** fixed: requires human verification
**고친 파일:** `packages/shared/src/settlement.ts`(`strandedPartials`), `server/src/services/settlement-budget.ts`(`partialRevertPlan` · `ReflectPlanItem.only` · `liveServersOf` · `splitPend` 몫 나누기 · `assertRevertable` 추가 항목), `server/src/routes/admin-settlement.ts`(지우기 · 정산 취소), `webapp/src/components/settlement/reflect-box.tsx` · `settlement-client.tsx`(미리 보기), 시험 4개
**커밋:** 43bd396f

**바꾼 것:** 리뷰의 (나), 곧 받은 서버에만 되돌리기를 골랐다.
- 대상 서버: 받은 서버 중 지금 이 계좌에 쓸 수 있는 서버만 `only` 로 보낸다. 쓸 수 있는 서버 = active 등록 · 레지스트리에 있음 · 켜짐.
- 값: 그중 값을 아는 첫 서버의 지금 값 − 그 증감이다. `basis` = 그 서버 · 그 값. 받은 서버 자신의 체결 손익은 그대로 두고 이 거래 몫만 뺀다. 못 받은 서버 값으로 덮지 않는다. 다시 반영 `retryPartial` 의 「받은 서버 한 대」 기준과 같다.
- 막기: 받은 서버 값을 모르면 409 `REVERT_UNREADABLE`, 0 이하가 되면 0 이하 문장이다. 둘 다 지우기 · 취소 전에 막는다.
- 받은 서버가 계좌에서 빠졌으면 되돌릴 곳이 없으므로 되돌림 없이 그대로 지운다.
- 게이트 사전 확인, 보내기 전 흔적 기록(IN-01), `unreverted` 는 보통 경로와 같은 길을 탄다.
- 정산 취소는 그 증감을 가진 줄마다 자기 몫을 적는다.
- 웹 미리 보기는 같은 shared 판정을 쓴다. 받은 서버 값 ≈ 화면 값 + 그 증감에서 그 증감만큼 돌아가는 줄로 보인다(`fromShift`).

**옛 시험:** `admin-settlement-ledger.test.ts:1432` 「되돌릴 것 없음」 을 「받은 서버 KB120 에만 되돌림」 으로 바꿨다.

**추가 시험:**
- 받은 서버 값 모름 → 409
- 받은 서버가 계좌에서 빠짐 → 되돌림 없음
- 사전 확인 뒤 BUSY → `unreverted` 와 흔적
- 정산 취소 세 줄 → 몫 나누기
- shared `strandedPartials`
- 웹 미리 보기

### WR-52: 못 받은 서버가 그 계좌에서 빠지면 `partial` 이 영원히 「미반영」 으로 남는다

**상태:** fixed: requires human verification
**고친 파일:** `server/src/services/settlement-budget.ts`(`normalizePartial` · `retryPend` · `retryPartial`), `server/tests/routes/admin-settlement-ledger.test.ts`
**커밋:** 8ade7005

**바꾼 것:** 다시 반영 때 partial 의 받은 서버와 못 받은 서버를 지금 계좌 서버(`liveServersOf`)로 다시 본다. 빠진 서버를 값 null 이 아니라 소속 여부로 판정한다.
- 못 받은 서버가 하나도 남지 않으면 항목을 지운다. 받을 서버가 없으니 미반영도 없다.
- 일부만 남으면 `missed` 를 남은 서버로 줄여 그 서버에만 보낸다.
- relay 가 `skipped`(꺼짐 · 레지스트리에 없음)로 둔 서버도 못 받은 서버에서 뺀다.
- 값의 출처 후보는 지금 계좌에 남은 받은 서버 중 값을 아는 첫 서버다.

**받은 서버가 모두 빠진 경우의 선택:** 지금 계좌 서버 누구에게도 그 증감이 없으니 「보내지 않음」 과 같다고 봤다.
- 목표값 없는 `failed` 항목으로 바꿔 같은 「다시 반영」 에서 남은 서버에 지금 값 + 증감을 보낸다.
- 게이트에 거절되면 그 「보내지 않음」 기록이 남는다(문구는 「매매 서버에 보내지 못했어요」).
- 그냥 지우면 남은 서버에서 이 거래 몫이 영영 빠진다.
- 빠진 서버에 남은 증감은 이 계좌 밖의 일이라 손대지 않는다.

**시험:**
- 못 받은 서버 removing → 정리, 쓰기 0
- 못 받은 서버 레지스트리 꺼짐 → 정리
- relay `skipped` → 정리
- 받은 서버 removing → 남은 서버에 지금 값 + 1억
- 그 상태에서 BUSY → `failed` · 목표값 null 기록과 `syncBusy`
- 기존 「KB117 · KB118 일부만 받음」 시험은 KB118 을 등록 서버로 둬서 원래 뜻을 유지했다.

### WR-53: 기준점 맞추기가 시트를 연 때의 서버 값을 기준값 대조 없이 모든 서버에 쓴다 — 그 사이 체결 손익이 지워질 수 있다

**레인 B(shared · server · webapp):**

**상태:** fixed: requires human verification(shared · server · webapp 절반. relay 대조는 레인 A)
**고친 파일:** `packages/shared/src/admin.ts`, `server/src/schemas/admin.ts`, `server/src/routes/admin-accounts.ts`, `webapp/src/lib/admin-api.ts`, `webapp/src/components/admin/account-budget-sync.tsx`, 시험 2개, `webapp/e2e/specs/admin-accounts.spec.ts`
**커밋:** 08768611 · fcdf1ed1(e2e 기대값)

**바꾼 것:**
- shared: 합의한 모양대로 `AdminBudgetSyncBaselineBody` · `AdminBudgetSyncBaselineRelayBody` 에 선택 칸 `basis?: { serverKey: string; budgetKrw: number }` 를 더했다.
- server zod: `basis` 를 strict 로 받는다. 서버 키는 `ServerKeySchema`, 값은 0 이상의 안전 정수다.
- server 라우트: `basis` 를 relay 로 그대로 넘기고, 감사 줄에는 basis 서버 키만 남긴다.
- 웹(값 고르기): 서버 값을 골랐을 때만 `{ serverKey, budgetKrw: 실행 단추 값 }` 을 싣는다. 직접 입력은 싣지 않는다.
- 웹(거절): 409 `BUDGET_SYNC_BUSY` 면 기존 거절 문구(「방금 체결이 있어 지금은 맞출 수 없어요 — …」)를 보이고 개요를 다시 읽는다. 다음 누름이 새 값 · 새 basis 로 간다.
- 웹(값이 낡는 것 줄이기): 패널을 열 때 개요를 한 번 다시 읽는다. 단추 값과 basis 는 같은 `servers` 에서 나오므로, 다시 읽은 값이 오면 둘이 함께 바뀐다.
- 「읽은 시각」 줄은 새 문구라 넣지 않았다.
- UI-SPEC 재량 19(갱신 시점)에 「패널 열 때」 가 하나 더해졌다. 리뷰와 오케스트레이터가 요청한 것이다.

**배포 순서 주의:** 지금 relay `BaselineBody` 는 `.strict()` 라 `basis` 를 거부한다(400 → server 502 `RELAY_FAILED`). 레인 A 의 relay 변경(basis 받기 · `basis_changed` → BUSY)을 **server · webapp 보다 먼저** 배포해야 한다.

**시험:** server(basis 를 그대로 넘김 · 감사 줄 · BUSY 그대로 · 바디 400 세 가지), 웹(열 때 다시 읽기 · 다시 읽은 값으로 단추와 basis · 직접 입력은 basis 없음 · BUSY 뒤 다시 읽기), e2e 요청 바디 기대값.

**레인 A(relay):**

**상태:** fixed: requires human verification (relay 쪽만 — shared · server · webapp 쪽은 레인 B)
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/src/admin/admin-api.ts`, `relay/tests/budget-sync.test.ts`, `relay/tests/admin-api.test.ts`
**커밋:** 197a938a
**적용한 수정(합의 계약대로):**
- relay 기준점 경로 바디에 선택 칸 `basis: { serverKey: string; budgetKrw: number }` 를 받는다.
  - zod 는 계좌 단위 PUT 의 `basis` 와 같은 `BasisSchema`(strict · 서버 키 1자 이상 · 0 이상 정수)를 쓴다. 두 경로가 한 스키마를 쓰게 앞으로 옮겼다.
  - shared 타입에 기대지 않고 relay 안에서 타입을 정했다.
- `BudgetSync.baseline` 은 `basis` 가 있으면 시작 모드와 상관없이 op 6 **전에** `#checkBasis` 를 부른다. 그 서버에 op 5 로 새 87 을 받아 예수금이 같아야 한다.
  - 다르면 `basis_changed` → `budgetSyncGateCodeOf` → 409 `BUDGET_SYNC_BUSY` 이고 op 6 은 0건이다.
  - 전달 작업을 막은 뒤(WR-03)라 대조와 op 6 사이에 op 11 이 끼지 않는다.
- `basis` 없음(직접 입력)은 지금과 같다. 경로는 그때 `basis` 키를 넘기지 않는다.

**시험:**
- 옛 값 basis → `basis_changed` · op 6 0 · 쓰기 0
- 같은 값 → 켬 · op 5 대조 2회
- 경로: basis 그대로 전달 · 모양 위반 400 · `basis_changed` 409 BUSY

### IN-02: 기준점 · 계좌 추가 복사의 위치 설정이 대상 저널 미개방 · 같은 epoch 를 보내기 전에 거르지 않는다

**상태:** fixed
**고친 파일:** `relay/src/admin/budget-sync.ts`, `relay/tests/budget-sync.test.ts`
**커밋:** cb4152e3
**적용한 수정:**
- `#sendPositionSet` 이 보내기 전에 그 세대 대상 87 을 본다.
  - `journal_epoch === ""` → 보내지 않고 실패 칩 `{ server, outcome: "failed" }` + warn
  - 출처 쌍 epoch 가 대상 자기 epoch → 보내지 않고 실패 칩 + warn(레지스트리 오설정 의심)
- 그래서 `codeCounts` 에 15 · 16 이 쌓이지 않는다.
- 리뷰가 제안한 `offline` 대신 `failed` 로 했다. 끊긴 서버가 아니라 「그 서버는 지금 위치를 받을 수 없음」 이라서다. 멈춤 · members 판정은 기존 실패와 같다.

### IN-51: 이 phase 로 쓰이지 않게 된 내보내기와 틀린 주석

**상태:** fixed
**고친 파일:** `server/src/services/settlement-budget.ts`, `server/src/routes/admin-accounts.ts`
**커밋:** e487e65a
**바꾼 것:** `reflectDeltas` 를 지웠다. 시험과 소스 어디에서도 쓰지 않음을 grep 으로 확인했다. `fanoutOne` 주석의 정산 문장은 지금 경로(계좌 단위 1회)로 바로잡았다.

### IN-52: 모양이 어긋난 동기화 상태 항목을 버리면 화면이 「확인 전」 이 아니라 「시작 전」 이 된다

**상태:** fixed
**고친 파일:** `packages/shared/src/admin.ts`, `packages/shared/src/settlement.ts`, `server/src/routes/admin.ts`, `webapp/src/components/admin/account-budget-sync.tsx`, 시험 4개
**커밋:** f81de758

**바꾼 것:**
- 새 `mode` 값 대신 덧붙이는 칸 `budgetSyncUnknown: string[]` 을 썼다. 그 union 은 relay 가 쓰기 때문이다.
- server 가 버린 항목의 계좌 키를 응답에 싣는다. 로그에는 기존처럼 수만 남긴다.
- 개요가 그 칸을 그대로 넘긴다.
- 계좌 블록과 목록 칩은 그 계좌를 「확인 전」 으로, 정산은 `sync: "unknown"` 으로 본다.

### IN-53: 정산 다름 줄의 「계좌 메뉴에서 기준점 맞추기 ›」 링크가 메뉴 권한만 가진 trader 에게 403 화면으로 간다

**상태:** fixed
**고친 파일:** `webapp/src/components/settlement/settlement-client.tsx`, `open-pools-card.tsx`, `settle-sheet.tsx`, 시험 2개
**커밋:** b0f43eab
**바꾼 것:**
- 정산 화면이 `useAppRole()` 을 한 번 부른다. 사이드바와 같은 표시용 판정이다.
- admin 일 때만 링크를 붙인다(`canBaseline`). 역할을 모르는 동안에도 링크가 없다.
- 다름 줄 문장은 그대로다. 새 문구를 만들지 않으려고 바꿔 쓰기 대신 감추기를 골랐다.

### IN-54: 시험 설정이 supertest 내부 API(`Test.prototype.serverAddress`)를 덮어쓰고 IPv6 루프백을 전제한다

**상태:** fixed
**고친 파일:** `server/tests/setup.ts`
**커밋:** 96b5acf1
**바꾼 것:**
- 근본 수정(`::1` 로 붙기)은 유지했다. 바인드도 그대로다.
- `serverAddress` 가 함수가 아니면 시험 시작 때 분명한 오류로 멈춘다.
- `os.networkInterfaces()` 에 `::1` 이 없는 환경에서는 패치하지 않고 127.0.0.1 로 붙는다.
- 이 맥에서 요청이 여전히 `[::1]` 로 가는 것을 로그로 확인했다(85건).

### IN-55: 기준점 패널 설명의 서버 수에 끊긴 · 값 모르는 서버도 들어간다

**상태:** fixed
**고친 파일:** `webapp/src/components/admin/account-budget-sync.tsx`, 시험 1개
**커밋:** 8cabb95d
**바꾼 것:**
- 설명 「고른 값으로 N 서버의」 의 N 을 붙어 있는 서버 수로 센다.
- N = 1 이면 「한 서버」 다(`COUNT_WORD` 에 1 「한」 추가).
- 붙어 있는 서버가 없으면 등록 서버 수로 센다. 「0 서버」 를 피하려는 것이다.
- 새 문구 틀은 만들지 않았다(재량 13 낱말 표만 넓힘).

---

_수정: 2026-12-04_
_수정자: Claude (gsd-code-fixer) — 레인 B_
_반복: 1_

## Skipped Issues

### IN-01: 새 epoch 첫 기록 전까지 확정 위치가 null 이라 그 서버가 낀 켜진 계좌의 저장 · 기준점이 「확인 전」 으로 막힌다

**파일:** `relay/src/journal/writer.ts:343-348`
**사유:** 건너뜀 — 싸고 안전한 수정이 아니다.
- 리뷰가 낸 방법 (가)는 「관찰자 로그인 head seq 0 · 옛 epoch 큐 빔 → (새 epoch, 0) 을 확정 쌍으로 인정」 이다. 이것은 「새 epoch 첫 커밋 전에는 확정 위치 null」 불변식을 약하게 만든다.
- 그 불변식은 의도된 것이다(검토 Blocker 2). 옛 epoch 의 큰 seq 가 새 epoch 위치로 찍혀 체결이 「이미 반영」 으로 사라지는 길을 막는다.
- 전제(서버가 epoch 를 연 뒤 첫 기록이 늦게 나오는가)는 gh-trade 서버 동작이라 이 저장소에서 증명할 수 없다.
- 지금 영향은 그동안 저장 · 기준점이 「확인 전」 409 로 막히는 것뿐이다. 안전한 쪽이다.
- 방법 (나) 「gh-trade 에 epoch 시작 때 기록 1건 요청」 이 계약 변경 없이 더 깔끔하다. 필요하면 사람이 gh-trade 인계로 정한다.

**원래 지적:** `beginEpoch` 로 새 epoch 가 되면 `committedPosition()` 은 그 epoch 첫 커밋까지 null 이다. 그래서 게이트 ① 과 기준점 맞추기가 그 서버가 낀 켜진 계좌를 `journal`(409 NOT_READY)로 거절한다.

## 병합 · 후속 메모

- **병합 겹침(레인 B):** `relay/` 밖은 건드리지 않았다. 두 레인이 같은 파일을 고치지 않았다면 겹침은 없다.
- **WR-53 계약:** relay 는 `basis` 가 없어도 받는다. shared · server · webapp 이 먼저 병합되든 나중에 병합되든 동작이 깨지지 않는다.
- **새 relay 응답 code:** 레인 B 문구 · 처리 검토 대상이다.
  - 409 `BUDGET_SYNC_NO_MASTER`
  - 503 `BUDGET_SYNC_BASELINE_STORE_FAILED`
  - `prepareWrite` 거절은 기존 409 두 code(`BUDGET_SYNC_BUSY` · `BUDGET_SYNC_NOT_READY`) 그대로라 server · webapp 변경이 필요 없다.
- **배포:** relay 변경이다. 배포 · push · DB 작업은 하지 않았다.

---

_Fixed: 2026-12-04_
_Fixer: Claude (gsd-code-fixer) — lane A_
_Iteration: 1_
