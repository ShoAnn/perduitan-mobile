/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://unistyle.dev), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#111111',
    background: '#FAF5EA',
    backgroundElement: '#FFFDF7',
    backgroundSelected: '#EDE3D0',
    pickerBackground: '#FAF5EA',
    textSecondary: '#6B6558',
    positive: '#1F9D55',
    negative: '#E03131',
    accent: '#8FB4FF',
    accentSecondary: '#7ADCF5',
    border: '#111111',
    shadow: '#111111',
    highlight: '#A8C2F5',
    onAccent: '#111111',
  },
  dark: {
    text: '#F5F1E8',
    background: '#171925',
    backgroundElement: '#1F1F1F',
    backgroundSelected: '#2E2E2E',
    pickerBackground: '#262626',
    textSecondary: '#ADA79B',
    positive: '#51CF66',
    negative: '#FF6B6B',
    accent: '#8FB4FF',
    accentSecondary: '#7ADCF5',
    border: '#F5F1E8',
    shadow: '#000000',
    highlight: '#202C44',
    onAccent: '#111111',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

/** Shared Neo-Brutalist shape tokens. */
export const Brutal = {
  borderWidth: 2,
  shadowOffset: 3,
  elevation: 5,
  radiusSmall: 10,
  radius: 14,
  radiusLarge: 18,
  radiusPill: 999,
} as const;

/** Hard, unblurred offset shadow in the Neo-Brutalist style. */
export function brutalShadow(color: string, offset: number = Brutal.shadowOffset) {
  return {
    shadowColor: color,
    shadowOffset: { width: offset, height: offset },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: Brutal.elevation,
  };
}

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const MaxContentWidth = 800;
