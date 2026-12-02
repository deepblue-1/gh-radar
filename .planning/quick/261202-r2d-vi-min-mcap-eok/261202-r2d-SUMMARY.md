---
phase: quick-261202-r2d
plan: 01
subsystem: relay · shared · webapp (VI 자동주문)
tags: [vi, flatbuffers, relay, webapp, min_mcap_eok]
status: complete
requires:
  - gh-trade a1dd879a (SetVITrigger min_mcap_eok append)
provides:
  - VI_DEFAULT_MIN_MCAP_EOK · MAX_VI_MIN_MCAP_EOK · RelayViTrigger.minMcapEok(필수) · RelayViSetMsg.minMcapEok(선택)
  - relay SetVITrigger(11) 송신 3곳 · 61 파서 · zod 의 시총 하한
  - 작업대 VI 보조 줄 vi-mcap-row · 시작 확인 창 「시총 하한」 · My page VI 요약 시총 조각
affects:
  - relay/src/generated (gh-trade master dcf612e0 동기화 — 96 LimitChaserAlert 생성 코드 포함, 미사용)
tech-stack:
  added: []
  patterns:
    - "생략 = 슬롯 캐시값 유지 → 없으면 기본값 (fanout 한 곳에서만 채움)"
    - "상한 정본 상수 하나를 zod · envelope · UI 세 층이 같이 본다"
key-files:
  created:
    - relay/src/generated/stock-dma/limit-chaser-alert.ts
    - relay/src/generated/stock-dma/limit-chaser-alert-meter.ts
    - relay/src/generated/stock-dma/limit-chaser-alert-row.ts
  modified:
    - packages/shared/src/relay.ts
    - packages/shared/src/index.ts
    - relay/src/dma/envelope.ts
    - relay/src/ws/protocol.ts
    - relay/src/ws/fanout.ts
    - relay/src/dma/strategy-sweeper.ts
    - webapp/src/components/trading/workbench/vi-settings-rows.tsx
    - webapp/src/components/trading/strategy-status-card.tsx
decisions:
  - "생성물은 gh-trade master 전체 동기화(옵션 b) — SYNC MARKER 가 사실대로 남도록. 96 생성 코드는 들어왔으나 relay 화이트리스트 · 파서 · hub 에는 넣지 않음"
  - "RelayViTrigger.minMcapEok 를 필수로 두어 송신 경로(vi.set · 계좌 끄기 · 스위퍼)를 컴파일러가 강제"
  - "vi.set 생략 시 hub 슬롯 캐시 → 200 순으로 채움(구 탭 저장이 사용자 0 · 500 을 200 으로 되돌리지 않게)"
metrics:
  duration: "약 50분"
  completed: 2026-12-02
actuals:
  tokens: 24700
  tasks: 2
  commits: 2
plan_head_before: dab6c22aebda78b1557e7b25b74038fa834191e8
plan_head_after: 2b5c00ab6b0d1f568c1a3cf686fda9b0c821a412
---

# Quick 261202-r2d: VI 슬롯 시총 하한(min_mcap_eok) Summary

gh-trade 가 SetVITrigger(11 · 61) 말미에 붙인 `min_mcap_eok`(억 원 · 0 = 끔 · 부재 = 200)를 relay 계약(필수 필드)으로 받아 세 송신 경로가 사용자 값을 보존하게 했다. 작업대 VI 보조 줄 · 시작 확인 창 · My page 요약에서 이 값을 보고 고칠 수 있다.

## 커밋

| 태스크 | 커밋 | 내용 |
|---|---|---|
| 1 | `ee7d2663` | 생성물 재동기화 · shared 계약 · envelope 조립/파서 · zod · 송신 3곳 · relay 테스트 |
| 2 | `2b5c00ab` | 작업대 보조 줄 · 확인 창 「시총 하한」 · My page 요약 · webapp 테스트/e2e 픽스처 |

## 무엇을 했나

