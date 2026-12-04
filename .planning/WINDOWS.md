---
schema_version: 1
open_count: 3
waived_count: 0
fixed_count: 16
total_count: 19
last_updated: 2026-12-04T01:46:02.263Z
---

# Broken Windows Ledger

> Cross-phase defect register. With `workflow.windows_enforce` enabled, `/gsd-ship` blocks while `open_count > 0`.
> Waive with `gsd-tools windows waive <id> "<reason>"` (reason required).
> Mark fixed with `gsd-tools windows fixed <id>`.

| id | phase | kind | file | line | description | status | reason | recorded_at | resolved_at |
|----|-------|------|------|------|-------------|--------|--------|-------------|-------------|
| 1 | quick-260912-gyz | unrun-verify | webapp/e2e/specs/trading-limit-chaser.spec.ts |  | 테스트 2 의 상한가 단언을 헤더 8칸 기준으로 다시 썼으나 Playwright 미실행 — 타입만 통과 | fixed |  | 2026-09-12T03:38:03.798Z | 2026-09-12T09:27:04.998Z |
| 2 | quick-260912-k2x | unrun-verify | webapp/src/styles/globals.css |  | 밴드 경계 700/830/992 의 폭 판정이 유닛 테스트로 증명되지 않았다 — jsdom 에는 레이아웃이 없다. 근거는 목업 실측(9개 실폭 프레임 374/700/736/752/792/845/892/992/1152, 전 구간 잘림 0)뿐이고 실기기 확인은 아직이다 | fixed |  | 2026-09-12T06:13:08.087Z | 2026-09-12T13:36:06.348Z |
| 3 | quick-260912-k2x | unrun-verify | webapp/e2e/specs/trading-limit-chaser.spec.ts |  | 390px 케이스의 pane 숨김 단언을 DOM 속성에서 가시성으로 다시 썼으나 Playwright 미실행 — 타입 통과로만 확인했다 | fixed |  | 2026-09-12T06:13:08.181Z | 2026-09-12T09:27:05.107Z |
| 4 | quick-260912-mvo | unrun-verify | webapp/e2e/specs/chat.spec.ts |  | Playwright 미실행 — e2e 3파일(chat·trading-limit-chaser·trading-vi)의 새 FAB 부재/라우트 계약은 tsconfig.e2e.json 타입 통과로만 확인했다 | fixed |  | 2026-09-12T08:06:43.760Z | 2026-09-12T09:27:05.206Z |
| 5 | quick-260912-mvo | unrun-verify | webapp/src/components/trading/limit-chaser-form.tsx |  | Q-03 감시대상 세그먼트 버튼 폭(폰 67px · 와이드 78px, 접힘·잘림 0)은 목업 실측일 뿐 실기기 미확인 — jsdom 에 레이아웃이 없어 유닛으로 증명 불가 | fixed |  | 2026-09-12T08:06:55.283Z | 2026-09-12T09:27:05.302Z |
| 6 | quick-260912-mvo | unrun-verify | webapp/src/components/trading/limit-chaser-form.tsx |  | Q-06 카드 가로 패딩 8px×2 가 본문 700px 경계의 잘림 여유를 16px 갉아먹는다 — 미측정(T-mvo-07 accept) | fixed |  | 2026-09-12T08:06:55.378Z | 2026-09-12T09:27:05.395Z |
| 7 | quick-260912-mvo | unrun-verify | webapp/src/components/orderbook/orderbook-ladder.tsx |  | Q-07 240px 박스 안 초기 스크롤이 매도1/매수1 경계를 정중앙에 놓는지 브라우저 미확인 — jsdom 의 offsetTop·clientHeight 는 0 이라 정렬 effect 가 아예 돌지 않는다 | fixed |  | 2026-09-12T08:06:55.480Z | 2026-09-12T09:27:05.487Z |
| 8 | quick-260912-mvo | unrun-verify | webapp/src/components/trading/limit-chaser-client.tsx |  | Q-05 검색 입력(h-9)과 종목명 트리거 블록의 높이 차로 인한 잔여 레이아웃 점프량 미측정 — 폭·높이는 jsdom 으로 증명할 수 없다 | fixed |  | 2026-09-12T08:06:55.583Z | 2026-09-12T09:27:05.578Z |
| 9 | quick-260912-ok2 | unrun-verify | webapp/e2e/specs/trading-limit-chaser.spec.ts |  | ④ 헤더 3컨트롤(거래소 콤보·종목명 트리거·검색 입력) 동일 높이 단언은 케이스 11 이 **본문 700 밴드에서만** 잰다. 컨테이너 ≥992 밴드(뷰포트 1400 실측: 콤보 28→36 / 트리거 36 / 입력 36)는 사람이 브라우저로 잰 값일 뿐 자동 단언이 없다 — 그 밴드의 높이 회귀를 잡아 줄 기계 장치가 아직 없다 | open |  | 2026-09-12T09:27:05.670Z |  |
| 10 | quick-260912-u58 | unrun-verify | webapp/src/components/orderbook/orderbook-ladder.tsx |  | 3단 호가표 체결 셀의 체결가 예산은 7자(127,400)까지다 — 백만원대 7자리(1,234,000)는 56px 이 필요한데 와이드 48(넘침 8) · 데스크톱 49(넘침 7)로 잘린다. 이번 변경이 만든 것이 아니라 데스크톱에도 있던 선재 한계이고, 글꼴을 10px 밑으로 줄이는 것은 §2.2b 의 10px 예외 규칙을 깨므로 하지 않았다. 고가주에서 체결가가 잘린 채 표시될 수 있다 | open |  | 2026-09-12T13:36:06.444Z |  |
| 11 | quick-260912-u58 | unrun-verify | webapp/e2e/specs/trading-limit-chaser.spec.ts |  | 밴드 **전이점** 자동 단언은 아직 없다 — 테스트 12·13 이 컨테이너 344/374/736/991/832/880/960/1100 을 실브라우저로 재지만, 829↔830 과 991↔992 에서 실제로 밴드가 바뀌는지는(1px 차이로 3단 호가표 ↔ 2단 호가 / 10칸 ↔ 5단 2행) 단언하지 않는다. 경계값 자체가 틀어져도 그 사이 지점들이 초록이면 지난다 | open |  | 2026-09-12T13:36:06.535Z |  |
| 12 | 17 | deviation | relay/src/ws/fanout.ts |  | lc.arm 인바운드는 17-01 에서 계약만 놓였고 라우팅은 17-04 다 — 도달 시 error 로그로만 드러난다 | fixed |  | 2026-09-18T01:31:37.356Z | 2026-09-20T10:35:10.051Z |
| 13 | 17 | deviation | relay/src/ws/fanout.ts |  | 17-05 가 vi 스냅샷을 KRX·NXT 2프레임으로 넓혔으나 webapp 리듀서는 아직 x 를 무시하고 마지막 프레임으로 덮는다 — 17-06 이 거래소별 상태로 받는다 | fixed |  | 2026-09-20T08:44:22.645Z | 2026-09-20T09:08:20.819Z |
| 14 | 17 | unrun-verify | webapp/e2e/specs/trading-vi.spec.ts |  | 거래소 열 추가로 110초 열 인덱스를 8→9 로 옮기고 거래소 열(index 3) 단언을 더했으나 Playwright 미실행 — tsconfig.e2e.json 타입 통과로만 확인했다 | fixed |  | 2026-09-20T09:08:20.938Z | 2026-09-20T10:35:09.874Z |
| 15 | 17 | unrun-verify | webapp/e2e/specs/trading-limit-chaser.spec.ts |  | 17-11 이 더한 LED 가시성 케이스(3b)와 옛 「매수 ON」 → LED data-tone 로 바꾼 케이스 3 의 단언을 Playwright 로 실행하지 않았다 — tsconfig.e2e.json 타입 통과로만 확인 | fixed |  | 2026-09-20T10:11:21.196Z | 2026-09-20T10:35:09.962Z |
| 16 | 17 | unrun-verify | webapp/src/components/trading/limit-chaser-client.tsx |  | D-22 가 약속한 dev 서버 화면 확인(상태줄 LED 3칩 · 폰 밴드 두 줄 접힘 · 잘림 0)을 수행하지 않았다 — jsdom 에는 레이아웃이 없어 유닛으로 증명 불가. 17-07 이 17-11 의 몫으로 넘긴 항목 | fixed |  | 2026-09-20T10:11:27.743Z | 2026-09-20T11:03:39.970Z |
| 17 | 17 | unrun-verify | .planning/phases/17-gh-trade-led/17-12-PLAN.md |  | D-25 mock 게이트웨이 실기 검증 미수행 — gh-trade HEAD 재빌드가 Xcode 27.0 라이선스 미동의(sudo xcodebuild -license)로 막혔고, 실행 가능한 2026-09-13 빌드에는 78·36·37·38·krx_close_price·request_kind 가 없어 돌리면 거짓 「드롭 0」이 된다. 76/77/78 드롭 0 과 36/37/38 래치 왕복은 서버 HEAD 로만 증명된다 | fixed | 2026-09-21 장중 프로덕션 실기 관측으로 닫힘 — mock 이 아니라 실서버로. 사용자 확인 래치 LED 왕복 정상 + relay 로그 '상따 에코' 36건 · '돌파 집합 스냅샷 수신'(MsgType 78) 6건 · unknown-msg-type 0건(6시간 527행). 76·77 은 이 구간 미발화라 실수신 미관측(정직 기록) | 2026-09-20T10:35:10.140Z | 2026-09-21T09:10:00.000Z |
| 18 | 45 | unrun-verify | webapp/src/components/settlement/reflect-box.tsx |  | 45-18 · 45-12: 정산 화면 폰 360 · 390 눈 확인 미실행 — 「예수금에도 반영」 안내 줄이 두 줄일 때 · 지우기/취소 거절 문구 · 서버 간 다름 줄 링크 꺾임 · 미반영 펼침 줄 겹침. 45-15 실사용 확인에서 본다 | fixed |  | 2026-12-03T16:35:11.898Z | 2026-12-04T01:46:02.168Z |
| 19 | 45 | unrun-verify | webapp/src/components/admin/account-budget-sync.tsx |  | 45-10 · 45-11: 계좌 시트 동기화 블록 · 기준점 패널 · 목록 칩 폰 360 · 390 · 데스크톱 440 눈 확인 미실행(e2e P45-A3 는 390 가로 넘침 0 만 단언). 45-15 실사용 확인에서 본다 | fixed |  | 2026-12-03T16:35:11.995Z | 2026-12-04T01:46:02.263Z |

