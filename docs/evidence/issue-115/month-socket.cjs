const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/';
    await page.route(origin, route => route.fulfill({ contentType: 'text/html', body: '<title>Month socket probe</title>' }));
    await page.goto(origin);
    const data = await page.evaluate(async () => {
      const samples = [
        ['Bybit', 'wss://stream.bybit.com/v5/public/spot', { op:'subscribe', args:['kline.M.BTCUSDT'] }],
        ['OKX', 'wss://ws.okx.com/ws/v5/business', { op:'subscribe', args:[{channel:'candle1Mutc',instId:'BTC-USDT'}] }],
        ['Bitfinex', 'wss://api-pub.bitfinex.com/ws/2', { event:'subscribe',channel:'candles',key:'trade:1M:tBTCUSD' }],
        ['Hyperliquid', 'wss://api.hyperliquid.xyz/ws', {method:'subscribe',subscription:{type:'candle',coin:'PURR/USDC',interval:'1d'}}],
        ['MEXC', 'wss://wbs-api.mexc.com/ws', {method:'SUBSCRIPTION',params:['spot@public.kline.v3.api.pb@PEPEUSDT@Month1']}],
      ];
      return Promise.all(samples.map(([venue, url, subscription]) => new Promise(resolve => {
        const ws = new WebSocket(url);
        ws.binaryType='arraybuffer';
        const frames=[];
        const finish = () => { ws.close(); resolve({venue,url,subscription,frames}); };
        setTimeout(finish,12000);
        ws.onopen=()=>ws.send(JSON.stringify(subscription));
        ws.onmessage=({data})=>{
          if (typeof data !== 'string') {
            frames.push({binary:data.byteLength});
            finish();
            return;
          }
          const packet=JSON.parse(data);
          frames.push(data.slice(0,560));
          if (packet.topic || packet.data && packet.channel !== 'subscriptionResponse' || Array.isArray(packet)) finish();
        };
        ws.onerror=()=>{frames.push('error');finish();};
      })));
    });
    for (const row of data) console.log(JSON.stringify(row));
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
