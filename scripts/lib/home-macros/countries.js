/**
 * The ten largest economies by nominal GDP, in rank order (IMF WEO ranking: US, China, Germany, Japan, India,
 * UK, France, Italy, Canada, Brazil). `bisArea` is the BIS policy-rate series that applies to the country:
 * Germany, France and Italy have no policy rate of their own, the ECB sets one for the euro area (XM), and the
 * BIS country series for DE/FR/IT ended in 1998.
 */
const EURO_NOTE = 'Euro area policy rate, set by the ECB (the country has no policy rate of its own).';

const country = (code, iso3, name, bisArea, policyNote = null) => Object.freeze({ code, iso3, name, bisArea, policyNote });

export const COUNTRIES = Object.freeze([
  country('US', 'USA', 'United States', 'US'),
  country('CN', 'CHN', 'China', 'CN'),
  country('DE', 'DEU', 'Germany', 'XM', EURO_NOTE),
  country('JP', 'JPN', 'Japan', 'JP'),
  country('IN', 'IND', 'India', 'IN'),
  country('GB', 'GBR', 'United Kingdom', 'GB'),
  country('FR', 'FRA', 'France', 'XM', EURO_NOTE),
  country('IT', 'ITA', 'Italy', 'XM', EURO_NOTE),
  country('CA', 'CAN', 'Canada', 'CA'),
  country('BR', 'BRA', 'Brazil', 'BR'),
]);
