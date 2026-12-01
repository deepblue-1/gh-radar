'use client';

import { useEffect, type RefObject } from 'react';

/**
 * 스크롤 고정(scroll anchoring) 대체 — **브라우저가 `overflow-anchor` 를 지원하지 않을 때만** 켠다.
 *
 * ① 왜 — Chrome·Android WebView 는 보던 요소 위쪽 높이가 바뀌면 창 스크롤을 같은 만큼 옮겨 화면을 붙잡는다.
 *   iOS(WebKit · Safari 26.4 실측 `CSS.supports('overflow-anchor','auto') === false`)는 이 기능이 없어서,
 *   `/trading` 위쪽 돌파·매집 펼친 표에 줄이 들고 날 때마다(36px) 아래에서 보던 카드가 그만큼 밀린다 —
 *   사용자 체감 「스크롤이 뚝뚝 위로 간다」(2026-12-01 실측 · 돌파 표 595 → 631px).
 * ② 어떻게 — 창 스크롤 때마다 **뷰포트 위 가장자리**에 걸친 루트 안 요소를 「닻」으로 잡고 화면 위치(top)를 적는다
 *   (Chrome 과 같은 자리 — 가장자리 아래에서 사용자가 펼친 것(더보기 · 카드 토글)은 닻보다 아래라 보정되지 않는다).
 *   루트 높이가 바뀌면(ResizeObserver) 닻이 움직인 만큼 `scrollBy` 로 되돌린다. 페인트 전에 돌아 깜빡임이 없다.
 * ③ 닻 고르기 — 고정·sticky 조상 아래(토스트·헤더)는 닻이 될 수 없다(화면에 붙어 있어 레이아웃 이동을 못 잰다).
 *   내부 세로 스크롤러(호가 사다리 · 체결 테이프 · 카드 탭 본문) 안이면 그 **스크롤러 자신**을 닻으로 쓴다 —
 *   안쪽 행은 자체 스크롤·틱으로 움직여서, 그걸 레이아웃 이동으로 읽으면 창이 끌려간다.
 * ④ 맨 위(scrollY ≤ 0)에서는 닻을 두지 않는다 — Chrome 과 같다. 닻이 지워졌거나(행 삭제) 상자를 잃었으면
 *   (`display:none` — 접힌 카드 본문 · 다른 탭 · 계좌 전환으로 숨은 카드 — top 이 0 으로 읽힌다) 보정 없이 다시 고른다.
 * ⑤ 창(window)이 스크롤 주체다(`lib/tab-scroll-memory.ts` 머리 주석이 정본).
 */

/** 닻 탐색 간격(px) — 위 가장자리에서 아래로 내려가며 찍는다(카드 사이 12px 틈은 루트만 맞는다). */
export const SCROLL_ANCHOR_PROBE_STEP = 8;

export function supportsNativeScrollAnchoring(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('overflow-anchor', 'auto')
  );
}

/** 닻으로 쓸 요소 — 고정·sticky 조상 아래면 null, 내부 세로 스크롤러 안이면 가장 바깥 스크롤러. */
function settleAnchor(hit: Element, root: HTMLElement): Element | null {
  let scroller: Element | null = null;
  for (let el: Element | null = hit; el !== null && el !== root; el = el.parentElement) {
    const cs = window.getComputedStyle(el);
    if (cs.position === 'fixed' || cs.position === 'sticky') return null;
    const oy = cs.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) {
      scroller = el;
    }
  }
  return scroller ?? hit;
}

/** 루트에 대체 스크롤 고정을 건다 — 해제 함수를 돌려준다. */
export function installScrollAnchorFallback(root: HTMLElement): () => void {
  const win = window;
  const doc = root.ownerDocument;
  if (typeof ResizeObserver === 'undefined' || typeof doc.elementsFromPoint !== 'function') {
    return () => {};
  }

  let anchor: Element | null = null;
  let anchorTop = 0;

  const pick = () => {
    anchor = null;
    if (win.scrollY <= 0) return;
    const r = root.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= win.innerHeight) return;
    const x = r.left + r.width / 2;
    const end = Math.min(r.bottom, win.innerHeight);
    for (let y = Math.max(r.top, 0) + 1; y < end; y += SCROLL_ANCHOR_PROBE_STEP) {
      for (const hit of doc.elementsFromPoint(x, y)) {
        if (hit === root || !root.contains(hit)) continue;
        const a = settleAnchor(hit, root);
        if (a !== null) {
          anchor = a;
          anchorTop = a.getBoundingClientRect().top;
          return;
        }
      }
    }
  };

  const ro = new ResizeObserver(() => {
    const a = anchor;
    if (a === null || !a.isConnected || !root.contains(a) || a.getClientRects().length === 0) {
      pick();
      return;
    }
    const delta = a.getBoundingClientRect().top - anchorTop;
    if (Math.abs(delta) >= 1) win.scrollBy(0, delta);
    anchorTop = a.getBoundingClientRect().top;
  });

  win.addEventListener('scroll', pick, { passive: true });
  ro.observe(root);
  pick();

  return () => {
    win.removeEventListener('scroll', pick);
    ro.disconnect();
  };
}

/** `ref` 루트에 대체 스크롤 고정을 건다 — 네이티브 지원 브라우저(Chrome·Android)에서는 아무것도 하지 않는다. */
export function useScrollAnchorFallback(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (el === null || supportsNativeScrollAnchoring()) return;
    return installScrollAnchorFallback(el);
  }, [ref]);
}
