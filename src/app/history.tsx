import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { FlatList, Modal, Pressable, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomNav } from '@/components/bottom-nav';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing } from '@/constants/theme';
import { listAllAccounts } from '@/db/accounts';
import { listTransactions } from '@/db/transactions';
import { useTheme } from '@/hooks/use-theme';
import { useLastUsedAccountId } from '@/stores/last-used-account';
import type { Account } from '@/types/api';
import { categoryLabel } from '@/utils/category-names';
import {
  formatCurrency,
  formatDayLabel,
  formatMonthLong,
  formatMonthShort,
} from '@/utils/format';
import { toDateString } from '@/utils/transactions';
import { useEffect, useMemo, useState } from 'react';

type Tab = 'expense' | 'income';
type Transaction = Awaited<ReturnType<typeof listTransactions>>[number];

const ALL_TIME = 'all';
const SHOW_ARCHIVED_KEY = 'history.showArchivedAccounts';

/** Account name with an `(archived)` marker for soft-deleted accounts. */
function accountLabel(account: Account, t: TFunction): string {
  return account.archived_at
    ? `${account.name} ${t('common.archivedSuffix')}`
    : account.name;
}

/** Reads the persisted "show archived" preference, defaulting to hidden. */
function readShowArchived(): boolean {
  try {
    return Storage.getItemSync(SHOW_ARCHIVED_KEY) === '1';
  } catch (error) {
    console.error('Failed to load the show archived preference', error);
    return false;
  }
}

type Row =
  | { type: 'header'; key: string; label: string }
  | { type: 'transaction'; key: string; transaction: Transaction };

/** Local `YYYY-MM` for a date. */
function monthKey(date: Date): string {
  return toDateString(date).slice(0, 7);
}

