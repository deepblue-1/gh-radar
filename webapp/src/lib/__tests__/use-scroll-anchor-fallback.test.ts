import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installScrollAnchorFallback, supportsNativeScrollAnchoring } from '../use-scroll-anchor-fallback';

/**
 * iOS 대체 스크롤 고정 — jsdom 은 레이아웃이 없어 기하(getBoundingClientRect · elementsFromPoint)와
 * ResizeObserver 를 심는다. 실제 WebKit 동작은 Playwright WebKit 26.4 로 따로 실측했다(커밋 메시지).
 */

type RoCb = () => void;
let roCb: RoCb | null = null;

class FakeRO {
  constructor(cb: RoCb) {
    roCb = cb;
  }
  observe() {}
  disconnect() {
    roCb = null;
  }
}

function rect(top: number, height = 50): DOMRect {
  return { top, bottom: top + height, left: 0, right: 390, width: 390, height, x: 0, y: top, toJSON() {} } as DOMRect;
}

describe('installScrollAnchorFallback', () => {
  let root: HTMLDivElement;
  let row: HTMLDivElement;
  let rowTop: number;
  let scrollY: number;
  let hideRow: () => void;
  const scrollBy = vi.fn((_x: number, dy: number) => {
    scrollY += dy;
    rowTop -= dy;
  });

  beforeEach(() => {
    root = document.createElement('div');
    row = document.createElement('div');
    root.appendChild(row);
    document.body.appendChild(root);
    rowTop = 200;
    scrollY = 1000;
    scrollBy.mockClear();
    root.getBoundingClientRect = () => rect(-900, 3000);
    row.getBoundingClientRect = () => rect(rowTop);
    let rowShown = true;
    row.getClientRects = () => (rowShown ? [rect(rowTop)] : []) as unknown as DOMRectList;
    hideRow = () => {
      rowShown = false;
      rowTop = 0; // display:none 상자는 top 0 으로 읽힌다
    };
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    vi.stubGlobal('ResizeObserver', FakeRO);
    Object.defineProperty(window, 'scrollBy', { configurable: true, value: scrollBy });
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [row, root] });
  });

  afterEach(() => {
    root.remove();
    roCb = null;
    vi.unstubAllGlobals();
  });

  it('위쪽이 36px 늘면 창을 36px 내려 닻을 제자리에 둔다', () => {
    const off = installScrollAnchorFallback(root);
    rowTop += 36; // 위쪽 표에 줄 하나
    roCb?.();
    expect(scrollBy).toHaveBeenCalledWith(0, 36);
    expect(rowTop).toBe(200);
    off();
  });

  it('줄어들면 반대로 올린다', () => {
    installScrollAnchorFallback(root);
    rowTop -= 36;
    roCb?.();
    expect(scrollBy).toHaveBeenCalledWith(0, -36);
  });

  it('맨 위(scrollY 0)에서는 닻이 없어 보정하지 않는다', () => {
    scrollY = 0;
    installScrollAnchorFallback(root);
    rowTop += 36;
    roCb?.();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('닻이 지워졌으면 보정 없이 다시 고른다', () => {
    installScrollAnchorFallback(root);
    row.remove();
    roCb?.();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('닻이 상자를 잃으면(display:none) top 0 을 이동으로 읽지 않는다', () => {
    installScrollAnchorFallback(root);
    hideRow();
    roCb?.();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('고정 위치 조상 아래(토스트)는 닻이 되지 않는다', () => {
    const toast = document.createElement('div');
    toast.style.position = 'fixed';
    const inner = document.createElement('span');
    toast.appendChild(inner);
    root.appendChild(toast);
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [inner, toast, row, root] });
    installScrollAnchorFallback(root);
    rowTop += 36;
    roCb?.();
    expect(scrollBy).toHaveBeenCalledWith(0, 36);
  });
});

describe('supportsNativeScrollAnchoring', () => {
  it('CSS.supports 가 없으면 false(대체를 켠다)', () => {
    const saved = globalThis.CSS;
    // @ts-expect-error — jsdom 환경 흉내
    delete globalThis.CSS;
    expect(supportsNativeScrollAnchoring()).toBe(false);
    globalThis.CSS = saved;
  });
});
