# gh-radar

## What This Is

한국 주식 트레이더를 위한 실시간 종목 정보 웹앱. 상한가에 근접한 종목을 실시간으로 스캔하고, 관심 종목의 뉴스와 네이버 종목토론방 정보를 AI가 요약하여 제공한다.

## Core Value

트레이더가 급등 종목을 빠르게 포착하고, 해당 종목의 시장 심리를 AI 요약으로 즉시 파악할 수 있어야 한다.

## Requirements

### Validated

- [x] 실시간 또는 1분 간격 데이터 갱신 — Validated in Phase 09.1: 키움 ka10027 매분 cycle (`* 9-15 * * 1-5` Asia/Seoul) 로 활성 종목 ~944 row 갱신
- [x] 상한가 다음날 이력 통계 (LIMIT-01) — Validated in Phase 12: 종목 자체 마감상한가 이벤트의 다음날 시/고/저/종 수익률을 KRX EOD 일봉으로 백테스트(`rebuild_limit_up` 야간 사전계산, event_rows=3459), 종목상세에 읽기전용 데이터 대시보드(히어로 익절률 + 분포 밴드 + 이벤트 표 + 테마 풀링)로 표시. limit-up-sync 워커 Cloud Run Job + nightly Scheduler 활성.
- [x] AI 애널리스트 챗봇 (CHAT-01) — Validated in Phase 14: 팀장(claude-sonnet-5, adaptive thinking)+전문가 5(claude-sonnet-5: 시세/테마/뉴스/상한가/웹서치) 멀티에이전트 오케스트레이션, SSE POST /api/chat(JWT 검증), 로그인 사용자별·종목별 히스토리(conversations/messages RLS 8정책), 전역 FAB+챗 시트+/chat 페이지, 마크다운/스텝퍼/미니카드/인용/미니차트 렌더. production 라이브(첫 토큰 ~0.5s, web_search POC PASS). 면책 문구는 사용자 지시로 미표기.
- [x] GH Trade 모바일 앱 (MOBILE-01) — Validated in Phase 21: Capacitor Remote-URL 셸(iOS·iPadOS·Android `com.ghtrade.app`)이 운영 웹 https://trade.jx1.io 를 로드 · 네이티브 하단 플로팅 탭바 5탭(라벨 없는 캡슐 · 키보드/키패드 즉시 숨김) · pull-to-refresh · 네이티브 Google 로그인 → signInWithIdToken · 오프라인 폴백 · 인앱 브라우저 · 테마 동기화(기본 다크). UAT 4차 실서버 30/30 pass · 재검증 R2 15/15 (2026-09-26). 스토어/TestFlight 배포는 별도 phase
- [x] DMA 다중 서버 · 웹 Admin 유저 관리 (ADMIN-01~12) — Validated in Phase 29: 서버 레지스트리 4대(KB120·KB121·KYOBO119·KYOBO127, `dma_servers`) · 웹 Admin(`/admin/users` · `/admin/servers`)에서 허용 gmail·역할·DMA 유저·계좌·등록 서버·계좌별 주문 서버(G-1)를 편집하면 relay 가 서버별 관리자 연결(44/86/87)로 즉시 반영 · (유저, 서버) 세션 · 옛 서버 전략 끄기(sweep) · 운영(교보119·KB120) 보존 배포 relay 183ea9c8. 3라운드 갭 클로징 뒤 검증 passed(override 1 — R3-01 IP/MAC 87 캐시, IP/MAC 작업과 함께). 두 번째 서버 켜기 전 결정 남음(29-53-SUMMARY)

