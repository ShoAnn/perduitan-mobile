import { useSQLiteContext } from 'expo-sqlite';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  BackHandler,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  ToastAndroid,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionButton } from '@/components/action-button';
import { BottomNav } from '@/components/bottom-nav';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Brutal, brutalShadow, Spacing, MaxContentWidth } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { archiveAccount } from '@/db/accounts';
import { getAccountBalance } from '@/db/transactions';
import { refreshAccounts, useAccounts } from '@/stores/accounts';
import {
  refreshLastUsedAccountId,
  useLastUsedAccountId,
} from '@/stores/last-used-account';
import { formatNumber, formatSignedCurrency } from '@/utils/format';
import { useCallback, useRef, useState } from 'react';

export default function HomeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const db = useSQLiteContext();
  const { t } = useTranslation();
  const accounts = useAccounts(db);
  const lastAccountId = useLastUsedAccountId(db);
  const [balance, setBalance] = useState<number>(0);

  const [showAccountsModal, setShowAccountsModal] = useState(false);
  const [balances, setBalances] = useState<Record<number, number>>({});
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const backPressedOnce = useRef(false);
  const backResetTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lastAccount = accounts.find((a) => a.id === lastAccountId) ?? accounts[0] ?? null;

  // Any transaction changes which account was used last, so refresh whenever
  // this screen regains focus (e.g. after saving income or an expense).
  useFocusEffect(
    useCallback(() => {
      refreshLastUsedAccountId(db).catch((error: unknown) => {
        console.error('Failed to load the last used account', error);
      });
    }, [db])
  );

  useFocusEffect(
    useCallback(() => {
      if (!lastAccount) {
        return;
      }

      let isActive = true;

      getAccountBalance(db, lastAccount.id)
        .then((bal) => {
          if (isActive) {
            setBalance(bal);
          }
        })
        .catch((error: unknown) => {
          console.error('Failed to load the account balance', error);
        });

      return () => {
        isActive = false;
      };
    }, [db, lastAccount])
  );

  useFocusEffect(
    useCallback(() => {
      let isActive = true;

      for (const account of accounts) {
        getAccountBalance(db, account.id)
          .then((bal) => {
            if (isActive) {
              setBalances((prev) => ({ ...prev, [account.id]: bal }));
            }
          })
          .catch((error: unknown) => {
            console.error('Failed to load account balances', error);
          });
      }

      return () => {
        isActive = false;
      };
    }, [db, accounts])
  );

  // Require a second back press to leave the app from the home screen.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') {
        return;
      }

      const onBackPress = () => {
        if (backPressedOnce.current) {
          return false;
        }

        backPressedOnce.current = true;
        ToastAndroid.show(t('home.pressBackToExit'), ToastAndroid.SHORT);

        backResetTimeout.current = setTimeout(() => {
          backPressedOnce.current = false;
        }, 2000);

        return true;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => {
        subscription.remove();
        if (backResetTimeout.current) {
          clearTimeout(backResetTimeout.current);
          backResetTimeout.current = null;
        }
        backPressedOnce.current = false;
      };
    }, [t])
  );

  return (
    <ThemedView style={styles.root}>
      <View style={styles.contentRow}>
        <SafeAreaView edges={['top', 'left', 'right']} style={styles.safeArea}>
        <Pressable
          onPress={() => {
            if (lastAccount) {
              setSelectedAccountId(null);
              setShowAccountsModal(true);
            } else {
              router.push('/add-account');
            }
          }}
          accessibilityRole="button"
          accessibilityLabel={lastAccount ? t('home.lastUsedAccount') : t('home.addAccount')}
          style={({ pressed }) => [{ opacity: pressed ? 0.8 : 1 }, styles.lastUsedSection]}>
          <ThemedView
            type="backgroundElement"
            style={[
              styles.lastUsedCard,
              { borderColor: theme.border },
              brutalShadow(theme.shadow),
            ]}>
            <ThemedText type="subtitle" style={styles.balanceText}>
              {lastAccount ? formatSignedCurrency(balance) : t('home.addAccount')}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary" style={styles.accountName}>
              {lastAccount ? lastAccount.name : t('home.noAccounts')}
            </ThemedText>
          </ThemedView>
        </Pressable>

        <ThemedView style={styles.actionRow}>
          <ActionButton
            href="/add-income"
            glyph="+"
            label={t('home.addIncome')}
            accessibilityLabel={t('home.addIncome')}
            glyphColor="positive"
          />
          <ActionButton
            href="/add-expense"
            glyph="−"
            label={t('home.addExpense')}
            accessibilityLabel={t('home.addExpense')}
            glyphColor="negative"
          />
        </ThemedView>
        </SafeAreaView>
      </View>

      <BottomNav active="home" />

      <Modal
        visible={showAccountsModal}
        transparent
        animationType="none"
        onRequestClose={() => {
          setSelectedAccountId(null);
          setConfirmDeleteId(null);
          setShowAccountsModal(false);
        }}>
        <Pressable
          style={styles.modalOverlay}
          onPress={() => {
            setSelectedAccountId(null);
            setConfirmDeleteId(null);
            setShowAccountsModal(false);
          }}
          accessibilityRole="button"
          accessibilityLabel={t('home.closeAccounts')}>
          <ThemedView
            type="backgroundElement"
            style={[
              styles.modalContent,
              { borderColor: theme.border },
              brutalShadow(theme.shadow),
            ]}
            onStartShouldSetResponder={() => true}
            onResponderRelease={() => {
              // Tapping the grey area between cards resets to the first state.
              setSelectedAccountId(null);
              setConfirmDeleteId(null);
            }}>
            <FlatList
              data={accounts}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    if (selectedAccountId !== null) {
                      // Switching focus: reset to the first state (account info shown).
                      setSelectedAccountId(null);
                      setConfirmDeleteId(null);
                      return;
                    }
                    setSelectedAccountId(item.id);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={item.name}>
                  {({ pressed }) => (
                    <ThemedView
                      type="backgroundElement"
                      style={[
                        styles.modalCard,
                        { borderColor: theme.border },
                        brutalShadow(theme.shadow, 2),
                        pressed && styles.modalPressed,
                      ]}>
                      <View style={[styles.modalCardRow, selectedAccountId === item.id && { opacity: 0 }]}>
                        <View style={styles.modalAccountInfo}>
                          <ThemedText type="default">{item.name}</ThemedText>
                          <ThemedText themeColor="textSecondary" type="small">
                            {t(`accountTypes.${item.type}`)} - {item.currency}
                          </ThemedText>
                        </View>
                        <ThemedText type="smallBold" style={styles.modalBalance}>
                          {formatNumber((balances[item.id] ?? 0) / 100)}
                        </ThemedText>
                      </View>
                      {selectedAccountId === item.id ? (
                        <View style={styles.modalSelectedRow}>
                          <Pressable
                            onPress={() => {
                              setShowAccountsModal(false);
                              router.push({ pathname: '/edit-account', params: { id: String(item.id) } });
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={t('home.editAccountAccessibility', {
                              name: item.name,
                            })}
                            style={({ pressed }) => [
                              styles.modalBigButton,
                              {
                                backgroundColor: theme.accentSecondary,
                                borderColor: theme.border,
                              },
                              brutalShadow(theme.shadow, 2),
                              pressed && styles.modalPressed,
                            ]}>
                            <ThemedText style={styles.modalBigText}>✎</ThemedText>
                          </Pressable>
                          <Pressable
                            onPress={async () => {
                              if (confirmDeleteId !== item.id) {
                                setConfirmDeleteId(item.id);
                                return;
                              }
                              setConfirmDeleteId(null);
                              setSelectedAccountId(null);
                              setShowAccountsModal(false);
                              await archiveAccount(db, item.id);
                              await refreshAccounts(db);
                              await refreshLastUsedAccountId(db);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={
                              confirmDeleteId === item.id
                                ? t('home.confirmDeleteAccountAccessibility', { name: item.name })
                                : t('home.deleteAccountAccessibility', { name: item.name })
                            }
                            style={({ pressed }) => [
                              styles.modalBigButton,
                              {
                                backgroundColor:
                                  confirmDeleteId === item.id
                                    ? theme.negative
                                    : theme.accentSecondary,
                                borderColor: theme.border,
                              },
                              brutalShadow(theme.shadow, 2),
                              pressed && styles.modalPressed,
                            ]}>
                            <ThemedText
                              style={
                                confirmDeleteId === item.id
                                  ? styles.modalConfirmText
                                  : styles.modalBigText
                              }>
                              {confirmDeleteId === item.id ? t('common.confirmDelete') : '🗑'}
                            </ThemedText>
                          </Pressable>
                        </View>
                      ) : null}
                    </ThemedView>
                  )}
                </Pressable>
              )}
              contentContainerStyle={styles.modalListContent}
              ListFooterComponent={
                <Pressable
                  onPress={() => {
                    setShowAccountsModal(false);
                    router.push('/add-account');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('home.addAccount')}
                  style={({ pressed }) => [
                    styles.modalCard,
                    styles.addAccountCard,
                    {
                      backgroundColor: theme.accent,
                      borderColor: theme.border,
                    },
                    brutalShadow(theme.shadow, 2),
                    pressed && styles.modalPressed,
                  ]}>
                  <ThemedText type="default" style={[styles.addAccountText, { color: theme.onAccent }]}>
                    + {t('home.addAccount')}
                  </ThemedText>
                </Pressable>
              }
            />
          </ThemedView>
        </Pressable>
      </Modal>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  contentRow: {
    flex: 1,
    justifyContent: 'center',
    flexDirection: 'row',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
    maxWidth: MaxContentWidth,
  },
  lastUsedSection: {
    alignSelf: 'stretch',
    width: '100%',
  },
  lastUsedCard: {
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
    padding: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
    minHeight: 120,
  },
  balanceText: {
    fontSize: 32,
    fontWeight: 800,
    textAlign: 'center',
  },
  accountName: {
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignSelf: 'stretch',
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
    maxWidth: 520,
    height: '50%',
    borderRadius: Brutal.radiusLarge,
    borderWidth: Brutal.borderWidth,
  },
  modalListContent: {
    gap: Spacing.three,
    paddingVertical: Spacing.four,
    paddingHorizontal: Spacing.four,
  },
  modalCard: {
    borderRadius: Brutal.radius,
    borderWidth: Brutal.borderWidth,
    padding: Spacing.four,
    minHeight: 100,
  },
  modalPressed: {
    opacity: 0.75,
  },
  modalCardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalAccountInfo: {
    gap: Spacing.half,
  },
  modalBalance: {
    fontSize: 18,
  },
  modalActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  modalActionButton: {
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderRadius: Spacing.two,
  },
  modalActionText: {
    fontSize: 20,
    fontWeight: 'bold',
  },
  modalSelectedRow: {
    ...StyleSheet.absoluteFill, // covers the full card, including its padding
    flexDirection: 'row',
    gap: Spacing.two,
    padding: Spacing.two,           // small margin so the buttons sit inside the rounded corners
  },
  modalBigButton: {
    flex: 1,
    justifyContent: 'center',       // centers the label vertically
    borderRadius: Brutal.radiusSmall,
    borderWidth: Brutal.borderWidth,
    alignItems: 'center',
  },
  modalBigText: {
    fontSize: 28,
    fontWeight: '800',
    color: '#111111',
    textAlign: 'center',
  },
  modalConfirmText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#fff',
    textAlign: 'center',
  },
  addAccountCard: {
    minHeight: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addAccountText: {
    fontWeight: '800',
  },
});
