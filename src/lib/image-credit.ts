import type { ImageMetadata } from '@/lib/image-metadata';

export type ImageSource = ImageMetadata['source'];
export type ImageSourceLabel = 'NASA' | 'Commons' | 'Pexels' | 'Cloudflare';

/** One library image's credit, as plain unescaped strings; each renderer formats it for its medium. */
export interface ImageCredit {
  source: ImageSource;
  sourceLabel: ImageSourceLabel;
  /** Visible PPTX prefix, including the asset ID for NASA. */
  heading: string;
  creditLine: string;
  sourceLink: string;
  /** shareAlike: the copy in the export stays under the same license (CC BY-SA). */
  license?: { name: string; url?: string; shareAlike?: true };
  description?: string;
  notes: string;
}

const SOURCE_LABELS: Record<ImageSource, ImageSourceLabel> = {
  nasa: 'NASA', commons: 'Commons', pexels: 'Pexels', cloudflare: 'Cloudflare',
};
const CLOUDFLARE_MODEL_URL = 'https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/';

export function imageSourceLabel(source: ImageSource): ImageSourceLabel {
  return SOURCE_LABELS[source];
}

export function imageCreditText(metadata: { source?: ImageSource; photographer?: string; secondaryCreator?: string; creator?: string; licenseName?: string }): string {
  if (metadata.source === 'cloudflare') return 'AI-generated with FLUX.2 Klein 4B';
  if (metadata.source === 'pexels') return `Photo by ${metadata.photographer}`;
  if (metadata.source === 'commons') return `Creator: ${metadata.creator ?? 'Not provided'}; License: ${metadata.licenseName ?? 'Not provided'}`;
  const fields = [metadata.photographer && `Photographer: ${metadata.photographer}`,
    metadata.secondaryCreator && `Secondary creator: ${metadata.secondaryCreator}`].filter(Boolean);
  return fields.length ? fields.join('; ') : 'Credit metadata not provided. See source description.';
}

export function imageSourceNotes(metadata: ImageMetadata): string {
  if (metadata.source === 'cloudflare') return `${imageCreditText(metadata)} on Cloudflare Workers AI.\n${CLOUDFLARE_MODEL_URL}`;
  if (metadata.source === 'pexels') return [metadata.title, `${imageCreditText(metadata)} on Pexels`, metadata.sourceUrl].filter(Boolean).join('\n');
  if (metadata.source === 'commons') return [
    `Wikimedia Commons file: ${metadata.title} (ID ${metadata.fileId})`, imageCreditText(metadata),
    `Source: ${metadata.sourceUrl}`, `Downloaded thumbnail: ${metadata.assetUrl}`,
    metadata.licenseUrl && `License link: ${metadata.licenseUrl}`,
    metadata.credit && `Credit: ${metadata.credit}`, metadata.attribution && `Attribution: ${metadata.attribution}`,
    metadata.attributionRequired !== undefined && `Attribution required: ${metadata.attributionRequired}`,
    metadata.usageTerms && `Usage terms: ${metadata.usageTerms}`,
    metadata.restrictions && `Restrictions: ${metadata.restrictions}`, metadata.description && `Source description: ${metadata.description}`,
    'Changes: Raster thumbnail; presentation export may resize and compress the image.',
    metadata.licenseKind === 'cc-by-sa' &&
      `ShareAlike: this exported copy is an adapted copy of the original image and remains licensed under ${metadata.licenseName}; see the license link above.`,
  ].filter(Boolean).join('\n');
  return [`NASA image: ${metadata.nasaId}`, metadata.title, imageCreditText(metadata),
    metadata.center && `Publishing center: ${metadata.center}`, `Source: ${metadata.sourceUrl ?? metadata.assetUrl}`,
    `Downloaded asset: ${metadata.assetUrl}`, metadata.description && `Source description: ${metadata.description}`,
    'Usage permission has not been established.'].filter(Boolean).join('\n');
}

export function describeImageCredit(metadata: ImageMetadata): ImageCredit {
  const sourceLabel = imageSourceLabel(metadata.source);
  return {
    source: metadata.source,
    sourceLabel,
    heading: metadata.source === 'nasa' ? `${sourceLabel} ${metadata.nasaId}` : sourceLabel,
    creditLine: imageCreditText(metadata),
    sourceLink: metadata.source === 'cloudflare' ? CLOUDFLARE_MODEL_URL : metadata.sourceUrl ?? metadata.assetUrl,
    ...(metadata.source === 'commons'
      ? { license: { name: metadata.licenseName, ...(metadata.licenseUrl ? { url: metadata.licenseUrl } : {}),
        ...(metadata.licenseKind === 'cc-by-sa' ? { shareAlike: true as const } : {}) } } : {}),
    ...('description' in metadata && metadata.description ? { description: metadata.description } : {}),
    notes: imageSourceNotes(metadata),
  };
}
