const aliases = new Map([
  ['xrp-xrp', 'ripple'], ['apt-aptos', 'aptos'], ['atom-cosmos', 'cosmos'],
  ['dgb-digibyte', 'digibyte'], ['hive-hive', 'hive'],
]);

export const valuationId = canonicalId => aliases.get(canonicalId) ?? canonicalId;
