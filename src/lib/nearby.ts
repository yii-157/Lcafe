import districtCentersJson from './districtCenters.json';
import type { Store } from './types';

export interface UserLocation { latitude: number; longitude: number }
export type NearbyStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable' | 'error';
export interface StoreDistance {
  store: Store;
  km: number | null;
  approximate: boolean; // true = 以行政區/縣市中心近似，不是門市精確位置
}

type CenterMap = Record<string, Record<string, [number, number]>>;
// 行政區中心點（公開行政區列表彙整，僅供約略距離排序；見 README 座標來源說明）
const DISTRICT_CENTERS = districtCentersJson as unknown as CenterMap;

// 縣市中心近似座標（地址解析不到行政區時的最後退路；距離一律標示「約」）
const CITY_CENTERS: Record<string, [number, number]> = {
  '臺北市': [25.0375, 121.5637], '新北市': [25.0169, 121.4628], '桃園市': [24.9936, 121.3010],
  '臺中市': [24.1477, 120.6736], '臺南市': [22.9999, 120.2269], '高雄市': [22.6273, 120.3014],
  '基隆市': [25.1276, 121.7392], '新竹市': [24.8138, 120.9675], '嘉義市': [23.4801, 120.4491],
  '新竹縣': [24.8387, 121.0177], '苗栗縣': [24.5602, 120.8214], '彰化縣': [24.0686, 120.5571],
  '南投縣': [23.9609, 120.9719], '雲林縣': [23.7092, 120.4313], '嘉義縣': [23.4518, 120.2555],
  '屏東縣': [22.5519, 120.5487], '宜蘭縣': [24.7021, 121.7378], '花蓮縣': [23.9872, 121.6016],
  '臺東縣': [22.7972, 121.0714], '澎湖縣': [23.5711, 119.5793],
};

const CITY_NAMES = Object.keys(CITY_CENTERS);

/** 由地址推導縣市（與 shared.storeCity 相同規則，避免循環 import） */
export function nearbyCity(store: Pick<Store, 'address' | 'city'>): string {
  const raw = store.city || store.address || '';
  const normalized = raw.replace('台北', '臺北').replace('台中', '臺中').replace('台南', '臺南').replace('台東', '臺東');
  return CITY_NAMES.find((c) => normalized.includes(c)) ?? '其他';
}

/** 由地址解析行政區（鄉/鎮/市/區）；地址格式不一，解析不到回 null */
export function storeDistrict(store: Pick<Store, 'address' | 'city'>): string | null {
  const city = nearbyCity(store);
  const address = (store.address || '').replace('台北', '臺北').replace('台中', '臺中').replace('台南', '臺南').replace('台東', '臺東');
  const districts = DISTRICT_CENTERS[city] ? Object.keys(DISTRICT_CENTERS[city]) : [];
  // 地址可能把行政區寫在後段（少數彙整資料順序相反），整串找已知行政區名
  const found = districts.filter((d) => address.includes(d));
  if (!found.length) return null;
  // 多個命中時取在地址中最早出現者（通常就是門市所在行政區）
  return found.sort((a, b) => address.indexOf(a) - address.indexOf(b))[0];
}

/** 門市座標：優先資料庫精確座標，其次行政區中心、縣市中心（近似） */
export function storeCoordinates(store: Store): { latitude: number; longitude: number; approximate: boolean } | null {
  if (typeof store.latitude === 'number' && typeof store.longitude === 'number'
    && Number.isFinite(store.latitude) && Number.isFinite(store.longitude)) {
    return { latitude: store.latitude, longitude: store.longitude, approximate: false };
  }
  const city = nearbyCity(store);
  const district = storeDistrict(store);
  const center = (district && DISTRICT_CENTERS[city]?.[district]) || CITY_CENTERS[city];
  if (!center) return null;
  return { latitude: center[0], longitude: center[1], approximate: true };
}

export function haversineKm(a: UserLocation, b: { latitude: number; longitude: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 依距離排序（近→遠）；無座標者排最後並維持原順序 */
export function sortStoresByDistance(stores: Store[], location: UserLocation | null): StoreDistance[] {
  const rows = stores.map((store, index) => {
    if (!location) return { store, km: null, approximate: false, index };
    const coords = storeCoordinates(store);
    return {
      store,
      km: coords ? haversineKm(location, coords) : null,
      approximate: coords?.approximate ?? false,
      index,
    };
  });
  if (location) {
    rows.sort((a, b) => {
      if (a.km === null && b.km === null) return a.index - b.index;
      if (a.km === null) return 1;
      if (b.km === null) return -1;
      return a.km - b.km || a.index - b.index;
    });
  }
  return rows.map(({ store, km, approximate }) => ({ store, km, approximate }));
}

export function formatDistance(km: number | null, approximate: boolean): string {
  if (km === null) return '';
  const label = km < 1 ? `${Math.max(50, Math.round(km * 1000 / 50) * 50)} m` : `${km.toFixed(1)} km`;
  return approximate ? `約 ${label}` : label;
}
