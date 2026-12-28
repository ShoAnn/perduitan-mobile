/// <reference types="jest" />

import { categorizeMerchant, detectProvider, detectTransactionType, parseAmountToken, parseReceipt, parseReceiptText } from '@/utils/receipt-parser';

/** Fixed "today" so future-date rejection is deterministic. */
const TODAY = new Date(2026, 9, 29);

function parse(text: string, kind?: 'expense' | 'income') {
  return parseReceiptText(text, { kind, today: TODAY });
}

describe('parseAmountToken', () => {
  it.each([
    ['45.500', 4550000],
    ['45,500', 4550000],
    ['1.234.567,89', 123456789],
    ['1,234,567.89', 123456789],
    ['50.000,-', 5000000],
    ['12,50', 1250],
    ['12.50', 1250],
    ['Rp 15.000', 1500000],
    ['14.000', 1400000],
    ['14.0000', 14000000],
    ['1.2345', 1234500],
  ])('parses %s as %i cents', (input, cents) => {
    expect(parseAmountToken(input)?.cents).toBe(cents);
  });

  it('returns null for text with no number', () => {
    expect(parseAmountToken('Total')).toBeNull();
  });
});

describe('parseAmountToken with Rupiah', () => {
  it.each([
    ['14.0', 1400000],
    ['14,0', 1400000],
    ['14.00', 1400000],
    ['14.000', 1400000],
    ['14.0000', 1400000],
    ['45.500', 4550000],
    ['14.500', 1450000],
  ])('reads %s as a thousands group (%i cents)', (input, cents) => {
    expect(parseAmountToken(input, { rupiah: true })?.cents).toBe(cents);
  });

  it('keeps the decimal reading when not Rupiah', () => {
    expect(parseAmountToken('12,50')?.cents).toBe(1250);
    expect(parseAmountToken('14.0000')?.cents).toBe(14000000);
  });
});

