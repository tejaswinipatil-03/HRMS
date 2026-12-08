import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { ActivityIndicator, Card, Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import {
  CompOffGrantRequestItem,
  LeaveRequestItem,
  listCompOffsForHr,
  listLeavesForHr,
  reviewCompOffAsHr,
  reviewLeaveAsHr,
} from '../api/leaveApi';
import { ScreenHeader } from '../components/ScreenHeader';
import { palette } from '../theme/theme';
import { getErrorMessage } from '../utils/errors';

export default function HrHomeScreen() {
  const navigation = useNavigation();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [leaves, setLeaves] = useState<LeaveRequestItem[]>([]);
  const [compOffs, setCompOffs] = useState<CompOffGrantRequestItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadPending = useCallback(async () => {
    try {
      const hrEmail = user?.email || undefined;
      const [lv, co] = await Promise.all([
        listLeavesForHr({ status: 'PENDING', hrEmail }),
        listCompOffsForHr({ status: 'PENDING', hrEmail }),
      ]);
      setLeaves(lv);
      setCompOffs(co);
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.email]);

  useEffect(() => {
    void loadPending();
  }, [loadPending]);

  const handleDecision = async (
    kind: 'LEAVE' | 'COMP_OFF',
    id: string,
    status: 'APPROVED' | 'REJECTED',
  ) => {
    setBusyId(id);
    try {
      const payload = {
        status,
        reviewerName: user?.fullName || user?.username || 'HR',
        reviewerEmail: user?.email || undefined,
      };
      if (kind === 'LEAVE') {
        await reviewLeaveAsHr(id, payload);
      } else {
        await reviewCompOffAsHr(id, payload);
      }
      await loadPending();
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err, 'Could not record HR decision.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScreenHeader title="HR Approvals" onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadPending();
            }}
          />
        }
      >
        {loading ? (
          <ActivityIndicator size="large" color={palette.primary} style={{ marginTop: 40 }} />
        ) : leaves.length === 0 && compOffs.length === 0 ? (
          <View style={styles.emptyWrap}>
            <MaterialCommunityIcons name="check-circle-outline" size={48} color={palette.success} />
            <Text style={styles.emptyTitle}>All Caught Up</Text>
            <Text style={styles.emptySub}>No pending Leave or Comp-Off requests right now.</Text>
          </View>
        ) : (
          <>
            {leaves.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>Pending Leave Requests ({leaves.length})</Text>
                {leaves.map((lv) => (
                  <Card key={lv.id} style={styles.card} mode="outlined">
                    <Card.Content>
                      <Text style={styles.empName}>
                        {String(lv.metadata?.employeeName || lv.employeeId)}
                      </Text>
                      <Text style={styles.meta}>
                        {lv.leaveType.replace('_', '-')} • {lv.totalDays} day(s) ({String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)})
                      </Text>
                      <Text style={styles.reason}>"{lv.reason}"</Text>
                      <View style={styles.btnRow}>
                        <TouchableOpacity
                          style={[styles.btn, styles.approveBtn]}
                          disabled={busyId === lv.id}
                          onPress={() => void handleDecision('LEAVE', lv.id, 'APPROVED')}
                        >
                          <Text style={styles.approveText}>Approve</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.btn, styles.rejectBtn]}
                          disabled={busyId === lv.id}
                          onPress={() => void handleDecision('LEAVE', lv.id, 'REJECTED')}
                        >
                          <Text style={styles.rejectText}>Reject</Text>
                        </TouchableOpacity>
                      </View>
                    </Card.Content>
                  </Card>
                ))}
              </>
            )}

            {compOffs.length > 0 && (
              <>
                <Text style={[styles.sectionTitle, { marginTop: 14 }]}>
                  Pending Comp-Off Grants ({compOffs.length})
                </Text>
                {compOffs.map((co) => (
                  <Card key={co.id} style={styles.card} mode="outlined">
                    <Card.Content>
                      <Text style={styles.empName}>
                        {String(co.metadata?.employeeName || co.employeeId)}
                      </Text>
                      <Text style={styles.meta}>
                        +{co.daysRequested} Day Comp-Off • Worked {String(co.workedDate).slice(0, 10)}
                        {co.workedHours ? ` (${co.workedHours}h)` : ''}
                      </Text>
                      <Text style={styles.reason}>"{co.reason}"</Text>
                      <View style={styles.btnRow}>
                        <TouchableOpacity
                          style={[styles.btn, styles.approveBtn]}
                          disabled={busyId === co.id}
                          onPress={() => void handleDecision('COMP_OFF', co.id, 'APPROVED')}
                        >
                          <Text style={styles.approveText}>Approve</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.btn, styles.rejectBtn]}
                          disabled={busyId === co.id}
                          onPress={() => void handleDecision('COMP_OFF', co.id, 'REJECTED')}
                        >
                          <Text style={styles.rejectText}>Reject</Text>
                        </TouchableOpacity>
                      </View>
                    </Card.Content>
                  </Card>
                ))}
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: palette.background },
  content: { padding: 16, paddingBottom: 40 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: palette.ink, marginBottom: 10 },
  card: { backgroundColor: palette.surface, borderRadius: 12, marginBottom: 12 },
  empName: { fontSize: 15, fontWeight: '800', color: palette.ink },
  meta: { fontSize: 13, fontWeight: '600', color: palette.primary, marginTop: 2 },
  reason: { fontSize: 13, color: palette.body, fontStyle: 'italic', marginVertical: 8 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  btn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  approveBtn: { backgroundColor: palette.success },
  rejectBtn: { backgroundColor: '#FEE2E2' },
  approveText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  rejectText: { color: palette.error, fontWeight: '800', fontSize: 13 },
  emptyWrap: { alignItems: 'center', marginTop: 64, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: palette.ink, marginTop: 10 },
  emptySub: { fontSize: 13, color: palette.muted, textAlign: 'center', marginTop: 4 },
});
