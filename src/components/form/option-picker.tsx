import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PanelHeader } from '@/components/form/panel-header';
import { ThemedText } from '@/components/themed-text';
import { DEFAULT_KEYPAD_HEIGHT } from '@/components/form/numeric-keypad';
import { Brutal, brutalShadow, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type PickerOption<T> = {
  value: T;
  label: string;
};

type OptionPickerProps<T extends string | number> = {
  options: PickerOption<T>[];
  value: T | null;
  onChange: (value: T | null) => void;
  allowNone?: boolean;
  noneLabel?: string;
  /** Optional trailing action row, for example "Add category". */
  onAdd?: () => void;
  addLabel?: string;
  addAccessibilityLabel?: string;
  /** Header title, for example `Select category`; renders a dismiss header when set. */
  title?: string;
  /** Called when the header is pressed to hide the panel. */
  onDismiss?: () => void;
  /** Total panel height; defaults to the numeric keypad height. */
  height?: number;
  style?: StyleProp<ViewStyle>;
};

/** Number of option rows visible before the list scrolls. */
const VISIBLE_ITEMS = 4;

/** Header row height plus the gap between the header and the list. */
const HEADER_SPACE = 32 + Spacing.two;

/** Row height that fits exactly `VISIBLE_ITEMS` rows inside the panel. */
function rowHeightFor(height: number, hasHeader: boolean) {
  const chrome =
    Spacing.two * 2 +
    (hasHeader ? HEADER_SPACE : 0) +
    Spacing.two * (VISIBLE_ITEMS - 1);
  return Math.max((height - chrome) / VISIBLE_ITEMS, 40);
}

/**
 * Bottom panel that mirrors the numeric keypad: a scrollable, full-width list
 * of options shown while a select field is active. The scroll indicator only
 * appears once the list has more rows than fit on screen.
 */
export function OptionPicker<T extends string | number>({
  options,
  value,
  onChange,
  allowNone = false,
  noneLabel,
  onAdd,
  addLabel,
  addAccessibilityLabel,
  title,
  onDismiss,
  height = DEFAULT_KEYPAD_HEIGHT,
  style,
}: OptionPickerProps<T>) {
  const theme = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const resolvedNoneLabel = noneLabel ?? t('common.none');
  const resolvedAddLabel = addLabel ?? t('common.add');
  const hasHeader = Boolean(title);
  const rowHeight = rowHeightFor(height, hasHeader);

  const rows: PickerOption<T | null>[] = allowNone
    ? [{ value: null, label: resolvedNoneLabel }, ...options]
    : options;
  const showsScrollIndicator = rows.length + (onAdd ? 1 : 0) > VISIBLE_ITEMS;

  return (
    <View
      style={[
        styles.container,
        {
          height: height + insets.bottom,
          paddingBottom: Spacing.two + insets.bottom,
          backgroundColor: theme.pickerBackground,
          borderTopColor: theme.border,
        },
        style,
      ]}>
      <View style={styles.content}>
        {title ? <PanelHeader title={title} onDismiss={onDismiss} /> : null}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={showsScrollIndicator}
          persistentScrollbar={showsScrollIndicator}
          keyboardShouldPersistTaps="handled">
          {rows.map((option) => {
            const selected = option.value === value;

            return (
              <Pressable
                key={String(option.value)}
                onPress={() => onChange(option.value)}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ checked: selected }}
                style={({ pressed }) => [
                  styles.option,
                  { height: rowHeight },
                  {
                    backgroundColor: selected ? theme.accent : theme.backgroundElement,
                    borderColor: theme.border,
                  },
                  brutalShadow(theme.shadow, 2),
                  pressed && styles.pressed,
                ]}>
                <ThemedText
                  type="smallBold"
                  style={[
                    styles.optionLabel,
                    { color: selected ? theme.onAccent : theme.text },
                  ]}>
                  {option.label}
                </ThemedText>
              </Pressable>
            );
          })}

          {onAdd ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={addAccessibilityLabel ?? resolvedAddLabel}
              onPress={onAdd}
              style={({ pressed }) => [
                styles.option,
                { height: rowHeight },
                { backgroundColor: theme.accentSecondary, borderColor: theme.border },
                brutalShadow(theme.shadow, 2),
                pressed && styles.pressed,
              ]}>
              <ThemedText
                type="smallBold"
                style={[styles.optionLabel, { color: theme.onAccent }]}>
                + {resolvedAddLabel}
              </ThemedText>
            </Pressable>
          ) : null}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: Spacing.two,
    borderTopWidth: Brutal.borderWidth,
  },
  content: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: Spacing.two,
  },
  scroll: {
    flex: 1,
  },
  list: {
    gap: Spacing.two,
  },
  option: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
    paddingHorizontal: Spacing.three,
  },
  optionLabel: {
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ translateX: 1 }, { translateY: 1 }],
  },
});
