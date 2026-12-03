---
phase: quick-261203-che
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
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
autonomous: true
requirements: ["261203-che"]

estimate:
  tokens: 90000
  raw_tokens: 90000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "T-1: GET /api/admin/launch/servers 는 dma_servers 의 켜진 서버 키만 서버 관리 화면과 같은 순서(KB → KYOBO · sort_order · key)로 준다 — 레지스트리 KB120 · KB121(꺼짐) · KB117 · KYOBO119 · KYOBO112 이면 [KB120, KB117, KYOBO119, KYOBO112]"
    - "T-2: GET /api/admin/launch/plan 은 같은 목록으로 relay 에 묻고(servers=KB120,KB117,KYOBO119,KYOBO112) 응답 servers 키도 그 순서다. 레지스트리 조회 실패는 5xx(정적 목록으로 조용히 대체하지 않음) · 빈 목록은 servers {} + relay 0회 · 9대 이상이면 앞 8대 + warn 1줄"
    - "T-3: PUT /api/admin/launch/plan/KB117/q16/Q 와 PUT /api/admin/launch/tail-probe/KB117/q16 은 400 이 아니라 relay 까지 간다. 형식 밖 키(kb117)는 여전히 400"
    - "T-4: /admin/launch 서버 칩 = 받은 목록(KB120 → KB117 → 교보119 → 교보112) · 기본 = 목록 첫 칸 · ?gw=KB117 이면 KB117 선택 · 목록 밖 ?gw(KB121)는 목록이 온 뒤에만 지운다 · 받는 중에는 칩 자리만 비워 둔다 · 실패하면 「발사 서버 목록을 불러오지 못했어요」 + 「다시 시도」(다시 받음) · 정적 목록 대체 없음"
    - "T-5: KB117 을 고르면 주문 내역 카드 2장 · 경계 지도 패널 2개가 코스닥 → 코스피 순으로 그려지고, 세그먼트 표 조각 묶음도 코스닥 → 코스피로 끊기지 않는다"
    - "T-6: LAUNCH_ORDER 값(6쌍)과 대기열 추정(ticks/launch-queue) 결과는 그대로다 — golden 테스트 통과"
  artifacts:
    - path: packages/shared/src/launch.ts
      provides: "launchServerKeysOf(레지스트리 행 → 켜진 키 순서) · LaunchServersResponse · LAUNCH_PANEL_MARKETS(Q → K) · LAUNCH_SERVERS 주석 = 대기열 추정 순서 전용"
    - path: packages/shared/src/admin.ts
      provides: "compareRegistryServers — deriveAdminServersOverview 와 발사 목록이 함께 쓰는 정렬 한 벌"
    - path: server/src/services/admin-launch.ts
      provides: "readLaunchServerKeys(supabase) · readLaunchPlanServers(relay, email, keys)"
    - path: server/src/routes/admin-launch.ts
      provides: "GET /launch/servers · GET /launch/plan 이 레지스트리 목록을 relay 호출에 체인"
    - path: webapp/src/components/admin/launch-client.tsx
      provides: "목록 받기(loading · error · empty · ready) · gw 결정 · 목록 온 뒤 잘못된 gw 정리"
    - path: webapp/e2e/fixtures/launch.ts
      provides: "mockLaunchApi /servers 분기(기본 KB120 · KYOBO119 · KYOBO112)"
  key_links:
    - from: webapp/src/components/admin/launch-client.tsx
      to: GET /api/admin/launch/servers
      via: "fetchLaunchServers(launch-api.ts · joined 진행 중 합치기)"
    - from: server/src/routes/admin-launch.ts
      to: packages/shared/src/launch.ts launchServerKeysOf
      via: "readLaunchServerKeys — GET /launch/servers 와 GET /launch/plan 이 같은 함수"
    - from: packages/shared/src/launch.ts launchServerKeysOf
      to: packages/shared/src/admin.ts deriveAdminServersOverview
      via: "compareRegistryServers 한 벌 — 서버 관리 화면 순서와 칩 순서가 갈라지지 않는다"
---

<objective>
사용자 보고: 「발사계획에서 KB117 이 없어. 어드민 서버에서 등록된 서버는 여기 목록으로 나와야지」.

원인: 발사 어드민(`/admin/launch`)의 서버 칩 · 계획 대상이 shared 정적 줄 `LAUNCH_SERVERS = ["KB120","KYOBO119","KYOBO112"]`(+ `LAUNCH_PLAN_GATEWAYS = LAUNCH_SERVERS`)을 따른다. 운영 레지스트리에 켜진 KB117 이 있어도 칩이 없고, PUT plan · tail-probe 는 `z.enum(LAUNCH_PLAN_GATEWAYS)` 라 KB117 이면 400 이다. 화면 패널은 `LAUNCH_ORDER.filter(gw)` 로 만들어 KB117 이면 0개다.

