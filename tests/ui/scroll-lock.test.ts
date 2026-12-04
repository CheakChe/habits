import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { acquireBodyScrollLock } from '../../src/ui/scroll-lock';

describe('acquireBodyScrollLock', () => {
  it('reference-counts locks, preserves scrollY, and restores styles', () => {
    const html = document.documentElement;
    const body = document.body;

    const prevClientWidth = Object.getOwnPropertyDescriptor(html, 'clientWidth');
    const prevScrollTop = Object.getOwnPropertyDescriptor(html, 'scrollTop');
    const prevInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    const prevScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    const prevPageYOffset = Object.getOwnPropertyDescriptor(window, 'pageYOffset');

    html.style.overflow = '';
    html.style.overscrollBehavior = '';
    body.style.overflow = 'auto';
    body.style.position = '';
    body.style.top = '';
    body.style.left = '';
    body.style.right = '';
    body.style.width = '';
    body.style.paddingRight = '4px';
    body.style.overscrollBehavior = '';

    Object.defineProperty(html, 'clientWidth', { configurable: true, value: 1000 });
    Object.defineProperty(html, 'scrollTop', { configurable: true, writable: true, value: 420 });
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1015,
    });
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 420 });
    Object.defineProperty(window, 'pageYOffset', {
      configurable: true,
      writable: true,
      value: 420,
    });

    const getComputedStyleSpy = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ paddingRight: '4px' } as CSSStyleDeclaration);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    onTestFinished(() => {
      getComputedStyleSpy.mockRestore();
      scrollToSpy.mockRestore();
      if (prevClientWidth) Object.defineProperty(html, 'clientWidth', prevClientWidth);
      if (prevScrollTop) Object.defineProperty(html, 'scrollTop', prevScrollTop);
      if (prevInnerWidth) Object.defineProperty(window, 'innerWidth', prevInnerWidth);
      if (prevScrollY) Object.defineProperty(window, 'scrollY', prevScrollY);
      if (prevPageYOffset) Object.defineProperty(window, 'pageYOffset', prevPageYOffset);
      html.removeAttribute('style');
      body.removeAttribute('style');
    });

    const releaseFirst = acquireBodyScrollLock();
    expect(html.style.overflow).toBe('hidden');
    expect(body.style.overflow).toBe('hidden');
    expect(body.style.position).toBe('fixed');
    expect(body.style.top).toBe('-420px');
    expect(body.style.paddingRight).toBe('19px');

    // Second nested lock should keep lock active without overwriting saved state
    const releaseSecond = acquireBodyScrollLock();
    expect(body.style.position).toBe('fixed');
    expect(body.style.top).toBe('-420px');

    // Releasing first lock (or calling it twice) must not unlock while second is active
    releaseFirst();
    releaseFirst();
    expect(body.style.position).toBe('fixed');
    expect(scrollToSpy).not.toHaveBeenCalled();

    // Releasing second lock restores original styles and scroll position
    releaseSecond();
    expect(html.style.overflow).toBe('');
    expect(body.style.overflow).toBe('auto');
    expect(body.style.position).toBe('');
    expect(body.style.top).toBe('');
    expect(body.style.paddingRight).toBe('4px');
    expect(scrollToSpy).toHaveBeenCalledWith(0, 420);
  });
});
