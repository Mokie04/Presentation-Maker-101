# SAYUNA AI PRESENTATION MAKER

> **Empowering Teachers with Automated, Pedagogically-Aligned PowerPoint Presentations.**
> Built with Next.js 14 App Router, TypeScript, Tailwind CSS, and server-side text and image providers.

---

## 1. Project Overview & Architecture

**SAYUNA AI PRESENTATION MAKER** is a Next.js 14 web application designed specifically for educators. It transforms Daily Lesson Logs (DLL) and lesson plan documents into editable presentations, PowerPoint (`.pptx`) files and Markdown (`.md`) curriculum outlines.

For the current request flow, module map and extension recipes, read [ARCHITECTURE.md](ARCHITECTURE.md). The [glossary](GLOSSARY.md), [architecture decisions](docs/adr/README.md) and [documentation index](docs/README.md) provide the supporting detail.

### Current architecture

| Step | Current owner |
| :--- | :--- |
| **Upload or paste** | `src/components/UploadSection.tsx`, `src/app/api/upload/route.ts`, `src/lib/parsers/document-parser.ts` |
| **Generate slides** | `src/app/api/generate/route.ts`, `src/lib/providers/text-provider.ts` |
| **Edit and attach images** | `src/lib/deck/`, `src/lib/providers/image/`, `src/lib/image-library/` |
| **Export** | `src/lib/export/`, `src/lib/services/pptx-generator.ts`, `src/lib/services/markdown-generator.ts` |

### Provider routing

Text generation uses a configurable OpenAI-compatible chat endpoint. Automatic images use an OpenAI-compatible image adapter or Pexels. Teachers can search NASA, Wikimedia Commons and Pexels or generate a single image with Cloudflare. Provider credentials stay on the server.

```
Teacher browser → authenticated Next.js routes → text provider → slide deck
                                             ↘ image provider (AI / Pexels)
                                             ↘ image library (NASA / Commons / Pexels)
                                             ↘ on-demand generation (Cloudflare Workers AI)
Slide deck → export payload → PPTX or Markdown route
```

The text client validates structured `PresentationData`, allows five explicit retries by default (about 31 seconds of backoff), bounds each attempt to 150 seconds and the overall operation to 270 seconds, and forwards cancellation. The OpenAI-compatible image adapter retries up to three times after the initial attempt. In `auto` mode, the app falls back to Pexels only when `PEXELS_API_KEY` is configured and skips an unconfigured AI key immediately.

---

## 2. Getting Started & Local Development

### Prerequisites

- **Node.js**: supported majors are **22 and 24**; CI and `.nvmrc` use 22. The package range is `>=22.12 <25` (the Node 22 test suite needs 22.22.2 or newer). PDF parsing is unsupported on Node 25 and later because `pdf-parse` bundles legacy pdf.js 1.10.100. Replace that parser in a separate task before widening the runtime range.
- **npm**: install from the committed lockfile with `npm ci`.

### Installation

1. Clone or download the repository:
   ```bash
   git clone https://github.com/Mokie04/Presentation-Maker-101.git
   cd Presentation-Maker-101
   ```

2. Install dependencies:
   ```bash
   npm ci
   ```

3. Configure environment variables:
   ```bash
   cp .env.example .env.local
   ```

### Environment Configuration Guide (`.env.local`)

`src/lib/env.ts` validates settings lazily per feature, so an upload does not need text or image provider keys. `src/lib/sessionAuth.ts` reads App Store authentication settings separately. Copy `.env.example` and replace sample credentials only for the features you use; automated tests need no provider keys.

```env
# Required when generating slides or checking text-provider health
TEXT_PROVIDER_BASE_URL=https://api.openai.com/v1
TEXT_PROVIDER_API_KEY=sk-your-key
TEXT_PROVIDER_MODEL=gpt-4o

# Used for AI images; choose ai, pexels or auto
IMAGE_SOURCE=auto
IMAGE_PROVIDER_BASE_URL=https://api.openai.com/v1
IMAGE_PROVIDER_API_KEY=sk-your-key
IMAGE_PROVIDER_MODEL=dall-e-3
PEXELS_API_KEY=

# Optional server settings for Generate with AI
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=

# Upload file-size check (MB); see the Vercel request limit below
MAX_FILE_SIZE_MB=4
```

