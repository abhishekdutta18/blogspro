/**
 * Holidays and early closes per exchange for the trading calendar (exchange-calendar.js), weekday closures only.
 * NSE is not here: its list comes from market-holidays.js. Next year's lists are typed in once an exchange
 * publishes them; staleEventLists (event-calendar.js) alerts a month before CALENDAR_YEARS runs out.
 *
 * 2027 sources, read on 30 Dec 2026:
 *   NYSE  nyse.com/markets/hours-calendars            LSE   londonstockexchange.com business days
 *   JPX   jpx.co.jp market holidays                   ASX   asx.com.au ASX Trade calendar
 *   TWSE  twse.com.tw holiday schedule                SSE   sse.com.cn notice of 23 Dec 2026
 *   HKEX  gov.hk general holidays 2027 (HKEX closes on each), half days from circular CT/077/26
 *   KRX   no 2027 list published yet: Korea's 2027 public holidays plus KRX's 31 Dec closure. Recheck when it is.
 * KRX, SSE, TWSE and ASX were added on 30 Dec 2026, so their 2026 entries cover December only.
 */

/** Years the lists below cover. */
export const CALENDAR_YEARS = Object.freeze([2026, 2027]);

export const NYSE_HOLIDAYS = Object.freeze({
  '2026-01-01': "New Year's Day", '2026-01-19': 'Martin Luther King Jr. Day', '2026-02-16': "Washington's Birthday",
  '2026-04-03': 'Good Friday', '2026-05-25': 'Memorial Day', '2026-06-19': 'Juneteenth',
  '2026-07-03': 'Independence Day (observed)', '2026-09-07': 'Labor Day', '2026-11-26': 'Thanksgiving Day',
  '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day", '2027-01-18': 'Martin Luther King Jr. Day', '2027-02-15': "Washington's Birthday",
  '2027-03-26': 'Good Friday', '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observed)',
  '2027-07-05': 'Independence Day (observed)', '2027-09-06': 'Labor Day', '2027-11-25': 'Thanksgiving Day',
  '2027-12-24': 'Christmas Day (observed)',
});
export const NYSE_EARLY_CLOSES = Object.freeze({ '2026-11-27': '13:00', '2026-12-24': '13:00', '2027-11-26': '13:00' });
export const CBOE_RATES_EARLY_CLOSES = Object.freeze({ '2026-11-27': '12:00', '2026-12-24': '12:00', '2027-11-26': '12:00' });

export const LSE_HOLIDAYS = Object.freeze({
  '2026-01-01': "New Year's Day", '2026-04-03': 'Good Friday', '2026-04-06': 'Easter Monday',
  '2026-05-04': 'Early May bank holiday', '2026-05-25': 'Spring bank holiday', '2026-08-31': 'Summer bank holiday',
  '2026-12-25': 'Christmas Day', '2026-12-28': 'Boxing Day (substitute day)',
  '2027-01-01': "New Year's Day", '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Monday',
  '2027-05-03': 'Early May bank holiday', '2027-05-31': 'Spring bank holiday', '2027-08-30': 'Summer bank holiday',
  '2027-12-27': 'Christmas Day (substitute day)', '2027-12-28': 'Boxing Day (substitute day)',
});
export const LSE_EARLY_CLOSES = Object.freeze({
  '2026-12-24': '12:30', '2026-12-31': '12:30', '2027-12-24': '12:30', '2027-12-31': '12:30',
});

export const JPX_HOLIDAYS = Object.freeze({
  '2026-01-01': "New Year's Day", '2026-01-02': 'New Year holiday', '2026-01-12': 'Coming of Age Day',
  '2026-02-11': 'National Foundation Day', '2026-02-23': "Emperor's Birthday", '2026-03-20': 'Vernal Equinox Day',
  '2026-04-29': 'Showa Day', '2026-05-04': 'Greenery Day', '2026-05-05': "Children's Day",
  '2026-05-06': 'Constitution Memorial Day (substitute)', '2026-07-20': 'Marine Day', '2026-08-11': 'Mountain Day',
  '2026-09-21': 'Respect for the Aged Day', '2026-09-22': "Citizens' holiday", '2026-09-23': 'Autumnal Equinox Day',
  '2026-10-12': 'Sports Day', '2026-11-03': 'Culture Day', '2026-11-23': 'Labour Thanksgiving Day',
  '2026-12-31': 'Year-end holiday',
  '2027-01-01': "New Year's Day", '2027-01-11': 'Coming of Age Day', '2027-02-11': 'National Foundation Day',
  '2027-02-23': "Emperor's Birthday", '2027-03-22': 'Vernal Equinox Day (observed)', '2027-04-29': 'Showa Day',
  '2027-05-03': 'Constitution Memorial Day', '2027-05-04': 'Greenery Day', '2027-05-05': "Children's Day",
  '2027-07-19': 'Marine Day', '2027-08-11': 'Mountain Day', '2027-09-20': 'Respect for the Aged Day',
  '2027-09-23': 'Autumnal Equinox Day', '2027-10-11': 'Sports Day', '2027-11-03': 'Culture Day',
  '2027-11-23': 'Labour Thanksgiving Day', '2027-12-31': 'Year-end holiday',
});

