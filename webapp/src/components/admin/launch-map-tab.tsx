'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  LAUNCH_FIRES,
  LAUNCH_ORDER,
  isLaunchTailProbe,
  isLaunchTailProbeFire,
  launchDaysOf,
  launchPlanEntryOf,
  launchPanelStatsOf,
  launchTailProbeStateOf,
  validateLaunchTailProbeDraft,
  type LaunchDay,
  type LaunchFire,
  type LaunchMapPiece,
  type LaunchMapResponse,
  type LaunchMarket,
  type LaunchPanelStats,
  type LaunchPlanResponse,
  type LaunchRange,
  type LaunchServer,
  type LaunchTailProbeFire,
} from '@gh-radar/shared';

import { CARD } from '@/components/layout/page-layout';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/lib/api';
import { fetchLaunchMap, fetchLaunchPlan, saveLaunchPlan, saveLaunchTailProbe } from '@/lib/launch-api';
import { COMMON_PLAN_BASE_MARKET, DASH, isCommonLaunchPlan, serverMarketLabelOf, fmtUs } from '@/lib/launch-format';
import { LAUNCH_CHART, trianglePathOf } from '@/lib/launch-map';
import {
  LAUNCH_PLAN_APPLY_NOTE,
  maxChangeIdOf,
  maxTailProbeChangeIdOf,
  commonPlanSplitOf,
  panelPlanOf,
  planEditOf,
  planEditWithDraft,
  planNeedsReload,
  planRereadOf,
  planSaveMarketsOf,
  planStateWithReload,
  planStateWithSave,
  planStateWithSentEntry,
  rejectedSaveResultOf,
  sameOffsets,
  saveRowSeenIn,
  tailProbeCombinedOn,
  tailProbeCombinedSetOf,
  tailProbeCombinedTitleOf,
  tailProbeEditOf,
  tailProbeEditWithDraft,
  tailProbeSaveMarketOf,
  tailProbeSaveRowSeenIn,
  tailProbeStateWithSave,
  tailProbeStateWithSent,
  type LaunchPlanEdit,
  type LaunchPlanReread,
  type LaunchPlanState,
  type LaunchTailProbeEdit,
  type PanelPlan,
} from '@/lib/launch-plan-view';
import { cn } from '@/lib/utils';

import { LaunchGateChart } from './launch-gate-chart';
import { LaunchFireSeg } from './launch-orders-tab';
import { LaunchPanelEditor, type LaunchPanelSaveTargets } from './launch-panel-editor';
import { LaunchPlanBar } from './launch-plan-bar';
import type { LaunchPlanSaveState } from './launch-plan-editor';
import { CombinedMark, LaunchTailProbeLine } from './launch-tail-probe-bar';

