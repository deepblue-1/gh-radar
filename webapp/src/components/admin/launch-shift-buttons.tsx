'use client';

/**
 * 「전체 이동」 8버튼(목업 v4 SHIFTS — −10 −5 −3 −1 | +1 +3 +5 +10) — 경계 지도 패널 편집 칸(`LaunchPanelEditor`) 맨 위 한 줄.
 * `shift(delta)` 가 null 이면 그 버튼 비활성(한 칸이라도 한도 밖 · 검증 오류 · 옮길 칸 없음). 누르면 `onShift(결과)`.
 * 결과 꼴은 쓰는 쪽이 정한다(발사 시각 · 탐침 두 초안을 함께 옮긴다 · 261201).
 */

const SHIFT_LEFT = [-10, -5, -3, -1] as const;
const SHIFT_RIGHT = [1, 3, 5, 10] as const;

const SHIFT_BTN =
  'h-7 min-w-[34px] rounded-[7px] px-1 text-[12px] font-semibold text-[var(--fg)] tabular-nums enabled:hover:bg-[var(--card)] disabled:cursor-not-allowed disabled:opacity-35';

export interface LaunchShiftButtonsProps<T> {
  /** 버튼 data-slot. */
  slot: string;
  /** aria-label 앞말 — 「전체」 → 「전체 −1µs」. */
  ariaPrefix: string;
  shift: (delta: number) => T | null;
  onShift: (next: T) => void;
  disabled?: boolean;
}

export function LaunchShiftButtons<T>({ slot, ariaPrefix, shift, onShift, disabled = false }: LaunchShiftButtonsProps<T>) {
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
        onClick={() => next !== null && onShift(next)}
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
