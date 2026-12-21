import { defineRoute } from '@/lib/api';
import { pexelsLibrary } from '@/lib/image-library/pexels';
import { selectDefinition } from '@/lib/image-library/route-definitions';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const POST = defineRoute(selectDefinition(pexelsLibrary));