- [x] 실시간 상한가 근접 종목 스캔 (등락률 기준값 조절) — Validated in Phase 5·05.2·09.1 (v1.0)
- [x] 종목 검색 기능 — Validated in Phase 6·06.1 (v1.0)
- [x] 종목별 뉴스 수집 및 AI 요약 — Validated in Phase 7·07.1·07.2·13·14 (v1.0, 요약은 홈 AI 분석·챗봇으로 흡수)
- [x] 종목별 네이버 종목토론방 수집 및 AI 분류 — Validated in Phase 8·08.1 (v1.0, Haiku 분류는 비용으로 비활성)
- [x] 로그인(Google OAuth) + 관심종목 — Validated in Phase 06.2 (v1.0, 이메일/비번 AUTH-01 은 Deferred)
- [x] GH Trade 테스트 배포 (iOS TestFlight · Android Firebase APK) — Validated in Phase 22 (MOBILE-02, v1.0)
- [x] KB 계좌별 주문자 IP/MAC (IPMAC-01~05) — Validated in Phase 30: relay R3-01(op 1/3 직전 op 5 재조회 · 실패면 44 미송신) · R3-02(공유 계좌 추가 시 다른 유저 IP/MAC 되싣기) · 웹 Admin 계좌 카드 편집(계좌명 · IP/MAC, 표시는 `10.41.1.124` · `1C:FD:08:7D:97:8E`, 저장 · 비교는 정규화값) · 공유 계좌 IP/MAC 동시 반영(gh-trade 261011 op 3 전파 + 웹 안내 줄) · KB 운영 서버 IP/MAC 설정 보류 해제. 배포 relay 2234a1b5 · server 00061-fvv · webapp 34f145b1, 실서버 UAT 2라운드 pass(KB120). 남은 비차단: KB121 전파 배포 확인 · 실주문 전문 IP/MAC 회선 관측
- [x] 상따 금액(만원) 단위 (AMT-01~04) — Validated in Phase 31: 웹 `lc.set` 재제출이 C# 단말 칸의 만원 원값을 지우지 않는다(금액 8필드 되싣기 · 구 탭은 relay 가 에코 원값으로 보충) · 수량 8칸 두 줄 행(위 만원 / 아래 주) · 시트 환산 안내 · 주문로그 「N만(M주)」 · /me 「후매수 최소(만원)」(84 `post_buy_floor_amount` · 42 12값). gh-trade feature 병합 뒤 생성물 마커 e5b4fbca 일치. UAT 4/4 · 재검증 R2 passed 4/4 (2026-10-12)
- [x] 계좌 축 정리 (AXIS-01~05) — Validated in Phase 32: 작업대 계좌 선택 = 화면 범위(전략 카드 · VI 스트립 · VI 설정 행 · 토스트는 전 계좌 + 계좌 줄 · 누르면 계좌 전환) · 상단 줄 한 줄 필(「정규」 배지 · 사운드 토글 제거 → /me 「이 기기」 카드) · /me 탭 위 계좌 칩이 현황 · 잔고 · 주문 · 설정을 거름 · 「이 계좌 끄기」(전체 비활성화 제거) · 매매설정 서버별(relay `serverKey` · 84 캐시 `(userId, serverKey)` · 42 지정 서버 라우팅) · VI 계좌별(gh-trade Phase 33 61 슬롯). 리뷰 수정 WR-01~06 배포 relay·push 57c19e5e, KB120 · KYOBO119 UAT 4/4 pass (2026-10-16)
- [x] 매집감지 보고서 — Validated in Phase 34: gh-trade 119 밤 배치 `accum_flow.ndjson.gz` → `limitup_accum_flow`(37열 + payload · 90일 purge · commit_day 10번째 쌍) · 선택 파일 재적재 감지 일반화(`accum_flow_backfill`) · 목록/상세 분리 RPC · 「분석 › 매집감지 보고서」 `/analytics/accum`(KPI 4칸 · 배지 · 흐림 · 펼침 시 순수 SVG 3판 차트 · 사이클 표 · 손익 · 판정 기준 · 「KYOBO119 판정 기준」) · 10/19 · 10/20 kind 16 소급(37 · 48행). 배포 워커 b35c0494 · server 00066 · webapp d318ef96, 라이브 UAT 「전부 이상 없음」 (2026-10-21). 리뷰 WARNING 5건은 후속(34-REVIEW-DISPOSITION)
- [x] 발사 경계 지도 어드민 — Validated in Phase 35: gh-trade 16:00 Q16 · 09:00:30 N/A 발사 결과를 저널 80 kind 17·18 로 받아 DB 쪽 해석으로 `launch_heads` · `launch_pieces` 적재(relay 무변경) · 10/12~10/26 백필 · 어드민 날짜별 발사 주문 내역 + 발사 경계 지도(서버×시장 4패널 SVG) · 범위 7 발사 계획 어드민(relay op 8·9·94 · 변경 이력 표 · 저장 결과 offline/timeout 구분과 다시 읽기). 코드 리뷰 4라운드(1~3차 16건 fixed · 4차 Info 3건 deferred), VERIFICATION-R4 7/7, UAT 6/6 pass (2026-11-01)
- [x] 틱 전문 뷰어 — Validated in Phase 37: `/analytics/ticks` KRX·NXT 전 종목 08:00~20:00 틱 전문(B6·A3·B9·R8·C3) 수신순 재생 · 슬라이더 · ms 시각 점프 · 좌우 키 틱 이동 · 그 틱 호가창 10단 · 전문 목록(수신순↔거래소순) · 체결 버스트(주문 묶기) · 거래대금 · 팀 거래정보(5창구 평균단가법). 공급 두 갈래 — 당일 = 119 인덱서 + radar-gw tickgw 종목 단위 요청형(서버 캐시 · 자동 증분 · 19:55 따라잡기 · 20:01 마감 마무리 · 20:10/20:40 승격) · 과거 = `gs://gh-trade-tick-archive` 원본 Cloud Run Job 변환 → 종목·날짜 격자. 검증 R2 12/12 · 리뷰 3라운드 수정 · UAT 3/3 pass(11-04 첫 밤 승격 16/16 · 캐시 192MB) (2026-11-04)
- [x] 틱뷰어 우리 주문 · 체결 표시 — Validated in Phase 38: `tick_own_for_user` RPC(가시 계좌 · 어드민 · 켜진 서버 · jsonb 1회) → `GET /api/ticks/own` → 브라우저 shared `matchOwnFills` 짝짓기(10/30 401/406) · 근거 특정(호가 B6 29/29 · 앵커 100/100) → 전문 목록 칩 · 주문 줄 · 짝 없음 줄 · 둘째 레일 · 카드 「◆ 우리 주문 #…」 · 오른쪽 열 「우리 주문 n」 탭 · 차트 ◆ ○ · 제목 줄 알약 [ ]
- [x] 체결 앱 푸시 알림 — Validated in Phase 40: 주문 체결 · 거부 · 서버 취소 · 자동매도 시작/완료를 GH Trade iOS · Android 앱으로 한 줄 푸시. relay 저널 적용 결과 → DB 판정 RPC `dma_push_claim`(주문당 첫 체결 + 전량 체결 · 송신 로그 UNIQUE 로 재생 · 재시도 중복 0 · 계좌번호 비노출) → iOS APNs 직접(.p8 · Secret Manager) · Android FCM v1(VM SA · Firebase 는 Android 만). 기기별 켜기 · 탭하면 주문로그 착지 · 앱 앞 배너 시 작업대 주문 토스트 숨김. 검증 5/5 · 실기기 UAT 통과(11-09) · 리뷰 경고 7 open (2026-11-09)
- [x] 틱뷰어 봉 차트 겹쳐보기 — Validated in Phase 42: `/analytics/ticks` 차트 카드 제목 줄 「선 차트 | 봉 차트」 스위치(기억 · 보던 구간 유지) → 순수 SVG 봉 차트(라이브러리 없음 · 브라우저 집계 1 · 5 · 10 · 15 · 30 · 60분봉 · 자동 단위 · 거래대금 막대) · 이동평균(봉 단순 · 지수 · 일 단순 · 최대 6개 · 브라우저 기억) · 수익률 판(당일 = 패널 `teamKpiAt` · 누적 미실현) · 누적 평단(RPC `accum.avg_px` 한 키) · 팀 원 · 우리 ◆ ○ · 값 띠 · 캡션 · 선 차트와 같은 조작. 기존 선 차트는 선택 입력만 더함(diff 범위 게이트). 검증 7/7 · 운영 UAT 12/12(폰 · PC) · 리뷰 경고 3 open (2026-11-13)
- [x] 한투 뉴스 · 공시 피드 — Validated in Phase 41: 한국투자증권 Open API 「종합 시황/공시(제목)」(`FHKST01011800`)을 새 상주 워커 `kis-news-sync`(Cloud Run Job · 임대 1개 · 평일 `07:00` ~ `20:00` 빠른 창 · 초당 5건 · 토큰 하루 1회 발급 가드)가 전체 최신 · 공시 F/G · 종목별 조회로 받아 `kis_news` 에 저장 → 네이버 뉴스와 shared `mergeStockFeed` 로 한 목록(같은 기사 합치기 · 공시 배지 · 자료원 항상 표기) → 인증 없는 묶음 조회 `GET /api/news/by-stock`(100코드 · 종목별 수집 시각)로 webapp 네 자리(돌파 표 · 상따 카드 띠 · 종목 뉴스 · 홈 AI 공시 재료)와 gh-trade 클라에 제공. 재료 없는 자동 기사(시세 한 줄 · 시황 · 수급) 숨김 · 네이버는 제목에 종목명(별칭 18개) 있는 기사만. 공시 지연 중앙 3.3초 · 하루 91,179회(자체 상한 46%) · 검증 8/8 · UAT 통과 · 리뷰 차단 2 · 경고 11 open (2026-11-13)
- [x] 공시 텔레그램 알림 — Validated in Phase 43: 새 상주 워커 `dart-alert`(Cloud Run Job · 5분 깨움 · DB 임대 · 평일 `07:00` ~ `20:00` 5초 바퀴)가 금감원 OpenDART 공시검색으로 공개매수 D004 · 주요사항보고서 B001(유상증자 · 합병 등 허용 종류) · 거래소 수시공시 I001 · 시장조치 I003 · 최대주주 소유주식 변동 I004 · 임원ㆍ주요주주 거래계획 D005 를 받아 팀 텔레그램 단체방에 두 줄 알림(DART 원문 링크 · 출처). 접수번호 UNIQUE 로 한 번만 · 키 2개 키별 예산 15,000 · 한도 신호 시 그 키만 멈추고 탐침 재개 · 5분 넘게 멈추면 「멈췄습니다」 글 · 운영자 메일 · 아침 전날 확인. 처음 봄 → 보냄 지연 p50 1.6초 · 검증 7/7(R2) · UAT 6/6 · 리뷰 2라운드 34건 전부 수정 (2026-11-16)
- [x] 어드민 정산 — Validated in Phase 44: `/admin/settlement` 한 화면에서 3인 팀 정산 묶음 2개(현중 · 근형 5 : 5 / 쥬니 4 : 3 : 3 · 원금 4억 넘는 수익부터 · 손실 −1억까지 쥬니 혼자)의 사람별 수익 몫(수익 = 예수금 − 넣은 돈 · 손익 보정 없음) · 정산 확정 기록(서버 계산 · 최근 것만 취소) · 계좌 거래 4종(저장 때 예수금 자동 반영 스위치 · 목표값 대조로 이중 반영 · 미되돌림 방지) · 「명의 대 몫」 과 계좌이체 누적. 검증 13/13(R2) · UAT 7/7 · 리뷰 11건 전부 수정. 11-21 quick 으로 trader 에게 정산 · 매매손익 메뉴만 여는 권한 추가 (2026-11-22)
- [x] 서버 간 예수금 동기화 — Validated in Phase 45: 같은 계좌를 두 매매 서버(KB120 · KB117 / 교보 119 · 112)가 함께 쓸 때 한 서버 체결의 예수금 증감을 relay 가 저널 체결 행에서 (계좌, 출처 서버)별로 합쳐 op 11 로 다른 서버에 전달하고, 서버가 (계좌, 출처 epoch)별 위치를 쥐어 중복을 막는다. 계좌별 「기준점 맞추기」 로 켜고 「멈춤」 으로 끈다 · 켜진 계좌의 사람 예수금 쓰기는 체결이 멈춘 뒤에만. 12-04 계좌 4개 켬 · 첫 장중 다섯 방향 원 단위 일치(gh-trade 서버 로그 대조). 검증 13/13(R2) · 리뷰 20건 중 19 수정 (2026-12-04)
- [x] 매매진단 챗봇 — Validated in Phase 39: 「왜 이 주문이 나갔나/안 나갔나」를 AI 애널리스트에 직접 묻는다. 팀장(Sonnet 5)이 읽기 전용 「주문 진단」 전문가(`claude-opus-5-5` 도구 루프)를 부르고, 전문가는 주문·체결·전략 이벤트·상태전이(kind 9)를 RPC `dma_diagnosis_for_user` 1회로, 시세는 오늘 tickgw · 지난 날짜 격자/변환으로 본다. 계좌 범위는 `req.userId` 서버 강제(도구 스키마에 계좌 칸 없음). 답은 결론 한 줄 + 쉬운 말 + 시각 표 + 행마다 틱 칩 + 접힌 서버 기록 원문. kind 9 는 gh-trade 가 11-06 켬(CfgSubmit · Auto* 11종 · SysDisableOne · SysKillSwitch)

