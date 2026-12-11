export interface FrameConstantItem {
  id: string;
  code: string;
  name: string;
  imageUrl: string;
  image: string; // alias for image / imageUrl
  dimensions: string;
  description: string;
  suitableFor: string;
  variants: string;
  hasRealPhotos: boolean;
  images: Array<{
    id?: string;
    name: string;
    url: string;
    colorHex?: string;
    tag?: string;
  }>;
}

export const FRAMES: FrameConstantItem[] = [];

export const EXACT_FRAME_PATHS: Record<string, string> = {};

export function getFrameImageSrc(urlOrCode: string): string {
  if (!urlOrCode) return '';
  const trimmed = urlOrCode.trim();
  if (EXACT_FRAME_PATHS[trimmed]) {
    return encodeURI(EXACT_FRAME_PATHS[trimmed]);
  }
  const upper = trimmed.toUpperCase();
  if (EXACT_FRAME_PATHS[upper]) {
    return encodeURI(EXACT_FRAME_PATHS[upper]);
  }
  return encodeURI(urlOrCode);
}

export function getExactFrameSrc(code: string, fallbackUrl?: string): string {
  if (code && EXACT_FRAME_PATHS[code.trim()]) {
    return encodeURI(EXACT_FRAME_PATHS[code.trim()]);
  }
  if (code && EXACT_FRAME_PATHS[code.trim().toUpperCase()]) {
    return encodeURI(EXACT_FRAME_PATHS[code.trim().toUpperCase()]);
  }
  if (fallbackUrl) {
    return encodeURI(fallbackUrl);
  }
  return '';
}

export default FRAMES;
