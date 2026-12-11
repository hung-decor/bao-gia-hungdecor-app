import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { 
  InEpMikaPriceRow, 
  DongKhungPriceRow, 
  Anh4KPriceRow, 
  FrameSpecItem, 
  B2BShopInfo,
  RealGalleryPhoto 
} from '../types';
import {
  inEpMikaPricingData as defaultInEpMika,
  goLuaDongKhungData as defaultGoLua,
  mikaPhoThongData as defaultMikaPhoThong,
  hdGuongSieuBongKhungData as defaultHdGuong,
  anh4KPricingData as defaultAnh4K,
  b2bShopInfo2026 as defaultShopInfo
} from '../data/tiemIn194Pricing2026';
import {
  FullPricingState,
  defaultTabLabels,
  defaultColumnLabels,
  defaultMaterialColumnKeys,
  getAllMaterialTabs,
  getMaterialColumns,
  fetchPricingFromFirestore,
  savePricingToFirestore,
  fetchFreelancePricingFromFirestore,
  saveFreelancePricingToFirestore,
  generateDefaultFreelancePricing,
  KHACH_LE_PRICING_VERSION,
  sanitizePricingState,
  fetchFramesFromFirestore,
  saveFramesToFirestore,
  deleteFrameFromFirestore,
  isLegacy194Frame,
  isLegacy194ImageUrl,
  stripLegacyFrameImages,
  migrateAndEnsureMikaFrames,
  purgeLegacy194FramesFromFirestoreAndStorage,
  fetchRealPhotosFromFirestore,
  saveRealPhotosToFirestore,
  fetchShopInfoFromFirestore,
  saveShopInfoToFirestore,
  seedAllDataToFirestore,
  uploadFrameImageToStorage,
  fetchAdminPasswordFromFirestore,
  saveAdminPasswordToFirestore,
  saveCatalogToFirestore
} from '../firebase/dataService';
import { PricingMode, getPricingMode } from '../hooks/usePriceMultiplier';
import { auth } from '../firebase/config';

export type { PricingMode };

export const PRICING_CACHE_KEYS: Record<PricingMode, string> = {
  studio: 'pricing_cache_studio',
  freelance: 'pricing_cache_freelance',
  retail: 'pricing_cache_retail',
};

export const FRAMES_CACHE_KEY = 'hung_decor_frames_cache';
export const REAL_PHOTOS_CACHE_KEY = 'hung_decor_real_photos_cache';
export const MEDIA_CACHE_VERSION = '2026_HUNG_DECOR_MEDIA_CLEAN_V2';

export interface AppDataContextType {
  // Active client pricing mode (read synchronously from ?mode= before first render)
  pricingMode: PricingMode;
  isPricingLoading: boolean;
  isPricingReady: boolean;
  pricingLoadError: string | null;

  // Active pricing depending on client mode
  pricing: FullPricingState;
  
  // Explicit dual pricing states
  studioPricing: FullPricingState;
  freelancePricing: FullPricingState;
  
  setStudioPricing: React.Dispatch<React.SetStateAction<FullPricingState>>;
  setFreelancePricing: React.Dispatch<React.SetStateAction<FullPricingState>>;
  setPricing: React.Dispatch<React.SetStateAction<FullPricingState>>;
  
  saveStudioPricing: (newPricing?: FullPricingState) => Promise<boolean>;
  saveFreelancePricing: (newPricing?: FullPricingState) => Promise<boolean>;
  savePricing: (newPricing?: FullPricingState) => Promise<boolean>; // Compatibility alias for saveStudioPricing
  saveAllPricing: (newStudio?: FullPricingState, newFreelance?: FullPricingState) => Promise<boolean>;
  deleteMaterialColumn: (materialTabId: string, colKey: string) => void;
  addMaterialColumn: (materialTabId: string, colKey: string) => void;
  
  // Frames
  frames: FrameSpecItem[];
  isFramesLoading: boolean;
  setFrames: React.Dispatch<React.SetStateAction<FrameSpecItem[]>>;
  saveFrames: (newFrames?: FrameSpecItem[]) => Promise<boolean>;
  addFrame: (newFrame: FrameSpecItem) => Promise<boolean>;
  updateFrame: (index: number, updatedFrame: FrameSpecItem) => Promise<boolean>;
  deleteFrame: (idOrIndex: string | number) => void;
  deleteFrameNote: (frameIdOrIndex: string | number, noteIdx: number) => void;
  uploadFrameImage: (file: File, frameCode: string) => Promise<string>;

