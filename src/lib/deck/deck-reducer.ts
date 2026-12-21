import { DEFAULT_LESSON_FORMAT, type LessonFormat } from '@/lib/pedagogy';
import { continuationTitle } from './slide-split';
import { FAILED_IMAGE } from '@/lib/slide-image';
import type { DeckAction, DeckSlide, DeckState, ImageToken, SlideImage } from './types';

export const initialDeckState: DeckState = { presentation: null, slides: [], nextSlideId: 0 };

// The discussion-like part of each format, where a teacher's extra slide usually belongs.
const NEW_SLIDE_PART: Record<LessonFormat, string> = { Standard: 'Discussion', "4A's": 'Analysis', '5E': 'Explain' };

const NEW_SLIDE = {
  title: 'New Slide Topic',
  contentPoints: ['Key takeaway for learners', 'Guided classroom discussion question'],
  visualDescription: 'Philippine classroom illustration showing interactive group discussion',
};

function renumberSlides(slides: DeckSlide[]): DeckSlide[] {
  return slides.map((slide, index) => slide.content.slideNumber === index + 1
    ? slide
    : { ...slide, content: { ...slide.content, slideNumber: index + 1 } });
}

function updateSlide(state: DeckState, slideId: number, update: (slide: DeckSlide) => DeckSlide): DeckState {
  if (!state.slides.some((slide) => slide.id === slideId)) return state;
  return { ...state, slides: state.slides.map((slide) => (slide.id === slideId ? update(slide) : slide)) };
}

function updateContent(state: DeckState, slideId: number, update: (content: DeckSlide['content']) => Partial<DeckSlide['content']>) {
  return updateSlide(state, slideId, (slide) => ({ ...slide, content: { ...slide.content, ...update(slide.content) } }));
}

function updateImage(state: DeckState, slideId: number, update: (image: SlideImage) => SlideImage) {
  return updateSlide(state, slideId, (slide) => ({ ...slide, image: update(slide.image) }));
}

// A result only lands if no newer Image intent has bumped the Slide's version since the request.
function resolveImage(state: DeckState, token: ImageToken, update: (image: SlideImage) => SlideImage) {
  const slide = state.slides.find((s) => s.id === token.slideId);
  if (!slide || slide.image.version !== token.version) return state;
  return updateImage(state, token.slideId, update);
}