**Task 1 — relay 계약**
- 생성물: `RELAY=/Users/alex/repos/gh-radar/relay ./scripts/sync-relay-schema.sh`(gh-trade master `f5b6eb78` · fbs 마지막 커밋 `dcf612e0`). 마커가 `63e7632a` → `dcf612e0` 으로 바뀌었다.
  - diff 모양을 확인했다. 들어온 것은 SetVITrigger `min_mcap_eok`(vtable 18 · 기본 200), RateCrossAlert `list_shares`(a40e94f1), 96 `LimitChaserAlert*` 테이블 3개 · Envelope 슬롯 `limit_chaser_alert`(116) · MsgType enum 96 이다.
  - 기존 필드 변경 · 삭제 · 번호 재배치는 없었다.
- shared: `VI_DEFAULT_MIN_MCAP_EOK = 200` 과 `MAX_VI_MIN_MCAP_EOK = 1_000_000`(억 원 = 100조) 을 두고 export 했다.
  - `RelayViTrigger.minMcapEok` 는 필수, `RelayViSetMsg.minMcapEok` 는 선택이다.
  - docblock 을 6필드로 고쳤다(msg-type.ts L138 주석 포함).
- envelope: `buildSetVITriggerReq` 에 「0 이상 정수 · MAX 이하」 검사를 넣었다(`BAD_MIN_MCAP`). `addMinMcapEok` 는 늘 호출한다. `parseViTrigger` 등록본은 `minMcapEok: t.minMcapEok()` 를 읽는다.
- zod: `minMcapEok: z.number().int().min(0).max(MAX_VI_MIN_MCAP_EOK).optional()`. 기본값은 두지 않았다.
- 송신 3곳
  - `fanout.ts` vi.set 은 `msg.minMcapEok ?? hub.getViSlot(...)?.minMcapEok ?? VI_DEFAULT_MIN_MCAP_EOK` 다.
  - 계좌 끄기는 캐시값을 그대로 싣는다.
  - `strategy-sweeper.ts` run:false 는 에코값 `cfg.minMcapEok` 를 싣는다.
- 테스트 헬퍼: `frames.ts` 의 FakeViTriggerInput.minMcapEok 는 주어졌을 때만 싣는다. `fake-gateway.ts` 의 readViSetRequest 가 minMcapEok 를 돌려주고, 자동 에코 두 곳도 이 값을 전달한다.

**Task 2 — webapp**
- `vi-settings-rows.tsx`
  - ViRowForm.minMcapEok 를 더했다(기본 200 · 서버값 · 더티 · 공란 잠금 · 상한 고정 · 페이로드에 늘 싣기).
  - `vi-settings-row` 의 다음 형제로 `vi-mcap-row` 를 둔다. 값이 0 이면 `vi-mcap-off` 「 · 꺼짐」 을 보인다. globals.css 에 경고 토큰이 없어 `--destructive` 를 썼다.
  - 시작 확인 창에 「시총 하한」 줄을 넣었다(`—` · `끔 (시총 무관)` · `N억 이상`).
- `strategy-status-card.tsx` viSummaryText 끝에 ` · 시총 {값}억↑` 또는 ` · 시총 무관` 을 붙인다.
- 픽스처: `priceType 'U'` 를 가진 VI cfg 리터럴 14곳(webapp 단위 8 · e2e 6)에 `minMcapEok: 200` 을 넣었다. 요약 문구 기대값도 갱신했다(strategy-status-card 10 · me-client 2 · me.spec 3).

## 검증 (실행한 명령과 결과)

