/**
 * Turns raw OCR text from an Indonesian or English receipt into the fields the
 * transaction forms need. Everything in this module is pure so the heuristics
 * can be unit tested without a device.
 */

export type ReceiptKind = 'expense' | 'income';
export type ParseConfidence = 'high' | 'low';

export type ParsedReceipt = {
  kind: ReceiptKind;
  amountCents: number | null;
  amountConfidence: ParseConfidence;
  occurredOn: string | null;
  dateConfidence: ParseConfidence;
  merchant: string | null;
  description: string | null;
  /** Wallet or bank that issued the receipt (`ShopeePay`, `GoPay`, ...). */
  provider: string | null;
  suggestedCategoryName: string | null;
  /** i18n keys for the caveats the user should review. */
  warnings: string[];
  rawText: string;
};

type AmountCandidate = {
  cents: number;
  raw: string;
  lineIndex: number;
  keywordScore: number;
  fallbackEligible: boolean;
  hasDecimal: boolean;
  digitCount: number;
};

type DateCandidate = {
  date: Date;
  lineIndex: number;
  score: number;
  confidence: ParseConfidence;
};

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  febuary: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agu: 8,
  agt: 8,
  agustus: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  des: 12,
  dec: 12,
  december: 12,
  desember: 12,
};

const TOTAL_KEYWORDS: RegExp[] = [
  /\bgrand\s*total\b/i,
  /\btotal\s*(?:bayar|pembayaran|tagihan|transfer|belanja|amount|harga)\b/i,
  /\bjumlah\s*(?:bayar|pembayaran|transfer)\b/i,
  /\bamount\s*due\b/i,
  /\btotal\s*amount\b/i,
  /\bnilai\s*transfer\b/i,
];

const WEAK_TOTAL_KEYWORDS: RegExp[] = [
  /\btotal\b/i,
  /\bjumlah\b/i,
  /\bamount\b/i,
  /\bnominal\b/i,
];

const NEGATIVE_TOTAL_KEYWORDS: RegExp[] = [
  /\b(?:sub\s*total|subtotal|dpp)\b/i,
  /\b(?:tax|pajak|ppn|pph|service|servis)\b/i,
  /\b(?:discount|diskon|potongan|voucher)\b/i,
  /\b(?:kembali|kembalian|change)\b/i,
  /\b(?:tunai|cash|debit|kredit|credit|card|kartu|qris)\b/i,
  /\bitem\b/i,
];

const NON_AMOUNT_CONTEXT =
  /\b(?:npwp|telp|telepon|phone|hp|wa|whatsapp|card|kartu|rekening|account|no|nomor|ref|trx|transaksi|invoice|struk|kode|auth|approval|approve|kasir|cashier)\b/i;

const ITEM_CONTEXT = /\b(?:qty|item|harga|price|unit|pcs|pax|box|pack)\b|\d+\s*[x@]\s*\d+/i;

/**
 * Marketing copy on wallet receipts (`Cashback Saldo up to Rp100.000`) sits
 * next to the real amount. Amounts on or beside these lines are promotional
 * and must not win the largest-amount fallback.
 */
const PROMOTIONAL_CONTEXT =
  /\b(?:cashback|saldo|download|unduh|hemat|menyimpan|promo|voucher|diskon|discount|reward|poin|point)\b/i;

/** Address and company-footing lines; a postcode there is not a transaction amount. */
const ADDRESS_CONTEXT =
  /\b(?:jl\.?|jalan|kec|kecamatan|kelurahan|kab|kabupaten|kota|provinsi|kawasan|lot|ruko|gedung|building|tower|selatan|utara|timur|barat|tengah)\b/i;

/**
 * Rupiah is written glued to the amount (`Rp14.000`), so `\brp\b` never matches
 * because there is no word boundary between `p` and the following digit.
 */
const RUPIAH_HINT = /\brp\.?\s*\d|\bidr\b/i;

const MERCHANT_IGNORE =
  /\b(?:struk|receipt|invoice|nota|faktur|kwitansi|kasir|cashier|terima\s*kasih|thank\s*you|selamat\s*datang|welcome|jl\.?|jalan|telp|tel|phone|npwp|rt\/rw|kec|kab|kota|provinsi|transfer|pembayaran|payment|bukti|tanda\s*terima|detail|rincian|menyimpan|hemat|cashback|saldo|sisa|kembalian)\b/i;

/**
 * Wallet and payment-app brands rendered as a logo line (for example the `gopay`
 * on a GoPay receipt). Skipped in favour of a real business name when picking
 * the merchant; also used to spot the prominent amount under a wallet logo.
 */
const PAYMENT_APP_BRAND =
  /\b(?:gopay|gojek|go-pay|ovo|dana|shopeepay|shopee\s*pay|linkaja|qris|flip|jenius|seabank)\b/i;

/** Money, date, time, and phone/account numbers disqualify a merchant line. */
const MERCHANT_NUMBER_CONTEXT =
  /\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{1,4}\s*[/.-]\s*\d{1,2}(?:\s*[/.-]\s*\d{1,4})?\b|\b\d{4,}\b|\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/;

