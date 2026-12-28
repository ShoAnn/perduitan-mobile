import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CategorySelectField } from '@/components/form/category-select-field';
import {
  NumericKeypad,
  type NumericKeypadChange,
} from '@/components/form/numeric-keypad';
import { OptionPicker } from '@/components/form/option-picker';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing } from '@/constants/theme';
import { insertTransaction } from '@/db/transactions';
import { useDismissOnBack } from '@/hooks/use-dismiss-on-back';
import { useTheme } from '@/hooks/use-theme';
import { useAccounts } from '@/stores/accounts';
import { useCategories } from '@/stores/categories';
import {
  refreshLastUsedAccountId,
  useLastUsedAccountId,
} from '@/stores/last-used-account';
import type { CategoryKind } from '@/types/api';
import {
  buildTransactionPayload,
  formatCentsForEditing,
  formatDate,
  formatEditableDate,
  parseAmountToCents,
  parseEditableDate,
} from '@/utils/transactions';
import { categoryLabel } from '@/utils/category-names';
import { receiptScanUnavailableKey, scanReceiptFromGallery } from '@/utils/receipt-scan';
import Svg, { Path } from 'react-native-svg';

/** Which bottom panel is open; the keypad and option pickers are exclusive. */
type ActivePanel = 'amount' | 'account' | 'category' | 'description' | null;
/** Fields that can be scrolled to the center when they become active. */
type CenterTarget = 'date' | 'amount' | 'account' | 'category' | 'provider' | 'description';

/** Per-kind copy and defaults for the shared transaction form. */
const KIND_CONFIG: Record<
  CategoryKind,
  {
    titleKey: string;
    fillKey: string;
    descriptionPlaceholderKey: string;
    saveButtonKey: string;
    saveErrorKey: string;
    /** Lowercase category name preferred as default and pinned first in the picker. */
    preferredCategoryName: string;
  }
> = {
  income: {
    titleKey: 'navigation.addIncome',
    fillKey: 'scan.fillIncome',
    descriptionPlaceholderKey: 'placeholders.incomeDescription',
    saveButtonKey: 'buttons.saveIncome',
    saveErrorKey: 'errors.saveIncome',
    preferredCategoryName: 'salary',
  },
  expense: {
    titleKey: 'navigation.addExpense',
    fillKey: 'scan.fillExpense',
    descriptionPlaceholderKey: 'placeholders.expenseDescription',
    saveButtonKey: 'buttons.saveExpense',
    saveErrorKey: 'errors.saveExpense',
    preferredCategoryName: 'dining out',
  },
};

/**
 * Add/edit transaction form shared by the income and expense routes. In
 * `receiptEdit` mode (shared-receipt) the form is kind-neutral: no category
 * selector or scan button, and saving returns the edited fields to
 * `/shared-receipt` via route params instead of inserting a transaction.
 */
