import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import {
  recordGeofenceExit,
  sendAttendanceHeartbeat,
} from '../api/attendanceApi';
import { verifyLocation } from '../api/geofenceApi';

export const BG_LOCATION_TASK = 'momo-bg-location-task';
export const LAST_LOCATION_FIX_KEY = 'momo_last_location_fix';
export const ACTIVE_SESSION_META_KEY = 'momo_active_session_meta';
export const BG_GPS_OFF_FLAG_KEY = 'momo_bg_gps_off_flag';

let bgConsecutiveOutsideCount = 0;
let isProcessingHeartbeat = false;
let lastHeartbeatSentAt = 0;
let bgHeartbeatTimer: ReturnType<typeof setInterval> | null = null;

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface LocationFixData {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  altitudeMeters?: number;
  timestamp: string;
}

export interface ActiveSessionMeta {
  sessionId: string;
  employeeId: string;
  officeId: string;
  status: 'WORKING' | 'PAUSED' | 'CHECKED_OUT' | 'AUTO_CHECKED_OUT';
  checkInAt: string;
  lastKnownTimestamp?: string;
}

export async function saveLastLocationFix(fix: LocationFixData): Promise<void> {
  try {
    await SecureStore.setItemAsync(LAST_LOCATION_FIX_KEY, JSON.stringify(fix));
  } catch (err) {
    console.warn('[BgLocationTask] Failed to save last location fix:', err);
  }
}

export async function getLastLocationFix(): Promise<LocationFixData | null> {
  try {
    const raw = await SecureStore.getItemAsync(LAST_LOCATION_FIX_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LocationFixData;
  } catch {
    return null;
  }
}

export async function saveActiveSessionMeta(meta: ActiveSessionMeta | null): Promise<void> {
  try {
    if (meta) {
      await SecureStore.setItemAsync(ACTIVE_SESSION_META_KEY, JSON.stringify(meta));
    } else {
      await SecureStore.deleteItemAsync(ACTIVE_SESSION_META_KEY);
    }
  } catch (err) {
    console.warn('[BgLocationTask] Failed to save session meta:', err);
  }
}

export async function getActiveSessionMeta(): Promise<ActiveSessionMeta | null> {
  try {
    const raw = await SecureStore.getItemAsync(ACTIVE_SESSION_META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ActiveSessionMeta;
  } catch {
    return null;
  }
}

export function markHeartbeatSentNow(): void {
  lastHeartbeatSentAt = Date.now();
}

/**
 * Shared handler that sends attendance heartbeat to server (with or without location)
 * and keeps local ActiveSessionMeta synchronized with server truth.
 */
async function processHeartbeatWithFix(
  fix: LocationFixData | null,
  locationEnabled: boolean,
  forceSend = false,
): Promise<void> {
  if (isProcessingHeartbeat) return;
  isProcessingHeartbeat = true;

  try {
    const meta = await getActiveSessionMeta();
    if (!meta || meta.status === 'CHECKED_OUT' || meta.status === 'AUTO_CHECKED_OUT') {
      stopBackgroundHeartbeatLoop();
      return;
    }

    // Case 1: Location disabled or unavailable -> send heartbeat without location so server pauses immediately
    if (!locationEnabled || !fix) {
      if (meta.status === 'WORKING') {
        const res = await sendAttendanceHeartbeat(
          { officeId: meta.officeId, locationEnabled: false },
          meta.employeeId,
        );
        lastHeartbeatSentAt = Date.now();
        if (res.session) {
          meta.status = res.session.status;
          await saveActiveSessionMeta(meta);
        } else {
          meta.status = 'PAUSED';
          await saveActiveSessionMeta(meta);
        }
        console.log('[BgLocationTask] Location off: sent heartbeat without location -> PAUSED.');
      }
      return;
    }

    // Throttle redundant background calls within 15s unless resuming or forced
    if (!forceSend && meta.status === 'WORKING' && Date.now() - lastHeartbeatSentAt < 15_000) {
      return;
    }

    const safeAccuracy = Math.min(Math.round(fix.accuracyMeters ?? 10), 30);
    const res = await sendAttendanceHeartbeat(
      {
        officeId: meta.officeId,
        locationEnabled: true,
        location: {
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracyMeters: safeAccuracy,
          altitudeMeters: fix.altitudeMeters,
          timestamp: fix.timestamp,
        },
      },
      meta.employeeId,
    );
    lastHeartbeatSentAt = Date.now();

    if (res.session) {
      if (res.session.status === 'CHECKED_OUT' || res.session.status === 'AUTO_CHECKED_OUT') {
        await saveActiveSessionMeta(null);
        stopBackgroundHeartbeatLoop();
        return;
      }
      meta.status = res.session.status;
      meta.lastKnownTimestamp = fix.timestamp;
      await saveActiveSessionMeta(meta);
    }

    // If WORKING and outside boundary, enforce matching 2-ticks or >100m rule
    if (meta.status === 'WORKING' && !res.isInside) {
      bgConsecutiveOutsideCount += 1;
      let isFarOutside = false;
      try {
        const check = await verifyLocation({
          officeId: meta.officeId,
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracyMeters: safeAccuracy,
          altitudeMeters: fix.altitudeMeters,
        });
        isFarOutside = check.distanceToBoundaryMeters > 100;
      } catch {
        // Ignore verify fallback error; 2-tick counter still applies
      }

      if (bgConsecutiveOutsideCount >= 2 || isFarOutside) {
        bgConsecutiveOutsideCount = 0;
        await recordGeofenceExit(
          {
            officeId: meta.officeId,
            clientEventId: generateUUID(),
            reason: 'GEOFENCE_EXIT',
            location: {
              latitude: fix.latitude,
              longitude: fix.longitude,
              accuracyMeters: safeAccuracy,
              altitudeMeters: fix.altitudeMeters,
              timestamp: fix.timestamp,
            },
          },
          meta.employeeId,
        );
        meta.status = 'PAUSED';
        meta.lastKnownTimestamp = fix.timestamp;
        await saveActiveSessionMeta(meta);
        console.log('[BgLocationTask] Outside boundary: triggered auto geofence-exit in background.');
      }
    } else if (res.isInside) {
      bgConsecutiveOutsideCount = 0;
    }
  } catch (err) {
    console.warn('[BgLocationTask] Heartbeat processing error:', err);
  } finally {
    isProcessingHeartbeat = false;
  }
}

/**
 * Periodic 30-second background tick anchored to module scope so it continues
 * checking GPS hardware state & sending heartbeats even if UI unmounts.
 */
export async function runBackgroundHeartbeatTick(): Promise<void> {
  const meta = await getActiveSessionMeta();
  if (!meta || meta.status === 'CHECKED_OUT' || meta.status === 'AUTO_CHECKED_OUT') {
    stopBackgroundHeartbeatLoop();
    return;
  }

  const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => false);
  const fgPerm = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'denied' }));

  if (!servicesEnabled || fgPerm.status !== 'granted') {
    try {
      await SecureStore.setItemAsync(
        BG_GPS_OFF_FLAG_KEY,
        JSON.stringify({ timestamp: new Date().toISOString(), error: 'LOCATION_DISABLED' }),
      );
    } catch {}
    await processHeartbeatWithFix(null, false, true);
    return;
  }

  try {
    await SecureStore.deleteItemAsync(BG_GPS_OFF_FLAG_KEY);
  } catch {}

  let fix = await getLastLocationFix();
  const isFixStale = !fix || Date.now() - new Date(fix.timestamp).getTime() > 25_000;

  if (isFixStale) {
    try {
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      if ((pos as any)?.mocked) {
        return;
      }
      fix = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracyMeters: pos.coords.accuracy ?? 10,
        altitudeMeters: pos.coords.altitude ?? undefined,
        timestamp: new Date().toISOString(),
      };
      await saveLastLocationFix(fix);
    } catch {
      // Try cached OS position before giving up on this tick
      try {
        const lastKnown = await Location.getLastKnownPositionAsync();
        if (lastKnown && !(lastKnown as any)?.mocked) {
          fix = {
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
            accuracyMeters: lastKnown.coords.accuracy ?? 15,
            altitudeMeters: lastKnown.coords.altitude ?? undefined,
            timestamp: new Date(lastKnown.timestamp || Date.now()).toISOString(),
          };
          await saveLastLocationFix(fix);
        }
      } catch {}

      if (fix && Date.now() - new Date(fix.timestamp).getTime() > 45_000) {
        // Skip sending an outdated coordinate; server watchdog handles sustained loss
        return;
      }
    }
  }

  if (!fix) return;
  await processHeartbeatWithFix(fix, true, meta.status === 'PAUSED');
}

