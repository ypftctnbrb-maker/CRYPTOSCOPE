// Each entry requires two complete spot censuses and confirmed invalid
// symbols on every previously mapped pair. Recheck identity and OHLCV before
// removing an entry after a market reopens. See docs/evidence/issue-126.
export const spotChartExclusions = {
  'goldfish-gold': ['GGBRUSDT'],
  'marscat-token': ['MCATUSDT'],
  'dao-maker': ['DAOUSDT'],
  'rainbow-3-2': ['RNBWUSDT', 'RNBWUSDC'],
  farcana: ['FARUSDT'],
  rize: ['RIZEUSDT'],
};