| 명령 | 결과 |
|---|---|
| `sync-relay-schema.sh --check` (최초) | 「신규/변경 예정 8 개」 — 96 포함이라 멈추고 보고 → 코디네이터가 옵션 (b) 결정 |
| `RELAY=… ./scripts/sync-relay-schema.sh` | OK · 87 개 생성 · 대조 통과. diff 모양 점검 통과(위 허용 집합만) |
| `pnpm --filter @gh-radar/shared build` | 성공 (exit 0) |
| `pnpm -C relay run typecheck` | 0 에러 (exit 0) |
| `pnpm -C relay run typecheck:tests \| grep 'error TS' \| grep -v admin-dispatcher` | 0 줄 (기준선의 admin-dispatcher 1건만 남음) |
| `pnpm -C relay exec vitest run --maxWorkers=2` 플랜 지정 10파일 (envelope · protocol · fanout · strategy-sweeper · strategy-hub · fanout-multi-session · hub-multi-session · order-server-resync · admin-session-sync · fake-gateway) | 10 files · 743 tests 통과 |
| `pnpm -C webapp run typecheck` (tsc + e2e) | 0 에러 (exit 0) |
| `pnpm -C webapp exec vitest run --maxWorkers=2` 플랜 지정 8파일 | 8 files · 624 tests 통과 |
| `pnpm -C webapp exec playwright test e2e/specs/me.spec.ts --workers=1 -g "P32-vi-me\|P32-disable"` | 3 passed (setup + 2) |
| `pnpm -C webapp exec playwright test e2e/specs/trading-workbench.spec.ts --workers=1 -g "21. VI 값 변경"` (추가 — 픽스처를 고친 기대값 확인) | 2 passed (setup + 1) |
| `head -7 relay/src/generated/StockDMA.fbs` | `server-repo-commit: dcf612e0` · `synced-date: 2026-12-02` 확인 |
| (추가 · 96 무시 확인) `pnpm -C relay exec vitest run --maxWorkers=2` 생성 enum · envelope 을 쓰는 나머지 12파일 (codec · rate-cross · subscribe-pacer · name-refresh · ws-order · gateway-symbols · session-manager · journal-codec · session-routing · hub · account-state · session) | 12 files · 346 tests 통과 — 96 enum · Envelope 57슬롯 추가 뒤에도 화이트리스트 · 드리프트 검사 깨짐 없음 |
| (추가) `RelayViTrigger` 를 쓰는 패키지 grep | relay · webapp · shared 밖 사용처 없음 |
| (추가) `playwright test e2e/specs/trading-workbench.spec.ts --workers=1 -g "15.\|20. ~ 23. VI\|P32-vi 작업대\|27. VI\|28. 폰 밴드\|28b. 와이드"` | 10 passed (setup + 9) — 폰 · 와이드 폭 잘림 0 포함 |
| (추가) `playwright test e2e/specs/a11y.spec.ts --workers=1 -g "/trading — 위반 0\|/trading VI — 위반 0"` | 3 passed (setup + 2) — 새 입력 · 꺼짐 글자 axe 위반 0 |
| (추가) `playwright test sidebar-tree.spec.ts:275 · :610 + me.spec VI 2건 --workers=1` | 5 passed (setup + 4) |
| (참고) `sidebar-tree.spec.ts:204` 「1. 매핑 있음 …」 | **실패 · 범위 밖** — 링크 순서 기대값에 「정산」 이 없다(VI 와 무관 · `deferred-items.md` 에 기록) |
| `git diff --stat dab6c22a..HEAD -- server supabase` | 변경 없음 |

게이트웨이 바이트 단언:
- envelope: 조립기 0 · 500 · MAX 되읽기, 61 0 · 500 · 부재 → 200, -1 · 1.5 · MAX+1 · NaN → BAD_MIN_MCAP.
- fanout: 명시 0 → 0, 캐시 500 슬롯 생략 → 500, 캐시 없는 슬롯 생략 → 200. 계좌 끄기는 에코 0 → run:false 0.
- sweeper: 에코 0 → 0, 500 → 500.

## 알려진 동작 (버그 아님 · 고치지 않음)

1. **gh-trade 서버 배포 전에는 0 · 500 이 200 으로 돌아온다.**
   - 원인: 구 서버의 61 에는 `min_mcap_eok` 필드가 없고, 파서는 부재를 200 으로 읽는다.
   - 증상: 저장해도 에코 뒤 작업대 폼 · My page 요약이 200 으로 돌아온다. 서버 배포 뒤에는 저장값이 그대로 왕복한다.