describe('parseReceiptText', () => {
  it('reads an Indonesian minimarket receipt', () => {
    const receipt = parse(
      [
        'INDOMARET',
        'Jl. Sudirman No. 12',
        'TOTAL 45.500',
        '21/10/2026',
      ].join('\n')
    );

    expect(receipt.amountCents).toBe(4550000);
    expect(receipt.amountConfidence).toBe('high');
    expect(receipt.occurredOn).toBe('2026-10-21');
    expect(receipt.merchant).toBe('INDOMARET');
    expect(receipt.description).toBe('INDOMARET');
    expect(receipt.suggestedCategoryName).toBe('Groceries');
    expect(receipt.kind).toBe('expense');
  });

  it('prefers the grand total over subtotal, tax, and service', () => {
    const receipt = parse(
      [
        'RESTO SEDERHANA',
        'Sub Total 100.000',
        'Tax 10.000',
        'Service 5.000',
        'Grand Total 115.000',
        '21/10/2026',
      ].join('\n')
    );

    expect(receipt.amountCents).toBe(11500000);
    expect(receipt.amountConfidence).toBe('high');
    expect(receipt.suggestedCategoryName).toBe('Dining Out');
  });

  it('detects an incoming transfer as income', () => {
    const receipt = parse(
      [
        'BCA',
        'Transfer Masuk',
        'Total Transfer Rp 1.500.000',
        '05 Okt 2026',
      ].join('\n')
    );

    expect(receipt.kind).toBe('income');
    expect(receipt.amountCents).toBe(150000000);
    expect(receipt.occurredOn).toBe('2026-10-05');
    expect(receipt.dateConfidence).toBe('high');
    expect(receipt.merchant).toBe('BCA');
  });

  it('uses the requested kind and suggests an income category', () => {
    const receipt = parse(
      ['PT CONTOH', 'Gaji Oktober 2026', 'Total 12.500.000', '25/10/2026'].join('\n'),
      'income'
    );

    expect(receipt.kind).toBe('income');
    expect(receipt.suggestedCategoryName).toBe('salary');
    expect(receipt.amountCents).toBe(1250000000);
  });

  it('ignores NPWP, phone numbers, and dates when looking for the amount', () => {
    const receipt = parse(
      [
        'TOKO MAJU',
        'NPWP 01.234.567.8-901.000',
        'Telp 0812-3456-7890',
        '21/10/2026',
        'TOTAL 45.500',
      ].join('\n')
    );

    expect(receipt.amountCents).toBe(4550000);
    expect(receipt.occurredOn).toBe('2026-10-21');
  });

  it('ignores a small quantity next to JUMLAH', () => {
    const receipt = parse(
      ['WARUNG MAKAN', 'JUMLAH 2', 'TOTAL 25.000', '21/10/2026'].join('\n')
    );

    expect(receipt.amountCents).toBe(2500000);
  });

  it('rejoins a thousands separator split by OCR whitespace', () => {
    for (const line of ['TOTAL BAYAR 15. 000', 'TOTAL BAYAR 15 .000', 'TOTAL BAYAR 15 . 000']) {
      const receipt = parse(['TOKO MAJU', line, '21/10/2026'].join('\n'));
      expect(receipt.amountCents).toBe(1500000);
    }
  });

  it('rejoins whitespace around several group separators', () => {
    const receipt = parse(['TOKO MAJU', 'GRAND TOTAL 1 . 234 . 567', '21/10/2026'].join('\n'));

    expect(receipt.amountCents).toBe(123456700);
  });

  it('reads the prominent amount and not a cashback figure', () => {
    const receipt = parse(
      ['gopay', 'Rp14.000', 'WARTEG PESONA 21, TJ PRIO', 'Anda menyimpan 14'].join('\n')
    );

    expect(receipt.amountCents).toBe(1400000);
  });

  it.each(['Rp14.000', 'Rp14.0', 'Rp14.00', 'Rp14,0', 'Rp14.0000'])(
    'reads the GoPay amount even when OCR degrades it to %s',
    (amountLine) => {
      const receipt = parse(
        ['gopay', amountLine, 'WARTEG PESONA 21, TJ PRIO', 'Anda menyimpan 14'].join('\n')
      );

      expect(receipt.amountCents).toBe(1400000);
    }
  );

  it('shows only the merchant in the description, without the wallet brand', () => {
    const receipt = parse(
      ['gopay', 'Rp14.000', 'WARTEG PESONA 21, TJ PRIO', 'Anda menyimpan 14'].join('\n')
    );

    expect(receipt.merchant).toBe('WARTEG PESONA 21, TJ PRIO');
    expect(receipt.description).toBe('WARTEG PESONA 21, TJ PRIO');
  });

  it('leaves the description empty when only the wallet brand appears', () => {
    const receipt = parse(['gopay', 'Rp14.000', 'Anda menyimpan 14'].join('\n'));

    expect(receipt.merchant).toBeNull();
    expect(receipt.description).toBeNull();
    expect(receipt.warnings).toContain('receipt.warnings.merchantMissing');
  });

  it('keeps a business name that contains a branch number', () => {
    const receipt = parse(
      ['Rp14.000', 'WARTEG PESONA 21, TJ PRIO', 'Anda menyimpan 14'].join('\n')
    );

    expect(receipt.merchant).toBe('WARTEG PESONA 21, TJ PRIO');
    expect(receipt.description).toBe('WARTEG PESONA 21, TJ PRIO');
  });

  it('selects the recipient as the description for a Wondr QRIS payment', () => {
    const receipt = parse([
      'Wondr',
      'Pembayaran QRIS berhasil',
      'Rp6.000',
      '30 Nov 2026• 10:14:20 WIB.',
      'Ref ID: 20261130101306000999',
      'Penerima',
      'KANTIN TEHH RINA',
      'JAKARTA UTARA, 14240, ID',
      'Sumber dana',
      'M SHOKHIBUL ANWAR',
    ].join('\n'));

    expect(receipt.description).toBe('Transfer to KANTIN TEHH RINA');
  });

  it('does not treat a savings or cashback line as the merchant', () => {
    const receipt = parse(['Rp14.000', 'Anda menyimpan 14'].join('\n'));

    expect(receipt.merchant).toBeNull();
  });

  it('does not treat a time as an amount outside total lines', () => {
    const receipt = parse(
      ['CAFE KOPI', '14.32', 'TOTAL $14.32', '21/10/2026'].join('\n')
    );

    expect(receipt.amountCents).toBe(1432);
  });

  it('falls back to the largest plausible amount when no total keyword exists', () => {
    const receipt = parse(['TOKO MAJU', '10.000', '25.000', '21/10/2026'].join('\n'));

    expect(receipt.amountCents).toBe(2500000);
    expect(receipt.amountConfidence).toBe('low');
    expect(receipt.warnings).toContain('receipt.warnings.amountInferred');
  });

  it('returns empty fields and warnings for unreadable text', () => {
    const receipt = parse('   ');

    expect(receipt.amountCents).toBeNull();
    expect(receipt.occurredOn).toBeNull();
    expect(receipt.merchant).toBeNull();
    expect(receipt.suggestedCategoryName).toBeNull();
    expect(receipt.warnings.length).toBeGreaterThan(0);
  });

  it('reads a ShopeePay QRIS receipt despite a garbled logo and cashback promo', () => {
    const receipt = parseReceiptText(
      [
        'SSho',
        'S ShopeePay',
        'SShopee Rp 3.000',
        'Successful',
        'Completed Time: 11 Dec 2026, 01:23PM',
        'Merchant Name KANTIN TEHH RINA',
        'Payment Method SPayLater Instalment - 1',
        'month(s)',
        'Transaction SN AT7W76buWS3Q8',
        'Acquirer Bank BNI',
        'Merchant JAKARTA UTARA',
        'Location',
        'Merchant PAN 9360000915046951289',
        'Customer PAN 9360091820154110554',
        'RRN ShopeePa AX4U1MM5Q5IF',
        'Download ShopeePay App',
        'Cashback Saldo up to',
        'Rp100.000',
        'Download on the GET IT ON',
        'App Store Google Play',
        'ShopeePay is licensed and monitored by Bank Indonesia.',
        '*Fee (If Any) Incl. VAT',
        'PT Airpay International Indonesia',
        'Sopo Del Office Tower & Lifestyle, Lantai 11,',
        'Jalan Mega Kuningan Barat IllI Lot 10.1-6',
        'Kawasan Mega Kuningan, Setiabudi,',
        'eePay Jakarta Selatan 12950',
        'NPWP: 74.557.562.1-031.000',
      ].join('\n'),
      { kind: 'expense', today: new Date(2026, 11, 12) }
    );

    expect(receipt.amountCents).toBe(300000);
    expect(receipt.amountConfidence).toBe('high');
    expect(receipt.provider).toBe('ShopeePay');
    expect(receipt.occurredOn).toBe('2026-12-11');
    expect(receipt.merchant).toBe('KANTIN TEHH RINA');
    expect(receipt.description).toBe('KANTIN TEHH RINA');
    expect(receipt.suggestedCategoryName).toBe('Dining Out');
  });

  it('rejects dates in the future', () => {
    const receipt = parse(['TOKO MAJU', 'TOTAL 10.000', '25/12/2026'].join('\n'));

    expect(receipt.occurredOn).toBeNull();
  });
});

