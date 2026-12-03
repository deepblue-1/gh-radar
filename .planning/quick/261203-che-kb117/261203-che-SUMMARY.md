---
phase: quick-261203-che
plan: 01
status: complete
subsystem: admin-launch
tags: [발사계획, 서버레지스트리, KB117, admin]
requires:
  - dma_servers 표(서버 레지스트리 · key · broker · enabled · sort_order)
  - relay GET /internal/admin/launch-plan(아무 서버 키 · 1 ~ 8대 · 미등록/꺼짐 = skipped)
provides:
  - GET /api/admin/launch/servers (LaunchServersResponse)
  - shared compareRegistryServers · launchServerKeysOf · LAUNCH_PANEL_MARKETS
  - webapp fetchLaunchServers · 레지스트리 목록 기반 서버 칩
affects:
  - /admin/launch 서버 칩 · 기본 gw · 주문 내역 카드 · 경계 지도 패널
  - GET /api/admin/launch/plan relay 조회 대상
  - PUT /api/admin/launch/plan · /tail-probe gateway 검증
tech-stack:
  added: []
  patterns:
    - "정렬 규칙 한 벌(compareRegistryServers) — 서버 관리 화면과 발사 칩이 같은 순서"
    - "목록 받기 상태 loading · error · ready — 정적 대체 목록 없음"
key-files:
  created: []
  modified:
    - packages/shared/src/admin.ts
    - packages/shared/src/launch.ts
    - packages/shared/src/launch-plan.ts
    - packages/shared/src/__tests__/launch.test.ts
    - packages/shared/src/__tests__/launch-plan.test.ts
    - server/src/services/admin-launch.ts
    - server/src/routes/admin-launch.ts
    - server/src/schemas/admin-launch.ts
    - server/tests/routes/admin-launch.test.ts
    - webapp/src/lib/launch-api.ts
    - webapp/src/lib/launch-format.ts
    - webapp/src/components/admin/launch-client.tsx
    - webapp/src/components/admin/launch-server-chips.tsx
    - webapp/src/components/admin/launch-orders-tab.tsx
    - webapp/src/components/admin/launch-map-tab.tsx
    - webapp/src/lib/__tests__/launch-api.test.ts
    - webapp/src/lib/__tests__/launch-format.test.ts
    - webapp/src/components/admin/__tests__/launch-client.test.tsx
    - webapp/src/components/admin/__tests__/launch-server-chips.test.tsx
    - webapp/src/components/admin/__tests__/launch-orders-tab.test.tsx
    - webapp/src/components/admin/__tests__/launch-map-tab.test.tsx
    - webapp/e2e/fixtures/launch.ts
decisions:
  - "발사 어드민 서버 칩 · 계획 대상은 서버 레지스트리(dma_servers 켜진 서버)에서 받는다 — quick-261107-iep 의 「동적으로 받지 않는다」 결정을 뒤집음"
  - "LAUNCH_SERVERS · LAUNCH_ORDER 값은 그대로 두고 대기열 추정(ticks/launch-queue) 기준 순서 전용으로 좁힘 — golden 불변"
  - "PUT plan · tail-probe gateway 는 ServerKeySchema(형식만) — 미등록 · 꺼진 서버는 relay 가 skipped 로 답한다"
  - "레지스트리 조회 실패는 500 · 웹은 오류 줄 + 다시 시도(정적 대체 목록 없음)"
metrics:
  duration: "약 10분(실행 기록 00:13 ~ 00:22 UTC)"
  completed: 2026-12-03
actuals:
  tokens: 24500
  tasks: 3
  commits: 3
plan_head_before: ffceb3d8c48849798ba9c85cfbd8ccab2228dab5
plan_head_after: f09231801148d948ced6992405c762c800738855
---

# Quick 261203-che: 발사 서버 목록을 서버 레지스트리에서 받기(KB117 노출) 요약

**한 줄:** 발사 어드민의 서버 칩 · 계획 조회 대상을 정적 줄 `LAUNCH_SERVERS` 대신 `dma_servers` 켜진 서버(서버 관리 화면과 같은 정렬 한 벌)에서 받게 바꿨다. 이제 KB117 이 칩 · 계획 조회 · 계획/탐침 저장 · 주문 내역 카드 · 경계 지도 패널에 모두 나온다.

## 한 일

