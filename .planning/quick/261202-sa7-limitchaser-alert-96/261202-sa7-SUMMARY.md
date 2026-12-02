---
phase: quick-261202-sa7
plan: 01
subsystem: relay
tags: [relay, dma, envelope, log-level, gh-trade-inbox]
status: complete
requires: []
provides:
  - "OUT_OF_SCOPE_INBOUND_MSG_TYPES 에 96 LimitChaserAlert (debug 드롭)"
affects: [relay]
tech-stack:
  added: []
  patterns: ["범위 밖 응답 번호는 OUT_OF_SCOPE_INBOUND_MSG_TYPES + 「하지 않는 것」 주석 동시 갱신 (quick-260910-jce 처방)"]
key-files:
  created: []
  modified:
    - relay/src/dma/msg-type.ts
    - relay/src/dma/__tests__/envelope.test.ts
decisions:
  - "96 LimitChaserAlert 는 INBOUND 승격 없이 범위 밖 debug 드롭 — 웹은 96 을 쓸 계획 없음(상따 임박 표시는 gh-trade 클라 전용)"
metrics:
  completed: 2026-12-02
  tasks: 1
  files: 2
actuals:
  tokens: 1500
  tasks: 1
  commits: 1
plan_head_before: 3da72548
plan_head_after: 627117d7
---

# Quick 261202-sa7: 96 LimitChaserAlert 범위 밖 debug 드롭 Summary

gh-trade Phase 52 의 S→C Broadcast 96 `LimitChaserAlert` 를 relay 가 「범위 밖인 줄 알고 받는」 응답 번호로 등록해, 상따 전략 사용자 세션에 0.5초마다 오는 프레임이 `unknown-msg-type` WARNING 대신 `out-of-scope-msg-type` debug 1줄로만 남게 했다. 드롭 동작 자체는 그대로다.

## 변경

- `relay/src/dma/msg-type.ts`
  - 「하지 않는 것」 정본 목록(★ 문단 앞)에 96 불릿 — 관찰자 연결에는 안 오지만 relay 는 lc.set · vi.set 을 사용자 세션으로 보내므로 실제로 받는다는 점 명시
  - `OUT_OF_SCOPE_INBOUND_MSG_TYPES` doc: 「응답 대역 7종뿐」, `LimitChaserAlert` = 96 불릿 추가
  - Set 리터럴 `68, 70, 74, 75, 81, 82, 96`
- `relay/src/dma/__tests__/envelope.test.ts`
  - ⑤-a96 신규: `buildBareEnvelope(96)` → null · 드롭 카운터 1 · warn 0 · debug 1 (reason `out-of-scope-msg-type`, msgTypeHint 96)
  - ⑤-a4: 7종 · 기대 배열 끝에 96 · 설명 주석 1줄

`envelope.ts` · 파서 · hub · webapp 은 손대지 않았다.

## 검증

| 단계 | 명령 | 결과 |
|------|------|------|
| RED | `pnpm -C relay exec vitest run src/dma/__tests__/envelope.test.ts --maxWorkers=2` (테스트만 수정) | 2 failed (⑤-a96 · ⑤-a4) / 294 passed |
| GREEN | `test "$(grep -c 'LimitChaserAlert' relay/src/dma/msg-type.ts)" -ge 2` | 통과 (2회) |
| GREEN | `pnpm -C relay run typecheck` | 0 에러 |
| GREEN | `pnpm -C relay exec vitest run src/dma/__tests__/envelope.test.ts --maxWorkers=2` | 296 passed (296) — ⑤(99 warn) · ⑤-a3(30 warn) 그대로 통과 |
| 범위 | `git show --stat HEAD` | 두 파일만 (23+ / 4-) |

must_haves T-1 ~ T-4 충족. 집합 사용처는 `envelope.ts` 와 이 테스트뿐임을 grep 으로 확인.

## 배포 · 인박스 답

1. **배포는 relay 만** — 웹 변경 없음. gh-trade 배포와 순서 무관(먼저 배포해도 96 이 안 오면 아무 일 없고, 나중이면 그 사이 WARNING 만 쌓인다).
2. **인박스 질문 답:** 웹에서 96 을 쓸 계획 없음 — relay 는 사용자 세션으로 오는 96 을 debug 드롭한다.

## 커밋

- `627117d7` fix(relay): 96 LimitChaserAlert 를 범위 밖 debug 드롭으로 (quick-261202-sa7)

## Deviations from Plan

None - plan executed exactly as written. (플랜 action 의 「커밋하지 않는다」 는 오케스트레이터 제약 「두 파일만 경로 지정 커밋」 이 우선해 커밋함. push · 배포 없음.)

## Self-Check: PASSED

- FOUND: relay/src/dma/msg-type.ts · relay/src/dma/__tests__/envelope.test.ts
- FOUND: 627117d7 (HEAD 조상)