export function startBackgroundHeartbeatLoop(): void {
  if (bgHeartbeatTimer) return;
  bgHeartbeatTimer = setInterval(() => {
    void runBackgroundHeartbeatTick();
  }, 30_000);
}

export function stopBackgroundHeartbeatLoop(): void {
  if (bgHeartbeatTimer) {
    clearInterval(bgHeartbeatTimer);
    bgHeartbeatTimer = null;
  }
}

// Top-level task definition required by expo-task-manager
TaskManager.defineTask(BG_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.warn('[BgLocationTask] Error received from location provider:', error.message);
    try {
      await SecureStore.setItemAsync(
        BG_GPS_OFF_FLAG_KEY,
        JSON.stringify({ timestamp: new Date().toISOString(), error: error.message }),
      );
    } catch {}
    await processHeartbeatWithFix(null, false, true);
    return;
  }

  const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
  if (!servicesEnabled) {
    try {
      await SecureStore.setItemAsync(
        BG_GPS_OFF_FLAG_KEY,
        JSON.stringify({ timestamp: new Date().toISOString(), error: 'LOCATION_DISABLED' }),
      );
    } catch {}
    await processHeartbeatWithFix(null, false, true);
    return;
  }

  if (!data) return;

  const { locations } = data as { locations: Location.LocationObject[] };
  if (locations && locations.length > 0) {
    const latest = locations[locations.length - 1];
    if ((latest as any)?.mocked) {
      return;
    }

    const fixTime = latest.timestamp ? new Date(latest.timestamp).toISOString() : new Date().toISOString();
    const fix: LocationFixData = {
      latitude: latest.coords.latitude,
      longitude: latest.coords.longitude,
      accuracyMeters: latest.coords.accuracy ?? 10,
      altitudeMeters: latest.coords.altitude ?? undefined,
      timestamp: fixTime,
    };

    await saveLastLocationFix(fix);

    // Clear any stale GPS-off flag since valid location was received
    try {
      await SecureStore.deleteItemAsync(BG_GPS_OFF_FLAG_KEY);
    } catch {}

    const meta = await getActiveSessionMeta();
    await processHeartbeatWithFix(fix, true, meta?.status === 'PAUSED');
  }
});
