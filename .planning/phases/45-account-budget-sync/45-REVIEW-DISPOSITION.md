---
phase: 45
review: 45-REVIEW.md
titles: json
findings:
  - id: CR-51
    severity: critical
    disposition: fixed
    title: "웹이 `partial` 을 목표값 대조로 판정해, 지우기 · 정산 취소 때 반영 끔으로 보내 되돌림이 통째로 빠진다"
  - id: CR-52
    severity: critical
    disposition: fixed
    title: "고치기에서 계좌를 바꾸면 옛 `partial` 이 새 줄에 딸려 가고, 「다시 반영」 이 지운 증감을 못 받은 서버에 보낸다"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "일시 실패 뒤 그 전달 작업을 다시 깨우는 계기가 없어 대상 서버 예수금이 출처 증감 없이 남는다"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "`prepareWrite` 실패를 무시하고 op 6 을 보내 얼어 있던 구간의 증감이 새 값 위에 더해진다"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "기준점 맞추기가 이미 켜진 계좌의 전달 작업 · 계좌 단위 쓰기와 직렬화되지 않는다"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "기준점 맞추기가 서버 예수금을 바꾼 뒤 표 쓰기에 실패하면 「바뀐 것 없음」 이라고 답한다"
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "옛 사용자 단위 예수금 경로가 게이트를 통과한 켜진 계좌에 다른 참여 서버를 빼고 op 6 을 보낸다"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "이전 epoch 이름표가 메모리에만 있어 relay 재시작이 출처 epoch 전환 사이에 끼면 그 계좌가 「시작 위치 없음」 으로 멈춘다"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "저절로 멈춤 기록이 지금 모드를 보지 않아 사람 멈춤 뒤 늦게 온 86 이 paused 를 stopped 로 바꾼다"
  - id: WR-08
    severity: warning
    disposition: fixed
    title: "합산 계좌번호 대체값이 대상 서버 87 원문이라 문자열이 다르면 0 행으로 조용히 넘어가고 전진이 체결을 건너뛴다"
  - id: WR-51
    severity: warning
    disposition: fixed
    title: "출처가 missed 인 `partial` 줄을 지우거나 정산을 취소하면, ok 서버에 들어간 증감이 남고 기록만 사라진다"
  - id: WR-52
    severity: warning
    disposition: fixed
    title: "못 받은 서버가 그 계좌에서 빠지면 `partial` 이 영원히 「미반영」 으로 남는다"
  - id: WR-53
    severity: warning
    disposition: fixed
    title: "기준점 맞추기가 시트를 연 때의 서버 값을 기준값 대조 없이 모든 서버에 쓴다 — 그 사이 체결 손익이 지워질 수 있다"
  - id: IN-01
    severity: info
    disposition: skipped
    title: "새 epoch 첫 기록 전까지 확정 위치가 null 이라 그 서버가 낀 켜진 계좌의 저장 · 기준점이 「확인 전」 으로 막힌다"
  - id: IN-02
    severity: info
    disposition: fixed
    title: "기준점 · 계좌 추가 복사의 위치 설정이 대상 저널 미개방 · 같은 epoch 를 보내기 전에 거르지 않는다"
  - id: IN-51
    severity: info
    disposition: fixed
    title: "이 phase 로 쓰이지 않게 된 내보내기와 틀린 주석"
  - id: IN-52
    severity: info
    disposition: fixed
    title: "모양이 어긋난 동기화 상태 항목을 버리면 화면이 「확인 전」 이 아니라 「시작 전」 이 된다"
  - id: IN-53
    severity: info
    disposition: fixed
    title: "정산 다름 줄의 「계좌 메뉴에서 기준점 맞추기 ›」 링크가 메뉴 권한만 가진 trader 에게 403 화면으로 간다"
  - id: IN-54
    severity: info
    disposition: fixed
    title: "시험 설정이 supertest 내부 API(`Test.prototype.serverAddress`)를 덮어쓰고 IPv6 루프백을 전제한다"
  - id: IN-55
    severity: info
    disposition: fixed
    title: "기준점 패널 설명의 서버 수에 끊긴 · 값 모르는 서버도 들어간다"
open: 0
total: 20
recorded: 2026-12-04T02:58:18.506Z
---

# Phase 45: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-51 | critical | fixed | 45-REVIEW-FIX.md |
| CR-52 | critical | fixed | 45-REVIEW-FIX.md |
| WR-01 | warning | fixed | 45-REVIEW-FIX.md |
| WR-02 | warning | fixed | 45-REVIEW-FIX.md |
| WR-03 | warning | fixed | 45-REVIEW-FIX.md |
| WR-04 | warning | fixed | 45-REVIEW-FIX.md |
| WR-05 | warning | fixed | 45-REVIEW-FIX.md |
| WR-06 | warning | fixed | 45-REVIEW-FIX.md |
| WR-07 | warning | fixed | 45-REVIEW-FIX.md |
| WR-08 | warning | fixed | 45-REVIEW-FIX.md |
| WR-51 | warning | fixed | 45-REVIEW-FIX.md |
| WR-52 | warning | fixed | 45-REVIEW-FIX.md |
| WR-53 | warning | fixed | 45-REVIEW-FIX.md |
| IN-01 | info | skipped | 45-REVIEW-FIX.md |
| IN-02 | info | fixed | 45-REVIEW-FIX.md |
| IN-51 | info | fixed | 45-REVIEW-FIX.md |
| IN-52 | info | fixed | 45-REVIEW-FIX.md |
| IN-53 | info | fixed | 45-REVIEW-FIX.md |
| IN-54 | info | fixed | 45-REVIEW-FIX.md |
| IN-55 | info | fixed | 45-REVIEW-FIX.md |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
