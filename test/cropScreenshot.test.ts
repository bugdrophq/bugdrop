// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getDomNodeCount,
  isFullPageDisabled,
  canCaptureViewportNatively,
  beginViewportCapture,
  captureScreenshot,
} from '../src/widget/screenshot';

describe('capture pixel ratio', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    [true, 3001, 2, undefined, 1],
    [true, 3000, 2, undefined, 2],
    [true, 0, 2, undefined, 2],
    [false, 5000, 2, undefined, 2],
    [true, 0, 1, 3, 3],
    [true, 0, 1, undefined, 2],
    [false, 0, 0, undefined, 2],
    [false, 0, 0, 0, 1],
    [true, 0, 3, 1, 3],
  ] as const)(
    'full page %s, %i nodes, device %i, scale %s uses %i',
    async (fullPage, nodes, dpr, scale, expected) => {
      vi.stubGlobal('devicePixelRatio', dpr);
      const toPng = vi.fn().mockResolvedValue('data:image/png;base64,AA==');
      vi.stubGlobal('__bugdropMockToPng', toPng);
      vi.spyOn(document.body, 'querySelectorAll').mockReturnValue(
        new Array(nodes).fill(document.createElement('div')) as unknown as NodeListOf<Element>
      );
      const element = fullPage ? undefined : document.createElement('div');
      await captureScreenshot(element, scale);
      expect(toPng).toHaveBeenCalledWith(
        element ?? document.body,
        expect.objectContaining({ pixelRatio: expected })
      );
    }
  );
});

describe('getDomNodeCount', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns the number of child elements in document.body', () => {
    const elements = new Array(500).fill(document.createElement('div'));
    vi.spyOn(document.body, 'querySelectorAll').mockReturnValue(
      elements as unknown as NodeListOf<Element>
    );
    expect(getDomNodeCount()).toBe(500);
  });
});

describe('browser-specific full-page capture limits', () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([
    ['Version/26.4 Safari/616.1.16', 3000],
    ['Chrome/124.0.0.0 Safari/537.36', 10000],
    ['CriOS/123.0 Mobile/15E148 Safari/604.1', 10000],
    ['FxiOS/125.0 Mobile/15E148 Safari/605.1', 10000],
    ['Firefox/125.0', 10000],
  ] as const)('disables %s at %i nodes', (browser, limit) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 ' + browser);
    const nodes = vi.spyOn(document.body, 'querySelectorAll');
    for (const count of [limit - 1, limit, limit + 1]) {
      nodes.mockReturnValue(
        new Array(count).fill(document.createElement('div')) as unknown as NodeListOf<Element>
      );
      expect(isFullPageDisabled()).toBe(count >= limit);
    }
  });
});

describe('native viewport capture', () => {
  afterEach(() => {
    delete window.__bugdropMockViewportCapture;
    vi.restoreAllMocks();
  });

  it('is unavailable without the Screen Capture API or test capture hook', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {},
      configurable: true,
    });

    expect(canCaptureViewportNatively()).toBe(false);
  });

  it('is available when a secure origin exposes the Screen Capture API', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getDisplayMedia: vi.fn() },
      configurable: true,
    });

    expect(canCaptureViewportNatively()).toBe(true);
  });

  it('starts getDisplayMedia with current-tab viewport constraints', async () => {
    const getDisplayMedia = vi.fn(() => Promise.reject(new Error('denied')));
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getDisplayMedia },
      configurable: true,
    });

    await expect(beginViewportCapture()).rejects.toThrow('denied');
    expect(getDisplayMedia).toHaveBeenCalledWith({
      video: { displaySurface: 'browser' },
      audio: false,
      preferCurrentTab: true,
    });
  });

  it('uses the viewport capture test hook when installed', async () => {
    window.__bugdropMockViewportCapture = vi.fn(() =>
      Promise.resolve('data:image/png;base64,test')
    );

    await expect(beginViewportCapture()).resolves.toBe('data:image/png;base64,test');
    expect(window.__bugdropMockViewportCapture).toHaveBeenCalledOnce();
  });
});

