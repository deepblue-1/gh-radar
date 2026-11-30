---
status: done
from: gh-trade
from_commit: a40e94f1
from_branch: HEAD
date: 2026-11-30
fbs_sync_marker: 63e7632a
done_commit: none   # 웹·relay·DB 무변경 — relay 생성물 SYNC MARKER 63e7632a = 노트 fbs_sync_marker, 76·78 파싱(dma codec · journal)은 append 칸 무시로 그대로 동작. list_shares 는 다음 sync-relay-schema 때 따라옴, 확인만(기준 HEAD 5190006f)
---
<!-- radar-handoff.sh 가 이 파일을 복사해 이중 중괄호 토큰을 치환한다. 처리한 gh-radar 세션은 status 를 done 으로 바꾸고 done_commit 을 채워 커밋한다(경로 지정 add). -->

# gh-trade → gh-radar 인계 — 2026-11-30

## 바뀐 것

MsgType 번호·필드·슬롯·의미 수준에서 무엇이 바뀌었는지 적는다(와이어 무변경이면 그렇게 적는다).

- `table RateCrossAlert`(76 본문 · 78 `RateCrossSnapshot.items` 원소) 맨 끝에 `list_shares: ulong` append (vtable 20). 값 = 서버 마스터 A0 상장주식수(주), 0 = 모름(마스터 값 없음 · 구 서버).
- MsgType 번호 · 기존 필드 · 슬롯 · 의미는 무변경. 구 파서는 새 칸을 무시한다.
- 용도: gh-trade 클라 돌파감지 창 시총 필터(기준가 `base_price` × `list_shares`).

판정기가 걸린 파일:

- server/src/protocol/StockDMA.fbs
- server/docs/protocol.md

## gh-radar 가 할 일

생성물 재동기화(`RELAY=<gh-radar>/relay server/scripts/sync-relay-schema.sh`) 필요 여부 · relay 파서 · DB 마이그레이션 · 웹 중 무엇이 필요한지 적는다.

- 필수 작업 없음. relay 가 76/78 을 중계 · 파싱하더라도 append 칸이라 구 생성물로 그대로 동작한다.
- 다음 스키마 동기화(`sync-relay-schema.sh`) 때 함께 따라오면 된다. 시총을 웹에 쓰고 싶으면 그때 `list_shares` 를 읽으면 된다. DB · 웹 변경 불필요.

## 배포 순서 제약

gh-trade 서버 먼저 배포가 안전한가: 예 — append 칸이라 순서 무관. 서버는 120 · 119 · 112 에 바이너리만 교체(재기동은 사용자 지시 때), 117 은 아직.

gh-radar 쪽 순서는 항상 DB → relay → webapp 이고, push 가 곧 webapp 프로덕션 배포다.

## 확인 방법

처리 뒤 무엇을 보면 맞게 된 것인지(로그 줄·웹 화면·relay 응답) 적는다.

relay 를 새 생성물로 동기화한 뒤라면 76/78 원소의 `list_shares` 가 0 이 아닌 값(예: 삼성전자 약 59.7억)인지 본다. 동기화 전이면 확인할 것 없음.

## 질문

gh-radar 쪽에 묻고 싶은 것, 결정이 필요한 것을 적는다(없으면 「없음」).

없음