````json
[
  {
    "id": 1,
    "kind": "unrun-verify",
    "phase": "quick-260912-gyz",
    "file": "webapp/e2e/specs/trading-limit-chaser.spec.ts",
    "line": null,
    "description": "테스트 2 의 상한가 단언을 헤더 8칸 기준으로 다시 썼으나 Playwright 미실행 — 타입만 통과",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T03:38:03.798Z",
    "resolved_at": "2026-09-12T09:27:04.998Z"
  },
  {
    "id": 2,
    "kind": "unrun-verify",
    "phase": "quick-260912-k2x",
    "file": "webapp/src/styles/globals.css",
    "line": null,
    "description": "밴드 경계 700/830/992 의 폭 판정이 유닛 테스트로 증명되지 않았다 — jsdom 에는 레이아웃이 없다. 근거는 목업 실측(9개 실폭 프레임 374/700/736/752/792/845/892/992/1152, 전 구간 잘림 0)뿐이고 실기기 확인은 아직이다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T06:13:08.087Z",
    "resolved_at": "2026-09-12T13:36:06.348Z"
  },
  {
    "id": 3,
    "kind": "unrun-verify",
    "phase": "quick-260912-k2x",
    "file": "webapp/e2e/specs/trading-limit-chaser.spec.ts",
    "line": null,
    "description": "390px 케이스의 pane 숨김 단언을 DOM 속성에서 가시성으로 다시 썼으나 Playwright 미실행 — 타입 통과로만 확인했다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T06:13:08.181Z",
    "resolved_at": "2026-09-12T09:27:05.107Z"
  },
  {
    "id": 4,
    "kind": "unrun-verify",
    "phase": "quick-260912-mvo",
    "file": "webapp/e2e/specs/chat.spec.ts",
    "line": null,
    "description": "Playwright 미실행 — e2e 3파일(chat·trading-limit-chaser·trading-vi)의 새 FAB 부재/라우트 계약은 tsconfig.e2e.json 타입 통과로만 확인했다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T08:06:43.760Z",
    "resolved_at": "2026-09-12T09:27:05.206Z"
  },
  {
    "id": 5,
    "kind": "unrun-verify",
    "phase": "quick-260912-mvo",
    "file": "webapp/src/components/trading/limit-chaser-form.tsx",
    "line": null,
    "description": "Q-03 감시대상 세그먼트 버튼 폭(폰 67px · 와이드 78px, 접힘·잘림 0)은 목업 실측일 뿐 실기기 미확인 — jsdom 에 레이아웃이 없어 유닛으로 증명 불가",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T08:06:55.283Z",
    "resolved_at": "2026-09-12T09:27:05.302Z"
  },
  {
    "id": 6,
    "kind": "unrun-verify",
    "phase": "quick-260912-mvo",
    "file": "webapp/src/components/trading/limit-chaser-form.tsx",
    "line": null,
    "description": "Q-06 카드 가로 패딩 8px×2 가 본문 700px 경계의 잘림 여유를 16px 갉아먹는다 — 미측정(T-mvo-07 accept)",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T08:06:55.378Z",
    "resolved_at": "2026-09-12T09:27:05.395Z"
  },
  {
    "id": 7,
    "kind": "unrun-verify",
    "phase": "quick-260912-mvo",
    "file": "webapp/src/components/orderbook/orderbook-ladder.tsx",
    "line": null,
    "description": "Q-07 240px 박스 안 초기 스크롤이 매도1/매수1 경계를 정중앙에 놓는지 브라우저 미확인 — jsdom 의 offsetTop·clientHeight 는 0 이라 정렬 effect 가 아예 돌지 않는다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T08:06:55.480Z",
    "resolved_at": "2026-09-12T09:27:05.487Z"
  },
  {
    "id": 8,
    "kind": "unrun-verify",
    "phase": "quick-260912-mvo",
    "file": "webapp/src/components/trading/limit-chaser-client.tsx",
    "line": null,
    "description": "Q-05 검색 입력(h-9)과 종목명 트리거 블록의 높이 차로 인한 잔여 레이아웃 점프량 미측정 — 폭·높이는 jsdom 으로 증명할 수 없다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-12T08:06:55.583Z",
    "resolved_at": "2026-09-12T09:27:05.578Z"
  },
  {
    "id": 9,
    "kind": "unrun-verify",
    "phase": "quick-260912-ok2",
    "file": "webapp/e2e/specs/trading-limit-chaser.spec.ts",
    "line": null,
    "description": "④ 헤더 3컨트롤(거래소 콤보·종목명 트리거·검색 입력) 동일 높이 단언은 케이스 11 이 **본문 700 밴드에서만** 잰다. 컨테이너 ≥992 밴드(뷰포트 1400 실측: 콤보 28→36 / 트리거 36 / 입력 36)는 사람이 브라우저로 잰 값일 뿐 자동 단언이 없다 — 그 밴드의 높이 회귀를 잡아 줄 기계 장치가 아직 없다",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-09-12T09:27:05.670Z",
    "resolved_at": null
  },
  {
    "id": 10,
    "kind": "unrun-verify",
    "phase": "quick-260912-u58",
    "file": "webapp/src/components/orderbook/orderbook-ladder.tsx",
    "line": null,
    "description": "3단 호가표 체결 셀의 체결가 예산은 7자(127,400)까지다 — 백만원대 7자리(1,234,000)는 56px 이 필요한데 와이드 48(넘침 8) · 데스크톱 49(넘침 7)로 잘린다. 이번 변경이 만든 것이 아니라 데스크톱에도 있던 선재 한계이고, 글꼴을 10px 밑으로 줄이는 것은 §2.2b 의 10px 예외 규칙을 깨므로 하지 않았다. 고가주에서 체결가가 잘린 채 표시될 수 있다",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-09-12T13:36:06.444Z",
    "resolved_at": null
  },
  {
    "id": 11,
    "kind": "unrun-verify",
    "phase": "quick-260912-u58",
    "file": "webapp/e2e/specs/trading-limit-chaser.spec.ts",
    "line": null,
    "description": "밴드 **전이점** 자동 단언은 아직 없다 — 테스트 12·13 이 컨테이너 344/374/736/991/832/880/960/1100 을 실브라우저로 재지만, 829↔830 과 991↔992 에서 실제로 밴드가 바뀌는지는(1px 차이로 3단 호가표 ↔ 2단 호가 / 10칸 ↔ 5단 2행) 단언하지 않는다. 경계값 자체가 틀어져도 그 사이 지점들이 초록이면 지난다",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-09-12T13:36:06.535Z",
    "resolved_at": null
  },
  {
    "id": 12,
    "kind": "deviation",
    "phase": "17",
    "file": "relay/src/ws/fanout.ts",
    "line": null,
    "description": "lc.arm 인바운드는 17-01 에서 계약만 놓였고 라우팅은 17-04 다 — 도달 시 error 로그로만 드러난다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-18T01:31:37.356Z",
    "resolved_at": "2026-09-20T10:35:10.051Z"
  },
  {
    "id": 13,
    "kind": "deviation",
    "phase": "17",
    "file": "relay/src/ws/fanout.ts",
    "line": null,
    "description": "17-05 가 vi 스냅샷을 KRX·NXT 2프레임으로 넓혔으나 webapp 리듀서는 아직 x 를 무시하고 마지막 프레임으로 덮는다 — 17-06 이 거래소별 상태로 받는다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-20T08:44:22.645Z",
    "resolved_at": "2026-09-20T09:08:20.819Z"
  },
  {
    "id": 14,
    "kind": "unrun-verify",
    "phase": "17",
    "file": "webapp/e2e/specs/trading-vi.spec.ts",
    "line": null,
    "description": "거래소 열 추가로 110초 열 인덱스를 8→9 로 옮기고 거래소 열(index 3) 단언을 더했으나 Playwright 미실행 — tsconfig.e2e.json 타입 통과로만 확인했다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-20T09:08:20.938Z",
    "resolved_at": "2026-09-20T10:35:09.874Z"
  },
  {
    "id": 15,
    "kind": "unrun-verify",
    "phase": "17",
    "file": "webapp/e2e/specs/trading-limit-chaser.spec.ts",
    "line": null,
    "description": "17-11 이 더한 LED 가시성 케이스(3b)와 옛 「매수 ON」 → LED data-tone 로 바꾼 케이스 3 의 단언을 Playwright 로 실행하지 않았다 — tsconfig.e2e.json 타입 통과로만 확인",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-20T10:11:21.196Z",
    "resolved_at": "2026-09-20T10:35:09.962Z"
  },
  {
    "id": 16,
    "kind": "unrun-verify",
    "phase": "17",
    "file": "webapp/src/components/trading/limit-chaser-client.tsx",
    "line": null,
    "description": "D-22 가 약속한 dev 서버 화면 확인(상태줄 LED 3칩 · 폰 밴드 두 줄 접힘 · 잘림 0)을 수행하지 않았다 — jsdom 에는 레이아웃이 없어 유닛으로 증명 불가. 17-07 이 17-11 의 몫으로 넘긴 항목",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-09-20T10:11:27.743Z",
    "resolved_at": "2026-09-20T11:03:39.970Z"
  },
  {
    "id": 17,
    "kind": "unrun-verify",
    "phase": "17",
    "file": ".planning/phases/17-gh-trade-led/17-12-PLAN.md",
    "line": null,
    "description": "D-25 mock 게이트웨이 실기 검증 미수행 — gh-trade HEAD 재빌드가 Xcode 27.0 라이선스 미동의(sudo xcodebuild -license)로 막혔고, 실행 가능한 2026-09-13 빌드에는 78·36·37·38·krx_close_price·request_kind 가 없어 돌리면 거짓 「드롭 0」이 된다. 76/77/78 드롭 0 과 36/37/38 래치 왕복은 서버 HEAD 로만 증명된다",
    "status": "fixed",
    "reason": "2026-09-21 장중 프로덕션 실기 관측으로 닫힘 — mock 이 아니라 실서버로. 사용자 확인 래치 LED 왕복 정상 + relay 로그 '상따 에코' 36건 · '돌파 집합 스냅샷 수신'(MsgType 78) 6건 · unknown-msg-type 0건(6시간 527행). 76·77 은 이 구간 미발화라 실수신 미관측(정직 기록)",
    "recorded_at": "2026-09-20T10:35:10.140Z",
    "resolved_at": "2026-09-21T09:10:00.000Z"
  },
  {
    "id": 18,
    "kind": "unrun-verify",
    "phase": "45",
    "file": "webapp/src/components/settlement/reflect-box.tsx",
    "line": null,
    "description": "45-18 · 45-12: 정산 화면 폰 360 · 390 눈 확인 미실행 — 「예수금에도 반영」 안내 줄이 두 줄일 때 · 지우기/취소 거절 문구 · 서버 간 다름 줄 링크 꺾임 · 미반영 펼침 줄 겹침. 45-15 실사용 확인에서 본다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-03T16:35:11.898Z",
    "resolved_at": "2026-12-04T01:46:02.168Z",
    "milestone": "v1.1"
  },
  {
    "id": 19,
    "kind": "unrun-verify",
    "phase": "45",
    "file": "webapp/src/components/admin/account-budget-sync.tsx",
    "line": null,
    "description": "45-10 · 45-11: 계좌 시트 동기화 블록 · 기준점 패널 · 목록 칩 폰 360 · 390 · 데스크톱 440 눈 확인 미실행(e2e P45-A3 는 390 가로 넘침 0 만 단언). 45-15 실사용 확인에서 본다",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-03T16:35:11.995Z",
    "resolved_at": "2026-12-04T01:46:02.263Z",
    "milestone": "v1.1"
  }
]
````