### Active

- [ ] gh-trade 인박스 처리 — 새 노트가 오면 처리 · ~~KB 계좌별 주문자 IP/MAC~~ Phase 30 완료 · ~~상따 금액 단위~~ Phase 31 완료
- [ ] 운영 중 발견되는 버그 수정 · 자잘한 기능 추가 (v1.1 상시)
- [x] CLAUDE.md 다이어트

### Out of Scope

- 미국 주식 — 한국 시장만(v1.0 그대로 유효)
- 실시간 알림/푸시 — 계속 범위 밖(relay `/healthz` 알림은 운영 감시로 별개)
- Play 스토어 배포 — 개발자 인증 뒤 새 phase(2026-10-11 Phase 23 제거)
- 이메일/비밀번호 로그인(AUTH-01) — Google OAuth 로 충분, 요청 있을 때만

## Current State (v1.0 shipped 2026-10-11)

- 운영: webapp https://gh-radar-webapp.vercel.app · 트레이딩 https://trade.jx1.io (push = 프로덕션 배포) · relay(Cloud Run, VPN 으로 KB/교보 gh-trade 서버) · 워커 Cloud Run Job 7종(master/intraday/news/discussion/theme/limitup/home-sync)
- 모바일: GH Trade iOS TestFlight · Android Firebase APK(Play 는 인증 대기)
- 37 phase · 432 plan · quick 130건 → `.planning/milestones/v1.0-*` 로 아카이브
- 열린 운영 항목: 두 번째 DMA 서버 켜기 전 결정 · ~~KB IP/MAC 설정 보류(R3-01)~~ 해제(Phase 30) · KB121 IP/MAC 전파 배포 확인 · 실주문 IP/MAC 회선 관측 · D-25 래치 실기 관측(Xcode 라이선스) · smoke INV-9 첫 실행