고칠 것: 목록을 서버 레지스트리(`dma_servers` 켜진 서버 · 서버 관리 화면 순서)에서 받는다. 오케스트레이터 설계 결정 1 ~ 8 을 그대로 따른다 — 새 `GET /api/admin/launch/servers` · 계획 조회도 같은 목록(상한 8) · PUT 은 `ServerKeySchema` · 웹은 목록을 받아 칩 · 기본값 · 패널을 그리고 정적 대체 목록은 두지 않는다. 과거 「레지스트리 API 로 동적으로 받지 않는다」(quick-261107-iep) 결정은 이 작업으로 뒤집히며 주석도 고친다.

기대 운영 결과: 칩 = KB120 · KB117 · 교보119 · 교보112(KB121 은 꺼져 있어 빠짐) · 기본 칩 KB120.

Purpose: 서버 관리에서 서버를 켜면 발사 화면에 바로 나타난다 — 서버 추가가 코드 수정 · 배포를 부르지 않는다.
Output: shared 정렬 · 목록 도우미, server 목록 라우트 · 계획 조회 · PUT 검증, webapp 칩 · 패널 · 정렬, 단위 테스트 · e2e 목.

범위 밖(넣지 않는다): relay 코드 변경(이미 SERVER_KEY_RE 아무 키 · 1 ~ 8대 · 미등록/꺼짐 = skipped — `relay/src/admin/admin-api.ts` 의 낡은 주석도 손대지 않는다: relay diff 가 생기면 relay 재배포가 필요해 보이게 된다), DB 마이그레이션(gateway 열에 CHECK/FK 없음), `LAUNCH_ORDER` · `LAUNCH_SERVERS` 의 값 변경(대기열 추정 golden), 서버 관리 화면 `GET /api/admin/servers` 재사용(relay 상태 조회까지 해서 느림), Playwright 실행, 배포, push.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@CLAUDE.md
@packages/shared/src/launch.ts
@packages/shared/src/launch-plan.ts
@server/src/services/admin-launch.ts
@server/src/routes/admin-launch.ts
@server/src/schemas/admin-launch.ts
@server/src/schemas/admin.ts
@server/tests/fixtures/admin-supabase.ts
@webapp/src/components/admin/launch-client.tsx
@webapp/src/components/admin/launch-server-chips.tsx
@webapp/src/lib/launch-api.ts

실행 규칙(이 저장소 · 사용자 메모리):
- 동시 세션이 있다 — vitest 는 언제나 `--maxWorkers=2`, Playwright 는 돌리지 않는다. 전체 회귀 대신 아래 파일 단위로 돌린다.
- server · webapp 은 shared 를 `dist` 로 읽는다 — shared 를 고친 뒤에는 `pnpm --filter @gh-radar/shared build` 를 먼저 돌린다.
- 커밋은 태스크마다 경로를 지정해 스테이징한다(`git add -A` · `git add .` 금지 — 작업 트리의 `tasks/lessons.md` 는 이 작업 것이 아니다). 커밋 메시지는 한글 · Co-Authored-By 줄을 넣지 않는다(사용자 전역 규칙이 시스템 attribution 보다 우선). push · 배포는 하지 않는다.
- 사용자에게 보이는 문구는 한국어 「~어요」 체(기존 발사 화면 「발사 기록을 불러오지 못했어요」 와 같은 꼴).
</context>

<tasks>

<task type="tracer">
  <name>Task 1: 레지스트리 → server 발사 서버 목록 한 길(목록 라우트 · 계획 조회 · PUT 검증)</name>
  <files>packages/shared/src/admin.ts, packages/shared/src/launch.ts, packages/shared/src/launch-plan.ts, packages/shared/src/__tests__/launch.test.ts, packages/shared/src/__tests__/launch-plan.test.ts, server/src/services/admin-launch.ts, server/src/routes/admin-launch.ts, server/src/schemas/admin-launch.ts, server/tests/routes/admin-launch.test.ts</files>
  <action>
설계 결정 1 · 2 · 3 · 6 을 구현한다. 레지스트리 표 → shared 정렬 → server 서비스 → HTTP 응답까지 한 길을 먼저 세운다.

