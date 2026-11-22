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
