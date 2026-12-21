import type { CommonsImageCandidate } from '@/lib/providers/commons-provider';
import type { NasaImageCandidate } from '@/lib/providers/nasa-provider';
import type { PexelsImageMetadata } from '@/lib/image-metadata';
import { imageSourceLabel, type ImageSourceLabel } from '@/lib/image-credit';

export type { ImageSource } from '@/lib/image-credit';
type PexelsImageCandidate = Omit<PexelsImageMetadata, 'mimeType' | 'assetUrl'> & { selectable: true };
export type ImageCandidate = (NasaImageCandidate & { source: 'nasa'; selectable: true }) | CommonsImageCandidate | PexelsImageCandidate;

/** Results the picker shows at most, including any unavailable Commons images. */
export const MAX_DISPLAYED_CANDIDATES = 12;

export const IMAGE_LIBRARIES: Record<ImageCandidate['source'], { label: ImageSourceLabel; basePath: string }> = {
  nasa: { label: imageSourceLabel('nasa'), basePath: '/api/nasa-images' },
  commons: { label: imageSourceLabel('commons'), basePath: '/api/commons-images' },
  pexels: { label: imageSourceLabel('pexels'), basePath: '/api/pexels-images' },
};

export function candidateId(candidate: ImageCandidate): string | number {
  if (candidate.source === 'pexels') return candidate.photoId;
  return candidate.source === 'commons' ? candidate.fileId : candidate.nasaId;
}

export function selectRequestBody(candidate: ImageCandidate): { nasaId: string } | { fileId: number } | { photoId: number } {
  if (candidate.source === 'pexels') return { photoId: candidate.photoId };
  return candidate.source === 'commons' ? { fileId: candidate.fileId } : { nasaId: candidate.nasaId };
}
