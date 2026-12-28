import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useShareIntentContext } from 'expo-share-intent';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { OptionPicker } from '@/components/form/option-picker';
import { SelectField } from '@/components/form/select-field';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing } from '@/constants/theme';
import { insertTransaction } from '@/db/transactions';
import { useDismissOnBack } from '@/hooks/use-dismiss-on-back';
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
import {
  buildTransactionPayload,
  formatCentsForEditing,
  parseEditableDate,
} from '@/utils/transactions';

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
  // Fields handed back by the receipt edit form (see handleEdit). The nonce
  // distinguishes repeat edits that return to this still-mounted screen.
  const {
    editedAmountCents,
    editedOccurredOn,
    editedDescription,
    editedProvider,
    editedAccountId,
    receiptEditNonce,
  } = useLocalSearchParams<{
    editedAmountCents?: string;
    editedOccurredOn?: string;
    editedDescription?: string;
    editedProvider?: string;
    editedAccountId?: string;
    receiptEditNonce?: string;
  }>();
  const appliedEditNonce = useRef<string | null>(null);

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

  // Apply fields returned by the receipt edit form exactly once per nonce
  // (the params stay on this route after returning, so repeat applies would
  // resurrect stale values after later edits on this screen).
  useEffect(() => {
    if (typeof receiptEditNonce !== 'string' || appliedEditNonce.current === receiptEditNonce) {
      return;
    }
    appliedEditNonce.current = receiptEditNonce;

    const cents = Number.parseInt(editedAmountCents ?? '', 10);
    setParsedReceipt((previous) =>
      previous
        ? {
            ...previous,
            amountCents:
              Number.isFinite(cents) && cents > 0 ? cents : previous.amountCents,
            occurredOn: editedOccurredOn || previous.occurredOn,
            description:
              editedDescription !== undefined
                ? editedDescription.trim() || null
                : previous.description,
            provider:
              editedProvider !== undefined
                ? editedProvider.trim() || null
                : previous.provider,
          }
        : previous
    );

    const editedAccount = Number.parseInt(editedAccountId ?? '', 10);
    if (Number.isFinite(editedAccount)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedAccountId(editedAccount);
    }
    setSaveError(null);
    logShareIntent('receipt edit applied', { nonce: receiptEditNonce });
  }, [
    editedAccountId,
    editedAmountCents,
    editedDescription,
    editedOccurredOn,
    editedProvider,
    receiptEditNonce,
  ]);

  // Default to the last used account, then the first stored account.
  const lastUsedAccount =
    lastUsedAccountId !== null && accounts.some((account) => account.id === lastUsedAccountId)
      ? lastUsedAccountId
      : null;
  const accountId = selectedAccountId ?? lastUsedAccount ?? accounts[0]?.id ?? null;
  const selectedAccount = accounts.find((account) => account.id === accountId);

  // Back rule: first back press (hardware, header, or gesture) dismisses
  // the account picker instead of leaving the screen (see hook).
  useDismissOnBack(isAccountPickerOpen, () => setIsAccountPickerOpen(false));

  const handleAdd = useCallback(
    async (kind: ReceiptKind) => {
      if (!parsedReceipt || isScanning || isSaving || hasImported) {
        return;
      }

      // The payload fields come from `parsedReceipt` state, which carries
      // any edits returned by the edit form. Re-parsing the raw OCR here
      // would discard them, so the re-parse (cheap, synchronous, no
      // re-scan) only resolves the suggested category for the tapped kind.
      const receipt = parseReceiptText(parsedReceipt.rawText, { kind });

      if (parsedReceipt.amountCents === null || parsedReceipt.amountCents <= 0) {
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
        amountCents: parsedReceipt.amountCents,
        description: parsedReceipt.description ?? '',
        occurredOn: parseEditableDate(parsedReceipt.occurredOn ?? '') ?? new Date(),
        bank: parsedReceipt.provider,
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

  // Edit pushes the kind-neutral receipt form over this screen with the
  // current (possibly already edited) fields. Saving there dismisses back
  // here with the updated values as params, which the effect above applies;
  // cancelling just pops back. The share intent stays pending throughout,
  // and ShareIntentRedirect exempts the edit route.
  const handleEdit = () => {
    if (!parsedReceipt || isScanning || isSaving || hasImported) {
      return;
    }

    logShareIntent('edit pressed, opening form');
    router.push({
      pathname: '/edit-receipt',
      params: {
        ...(accountId !== null ? { accountId: String(accountId) } : {}),
        ...(parsedReceipt.amountCents !== null
          ? { amount: formatCentsForEditing(parsedReceipt.amountCents) }
          : {}),
        ...(parsedReceipt.occurredOn ? { occurredOn: parsedReceipt.occurredOn } : {}),
        ...(parsedReceipt.description ? { description: parsedReceipt.description } : {}),
        ...(parsedReceipt.provider ? { bank: parsedReceipt.provider } : {}),
        ...(parsedReceipt.warnings.length > 0
          ? { scanNotice: parsedReceipt.warnings[0] }
          : {}),
        scanned: '1',
      },
    });
  };

  const handleCancel = () => {
    resetShareIntent();
    router.replace('/');
  };

  const renderCancel = () => (
    <Pressable
      onPress={handleCancel}
      disabled={isSaving}
      accessibilityRole="button"
      accessibilityLabel={t('common.cancel')}
      hitSlop={Spacing.two}
      style={({ pressed }) => [
        styles.headerButton,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
          opacity: isSaving ? 0.6 : pressed ? 0.8 : 1,
        },
        brutalShadow(theme.shadow, 2),
      ]}>
      <ThemedText type="smallBold" style={[styles.headerButtonText, { color: theme.text }]}>
        {t('common.cancel')}
      </ThemedText>
    </Pressable>
  );

  if (!isReady || hasImported) {
    return (
      <ThemedView style={styles.centered}>
        <Stack.Screen options={{ headerRight: hasImported ? undefined : renderCancel }} />
        <ActivityIndicator />
      </ThemedView>
    );
  }

  if (!image) {
    return (
      <ThemedView style={styles.centered}>
        <Stack.Screen options={{ headerRight: renderCancel }} />
        <ThemedText type="small" themeColor="textSecondary" style={styles.message}>
          {t('share.noImage')}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/')}
          style={({ pressed }) => [
            styles.option,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
              opacity: pressed ? 0.8 : 1,
            },
            brutalShadow(theme.shadow, 2),
          ]}>
          <ThemedText type="smallBold">{t('share.goHome')}</ThemedText>
        </Pressable>
      </ThemedView>
    );
  }

  if (error) {
    return (
      <ThemedView style={styles.container}>
        <Stack.Screen options={{ headerRight: renderCancel }} />
        <Image
          source={{ uri: image.path }}
          resizeMode="contain"
          style={[
            styles.preview,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
            brutalShadow(theme.shadow, 2),
          ]}
        />
        <ThemedText type="small" style={{ color: theme.negative }}>
          {error}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/')}
          style={({ pressed }) => [
            styles.option,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
              opacity: pressed ? 0.8 : 1,
            },
            brutalShadow(theme.shadow, 2),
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
    <ThemedView style={styles.root}>
      <Stack.Screen options={{ headerRight: renderCancel }} />
      <View style={styles.container}>
        <Image
          source={{ uri: image.path }}
          resizeMode="contain"
          style={[
            styles.preview,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
            brutalShadow(theme.shadow, 2),
          ]}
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
            <View
              style={[
                styles.previewRows,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
                brutalShadow(theme.shadow, 2),
              ]}>
              {previewRows.map(([label, value], index) => (
                <View
                  key={label}
                  style={[
                    styles.previewRow,
                    index > 0 && {
                      borderTopWidth: 1,
                      borderTopColor: theme.border,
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
            accessibilityState={{ disabled: isSaving }}
            disabled={isSaving}
            onPress={handleEdit}
            style={({ pressed }) => [
              styles.editButton,
              {
                backgroundColor: theme.accentSecondary,
                borderColor: theme.border,
                opacity: isSaving ? 0.55 : pressed ? 0.8 : 1,
              },
              brutalShadow(theme.shadow),
            ]}>
            <Svg width={16} height={16} viewBox="0 0 24 24">
              <Path
                fill={theme.onAccent}
                d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a1.006 1.006 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
              />
            </Svg>
            <ThemedText type="smallBold" style={[styles.editText, { color: theme.onAccent }]}>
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
                  {
                    backgroundColor: theme.accent,
                    borderColor: theme.border,
                    opacity: isSaving ? 0.55 : pressed ? 0.8 : 1,
                  },
                  brutalShadow(theme.shadow),
                ]}>
                <ThemedText style={[styles.kindButtonText, { color: theme.onAccent }]}>
                  {t('transaction.income')}
                </ThemedText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('share.addExpense')}
                disabled={isSaving}
                onPress={() => handleAdd('expense')}
                style={({ pressed }) => [
                  styles.kindButton,
                  {
                    backgroundColor: theme.negative,
                    borderColor: theme.border,
                    opacity: isSaving ? 0.55 : pressed ? 0.8 : 1,
                  },
                  brutalShadow(theme.shadow),
                ]}>
                <ThemedText style={[styles.kindButtonText, { color: theme.onAccent }]}>
                  {t('transaction.expense')}
                </ThemedText>
              </Pressable>
            </View>
          </View>
        </>
      )}
      </View>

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
  root: {
    flex: 1,
  },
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
  headerButton: {
    minHeight: 36,
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  headerButtonText: {
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  message: {
    textAlign: 'center',
  },
  preview: {
    alignSelf: 'center',
    width: '52%',
    height: 340,
    flexShrink: 1,
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
  },
  previewRows: {
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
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
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
    minHeight: 52,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  editText: {
    fontSize: 16,
    lineHeight: 22,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  footer: {
    marginTop: 'auto',
    gap: Spacing.three,
  },
  prompt: {
    textAlign: 'left',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  kindButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 68,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
  },
  kindButtonText: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 1,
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
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
    padding: Spacing.three,
    minHeight: 52,
  },
});
