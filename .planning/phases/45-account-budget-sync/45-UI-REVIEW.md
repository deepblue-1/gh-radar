# Phase 45 — UI Review

**Audited:** 2026-12-04
**Baseline:** 45-UI-SPEC.md (approved 2026-12-03)
**Screenshots:** not captured (localhost 3000 / 5173 / 8080 응답 없음 — 코드 전용 감사). 사용자가 2026-12-04 에 운영 배포 후 폰 360 / 390 시각 확인을 직접 통과로 보고했다. 이 리뷰는 그 항목을 다시 미검증으로 주장하지 않는다.
**Interaction captures:** off (workflow.ui_interaction_capture is false) — 상호작용 발견은 전부 코드 파생이다.

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 3/4 | 계약 문구가 코드에 원문 그대로 박혀 있다. 다만 ⑧ 거절 문구가 웹이 아니라 server 에 있어 웹 쪽 단일 정본이 없다 |
| 2. Visuals | 3/4 | 시선 앵커(상태 칩 · 주 버튼)와 목록 행 칩은 계약대로. 서버 값 줄의 「확인 전」 · 비활성 옵션 대비가 약하다 |
| 3. Color | 3/4 | 새 토큰 0개 · 하드코딩 hex 없음. 계약이 인정한 낮은 대비(warn 2.05 : 1 · faint)가 그대로 남았다 |
| 4. Typography | 4/4 | 11 · 12 · 13 · 400 / 600 만 새로 쓴다. 700 · 새 크기 없음 |
| 5. Spacing | 3/4 | 4 배수 · 계약 값 준수. 정산 링크는 터치 높이 보강이 없다 |
| 6. Experience Design | 3/4 | 상태 9종 · 패널 · 거절 줄 · aria-live 가 갖춰졌다. 라디오 키보드 활성화와 일부 상태 증거가 코드뿐이다 |

**Overall: 19/24**

---

## Top 3 Priority Fixes

1. **서버 값 줄 · 옵션의 「확인 전」 글자색 `--faint`** — 흰 면에서 약 2 : 1 이라 값 모름 상태가 읽히지 않는다(`account-budget-sync.tsx:453`, `:657`). 계약이 faint 를 지정했지만 상태 줄이 아닌 값 자리라 사용자가 「왜 값이 없지」 를 못 읽는다. 조치는 `--muted-fg` 로 올리거나 dim 칩(`DIM_CHIP`)을 쓰는 것이다. 계약 개정이 필요하면 재량 항목으로 올린다.
2. **정산 줄 링크 「계좌 메뉴에서 기준점 맞추기 ›」 의 누름 영역** — 12 캡션 줄 안 인라인 링크라 폰에서 높이가 글자 높이뿐이다(`account-table.tsx:147-153`). 조치는 `py-1` 로 인라인 히트 영역을 넓히거나 줄 끝에서 줄바꿈해 블록 링크로 두는 것이다.
3. **⑧ 거절 문구 정본이 server 쪽** — 「지금은 체결 중이라 예수금을 되돌릴 수 없어요 …」 가 `server/src/services/settlement-budget.ts` 에만 있고 웹은 그 문장을 `role="alert"` 줄에 그대로 싣는다(`settle-confirm.tsx:165`). 서버 문구가 바뀌면 화면 문구가 조용히 바뀐다. 조치는 서버가 코드만 주고 웹이 고정 문구를 매핑하는 것이다(「서버 문구를 보이지 않는다」 계약과도 맞는다).

추가 권고(마이너 4건)는 아래 상세에 있다.

---

## Detailed Findings

### Pillar 1: Copywriting (3/4)
- 일치 확인: 「예수금이 달라요」 · 「동기화 멈춤」(`accounts-client.tsx:71-72`) · 「다시 반영」 안내 3갈래(`ledger-row.tsx:168-182`) · 미반영 사유 4갈래(`ledger-row.tsx:147-150`) · 장중 줄(`reflect-box.tsx:37`) · 다시 반영 재거절(`settlement-client.tsx:81`) · 저장 거절(`account-editor.tsx:208`) · 링크 「계좌 메뉴에서 기준점 맞추기 ›」(`account-table.tsx:153`).
- WARNING: ⑧ 거절 두 문구는 server 가 정본(`server/src/services/settlement-budget.ts`)이다. 웹 테스트(`settle-confirm.test.tsx` 등)에만 기대 문장이 있다. 위 Top 3 의 3번.
- WARNING: `account-editor.tsx:71 ~ 72, 305 ~ 310` 의 기존 `busyLineText` 는 「BUSY: <message 원문>」 을 화면에 싣는다. 계약은 이 phase 의 새 문구에서만 서버 원문을 금지하고 기존 표면은 그대로 두므로 위반은 아니나, 내부 이름이 노출되는 잔존 경로다.
- 조사(이 / 가 · 과 / 와) 규칙은 계약 표대로 구현된 것으로 보이나, 숫자 끝 서버 키 조합 전수는 코드에서 확인하지 않았다(테스트 위임).