### Task 1 — shared · server (커밋 `2fe8c0f3`, tracer)
- shared `compareRegistryServers` 를 새로 내보냄. 정렬은 증권사(KB → KYOBO, 목록 밖은 맨 뒤) → sortOrder → key 순이다. `deriveAdminServersOverview` 도 이 함수로 정렬하므로 정렬 규칙이 한 벌만 있다. `admin-overview.test.ts` 는 고치지 않고 통과했다.
- shared `launchServerKeysOf` 는 켜진 서버만 골라 정렬한 키 목록을 준다. 같이 넣은 것: `LaunchServersResponse`, `LAUNCH_PANEL_MARKETS = ["Q","K"]`.
- `LAUNCH_ORDER` 는 이제 `LAUNCH_PANEL_MARKETS` 로 쌍을 만든다. 값과 타입은 그대로라 대기열 golden 이 통과한다.
- `LAUNCH_PLAN_GATEWAYS` · `LaunchPlanGateway` 를 지웠다. 쓰는 곳은 relay 주석 하나뿐이다.
- server `readLaunchServerKeys(supabase)` 는 `dma_servers` 를 한 번 읽는다.
  - 오류가 나거나 배열이 아니면 500 `DB_ERROR` 를 낸다.
  - 9대 이상이면 앞 8대만 쓰고 warn 한 줄(`{ launch: { op: "servers", total, kept: 8 } }`)을 남긴다.
- server `readLaunchPlanServers(relay, email, keys)` 는 `keys` 가 비면 relay 를 부르지 않고 `{}` 를 준다.
- 새 라우트 `GET /api/admin/launch/servers` 를 추가했다.
- `GET /launch/plan` 은 레지스트리 조회 결과를 relay 호출로 이어 붙인다. 이력 RPC 2개와는 병렬로 돈다.
- `LaunchPlanParams` · `LaunchTailProbeParams` 의 gateway 검증을 `ServerKeySchema` 로 바꿨다.

### Task 2 — webapp 칩 (커밋 `f1142c62`)
- `fetchLaunchServers` 를 추가했다. 진행 중인 요청은 합치고, 실패한 요청은 합치기 자리에서 빠지므로 「다시 시도」 는 새 요청이 된다.
- `launchGatewayParamOf(raw, servers)` 는 받은 목록과 정확히 일치하는 값만 받는다.
- `LaunchClient` 의 목록 상태는 네 가지다.
  - 받는 중: h-8 빈 자리만 두고 aria-busy 를 단다.
  - 실패: 「발사 서버 목록을 불러오지 못했어요」 + 「다시 시도」 를 보인다.
  - 0대: 「켜진 발사 서버가 없어요」 를 보인다.
  - 받음: 칩을 그린다.
- 기본 서버는 목록 첫 칸이다. 목록 밖 `?gw` 는 목록이 온 뒤에만 지운다. 탭 본문은 gw 가 정해진 뒤에만 마운트한다.
- `LaunchServerChips` 는 `servers` prop 순서로 칩을 그리고, 키보드로 고를 때도 이 목록을 본다.
- e2e 목 `mockLaunchApi` 에 `/servers` 분기를 넣었다. 기본값은 KB120 · KYOBO119 · KYOBO112 다.

### Task 3 — KB117 패널 (커밋 `f0923180`)
- 주문 내역 카드와 경계 지도 패널은 이제 고른 서버 × `LAUNCH_PANEL_MARKETS`(코스닥 → 코스피)로 만든다. `LAUNCH_ORDER` 로 거르던 방식은 버렸다.
- `orderTabPiecesOf` 는 `cmp(market)` 앞에서 시장 순위로 먼저 정렬한다. 그래서 `LAUNCH_ORDER` 밖 서버도 표 묶음이 Q → K 로 이어진다. 기존 서버의 결과는 그대로다.

## 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| shared | build · typecheck · vitest(launch · launch-plan · admin-overview · ticks-launch-queue · golden) | 5 파일 · 225 통과 |
| server | typecheck · vitest(admin-launch · admin-servers) | 2 파일 · 159 통과 |
| relay | typecheck(코드 무변경) | 통과 |
| webapp | typecheck(e2e tsconfig 포함) · vitest launch 단위 전체(`src/lib/__tests__/launch` · `src/components/admin/__tests__/launch`) | 12 파일 · 433 통과 |
| grep 게이트 | `"/launch/servers"` in route ≥ 1 · `'/servers'` in e2e fixture ≥ 1 | 통과 |

- Task 1 은 tracer 라서 커밋한 뒤 `<verify>` 를 처음부터 끝까지 다시 돌렸고 통과했다(tracer 게이트).
- TDD(Task 2 · 3) 는 테스트를 먼저 고쳐 실패하는 것을 확인했다(RED: Task 2 는 17건, Task 3 은 3건). 그다음 구현해서 통과시켰다(GREEN). 커밋은 플랜에 적힌 대로 태스크마다 하나씩이다.
- Playwright e2e 는 돌리지 않았다. 동시 세션 메모리 문제 때문이고 플랜 범위에서도 뺐다. e2e 목의 `/servers` 분기는 고쳤지만 실행으로는 확인하지 않았다.