  // Shop Info
  shopInfo: B2BShopInfo;
  setShopInfo: React.Dispatch<React.SetStateAction<B2BShopInfo>>;
  saveShopInfo: (newShopInfo?: B2BShopInfo) => Promise<boolean>;

  // Security / Admin Password
  adminPassword: string;
  changeAdminPassword: (newPassword: string) => Promise<boolean>;

  // Real Photos
  realPhotos: RealGalleryPhoto[];
  isRealPhotosLoading: boolean;
  setRealPhotos: React.Dispatch<React.SetStateAction<RealGalleryPhoto[]>>;
  saveRealPhotos: (newPhotos?: RealGalleryPhoto[]) => Promise<boolean>;

  // Meta status
  isLoading: boolean;
  isSaving: boolean;
  dataSource: 'firestore' | 'default';
  lastUpdated: string | null;
  seedInitialData: () => Promise<boolean>;
  reloadFromFirestore: () => Promise<void>;
}

const initialShopInfo: B2BShopInfo = {
  ...defaultShopInfo,
  name: 'Hùng Decor',
  subTitle: 'Xưởng In Lab & Gia Công Khung Ảnh B2B Cho Studio & Thợ Ảnh',
};

const initialPricing: FullPricingState = {
  inEpMika: defaultInEpMika,
  goLua: defaultGoLua,
  mikaPhoThong: defaultMikaPhoThong,
  hdGuong: defaultHdGuong,
  anh4K: defaultAnh4K,
  tabLabels: defaultTabLabels,
  columnLabels: defaultColumnLabels,
  materialColumnsMap: defaultMaterialColumnKeys,
  materialColumnKeys: defaultMaterialColumnKeys,
};

/**
 * Empty pricing shell with ZERO Studio price numbers.
 * Used as the initial state for freelance/retail modes when no mode-specific cache exists,
 * making it impossible to accidentally render Studio wholesale prices while Firestore loads.
 */
const createEmptyRetailPricingShell = (): FullPricingState => ({
  inEpMika: [],
  goLua: [],
  mikaPhoThong: [],
  hdGuong: [],
  anh4K: [],
  tabLabels: defaultTabLabels,
  columnLabels: defaultColumnLabels,
  materialColumnsMap: defaultMaterialColumnKeys,
  materialColumnKeys: defaultMaterialColumnKeys,
  deletedTabIds: ['hd-guong-sieu-bong', 'anh-4k', 'go-lua'],
  customTabs: [],
  isRetail: true,
});

const normalizeFramesList = (list: FrameSpecItem[]): FrameSpecItem[] => {
  if (!list || list.length === 0) return [];
  const normalized = migrateAndEnsureMikaFrames(list);

  return normalized.map((f, idx) => {
    const cleaned = stripLegacyFrameImages(f);
    return {
      ...cleaned,
      displayOrder: typeof cleaned.displayOrder === 'number' ? cleaned.displayOrder : idx,
      id: cleaned.id || `frame_${cleaned.code ? cleaned.code.replace(/\s+/g, '_').toLowerCase() : idx}`,
      images: (cleaned.images || []).map((img, i) => ({
        ...img,
        id: img.id || `img_${idx}_${i}`
      })),
      notes: (cleaned.notes || []).map((n: any, i: number) => ({
        id: n?.id || `note_${idx}_${i}`,
        text: typeof n === 'string' ? n : n?.text || ''
      }))
    };
  });
};

const readFramesCache = (): FrameSpecItem[] | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FRAMES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== MEDIA_CACHE_VERSION ||
      !Array.isArray(parsed.data) ||
      parsed.data.length === 0
    ) {
      return null;
    }
    const normalized = normalizeFramesList(parsed.data);
    return normalized.length > 0 ? normalized : null;
  } catch {
    return null;
  }
};

const writeFramesCache = (list: FrameSpecItem[]): void => {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = normalizeFramesList(list);
    if (cleaned.length === 0) {
      localStorage.removeItem(FRAMES_CACHE_KEY);
      return;
    }
    localStorage.setItem(
      FRAMES_CACHE_KEY,
      JSON.stringify({
        version: MEDIA_CACHE_VERSION,
        cachedAt: new Date().toISOString(),
        data: cleaned,
      })
    );
  } catch (e) {
    console.warn(`Could not save ${FRAMES_CACHE_KEY} to localStorage:`, e);
  }
};

const readRealPhotosCache = (): RealGalleryPhoto[] | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(REAL_PHOTOS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== MEDIA_CACHE_VERSION ||
      !Array.isArray(parsed.data)
    ) {
      return null;
    }
    return parsed.data.filter((p: RealGalleryPhoto) => p && !isLegacy194ImageUrl(p.url));
  } catch {
    return null;
  }
};