shared (`packages/shared/src/admin.ts` — 1,100줄이 넘으니 통째로 읽지 말고 `BROKER_ORDER`(677줄 근처)와 `deriveAdminServersOverview`(1105 ~ 1135줄 근처)만 offset 으로 읽는다):
- `compareRegistryServers(a, b)` 를 export 한다 — 인자는 `{ key: string; broker: DmaBroker; sortOrder: number }` 꼴. 순서 = 기존 비공개 `BROKER_ORDER`(KB → KYOBO, 목록 밖 증권사는 맨 뒤) → `sortOrder` 오름차순 → `key` 사전순. `deriveAdminServersOverview` 의 그룹 안 정렬 비교식을 이 함수로 바꾼다(같은 그룹이라 결과 불변 — 정렬 규칙을 두 벌 두지 않기 위함). `admin-overview.test.ts` 는 고치지 않고 그대로 통과해야 한다.

shared (`packages/shared/src/launch.ts`):
- `LaunchServersResponse { servers: string[] }` 를 export 한다(GET /api/admin/launch/servers 응답).
- `launchServerKeysOf(rows)` 를 export 한다 — 인자는 `{ key; broker; enabled; sortOrder }` 행 배열, 반환은 `enabled === true` 인 행만 `compareRegistryServers` 로 정렬한 키 배열(입력은 바꾸지 않는다). 켜짐 판정과 순서가 사는 곳은 여기 한 곳이다.
- `LAUNCH_PANEL_MARKETS = ["Q", "K"] as const` 를 export 한다(패널 순서 코스닥 → 코스피). `LAUNCH_ORDER` 는 `LAUNCH_SERVERS.flatMap` 안에서 이 상수로 쌍을 만들게 바꾸되 **값과 타입은 그대로**(6쌍 · 앞 4쌍 첨부 ORDER) — `ticks/launch-queue` golden 이 이 값을 쓴다.
- `LAUNCH_SERVERS` · `LaunchServer` 의 값은 그대로 두고 주석만 고친다: 이 줄은 이제 대기열 추정(`LAUNCH_ORDER` → `ticks/launch-queue` gatewayRank) 기준 순서 전용이다. 어드민 발사 화면의 서버 칩 · 계획 대상은 서버 레지스트리(`dma_servers` 켜진 서버 · `GET /api/admin/launch/servers`)에서 받는다(quick-261203-che — quick-261107-iep 의 「동적으로 받지 않는다」 결정을 뒤집음). 「새 발사 서버 추가는 이 줄 한 칸」 문장은 지운다. `LAUNCH_ORDER` 주석의 「패널 순서」 설명도 「대기열 추정 기준 순서 · 화면 패널은 고른 서버 × LAUNCH_PANEL_MARKETS」 로 고친다. `LaunchPieceRow.gateway` 주석의 서버 나열은 「레지스트리 서버 키」 로 바꾼다.

shared (`packages/shared/src/launch-plan.ts`):
- `LAUNCH_PLAN_GATEWAYS` · `LaunchPlanGateway` 와 그 주석 블록, 이제 쓰지 않는 `LAUNCH_SERVERS` import 를 지운다(이 작업 뒤 소비처 0 — 남은 소비처는 tsc 가 잡는다). relay 는 이 이름을 import 하지 않는다(주석에만 있음).

shared 테스트:
- `launch-plan.test.ts` 의 「LAUNCH_PLAN_GATEWAYS = 발사 서버 한 벌」 케이스와 쓰지 않게 된 import 를 지운다.
- `launch.test.ts` 에 `launchServerKeysOf` 케이스를 더한다 — 운영 꼴 입력(KB120 sort 1 · KB121 꺼짐 sort 2 · KB117 sort 3 · KYOBO119 · KYOBO112, 입력 순서는 일부러 섞음) → `[KB120, KB117, KYOBO119, KYOBO112]`; 같은 sortOrder 는 key 순; 전부 꺼짐 → 빈 배열; 입력 배열 불변. `LAUNCH_SERVERS` · `LAUNCH_ORDER` 기존 케이스는 값이 그대로라 통과해야 한다(이름의 「레지스트리 순」 문구만 「대기열 추정 순서」 로 고쳐도 된다). `LAUNCH_PANEL_MARKETS` = Q, K 한 줄 단언.