/**
 * 경계 지도 탭 (Phase 35 · D-15 ~ D-18 · 채택 목업 `mockup-launch-gate-map.html` — 프리셋 칩 · 리본 켬 · 09:00:30 합패널).
 *
 * - `LaunchMapTab` = 받기 · 상태(주문 내역 탭과 같은 alive effect 꼴). `fire` 또는 `range` 가 바뀔 때만 요청 1건 —
 *   칩 하나 · 세그먼트 하나 = 요청 1건(server 가 발사 기준 × 범위를 RPC 1회로 거른다).
 * - `LaunchMapView` = 순수 렌더. 컨트롤 줄(프리셋 칩 → 바로 오른쪽 발사 기준 세그먼트) → 범례 → 요약 카드 2장 →
 *   고른 서버(`gw`)의 시장 2패널(코스닥 → 코스피 · LAUNCH_ORDER 순 `LaunchGateChart`) → 푸터 한 줄.
 * - 서버(`gw` · quick-261107-iep)는 탭 줄 아래 서버 칩이 고르고 **클라이언트 필터**다 — 지도 · 계획 effect deps 에 넣지 않는다
 *   (서버 전환에 지도 · 계획 재요청 없음). 「적재 이력 없음」 은 응답 전체 기준 그대로(기존 기록 보존 — 범위를 서버별로
 *   좁히지 않는다). 범례 표식(방향 없음 · 탐침)은 고른 서버 조각만 보고 정한다(안 그린 표식을 범례가 말하지 않게).
 *   탐침 삼각형 견본은 발사와 무관하다(16:00 Q16 · 09:00:30 N — 인박스 261107-nxt-tail-probe-kind17).
 *   서버를 바꾸면 열린 편집 칸이 닫힌다(발사 세그먼트 규칙과 같게 — 돌아와도 다시 열리지 않는다).
 * - 범위는 프리셋 칩만이다(시작 · 끝 날짜 입력 없음 — D-15 · CONTEXT Deferred). 실제 범위 글은 두지 않는다(quick-261107-jhk).
 * - 다음 발사 계획(범위 7 · D-24 · D-25): 탭 진입 때 `GET /api/admin/launch/plan` 을 지도 요청과 병렬로 **한 번** 부른다
 *   (발사 세그먼트 · 범위 칩을 바꿔도 다시 부르지 않는다). 서버 계획이 ok 면 조각마다 점선 + 패널 「다음 발사 계획」 줄,
 *   서버 실패 · 조회 실패면 최신 머리 값(`mapNextOffsetOf`) 하나로 대신 그린다. 404(배포 전 · D-35)면 계획 기능을 숨기고
 *   35-08 그대로 머리 값 점선만. 상수로 박지 않는다 — 머리가 없거나 값이 null 이면 「—」 · 점선 없음.
 * - 고치기(범위 7 · D-24 ~ D-28 → 261201 채택 목업 B): 패널의 「고치기」 하나가 그 패널의 발사 시각(`edit`)과 탐침(`tpEdit`)을 한
 *   편집 칸(`LaunchPanelEditor`)에서 함께 연다 — 고칠 수 있는 쪽만(서버 계획 · 탐침 set/off). 편집 칸은 한 번에 한 패널 — 다른
 *   패널을 열면 앞 편집이 닫히고, 발사 세그먼트가 바뀌면 닫힌다(편집의 fire 가 지금 fire 와 다르면 닫힌 것으로 본다).
 *   「저장」 하나 = 바뀐 구역만 차례로(발사 시각 `savePlan` → 탐침 `saveTailProbe` · 앞이 실패해도 뒤는 보낸다) · 결과는 구역마다.
 *   발사 시각 저장 = PUT 1건 → 응답 plan · change 로 계획 상태만
 *   바꾼다(Pitfall S6 — 지도 재조회 없음). server 가 4xx 로 거부하면(401 세션 만료 · 400 등 — 35 R2-IN-01) 확정 「실패」 로
 *   보이고 다시 읽지 않는다. 결과를 모르면(응답 timeout · 그 밖 요청 실패(throw) — 35 CR-01) 「응답 없음」 으로
 *   보이고 계획을 1회 다시 읽는다(`planNeedsReload` · 요청 실패는 늘). 「미반영」 으로 단정하지 않는다. 저장 ok 인데 응답 plan 이
 *   없으면(relay 가 후 조회를 건너뜀 · 35 WR-01) 그 칸을 보낸 값으로 먼저 맞추고 편집 칸 기준도 보낸 값으로 다시 연 뒤 1회 다시 읽는다.
 *   다시 읽은 응답은 통째로 덮지 않는다(35 R2-WR-01) — 서버별로 status ok 이고 그 요청 뒤에 더 최신 값(저장 응답 · 더 늦은 다시
 *   읽기)이 반영되지 않은 서버만 바꾸고, 이력은 id 로 합친다. 실패 모양 응답 · 늦게 온 응답이 마지막 값을 지우거나 되돌리지 않는다.
 *   「응답 없음」 줄 꼬리는 다시 읽기가 대상 서버를 어떻게 끝냈는지 보인다(35 R3-WR-01) — 읽는 중 · 다시 읽은 계획으로 확인(반영함) ·
 *   다시 읽지 못했어요(보이는 값은 저장 전 값일 수 있음) · 더 새 저장에 밀림. 마지막 값을 지키는 것과 그 값이 확인된 값인지 알리는
 *   것을 가른다. 요청 throw 경로는 다시 읽은 응답 이력에 이 저장의 행이 보일 때만 「확인」 이고, 아니면 「서버가 이 저장을 처리하기
 *   전 값일 수 있어요」(35 R3-IN-01 — server 가 아직 PUT 을 처리 중이면 조회가 저장보다 먼저 닿을 수 있다).
 *   편집 중엔 그 패널에 바꿀 계획 실선(마지막 유효 값이 서버 값과 다를 때만 · S9) + 범례 「바꿀 계획」 · 계획을 읽었으면
 *   범례 아래 공용 적용 안내 한 줄.
 * - 교보 09:00:30 N(인박스 261109-kyobo-n-single-field · 사용자 결정 = 패널별 「계획 고치기」 자리 유지): 교보 서버는 N 회차를
 *   코스피 · 코스닥 한 send 로 쏘므로 어느 패널에서 열어도 공통 한 값(N/K)을 편집하고, 저장은 op 8 을 K → Q 두 번 같은 값으로
 *   보낸다(앞이 ok 일 때만 뒤 · 옛 서버 빌드여도 두 값이 같아지게). 서버 K · Q 가 갈라져 있으면 편집 칸에 안내 줄. KB 는 그대로.
 * - 탐침(quick-261125-lju · 채택 목업 `mockup-probe-per-market-v4` · 앞선 개수 · 간격 막대를 대체): 시장 패널마다 「다음 발사 계획」
 *   줄 바로 아래 「탐침」 줄(`LaunchTailProbeLine` — 정각 기준 µs 목록 · 시장별). 값은 같은 `GET /plan` 응답의 그 서버 `tail_probes` 의
 *   (profile, market) 행 — 계획 404(absent)면 줄 자체가 없고, 계획을 못 읽었으면 「탐침 값을 읽지 못했어요」, 그 시장 목록이 없으면
 *   (구 서버 · relay 와이어 대기 — 지금 운영) 경고색 「이 서버 버전은 시장별 탐침을 몰라요 …」 · 편집 칸에 탐침 구역 없음.
 *   탐침 구역(set · off 일 때만) 저장 = 정렬한 값으로 PUT `/tail-probe/:gateway/:fire` 1건 — 계획
 *   저장과 같은 흐름(응답 plan · change 로 상태만 바꾼다 · 결과 모름이면 1회 다시 읽기 · 4xx 는 확정 실패 · 세대 가드 · `reloadPlan`).
 *   교보 09:00:30 N 은 공통 한 목록 — 두 패널이 K 행을 읽고 어느 패널에서 저장해도 market K 1건(gh-trade 가 두 행을 맞춘다).
 *   편집 칸은 시장 상관없이 **한 번에 하나만** 열린다. 서버 칩 · 발사 세그먼트를 바꾸면 닫힌다.
 *   지도 표식(muted 점선 + 빈 삼각형 · 범례 「예정 탐침」)은 정각 기준 절대 µs 그대로 — 편집 중인 패널은 유효 초안(data-src draft).
 *   ⇄(「다른 시장과 한 번에 쏨」)는 `tailProbeCombinedOn`(교보 16:00 · 94 bool `kyobo_q16_combined` true)일 때만 — 다른 시장의 계획 ·
 *   탐침과 같은 µs 인 값(계획 줄 · 탐침 줄 · 편집 칩)에 붙고 범례 항목이 생긴다. 칸이 없으면(지금 와이어) 꺼짐.
 * - 08:30 G2(quick-261125-c2i · 인박스 261125-sigan-ttaeng-g2): 시장마다 한 값 편집(코스피 · 코스닥 따로 — 교보도 그 시장만) ·
 *   서버 ok 인데 94 에 G2 행이 없으면 패널마다 「이 서버는 08:30 발사를 모름」(편집 비활성). 탐침은 08:30 에 없다 —
 *   탐침 줄 · 예정 표식을 `isLaunchTailProbeFire` 명시 검사로 그리지 않는다.
 * - 요약 카드는 고른 서버 2장이라 폭과 무관하게 한 줄 2열이다.
 * - 폰 390: 요약 카드 2열 · 패널 SVG 는 640 고정 + 패널 래퍼 가로 스크롤(`LaunchGateChart`) · 부모 `min-w-0` 으로 페이지는
 *   넓어지지 않는다.
 */

export interface LaunchMapTabProps {
  /** 고른 발사 서버(`?gw`). */
  gw: LaunchServer;
  fire: LaunchFire;
  range: LaunchRange;
  onFire: (f: LaunchFire) => void;
  onRange: (r: LaunchRange) => void;
}

type Phase = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; resp: LaunchMapResponse };