const writeRealPhotosCache = (list: RealGalleryPhoto[]): void => {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = (list || []).filter((p) => p && !isLegacy194ImageUrl(p.url));
    localStorage.setItem(
      REAL_PHOTOS_CACHE_KEY,
      JSON.stringify({
        version: MEDIA_CACHE_VERSION,
        cachedAt: new Date().toISOString(),
        data: cleaned,
      })
    );
  } catch (e) {
    console.warn(`Could not save ${REAL_PHOTOS_CACHE_KEY} to localStorage:`, e);
  }
};

const AppDataContext = createContext<AppDataContextType | undefined>(undefined);

export const CACHE_VERSION = '2026_HUNG_DECOR_TTM_TTC_V11';

const readModePricingCache = (mode: PricingMode): FullPricingState | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PRICING_CACHE_KEYS[mode]);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const isWrapped = parsed && typeof parsed === 'object' && 'data' in parsed;
    const payload = isWrapped ? parsed.data : parsed;
    if (!payload || !Array.isArray(payload.mikaPhoThong) || !Array.isArray(payload.inEpMika)) {
      return null;
    }
    if (mode !== 'studio' && isWrapped && parsed.version && parsed.version !== KHACH_LE_PRICING_VERSION) {
      return null;
    }
    return sanitizePricingState(payload, mode !== 'studio');
  } catch {
    return null;
  }
};

const writeModePricingCache = (mode: PricingMode, data: FullPricingState): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      PRICING_CACHE_KEYS[mode],
      JSON.stringify({
        version: mode === 'studio' ? CACHE_VERSION : KHACH_LE_PRICING_VERSION,
        cachedAt: new Date().toISOString(),
        data,
      })
    );
  } catch (e) {
    console.warn(`Could not save ${PRICING_CACHE_KEYS[mode]} to localStorage:`, e);
  }
};