const EXPENSE_CATEGORY_RULES: { name: string; keywords: RegExp[] }[] = [
  {
    name: 'Housing',
    keywords: [/\b(?:sewa|rent|kontrakan|kos|apartemen|apartment|property|properti)\b/i],
  },
  {
    name: 'Utilities',
    keywords: [
      /\b(?:pln|listrik|telkomsel|mytelkomsel|indosat|telkom|indihome|pdam|pulsa|kuota|internet|bpjs|gas|air)\b/i,
      /\bbima\+/i,
    ],
  },
  {
    name: 'Groceries',
    keywords: [
      /\b(?:indomaret|alfamart|supermarket|hypermarket|grocery|groceries|sayur|pasar|fresh|foodhall|ranch\s*market|tip\s*top)\b/i,
    ],
  },
  {
    name: 'Dining Out',
    keywords: [
      /\b(?:restoran|restaurant|resto|cafe|kafe|coffee|kopi|warung|warteg|kantin|canteen|koperasi|bakso|sate|mcd|mcdonald|kfc|starbucks|pizza|burger|food\s*court|dining)\b/i,
    ],
  },
  {
    name: 'Transportation',
    keywords: [
      /\b(?:grab|gojek|go-jek|maxim|taxi|taksi|pertamina|shell|spbu|bensin|parkir|tol|kereta|bus|ojek|travel)\b/i,
    ],
  },
  {
    name: 'Healthcare',
    keywords: [
      /\b(?:apotek|apotik|pharmacy|klinik|clinic|rumah\s*sakit|hospital|dokter|doctor|lab|medical|optik)\b/i,
    ],
  },
  {
    name: 'Entertainment',
    keywords: [
      /\b(?:bioskop|cinema|xxi|cgv|netflix|spotify|game|konser|concert|tiket|ticket)\b/i,
    ],
  },
  {
    name: 'Shopping',
    keywords: [
      /\b(?:tokopedia|shopee|lazada|blibli|mall|toko|store|uniqlo|h&m|zara|ikea|ace\s*hardware|electronic)\b/i,
    ],
  },
  {
    name: 'Savings',
    keywords: [/\b(?:tabungan|deposito|reksadana|investasi|investment|savings)\b/i],
  },
];

const INCOME_CATEGORY_RULES: { name: string; keywords: RegExp[] }[] = [
  {
    name: 'salary',
    keywords: [/\b(?:salary|gaji|payroll|upah|honor)\b/i],
  },
  {
    name: 'commission/gig',
    keywords: [/\b(?:commission|komisi|gig|freelance|fee|proyek|project)\b/i],
  },
  {
    name: 'passive income',
    keywords: [/\b(?:passive|royalti|royalty|sewa\s*diterima|rental\s*income)\b/i],
  },
  {
    name: 'investment return',
    keywords: [
      /\b(?:dividen|dividend|bunga|interest|coupon|kupon|capital\s*gain|reksadana)\b/i,
    ],
  },
];

const INCOME_SIGNALS = [
  /\b(?:salary|gaji|payroll|bonus|komisi|commission|dividen|dividend|bunga|interest|coupon|kupon)\b/i,
  /\b(?:transfer\s*masuk|dana\s*masuk|uang\s*masuk|payment\s*received|received\s*from|refund|cashback)\b/i,
];

const EXPENSE_SIGNALS = [
  /\b(?:struk|kasir|kembalian|kembali|tunai|cash|subtotal|sub\s*total|ppn|pajak|item|total\s*bayar)\b/i,
  /\b(?:qris|debit|kredit|credit|belanja|pembayaran)\b/i,
];

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

/** Local `YYYY-MM-DD`, matching the format the forms expect. */
function toDateString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function splitLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

function parseSettingValue(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '');
}