server 서비스 (`server/src/services/admin-launch.ts`):
- `readLaunchServerKeys(supabase): Promise<string[]>` 를 추가한다 — `supabase.from("dma_servers").select("key, broker, enabled, sort_order")` 1회(필터 없음 · 표는 몇 행이고 켜짐 판정은 shared 한 곳), 행을 `{ key, broker, enabled, sortOrder: sort_order }` 로 바꿔 `launchServerKeysOf` 에 넣는다. 오류 · 배열 아님 → 기존 `DbError` 꼴로 throw(문구 「발사 서버 목록 조회에 실패했습니다.」 · 정적 목록으로 대신하지 않는다). 결과가 8대를 넘으면 앞 8대만 돌려주고 `logger.warn` 1줄(`{ launch: { op: "servers", total, kept: 8 } }` 꼴 · 키 목록만, 표 원문 금지). 8 은 모듈 상수로 두고 주석에 「relay `LAUNCH_PLAN_MAX_SERVERS` 와 같은 값 — 넘으면 relay 가 요청 전체를 400 으로 거절」 을 적는다. 목록 라우트와 계획 조회가 이 함수 하나를 써서 칩과 계획 키가 언제나 같다.
- `readLaunchPlanServers(relay, adminEmail, keys: readonly string[])` 로 바꾼다 — `allServers` 와 relay 호출 · 응답 거르기 루프가 `LAUNCH_PLAN_GATEWAYS` 대신 `keys` 를 쓴다. `keys` 가 비면 relay 를 부르지 않고 `{}`. relay 미설정 · 실패 시 offline 으로 접는 기존 동작(throw 안 함)은 그대로. 주석의 「반환 키 = LAUNCH_PLAN_GATEWAYS 순서」 → 「반환 키 = 레지스트리 켜진 서버 순서(readLaunchServerKeys)」.

server 라우트 (`server/src/routes/admin-launch.ts`):
- `GET /launch/servers` 를 추가한다(`/launch` 관문 아래라 requireAuth · requireAdmin 이 자동으로 걸린다) → `res.json({ servers } satisfies LaunchServersResponse)`. 파일 머리 주석의 라우트 목록에 한 줄 더한다.
- `GET /launch/plan` 의 `Promise.all` 첫 칸을 `readLaunchServerKeys(supabase).then((keys) => readLaunchPlanServers(relay, adminEmail, keys))` 로 체인한다 — 레지스트리 조회가 이력 RPC 2개와 병렬로 가고 relay 호출 앞에만 붙는다(앞에 따로 한 왕복 두지 않는다). 레지스트리 실패는 기존 catch → next(e) 로 5xx.

server 스키마 (`server/src/schemas/admin-launch.ts`):
- `LaunchPlanParams.gateway` · `LaunchTailProbeParams.gateway` 를 `./admin.js` 의 `ServerKeySchema` 로 바꾸고 `LAUNCH_PLAN_GATEWAYS` import 를 지운다. 주석: 「gateway = 서버 키 형식만(`ServerKeySchema`) — 미등록 · 꺼진 서버는 relay 가 skipped 로 답한다(quick-261203-che · 이전 enum 고정 해제)」.

server 테스트 (`server/tests/routes/admin-launch.test.ts`):
- `makeApp` 이 `makeAdminSupabase` 에 `tables: { dma_servers: ... }` 를 기본으로 넣게 한다 — 기본 행은 지금 운영 이전 꼴(KB120 켜짐 · KB121 꺼짐 · KYOBO119 켜짐 · KYOBO112 켜짐, 열 key · broker · enabled · sort_order)이라 기존 `PLAN_READ_PATH`(servers=KB120,KYOBO119,KYOBO112)와 기존 기대가 그대로 통과한다. 테스트별로 행을 바꿀 수 있게 선택 인자를 하나 더한다.
- 새 케이스: (a) GET /api/admin/launch/servers — KB117(sort 3) 을 더한 행 → `{ servers: [KB120, KB117, KYOBO119, KYOBO112] }` · KB121 없음 · 토큰 없으면 401 · 비관리자 403(기존 관문 케이스 꼴을 따른다); (b) GET /launch/plan 이 KB117 포함 목록으로 relay 를 부르고(경로 `servers=KB120,KB117,KYOBO119,KYOBO112`) 응답 키 순서가 같다; (c) dma_servers 조회 오류 → GET /launch/servers · GET /launch/plan 둘 다 5xx · relay 0회. 픽스처의 `dbError` 는 표 구분 없이 걸려 관문(app_users 역할 조회)까지 깨므로 쓰지 않는다 — 선택 인자로 `tables` 에서 dma_servers 를 빼 픽스처의 「unexpected table」 오류를 낸다; (d) 켜진 서버 0대 → plan `servers` = `{}` · relay 0회; (e) 켜진 서버 9대 → 목록 8개 · warn 1줄; (f) PUT /api/admin/launch/plan/KB117/q16/Q 와 PUT /api/admin/launch/tail-probe/KB117/q16 → 400 이 아니고 relay PUT 경로가 KB117 로 불린다; (g) PUT /api/admin/launch/plan/kb117/q16/Q → 400 · relay 0회.

