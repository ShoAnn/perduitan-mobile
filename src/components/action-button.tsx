import { useRouter, type Href } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing, ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type ActionButtonProps = {
  href: Href;
  glyph: string;
  label: string;
  accessibilityLabel: string;
  glyphColor: ThemeColor;
};

export function ActionButton({
  href,
  glyph,
  label,
  accessibilityLabel,
  glyphColor,
}: ActionButtonProps) {
  const router = useRouter();
  const theme = useTheme();

  return (
    <Pressable
      onPress={() => router.push(href)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.pressable, pressed && styles.pressed]}>
      <ThemedView
        type="backgroundElement"
        style={[
          styles.button,
          { borderColor: theme.border },
          brutalShadow(theme.shadow),
        ]}>
        <ThemedText themeColor={glyphColor} style={styles.glyph}>
          {glyph}
        </ThemedText>
        <ThemedText type="smallBold" style={styles.label}>
          {label}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    flex: 1,
    maxWidth: 200,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ translateX: 1 }, { translateY: 1 }],
  },
  button: {
    minHeight: 150,
    flex: 1,
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    paddingVertical: Spacing.five,
  },
  glyph: {
    fontSize: 64,
    lineHeight: 72,
    fontWeight: 800,
  },
  label: {
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
});