## Current Milestone: v1.1 운영 유지보수

**Goal:** 목표 기능 없이, 운영 중인 프로덕트의 버그 수정 · 자잘한 기능 추가 · gh-trade 인박스 계약 반영을 작은 단위로 처리한다. 마일스톤은 작게 유지하고 주기적으로 마무리한다(토큰 비용).

**Target features:**
- 인박스 KB 계좌별 주문자 IP/MAC — relay R3-01(계획 직전 op 5 재조회) · 웹 Admin 계좌 편집 입력칸 2개 · gh-trade 질문 3개 답
- 인박스 상따 금액 단위 — `lc.set` 재제출 때 금액 8필드 에코값 되싣기 · 84 `post_buy_floor_amount` 표시(「만(주)」 UI 도입은 결정 사항)
- CLAUDE.md 다이어트 — quick 1건
- 운영 버그 · 소규모 기능 — 발생 시 `/gsd-quick`·`/gsd-fast`, 로드맵 phase 없음

**보류(v1.1 밖):** 두 번째 DMA 서버(KB121·KYOBO127) 켜기 전 결정(R3-03/05/06 · 51 계좌 필터) — 켤 계획이 생길 때 별도 phase.

## Context

- 대상 시장: 한국 주식 (코스피/코스닥) · 실거래는 KB·교보 DMA(gh-trade 서버)
- 시세: 키움 REST(매분) + KRX EOD 일봉 · 실시간 호가는 relay 공유 연결 · 뉴스: Naver Search API + 한투 Open API 뉴스·공시 제목(상주 워커 `kis-news-sync`) · 종목토론: Bright Data 경유 배치
- AI: Claude API — 챗봇 Sonnet 5 · 분류 Haiku 4.5(비활성)
- 프론트엔드: Next.js 15 + Tailwind 4 + shadcn/ui → Vercel · 모바일 Capacitor
- 백엔드: Express(Cloud Run) · relay(Cloud Run + WireGuard radar-gw) · 워커 Cloud Run Job
- 데이터베이스: Supabase (RLS · RPC)