export const HKEX_HOLIDAYS = Object.freeze({
  '2026-01-01': 'New Year', '2026-02-17': 'Lunar New Year', '2026-02-18': 'Lunar New Year (second day)',
  '2026-02-19': 'Lunar New Year (third day)', '2026-04-03': 'Good Friday', '2026-04-06': 'Ching Ming Festival (observed)',
  '2026-04-07': 'Easter Monday (observed)', '2026-05-01': 'Labour Day', '2026-05-25': "Buddha's Birthday (observed)",
  '2026-06-19': 'Tuen Ng Festival', '2026-07-01': 'HKSAR Establishment Day', '2026-10-01': 'National Day',
  '2026-10-19': 'Chung Yeung Festival (observed)', '2026-12-25': 'Christmas Day',
  '2027-01-01': 'New Year', '2027-02-08': 'Lunar New Year (third day)', '2027-02-09': 'Lunar New Year (fourth day)',
  '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Monday', '2027-04-05': 'Ching Ming Festival',
  '2027-05-13': "Buddha's Birthday", '2027-06-09': 'Tuen Ng Festival', '2027-07-01': 'HKSAR Establishment Day',
  '2027-09-16': 'the day after the Mid-Autumn Festival', '2027-10-01': 'National Day', '2027-10-08': 'Chung Yeung Festival',
  '2027-12-27': 'the first weekday after Christmas Day',
});
export const HKEX_EARLY_CLOSES = Object.freeze({
  '2026-12-24': '12:00', '2026-12-31': '12:00', '2027-02-05': '12:00', '2027-12-24': '12:00', '2027-12-31': '12:00',
});

export const KRX_HOLIDAYS = Object.freeze({
  '2026-12-25': 'Christmas Day', '2026-12-31': 'Year-end closing',
  '2027-01-01': "New Year's Day", '2027-02-08': 'Seollal', '2027-02-09': 'Seollal (substitute day)',
  '2027-03-01': 'Independence Movement Day', '2027-05-03': 'Labour Day (substitute day)', '2027-05-05': "Children's Day",
  '2027-05-13': "Buddha's Birthday", '2027-07-19': 'Constitution Day (substitute day)',
  '2027-08-16': 'Liberation Day (substitute day)', '2027-09-14': 'Chuseok', '2027-09-15': 'Chuseok', '2027-09-16': 'Chuseok',
  '2027-10-04': 'National Foundation Day (substitute day)', '2027-10-11': 'Hangeul Day (substitute day)',
  '2027-12-27': 'Christmas Day (substitute day)', '2027-12-31': 'Year-end closing',
});

export const SSE_HOLIDAYS = Object.freeze({
  '2027-01-01': "New Year's Day", '2027-02-05': 'Spring Festival', '2027-02-08': 'Spring Festival',
  '2027-02-09': 'Spring Festival', '2027-02-10': 'Spring Festival', '2027-02-11': 'Spring Festival',
  '2027-02-12': 'Spring Festival', '2027-04-05': 'Qingming Festival', '2027-05-03': 'Labour Day', '2027-05-04': 'Labour Day',
  '2027-05-05': 'Labour Day', '2027-06-09': 'Dragon Boat Festival', '2027-09-15': 'Mid-Autumn Festival',
  '2027-10-01': 'National Day', '2027-10-04': 'National Day', '2027-10-05': 'National Day', '2027-10-06': 'National Day',
  '2027-10-07': 'National Day',
});

export const TWSE_HOLIDAYS = Object.freeze({
  '2026-12-25': 'Constitution Day',
  '2027-01-01': 'New Year', '2027-02-02': 'Lunar New Year (settlement only)', '2027-02-03': 'Lunar New Year (settlement only)',
  '2027-02-04': 'Lunar New Year', '2027-02-05': 'Lunar New Year', '2027-02-08': 'Lunar New Year', '2027-02-09': 'Lunar New Year',
  '2027-02-10': 'Lunar New Year', '2027-03-01': 'Peace Memorial Day (observed)', '2027-04-05': 'Tomb Sweeping Day',
  '2027-04-06': "Children's Day (observed)", '2027-04-30': 'Labour Day (observed)', '2027-06-09': 'Dragon Boat Festival',
  '2027-09-15': 'Mid-Autumn Festival', '2027-09-28': "Teachers' Day", '2027-10-11': 'National Day (observed)',
  '2027-10-25': 'Taiwan Restoration Day', '2027-12-24': 'Constitution Day (observed)', '2027-12-31': 'New Year (observed)',
});

// ANZAC Day falls on a Sunday in 2027 and the ASX trades on the substitute Monday, 26 April.
export const ASX_HOLIDAYS = Object.freeze({
  '2026-12-25': 'Christmas Day', '2026-12-28': 'Boxing Day (substitute day)',
  '2027-01-01': "New Year's Day", '2027-01-26': 'Australia Day', '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Monday',
  '2027-06-14': "King's Birthday", '2027-12-27': 'Christmas Day (substitute day)', '2027-12-28': 'Boxing Day (substitute day)',
});
export const ASX_EARLY_CLOSES = Object.freeze({
  '2026-12-24': '14:10', '2026-12-31': '14:10', '2027-12-24': '14:10', '2027-12-31': '14:10',
});
