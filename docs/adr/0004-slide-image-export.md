# 0004 — Slide image wire value and export payload

Date: 2026-10
Status: Accepted
PR: [#21](https://github.com/Mokie04/Presentation-Maker-101/pull/21) (decision record for work shipped in earlier PRs)

## Context

The UI needs to carry generated or selected images into PPTX without overrunning the export body cap or crediting omitted images.

## Decision

`src/lib/slide-image.ts` defines usable image values and the legacy `'failed'` wire sentinel. `buildPptxExportRequest` budgets 3.5 MiB of UTF-8 JSON. It reserves space for same-format previews and includes original JPEGs and PNGs where they fit the request and per-image limits. If previews alone exceed the budget, it drops images and their credits from the last slide backward.

For every rendered preview, the browser checks the corresponding PowerPoint media entry against the submitted bytes before replacing it with the original. A mismatch stops the download. This keeps the server-generated layout, relationships and credits intact. The downloaded file can exceed the server response limit because the browser adds the larger images locally.

## Consequences

`src/app/api/download-pptx/route.ts` validates image formats and caps the request with `MAX_EXPORT_BODY_BYTES` (4,500,000 bytes). If text alone is too large, the server can still return 413. `tests/lib/export/build-export-request.test.ts` covers budgeting and credit coupling.

## Alternatives considered

Sending every original image regardless of size was rejected. The earlier intent to remove `'failed'` entirely was not completed; current wire compatibility keeps it. See `docs/architecture-roadmap.md` (item 3).
