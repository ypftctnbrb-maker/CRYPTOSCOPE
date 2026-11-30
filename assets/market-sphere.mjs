// The scene projects 3D particles to Canvas 2D and has no WebGL or market-data dependency.
const logos = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana' };
const matches = {
  bybit: /^(BTC|ETH|SOL)(?:USDT|USDC|USD)$/,
  okx: /^(BTC|ETH|SOL)-(?:USDT|USDC|USD)(?:-SWAP)?$/,
  hyperliquid: /^(BTC|ETH|SOL)$/,
  bitfinex: /^(BTC|ETH|SOL)(?:USD|UST|F0:USTF0)$/,
  mexc: /^(BTC|ETH|SOL)_?USDT$/,
};

export function marketLogo(market) {
  if (!market) return null;
  const asset = matches[market.venue]?.exec?.(market.id)?.[1];
  return asset && market.base === asset ? logos[asset] : null;
}

function particles(count, shell) {
  let seed = 8291;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => {
    const y = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    // Interior points fill the disk. Concentrating every point on the skin produces a ring.
    const sample = random();
    const radius = shell && sample > .28 ? .86 + .13 * sample : .97 * Math.cbrt(sample);
    const horizontal = Math.sqrt(1 - y * y) * radius;
    return { x: Math.cos(angle) * horizontal, y: y * radius, z: Math.sin(angle) * horizontal,
      size: .45 + random() * .86 };
  });
}

