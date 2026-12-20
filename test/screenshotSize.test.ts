// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { constrainScreenshotSize } from '../src/widget/screenshot-size';

function dataUrlWithBytes(byteLength: number): string {
  return `data:image/png;base64,${Buffer.alloc(byteLength).toString('base64')}`;
}

describe('screenshot size constraint', () => {
  let OriginalImage: typeof Image;

  beforeEach(() => {
    OriginalImage = window.Image;
    (window as unknown as { Image: unknown }).Image = class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 3_200;
      naturalHeight = 8_600;
      width = 3_200;
      height = 8_600;

      set src(_: string) {
        Promise.resolve().then(() => this.onload?.());
      }
    };
  });

  afterEach(() => {
    (window as unknown as { Image: unknown }).Image = OriginalImage;
    vi.restoreAllMocks();
  });

  it.each([7, 8, 9])('resizes %i decoded bytes only above the limit', async size => {
    const data = dataUrlWithBytes(size);
    const reduced = dataUrlWithBytes(3);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(reduced);
    await expect(constrainScreenshotSize(data, size)).resolves.toBe(data);
    expect(drawImage).not.toHaveBeenCalled();
    await expect(constrainScreenshotSize(data, size - 1)).resolves.toBe(reduced);
    expect(drawImage).toHaveBeenCalledOnce();
  });

  it('leaves screenshots below the limit byte-for-byte unchanged', async () => {
    const screenshot = dataUrlWithBytes(1_024);
    const toDataUrl = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL');

    await expect(constrainScreenshotSize(screenshot, 2_048)).resolves.toBe(screenshot);
    expect(toDataUrl).not.toHaveBeenCalled();
  });

  it('downscales an oversized screenshot below the upload limit', async () => {
    const oversized = dataUrlWithBytes(7_200);
    const resized = dataUrlWithBytes(4_400);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(resized);

    await expect(constrainScreenshotSize(oversized, 5_000)).resolves.toBe(resized);
    expect(Buffer.from(resized.split(',')[1], 'base64').byteLength).toBeLessThanOrEqual(5_000);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(drawImage.mock.calls[0]?.slice(1)).toEqual([0, 0, 2_529, 6_798]);
  });

  it('preserves the original for visible server-side recovery when resizing fails', async () => {
    const oversized = dataUrlWithBytes(7_200);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(oversized);

    await expect(constrainScreenshotSize(oversized, 5_000)).resolves.toBe(oversized);
    expect(warning).toHaveBeenCalledWith(
      '[BugDrop] Unable to resize oversized screenshot; submitting original.',
      expect.any(Error)
    );
  });
});
