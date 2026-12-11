import React, { useState } from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { palette } from '../theme/theme';

interface DatePickerFieldProps {
  value: string; // YYYY-MM-DD
  onChange: (dateStr: string) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  placeholder?: string;
}

function parseYyyyMmDd(str: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date();
}

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function DatePickerField({
  value,
  onChange,
  minimumDate,
  maximumDate,
  placeholder = 'Select date',
}: DatePickerFieldProps) {
  const [show, setShow] = useState(false);

  const currentDate = parseYyyyMmDd(value);

  const handleChange = (_event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      setShow(false);
    }
    if (selected) {
      onChange(formatLocalDate(selected));
    }
  };

  return (
    <View>
      <TouchableOpacity
        style={styles.button}
        activeOpacity={0.75}
        onPress={() => setShow((prev) => !prev)}
      >
        <MaterialCommunityIcons name="calendar-month-outline" size={20} color={palette.primary} />
        <Text style={styles.valueText} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <MaterialCommunityIcons
          name={show && Platform.OS === 'ios' ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={palette.muted}
        />
      </TouchableOpacity>

      {show && (
        <View style={styles.pickerWrap}>
          <DateTimePicker
            value={currentDate}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            minimumDate={minimumDate}
            maximumDate={maximumDate}
            onChange={handleChange}
          />
          {Platform.OS === 'ios' && (
            <TouchableOpacity style={styles.doneBtn} onPress={() => setShow(false)}>
              <Text style={styles.doneText}>Done</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: '#FFFFFF',
  },
  valueText: {
    flex: 1,
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
    color: palette.ink,
  },
  pickerWrap: {
    marginTop: 6,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: palette.border,
    overflow: 'hidden',
    alignItems: 'center',
  },
  doneBtn: {
    alignSelf: 'flex-end',
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  doneText: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.primary,
  },
});
