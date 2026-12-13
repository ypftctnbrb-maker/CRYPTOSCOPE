'use strict';

const { chromium } = require('playwright');

const launch = chromium.launch.bind(chromium);
chromium.launch = (options = {}) => launch({
  ...options,
  executablePath: process.env.CHROME_BIN,
  args: [...(options.args ?? []), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]',
    '--disable-background-networking'],
});

const fetchLocal = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw Error('External fetch is disabled in offline browser tests');
  }
  return fetchLocal(input, options);
};
