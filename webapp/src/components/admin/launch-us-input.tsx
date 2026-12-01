'use client';

import type { InputHTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

/**
 * 정각 기준 µs 칩 입력 — 발사 시각 칸 · 탐침 칩 공용(261201 — 두 칸의 − 표시 방식을 하나로).
 * - 고정 접두 「−」 가 숫자 바로 앞에 붙는다 — 입력이 글자 수만큼만 넓어져(ch = 숫자 한 칸 · 0.5ch 여유는 오른쪽) 자릿수와 무관하게
 *   − 와 숫자 사이가 벌어지지 않는다. 원문이 + 로 시작하면(정각 뒤) 접두 없음.
 * - 입력값은 숫자와 + 만 남긴다(폰 숫자 키패드 · 붙여넣기 · 「-」 를 쳐도 지워진다). 검증은 쓰는 쪽(shared 검증 한 벌).
 * - 접두 span 은 input 바로 앞 형제다(테스트가 `previousElementSibling` 으로 읽는다).
 */
export interface LaunchUsInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode' | 'style'> {
  value: string;
  /** 거른 원문(숫자와 + 만). */
  onValue: (raw: string) => void;
  /** 바깥 span(접두 + 입력) class — 칩 안 자리 잡기(ml-auto 등). */
  className?: string;
}

export function LaunchUsInput({ value, onValue, className, ...rest }: LaunchUsInputProps) {
  return (
    <span className={cn('inline-flex min-w-0 items-center', className)}>
      <span aria-hidden className="text-[14px] font-semibold text-[var(--fg)]">
        {value.trim().startsWith('+') ? '' : '−'}
      </span>
      <input
        {...rest}
        inputMode="tel"
        autoComplete="off"
        value={value}
        onChange={(e) => onValue(e.target.value.replace(/[^\d+]/g, ''))}
        style={{ width: `${Math.max(value.length, 1) + 0.5}ch` }}
        className="max-w-[52px] min-w-0 border-0 bg-transparent text-left text-[14px] font-semibold text-[var(--fg)] tabular-nums outline-none"
      />
    </span>
  );
}
