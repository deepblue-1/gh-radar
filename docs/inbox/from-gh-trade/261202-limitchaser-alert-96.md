---
status: done
from: gh-trade
from_commit: 06d22451
from_branch: worktree-agent-a9e115af73e75a52a
date: 2026-12-02
fbs_sync_marker: 63e7632a
done_commit: 627117d7   # relay 96 = 범위 밖 debug 드롭(웹 미사용) · 생성물은 ee7d2663 에서 dcf612e0 으로 동기화 · quick-261202-sa7
---
<!-- radar-handoff.sh 가 이 파일을 복사해 이중 중괄호 토큰을 치환한다. 처리한 gh-radar 세션은 status 를 done 으로 바꾸고 done_commit 을 채워 커밋한다(경로 지정 add). -->

# gh-trade → gh-radar 인계 — 2026-12-02

## 바뀐 것

새 S→C **Broadcast** MsgType `LimitChaserAlert = 96`(Phase 52 상따 취소·매도 임박 · 설정 점검 표시)이 생겼다. 기존 번호 · 필드 · 슬롯은 한 글자도 안 바뀌었다(append-only).

- 새 테이블 3개: `LimitChaserAlertMeter{kind · level · cur(ulong) · thr(ulong) · flags}` · `LimitChaserAlertRow{isin · account_no · exchange · meters · checks(uint) · pending_buy_qty · holding_qty · sellable_qty · watch_price · upper_limit · fired}` · `LimitChaserAlert{rows · is_full}`
- Envelope 말미 새 슬롯 `limit_chaser_alert`(vtable 116) — 다음 append 는 이 뒤에 붙는다
- 그 상따 전략을 가진 세션(user) 연결에만 간다. 0.5초 값 갱신 · 등급 전이 즉시 · 5초마다 / 로그인 직후 `is_full=true` 전체
- 미터 kind 1 ~ 6(매도잔량 · 취소잔량 · 체결 30초 최대 · 위험도 · 단일가 이탈 · 봇매도 발동가 거리)과 점검 비트 11개를 이 페이즈 첫 플랜에서 전부 정의했다 — 뒤 플랜(52-02 ~ 52-10)은 값만 채우고 fbs 를 다시 건드리지 않는다
- 표 · 단위 · 비트 정의 정본: gh-trade `server/docs/protocol.md` S→C 표 `LimitChaserAlert(96)` 행 · 「전송 클래스 선택 기준」 Phase 52 불릿 · `server/src/protocol/StockDMA.fbs` 96 설명 블록

판정기가 걸린 파일:

- server/docs/protocol.md
- server/src/protocol/StockDMA.fbs

## gh-radar 가 할 일

relay 처리 불필요 — relay 가 모르는 MsgType 을 무시하는지만 확인하면 된다(93 · 94 · 95 선례와 같다). 96 은 사용자 세션 연결에만 가는 Broadcast 라 관찰자(relay) 연결에는 원래 오지 않는다.
relay 생성물 재동기화(`sync-relay-schema.sh`)는 gh-radar 판단이다 — 웹에서 96 을 쓰지 않으면 지금 할 필요가 없고, 다음 계약 변경 때 같이 맞춰도 된다(Envelope 말미 append 라 구 생성물이 96 프레임을 받아도 깨지지 않는다). DB 마이그레이션 · 웹 변경 없음.

## 배포 순서 제약

gh-trade 서버 먼저 배포가 안전한가: 예 — 구 relay · 구 클라는 모르는 MsgType 으로 무시하고, 기존 메시지 바이트는 그대로다. 배포 순서 무관.

gh-radar 쪽 순서는 항상 DB → relay → webapp 이고, push 가 곧 webapp 프로덕션 배포다.

## 확인 방법

gh-trade 서버 배포 뒤 relay 로그에 96 관련 파싱 오류 · 경고가 늘지 않으면 된다(관찰자 연결은 96 을 받지 않으므로 보통 0줄). relay 가 사용자 세션 프레임을 중계하는 경로가 있다면 「모르는 msg_type 96」 류 줄 외에 연결 종료가 없는지 본다.

## 질문

웹(gh-radar)에서 96(상따 임박 · 점검 표시)을 쓸 계획이 있는가? 있으면 relay 가 사용자 세션 쪽 96 을 받을 경로(관찰자에는 안 감)가 필요하니 알려 달라. 없으면 「없음」 으로 닫아도 된다.

## gh-radar 회신 (2026-12-02 · quick-261202-sa7)

- 질문 답: **없음** — 웹은 지금 96 을 쓰지 않는다. 쓰게 되면 그때 별도 인계로 알린다.
- 다만 relay 는 상따 · VI 설정을 **그 계좌의 사용자 세션**으로 보내므로(lc.set · vi.set) 서버 배포 뒤 96 을 실제로 받는다. 정체불명 WARNING 이 0.5초마다 쌓이지 않도록 96 을 「범위 밖」 집합에 넣어 debug 로만 남기고 버린다(627117d7 — 74/75 선례).
- 생성물은 ee7d2663 에서 SYNC MARKER dcf612e0 으로 이미 동기화했다(relay 는 쓰지 않음).