## 계획과 달라진 점

### 자동 수정

**1. [Rule 1 - 테스트 갱신] KB121 → 400 기존 케이스 2건**
- **발견:** Task 1
- **내용:** `admin-launch.test.ts` 의 「gateway KB121」(PUT plan)과 「KB121 경로」(tail-probe)는 400 을 기대했다. 그런데 `ServerKeySchema` 로 바꾸면 KB121 은 형식이 맞는 키라 relay 까지 간다.
- **조치:** 두 케이스를 형식 밖 키 `kb117` 로 바꿨다(플랜 케이스 (g) 와 같은 뜻).
- **커밋:** `2fe8c0f3`

**2. [Rule 1 - 테스트 하네스] launch-client 테스트의 next/navigation 목 안정화**
- **발견:** Task 2
- **내용:** 목의 `useRouter` · `useSearchParams` 가 렌더할 때마다 새 객체를 줬다. 그래서 목록 상태가 바뀌어 다시 그릴 때마다 정본화 effect 가 다시 돌아 replace 를 여러 번 불렀다. 실제 Next 에서는 두 값이 안정적이다.
- **조치:**
  - 목이 같은 router 객체를 주게 했다.
  - 같은 주소면 같은 `URLSearchParams` 를 주게 했다.
  - 구현에서는 첫 마운트 때 이미 loading 이면 상태를 다시 넣지 않게 했다(쓸데없는 재렌더 1회 제거).
- **커밋:** `f1142c62`

**3. [보완] 「잘못된 fire · gw 함께」 테스트**
- **내용:** behavior 대로 다시 썼다. fire 는 바로 지우고, 주소가 바뀐 상태로 다시 그린 뒤 목록이 오면 gw 를 지운다. 마지막 replace 주소는 둘 다 지운 주소다.

### 실행 환경 메모
- 커밋은 `master` 에 바로 했다. Step 0 가드는 `master` 를 protected 로 판정한다. 하지만 `branching_strategy: none`, 오케스트레이터의 sequential 지시, 사용자 규칙 「작업은 master 에서」 에 따라 기존 quick 들과 같은 방식으로 진행했다. push 는 하지 않았다.
- 커밋 메시지는 한글이고 scope 는 `quick-261203-che` 다(제약 지시). Co-Authored-By 는 넣지 않았다.

## 미룬 문제 (범위 밖)
- `server/tests/routes/admin-servers.test.ts` 가 가끔 실패한다. 이 파일을 12번 돌려 2번 실패했고, 두 번 다 다른 케이스가 예상과 다른 404 를 받았다(GET `/api/admin/users` 역할 조회 케이스, POST `/api/admin/servers` 「host 안 공백 → 400」). 다시 돌리면 통과한다.
  - Task 1 커밋 전 verify 는 이 때문에 한 번 실패했고, 다시 돌려 통과했다. 커밋 뒤 tracer 게이트에서 다시 돌린 것도 통과했다.
  - 이 작업이 바꾼 `deriveAdminServersOverview` 정렬(`compareRegistryServers`)은 GET `/api/admin/servers` 경로에 있다. 하지만 실패한 두 요청은 그 코드를 지나지 않는다. 원인은 확인하지 못했다(동시 세션의 shared 재빌드와 겹쳤을 수 있다).

## 배포 순서 (중요)
1. **server 먼저** — `deploy-server.sh`
2. **그다음 push** — push 가 곧 webapp 프로덕션 배포다.
   - 정적 대체 목록이 없다. webapp 이 먼저 나가면 `/admin/launch` 가 `/launch/servers` 404 를 받아 「발사 서버 목록을 불러오지 못했어요」 만 그린다.
- relay · DB 는 배포 대상이 아니다. relay 코드는 바꾸지 않았고 마이그레이션도 없다.

## 운영 확인 방법
- 배포 뒤 `/admin/launch` 의 칩이 **KB120 · KB117 · 교보119 · 교보112** 순서인지 본다(KB121 은 꺼져 있으니 없어야 한다). 기본 칩은 KB120 이어야 한다.
- KB117 칩에서 주문 내역 카드 2장과 경계 지도 패널 2개가 코스닥 → 코스피 순서인지 본다.
- KB117 계획을 저장하면 400 이 아니라 relay 결과(ok, 또는 skipped/failed)로 돌아와야 한다.

## Known Stubs
없음.

## Self-Check: PASSED
- 커밋 `2fe8c0f3` · `f1142c62` · `f0923180` 는 HEAD 의 조상으로 있다.
- 수정한 파일 22개는 모두 diff 에 들어 있다(`git diff --stat ffceb3d8..HEAD` 기준 22 files).