커밋(경로 지정): `feat(server): 발사 서버 목록을 레지스트리에서 — GET /launch/servers · 계획 조회 · PUT 서버 키 검증 (quick-261203-che)`.
  </action>
  <verify>
    <automated>pnpm --filter @gh-radar/shared build && pnpm -C packages/shared run typecheck && pnpm -C packages/shared exec vitest run --maxWorkers=2 src/__tests__/launch.test.ts src/__tests__/launch-plan.test.ts src/__tests__/admin-overview.test.ts src/__tests__/ticks-launch-queue.test.ts src/__tests__/ticks-launch-queue.golden.test.ts && pnpm -C server run typecheck && pnpm -C relay run typecheck && pnpm -C server exec vitest run --maxWorkers=2 tests/routes/admin-launch.test.ts tests/routes/admin-servers.test.ts && test "$(grep -c '"/launch/servers"' server/src/routes/admin-launch.ts)" -ge 1</automated>
  </verify>
  <done>GET /api/admin/launch/servers 가 레지스트리 켜진 서버를 서버 관리 화면 순서로 주고(KB117 포함 · KB121 제외), GET /launch/plan 이 같은 목록으로 relay 를 부르며, PUT plan · tail-probe 가 KB117 을 받는다. 레지스트리 실패는 5xx 이고 정적 대체가 없다. shared · server · relay typecheck 와 지정 테스트(대기열 golden 포함)가 통과하고 커밋됐다.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: webapp 서버 칩을 받은 목록으로 — 받기 · 기본값 · 잘못된 gw 정리 · 실패 다시 시도</name>
  <files>webapp/src/lib/launch-api.ts, webapp/src/lib/launch-format.ts, webapp/src/components/admin/launch-client.tsx, webapp/src/components/admin/launch-server-chips.tsx, webapp/src/components/admin/launch-orders-tab.tsx, webapp/src/components/admin/launch-map-tab.tsx, webapp/src/lib/__tests__/launch-api.test.ts, webapp/src/lib/__tests__/launch-format.test.ts, webapp/src/components/admin/__tests__/launch-client.test.tsx, webapp/src/components/admin/__tests__/launch-server-chips.test.tsx, webapp/e2e/fixtures/launch.ts</files>
  <behavior>
    - fetchLaunchServers: authFetch 경로 `/api/admin/launch/servers` · 동시에 두 번 부르면 authFetch 1회(joined)
    - launchGatewayParamOf(raw, servers): servers 안의 정확 일치만 그 값 · KB121(목록 밖) · 소문자 · 빈 값 · null → null
    - LaunchClient 목록 [KB120, KB117, KYOBO119, KYOBO112]: 칩 4개 KB120 → KB117 → 교보119 → 교보112 · 쿼리 없음 → KB120 선택 · ?gw=KB117 → 탭 본문 data-gw=KB117 · replace 없음
    - 받는 중: 칩 · 탭 본문 없음 · ?gw=KB121 이어도 replace 없음 → 목록이 오면 gw 만 지운다(다른 키 보존). 잘못된 fire 는 목록을 기다리지 않고 바로 지운다
    - 받기 실패: role=alert 「발사 서버 목록을 불러오지 못했어요」 + 「다시 시도」 → 누르면 fetchLaunchServers 한 번 더 · 성공하면 칩이 나온다 · 칩 · 탭 본문은 그 전엔 없다
    - 켜진 서버 0대: 「켜진 발사 서버가 없어요」 한 줄 · 탭 본문 없음
    - 칩: servers prop 순서 · → 키가 끝에서 처음으로 돈다(4칸) · 선택 칩 재클릭 onGw 0회
  </behavior>
  <action>
설계 결정 4 를 구현한다(정적 대체 목록 없음).

`webapp/src/lib/launch-api.ts`: `fetchLaunchServers(): Promise<LaunchServersResponse>` 를 `joined('/api/admin/launch/servers')` 로 추가한다(기존 fetchLaunchOrders 꼴 · 한 줄 doc 주석).

`webapp/src/lib/launch-format.ts`: `launchGatewayParamOf(raw, servers: readonly string[]): string | null` 로 바꾼다 — 받은 목록 정확 일치(대소문자 구분)만 통과. `LAUNCH_SERVERS` · `LaunchServer` import 를 지우고 doc 주석을 「받은 레지스트리 목록(GET /api/admin/launch/servers) 정확 일치」 로 고친다.

`webapp/src/components/admin/launch-server-chips.tsx`: props 를 `servers: readonly string[]` · `gw: string` · `onGw: (gw: string) => void` 로 바꾼다. 칩은 `servers.map`, 키보드 처리의 `dataset.gw` 해석도 `servers.find` 로(상수 목록을 보지 않는다). shared import 는 `launchServerLabelOf` 만 남긴다. 머리 주석 ①을 「칩 = 서버 레지스트리 켜진 서버(받은 목록 순 = 서버 관리 화면 순 · quick-261203-che) · 글자 = launchServerLabelOf」 로 고친다.

