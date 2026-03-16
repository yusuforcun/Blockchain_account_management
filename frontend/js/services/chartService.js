const DEFAULT_SYMBOL = 'BTCTRY';

function buildFallback() {
  const min = 90000;
  const max = 95000;
  const steps = 24;
  const points = [];
  for (let i = 0; i < steps; i++) {
    const t = Math.floor(Date.now() / 1000) - (steps - i) * 3600;
    const v = min + (max - min) / 2 +
      Math.sin((i / (steps - 1)) * Math.PI * 2) * ((max - min) / 4);
    points.push({ time: t, value: v });
  }
  return { points, min, max };
}

export async function fetchMarketSeries(symbol = DEFAULT_SYMBOL) {
  try {
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=4h&limit=180`
    );
    if (!res.ok) return buildFallback();
    const data = await res.json();
    if (!Array.isArray(data) || data.length < 2) return buildFallback();

    const series = data.map((k) => ({
      time: Math.floor(k[0] / 1000),
      value: parseFloat(k[4]),
    }));
    const vals = series.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);

    return { points: series, min, max };
  } catch {
    return buildFallback();
  }
}

let chart;
let series;

export function ensureChart(container) {
  if (!window.LightweightCharts) return null;
  if (chart) return { chart, series };

  chart = window.LightweightCharts.createChart(container, {
    layout: {
      background: { type: 'solid', color: 'transparent' },
      textColor: '#9ca3af',
    },
    rightPriceScale: { borderVisible: false },
    timeScale: {
      borderVisible: false,
      timeVisible: true,
      secondsVisible: false,
    },
    grid: {
      vertLines: { color: 'rgba(148,163,184,0.1)' },
      horzLines: { color: 'rgba(148,163,184,0.1)' },
    },
    handleScroll: false,
    handleScale: false,
  });

  series = chart.addAreaSeries({
    topColor: 'rgba(250, 204, 21, 0.4)',
    bottomColor: 'rgba(17, 24, 39, 0)',
    lineColor: '#facc15',
    lineWidth: 2,
  });

  const resize = () => {
    chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
  };
  resize();
  window.addEventListener('resize', resize);

  return { chart, series };
}

export async function renderMarketChart(symbol, assetLabelEl) {
  const container = document.getElementById('chart');
  if (!container) return;

  const cs = ensureChart(container);
  if (!cs) return;

  const data = await fetchMarketSeries(symbol);
  if (!data || !data.points) return;

  cs.series.setData(data.points);

  const lastPoint = data.points[data.points.length - 1];
  const lastPrice = lastPoint?.value ?? null;

  let label = symbol;
  if (symbol.includes('BTCTRY')) label = 'BTC/TRY';
  else if (symbol.includes('ETHTRY')) label = 'ETH/TRY';
  else if (symbol.includes('MATICTRY')) label = 'MATIC/TRY';
  else if (symbol.includes('BNB')) label = 'BNB/TRY';

  if (assetLabelEl) {
    assetLabelEl.textContent = label;
  }

  // Grafikte tıklanan fiyatı input'a çekebilmek için crosshair fiyatını globalde sakla
  if (chart && series) {
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) return;
      const price = param.seriesPrices?.get(series);
      if (typeof price === 'number') {
        window.__chartCursorPrice = price;
      }
    });
  }

  return { lastPrice, label, points: data.points };
}
