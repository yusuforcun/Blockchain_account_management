/**
 * frontend/js/app.js
 * Main app - wallet, assets and chart integration
 */

import {
  connect,
  getAddress,
  getChainId,
  truncateAddress,
  hasProvider,
  onAccountsChanged,
  onChainChanged,
} from '../../blockchain/wallet.js';
import { CHAIN_NAMES, NATIVE_SYMBOLS, SAFE_EXECUTION_ADDRESSES } from '../../blockchain/config.js';
import { getTransactions } from '../../blockchain/api.js';
import {
  SUPPORTED_ASSET_CHAIN_IDS,
  fetchChainAssetsForUi,
  mapTokenToMarket,
  pickDefaultSymbolForChart,
} from './services/assetService.js';
import { renderMarketChart } from './services/chartService.js';
import { fetchChartComment, fetchSentimentComment } from './groqClient.js';

// DOM
const walletBtn = document.getElementById('walletConnectBtn');
const walletText = walletBtn?.querySelector('.wallet-btn__text');
const walletDataSection = document.getElementById('walletDataSection');
const networkBadge = document.getElementById('networkBadge');
const assetsContent = document.getElementById('assetsContent');
const transactionsContent = document.getElementById('transactionsContent');
const portfolioShares = document.querySelector('.cloud-portfolio .shares');
const portfolioValue = document.querySelector('.cloud-portfolio .value');
const chartTabs = document.querySelectorAll('.chart-tab');
const assetNetworkSelect = document.getElementById('assetNetworkSelect');
const liveBtcEl = document.getElementById('liveBtcValue');
const liveBtcLabelEl = document.getElementById('liveBtcLabel');
const liveNftRow = document.getElementById('liveNftRow');
const liveNftLabelEl = document.getElementById('liveNftLabel');
const liveNftValueEl = document.getElementById('liveNftValue');
const howItWorksBtn = document.getElementById('howItWorksBtn');
const howItWorksModal = document.getElementById('howItWorksModal');
const howItWorksCloseBtn = document.getElementById('howItWorksCloseBtn');

function configureBottomTabs(rows, chainId, nativeSymbol) {
  if (!chartTabs || !chartTabs.length) return;
  const tabs = Array.from(chartTabs);
  const [left, center, right] = tabs;

  const setTab = (el, symbol) => {
    if (!el) return;
    if (!symbol) {
      el.dataset.assetSymbol = '';
      el.classList.add('chart-tab--disabled');
      el.textContent = el.classList.contains('asset-current') ? '' : el.textContent;
      return;
    }
    el.dataset.assetSymbol = symbol.toUpperCase();
    el.classList.remove('chart-tab--disabled');
    el.textContent = symbol.toUpperCase();
  };

  const assets = (rows || []).filter((r) => !r.isNft);
  const nativeSym = (nativeSymbol || 'ETH').toUpperCase();

  if (!assets.length) {
    setTab(left, null);
    setTab(right, null);
    setTab(center, nativeSym);
    selectedAssetSymbol = nativeSym;
    highlightAssetTab(nativeSym);
    return;
  }

  if (assets.length === 1) {
    const s0 = (assets[0].symbol || nativeSym).toUpperCase();
    setTab(left, null);
    setTab(right, null);
    setTab(center, s0);
    selectedAssetSymbol = s0;
    highlightAssetTab(s0);
    return;
  }

  const s0 = (assets[0].symbol || nativeSym).toUpperCase();
  const s1 = (assets[1]?.symbol || '').toUpperCase();
  const s2 = (assets[2]?.symbol || '').toUpperCase();

  setTab(left, s0);
  setTab(center, s1 || s0);
  setTab(right, s2 || null);

  selectedAssetSymbol = s0;
  highlightAssetTab(s0);
}

// State
let currentAssetChainId = null;
let lastAddress = null;
let selectedAssetSymbol = null;
let tickerBasePrice = null;
let tickerCurrentPrice = null;
let tickerIntervalId = null;
let currentNftRow = null;
let lastChartPrice = null;
let currentAvailableBalance = 0;
let lastTxSummary = { inCount: 0, outCount: 0 };
const LOCAL_TXS_KEY = 'local_tx_history_v1';