/** Title-cases a merchant name while keeping short acronyms such as BCA intact. */
function toTitleCase(value: string): string {
  return value
    .split(/\s+/)
    .map((word) => {
      if (word.length === 0) {
        return word;
      }
      if (/^[A-Z]{2,4}$/.test(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/** Removes text that looks like a date, time, phone, tax id, or card number. */
function maskNonAmountText(line: string): string {
  return line
    .replace(/\bnpwp\b.*/gi, ' ')
    .replace(/\b\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}\b/g, ' ')
    .replace(/\b\d{1,4}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{1,4}\b/g, ' ')
    .replace(/\b\d{1,2}\s+[a-z]{3,9}\.?\s+\d{2,4}\b/gi, ' ')
    .replace(/\b\d{10,}\b/g, ' ');
}

type ParsedNumber = {
  cents: number;
  hasDecimal: boolean;
  digitCount: number;
};

/**
 * Resolves the group after a single separator into a normalized numeric string.
 * Rupiah amounts have no meaningful fractional part, so a short trailing group
 * is a thousands group that OCR shortened (`14.0`, `14.00`) or lengthened
 * (`14.0000`) rather than a decimal.
 */
function resolveSeparatorGroup(
  integer: string,
  fraction: string,
  rupiah: boolean
): { normalized: string; hasDecimal: boolean } {
  if (rupiah) {
    if (fraction.length > 0 && fraction.length <= 2) {
      return { normalized: `${integer}${fraction.padEnd(3, '0')}`, hasDecimal: false };
    }
    if (fraction.length >= 4 && /^0+$/.test(fraction)) {
      return { normalized: `${integer}000`, hasDecimal: false };
    }
    return { normalized: `${integer}${fraction}`, hasDecimal: false };
  }

  if (fraction.length > 0 && fraction.length <= 2) {
    return { normalized: `${integer}.${fraction}`, hasDecimal: true };
  }

  return { normalized: `${integer}${fraction}`, hasDecimal: false };
}

/**
 * Parses a single amount token using the separator conventions found on
 * Indonesian and English receipts:
 *
 * - `45.500` / `45,500` -> 45,500 (thousands)
 * - `1.234.567,89` / `1,234,567.89` -> 1,234,567.89
 * - `12,50` / `12.50` -> 12.50
 *
 * A decimal part is at most two digits; a longer group is treated as
 * thousands so a garbled `14.0000` never collapses back to `14`.
 *
 * Pass `{ rupiah: true }` for receipts that use Rupiah, where a trailing group
 * is always a thousands group: `14.0` / `14.00` / `14.0000` all read as 14,000.
 */
export function parseAmountToken(
  token: string,
  options: { rupiah?: boolean } = {}
): ParsedNumber | null {
  const { rupiah = false } = options;
  let raw = token.replace(/[^\d.,]/g, '');
  raw = raw.replace(/[.,]+$/, '');

  if (!raw) {
    return null;
  }

  const digitCount = (raw.match(/\d/g) ?? []).length;
  const lastDot = raw.lastIndexOf('.');
  const lastComma = raw.lastIndexOf(',');
  let normalized: string;
  let hasDecimal = false;

  if (lastDot !== -1 && lastComma !== -1) {
    const decimalSeparator = lastDot > lastComma ? '.' : ',';
    const thousandSeparator = decimalSeparator === '.' ? ',' : '.';
    const decimalIndex = raw.lastIndexOf(decimalSeparator);
    const fraction = raw.slice(decimalIndex + 1);
    hasDecimal = /^\d{1,2}$/.test(fraction);
    normalized = raw.split(thousandSeparator).join('').replace(decimalSeparator, '.');
  } else if (lastDot !== -1) {
    const parts = raw.split('.');
    if (parts.length > 2) {
      normalized = parts.join('');
    } else {
      const [integer, fraction] = parts;
      const resolved = resolveSeparatorGroup(integer, fraction, rupiah);
      normalized = resolved.normalized;
      hasDecimal = resolved.hasDecimal;
    }
  } else if (lastComma !== -1) {
    const parts = raw.split(',');
    if (parts.length > 2) {
      normalized = parts.join('');
    } else {
      const [integer, fraction] = parts;
      const resolved = resolveSeparatorGroup(integer, fraction, rupiah);
      normalized = resolved.normalized;
      hasDecimal = resolved.hasDecimal;
    }
  } else {
    normalized = raw;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  return {
    cents: Math.round(value * 100),
    hasDecimal,
    digitCount,
  };
}

/**
 * Extracts plausible numeric amount tokens from one line of OCR text.
 * `allowTimeLikeAmount` is set for lines that contain a total keyword, where
 * `14.32` is far more likely to be $14.32 than a time.
 */
function collectAmountTokens(
  line: string,
  allowTimeLikeAmount = false,
  rupiah = false
): ParsedNumber[] {
  // OCR often splits a grouped number around its separator (`15. 000`,
  // `15 .000`) or between digit runs (`15 000`); rejoin them so the whole
  // amount is read as a single token instead of just its integer part.
  const normalizedSpaces = line
    .replace(/([.,])\s+(?=\d)/g, '$1')
    .replace(/(\d)\s+(?=[.,]\d)/g, '$1')
    .replace(/(\d)\s+(?=\d)/g, '$1');
  const masked = maskNonAmountText(normalizedSpaces);
  const tokenPattern = /\d[\d.,]*\d|\d/g;
  const found: ParsedNumber[] = [];

  for (const match of masked.matchAll(tokenPattern)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const before = masked[start - 1];
    const after = masked[start + raw.length];

    // Date separators around a token mean it is not money.
    if (before && /[/:-]/.test(before)) {
      continue;
    }
    if (after && /[/:-]/.test(after)) {
      continue;
    }
    if (/^(?:19|20)\d{2}$/.test(raw)) {
      continue;
    }

    const parsed = parseAmountToken(raw, { rupiah });
    if (!parsed) {
      continue;
    }

    // OCR often splits a time into `08.30`; reject those outside total lines.
    // A Rupiah group of zeros (`14.00`) is a thousands group, not a clock time.
    const isRupiahThousandsGroup = rupiah && /^\d{1,2}[.,]0+$/.test(raw);
    if (!allowTimeLikeAmount && !isRupiahThousandsGroup && /^\d{1,2}[.,]\d{2}$/.test(raw)) {
      const [hours, minutes] = raw.split(/[.,]/).map(Number);
      if (hours <= 23 && minutes <= 59) {
        continue;
      }
    }

    if (parsed.digitCount > 12 || parsed.cents > 1_000_000_000_000) {
      continue;
    }

    found.push(parsed);
  }

  return found;
}

function totalKeywordScore(line: string): number {
  let score = 0;

  if (TOTAL_KEYWORDS.some((pattern) => pattern.test(line))) {
    score = 120;
  } else if (WEAK_TOTAL_KEYWORDS.some((pattern) => pattern.test(line))) {
    score = 100;
  }

  if (score === 0) {
    return 0;
  }

  for (const pattern of NEGATIVE_TOTAL_KEYWORDS) {
    if (pattern.test(line)) {
      score -= 70;
    }
  }

  return Math.max(score, 0);
}

/**
 * Wallet receipts print the transaction amount directly under the app logo
 * (`ShopeePay` / `Rp 3.000`, `gopay` / `Rp14.000`). That line is the primary
 * amount even when no `TOTAL` keyword exists and a bigger cashback or postcode
 * figure appears further down.
 */
function findProminentAmountLine(lines: string[], rupiah: boolean): number {
  const limit = Math.min(lines.length, 12);

  for (let i = 0; i < limit; i += 1) {
    if (!PAYMENT_APP_BRAND.test(lines[i])) {
      continue;
    }

    for (let j = i; j < Math.min(i + 3, lines.length); j += 1) {
      if (!RUPIAH_HINT.test(lines[j]) && !/[$€£]/.test(lines[j])) {
        continue;
      }
      if (collectAmountTokens(lines[j], false, rupiah).length > 0) {
        return j;
      }
    }
  }

  return -1;
}

function extractAmount(
  text: string
): { cents: number | null; confidence: ParseConfidence } {
  const lines = splitLines(text);
  const usesRupiah = RUPIAH_HINT.test(text);
  const usesOtherCurrency = /[$€£]|\b(?:usd|eur|gbp|sgd|myr)\b/i.test(text);
  const candidates: AmountCandidate[] = [];

  lines.forEach((line, lineIndex) => {
    const keywordScore = totalKeywordScore(line);
    const allowTimeLikeAmount = keywordScore > 0;
    let tokens = collectAmountTokens(line, allowTimeLikeAmount, usesRupiah);

    // Receipts frequently split `TOTAL` and the amount onto separate lines.
    if (tokens.length === 0 && keywordScore > 0 && lineIndex + 1 < lines.length) {
      tokens = collectAmountTokens(lines[lineIndex + 1], true, usesRupiah);
    }

    if (tokens.length === 0) {
      return;
    }

    const hasNonAmountContext = NON_AMOUNT_CONTEXT.test(line);
    const hasItemContext = ITEM_CONTEXT.test(line);
    // A promo line (`Cashback Saldo up to`) can sit right before or after the
    // promo amount on its own line, so inspect the neighbours too.
    const hasPromotionalContext =
      PROMOTIONAL_CONTEXT.test(line) ||
      PROMOTIONAL_CONTEXT.test(lines[lineIndex - 1] ?? '') ||
      PROMOTIONAL_CONTEXT.test(lines[lineIndex + 1] ?? '');
    const fallbackEligible =
      !hasNonAmountContext &&
      !hasItemContext &&
      !hasPromotionalContext &&
      !ADDRESS_CONTEXT.test(line);

    tokens.forEach((token) => {
      candidates.push({
        cents: token.cents,
        raw: '',
        lineIndex,
        keywordScore,
        fallbackEligible,
        hasDecimal: token.hasDecimal,
        digitCount: token.digitCount,
      });
    });
  });

  // Ignore tiny whole numbers such as `JUMLAH 2` (quantity) unless the
  // receipt clearly uses another currency where a $2 total is plausible.
  const isPlausible = (candidate: AmountCandidate) => {
    if (isWeakSmallInteger(candidate)) {
      return usesOtherCurrency && !usesRupiah ? true : false;
    }
    return candidate.cents >= 100;
  };

  const keywordCandidates = candidates
    .filter((candidate) => candidate.keywordScore > 0 && isPlausible(candidate))
    .sort((a, b) => {
      if (a.keywordScore !== b.keywordScore) {
        return a.keywordScore - b.keywordScore;
      }
      return a.lineIndex - b.lineIndex;
    });

  const best = keywordCandidates.at(-1);
  if (best) {
    return {
      cents: best.cents,
      confidence: best.keywordScore >= 100 ? 'high' : 'low',
    };
  }

  // The amount printed under the wallet logo is the transaction total.
  const prominentLine = findProminentAmountLine(lines, usesRupiah);
  if (prominentLine !== -1) {
    const prominent = candidates
      .filter((candidate) => candidate.lineIndex === prominentLine && isPlausible(candidate))
      .sort((a, b) => b.cents - a.cents)
      .at(0);
    if (prominent) {
      return { cents: prominent.cents, confidence: 'high' };
    }
  }

  // Fall back to the largest plausible amount on the receipt.
  const fallback = candidates
    .filter((candidate) => candidate.fallbackEligible && isPlausible(candidate))
    .sort((a, b) => a.cents - b.cents)
    .at(-1);

  if (fallback) {
    return { cents: fallback.cents, confidence: 'low' };
  }

  return { cents: null, confidence: 'low' };
}

function isWeakSmallInteger(candidate: AmountCandidate): boolean {
  return !candidate.hasDecimal && candidate.digitCount <= 2 && candidate.keywordScore <= 100;
}

function createDate(year: number, month: number, day: number): Date | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const date = new Date(year, month - 1, day);
  const isValid =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;

  return isValid ? date : null;
}

function normalizeYear(value: number): number {
  return value < 100 ? 2000 + value : value;
}

function extractDateInfo(
  text: string,
  today: Date
): { value: string | null; confidence: ParseConfidence } {
  const lines = splitLines(text);
  const candidates: DateCandidate[] = [];
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(23, 59, 59, 999);

  const addCandidate = (date: Date | null, lineIndex: number, hasTime: boolean, confidence: ParseConfidence) => {
    if (!date || date > tomorrow) {
      return;
    }

    const score =
      (hasTime ? 20 : 0) +
      (lineIndex < 6 ? 10 : 0) +
      (date.getFullYear() >= 2000 ? 2 : 0);

    candidates.push({ date, lineIndex, score, confidence });
  };

  lines.forEach((line, lineIndex) => {
    const hasTime = /\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/.test(line);

    const numericPattern = /\b(\d{1,4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,4})\b/g;
    for (const match of line.matchAll(numericPattern)) {
      const [, firstRaw, secondRaw, thirdRaw] = match;
      const first = Number(firstRaw);
      const second = Number(secondRaw);
      const third = Number(thirdRaw);

      let year: number;
      let month: number;
      let day: number;

      if (firstRaw.length === 4) {
        year = first;
        month = second;
        day = third;
      } else if (first > 12 && second <= 12) {
        day = first;
        month = second;
        year = third;
      } else if (second > 12 && first <= 12) {
        month = first;
        day = second;
        year = third;
      } else {
        // Indonesian receipts are day-first; English receipts usually are too
        // when the month name is spelled out. For numeric dates we assume DMY.
        day = first;
        month = second;
        year = third;
      }

      const normalizedYear = normalizeYear(year);
      const date = createDate(normalizedYear, month, day);
      const confidence: ParseConfidence =
        thirdRaw.length === 4 || firstRaw.length === 4 ? 'high' : 'low';
      addCandidate(date, lineIndex, hasTime, confidence);
    }

    const wordPattern = /\b(\d{1,2})\s*[-/ ]\s*([a-z]{3,9})\.?\s*[-/ ,.]\s*(\d{2,4})\b/gi;
    for (const match of line.matchAll(wordPattern)) {
      const [, dayRaw, monthRaw, yearRaw] = match;
      const month = MONTHS[parseSettingValue(monthRaw)];
      if (!month) {
        continue;
      }

      const date = createDate(
        normalizeYear(Number(yearRaw)),
        month,
        Number(dayRaw)
      );
      addCandidate(
        date,
        lineIndex,
        hasTime,
        yearRaw.length === 4 ? 'high' : 'low'
      );
    }
  });

  if (candidates.length === 0) {
    return { value: null, confidence: 'low' };
  }

  candidates.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    return a.date.getTime() - b.date.getTime();
  });

  const best = candidates[0];
  return { value: toDateString(best.date), confidence: best.confidence };
}

function isMerchantCandidate(line: string): boolean {
  if (line.length < 3 || line.length > 48) {
    return false;
  }

  if (!/[a-z]{3}/i.test(line)) {
    return false;
  }

  // Reject money, dates, and phone numbers, but keep business names that merely
  // contain a branch number such as `WARTEG PESONA 21`.
  if (MERCHANT_NUMBER_CONTEXT.test(line)) {
    return false;
  }

  if (MERCHANT_IGNORE.test(line)) {
    return false;
  }

  const letterCount = (line.match(/[a-z]/gi) ?? []).length;
  return letterCount / line.length >= 0.5;
}

/**
 * First business-like line in the receipt header that is not a wallet brand
 * logo line (`gopay` on a GoPay receipt names the service, not the merchant).
 * Original OCR case is preserved.
 */
function extractDetectedMerchant(lines: string[]): string | null {
  const window = lines.slice(0, 10).map((raw) => raw.replace(/\s+/g, ' ').trim());
  const merchant = window.find(
    (line) => !PAYMENT_APP_BRAND.test(line) && isMerchantCandidate(line)
  );

  return merchant ?? null;
}

const RECIPIENT_LABELS: RegExp[] = [
  /^penerima\b/i,
  /^merchant\s*name\b/i,
  /^transfer\s*to\b/i,
];

/**
 * SeaBank rows name the recipient under a bare `Ke` label
 * (`Ke QRIS IDM ...`, no colon). `Ke` is a common word/prefix, so this
 * label only applies to receipts detected as SeaBank, and the word
 * boundary keeps words like `Kembalian` from matching.
 */
const SEABANK_RECIPIENT_LABEL = /^ke\b/i;

/**
 * Wallet QRIS receipts name the paying recipient under a provider-specific
 * label (`Penerima`, `Merchant Name`, `Transfer To`; SeaBank uses `Ke`);
 * that recipient is the counterparty and becomes the transaction
 * description. The value may be on the same line
 * (`Merchant Name KANTIN TEHH RINA`) or the next one. Funding sources
 * like `Sumber Dana` or wallet names like `Wondr` are context, not the
 * counterparty, so they must not become the description.
 */
function extractRecipient(lines: string[], provider: ReceiptProvider): string | null {
  const labels =
    provider === 'SeaBank'
      ? [...RECIPIENT_LABELS, SEABANK_RECIPIENT_LABEL]
      : RECIPIENT_LABELS;

  for (const label of labels) {
    for (let at = 0; at < lines.length; at += 1) {
      const trimmed = lines[at].trim();
      const match = trimmed.match(label);
      if (!match) {
        continue;
      }

      const inline = trimmed
        .slice(match[0].length)
        .replace(/^[\s:.-]+/, '')
        .trim();
      const rawValue = inline || (lines[at + 1]?.trim() ?? '');
      // OCR reads the merchant icon beside the label as a lone letter
      // (`Ke E QRIS IDM ...`); drop it before the QRIS merchant name.
      const value = rawValue.replace(/^[A-Za-z]\s+(?=QRIS\b)/i, '');

      if (!value || /^\d/.test(value)) {
        continue;
      }

      // Keep the original case exactly as OCR read it.
      const cleaned = cleanMerchantName(value, { preserveCase: true });
      if (cleaned) {
        return cleaned;
      }
    }
  }

  return null;
}

/** Cleans a transfer-recipient candidate; rejects empty or digit-led values. */
function cleanTransferName(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed || /^\d/.test(trimmed) || /^(?:rp|idr)\b/i.test(trimmed)) {
    return null;
  }
  // OCR reads the merchant icon beside the label as a lone letter
  // (`Ke E QRIS IDM ...`); drop it before the QRIS merchant name.
  const value = trimmed.replace(/^[A-Za-z]\s+(?=QRIS\b)/i, '');
  return cleanMerchantName(value, { preserveCase: true });
}

/** Value after a provider-specific transfer keyword on the same line, else the next line. */
function valueAfterKeyword(lines: string[], pattern: RegExp): string | null {
  for (let at = 0; at < lines.length; at += 1) {
    const trimmed = lines[at].trim();
    const match = trimmed.match(pattern);
    if (!match || match.index === undefined) {
      continue;
    }
    const inline = trimmed
      .slice(match.index + match[0].length)
      .replace(/^[\s:.-]+/, '')
      .trim();
    const cleaned = cleanTransferName(inline || (lines[at + 1]?.trim() ?? ''));
    if (cleaned) {
      return cleaned;
    }
  }
  return null;
}

/**
 * Recipient name for the `Transfer to {name}` description used when a receipt
 * names no acquirer. The keyword is provider-specific: SeaBank rows label the
 * recipient with a bare `Ke`, ShopeePay prints the name on the line before its
 * `Transfer To` label, Wondr uses `Penerima`, and GoPay writes
 * `Ditransfer ke {name}` inline.
 */
function extractTransferName(lines: string[], provider: ReceiptProvider): string | null {
  switch (provider) {
    case 'SeaBank':
      return valueAfterKeyword(lines, /^ke\b/i);
    case 'Wondr':
      return valueAfterKeyword(lines, /^penerima\b/i);
    case 'GoPay':
      return valueAfterKeyword(lines, /\bditransfer\s+ke\b/i);
    case 'ShopeePay': {
      for (let at = 1; at < lines.length; at += 1) {
        if (/^transfer\s*to\b/i.test(lines[at].trim())) {
          const cleaned = cleanTransferName(lines[at - 1]);
          if (cleaned) {
            return cleaned;
          }
        }
      }
      return null;
    }
    default:
      return null;
  }
}

function detectKind(text: string): ReceiptKind {
  const incomeScore = INCOME_SIGNALS.reduce(
    (score, pattern) => score + (pattern.test(text) ? 1 : 0),
    0
  );
  const expenseScore = EXPENSE_SIGNALS.reduce(
    (score, pattern) => score + (pattern.test(text) ? 1 : 0),
    0
  );

  return incomeScore > expenseScore ? 'income' : 'expense';
}

function suggestCategory(text: string, kind: ReceiptKind): string | null {
  const rules = kind === 'income' ? INCOME_CATEGORY_RULES : EXPENSE_CATEGORY_RULES;

  let best: { name: string; score: number } | null = null;

  for (const rule of rules) {
    const score = rule.keywords.reduce(
      (total, keyword) => total + (keyword.test(text) ? 1 : 0),
      0
    );

    if (score === 0) {
      continue;
    }

    if (!best || score > best.score) {
      best = { name: rule.name, score };
    }
  }

  return best?.name ?? null;
}

/**
 * Parses receipt OCR text. `options.kind` is the user-selected transaction
 * type; when omitted the text is used to guess.
 */
export function parseReceiptText(
  text: string,
  options: { kind?: ReceiptKind; today?: Date } = {}
): ParsedReceipt {
  const today = options.today ?? new Date();
  const kind = options.kind ?? detectKind(text);
  const amount = extractAmount(text);
  const date = extractDateInfo(text, today);
  const detectedProvider = detectProvider(text);
  const provider = detectedProvider === 'UNKNOWN' ? null : detectedProvider;
  const lines = splitLines(text);
  const detectedMerchant = extractDetectedMerchant(lines);
  const recipient = extractRecipient(lines, detectedProvider);
  // A labelled recipient/merchant is authoritative; the generic scan can latch
  // onto a garbled logo fragment (`SSho`) above the wallet brand.
  const merchant = recipient ?? detectedMerchant;
  // Description shows the merchant only — no wallet-brand prefix — unless the
  // receipt names no acquirer, in which case it reads `Transfer to {name}`
  // with the provider-specific recipient taken from the transfer keyword.
  const hasAcquirerText = /\b(?:acquirer|akuirer)\b/i.test(text);
  const transferName = hasAcquirerText ? null : extractTransferName(lines, detectedProvider);
  const description = transferName ? `Transfer to ${transferName}` : merchant;

  if (process.env.EXPO_PUBLIC_DEBUG_RECEIPT_SCAN === '1') {
    console.log('[receipt-parser] description', { merchant, description });
  }
  const suggestedCategoryName = suggestCategory(text, kind);
  const warnings: string[] = [];

  if (amount.cents === null) {
    warnings.push('receipt.warnings.amountMissing');
  } else if (amount.confidence === 'low') {
    warnings.push('receipt.warnings.amountInferred');
  }

  if (date.value === null) {
    warnings.push('receipt.warnings.dateMissing');
  } else if (date.confidence === 'low') {
    warnings.push('receipt.warnings.dateAmbiguous');
  }

  if (description === null) {
    warnings.push('receipt.warnings.merchantMissing');
  }

  return {
    kind,
    amountCents: amount.cents,
    amountConfidence: amount.confidence,
    occurredOn: date.value,
    dateConfidence: date.confidence,
    merchant,
    description,
    provider,
    suggestedCategoryName,
    warnings,
    rawText: text,
  };
}

// ---------------------------------------------------------------------------
// Wallet / provider, merchant, transaction type, and category parsing.
// Receipt images arrive via wallet share intents (GoPay, ShopeePay, Wondr, SeaBank)
// or via QRIS merchant payments; this pipeline identifies which one it is.
// ---------------------------------------------------------------------------

export type ReceiptProvider = 'ShopeePay' | 'GoPay' | 'Wondr' | 'SeaBank' | 'UNKNOWN';

export type ReceiptTransactionType = 'QRIS_PAYMENT' | 'TRANSFER' | 'UNKNOWN';

export type ReceiptIdentity = {
  provider: ReceiptProvider;
  merchant: string | null;
  type: ReceiptTransactionType;
  category: string | null;
};

const PROVIDER_KEYS: { key: string; name: ReceiptProvider }[] = [
  { key: 'SHOPEEPAY', name: 'ShopeePay' },
  { key: 'GOPAY', name: 'GoPay' },
  { key: 'WONDR', name: 'Wondr' },
  { key: 'SEABANK', name: 'SeaBank' },
];

const MERCHANT_LABELS: Record<ReceiptProvider, string[]> = {
  ShopeePay: ['Merchant Name', 'Transfer To'],
  GoPay: ['Merchant Name'],
  Wondr: ['Penerima'],
  SeaBank: ['Ke'],
  UNKNOWN: [],
};

const UNKNOWN_TRANSACTION_TYPE: ReceiptTransactionType = 'UNKNOWN';

/** Trims, collapses whitespace, uppercases — the form used for matching. */
function normalizeLines(lines: string[]): string {
  return lines
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .map((line) => line.toUpperCase())
    .join('\n');
}

/**
 * Lines naming a payment processor or funding source rather than the
 * wallet/bank that issued the receipt (`Nama Acquirer ShopeePay` on a
 * SeaBank receipt). Brands mentioned there must not win provider detection.
 */
const NON_ISSUER_PROVIDER_LINE =
  /\b(?:acquirer|akuirer|sumber\s*dana|funding\s*source|source\s*of\s*funds)\b/i;

/** Detects which wallet or payment rail issued the receipt. */
export function detectProvider(text: string): ReceiptProvider {
  // The issuer's brand sits at the top of the receipt (usually the logo
  // line), so the earliest surviving mention wins; acquirer/funding-source
  // lines are excluded because they name a processor, not the issuer.
  const searchable = text
    .split(/\r?\n/)
    .filter((line) => !NON_ISSUER_PROVIDER_LINE.test(line))
    .join('\n');

  let best: { name: ReceiptProvider; index: number } | null = null;
  for (const { key, name } of PROVIDER_KEYS) {
    const index = searchable.search(new RegExp(`\\b${key}\\b`, 'i'));
    if (index !== -1 && (best === null || index < best.index)) {
      best = { name, index };
    }
  }

  return best?.name ?? 'UNKNOWN';
}

/** Cleans a raw merchant string; title-cases it unless preserveCase is set. */
function cleanMerchantName(
  value: string,
  options: { preserveCase?: boolean } = {}
): string | null {
  let cleaned = value.replace(/\bQRIS\b[\s:.-]*/gi, ' ');
  cleaned = cleaned.replace(
    /\b(?:seabank|bank|bca|mandiri|bni|account|rekening|nik|nnpwp|npwp)\b[\s:.-]*\d[\d./-]*/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /\b(?:j[aw]|kota|jakarta|bali|dki|kabupaten|provinsi|sumatera|jawa|daerah)\b[^,\n]{0,40}/gi,
    ' '
  );
  const normalized = options.preserveCase ? cleaned : toTitleCase(cleaned);
  const result = normalized.replace(/\s+/g, ' ').trim();
  return result.length > 0 ? result : null;
}

/** Value after a label on the same line; falls back to the next line. */
function lineValue(line: string, label: string): string {
  const at = line.toUpperCase().indexOf(label.toUpperCase());
  if (at === -1) {
    return '';
  }
  const after = line.slice(at + label.length);
  const value = after.split(':')[1] ?? after;
  return value.trim();
}

/**
 * Merchant: label → value with provider-specific fallbacks, wrapped-value
 * joining, and a name-like fallback before Rincian/Status.
 */
function extractMerchant(lines: string[], provider: ReceiptProvider): string | null {
  const labels = MERCHANT_LABELS[provider];
  const labelSet = new Set(labels.map((label) => label.toUpperCase()));

  const isKnownLabel = (line: string) => labelSet.has(line.trim().toUpperCase());

  for (const label of labels) {
    const at = lines.findIndex(
      (line) => line.trim().toUpperCase() === label.toUpperCase()
    );
    if (at === -1) {
      continue;
    }

    let value = lineValue(lines[at], label);
    if (!value) {
      value = lines[at + 1]?.trim() ?? '';
    }

    if (value) {
      let guard = 0;
      while (guard < lines.length) {
        const nextIndex = at + 1 + guard;
        const next = lines[nextIndex];
        if (!next) {
          break;
        }
        const nextTrimmed = next.trim();
        if (
          !nextTrimmed ||
          isKnownLabel(next) ||
          /^\d/.test(nextTrimmed) ||
          nextTrimmed.length > 4
        ) {
          break;
        }
        value = `${value} ${nextTrimmed}`.trim();
        guard += 1;
      }

      const cleaned = cleanMerchantName(value);
      if (cleaned) {
        return cleaned;
      }
    }
  }

  const stopPattern =
    /(?:RINCIAN|STATUS|TOTAL|JUMLAH|GRAND|SUB\s*TOTAL|TAX|SERVICE|KEMBALIAN|KEMBALI|BAYAR|TAGIHAN|TRANSAKSI|STRUK|INVOICE|NOTA|FAKTUR|KWITANSI)/i;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^\d/.test(trimmed)) {
      continue;
    }
    if (stopPattern.test(trimmed)) {
      break;
    }
    const cleaned = cleanMerchantName(trimmed);
    if (cleaned) {
      return cleaned;
    }
  }

  return null;
}