export function TransactionForm({
  kind,
  receiptEdit = false,
}: {
  kind?: CategoryKind;
  receiptEdit?: boolean;
}) {
  // Kind-specific config is only read on the standard paths below; the
  // receipt-edit paths branch on `receiptEdit` first.
  const config = KIND_CONFIG[kind ?? 'expense'];
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    accountId?: string;
    amount?: string;
    occurredOn?: string;
    description?: string;
    categoryName?: string;
    scanned?: string;
    scanNotice?: string;
    bank?: string;
  }>();
  const db = useSQLiteContext();

  /** True when the form was prefilled from a receipt scan. */
  const [scanned, setScanned] = useState(params.scanned === '1');
  /** Fades the fields a scan fills in and out of a highlight. */
  const [scanGlow] = useState(() => new Animated.Value(params.scanned === '1' ? 1 : 0));

  const accounts = useAccounts(db);
  const categories = useCategories(db);
  const lastUsedAccountId = useLastUsedAccountId(db);
  const kindCategories = useMemo(
    () => categories.filter((category) => category.kind === kind),
    [categories, kind]
  );
  const [occurredAt, setOccurredAt] = useState(
    () => parseEditableDate(params.occurredOn ?? '') ?? new Date()
  );
  const [isEditingDate, setIsEditingDate] = useState(false);
  const [dateDraft, setDateDraft] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);

  const [amount, setAmount] = useState(() => params.amount ?? '');
  const [amountCaret, setAmountCaret] = useState(0);
  const [activePanel, setActivePanel] = useState<ActivePanel>(scanned ? null : 'amount');
  const [amountError, setAmountError] = useState<string | null>(null);
  const initialAccountId = (() => {
    const raw = params.accountId;
    if (typeof raw === 'string') {
      const parsed = parseInt(raw, 10);
      if (!isNaN(parsed)) return parsed;
    }
    return null;
  })();
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(initialAccountId);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [description, setDescription] = useState(() => params.description ?? '');
  const [bank, setBank] = useState(params.bank ?? '');
  const descriptionInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollOffsetRef = useRef(0);
  const fieldRefs = useRef<Record<CenterTarget, ComponentRef<typeof View> | null>>({
    date: null,
    amount: null,
    account: null,
    category: null,
    provider: null,
    description: null,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(
    params.scanNotice ? t(params.scanNotice) : null
  );

  // Prefer the last used account, then fall back to the first stored account.
  const lastUsedAccount =
    lastUsedAccountId !== null && accounts.some((account) => account.id === lastUsedAccountId)
      ? lastUsedAccountId
      : null;
  const accountId = selectedAccountId ?? lastUsedAccount ?? accounts[0]?.id ?? null;

  const selectedAccount = accounts.find((account) => account.id === accountId);
  const selectedCategory = categories.find((category) => category.id === categoryId);

  useEffect(() => {
    if (receiptEdit || kindCategories.length === 0 || categoryId !== null) {
      return;
    }

    // Prefer the category suggested by a receipt scan when it exists.
    if (params.categoryName) {
      const scannedCategory = kindCategories.find(
        (category) => category.name.toLowerCase() === params.categoryName?.toLowerCase()
      );
      if (scannedCategory) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCategoryId(scannedCategory.id);
        return;
      }
    }

    const preferredCategory = kindCategories.find(
      (c) => c.name.toLowerCase() === config.preferredCategoryName
    );
    if (preferredCategory) {
      setCategoryId(preferredCategory.id);
    }
  }, [kindCategories, categoryId, params.categoryName, config.preferredCategoryName, receiptEdit]);

  // Drop a selection whose category was archived from the manage screen, so a
  // stale id can never be submitted.
  useEffect(() => {
    if (categoryId === null) {
      return;
    }
    if (!categories.some((category) => category.id === categoryId)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCategoryId(null);
    }
  }, [categories, categoryId]);

  // Advance focus into the description once a category is picked.
  useEffect(() => {
    if (activePanel === 'description') {
      descriptionInputRef.current?.focus();
    }
  }, [activePanel]);

  /** Scrolls so the field sits at the center of the visible area. */
  const scrollFieldToCenter = useCallback((field: CenterTarget) => {
    const node = fieldRefs.current[field];
    const scroll = scrollRef.current;
    if (!node || !scroll) {
      return;
    }
    node.measureInWindow((_fieldX, fieldY, _fieldWidth, fieldHeight) => {
      scroll.measureInWindow((_scrollX, scrollY, _scrollWidth, scrollHeight) => {
        const fieldCenterY = fieldY + fieldHeight / 2;
        const viewportCenterY = scrollY + scrollHeight / 2;
        const targetY = scrollOffsetRef.current + fieldCenterY - viewportCenterY;
        scroll.scrollTo({ y: Math.max(0, targetY), animated: true });
      });
    });
  }, []);

  /** Waits for the bottom panel (or keyboard) layout to settle, then centers the field. */
  const scrollFieldToCenterSoon = useCallback(
    (field: CenterTarget) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => scrollFieldToCenter(field));
      });
    },
    [scrollFieldToCenter]
  );

  // Keep the active field centered; when it sits near the bottom the list
  // scrolls up so it stays visible above the open panel or keyboard.
  useEffect(() => {
    if (activePanel) {
      scrollFieldToCenterSoon(activePanel);
    }
  }, [activePanel, scrollFieldToCenterSoon]);

  useEffect(() => {
    if (isEditingDate) {
      scrollFieldToCenterSoon('date');
    }
  }, [isEditingDate, scrollFieldToCenterSoon]);

  /** Fades a scan highlight in, holds briefly, then fades it out. */
  const playScanGlow = () => {
    scanGlow.stopAnimation();
    scanGlow.setValue(0);
    Animated.sequence([
      Animated.timing(scanGlow, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.delay(250),
      Animated.timing(scanGlow, {
        toValue: 0,
        duration: 350,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  };

  // Fade out the highlight that starts on mount for a scan-prefilled form.
  useEffect(() => {
    if (params.scanned !== '1') {
      return;
    }

    Animated.sequence([
      Animated.delay(300),
      Animated.timing(scanGlow, {
        toValue: 0,
        duration: 350,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [params.scanned, scanGlow]);

  const startEditingDate = () => {
    setActivePanel(null);
    setDateDraft(formatEditableDate(occurredAt));
    setDateError(null);
    setIsEditingDate(true);
  };

  const commitDate = () => {
    const parsed = parseEditableDate(dateDraft);
    if (!parsed) {
      setDateError(t('errors.dateFormat'));
      return;
    }

    setOccurredAt(parsed);
    setDateError(null);
    setIsEditingDate(false);
  };

  const stopEditingDate = () => {
    if (parseEditableDate(dateDraft)) {
      commitDate();
      return;
    }

    // Discard an invalid draft instead of trapping the user in the field.
    setDateDraft('');
    setDateError(null);
    setIsEditingDate(false);
  };

  const handleAmountChange = ({ value, caret }: NumericKeypadChange) => {
    setAmount(value);
    setAmountCaret(caret);
    setAmountError(null);
  };

  // Back rule: first back press dismisses the open panel (see hook).
  const dismissPanel = useDismissOnBack(activePanel !== null, () => {
    setActivePanel(null);
    Keyboard.dismiss();
  });

  const submitAmount = () => {
    // Release the amount input first, otherwise it keeps focus while its
    // keypad is hidden and tapping it no longer reopens the keypad.
    Keyboard.dismiss();
    // Advance focus to the next select input.
    setActivePanel('account');
  };

  const openAccountPicker = () => {
    Keyboard.dismiss();
    setActivePanel('account');
  };

  const openCategoryPicker = () => {
    Keyboard.dismiss();
    setActivePanel('category');
  };

  const handleAccountChange = (value: number | null) => {
    setSelectedAccountId(value);
    // Advance focus to the next select input.
    setActivePanel('category');
  };

  const handleCategoryChange = (value: number | null) => {
    setCategoryId(value);
    // Advance focus to the description input.
    setActivePanel('description');
  };

  const handleAddCategory = () => {
    setActivePanel(null);
    Keyboard.dismiss();
    router.push('/new-category');
  };

  const handleManageCategories = () => {
    setActivePanel(null);
    Keyboard.dismiss();
    router.push('/manage-categories');
  };

  const handleAddAccount = () => {
    setActivePanel(null);
    Keyboard.dismiss();
    router.push('/add-account');
  };

  const handleScanReceipt = async () => {
    if (isScanning || !kind) {
      return;
    }

    dismissPanel();
    setScanError(null);
    setScanNotice(null);
    setIsScanning(true);

    try {
      const result = await scanReceiptFromGallery(kind);

      if (result.status === 'canceled') {
        return;
      }

      if (result.status === 'unavailable') {
        setScanError(t(receiptScanUnavailableKey(result.reason)));
        return;
      }

      if (result.status === 'error') {
        setScanError(t(result.messageKey));
        return;
      }

      const { receipt } = result;

      if (receipt.amountCents !== null) {
        const nextAmount = formatCentsForEditing(receipt.amountCents);
        setAmount(nextAmount);
        setAmountCaret(nextAmount.length);
        setAmountError(null);
      }

      if (receipt.occurredOn) {
        const parsedDate = parseEditableDate(receipt.occurredOn);
        if (parsedDate) {
          setOccurredAt(parsedDate);
          setDateError(null);
          setIsEditingDate(false);
        }
      }

      if (receipt.description) {
        setDescription(receipt.description);
      }

      if (receipt.suggestedCategoryName) {
        const matchedCategory = kindCategories.find(
          (category) =>
            category.name.toLowerCase() === receipt.suggestedCategoryName?.toLowerCase()
        );
        if (matchedCategory) {
          setCategoryId(matchedCategory.id);
        }
      }

      if (receipt.provider) {
        setBank(receipt.provider);
      }

      setScanned(true);
      playScanGlow();

      if (receipt.warnings.length > 0) {
        setScanNotice(t(receipt.warnings[0]));
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleSave = async () => {
    if (isSaving) {
      return;
    }

    let effectiveDate = occurredAt;

    // Commit an in-progress date edit so tapping Save never uses the old date.
    if (isEditingDate) {
      const parsed = parseEditableDate(dateDraft);
      if (!parsed) {
        setDateError(t('errors.dateFormat'));
        return;
      }
      effectiveDate = parsed;
      setOccurredAt(parsed);
      setDateError(null);
      setIsEditingDate(false);
    }

    const amountCents = parseAmountToCents(amount);
    if (amountCents === null || amountCents <= 0) {
      setAmountError(t('errors.amountRequired'));
      return;
    }

    // Receipt edit: hand the fields back to the shared-receipt screen (still
    // in the stack below) instead of inserting. The account is optional
    // here — the shared screen's selector and quick-add validation own it.
    // The nonce lets the shared screen apply each return exactly once,
    // including repeat edits.
    if (receiptEdit) {
      dismissPanel();
      router.dismissTo({
        pathname: '/shared-receipt',
        params: {
          editedAmountCents: String(amountCents),
          editedOccurredOn: formatEditableDate(effectiveDate),
          editedDescription: description,
          editedProvider: bank,
          ...(accountId !== null ? { editedAccountId: String(accountId) } : {}),
          receiptEditNonce: String(Date.now()),
        },
      });
      return;
    }

    if (accountId === null) {
      setSaveError(t('errors.accountRequired'));
      return;
    }

    // Standard routes always pass a kind; receipt-edit returned above.
    if (!kind) {
      return;
    }

    const payload = buildTransactionPayload({
      kind,
      accountId,
      categoryId,
      amountCents,
      description,
      occurredOn: effectiveDate,
      bank,
    });

    setSaveError(null);
    setIsSaving(true);
    try {
      await insertTransaction(db, payload);
      await refreshLastUsedAccountId(db).catch((error: unknown) => {
        console.error('Failed to refresh the last used account', error);
      });
    } catch (error) {
      console.error('Failed to save transaction', error);
      setSaveError(t(config.saveErrorKey));
      return;
    } finally {
      setIsSaving(false);
    }

    dismissPanel();

    if (kind === 'income') {
      // Return to the home screen instead of the screen that opened this form
      // (e.g. add-account), which may still be sitting in a submitting state.
      router.dismissTo('/');
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  return (
    <ThemedView style={styles.container}>
      <Stack.Screen
        options={{
          title: receiptEdit ? t('share.edit') : t(config.titleKey),
          headerRight: receiptEdit ? undefined : () => (
            <Pressable
              onPress={handleScanReceipt}
              disabled={isScanning}
              accessibilityRole="button"
              accessibilityLabel={t('scan.chooseAccessibility')}
              accessibilityHint={
                isScanning ? t('scan.readingReceipt') : t(config.fillKey)
              }
              accessibilityState={{ disabled: isScanning, busy: isScanning }}
              hitSlop={Spacing.two}
              style={({ pressed }) => [
                styles.headerButton,
                {
                  backgroundColor: theme.accentSecondary,
                  borderColor: theme.border,
                },
                brutalShadow(theme.shadow, 2),
                isScanning && styles.disabled,
                pressed && styles.pressed,
              ]}>
              <Svg width={26} height={26} viewBox="0 0 24 24">
                <Path
                  fill={theme.onAccent}
                  d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2L7.17 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.17L15 2H9z"
                />
              </Svg>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}>
        <SafeAreaView
          edges={
            activePanel === 'amount' ||
            activePanel === 'account' ||
            (!receiptEdit && activePanel === 'category')
              ? ['left', 'right']
              : ['bottom', 'left', 'right']
          }
          style={styles.container}>
          <ScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            onScroll={(event) => {
              scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}>
            <View style={styles.form}>
              <View
                ref={(node) => {
                  fieldRefs.current.date = node;
                }}
                collapsable={false}>
                <View style={styles.dateRow}>
                  <Animated.View
                    pointerEvents="none"
                    style={[styles.dateGlow, { borderColor: theme.accent, opacity: scanGlow }]}
                  />
                  <ThemedText type="smallBold" themeColor="textSecondary" style={styles.fieldLabel}>
                    {t('forms.date')}
                  </ThemedText>

                  {isEditingDate ? (
                    <TextInput
                      value={dateDraft}
                      onChangeText={(value) => {
                        setDateDraft(value);
                        setDateError(null);
                      }}
                      onBlur={stopEditingDate}
                      onSubmitEditing={commitDate}
                      autoFocus
                      selectTextOnFocus
                      returnKeyType="done"
                      accessibilityLabel={t('forms.date')}
                      placeholder={t('placeholders.date')}
                      placeholderTextColor={theme.textSecondary}
                      selectionColor={theme.accent}
                      style={[styles.dateInput, { color: theme.text }]}
                    />
                  ) : (
                    <Pressable
                      onPress={startEditingDate}
                      accessibilityRole="button"
                      accessibilityHint={t('hints.tapToEditDate')}
                      hitSlop={Spacing.two}>
                      <ThemedText>{formatDate(occurredAt)}</ThemedText>
                    </Pressable>
                  )}
                </View>

                {dateError ? (
                  <ThemedText type="small" style={{ color: theme.negative }}>
                    {dateError}
                  </ThemedText>
                ) : null}
              </View>

              {scanError ? (
                <ThemedText type="small" style={{ color: theme.negative }}>
                  {scanError}
                </ThemedText>
              ) : null}

              {scanNotice ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {scanNotice}
                </ThemedText>
              ) : null}

              <View
                ref={(node) => {
                  fieldRefs.current.amount = node;
                }}
                collapsable={false}>
                <TextField
                  label={t('forms.amount')}
                  size="large"
                  prefix={selectedAccount?.currency}
                  value={amount}
                  focused={activePanel === 'amount'}
                  glow={scanGlow}
                  inputMode="none"
                  contextMenuHidden
                  caretHidden={activePanel !== 'amount'}
                  selection={activePanel === 'amount' ? { start: amountCaret, end: amountCaret } : undefined}
                  onSelectionChange={(event) => {
                    setAmountCaret(event.nativeEvent.selection.start);
                  }}
                  onFocus={() => setActivePanel('amount')}
                  placeholder={t('placeholders.amount')}
                  autoFocus={!scanned}
                  error={amountError ?? undefined}
                />
              </View>

              <View
                ref={(node) => {
                  fieldRefs.current.account = node;
                }}
                collapsable={false}>
                <SelectField
                  label={t('forms.account')}
                  value={selectedAccount?.name ?? null}
                  placeholder={t('pickers.selectAccount')}
                  onPress={openAccountPicker}
                  open={activePanel === 'account'}
                />
              </View>

              {receiptEdit ? null : (
                <View
                  ref={(node) => {
                    fieldRefs.current.category = node;
                  }}
                  collapsable={false}>
                  <CategorySelectField
                    value={selectedCategory ? categoryLabel(selectedCategory.name, t) : null}
                    onPress={openCategoryPicker}
                    open={activePanel === 'category'}
                    glow={scanGlow}
                    onManagePress={handleManageCategories}
                  />
                </View>
              )}

              <View
                ref={(node) => {
                  fieldRefs.current.provider = node;
                }}
                collapsable={false}>
                <TextField
                  label={t('forms.provider')}
                  value={bank}
                  onChangeText={(value) => {
                    setBank(value);
                  }}
                  onFocus={() => {
                    setActivePanel(null);
                    scrollFieldToCenterSoon('provider');
                  }}
                  glow={scanGlow}
                />
              </View>

              <View
                ref={(node) => {
                  fieldRefs.current.description = node;
                }}
                collapsable={false}>
                <TextField
                  label={t('forms.description')}
                  inputRef={descriptionInputRef}
                  value={description}
                  onChangeText={(value) => {
                    setDescription(value);
                  }}
                  onFocus={() => {
                    setActivePanel(null);
                    scrollFieldToCenterSoon('description');
                  }}
                  glow={scanGlow}
                  placeholder={receiptEdit ? undefined : t(config.descriptionPlaceholderKey)}
                  placeholderTextColor={`${theme.textSecondary}B3`}
                  multiline
                  maxLength={280}
                />
              </View>

              <Pressable
                onPress={handleSave}
                disabled={isSaving}
                accessibilityRole="button"
                accessibilityLabel={receiptEdit ? t('common.save') : t(config.saveButtonKey)}
                accessibilityState={{ disabled: isSaving, busy: isSaving }}
                style={({ pressed }) => [
                  styles.saveButton,
                  {
                    backgroundColor: theme.accent,
                    borderColor: theme.border,
                    opacity: isSaving ? 0.6 : pressed ? 0.8 : 1,
                  },
                  brutalShadow(theme.shadow),
                ]}>
                <ThemedText type="smallBold" style={[styles.saveButtonText, { color: theme.onAccent }]}>
                  {isSaving
                    ? t('common.saving')
                    : receiptEdit
                      ? t('common.save')
                      : t(config.saveButtonKey)}
                </ThemedText>
              </Pressable>

              {saveError ? (
                <ThemedText type="small" style={{ color: theme.negative }}>
                  {saveError}
                </ThemedText>
              ) : null}
            </View>
          </ScrollView>

          {activePanel === 'amount' ? (
            <NumericKeypad
              value={amount}
              caret={amountCaret}
              onChange={handleAmountChange}
              onSubmit={submitAmount}
              title={t('pickers.selectAmount')}
              onDismiss={dismissPanel}
            />
          ) : null}

          {activePanel === 'account' ? (
            <OptionPicker
              options={accounts.map((account) => ({
                value: account.id,
                label: account.name,
              }))}
              value={accountId}
              onChange={handleAccountChange}
              title={t('pickers.selectAccount')}
              onDismiss={dismissPanel}
              // No add-account detour in receipt-edit mode: that route
              // replaces to /add-income and would lose the edited fields.
              onAdd={receiptEdit ? undefined : handleAddAccount}
              addLabel={t('buttons.addAccount')}
              addAccessibilityLabel={t('buttons.addAccount')}
            />
          ) : null}

          {!receiptEdit && activePanel === 'category' ? (
            <OptionPicker
              options={[
                ...kindCategories
                  .filter((c) => c.name.toLowerCase() === config.preferredCategoryName)
                  .map((category) => ({
                    value: category.id,
                    label: categoryLabel(category.name, t),
                  })),
                ...kindCategories
                  .filter((c) => c.name.toLowerCase() !== config.preferredCategoryName)
                  .map((category) => ({
                    value: category.id,
                    label: categoryLabel(category.name, t),
                  })),
              ]}
              value={categoryId}
              onChange={handleCategoryChange}
              onAdd={handleAddCategory}
              addLabel={t('buttons.addCategory')}
              addAccessibilityLabel={t('buttons.addCategory')}
              title={t('pickers.selectCategory')}
              onDismiss={dismissPanel}
            />
          ) : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    alignItems: 'center',
    padding: Spacing.four,
    paddingBottom: Spacing.six,
  },
  form: {
    width: '100%',
    maxWidth: 520,
    gap: Spacing.four,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    minHeight: 44,
    paddingVertical: Spacing.two,
  },
  fieldLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  dateGlow: {
    position: 'absolute',
    top: -Spacing.one,
    left: -Spacing.one,
    right: -Spacing.one,
    bottom: -Spacing.one,
    borderWidth: Brutal.borderWidth,
    borderRadius: Brutal.radiusSmall,
  },
  dateInput: {
    flex: 1,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    textAlign: 'right',
    paddingVertical: Spacing.two,
  },
  saveButton: {
    minHeight: 52,
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
  },
  saveButtonText: {
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  headerButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  disabled: {
    opacity: 0.6,
  },
});
