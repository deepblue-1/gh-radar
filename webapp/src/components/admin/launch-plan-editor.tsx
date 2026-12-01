'use client';

import { LAUNCH_PLAN_LIMITS, type AdminServerResult, type LaunchFire } from '@gh-radar/shared';

import { commonPlanSplitText, planDraftCheck, type LaunchPlanReread } from '@/lib/launch-plan-view';
import { cn } from '@/lib/utils';

/**
 * 「발사 시각」 구역 — 경계 지도 패널 편집 칸(`LaunchPanelEditor` · 채택 목업 `mockup-launch-unified-edit` B · 261201) 안.
 * Phase 35 범위 7 · D-24 ~ D-28 · D-34 의 「계획 고치기」 편집 칸에서 전체 이동 · 되돌리기 · 저장 · 결과 줄을 떼어 패널 편집 칸으로
 * 올렸다(탐침 구역과 함께 한 번에 고친다). 이 컴포넌트는 그리기 · 입력 이벤트만 — 상태는 지도 탭이 쥔다.
 *
 * 저장 단위 = 그 패널(서버 × 시장 × 지금 세그먼트 발사) 1칸.
 * - `draft` = 칸마다 칩 원문(탐침 칩과 같은 꼴 · 261127) — 칸 앞에 − 가 고정으로 붙어 숫자만 치면 정각 앞, 정각 뒤는 앞에 +.
 *   검증은 `planDraftCheck`(칩 → 부호 있는 값 → shared `validateLaunchPlanDraft` 한 벌).
 * - 16:00 = 「조각 수」 −/+ 스테퍼(`LAUNCH_PLAN_LIMITS` · + 는 마지막 칸 값을 복사해 붙이고 − 는 마지막 칸을 뺀다) + 칸마다 µs.
 *   칸 순서는 자유 — 입력 중에는 칸을 움직이지 않고, 검증이 이른 시각부터 정렬한 값을 돌려줘 저장 · 미리보기는 정렬된 값이다
 *   (저장 뒤 칸이 정렬된 서버 값으로 다시 열린다 · fast-261125).
 *   09:00:30 = 「발사 시각」 한 칸(스테퍼 없음).
 * - 검증 위반 = 그 칸만 `aria-invalid` + 빨간 테두리 · `role=alert` 한 줄(shared 문구 원문) · 입력값은 그대로.
 *   개수 위반(badIdx −1)은 칸 표시 없이 alert 만. 폭 위반(16:00 마지막 − 첫 > 500µs)은 마지막 칸에 표시.
 * - 교보 09:00:30 N(`common` · 인박스 261109-kyobo-n-single-field): 안내 글이 「코스피 · 코스닥 공통 한 값」 으로 바뀌고, 서버 K · Q 가
 *   갈라져 있으면 경고색 한 줄(값이 같아도 패널 편집 칸이 「저장」 을 켠다 — 저장이 K → Q 두 번 보내 둘을 맞춘다).
 */

export interface LaunchPlanSaveState {
  result: AdminServerResult;
  at: Date;
  /** 저장 뒤 다시 읽기의 대상 서버 결과(35 R3-WR-01) — 다시 읽지 않는 저장이면 없음. timeout 줄 꼬리만 바꾼다. */
  reread?: LaunchPlanReread;
}

export interface LaunchPlanEditorProps {
  gateway: string;
  fire: LaunchFire;
  draft: readonly string[];
  onDraft: (draft: string[]) => void;
  /**
   * 교보 09:00:30 N 공통 칸(인박스 261109-kyobo-n-single-field) — 있으면 「코스피 · 코스닥 공통」 안내.
   * `split` = 서버 K · Q 가 갈라져 있을 때 두 값(안내 줄).
   */
  common?: { split: { K: readonly number[]; Q: readonly number[] } | null } | null;
}

export const LAUNCH_EDIT_SECTION_TITLE = 'text-[12.5px] font-bold text-[var(--fg)]';
const LABEL = 'min-w-[44px] text-[12.5px] font-semibold text-[var(--muted-fg)]';
const STEP_BTN =
  'inline-flex size-8 items-center justify-center text-[16px] text-[var(--fg)] disabled:cursor-not-allowed disabled:opacity-40';

/** 입력값 거르기 — 숫자와 + 만 남긴다(탐침 칩과 같은 규칙 · 폰 숫자 키패드 · 붙여넣기). */
const chipInputOf = (raw: string): string => raw.replace(/[^\d+]/g, '');

