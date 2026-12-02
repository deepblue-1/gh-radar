import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { render, screen } from '@testing-library/react';

import { progressView } from '@/lib/queue-progress';

import { UnfilledProgress } from '../unfilled-progress';

/**
 * Phase 25-09 — 미체결 잔량진행률 B안 한 줄(UI-SPEC ④ · D-11~D-13 · R16 · R17).
 *
 * 잠그는 규칙:
 *   - 값은 `progressView` 가 만든 보기 값 그대로다 — 이 컴포넌트는 계산하지 않는다
 *   - 막대 = `role="progressbar"` + 값 속성 4종 + 이름 · 값 텍스트(색만으로 말하지 않는다)
 *   - 문구는 WinForms 와 같다(quick-260930-fi4) — 대기 「{그룹} · N주」 · 100% 「{그룹} · 0주」
 *   - 90% 이상 · 0주(full) → `data-near` + 채움 `--up` · 미만 `--primary`
 *   - 취소 보관(`muted`) → 숫자 `--muted-fg` · 채움 `--faint`(near 여도)
 *   - compact(모바일 r3) → row 와 같은 문구 · 막대만 신축(P-1)
 *   - first_filled(quick-260930-fi4) → 「{그룹} · 체결 시작」 · 서버 고정 % 막대 · near 아님(data-first-filled)
 */

const VIEW_88 = progressView({ group: 3, remainingVolume: 12_000, progressBp: 8800 });
const VIEW_90 = progressView({ group: 3, remainingVolume: 3_000, progressBp: 9000 });
const VIEW_FULL = progressView({ group: 1, remainingVolume: -5, progressBp: 10_050 });
const VIEW_FIRST = progressView({ group: 3, remainingVolume: 4_000, progressBp: 9_650, firstFilled: true });

const root = () => document.querySelector<HTMLElement>('[data-slot="unfilled-progress"]')!;
const fill = () => root().querySelector<HTMLElement>('[data-slot="unfilled-progress-fill"]')!;

describe('UnfilledProgress — row(데스크톱 보조행 한 줄)', () => {
  it('88% — 문구 · progressbar 속성 · 채움 폭 · --primary · near 없음', () => {
    render(<UnfilledProgress view={VIEW_88} variant="row" />);
    expect(root()).toHaveAttribute('data-variant', 'row');
    expect(root().textContent).toBe('후매수·12,000주88%');
    const bar = screen.getByRole('progressbar', { name: '체결예상까지 진행률' });
    expect(bar).toHaveAttribute('aria-valuenow', '88');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar).toHaveAttribute('aria-valuetext', '후매수 · 12,000주, 88%');
    expect(bar.className).toContain('w-[140px]');
    // 칸이 모자라면 막대만 줄어든다(40px 까지) — 문장 · % 는 flex-none.
    expect(bar.className).toContain('shrink');
    expect(bar.className).toContain('min-w-10');
    expect(fill().style.width).toBe('88%');
    expect(fill().className).toContain('bg-[var(--primary)]');
    expect(root()).not.toHaveAttribute('data-near');
    expect(root().className).toContain('whitespace-nowrap');
  });

  it('amount → 수량 뒤 「 · {억/만}」 (quick-261202) · null 이면 조각 없음', () => {
    const { unmount } = render(<UnfilledProgress view={VIEW_88} amount={1_176_000_000} variant="row" />);
    expect(root().textContent).toBe('후매수·12,000주 · 11.76억88%');
    unmount();
    render(<UnfilledProgress view={VIEW_88} amount={45_000_000} variant="compact" />);
    expect(root().querySelector('[data-slot="unfilled-progress-krw"]')!.textContent).toBe('4,500만');
  });

  it('amount null → 금액 조각 없음', () => {
    render(<UnfilledProgress view={VIEW_88} amount={null} variant="row" />);
    expect(root().querySelector('[data-slot="unfilled-progress-krw"]')).toBeNull();
  });

  it('90% → data-near="true" · 채움 --up', () => {
    render(<UnfilledProgress view={VIEW_90} variant="row" />);
    expect(root()).toHaveAttribute('data-near', 'true');
    expect(fill().className).toContain('bg-[var(--up)]');
    expect(fill().style.width).toBe('90%');
  });

  it('full(remaining −5 · bp 10050) → 「· 0주」 · 100% · --up (D-12)', () => {
    render(<UnfilledProgress view={VIEW_FULL} variant="row" />);
    expect(root().textContent).toContain('·0주');
    expect(root().textContent).toContain('100%');
    expect(root()).toHaveAttribute('data-near', 'true');
    expect(fill().style.width).toBe('100%');
    expect(fill().className).toContain('bg-[var(--up)]');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });

  it('muted(취소 보관) → 숫자 --muted-fg · 채움 --faint (near 여도 · R16)', () => {
    render(<UnfilledProgress view={VIEW_90} variant="row" muted />);
    expect(root()).toHaveAttribute('data-muted', 'true');
    expect(fill().className).toContain('bg-[var(--faint)]');
    expect(fill().className).not.toContain('bg-[var(--up)]');
    for (const b of Array.from(root().querySelectorAll('b'))) {
      expect(b.className).toContain('text-[var(--muted-fg)]');
      expect(b.className).not.toContain('text-[var(--fg)]');
    }
  });

  it('숫자 · % 는 mono 600 --fg · 종류명 600 --fg', () => {
    render(<UnfilledProgress view={VIEW_88} variant="row" />);
    const bs = Array.from(root().querySelectorAll('b'));
    expect(bs.map((b) => b.textContent)).toEqual(['12,000', '88%']);
    for (const b of bs) {
      expect(b.className).toContain('mono');
      expect(b.className).toContain('font-semibold');
      expect(b.className).toContain('text-[var(--fg)]');
    }
    const kind = root().querySelector('[data-slot="unfilled-progress-kind"]')!;
    expect(kind.textContent).toBe('후매수');
    expect(kind.className).toContain('font-semibold');
  });
});