export default function HistoryScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const db = useSQLiteContext();

  const lastUsedAccountId = useLastUsedAccountId(db);

  const [tab, setTab] = useState<Tab>('expense');
  const [transactions, setTransactions] = useState<Awaited<ReturnType<typeof listTransactions>>>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>(ALL_TIME);
  // `undefined` means the filter still follows the last used account. Once the
  // user picks one (including "All accounts") their choice takes over.
  const [accountFilter, setAccountFilter] = useState<number | null | undefined>(undefined);
  const [showArchived, setShowArchived] = useState(readShowArchived);
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);

  useEffect(() => {
    listTransactions(db).then((all) => {
      setTransactions(all);
    });
  }, [db]);

  useEffect(() => {
    let isActive = true;

    listAllAccounts(db)
      .then((all) => {
        if (isActive) {
          setAccounts(all);
        }
      })
      .catch((error: unknown) => {
        console.error('Failed to load accounts for the history filter', error);
      });

    return () => {
      isActive = false;
    };
  }, [db]);

  // Mount with the account used by the most recent transaction. Deleted
  // accounts are not returned by the store, so this always points at a valid
  // account (or at everything when there is no such account).
  const selectedAccountId =
    accountFilter === undefined
      ? lastUsedAccountId !== null &&
        accounts.some((account) => account.id === lastUsedAccountId)
        ? lastUsedAccountId
        : null
      : accountFilter;

  const accountOptions = useMemo(
    () => (showArchived ? accounts : accounts.filter((account) => account.archived_at === null)),
    [accounts, showArchived]
  );

  const selectedAccount = accounts.find((account) => account.id === selectedAccountId) ?? null;
  const selectedAccountLabel = selectedAccount
    ? accountLabel(selectedAccount, t)
    : t('history.allAccounts');

  const handleShowArchivedChange = (value: boolean) => {
    setShowArchived(value);
    Storage.setItem(SHOW_ARCHIVED_KEY, value ? '1' : '0').catch((error: unknown) => {
      console.error('Failed to save the show archived preference', error);
    });

    // Don't keep filtering by an account that is no longer listed.
    if (!value && selectedAccount?.archived_at) {
      setAccountFilter(null);
    }
  };

  const months = useMemo(() => {
    const keys = new Set(transactions.map((t) => t.occurred_on.slice(0, 7)));
    keys.add(monthKey(new Date()));
    return [...keys].sort().reverse();
  }, [transactions]);

  const filtered = useMemo(
    () =>
      transactions.filter((t) => {
        if (tab === 'expense' ? t.amount_cents >= 0 : t.amount_cents <= 0) {
          return false;
        }
        if (selectedAccountId !== null && t.account_id !== selectedAccountId) {
          return false;
        }
        return selectedMonth === ALL_TIME || t.occurred_on.startsWith(`${selectedMonth}-`);
      }),
    [transactions, tab, selectedMonth, selectedAccountId]
  );

  const emptyKind = t(`kinds.${tab}`);
  const emptyMonth = selectedMonth === ALL_TIME ? null : formatMonthLong(selectedMonth);
  const emptyAccount = selectedAccount ? accountLabel(selectedAccount, t) : null;
  const emptyLabel = emptyAccount
    ? emptyMonth
      ? t('history.noAccountTransactionsIn', {
          kind: emptyKind,
          account: emptyAccount,
          month: emptyMonth,
        })
      : t('history.noAccountTransactions', { kind: emptyKind, account: emptyAccount })
    : emptyMonth
      ? t('history.noKindTransactionsIn', { kind: emptyKind, month: emptyMonth })
      : t('history.noTransactions');

  // Flat rows so each day can be introduced by a separator header. The query
  // already orders by `occurred_on`, so each group stays contiguous.
  const rows = useMemo(() => {
    const result: Row[] = [];
    let lastDate: string | null = null;

    for (const transaction of filtered) {
      if (transaction.occurred_on !== lastDate) {
        lastDate = transaction.occurred_on;
        result.push({
          type: 'header',
          key: `header-${transaction.occurred_on}`,
          label: formatDayLabel(transaction.occurred_on, t),
        });
      }
      result.push({
        type: 'transaction',
        key: `transaction-${transaction.id}`,
        transaction,
      });
    }

    return result;
  }, [filtered, t]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
        <View style={styles.filterRow}>
          <Pressable
            onPress={() => setShowMonthPicker(true)}
            accessibilityRole="button"
            accessibilityLabel={t('history.filterByMonthAccessibility', {
              value:
                selectedMonth === ALL_TIME ? t('history.allTime') : formatMonthLong(selectedMonth),
            })}
            style={({ pressed }) => [
              styles.filterButton,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              brutalShadow(theme.shadow, 2),
              pressed && styles.pressed,
            ]}>
            <ThemedText type="smallBold" numberOfLines={1} style={styles.filterLabel}>
              {selectedMonth === ALL_TIME ? t('history.allTime') : formatMonthShort(selectedMonth)}
            </ThemedText>
            <ThemedText type="smallBold" style={styles.filterChevron}>
              ⌄
            </ThemedText>
          </Pressable>

          <Pressable
            onPress={() => setShowAccountPicker(true)}
            accessibilityRole="button"
            accessibilityLabel={t('history.filterByAccountAccessibility', {
              value: selectedAccountLabel,
            })}
            style={({ pressed }) => [
              styles.filterButton,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              brutalShadow(theme.shadow, 2),
              pressed && styles.pressed,
            ]}>
            <ThemedText type="smallBold" numberOfLines={1} style={styles.filterLabel}>
              {selectedAccountLabel}
            </ThemedText>
            <ThemedText type="smallBold" style={styles.filterChevron}>
              ⌄
            </ThemedText>
          </Pressable>
        </View>

        <View style={[styles.tabBar, { borderBottomColor: theme.border }]}>
          <Pressable
            onPress={() => setTab('expense')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'expense' }}
            style={[
              styles.tabButton,
              {
                backgroundColor: tab === 'expense' ? theme.accent : 'transparent',
                borderColor: tab === 'expense' ? theme.border : 'transparent',
              },
              tab === 'expense' && brutalShadow(theme.shadow, 2),
            ]}>
            <ThemedText
              type="smallBold"
              style={{
                color: tab === 'expense' ? theme.onAccent : theme.text,
                textTransform: 'uppercase',
                letterSpacing: 0.8,
              }}>
              {t('history.expense')}
            </ThemedText>
          </Pressable>
          <Pressable
            onPress={() => setTab('income')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'income' }}
            style={[
              styles.tabButton,
              {
                backgroundColor: tab === 'income' ? theme.accent : 'transparent',
                borderColor: tab === 'income' ? theme.border : 'transparent',
              },
              tab === 'income' && brutalShadow(theme.shadow, 2),
            ]}>
            <ThemedText
              type="smallBold"
              style={{
                color: tab === 'income' ? theme.onAccent : theme.text,
                textTransform: 'uppercase',
                letterSpacing: 0.8,
              }}>
              {t('history.income')}
            </ThemedText>
          </Pressable>
        </View>

        <FlatList
          style={styles.list}
          data={rows}
          keyExtractor={(item) => item.key}
          ListEmptyComponent={() => (
            <ThemedText style={styles.empty}>{emptyLabel}</ThemedText>
          )}
          renderItem={({ item }) => {
            if (item.type === 'header') {
              return (
                <ThemedText type="small" themeColor="textSecondary" style={styles.dayHeader}>
                  {item.label}
                </ThemedText>
              );
            }

            const transaction = item.transaction;

            return (
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/transaction/[id]',
                    params: { id: String(transaction.id) },
                  })
                }
                accessibilityRole="button"
                accessibilityLabel={t('history.rowAccessibility', {
                  category: transaction.category_name
                    ? categoryLabel(transaction.category_name, t)
                    : t('common.uncategorized'),
                  kind: t(transaction.amount_cents > 0 ? 'kinds.income' : 'kinds.expense'),
                })}
                style={({ pressed }) => (pressed ? styles.pressed : undefined)}>
                <ThemedView
                  type="backgroundElement"
                  style={[
                    styles.card,
                    { borderColor: theme.border },
                    brutalShadow(theme.shadow, 2),
                  ]}>
                  <View style={styles.cardRow}>
                    <View>
                      <ThemedText type="smallBold">
                        {transaction.category_name
                          ? categoryLabel(transaction.category_name, t)
                          : t('common.uncategorized')}
                      </ThemedText>
                    </View>
                    <ThemedText
                      type="smallBold"
                      style={{
                        color: transaction.amount_cents > 0 ? theme.positive : theme.negative,
                      }}>
                      {formatCurrency(transaction.amount_cents)}
                    </ThemedText>
                  </View>
                  {transaction.description ? (
                    <ThemedText type="small" themeColor="textSecondary" style={styles.desc}>
                      {transaction.description}
                    </ThemedText>
                  ) : null}
                </ThemedView>
              </Pressable>
            );
          }}
          contentContainerStyle={styles.listContent}
        />
      </SafeAreaView>

      <BottomNav active="history" />

      <Modal
        visible={showMonthPicker}
        transparent
        animationType="none"
        onRequestClose={() => setShowMonthPicker(false)}>
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setShowMonthPicker(false)}
          accessibilityRole="button"
          accessibilityLabel={t('history.closeMonthFilter')}>
          <ThemedView
            type="backgroundElement"
            style={[
              styles.modalContent,
              { borderColor: theme.border },
              brutalShadow(theme.shadow),
            ]}
            onStartShouldSetResponder={() => true}>
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.modalTitle}>
              {t('history.filterByMonth')}
            </ThemedText>
            <FlatList
              data={[ALL_TIME, ...months]}
              keyExtractor={(item) => item}
              renderItem={({ item }) => {
                const selected = item === selectedMonth;
                return (
                  <Pressable
                    onPress={() => {
                      setSelectedMonth(item);
                      setShowMonthPicker(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={
                      item === ALL_TIME ? t('history.allTime') : formatMonthLong(item)
                    }>
                    {({ pressed }) => (
                      <ThemedView
                        type={selected ? 'backgroundSelected' : 'backgroundElement'}
                        style={[
                          styles.monthOption,
                          {
                            backgroundColor: selected ? theme.accent : theme.backgroundElement,
                            borderColor: theme.border,
                          },
                          brutalShadow(theme.shadow, 2),
                          pressed && styles.pressed,
                        ]}>
                        <ThemedText
                          type={selected ? 'smallBold' : 'default'}
                          style={[styles.monthOptionLabel, { color: selected ? theme.onAccent : theme.text }]}>
                          {item === ALL_TIME ? t('history.allTime') : formatMonthLong(item)}
                        </ThemedText>
                        {selected ? (
                          <ThemedText
                            type="smallBold"
                            style={[styles.monthOptionCheck, { color: theme.onAccent }]}>
                            ✓
                          </ThemedText>
                        ) : null}
                      </ThemedView>
                    )}
                  </Pressable>
                );
              }}
              contentContainerStyle={styles.modalListContent}
            />
          </ThemedView>
        </Pressable>
      </Modal>

      <Modal
        visible={showAccountPicker}
        transparent
        animationType="none"
        onRequestClose={() => setShowAccountPicker(false)}>
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setShowAccountPicker(false)}
          accessibilityRole="button"
          accessibilityLabel={t('history.closeAccountFilter')}>
          <ThemedView
            type="backgroundElement"
            style={[
              styles.modalContent,
              { borderColor: theme.border },
              brutalShadow(theme.shadow),
            ]}
            onStartShouldSetResponder={() => true}>
            <View style={styles.modalHeader}>
              <ThemedText type="smallBold" themeColor="textSecondary">
                {t('history.filterByAccount')}
              </ThemedText>
              <View style={styles.archiveToggle}>
                <ThemedText type="small" themeColor="textSecondary">
                  {t('history.showArchived')}
                </ThemedText>
                <Switch
                  value={showArchived}
                  onValueChange={handleShowArchivedChange}
                  accessibilityLabel={t('history.showArchivedAccessibility')}
                  trackColor={{ false: theme.backgroundSelected, true: theme.accent }}
                />
              </View>
            </View>
            <FlatList
              data={[null, ...accountOptions]}
              keyExtractor={(item) => (item ? String(item.id) : 'all')}
              renderItem={({ item }) => {
                const selected =
                  item === null ? selectedAccountId === null : item.id === selectedAccountId;
                const label = item ? accountLabel(item, t) : t('history.allAccounts');

                return (
                  <Pressable
                    onPress={() => {
                      setAccountFilter(item ? item.id : null);
                      setShowAccountPicker(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={label}>
                    {({ pressed }) => (
                      <ThemedView
                        type={selected ? 'backgroundSelected' : 'backgroundElement'}
                        style={[
                          styles.monthOption,
                          {
                            backgroundColor: selected ? theme.accent : theme.backgroundElement,
                            borderColor: theme.border,
                          },
                          brutalShadow(theme.shadow, 2),
                          pressed && styles.pressed,
                        ]}>
                        <ThemedText
                          type={selected ? 'smallBold' : 'default'}
                          style={[styles.monthOptionLabel, { color: selected ? theme.onAccent : theme.text }]}>
                          {label}
                        </ThemedText>
                        {selected ? (
                          <ThemedText
                            type="smallBold"
                            style={[styles.monthOptionCheck, { color: theme.onAccent }]}>
                            ✓
                          </ThemedText>
                        ) : null}
                      </ThemedView>
                    )}
                  </Pressable>
                );
              }}
              contentContainerStyle={styles.modalListContent}
            />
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
  list: {
    flex: 1,
  },
  listContent: {
    gap: Spacing.two,
    padding: Spacing.four,
    paddingBottom: Spacing.six,
  },
  dayHeader: {
    marginTop: Spacing.two,
    textTransform: 'uppercase',
    fontWeight: '800',
    letterSpacing: 1,
  },
  card: {
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
    padding: Spacing.four,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  desc: {
    marginTop: Spacing.half,
  },
  empty: {
    textAlign: 'center',
    marginTop: Spacing.six,
  },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: Brutal.borderWidth,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    gap: Spacing.two,
  },
  tabButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: {
    flexDirection: 'row',
    marginHorizontal: Spacing.four,
    marginTop: Spacing.two,
    marginBottom: Spacing.two,
    gap: Spacing.two,
  },
  filterButton: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: Spacing.five,
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
  },
  filterLabel: {
    flexShrink: 1,
    textAlign: 'center',
  },
  filterChevron: {
    position: 'absolute',
    right: Spacing.three,
  },
  pressed: {
    opacity: 0.75,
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
    maxHeight: '60%',
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
    paddingTop: Spacing.four,
  },
  modalTitle: {
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.two,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.two,
    gap: Spacing.three,
  },
  archiveToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  modalListContent: {
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.four,
  },
  monthOption: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    minHeight: 48,
  },
  monthOptionLabel: {
    flex: 1,
    textAlign: 'center',
  },
  monthOptionCheck: {
    position: 'absolute',
    right: Spacing.three,
  },
});
