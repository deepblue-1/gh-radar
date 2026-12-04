---
phase: 45-account-budget-sync
plan: 15
subsystem: ops
tags: [deploy, enable, uat, inbox, gh-trade]
requires: [45-14, 45-02, 45-07, 45-09, 45-13, 45-16, 45-17, 45-18]
provides:
  - 원격 스키마(상태 표 · 합산 RPC · 합산 부분 인덱스) · relay · server · webapp 운영 배포 2c4b9644
  - 동기화 켠 계좌 4개(KB …7101 · …2101 · 교보 …8101 · …3302)
  - 인계 노트 261203-budget-sync-op11 닫음 · gh-trade 알림 노트 261204-budget-sync-relay-cadence
affects: []
key-files:
  created:
    - supabase/migrations/20261204010000_budget_sync_index.sql
  modified:
    - .planning/phases/45-account-budget-sync/45-ENABLE-RUNBOOK.md
    - docs/inbox/from-gh-trade/261203-budget-sync-op11.md
    - server/tests/setup.ts
    - server/tests/routes/news.test.ts
    - .planning/WINDOWS.md
key-decisions:
  - "UAT 멈춤 시험(가-4 · 가-5)과 20:00 뒤 relay 재시작 생존(나-1 ~ 나-3)은 사용자 결정으로 생략(2026-12-04) — 근거는 자동 시험뿐"
  - "…3302(D-20 에서 KYOBO112 비용률 미설정으로 본 계좌)도 사용자가 켬 — 첫날 켠 계좌 4개"
  - "배포 전 게이트를 멈추던 server 라우트 시험 흔들림은 원인(supertest 연결 주소 ↔ 다른 프로그램의 127.0.0.1 포트)을 고쳐 해결(사용자 지시)"
duration: 12-04 새벽 배포 전 게이트 · 배포 → 02:40 켜기 → 첫 장중 확인
completed: 2026-12-04
---

# Phase 45 Plan 15: 배포 · 켜기 · 라이브 UAT · 인계 노트 Summary

**DB → relay → server → webapp 순서로 `2c4b9644` 를 운영에 올렸고, 사용자가 계좌 4개를 켠 뒤 첫 장중에 한 서버 체결의 증감이 다른 서버 예수금으로 원 단위까지 따라가는 것이 relay 상태 · gh-trade 서버 로그 · users.toml 로 확인됐다.**

## 한 일

- **Task 1 배포 전 게이트:** shared 1,552 · relay 2,278 · server 1,281 · webapp 6,770 · pgTAP 3종 · e2e 18 통과(`PREDEPLOY45-OK`). 게이트를 멈추던 server 라우트 시험 흔들림 두 원인을 고쳤다 — supertest 연결 주소를 `[::1]` 로(`0412d43b` · 4회 연속 1,281/1,281) · 뉴스 커서 시험 시계 고정(`24ef7f6c`). 합산 부분 인덱스 마이그레이션 `20261204010000_budget_sync_index.sql`(`2c4b9644`).
- **Task 2 배포(장 마감 뒤 · 메인 세션 · 샌드박스 밖):** `supabase db push` 두 버전(SCHEMA-PUSHED · REMOTE-SCHEMA-OK 01:55) · 합산 RPC 38,373행 89 ~ 96ms · relay `2c4b9644`(`legacyServerKeys []` · `accountsOn 0`) · server SERVER-LIVE 스모크 15/15 · `git push origin 2c4b9644:master`(130커밋) → Vercel Production Ready. 옆 세션 커밋 `c269bbd1` 은 밀지 않았다.
- **Task 3 켜기:** 사용자가 12-04 02:40 KST 에 4개 계좌를 「기준점 맞추기」 로 켰다(상태 표 모두 `on` · 멈춤 이유 0 · `accountsOn 4`). 켜지 않은 계좌 없음.
- **UAT:** 가-1 통과 — 10:26 relay `codeCounts {"0": 365}` · `laggingPairs 0` · 켠 계좌 체결 604건 모두 상대 서버 위치 안 / gh-trade 회신(gh-trade `64015f7c`): 「동기화 반영」 KB120 2 · KB117 305 · KYOBO119 5 · KYOBO112 36건 · 거부 · 덮어씀 · 1원 고정 · 증감 버림 0 · 다섯 방향 보낸 합 = 받은 합(원 단위) · 같은 계좌 두 서버 `budget_krw` 같음. 가-2 · 가-3 · 가-6(폰 화면)은 사용자 확인 통과. 가-4 · 가-5 · 나-1 ~ 나-3 은 사용자 결정으로 생략. `UAT 완료 2026-12-04`.
- **인계:** 받은 노트 `261203-budget-sync-op11` `status: done` · `done_commit: 2c4b9644`(`71c10187` — 그 경로만). gh-trade 알림 노트 `../gh-trade/docs/inbox/from-gh-radar/261204-budget-sync-relay-cadence.md` — 운영 상태 · 확정 호출 양(조용함 10초 · 「증감 0 + 전진」 2,000 seq / 60초 잠정 · (대상, 계좌, 출처)당 비행 1건 · code 17 즉시 재합산 1회) · 새 계기(쓰기 직전 밀기 · 출처 쪽 짝) · 게이트 · 구 서버 규칙 · 추가 복사 게이트 · `registered` 상한 16. gh-trade 세션이 확인 회신 뒤 done 커밋.
- WINDOWS 장부 18 · 19(폰 눈 확인 미실행)를 사용자 확인으로 fixed(open 3).

## Deviations

- 인계 노트를 UAT 끝나기 전(가-1 relay 근거 단계)에 닫았다 — 사용자 「인계노트 남은거 처리해줘」. 뒤이은 gh-trade 회신으로 가-1 이 통과돼 결과는 같다.
- UAT 대본 중 멈춤 · 재시작 생존 5항목을 운영에서 돌리지 않았다(사용자 결정). 런북 결과 칸에 「미실행 — 사용자 결정으로 생략」 으로 남겼다.
- 배포 전 게이트에서 server 시험 수정 2건이 플랜 밖으로 들어갔다(사용자 지시 「게이트 시험 2건에서 멈추는 것도 수정」).

## Self-Check: PASSED

- `PREDEPLOY45-OK` · `DEPLOY45-RECORDED` · `UAT45-CLOSED`
- 커밋: 24ef7f6c · 0412d43b · 2c4b9644 · b5076ccf · 71c10187 · de8afa95 · d2273391