describe('provider detection', () => {
  it('detects known wallets', () => {
    expect(detectProvider('GOPAY Rp 14.000')).toBe('GoPay');
    expect(detectProvider('SHOPEEPAY Merchant Name')).toBe('ShopeePay');
    expect(detectProvider('WONDR Penerima')).toBe('Wondr');
    expect(detectProvider('SEABANK Ke: 90123456789012')).toBe('SeaBank');
  });

  it('returns unknown when no provider key appears', () => {
    expect(detectProvider('TOKO MAJU TOTAL 45.500')).toBe('UNKNOWN');
  });

  it('prefers the earliest brand mention over key order', () => {
    const text = ['SEABANK', 'Pembayaran via GOPAY', 'Total Rp 10.000'].join('\n');

    expect(detectProvider(text)).toBe('SeaBank');
  });

  it('ignores brands named on acquirer lines', () => {
    const text = [
      'Nama Acquirer ShopeePay',
      'SeaBank',
      'Metode Pembayaran SeaBank',
    ].join('\n');

    expect(detectProvider(text)).toBe('SeaBank');
  });

  it('ignores brands named as the funding source', () => {
    const text = ['Sumber Dana: GOPAY', 'WONDR', 'Penerima Budi'].join('\n');

    expect(detectProvider(text)).toBe('Wondr');
  });

  it('returns unknown when only an acquirer brand appears', () => {
    const text = ['Nama Acquirer ShopeePay', 'Total Rp 10.000'].join('\n');

    expect(detectProvider(text)).toBe('UNKNOWN');
  });

  it('detects the issuer in a SeaBank receipt naming ShopeePay as acquirer', () => {
    // Raw OCR from the seabank.jpeg device sample.
    const text = [
      'SeaBank',
      'Bukti Transaksi',
      'Rp 34.400',
      'Dari M. Shokhibul Anwar',
      '9 SeaBank: ********2432',
      'Ke E QRIS IDM FAZP SWASEMBADA',
      'KOTA JAKARTA',
      'Nama Acquirer ShopeePay',
      'Metode Pembayaran SeaBank',
      'Jumlah Rp 34.400',
      'No. Transaksi QRIS261121F20003H28D4UEDZ',
      'MF7JA',
      'No. Referensi AX4UEDZMF7JA',
      'Terminal ID 0000000021639236',
      'Metode Transaksi QRIS',
      'Waktu Transaksi 21 Nov 2026, 15:30',
      'Butuh Bantuan?',
      'Resi ini merupakan bukti transaksi yang sah.',
    ].join('\n');

    expect(detectProvider(text)).toBe('SeaBank');
    const receipt = parseReceiptText(text, { kind: 'expense' });
    expect(receipt.provider).toBe('SeaBank');
    expect(receipt.merchant).toBe('IDM FAZP SWASEMBADA');
    expect(receipt.description).toBe('IDM FAZP SWASEMBADA');
  });

  it.each([
    ['Ke QRIS TOKO MAJU', 'Transfer to TOKO MAJU'],
    ['Ke: QRIS TOKO MAJU', 'Transfer to TOKO MAJU'],
    ['Ke E QRIS TOKO MAJU', 'Transfer to TOKO MAJU'],
  ])('reads the recipient after a SeaBank Ke label: %s', (keLine, expected) => {
    const receipt = parse(
      ['SeaBank', 'Bukti Transaksi', 'Rp 10.000', keLine, 'KOTA JAKARTA', 'Jumlah Rp 10.000'].join('\n')
    );

    expect(receipt.description).toBe(expected);
  });

  it('ignores a Ke line on receipts that are not SeaBank', () => {
    const receipt = parse(['WARUNG BERSAMA', 'Ke Budi Santoso', 'TOTAL 10.000'].join('\n'));

    expect(receipt.description).toBe('WARUNG BERSAMA');
  });

  it('does not treat words starting with Ke as the SeaBank recipient label', () => {
    const receipt = parse(
      ['SeaBank', 'Kembalian Rp5.000', 'Ke QRIS TOKO MAJU', 'TOTAL 10.000'].join('\n')
    );

    expect(receipt.description).toBe('Transfer to TOKO MAJU');
  });

  it('reads the SeaBank recipient on the line after a bare Ke label', () => {
    const receipt = parse(
      ['SeaBank', 'Rp 10.000', 'Ke', 'Budi Santoso', 'TOTAL 10.000'].join('\n')
    );

    expect(receipt.description).toBe('Transfer to Budi Santoso');
  });

  it('reads the recipient after a Wondr Penerima label on the same line', () => {
    const receipt = parse(['Wondr', 'Rp 6.000', 'Penerima Budi', 'TOTAL 6.000'].join('\n'));

    expect(receipt.description).toBe('Transfer to Budi');
  });

  it('reads the recipient after a GoPay Ditransfer ke phrase', () => {
    const sameLine = parse(
      ['GOPAY', 'Rp 10.000', 'Ditransfer ke Budi Santoso', 'TOTAL 10.000'].join('\n')
    );
    expect(sameLine.description).toBe('Transfer to Budi Santoso');

    const nextLine = parse(
      ['GOPAY', 'Rp 10.000', 'Ditransfer ke', 'Siti Aminah', 'TOTAL 10.000'].join('\n')
    );
    expect(nextLine.description).toBe('Transfer to Siti Aminah');
  });

  it('reads the ShopeePay recipient on the line before Transfer To', () => {
    const receipt = parse(
      ['SHOPEEPAY', 'Rp 25.000', 'Bpk Budi', 'Transfer To', 'TRANSFER AMOUNT RP 25.000'].join('\n')
    );

    expect(receipt.description).toBe('Transfer to Bpk Budi');
  });

  it('keeps the merchant description when an acquirer is named', () => {
    const goPay = parse(
      [
        'GOPAY',
        'Merchant Name TOKO MAJU',
        'Ditransfer ke Budi',
        'Acquirer Bank BNI',
        'TOTAL 10.000',
      ].join('\n')
    );
    expect(goPay.description).toBe('TOKO MAJU');

    const shopeePay = parse(
      [
        'SHOPEEPAY',
        'Rp 25.000',
        'Budi',
        'Transfer To: Siti',
        'Acquirer Bank BNI',
        'TOTAL 25.000',
      ].join('\n')
    );
    expect(shopeePay.description).toBe('Siti');
  });

  it('falls back to the merchant when no transfer keyword is present', () => {
    const receipt = parse(['GOPAY', 'TOKO MAJU', 'TOTAL 10.000'].join('\n'));

    expect(receipt.description).toBe('TOKO MAJU');
  });
});