describe('UnfilledProgress — compact(모바일 r3)', () => {
  it('compact 도 row 와 같은 문구 · 막대만 신축(flex-1 min-w-0) · 나머지 flex-none', () => {
    render(<UnfilledProgress view={VIEW_88} variant="compact" />);
    expect(root()).toHaveAttribute('data-variant', 'compact');
    expect(root().textContent).toBe('후매수·12,000주88%');
    const kids = Array.from(root().children) as HTMLElement[];
    const bar = screen.getByRole('progressbar', { name: '체결예상까지 진행률' });
    expect(kids).toContain(bar);
    for (const kid of kids) {
      if (kid === bar) {
        expect(kid.className).toContain('flex-1');
        expect(kid.className).toContain('min-w-0');
      } else {
        expect(kid.className).toContain('flex-none');
      }
    }
    // 접근성 값 텍스트는 두 모양이 같다.
    expect(bar).toHaveAttribute('aria-valuetext', '후매수 · 12,000주, 88%');
  });
});

describe('UnfilledProgress — first_filled(quick-260930-fi4)', () => {
  for (const variant of ['row', 'compact'] as const) {
    it(`${variant} — 「후매수·체결 시작96%」 · data-first-filled · near 없음 · 채움 --primary 96%`, () => {
      render(<UnfilledProgress view={VIEW_FIRST} variant={variant} />);
      expect(root().textContent).toBe('후매수·체결 시작96%');
      expect(root()).toHaveAttribute('data-first-filled', 'true');
      expect(root()).not.toHaveAttribute('data-near');
      expect(fill().style.width).toBe('96%');
      expect(fill().className).toContain('bg-[var(--primary)]');
      expect(fill().className).not.toContain('bg-[var(--up)]');
      const amount = root().querySelector('[data-slot="unfilled-progress-amount"]')!;
      expect(amount.textContent).toBe('체결 시작');
      const bar = screen.getByRole('progressbar', { name: '체결예상까지 진행률' });
      expect(bar).toHaveAttribute('aria-valuenow', '96');
      expect(bar).toHaveAttribute('aria-valuetext', '후매수 · 체결 시작, 96%');
    });
  }

  it('muted(취소 보관) → 채움 --faint', () => {
    render(<UnfilledProgress view={VIEW_FIRST} variant="row" muted />);
    expect(root()).toHaveAttribute('data-first-filled', 'true');
    expect(fill().className).toContain('bg-[var(--faint)]');
    expect(fill().className).not.toContain('bg-[var(--primary)]');
  });
});
