'use client';
import React, { useEffect, useRef, useState } from 'react';
import { IMAGE_LIBRARIES, MAX_DISPLAYED_CANDIDATES, candidateId, selectRequestBody, type ImageCandidate, type ImageSource } from '@/lib/image-library/types';
import { imageCreditText, imageSourceLabel } from '@/lib/image-credit';
import { imageMetadataSchema, type ImageMetadata } from '@/lib/image-metadata';
import { hasWireImageFormat, isUsableImage, sniffImageMime, toDataUrl } from '@/lib/slide-image';

function cloudflareError(status?: number) {
  if (status === 429) return 'Cloudflare is busy or has reached its limit. Try later or choose another source.';
  if (status === 503) return 'Cloudflare is unavailable. Choose another image source.';
  if (status === 401) return 'Your session expired. Reopen Presentation Maker to continue.';
  return 'Could not generate an image. Try a different prompt or image source.';
}

export function ImageLibraryPicker({ title, visualDescription, initialSource = 'nasa', onSelect, onCancel }: {
  title: string;
  visualDescription?: string;
  initialSource?: ImageSource;
  onSelect: (base64: string, metadata: ImageMetadata) => void;
  onCancel: () => void;
}) {
  const [source, setSource] = useState<ImageSource>(initialSource);
  const [prompt, setPrompt] = useState(() => (visualDescription?.trim() || title).slice(0, 4000));
  const [preview, setPreview] = useState('');
  const [commonsRetrySeconds, setCommonsRetrySeconds] = useState(0);
  const label = imageSourceLabel(source);
  const limited = source === 'commons' && commonsRetrySeconds > 0;
  const [query, setQuery] = useState(title);
  const [candidates, setCandidates] = useState<ImageCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // null follows the default: unavailable results stay hidden unless nothing usable was found.
  const [unavailableOpen, setUnavailableOpen] = useState<boolean | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);

  useEffect(() => {
    if (!commonsRetrySeconds) return;
    const timer = setTimeout(() => setCommonsRetrySeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [commonsRetrySeconds]);

  const cancel = () => { request.current?.abort(); onCancel(); };
  const run = async (endpoint: string, body: object, consume: (data: Record<string, unknown>) => void) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal });
      if (source === 'cloudflare' && !response.ok) {
        if (!controller.signal.aborted) setError(cloudflareError(response.status));
        return;
      }
      const data = await response.json();
      if (!response.ok) {
        if (!controller.signal.aborted && source === 'commons' && response.status === 429) {
          setCommonsRetrySeconds(Math.min(300, Math.max(1, Number(data.retryAfterSeconds) || 60)));
        }
        throw new Error(data.error || `${label} request failed.`);
      }
      if (!controller.signal.aborted) consume(data);
    } catch (err) {
      if (!controller.signal.aborted) setError(source === 'cloudflare' ? cloudflareError()
        : err instanceof Error ? err.message : `${label} request failed.`);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const sourcePicker = (
    <label className="block text-xs font-bold text-slate-700">
      Image source
      <select value={source} onChange={(e) => {
        request.current?.abort(); setSource(e.target.value as ImageSource);
        setCandidates(null); setPreview(''); setError(''); setBusy(false); setUnavailableOpen(null);
      }} className="mt-1 block w-full p-2 border border-slate-500 rounded-lg bg-white">
        <option value="nasa">NASA</option><option value="commons">Wikimedia Commons</option>
        <option value="pexels">Pexels</option><option value="cloudflare">Cloudflare AI</option>
      </select>
    </label>
  );

  if (source === 'cloudflare') {
    return (
      <section aria-label="Cloudflare image generation" className="p-3 bg-sky-50 border border-sky-200 rounded-xl space-y-3">
        {sourcePicker}
        <p className="text-xs text-slate-600">1024 × 576 · Each generation uses shared Cloudflare quota, even if you discard it.</p>
        {preview ? (
          <div className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={toDataUrl(preview)} alt="Cloudflare preview" className="w-full aspect-video rounded-lg object-contain" />
            <button type="button" autoFocus onClick={() => onSelect(preview, { source, mimeType: sniffImageMime(preview) })}
              className="w-full px-3 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-lg text-xs font-bold">Use this image</button>
            <button type="button" onClick={() => setPreview('')} className="text-xs font-bold text-sky-800 underline">Edit prompt</button>
          </div>
        ) : (
          <form onSubmit={event => {
            event.preventDefault();
            if (busy || !prompt.trim()) return;
            void run('/api/generate-image', { source, prompt: prompt.trim() }, data => {
              const image = data.base64;
              if (typeof image !== 'string' || !isUsableImage(image) || !hasWireImageFormat(image)) throw new Error();
              setPreview(image);
            });
          }} className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              Image prompt
              <textarea autoFocus rows={4} value={prompt} maxLength={4000} disabled={busy}
                onChange={event => setPrompt(event.target.value)}
                className="mt-1 block w-full p-2 border border-slate-500 rounded-lg text-sm font-normal" />
            </label>
            <p className="text-xs text-slate-600">Only this prompt goes to Cloudflare. Leave out student names and personal details.</p>
            <button type="submit" disabled={busy || !prompt.trim()}
              className="w-full px-3 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-lg text-xs font-bold disabled:opacity-50">
              {busy ? 'Generating…' : 'Generate image'}
            </button>
          </form>
        )}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <button type="button" onClick={cancel} aria-label="Cancel Cloudflare picker" className="text-xs font-bold text-slate-600">Cancel</button>
      </section>
    );
  }

  const { basePath } = IMAGE_LIBRARIES[source];
  const usable = candidates?.filter((candidate) => candidate.selectable) ?? [];
  const unavailable = candidates?.filter((candidate) => !candidate.selectable) ?? [];
  const showUnavailable = unavailableOpen ?? usable.length === 0;
  const shown = showUnavailable ? [...usable, ...unavailable] : usable;
  const results = (count: number) => (count === 1 ? '1 result is' : `${count} results are`);
  return (
    <section aria-label={`${label} image search`} className="p-3 bg-sky-50 border border-sky-200 rounded-xl space-y-3">
      {sourcePicker}
      {source === 'pexels' && <a href="https://www.pexels.com" target="_blank" rel="noopener noreferrer"
        className="block text-xs text-sky-800 underline">Photos provided by Pexels</a>}
      <form onSubmit={(event) => {
        event.preventDefault(); setCandidates(null); setUnavailableOpen(null);
        void run(`${basePath}/search`, { query }, (data) => {
          if (!Array.isArray(data.candidates)) throw new Error(`Invalid ${label} search response.`);
          // Older NASA responses omit the tags; the requested library supplies their defaults.
          setCandidates(data.candidates.slice(0, MAX_DISPLAYED_CANDIDATES).map((candidate) => ({ source, selectable: true, ...candidate })));
        });
      }} className="space-y-2">
        <label className="block text-xs font-bold text-slate-700">
          {label} search terms
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} maxLength={500}
            className="mt-1 w-full p-2 border border-slate-500 rounded-lg text-sm" />
        </label>
        <button type="submit" disabled={busy || limited || !query.trim()} className="px-3 py-2 bg-sky-700 text-white rounded-lg text-xs font-bold disabled:opacity-50">
          {busy ? `Loading ${label} images…` : `Search ${label}`}
        </button>
        <button type="button" onClick={cancel} aria-label={`Cancel ${label} picker`} className="ml-2 px-3 py-2 rounded-lg text-xs font-bold text-slate-600">Cancel</button>
      </form>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {limited && <p className="text-sm text-slate-600">Try again in {commonsRetrySeconds} seconds.</p>}
      {candidates?.length === 0 && <p className="text-sm text-slate-600">No {label} images found.</p>}
      {usable.length === 0 && unavailable.length > 0 && (
        <p className="text-sm text-slate-600">
          No usable images found. {results(unavailable.length)} unavailable because of {unavailable.length === 1 ? 'its license' : 'their licenses'}.
        </p>
      )}
      {unavailable.length > 0 && (
        <button type="button" onClick={() => setUnavailableOpen(!showUnavailable)} className="text-xs font-bold text-sky-700 underline">
          {showUnavailable ? 'Hide unavailable results'
            : `Show ${unavailable.length} unavailable result${unavailable.length === 1 ? '' : 's'}`}
        </button>
      )}
      {shown.map((candidate) => (
        <article key={candidateId(candidate)} className="p-3 rounded-lg bg-white border border-sky-100 space-y-2">
          {candidate.previewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={candidate.previewUrl} alt={candidate.title ?? String(candidateId(candidate))} className="max-h-36 w-full object-contain" />
          )}
          <p className="text-sm font-bold text-slate-800">{candidate.title ?? 'Title not provided'}</p>
          <p className="text-xs text-slate-600">{imageCreditText(candidate)}</p>
          {candidate.source === 'nasa' && candidate.center && <p className="text-xs text-slate-600">Publishing center: {candidate.center}</p>}
          {candidate.source === 'commons' && candidate.licenseUrl && <a href={candidate.licenseUrl} target="_blank" rel="noopener noreferrer" className="block text-xs text-sky-700 underline">License details</a>}
          {candidate.source === 'commons' && candidate.unavailableReason && <p className="text-xs text-slate-600">{candidate.unavailableReason}</p>}
          {'description' in candidate && candidate.description && <details className="text-xs text-slate-600"><summary>Source description</summary><p className="whitespace-pre-wrap">{candidate.description}</p></details>}
          {candidate.sourceUrl && <a href={candidate.sourceUrl} target="_blank" rel="noopener noreferrer" className="block text-xs text-sky-700 underline">{label} source</a>}
          {candidate.source === 'commons' && candidate.licenseKind === 'cc-by-sa' && (
            <p className="text-xs text-slate-600">ShareAlike: the copy in your deck is an adapted copy and stays under the same license.</p>
          )}
          <button type="button" disabled={busy || limited || !candidate.selectable} className="px-3 py-2 bg-sky-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            onClick={() => void run(`${basePath}/select`, selectRequestBody(candidate), (data) => {
              const metadata = imageMetadataSchema.parse(data.metadata);
              if (metadata.source !== source) throw new Error(`Invalid ${label} image response.`);
              if (typeof data.base64 !== 'string' || !data.base64) throw new Error(`${label} returned no image.`);
              onSelect(data.base64, metadata);
            })}>Use this image</button>
        </article>
      ))}
      <p className="text-xs text-slate-500">Review the image and source description. Credits and usage permissions may be incomplete or conflicting.</p>
    </section>
  );
}