### Pillar 2: Visuals (3/4)
- 블록은 면이 있는 것이 칩과 주 버튼뿐이고 서버 값 줄은 `border-t` hairline + 12 글자로 한 단 아래다(`account-budget-sync.tsx:648`). 계약의 시선 앵커와 일치.
- 서버 키 칸 `w-16 flex-none`(`:650`) — 계약의 64 로 「KYOBO119」 잘림을 피했다.
- 「주문」 표시는 `--accent-fg` 11/600(`:651`) — 대비 개선 선례를 따랐다.
- WARNING: `--faint` 「확인 전」(`:453`, `:657`)과 `opacity-50` 비활성 옵션(`:442`)은 이중으로 흐려져 비활성이 「없는 줄」 로 읽힌다. 옵션이 왜 비활성인지는 값 자리 글자뿐이다.
- 아이콘 전용 버튼은 이 phase 에 없다(접근 이름 문제 없음).

### Pillar 3: Color (3/4)
- 하드코딩 색: `account-budget-sync.tsx` 에 hex · rgb 0건. 모든 색이 `var(--…)` 또는 `ADMIN_TONE_CLASS` 경유.
- 빨강은 실패 · 거절 줄(`ERR` · `role="alert"` 3곳)에만, 사람 멈춤은 dim 으로 분리되어 계약의 「빨강 두 뜻」 을 지킨다.
- Accent 사용처가 계약 목록(주 버튼 · 선택 옵션 테두리 · 라디오 점 · 「주문」 · 링크)에 한정된다.
- WARNING(계약 상속): 계좌 시트의 warn(`--led-latent`)은 라이트에서 글자 대비 약 2.05 : 1 이다. 「값이 달라요」 칩과 상태 줄이 이 색이라 눈이 좋지 않으면 읽기 어렵다. 계약이 알고 둔 한계이므로 새 결함은 아니지만 점수에 반영했다.

### Pillar 4: Typography (4/4)
- 새 코드의 크기: 11(`:651`) · 12(`NOTE_LINE` · `TEXT_BUTTON` · 서버 줄) · 13(`:274`, `:422`, `:613`). 굵기: 400 / 600. `font-bold` 0건. 계약 상한을 넘는 값이 없다.
- 금액 `tabular-nums` · `whitespace-nowrap` 이 값 칸에 적용되어 있다.

### Pillar 5: Spacing (3/4)
- 줄 사이 `gap-2` · 패널 `p-3` · 서버 줄 `py-1` · 옵션 `px-3 py-2` — 계약 표와 일치. 임의 px 간격 없음(옵션의 `rounded-[8px]` · 테두리 두께는 계약 예외).
- 옵션 줄 `min-h-11 sm:min-h-9`(`:274`) · 버튼 `h-9 sm:h-8`(`:203`)로 히트 44 규칙을 따른다.
- WARNING: 정산 인라인 링크는 위 Top 3 의 2번. `ledger-row.tsx` 「다시 반영」 링크(`:316`)도 기존 상속이라 같은 한계를 가진다.

### Pillar 6: Experience Design (3/4)
- 상태 칩 · 머리 단추 · 상태 줄은 `aria-live="polite"` 영역(`:677`)에 들어가고 거절 · 실패 · 일부 실패 줄은 `role="alert"`(`:504`, `:509`, `:514`, `:693`)다. 실행 중 `disabled` + `aria-busy`(`:533-534`, `:629-630`), 직접 입력이 비면 실행 단추 비활성(`value === null`).
- 라디오 그룹은 `role="radiogroup"` + 방향키 로빙 포커스(`:378`, `:427`)가 구현됐다. 단, 옵션 활성화가 `onClick` 만 보이고(`:446`), 스페이스 · 엔터 처리는 그룹 `onKeyDown` 안에 있는지 이 감사에서 끝까지 확인하지 못했다. 테스트로 확인할 것.
- 「멈춤」 은 확인 없이 즉시 실행이다(계약 재량 11). 되돌리는 길은 「기준점 맞추고 다시 켜기」 이지만 멈춘 동안의 증감은 버려진다 — 계약이 승인한 위험이다.
- 상태 못 읽음 · 대상 아님 · 패널 열림 때 머리 단추 숨김은 코드 구조로 판정되며 사용자 UAT(2026-12-04)가 폰 확인을 통과로 보고했다. 이 감사는 스크린샷이 없어 데스크톱 440 패널 시각 확인은 증거가 없다.
- 레지스트리 감사: 새 shadcn 블록 없음 · `registries: {}` — 건너뜀.

---

## Files Audited
- /Users/alex/repos/gh-radar/webapp/src/components/admin/account-budget-sync.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/admin/accounts-client.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/admin/account-editor.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/settlement/account-table.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/settlement/ledger-row.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/settlement/reflect-box.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/settlement/settle-confirm.tsx
- /Users/alex/repos/gh-radar/webapp/src/components/settlement/settlement-client.tsx
- /Users/alex/repos/gh-radar/.planning/phases/45-account-budget-sync/45-UI-SPEC.md (1 ~ 271행만 읽음 · 이하 반응형 · 접근성 · 재량 절은 미검토)
