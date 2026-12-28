import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { Brutal, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type BottomNavTab = 'home' | 'history' | 'analytics' | 'settings';

const TABS: { key: BottomNavTab; href: Href; labelKey: string }[] = [
  { key: 'home', href: '/', labelKey: 'tabs.home' },
  { key: 'history', href: '/history', labelKey: 'tabs.history' },
  { key: 'analytics', href: '/analytics', labelKey: 'tabs.analytics' },
  { key: 'settings', href: '/settings', labelKey: 'tabs.settings' },
];

function TabIcon({ tab, color }: { tab: BottomNavTab; color: string }) {
  if (tab === 'home') {
    return (
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path
          d="M3.5 11 12 3.8l8.5 7.2V20a.5.5 0 0 1-.5.5h-5V14H9v6.5H4a.5.5 0 0 1-.5-.5z"
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </Svg>
    );
  }

  if (tab === 'history') {
    return (
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Circle cx={12} cy={12} r={8.5} fill="none" stroke={color} strokeWidth={2} />
        <Path
          d="M12 7.5V12l3 2"
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }

  if (tab === 'analytics') {
    return (
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path
          d="M3.5 20h17"
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Rect x={4.5} y={12} width={4} height={8} rx={1} fill={color} />
        <Rect x={10} y={7} width={4} height={13} rx={1} fill={color} />
        <Rect x={15.5} y={10} width={4} height={10} rx={1} fill={color} />
      </Svg>
    );
  }

  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
        <Rect
          key={angle}
          x={9.5}
          y={1.5}
          width={5}
          height={6}
          rx={1}
          fill={color}
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
      <Circle cx={12} cy={12} r={5} fill="none" stroke={color} strokeWidth={3.5} />
    </Svg>
  );
}

export function BottomNav({ active }: { active: BottomNavTab }) {
  const router = useRouter();
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const navigateToTab = (target: BottomNavTab, href: Href) => {
    if (target === active) {
      return;
    }
    if (target === 'home') {
      if (router.canDismiss()) {
        router.dismissTo('/');
      } else {
        router.replace('/');
      }
      return;
    }
    if (active === 'home') {
      router.push(href);
    } else {
      router.replace(href);
    }
  };

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.backgroundElement,
          borderTopColor: theme.border,
          paddingBottom: Math.max(insets.bottom, Spacing.two),
        },
      ]}>
      {TABS.map((tab) => {
        const selected = tab.key === active;
        const color = selected ? theme.onAccent : theme.textSecondary;

        return (
          <Pressable
            key={tab.key}
            onPress={() => navigateToTab(tab.key, tab.href)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={t(tab.labelKey)}
            style={({ pressed }) => [
              styles.item,
              {
                backgroundColor: selected ? theme.accent : 'transparent',
                borderColor: selected ? theme.border : 'transparent',
              },
              pressed && styles.pressed,
            ]}>
            <TabIcon tab={tab.key} color={color} />
            <ThemedText numberOfLines={1} style={[styles.label, { color }]}>
              {t(tab.labelKey)}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingTop: Spacing.two,
    borderTopWidth: Brutal.borderWidth,
  },
  item: {
    flex: 1,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    paddingHorizontal: Spacing.one,
    borderRadius: 12,
    borderWidth: Brutal.borderWidth,
  },
  label: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
});