describe('transaction type detection', () => {
  it('flags QRIS payments', () => {
    expect(detectTransactionType('QRIS MERCHANT PAN 1234567890123 PEMBAYARAN QRIS')).toBe('QRIS_PAYMENT');
  });

  it('flags transfers over QRIS signals', () => {
    expect(detectTransactionType('SHOPEEPAY TRANSFER TO: BPK BUDI TRANSFER AMOUNT RP 1.500.000')).toBe('TRANSFER');
  });

  it('resolves ties to unknown', () => {
    expect(detectTransactionType('TOKO MAJU TOTAL 45.500')).toBe('UNKNOWN');
  });
});

describe('categorizeMerchant', () => {
  it('maps transfers to person-to-person', () => {
    expect(categorizeMerchant('Budi Santoso', 'TRANSFER')).toBe('Transfer (P2P)');
  });

  it('maps QRIS merchants to a category', () => {
    expect(categorizeMerchant('Warteg Pesona', 'QRIS_PAYMENT')).toBe('Food & Drink');
    expect(categorizeMerchant('Indomaret', 'QRIS_PAYMENT')).toBe('Groceries');
  });

  it('falls back to Uncategorized', () => {
    expect(categorizeMerchant('Some Random Shop', 'QRIS_PAYMENT')).toBe('Uncategorized');
    expect(categorizeMerchant(null, 'QRIS_PAYMENT')).toBe('Uncategorized');
  });
});

