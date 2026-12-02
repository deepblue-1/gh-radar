---
sketch: 035
name: vi-min-mcap
question: "VI 자동주문 슬롯별 「시총 하한」(억 · 기본 200 · 0 = 끔) 자리 — A 같은 줄 세 번째 칸 / B 줄 아래 보조 줄 / C 줄 끝 알약?"
winner: "B"
tags: [trading, workbench, vi, settings, gh-trade]
---

# Sketch 035: VI 시총 하한 자리

## Design Question
gh-trade 가 `SetVITrigger`(11/61) 말미에 `min_mcap_eok`(uint · 기본 200 · 0 = 끔)를 더했다(인박스 `261202-vi-min-mcap-eok.md`). 작업대 VI 설정 줄(거래소당 한 줄 · 스위치 · 상승률 · 금액 · 「수정」)의 어디에 둘까?

## How to View
open .planning/sketches/035-vi-min-mcap/index.html

## Variants
- **A: 같은 줄 세 번째 칸** — 상승률 · 금액 옆 「시총 [200]억↑」. 본문 830 ~ 약 1,000 두 열에서 다음 줄로 밀림.
- **B: 줄 아래 보조 줄** — 원래 줄은 그대로, 아래 작은 줄 「시총 [200]억 이상만 · 0이면 끔」.
- **C: 줄 끝 알약** — 「시총 200억↑」 알약 → 누르면 입력 칸.

## 공통 규칙
- 슬롯(계좌 × 거래소)마다 따로 · 저장은 기존 줄 끝 「수정」 한 번에 상승률 · 금액과 같이 나간다(자동 반영 없음).
- 시작 확인 창 요약에 「시총 하한」 줄 · My page 현황 VI 요약 끝에 「시총 200억↑」(0이면 「시총 무관」).
- gh-trade 서버 배포 전에는 에코에 필드가 없어 기본 200 으로 읽힌다 — 실제 거르기는 서버 배포 뒤부터.

## Decision (2026-12-02)
- **B 줄 아래 보조 줄** 채택.