/**
 * Transaction type: score QRIS payment vs transfer signals, pick the highest.
 * Ties resolve to UNKNOWN.
 */
export function detectTransactionType(text: string): ReceiptTransactionType {
  let qrIsScore = 0;
  const qrIsSignals = ['MERCHANT PAN', 'QRIS RRN', 'TERMINAL ID', 'MERCHANT ID'];
  if (qrIsSignals.some((signal) => text.includes(signal))) {
    qrIsScore += 2;
  }
  if (/TIPE|METODE TRANSAKSI/i.test(text) && /QRIS/i.test(text)) {
    qrIsScore += 2;
  }
  if (text.includes('PEMBAYARAN QRIS')) {
    qrIsScore += 2;
  }
  if (text.includes('ACQUIRER')) {
    qrIsScore += 1;
  }

  let transferScore = 0;
  const transferSignals = ['TRANSFER TO', 'TRANSFER FROM', 'TRANSFER AMOUNT'];
  if (transferSignals.some((signal) => text.includes(signal))) {
    transferScore += 3;
  }
  const bankTransfer = /(?:BANK|SEABANK|BNI)\s*:\s*\d{8,}/.test(text) && !text.includes('MERCHANT PAN');
  if (bankTransfer) {
    transferScore += 2;
  }

  if (qrIsScore > transferScore) {
    return 'QRIS_PAYMENT';
  }
  if (transferScore > qrIsScore) {
    return 'TRANSFER';
  }
  return UNKNOWN_TRANSACTION_TYPE;
}