## Constraints

- **Budget**: 무료 API 활용 우선, API 호출 비용 최소화
- **데이터 갱신**: 실시간이 이상적이나, API 제한 시 1분 간격 폴링 허용
- **배포 환경**: 프론트 Vercel, 백엔드 Cloud Run (컨테이너 기반)
- **법적**: 크롤링 시 robots.txt 준수, API 이용약관 준수

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Claude API로 뉴스/토론방 요약 | 사용자 선호, 한국어 요약 품질 우수 | ⚠️ Revisit — 요약은 홈 AI 분석·챗봇으로 흡수, 토론 Haiku 분류는 비용으로 비활성 |
| v1에 로그인+관심종목 포함 | Phase 7 뉴스 배치가 "사용자별 관심종목"을 타겟팅해야 트레이더 유즈케이스 완성 (2026-04-16 v2→v1 승격) | ✓ Good — Phase 06.2 (Google OAuth · 홈 인증 게이트) |
| 상한가 기준값 사용자 조절 가능 | 트레이더마다 전략이 다름 | ✓ Good — Phase 5 스캐너 |
| 공유 KB 계좌 IP/MAC 은 모든 보유자에 함께 반영(Phase 30 D-18) | gh-trade 가 같은 계좌번호의 라우팅 값(지점·거래자·IP·MAC)을 사용자 간 한 벌로 강제 — 사용자별 op 3 으로는 바꿀 수 없음 | ✓ Good — gh-trade op 3 원자적 전파(261011) · KB120 실서버 확인 |
| 실시간 시세 소스: KIS → 키움 OpenAPI 전환 | KIS REST 폴링 한계 (per-stock N+1, rate limit) → 키움 ka10027 페이지네이션 단일 호출로 활성 종목 매분 갱신. Direct VPC Egress + Static IP whitelist 필수. | Phase 09.1 (2026-05-15) — KIS 완전 폐기 |
| 캔들스틱 차트 채택 (Out of Scope 정책 반전) | 2026-05-15 사용자 명시 — 상세 페이지 자체 완결성 우선, TradingView/키움과의 차별화보다 트레이더가 화면 전환 없이 가격 흐름을 즉시 파악하는 가치 우선. RESEARCH 비교 후 lightweight-charts 5.2.0 lock-in. | Phase 09.2 |
| 모바일 = Capacitor Remote-URL 셸 + 네이티브 탭바/로그인 (Phase 21) | 웹 한 벌을 운영 URL 로 그대로 쓰고(middleware 인증·OAuth callback 때문에 static export 불가), Google 이 WebView OAuth 를 막아 네이티브 Sign-In 이 필수 | ✓ Good — UAT 4차 30/30 (2026-09-26) |
| 시세는 relay 공유 연결 1개로 팬아웃 (Phase 26) | 유저별 DMA 세션 구독이면 같은 시세가 VPN 구간에 N 벌 흐르고 주문 통보가 시세 뒤에 줄을 섬 → 관찰자 로그인 quote 역할(주문 권한 0) 연결 1개 · 참조계수 `isin\|ex` 전역화 · 캐시 공유 · PRICE 필터 relay 이관. 폴백 없음이라 `/healthz` 503 축으로 감시 | ✓ Good — 첫 거래일 UAT (a)~(e) pass (2026-10-01) |
| 주문로그·잔량진행률은 gh-trade 서버 StrategyEvent(80 별도 seq)·QueueProgress(83)를 진실 원본으로 relay 가 적재·팬아웃 (Phase 25) | 웹이 문구를 파싱하거나 진행률을 재계산하면 클라(WinForms)와 갈라짐 → 값은 서버가 정하고 웹은 표시만. 계약 변경(수동/VI group 7·8 · first_filled · 추가매수 포기 수량)은 gh-radar relay·웹 먼저 배포 → 서버 나중 | ✓ Good — UAT 7/7 pass · Nyquist validated (2026-10-03) |
| 자동매도는 gh-trade 서버(Phase 28)가 진실 원본 — gh-radar 는 relay 중계(41 바로시작/중지 · 42/43/84 사용자 설정 · schema 4 요청 4필드 · 에코 4필드)와 웹 표시·조작만 (Phase 27) | 상태 전이·매도 판단은 서버가 하고 웹은 에코(`auto_sell_state` 등)·저널 kind 11~14 를 그대로 보여 준다. 「미반영」은 낙관 반영 없이 기대 전이로만 해제. /me 기본설정은 84 캐시 + 1칸 전체 교체(42), present=false 면 내장 기본값 표시만 | ✓ Good — 첫 거래일 UAT 5/5 pass · 재검증 R2 passed 12/12 · Nyquist validated (2026-10-10). R2 Warning 2(「미반영」 잔존 표시) 미처리 |
| 상한가 특징은 gh-trade 가 진실 원본 — 장중 85 LimitFeature 는 relay 가 FULL 구독에만 1초 중계, 밤 보고서는 119 export 를 radar-gw 21:00 pull → GCS → limitup-sync 21:20 날짜 단위 교체 적재 (Phase 28) | 웹이 특징을 재계산하면 WinForms 와 갈라짐 → 값·문장(`facts.text`)은 서버가 정하고 웹은 표시만. 119 는 외부에서 못 들어가 radar-gw 가 읽기 전용 rrsync 키로 당겨 옴. 보고서는 export 열로 자립하고 `limit_up_events` 조인은 종목상세 링크·다음날 이력과 함께 Deferred | ✓ Good — UAT 7/7 pass · 재검증 R2 passed 12/12 · Nyquist validated (2026-10-10) |
| DMA 다중 서버 — 레지스트리는 gh-radar DB(`dma_servers` · 계좌 등록 의도), 계좌 설정 정본은 gh-trade 서버 users.toml(87 스냅샷) · relay 가 서버별 관리자 연결로 반영 (Phase 29) | 서버 4대를 웹에서 관리하되 서버가 각자 계좌·전략을 소유 → 의도는 DB, 반영 결과는 서버 87 로 대조(칩). 계좌별 주문 서버(G-1)는 지정 ?? 기본 서버 ?? 유일 등록 서버 규칙 한 벌(shared `resolveEffectiveOrderServer`)로 relay · Admin 이 같이 판정 | ✓ Phase 29 (운영은 지정 0 · 두 번째 서버 꺼짐 — 켜기 전 결정 남음) |
| 틱 공급은 두 갈래 — 당일은 119 인덱서 종목 단위 요청형(tickgw), 과거는 GCS 원본 클라우드 변환 · 승격은 fail-closed (Phase 37) | 119 에 부하를 주지 않으면서 당일 지연(기록 1초 + 전송)과 과거 전 종목을 함께 얻으려고 gh-trade-ac 와 합의(11-02). 압축·불량 레코드로 구멍 난 하루는 승격하지 않고 nightly/요청 변환 몫으로 넘긴다 — 완결성 우선, 승격률은 따라잡기 · 캐시 상한으로 보전 | ✓ Good — 2026-11-04 첫 밤 승격 16/16 failed 0 · UAT 3/3 |
| 우리 주문 · 체결은 틱이 있는 브라우저에서 짝짓는다 — server · RPC 는 저널 행만 (Phase 38) | 틱 격자는 브라우저에만 있고 A3 에는 계좌 · 주문번호가 없다 → 짝짓기 · 근거 특정은 shared 순수 함수(오라클 픽스처로 잠금) · RPC 는 가시성 · 켜진 서버 필터만. 그날 「우리 주문」 표는 UAT 에서 오른쪽 열 탭으로 분리(D-07 뒤집기 · 스케치 026 A) | ✓ Good — 2026-11-03 배포 · UAT ok · 검증 21/21 (리뷰 Warning 5 open) |
| 체결 푸시 판정은 DB RPC 한 곳, 송신은 relay 적용 결과 뒤에서만 (Phase 40) | 주문 · 판정 경로(gh-trade · relay 저널 적용)를 건드리지 않고(diff 0) 재기동 커서 재생 · 응답 유실 재시도에도 같은 알림을 두 번 보내지 않으려면 송신 권리를 DB UNIQUE 가 한 번만 줘야 한다. iOS 는 Firebase 없이 APNs 직접, Android 만 FCM(D-17 부분 번복) | ✓ Good — 2026-11-07 배포 · 11-09 UAT 통과 · 송신 실패 0 (리뷰 경고 7 open — 응답 유실 시 묶음 소실 · FCM 404 일괄 삭제 등) |
| 틱뷰어 봉 차트는 새 컴포넌트 + 전환 스위치로 나란히 — 기존 선 차트는 건드리지 않는다 (Phase 42) | 채택 여부를 써 보고 정하려면 같은 종목 · 날짜를 번갈아 봐야 하고, 아니면 새 파일 · 스위치만 지우면 원래대로여야 한다. 봉 · 이동평균은 세션 메모리 체결로 브라우저 집계(서버 무변경) · 누적 평단만 RPC 키 하나 · 차트 라이브러리 대신 순수 SVG(팀 원 · 계단 · 구간 합계와 한 좌표계). NXT 화면 일 이동평균은 KRX 일봉 종가 | ✓ Good — 2026-11-13 운영 UAT 12/12 · 채택 · 폐기 결정은 사용 뒤(D-04) |
| 한투 뉴스 · 공시는 상주 워커 하나가 받고, 사용자 · gh-trade 는 gh-radar 묶음 조회만 본다 (Phase 41) | 한투는 공식 쿼터 API 라 호출량이 사용자 수와 무관해야 하고 토큰 발급은 하루 1회 · 알림톡이 간다 → 임대 1개 상주 Job 이 토큰 · 호출을 독점. gh-trade 는 HTTP 조회(선례 ThemeLookup) — .fbs · 실거래 서버 무변경. 한투는 제목만이라 원문 링크 · 요약은 네이버 몫으로 합치고, KRX F000 직수신은 지연이 문제 될 때 후속 | ✓ Good — 2026-11-12 배포 · UAT 통과 · 공시 지연 중앙 3.3초 (리뷰 차단 2 open — 쪽 넘김 커서 · 새 글 기준선) |
| 공시 알림은 OpenDART 공식 API 폴링 + DB 임대 상주 Job, 키마다 공시 유형을 나눠 따로 예산 (Phase 43) | 한투 news-title 에는 공개매수 · 금감원 보고서류가 없고 KIND 는 DART 보다 같거나 늦으며 RSS 는 지분공시가 빠진다 → OpenDART `list.json` 이 유일한 공식 경로. 5초 바퀴로 유형을 넓히자 한 키 75% 를 넘어 키 2개로 나누고(키 1 공개매수 · 주요사항 / 키 2 거래소 공시류) 카운터 · 한도 판정 · 장애 판정을 키별로 독립 | ✓ Good — 2026-11-13 배포 · 11-16 재배포 a94cba72 · UAT 6/6 · 키 1 여유 약 240 (B001 하루 100건 초과 날은 키 1 만 멈출 수 있음 — 수용) |
| 정산은 예수금 기준 · 예수금 반영은 목표값 대조 한 판정으로 (Phase 44) | 수익을 손익 집계가 아니라 「예수금 − 넣은 돈」 으로 잡아 시작값 · 손익 보정을 없앴고, 거래 저장이 매매 서버 예수금을 바꾸므로 timeout 이지만 실제로 들어간 반영을 다시 보내거나 안 되돌리는 일이 생긴다(리뷰 CR-01) → shared `reconcilePend` · `appliedEffectAt` 한 판정을 다시 반영 · 고치기 · 지우기 · 정산 취소 네 길이 함께 쓰고, 못 읽으면 409 | ✓ Good — 11-21 재배포 a3ec92d0 · 11-22 UAT 7/7(운영 반영 → 고치기 → 지우기) |
| 서버 간 예수금은 값 덮어쓰기가 아니라 체결 증감 전달 · 위치는 서버가 쥔다 (Phase 45) | op 6 덮어쓰기는 다른 서버 체결 손익을 지운다 → relay 가 저널 E 행 `realized_pnl_krw` 를 합쳐 op 11 증감으로 보내고, 중복 방지 위치는 서버 users.toml 이 정본(relay 는 86 · 87 로만 읽음). 사람 쓰기는 「따라잡음 + 10초 조용」 게이트 · 기준점 맞추기로만 켬 | ✓ Good — 12-04 배포 2c4b9644 · 4계좌 다섯 방향 원 단위 일치 |
| 주문 진단은 전문가 하나 · 계좌는 서버가 묶고 모델은 고르지 못한다 (Phase 39) | 진단은 판정표 원문 · 세 시계 · 단일가 bs 공백 같은 깊은 규칙이 필요해 Opus 전문가 하나에 몰고 팀장은 Sonnet 유지. 사람이 끈 「해제」 도 kind 9 로 남겨야 「안 나간 이유」 를 답할 수 있어 gh-trade 에 Sys 기록을 추가 요청(11-06). 답변 모양은 목업 A(요약+표) | ✓ Good — UAT 8/8 · 11-09 운영 진단이 상태전이 인용 |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-04 after Phase 45*