export const AppDataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // 1. Read ?mode= synchronously inside useState initializer BEFORE the first render
  const [pricingMode, setPricingMode] = useState<PricingMode>(() => {
    if (typeof window === 'undefined') return 'studio';
    const rawMode = new URLSearchParams(window.location.search).get('mode')?.toLowerCase().trim();
    if (rawMode === 'retail' || rawMode === 'khachle') return 'retail';
    if (rawMode === 'freelance' || rawMode === 'baogia' || rawMode === 'dichvu') return 'freelance';
    if (rawMode === 'studio') return 'studio';
    return getPricingMode();
  });

  // 2. Initialize each mode strictly from its own dedicated localStorage cache key (never fallback freelance/retail to Studio!)
  const [studioPricing, setStudioPricing] = useState<FullPricingState>(() => {
    return readModePricingCache('studio') || initialPricing;
  });
  const [freelancePricing, setFreelancePricing] = useState<FullPricingState>(() => {
    return readModePricingCache('freelance') || createEmptyRetailPricingShell();
  });
  const [retailPricing, setRetailPricing] = useState<FullPricingState>(() => {
    return readModePricingCache('retail') || createEmptyRetailPricingShell();
  });

  const [studioPricingReady, setStudioPricingReady] = useState<boolean>(() => {
    return readModePricingCache('studio') !== null;
  });
  const [freelancePricingReady, setFreelancePricingReady] = useState<boolean>(() => {
    return readModePricingCache('freelance') !== null;
  });
  const [retailPricingReady, setRetailPricingReady] = useState<boolean>(() => {
    return readModePricingCache('retail') !== null;
  });

  const [frames, setFrames] = useState<FrameSpecItem[]>(() => readFramesCache() ?? []);
  const [isFramesLoading, setIsFramesLoading] = useState<boolean>(() => readFramesCache() === null);
  const [realPhotos, setRealPhotos] = useState<RealGalleryPhoto[]>(() => readRealPhotosCache() ?? []);
  const [isRealPhotosLoading, setIsRealPhotosLoading] = useState<boolean>(() => readRealPhotosCache() === null);
  const [shopInfo, setShopInfo] = useState<B2BShopInfo>(initialShopInfo);
  const [adminPassword, setAdminPassword] = useState<string>('123456');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPricingLoading, setIsPricingLoading] = useState<boolean>(true);
  const [pricingLoadError, setPricingLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [dataSource, setDataSource] = useState<'firestore' | 'default'>('default');
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // Keep pricingMode synchronized on browser navigation (popstate / hashchange)
  useEffect(() => {
    const syncMode = () => {
      setPricingMode(getPricingMode());
    };
    window.addEventListener('popstate', syncMode);
    window.addEventListener('hashchange', syncMode);
    return () => {
      window.removeEventListener('popstate', syncMode);
      window.removeEventListener('hashchange', syncMode);
    };
  }, []);

  const loadData = async () => {
    const activeMode = getPricingMode();
    setPricingMode(activeMode);
    setIsLoading(true);
    setIsPricingLoading(true);
    if (readFramesCache() === null) setIsFramesLoading(true);
    if (readRealPhotosCache() === null) setIsRealPhotosLoading(true);
    setPricingLoadError(null);

    try {
      if (typeof window !== 'undefined') {
        const localVersion = localStorage.getItem('HUNG_DECOR_CACHE_VERSION');
        if (localVersion !== CACHE_VERSION) {
          localStorage.setItem('HUNG_DECOR_CACHE_VERSION', CACHE_VERSION);
        }
        // Purge any stale legacy localStorage keys containing old 194 static frame URLs
        ['hung_decor_frames', 'hung_decor_custom_frames', 'hung_decor_real_photos'].forEach((legacyKey) => {
          const val = localStorage.getItem(legacyKey);
          if (val && val.includes('/images/frames/')) {
            localStorage.removeItem(legacyKey);
          }
        });
      }

      // Khởi động chỉ ĐỌC (Pure Read-Only) - TUYỆT ĐỐI không gọi setDoc/updateDoc/deleteDoc khi khách xem bảng giá
      let hasFirestoreData = false;

      // Launch all read-only Firestore requests in parallel, but resolve pricing independently
      // so the pricing table never waits for heavy base64 frames / real photos collections.
      const studioPromise = fetchPricingFromFirestore().then((pricingResult) => {
        if (pricingResult && pricingResult.data) {
          const loadedStudio = sanitizePricingState(pricingResult.data, false);
          setStudioPricing(loadedStudio);
          setStudioPricingReady(true);
          writeModePricingCache('studio', loadedStudio);
          hasFirestoreData = true;
          if (pricingResult.updatedAt) setLastUpdated(pricingResult.updatedAt);
          if (activeMode === 'studio') {
            setIsPricingLoading(false);
          }
          return { data: loadedStudio, fromFirestore: true };
        }

        const studioCache = readModePricingCache('studio');
        if (studioCache) {
          setStudioPricing(studioCache);
          setStudioPricingReady(true);
          hasFirestoreData = true;
          if (activeMode === 'studio') {
            setIsPricingLoading(false);
          }
          return { data: studioCache, fromFirestore: true };
        }

        setStudioPricing(initialPricing);
        setStudioPricingReady(true);
        if (activeMode === 'studio') {
          setIsPricingLoading(false);
        }
        return { data: initialPricing, fromFirestore: false };
      });

      const freelancePromise = fetchFreelancePricingFromFirestore().then((freelanceResult) => {
        if (freelanceResult && freelanceResult.data) {
          const resolvedFreelance = sanitizePricingState(freelanceResult.data, true);
          setFreelancePricing(resolvedFreelance);
          setRetailPricing(resolvedFreelance);
          setFreelancePricingReady(true);
          setRetailPricingReady(true);
          hasFirestoreData = true;
          if (freelanceResult.updatedAt) setLastUpdated(freelanceResult.updatedAt);

          // Store in mode-specific cache key (strictly using freelance Firestore data, never Studio data)
          if (activeMode === 'freelance') {
            writeModePricingCache('freelance', resolvedFreelance);
          } else if (activeMode === 'retail') {
            writeModePricingCache('retail', resolvedFreelance);
          } else {
            writeModePricingCache('freelance', resolvedFreelance);
            writeModePricingCache('retail', resolvedFreelance);
          }

          if (activeMode !== 'studio') {
            setIsPricingLoading(false);
          }
          return { data: resolvedFreelance, fromFirestore: true };
        }

        // Firestore returned null for freelance_pricing:
        // NEVER fall back to Studio default pricing when in freelance or retail mode!
        const freelanceCache = readModePricingCache('freelance');
        if (freelanceCache) {
          setFreelancePricing(freelanceCache);
          setFreelancePricingReady(true);
        } else if (activeMode === 'freelance') {
          setFreelancePricing(createEmptyRetailPricingShell());
          setFreelancePricingReady(false);
          setPricingLoadError('Không thể tải bảng giá từ máy chủ. Vui lòng thử tải lại.');
        }

        const retailCache = readModePricingCache('retail');
        if (retailCache) {
          setRetailPricing(retailCache);
          setRetailPricingReady(true);
        } else if (activeMode === 'retail') {
          setRetailPricing(createEmptyRetailPricingShell());
          setRetailPricingReady(false);
          setPricingLoadError('Không thể tải bảng giá từ máy chủ. Vui lòng thử tải lại.');
        }

        if (activeMode !== 'studio') {
          setIsPricingLoading(false);
        }
        return { data: null as FullPricingState | null, fromFirestore: false };
      });

      const framesPromise = fetchFramesFromFirestore().then((framesResult) => {
        if (framesResult && Array.isArray(framesResult.frames)) {
          const cleanedFrames = normalizeFramesList(framesResult.frames);
          setFrames(cleanedFrames);
          writeFramesCache(cleanedFrames);
          if (cleanedFrames.length > 0) {
            hasFirestoreData = true;
          }
          if (framesResult.updatedAt && !lastUpdated) setLastUpdated(framesResult.updatedAt);
        } else {
          const cached = readFramesCache();
          setFrames(cached ?? []);
        }
        setIsFramesLoading(false);
        return framesResult;
      });
      const shopPromise = fetchShopInfoFromFirestore();
      const pwdPromise = fetchAdminPasswordFromFirestore();
      const realPhotosPromise = fetchRealPhotosFromFirestore().then((realPhotosResult) => {
        if (realPhotosResult && Array.isArray(realPhotosResult.realPhotos)) {
          const cleanedPhotos = realPhotosResult.realPhotos.filter(
            (p) => p && !isLegacy194ImageUrl(p.url)
          );
          setRealPhotos(cleanedPhotos);
          writeRealPhotosCache(cleanedPhotos);
          hasFirestoreData = true;
        } else {
          const cached = readRealPhotosCache();
          setRealPhotos(cached ?? []);
        }
        setIsRealPhotosLoading(false);
        return realPhotosResult;
      });

      const [studioOutcome, freelanceOutcome] = await Promise.all([
        studioPromise,
        freelancePromise,
      ]);

      // Sync column structure (keys only, never Studio prices) when both loaded
      if (freelanceOutcome.data && studioOutcome.data?.materialColumnsMap) {
        const syncedFreelance: FullPricingState = {
          ...freelanceOutcome.data,
          materialColumnsMap: studioOutcome.data.materialColumnsMap,
          materialColumnKeys: studioOutcome.data.materialColumnsMap,
        };
        setFreelancePricing(syncedFreelance);
        setRetailPricing(syncedFreelance);
        if (activeMode === 'freelance') {
          writeModePricingCache('freelance', syncedFreelance);
        } else if (activeMode === 'retail') {
          writeModePricingCache('retail', syncedFreelance);
        } else {
          writeModePricingCache('freelance', syncedFreelance);
          writeModePricingCache('retail', syncedFreelance);
        }
      } else if (!freelanceOutcome.data && activeMode === 'studio' && !readModePricingCache('freelance')) {
        // Admin viewing from Studio mode only (never exposed to freelance/retail public links)
        setFreelancePricing(generateDefaultFreelancePricing(studioOutcome.data));
      }

      setIsPricingLoading(false);

      const [, shopResult, pwdResult] = await Promise.all([
        framesPromise,
        shopPromise,
        pwdPromise,
        realPhotosPromise,
      ]);

      if (pwdResult) {
        setAdminPassword(pwdResult);
      }

      if (shopResult) {
        setShopInfo({
          ...shopResult,
          zaloTho: '0985600073',
          hotlineTech: shopResult.hotlineTech === '0967827194' ? '0985600073' : (shopResult.hotlineTech || '0985600073')
        });
      }

      setDataSource(hasFirestoreData ? 'firestore' : 'default');
    } catch (err) {
      console.warn('Failed to load Firestore data', err);
      if (activeMode !== 'studio' && !readModePricingCache(activeMode)) {
        setPricingLoadError('Không thể tải bảng giá từ máy chủ. Vui lòng thử tải lại.');
      }
      setDataSource('default');
    } finally {
      setIsPricingLoading(false);
      setIsFramesLoading(false);
      setIsRealPhotosLoading(false);
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveStudioPricing = async (newPricing?: FullPricingState): Promise<boolean> => {
    setIsSaving(true);
    const toSave = newPricing || studioPricing;
    try {
      await Promise.all([
        savePricingToFirestore(toSave),
        saveCatalogToFirestore(toSave, freelancePricing)
      ]);
      setStudioPricing(toSave);
      setStudioPricingReady(true);
      writeModePricingCache('studio', toSave);
      setDataSource('firestore');
      setLastUpdated(new Date().toISOString());
      return true;
    } catch (e) {
      console.error('Save studio pricing failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveFreelancePricing = async (newPricing?: FullPricingState): Promise<boolean> => {
    setIsSaving(true);
    const toSave = newPricing || freelancePricing;
    try {
      await Promise.all([
        saveFreelancePricingToFirestore(toSave),
        saveCatalogToFirestore(studioPricing, toSave)
      ]);
      setFreelancePricing(toSave);
      setRetailPricing(toSave);
      setFreelancePricingReady(true);
      setRetailPricingReady(true);
      writeModePricingCache('freelance', toSave);
      writeModePricingCache('retail', toSave);
      setDataSource('firestore');
      setLastUpdated(new Date().toISOString());
      return true;
    } catch (e) {
      console.error('Save freelance pricing failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAllPricing = async (newStudio?: FullPricingState, newFreelance?: FullPricingState): Promise<boolean> => {
    setIsSaving(true);
    const studioSave = newStudio || studioPricing;
    const freelanceSave = newFreelance || freelancePricing;
    try {
      await Promise.all([
        savePricingToFirestore(studioSave),
        saveFreelancePricingToFirestore(freelanceSave),
        saveCatalogToFirestore(studioSave, freelanceSave)
      ]);
      setStudioPricing(studioSave);
      setFreelancePricing(freelanceSave);
      setRetailPricing(freelanceSave);
      setStudioPricingReady(true);
      setFreelancePricingReady(true);
      setRetailPricingReady(true);
      writeModePricingCache('studio', studioSave);
      writeModePricingCache('freelance', freelanceSave);
      writeModePricingCache('retail', freelanceSave);
      setDataSource('firestore');
      setLastUpdated(new Date().toISOString());
      return true;
    } catch (e) {
      console.error('Save all pricing failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveFrames = async (newFrames?: FrameSpecItem[]): Promise<boolean> => {
    setIsSaving(true);
    const raw = newFrames || frames;
    const toSave = raw.map((f, idx) => ({
      ...f,
      displayOrder: f.displayOrder ?? idx
    })).sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));

    try {
      await saveFramesToFirestore(toSave);
      setFrames(toSave);
      writeFramesCache(toSave);
      setDataSource('firestore');
      setLastUpdated(new Date().toISOString());
      return true;
    } catch (e) {
      console.error('Save frames failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddFrame = async (newFrame: FrameSpecItem): Promise<boolean> => {
    const updated = [newFrame, ...frames];
    return handleSaveFrames(updated);
  };

  const handleUpdateFrame = async (index: number, updatedFrame: FrameSpecItem): Promise<boolean> => {
    const updated = [...frames];
    updated[index] = updatedFrame;
    return handleSaveFrames(updated);
  };

  const deleteFrame = (idOrIndex: string | number) => {
    setFrames(prev => {
      let deletedFrameId: string | undefined = undefined;
      const newFrames = prev.filter((item, idx) => {
        if (typeof idOrIndex === 'number' && idx === idOrIndex) {
          deletedFrameId = item.id;
          return false;
        }
        if (item.id === idOrIndex || item.code === idOrIndex || String(idx) === String(idOrIndex)) {
          deletedFrameId = item.id;
          return false;
        }
        return true;
      });

      const reordered = newFrames.map((f, idx) => ({ ...f, displayOrder: idx }));
      writeFramesCache(reordered);

      if (deletedFrameId && auth?.currentUser) {
        deleteFrameFromFirestore(deletedFrameId).catch(err => {
          console.warn('Could not delete frame doc from Firestore:', err);
        });
      }

      if (auth?.currentUser) {
        saveFramesToFirestore(reordered).catch(err => {
          console.warn('Could not auto-save updated frames to Firestore:', err);
        });
      }

      return reordered;
    });
  };

  const deleteFrameNote = (frameIdOrIndex: string | number, noteIdx: number) => {
    setFrames(prev => {
      let targetIdx = -1;
      if (typeof frameIdOrIndex === 'number') {
        targetIdx = frameIdOrIndex;
      } else {
        targetIdx = prev.findIndex((item, idx) =>
          item.id === frameIdOrIndex || item.code === frameIdOrIndex || String(idx) === String(frameIdOrIndex)
        );
      }

      if (targetIdx === -1 || !prev[targetIdx]) {
        return prev;
      }

      const newFrames = [...prev];
      const targetFrame = { ...newFrames[targetIdx] };
      const currentNotes = [...(targetFrame.notes || [])];
      currentNotes.splice(noteIdx, 1);
      targetFrame.notes = currentNotes;
      newFrames[targetIdx] = targetFrame;
      writeFramesCache(newFrames);
      
      // Persist updated notes to Firestore if authenticated
      if (auth?.currentUser) {
        saveFramesToFirestore(newFrames).catch(err => {
          console.warn('Could not auto-save deleted note to Firestore:', err);
        });
      }
      return [...newFrames];
    });
  };

  const deleteMaterialColumn = (materialTabId: string, colKey: string) => {
    const applyDelete = (prev: FullPricingState): FullPricingState => {
      const allTabs = getAllMaterialTabs(prev);
      const currentMatCols: Record<string, string[]> = {
        ...(prev.materialColumnsMap || prev.materialColumnKeys || {})
      };

      allTabs.forEach(t => {
        if (!currentMatCols[t.id]) {
          currentMatCols[t.id] = [...getMaterialColumns(prev, t.id)];
        } else {
          currentMatCols[t.id] = [...currentMatCols[t.id]];
        }
      });

      const currentList = currentMatCols[materialTabId] || getMaterialColumns(prev, materialTabId);
      currentMatCols[materialTabId] = currentList.filter(k => k !== colKey);

      return {
        ...prev,
        materialColumnKeys: currentMatCols,
        materialColumnsMap: currentMatCols,
      };
    };

    setStudioPricing(prevStudio => {
      const updatedStudio = applyDelete(prevStudio);
      
      setFreelancePricing(prevFreelance => {
        const updatedFreelance = applyDelete(prevFreelance);

        // 1. Instantly write to localStorage so F5 reload retains the deletion immediately
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('hung_decor_custom_pricing', JSON.stringify(updatedStudio));
            localStorage.setItem('hung_decor_freelance_pricing', JSON.stringify(updatedFreelance));
            localStorage.setItem('hung_decor_material_cols', JSON.stringify(updatedStudio.materialColumnsMap));
            writeModePricingCache('studio', updatedStudio);
            writeModePricingCache('freelance', updatedFreelance);
            writeModePricingCache('retail', updatedFreelance);
          } catch (e) {
            console.warn('Could not cache deleted column to localStorage:', e);
          }
        }
        setRetailPricing(updatedFreelance);

        // 2. Persist to Firestore database in background only if authenticated
        if (auth?.currentUser) {
          Promise.all([
            savePricingToFirestore(updatedStudio),
            saveFreelancePricingToFirestore(updatedFreelance),
            saveCatalogToFirestore(updatedStudio, updatedFreelance)
          ]).then(() => {
            setDataSource('firestore');
            setLastUpdated(new Date().toISOString());
          }).catch(err => {
            console.warn('Could not auto-save deleted column to Firestore:', err);
          });
        }

        return updatedFreelance;
      });

      return updatedStudio;
    });
  };

  const addMaterialColumn = (materialTabId: string, colKey: string) => {
    const applyAdd = (prev: FullPricingState): FullPricingState => {
      const allTabs = getAllMaterialTabs(prev);
      const currentMatCols: Record<string, string[]> = {
        ...(prev.materialColumnsMap || prev.materialColumnKeys || {})
      };

      allTabs.forEach(t => {
        if (!currentMatCols[t.id]) {
          currentMatCols[t.id] = [...getMaterialColumns(prev, t.id)];
        } else {
          currentMatCols[t.id] = [...currentMatCols[t.id]];
        }
      });

      if (!currentMatCols[materialTabId]) {
        currentMatCols[materialTabId] = [...getMaterialColumns(prev, materialTabId)];
      } else {
        currentMatCols[materialTabId] = [...currentMatCols[materialTabId]];
      }
      if (!currentMatCols[materialTabId].includes(colKey)) {
        currentMatCols[materialTabId] = [...currentMatCols[materialTabId], colKey];
      }

      return {
        ...prev,
        materialColumnKeys: currentMatCols,
        materialColumnsMap: currentMatCols,
      };
    };

    setStudioPricing(prevStudio => {
      const updatedStudio = applyAdd(prevStudio);

      setFreelancePricing(prevFreelance => {
        const updatedFreelance = applyAdd(prevFreelance);

        // 1. Instantly write to localStorage so F5 reload retains the added column immediately
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('hung_decor_custom_pricing', JSON.stringify(updatedStudio));
            localStorage.setItem('hung_decor_freelance_pricing', JSON.stringify(updatedFreelance));
            localStorage.setItem('hung_decor_material_cols', JSON.stringify(updatedStudio.materialColumnsMap));
            writeModePricingCache('studio', updatedStudio);
            writeModePricingCache('freelance', updatedFreelance);
            writeModePricingCache('retail', updatedFreelance);
          } catch (e) {
            console.warn('Could not cache added column to localStorage:', e);
          }
        }
        setRetailPricing(updatedFreelance);

        // 2. Persist to Firestore database in background only if authenticated
        if (auth?.currentUser) {
          Promise.all([
            savePricingToFirestore(updatedStudio),
            saveFreelancePricingToFirestore(updatedFreelance),
            saveCatalogToFirestore(updatedStudio, updatedFreelance)
          ]).then(() => {
            setDataSource('firestore');
            setLastUpdated(new Date().toISOString());
          }).catch(err => {
            console.warn('Could not auto-save added column to Firestore:', err);
          });
        }

        return updatedFreelance;
      });

      return updatedStudio;
    });
  };

  const handleSaveShopInfo = async (newShopInfo?: B2BShopInfo): Promise<boolean> => {
    setIsSaving(true);
    const toSave = newShopInfo || shopInfo;
    try {
      await saveShopInfoToFirestore(toSave);
      setShopInfo(toSave);
      return true;
    } catch (e) {
      console.error('Save shop info failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSeedInitialData = async (): Promise<boolean> => {
    setIsSaving(true);
    try {
      await seedAllDataToFirestore();
      setDataSource('firestore');
      setLastUpdated(new Date().toISOString());
      await loadData();
      return true;
    } catch (e) {
      console.error('Seed initial data failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveRealPhotos = async (newPhotos?: RealGalleryPhoto[]): Promise<boolean> => {
    setIsSaving(true);
    const toSave = newPhotos || realPhotos;
    try {
      await saveRealPhotosToFirestore(toSave);
      setRealPhotos(toSave);
      writeRealPhotosCache(toSave);
      return true;
    } catch (e) {
      console.error('Save real photos failed', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  const handleUploadImage = async (file: File, frameCode: string): Promise<string> => {
    return uploadFrameImageToStorage(file, frameCode);
  };

  const handleChangeAdminPassword = async (newPassword: string): Promise<boolean> => {
    setIsSaving(true);
    try {
      await saveAdminPasswordToFirestore(newPassword);
      setAdminPassword(newPassword);
      return true;
    } catch (e) {
      console.error('Failed to change admin password:', e);
      throw e;
    } finally {
      setIsSaving(false);
    }
  };

  // Active pricing strictly isolated by current pricingMode ('studio' | 'freelance' | 'retail')
  const activeClientPricing =
    pricingMode === 'retail'
      ? retailPricing
      : pricingMode === 'freelance'
        ? freelancePricing
        : studioPricing;

  const isPricingReady =
    pricingMode === 'retail'
      ? retailPricingReady
      : pricingMode === 'freelance'
        ? freelancePricingReady
        : studioPricingReady;

  return (
    <AppDataContext.Provider
      value={{
        pricingMode,
        isPricingLoading,
        isPricingReady,
        pricingLoadError,
        pricing: activeClientPricing,
        studioPricing,
        freelancePricing,
        setStudioPricing,
        setFreelancePricing,
        setPricing: setStudioPricing,
        saveStudioPricing: handleSaveStudioPricing,
        saveFreelancePricing: handleSaveFreelancePricing,
        savePricing: handleSaveStudioPricing,
        saveAllPricing: handleSaveAllPricing,
        deleteMaterialColumn,
        addMaterialColumn,
        frames,
        isFramesLoading,
        setFrames,
        saveFrames: handleSaveFrames,
        addFrame: handleAddFrame,
        updateFrame: handleUpdateFrame,
        deleteFrame,
        deleteFrameNote,
        uploadFrameImage: handleUploadImage,
        realPhotos,
        isRealPhotosLoading,
        setRealPhotos,
        saveRealPhotos: handleSaveRealPhotos,
        shopInfo,
        setShopInfo,
        saveShopInfo: handleSaveShopInfo,
        adminPassword,
        changeAdminPassword: handleChangeAdminPassword,
        isLoading,
        isSaving,
        dataSource,
        lastUpdated,
        seedInitialData: handleSeedInitialData,
        reloadFromFirestore: loadData,
      }}
    >
      {children}
    </AppDataContext.Provider>
  );
};

export const useAppData = () => {
  const context = useContext(AppDataContext);
  if (!context) {
    throw new Error('useAppData must be used within an AppDataProvider');
  }
  return context;
};
