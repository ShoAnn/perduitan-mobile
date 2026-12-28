import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useShareIntentContext } from 'expo-share-intent';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, BackHandler, Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { OptionPicker } from '@/components/form/option-picker';
import { SelectField } from '@/components/form/select-field';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { insertTransaction } from '@/db/transactions';
import { useTheme } from '@/hooks/use-theme';
import { useAccounts } from '@/stores/accounts';
import { useCategories } from '@/stores/categories';
import { refreshLastUsedAccountId, useLastUsedAccountId } from '@/stores/last-used-account';
import { formatCurrency } from '@/utils/format';
import {
  parseReceiptText,
  type ParsedReceipt,
  type ReceiptKind,
} from '@/utils/receipt-parser';
import { receiptScanUnavailableKey, scanReceiptFromUri } from '@/utils/receipt-scan';
import { logShareIntent } from '@/utils/share-intent-log';
import { buildTransactionPayload, parseEditableDate } from '@/utils/transactions';

/**
 * Landing screen for receipt images shared into the app from another app. The
 * image is parsed on this screen (with a loading indicator), previews the
 * extracted fields, then tapping Income or Expense adds the transaction
 * directly (no form) and returns home.
 */
export default function SharedReceiptScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { isReady, shareIntent, resetShareIntent } = useShareIntentContext();
  const db = useSQLiteContext();
  const accounts = useAccounts(db);
  const categories = useCategories(db);
  const lastUsedAccountId = useLastUsedAccountId(db);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [isAccountPickerOpen, setIsAccountPickerOpen] = useState(false);
  const [parsedReceipt, setParsedReceipt] = useState<ParsedReceipt | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [hasImported, setHasImported] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const parseStartedFor = useRef<string | null>(null);

  const files = shareIntent.files ?? [];
  const image = files.find((file) => file.mimeType?.startsWith('image/')) ?? files[0];

  // Log the payload once per change (metadata only, never file contents).
  // Deduped by fingerprint so re-renders don't spam the dev console.
  useEffect(() => {
    const currentFiles = shareIntent.files ?? [];
    const fingerprint = JSON.stringify({
      type: shareIntent.type,
      files: currentFiles.map((file) => ({
        fileName: file.fileName,
        mimeType: file.mimeType,
        size: file.size,
        width: file.width,
        height: file.height,
      })),
      hasText: Boolean(shareIntent.text),
      hasWebUrl: Boolean(shareIntent.webUrl),
    });
    logShareIntent('payload received', { isReady, fingerprint });
  }, [isReady, shareIntent]);

  // Parse the shared image as soon as it lands on this screen. Guarded by
  // image path so re-renders (new file object identities) don't re-OCR.
  useEffect(() => {
    if (!isReady || !image || hasImported || parseStartedFor.current === image.path) {
      return;
    }
    parseStartedFor.current = image.path;

    void (async () => {
      logShareIntent('parse started', {
        fileName: image.fileName,
        mimeType: image.mimeType,
        size: image.size,
      });
      setIsScanning(true);
      setError(null);
      setParsedReceipt(null);

      const result = await scanReceiptFromUri(image.path);

      if (result.status === 'unavailable') {
        logShareIntent('parse unavailable', result.reason);
        setError(t(receiptScanUnavailableKey(result.reason)));
        setIsScanning(false);
        return;
      }

      if (result.status === 'error') {
        logShareIntent('parse error', result.messageKey);
        setError(t(result.messageKey));
        setIsScanning(false);
        return;
      }

      logShareIntent('parse succeeded', { kind: result.receipt.kind });
      setParsedReceipt(result.receipt);
      setIsScanning(false);
    })();
  }, [hasImported, image, isReady, t]);

  // Default to the last used account, then the first stored account.
  const lastUsedAccount =
    lastUsedAccountId !== null && accounts.some((account) => account.id === lastUsedAccountId)
      ? lastUsedAccountId
      : null;
  const accountId = selectedAccountId ?? lastUsedAccount ?? accounts[0]?.id ?? null;
  const selectedAccount = accounts.find((account) => account.id === accountId);

  // Hardware back dismisses the account picker instead of leaving the screen.
  useEffect(() => {
    if (!isAccountPickerOpen) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setIsAccountPickerOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [isAccountPickerOpen]);

  const handleAdd = useCallback(
    async (kind: ReceiptKind) => {
      if (!parsedReceipt || isScanning || isSaving || hasImported) {
        return;
      }

      // Re-parse the cached OCR text with the chosen kind (cheap, synchronous)
      // so the suggested category matches the kind being added. No re-scan.
      const receipt = parseReceiptText(parsedReceipt.rawText, { kind });

      if (receipt.amountCents === null || receipt.amountCents <= 0) {
        setSaveError(t('errors.amountRequired'));
        return;
      }
      if (accountId === null) {
        setSaveError(t('errors.accountRequired'));
        return;
      }

      const matchedCategory = receipt.suggestedCategoryName
        ? categories.find(
            (category) =>
              category.kind === kind &&
              category.name.toLowerCase() === receipt.suggestedCategoryName?.toLowerCase()
          )
        : undefined;

      const payload = buildTransactionPayload({
        kind,
        accountId,
        categoryId: matchedCategory?.id ?? null,
        amountCents: receipt.amountCents,
        description: receipt.description ?? '',
        occurredOn: parseEditableDate(receipt.occurredOn ?? '') ?? new Date(),
        bank: receipt.provider,
      });

      logShareIntent('adding transaction', { kind, payload });
      setSaveError(null);
      setIsSaving(true);
      try {
        await insertTransaction(db, payload);
        await refreshLastUsedAccountId(db).catch((error: unknown) => {
          console.error('Failed to refresh the last used account', error);
        });
      } catch (error) {
        console.error('Failed to save transaction', error);
        logShareIntent('add failed', { kind });
        setSaveError(t(kind === 'income' ? 'errors.saveIncome' : 'errors.saveExpense'));
        return;
      } finally {
        setIsSaving(false);
      }

      // Claim ownership before clearing the payload so the re-render that
      // removes `image` shows a spinner instead of the no-image branch while
      // navigation home is in flight.
      setHasImported(true);
      resetShareIntent();
      logShareIntent('transaction added, going home', { kind });
      router.replace('/');
    },
    [accountId, categories, db, hasImported, isScanning, isSaving, parsedReceipt, resetShareIntent, t],
  );

  if (!isReady || hasImported) {
    return (
      <ThemedView style={styles.centered}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  if (!image) {
    return (
      <ThemedView style={styles.centered}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.message}>
          {t('share.noImage')}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/')}
          style={({ pressed }) => [
            styles.option,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.8 : 1 },
          ]}>
          <ThemedText type="smallBold">{t('share.goHome')}</ThemedText>
        </Pressable>
      </ThemedView>
    );
  }

  if (error) {
    return (
      <ThemedView style={styles.container}>
        <Image
          source={{ uri: image.path }}
          resizeMode="contain"
          style={[styles.preview, { backgroundColor: theme.backgroundElement }]}
        />
        <ThemedText type="small" style={{ color: theme.negative }}>
          {error}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/')}
          style={({ pressed }) => [
            styles.option,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.8 : 1 },
          ]}>
          <ThemedText type="smallBold">{t('share.goHome')}</ThemedText>
        </Pressable>
      </ThemedView>
    );
  }

  const previewRows: [string, string][] = parsedReceipt
    ? [
        ...(parsedReceipt.amountCents !== null
          ? [[t('forms.amount'), formatCurrency(parsedReceipt.amountCents)] as [string, string]]
          : []),
        ...(parsedReceipt.occurredOn
          ? [[t('forms.date'), parsedReceipt.occurredOn] as [string, string]]
          : []),
        ...(parsedReceipt.description
          ? [[t('forms.description'), parsedReceipt.description] as [string, string]]
          : []),
        ...(parsedReceipt.provider
          ? [[t('forms.provider'), parsedReceipt.provider] as [string, string]]
          : []),
      ]
    : [];

  return (
    <ThemedView style={styles.container}>
      <Image
        source={{ uri: image.path }}
        resizeMode="contain"
        style={[styles.preview, { backgroundColor: theme.backgroundElement }]}
      />

      {isScanning || !parsedReceipt ? (
        <View style={styles.reading}>
          <ActivityIndicator />
          <ThemedText type="small" themeColor="textSecondary">
            {t('scan.readingReceipt')}
          </ThemedText>
        </View>
      ) : (
        <>
          {previewRows.length > 0 ? (
            <View style={styles.previewRows}>
              {previewRows.map(([label, value], index) => (
                <View
                  key={label}
                  style={[
                    styles.previewRow,
                    index > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.backgroundSelected,
                    },
                  ]}>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.previewLabel}>
                    {label}
                  </ThemedText>
                  <ThemedText type="smallBold" style={styles.previewValue}>
                    {value}
                  </ThemedText>
                </View>
              ))}
            </View>
          ) : null}

          {parsedReceipt.warnings.length > 0 ? (
            <ThemedText type="small" style={{ color: theme.negative }}>
              {t(parsedReceipt.warnings[0])}
            </ThemedText>
          ) : null}

          {saveError ? (
            <ThemedText type="small" style={{ color: theme.negative }}>
              {saveError}
            </ThemedText>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('share.edit')}
            // TODO: wire edit routing for the parsed fields.
            onPress={() => logShareIntent('edit pressed (not wired yet)')}
            style={({ pressed }) => [
              styles.editButton,
              { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
            ]}>
            <Svg width={16} height={16} viewBox="0 0 24 24">
              <Path
                fill={theme.text}
                d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a1.006 1.006 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
              />
            </Svg>
            <ThemedText type="smallBold" style={styles.editText}>
              {t('share.edit')}
            </ThemedText>
          </Pressable>

          <SelectField
            label={t('pickers.selectAccount')}
            value={selectedAccount?.name ?? null}
            onPress={() => setIsAccountPickerOpen(true)}
            open={isAccountPickerOpen}
          />

          <View style={styles.footer}>
            <ThemedText
              type="smallBold"
              themeColor="textSecondary"
              style={styles.prompt}>
              {t('share.prompt')}
            </ThemedText>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('share.addIncome')}
                disabled={isSaving}
                onPress={() => handleAdd('income')}
                style={({ pressed }) => [
                  styles.kindButton,
                  styles.incomeButton,
                  { opacity: isSaving ? 0.55 : pressed ? 0.8 : 1 },
                ]}>
                <ThemedText style={styles.kindButtonText}>{t('transaction.income')}</ThemedText>
              </Pressable>

              <View style={[styles.kindDivider, { backgroundColor: theme.background }]} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('share.addExpense')}
                disabled={isSaving}
                onPress={() => handleAdd('expense')}
                style={({ pressed }) => [
                  styles.kindButton,
                  styles.expenseButton,
                  { opacity: isSaving ? 0.55 : pressed ? 0.8 : 1 },
                ]}>
                <ThemedText style={styles.kindButtonText}>{t('transaction.expense')}</ThemedText>
              </Pressable>
            </View>
          </View>
        </>
      )}

      {isAccountPickerOpen ? (
        <OptionPicker
          options={accounts.map((account) => ({
            value: account.id,
            label: account.name,
          }))}
          value={accountId}
          onChange={(value) => {
            setSelectedAccountId(value);
            setIsAccountPickerOpen(false);
          }}
          title={t('pickers.selectAccount')}
          onDismiss={() => setIsAccountPickerOpen(false)}
        />
      ) : null}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
    gap: Spacing.three,
  },
  message: {
    textAlign: 'center',
  },
  preview: {
    alignSelf: 'center',
    width: '52%',
    height: 340,
    flexShrink: 1,
  },
  previewRows: {},
  previewLabel: {
    fontSize: 16,
    lineHeight: 22,
  },
  previewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  previewValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: 16,
    lineHeight: 22,
  },
  editButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: 14,
    minHeight: 52,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  editText: {
    fontSize: 16,
    lineHeight: 22,
  },
  footer: {
    marginTop: 'auto',
    gap: Spacing.three,
  },
  prompt: {
    textAlign: 'left',
  },
  actions: {
    flexDirection: 'row',
    borderRadius: 20,
    overflow: 'hidden',
  },
  kindButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 68,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
  },
  incomeButton: {
    backgroundColor: '#1E7C46',
  },
  expenseButton: {
    backgroundColor: '#B4232A',
  },
  kindDivider: {
    width: 2,
  },
  kindButtonText: {
    color: '#FFFFFF',
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    textAlign: 'center',
  },
  reading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.three,
    padding: Spacing.three,
    minHeight: 52,
  },
});