function readLocalTxs() {
  try {
    const raw = localStorage.getItem(LOCAL_TXS_KEY);
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeLocalTxs(list) {
  try {
    localStorage.setItem(LOCAL_TXS_KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    // ignore localStorage failures
  }
}

function saveLocalTx(entry) {
  if (!entry?.hash) return;
  const current = readLocalTxs();
  const next = [entry, ...current.filter((t) => t.hash !== entry.hash)];
  writeLocalTxs(next);
}

function getLocalTxsForAddress(address, chainId) {
  const addr = String(address || '').toLowerCase();
  const id = Number(chainId);
  return readLocalTxs().filter(
    (t) => String(t.address || '').toLowerCase() === addr && Number(t.chainId) === id
  );
}

function getLocalTxsForAddressAnyChain(address) {
  const addr = String(address || '').toLowerCase();
  return readLocalTxs().filter((t) => String(t.address || '').toLowerCase() === addr);
}

function mergeTransactions(remoteTxs, localTxs, limit = 10) {
  const map = new Map();
  [...localTxs, ...remoteTxs].forEach((tx, idx) => {
    const key = tx.hash || `${tx.time || ''}-${tx.value || ''}-${idx}`;
    if (!map.has(key)) map.set(key, tx);
  });
  return Array.from(map.values())
    .sort((a, b) => parseInt(b.time || '0', 10) - parseInt(a.time || '0', 10))
    .slice(0, limit);
}

function updateLiveValue(el, newVal, oldVal) {
  if (!el || !Number.isFinite(newVal)) return;
  const formatted = newVal.toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  el.textContent = formatted;

  if (!Number.isFinite(oldVal)) return;
  const diff = newVal - oldVal;
  const up = diff > 0;
  const down = diff < 0;
  el.classList.remove('live-ticker__value--up', 'live-ticker__value--down');
  if (up) el.classList.add('live-ticker__value--up');
  if (down) el.classList.add('live-ticker__value--down');
  setTimeout(() => {
    el.classList.remove('live-ticker__value--up', 'live-ticker__value--down');
  }, 250);
}

function applyTickerFromChart(lastPrice, label) {
  if (!liveBtcEl || !liveBtcLabelEl) return;
  if (!Number.isFinite(lastPrice)) return;

  lastChartPrice = lastPrice;
  liveBtcLabelEl.textContent = label || '';
  tickerBasePrice = lastPrice;
  tickerCurrentPrice = lastPrice;
  updateLiveValue(liveBtcEl, lastPrice, NaN);

  // If there is an NFT row, only show count (not price)
  if (liveNftRow && liveNftLabelEl && liveNftValueEl && currentNftRow) {
    const count = parseFloat(currentNftRow.balance || '0');
    if (Number.isFinite(count) && count > 0) {
      liveNftRow.style.display = 'flex';
      liveNftLabelEl.textContent = `${currentNftRow.symbol || 'NFT'}`;
      liveNftValueEl.textContent = `${count} NFT`;
    } else {
      liveNftRow.style.display = 'none';
    }
  } else if (liveNftRow) {
    liveNftRow.style.display = 'none';
  }

  if (!tickerIntervalId) {
    tickerIntervalId = setInterval(() => {
      if (!Number.isFinite(tickerBasePrice)) return;
      const base = tickerBasePrice;
      const delta = base * (Math.random() - 0.5) * 0.0004; // ~±0.04
      const next = Math.max(0, base + delta);
      const prev = Number.isFinite(tickerCurrentPrice) ? tickerCurrentPrice : NaN;
      tickerCurrentPrice = next;
      updateLiveValue(liveBtcEl, next, prev);
    }, 4000);
  }
}

// Live price now comes directly from the chart.

async function fetchPriceTRY(symbol) {
  const idMap = {
    ETH: 'ethereum',
    MATIC: 'matic-network',
    BNB: 'binancecoin',
  };
  const id = idMap[symbol?.toUpperCase?.()] || 'ethereum';
  try {
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=try`
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.[id]?.try ?? null;
  } catch {
    return null;
  }
}

async function updatePortfolioCard(nativeRow, chainId) {
  if (!portfolioShares || !portfolioValue || !nativeRow) return;
  const balanceNum = parseFloat(nativeRow.balance || '0');
  const symbol = nativeRow.symbol || 'ETH';

  currentAvailableBalance = Number.isFinite(balanceNum) ? balanceNum : 0;
  portfolioShares.textContent = `${balanceNum} ${symbol}`;

  const idNum = Number(chainId || currentAssetChainId || 1);
  const isTestnet =
    idNum === 11155111 ||
    idNum === 97 ||
    idNum === 80002 ||
    idNum === 84532 ||
    idNum === 421614 ||
    idNum === 11155420;

  const priceTRY = await fetchPriceTRY(symbol);
  if (!priceTRY || !Number.isFinite(priceTRY)) {
    portfolioValue.textContent = '≈ value unavailable';
    return;
  }
  const total = balanceNum * priceTRY;
  const formatted = total.toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  portfolioValue.textContent = isTestnet
    ? `≈ ${formatted} ₺ value (test funds)`
    : `≈ ${formatted} ₺ value`;
}

function updateCoachComment(price, amount) {
  const el = document.getElementById('aiCoachText');
  if (!el) return;

  const p = Number(price);
  const a = Number(amount);

  if (!Number.isFinite(p) || !Number.isFinite(a) || a <= 0) {
    el.textContent =
      'Limit price and amount are not clear yet; moving with small, controlled position sizes, defining your stop-loss level in advance, and avoiding rushed decisions is usually healthier. This is not investment advice.';
    return;
  }

  const parts = [];

  if (currentAvailableBalance > 0) {
    const ratio = a / currentAvailableBalance;
    const pct = Math.round(ratio * 100);
    if (ratio >= 0.8) {
      parts.push(
        `With this order you are tying roughly ${pct}% of your balance to a single trade, which is a fairly high risk.`
      );
    } else if (ratio >= 0.5) {
      parts.push(
        `With this order you are using roughly ${pct}% of your balance, taking a medium-to-high level of risk.`
      );
    } else {
      parts.push(
        `This order uses about ${pct}% of your balance, which looks like a more balanced risk level.`
      );
    }
  }

  if (lastTxSummary.outCount >= 2 && lastTxSummary.outCount > lastTxSummary.inCount) {
    parts.push(
      'Most of your recent transactions are outflows; you may have a tendency to panic sell, so this time try to stick to your plan and execute closer to your intended levels.'
    );
  }

  parts.push(
    'It is important not to oversize your position, to place your stop-loss at a sensible level relative to price, and to think about your risk–reward ratio in advance; this is not investment advice.'
  );

  el.textContent = parts.join(' ');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function renderAssetList(rows, chainId) {
  if (!assetsContent) return;

  const chainName = CHAIN_NAMES[chainId] || `Chain ${chainId}`;

  if (!rows.length) {
    assetsContent.innerHTML = '<p class="wallet-data__empty">No assets found on this network</p>';
    return;
  }

  assetsContent.innerHTML = rows
    .map(
      (r) => `
      <div class="asset-item" data-symbol="${escapeHtml(r.symbol)}" data-chain="${chainId}" data-nft="${r.isNft ? '1' : '0'}">
        <span class="asset-item__symbol">
          ${escapeHtml(chainName)} · ${escapeHtml(r.symbol)}
          ${r.isNft ? '<span class="asset-item__tag">NFT</span>' : ''}
        </span>
        <span class="asset-item__balance">${escapeHtml(r.balance)}</span>
      </div>
    `
    )
    .join('');

  const rowEls = assetsContent.querySelectorAll('.asset-item');
  rowEls.forEach((row) => {
    const sym = row.dataset.symbol?.toUpperCase?.();
    const id = Number(row.dataset.chain);
    const isNft = row.dataset.nft === '1';
    row.style.cursor = 'pointer';
    row.addEventListener('click', async () => {
      if (isNft) return; // we do not open a chart for NFTs
      selectedAssetSymbol = sym;
      const market = mapTokenToMarket(sym, id);
      const assetEl = document.getElementById('chartAssetLabel');
      const result = await renderMarketChart(market, assetEl);
      if (result) applyTickerFromChart(result.lastPrice, result.label);
      highlightAssetTab(sym);
    });
  });
}

function highlightAssetTab(symbol) {
  if (!chartTabs || !chartTabs.length) return;
  const sym = (symbol || '').toUpperCase();
  chartTabs.forEach((btn) => {
    const btnSym = btn.textContent?.trim()?.toUpperCase?.();
    btn.classList.toggle('chart-tab--active', btnSym === sym);
  });
}

async function getTransactionsWithFallback(address, selectedChainId, walletChainId) {
  const candidates = [];
  const pushUnique = (id) => {
    const num = Number(id);
    if (!Number.isFinite(num)) return;
    if (!candidates.includes(num)) candidates.push(num);
  };

  pushUnique(selectedChainId);
  pushUnique(walletChainId);
  SUPPORTED_ASSET_CHAIN_IDS.forEach(pushUnique);

  for (const chainId of candidates) {
    const txs = await getTransactions(address, String(chainId)).catch(() => []);
    if (Array.isArray(txs) && txs.length) {
      return {
        txs: txs.map((tx) => ({ ...tx, sourceChainId: chainId })),
        sourceChainId: chainId,
        isFallback: Number(chainId) !== Number(selectedChainId),
      };
    }
  }

  return { txs: [], sourceChainId: Number(selectedChainId), isFallback: false };
}

function withTimeout(promise, ms, fallbackValue) {
  let timerId;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timerId = setTimeout(() => resolve(fallbackValue), ms);
    }),
  ]).finally(() => {
    if (timerId) clearTimeout(timerId);
  });
}

async function loadWalletData(address) {
  if (!walletDataSection || !assetsContent || !transactionsContent) return;
  lastAddress = address;

  const chainIdHex = await getChainId();
  const chainIdDec = chainIdHex?.startsWith?.('0x')
    ? parseInt(chainIdHex, 16)
    : parseInt(chainIdHex || '1', 10);

  const networkName = CHAIN_NAMES[chainIdDec] || `Network ${chainIdDec}`;
  if (networkBadge) {
    networkBadge.textContent = `Network: ${networkName}`;
    networkBadge.style.display = 'block';
  }

  if (!currentAssetChainId) {
    currentAssetChainId = SUPPORTED_ASSET_CHAIN_IDS.includes(chainIdDec)
      ? chainIdDec
      : SUPPORTED_ASSET_CHAIN_IDS[0];
  }

  if (assetNetworkSelect) {
    assetNetworkSelect.innerHTML = SUPPORTED_ASSET_CHAIN_IDS.map((id) => {
      const name = CHAIN_NAMES[id] || `Chain ${id}`;
      const selected = id === currentAssetChainId ? 'selected' : '';
      return `<option value="${id}" ${selected}>${name}</option>`;
    }).join('');

    assetNetworkSelect.onchange = () => {
      currentAssetChainId = Number(assetNetworkSelect.value);
      if (lastAddress) loadWalletData(lastAddress);
    };
  }

  assetsContent.innerHTML = '<p class="wallet-data__loading">Loading...</p>';
  transactionsContent.innerHTML = '<p class="wallet-data__loading">Loading...</p>';

  try {
    const assetsData = await withTimeout(
      fetchChainAssetsForUi(address, currentAssetChainId),
      9000,
      { rows: [] }
    );
    const rows = Array.isArray(assetsData?.rows) ? assetsData.rows : [];

    // TX geçmişini UI'ı bloklamadan ayrı çek
    const txInfoPromise = withTimeout(
      getTransactionsWithFallback(address, currentAssetChainId, chainIdDec),
      9000,
      { txs: [], sourceChainId: Number(currentAssetChainId), isFallback: false, timedOut: true }
    );
    // Remember the first NFT on the current network for the ticker
    currentNftRow = rows.find((r) => r.isNft);

    const nativeRow = rows.find((r) => r.isNative);
    await updatePortfolioCard(nativeRow, currentAssetChainId);

    const nativeSymbol = nativeRow?.symbol || NATIVE_SYMBOLS?.[currentAssetChainId] || 'ETH';
    configureBottomTabs(rows, currentAssetChainId, nativeSymbol);

    renderAssetList(rows, currentAssetChainId);

    // Chart asset selection rules
    if (!rows.length) {
      selectedAssetSymbol = null;
      const market = mapTokenToMarket(nativeSymbol, currentAssetChainId);
      const assetEl = document.getElementById('chartAssetLabel');
      const result = await renderMarketChart(market, assetEl);
      if (result) {
        applyTickerFromChart(result.lastPrice, result.label);
        const aiEl = document.getElementById('aiCommentText');
        const sentiEl = document.getElementById('aiSentimentText');
        if (aiEl) aiEl.textContent = 'Analyzing the chart...';
        if (sentiEl) sentiEl.textContent = 'Analyzing market sentiment...';
        const [comment, senti] = await Promise.all([
          fetchChartComment(result.points, result.label),
          fetchSentimentComment(result.points, result.label),
        ]);
        if (aiEl) aiEl.textContent = comment || 'AI comment could not be generated.';
        if (sentiEl) sentiEl.textContent = senti || 'AI sentiment summary could not be generated.';
      }
    } else if (rows.length === 1) {
      selectedAssetSymbol = rows[0].symbol;
      const market = mapTokenToMarket(selectedAssetSymbol, currentAssetChainId);
      const assetEl = document.getElementById('chartAssetLabel');
      const result = await renderMarketChart(market, assetEl);
      if (result) {
        applyTickerFromChart(result.lastPrice, result.label);
        const aiEl = document.getElementById('aiCommentText');
        const sentiEl = document.getElementById('aiSentimentText');
        if (aiEl) aiEl.textContent = 'Analyzing the chart...';
        if (sentiEl) sentiEl.textContent = 'Analyzing market sentiment...';
        const [comment, senti] = await Promise.all([
          fetchChartComment(result.points, result.label),
          fetchSentimentComment(result.points, result.label),
        ]);
        if (aiEl) aiEl.textContent = comment || 'AI comment could not be generated.';
        if (sentiEl) sentiEl.textContent = senti || 'AI sentiment summary could not be generated.';
      }
    } else {
      selectedAssetSymbol = rows[0].symbol;
      const market = mapTokenToMarket(selectedAssetSymbol, currentAssetChainId);
      const assetEl = document.getElementById('chartAssetLabel');
      const result = await renderMarketChart(market, assetEl);
      if (result) {
        applyTickerFromChart(result.lastPrice, result.label);
        const aiEl = document.getElementById('aiCommentText');
        const sentiEl = document.getElementById('aiSentimentText');
        if (aiEl) aiEl.textContent = 'Analyzing the chart...';
        if (sentiEl) sentiEl.textContent = 'Analyzing market sentiment...';
        const [comment, senti] = await Promise.all([
          fetchChartComment(result.points, result.label),
          fetchSentimentComment(result.points, result.label),
        ]);
        if (aiEl) aiEl.textContent = comment || 'AI comment could not be generated.';
        if (sentiEl) sentiEl.textContent = senti || 'AI sentiment summary could not be generated.';
      }
    }

    // Son işlemler
    const txInfo = await txInfoPromise;
    const remoteTxs = txInfo?.txs || [];
    const localSameChain = getLocalTxsForAddress(address, txInfo?.sourceChainId || currentAssetChainId);
    const localAnyChain = getLocalTxsForAddressAnyChain(address);
    let txs = mergeTransactions(remoteTxs, localSameChain, 10);
    if (!txs.length) {
      // Explorer boş dönse bile kullanıcının kendi gönderim geçmişini göster.
      txs = mergeTransactions([], localAnyChain, 10);
    }

    if (!txs || !txs.length) {
      transactionsContent.innerHTML = '<p class="wallet-data__empty">No transactions found on this network</p>';
    } else {
      lastTxSummary = {
        inCount: txs.filter((t) => t.type === 'in').length,
        outCount: txs.filter((t) => t.type === 'out').length,
      };
      const sourceChainName = CHAIN_NAMES[txInfo?.sourceChainId] || `Chain ${txInfo?.sourceChainId || ''}`;
      let fallbackNote = '';
      if (txInfo?.timedOut) {
        fallbackNote = '<p class="wallet-data__loading">Transaction history request timed out. Showing available local history.</p>';
      } else if (txInfo?.isFallback) {
        fallbackNote = `<p class="wallet-data__loading">No transactions on selected network. Showing recent activity from ${escapeHtml(sourceChainName)}.</p>`;
      } else if (!remoteTxs.length && localAnyChain.length) {
        fallbackNote = '<p class="wallet-data__loading">Explorer verisi gecikiyor olabilir. Yerel işlem geçmişi gösteriliyor.</p>';
      }
      transactionsContent.innerHTML = txs
        .map(
          (tx) => `
        <div class="tx-item">
          <div class="tx-item__left">
            <span class="tx-item__type tx-item__type--${tx.type === 'out' ? 'out' : 'in'}">
              ${tx.type === 'out' ? 'Out' : 'In'} · ${escapeHtml(tx.symbol || '')}${tx.localStatus === 'failed' ? ' · failed' : tx.localStatus === 'pending' ? ' · pending' : ''}
            </span>
            <span class="tx-item__time">${escapeHtml(tx.timeFormatted || '')}</span>
          </div>
          <div class="tx-item__value">
            ${escapeHtml(tx.value || '')}
          </div>
        </div>
      `
        )
        .join('');
      transactionsContent.innerHTML = `${fallbackNote}${transactionsContent.innerHTML}`;
    }
  } catch (err) {
    assetsContent.innerHTML = `<p class="wallet-data__empty">Hata: ${escapeHtml(err.message)}</p>`;
    transactionsContent.innerHTML = `<p class="wallet-data__empty">Hata: ${escapeHtml(err.message)}</p>`;
  }
}

async function updateWalletUI(address) {
  if (!walletBtn || !walletText) return;

  if (address) {
    walletBtn.classList.add('wallet-btn--connected');
    walletText.textContent = truncateAddress(address);
    walletBtn.setAttribute('aria-label', 'Disconnect wallet');

    if (walletDataSection) {
      walletDataSection.classList.add('is-visible');
      walletDataSection.setAttribute('aria-hidden', 'false');
      loadWalletData(address);
    }
  } else {
    walletBtn.classList.remove('wallet-btn--connected');
    const label = hasProvider() ? 'connect wallet' : 'no wallet';
    walletText.textContent = label;
    walletBtn.setAttribute('aria-label', hasProvider() ? 'Connect wallet' : 'Wallet not found');

    if (walletDataSection) {
      walletDataSection.classList.remove('is-visible');
      walletDataSection.setAttribute('aria-hidden', 'true');
      if (networkBadge) networkBadge.style.display = 'none';
      assetsContent.innerHTML = '<p class="wallet-data__empty">Connect your wallet</p>';
      transactionsContent.innerHTML = '<p class="wallet-data__empty">Connect your wallet</p>';
    }
  }
  walletBtn.disabled = false;

  // Disable order buttons when wallet is not connected
  const buyBtn = document.getElementById('buyBtn');
  const sellBtn = document.getElementById('sellBtn');
  if (buyBtn && sellBtn) {
    const disabled = !address;
    buyBtn.disabled = disabled;
    sellBtn.disabled = disabled;
  }
}

async function handleWalletClick() {
  if (!walletBtn) return;

  const currentAddress = await getAddress();

  if (currentAddress) {
    updateWalletUI(null);
    return;
  }

  walletBtn.disabled = true;
  const result = await connect();

  if (result.error) {
    alert(result.error);
    updateWalletUI(null);
    return;
  }

  updateWalletUI(result.address);
}

async function init() {
  const address = await getAddress();
  lastAddress = address;
  updateWalletUI(address);

  // Order form interactions
  const priceInput = document.getElementById('price');
  const amountInput = document.getElementById('amount');
  const totalEl = document.getElementById('orderTotal');
  const errorEl = document.getElementById('orderError');
  const useChartBtn = document.getElementById('useChartPriceBtn');
  const percentButtons = document.querySelectorAll('.quick-percent-buttons .pill-btn');
  const buyBtn = document.getElementById('buyBtn');
  const sellBtn = document.getElementById('sellBtn');
  const confirmBox = document.getElementById('orderConfirm');
  const confirmText = document.getElementById('orderConfirmText');
  const confirmBtn = document.getElementById('orderConfirmBtn');
  const cancelBtn = document.getElementById('orderCancelBtn');

  function parseNumber(value) {
    if (!value) return NaN;
    const normalized = String(value).replace(',', '.').trim();
    const n = Number(normalized);
    return Number.isFinite(n) ? n : NaN;
  }

  function formatTRY(value) {
    if (!Number.isFinite(value)) return '-';
    return value.toLocaleString('tr-TR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + ' ₺';
  }

  function validateAndUpdateSummary() {
    if (!priceInput || !amountInput || !totalEl || !errorEl) return { ok: false };
    const price = parseNumber(priceInput.value);
    const amount = parseNumber(amountInput.value);
    let ok = true;
    let msg = '';

    if (!Number.isFinite(price) || price <= 0) {
      ok = false;
      msg = 'Enter a valid limit price.';
    } else if (!Number.isFinite(amount) || amount <= 0) {
      ok = false;
      msg = 'Enter a valid amount.';
    } else {
      const idNum = Number(currentAssetChainId || 1);
      const total = price * amount;

      // On testnets, show a testnet warning instead of real TRY value
      if (idNum === 11155111 || idNum === 97 || idNum === 80002 || idNum === 84532 || idNum === 421614 || idNum === 11155420) {
        totalEl.textContent = 'testnet – no real TRY value';
      } else {
        totalEl.textContent = formatTRY(total);
      }

      if (currentAvailableBalance > 0 && amount > currentAvailableBalance + currentAvailableBalance * 0.0001) {
        ok = false;
        msg = 'Insufficient balance.';
      }

      if (Number.isFinite(lastChartPrice)) {
        const diff = Math.abs(price - lastChartPrice) / lastChartPrice;
        if (diff > 0.2) {
          ok = false;
          msg = 'You entered a price far from the market (above ±20%).';
        }
      }
    }

    if (!ok) {
      if (totalEl) totalEl.textContent = '-';
      errorEl.style.display = 'block';
      errorEl.textContent = msg;
    } else {
      errorEl.style.display = 'none';
      errorEl.textContent = '';
    }

    // Portfolio health / risk comment
    updateCoachComment(price, amount);

    return { ok };
  }

  if (priceInput) {
    priceInput.addEventListener('input', validateAndUpdateSummary);
  }
  if (amountInput) {
    amountInput.addEventListener('input', validateAndUpdateSummary);
  }

  if (useChartBtn && priceInput) {
    useChartBtn.addEventListener('click', () => {
      const fromCursor = typeof window.__chartCursorPrice === 'number' ? window.__chartCursorPrice : null;
      const base = Number.isFinite(fromCursor) ? fromCursor : lastChartPrice;
      if (!Number.isFinite(base)) return;
      priceInput.value = base.toFixed(2);
      validateAndUpdateSummary();
    });
  }

  if (percentButtons && amountInput) {
    percentButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const pct = parseInt(btn.dataset.percent || '0', 10);
        if (!currentAvailableBalance || !pct) return;
        const amt = (currentAvailableBalance * pct) / 100;
        amountInput.value = amt.toFixed(4);
        validateAndUpdateSummary();
      });
    });
  }

  function openConfirm(side) {
    if (!buyBtn || !sellBtn || !confirmBox || !confirmText) return;
    const addressConnected = !!lastAddress;
    if (!addressConnected) {
      if (errorEl) {
        errorEl.style.display = 'block';
        errorEl.textContent = 'Please connect your wallet first.';
      }
      return;
    }
    const { ok } = validateAndUpdateSummary();
    if (!ok) return;

    const price = parseNumber(priceInput.value);
    const amount = parseNumber(amountInput.value);
    const total = price * amount;

    const sideText = side === 'buy' ? 'buy' : 'sell';
    confirmText.textContent = `You want to ${sideText} ${amount} units at a limit price of ${price.toFixed(2)} TRY. Estimated total: ${formatTRY(total)}. Do you confirm?`;
    confirmBox.style.display = 'flex';
  }

  if (buyBtn) {
    buyBtn.addEventListener('click', () => openConfirm('buy'));
  }
  if (sellBtn) {
    sellBtn.addEventListener('click', () => openConfirm('sell'));
  }

  if (cancelBtn && confirmBox) {
    cancelBtn.addEventListener('click', () => {
      confirmBox.style.display = 'none';
    });
  }

  if (confirmBtn && confirmBox) {
    confirmBtn.addEventListener('click', async () => {
      if (!lastAddress) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'Please connect your wallet first.';
        }
        return;
      }

      const chainIdHex = await getChainId();
      const chainIdDec = chainIdHex?.startsWith?.('0x')
        ? parseInt(chainIdHex, 16)
        : parseInt(chainIdHex || '1', 10);
      const contractAddress = SAFE_EXECUTION_ADDRESSES[chainIdDec];
      if (!contractAddress) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'SafeExecution contract address is not configured on this network.';
        }
        return;
      }

      const { ok } = validateAndUpdateSummary();
      if (!ok) return;

      const price = parseNumber(priceInput.value);
      const amount = parseNumber(amountInput.value);
      const deadline = Math.floor(Date.now() / 1000) + 900; // 15 minutes

      // Amount in wei (simple assumption: 18 decimals)
      const amountWei = BigInt(Math.floor(amount * 1e6)) * 10n ** 12n;
      const priceInt = BigInt(Math.floor(price * 100)); // cent gibi

      const side = confirmText.textContent.includes('almak') ? 0 : 1;

      const provider = window.ethereum;
      if (!provider) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'Ethereum provider (MetaMask) not found.';
        }
        return;
      }

      const nonceRes = await fetch(
        `${window.location.origin}/api/safeExecutionNonce?contract=${contractAddress}&user=${lastAddress}`
      ).catch(() => null);
      let nonce = 0;
      if (nonceRes && nonceRes.ok) {
        const data = await nonceRes.json().catch(() => null);
        nonce = Number(data?.nonce || 0);
      }

      const { buildOrderTypedData, signOrder, ORDER_TYPE } = await import(
        '../../blockchain/safeExecution.js'
      );

      if (!window.ethers?.BrowserProvider || !window.ethers?.Contract) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'ethers.js yüklenemedi. Sayfayı yenileyip tekrar deneyin.';
        }
        return;
      }

      // Ön kontrol: allowance yetersizse önce setAllowance gönder.
      try {
        const browserProvider = new window.ethers.BrowserProvider(provider);
        const signer = await browserProvider.getSigner();
        const allowanceContract = new window.ethers.Contract(
          contractAddress,
          [
            'function allowance(address) view returns (uint256)',
            'function setAllowance(uint256 amount)',
          ],
          signer
        );

        const currentAllowance = await allowanceContract.allowance(lastAddress);
        if (currentAllowance < amountWei) {
          const statusEl = document.querySelector('.transaction-status');
          if (statusEl) statusEl.textContent = 'işlem oluşturuldu : Önce allowance onayı gerekiyor...';
          const approveTx = await allowanceContract.setAllowance(amountWei);
          if (statusEl) statusEl.textContent = 'işlem oluşturuldu : Allowance işlemi onay bekliyor...';
          await approveTx.wait();
          if (statusEl) statusEl.textContent = 'işlem oluşturuldu : Allowance onayı tamamlandı.';
        }
      } catch (e) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'Allowance onayı alınamadı veya iptal edildi.';
        }
        return;
      }

      const typedData = buildOrderTypedData({
        user: lastAddress,
        action: side === 0 ? ORDER_TYPE.Buy : ORDER_TYPE.Sell,
        amount: amountWei.toString(),
        price: priceInt.toString(),
        nonce: nonce.toString(),
        // İmza hash'i ile kontrata giden değer birebir aynı olmalı.
        deadline,
        chainId: chainIdDec,
        verifyingContract: contractAddress,
      });

      let signature;
      try {
        signature = await signOrder(provider, typedData);
      } catch (e) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'Signature was cancelled or an error occurred.';
        }
        return;
      }

      const ifaceData = [
        'function executeOrder(uint8 action,uint256 amount,uint256 price,uint256 deadline,bytes signature)',
      ];
      if (!window.ethers?.Interface) {
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = 'ethers.js yüklenemedi. Sayfayı yenileyip tekrar deneyin.';
        }
        return;
      }
      const abi = new window.ethers.Interface(ifaceData);
      const data = abi.encodeFunctionData('executeOrder', [
        side === 0 ? 0 : 1,
        amountWei.toString(),
        priceInt.toString(),
        deadline,
        signature,
      ]);

      const txParams = {
        from: lastAddress,
        to: contractAddress,
        data,
      };

      confirmBox.style.display = 'none';
      const localBase = {
        time: String(Math.floor(Date.now() / 1000)),
        timeFormatted: 'Az önce',
        type: side === 0 ? 'out' : 'in',
        value: String(amount),
        symbol: selectedAssetSymbol || 'ORDER',
        to: contractAddress,
        from: lastAddress,
        isToken: false,
        address: lastAddress,
        chainId: chainIdDec,
      };

      try {
        const txHash = await provider.request({
          method: 'eth_sendTransaction',
          params: [txParams],
        });
        saveLocalTx({
          ...localBase,
          hash: txHash,
          localStatus: 'sent',
        });
        if (lastAddress) loadWalletData(lastAddress);
      } catch (e) {
        saveLocalTx({
          ...localBase,
          hash: `local-failed-${Date.now()}`,
          localStatus: 'failed',
        });
        if (lastAddress) loadWalletData(lastAddress);
      }
    });
  }

  // Alt butonlara tıklama ile grafik değiştirme
  if (chartTabs && chartTabs.length) {
    chartTabs.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const assetSym = btn.dataset.assetSymbol;
        if (!assetSym) return;
        selectedAssetSymbol = assetSym.toUpperCase();
        const market = mapTokenToMarket(selectedAssetSymbol, currentAssetChainId);
        const assetEl = document.getElementById('chartAssetLabel');
        const result = await renderMarketChart(market, assetEl);
        if (result) {
          applyTickerFromChart(result.lastPrice, result.label);
          const aiEl = document.getElementById('aiCommentText');
          if (aiEl) aiEl.textContent = 'Grafik analizi yapılıyor...';
          const comment = await fetchChartComment(result.points, result.label);
          if (aiEl) aiEl.textContent = comment || 'AI yorumu üretilemedi.';
        }
        highlightAssetTab(selectedAssetSymbol);
      });
    });
  }

  // "How it works" modal
  const openHowItWorks = () => {
    if (!howItWorksModal) return;
    howItWorksModal.style.display = 'flex';
  };
  const closeHowItWorks = () => {
    if (!howItWorksModal) return;
    howItWorksModal.style.display = 'none';
  };
  if (howItWorksBtn) {
    howItWorksBtn.addEventListener('click', openHowItWorks);
  }
  if (howItWorksCloseBtn) {
    howItWorksCloseBtn.addEventListener('click', closeHowItWorks);
  }
  if (howItWorksModal) {
    howItWorksModal.addEventListener('click', (e) => {
      if (e.target === howItWorksModal) closeHowItWorks();
    });
  }

  if (walletBtn) {
    walletBtn.addEventListener('click', handleWalletClick);
  }

  onAccountsChanged(updateWalletUI);
  onChainChanged(() => {
    getAddress().then(async (addr) => {
      updateWalletUI(addr);
      if (addr) loadWalletData(addr);
    });
  });
}

init();
