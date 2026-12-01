'use client';

import {
  LAUNCH_TAIL_PROBE_MAX_SHOTS,
  launchTailProbeStateOf,
  parseLaunchTailProbeChip,
  validateLaunchTailProbeDraft,
  type LaunchMarket,
  type LaunchTailProbeFire,
} from '@gh-radar/shared';

import { Skeleton } from '@/components/ui/skeleton';
import {
  TAIL_PROBE_UNKNOWN_TEXT,
  TAIL_PROBE_UNSUPPORTED_TEXT,
  tailProbeAddChipOf,
  tailProbeGroupText,
  tailProbeLegacyText,
  tailProbeSummaryParts,
  type LaunchPlanState,
} from '@/lib/launch-plan-view';
import { cn } from '@/lib/utils';

import { LAUNCH_EDIT_SECTION_TITLE } from './launch-plan-editor';

/**
 * 「탐침」 줄 · 편집 칸 · ⇄ — 경계 지도 시장 패널 안 「다음 발사 계획」 줄 바로 아래(quick-261125-lju · 채택 목업
 * `reference/mockup-probe-per-market-v4.html` 의 `panel()` · `editor()` 가 정본).
 * 값 = 정각 기준 부호 있는 µs 목록(시장별 · 0 ~ 10발 · 교보 09:00:30 N 은 공통 한 목록).
 *
 * `LaunchTailProbeLine` 상태(`data-state`):
 * - 계획 absent(배포 전 404) → 아무것도 그리지 않는다(계획 기능과 같이 숨김).
 * - loading → 값 자리 스켈레톤.
 * - unknown(계획을 못 읽음 — 서버 non-ok · 조회 실패) → muted 「탐침 값을 읽지 못했어요」 · 고치기 버튼 없음.
 * - unsupported(그 시장 목록이 94 에 없음 — 구 서버 · relay 와이어 대기) → 경고색(`data-tone="warn"` · `--led-latent`)
 *   「이 서버 버전은 시장별 탐침을 몰라요 — …」 + 옛 개수 · 간격 행이 있으면 「 · 지금 뒤탐침 5발 10µs 간격」 · 고치기 버튼 없음.
 * - set → 「탐침 」 + 굵은 `--primary` 「n발」 + 「 · 」 + 묶음(−270×2 · ⇄) + 「µs」.
 * - off(빈 목록) → 「탐침 」 + 굵은 muted 「꺼짐」 + 「 · 0발」.
 *
 * 고치기 버튼은 이 줄에 없다 — 「다음 발사 계획」 줄의 「고치기」 하나가 발사 시각과 탐침을 한 편집 칸에서 연다(261201 · 목업 B).
 * 탐침 변경 이력 표는 그리지 않는다(사용자 결정 261127).
 * 서버 라벨 제목 · 「코스피 · 코스닥 공통」 부제는 없다(패널 머리가 이미 서버 · 시장을 말한다).
 * 위치 경고(실조각 앞 · 사이 · 뒤)는 어디에도 없다(사용자 결정).
 * 글자 12.5px · tabular-nums · flex-wrap · break-keep(폰 390 에서 줄바꿈 · 칩 줄바꿈 · 표는 가로 스크롤).
 */

export type LaunchTailProbeLineState = 'loading' | 'unknown' | 'unsupported' | 'set' | 'off';

/** ⇄ 「다른 시장과 한 번에 쏨」 — 목업 `.ch`(10px 굵게 · `--primary` · 옅은 바탕 · 둥근 모서리). */
export function CombinedMark({ title }: { title: string }) {
  return (
    <span
      data-slot="launch-combined"
      title={title}
      aria-label={title}
      className="ml-[3px] inline-flex items-center justify-center rounded-[5px] bg-[color-mix(in_oklab,var(--primary)_14%,transparent)] px-1 text-[10px] leading-4 font-bold text-[var(--primary)]"
    >
      ⇄
    </span>
  );
}

export interface LaunchTailProbeLineProps {
  gateway: string;
  /** q16 · n0930 만 — 08:30(G2)은 탐침이 없다(인박스 261125-sigan-ttaeng-g2 ⓑ · 지도 탭이 줄을 그리지 않는다). */
  fire: LaunchTailProbeFire;
  /** 패널 시장(data-market). */
  market: LaunchMarket;
  /** 상태 읽기 시장 — 교보 N 공통이면 K(`tailProbeSaveMarketOf`) · 아니면 패널 시장. */
  stateMarket: LaunchMarket;
  plan: LaunchPlanState;
  /** ⇄ 를 붙일 µs 집합 — 없거나 비면 붙이지 않는다. */
  combined?: ReadonlySet<number> | null;
  combinedTitle?: string;
}