`webapp/src/components/admin/launch-client.tsx`:
- 목록 상태를 쥔다 — loading · error · ready(keys) 세 갈래. 마운트 때 `fetchLaunchServers()` 를 부르고(기존 탭들의 alive effect 꼴로 언마운트 뒤 setState 막기), 「다시 시도」 는 같은 받기를 다시 돈다.
- `gw` = ready 일 때 `launchGatewayParamOf(rawGw, keys) ?? keys[0] ?? null`, 그 밖에는 null. `badGw` = ready 이고 `rawGw !== null` 이고 목록 밖일 때만 true — 받는 중이나 실패 중에는 ?gw 를 지우지 않는다. tab · d · fire · range 정리는 지금처럼 바로(목록을 기다리지 않는다).
- 칩 자리(탭 줄 아래 · 지금 `LaunchServerChips` 자리 그대로): loading → 높이 h-8 빈 줄(`data-slot="launch-servers-loading"` · aria-busy · 레이아웃 흔들림 방지); error → `role="alert"` `data-slot="launch-servers-error"` 한 줄 「발사 서버 목록을 불러오지 못했어요」 + 「다시 시도」 버튼(주문 내역 탭 오류 블록의 버튼 클래스와 같은 꼴 · 큰 카드 아님); ready 이고 0대 → `data-slot="launch-servers-empty"` 「켜진 발사 서버가 없어요」; ready 이고 1대 이상 → `LaunchServerChips servers={keys}`.
- 탭 본문(`LaunchOrdersTab` · `LaunchMapTab`)은 `gw !== null` 일 때만 그린다(TabsContent 는 두고 안을 비운다). 목록을 받은 뒤 탭이 마운트되므로 주문 내역 · 지도 받기가 목록 한 왕복 뒤에 시작된다 — 어드민 전용 화면이라 받아들인다(대신 값을 넣어 먼저 그리면 KB121 같은 잘못된 gw 가 잠깐 그려진다).
- `onGw` · 타입 `LaunchServer` → `string`. 머리 주석의 `gw` 설명을 「서버 레지스트리 켜진 서버(GET /api/admin/launch/servers) · 기본 = 목록 첫 칸 · 목록 밖 값은 목록이 온 뒤 router.replace 로 지운다 · 받는 중엔 칩 · 탭 본문을 그리지 않는다 · 정적 대체 목록 없음(quick-261203-che)」 으로 고친다.

`webapp/src/components/admin/launch-orders-tab.tsx` · `launch-map-tab.tsx`: 이 태스크에서는 `gw` prop 타입(및 내부 함수 인자 타입)만 `LaunchServer` → `string` 으로 바꾸고 `LaunchServer` import 를 지운다(typecheck 통과용 — 패널 만들기는 Task 3).

`webapp/e2e/fixtures/launch.ts`: `MockLaunchApiOptions` 에 `servers?: string[] | { status: number; body: unknown }` 를 더하고 `mockLaunchApi` 라우터에 `rec.path === '/servers'` GET 분기를 넣는다 — 기본 응답 `{ servers: ['KB120', 'KYOBO119', 'KYOBO112'] }`(기존 e2e 시나리오 그대로) · status/body 꼴이면 그대로 돌려준다. 지금은 모르는 경로가 404 라 이 분기가 없으면 다음 e2e 실행에서 화면이 오류 줄만 그린다. e2e 는 이번에 돌리지 않는다(typecheck 의 e2e tsconfig 만 확인).

테스트(behavior 순서대로 먼저 고치고 → 구현):
- `launch-api.test.ts`: fetchLaunchServers 경로 · 진행 중 합치기 1케이스(기존 authFetchMock 하네스).
- `launch-format.test.ts`: launchGatewayParamOf 케이스를 새 시그니처로(목록 [KB120, KB117, KYOBO119, KYOBO112] — KB117 통과 · KB121 · kb117 · 빈 값 · null 은 null).
- `launch-client.test.tsx`: `@/lib/launch-api` 를 vi.mock 해 fetchLaunchServers 를 테스트가 쥔다(기본 = 위 4대 resolve). 기존 동기 단언은 목록이 온 뒤(findBy · waitFor)로 옮긴다. 「잘못된 fire · gw 가 함께면 한 번에 둘 다 지운다」 는 behavior 대로 「fire 는 바로 · gw 는 목록이 온 뒤」 로 다시 쓴다(마지막 replace 주소가 둘 다 지운 주소 · 첫 replace 는 fire 만). 새 케이스: KB117 칩 · ?gw=KB117 · 받는 중 · 실패 → 다시 시도 → 성공 · 0대.
- `launch-server-chips.test.tsx`: `setup` 에 servers 를 넘긴다(4대) · 칩 4개 순서 · 랩어라운드는 4칸 기준으로 · `LaunchServer` 타입 → string.

