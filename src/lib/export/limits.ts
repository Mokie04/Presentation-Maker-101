/** Vercel's request body limit; the export routes reject anything larger with 413. */
export const MAX_EXPORT_BODY_BYTES = 4_500_000;

/** PowerPoint request budget in UTF-8 bytes, including the base64 image characters. */
export const CLIENT_EXPORT_BUDGET_CHARS = 3.5 * 1024 * 1024;
