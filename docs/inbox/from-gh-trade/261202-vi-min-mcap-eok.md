---
status: done
from: gh-trade
from_commit: 253f24a5
from_branch: master
date: 2026-12-02
fbs_sync_marker: 63e7632a
done_commit: ee7d2663   # relay 계약 · 생성물(dcf612e0 동기화) — 웹 2b5c00ab · quick-261202-r2d
---
<!-- radar-handoff.sh 가 이 파일을 복사해 이중 중괄호 토큰을 치환한다. 처리한 gh-radar 세션은 status 를 done 으로 바꾸고 done_commit 을 채워 커밋한다(경로 지정 add). -->

# gh-trade → gh-radar 인계 — 2026-12-02

## 바뀐 것

MsgType 번호·필드·슬롯·의미 수준에서 무엇이 바뀌었는지 적는다(와이어 무변경이면 그렇게 적는다).

- `table SetVITrigger`(MsgType 11 요청 · 61 에코) 말미에 `min_mcap_eok: uint = 200;` append — vtable 슬롯 18. MsgType 번호·기존 필드 무변경.
- 의미: VI 자동주문 슬롯별 시총 하한(억 원). 시총(상장주식수 × 기준가) < 하한이면 그 슬롯은 매수 안 함, 0 = 필터 끔. 필드 부재(옛 클라) = 200.
- 함께 들어간 서버 동작(와이어 무관): 시총을 알면 VI 주문금액을 시총의 0.95% 로 상한. 시총 미상 종목은 필터 · 상한 없이 종전대로.
- 코드 커밋 a1dd879a (문서 커밋 253f24a5).

판정기가 걸린 파일:

- server/docs/protocol.md
- server/src/protocol/StockDMA.fbs

## gh-radar 가 할 일

생성물 재동기화(`RELAY=<gh-radar>/relay server/scripts/sync-relay-schema.sh`) 필요 여부 · relay 파서 · DB 마이그레이션 · 웹 중 무엇이 필요한지 적는다.

- 필수 작업 없음 — 말미 append 라 옛 relay 생성물은 필드를 무시하고 그대로 동작한다. DB · 웹 변경 불필요.
- 선택: VI 설정을 화면에 보여 줄 계획이면 `sync-relay-schema.sh` 로 생성물을 받아 `min_mcap_eok` 를 표시에 쓸 수 있다. gh-trade 쪽은 sync-relay-schema.sh 를 돌리지 않았다.

## 배포 순서 제약

gh-trade 서버 먼저 배포가 안전한가: 예 — gh-radar 쪽은 순서 제약 없음(아직 gh-trade 미배포).

gh-radar 쪽 순서는 항상 DB → relay → webapp 이고, push 가 곧 webapp 프로덕션 배포다.

## 확인 방법

처리 뒤 무엇을 보면 맞게 된 것인지(로그 줄·웹 화면·relay 응답) 적는다.

61 에코를 파싱한다면 새 생성물로 `min_mcap_eok` 가 200(기본) 또는 사용자 설정값으로 읽히는지. 옛 생성물이면 확인할 것 없음.

## 질문

gh-radar 쪽에 묻고 싶은 것, 결정이 필요한 것을 적는다(없으면 「없음」).

없음
