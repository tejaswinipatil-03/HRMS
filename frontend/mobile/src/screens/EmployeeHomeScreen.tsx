import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ActivityIndicator,
  Avatar,
  Card,
  Divider,
  Text,
} from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import {
  checkInAttendance,
  checkOutAttendance,
  getTodayAttendance,
  recordGeofenceExit,
  recordGeofenceReturn,
  sendAttendanceHeartbeat,
} from '../api/attendanceApi';
import type { AttendanceSession, TodayAttendance } from '../api/attendanceApi';
import { getAttendanceToken, EmployeeProfile } from '../api/employeeApi';
import {
  computeOfficeLocationAndRadius,
  getOfficeById,
  getOffices,
  verifyLocation,
} from '../api/geofenceApi';
import type { Office, VerifyLocationResult } from '../api/geofenceApi';
import { getUnreadNotificationCount, subscribeUnreadCount } from '../api/notificationApi';
import { getMyLeaves, LeaveRequestItem } from '../api/leaveApi';
import { AppButton } from '../components/AppButton';
import { ErrorMessage } from '../components/ErrorMessage';
import { ProfileDrawer } from '../components/ProfileDrawer';
import { FaceCameraModal } from '../components/FaceCameraModal';
import {
  InAppAlertData,
  InAppNotificationBanner,
} from '../components/InAppNotificationBanner';
import { palette } from '../theme/theme';
import { getErrorMessage } from '../utils/errors';
import {
  promptEnableLocationServices,
  promptLocationPermission,
  requestBackgroundLocationPermission,
} from '../utils/locationUtils';
import {
  BG_LOCATION_TASK,
  markHeartbeatSentNow,
  saveActiveSessionMeta,
  saveLastLocationFix,
  startBackgroundHeartbeatLoop,
  stopBackgroundHeartbeatLoop,
} from '../tasks/backgroundLocationTask';

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatClock(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function formatTime(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

function formatCountdown(totalSecs: number): string {
  if (totalSecs <= 0) return '00:00';
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Resolves the employee's assigned office from backend data.
 * STRICT RULE: If the employee has no assigned office in profile, returns null.
 * DO NOT FALLBACK TO RANDOM / FIRST OFFICE.
 */
async function resolveEmployeeOffice(
  profile: EmployeeProfile | null,
  officeList: Office[],
): Promise<Office | null> {
  const officeIdOrCode =
    profile?.officeLocationId ||
    profile?.assignedOffice?.id ||
    profile?.assignedOffice?.code;

  if (!officeIdOrCode && !profile?.officeLocationName) {
    return null;
  }

  // 1. Try direct fetch by ID or Code from geofence-service
  if (officeIdOrCode) {
    const directOffice = await getOfficeById(officeIdOrCode);
    if (directOffice) return directOffice;
  }

  // 2. Try match from loaded office list by ID or Code
  if (officeIdOrCode) {
    const idLower = officeIdOrCode.trim().toLowerCase();
    const matched = officeList.find(
      (o) =>
        o.id?.toLowerCase() === idLower ||
        o.code?.toLowerCase() === idLower ||
        o.uuid?.toLowerCase() === idLower,
    );
    if (matched) return matched;
  }

  // 3. Try name substring match with officeLocationName
  if (profile?.officeLocationName) {
    const target = profile.officeLocationName.trim().toLowerCase();
    const byName = officeList.find((o) => {
      const oName = o.name?.trim().toLowerCase() || '';
      const oCode = o.code?.trim().toLowerCase() || '';
      return (
        (oName && target.includes(oName)) ||
        (oCode && target.includes(oCode)) ||
        (oName && oName.includes(target))
      );
    });
    if (byName) return byName;
  }

  return null;
}

/**
 * Resolves all authorized offices assigned to the employee.
 * Supports multi-location access: employees can work at Place A as well as Place B.
 */
async function resolveEmployeeOffices(
  profile: EmployeeProfile | null,
  officeList: Office[],
): Promise<Office[]> {
  if (!profile) return [];

  const foundMap = new Map<string, Office>();

  const addOffice = (off: Office | null | undefined) => {
    if (off && off.id && !foundMap.has(off.id)) {
      foundMap.set(off.id, off);
    }
  };

  // 1. Check profile.assignedOffices array
  if (Array.isArray(profile.assignedOffices) && profile.assignedOffices.length > 0) {
    const missingIds: string[] = [];

    for (const assignment of profile.assignedOffices) {
      if (!assignment) continue;
      if (assignment.isActive === false) continue;
      const targetId = assignment.id?.trim().toLowerCase();
      const targetCode = assignment.code?.trim().toLowerCase();
      const targetName = assignment.name?.trim().toLowerCase();

      const matched = officeList.find((o) => {
        const oId = o.id?.toLowerCase();
        const oCode = o.code?.toLowerCase();
        const oUuid = o.uuid?.toLowerCase();
        const oName = o.name?.toLowerCase();
        return (
          (targetId && (oId === targetId || oUuid === targetId)) ||
          (targetCode && (oCode === targetCode || oUuid === targetCode)) ||
          (targetName && oName === targetName)
        );
      });

      if (matched) {
        addOffice(matched);
      } else if (assignment.id) {
        missingIds.push(assignment.id);
      }
    }

    // FIX: Fetch all uncached offices in parallel instead of sequentially
    if (missingIds.length > 0) {
      const results = await Promise.all(
        missingIds.map((id) => getOfficeById(id).catch(() => null)),
      );
      results.forEach(addOffice);
    }
  }

  // 2. Check profile.officeIds array
  if (Array.isArray(profile.officeIds) && profile.officeIds.length > 0) {
    const missingIds: string[] = [];

    for (const officeId of profile.officeIds) {
      const idLower = officeId.trim().toLowerCase();
      const matched = officeList.find(
        (o) =>
          o.id?.toLowerCase() === idLower ||
          o.code?.toLowerCase() === idLower ||
          o.uuid?.toLowerCase() === idLower,
      );
      if (matched) {
        addOffice(matched);
      } else {
        missingIds.push(officeId);
      }
    }

    // FIX: Fetch all uncached office IDs in parallel
    if (missingIds.length > 0) {
      const results = await Promise.all(
        missingIds.map((id) => getOfficeById(id).catch(() => null)),
      );
      results.forEach(addOffice);
    }
  }

  // 3. Fallback / legacy single office fields if no offices found yet
  if (foundMap.size === 0) {
    const single = await resolveEmployeeOffice(profile, officeList);
    if (single) {
      addOffice(single);
    }
  }

  return Array.from(foundMap.values());
}

export type GeofenceUIState =
  | 'INSIDE'
  | 'OUTSIDE'
  | 'CHECKING'
  | 'NO_OFFICE'
  | 'PERMISSION_DENIED'
  | 'GPS_DISABLED'
  | 'API_ERROR';

export default function EmployeeHomeScreen() {
  const navigation = useNavigation<any>();
  const { user, employeeProfile, refreshProfile, logout } = useAuth();

  // Drawer & Alert state
  const [isDrawerVisible, setIsDrawerVisible] = useState(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [inAppAlert, setInAppAlert] = useState<InAppAlertData | null>(null);

  // Attendance state
  const [todayData, setTodayData] = useState<TodayAttendance | null>(null);
  const [activeSession, setActiveSession] = useState<AttendanceSession | null>(null);
  const [workingSeconds, setWorkingSeconds] = useState<number>(0);
  const [loadingAttendance, setLoadingAttendance] = useState(true);
  const [todayApprovedLeave, setTodayApprovedLeave] = useState<LeaveRequestItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [graceSecondsLeft, setGraceSecondsLeft] = useState<number | null>(null);

  // Attendance Verification & Success Modal state
  const [isCheckInModalVisible, setIsCheckInModalVisible] = useState(false);
  const [faceModalVisible, setFaceModalVisible] = useState(false);
  const [faceModalMode, setFaceModalMode] = useState<'checkIn' | 'checkOut'>('checkIn');
  const [attendancePhoto, setAttendancePhoto] = useState<string | null>(null);
  const [checkInSuccessModal, setCheckInSuccessModal] = useState<{ checkInTime: string } | null>(null);
  const [checkOutSuccessModal, setCheckOutSuccessModal] = useState<{
    checkInTime: string;
    checkOutTime: string;
    duration: string;
  } | null>(null);

  // Geofence & Location state
  const [location, setLocation] = useState<Location.LocationObjectCoords | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [gpsDisabled, setGpsDisabled] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [verifyingGeofence, setVerifyingGeofence] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [geofenceResult, setGeofenceResult] = useState<VerifyLocationResult | null>(null);
  const [assignedOffice, setAssignedOffice] = useState<Office | null>(null);
  const [assignedOfficesList, setAssignedOfficesList] = useState<Office[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);

  // Concurrency & Cache refs
  const isVerifyingRef = useRef(false);
  const pendingReverifyRef = useRef(false);
  const employeeProfileRef = useRef<EmployeeProfile | null>(employeeProfile);
  employeeProfileRef.current = employeeProfile;
  const isPromptingLocationRef = useRef(false);
  const officesCacheRef = useRef<Office[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isTransitioningRef = useRef(false);
  const bgTaskConfiguredRef = useRef(false);
  const activeSessionRef = useRef<AttendanceSession | null>(null);
  const locationRef = useRef<Location.LocationObjectCoords | null>(null);
  const consecutiveOutsideCountRef = useRef(0);
  const [sessionStatusBanner, setSessionStatusBanner] = useState<{
    type: 'PAUSED' | 'RESUMED';
    message: string;
  } | null>(null);

  useEffect(() => {
    activeSessionRef.current = activeSession;
    if (!activeSession || activeSession.status !== 'WORKING') {
      consecutiveOutsideCountRef.current = 0;
    }
  }, [activeSession]);

  // Helper for avatar initials
  const getInitials = (): string => {
    if (employeeProfile?.firstName) {
      const first = employeeProfile.firstName[0] || '';
      const last = employeeProfile.lastName?.[0] || '';
      return (first + last).toUpperCase() || 'E';
    }
    if (user?.fullName) {
      const parts = user.fullName.trim().split(/\s+/);
      if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
      }
      return user.fullName.slice(0, 2).toUpperCase();
    }
    return 'EM';
  };

  // 1. Fetch unread notification count
  const loadUnreadCount = useCallback(async () => {
    const recipientId = employeeProfile?.employeeCode || employeeProfile?.id || user?.id;
    const email = user?.email || employeeProfile?.email;
    const userId = user?.id || employeeProfile?.id;
    if (!recipientId && !email && !userId) return;
    try {
      const count = await getUnreadNotificationCount({
        recipientId: recipientId || undefined,
        email: email || undefined,
        userId: userId || undefined,
      });
      setUnreadCount(count);
    } catch {
      // non-fatal
    }
  }, [employeeProfile?.employeeCode, employeeProfile?.id, employeeProfile?.email, user?.id, user?.email]);

  // Keep unreadCount synchronized across screens in real-time
  useEffect(() => {
    return subscribeUnreadCount((count) => {
      setUnreadCount(count);
    });
  }, []);

  // Automatically refresh unread count whenever screen comes into focus (e.g. popping back from Notifications)
  useFocusEffect(
    useCallback(() => {
      void loadUnreadCount();
    }, [loadUnreadCount]),
  );

  // 2. Load today's attendance records and approved leave status from server
  const loadAttendance = useCallback(async () => {
    try {
      const empId = employeeProfile?.employeeCode || employeeProfile?.id;
      const [data, myLeaves] = await Promise.all([
        getTodayAttendance(empId),
        getMyLeaves(empId).catch(() => [] as LeaveRequestItem[]),
      ]);
      const todayIso = new Date().toISOString().split('T')[0];
      const activeLeave = myLeaves.find((l) => {
        if (l.status !== 'APPROVED') return false;
        const s = String(l.startDate).slice(0, 10);
        const e = String(l.endDate).slice(0, 10);
        return s <= todayIso && e >= todayIso;
      }) ?? null;
      setTodayApprovedLeave(activeLeave);
      setTodayData(data);

      const running = data.sessions.find(
        (s) => s.status === 'WORKING' || s.status === 'PAUSED',
      ) ?? null;
      activeSessionRef.current = running;
      setActiveSession(running);

      if (running) {
        setWorkingSeconds(data.totalWorkingSecondsToday ?? running.totalWorkingSeconds ?? 0);
      } else {
        setWorkingSeconds(data.totalWorkingSecondsToday || 0);
      }

      // Check for automatic checkout in latest session
      const latest = data.sessions[data.sessions.length - 1];
      if (latest && latest.status === 'AUTO_CHECKED_OUT') {
        setInAppAlert({
          id: latest.id,
          type: 'warning',
          title: 'Automatic Check-Out',
          message: `Your attendance was automatically checked out at ${formatTime(latest.checkOutAt)}.`,
          onPress: () => navigation.navigate('AttendanceHistory'),
        });
      }
    } catch {
      // Keep existing state
    } finally {
      setLoadingAttendance(false);
    }
  }, [employeeProfile?.employeeCode, employeeProfile?.id, navigation]);

  // Helper to update active session and preserve cumulative daily time + special condition credits
  const updateSessionAndWorkingSeconds = useCallback((updatedSession: AttendanceSession) => {
    activeSessionRef.current = updatedSession;
    setActiveSession(updatedSession);
    setTodayData((prevToday) => {
      if (!prevToday) {
        if (typeof updatedSession.totalWorkingSeconds === 'number') {
          const adj = updatedSession.approvedAdjustmentSeconds || 0;
          setWorkingSeconds(updatedSession.totalWorkingSeconds + adj);
        }
        return prevToday;
      }
      const otherSessionsSeconds = (prevToday.sessions || [])
        .filter((s) => s.id !== updatedSession.id)
        .reduce((sum, s) => sum + (s.totalWorkingSeconds || 0), 0);
      const sessionSeconds = typeof updatedSession.totalWorkingSeconds === 'number'
        ? updatedSession.totalWorkingSeconds
        : 0;
      const specialSeconds = prevToday.totalSpecialConditionSecondsToday || updatedSession.approvedAdjustmentSeconds || 0;
      const newTotal = otherSessionsSeconds + sessionSeconds + specialSeconds;
      setWorkingSeconds(newTotal);

      const updatedSessions = prevToday.sessions.map((s) => (s.id === updatedSession.id ? updatedSession : s));
      return {
        ...prevToday,
        sessions: updatedSessions,
        totalWorkingSecondsToday: newTotal,
      };
    });
  }, []);

  // 3. Resolve assigned office & evaluate geofence with GPS
  const checkLocationAndGeofence = useCallback(
    async (arg?: unknown, shouldPromptArg?: boolean) => {
      const forceRefreshOffices = typeof arg === 'boolean' ? arg : false;
      const shouldPrompt = shouldPromptArg !== undefined ? shouldPromptArg : true;
      if (isVerifyingRef.current) {
        if (forceRefreshOffices) {
          pendingReverifyRef.current = true;
        }
        return;
      }
      isVerifyingRef.current = true;
      setVerifyingGeofence(true);
      setLocationError(null);
      setPermissionDenied(false);
      setGpsDisabled(false);
      setApiError(false);

      try {
        // Helper to pause active working session when location services or permissions are disabled
        const pauseOnLocationOff = async (reasonNote: string) => {
          const current = activeSessionRef.current;
          if (current && current.status === 'WORKING' && !isTransitioningRef.current) {
            isTransitioningRef.current = true;
            try {
              // 1. Immediately freeze local working timer so no extra seconds tick
              if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
              }

              const activeProfile = employeeProfileRef.current;
              const empId = activeProfile?.employeeCode || activeProfile?.id;
              const officeTarget =
                current.officeId || assignedOffice?.id || assignedOffice?.code || 'OFFICE';

              // 2. Immediately send location-off heartbeat so server pauses at exact last valid location time (updatedAt)
              const hbRes = await sendAttendanceHeartbeat(
                {
                  officeId: officeTarget,
                  locationEnabled: false,
                },
                empId,
              );
              markHeartbeatSentNow();

              if (hbRes.session) {
                updateSessionAndWorkingSeconds(hbRes.session);
              }
              void loadAttendance();
              setSessionStatusBanner({
                type: 'PAUSED',
                message: `${reasonNote}: Working timer paused automatically. Turn on location to resume.`,
              });
            } catch (exitErr) {
              console.warn('Auto pause on location off error:', exitErr);
            } finally {
              isTransitioningRef.current = false;
            }
          }
        };

        // Step A: Request foreground location permission
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setPermissionDenied(true);
          setLocationError(
            'Location access is required to verify that you are at your assigned office. Please enable location permissions in your device settings.',
          );
          await pauseOnLocationOff('Location permission disabled');
          if (shouldPrompt && !isPromptingLocationRef.current) {
            isPromptingLocationRef.current = true;
            try {
              await promptLocationPermission();
            } finally {
              isPromptingLocationRef.current = false;
            }
          }
          return;
        }

        // Step B: Check if device location services (GPS) are enabled
        const isLocationServicesEnabled = await Location.hasServicesEnabledAsync();
        if (!isLocationServicesEnabled) {
          setGpsDisabled(true);
          setLocationError('GPS is disabled on your device. Please turn on Location services in High Accuracy mode.');
          await pauseOnLocationOff('Device GPS turned off');

          if (shouldPrompt && !isPromptingLocationRef.current) {
            isPromptingLocationRef.current = true;
            try {
              const turnedOn = await promptEnableLocationServices();
              if (turnedOn) {
                setGpsDisabled(false);
                setLocationError(null);
                isVerifyingRef.current = false;
                return checkLocationAndGeofence(false, false);
              }
            } finally {
              isPromptingLocationRef.current = false;
            }
          }
          return;
        }

        // Step C: Fetch active offices list if not already cached
        let currentOffices = officesCacheRef.current;
        if (currentOffices.length === 0 || forceRefreshOffices) {
          try {
            currentOffices = await getOffices();
            officesCacheRef.current = currentOffices;
            setOffices(currentOffices);
          } catch {
            // non-fatal, will attempt resolveEmployeeOffice
          }
        }

        // Step D: Strictly resolve employee's assigned offices (multi-location access)
        const activeProfile = employeeProfileRef.current;
        let assignedList = await resolveEmployeeOffices(activeProfile, currentOffices);
        if (assignedList.length === 0 && !forceRefreshOffices) {
          try {
            const refreshedOffices = await getOffices();
            officesCacheRef.current = refreshedOffices;
            setOffices(refreshedOffices);
            assignedList = await resolveEmployeeOffices(activeProfile, refreshedOffices);
          } catch {
            // non-fatal
          }
        }
        setAssignedOfficesList(assignedList);

        // If no office is assigned to employee, stop here and leave geofenceResult null
        if (assignedList.length === 0) {
          setAssignedOffice(null);
          setGeofenceResult(null);
          const profileClaimsOffice = Boolean(
            activeProfile?.officeLocationId ||
              activeProfile?.primaryOfficeId ||
              activeProfile?.assignedOffice?.id ||
              activeProfile?.assignedOffice?.code ||
              (Array.isArray(activeProfile?.assignedOffices) &&
                activeProfile.assignedOffices.length > 0) ||
              (Array.isArray(activeProfile?.officeIds) && activeProfile.officeIds.length > 0),
          );
          if (profileClaimsOffice) {
            setApiError(true);
            setLocationError('Could not load assigned office details. Tap to retry.');
          }
          return;
        }

        // Step E: Get current GPS position with High accuracy (with indoor Balanced/last-known fallback)
        let pos: Location.LocationObject | null = null;
        try {
          pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });
        } catch {
          try {
            pos = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
          } catch {
            pos = await Location.getLastKnownPositionAsync({ maxAge: 120000 });
          }
        }
        if (!pos) {
          throw new Error('Could not acquire device GPS location.');
        }
        if (Boolean((pos as any)?.mocked)) {
          Alert.alert(
            "Security Alert",
            "Spoofed or Mock Location detected! Please disable fake GPS apps to record attendance."
          );
          setGeofenceResult(null);
          setApiError(true);
          setLocationError('Spoofed or Mock Location detected. Disable fake GPS apps.');
          return;
        }
        setLocation(pos.coords);
        locationRef.current = pos.coords;
        void saveLastLocationFix({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy ?? 10,
          altitudeMeters: pos.coords.altitude ?? undefined,
          timestamp: new Date().toISOString(),
        });

        // Step F: Call geofence-service verify endpoint across assigned offices
        // If employee is physically inside ANY assigned workplace (Place A or Place B), detect that office!
        try {
          const safeAccuracy = Math.min(Math.round(pos.coords.accuracy ?? 10), 30);
          let targetOffice: Office = assignedList[0];
          let finalResult: VerifyLocationResult | null = null;
          let minDistance = Infinity;

          // If session is already active at a specific office, check that office first
          const currentSession = activeSessionRef.current;
          const sessionOfficeId = currentSession?.officeId?.toLowerCase();
          const priorityList = sessionOfficeId
            ? [
              ...assignedList.filter(
                (o) =>
                  o.id?.toLowerCase() === sessionOfficeId ||
                  o.code?.toLowerCase() === sessionOfficeId,
              ),
              ...assignedList.filter(
                (o) =>
                  o.id?.toLowerCase() !== sessionOfficeId &&
                  o.code?.toLowerCase() !== sessionOfficeId,
              ),
            ]
            : assignedList;

          for (const off of priorityList) {
            try {
              const res = await verifyLocation({
                officeId: off.code || off.id,
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracyMeters: safeAccuracy,
                altitudeMeters: pos.coords.altitude ?? undefined,
              });

              if (res.isInside) {
                targetOffice = off;
                finalResult = res;
                break;
              }

              const dist =
                typeof res.distanceToBoundaryMeters === 'number'
                  ? res.distanceToBoundaryMeters
                  : Infinity;
              if (!finalResult || dist < minDistance) {
                minDistance = dist;
                targetOffice = off;
                finalResult = res;
              }
            } catch (officeErr) {
              console.warn(`Could not verify geofence for office ${off.code || off.id}:`, officeErr);
            }
          }

          if (!finalResult) {
            finalResult = await verifyLocation({
              officeId: targetOffice.code || targetOffice.id,
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracyMeters: safeAccuracy,
              altitudeMeters: pos.coords.altitude ?? undefined,
            });
          }

          setAssignedOffice(targetOffice);
          setGeofenceResult(finalResult);
          const result = finalResult;
          setApiError(false);

          // Automated Geofence Transition:
          // Outside boundary -> Auto-pause WORKING session (with debounce tolerance)
          // Return inside boundary -> Auto-resume PAUSED session (immediate)
          const activeSessionForTransition = activeSessionRef.current;
          if (activeSessionForTransition && !isTransitioningRef.current) {
            const empId = activeProfile?.employeeCode || activeProfile?.id;
            const officeTarget = targetOffice.code || targetOffice.id;

            if (activeSessionForTransition.status === 'WORKING' && !result.isInside) {
              // Tolerance: Filter momentary GPS indoor drift.
              // Require 2 consecutive checks outside (~60s) before auto-pausing,
              // unless employee is clearly far outside (>100m).
              consecutiveOutsideCountRef.current += 1;
              const isFarOutside =
                typeof result.distanceToBoundaryMeters === 'number' &&
                result.distanceToBoundaryMeters > 100;

              if (consecutiveOutsideCountRef.current >= 2 || isFarOutside) {
                consecutiveOutsideCountRef.current = 0;
                isTransitioningRef.current = true;
                try {
                  const updated = await recordGeofenceExit(
                    {
                      officeId: officeTarget,
                      clientEventId: generateUUID(),
                      location: {
                        latitude: pos.coords.latitude,
                        longitude: pos.coords.longitude,
                        accuracyMeters: safeAccuracy,
                        timestamp: new Date().toISOString(),
                      },
                    },
                    empId,
                  );
                  updateSessionAndWorkingSeconds(updated);
                  void loadAttendance();
                  setSessionStatusBanner({
                    type: 'PAUSED',
                    message: 'Outside office boundary: Working timer paused automatically.',
                  });
                } catch (exitErr) {
                  console.warn('Auto geofence-exit error:', exitErr);
                } finally {
                  isTransitioningRef.current = false;
                }
              }
            } else if (activeSessionForTransition.status === 'PAUSED' && result.isInside) {
              // Reset outside counter and immediately resume
              consecutiveOutsideCountRef.current = 0;
              isTransitioningRef.current = true;
              try {
                const updated = await recordGeofenceReturn(
                  {
                    officeId: officeTarget,
                    clientEventId: generateUUID(),
                    location: {
                      latitude: pos.coords.latitude,
                      longitude: pos.coords.longitude,
                      accuracyMeters: safeAccuracy,
                      timestamp: new Date().toISOString(),
                    },
                  },
                  empId,
                );
                updateSessionAndWorkingSeconds(updated);
                void loadAttendance();
                setSessionStatusBanner({
                  type: 'RESUMED',
                  message: 'Returned inside office boundary: Working timer resumed.',
                });
              } catch (returnErr) {
                console.warn('Auto geofence-return error:', returnErr);
              } finally {
                isTransitioningRef.current = false;
              }
            } else if (result.isInside) {
              // Inside and working normally — reset tolerance counter and send live heartbeat
              consecutiveOutsideCountRef.current = 0;
              try {
                const hbRes = await sendAttendanceHeartbeat(
                  {
                    officeId: officeTarget,
                    locationEnabled: true,
                    location: {
                      latitude: pos.coords.latitude,
                      longitude: pos.coords.longitude,
                      accuracyMeters: safeAccuracy,
                      timestamp: new Date().toISOString(),
                    },
                  },
                  empId,
                );
                markHeartbeatSentNow();
                if (hbRes.session) {
                  updateSessionAndWorkingSeconds(hbRes.session);
                }
              } catch {
                // Non-fatal: background heartbeat / watchdog keeps server in sync
              }
            }
          }
        } catch (geoErr) {
          setApiError(true);
          setGeofenceResult(null);
          setLocationError(getErrorMessage(geoErr, 'Could not verify location with server.'));
        }
      } catch (err: unknown) {
        setLocationError(getErrorMessage(err, 'Failed to acquire GPS location.'));
        setApiError(true);
      } finally {
        isVerifyingRef.current = false;
        setVerifyingGeofence(false);
        if (pendingReverifyRef.current) {
          pendingReverifyRef.current = false;
          void checkLocationAndGeofence(true, false);
        }
      }
    },
    [employeeProfile],
  );

  // Refresh all state (attendance + geofence + profile + unread notifications)
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const latestProfile = await refreshProfile();
      if (latestProfile) {
        employeeProfileRef.current = latestProfile;
      }
    } catch {
      // non-fatal
    }
    try {
      await Promise.all([loadAttendance(), checkLocationAndGeofence(true), loadUnreadCount()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshProfile, loadAttendance, checkLocationAndGeofence, loadUnreadCount]);

  // Initial load - runs strictly once on mount
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      try {
        const latestProfile = await refreshProfile();
        if (latestProfile) {
          employeeProfileRef.current = latestProfile;
        }
      } catch {
        // non-fatal
      }
      if (isMounted) {
        loadAttendance();
        checkLocationAndGeofence(true);
        loadUnreadCount();
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-verify strictly when employee office location identity changes
  const officeKey = `${employeeProfile?.officeLocationId || ''}_${employeeProfile?.officeLocationName || ''}_${employeeProfile?.assignedOffice?.id || ''}_${(employeeProfile?.assignedOffices || []).map((o) => o.code || o.id).join(',')}_${(employeeProfile?.officeIds || []).join(',')}`;
  const lastOfficeKeyRef = useRef(officeKey);

  useEffect(() => {
    if (officeKey && officeKey !== lastOfficeKeyRef.current) {
      lastOfficeKeyRef.current = officeKey;
      void checkLocationAndGeofence(true);
    }
  }, [officeKey, checkLocationAndGeofence]);

  // Live timer effect for active working session
  useEffect(() => {
    if (activeSession && activeSession.status === 'WORKING') {
      timerRef.current = setInterval(() => {
        setWorkingSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [activeSession]);

  // Live countdown ticker for PAUSED session grace period
  useEffect(() => {
    if (activeSession && activeSession.status === 'PAUSED' && activeSession.currentGraceDeadline) {
      const calcRemaining = () => {
        const deadline = new Date(activeSession.currentGraceDeadline!).getTime();
        const diff = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
        return diff;
      };

      setGraceSecondsLeft(calcRemaining());
      const graceInterval = setInterval(() => {
        const rem = calcRemaining();
        setGraceSecondsLeft(rem);
        if (rem <= 0) {
          // Grace period elapsed - trigger reload to synchronize auto-checkout
          void loadAttendance();
        }
      }, 1000);

      return () => clearInterval(graceInterval);
    } else {
      setGraceSecondsLeft(null);
    }
  }, [activeSession?.status, activeSession?.currentGraceDeadline, loadAttendance]);

  // Helper to start native background location tracking with attractive foreground service
  const startBackgroundLocationTask = useCallback(async () => {
    try {
      startBackgroundHeartbeatLoop();
      await requestBackgroundLocationPermission();
      const hasStarted = await Location.hasStartedLocationUpdatesAsync(BG_LOCATION_TASK);
      if (hasStarted && bgTaskConfiguredRef.current) return;

      await Location.startLocationUpdatesAsync(BG_LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        timeInterval: 30000,
        distanceInterval: 0,
        deferredUpdatesInterval: 0,
        deferredUpdatesDistance: 0,
        showsBackgroundLocationIndicator: true,
        pausesUpdatesAutomatically: false,
        foregroundService: {
          notificationTitle: '🏢 Momo HRMS • Active Shift',
          notificationBody: 'Office geofence active • Background tracking running',
          notificationColor: palette.primary,
          killServiceOnDestroy: false,
        },
      });
      bgTaskConfiguredRef.current = true;
    } catch (err) {
      console.warn('[BgTask] Could not start background location task:', err);
    }
  }, []);

  // Helper to stop native background location tracking
  const stopBackgroundLocationTask = useCallback(async () => {
    try {
      bgTaskConfiguredRef.current = false;
      stopBackgroundHeartbeatLoop();
      const hasStarted = await Location.hasStartedLocationUpdatesAsync(BG_LOCATION_TASK);
      if (hasStarted) {
        await Location.stopLocationUpdatesAsync(BG_LOCATION_TASK);
      }
      await saveActiveSessionMeta(null);
    } catch (err) {
      console.warn('[BgTask] Could not stop background location task:', err);
    }
  }, []);

  // Start/stop background location task reactively alongside active session
  useEffect(() => {
    if (loadingAttendance) return;

    if (activeSession && (activeSession.status === 'WORKING' || activeSession.status === 'PAUSED')) {
      void startBackgroundLocationTask();
      const empId = employeeProfile?.employeeCode || employeeProfile?.id || user?.id || '';
      void saveActiveSessionMeta({
        sessionId: activeSession.id,
        employeeId: empId,
        officeId: activeSession.officeId,
        status: activeSession.status,
        checkInAt: activeSession.checkInAt,
      });
    } else {
      void stopBackgroundLocationTask();
    }
  }, [
    loadingAttendance,
    activeSession?.id,
    activeSession?.status,
    activeSession?.officeId,
    activeSession?.checkInAt,
    startBackgroundLocationTask,
    stopBackgroundLocationTask,
    employeeProfile?.employeeCode,
    employeeProfile?.id,
    user?.id,
  ]);

  // Continuous Geofence Monitoring for Active (WORKING or PAUSED) session
  useEffect(() => {
    if (!activeSession || (activeSession.status !== 'WORKING' && activeSession.status !== 'PAUSED')) {
      return;
    }

    let isMounted = true;
    let locationSub: Location.LocationSubscription | null = null;

    // Heartbeat check every 30 seconds ensures battery-efficient location tracking with tolerance for indoor GPS drift
    const heartbeatTimer = setInterval(() => {
      void checkLocationAndGeofence();
    }, 30000);

    void (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status === 'granted' && isMounted) {
          locationSub = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              distanceInterval: 15,
              timeInterval: 30000,
            },
            () => {
              void checkLocationAndGeofence();
            },
          );
        }
      } catch {
        // Heartbeat timer will handle periodic verification
      }
    })();

    // Listen to AppState transitions (e.g. returning from background, Quick Settings or Settings)
    const appStateSub = AppState.addEventListener('change', async (nextAppState) => {
      if (nextAppState === 'active' && isMounted) {
        await loadAttendance();
        const isServicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
        if (!isServicesEnabled) {
          void checkLocationAndGeofence(false, true);
          return;
        }
        void checkLocationAndGeofence();
      }
    });

    return () => {
      isMounted = false;
      clearInterval(heartbeatTimer);
      if (locationSub) {
        locationSub.remove();
      }
      appStateSub.remove();
    };
  }, [activeSession?.status, checkLocationAndGeofence]);

  // Open Camera for Attendance Verification
  const handleOpenAttendanceCamera = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Camera Access Required',
          'Camera access is required for attendance verification. Please enable camera in settings.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        cameraType: ImagePicker.CameraType.front,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.5,
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets[0]) {
        const asset = result.assets[0];
        const dataUri = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;
        setAttendancePhoto(dataUri);
      }
    } catch (err: unknown) {
      Alert.alert('Camera Error', getErrorMessage(err, 'Failed to launch camera.'));
    }
  };

  // Step 1: Initiate Check-In (Validate Geofence & Open Biometric Face Modal)
  const handleInitiateCheckIn = async () => {
    // 1. Verify device location services (GPS) are turned on
    const isLocationServicesEnabled = await Location.hasServicesEnabledAsync();
    if (!isLocationServicesEnabled) {
      const turnedOn = await promptEnableLocationServices();
      if (turnedOn) {
        await checkLocationAndGeofence(false, false);
      }
      return;
    }

    // 2. Verify location permissions
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') {
      const granted = await promptLocationPermission();
      if (granted) {
        await checkLocationAndGeofence(false, false);
      }
      return;
    }

    if (!assignedOffice) {
      Alert.alert(
        'No Office Assigned',
        'No office has been assigned to your account yet. Please contact your administrator.',
      );
      return;
    }

    if (!geofenceResult?.isInside) {
      const distance = geofenceResult?.distanceToBoundaryMeters
        ? ` (${Math.round(geofenceResult.distanceToBoundaryMeters)}m away)`
        : '';
      Alert.alert(
        'Outside Assigned Office',
        `You are outside your assigned office${distance}.\nPlease reach the office premises to mark attendance.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Refresh Location', onPress: () => void checkLocationAndGeofence(true, true) },
        ],
      );
      return;
    }

    if (!location) {
      Alert.alert('GPS Required', 'Please refresh your location to verify geofence before check-in.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Refresh Location', onPress: () => void checkLocationAndGeofence(true, true) },
      ]);
      return;
    }

    // Launch live biometric face recognition modal
    setFaceModalMode('checkIn');
    setFaceModalVisible(true);
  };

  // Step 2: Confirm Check-In with Face Verification Token
  const handleConfirmCheckIn = async (verificationToken?: string, photoUri?: string) => {
    setActionLoading(true);
    setFeedback(null);

    try {
      // Strictly collect all offices assigned to this employee
      const assignedCodes = new Set<string>();
      (assignedOfficesList || []).forEach((o) => {
        if (o.code) assignedCodes.add(o.code);
        if (o.id) assignedCodes.add(o.id);
      });
      (employeeProfile?.assignedOffices || []).forEach((o) => {
        if (o.code) assignedCodes.add(o.code);
        if (o.id) assignedCodes.add(o.id);
      });
      if (employeeProfile?.officeLocationId) assignedCodes.add(employeeProfile.officeLocationId);
      if (employeeProfile?.primaryOfficeId) assignedCodes.add(employeeProfile.primaryOfficeId);
      if (employeeProfile?.assignedOffice?.code) assignedCodes.add(employeeProfile.assignedOffice.code);
      if (employeeProfile?.assignedOffice?.id) assignedCodes.add(employeeProfile.assignedOffice.id);
      if (Array.isArray(employeeProfile?.officeIds)) {
        employeeProfile.officeIds.forEach((id) => assignedCodes.add(id));
      }

      // If geofence verified inside an assigned office, use that office
      let officeId: string | undefined;
      if (geofenceResult?.isInside && geofenceResult.officeId) {
        const detected = geofenceResult.officeId.trim().toLowerCase();
        const matched = Array.from(assignedCodes).find(
          (code) => code.trim().toLowerCase() === detected,
        );
        if (matched) {
          officeId = matched;
        }
      }

      // Otherwise pick primary assigned office or first assigned office
      if (!officeId) {
        officeId =
          (assignedOffice?.code && assignedCodes.has(assignedOffice.code) ? assignedOffice.code : null) ||
          (assignedOffice?.id && assignedCodes.has(assignedOffice.id) ? assignedOffice.id : null) ||
          employeeProfile?.officeLocationId ||
          employeeProfile?.primaryOfficeId ||
          employeeProfile?.assignedOffice?.code ||
          employeeProfile?.assignedOffice?.id ||
          (Array.isArray(employeeProfile?.officeIds) && employeeProfile.officeIds[0]) ||
          Array.from(assignedCodes)[0] ||
          'OFFICE-001';
      }

      // Fallback token if not passed directly from Face AI verification
      let finalVerificationToken = verificationToken;
      if (!finalVerificationToken && attendancePhoto) {
        try {
          const tokenRes = await getAttendanceToken(attendancePhoto);
          finalVerificationToken = tokenRes.token;
        } catch {
          // Handled in attendanceApi
        }
      }

      const empCode =
        employeeProfile?.employeeCode ||
        employeeProfile?.id ||
        user?.username ||
        user?.email;

      const safeAccuracy = Math.min(Math.round(location?.accuracy ?? 10), 30);
      const session = await checkInAttendance(
        {
          officeId,
          clientEventId: generateUUID(),
          faceVerificationToken: finalVerificationToken,
          location: {
            latitude: location!.latitude,
            longitude: location!.longitude,
            accuracyMeters: safeAccuracy,
            timestamp: new Date().toISOString(),
          },
        },
        empCode,
      );

      setActiveSession(session);
      if (location) {
        void saveLastLocationFix({
          latitude: location.latitude,
          longitude: location.longitude,
          accuracyMeters: safeAccuracy,
          timestamp: new Date().toISOString(),
        });
      }
      void startBackgroundLocationTask();
      const checkInTime = formatTime(session.checkInAt);
      setIsCheckInModalVisible(false);
      setAttendancePhoto(null);

      // Show Check-in Successful modal
      setCheckInSuccessModal({ checkInTime });

      setFeedback({ message: 'Checked in successfully! Have a productive day.', type: 'success' });
      await loadAttendance();
      await loadUnreadCount();
    } catch (err: unknown) {
      setFeedback({
        message: getErrorMessage(err, 'Check-in failed. Please verify GPS and try again.'),
        type: 'error',
      });
      Alert.alert('Check-In Failed', getErrorMessage(err, 'Unable to mark check-in.'));
    } finally {
      setActionLoading(false);
    }
  };

  // Step 3: Initiate Check-Out with Face Verification
  const handleInitiateCheckOut = () => {
    Alert.alert(
      "Today's Attendance Check-Out",
      `Check-in: ${formatTime(activeSession?.checkInAt)}\nWorking Duration: ${formatClock(workingSeconds)}\n\nFace biometric verification is required to complete check-out. Proceed to camera?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Verify Face & Check Out',
          onPress: () => {
            setFaceModalMode('checkOut');
            setFaceModalVisible(true);
          },
        },
      ],
    );
  };

  // Step 4: Confirm Check-Out (executed after face verification)
  const handleCheckOut = async (verificationToken?: string) => {
    if (!location) {
      await checkLocationAndGeofence();
    }

    setActionLoading(true);
    setFeedback(null);

    try {
      const checkInFormatted = formatTime(activeSession?.checkInAt);
      const officeId =
        activeSession?.officeId ||
        (geofenceResult?.isInside && geofenceResult.officeId) ||
        assignedOffice?.code ||
        assignedOffice?.id ||
        employeeProfile?.officeLocationId ||
        employeeProfile?.primaryOfficeId ||
        employeeProfile?.assignedOffice?.code ||
        employeeProfile?.assignedOffice?.id ||
        (Array.isArray(employeeProfile?.officeIds) && employeeProfile.officeIds[0]) ||
        'OFFICE-001';

      const empCode =
        employeeProfile?.employeeCode ||
        employeeProfile?.id ||
        user?.username ||
        user?.email;

      const safeAccuracy = Math.min(Math.round(location?.accuracy ?? 10), 30);
      await checkOutAttendance(
        {
          officeId,
          clientEventId: generateUUID(),
          location: {
            latitude: location?.latitude ?? 0,
            longitude: location?.longitude ?? 0,
            accuracyMeters: safeAccuracy,
            timestamp: new Date().toISOString(),
          },
        },
        empCode,
      );

      const checkOutTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const durationFormatted = formatClock(workingSeconds);

      setActiveSession(null);
      void stopBackgroundLocationTask();
      setCheckOutSuccessModal({
        checkInTime: checkInFormatted,
        checkOutTime,
        duration: durationFormatted,
      });

      setFeedback({ message: 'Checked out successfully. Time logged for today.', type: 'success' });
      await loadAttendance();
      await loadUnreadCount();
    } catch (err: unknown) {
      setFeedback({
        message: getErrorMessage(err, 'Check-out failed. Please try again.'),
        type: 'error',
      });
      Alert.alert('Check-Out Failed', getErrorMessage(err, 'Unable to record check-out.'));
    } finally {
      setActionLoading(false);
    }
  };

  // Determine current UI geofence state (States 1 to 6)
  const isWorking = activeSession?.status === 'WORKING';
  const isPaused = activeSession?.status === 'PAUSED';
  const hasAssignedOffice = Boolean(
    assignedOffice ||
    assignedOfficesList.length > 0 ||
    employeeProfile?.officeLocationId ||
    employeeProfile?.primaryOfficeId ||
    employeeProfile?.assignedOffice?.id ||
    (Array.isArray(employeeProfile?.assignedOffices) && employeeProfile.assignedOffices.length > 0) ||
    (Array.isArray(employeeProfile?.officeIds) && employeeProfile.officeIds.length > 0),
  );

  let geofenceUIState: GeofenceUIState = 'NO_OFFICE';
  if (!hasAssignedOffice) {
    geofenceUIState = 'NO_OFFICE';
  } else if (verifyingGeofence) {
    geofenceUIState = 'CHECKING';
  } else if (permissionDenied) {
    geofenceUIState = 'PERMISSION_DENIED';
  } else if (gpsDisabled) {
    geofenceUIState = 'GPS_DISABLED';
  } else if (apiError) {
    geofenceUIState = 'API_ERROR';
  } else if (!geofenceResult) {
    geofenceUIState = 'CHECKING';
  } else if (geofenceResult.isInside) {
    geofenceUIState = 'INSIDE';
  } else {
    geofenceUIState = 'OUTSIDE';
  }

  const isInside = geofenceUIState === 'INSIDE';

  // Compute office location coordinates & geofence radius
  const officeMetrics = assignedOffice ? computeOfficeLocationAndRadius(assignedOffice) : null;

  const latestSession = todayData?.sessions[todayData.sessions.length - 1];
  const isAutoCheckedOut = latestSession?.status === 'AUTO_CHECKED_OUT';

  const employeeName =
    employeeProfile?.firstName ||
    user?.fullName?.split(' ')[0] ||
    'Employee';

  const officeDisplayName =
    assignedOffice?.name ||
    employeeProfile?.officeLocationName ||
    employeeProfile?.assignedOffice?.name ||
    'Assigned Office';

  const isUuid = (val?: string | null) =>
    !!val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());

  const rawOfficeCode =
    assignedOffice?.code ||
    employeeProfile?.assignedOffice?.code ||
    (!isUuid(employeeProfile?.officeLocationId) ? employeeProfile?.officeLocationId : null);

  const officeDisplayCode = rawOfficeCode || '';

  return (
    <SafeAreaView style={styles.safe}>
      {/* Floating In-App Alert Toast */}
      <InAppNotificationBanner
        alert={inAppAlert}
        onDismiss={() => setInAppAlert(null)}
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[palette.primary]}
          />
        }
      >
        {/* Top Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.greeting}>
              Hello, {employeeName} 👋
            </Text>
            <Text style={styles.subGreeting}>
              {employeeProfile?.jobTitle || 'Intern Trainee'}
              {employeeProfile?.department ? ` • ${employeeProfile.department.name}` : ''}
            </Text>
          </View>

          {/* Top-Right Profile / Drawer Trigger */}
          <TouchableOpacity
            style={styles.profileBtn}
            activeOpacity={0.8}
            onPress={() => {
              void loadUnreadCount();
              setIsDrawerVisible(true);
            }}
            accessibilityLabel="Open user menu"
          >
            {employeeProfile?.profilePhotoUrl ? (
              <Avatar.Image
                size={44}
                source={{ uri: employeeProfile.profilePhotoUrl }}
                style={styles.avatar}
              />
            ) : (
              <Avatar.Text
                size={44}
                label={getInitials()}
                style={styles.avatar}
                labelStyle={styles.avatarLabel}
              />
            )}
            {unreadCount > 0 && (
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {feedback && (
          <ErrorMessage
            message={feedback.message}
            variant={feedback.type === 'success' ? 'info' : 'error'}
          />
        )}

        {/* SECTION 6 — LOCATION PERMISSION & GPS BANNER */}
        {permissionDenied && (
          <Card style={styles.permissionCard} mode="outlined">
            <Card.Content style={styles.permissionContent}>
              <View style={styles.permissionIconWrap}>
                <MaterialCommunityIcons name="map-marker-alert-outline" size={24} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.permissionTitle}>Location Access Required</Text>
                <Text style={styles.permissionText}>
                  Location access is required to verify that you are at your assigned office. Please enable location permissions in your device settings.
                </Text>
                <View style={styles.permissionActions}>
                  <TouchableOpacity
                    style={styles.settingsBtn}
                    onPress={() => void promptLocationPermission()}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.settingsBtnText}>Enable Permission</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.recheckBtn}
                    onPress={() => void checkLocationAndGeofence(true, true)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.recheckBtnText}>Try Again</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Card.Content>
          </Card>
        )}

        {gpsDisabled && (
          <Card style={styles.permissionCard} mode="outlined">
            <Card.Content style={styles.permissionContent}>
              <View style={styles.permissionIconWrap}>
                <MaterialCommunityIcons name="crosshairs-gps" size={24} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.permissionTitle}>GPS Disabled</Text>
                <Text style={styles.permissionText}>
                  GPS is disabled on your device. Please turn on location services in High Accuracy mode to verify office presence.
                </Text>
                <View style={styles.permissionActions}>
                  <TouchableOpacity
                    style={styles.settingsBtn}
                    onPress={async () => {
                      const enabled = await promptEnableLocationServices();
                      if (enabled) {
                        await checkLocationAndGeofence(true, false);
                      }
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.settingsBtnText}>Turn On Location</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.recheckBtn}
                    onPress={() => void checkLocationAndGeofence(true, true)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.recheckBtnText}>Re-check GPS</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Card.Content>
          </Card>
        )}

        {/* UNIFIED COMPACT ASSIGNED WORKPLACE & GEOFENCE STATUS CARD */}
        <Card style={styles.officeCard} mode="outlined">
          <Card.Content style={styles.officeCardContent}>
            {/* Header: Title + Live Status Pill */}
            <View style={styles.officeCardHeader}>
              <View style={styles.officeTitleRow}>
                <MaterialCommunityIcons name="office-building" size={17} color={palette.primary} />
                <Text style={styles.officeSectionTitle}>ASSIGNED WORKPLACE</Text>
              </View>

              {hasAssignedOffice ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {assignedOfficesList.length > 1 && (
                    <View style={styles.multiOfficeBadge}>
                      <Text style={styles.multiOfficeBadgeText}>
                        {assignedOfficesList.length} Workplaces
                      </Text>
                    </View>
                  )}
                  {geofenceUIState === 'INSIDE' ? (
                    <View style={styles.activeBadge}>
                      <View style={styles.activeBadgeDot} />
                      <Text style={styles.activeBadgeText}>Inside Office</Text>
                    </View>
                  ) : geofenceUIState === 'OUTSIDE' ? (
                    <View style={styles.outsidePill}>
                      <View style={styles.outsideDot} />
                      <Text style={styles.outsidePillText}>Outside Office</Text>
                    </View>
                  ) : geofenceUIState === 'CHECKING' ? (
                    <View style={styles.checkingPill}>
                      <ActivityIndicator size={10} color={palette.primary} />
                      <Text style={styles.checkingPillText}>Verifying...</Text>
                    </View>
                  ) : (
                    <View style={styles.unassignedBadge}>
                      <Text style={styles.unassignedBadgeText}>
                        {assignedOffice?.isActive !== false ? 'Active' : 'Inactive'}
                      </Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.unassignedBadge}>
                  <Text style={styles.unassignedBadgeText}>Not Assigned</Text>
                </View>
              )}
            </View>

            <Divider style={styles.officeDivider} />

            {hasAssignedOffice ? (
              <View>
                {/* Multi-Location Switcher Chips if employee has more than 1 assigned office */}
                {assignedOfficesList.length > 1 && (
                  <View style={styles.multiOfficeChipRow}>
                    {assignedOfficesList.map((off) => {
                      const isCurrent =
                        (assignedOffice?.id && off.id && assignedOffice.id === off.id) ||
                        (assignedOffice?.code &&
                          off.code &&
                          assignedOffice.code.toLowerCase() === off.code.toLowerCase());
                      const isInsideThis = isCurrent && geofenceResult?.isInside;
                      return (
                        <TouchableOpacity
                          key={off.id || off.code}
                          style={[
                            styles.multiOfficeChip,
                            isCurrent && styles.multiOfficeChipSelected,
                            isInsideThis && styles.multiOfficeChipInside,
                          ]}
                          onPress={() => {
                            setAssignedOffice(off);
                            if (location) {
                              void verifyLocation({
                                officeId: off.code || off.id,
                                latitude: location.latitude,
                                longitude: location.longitude,
                                accuracyMeters: Math.min(Math.round(location.accuracy ?? 10), 30),
                                altitudeMeters: location.altitude ?? undefined,
                              })
                                .then((res) => setGeofenceResult(res))
                                .catch((e) => console.warn('Office switch verify error:', e));
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <MaterialCommunityIcons
                            name={isInsideThis ? 'check-circle' : isCurrent ? 'office-building-marker' : 'office-building'}
                            size={13}
                            color={isInsideThis ? '#15803D' : isCurrent ? palette.primary : palette.muted}
                          />
                          <Text
                            style={[
                              styles.multiOfficeChipText,
                              isCurrent && styles.multiOfficeChipTextSelected,
                              isInsideThis && styles.multiOfficeChipTextInside,
                            ]}
                          >
                            {off.name || off.code}
                          </Text>
                          {isInsideThis && <View style={styles.chipInsideDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}

                {/* Office Name, Details & Single Refresh Button */}
                <View style={styles.officeMainRow}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.officeNameText}>{officeDisplayName}</Text>
                    <Text style={styles.officeCodeText}>
                      {officeDisplayCode ? `Code: ${officeDisplayCode}` : ''}
                      {officeMetrics?.radiusMeters ? ` • Radius: ${officeMetrics.radiusMeters}m` : ''}
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={styles.refreshOfficeBtn}
                    onPress={() => void checkLocationAndGeofence(true, true)}
                    disabled={verifyingGeofence}
                    activeOpacity={0.7}
                  >
                    {verifyingGeofence ? (
                      <ActivityIndicator size={12} color={palette.primary} />
                    ) : (
                      <MaterialCommunityIcons
                        name="crosshairs-gps"
                        size={14}
                        color={palette.primary}
                      />
                    )}
                    <Text style={styles.refreshOfficeText}>
                      {verifyingGeofence ? 'Checking' : 'Refresh GPS'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Compact Geofence Status Strip */}
                {geofenceUIState === 'INSIDE' && (
                  <View style={styles.insideNoticeCompact}>
                    <MaterialCommunityIcons name="check-circle" size={14} color={palette.success} />
                    <Text style={styles.insideTextCompact}>
                      Verified inside boundary
                      {location?.accuracy ? ` (±${Math.round(location.accuracy)}m)` : ''}
                    </Text>
                  </View>
                )}

                {geofenceUIState === 'OUTSIDE' && (
                  <View style={styles.outsideNoticeCompact}>
                    <MaterialCommunityIcons name="alert-circle-outline" size={14} color="#D97706" />
                    <Text style={styles.outsideTextCompact}>
                      Outside boundary
                      {typeof geofenceResult?.distanceToBoundaryMeters === 'number'
                        ? ` (~${Math.round(geofenceResult.distanceToBoundaryMeters)}m away)`
                        : ''}
                    </Text>
                  </View>
                )}

                {geofenceUIState === 'CHECKING' && (
                  <View style={styles.checkingNoticeCompact}>
                    <ActivityIndicator size={12} color={palette.primary} />
                    <Text style={styles.checkingTextCompact}>Verifying location...</Text>
                  </View>
                )}

                {(geofenceUIState === 'PERMISSION_DENIED' || geofenceUIState === 'GPS_DISABLED') && (
                  <TouchableOpacity
                    onPress={() => {
                      if (permissionDenied) {
                        void Linking.openSettings();
                      } else {
                        void checkLocationAndGeofence();
                      }
                    }}
                    style={styles.errorNoticeCompact}
                  >
                    <MaterialCommunityIcons name="crosshairs-gps" size={14} color={palette.error} />
                    <Text style={styles.errorTextCompact}>
                      {permissionDenied ? 'Permission needed • Tap to open settings' : 'GPS off • Tap to retry'}
                    </Text>
                  </TouchableOpacity>
                )}

                {geofenceUIState === 'API_ERROR' && (
                  <TouchableOpacity onPress={() => void checkLocationAndGeofence(true, true)} style={styles.errorNoticeCompact}>
                    <MaterialCommunityIcons name="cloud-alert" size={14} color={palette.error} />
                    <Text style={styles.errorTextCompact}>Verification error • Tap to retry</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              /* No Office Assigned Empty State */
              <View style={styles.noOfficeBox}>
                <View style={styles.noOfficeIconWrap}>
                  <MaterialCommunityIcons name="office-building-marker-outline" size={24} color="#D97706" />
                </View>
                <Text style={styles.noOfficeTitle}>No Office Assigned</Text>
                <Text style={styles.noOfficeDesc}>
                  Please contact your administrator to allocate an office location.
                </Text>
                <TouchableOpacity
                  style={styles.noOfficeRefreshBtn}
                  onPress={handleRefresh}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons name="refresh" size={14} color={palette.primary} />
                  <Text style={styles.noOfficeRefreshText}>Check for Assignment</Text>
                </TouchableOpacity>
              </View>
            )}
          </Card.Content>
        </Card>

        {/* SECTION 8 — WORKING DURATION & DYNAMIC ACTION BUTTON CARD */}
        <Card style={styles.trackerCard} mode="elevated">
          <Card.Content style={styles.trackerContent}>
            <Text style={styles.trackerHeading}>Today's Working Duration</Text>

            {/* LIVE TICKING CLOCK */}
            <View style={styles.clockContainer}>
              <Text style={styles.clockText}>{formatClock(workingSeconds)}</Text>
              {isWorking ? (
                <View style={styles.liveIndicator}>
                  <View style={styles.pulsingDot} />
                  <Text style={styles.liveText}>RECORDING LIVE</Text>
                </View>
              ) : isPaused ? (
                <View style={[styles.autoCheckOutBadge, { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' }]}>
                  <MaterialCommunityIcons name="pause-circle-outline" size={13} color="#D97706" />
                  <Text style={[styles.autoCheckOutText, { color: '#B45309' }]}>PAUSED (OUTSIDE GEOFENCE)</Text>
                </View>
              ) : isAutoCheckedOut ? (
                <View style={styles.autoCheckOutBadge}>
                  <MaterialCommunityIcons name="clock-alert-outline" size={13} color="#D97706" />
                  <Text style={styles.autoCheckOutText}>AUTOMATICALLY CHECKED OUT</Text>
                </View>
              ) : null}
            </View>

            {/* SPECIAL CONDITION WORKING HOURS BREAKDOWN */}
            {Boolean(
              todayData?.totalSpecialConditionSecondsToday &&
              todayData.totalSpecialConditionSecondsToday > 0,
            ) && (
                <View style={styles.specialConditionCard}>
                  <View style={styles.specialConditionHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <MaterialCommunityIcons
                        name="star-circle"
                        size={18}
                        color="#7C3AED"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.specialConditionTitle}>
                        Special Condition Working Hours
                      </Text>
                    </View>
                    <View style={styles.specialConditionBadge}>
                      <Text style={styles.specialConditionBadgeText}>HR APPROVED</Text>
                    </View>
                  </View>

                  <View style={styles.specialConditionRow}>
                    <View style={styles.specialConditionStat}>
                      <Text style={styles.specialConditionStatLabel}>Regular</Text>
                      <Text style={styles.specialConditionStatVal}>
                        {formatClock(
                          todayData?.totalRegularWorkingSecondsToday ??
                          Math.max(
                            0,
                            workingSeconds -
                            (todayData?.totalSpecialConditionSecondsToday || 0),
                          ),
                        )}
                      </Text>
                    </View>

                    <View style={styles.specialConditionDivider} />

                    <View style={styles.specialConditionStat}>
                      <Text style={styles.specialConditionStatLabel}>Special Credit</Text>
                      <Text
                        style={[
                          styles.specialConditionStatVal,
                          { color: '#7C3AED' },
                        ]}
                      >
                        +{formatClock(todayData?.totalSpecialConditionSecondsToday || 0)}
                      </Text>
                    </View>

                    <View style={styles.specialConditionDivider} />

                    <View style={styles.specialConditionStat}>
                      <Text style={styles.specialConditionStatLabel}>Total Hours</Text>
                      <Text
                        style={[
                          styles.specialConditionStatVal,
                          { color: palette.primary, fontWeight: '800' },
                        ]}
                      >
                        {formatClock(workingSeconds)}
                      </Text>
                    </View>
                  </View>

                  {Boolean(
                    todayData?.sessions?.find((s) => s.specialConditionReason)
                      ?.specialConditionReason,
                  ) && (
                      <Text style={styles.specialConditionReasonText}>
                        Note: "
                        {
                          todayData?.sessions?.find((s) => s.specialConditionReason)
                            ?.specialConditionReason
                        }
                        "
                      </Text>
                    )}
                </View>
              )}

            {/* STATUS BANNER NOTIFICATION */}
            {sessionStatusBanner && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: sessionStatusBanner.type === 'PAUSED' ? '#FEF3C7' : '#DCFCE7',
                  borderWidth: 1,
                  borderColor: sessionStatusBanner.type === 'PAUSED' ? '#F59E0B' : '#22C55E',
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: 12,
                }}
              >
                <MaterialCommunityIcons
                  name={sessionStatusBanner.type === 'PAUSED' ? 'pause-circle' : 'play-circle'}
                  size={20}
                  color={sessionStatusBanner.type === 'PAUSED' ? '#D97706' : '#16A34A'}
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 13,
                    fontWeight: '600',
                    color: sessionStatusBanner.type === 'PAUSED' ? '#92400E' : '#166534',
                  }}
                >
                  {sessionStatusBanner.message}
                </Text>
                <TouchableOpacity onPress={() => setSessionStatusBanner(null)}>
                  <MaterialCommunityIcons name="close" size={16} color="#64748B" />
                </TouchableOpacity>
              </View>
            )}

            {/* DYNAMIC ACTION BUTTON WITH 6 STATES + APPROVED LEAVE GUARD */}
            <View style={styles.actionContainer}>
              {todayApprovedLeave && todayApprovedLeave.dayType === 'FULL_DAY' && !isWorking && !isPaused ? (
                <View
                  style={{
                    backgroundColor: '#EEF2FF',
                    borderWidth: 1,
                    borderColor: '#C7D2FE',
                    borderRadius: 14,
                    padding: 16,
                    alignItems: 'center',
                  }}
                >
                  <MaterialCommunityIcons name="beach" size={28} color="#4F46E5" />
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#312E81', marginTop: 6 }}>
                    On Approved Leave Today
                  </Text>
                  <Text style={{ fontSize: 12, color: '#4338CA', textAlign: 'center', marginTop: 4 }}>
                    {todayApprovedLeave.leaveType.replace('_', '-')} Leave • Check-in is disabled for full-day approved leave.
                  </Text>
                </View>
              ) : isWorking ? (
                // Checked In -> Check Out Action
                <View>
                  <AppButton
                    onPress={handleInitiateCheckOut}
                    loading={actionLoading}
                    disabled={actionLoading}
                    style={[styles.actionBtn, { backgroundColor: palette.error }]}
                    textColor="#FFFFFF"
                  >
                    Check Out Now
                  </AppButton>
                  <Text style={styles.actionSubtitle}>
                    Session active since {formatTime(activeSession?.checkInAt)}
                  </Text>
                </View>
              ) : isPaused ? (
                // Paused Session -> Live Grace Period Countdown Card & Actions
                <View>
                  <View style={styles.graceCard}>
                    <View style={styles.graceHeader}>
                      <MaterialCommunityIcons name="timer-sand" size={24} color="#D97706" />
                      <Text style={styles.graceTitle}>Grace Period Active (Timer Paused)</Text>
                    </View>

                    <View style={styles.graceTimerWrap}>
                      <Text
                        style={[
                          styles.graceTimerDigits,
                          graceSecondsLeft !== null && graceSecondsLeft < 180 ? styles.graceTimerDigitsUrgent : null,
                        ]}
                      >
                        {graceSecondsLeft !== null ? formatCountdown(graceSecondsLeft) : '—:—'}
                      </Text>
                      <Text style={styles.graceTimerLabel}>
                        {graceSecondsLeft !== null && graceSecondsLeft <= 0
                          ? 'GRACE PERIOD EXPIRED — AUTO-CHECKOUT IN PROGRESS'
                          : 'GRACE TIME REMAINING TO RETURN TO OFFICE'}
                      </Text>
                    </View>

                    <Text style={styles.graceDesc}>
                      You are currently outside your assigned office ({officeDisplayName}). Working hours are paused. Return inside the office boundary to automatically resume tracking.
                    </Text>

                    {Boolean(activeSession?.currentGraceDeadline) && (
                      <View style={styles.graceDeadlineRow}>
                        <MaterialCommunityIcons name="clock-alert-outline" size={16} color="#B45309" />
                        <Text style={styles.graceDeadlineText}>
                          Auto-checkout deadline: {formatTime(activeSession?.currentGraceDeadline)}
                        </Text>
                      </View>
                    )}

                    <View style={styles.graceBtnRow}>
                      <TouchableOpacity
                        style={styles.graceResumeBtn}
                        onPress={() => void checkLocationAndGeofence()}
                        disabled={verifyingGeofence}
                        activeOpacity={0.8}
                      >
                        <MaterialCommunityIcons
                          name={verifyingGeofence ? 'progress-clock' : 'crosshairs-gps'}
                          size={18}
                          color="#FFFFFF"
                        />
                        <Text style={styles.graceResumeBtnText}>
                          {verifyingGeofence ? 'Verifying...' : 'Check Location'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.graceCheckoutBtn}
                        onPress={handleInitiateCheckOut}
                        disabled={actionLoading}
                        activeOpacity={0.8}
                      >
                        <MaterialCommunityIcons name="logout" size={18} color="#FFFFFF" />
                        <Text style={styles.graceCheckoutBtnText}>Check Out Now</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <Text style={styles.actionSubtitle}>
                    Session started at {formatTime(activeSession?.checkInAt)} • Working Timer Paused
                  </Text>
                </View>
              ) : (
                // Not Checked In -> 6 Geofence UI States
                <View>
                  {/* STATE 1: INSIDE OFFICE */}
                  {geofenceUIState === 'INSIDE' && (
                    <View>
                      <AppButton
                        onPress={handleInitiateCheckIn}
                        loading={actionLoading}
                        disabled={actionLoading}
                        style={[styles.actionBtn, { backgroundColor: palette.success }]}
                        textColor="#FFFFFF"
                        icon="check-circle"
                      >
                        CHECK IN
                      </AppButton>
                      <Text style={[styles.actionSubtitle, { color: '#166534' }]}>
                        You are inside your assigned office. Ready to check in.
                      </Text>
                    </View>
                  )}

                  {/* STATE 2: OUTSIDE OFFICE */}
                  {geofenceUIState === 'OUTSIDE' && (
                    <View>
                      <AppButton
                        onPress={handleInitiateCheckIn}
                        disabled
                        style={[styles.actionBtn, { backgroundColor: '#94A3B8' }]}
                        textColor="#FFFFFF"
                        icon="map-marker-off"
                      >
                        CANNOT CHECK IN — OUTSIDE OFFICE
                      </AppButton>
                      <Text style={styles.actionSubtitle}>
                        You must be inside your assigned office to check in
                      </Text>
                    </View>
                  )}

                  {/* STATE 3: LOCATION CHECKING */}
                  {geofenceUIState === 'CHECKING' && (
                    <View>
                      <AppButton
                        disabled
                        loading
                        style={[styles.actionBtn, { backgroundColor: '#64748B' }]}
                        textColor="#FFFFFF"
                      >
                        VERIFYING LOCATION...
                      </AppButton>
                      <Text style={styles.actionSubtitle}>
                        Acquiring GPS fix and checking boundary...
                      </Text>
                    </View>
                  )}

                  {/* STATE 4: NO OFFICE ASSIGNED */}
                  {geofenceUIState === 'NO_OFFICE' && (
                    <View>
                      <AppButton
                        disabled
                        style={[styles.actionBtn, { backgroundColor: '#94A3B8' }]}
                        textColor="#FFFFFF"
                        icon="office-building-remove"
                      >
                        NO OFFICE ASSIGNED
                      </AppButton>
                      <Text style={styles.actionSubtitle}>
                        Contact your HR admin to assign an office location
                      </Text>
                    </View>
                  )}

                  {/* STATE 5: GPS UNAVAILABLE / PERMISSION DENIED */}
                  {(geofenceUIState === 'PERMISSION_DENIED' || geofenceUIState === 'GPS_DISABLED') && (
                    <View>
                      <AppButton
                        onPress={() => {
                          if (permissionDenied) {
                            void Linking.openSettings();
                          } else {
                            void checkLocationAndGeofence();
                          }
                        }}
                        style={[styles.actionBtn, { backgroundColor: '#D97706' }]}
                        textColor="#FFFFFF"
                        icon="crosshairs-gps"
                      >
                        ENABLE LOCATION TO CHECK IN
                      </AppButton>
                      <Text style={styles.actionSubtitle}>
                        {permissionDenied
                          ? 'Tap to open settings and grant location permissions'
                          : 'Tap to refresh GPS location'}
                      </Text>
                    </View>
                  )}

                  {/* STATE 6: API ERROR */}
                  {geofenceUIState === 'API_ERROR' && (
                    <View>
                      <AppButton
                        onPress={() => void checkLocationAndGeofence(true, true)}
                        loading={verifyingGeofence}
                        style={[styles.actionBtn, { backgroundColor: '#D97706' }]}
                        textColor="#FFFFFF"
                        icon="reload"
                      >
                        RETRY LOCATION CHECK
                      </AppButton>
                      <Text style={styles.actionSubtitle}>
                        Could not verify location with server. Tap to retry.
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </Card.Content>
        </Card>

        {/* TODAY'S METRICS SECTION */}
        <Text style={styles.sectionHeading}>Today's Metrics</Text>
        <View style={styles.metricsGrid}>
          {/* First Check-In */}
          <Card style={styles.metricCard} mode="outlined">
            <Card.Content style={styles.metricContent}>
              <MaterialCommunityIcons
                name="login-variant"
                size={18}
                color={palette.primary}
                style={styles.metricIcon}
              />
              <Text style={styles.metricLabel}>First Check-In</Text>
              <Text style={styles.metricVal}>
                {formatTime(todayData?.sessions[0]?.checkInAt)}
              </Text>
            </Card.Content>
          </Card>

          {/* Last Check-Out */}
          <Card style={styles.metricCard} mode="outlined">
            <Card.Content style={styles.metricContent}>
              <MaterialCommunityIcons
                name="logout-variant"
                size={18}
                color={palette.muted}
                style={styles.metricIcon}
              />
              <Text style={styles.metricLabel}>Last Check-Out</Text>
              <Text style={styles.metricVal}>
                {formatTime(latestSession?.checkOutAt)}
              </Text>
            </Card.Content>
          </Card>

          {/* Today's Status */}
          <Card style={styles.metricCard} mode="outlined">
            <Card.Content style={styles.metricContent}>
              <MaterialCommunityIcons
                name={isWorking ? 'briefcase-clock' : 'check-circle-outline'}
                size={18}
                color={
                  isWorking
                    ? palette.success
                    : isAutoCheckedOut
                      ? '#D97706'
                      : palette.primary
                }
                style={styles.metricIcon}
              />
              <Text style={styles.metricLabel}>Today's Status</Text>
              <Text
                style={[
                  styles.metricVal,
                  {
                    color: isWorking
                      ? palette.success
                      : isPaused
                        ? '#D97706'
                        : isAutoCheckedOut
                          ? '#D97706'
                          : todayData?.sessions.length
                            ? palette.primary
                            : palette.muted,
                  },
                ]}
                numberOfLines={1}
              >
                {isWorking
                  ? 'Working'
                  : isPaused
                    ? 'Paused (Grace)'
                    : isAutoCheckedOut
                      ? 'Auto Checked Out'
                      : todayData?.sessions.length
                        ? 'Completed'
                        : 'Not Checked In'}
              </Text>
            </Card.Content>
          </Card>

          {/* Punctuality */}
          <Card style={styles.metricCard} mode="outlined">
            <Card.Content style={styles.metricContent}>
              <MaterialCommunityIcons
                name="calendar-clock"
                size={18}
                color={palette.primary}
                style={styles.metricIcon}
              />
              <Text style={styles.metricLabel}>Punctuality</Text>
              <Text style={styles.metricVal}>
                {todayData?.sessions[0]?.checkInStatus?.replace('_', ' ') ||
                  (todayData?.sessions.length ? 'On Time' : '—')}
              </Text>
            </Card.Content>
          </Card>
        </View>

        {/* NAVIGATION TO FULL HISTORY & LEAVE */}
        <TouchableOpacity
          style={styles.historyBtn}
          activeOpacity={0.7}
          onPress={() => navigation.navigate('LeaveManagement')}
        >
          <Text style={styles.historyBtnText}>Apply Leave & Manage Comp-Off</Text>
          <MaterialCommunityIcons name="beach" size={18} color={palette.primary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.historyBtn, { marginTop: 10 }]}
          activeOpacity={0.7}
          onPress={() => navigation.navigate('MyAttendance')}
        >
          <Text style={styles.historyBtnText}>View My Attendance & Calendar</Text>
          <MaterialCommunityIcons name="arrow-right" size={18} color={palette.primary} />
        </TouchableOpacity>
      </ScrollView>

      {/* Right-Side Sliding Profile Drawer */}
      <ProfileDrawer
        visible={isDrawerVisible}
        onClose={() => setIsDrawerVisible(false)}
        onNavigateProfile={() => navigation.navigate('Profile')}
        onNavigateNotifications={() => navigation.navigate('Notifications')}
        onNavigateMsgToHr={() => navigation.navigate('MsgToHr')}
        onNavigateMyAttendance={() => navigation.navigate('MyAttendance')}
        onNavigateLeaveManagement={() => navigation.navigate('LeaveManagement')}
        onLogout={() => {
          Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Sign Out',
              style: 'destructive',
              onPress: async () => {
                const current = activeSessionRef.current;
                if (current && current.status === 'WORKING') {
                  try {
                    const activeProfile = employeeProfileRef.current;
              const empId = activeProfile?.employeeCode || activeProfile?.id;
                    const officeTarget =
                      current.officeId || assignedOffice?.id || assignedOffice?.code || 'OFFICE';
                    await recordGeofenceExit(
                      {
                        officeId: officeTarget,
                        clientEventId: generateUUID(),
                        reason: 'SIGN_OUT',
                        location: {
                          latitude: locationRef.current?.latitude || 0,
                          longitude: locationRef.current?.longitude || 0,
                          accuracyMeters: 10,
                          timestamp: new Date().toISOString(),
                        },
                      },
                      empId,
                    );
                  } catch (e) {
                    console.warn('Could not auto-pause on sign out:', e);
                  }
                }
                await logout();
              },
            },
          ]);
        }}
        user={user}
        employeeProfile={employeeProfile}
        unreadCount={unreadCount}
      />

      {/* Live Face Biometric Verification Modal for Check-In & Check-Out */}
      <FaceCameraModal
        visible={faceModalVisible}
        mode={faceModalMode}
        employeeId={employeeProfile?.employeeCode || employeeProfile?.id || ''}
        officeName={officeDisplayName}
        onVerified={(token, photoUri) => {
          setFaceModalVisible(false);
          if (faceModalMode === 'checkIn') {
            void handleConfirmCheckIn(token, photoUri);
          } else {
            void handleCheckOut(token);
          }
        }}
        onCancel={() => setFaceModalVisible(false)}
      />

      {/* Attendance Verification & Photo Capture Modal */}
      <Modal
        visible={isCheckInModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!actionLoading) {
            setIsCheckInModalVisible(false);
            setAttendancePhoto(null);
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Attendance Check-In</Text>
              <TouchableOpacity
                onPress={() => {
                  if (!actionLoading) {
                    setIsCheckInModalVisible(false);
                    setAttendancePhoto(null);
                  }
                }}
              >
                <MaterialCommunityIcons name="close" size={24} color={palette.muted} />
              </TouchableOpacity>
            </View>

            <Divider style={{ marginVertical: 12 }} />

            {/* Office & Geofence Verification Status */}
            <View style={styles.modalInfoRow}>
              <MaterialCommunityIcons name="office-building" size={20} color={palette.primary} />
              <View style={{ marginLeft: 10, flex: 1 }}>
                <Text style={styles.modalLabel}>Assigned Office</Text>
                <Text style={styles.modalValue}>
                  {officeDisplayName}{officeDisplayCode ? ` (${officeDisplayCode})` : ''}
                </Text>
              </View>
            </View>

            <View style={[styles.modalInfoRow, { marginTop: 10 }]}>
              <MaterialCommunityIcons name="check-decagram" size={20} color={palette.success} />
              <View style={{ marginLeft: 10, flex: 1 }}>
                <Text style={styles.modalLabel}>Location Status</Text>
                <Text style={[styles.modalValue, { color: palette.success }]}>
                  Verified • Inside Office Geofence
                </Text>
              </View>
            </View>

            {/* Attendance Photo Preview / Camera Prompt */}
            <View style={styles.attendancePhotoSection}>
              {attendancePhoto ? (
                <View style={{ alignItems: 'center' }}>
                  <Image source={{ uri: attendancePhoto }} style={styles.attendancePhotoThumb} />
                  <View style={styles.photoVerifiedBadge}>
                    <MaterialCommunityIcons name="check-circle" size={16} color={palette.success} />
                    <Text style={styles.photoVerifiedText}>Photo Captured</Text>
                  </View>
                  <AppButton
                    mode="text"
                    onPress={handleOpenAttendanceCamera}
                    disabled={actionLoading}
                    icon="camera-retake"
                    style={{ marginTop: 4 }}
                  >
                    Retake Photo
                  </AppButton>
                </View>
              ) : (
                <View style={{ alignItems: 'center' }}>
                  <View style={styles.emptyCameraBox}>
                    <MaterialCommunityIcons name="camera-outline" size={38} color={palette.primary} />
                  </View>
                  <Text style={styles.cameraInstructions}>
                    A live verification selfie is required to confirm presence inside the office before check-in.
                  </Text>
                  <AppButton
                    mode="contained"
                    onPress={handleOpenAttendanceCamera}
                    icon="camera"
                    style={{ marginTop: 12, width: '100%' }}
                  >
                    Open Camera
                  </AppButton>
                </View>
              )}
            </View>

            {/* Confirm Check-In Action Button */}
            {attendancePhoto && (
              <AppButton
                mode="contained"
                onPress={() => void handleConfirmCheckIn()}
                loading={actionLoading}
                disabled={actionLoading}
                style={[styles.confirmCheckInBtn, { backgroundColor: palette.success }]}
              >
                CONFIRM CHECK-IN
              </AppButton>
            )}
          </View>
        </View>
      </Modal>

      {/* Check-In Success Modal */}
      <Modal
        visible={Boolean(checkInSuccessModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setCheckInSuccessModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { alignItems: 'center', paddingVertical: 28 }]}>
            <View style={styles.successIconCircle}>
              <MaterialCommunityIcons name="check" size={42} color="#FFFFFF" />
            </View>
            <Text style={styles.successHeading}>Check-in Successful!</Text>
            <Text style={styles.successSubheading}>
              Check-in Time: {checkInSuccessModal?.checkInTime}
            </Text>
            <Text style={styles.successDesc}>Your working duration has started.</Text>

            <AppButton
              mode="contained"
              onPress={() => setCheckInSuccessModal(null)}
              style={{ marginTop: 20, width: '100%' }}
            >
              Go to Home
            </AppButton>
          </View>
        </View>
      </Modal>

      {/* Check-Out Success Modal */}
      <Modal
        visible={Boolean(checkOutSuccessModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setCheckOutSuccessModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { alignItems: 'center', paddingVertical: 28 }]}>
            <View style={[styles.successIconCircle, { backgroundColor: palette.primary }]}>
              <MaterialCommunityIcons name="briefcase-check" size={38} color="#FFFFFF" />
            </View>
            <Text style={styles.successHeading}>Check-out Successful!</Text>

            <Card style={styles.checkoutSummaryCard} mode="outlined">
              <Card.Content>
                <View style={styles.infoRowModal}>
                  <Text style={styles.infoRowKey}>Check-in Time:</Text>
                  <Text style={styles.infoRowVal}>{checkOutSuccessModal?.checkInTime}</Text>
                </View>
                <View style={styles.infoRowModal}>
                  <Text style={styles.infoRowKey}>Check-out Time:</Text>
                  <Text style={styles.infoRowVal}>{checkOutSuccessModal?.checkOutTime}</Text>
                </View>
                <Divider style={{ marginVertical: 8 }} />
                <View style={styles.infoRowModal}>
                  <Text style={[styles.infoRowKey, { fontWeight: '700' }]}>Total Working Duration:</Text>
                  <Text style={[styles.infoRowVal, { color: palette.primary, fontWeight: '700' }]}>
                    {checkOutSuccessModal?.duration}
                  </Text>
                </View>
              </Card.Content>
            </Card>

            <AppButton
              mode="contained"
              onPress={() => setCheckOutSuccessModal(null)}
              style={{ marginTop: 16, width: '100%' }}
            >
              Done
            </AppButton>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: palette.background,
  },
  scroll: {
    padding: 12,
    paddingBottom: 28,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingTop: 2,
  },
  headerLeft: {
    flex: 1,
    paddingRight: 12,
  },
  greeting: {
    fontSize: 20,
    fontWeight: '800',
    color: palette.ink,
    letterSpacing: -0.3,
  },
  subGreeting: {
    fontSize: 13,
    color: palette.muted,
    marginTop: 2,
    fontWeight: '500',
  },
  profileBtn: {
    position: 'relative',
    padding: 2,
  },
  avatar: {
    backgroundColor: palette.primary,
  },
  avatarLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    backgroundColor: palette.error,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: palette.background,
  },
  headerBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },

  // Permission Banner Card
  permissionCard: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderRadius: 14,
    marginBottom: 16,
  },
  permissionContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  permissionIconWrap: {
    marginTop: 2,
  },
  permissionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 4,
  },
  permissionText: {
    fontSize: 12,
    color: '#78350F',
    lineHeight: 17,
  },
  permissionActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  settingsBtn: {
    backgroundColor: '#D97706',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  settingsBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  recheckBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  recheckBtnText: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '700',
  },

  // SECTION 5: Unified Workplace & Geofence Card
  officeCard: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 14,
    marginBottom: 12,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  officeCardContent: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  officeCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  officeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  officeSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: palette.muted,
    letterSpacing: 0.6,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 10,
    gap: 4,
  },
  activeBadgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.success,
  },
  activeBadgeText: {
    color: '#166534',
    fontSize: 11,
    fontWeight: '700',
  },
  outsidePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 10,
    gap: 4,
  },
  outsideDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D97706',
  },
  outsidePillText: {
    color: '#92400E',
    fontSize: 11,
    fontWeight: '700',
  },
  checkingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 10,
    gap: 4,
  },
  checkingPillText: {
    color: palette.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  unassignedBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 10,
  },
  unassignedBadgeText: {
    color: '#92400E',
    fontSize: 11,
    fontWeight: '700',
  },
  multiOfficeBadge: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  multiOfficeBadgeText: {
    color: '#4F46E5',
    fontSize: 10,
    fontWeight: '700',
  },
  multiOfficeChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
    marginBottom: 6,
  },
  multiOfficeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
    gap: 4,
  },
  multiOfficeChipSelected: {
    borderColor: palette.primary,
    backgroundColor: '#EFF6FF',
  },
  multiOfficeChipInside: {
    borderColor: '#86EFAC',
    backgroundColor: '#F0FDF4',
  },
  multiOfficeChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: palette.muted,
  },
  multiOfficeChipTextSelected: {
    color: palette.primary,
    fontWeight: '700',
  },
  multiOfficeChipTextInside: {
    color: '#15803D',
    fontWeight: '700',
  },
  chipInsideDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#22C55E',
    marginLeft: 2,
  },
  officeDivider: {
    marginVertical: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
  },
  officeMainRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 2,
  },
  officeNameText: {
    fontSize: 15,
    fontWeight: '800',
    color: palette.ink,
  },
  officeCodeText: {
    fontSize: 11,
    color: palette.muted,
    fontWeight: '500',
    marginTop: 1,
  },
  refreshOfficeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2F6',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    gap: 4,
  },
  refreshOfficeText: {
    color: palette.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  insideNoticeCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDF4',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginTop: 6,
  },
  insideTextCompact: {
    fontSize: 11,
    color: '#166534',
    fontWeight: '600',
  },
  outsideNoticeCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginTop: 6,
  },
  outsideTextCompact: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },
  checkingNoticeCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#EFF6FF',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginTop: 6,
  },
  checkingTextCompact: {
    fontSize: 11,
    color: palette.primary,
    fontWeight: '600',
  },
  errorNoticeCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginTop: 6,
  },
  errorTextCompact: {
    fontSize: 11,
    color: palette.error,
    fontWeight: '600',
  },

  // No Office Box
  noOfficeBox: {
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  noOfficeIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  noOfficeTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 2,
  },
  noOfficeDesc: {
    fontSize: 11,
    color: '#78350F',
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 8,
  },
  noOfficeRefreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: '#EEF2F6',
  },
  noOfficeRefreshText: {
    color: palette.primary,
    fontSize: 11,
    fontWeight: '700',
  },

  // SECTION 8: Tracker & Check-In Action Card
  trackerCard: {
    backgroundColor: palette.surface,
    borderRadius: 14,
    marginBottom: 14,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  trackerContent: {
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  trackerHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: palette.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  clockContainer: {
    alignItems: 'center',
    marginVertical: 6,
  },
  clockText: {
    fontSize: 34,
    fontWeight: '800',
    color: palette.ink,
    letterSpacing: 1.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    marginTop: 8,
  },
  pulsingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: palette.success,
    marginRight: 6,
  },
  liveText: {
    fontSize: 11,
    fontWeight: '800',
    color: palette.success,
    letterSpacing: 0.5,
  },
  autoCheckOutBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    marginTop: 8,
    gap: 4,
  },
  autoCheckOutText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
    letterSpacing: 0.5,
  },
  actionContainer: {
    width: '100%',
    marginTop: 8,
  },
  actionBtn: {
    borderRadius: 12,
    paddingVertical: 4,
  },
  actionSubtitle: {
    textAlign: 'center',
    fontSize: 11,
    color: palette.muted,
    marginTop: 8,
    fontWeight: '500',
  },

  // Today's Metrics
  sectionHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: palette.ink,
    marginBottom: 12,
    letterSpacing: -0.2,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 20,
  },
  metricCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
  },
  metricContent: {
    padding: 12,
    alignItems: 'center',
  },
  metricIcon: {
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 11,
    color: palette.muted,
    textTransform: 'uppercase',
    fontWeight: '600',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  metricVal: {
    fontSize: 15,
    fontWeight: '800',
    color: palette.ink,
  },
  historyBtn: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  historyBtnText: {
    color: palette.primary,
    fontSize: 14,
    fontWeight: '700',
  },

  // Modals
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    width: '100%',
    maxWidth: 420,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: palette.ink,
  },
  modalInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  modalLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: palette.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  modalValue: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
    marginTop: 1,
  },
  attendancePhotoSection: {
    marginVertical: 18,
    alignItems: 'center',
    width: '100%',
  },
  emptyCameraBox: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cameraInstructions: {
    fontSize: 13,
    color: palette.muted,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 12,
  },
  attendancePhotoThumb: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 3,
    borderColor: palette.success,
  },
  photoVerifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    marginTop: 10,
    gap: 4,
  },
  photoVerifiedText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#166534',
  },
  confirmCheckInBtn: {
    marginTop: 10,
    borderRadius: 12,
    paddingVertical: 4,
    width: '100%',
  },
  successIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: palette.success,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  successHeading: {
    fontSize: 20,
    fontWeight: '800',
    color: palette.ink,
    textAlign: 'center',
    marginBottom: 6,
  },
  successSubheading: {
    fontSize: 15,
    fontWeight: '700',
    color: palette.primary,
    textAlign: 'center',
    marginBottom: 4,
  },
  successDesc: {
    fontSize: 13,
    color: palette.muted,
    textAlign: 'center',
  },
  checkoutSummaryCard: {
    width: '100%',
    marginTop: 16,
    backgroundColor: '#F8FAFC',
    borderColor: palette.border,
    borderRadius: 12,
  },
  infoRowModal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  infoRowKey: {
    fontSize: 13,
    color: palette.muted,
  },
  infoRowVal: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.ink,
  },
  // Grace Period & Paused Session Card Styles
  graceCard: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
  },
  graceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  graceTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#92400E',
  },
  graceTimerWrap: {
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FDE68A',
    marginBottom: 10,
  },
  graceTimerDigits: {
    fontSize: 34,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    color: '#B45309',
    letterSpacing: 2,
  },
  graceTimerDigitsUrgent: {
    color: '#DC2626',
  },
  graceTimerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
    marginTop: 4,
    textAlign: 'center',
  },
  graceDesc: {
    fontSize: 13,
    color: '#78350F',
    lineHeight: 18,
    marginBottom: 10,
  },
  graceDeadlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
  },
  graceDeadlineText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
  },
  graceBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  graceResumeBtn: {
    flex: 1,
    backgroundColor: palette.primary,
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  graceResumeBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  graceCheckoutBtn: {
    flex: 1,
    backgroundColor: '#EF4444',
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  graceCheckoutBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  specialConditionCard: {
    backgroundColor: '#F5F3FF',
    borderColor: '#C4B5FD',
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
    marginBottom: 8,
  },
  specialConditionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  specialConditionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#6D28D9',
  },
  specialConditionBadge: {
    backgroundColor: '#DDD6FE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  specialConditionBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#5B21B6',
  },
  specialConditionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  specialConditionStat: {
    alignItems: 'center',
    flex: 1,
  },
  specialConditionStatLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 2,
  },
  specialConditionStatVal: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    color: palette.ink,
  },
  specialConditionDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#E2E8F0',
  },
  specialConditionReasonText: {
    fontSize: 11,
    fontStyle: 'italic',
    color: '#6D28D9',
    marginTop: 6,
  },
});
