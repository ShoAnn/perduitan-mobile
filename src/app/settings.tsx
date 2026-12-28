import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomNav } from '@/components/bottom-nav';
import { SelectField } from '@/components/form/select-field';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { THEME_MODES, useThemeMode, type ThemeMode } from '@/hooks/use-theme-mode';
import { setAppLanguage, SUPPORTED_LANGUAGES, type AppLanguage } from '@/i18n';

const LANGUAGE_LABEL_KEYS: Record<AppLanguage, string> = {
  en: 'settings.english',
  id: 'settings.indonesian',
};

const THEME_LABEL_KEYS: Record<ThemeMode, string> = {
  system: 'settings.system',
  light: 'settings.light',
  dark: 'settings.dark',
};

type OpenPicker = 'language' | 'theme' | null;

export default function SettingsScreen() {
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const current: AppLanguage = (i18n.language ?? 'en').startsWith('id') ? 'id' : 'en';
  const [themeMode, setThemeMode] = useThemeMode();
  const [openPicker, setOpenPicker] = useState<OpenPicker>(null);

  const languageOptions = SUPPORTED_LANGUAGES.map((language) => ({
    value: language,
    label: t(LANGUAGE_LABEL_KEYS[language]),
  }));

  const themeOptions = THEME_MODES.map((mode) => ({
    value: mode,
    label: t(THEME_LABEL_KEYS[mode]),
  }));

  const handleLanguageSelect = (value: AppLanguage) => {
    setAppLanguage(value);
    setOpenPicker(null);
  };

  const handleThemeSelect = (value: ThemeMode) => {
    setThemeMode(value);
    setOpenPicker(null);
  };

  const pickerTitle =
    openPicker === 'language'
      ? t('settings.language')
      : openPicker === 'theme'
        ? t('settings.theme')
        : '';

  const pickerOptions =
    openPicker === 'language'
      ? languageOptions.map((option) => ({
          key: option.value,
          label: option.label,
          selected: option.value === current,
          onPress: () => handleLanguageSelect(option.value),
        }))
      : openPicker === 'theme'
        ? themeOptions.map((option) => ({
            key: option.value,
            label: option.label,
            selected: option.value === themeMode,
            onPress: () => handleThemeSelect(option.value),
          }))
        : [];

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
        <ScrollView style={styles.container} contentContainerStyle={styles.content}>
          <SelectField
            label={t('settings.language')}
            value={t(LANGUAGE_LABEL_KEYS[current])}
            onPress={() => setOpenPicker('language')}
            open={openPicker === 'language'}
          />

          <SelectField
            label={t('settings.theme')}
            value={t(THEME_LABEL_KEYS[themeMode])}
            onPress={() => setOpenPicker('theme')}
            open={openPicker === 'theme'}
          />
        </ScrollView>
      </SafeAreaView>

      <BottomNav active="settings" />

      <Modal
        visible={openPicker !== null}
        transparent
        animationType="none"
        onRequestClose={() => setOpenPicker(null)}>
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setOpenPicker(null)}
          accessibilityRole="button"
          accessibilityLabel={t('settings.closePicker')}>
          <ThemedView
            type="backgroundElement"
            style={[
              styles.modalContent,
              { borderColor: theme.border },
              brutalShadow(theme.shadow),
            ]}
            onStartShouldSetResponder={() => true}>
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.modalTitle}>
              {pickerTitle}
            </ThemedText>
            {pickerOptions.map((option) => (
              <Pressable
                key={option.key}
                onPress={option.onPress}
                accessibilityRole="button"
                accessibilityState={{ selected: option.selected }}
                accessibilityLabel={option.label}
                style={({ pressed }) => [
                  styles.modalOption,
                  {
                    backgroundColor: option.selected ? theme.accent : theme.backgroundElement,
                    borderColor: theme.border,
                  },
                  brutalShadow(theme.shadow, 2),
                  pressed && styles.pressed,
                ]}>
                <ThemedText
                  type={option.selected ? 'smallBold' : 'default'}
                  style={[styles.modalOptionText, { color: option.selected ? theme.onAccent : theme.text }]}>
                  {option.label}
                </ThemedText>
                {option.selected ? (
                  <ThemedText
                    type="smallBold"
                    style={[styles.modalOptionCheck, { color: theme.onAccent }]}>
                    ✓
                  </ThemedText>
                ) : null}
              </Pressable>
            ))}
          </ThemedView>
        </Pressable>
      </Modal>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    padding: Spacing.four,
    gap: Spacing.three,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    width: '90%',
    maxWidth: 400,
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  modalTitle: {
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: Spacing.one,
  },
  modalOption: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: Spacing.three,
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
  },
  modalOptionText: {
    flex: 1,
    textAlign: 'center',
  },
  modalOptionCheck: {
    position: 'absolute',
    right: Spacing.three,
  },
  pressed: {
    opacity: 0.75,
  },
});
