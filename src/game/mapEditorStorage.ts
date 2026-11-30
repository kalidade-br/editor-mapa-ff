import type { CustomImageShape } from './mapEditorAssets';

export interface SavedCustomAssetRecord {
  id: string;
  label: string;
  customKind: 'glb' | 'image';
  customImageShape?: CustomImageShape;
  sourceBase64: string;
}

export interface SavedCustomAssetMeta {
  id: string;
  label: string;
  customKind: 'glb' | 'image';
  customImageShape?: CustomImageShape;
  storage: 'ls' | 'idb';
  byteLength: number;
}

export interface SavedPlacedRecord {
  assetId: string;
  label: string;
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
}

export interface SavedBuiltinMod {
  key: string;
  name: string;
  visible: boolean;
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
}

export interface SavedPromotedInstancedRecord {
  instName: string;
  instanceId: number;
  newName: string;
  visible: boolean;
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
}

export interface SavedTerrainMeshDelta {
  meshName: string;
  indices: number[];
  yValues: number[];
}

export interface MapEditorProjectData {
  version: 1 | 2;
  savedAt: string;
  customAssets: SavedCustomAssetRecord[];
  placedItems: SavedPlacedRecord[];
  modifiedBuiltins: SavedBuiltinMod[];
  promotedInstanced?: SavedPromotedInstancedRecord[];
  terrainAutoFixed?: boolean;
  terrainDeltas: SavedTerrainMeshDelta[];
}

export const AUTOSAVE_KEY = 'ff17_map_editor_autosave_v1';
const CUSTOM_ASSETS_INDEX_KEY = 'ff17_map_editor_custom_assets_v1';
const CUSTOM_ASSET_PREFIX = 'ff17_map_editor_asset_v1_';
const IDB_NAME = 'ff17_map_editor_db';
const IDB_STORE = 'assets';

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, value: string): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        db.close();
        resolve(val);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbClearAll(): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Persists custom uploaded assets (images + GLB/GLTF models).
 * Always writes the asset manifest & payloads to localStorage first;
 * if a large multi-MB binary exceeds localStorage quota, automatically stores
 * its payload in IndexedDB while keeping its metadata in localStorage.
 */
export async function saveCustomAssetsToStorage(
  records: SavedCustomAssetRecord[],
): Promise<{ savedCount: number; inLocalStorageCount: number }> {
  const index: SavedCustomAssetMeta[] = [];
  const activeIds = new Set(records.map((r) => r.id));
  let inLocalStorageCount = 0;

  // Clean orphaned per-asset localStorage keys first so we free quota
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CUSTOM_ASSET_PREFIX)) {
        const id = k.slice(CUSTOM_ASSET_PREFIX.length);
        if (!activeIds.has(id)) toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
      await idbDelete(k.slice(CUSTOM_ASSET_PREFIX.length));
    }
  } catch {
    // ignore storage access issues
  }

  for (const rec of records) {
    if (!rec.sourceBase64) continue;
    const lsKey = `${CUSTOM_ASSET_PREFIX}${rec.id}`;
    let storedIn: 'ls' | 'idb' | null = null;

    // Keep assets <= 2.4MB directly in localStorage so small/medium GLBs & PNGs live in localStorage
    if (rec.sourceBase64.length <= 2_400_000) {
      try {
        localStorage.setItem(lsKey, rec.sourceBase64);
        storedIn = 'ls';
        inLocalStorageCount++;
      } catch {
        // Quota exceeded in localStorage -> fall back cleanly to IndexedDB
        storedIn = null;
      }
    }

    if (!storedIn) {
      try {
        localStorage.removeItem(lsKey);
      } catch {
        // ignore
      }
      const ok = await idbPut(rec.id, rec.sourceBase64);
      if (ok) {
        storedIn = 'idb';
      }
    }

    if (storedIn) {
      index.push({
        id: rec.id,
        label: rec.label,
        customKind: rec.customKind,
        customImageShape: rec.customImageShape,
        storage: storedIn,
        byteLength: rec.sourceBase64.length,
      });
    }
  }

  try {
    localStorage.setItem(CUSTOM_ASSETS_INDEX_KEY, JSON.stringify(index));
  } catch {
    // ignore if index cannot be written
  }

  return { savedCount: index.length, inLocalStorageCount };
}

export async function loadCustomAssetsFromStorage(): Promise<SavedCustomAssetRecord[]> {
  const out: SavedCustomAssetRecord[] = [];
  try {
    const rawIdx = localStorage.getItem(CUSTOM_ASSETS_INDEX_KEY);
    if (!rawIdx) return out;
    const index = JSON.parse(rawIdx) as SavedCustomAssetMeta[];
    if (!Array.isArray(index)) return out;

    for (const meta of index) {
      if (!meta || !meta.id) continue;
      let payload: string | null = null;
      if (meta.storage === 'ls') {
        payload = localStorage.getItem(`${CUSTOM_ASSET_PREFIX}${meta.id}`);
      }
      if (!payload) {
        payload = await idbGet(meta.id);
      }
      if (payload) {
        out.push({
          id: meta.id,
          label: meta.label,
          customKind: meta.customKind,
          customImageShape: meta.customImageShape,
          sourceBase64: payload,
        });
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return out;
}

export function saveProjectToLocalStorage(project: MapEditorProjectData): boolean {
  // Custom assets are persisted independently via saveCustomAssetsToStorage so project JSON
  // stays compact inside localStorage and never loses map edits due to GLB payload sizes.
  const compact: MapEditorProjectData = {
    ...project,
    customAssets: [],
  };
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    // If localStorage is full because of cached custom assets, spill largest LS asset to IDB and retry
    try {
      let largestKey: string | null = null;
      let largestLen = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(CUSTOM_ASSET_PREFIX)) {
          const v = localStorage.getItem(k);
          if (v && v.length > largestLen) {
            largestLen = v.length;
            largestKey = k;
          }
        }
      }
      if (largestKey) {
        const payload = localStorage.getItem(largestKey);
        const assetId = largestKey.slice(CUSTOM_ASSET_PREFIX.length);
        if (payload) {
          void idbPut(assetId, payload);
        }
        localStorage.removeItem(largestKey);
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(compact));
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }
}

export function loadProjectFromLocalStorage(): MapEditorProjectData | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as MapEditorProjectData;
    if (!data || (data.version !== 1 && data.version !== 2)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function clearAllEditorStorage(): Promise<void> {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
    localStorage.removeItem(CUSTOM_ASSETS_INDEX_KEY);
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CUSTOM_ASSET_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
  await idbClearAll();
}
