from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import re
import subprocess

now = int(datetime.now(timezone.utc).timestamp()*1000)
origin='https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site'
requests = {
 'bybit':['https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=M&limit=3', None],
 'okx':['https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=1Mutc&limit=3', None],
 'bitfinex':['https://api-pub.bitfinex.com/v2/candles/trade:1M:tBTCUSD/hist?limit=3', None],
 'hyperliquid':['https://api.hyperliquid.xyz/info', {'type':'candleSnapshot','req':{'coin':'PURR/USDC','interval':'1M','startTime':now-100*86400000,'endTime':now}}],
 'mexc':['https://api.mexc.com/api/v3/klines?symbol=PEPEUSDT&interval=1M&limit=3',None],
}
def probe(entry):
 venue,(url,body)=entry
 extra=['-H','Content-Type: application/json','--data',json.dumps(body)] if body else []
 p=subprocess.run(['curl','--proto','=https','--max-time','12','-siS','-H','Origin: '+origin,*extra,url],capture_output=True,text=True)
 headers,_,payload=p.stdout.rpartition('\n\n')
 status=re.findall(r'^HTTP/\S+ (\d+)',headers,re.M)
 cors=re.findall(r'^access-control-allow-origin:\s*(\S+)',headers,re.M|re.I)
 return dict(venue=venue,url=url,body=body,http=status[-1] if status else None,cors=cors[-1] if cors else None,
      response=payload.strip()[:2500], error=p.stderr, at=datetime.now(timezone.utc).isoformat())
with ThreadPoolExecutor(max_workers=3) as pool:
 for result in pool.map(probe,requests.items()):
  print(json.dumps(result))
