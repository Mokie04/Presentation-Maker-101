// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compressImageForExport, fitWithin } from '@/lib/export/compress-image';

describe('fitWithin', () => {
  it.each([
    [[400, 300], [400, 300]],
    [[480, 480], [480, 480]],
    [[960, 480], [480, 240]],
    [[480, 960], [240, 480]],
    [[1000, 1000], [480, 480]],
    [[1024, 577], [480, 270]],
  ])('fits %j within 480 as %j', ([width, height], [w, h]) => {
    expect(fitWithin(width, height, 480)).toEqual({ width: w, height: h });
  });
});

describe('compressImageForExport', () => {
  let loads: boolean | 'stalled';
  let image: { onload: (() => void) | null; onerror: (() => void) | null };
  // Passing the instance to a function records it without aliasing `this` to a variable (no-this-alias).
  const remember = (instance: typeof image) => { image = instance; };
  let size: { width: number; height: number };
  const drawImage = vi.fn();
  const fillRect = vi.fn();
  const getImageData = vi.fn();
  let context: { drawImage: typeof drawImage; fillRect: typeof fillRect; fillStyle: string; getImageData?: typeof getImageData } | null;

  beforeEach(() => {
    loads = true;
    size = { width: 960, height: 480 };
    context = { drawImage, fillRect, fillStyle: '', getImageData };
    drawImage.mockClear();
    fillRect.mockClear();
    getImageData.mockReset().mockReturnValue({ data: new Uint8ClampedArray([12, 34, 56, 255, 78, 90, 12, 255]) });
    vi.stubGlobal('Image', class {
      width = size.width;
      height = size.height;
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_: string) { remember(this); if (loads === 'stalled') return; queueMicrotask(() => (loads ? this.onload?.() : this.onerror?.())); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/COMPRESSED');
  });

  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('makes a small 16:9 JPEG for the layout request', async () => {
    size = { width: 1024, height: 576 };
    expect(await compressImageForExport('/9j/AAAA', 128)).toBe('/9j/COMPRESSED');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 128, 72);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.65);
  });

  it('keeps every PNG in its original format without reading pixels or flattening transparency', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValue('data:image/png;base64,iVBORw0KGgoCOMPRESSED');
    expect(await compressImageForExport('data:image/png;base64,iVBORw0KGgoAAAA')).toBe('iVBORw0KGgoCOMPRESSED');
    expect(getImageData).not.toHaveBeenCalled();
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/png');
    expect(fillRect).not.toHaveBeenCalled();
  });

  it('keeps very thin panoramas at least one pixel high', () => {
    expect(fitWithin(9000, 10, 128)).toEqual({ width: 128, height: 1 });
    expect(fitWithin(10, 9000, 128)).toEqual({ width: 1, height: 128 });
  });

  it.each([
    ['a load error', () => { loads = false; }],
    ['a missing canvas context', () => { context = null; }],
  ])('falls back on %s: original when small, empty when over 150000 characters', async (_, breakIt) => {
    breakIt();
    const small = `/9j/${'A'.repeat(1000)}`;
    const large = `/9j/${'A'.repeat(150_000)}`;
    expect(await compressImageForExport(small)).toBe(small);
    expect(await compressImageForExport(large)).toBe('');
  });

  it.each(['https://images.example/picture.jpg', `/9j/${'A'.repeat(150_000)}`])('uses the load-error fallback only after 15 seconds for a stalled image', async input => {
    vi.useFakeTimers();
    loads = 'stalled';
    const settled = vi.fn();
    const pending = compressImageForExport(input).then(settled);
    const lateLoad = image.onload!;
    const lateError = image.onerror!;
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith(input.length > 150_000 ? '' : input);
    await pending;
    expect(image.onload).toBeNull();
    expect(image.onerror).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    lateLoad(); lateError();
    expect(drawImage).not.toHaveBeenCalled();
    expect(settled).toHaveBeenCalledOnce();
  });

  it.each(['success', 'error', 'context', 'canvas throws'])('cleans handlers and its timer after %s', async outcome => {
    vi.useFakeTimers();
    loads = 'stalled';
    if (outcome === 'context') context = null;
    if (outcome === 'canvas throws') drawImage.mockImplementationOnce(() => { throw new Error('Canvas blocked'); });
    const pending = compressImageForExport('https://images.example/picture.jpg');
    const load = image.onload!;
    if (outcome === 'error') image.onerror!(); else load();
    await pending;
    expect(image.onload).toBeNull();
    expect(image.onerror).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    const draws = drawImage.mock.calls.length;
    load();
    expect(drawImage).toHaveBeenCalledTimes(draws);
  });

  it('returns empty and failed values unchanged', async () => {
    expect(await compressImageForExport('')).toBe('');
    expect(await compressImageForExport('failed')).toBe('failed');
  });
});
