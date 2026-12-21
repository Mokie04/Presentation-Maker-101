// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SlideImageControls } from '@/components/SlideImageControls';
import { WIDESCREEN_PNG } from '../helpers/images';

const slide = { slideNumber: 1, part: 'Discussion', title: 'Rice', contentPoints: ['Plants'], visualDescription: 'A green field' };
const fetchMock = vi.fn<typeof fetch>();
const onSelect = vi.fn();
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const source = (value: string) => fireEvent.change(screen.getByLabelText('Image source'), { target: { value } });
const controls = (visualDescription = slide.visualDescription) => render(
  <SlideImageControls slide={{ ...slide, visualDescription }} slideId={9} slideImage="previous"
    onSelectImage={onSelect} onRegenerateImage={vi.fn()} />
);

beforeEach(() => {
  fetchMock.mockReset();
  onSelect.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('only sends the edited prompt on Generate and only applies the preview on confirmation', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ base64: WIDESCREEN_PNG }));
  controls();
  click('Generate with AI');
  expect((screen.getByLabelText('Image source') as HTMLSelectElement).value).toBe('cloudflare');
  const prompt = screen.getByRole('textbox', { name: 'Image prompt' });
  expect(document.activeElement).toBe(prompt);
  expect((prompt as HTMLTextAreaElement).value).toBe(slide.visualDescription);
  expect(screen.getByText(/1024 × 576/)).toBeTruthy();
  fireEvent.change(prompt, { target: { value: '  ' } });
  expect(screen.getByRole('button', { name: 'Generate image' }).hasAttribute('disabled')).toBe(true);
  fireEvent.change(prompt, { target: { value: '  Philippine rice terraces  ' } });
  expect(fetchMock).not.toHaveBeenCalled();
  click('Generate image');
  const preview = await screen.findByRole('img', { name: 'Cloudflare preview' });
  expect(preview.getAttribute('src')).toBe('data:image/png;base64,' + WIDESCREEN_PNG);
  expect(screen.getByRole('img', { name: 'Rice' }).getAttribute('src')).toContain('previous');
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls[0][0]).toBe('/api/generate-image');
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ source: 'cloudflare', prompt: 'Philippine rice terraces' });
  expect(onSelect).not.toHaveBeenCalled();
  click('Use this image');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(9, WIDESCREEN_PNG, { source: 'cloudflare', mimeType: 'image/png' });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Generate with AI' }));
});

it.each(['cancel', 'switch', 'unmount'])('disables duplicate submissions and discards a late preview on %s', async action => {
  let complete!: (res: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  const view = controls('');
  click('Find image');
  source('cloudflare');
  expect((screen.getByLabelText('Image prompt') as HTMLTextAreaElement).value).toBe(slide.title);
  expect(fetchMock).not.toHaveBeenCalled();
  click('Generate image');
  expect(screen.getByRole('button', { name: 'Generating…' }).hasAttribute('disabled')).toBe(true);
  if (action === 'switch') source('nasa');
  else if (action === 'cancel') click('Cancel Cloudflare picker');
  else view.unmount();
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => { complete(Response.json({ base64: WIDESCREEN_PNG })); });
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Use this image' })).toBeNull();
});

it.each([[429, /limit|busy/i], [503, /unavailable/i], [200, /could not|failed/i]] as const)(
  'keeps the current image and a safe message on Cloudflare status %i', async (status, pattern) => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'internal details', base64: 'failed' }, { status }));
    controls();
    click('Generate with AI');
    click('Generate image');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(pattern);
    expect(alert.textContent).not.toContain('internal details');
    expect(screen.getByRole('img', { name: 'Rice' }).getAttribute('src')).toContain('previous');
    expect(onSelect).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

it('offers all four sources and selects Pexels photos by ID with credit', async () => {
  const photo = { source: 'pexels', photoId: 42, title: 'Rice', photographer: 'Ana Cruz',
    sourceUrl: 'https://www.pexels.com/photo/rice-42/', assetUrl: 'https://images.pexels.com/photos/42/rice.png', mimeType: 'image/png' };
  fetchMock.mockResolvedValueOnce(Response.json({ candidates: [photo] }))
    .mockResolvedValueOnce(Response.json({ base64: WIDESCREEN_PNG, metadata: photo }));
  controls();
  click('Find image');
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['NASA', 'Wikimedia Commons', 'Pexels', 'Cloudflare AI']);
  source('pexels');
  click('Search Pexels');
  expect(await screen.findByText('Photo by Ana Cruz')).toBeTruthy();
  click('Use this image');
  await screen.findByRole('button', { name: 'Find image' });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/pexels-images/search', '/api/pexels-images/select']);
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ photoId: 42 });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(9, WIDESCREEN_PNG, photo);
});