export function LaunchPlanEditor({ gateway, fire, draft, onDraft, common = null }: LaunchPlanEditorProps) {
  const lim = LAUNCH_PLAN_LIMITS[fire];
  const multi = lim.maxPieces > 1;
  const check = planDraftCheck(fire, draft);
  const badIdx = check.ok ? null : check.badIdx;
  const split = common?.split ?? null;

  const setAt = (i: number, v: string) => onDraft(draft.map((s, j) => (j === i ? v : s)));
  const add = () => onDraft([...draft, draft[draft.length - 1] ?? '0']);
  const drop = () => onDraft(draft.slice(0, -1));

  return (
    <div data-slot="launch-plan-editor" data-gateway={gateway} className="flex min-w-0 flex-col gap-2.5">
      <div className={LAUNCH_EDIT_SECTION_TITLE}>발사 시각</div>
      {multi && (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className={LABEL}>조각 수</span>
          <span data-slot="launch-plan-stepper" className="inline-flex items-center rounded-[10px] bg-[var(--muted)]">
            <button
              type="button"
              aria-label="조각 하나 빼기"
              disabled={draft.length <= lim.minPieces}
              onClick={drop}
              className={STEP_BTN}
            >
              −
            </button>
            <b className="min-w-7 text-center text-[14px] text-[var(--fg)] tabular-nums">{draft.length}</b>
            <button
              type="button"
              aria-label="조각 하나 더하기"
              disabled={draft.length >= lim.maxPieces}
              onClick={add}
              className={STEP_BTN}
            >
              +
            </button>
          </span>
          <span className="text-[12px] text-[var(--muted-fg)] tabular-nums">{`${lim.minPieces} ~ ${lim.maxPieces}`}</span>
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className={LABEL}>{multi ? '조각' : '시각'}</span>
        <div className="flex min-w-0 flex-wrap gap-2">
          {draft.map((s, i) => {
            const bad = badIdx === i;
            return (
              <label
                key={i}
                className={cn(
                  'inline-flex h-9 w-[112px] shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--muted)] px-2.5',
                  bad && 'shadow-[inset_0_0_0_1.5px_var(--destructive)]',
                )}
              >
                {multi && <span className="text-[11.5px] font-bold text-[var(--muted-fg)]">{i + 1}</span>}
                <span className="ml-auto inline-flex min-w-0 items-center">
                  <span aria-hidden className="text-[14px] font-semibold text-[var(--fg)]">
                    {s.trim().startsWith('+') ? '' : '−'}
                  </span>
                  <input
                    data-slot="launch-plan-input"
                    data-idx={i}
                    inputMode="tel"
                    autoComplete="off"
                    aria-label={multi ? `${i + 1}번 조각 시각(µs)` : '발사 시각(µs)'}
                    aria-invalid={bad ? true : undefined}
                    value={s}
                    onChange={(e) => setAt(i, chipInputOf(e.target.value))}
                    // 글자 수만큼만 넓혀 − 접두가 숫자에 붙는다(ch = 숫자 한 칸 · 0.5ch 여유는 오른쪽).
                    style={{ width: `${Math.max(s.length, 1) + 0.5}ch` }}
                    className="max-w-[52px] min-w-0 border-0 bg-transparent text-left text-[14px] font-semibold text-[var(--fg)] tabular-nums outline-none"
                  />
                </span>
                <small className="text-[11.5px] text-[var(--muted-fg)]">µs</small>
              </label>
            );
          })}
        </div>
        {!multi && (
          <span data-slot="launch-plan-scope" className="text-[12px] break-keep text-[var(--muted-fg)]">
            {common !== null
              ? '코스피 · 코스닥 공통 한 값 — 두 시장 주문이 한 묶음으로 이 시각에 나가요'
              : '코스피 · 코스닥 각각 한 값 — 이 시장 주문 전부가 이 시각에 붙어서 나가요'}
          </span>
        )}
      </div>
      {split !== null && (
        <div data-slot="launch-plan-split" className="text-[12.5px] break-keep text-[var(--led-latent)]">
          {commonPlanSplitText(split)}
        </div>
      )}
      {!check.ok && (
        <div data-slot="launch-plan-alert" role="alert" className="text-[12.5px] break-keep text-[var(--destructive)]">
          {check.message}
        </div>
      )}
    </div>
  );
}