describe('parseReceipt', () => {
  it('parses a GoPay receipt into provider, merchant, type, category', () => {
    const parsed = parseReceipt([
      'GOPAY',
      'MERCHANT NAME',
      'WARTEG PESONA 21, TJ PRIO',
      'Rp 14.000',
      'QRIS RRN 1234567890',
    ]);

    expect(parsed.provider).toBe('GoPay');
    expect(parsed.merchant).toBe('Warteg Pesona 21, TJ PRIO');
    expect(parsed.type).toBe('QRIS_PAYMENT');
    expect(parsed.category).toBe('Food & Drink');
  });

  it('parses a ShopeePay receipt into provider, merchant, type, category', () => {
    const parsed = parseReceipt([
      'SHOPEEPAY',
      'Merchant Name',
      'Warung Makansur',
      'Transfer To: Bpk Budi',
      'Rp 10.000',
    ]);

    expect(parsed.provider).toBe('ShopeePay');
    expect(parsed.merchant).toBe('Warung Makansur');
    expect(parsed.type).toBe('TRANSFER');
    expect(parsed.category).toBe('Transfer (P2P)');
  });
});

describe('category suggestions', () => {
  it.each([
    ['TELKOMSEL', 'Paket Data 10GB'],
    ['MYTELKOMSEL', 'Paket 8GB'],
    ['INDOSAT', 'Paket Internet 12GB'],
    ['Bima+ 15GB', 'Masa aktif 30 hari'],
  ])('suggests Utilities for %s', (merchant, item) => {
    const receipt = parse([merchant, item, 'TOTAL 75.000', '21/10/2026'].join('\n'));

    expect(receipt.suggestedCategoryName).toBe('Utilities');
  });

  it.each([
    ['WARTEG BAHARI', 'Nasi + Telur'],
    ['KANTIN KAMPUS', 'Makan Siang'],
    ['CANTEEN OFFICE', 'Lunch Set'],
    ['KOPERASI SEKOLAH', 'Snack'],
    ['WARUNG MAKAN', 'Nasi Goreng'],
  ])('suggests Dining Out for %s', (merchant, item) => {
    const receipt = parse([merchant, item, 'TOTAL 18.000', '21/10/2026'].join('\n'));

    expect(receipt.suggestedCategoryName).toBe('Dining Out');
  });
});