| Setting | Current behavior |
|---|---|
| `TEXT_PROVIDER_BASE_URL`, `TEXT_PROVIDER_API_KEY`, `TEXT_PROVIDER_MODEL` | Required when the text client is used. |
| `IMAGE_SOURCE` | `auto` by default; `ai` uses the OpenAI-compatible adapter, `pexels` uses Pexels, and `auto` tries AI then Pexels only if a Pexels key is present. |
| `IMAGE_PROVIDER_BASE_URL`, `IMAGE_PROVIDER_API_KEY`, `IMAGE_PROVIDER_MODEL`, `IMAGE_PROVIDER_SIZE` | Image adapter defaults are the OpenAI URL, `not-configured` and `dall-e-3`; a usable key is needed for AI image requests. Optional size override defaults to DALL-E 3 1792x1024 / gpt-image 1536x1024 / other models 1024x576. |
| `PEXELS_API_KEY` | Enables [Pexels](https://www.pexels.com/api/documentation/) in Find image and fallback in `auto`. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Required only for Generate with AI. Use a [Cloudflare token](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) scoped to the account with Workers AI Read and Edit. Keep both values server-side. Leave `IMAGE_SOURCE` unchanged. |
| `MAX_FILE_SIZE_MB` | Positive number, default 4; the upload route applies this file-size check and the upload screen checks the 4 MB default before sending. |

Vercel Functions have a [4.5 MB request-body limit](https://vercel.com/docs/functions/limitations#request-body-size), multipart overhead included. The 4 MB default is chosen to fit under it, and the upload screen explains a rejected file instead of showing platform text. Raising `MAX_FILE_SIZE_MB` above about 4.4 only makes sense when the app is not hosted on Vercel.

Uploaded and pasted lesson text is capped at 250,000 characters (`src/lib/lesson-limits.ts`). Vercel also has a [4.5 MB response-body limit](https://vercel.com/docs/functions/limitations#request-body-size): the browser budgets each export request to 3.5 MiB of JSON (ADR 0004) and the PPTX package is DEFLATE-compressed so large decks stay under it.

#### App Store SSO Configuration

Presentation Maker Pro is launched from the Sayuna AI App Store with a short-lived signed `access` handoff. The application exchanges that handoff once for the `presentation_maker_pro_session` HttpOnly cookie; when App Store auth is enabled, generation, upload, image, download, and health APIs require that session.

For local development without an App Store launch, set:

```env
APPSTORE_AUTH_ENABLED=false
```

Production is fail-closed. Configure these values in the Vercel project environment; never commit the shared secret:

```env
APPSTORE_AUTH_ENABLED=true
APPSTORE_SHARED_SECRET=<the same secret configured for the Sayuna App Store issuer>
APPSTORE_AUDIENCE=presentation-maker
APPSTORE_ALLOWED_CLOCK_SKEW_SECONDS=20
APPSTORE_MAX_TOKEN_TTL_SECONDS=900
APPSTORE_SESSION_MAX_AGE_SECONDS=3600
APPSTORE_COOKIE_SAMESITE=none
APPSTORE_COOKIE_SECURE=true
# Omit this for the default host-only cookie.
APPSTORE_COOKIE_DOMAIN=
```

The App Store issuer and this application must use the same `APPSTORE_AUDIENCE` value. Numeric settings are bounded by the server, and a production `APPSTORE_AUTH_ENABLED=false` value is not treated as a bypass. `APPSTORE_COOKIE_DOMAIN` is optional; leave it empty unless the deployment requires an explicit cookie domain.

#### Provider setup examples

<details>
<summary><b>1. OpenAI-compatible text and AI images</b></summary>

```env
TEXT_PROVIDER_BASE_URL=https://api.openai.com/v1
TEXT_PROVIDER_API_KEY=sk-proj-xxxx
TEXT_PROVIDER_MODEL=gpt-4o

IMAGE_PROVIDER_BASE_URL=https://api.openai.com/v1
IMAGE_PROVIDER_API_KEY=sk-proj-xxxx
IMAGE_PROVIDER_MODEL=dall-e-3
IMAGE_SOURCE=ai
```
</details>

<details>
<summary><b>2. OpenAI-compatible text with Pexels images</b></summary>

```env
TEXT_PROVIDER_BASE_URL=https://api.openai.com/v1
TEXT_PROVIDER_API_KEY=sk-proj-xxxx
TEXT_PROVIDER_MODEL=gpt-4o
IMAGE_SOURCE=pexels
PEXELS_API_KEY=your-pexels-key
```
</details>

Other OpenAI-compatible endpoints can be configured, but their model and image-request compatibility must be verified separately. The OpenAI-compatible adapter uses the model-specific size above. Cloudflare always uses 1024 × 576.

### Running Development Server & Tests

- **Start Dev Server**:
  ```bash
  npm run dev
  ```
  Visit [http://localhost:3000](http://localhost:3000) in your browser.

- **Run Automated Test Suite**:
  ```bash
  npm test
  ```
  The tests use local fixtures and mocks; no provider environment variables are needed.

- **Typecheck and lint source plus tests**:
  ```bash
  npx tsc --noEmit
  npm run lint
  ```
  `.github/workflows/ci.yml` runs these and `npm test` in its `verify` job for PRs and pushes to `main`.

- **Run Production Build Verification**:
  ```bash
  npm run build
  ```

- **Check provider health**: `/api/health` requires an auth session when App Store auth is enabled; its text check calls the configured text endpoint. Use it only when you intend a live provider check.

---

## 3. Core Feature Walkthrough

### 1. Multi-Format Document Ingestion
- Upload `.docx` (Microsoft Word via `mammoth`), `.pdf` (via `pdf-parse`), `.txt`, or `.md` files, subject to the configured file-size check and hosting request-body limit. DOCX additionally permits at most 2,000 entries, 10 MiB per expanded entry and 20 MiB total; PDF permits 200 pages. Extracted or pasted lessons have a 250,000-character product default and are rejected rather than truncated. PDF has no hard worker timeout; see ADR 0030.
- Instant "Paste Lesson Plan Text" toggle for educators who prefer pasting raw text.
- Live character counter and upload status feedback.

### 2. DepEd 6-Part Instructional Structure
The generation prompt asks for six lesson parts, following a Title Page:
1. **Review**: Activates prior knowledge and checks prerequisite competencies.
2. **Motivation**: Real-world hook or game engaging learners.
3. **Lesson Presentation**: Clear step-by-step introduction of new learning competencies.
4. **Discussion**: Deep pedagogical explanation without summarizing or truncating story annexes.
5. **Activities**: Complete group activity instructions, rubrics, and guide questions.
6. **Assessment**: Individual slide per multiple-choice or identification question for formative assessment.
- **Deep Coverage Prompt**: Requests at least 25 slides and full lesson coverage; the response schema checks structure, not slide count or pedagogical quality.

### 3. Subject-Specific Prompt Directives
The teacher can select a subject; otherwise a keyword classifier supplies one. The generation prompt asks the text provider for subject-specific visual descriptions:
- **Science**: Process illustrations, cross-sections, and anatomical diagrams.
- **Mathematics**: Visual manipulatives (blocks, fraction pies) and large numerical headers.
- **English / Reading**: Contextual story scenes and high-contrast vocabulary keywords.
- **Social Studies / History**: Character profiles and illustrated Philippine maps.

### 4. Background pictures
- Following generation, eligible non-blank visual descriptions use individual requests with a shared concurrency cap of three across sessions.
- Reset, replacement and unmount cancel the owning loads; image tokens prevent stale results from replacing newer choices.
- The header reports picture progress and actionable failures; successful completion hides the status. The batch endpoint remains available for compatibility.
- **Find image** searches NASA, Wikimedia Commons or Pexels. **Use default image source** and **Regenerate with default source** follow `IMAGE_SOURCE`.
- **Generate with AI** opens Cloudflare AI in the same picker. Review the prompt and remove personal details. **Generate image** sends only the prompt and fixed 1024 × 576 dimensions to [FLUX.2 Klein 4B](https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/). Each submission uses shared account quota, including discarded previews. **Use this image** applies the preview and replaces the previous credit. The edited prompt stays out of the exported metadata.
- Only `POST /api/generate-image` with `source: "cloudflare"` invokes Cloudflare. Automatic generation, batch requests, retries and fallback never invoke it.
- PowerPoint keeps the original JPEG or PNG for each included image. When the originals exceed the upload budget, the browser sends smaller previews and restores the originals in the downloaded file. This can increase file size. Exporting uses no extra image quota.
- Cloudflare and selected Pexels images get more space on title slides and Classic content slides when the text still fits at the same font size. The preview and PowerPoint use the same layout.

### 5. Interactive Slide Editor
- **Normal** view: a thumbnail rail, the selected slide on a 16:9 stage and an always-editable settings panel.
- Edit titles and bullets directly on the slide (from 768 px wide) or in the panel; change the pedagogical part.
- Delete individual bullets or click `+ Add Bullet Point`.
- Delete, duplicate or move slides; `+ Add Slide` inserts after the selected slide. Remaining slides are renumbered.
- **Slide sorter** view: reorder by drag or move buttons, duplicate and delete.

### 6. Fullscreen Slideshow Modal
- Clean 16:9 viewport with responsive typography (titles up to 5xl, bullets up to 2xl).
- Keyboard shortcuts: `ArrowRight` / `Space` (Next), `ArrowLeft` (Previous), `Escape` (Exit).
- Jump-to-Slide dropdown menu.
- Mobile touch swipe navigation (tracks horizontal delta `> 60px`).

### 7. Server-Side PowerPoint (.pptx) & Markdown (.md) Exports
- **PowerPoint Export (`POST /api/download-pptx`)**:
  - Compiled server-side with `pptxgenjs` in 16:9 widescreen format.
  - Uses the lesson's look: Sayuna Classic (default), Chalkboard or Paper Notebook. The header Look picker changes preview and export together ([ADR 0023](docs/adr/0023-look-selection.md), [ADR 0024](docs/adr/0024-office-safe-look-fonts.md)).
  - Embeds base64 illustrations or renders placeholder boxes in the look's colours.
- **Curriculum Markdown Outline (`POST /api/download-markdown`)**:
  - Clean formatted Markdown outline ready for lesson archiving or syllabus planning.

---

## 4. Vercel Deployment Guide

Use a change branch and PR for the connected Vercel project. Configure the feature keys you need from `.env.example` in the Vercel project, plus production App Store settings: `APPSTORE_AUTH_ENABLED=true`, the matching `APPSTORE_SHARED_SECRET` and `APPSTORE_AUDIENCE`, and any required clock, lifetime or cookie overrides. Production rejects disabled App Store auth; the default cookie is host-only when `APPSTORE_COOKIE_DOMAIN` is omitted.

Wait for the `verify` CI job and the Vercel preview. Smoke-test the preview through the App Store handoff: upload or paste, generate, obtain an image, edit, and download both formats. Merge only after approval. Local tests, a build or an unauthenticated health request do not prove this browser flow. Making `verify` a required GitHub branch-protection check is still a separate owner action; see [docs/branch-protection.md](docs/branch-protection.md). CI also runs `verify-node24` (typecheck, tests and build on Node 24) and an advisory production dependency audit.

### Notes on Serverless Function Timeouts (`maxDuration`)

The route files currently set these `maxDuration` values; actual execution still depends on deployment settings and provider latency:

- `POST /api/generate` ➔ `maxDuration = 300`
- `POST /api/generate-image` ➔ `maxDuration = 120`
- `POST /api/generate-images` ➔ `maxDuration = 300`
- `POST /api/download-pptx` ➔ `maxDuration = 120`
- `POST /api/download-markdown` ➔ `maxDuration = 30`
- `POST /api/upload` ➔ `maxDuration = 60`
- `GET /api/health` ➔ `maxDuration = 30`
- `POST /api/nasa-images/search` ➔ `maxDuration = 30`
- `POST /api/nasa-images/select` ➔ `maxDuration = 45`
- `POST /api/commons-images/search` ➔ `maxDuration = 30`
- `POST /api/commons-images/select` ➔ `maxDuration = 30`
- `POST /api/pexels-images/search` ➔ `maxDuration = 30`
- `POST /api/pexels-images/select` ➔ `maxDuration = 30`
- `GET /api/session` ➔ `maxDuration = 10`

Route declarations are the single source; `vercel.json` has no `functions` override; `tests/architecture/routes-use-define-route.test.ts` checks both. Authenticated responses use no-store. Mutating JSON routes require application/json and reject browser-marked cross-site requests. Response headers set nosniff and strict-origin-when-cross-origin. Embedding-origin restrictions remain a product decision; see [ADR 0030](docs/adr/0030-input-hardening.md).


---

## 5. Tech Stack & Test Suite

### Technologies

- **Framework**: Next.js 14.2 (App Router, Server-side API Routes)
- **Language**: TypeScript 5
- **Styling**: Tailwind CSS
- **AI SDK**: Official `openai` SDK (Dual isolated instances)
- **Document Parsers**: `mammoth` (DOCX), `pdf-parse` (PDF)
- **Presentation Compiler**: `pptxgenjs` (Node.js Buffer export)
- **Icons**: `lucide-react`
- **Validation**: `zod`
- **Testing**: `vitest`, `@testing-library/react`, `jsdom`, `@vitejs/plugin-react`

### Test Suite

Run `npm test` for the current count. Tests cover route policy, configuration boundaries, deck image races, libraries, providers, exports and React components; `npm run lint` checks both `src/` and `tests/`. The CI `verify` job runs typecheck, lint, tests and a production build on Node 22 without provider credentials; `verify-node24` repeats typecheck, tests and the build on Node 24.

---

## 6. Credits & License

- **Developer**: JOHN M. NAVARRO
- **Product**: SAYUNA AI PRESENTATION MAKER
- **License**: MIT, see [LICENSE](LICENSE). Bundled fonts, images and npm packages keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