export function mountMarketSphere(figure, logo, { referenceWaves = false } = {}) {
  const canvas = figure.querySelector('canvas');
  const context = canvas.getContext('2d', { alpha: true });
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, points = [], frame = null, visible = true, pageActive = true;
  let elapsed = 0, previous;

  function select(market) {
    const asset = market?.base || market?.id || '';
    const image = marketLogo(market);
    if (logo.dataset.asset === asset && logo.dataset.logo === (image ?? '')) return;
    logo.dataset.asset = asset;
    logo.dataset.logo = image ?? '';
    logo.replaceChildren();
    if (!image) { logo.textContent = asset; return; }
    const element = document.createElement('img');
    element.src = './assets/market-logos/' + image + '.svg';
    element.alt = '';
    element.addEventListener('error', () => element.remove(), { once: true });
    logo.append(element);
  }

  let rgb = '184,216,188';
  function waves(time, front) {
    const span = width / 24;
    const layerCount = front ? 3 : 5;
    for (let layer = 0; layer < layerCount; layer++) {
      const pathY = x => height * (.49 + layer * .031 + (front ? .07 : -.13)) +
        Math.sin(x / width * 6.6 + time * .60 + layer * .38) * height * (.09 + layer * .012) +
        Math.cos(x / width * 3.9 - time * .4) * height * .06;
      context.beginPath();
      for (let x = -2 * span; x <= width + 2 * span; x += span) context.lineTo(x, pathY(x));
      context.strokeStyle = front ? 'rgba(' + rgb + ',.012)' : 'rgba(' + rgb + ',.016)';
      for (const softness of [1.5, 1.14, .81, .48]) {
        context.lineWidth = height * (.17 - layer * .017) * softness;
        context.stroke();
      }
      for (let index = 0; index < 96; index++) {
        const x = ((index * 91.37 + layer * 53.1 + time * (front ? 11 : 7)) % width);
        const jitter = Math.sin((index + 1) * 127.1 + layer * 311.7) * 43758.5453;
        const y = pathY(x) + (jitter - Math.floor(jitter) - .5) * height * .19;
        context.fillStyle = 'rgba(' + rgb + (index % 9 ? ',.15)' : ',.28)');
        context.fillRect(x, y, index % 9 ? 1 : 1.8, 1);
      }
    }
  }

  function ribbons(time, front) {
    const phase = time / 3.6 * Math.PI * 2;
    const bandCount = front ? 2 : 3;
    for (let band = 0; band < bandCount; band++) {
      const center = (front ? .47 : .27) + band * .15;
      const light = context.createLinearGradient(0, 0, width, 0);
      const opacity = front ? .12 : .19;
      for (const [position, intensity] of [[0, .35], [.22, 1], [.43, .42], [.56, .29], [.77, 1], [1, .46]]) {
        light.addColorStop(position, 'rgba(' + rgb + ',' + opacity * intensity + ')');
      }
      for (let filament = -4; filament <= 4; filament++) {
        context.beginPath();
        for (let step = 0; step <= 64; step++) {
          const u = step / 64;
          const leftFan = Math.exp(-((u - .16) ** 2) / .026);
          const rightFan = Math.exp(-((u - .76) ** 2) / .024);
          // Long crests drift left to right. All strands share the same
          // centerline, so the ribbon opens and closes without twisting.
          const crest = Math.sin(u * Math.PI * 3.2 - phase + band * .65) * .11;
          const swell = Math.sin(u * Math.PI * 1.6 + band * .7) * .08;
          const spread = .012 + leftFan * .046 + rightFan * .069;
          const y = height * (center + crest + swell + filament / 4 * spread);
          if (step === 0) context.moveTo(0, y);
          else context.lineTo(u * width, y);
        }
        context.strokeStyle = light;
        context.globalAlpha = 1 - Math.abs(filament) / 5;
        context.lineWidth = Math.max(1, height * .016);
        context.stroke();
      }
      context.globalAlpha = 1;
    }
  }

  function draw() {
    if (!context || !width || !height) return;
    context.clearRect(0, 0, width, height);
    const time = elapsed / 1000;
    const paintWaves = referenceWaves ? ribbons : waves;
    paintWaves(time, false);
    const angle = time * .26;
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    const radius = Math.min(height * .44, width * .36);
    if (referenceWaves) {
      const glow = context.createRadialGradient(width / 2, height / 2, radius * .68,
        width / 2, height / 2, radius * 1.12);
      glow.addColorStop(0, 'rgba(' + rgb + ',0)');
      glow.addColorStop(.65, 'rgba(' + rgb + ',.10)');
      glow.addColorStop(.74, 'rgba(' + rgb + ',.18)');
      glow.addColorStop(1, 'rgba(' + rgb + ',0)');
      context.fillStyle = glow;
      context.fillRect(width / 2 - radius * 1.12, height / 2 - radius * 1.12,
        radius * 2.24, radius * 2.24);
    }
    for (const p of points) {
      const x = cosine * p.x + sine * p.z;
      const z = cosine * p.z - sine * p.x;
      const y = .96 * p.y + .28 * z;
      const scale = 1 + z * .13;
      const cx = width / 2 + x * radius * scale;
      const cy = height / 2 + y * radius * scale;
      const size = p.size * scale;
      const rim = referenceWaves && Math.hypot(x, y) > .82;
      context.fillStyle = 'rgba(' + rgb + (rim ? ',.88)' : z > .4 ? ',.68)' : z > -.15 ? ',.47)' : ',.26)');
      context.fillRect(cx, cy, size, size);
    }
    paintWaves(time, true);
  }

  function tick(now) {
    frame = null;
    if (previous !== undefined) elapsed += Math.min(now - previous, 50);
    previous = now;
    draw();
    update();
  }

  function update() {
    const active = Boolean(context && width && visible && pageActive && !document.hidden && !motion.matches);
    if (active && frame === null) frame = requestAnimationFrame(tick);
    if (!active && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
      previous = undefined;
    }
  }

  function resize() {
    width = figure.clientWidth;
    height = figure.clientHeight;
    if (!width || !height || !context) return;
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    points = particles(width < 500 ? 950 : 2250, referenceWaves);
    draw();
    update();
  }

  select();
  function recolor() {
    rgb = getComputedStyle(figure).getPropertyValue('--sphere-rgb').trim() || '184,216,188';
    draw();
  }
  recolor();
  window.addEventListener('cryptoscope-theme', recolor);
  if (!context) return { select };
  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(figure);
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  });
  viewObserver.observe(figure);
  resize();
  motion.addEventListener('change', () => { draw(); update(); });
  document.addEventListener('visibilitychange', update);
  window.addEventListener('pagehide', () => { pageActive = false; update(); });
  window.addEventListener('pageshow', () => { pageActive = true; update(); });
  return { select, animated: true };
}
