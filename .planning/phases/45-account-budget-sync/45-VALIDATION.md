---
phase: "45"
slug: "account-budget-sync"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-03"
---

# Phase 45 — Validation Strategy

> 실행 중 피드백 표본을 위한 phase 검증 계약. 원천은 `45-RESEARCH.md` 「Validation Architecture」 다.
> 이 phase 는 REQ-ID 가 없다(`Requirements: TBD`) — 「Requirement」 열은 계약 점(결정 D-NN · 인계 노트 판정 ① ~ ⑬ · relay 규칙 1 ~ 6 · UI-SPEC 표면 ① ~ ⑧)으로 채운다.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest(relay · server · shared · webapp) · Playwright(webapp e2e) · pgTAP(supabase) |
| **Config file** | 각 패키지 기존 설정(새 설정 없음) |
| **Quick run command** | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` |
| **Full suite command** | `workflow.build_command` + 아래 패키지별 명령(동시 세션이면 전체 회귀는 한 세션만) |
| **Estimated runtime** | 파일 단위 약 10 ~ 40초 · 패키지 단위 약 2 ~ 5분(실측 전 — 첫 플랜에서 한 번 돌려 확인) |

패키지별 명령(저장소 루트에서 실행 · server 의 `test` 스크립트는 감시 모드라 반드시 `exec vitest run`):

- relay: `pnpm --filter @gh-radar/relay exec vitest run <파일|폴더> --maxWorkers=2` · 타입 `pnpm --filter @gh-radar/relay run typecheck && pnpm --filter @gh-radar/relay run typecheck:tests`
- shared: `pnpm --filter @gh-radar/shared exec vitest run src/__tests__/<파일> --maxWorkers=2` · 빌드 `pnpm --filter @gh-radar/shared build`(server · webapp 이 dist 를 본다)
- server: `pnpm --filter @gh-radar/server exec vitest run tests/routes/<파일> --maxWorkers=2` · 타입 `pnpm --filter @gh-radar/server run typecheck`(`workflow.build_command` 에 없음)
- webapp: `pnpm --filter @gh-radar/webapp exec vitest run src/components/admin src/components/settlement --maxWorkers=2` · 타입 `pnpm --filter @gh-radar/webapp run typecheck`
- e2e: `pnpm --filter @gh-radar/webapp exec playwright test e2e/specs/admin-accounts.spec.ts e2e/specs/admin-settlement.spec.ts --workers=1`
- pgTAP: `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql`(+ 회귀 `--test supabase/tests/settlement.test.sql` · `--test supabase/tests/dma_journal_apply.test.sql`)

---

## Sampling Rate

- **After every task commit:** 그 태스크 파일 단위 vitest(`--maxWorkers=2`) + 바꾼 컴포넌트 · 새 prop 을 렌더하는 상위 테스트 폴더(lessons 2026-11-12)
- **After every plan wave:** relay 전체 · webapp `src/components/admin src/components/settlement` · server `tests/routes` · shared 전체 + 타입 체크
- **Before `/gsd-verify-work`:** `workflow.build_command` + 패키지 전체 시험 + pgTAP 3건 + e2e 2 spec 녹색
- **Max feedback latency:** 파일 단위 60초 안쪽 — 정해진 예외: 공용 시험 도우미(`relay/tests/helpers/fake-gateway.ts` · `frames.ts` — relay 시험 38개가 import)를 바꾼 태스크(45-01 T2 · 45-06 T3)는 relay 패키지 시험 전체(약 2 ~ 5분 · 검토 Warning 6)

---

## Per-Task Verification Map

> 플래너가 18개 플랜 기준으로 채웠다(2026-12-03 · 검토 1차 반영 — 45-06 · 45-07 · 45-12 를 나눈 45-16 · 45-17 · 45-18 과 새 시험 행 · 검토 2차 반영 — 재시작 뒤 이전 epoch · 켬 쓰기 실패 · 구 서버 규칙 · 부분 반영 NOT_READY 시험). 리서치의 계약 점 20행을 태스크에 붙이고 D-03 · 트레이서 · epoch 변경 · 정산 서버 집합 · 런북 · 켜기 전 확인 · 배포 행을 더했다.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 45-01-T1 | 45-01 | 1 | D-03 생성물 동기화 — 마커 b80f3117 · 지운 파일 0(작업 트리 + `chore(45-01)` 커밋 둘 다 — 검토 pass-2 참고 4) · vtable 12칸 노트 대조 · 「T1 인계」 절(pass-2 Warning 5) | — | N/A | build | `grep -m1 'server-repo-commit' relay/src/generated/StockDMA.fbs` + SLOTS 반복문(플랜 verify) | ✅ | ✅ green |
| 45-01-T2 | 45-01 | 1 | 트레이서 — op 11 조립 → 가짜 게이트웨이 판정 → 86 파싱 → 위치 전진(실 AdminConn) | — | N/A | integration | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync-gateway.test.ts --maxWorkers=2` + relay 시험 전체(`fake-gateway.ts` · `frames.ts` 변경 — 검토 Warning 6) | ❌ W0 → 45-01-T2 가 만든다 | ✅ green |
| 45-01-T3 | 45-01 | 1 | D-01 코덱 — op 11 다섯 칸 왕복 · 범위 가드 · 위치 설정 + 증감 거부 · 86 epoch 칸 있음/없음 · 87 `journal_epoch` null / "" / 값 · `budget_sync` 길이 0 / 2 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run src/dma/__tests__/envelope.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-01-T3 | 45-01 | 1 | D-01 AdminConn — op 11 은 87 대기 없음 · 세대 게터 · 로그 수준 | — | N/A | integration | `pnpm --filter @gh-radar/relay exec vitest run tests/admin-conn.test.ts tests/admin-api.test.ts tests/admin-dispatcher.test.ts tests/admin-launch-plan.test.ts tests/admin-session-sync.test.ts --maxWorkers=2`(`admin-conn.ts` importer 다섯 — 검토 Warning 6) | ✅ | ✅ green |
| 45-02-T1 | 45-02 | 1 | DB 합산 — 범위 경계 · 체결 행만 · 다른 서버 · epoch 제외 · anon/authenticated 권한 0 / 상태 표 CHECK · FK · RLS | — | N/A | pgTAP | `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql` | ❌ W0 → 45-02-T1 | ✅ green |
| 45-03-T1 | 45-03 | 1 | D-14 · D-15 · D-18 상태 9종 판정 · 행 칩 · 개요 통과(budgetSync · offlineServers) | — | N/A | unit | `pnpm --filter @gh-radar/shared exec vitest run src/__tests__/admin.test.ts src/__tests__/admin-overview.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-03-T2 | 45-03 | 1 | D-06 · D-07 — sync_busy · partial · 출처 서버 판정 · 정산 계좌 sync · syncTarget · mismatch | — | N/A | unit | `pnpm --filter @gh-radar/shared exec vitest run src/__tests__/settlement.test.ts src/__tests__/settlement-reflect.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-04-T1 | 45-04 | 2 | D-02 ① 깨움 — 행 0개 배치 · 배치 epoch · 체결 계좌 · 리스너 예외 격리 / 검토 Blocker 2 — `committedPosition()` 한 쌍: 커서 행 → 쌍 · 행 없음 · 빈 epoch → null · `beginEpoch` 뒤 새 epoch 첫 커밋 전(옛 epoch 배치가 커밋돼도) null · 첫 새 epoch 커밋 → 그 epoch 의 seq / 기다림 깨움 — `position` 이벤트는 커서 첫 적재 · 새 epoch 첫 커밋에만 1회 / 검토 pass-2 Warning 1 — `previousEpoch()` 이름표: 첫 새 epoch 커밋의 `committed` 리스너 안에서 이미 이전 epoch · 부팅 커서 epoch 도 이어짐(재시작) · 커밋 없는 epoch 는 건너뜀 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/journal-writer.test.ts tests/journal-boot.test.ts tests/journal-push.test.ts tests/journal-status.test.ts tests/journal-observer.test.ts tests/journal-gateway.test.ts tests/pipelines.test.ts tests/push-notifier.test.ts tests/admin-snapshot-sink.test.ts tests/admin-session-sync.test.ts --maxWorkers=2`(기록기 importer 포함 · 검토 Warning 6) | ✅ | ✅ green |
| 45-04-T2 | 45-04 | 2 | 상태부 — 세대 가드 · 자기 epoch 위치 무시 · 구 서버 · 같은 epoch 멈춤 · 마지막 체결 시각 · states/caughtUp · 저장소 / 검토 Blocker 1 — 두 87 epoch "" · 출처 쌍 null → 멈춤 0 · `store.upsert` 0회 / 검토 Warning 3 — `modeOf` 미적재 · 위치 있음 = unknown · 위치 없음 = off / 검토 Warning 4 — 참여 쌍 0개 → caughtUp true / 검토 pass-2 Warning 3 — 구 서버 규칙 ② (나): 참여 밖 서버가 계좌를 가진 채 구 빌드로 붙으면 멈춤 · 새 빌드면 멈춤 0 · 켜지지 않은 계좌는 무시 · 행 없는 계좌 멈춤은 새 행 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` | ❌ W0 → 45-04-T2 | ✅ green |
| 45-05-T1 | 45-05 | 3 | 판정 ⑨ ~ ⑬ · relay 규칙 2 · 5 · 6 · code 14/15/16/17/8/1 · 1건 비행 · 출처 서버 거르기 · 위치 없음(예수금 0 은 멈춤 아님) / 검토 Blocker 1 — 출처 쌍 null + 대상 첫 87 + committed → op 11 0 · sum 0 · upsert 0 · 형식 밖(비어 있지 않음)만 relay_error / 검토 Blocker 2 — 옛 epoch 이벤트의 lastSeq 로 상한 안 잡음 / 같은 세대 두 번째 87 → 작업 0 / 기다림 깨움 — 출처 쌍 null 로 쉰 뒤 `onSourcePosition` 이 체결 없이 밀린 구간 op 11 1건 / 검토 Warning 7 — `seqRegressionSources` = 기록기 `health().seqRegressions` > 0 서버 수(1 · 0 단언) / 검토 pass-2 Warning 3 — op 11 조립은 `#sendAdjust` 한 곳(구 서버 규칙 ① · acceptance grep == 1) | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` | ✅(45-04 생성) | ✅ green |
| 45-06-T1 | 45-06 | 4 | D-02 ③ epoch 변경 위치 설정 / 검토 Blocker 2 — epoch 바뀜 · 새 epoch 커밋 전 → 꼬리 · 위치 설정 · 평소 op 11 모두 0 · 첫 새 epoch 커밋 뒤 꼬리 → 위치 설정 seq 0 → (0, 그 epoch 확정 seq] · 첫 배치에 체결 없던 계좌도 `position` 신호로 같은 절차 / 검토 pass-2 Warning 1 — relay 재시작 뒤(메모리 빈 BudgetSync · 커서 E1 → `beginEpoch(E2)` · 대상에 E1 위치만) 첫 E2 커밋 → 꼬리 → E2 위치 설정 seq 0 → 평소 · `no_position` 0 · upsert 0 / 두 위치 다 없음 · 이름표 null → `no_position`(code 14 뜻) / 대상이 E2 위치를 가졌다가 잃음 → 되살리지 않고 `no_position` / 계기 규칙(pass-3 Warning 1) — 예수금 0 · E1 위치만 → 평소 깨움 ⑧ 에서 꼬리 sum 0 · E2 위치 설정 seq 0 1건 · 평소 sum 0 · 두 위치 다 없는 예수금 0 대상 → 0건 · 멈춤 0 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-06-T2 | 45-06 | 4 | 2,000 seq / 60초 전진 · 예수금 0 대상 전진(Pattern 6) · `prepareWrite` / 검토 Blocker 2 — 출처 쌍 null 이면 전진 0(옛 seq − 새 위치로 재지 않음) / 계기 규칙(pass-3 Warning 1) — 이전 epoch 위치만 가진 예수금 0 대상은 뒤처짐 전진 0 · `prepareWrite` 가 한 작업에서 E2 위치 설정 seq 0 → 증감 0 전진(쌍 seq) · 꼬리 sum 0 · 뒤 값이 생겨도 E1 꼬리 0 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-06-T3 | 45-06 | 4 | relay 규칙 1 — 세대 변경 · 재접속 · 구 서버 · 17 · 2대 체결 따라옴 · 출처 epoch 변경(45-05 T2 에서 옮김) | — | N/A | integration(fake 2대) | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync-gateway.test.ts tests/budget-sync.test.ts --maxWorkers=2` + relay 시험 전체(`fake-gateway.ts` 변경 — 검토 Warning 6) | ✅(45-01 생성) | ✅ green |
| 45-16-T1 | 45-16 | 5 | D-04 게이트(참여 서버만 · 사유 → 두 code) · D-10 ~ D-12 기준점 · D-21 멈춤 / 검토 Blocker 2 — 출처 쌍 null → 기준점 `journal` 거절 · op 0 · 첫 새 epoch 커밋 뒤 위치 = 그 epoch seq / 검토 Warning 3 — 미적재 · 위치 없음 → 게이트 없음 · 위치 있음 → booting · 참여 밖 서버 저널은 안 봄 · `budgetSyncGateCodeOf` · 기준점 · 멈춤은 미적재면 위치 없어도 booting / epoch 변경 대기(쌍 epoch 위치 없음 · 이전 epoch 위치 있음) → `lagging` · 멈춤 0 / 검토 Warning 4 — 끊긴 서버 members 밖 · 돌아와도 멈춤 0 · caughtUp true(2대) · 나머지 둘 사이 전달 계속(3대) / 검토 pass-2 Warning 1 — 재시작 뒤 epoch 변경 대기도 `lagging` · 멈춤 0 / 검토 pass-2 Warning 2 — 켬 표 쓰기 실패 → `BudgetSyncStoreError` · 켜지지 않음(off · stopped 덮개 그대로 · 이미 on 이던 계좌는 `relay_error` 멈춤) · 다음 committed op 11 0 / 검토 pass-2 Warning 3 — 구 서버가 가진 계좌 baseline → op 6 · op 11 0 · `results: []` · stopped `legacy_server`(서버마다 이유) · 끊긴 서버는 offline 으로 켜짐 · 구 빌드로 돌아오면 멈춤 / 참고 1 — pause 오류 형 셋(NotOn · Store · Busy booting) | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-16-T2 | 45-16 | 5 | D-13 복사(같은 미적재 정책 · 실패면 members 불변 · 새 서버 구 빌드 → 멈춤 + `not_on` — pass-2 Warning 3) · health 식별자 없음 · `storeReady` · `legacyServers` 분모(켜짐 + 87 받음) · `legacyServerKeys` · `epochInvalidSources` 는 기록기 쌍 형식(멈춤 수와 별개) · `laggingPairs` 원천(pass-2 참고 2) · op 11 조립 한 곳 유지 · 2대 기준점 · 멈춤 영속 · 끊긴 서버 복귀(실 TCP) | — | N/A | unit + fake 2대 | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts tests/budget-sync-gateway.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-07-T1 | 45-07 | 6 | D-04 op 6 호출자 — 계좌 단위 쓰기 · 옛 경로 게이트 · op 3 뒤 copyOnAdd · 87 0 복구 `modeOf` on/unknown 이면 op 6 없음(검토 Warning 3 — 같은 정책) · op 7 게이트 없음 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/admin-dispatcher.test.ts tests/admin-api.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-07-T2 | 45-07 | 6 | 결선(45-04 T3 에서 옮김) — committed · position · snapshot 리스너 · 부팅 표 읽기 · 합산 RPC 가 알 수 없는 요청을 남기지 않음 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/journal-boot.test.ts tests/admin-snapshot-sink.test.ts tests/pipelines.test.ts --maxWorkers=2`(supabase-stub importer 셋) | ✅ | ✅ green |
| 45-17-T1 | 45-17 | 7 | relay 경로 4 · 409 두 code(`recent_fill` · `lagging` · `basis_changed` → BUSY / `booting` · `journal` → NOT_READY — 검토 Warning 3) · 표 쓰기 실패 → 503 `BUDGET_SYNC_STORE_FAILED` · pause NOT_ON 409 · booting 409 NOT_READY(pass-2 Warning 2 · 참고 1) · 구 서버 기준점 → 200 `results: []`(pass-2 Warning 3) · account-costs budgetSync · offline · 86 예수금 신선도 | — | N/A | route(실 http) | `pnpm --filter @gh-radar/relay exec vitest run tests/admin-api.test.ts tests/quote-switch.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-17-T2 | 45-17 | 7 | D-16 `/healthz` — 진단 계수(`storeReady` · `legacyServerKeys` 포함) · 계좌 · 사용자 식별자 없음 · 503 판정 불변 · README 「네 대상 서버가 키 목록에 없을 것」 | — | N/A | unit | `pnpm --filter @gh-radar/relay exec vitest run tests/order-api.test.ts tests/admin-api.test.ts tests/journal-observer.test.ts tests/quote-switch.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-08-T1 | 45-08 | 2 | D-04 · D-05 — 계좌 단위 relay 1회 · 409 두 code 그대로(NOT_READY 도 200 fanout 으로 접지 않음 — 검토 Warning 3) · fanout 되접기 · 기준점 · 멈춤 경로 · 기준점 `results: []` 그대로 · relay 503 → 502(pass-2 Warning 2 · 3) | — | N/A | route | `pnpm --filter @gh-radar/server exec vitest run tests/routes/admin-accounts.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-08-T2 | 45-08 | 2 | 개요가 budgetSync · offline 을 넘김(모양 위반 계좌만 버림) | — | N/A | route | `pnpm --filter @gh-radar/server exec vitest run tests/routes/admin.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-09-T1 | 45-09 | 3 | D-06 · D-07 ① ② ③ — sync_busy · sync_not_ready(검토 Warning 3 — `failed` + 목표값으로 접지 않음) · partial · 다시 반영(partial 분리 · syncBusy · syncNotReady) · 검토 pass-2 Warning 4 — partial 다시 반영이 409 NOT_READY → pend 항목 그대로(partial · 목표값 · servers) · `syncNotReady` 만 / BUSY → `syncBusy` 만 / 둘 다 → 두 플래그 · 네 소비처 출처 판정 · 사유 문장 순서(보충 N3) | — | N/A | route | `pnpm --filter @gh-radar/server exec vitest run tests/routes/admin-settlement-ledger.test.ts tests/routes/admin-settlement-settle.test.ts --maxWorkers=2` | ✅ | ✅ green |
| 45-09-T2 | 45-09 | 3 | D-08 — 지우기 · 취소 사전 확인 거절(BUSY 문장 · NOT_READY 보충 N5 · N6) → 409 · 지우기 0 · 쓰기 0 | — | N/A | route | 같음 | ✅ | ✅ green |
| 45-10-T1 | 45-10 | 3 | UI-SPEC ① 블록 — 상태 9종 + 확인 전 · 문구 · 멈춤 | — | N/A | component | `pnpm --filter @gh-radar/webapp exec vitest run src/components/admin/__tests__/account-budget-sync.test.tsx --maxWorkers=2` | ❌ W0 → 45-10-T1 | ✅ green |
| 45-10-T2 | 45-10 | 3 | UI-SPEC ② 패널 — 미리 선택 · 직접 입력 · 장중 줄 · 거절(BUSY · 보충 N2) · 일부 실패 · 결과 0건(옛 빌드 서버 — 패널 닫고 블록 다시 읽기 · pass-2 Warning 3) · 켬 쓰기 실패(502 → 전체 실패 줄 · pass-2 Warning 2) · radiogroup | — | N/A | component | `pnpm --filter @gh-radar/webapp exec vitest run src/components/admin --maxWorkers=2` | ✅ | ✅ green |
| 45-11-T1 | 45-11 | 4 | UI-SPEC ③ 저장 거절(BUSY · 보충 N1) · D-15 불일치 줄 숨김 · 블록 배치 | — | N/A | component | `pnpm --filter @gh-radar/webapp exec vitest run src/components/admin --maxWorkers=2` | ✅ | ✅ green |
| 45-11-T2 | 45-11 | 4 | UI-SPEC ④ 목록 행 칩 · 시트 열 때 재조회 | — | N/A | component | 같음 | ✅ | ✅ green |
| 45-12-T1 | 45-12 | 4 | UI-SPEC ⑤ 다름 줄 링크(D-17) | — | N/A | component | `pnpm --filter @gh-radar/webapp exec vitest run src/components/settlement --maxWorkers=2` | ✅ | ✅ green |
| 45-12-T2 | 45-12 | 4 | UI-SPEC ⑥ 체결 중 · 체결 기록 확인 전(보충 N3) 미반영 · 안내 줄 · 다시 반영 거절(BUSY · 보충 N4 · 둘 다 참이면 BUSY 한 줄 — pass-2 Warning 4) | — | N/A | component | 같음 | ✅ | ✅ green |
| 45-18-T1 | 45-18 | 4 | UI-SPEC ⑦ 장중 줄 자리별(D-19) · ⑧ 지우기 · 취소 거절 표시(BUSY · 보충 N5 · N6) — 45-12 T3 에서 옮김 | — | N/A | component | `pnpm --filter @gh-radar/webapp exec vitest run src/components/settlement --maxWorkers=2` | ✅ | ✅ green |
| 45-13-T1 | 45-13 | 5 | e2e — 계좌 시트 블록 · 기준점 패널 · 저장 거절 · 목록 칩 · 폰 390 | — | N/A | e2e | `pnpm --filter @gh-radar/webapp exec playwright test e2e/specs/admin-accounts.spec.ts --workers=1` | ✅(spec 추가) | ✅ green |
| 45-13-T2 | 45-13 | 5 | e2e — 정산 체결 중 미반영 · 다시 반영 거절 | — | N/A | e2e | `pnpm --filter @gh-radar/webapp exec playwright test e2e/specs/admin-settlement.spec.ts --workers=1` | ✅(spec 추가) | ✅ green |
| 45-13-T3 | 45-13 | 5 | 첫날 런북 · UAT 대본(장중 묶음 / 20:00 뒤 relay 재시작 묶음 — 검토 Warning 8) · 켜기 전 확인 스크립트(커서 행 있음 포함) · 운영 규칙(D-20 · Pitfall 9) | — | N/A | doc | `bash -n scripts/budget-sync-precheck.sh` + 런북 절 grep + 「relay 재시작」 줄마다 「20:00 뒤」 | ❌ → 45-13-T3 | ✅ green |
| 45-14-T1 | 45-14 | 8 | D-20 켜기 전 확인(운영 읽기 · 사용자 확인 · 네 서버 커서 행) | — | N/A | manual | `bash scripts/budget-sync-precheck.sh`(메인 세션) | — | ✅ green(메인 세션 체크포인트) |
| 45-15-T1 | 45-15 | 9 | 배포 전 게이트 — 전체 회귀 · 생성물 · 마이그레이션 불변 · 커밋 범위 | — | N/A | build + 전체 | 플랜 verify(PREDEPLOY45-OK) | ✅ | ✅ green(메인 세션 체크포인트) |
| 45-15-T2 | 45-15 | 9 | [BLOCKING] 인덱스 · db push · 원격 스키마 · RPC 지연 · relay · server · push | — | N/A | deploy | 메인 세션 체크포인트(SCHEMA-PUSHED · REMOTE-SCHEMA-OK · SERVER-LIVE) | — | ✅ green(메인 세션 체크포인트) |
| 45-15-T3 | 45-15 | 9 | 라이브 UAT(장중: 0 아닌 증감이 나가고 따라옴 · backstop 10 / 20:00 뒤: relay 재시작 뒤 멈춤 영속 — 검토 Warning 8) · 인계 노트 done · gh-trade 알림 | — | N/A | manual | 메인 세션 체크포인트(UAT45-CLOSED) | — | ✅ green — 장중 묶음 가-1 · 가-2 · 가-3 · 가-6 통과 · 가-4 · 가-5 · 나 묶음(relay 재시작 뒤 멈춤 영속)은 사용자 결정으로 운영 생략(근거는 45-16-T2 「멈춤 영속」 자동 시험) · 인계 노트 done · gh-trade 알림 |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] `relay/tests/budget-sync.test.ts` — 45-04-T2 가 만든다(45-05 · 45-06 · 45-16 이 넓힌다)
- [x] `relay/tests/budget-sync-gateway.test.ts` — 45-01-T2 트레이서가 만든다(45-06-T3 · 45-16-T2 가 넓힌다)
- [x] `relay/tests/helpers/fake-gateway.ts` · `frames.ts` 확장 — 45-01-T2
- [x] `supabase/tests/budget_sync.test.sql` — 45-02-T1
- [x] `webapp/src/components/admin/__tests__/account-budget-sync.test.tsx` — 45-10-T1
- [x] pgTAP 이미지 pull(`docker pull public.ecr.aws/supabase/postgres:17.6.1.104`) — 45-02-T1 첫 단계(실행자가 직접)

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| 폰 360 · 390 폭에서 블록 · 패널 줄바꿈 | UI-SPEC 반응형 계약(backstop 항목) | 시각 판정 | 운영 주소에서 계좌 시트를 열어 줄바꿈 · 잘림 · 겹침 확인 |
| 켜기 전 확인 — KYOBO112 12/2 「수수료 · 세금 · 손익 0」 묶음 원인 · 네 서버 예수금 설정 · epoch 형식 · 계좌번호 문자열 일치 | D-20 | 운영 DB · 서버 값 확인 | 리서치 「사실 14」 의 읽기 전용 SQL 3개 + 어드민 계좌 메뉴 |
| 라이브 — 기준점 맞추기 → 한쪽 체결 → 다른 쪽 예수금이 따라옴 · 멈춤 · relay 재시작 뒤 유지 | D-20 · D-21 · 인계 노트 「확인 방법」 | gh-trade 서버 4대 새 빌드 배포 뒤에만 가능 | KB · 교보 대상 계좌 전부 · 장 마감 뒤 켜고 다음 장에서 확인 |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 60s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-12-04 — 배포 전 게이트(PREDEPLOY45-OK · shared 1,552 · relay 2,278 · server 1,281 · webapp 6,770 · pgTAP 3종 · e2e 18)가 모든 자동 명령 행을 녹색으로 돌렸고, 그 뒤 phase 코드 변경 없음(2c4b9644..HEAD 의 코드 변경은 옆 세션 c269bbd1 정산 사람 카드뿐)

## Validation Audit 2026-12-04

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |
