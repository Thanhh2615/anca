import { normalizeCardExpiry } from './card-expiry';

// Stop at field separators or a date so expiry/CVV digits never become part of the PAN.
export const FULL_CARD_INPUT_PATTERN = /^\s*(\d(?:[ -]*\d){12,18}?)(?=\s*(?:[|,;:\t/\\]|$)|\s+(?:0[1-9]|1[0-2])(?:[/.-]|\s))/;

export interface BinInfo {
  bankName: string;
  cardType: 'VISA' | 'MASTERCARD' | 'JCB' | 'AMEX' | 'NAPAS' | 'OTHER';
  matched?: boolean;
}

export interface ParsedCardData {
  bin_6?: string;
  card_last4?: string;
  expiry_month_year?: string;
  bank_name?: string;
  card_type?: string;
  success: boolean;
  message?: string;
}

// Bảng tra cứu BIN các ngân hàng tại Việt Nam và thẻ quốc tế phổ biến
const KNOWN_BINS: Record<string, BinInfo> = {
  // Vietcombank (VCB)
  '412975': { bankName: 'Vietcombank', cardType: 'VISA' },
  '412976': { bankName: 'Vietcombank', cardType: 'VISA' },
  '469173': { bankName: 'Vietcombank', cardType: 'VISA' },
  '403276': { bankName: 'Vietcombank', cardType: 'VISA' },
  '548674': { bankName: 'Vietcombank', cardType: 'MASTERCARD' },
  '537038': { bankName: 'Vietcombank', cardType: 'MASTERCARD' },
  '356770': { bankName: 'Vietcombank', cardType: 'JCB' },
  '356771': { bankName: 'Vietcombank', cardType: 'JCB' },
  '376838': { bankName: 'Vietcombank', cardType: 'AMEX' },
  '970436': { bankName: 'Vietcombank', cardType: 'NAPAS' },

  // Techcombank (TCB)
  '401148': { bankName: 'Techcombank', cardType: 'VISA' },
  '422149': { bankName: 'Techcombank', cardType: 'VISA' },
  '457353': { bankName: 'Techcombank', cardType: 'VISA' },
  '457451': { bankName: 'Techcombank', cardType: 'VISA' },
  '403280': { bankName: 'Techcombank', cardType: 'VISA' },
  '510995': { bankName: 'Techcombank', cardType: 'MASTERCARD' },
  '526418': { bankName: 'Techcombank', cardType: 'MASTERCARD' },
  '970407': { bankName: 'Techcombank', cardType: 'NAPAS' },

  // MB Bank (Quân Đội)
  '408904': { bankName: 'MB Bank', cardType: 'VISA' },
  '472074': { bankName: 'MB Bank', cardType: 'VISA' },
  '472075': { bankName: 'MB Bank', cardType: 'VISA' },
  '484803': { bankName: 'MB Bank', cardType: 'VISA' },
  '542457': { bankName: 'MB Bank', cardType: 'MASTERCARD' },
  '517904': { bankName: 'MB Bank', cardType: 'MASTERCARD' },
  '526887': { bankName: 'MB Bank', cardType: 'MASTERCARD' },
  '356418': { bankName: 'MB Bank', cardType: 'JCB' },
  '970422': { bankName: 'MB Bank', cardType: 'NAPAS' },

  // VPBank (Việt Nam Thịnh Vượng)
  '404152': { bankName: 'VPBank', cardType: 'VISA' },
  '454107': { bankName: 'VPBank', cardType: 'VISA' },
  '454119': { bankName: 'VPBank', cardType: 'VISA' },
  '520399': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '523975': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '524394': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '518966': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '970432': { bankName: 'VPBank', cardType: 'NAPAS' },

  // Cake by VPBank (Ngân hàng số Cake)
  '546022': { bankName: 'Cake by VPBank', cardType: 'MASTERCARD' },
  '539129': { bankName: 'Cake by VPBank', cardType: 'MASTERCARD' },
  '517900': { bankName: 'Cake by VPBank', cardType: 'MASTERCARD' },

  // TPBank (Tiên Phong)
  '466582': { bankName: 'TPBank', cardType: 'VISA' },
  '469678': { bankName: 'TPBank', cardType: 'VISA' },
  '470932': { bankName: 'TPBank', cardType: 'VISA' },
  '536302': { bankName: 'TPBank', cardType: 'MASTERCARD' },
  '356515': { bankName: 'TPBank', cardType: 'JCB' },
  '970423': { bankName: 'TPBank', cardType: 'NAPAS' },

  // ACB (Á Châu)
  '436599': { bankName: 'ACB', cardType: 'VISA' },
  '422075': { bankName: 'ACB', cardType: 'VISA' },
  '422148': { bankName: 'ACB', cardType: 'VISA' },
  '545579': { bankName: 'ACB', cardType: 'MASTERCARD' },
  '532451': { bankName: 'ACB', cardType: 'MASTERCARD' },
  '356513': { bankName: 'ACB', cardType: 'JCB' },
  '970416': { bankName: 'ACB', cardType: 'NAPAS' },

  // Timo (Timo by BVBank / VPBank)
  '452427': { bankName: 'Timo', cardType: 'VISA' },
  '437416': { bankName: 'Timo', cardType: 'VISA' },
  '545629': { bankName: 'Timo', cardType: 'MASTERCARD' },

  // VIB (Quốc Tế)
  '411153': { bankName: 'VIB', cardType: 'VISA' },
  '513094': { bankName: 'VIB', cardType: 'MASTERCARD' },
  '513892': { bankName: 'VIB', cardType: 'MASTERCARD' },
  '526830': { bankName: 'VIB', cardType: 'MASTERCARD' },
  '970406': { bankName: 'VIB', cardType: 'NAPAS' },

  // Sacombank (Sài Gòn Thương Tín)
  '472072': { bankName: 'Sacombank', cardType: 'VISA' },
  '436438': { bankName: 'Sacombank', cardType: 'VISA' },
  '452428': { bankName: 'Sacombank', cardType: 'VISA' },
  '512341': { bankName: 'Sacombank', cardType: 'MASTERCARD' },
  '526863': { bankName: 'Sacombank', cardType: 'MASTERCARD' },
  '552434': { bankName: 'Sacombank', cardType: 'MASTERCARD' },
  '356480': { bankName: 'Sacombank', cardType: 'JCB' },
  '970403': { bankName: 'Sacombank', cardType: 'NAPAS' },

  // BIDV (Đầu tư và Phát triển VN)
  '402203': { bankName: 'BIDV', cardType: 'VISA' },
  '411152': { bankName: 'BIDV', cardType: 'VISA' },
  '428695': { bankName: 'BIDV', cardType: 'VISA' },
  '530515': { bankName: 'BIDV', cardType: 'MASTERCARD' },
  '515110': { bankName: 'BIDV', cardType: 'MASTERCARD' },
  '356592': { bankName: 'BIDV', cardType: 'JCB' },
  '970418': { bankName: 'BIDV', cardType: 'NAPAS' },

  // VietinBank (Công Thương VN)
  '469674': { bankName: 'VietinBank', cardType: 'VISA' },
  '484804': { bankName: 'VietinBank', cardType: 'VISA' },
  '531980': { bankName: 'VietinBank', cardType: 'MASTERCARD' },
  '539424': { bankName: 'VietinBank', cardType: 'MASTERCARD' },
  '356569': { bankName: 'VietinBank', cardType: 'JCB' },
  '970415': { bankName: 'VietinBank', cardType: 'NAPAS' },

  // SeABank (Đông Nam Á)
  '431201': { bankName: 'SeABank', cardType: 'VISA' },
  '512726': { bankName: 'SeABank', cardType: 'MASTERCARD' },
  '970440': { bankName: 'SeABank', cardType: 'NAPAS' },

  // OCB (Phương Đông)
  '530572': { bankName: 'OCB', cardType: 'MASTERCARD' },
  '542173': { bankName: 'OCB', cardType: 'MASTERCARD' },
  '970448': { bankName: 'OCB', cardType: 'NAPAS' },

  // HDBank (Phát triển TP.HCM)
  '469677': { bankName: 'HDBank', cardType: 'VISA' },
  '519930': { bankName: 'HDBank', cardType: 'MASTERCARD' },
  '970437': { bankName: 'HDBank', cardType: 'NAPAS' },

  // Shinhan Bank Vietnam
  '401598': { bankName: 'Shinhan Bank', cardType: 'VISA' },
  '469676': { bankName: 'Shinhan Bank', cardType: 'VISA' },
  '548816': { bankName: 'Shinhan Bank', cardType: 'MASTERCARD' },
  '970443': { bankName: 'Shinhan Bank', cardType: 'NAPAS' },

  // MSB (Hàng Hải)
  '404153': { bankName: 'MSB', cardType: 'VISA' },
  '519938': { bankName: 'MSB', cardType: 'MASTERCARD' },
  '970426': { bankName: 'MSB', cardType: 'NAPAS' },

  // Eximbank (Xuất Nhập Khẩu)
  '423960': { bankName: 'Eximbank', cardType: 'VISA' },
  '526549': { bankName: 'Eximbank', cardType: 'MASTERCARD' },
  '356511': { bankName: 'Eximbank', cardType: 'JCB' },
  '970431': { bankName: 'Eximbank', cardType: 'NAPAS' },

  // BVBank (Ngân hàng Bản Việt)
  '452429': { bankName: 'BVBank', cardType: 'VISA' },
  '528631': { bankName: 'BVBank', cardType: 'MASTERCARD' },
  '356512': { bankName: 'BVBank', cardType: 'JCB' },
  '970454': { bankName: 'BVBank', cardType: 'NAPAS' },

  // SCB (Sài Gòn)
  '489516': { bankName: 'SCB', cardType: 'VISA' },
  '554627': { bankName: 'SCB', cardType: 'MASTERCARD' },
  '970429': { bankName: 'SCB', cardType: 'NAPAS' },

  // Nam A Bank
  '406385': { bankName: 'Nam A Bank', cardType: 'VISA' },
  '524177': { bankName: 'Nam A Bank', cardType: 'MASTERCARD' },
  '356518': { bankName: 'Nam A Bank', cardType: 'JCB' },
  '970428': { bankName: 'Nam A Bank', cardType: 'NAPAS' },

  // Bac A Bank
  '970409': { bankName: 'Bac A Bank', cardType: 'NAPAS' },

  // SHB (Sài Gòn - Hà Nội)
  '410882': { bankName: 'SHB', cardType: 'VISA' },
  '537754': { bankName: 'SHB', cardType: 'MASTERCARD' },
  '970434': { bankName: 'SHB', cardType: 'NAPAS' },

  // LPBank (Lộc Phát / Bưu Điện Liên Việt)
  '516315': { bankName: 'LPBank', cardType: 'MASTERCARD' },
  '970449': { bankName: 'LPBank', cardType: 'NAPAS' },

  // PVcomBank (Đại Chúng VN)
  '542738': { bankName: 'PVcomBank', cardType: 'MASTERCARD' },
  '970412': { bankName: 'PVcomBank', cardType: 'NAPAS' },

  // KienlongBank (Kiên Long)
  '528828': { bankName: 'KienlongBank', cardType: 'MASTERCARD' },
  '356516': { bankName: 'KienlongBank', cardType: 'JCB' },
  '970452': { bankName: 'KienlongBank', cardType: 'NAPAS' },

  // VietABank (Việt Á)
  '970427': { bankName: 'VietABank', cardType: 'NAPAS' },

  // BaoViet Bank (Bảo Việt)
  '970438': { bankName: 'BaoViet Bank', cardType: 'NAPAS' },

  // Public Bank Vietnam
  '469679': { bankName: 'Public Bank', cardType: 'VISA' },
  '970439': { bankName: 'Public Bank', cardType: 'NAPAS' },

  // CIMB Vietnam
  '421494': { bankName: 'CIMB', cardType: 'VISA' },
  '421495': { bankName: 'CIMB', cardType: 'VISA' },

  // UOB Vietnam
  '450796': { bankName: 'UOB', cardType: 'VISA' },
  '450797': { bankName: 'UOB', cardType: 'VISA' },

  // HSBC Vietnam
  '446059': { bankName: 'HSBC', cardType: 'VISA' },
  '446060': { bankName: 'HSBC', cardType: 'VISA' },

  // Standard Chartered Vietnam
  '450704': { bankName: 'Standard Chartered', cardType: 'VISA' },
  '450705': { bankName: 'Standard Chartered', cardType: 'VISA' },

  // Agribank (Nông nghiệp và Phát triển Nông thôn VN)
  '970405': { bankName: 'Agribank', cardType: 'NAPAS' },
  '459816': { bankName: 'Agribank', cardType: 'VISA' },
  '528574': { bankName: 'Agribank', cardType: 'MASTERCARD' },
  '356519': { bankName: 'Agribank', cardType: 'JCB' },

  // Viettel Money / ViettelPay
  '970424': { bankName: 'Viettel Money', cardType: 'NAPAS' },
  '533446': { bankName: 'ViettelPay', cardType: 'MASTERCARD' },
  '533447': { bankName: 'ViettelPay', cardType: 'MASTERCARD' },

  // VNPT Money / VNPT Pay
  '970468': { bankName: 'VNPT Money', cardType: 'NAPAS' },
  '513890': { bankName: 'VNPT Pay', cardType: 'MASTERCARD' },

  // Woori Bank Vietnam
  '970457': { bankName: 'Woori Bank', cardType: 'NAPAS' },
  '401599': { bankName: 'Woori Bank', cardType: 'VISA' },
  '530514': { bankName: 'Woori Bank', cardType: 'MASTERCARD' },

  // Hong Leong Bank Vietnam
  '970442': { bankName: 'Hong Leong Bank', cardType: 'NAPAS' },
  '411151': { bankName: 'Hong Leong Bank', cardType: 'VISA' },

  // Indovina Bank (IVB)
  '970419': { bankName: 'Indovina Bank', cardType: 'NAPAS' },
  '402202': { bankName: 'Indovina Bank', cardType: 'VISA' },

  // Saigonbank (Sài Gòn Công Thương)
  '970400': { bankName: 'Saigonbank', cardType: 'NAPAS' },
  '469675': { bankName: 'Saigonbank', cardType: 'VISA' },

  // PG Bank (Petrolimex)
  '970430': { bankName: 'PG Bank', cardType: 'NAPAS' },
  '454109': { bankName: 'PG Bank', cardType: 'VISA' },

  // Bổ sung các đầu BIN Vietcombank phổ biến khác
  '403277': { bankName: 'Vietcombank', cardType: 'VISA' },
  '412977': { bankName: 'Vietcombank', cardType: 'VISA' },
  '469172': { bankName: 'Vietcombank', cardType: 'VISA' },
  '537037': { bankName: 'Vietcombank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN Techcombank phổ biến khác
  '403279': { bankName: 'Techcombank', cardType: 'VISA' },
  '403281': { bankName: 'Techcombank', cardType: 'VISA' },
  '457452': { bankName: 'Techcombank', cardType: 'VISA' },
  '510996': { bankName: 'Techcombank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN MB Bank phổ biến khác
  '408903': { bankName: 'MB Bank', cardType: 'VISA' },
  '408905': { bankName: 'MB Bank', cardType: 'VISA' },
  '472076': { bankName: 'MB Bank', cardType: 'VISA' },
  '517905': { bankName: 'MB Bank', cardType: 'MASTERCARD' },
  '542456': { bankName: 'MB Bank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN VPBank & Cake phổ biến khác
  '404151': { bankName: 'VPBank', cardType: 'VISA' },
  '520398': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '524395': { bankName: 'VPBank', cardType: 'MASTERCARD' },
  '546023': { bankName: 'Cake by VPBank', cardType: 'MASTERCARD' },
  '539130': { bankName: 'Cake by VPBank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN ACB phổ biến khác
  '422076': { bankName: 'ACB', cardType: 'VISA' },
  '436598': { bankName: 'ACB', cardType: 'VISA' },
  '545580': { bankName: 'ACB', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN BIDV & VietinBank phổ biến khác
  '402204': { bankName: 'BIDV', cardType: 'VISA' },
  '530516': { bankName: 'BIDV', cardType: 'MASTERCARD' },
  '469673': { bankName: 'VietinBank', cardType: 'VISA' },
  '531981': { bankName: 'VietinBank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN TPBank phổ biến khác
  '466581': { bankName: 'TPBank', cardType: 'VISA' },
  '470933': { bankName: 'TPBank', cardType: 'VISA' },
  '536303': { bankName: 'TPBank', cardType: 'MASTERCARD' },

  // Bổ sung các đầu BIN VIB phổ biến khác
  '411154': { bankName: 'VIB', cardType: 'VISA' },
  '513893': { bankName: 'VIB', cardType: 'MASTERCARD' },
  '526831': { bankName: 'VIB', cardType: 'MASTERCARD' },
};

/**
 * Chuẩn hoá tên ngân hàng từ phản hồi Issuer của API quốc tế hoặc VietQR
 * sang tên quen thuộc tại Việt Nam (hoặc giữ nguyên tên ngân hàng quốc tế)
 */
export function normalizeBankName(rawIssuer: string): string {
  if (!rawIssuer || typeof rawIssuer !== 'string') return '';
  const upper = rawIssuer.toUpperCase();

  // Nhận diện đặc thù các ngân hàng Việt Nam
  if (upper.includes('FOREIGN TRADE') || upper.includes('VIETCOMBANK') || upper.includes('VCB')) {
    return 'Vietcombank';
  }
  if (upper.includes('TECHNOLOGICAL AND COMMERCIAL') || upper.includes('TECHCOMBANK') || upper.includes('TCB')) {
    return 'Techcombank';
  }
  if (upper.includes('MILITARY') || upper.includes('MBBANK') || upper.includes('MB BANK')) {
    return 'MB Bank';
  }
  if (upper.includes('PROSPERITY') || upper.includes('VPBANK') || upper.includes('VP BANK')) {
    if (upper.includes('CAKE')) return 'Cake by VPBank';
    return 'VPBank';
  }
  if (upper.includes('CAKE')) {
    return 'Cake by VPBank';
  }
  if (upper.includes('TIMO')) {
    return 'Timo';
  }
  if (upper.includes('SAIGON THUONG TIN') || upper.includes('SACOMBANK')) {
    return 'Sacombank';
  }
  if (upper.includes('INVESTMENT AND DEVELOPMENT') || upper.includes('BIDV')) {
    return 'BIDV';
  }
  if (upper.includes('INDUSTRY AND TRADE') || upper.includes('VIETINBANK') || upper.includes('VIETIN BANK')) {
    return 'VietinBank';
  }
  if (upper.includes('TIEN PHONG') || upper.includes('TPBANK') || upper.includes('TP BANK')) {
    return 'TPBank';
  }
  if (upper.includes('ASIA COMMERCIAL') || upper.includes('ACB')) {
    return 'ACB';
  }
  if (upper.includes('VIETNAM INTERNATIONAL') || upper.includes('VIB')) {
    return 'VIB';
  }
  if (upper.includes('SAI GON - HA NOI') || upper.includes('SAIGON - HANOI') || upper.includes('SHB')) {
    return 'SHB';
  }
  if (upper.includes('DEVELOPMENT JOINT STOCK') || upper.includes('HDBANK') || upper.includes('HD BANK')) {
    return 'HDBank';
  }
  if (upper.includes('EXPORT IMPORT') || upper.includes('EXIMBANK')) {
    return 'Eximbank';
  }
  if (upper.includes('ORIENT COMMERCIAL') || upper.includes('OCB')) {
    return 'OCB';
  }
  if (upper.includes('SOUTHEAST ASIA') || upper.includes('SEABANK') || upper.includes('SEA BANK')) {
    return 'SeABank';
  }
  if (upper.includes('SHINHAN')) {
    return 'Shinhan Bank';
  }
  if (upper.includes('HSBC')) {
    return 'HSBC';
  }
  if (upper.includes('STANDARD CHARTERED')) {
    return 'Standard Chartered';
  }
  if (upper.includes('CITIBANK') || upper.includes('CITI')) {
    return 'Citibank';
  }
  if (upper.includes('MARITIME') || upper.includes('MSB')) {
    return 'MSB';
  }
  if (upper.includes('VIET CAPITAL') || upper.includes('BVBANK') || upper.includes('BAN VIET')) {
    return 'BVBank';
  }
  if (upper.includes('LIEN VIET') || upper.includes('LIENVIET') || upper.includes('LPBANK') || upper.includes('LOC PHAT')) {
    return 'LPBank';
  }
  if (upper.includes('NAM A')) {
    return 'Nam A Bank';
  }
  if (upper.includes('BAC A')) {
    return 'Bac A Bank';
  }
  if (upper.includes('KIEN LONG') || upper.includes('KIENLONGBANK')) {
    return 'KienlongBank';
  }
  if (upper.includes('BAO VIET') || upper.includes('BAOVIET')) {
    return 'BaoViet Bank';
  }
  if (upper.includes('VIET A') || upper.includes('VIETABANK')) {
    return 'VietABank';
  }
  if (upper.includes('PUBLIC BANK')) {
    return 'Public Bank';
  }
  if (upper.includes('CIMB')) {
    return 'CIMB';
  }
  if (upper.includes('UNITED OVERSEAS') || upper.includes('UOB')) {
    return 'UOB';
  }
  if (upper.includes('WOORI')) {
    return 'Woori Bank';
  }
  if (upper.includes('HONG LEONG')) {
    return 'Hong Leong Bank';
  }
  if (upper.includes('AGRICULTURE AND RURAL') || upper.includes('AGRIBANK')) {
    return 'Agribank';
  }
  if (upper.includes('SAIGON COMMERCIAL') || upper.includes('SCB')) {
    return 'SCB';
  }
  if (upper.includes('PETROLIMEX') || upper.includes('PG BANK') || upper.includes('PGBANK')) {
    return 'PG Bank';
  }
  if (upper.includes('SAIGON BANK') || upper.includes('SAIGONBANK')) {
    return 'Saigonbank';
  }
  if (upper.includes('INDOVINA') || upper.includes('IVB')) {
    return 'Indovina Bank';
  }
  if (upper.includes('VIETTEL')) {
    return 'Viettel Money';
  }
  if (upper.includes('VNPT')) {
    return 'VNPT Money';
  }
  if (upper.includes('ZALOPAY') || upper.includes('ZALO PAY')) {
    return 'ZaloPay';
  }
  if (upper.includes('MOMO')) {
    return 'MoMo';
  }

  // Định dạng title-case đối với thẻ quốc tế
  return rawIssuer
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      if (/^[A-Z0-9.]{2,4}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function lookupBin(bin6: string): BinInfo {
  const cleanBin = bin6.trim().replace(/\D/g, '').slice(0, 6);
  if (KNOWN_BINS[cleanBin]) {
    return {
      ...KNOWN_BINS[cleanBin],
      matched: true,
    };
  }

  // Phỏng đoán dựa trên đầu số tiêu chuẩn quốc tế
  let cardType: BinInfo['cardType'] = 'OTHER';
  if (cleanBin.startsWith('4')) {
    cardType = 'VISA';
  } else if (
    cleanBin.startsWith('51') ||
    cleanBin.startsWith('52') ||
    cleanBin.startsWith('53') ||
    cleanBin.startsWith('54') ||
    cleanBin.startsWith('55') ||
    cleanBin.startsWith('22') ||
    cleanBin.startsWith('23') ||
    cleanBin.startsWith('24') ||
    cleanBin.startsWith('25') ||
    cleanBin.startsWith('26') ||
    cleanBin.startsWith('27')
  ) {
    cardType = 'MASTERCARD';
  } else if (cleanBin.startsWith('35')) {
    cardType = 'JCB';
  } else if (cleanBin.startsWith('34') || cleanBin.startsWith('37')) {
    cardType = 'AMEX';
  } else if (cleanBin.startsWith('9704')) {
    cardType = 'NAPAS';
  }

  return {
    bankName: 'Ngân hàng khác',
    cardType,
    matched: false,
  };
}

/**
 * Smart Paste / Auto-Extract:
 * Trích xuất an toàn từ chuỗi dán (vd: "412975xxxxxx1234|12/28|123", "4573531234567890 12/28 999", etc.)
 * Bảo mật: Tuyệt đối KHÔNG trả về hay lưu trữ toàn bộ số thẻ (PAN) hay mã bảo mật (CVV).
 */
export function parseCardText(rawInput: string): ParsedCardData {
  if (!rawInput || typeof rawInput !== 'string') {
    return { success: false, message: 'Chuỗi nhập trống' };
  }

  const trimmed = rawInput.trim();

  // 1. Tìm kiếm chuỗi số thẻ dạng 16 số hoặc số thẻ có dấu che x/X/* (vd: 412975xxxxxx1234, 4129 7512 3456 1234)
  // Tách theo các ký tự phân cách phổ biến (| hoặc dấu cách hoặc tab hoặc dấu phẩy hoặc slash)
  const segments = trimmed.split(/[\s|,;:/\\]+/).map((s) => s.trim()).filter(Boolean);

  let detectedBin: string | undefined;
  let detectedLast4: string | undefined;
  let detectedExpiry: string | undefined;

  // Trường hợp chuẩn: phân cách bởi '|' ví dụ: 412975xxxxxx1234|12/28|123 hoặc 4129751234561234|12|28|123
  const pipeParts = trimmed.split('|').map((p) => p.trim());
  if (pipeParts.length >= 2) {
    const cardPart = pipeParts[0].replace(/\s+/g, '');
    const cleanDigits = cardPart.replace(/\D/g, '');

    // Nếu có dạng 412975xxxxxx1234
    if (/^\d{6}[xX*.]+\d{4}$/.test(cardPart)) {
      detectedBin = cardPart.slice(0, 6);
      detectedLast4 = cardPart.slice(-4);
    } else if (cleanDigits.length >= 12 && cleanDigits.length <= 19) {
      detectedBin = cleanDigits.slice(0, 6);
      detectedLast4 = cleanDigits.slice(-4);
    }

    const normalizedExpiry = normalizeCardExpiry(pipeParts[1]);
    if (normalizedExpiry) {
      detectedExpiry = normalizedExpiry;
    } else if (pipeParts.length >= 3 && /^(0[1-9]|1[0-2])$/.test(pipeParts[1])) {
      detectedExpiry = normalizeCardExpiry(`${pipeParts[1]}/${pipeParts[2]}`) || undefined;
    }
  }

  // Nếu chưa phát hiện bằng pipeParts, duyệt regex tìm kiếm trên toàn bộ chuỗi
  if (!detectedBin || !detectedLast4) {
    // Tìm thẻ dạng 16 số hoặc có masked
    const maskedCardMatch = trimmed.match(/(\d{6})[xX*.\-_]{4,10}(\d{4})/);
    if (maskedCardMatch) {
      detectedBin = maskedCardMatch[1];
      detectedLast4 = maskedCardMatch[2];
    } else {
      // Tìm dãy 13 - 19 số liên tiếp (bỏ qua dấu khoảng trắng hoặc gạch ngang)
      const longDigitsMatch = FULL_CARD_INPUT_PATTERN.exec(trimmed);
      if (longDigitsMatch) {
        const full = longDigitsMatch[1].replace(/[ -]/g, '');
        detectedBin = full.slice(0, 6);
        detectedLast4 = full.slice(-4);
      }
    }
  }

  // Tìm expiry trong các segments nếu chưa có
  if (!detectedExpiry) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const m = seg.match(/^(0[1-9]|1[0-2])[\/-](\d{2}|\d{4})$/);
      if (m) {
        detectedExpiry = `${m[1]}/${m[2].slice(-2)}`;
        break;
      }
      // Dạng 2 token liền nhau: "12" "28" hoặc "12" "2028"
      if (/^(0[1-9]|1[0-2])$/.test(seg) && i + 1 < segments.length && /^(\d{2}|20\d{2})$/.test(segments[i + 1])) {
        detectedExpiry = `${seg}/${segments[i + 1].slice(-2)}`;
        break;
      }
    }
  }

  if (detectedBin && detectedLast4) {
    const binInfo = lookupBin(detectedBin);
    return {
      bin_6: detectedBin,
      card_last4: detectedLast4,
      expiry_month_year: detectedExpiry,
      bank_name: binInfo.bankName,
      card_type: binInfo.cardType,
      success: true,
      message: `Đã trích xuất BIN: ${detectedBin}, 4 số cuối: ${detectedLast4}`,
    };
  }

  return {
    success: false,
    message: 'Không nhận diện được cấu trúc số thẻ hợp lệ (cần ít nhất 6 số đầu và 4 số cuối)',
  };
}