export function LaunchTailProbeLine({
  gateway,
  fire,
  market,
  stateMarket,
  plan,
  combined = null,
  combinedTitle = '',
}: LaunchTailProbeLineProps) {
  if (plan.kind === 'absent') return null;
  const st =
    plan.kind === 'loading'
      ? null
      : plan.kind === 'error'
        ? ({ kind: 'unknown' } as const)
        : launchTailProbeStateOf(plan.resp.servers[gateway], fire, stateMarket);
  const state: LaunchTailProbeLineState =
    st === null ? 'loading' : st.kind === 'set' ? (st.offsets_us.length > 0 ? 'set' : 'off') : st.kind;

  return (
    <div
      data-slot="launch-tail-probe"
      data-state={state}
      data-gateway={gateway}
      data-fire={fire}
      data-market={market}
      aria-busy={state === 'loading' ? 'true' : undefined}
      className="flex min-w-0 flex-col gap-1.5 text-[12.5px] text-[var(--muted-fg)]"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        {state === 'loading' && (
          <>
            <span className="whitespace-nowrap">탐침</span>
            <Skeleton className="h-3.5 w-40" />
          </>
        )}
        {state !== 'loading' && (
          <span
            data-slot="launch-tail-probe-summary"
            data-tone={state === 'unsupported' ? 'warn' : undefined}
            className={cn(
              'min-w-0 break-keep tabular-nums',
              state === 'unsupported' && 'font-semibold text-[var(--led-latent)]',
            )}
          >
            {state === 'unknown' && TAIL_PROBE_UNKNOWN_TEXT}
            {st !== null && st.kind === 'unsupported' && (
              <>
                {TAIL_PROBE_UNSUPPORTED_TEXT}
                {st.legacy !== null && ` · 지금 ${tailProbeLegacyText(st.legacy)}`}
              </>
            )}
            {st !== null && st.kind === 'set' && (
              <>
                {'탐침 '}
                <SummaryValue offsets={st.offsets_us} combined={combined} combinedTitle={combinedTitle} />
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

/** 값 — set 은 굵은 `--primary` 「n발」 + 묶음(⇄) + 「µs」 · off 는 굵은 muted 「꺼짐」 + 「 · 0발」. */
function SummaryValue({
  offsets,
  combined,
  combinedTitle,
}: {
  offsets: readonly number[];
  combined: ReadonlySet<number> | null;
  combinedTitle: string;
}) {
  const p = tailProbeSummaryParts(offsets);
  if (p.groups.length === 0) {
    return (
      <>
        <b className="font-bold text-[var(--muted-fg)]">{p.strong}</b>
        {p.rest}
      </>
    );
  }
  return (
    <>
      <b className="font-bold text-[var(--primary)]">{p.strong}</b>
      {' · '}
      {p.groups.map((g, i) => (
        <span key={`${g.us}|${i}`} data-slot="launch-tail-probe-value" data-us={g.us}>
          {i > 0 && ' · '}
          {tailProbeGroupText(g)}
          {combined !== null && combined.has(g.us) && <CombinedMark title={combinedTitle} />}
        </span>
      ))}
      µs
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 「탐침」 구역(목업 v4 `.ed` 칩 묶음 → 패널 편집 칸 B 안 · 261201)
// ─────────────────────────────────────────────────────────────────────────────

const MARKET_NAME: Record<LaunchMarket, string> = { K: '코스피', Q: '코스닥' };

export interface LaunchTailProbeEditorProps {
  gateway: string;
  fire: LaunchTailProbeFire;
  /** 편집 칸이 열린 패널 시장(라벨). */
  market: LaunchMarket;
  /** 교보 09:00:30 N 공통 한 목록인가(제목 옆 「코스피 · 코스닥 공통」). */
  common?: boolean;
  /** 칩 원문(입력 중 자리 불변). */
  draft: readonly string[];
  /** 그 시장 계획 조각 — 「+ 추가」 기준(유효 칩이 없을 때). */
  planOffsets: readonly number[];
  /** ⇄ 를 붙일 µs 집합 — 없거나 비면 붙이지 않는다. */
  combined?: ReadonlySet<number> | null;
  combinedTitle?: string;
  onDraft: (draft: string[]) => void;
}

const LABEL = 'min-w-[44px] shrink-0 text-[12.5px] font-semibold text-[var(--muted-fg)]';

/** 입력값 거르기 — 숫자와 + 만 남긴다(폰 숫자 키패드 · 붙여넣기). */
const chipInputOf = (raw: string): string => raw.replace(/[^\d+]/g, '');

/**
 * 「탐침」 구역 — 제목(「탐침 n / 10발」) · 칩 한 묶음(− 고정 접두 · + 는 정각 뒤 · × 삭제 · 「+ 추가」) · alert(shared 검증 문구).
 * 전체 이동 · 되돌리기 · 저장 · 결과 줄은 패널 편집 칸(`LaunchPanelEditor`)이 발사 시각 구역과 함께 그린다. 상태는 지도 탭이 쥔다.
 * 입력 중 칩 순서는 바뀌지 않는다(정렬은 저장 값에만).
 */
export function LaunchTailProbeEditor({
  gateway,
  fire,
  market,
  common = false,
  draft,
  planOffsets,
  combined = null,
  combinedTitle = '',
  onDraft,
}: LaunchTailProbeEditorProps) {
  const check = validateLaunchTailProbeDraft(fire, draft);
  const bad = new Set(check.ok ? [] : check.badIdx);
  const full = draft.length >= LAUNCH_TAIL_PROBE_MAX_SHOTS;
  const name = MARKET_NAME[market];

  return (
    <div
      data-slot="launch-tail-probe-editor"
      data-gateway={gateway}
      data-market={market}
      className="flex min-w-0 flex-col gap-2.5 text-[12.5px] text-[var(--fg-2)]"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className={LAUNCH_EDIT_SECTION_TITLE}>탐침</span>
        <span data-slot="launch-tail-probe-count" className="text-[11.5px] break-keep text-[var(--muted-fg)] tabular-nums">
          {`${draft.length} / ${LAUNCH_TAIL_PROBE_MAX_SHOTS}발${common ? ' · 코스피 · 코스닥 공통' : ''}`}
        </span>
      </div>
      <div className="flex min-w-0 items-start gap-x-2.5">
        <span className={cn(LABEL, 'pt-[7px]')}>탐침</span>
        <div data-slot="launch-tail-probe-chips" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {draft.map((raw, i) => {
            const v = parseLaunchTailProbeChip(raw);
            const isBad = bad.has(i);
            return (
              <span
                key={i}
                data-slot="launch-tail-probe-chip"
                data-idx={i}
                data-bad={isBad ? 'true' : undefined}
                className={cn(
                  'inline-flex h-8 items-center gap-px rounded-[9px] bg-[var(--muted)] pr-0.5 pl-2',
                  isBad && 'shadow-[inset_0_0_0_1.5px_var(--destructive)]',
                )}
              >
                <span aria-hidden className="w-2 text-[13.5px] font-semibold text-[var(--fg)]">
                  {raw.trim().startsWith('+') ? '' : '−'}
                </span>
                <input
                  data-slot="launch-tail-probe-chip-input"
                  inputMode="tel"
                  autoComplete="off"
                  aria-label={`${name} 탐침 ${i + 1}번(정각 −µs)`}
                  aria-invalid={isBad ? true : undefined}
                  value={raw}
                  onChange={(e) => {
                    const next = [...draft];
                    next[i] = chipInputOf(e.target.value);
                    onDraft(next);
                  }}
                  className="w-10 border-0 bg-transparent text-right text-[13.5px] font-semibold text-[var(--fg)] tabular-nums outline-none"
                />
                <small className="ml-0.5 text-[10.5px] text-[var(--muted-fg)]">µs</small>
                {v !== null && !isBad && combined !== null && combined.has(v) && <CombinedMark title={combinedTitle} />}
                <button
                  type="button"
                  data-slot="launch-tail-probe-chip-del"
                  aria-label={`탐침 ${i + 1}번 지우기`}
                  onClick={() => onDraft(draft.filter((_, j) => j !== i))}
                  className="h-[26px] w-6 rounded-[7px] text-[13px] text-[var(--muted-fg)] hover:text-[var(--destructive)]"
                >
                  ×
                </button>
              </span>
            );
          })}
          <button
            type="button"
            data-slot="launch-tail-probe-add"
            disabled={full}
            onClick={() => onDraft([...draft, tailProbeAddChipOf(fire, draft, planOffsets)])}
            className="inline-flex h-8 items-center rounded-[9px] bg-[var(--muted)] px-[11px] text-[12.5px] font-semibold text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            + 추가
          </button>
        </div>
      </div>
      {!check.ok && (
        <div data-slot="launch-tail-probe-alert" role="alert" className="text-[12.5px] break-keep text-[var(--destructive)]">
          {check.message}
        </div>
      )}
    </div>
  );
}