export function LaunchMapTab({ gw, fire, range, onFire, onRange }: LaunchMapTabProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [plan, setPlan] = useState<LaunchPlanState>({ kind: 'loading' });
  const [edit, setEdit] = useState<LaunchPlanEdit | null>(null);
  const [saving, setSaving] = useState<string | null>(null); // 저장 중인 칸 키
  // 저장 결과는 대상 칸 키와 함께 둔다 — 응답이 오기 전에 다른 패널을 열었으면 그 패널에 결과를 띄우지 않는다.
  // id = 저장 1건 — 다시 읽기 결과(R3-WR-01)는 그 저장의 결과에만 붙인다(그 사이 같은 칸을 다시 저장했으면 버린다).
  const [lastSave, setLastSave] = useState<{ key: string; id: number; save: LaunchPlanSaveState } | null>(null);
  const saveSeq = useRef(0);
  // 편집 칸은 지금 발사 기준 · 지금 서버의 것만 열려 있다(렌더 즉시 닫힘 — 아래 effect 가 상태도 비운다).
  const editing = edit !== null && edit.fire === fire && edit.gateway === gw ? edit : null;
  // 탐침 편집 칸(quick-261125-lju) — 같은 규칙(지금 서버 · 지금 발사 것만 유효 · 패널 시장 하나). 저장 결과도 대상 키와 함께 둔다.
  const [tpEdit, setTpEdit] = useState<LaunchTailProbeEdit | null>(null);
  const [tpSaving, setTpSaving] = useState<string | null>(null);
  const [tpLastSave, setTpLastSave] = useState<{ key: string; id: number; save: LaunchPlanSaveState } | null>(null);
  const tpEditing = tpEdit !== null && tpEdit.fire === fire && tpEdit.gateway === gw ? tpEdit : null;

  // 서버를 바꾸면 편집 칸 · 결과 줄을 비운다(quick-261107-iep) — 다시 그 서버로 돌아와도 닫힌 채. 저장 비행 중이어도
  // 계획 상태(서버별 키)는 저장 핸들러가 그대로 반영한다.
  const prevGw = useRef(gw);
  useEffect(() => {
    if (prevGw.current === gw) return;
    prevGw.current = gw;
    setEdit(null);
    setLastSave(null);
    setTpEdit(null);
    setTpLastSave(null);
  }, [gw]);

  // 계획은 탭 진입 1회 — fire · range 와 무관(D-25). 404 → absent(배포 전) · 그 밖 실패 → error(대신 값).
  useEffect(() => {
    let alive = true;
    fetchLaunchPlan().then(
      (r) => {
        if (alive) setPlan(r.kind === 'ready' ? { kind: 'ready', resp: r.resp } : { kind: 'absent' });
      },
      () => {
        if (alive) setPlan({ kind: 'error' });
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setPhase({ kind: 'loading' });
    fetchLaunchMap(fire, range).then(
      (resp) => {
        if (alive) setPhase({ kind: 'ready', resp });
      },
      () => {
        if (alive) setPhase({ kind: 'error' });
      },
    );
    return () => {
      alive = false;
    };
  }, [fire, range, attempt]);

  const closeEdit = () => {
    setEdit(null);
    setLastSave(null);
    setTpEdit(null);
    setTpLastSave(null);
  };

  // 「고치기」(그 패널의 발사 시각 · 탐침 — 고칠 수 있는 쪽만) · 「닫기」(null). 열면 다른 패널 편집 칸을 닫는다(한 번에 하나).
  const onPanelEdit = (target: LaunchPanelEditTarget | null) => {
    setLastSave(null);
    setTpLastSave(null);
    if (target === null) {
      setEdit(null);
      setTpEdit(null);
      return;
    }
    const { plan: p, tailProbe: t } = target;
    setEdit(p === null ? null : planEditOf(p.gateway, p.market, fire, p.offsets));
    // 08:30(G2)은 탐침이 없다(인박스 ⓑ) — 탐침 대상이 오지 않지만 타입으로도 막는다.
    setTpEdit(t === null || !isLaunchTailProbeFire(fire) ? null : tailProbeEditOf(gw, fire, t.market, t.base));
  };

  const onTailProbeDraft = (draft: string[]) => {
    setTpLastSave(null);
    setTpEdit((e) => (e === null ? e : tailProbeEditWithDraft(e, draft)));
  };

  const onDraft = (draft: string[]) => {
    setLastSave(null);
    setEdit((e) => (e === null ? e : planEditWithDraft(e, draft)));
  };

  // 서버별 계획 세대(35 R2-WR-01) — 그 서버 값을 바꾼(또는 서버 쪽에서 바뀌었을 수 있는) 저장 응답 · 다시 읽기 반영마다 올린다.
  // 다시 읽기는 보낼 때 세대 번호를 받고, 응답이 왔을 때 그 서버 세대가 그보다 뒤면(그 사이 더 최신 값이 반영됨) 그 서버 값을 버린다.
  const planSeq = useRef(0);
  const planSeen = useRef<Record<string, number>>({});
  const markPlan = (gateway: string) => {
    planSeq.current += 1;
    planSeen.current[gateway] = planSeq.current;
  };

  // 저장 결과를 모를 때 · ok 인데 plan 이 없을 때 서버 계획(+ 이력)을 1회 다시 읽는다. 실패 · 404 면 계획은 지금 상태 그대로.
  // 반영은 서버별 — status ok 이고 이 요청 뒤에 더 최신 값이 반영되지 않은 서버만 바꾼다(`planStateWithReload`).
  // 진행 중 요청에 합치지 않는다(`fresh` — 합치면 먼저 나간 요청의 옛 응답을 이 세대 번호로 반영한다).
  // 대상 서버(`gateway`)를 어떻게 끝냈는지는 `settle` 로 알린다(35 R3-WR-01) — 결과 줄이 「다시 읽은 계획」 이라고 말하는 것은
  // 그 서버 값을 실제로 반영했을 때뿐이다. 못 읽음(그 서버 non-ok · 응답에 없음 · 404 · 요청 실패)은 failed.
  // `ordered` = 이 응답이 저장 처리 뒤에 읽은 값인가(35 R3-IN-01) — 저장 응답을 받은 경로는 늘 참. 요청 throw 경로는 응답 이력에
  // 이 저장의 행이 보일 때만 참이고, 아니면 반영은 하되 결과 줄은 「처리 전 값일 수 있어요」(unproven).
  const reloadPlan = (
    gateway: string,
    settle: (reread: LaunchPlanReread) => void,
    ordered: (resp: LaunchPlanResponse) => boolean = () => true,
  ) => {
    planSeq.current += 1;
    const seq = planSeq.current;
    fetchLaunchPlan({ fresh: true }).then(
      (r) => {
        if (r.kind !== 'ready') {
          settle('failed');
          return;
        }
        const take = new Set(
          Object.keys(r.resp.servers).filter(
            (g) => r.resp.servers[g]?.status === 'ok' && seq > (planSeen.current[g] ?? 0),
          ),
        );
        for (const g of take) planSeen.current[g] = seq;
        setPlan((s) => planStateWithReload(s, r.resp, take));
        settle(planRereadOf(r.resp, gateway, take, ordered(r.resp)));
      },
      (e: unknown) => {
        console.warn('[launch-map] 저장 뒤 계획 다시 읽기 실패', e);
        settle('failed');
      },
    );
  };

  // 발사 시각 저장 — 끝나면(결과 줄까지 정한 뒤) resolve. 탐침 저장이 이 뒤에 이어진다(`onSaveAll`).
  const savePlan = (): Promise<void> => {
    if (editing === null || saving !== null) return Promise.resolve();
    const { gateway, market, fire: f, valid, draft } = editing;
    // 응답 때 편집 칸을 저장 값으로 다시 열어도 되나 — 같은 칸이고 저장 중에 입력을 고치지 않았을 때만(35 IN-03 · 저장 중
    // 친 초안을 덮어쓰지 않는다).
    const untouched = (e: LaunchPlanEdit | null) =>
      e !== null &&
      e.gateway === gateway &&
      e.market === market &&
      e.fire === f &&
      e.draft.length === draft.length &&
      e.draft.every((v, i) => v === draft[i]);
    const key = planEditKeyOf(editing);
    // 저장 직전에 알던 이력 id 최댓값 — 요청 throw 경로의 다시 읽기가 이 저장의 행을 보았는지 가른다(35 R3-IN-01).
    const afterId = maxChangeIdOf(plan);
    saveSeq.current += 1;
    const id = saveSeq.current;
    // 다시 읽기 결과를 이 저장의 결과 줄에 붙인다 — 그 사이 결과가 지워졌거나(다른 패널 · 입력 고침) 다른 저장으로 바뀌었으면 버린다.
    const settle = (reread: LaunchPlanReread) =>
      setLastSave((l) => (l !== null && l.id === id ? { ...l, save: { ...l.save, reread } } : l));
    setSaving(key);
    setLastSave(null);
    // 교보 09:00:30 N 은 K → Q 두 번 같은 값(인박스 261109-kyobo-n-single-field) — 앞 시장이 ok 일 때만 다음을 보낸다. 결과 줄 ·
    // 편집 칸 · 다시 읽기는 마지막으로 처리한 응답 기준(앞 시장 응답은 계획 상태만 바꾼다 — 뒤 응답 plan 이 두 칸을 함께 싣는다).
    // 편집 칸 기준 값은 공통이면 N/K(`COMMON_PLAN_BASE_MARKET`).
    const markets = planSaveMarketsOf(gateway, f, market);
    const baseMarket = markets.length > 1 ? COMMON_PLAN_BASE_MARKET : market;
    const send = (i: number): Promise<void> => {
      const m = markets[i]!;
      return saveLaunchPlan(gateway, f, m, valid).then(
        (resp) => {
          const ok = resp.result.outcome === 'ok';
          const last = !ok || i === markets.length - 1;
          // 이 서버 값이 바뀌었거나(응답 plan) 서버에서 바뀌었을 수 있으면(ok · timeout) 그 전에 보낸 다시 읽기의 이 서버 값은 버린다.
          // failed · offline · skipped(plan null)는 바뀐 것이 없어 세대를 올리지 않는다.
          const reload = planNeedsReload(resp);
          if (resp.plan !== null || reload) markPlan(gateway);
          // ok 인데 relay 가 다시 읽은 값을 못 실음(plan null · 35 WR-01) — code 0 = 보낸 값이 그대로 들어갔다. 그 칸을 보낸 값으로
          // 먼저 맞추고(저장 전 값이 남아 「저장」 · 「되돌리기」 가 옛 값 기준이 되지 않게) 아래에서 다시 읽는다.
          const sentOnly = ok && resp.plan === null;
          setPlan((s) => {
            const next = planStateWithSave(s, gateway, resp);
            return sentOnly ? planStateWithSentEntry(next, gateway, f, m, valid) : next;
          });
          if (!last) return send(i + 1);
          const saved = sentOnly
            ? valid
            : ok
              ? (launchPlanEntryOf(resp.plan ?? undefined, f, baseMarket)?.offsets_us ?? null)
              : null;
          setEdit((e) => (untouched(e) && saved !== null ? planEditOf(gateway, market, f, saved) : e));
          const at = new Date();
          setLastSave({ key, id, save: reload ? { result: resp.result, at, reread: 'pending' } : { result: resp.result, at } });
          if (reload) reloadPlan(gateway, settle);
          return undefined;
        },
        (e: unknown) => {
          // server 가 4xx 로 거부(401 세션 만료 · 403 · 400 검증 — relay 호출 · 이력 기록 전) — 확정 미반영(35 R2-IN-01). 「실패」 로
          // 보이고 다시 읽지 않는다(바뀐 것 없음).
          if (e instanceof ApiClientError && e.status >= 400 && e.status < 500) {
            setLastSave({ key, id, save: { result: rejectedSaveResultOf(gateway, e.status, e.message), at: new Date() } });
            return;
          }
          // 요청 자체가 실패(브라우저 타임아웃 · 네트워크 · 5xx) — server 는 이미 저장 · 이력 기록을 마쳤을 수 있다(35 CR-01).
          // 「미반영」 으로 단정하지 않고 결과 모름(timeout)으로 보이고 서버 값을 다시 읽는다.
          // server 가 아직 이 PUT 을 처리 중일 수 있어(Express 는 브라우저 연결이 끊겨도 핸들러를 멈추지 않는다) 다시 읽기의 조회가
          // 저장보다 먼저 그 서버에 닿을 수 있다 — 응답 이력에 이 저장의 행이 보일 때만 「다시 읽은 계획으로 확인」(35 R3-IN-01).
          setLastSave({
            key,
            id,
            save: { result: { server: gateway, outcome: 'timeout' }, at: new Date(), reread: 'pending' },
          });
          markPlan(gateway);
          reloadPlan(gateway, settle, (resp) =>
            saveRowSeenIn(resp.changes, { gateway, fire: f, market: m, offsets: valid, afterId }),
          );
        },
      );
    };
    return send(0).finally(() => setSaving(null));
  };

  // 탐침 저장 — `savePlan` 과 같은 흐름(세대 가드 · 다시 읽기 · 4xx 확정 실패 · throw = 결과 모름). 보낼 값 = 검증 통과 정렬 값 ·
  // 저장 시장 = `tailProbeSaveMarketOf`(교보 N 공통 = K) · PUT 1건.
  const saveTailProbe = (): Promise<void> => {
    if (tpEditing === null || tpSaving !== null) return Promise.resolve();
    const { gateway, fire: f, market, draft } = tpEditing;
    const check = validateLaunchTailProbeDraft(f, draft);
    if (!check.ok) return Promise.resolve();
    const offsets = check.values;
    const saveMarket = tailProbeSaveMarketOf(gateway, f, market);
    const sentMarkets: LaunchMarket[] = isCommonLaunchPlan(gateway, f) ? ['K', 'Q'] : [saveMarket];
    // 저장 중에 초안을 안 고쳤을 때만 응답 때 칸을 저장 값으로 다시 연다(35 IN-03 결).
    const untouched = (e: LaunchTailProbeEdit | null) =>
      e !== null &&
      e.gateway === gateway &&
      e.fire === f &&
      e.market === market &&
      e.draft.length === draft.length &&
      e.draft.every((v, i) => v === draft[i]);
    const key = tpKeyOf(tpEditing);
    const afterId = maxTailProbeChangeIdOf(plan);
    saveSeq.current += 1;
    const id = saveSeq.current;
    const settle = (reread: LaunchPlanReread) =>
      setTpLastSave((l) => (l !== null && l.id === id ? { ...l, save: { ...l.save, reread } } : l));
    setTpSaving(key);
    setTpLastSave(null);
    return saveLaunchTailProbe(gateway, f, saveMarket, offsets)
      .then(
        (resp) => {
          const ok = resp.result.outcome === 'ok';
          const reload = planNeedsReload(resp);
          if (resp.plan !== null || reload) markPlan(gateway);
          // ok 인데 relay 가 다시 읽은 값을 못 실음 — code 0 = 보낸 값이 들어갔다. 그 행(공통이면 K · Q 두 행)을 보낸 값으로 먼저 맞추고
          // 다시 읽는다.
          const sentOnly = ok && resp.plan === null;
          setPlan((s) => {
            const next = tailProbeStateWithSave(s, gateway, resp);
            return sentOnly ? tailProbeStateWithSent(next, gateway, f, sentMarkets, offsets) : next;
          });
          const after = ok && resp.plan !== null ? launchTailProbeStateOf(resp.plan, f, saveMarket) : null;
          const saved = sentOnly ? offsets : after !== null && after.kind === 'set' ? after.offsets_us : null;
          setTpEdit((e) => (untouched(e) && saved !== null ? tailProbeEditOf(gateway, f, market, saved) : e));
          const at = new Date();
          setTpLastSave({ key, id, save: reload ? { result: resp.result, at, reread: 'pending' } : { result: resp.result, at } });
          if (reload) reloadPlan(gateway, settle);
        },
        (e: unknown) => {
          if (e instanceof ApiClientError && e.status >= 400 && e.status < 500) {
            setTpLastSave({ key, id, save: { result: rejectedSaveResultOf(gateway, e.status, e.message), at: new Date() } });
            return;
          }
          setTpLastSave({
            key,
            id,
            save: { result: { server: gateway, outcome: 'timeout' }, at: new Date(), reread: 'pending' },
          });
          markPlan(gateway);
          reloadPlan(gateway, settle, (resp) =>
            tailProbeSaveRowSeenIn(resp.tail_probe_changes ?? [], { gateway, fire: f, market: saveMarket, offsets, afterId }),
          );
        },
      )
      .finally(() => setTpSaving(null));
  };

  // 패널 편집 칸 「저장」 하나 — 바뀐 구역만 차례로(발사 시각 → 탐침). 앞 구역이 실패해도 뒤 구역은 보낸다(서로 다른 설정 ·
  // 결과는 구역마다). 두 결과 줄은 먼저 비운다(이번에 안 보낸 구역의 옛 결과가 남지 않게). 두 저장 모두 클릭 때의 초안을 보낸다.
  const onSaveAll = (targets: LaunchPanelSaveTargets) => {
    if (saving !== null || tpSaving !== null) return;
    setLastSave(null);
    setTpLastSave(null);
    const first = targets.plan ? savePlan() : Promise.resolve();
    void first.then(() => (targets.tailProbe ? saveTailProbe() : undefined));
  };

  return (
    <LaunchMapView
      status={phase.kind}
      resp={phase.kind === 'ready' ? phase.resp : null}
      gw={gw}
      fire={fire}
      range={range}
      plan={plan}
      onFire={(f) => {
        closeEdit();
        onFire(f);
      }}
      onRange={onRange}
      onRetry={() => setAttempt((n) => n + 1)}
      editing={editing}
      onPanelEdit={onPanelEdit}
      onDraft={onDraft}
      onSave={onSaveAll}
      saving={editing !== null && saving === planEditKeyOf(editing)}
      lastSave={editing !== null && lastSave?.key === planEditKeyOf(editing) ? lastSave.save : null}
      tpEditing={tpEditing}
      onTailProbeDraft={onTailProbeDraft}
      tpSaving={tpEditing !== null && tpSaving === tpKeyOf(tpEditing)}
      tpLastSave={tpEditing !== null && tpLastSave?.key === tpKeyOf(tpEditing) ? tpLastSave.save : null}
    />
  );
}

const tpKeyOf = (e: Pick<LaunchTailProbeEdit, 'gateway' | 'fire' | 'market'>): string => `${e.gateway}|${e.fire}|${e.market}`;

const planEditKeyOf = (e: Pick<LaunchPlanEdit, 'gateway' | 'market' | 'fire'>): string => `${e.gateway}|${e.market}|${e.fire}`;

/** 탐침 구역 대상 — 그 패널 시장과 서버 현재 목록(교보 N 공통이면 K 행). */
export interface LaunchTailProbeTarget {
  market: LaunchMarket;
  base: readonly number[];
}

/** 발사 시각 구역 대상 — 그 패널 서버 × 시장과 서버 현재 값(교보 N 공통이면 N/K 값). */
export interface LaunchEditTarget {
  gateway: string;
  market: LaunchMarket;
  offsets: readonly number[];
}

/** 「고치기」 대상 — 그 패널에서 고칠 수 있는 구역(없는 쪽은 null · 둘 다 null 이면 버튼이 꺼져 있다). */
export interface LaunchPanelEditTarget {
  plan: LaunchEditTarget | null;
  tailProbe: LaunchTailProbeTarget | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 순수 렌더
// ─────────────────────────────────────────────────────────────────────────────

export interface LaunchMapViewProps {
  resp: LaunchMapResponse | null;
  /** 고른 발사 서버 — 요약 카드 · 패널이 이 서버의 2개. */
  gw: LaunchServer;
  fire: LaunchFire;
  range: LaunchRange;
  onFire: (f: LaunchFire) => void;
  onRange: (r: LaunchRange) => void;
  /** 기본 'ready'(resp 가 있으면). */
  status?: Phase['kind'];
  onRetry?: () => void;
  /** 발사 계획 조회 상태(D-25) — 기본 absent(계획 기능 숨김 · 35-08 그대로). */
  plan?: LaunchPlanState;
  /** 열린 발사 시각 편집(한 번에 한 패널) — 기본 null(비편집). */
  editing?: LaunchPlanEdit | null;
  /** 「고치기」(그 패널 대상) · 「닫기」(null). 없으면 버튼을 그리지 않는다(보기만). */
  onPanelEdit?: (target: LaunchPanelEditTarget | null) => void;
  onDraft?: (draft: string[]) => void;
  /** 패널 편집 칸 「저장」 — 바뀐 구역. */
  onSave?: (targets: LaunchPanelSaveTargets) => void;
  saving?: boolean;
  lastSave?: LaunchPlanSaveState | null;
  /** 열린 탐침 편집(quick-261125-lju) — 기본 null. 발사 시각 편집과 같은 패널. */
  tpEditing?: LaunchTailProbeEdit | null;
  onTailProbeDraft?: (draft: string[]) => void;
  tpSaving?: boolean;
  tpLastSave?: LaunchPlanSaveState | null;
}

const PLAN_ABSENT: LaunchPlanState = { kind: 'absent' };
const NO_LINES: readonly number[] = [];

const RANGE_CHIPS: readonly { value: LaunchRange; label: string }[] = [
  { value: '10d', label: '최근 10일' },
  { value: '20d', label: '20일' },
  { value: 'all', label: '전체' },
];

/** 경계 지도에서 고를 수 없는 발사 기준 — 08:30 은 증권사 예약 주문을 쓴다(경계 지도 대상 아님). */
const MAP_FIRE_DISABLED: Partial<Record<LaunchFire, string>> = { g0830: '08:30 은 증권사 예약 주문을 써요 — 경계 지도 없음' };

const FOOT: Record<LaunchFire, string> = {
  q16: '조각 간격은 10/12부터 0/+10/+20µs, 10/22부터 0/+10/+30µs. 금액 부족 등 기타 거부는 경계 계산에서 뺀다.',
  n0930: 'N 오프셋은 고정값 — 선은 최신 N 머리 값 · 재전송은 첫 발만 점 · 횟수는 툴팁',
  g0830: '08:30 시간외종가 예약 — 시장마다 한 값(코스피 · 코스닥 따로) · 탐침 없음. 기타 거부는 경계 계산에서 뺀다.',
};

interface MapPanel {
  gateway: string;
  market: string;
  days: LaunchDay<LaunchMapPiece>[];
  stats: LaunchPanelStats;
  plan: PanelPlan;
}

/**
 * 응답 → 고른 서버의 2패널(LAUNCH_ORDER 순 — 코스닥 → 코스피). 조각은 (서버, 시장)과 발사 거래소로 거른다(응답이 이미 발사
 * 기준으로 걸러져 온다). 패널 계획(점선 · 줄 · 이력)은 `panelPlanOf` 한 벌.
 */
function panelsOf(resp: LaunchMapResponse, gw: LaunchServer, fire: LaunchFire, plan: LaunchPlanState): MapPanel[] {
  const exchange = LAUNCH_FIRES[fire].fire_exchange;
  return LAUNCH_ORDER.filter(([gateway]) => gateway === gw).map(([gateway, market]) => {
    const days = launchDaysOf(
      resp.pieces.filter((p) => p.gateway === gateway && p.market === market && p.fire_exchange === exchange),
    );
    return {
      gateway,
      market,
      days,
      stats: launchPanelStatsOf(days),
      plan: panelPlanOf(plan, resp.heads, gateway, market, fire),
    };
  });
}

export function LaunchMapView({
  resp,
  gw,
  fire,
  range,
  onFire,
  onRange,
  status = 'ready',
  onRetry,
  plan = PLAN_ABSENT,
  editing = null,
  onPanelEdit,
  onDraft,
  onSave,
  saving = false,
  lastSave = null,
  tpEditing = null,
  onTailProbeDraft,
  tpSaving = false,
  tpLastSave = null,
}: LaunchMapViewProps) {
  const panels = useMemo(() => (resp === null ? [] : panelsOf(resp, gw, fire, plan)), [resp, gw, fire, plan]);
  const ready = status === 'ready' && resp !== null;
  const noHistory = ready && resp.days.length === 0;
  // 발사 기록이 없어도 계획을 읽었으면 패널(「이 범위에 발사 없음」 + 계획 줄)을 그린다 — 08:30 은 첫 발사 전에 계획을
  // 넣어야 한다(quick-261125-c2i 후속). 계획 기능이 없으면(absent) 종전 빈 카드.
  const planOnly = noHistory && plan.kind !== 'absent';
  const mine = ready ? resp.pieces.filter((p) => p.gateway === gw) : [];
  const sideless = ready && fire === 'n0930' && mine.some((p) => p.side === null);
  // 범례 탐침 견본 — 고른 서버 조각에 탐침(16:00 Q16 · 09:00:30 N · 인박스 261107-nxt-tail-probe-kind17)이 있으면.
  const tailProbed = ready && mine.some(isLaunchTailProbe);
  // 교보 09:00:30 N 공통 칸 기준(N/K) · 갈라짐(인박스 261109-kyobo-n-single-field).
  const commonEntry =
    plan.kind === 'ready' && isCommonLaunchPlan(gw, fire)
      ? launchPlanEntryOf(plan.resp.servers[gw], fire, COMMON_PLAN_BASE_MARKET)
      : null;
  const commonSplit = commonPlanSplitOf(plan, gw, fire);
  // 탐침(quick-261125-lju) — 08:30(G2)은 탐침이 없어 null(명시 fire 검사 · quick-261125-c2i). 계획 absent 면 줄도 표식도 없다.
  const tpFire: LaunchTailProbeFire | null = plan.kind !== 'absent' && isLaunchTailProbeFire(fire) ? fire : null;
  const planServer = plan.kind === 'ready' ? plan.resp.servers[gw] : undefined;
  // 그 시장의 서버 탐침 목록(공통이면 K 행) — set 이 아니면 null(unsupported · unknown · 조회 중).
  const tpServerOf = (m: LaunchMarket): number[] | null => {
    if (tpFire === null || plan.kind !== 'ready') return null;
    const st = launchTailProbeStateOf(planServer, tpFire, tailProbeSaveMarketOf(gw, tpFire, m));
    return st.kind === 'set' ? st.offsets_us : null;
  };
  const tpOpenOf = (m: LaunchMarket): boolean => tpEditing !== null && tpEditing.market === m;
  // 지도 표식 · ⇄ 의 보이는 탐침 값 — 편집 중인 패널은 유효 초안(data-src draft), 아니면 서버 값(정각 기준 절대 µs 그대로).
  const tpShownOf = (m: LaunchMarket): readonly number[] =>
    tpOpenOf(m) && tpEditing !== null ? tpEditing.valid : (tpServerOf(m) ?? NO_LINES);
  const tpPlanned = tpFire !== null && panels.some((p) => tpShownOf(p.market as LaunchMarket).length > 0);
  // ⇄ — 교보 16:00 · 94 bool true 일 때만(판정 한 곳 `tailProbeCombinedOn`). 칸 없음 · KB · 09:00:30 = 꺼짐.
  const combinedOn = tpFire === 'q16' && tailProbeCombinedOn(planServer, gw, fire);
  const combinedOf = (m: LaunchMarket): ReadonlySet<number> | null =>
    combinedOn ? tailProbeCombinedSetOf(planServer, 'q16', m, tpShownOf(m === 'K' ? 'Q' : 'K')) : null;

  return (
    <div data-slot="launch-map" className="flex min-w-0 flex-col gap-3.5">
      <div data-slot="launch-controls" className="flex min-w-0 flex-wrap items-center gap-2.5">
        <div data-slot="launch-range" role="group" aria-label="범위" className="inline-flex flex-wrap items-center gap-1.5">
          {RANGE_CHIPS.map((c) => {
            const on = c.value === range;
            return (
              <button
                key={c.value}
                type="button"
                aria-pressed={on}
                data-range={c.value}
                onClick={() => !on && onRange(c.value)}
                className={cn(
                  'inline-flex min-h-[26px] items-center rounded-full px-[11px] text-[12.5px] font-semibold whitespace-nowrap',
                  on ? 'bg-[var(--fg)] text-[var(--bg)]' : 'bg-[var(--muted)] text-[var(--fg-2)] hover:text-[var(--fg)]',
                )}
              >
                {c.label}
              </button>
            );
          })}
        </div>
        <LaunchFireSeg fire={fire} onFire={onFire} disabled={MAP_FIRE_DISABLED} />
      </div>

      {status === 'loading' && <MapSkeleton />}

      {status === 'error' && (
        <div
          data-slot="launch-error"
          role="alert"
          className={cn(CARD, 'flex flex-col items-center gap-2 px-4 py-12 text-center')}
        >
          <p className="text-[length:var(--t-sm)] font-semibold break-keep text-[var(--fg)]">
            발사 기록을 불러오지 못했어요
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-8 text-[length:var(--t-caption)] font-semibold text-[var(--accent-fg)] hover:underline"
          >
            다시 시도
          </button>
        </div>
      )}

      {noHistory && !planOnly && (
        <div data-slot="launch-empty" className={cn(CARD, 'flex flex-col items-center gap-1 px-4 py-12 text-center')}>
          <p className="text-[length:var(--t-sm)] font-semibold break-keep text-[var(--fg)]">
            아직 적재된 발사가 없어요 · 첫 적재는 16:00:01
          </p>
        </div>
      )}

      {ready && (!noHistory || planOnly) && (
        <>
          <LaunchLegend
            fire={fire}
            sideless={sideless}
            tailProbed={tailProbed}
            tailProbePlanned={tpPlanned}
            combined={combinedOn}
            planned={plan.kind === 'ready'}
            drafting={editing !== null}
          />
          {plan.kind === 'ready' && (
            <p
              data-slot="launch-apply-note"
              className="rounded-[10px] bg-[var(--band)] px-3 py-2 text-[12.5px] leading-normal break-keep text-[var(--muted-fg)]"
            >
              {LAUNCH_PLAN_APPLY_NOTE}
            </p>
          )}
          {!noHistory && (
            <div data-slot="launch-kpis" className="grid min-w-0 grid-cols-2 gap-2">
              {panels.map((p) => (
                <LaunchKpiCard key={`${p.gateway}|${p.market}`} {...p} />
              ))}
            </div>
          )}
          <div data-slot="launch-panels" className="flex min-w-0 flex-col gap-3">
            {panels.map((p) => {
              const planOpen = editing !== null && editing.gateway === p.gateway && editing.market === p.market;
              const entry = p.plan.entry;
              // 교보 09:00:30 N 은 어느 패널에서 열어도 공통 한 값(N/K) — 인박스 261109-kyobo-n-single-field.
              const common = isCommonLaunchPlan(p.gateway, fire);
              const base = common && entry !== null ? (commonEntry ?? entry) : entry;
              // 발사 시각을 고칠 수 있나 — 서버 계획(source server · 값 있음)일 때만(대신 값 · 조회 중 · 08:30 모름은 기준이 없다).
              const planBase = p.plan.source === 'server' ? base : null;
              const draftLines =
                planOpen && entry !== null && !sameOffsets(editing.valid, entry.offsets_us) ? editing.valid : undefined;
              const m = p.market as LaunchMarket;
              const tpBase = tpServerOf(m);
              const tpOpen = tpOpenOf(m) && tpBase !== null;
              const open = planOpen || tpOpen;
              const combined = combinedOf(m);
              const combinedTitle = tailProbeCombinedTitleOf(m);
              const target: LaunchPanelEditTarget = {
                plan: planBase === null ? null : { gateway: p.gateway, market: m, offsets: planBase.offsets_us },
                tailProbe: tpBase === null ? null : { market: m, base: tpBase },
              };
              const editable = target.plan !== null || target.tailProbe !== null;
              return (
                <LaunchGateChart
                  key={`${p.gateway}|${p.market}`}
                  gateway={p.gateway}
                  market={p.market}
                  fire={fire}
                  days={p.days}
                  planLines={p.plan.lines}
                  draftLines={draftLines}
                  tailProbeLines={tpFire === null ? NO_LINES : tpShownOf(m)}
                  tailProbeDraft={tpOpen}
                >
                  <LaunchPlanBar
                    fire={fire}
                    plan={p.plan}
                    combined={combined}
                    combinedTitle={combinedTitle}
                    editing={open}
                    editable={editable}
                    onToggle={onPanelEdit === undefined ? undefined : () => onPanelEdit(open || !editable ? null : target)}
                  />
                  {tpFire !== null && (
                    <LaunchTailProbeLine
                      gateway={p.gateway}
                      fire={tpFire}
                      market={m}
                      stateMarket={tailProbeSaveMarketOf(p.gateway, tpFire, m)}
                      plan={plan}
                      combined={combined}
                      combinedTitle={combinedTitle}
                    />
                  )}
                  {open && (
                    <LaunchPanelEditor
                      gateway={p.gateway}
                      fire={fire}
                      market={m}
                      plan={
                        planOpen && base !== null
                          ? {
                              entry: base,
                              draft: editing.draft,
                              onDraft: (d) => onDraft?.(d),
                              common: common ? { split: commonSplit } : null,
                            }
                          : null
                      }
                      tailProbe={
                        tpOpen && tpEditing !== null && tpFire !== null
                          ? {
                              fire: tpFire,
                              server: tpBase,
                              draft: tpEditing.draft,
                              onDraft: (d) => onTailProbeDraft?.(d),
                              common: isCommonLaunchPlan(p.gateway, tpFire),
                              planOffsets: entry?.offsets_us ?? NO_LINES,
                              combined,
                              combinedTitle,
                            }
                          : null
                      }
                      onSave={(t) => onSave?.(t)}
                      saving={saving || tpSaving}
                      planResult={planOpen ? lastSave : null}
                      tailProbeResult={tpOpen ? tpLastSave : null}
                    />
                  )}
                </LaunchGateChart>
              );
            })}
          </div>
          <p data-slot="launch-foot" className="px-1 text-[12px] leading-relaxed break-keep text-[var(--muted-fg)]">
            {FOOT[fire]}
          </p>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 범례
// ─────────────────────────────────────────────────────────────────────────────

const DOT = 'inline-block size-2.5 shrink-0 rounded-full';

function LegendItem({ swatch, legend, children }: { swatch: ReactNode; legend?: string; children: ReactNode }) {
  return (
    <span data-legend={legend} className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {swatch}
      {children}
    </span>
  );
}

/** 점선 범례 — 서버 계획을 읽었으면(ready) 목업 문구(16:00 조각마다 점선 · 09:00:30 시각), 아니면 35-08 그대로. */
function nextLegendOf(fire: LaunchFire, planned: boolean): string {
  if (!planned) return '다음 발사의 첫 조각';
  return fire === 'q16' ? '다음 발사 계획(조각마다 점선)' : '다음 발사 계획(시각)';
}

/** 범례 탐침 견본 — 지도 삼각형과 같은 기하(목업 A안) · 모양만 보이는 회색(09:00:30 마름모 항목과 같은 관례). */
const TAIL_PROBE_SWATCH = trianglePathOf(6, 6.8, LAUNCH_CHART.TRI_R);
/** 범례 예정 탐침 견본(quick-261107-l7w) — 짧은 세로 점선 + 빈 삼각형(지도 `launch-tail-probe-planned` 와 같은 결). */
const TAIL_PROBE_PLANNED_SWATCH = trianglePathOf(6, 8, 3.6);

function LaunchLegend({
  fire,
  sideless,
  tailProbed,
  tailProbePlanned,
  combined = false,
  planned,
  drafting,
}: {
  fire: LaunchFire;
  sideless: boolean;
  /** 고른 서버 응답(16:00 · 09:00:30 무관)에 탐침 조각이 있으면 삼각형 항목(quick-261030-dz7 결정 4 · 인박스 261107-nxt-tail-probe-kind17) */
  tailProbed: boolean;
  /** 지도에 예정 탐침 표식이 하나라도 그려지면 「예정 탐침」 항목(quick-261107-l7w) */
  tailProbePlanned: boolean;
  /** ⇄ 가 켜졌으면(`tailProbeCombinedOn`) 「⇄ 다른 시장과 한 번에 쏨」 항목(quick-261125-lju) */
  combined?: boolean;
  planned: boolean;
  drafting: boolean;
}) {
  return (
    <div
      data-slot="launch-legend"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[12px] text-[var(--muted-fg)]"
    >
      <LegendItem swatch={<i className={cn(DOT, 'bg-[var(--launch-ok)]')} />}>접수</LegendItem>
      <LegendItem swatch={<i className={cn(DOT, 'bg-[var(--launch-bad)]')} />}>
        {fire === 'n0930' ? '101·515 거부' : '101 거부(너무 이름)'}
      </LegendItem>
      <LegendItem swatch={<i className={cn(DOT, 'border-2 border-[var(--launch-other)]')} />}>
        기타 거부(시각과 무관)
      </LegendItem>
      {fire === 'n0930' && (
        <LegendItem swatch={<i className="inline-block size-2 shrink-0 rotate-45 bg-[var(--muted-fg)]" />}>
          마름모 = A 매도 · 동그라미 = N 매수
        </LegendItem>
      )}
      {sideless && (
        <LegendItem swatch={<i className={cn(DOT, 'border border-dashed border-[var(--muted-fg)]')} />}>
          구분 없음(백필)
        </LegendItem>
      )}
      {tailProbed && (
        <LegendItem
          legend="tail-probe"
          swatch={
            <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden className="shrink-0">
              <path d={TAIL_PROBE_SWATCH} fill="var(--muted-fg)" />
            </svg>
          }
        >
          삼각형 = 탐침(가격거부도 열림 · E127·무응답은 경계 밖)
        </LegendItem>
      )}
      <LegendItem
        swatch={
          <i className="inline-block h-2.5 w-4 shrink-0 rounded-[2px] border border-[var(--launch-gate)] bg-[var(--launch-gate-bg)]" />
        }
      >
        그날 경계(마지막 거부 ~ 첫 접수)
      </LegendItem>
      <LegendItem swatch={<i className="inline-block h-3.5 w-0.5 shrink-0 bg-[var(--primary)]" />}>
        {nextLegendOf(fire, planned)}
      </LegendItem>
      {tailProbePlanned && (
        <LegendItem
          legend="tail-probe-planned"
          swatch={
            <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden className="shrink-0">
              <path d="M6 0 V4" stroke="var(--muted-fg)" strokeWidth={1} strokeDasharray="1.5 1.5" fill="none" />
              <path d={TAIL_PROBE_PLANNED_SWATCH} fill="none" stroke="var(--muted-fg)" strokeWidth={1.2} />
            </svg>
          }
        >
          예정 탐침
        </LegendItem>
      )}
      {combined && (
        <LegendItem legend="combined" swatch={<CombinedMark title="다른 시장과 같은 시각 — 한 번에 쏨" />}>
          다른 시장과 한 번에 쏨
        </LegendItem>
      )}
      {drafting && (
        <LegendItem swatch={<i className="inline-block h-3.5 w-[3px] shrink-0 bg-[var(--launch-gate)]" />}>
          바꿀 계획(저장 전 · 번호 = 조각)
        </LegendItem>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 요약 카드
// ─────────────────────────────────────────────────────────────────────────────

const usOrDash = (v: number | null): string => (v === null ? DASH : `${fmtUs(v)}µs`);

const KPI_FACE = cn(CARD, 'flex min-w-0 flex-col gap-1 px-3.5 py-3 ring-1 ring-[var(--border-subtle)] ring-inset dark:ring-0');

function LaunchKpiCard({ gateway, market, stats, plan }: MapPanel) {
  const next = plan.lines[0] ?? null;
  return (
    <div data-slot="launch-kpi" data-gateway={gateway} data-market={market} className={KPI_FACE}>
      <div className="text-[12px] font-semibold text-[var(--muted-fg)]">
        {serverMarketLabelOf(gateway, market)} · {stats.days}일
      </div>
      <KpiRow label="접수된 가장 이른" tone="text-[var(--launch-ok)]" value={usOrDash(stats.min_accept)} slot="min-accept" />
      <KpiRow label="거부된 가장 늦은" tone="text-[var(--launch-bad)]" value={usOrDash(stats.max_reject)} slot="max-reject" />
      <KpiRow label="다음 첫 조각" tone="text-[var(--primary)]" value={usOrDash(next)} slot="next" />
    </div>
  );
}

function KpiRow({ label, value, tone, slot }: { label: string; value: string; tone: string; slot: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[12.5px] text-[var(--muted-fg)]">
      <span className="break-keep">{label}</span>
      <b data-kpi={slot} className={cn('ml-auto font-semibold whitespace-nowrap tabular-nums', tone)}>
        {value}
      </b>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 로딩
// ─────────────────────────────────────────────────────────────────────────────

function MapSkeleton() {
  return (
    <div data-slot="launch-loading" aria-busy="true" aria-label="불러오는 중" className="flex min-w-0 flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        {[0, 1].map((i) => (
          <div key={i} className={KPI_FACE}>
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
          </div>
        ))}
      </div>
      <Skeleton className="h-56 w-full rounded-[16px]" />
    </div>
  );
}