2. **상한 밖 값이 에코로 들어오면 run:false 도 조립기에서 던진다.**
   - `MAX_VI_MIN_MCAP_EOK` 초과 값이 에코로 들어온 경우, 계좌 끄기 · 스위퍼의 run:false 도 `BAD_MIN_MCAP` 로 막혀 그 VI 가 멈추지 않는다.
   - 금액 상한(`BAD_ORDER_AMOUNT`)과 같은 동작이다. 서버 기본 200 · 사용자 입력 상한 고정이라 현실에서 나올 일은 거의 없다.
3. **200 은 와이어에서 생략된다.** 생성 `addMinMcapEok` 는 값이 기본값(200)이면 슬롯을 쓰지 않는다. 서버는 부재와 200 을 똑같이 200 으로 읽으므로 정상이다. 바이트 단언은 0 · 500 으로 했다.
4. **96 생성 코드는 들어왔지만 쓰지 않는다.**
   - 전체 동기화로 `LimitChaserAlert*` 생성 파일 3개와 Envelope 접근자 · enum 96 이 함께 들어왔다.
   - relay `msg-type.ts` 화이트리스트 · envelope 파서 · subscription-hub 에는 넣지 않았다. relay 는 종전대로 96 을 무시한다.
   - 96 처리는 별도 인박스 노트 `docs/inbox/from-gh-trade/261202-limitchaser-alert-96.md` 몫이다.

## 배포 순서

relay 먼저(deploy-relay.sh) → 그 다음 push(webapp 프로덕션). DB 변경은 없다. 이 executor 는 배포하지 않았다.

순서가 뒤집히면 이렇게 된다.
- 구 relay 의 `RelayViSetSchema` 는 `.strict()` 가 아니다(zod 기본 strip). 새 webapp 이 보내는 `minMcapEok` 키를 조용히 버리고 통과시킨다.
- 구 relay 의 조립기는 이 필드를 모른다. 그래서 사용자가 0 · 500 을 저장해도 서버에는 200 이 저장된다(gh-trade 서버가 이미 배포된 경우).

## Deviations from Plan

**1. [코디네이터 결정] 생성물 동기화 범위**
- **발견:** Task 1 ①. gh-trade master 에 a1dd879a 뒤로 96 LimitChaserAlert(06d22451 · dcf612e0)가 들어와 있어, 플랜의 멈춤 조건(새 table · MsgType · Envelope 슬롯)에 걸렸다.
- **처리:** 멈추고 보고했다. 코디네이터가 옵션 (b) 전체 동기화를 골랐고, 생성 코드만 들이고 relay 는 96 을 무시하는 조건이다.
- **커밋:** `ee7d2663`

**2. [Rule 1 - 기존 테스트 기대값] 행 블록 자식 수**
- **발견:** Task 2. `vi-settings-rows.test.tsx` 의 「행 블록은 행 한 줄뿐이다」 테스트가 children 1 을 기대하고 있었다.
- **처리:** 보조 줄이 설계상 추가되므로 기대값을 2 로 바꾸고, 둘째가 `vi-mcap-row` 인지 단언했다.
- **커밋:** `2b5c00ab`

**3. [추가 검증]** `trading-workbench.spec` 21번은 L2576 요청 기대값에 `minMcapEok: 200` 을 더한 테스트라 따로 한 번 돌렸다.

## Known Stubs

없음.

## 건너뛴 것

- 전체 테스트 스위트 실행(동시 세션 제약). 플랜 지정 파일만 돌렸다.
- 배포 · push · supabase (제약상 금지 — 메인 세션 몫).
- ROADMAP · STATE · 문서 커밋 (오케스트레이터 몫).

## Self-Check: PASSED

- 커밋 `ee7d2663` · `2b5c00ab` 는 HEAD 의 조상이다.
- 생성 파일 3개(`limit-chaser-alert*.ts`)와 수정 파일이 존재한다.