커밋(경로 지정): `feat(webapp): 발사 서버 칩을 레지스트리 목록으로 — KB117 노출 · 목록 받기 실패 다시 시도 (quick-261203-che)`.
  </action>
  <verify>
    <automated>pnpm --filter @gh-radar/shared build && pnpm -C webapp run typecheck && pnpm -C webapp exec vitest run --maxWorkers=2 src/lib/__tests__/launch-api.test.ts src/lib/__tests__/launch-format.test.ts src/components/admin/__tests__/launch-client.test.tsx src/components/admin/__tests__/launch-server-chips.test.tsx && test "$(grep -c "'/servers'" webapp/e2e/fixtures/launch.ts)" -ge 1</automated>
  </verify>
  <done>/admin/launch 가 서버 목록을 GET /api/admin/launch/servers 에서 받아 KB120 · KB117 · 교보119 · 교보112 칩을 그리고, 기본 = 첫 칸, ?gw=KB117 선택, 목록 밖 ?gw 는 목록이 온 뒤에만 지운다. 받는 중 · 실패 · 0대가 각각 정해진 화면이고 실패는 다시 시도로 회복된다. webapp typecheck(e2e tsconfig 포함)와 지정 테스트 통과 · 커밋.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: KB117 패널 — 주문 내역 카드 · 경계 지도 패널 · 세그먼트 묶음을 고른 서버 × (코스닥 → 코스피)로</name>
  <files>webapp/src/components/admin/launch-orders-tab.tsx, webapp/src/components/admin/launch-map-tab.tsx, webapp/src/lib/launch-format.ts, webapp/src/components/admin/__tests__/launch-orders-tab.test.tsx, webapp/src/components/admin/__tests__/launch-map-tab.test.tsx, webapp/src/lib/__tests__/launch-format.test.ts</files>
  <behavior>
    - LaunchOrdersTab gw=KB117(조각 · 머리를 KB117 로 바꾼 픽스처): 16:00 카드 2장 · 코스닥 → 코스피 · 서버 라벨 KB117
    - LaunchMapTab gw=KB117: 패널 2개 · 코스닥 → 코스피 · 각 패널이 KB117 조각만
    - orderTabPiecesOf: LAUNCH_ORDER 밖 서버(KB117)의 K · Q 조각이 fire_base 가 섞여 있어도 Q 묶음 → K 묶음으로 이어진다(끊긴 묶음 없음)
    - 기존 KB120 · KYOBO119 · KYOBO112 케이스 결과 불변
  </behavior>
  <action>
설계 결정 5 를 구현한다. 지금은 `LAUNCH_ORDER.filter(([g]) => g === gw)` 라 목록에 없는 KB117 은 카드 · 패널이 0개다.

`webapp/src/components/admin/launch-orders-tab.tsx`: `cards` 를 shared `LAUNCH_PANEL_MARKETS`(Task 1 · Q → K)로 직접 만든다 — 시장마다 `{ gateway: gw, market, model }`. `LAUNCH_ORDER` import 가 쓰이지 않으면 지운다. `groupsOf` 위 주석의 「LAUNCH_ORDER 먼저」 와 파일 머리 주석의 「LAUNCH_ORDER 순」 표현을 「고른 서버 × (코스닥 → 코스피)」 로 고친다.

`webapp/src/components/admin/launch-map-tab.tsx`: `panelsOf` 도 같은 방식(`LAUNCH_PANEL_MARKETS.map`)으로 고른 서버의 2패널을 만든다. 쓰이지 않게 된 `LAUNCH_ORDER` import 를 지우고 주석의 「LAUNCH_ORDER 순」 을 같은 말로 고친다.

`webapp/src/lib/launch-format.ts`: `orderTabPiecesOf` 정렬에서 `cmp(a.market, b.market)` 자리를 시장 순위(`LAUNCH_PANEL_MARKETS.indexOf` · 목록 밖 시장은 맨 뒤) → 그다음 `cmp(market)` 로 바꾼다. 지금은 LAUNCH_ORDER 밖 서버가 순위 동률이라 사전순 K → Q 로 떨어져 카드(Q → K)와 표 묶음 순서가 뒤집힌다. LAUNCH_ORDER 안 서버는 이미 순위로 갈려 결과 불변. `orderIndexOf` 와 LAUNCH_ORDER 순위 규칙 자체는 그대로 둔다(알려진 서버 순서 유지 · 두 번째 구현을 만들지 않는다).

