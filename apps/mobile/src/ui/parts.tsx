import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { fonts, mix, usePalette } from '../theme';

export function T({
  style,
  children,
  numberOfLines,
  serif,
  weight = 'regular',
  muted,
  faint,
}: {
  style?: StyleProp<TextStyle>;
  children: React.ReactNode;
  numberOfLines?: number;
  serif?: boolean;
  weight?: 'regular' | 'medium' | 'semibold';
  muted?: boolean;
  faint?: boolean;
}) {
  const p = usePalette();
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        { color: faint ? p.ink3 : muted ? p.ink2 : p.ink, fontFamily: serif ? fonts.serif : fonts[weight], fontSize: 15 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Round checkbox in the calendar's colour. */
export function Check({ checked, color, onPress, size = 20 }: { checked: boolean; color: string; onPress: () => void; size?: number }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.75,
        borderColor: checked ? color : mix(color, p.ink3, 0.7),
        backgroundColor: checked ? color : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {checked && <Text style={{ color: '#fff', fontSize: size * 0.6, lineHeight: size * 0.75, fontFamily: fonts.semibold }}>✓</Text>}
    </Pressable>
  );
}

export function Segmented<V extends string>({
  value,
  options,
  onChange,
  style,
}: {
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();
  return (
    <View style={[{ flexDirection: 'row', padding: 3, borderRadius: 10, backgroundColor: p.sunken }, style]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[
              { flex: 1, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
              active && { backgroundColor: p.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line2 },
            ]}
          >
            <T weight="medium" muted={!active} style={{ fontSize: 13.5 }}>
              {o.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'ghost',
  style,
  disabled,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'ghost' | 'danger';
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
}) {
  const p = usePalette();
  const primary = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        {
          height: 40,
          paddingHorizontal: 16,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: primary ? p.ink : pressed ? p.sunken : 'transparent',
          opacity: disabled ? 0.4 : pressed && primary ? 0.85 : 1,
        },
        style,
      ]}
    >
      <T weight="medium" style={{ color: primary ? p.surface : kind === 'danger' ? '#DC2626' : p.ink, fontSize: 15 }}>
        {label}
      </T>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <T faint weight="semibold" style={{ fontSize: 11.5, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 6 }}>
      {children}
    </T>
  );
}