const QRIS_CATEGORY_RULES: { name: string; keywords: RegExp[] }[] = [
  { name: 'Food & Drink', keywords: [/\b(?:warteg|kantin|canteen|warung|resto|restoran|cafe|teh|kopi)\b/i] },
  { name: 'Groceries', keywords: [/\b(?:idm|indomaret|alfamart|swasembada|minimarket)\b/i] },
  { name: 'Health', keywords: [/\b(?:apotek|pharmacy)\b/i] },
  { name: 'Transport', keywords: [/\b(?:parkir|parking|spbu|pertamina)\b/i] },
];

/**
 * Category: transfers are person-to-person and skip merchant rules;
 * QRIS payments map the merchant to a spending category.
 */
export function categorizeMerchant(
  merchant: string | null,
  type: ReceiptTransactionType
): string | null {
  if (type === 'TRANSFER') {
    return 'Transfer (P2P)';
  }
  if (!merchant) {
    return 'Uncategorized';
  }
  const upperMerchant = merchant.toUpperCase();
  for (const rule of QRIS_CATEGORY_RULES) {
    if (rule.keywords.some((pattern) => pattern.test(upperMerchant))) {
      return rule.name;
    }
  }
  return 'Uncategorized';
}

/**
 * Parses receipt lines into provider, merchant, transaction type, and category.
 */
export function parseReceipt(lines: string[]): ReceiptIdentity {
  const text = normalizeLines(lines);
  const provider = detectProvider(text);
  const merchant = extractMerchant(lines, provider);
  const type = detectTransactionType(text);
  const category = categorizeMerchant(merchant, type);

  return { provider, merchant, type, category };
}