테스트(먼저 고치고 → 구현):
- `launch-orders-tab.test.tsx`: 기존 픽스처의 조각 · 머리 gateway 를 KB117 로 바꾼 응답 + gw=KB117 → 카드 2장 순서 · 라벨 · 세그먼트 표 묶음이 코스닥 → 코스피. 테스트 안 `LaunchServer` 타입은 string 으로.
- `launch-map-tab.test.tsx`: gw=KB117 → 패널 2개 순서 · 각 패널 조각이 KB117 만. 테스트 안 `LaunchServer` 타입(764 · 769 · 1186 · 1271 · 1542 줄 근처)을 string 으로.
- `launch-format.test.ts`: KB117 K · Q 조각(fire_base 섞음)을 넣으면 Q 조각이 모두 K 조각 앞 · 기존 「LAUNCH_ORDER 묶음 순」 케이스 그대로 통과.

마지막으로 launch 관련 webapp 단위 테스트 전체(아래 verify)를 한 번 돌려 Task 2 변경과 함께 회귀가 없음을 확인한다.

커밋(경로 지정): `fix(webapp): 레지스트리 서버(KB117)도 주문 내역 · 경계 지도 패널 2개(코스닥 → 코스피) (quick-261203-che)`.
  </action>
  <verify>
    <automated>pnpm -C webapp run typecheck && pnpm -C webapp exec vitest run --maxWorkers=2 src/lib/__tests__/launch src/components/admin/__tests__/launch</automated>
  </verify>
  <done>KB117 을 고르면 주문 내역 카드 2장 · 경계 지도 패널 2개가 코스닥 → 코스피로 그려지고 세그먼트 표 묶음도 같은 순서다. 기존 서버 결과는 불변. webapp typecheck 와 launch 단위 테스트 전체 통과 · 커밋.</done>
</task>

</tasks>

<verification>
- shared: `pnpm --filter @gh-radar/shared build` 후 typecheck · launch · launch-plan · admin-overview · ticks-launch-queue(golden 포함) 테스트 통과 — LAUNCH_ORDER 값 불변(T-6).
- server: typecheck · admin-launch · admin-servers 라우트 테스트 통과 — 목록 순서 · 꺼진 서버 제외 · 계획 조회 목록 체인 · 실패 5xx · 0대 · 8대 상한 · PUT KB117(T-1 ~ T-3).
- relay: typecheck 만(코드 무변경 — shared export 삭제가 relay 를 깨지 않음 확인).
- webapp: typecheck(e2e tsconfig 포함) · launch 단위 테스트 전체 통과(T-4 · T-5).
- 하지 않는 것: Playwright 실행(동시 세션 메모리) · 배포 · push.
- grep 게이트 기준값(플랜 작성 시 HEAD 실측): `"/launch/servers"` in `server/src/routes/admin-launch.ts` = 0 · `'/servers'` in `webapp/e2e/fixtures/launch.ts` = 0 — 둘 다 작업 뒤 1 이상이어야 통과(HEAD 에서 이미 통과하는 게이트 아님). shared `index.ts` 는 `export * from "./launch"` · `"./launch-plan"` 라 새 export · 삭제에 손댈 필요 없음.
</verification>

<success_criteria>
- 서버 관리에서 켜진 서버(운영: KB120 · KB117 · KYOBO119 · KYOBO112)가 발사 화면 칩 · 계획 조회 대상과 정확히 같고, 순서는 서버 관리 화면과 같다(정렬 구현 한 벌).
- KB117 계획 · 탐침 저장이 server 에서 400 으로 막히지 않는다.
- 정적 대체 목록이 어디에도 없다 — 목록을 못 받으면 오류 줄 + 다시 시도.
- 대기열 추정(LAUNCH_ORDER) 결과 불변.
- 커밋 3개(한글 · Co-Authored-By 없음 · 경로 지정 스테이징) · push · 배포 없음.
</success_criteria>

<output>
Create `.planning/quick/261203-che-kb117/261203-che-SUMMARY.md` when done.

SUMMARY 에 반드시 적을 것:
- 배포 순서: **server 먼저(`deploy-server.sh`), 그다음 push** — push 가 곧 webapp 프로덕션 배포이고, 정적 대체 목록이 없어서 webapp 이 먼저 나가면 `/admin/launch` 가 `/launch/servers` 404 로 「발사 서버 목록을 불러오지 못했어요」 만 그린다. relay · DB 는 배포 대상 아님.
- e2e 목(`webapp/e2e/fixtures/launch.ts` /servers 분기)은 고쳤지만 Playwright 는 돌리지 않았다.
- 운영 확인 방법: 배포 뒤 `/admin/launch` 칩이 KB120 · KB117 · 교보119 · 교보112 인지, KB117 계획 저장이 relay 결과(ok 또는 skipped/failed)로 돌아오는지.
</output>