describe('captureScreenshot integrates with mask pipeline', () => {
  let OriginalImage: typeof Image;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(window, 'scrollX', { value: 0, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });

    // jsdom does not fire Image onload for data URLs; replace with a stub that does.
    OriginalImage = window.Image;
    (window as unknown as { Image: unknown }).Image = class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 800;
      naturalHeight = 600;
      width = 800;
      height = 600;
      set src(_: string) {
        // Fire onload asynchronously so callers can set it first.
        Promise.resolve().then(() => this.onload?.());
      }
    };

    // jsdom does not implement canvas 2D context; stub it to avoid "Failed to get canvas context".
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      beginPath: vi.fn(),
      closePath: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fill: vi.fn(),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      fillStyle: '',
      lineWidth: 0,
      strokeStyle: '',
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,masked'
    );
  });

  afterEach(() => {
    (window as unknown as { Image: unknown }).Image = OriginalImage;
    delete (window as unknown as { __bugdropMockToPng?: unknown }).__bugdropMockToPng;
    vi.restoreAllMocks();
  });

  it('returns the toPng output unchanged when no masked elements exist', async () => {
    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    (window as unknown as { __bugdropMockToPng: () => Promise<string> }).__bugdropMockToPng = () =>
      Promise.resolve(STUB);

    const result = await captureScreenshot();

    // No masks → applyMaskToImage short-circuits and returns the input unchanged.
    expect(result).toEqual({
      dataUrl: STUB,
      redaction: { count: 0, hasLimitations: false },
    });
  });

  it('excludes invisible and zero-size images from DOM capture', async () => {
    const visibleImage = document.createElement('img');
    visibleImage.id = 'visible-image';
    visibleImage.getBoundingClientRect = () =>
      ({
        x: 10,
        y: 10,
        width: 120,
        height: 80,
        top: 10,
        left: 10,
        bottom: 90,
        right: 130,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    const hiddenBeacon = document.createElement('img');
    hiddenBeacon.id = 'batBeacon-test';
    hiddenBeacon.style.display = 'none';
    hiddenBeacon.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    const zeroSizeImage = document.createElement('img');
    zeroSizeImage.id = 'zero-size-image';
    zeroSizeImage.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    document.body.append(visibleImage, hiddenBeacon, zeroSizeImage);

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const toPng = vi.fn(() => Promise.resolve(STUB));
    (window as unknown as { __bugdropMockToPng: typeof toPng }).__bugdropMockToPng = toPng;

    await captureScreenshot();

    const captureOptions = toPng.mock.calls[0][1];
    const filter = captureOptions.filter as (node: HTMLElement) => boolean;
    expect(filter(visibleImage)).toBe(true);
    expect(filter(hiddenBeacon)).toBe(false);
    expect(filter(zeroSizeImage)).toBe(false);
  });

  it('allows non-element child nodes through the DOM capture filter', async () => {
    document.body.appendChild(document.createTextNode('plain page text'));

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const toPng = vi.fn(() => Promise.resolve(STUB));
    (window as unknown as { __bugdropMockToPng: typeof toPng }).__bugdropMockToPng = toPng;

    await captureScreenshot();

    const captureOptions = toPng.mock.calls[0][1];
    const filter = captureOptions.filter as (node: HTMLElement) => boolean;
    expect(filter(document.createTextNode('hello') as unknown as HTMLElement)).toBe(true);
  });

  it('excludes hidden images from same-origin iframe captures', async () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);

    const iframeDocument = iframe.contentDocument;
    expect(iframeDocument).not.toBeNull();

    const iframeHiddenBeacon = iframeDocument!.createElement('img');
    iframeHiddenBeacon.id = 'iframe-batBeacon-test';
    iframeHiddenBeacon.style.display = 'none';
    iframeHiddenBeacon.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    iframeDocument!.body.appendChild(iframeHiddenBeacon);

    expect(iframeHiddenBeacon).not.toBeInstanceOf(HTMLImageElement);

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const toPng = vi.fn(() => Promise.resolve(STUB));
    (window as unknown as { __bugdropMockToPng: typeof toPng }).__bugdropMockToPng = toPng;

    await captureScreenshot();

    const captureOptions = toPng.mock.calls[0][1];
    const filter = captureOptions.filter as (node: HTMLElement) => boolean;
    expect(filter(iframeHiddenBeacon as unknown as HTMLElement)).toBe(false);
  });

  it('completes element-scoped capture when the picked element has a masked descendant', async () => {
    const target = document.createElement('section');
    target.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        top: 0,
        left: 0,
        bottom: 200,
        right: 200,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    const masked = document.createElement('div');
    masked.setAttribute('data-bugdrop-mask', '');
    masked.getBoundingClientRect = () =>
      ({
        x: 10,
        y: 10,
        width: 50,
        height: 30,
        top: 10,
        left: 10,
        bottom: 40,
        right: 60,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    target.appendChild(masked);
    document.body.appendChild(target);

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    (window as unknown as { __bugdropMockToPng: () => Promise<string> }).__bugdropMockToPng = () =>
      Promise.resolve(STUB);

    // applyMaskToImage must have run: only it produces the masked sentinel.
    await expect(captureScreenshot(target)).resolves.toEqual({
      dataUrl: 'data:image/png;base64,masked',
      redaction: { count: 1, hasLimitations: false },
    });
  });

  it('captures a context element and draws a selected descendant highlight', async () => {
    const context = document.createElement('section');
    context.getBoundingClientRect = () =>
      ({
        x: 20,
        y: 30,
        width: 400,
        height: 300,
        top: 30,
        left: 20,
        bottom: 330,
        right: 420,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    const selected = document.createElement('button');
    selected.getBoundingClientRect = () =>
      ({
        x: 120,
        y: 90,
        width: 80,
        height: 40,
        top: 90,
        left: 120,
        bottom: 130,
        right: 200,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    context.appendChild(selected);
    document.body.appendChild(context);

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const toPng = vi.fn(() => Promise.resolve(STUB));
    (window as unknown as { __bugdropMockToPng: typeof toPng }).__bugdropMockToPng = toPng;

    const fill = vi.fn();
    const stroke = vi.fn();
    const strokeRect = vi.fn();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      beginPath: vi.fn(),
      closePath: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fill,
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      stroke,
      strokeRect,
      fillStyle: '',
      lineWidth: 0,
      strokeStyle: '',
    } as unknown as CanvasRenderingContext2D);

    await expect(
      captureScreenshot(context, undefined, { highlightElement: selected })
    ).resolves.toEqual({
      dataUrl: 'data:image/png;base64,masked',
      redaction: { count: 0, hasLimitations: false },
    });

    expect(toPng).toHaveBeenCalledWith(context, expect.any(Object));
    expect(fill).not.toHaveBeenCalled();
    expect(stroke).toHaveBeenCalledTimes(1);
    expect(strokeRect).not.toHaveBeenCalled();
  });

  it('pads default selected-element captures so the highlight is not clipped', async () => {
    const selected = document.createElement('button');
    selected.getBoundingClientRect = () =>
      ({
        x: 20,
        y: 30,
        width: 200,
        height: 150,
        top: 30,
        left: 20,
        bottom: 180,
        right: 220,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    document.body.appendChild(selected);

    const STUB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const toPng = vi.fn(() => Promise.resolve(STUB));
    (window as unknown as { __bugdropMockToPng: typeof toPng }).__bugdropMockToPng = toPng;

    const drawImage = vi.fn();
    const stroke = vi.fn();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      beginPath: vi.fn(),
      closePath: vi.fn(),
      drawImage,
      fillRect: vi.fn(),
      fill: vi.fn(),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      stroke,
      strokeRect: vi.fn(),
      fillStyle: '',
      lineWidth: 0,
      strokeStyle: '',
    } as unknown as CanvasRenderingContext2D);

    await expect(
      captureScreenshot(selected, undefined, { highlightElement: selected })
    ).resolves.toEqual({
      dataUrl: 'data:image/png;base64,masked',
      redaction: { count: 0, hasLimitations: false },
    });

    expect(toPng).toHaveBeenCalledWith(selected, expect.any(Object));
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Number),
      expect.any(Number)
    );
    expect(drawImage.mock.calls[0][1]).toBeGreaterThan(0);
    expect(drawImage.mock.calls[0][2]).toBeGreaterThan(0);
    expect(stroke).toHaveBeenCalledTimes(1);
  });
});
