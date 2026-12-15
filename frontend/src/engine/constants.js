// Shared vocabulary for the engine and UI.

export const SECTORS = [
  'Technology',
  'Communication',
  'Health Care',
  'Financials',
  'Consumer Discretionary',
  'Consumer Staples',
  'Industrials & Materials',
  'Energy',
  'Utilities',
  'Real Estate',
];

export const VALUE_SCREENS = [
  { id: 'tobacco', label: 'Tobacco' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'fossil', label: 'Fossil fuels' },
  { id: 'gambling', label: 'Gambling' },
  { id: 'alcohol', label: 'Alcohol' },
];

// Risk presets fill in the limits. All percentages are fractions.
export const RISK_PRESETS = {
  conservative: { maxStock: 0.1, maxSector: 0.25, maxBeta: 0.85, minYield: 0.02, cashReserve: 0.1 },
  moderate: { maxStock: 0.15, maxSector: 0.3, maxBeta: 1.05, minYield: 0.01, cashReserve: 0.05 },
  aggressive: { maxStock: 0.25, maxSector: 0.4, maxBeta: 1.4, minYield: 0, cashReserve: 0.02 },
};

export const SCENARIOS = ['bear', 'base', 'bull'];

export const DEFAULT_SCENARIOS = {
  bear: { label: 'Bear', market: -0.15, prob: 0.25 },
  base: { label: 'Base', market: 0.07, prob: 0.5 },
  bull: { label: 'Bull', market: 0.2, prob: 0.25 },
};

// Decide step: the three candidate portfolios differ only in the beta cap.
export const STYLE_BETAS = { aggressive: 1.4, balanced: 1.0, defensive: 0.7 };

export const SIZE_OPTIONS = [
  { id: 'any', label: 'Any size' },
  { id: 'mega', label: 'Mega (over $200B)' },
  { id: 'large', label: 'Large ($10B–$200B)' },
  { id: 'mid', label: 'Mid & smaller (under $10B)' },
];

export const HORIZONS = [
  { id: 'short', label: 'Under 1 year' },
  { id: 'medium', label: '1–3 years' },
  { id: 'long', label: '3+ years' },
];

export function defaultProfile() {
  return {
    clubName: '',
    goal: 'balanced',
    risk: 'moderate',
    horizon: 'medium',
    size: 'any',
    sectors: SECTORS.slice(),
    screens: [],
    avoid: [],
    consider: [],
    budget: 10000,
    outlook: 'base',
    ...RISK_PRESETS.moderate,
    minHoldings: 0,
    minHoldingWeight: 0.03,
  };
}

export function sizeMatches(size, marketCap) {
  if (size === 'any' || !Number.isFinite(marketCap)) return true;
  if (size === 'mega') return marketCap >= 200e9;
  if (size === 'large') return marketCap >= 10e9 && marketCap < 200e9;
  if (size === 'mid') return marketCap < 10e9;
  return true;
}