export function deckReducer(state: DeckState, action: DeckAction): DeckState {
  switch (action.type) {
    case 'presentationLoaded': {
      const { slides, ...presentation } = action.presentation;
      return {
        presentation,
        slides: slides.map(({ imageMetadata, ...content }, index) => ({
          id: state.nextSlideId + index,
          content,
          image: { status: 'none', version: 0, ...(imageMetadata ? { metadata: imageMetadata } : {}) },
        })),
        nextSlideId: state.nextSlideId + slides.length,
      };
    }
    case 'reset':
      return { ...initialDeckState, nextSlideId: state.nextSlideId };
    case 'partUpdated':
      return updateContent(state, action.slideId, () => ({ part: action.part }));
    case 'titleUpdated':
      return updateContent(state, action.slideId, () => ({ title: action.title }));
    case 'bulletUpdated':
      return updateContent(state, action.slideId, ({ contentPoints }) => ({
        contentPoints: contentPoints.map((point, i) => (i === action.bulletIndex ? action.text : point)),
      }));
    case 'bulletAdded':
      return updateContent(state, action.slideId, ({ contentPoints }) => ({
        contentPoints: [...contentPoints, 'New primary discussion point'],
      }));
    case 'bulletInserted':
      return updateContent(state, action.slideId, ({ contentPoints }) => {
        const insertIndex = Math.max(0, Math.min(action.afterIndex + 1, contentPoints.length));
        return { contentPoints: [...contentPoints.slice(0, insertIndex), '', ...contentPoints.slice(insertIndex)] };
      });
    case 'bulletDeleted':
      return updateContent(state, action.slideId, ({ contentPoints }) => ({
        contentPoints: contentPoints.filter((_, i) => i !== action.bulletIndex),
      }));
    case 'slideAdded': {
      if (!state.presentation) return state;
      const slide: DeckSlide = {
        id: state.nextSlideId,
        content: { slideNumber: state.slides.length + 1, ...NEW_SLIDE, part: NEW_SLIDE_PART[state.presentation?.lessonFormat ?? DEFAULT_LESSON_FORMAT], contentPoints: [...NEW_SLIDE.contentPoints] },
        image: { status: 'none', version: 0 },
      };
      const afterIndex = state.slides.findIndex((slide) => slide.id === action.afterSlideId);
      const insertIndex = afterIndex === -1 ? state.slides.length : afterIndex + 1;
      const slides = [...state.slides];
      slides.splice(insertIndex, 0, slide);
      return { ...state, slides: renumberSlides(slides), nextSlideId: state.nextSlideId + 1 };
    }
    case 'slideMoved': {
      const fromIndex = state.slides.findIndex((slide) => slide.id === action.slideId);
      if (fromIndex === -1) return state;
      const toIndex = Math.max(0, Math.min(action.toIndex, state.slides.length - 1));
      if (fromIndex === toIndex) return state;
      const slides = [...state.slides];
      const [slide] = slides.splice(fromIndex, 1);
      slides.splice(toIndex, 0, slide);
      return { ...state, slides: renumberSlides(slides) };
    }
    case 'slideDuplicated': {
      const index = state.slides.findIndex((slide) => slide.id === action.slideId);
      if (index === -1) return state;
      const original = state.slides[index];
      const duplicate: DeckSlide = {
        id: state.nextSlideId,
        content: { ...original.content, contentPoints: [...original.content.contentPoints] },
        image: {
          status: original.image.data ? 'ready' : 'none',
          ...(original.image.data !== undefined ? { data: original.image.data } : {}),
          ...(original.image.metadata ? { metadata: { ...original.image.metadata } } : {}),
          version: 0,
        },
      };
      const slides = [...state.slides];
      slides.splice(index + 1, 0, duplicate);
      return { ...state, slides: renumberSlides(slides), nextSlideId: state.nextSlideId + 1 };
    }
    case 'slideSplit': {
      const index = state.slides.findIndex((slide) => slide.id === action.slideId);
      if (index === -1) return state;
      const original = state.slides[index];
      const { contentPoints } = original.content;
      const { atBulletIndex } = action;
      if (!Number.isInteger(atBulletIndex) || atBulletIndex < 1 || atBulletIndex >= contentPoints.length) return state;
      const continuation: DeckSlide = {
        id: state.nextSlideId,
        content: {
          ...original.content, title: continuationTitle(original.content.title),
          contentPoints: contentPoints.slice(atBulletIndex), visualDescription: '',
        },
        image: { status: 'none', version: 0 },
      };
      const slides = [...state.slides];
      slides.splice(index, 1,
        { ...original, content: { ...original.content, contentPoints: contentPoints.slice(0, atBulletIndex) } },
        continuation);
      return { ...state, slides: renumberSlides(slides), nextSlideId: state.nextSlideId + 1 };
    }
    case 'slideDeleted': {
      if (!state.slides.some((slide) => slide.id === action.slideId)) return state;
      const slides = state.slides
        .filter((slide) => slide.id !== action.slideId)
        .map((slide, index) => ({ ...slide, content: { ...slide.content, slideNumber: index + 1 } }));
      return { ...state, slides };
    }
    case 'batchImagesResolved':
      return action.tokens.reduce((next, token, index) => {
        const data = action.images[index];
        if (data === undefined) return next;
        return resolveImage(next, token, (image) => (data === FAILED_IMAGE
          ? { ...image, status: image.data ? 'ready' : 'failed' }
          : { ...image, status: 'ready', data }));
      }, state);
    case 'regenerationStarted':
      return updateImage(state, action.slideId, (image) => ({
        ...image, status: 'pending', version: image.version + 1, error: undefined,
      }));
    case 'regenerationResolved':
      return resolveImage(state, action.token, (image) => ({
        ...image, status: 'ready', data: action.base64, metadata: undefined, error: undefined,
      }));
    case 'regenerationFailed':
      return resolveImage(state, action.token, (image) => ({
        ...image, status: image.data ? 'ready' : 'failed', error: action.error,
      }));
    case 'libraryImageSelected':
      return updateSlide(state, action.slideId, (slide) => ({
        ...slide,
        // A split continuation has no visual slot until the teacher chooses an image.
        content: slide.content.visualDescription.trim() ? slide.content : {
          ...slide.content, visualDescription: action.metadata.title?.trim() || slide.content.title.trim() || 'Slide illustration',
        },
        image: {
          status: 'ready',
          data: `data:${action.metadata.mimeType};base64,${action.base64}`,
          metadata: action.metadata,
          version: slide.image.version + 1,
        },
      }));
  }
}
