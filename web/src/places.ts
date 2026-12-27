/** World regions for the Explore filter, keyed by MusicBrainz country codes. */
export type Region = { id: string; label: string; countries: readonly string[] }

export const REGIONS: readonly Region[] = [
  {
    id: 'europe',
    label: 'Europe',
    countries: [
      'AD', 'AL', 'AT', 'AX', 'BA', 'BE', 'BG', 'BY', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE',
      'ES', 'FI', 'FO', 'FR', 'GB', 'GG', 'GI', 'GR', 'HR', 'HU', 'IE', 'IM', 'IS', 'IT',
      'JE', 'LI', 'LT', 'LU', 'LV', 'MC', 'MD', 'ME', 'MK', 'MT', 'NL', 'NO', 'PL', 'PT',
      'RO', 'RS', 'RU', 'SE', 'SI', 'SK', 'SM', 'UA', 'VA', 'XK',
      // Historical / MusicBrainz-specific: Soviet Union, Yugoslavia, Czechoslovakia,
      // East Germany, "Europe".
      'SU', 'YU', 'CS', 'XC', 'XG', 'XE', 'SJ',
    ],
  },
  { id: 'north-america', label: 'North America', countries: ['US', 'CA', 'GL', 'BM'] },
  {
    id: 'latin-america',
    label: 'Latin America & Caribbean',
    countries: [
      'MX', 'AG', 'AI', 'AR', 'BB', 'BO', 'BR', 'BS', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC',
      'GF', 'GP', 'GT', 'GY', 'HN', 'HT', 'JM', 'KY', 'LC', 'MQ', 'NI', 'PA', 'PE', 'PR',
      'PY', 'SR', 'SV', 'TT', 'UY', 'VC', 'VE', 'VG', 'VI', 'AW', 'BL', 'BQ', 'BZ', 'CW', 'DM',
      'FK', 'GD', 'KN', 'MF', 'MS', 'SX', 'TC',
    ],
  },
  {
    id: 'asia',
    label: 'Asia',
    countries: [
      'AM', 'AZ', 'BD', 'BN', 'BT', 'CN', 'GE', 'HK', 'ID', 'IN', 'JP', 'KG', 'KH', 'KP',
      'KR', 'KZ', 'LA', 'LK', 'MM', 'MN', 'MO', 'MV', 'MY', 'NP', 'PH', 'PK', 'SG', 'TH',
      'TJ', 'TL', 'TM', 'TW', 'UZ', 'VN', 'AF',
    ],
  },
  {
    id: 'middle-east',
    label: 'Middle East & North Africa',
    countries: [
      'AE', 'BH', 'DZ', 'EG', 'EH', 'IL', 'IQ', 'IR', 'JO', 'KW', 'LB', 'LY', 'MA', 'OM',
      'PS', 'QA', 'SA', 'SD', 'SY', 'TN', 'TR', 'YE',
    ],
  },
  {
    id: 'africa',
    label: 'Sub-Saharan Africa',
    countries: [
      'AO', 'BF', 'BJ', 'BW', 'CD', 'CF', 'CG', 'CI', 'CM', 'CV', 'ET', 'GA', 'GH', 'GM',
      'GN', 'KE', 'LR', 'LS', 'MG', 'ML', 'MU', 'MW', 'MZ', 'NA', 'NE', 'NG', 'RE', 'RW',
      'SL', 'SN', 'SO', 'SS', 'SZ', 'TD', 'TG', 'TZ', 'UG', 'YT', 'ZA', 'ZM', 'ZW', 'BI', 'DJ',
      'ER', 'GQ', 'GW', 'KM', 'MR', 'SC', 'SH', 'ST',
    ],
  },
  {
    id: 'oceania',
    label: 'Oceania',
    countries: ['AU', 'NZ', 'CK', 'FJ', 'FM', 'GU', 'NC', 'PF', 'PG', 'VU', 'WS', 'TO', 'AS', 'KI', 'MH', 'MP',
      'NF', 'NR', 'NU', 'PW', 'SB', 'TK', 'TV', 'WF'],
  },
  // Worldwide (XW), Antarctica, Heard Island…: no single region.
  { id: 'international', label: 'International / other', countries: ['XW', 'AQ', 'HM'] },
]

export const UNKNOWN_REGION = 'unknown'

const REGION_BY_COUNTRY = new Map<string, string>(
  REGIONS.flatMap((region) => region.countries.map((code) => [code, region.id] as const)),
)

/** Region id for a country code; unmapped codes count as international. */
export function regionOf(country: string | undefined): string {
  if (!country) return UNKNOWN_REGION
  return REGION_BY_COUNTRY.get(country) ?? 'international'
}

const SPECIAL_NAMES: Record<string, string> = {
  SU: 'Soviet Union',
  YU: 'Yugoslavia',
  XC: 'Czechoslovakia',
  XG: 'East Germany',
  XE: 'Europe (multi-country)',
  XW: 'Worldwide',
  XK: 'Kosovo',
}

let displayNames: Intl.DisplayNames | null = null

export function countryName(code: string): string {
  if (SPECIAL_NAMES[code]) return SPECIAL_NAMES[code]
  try {
    displayNames ??= new Intl.DisplayNames(['en'], { type: 'region' })
    return displayNames.of(code) ?? code
  } catch {
    return code
  }
}

/** Flag emoji for ISO codes; empty for historical/special codes. */
export function countryFlag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code) || SPECIAL_NAMES[code] || code === 'AQ') return ''
  return String.fromCodePoint(...[...code].map((char) => 0x1f1e6 + char.charCodeAt(0) - 65))
}

/** Artist type groups (map_points "t"): g band, p solo, o orchestra/choir, v virtual. */
export const ARTIST_TYPES = [
  { id: 'g', label: 'Bands' },
  { id: 'p', label: 'Solo artists' },
  { id: 'o', label: 'Orchestras & choirs' },
  { id: 'v', label: 'Virtual & characters' },
  { id: 'other', label: 'Other / unknown' },
] as const

export function artistTypeOf(code: string | undefined): string {
  return code && ARTIST_TYPES.some((type) => type.id === code) ? code : 'other'
}

export const STATUSES = [
  { id: 'active', label: 'Active' },
  { id: 'ended', label: 'Ended', hint: 'Split up, or the artist has died' },
] as const
