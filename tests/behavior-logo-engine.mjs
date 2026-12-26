import assert from 'node:assert/strict';
import { resolveLogo } from '../assets/logo-resolver.mjs';
import { createLogoEngine } from '../assets/logo-engine.mjs';
const coin = { venue:'okx',type:'spot',id:'XRP-USDT',base:'XRP' };
assert.equal(resolveLogo({market:coin}).id,'xrp-xrp');
assert.equal(resolveLogo({market:coin}).emblem,'xrp-xrp-emblem.svg');
assert.equal(resolveLogo({market:{...coin,id:'XRP-UNKNOWN'}}),null);
assert.equal(resolveLogo({market:coin,network:'ethereum',contract:'0x123'}),null);
const styles = new Map();
const host = {
  dataset: {}, children: [],
  ownerDocument: { createElement: () => ({ style: { setProperty: (key, value) => styles.set(key, value) },
    append(image) { this.image = image; } }) },
  replaceChildren(...children) { this.children = children; this.textContent = ''; },
  removeAttribute() { delete this.dataset.logoState; },
};
const status={textContent:''};
const pending=new Map();
const show=createLogoEngine(host,status,entry=>new Promise((resolve,reject)=>pending.set(entry.id,{resolve,reject})));
const first=show(resolveLogo({canonicalId:'xrp-xrp'}),'XRP');
assert.equal(host.textContent, 'XRP');
assert.equal(host.dataset.logoState, 'loading');
assert.equal(status.textContent, '');
const second=show(resolveLogo({canonicalId:'atom-cosmos'}),'ATOM');
assert.equal(host.textContent, 'ATOM');
pending.get('atom-cosmos').resolve({cloneNode:()=>({})});
await second;
pending.get('xrp-xrp').resolve({cloneNode:()=>({})});
await first;
assert.equal(host.dataset.logo,'atom-cosmos');
assert.equal(host.dataset.logoState,undefined);
assert.equal(host.children.length,1);
assert.equal(host.children[0].className, 'sphere-emblem');
assert.equal(host.textContent, '');
assert.match(styles.get('--coin-emblem') ?? '', /atom-cosmos-emblem\.svg/);
const third=show(resolveLogo({canonicalId:'dgb-digibyte'}),'DGB');
assert.equal(host.textContent, 'DGB');
assert.equal(status.textContent, '');
pending.get('dgb-digibyte').reject(new Error());
await third;
assert.equal(host.dataset.logo,'');
assert.equal(host.dataset.logoState,'unavailable');
assert.match(status.textContent,/DGB/);
assert.equal(host.textContent, 'DGB');
assert.equal(host.children.length, 0);
await show(resolveLogo({ canonicalId: 'canton-network' }), 'CC');
assert.equal(host.textContent, 'CC');
assert.equal(pending.has('canton-network'), false);
await show({ emblem: 'https://example.com/token-emblem.svg', license: 'CC0-1.0' }, 'TOKEN');
assert.equal(host.textContent, 'TOKEN');
await show(null,null);
assert.equal(status.textContent,'');
console.log('Logo identity, race and fallback PASS');
// Owner sphere contains artwork only, including while the image is pending
// or absent. The ticker is kept as selection metadata, not a text node.
const onlyLogo=createLogoEngine(host,status,entry=>new Promise((resolve,reject)=>pending.set(entry.id,{resolve,reject})),{showTicker:false});
const loading=onlyLogo(resolveLogo({canonicalId:'xrp-xrp'}),'XRP');
assert.equal(host.textContent,'');
assert.equal(host.dataset.asset,'XRP');
assert.equal(host.dataset.logoState,'loading');
pending.get('xrp-xrp').resolve({cloneNode:()=>({})});
await loading;
assert.equal(host.children[0].className,'sphere-emblem');
assert.equal(host.textContent,'');
await onlyLogo(null,'HYPE');
assert.equal(host.textContent,'');
assert.equal(host.children.length,0);
assert.equal(host.dataset.logoState,'unavailable');
console.log('Artwork-only owner sphere PASS');
