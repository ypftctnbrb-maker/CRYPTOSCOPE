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

export function mountMarketSphere(figure, logo, { referenceWaves = false, showTicker = true } = {}) {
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
    if (!image) {
      if (showTicker) logo.textContent = asset;
      return;
    }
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

  const fogCanvas = referenceWaves ? document.createElement('canvas') : null;
  const fogContext = fogCanvas?.getContext('2d');
  let fogFrame, fogTime, fogColor, fogAspect;
  function drawFogWaves(time) {
    if (!fogContext) return;
    const aspect = width / height;
    if (!fogFrame || Math.abs(time - fogTime) >= 1 / 30 || fogColor !== rgb || fogAspect !== aspect) {
      if (!fogFrame) {
        fogCanvas.width = 180;
        fogCanvas.height = 85;
        fogFrame = fogContext.createImageData(fogCanvas.width, fogCanvas.height);
      }
      fogTime = time;
      fogColor = rgb;
      fogAspect = aspect;
      const [red, green, blue] = rgb.split(',').map(Number);
      const phase = time * Math.PI * 2 / 3.6;
      for (let col = 0; col < fogFrame.width; col++) {
        const x = col / (fogFrame.width - 1);
        const horizontal = (x - .5) * aspect;
        const crossing = Math.exp(-(horizontal ** 2) / .115);
        const fan = Math.sin(x * Math.PI * 2 + .3) ** 2;
        const rightOpening = Math.exp(-((x - .77) ** 2) / .033);
        const streams = Array.from({ length: 7 }, (_, band) => ({
          center: .5 + (band - 3) * (.115 - .085 * crossing) +
            (.18 - .115 * crossing) * Math.sin(x * 7 - phase + band * 1.6) +
            .054 * (1 - .76 * crossing) * Math.sin(x * 14 + phase + band),
          spread: (.058 + .078 * fan + .042 * rightOpening +
            .034 * Math.sin(x * 5 + phase + band) ** 2) * (1 - .46 * crossing),
          gain: .55 + .45 * Math.sin(x * 11 - phase + band * 2) ** 2,
          ridge: .04 + .19 * Math.max(0, Math.sin(x * 9 + phase + band)) ** 2,
        }));
        for (let row = 0; row < fogFrame.height; row++) {
          const y = row / (fogFrame.height - 1);
          const vertical = y - .5;
          const radial = Math.hypot(horizontal, vertical) / Math.min(.44, aspect * .36);
          // Fade the current at the sphere boundary; keep its trajectory continuous behind it.
          const shellDepth = Math.max(0, 1 - radial * radial);
          const edge = Math.min(1, Math.max(0, (radial - .82) / .23));
          const outside = edge * edge * (3 - 2 * edge);
          let opacity = 0;
          for (const { center, spread, gain, ridge } of streams) {
            const distance = (y - center) / spread;
            const falloff = distance < 0 ? .64 : 1.25;
            opacity += gain * (.19 * Math.exp(-distance * distance * falloff) +
              .065 * Math.exp(-distance * distance * .23) +
              ridge * Math.exp(-((distance + .24) ** 2) * 15));
          }
          const drift = Math.sin(x * 8 - y * 8 + phase) + Math.sin(x * 15 + y * 6 - phase);
          const cloud = .5 + .24 * drift;
          const edgeFog = .12 * Math.abs(2 * vertical) ** 1.7;
          const ambient = (.13 + edgeFog + .13 * cloud ** 2) * (1 - .56 * shellDepth);
          const innerGlow = shellDepth * (.035 + .04 * cloud);
          const folds = .84 + .16 * Math.sin(x * 47 + y * 15 + drift - phase) ** 2;
          const density = ambient + innerGlow + opacity * folds * outside;
          const highlight = Math.min(.27, density * .32);
          const index = (row * fogFrame.width + col) * 4;
          fogFrame.data[index] = red + (255 - red) * highlight;
          fogFrame.data[index + 1] = green + (255 - green) * highlight;
          fogFrame.data[index + 2] = blue + (255 - blue) * highlight;
          fogFrame.data[index + 3] = Math.round(255 * .76 * (1 - Math.exp(-density)));
        }
      }
      fogContext.putImageData(fogFrame, 0, 0);
    }
    context.drawImage(fogCanvas, 0, 0, width, height);
  }

  function draw() {
    if (!context || !width || !height) return;
    context.clearRect(0, 0, width, height);
    const time = elapsed / 1000;
    if (!referenceWaves) waves(time, false);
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
    function paintParticles(front) {
      for (const p of points) {
        const x = cosine * p.x + sine * p.z;
        const z = cosine * p.z - sine * p.x;
        if (front !== undefined && (z >= 0) !== front) continue;
        const y = .96 * p.y + .28 * z;
        const scale = 1 + z * .13;
        const cx = width / 2 + x * radius * scale;
        const cy = height / 2 + y * radius * scale;
        const size = p.size * scale;
        const rim = referenceWaves && Math.hypot(x, y) > .82;
        context.fillStyle = 'rgba(' + rgb + (rim ? ',.88)' : z > .4 ? ',.68)' : z > -.15 ? ',.47)' : ',.26)');
        context.fillRect(cx, cy, size, size);
      }
    }
    if (referenceWaves) {
      paintParticles(false);
      drawFogWaves(time);
      paintParticles(true);
    } else {
      paintParticles();
    }
    if (!referenceWaves) waves(time, true);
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
