'use client';

/**
 * 「전체 이동」 8버튼(목업 v4 SHIFTS — −10 −5 −3 −1 | +1 +3 +5 +10) — 탐침 편집 칸 · 계획 편집 칸 공용(261130).
 * `shift(delta)` 가 null 이면 그 버튼 비활성(한 칸이라도 한도 밖 · 검증 오류 · 빈 초안). 누르면 `onDraft(결과)`.
 */

const SHIFT_LEFT = [-10, -5, -3, -1] as const;
const SHIFT_RIGHT = [1, 3, 5, 10] as const;

const SHIFT_BTN =
  'h-7 min-w-[34px] rounded-[7px] px-1 text-[12px] font-semibold text-[var(--fg)] tabular-nums enabled:hover:bg-[var(--card)] disabled:cursor-not-allowed disabled:opacity-35';

export interface LaunchShiftButtonsProps {
  /** 버튼 data-slot(탐침 `launch-tail-probe-shift` · 계획 `launch-plan-shift`). */
  slot: string;
  /** aria-label 앞말 — 「전체」 → 「전체 −1µs」. */
  ariaPrefix: string;
  shift: (delta: number) => string[] | null;
  onDraft: (draft: string[]) => void;
  disabled?: boolean;
}

export function LaunchShiftButtons({ slot, ariaPrefix, shift, onDraft, disabled = false }: LaunchShiftButtonsProps) {
  const button = (delta: number) => {
    const next = shift(delta);
    const label = delta < 0 ? `−${-delta}` : `+${delta}`;
    return (
      <button
        key={delta}
        type="button"
        data-slot={slot}
        data-delta={delta}
        aria-label={`${ariaPrefix} ${label}µs`}
        disabled={next === null || disabled}
        onClick={() => next !== null && onDraft(next)}
        className={SHIFT_BTN}
      >
        {label}
      </button>
    );
  };
  return (
    <span className="inline-flex flex-wrap items-stretch gap-px rounded-[9px] bg-[var(--muted)] p-0.5">
      {SHIFT_LEFT.map(button)}
      <span aria-hidden className="mx-0.5 my-[5px] w-px bg-[var(--border-subtle)]" />
      {SHIFT_RIGHT.map(button)}
    </span>
  );
}
