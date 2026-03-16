/**
 * blockchain/api.js
 * Fetches wallet data from blockchain explorer APIs
 *
 * Supported: Etherscan, PolygonScan, BscScan, Arbiscan, Base, Optimism
 */

import {
  ETHERSCAN_API_KEY,
  ETHERSCAN_V2_API,
  NATIVE_SYMBOLS,
  RPC_URLS,
} from './config.js';

const TX_LIMIT = 10;
const TOKEN_TX_LIMIT = 10;

/**
 * Etherscan API V2 request
 * @param {string} chainId
 * @param {Record<string, string>} params
 * @returns {Promise<object>}
 */
function parseChainId(chainId) {
  if (!chainId) return '1';
  const str = String(chainId).trim();
  if (str.startsWith('0x') || str.startsWith('0X')) {
    return String(parseInt(str, 16) || 1);
  }
  return String(parseInt(str, 10) || 1);
}

async function fetchApi(chainId, params) {
  const id = parseChainId(chainId);

  // Sepolia için Etherscan V1 host'unu kullan (daha stabil)
  const base =
    id === '11155111'
      ? 'https://api-sepolia.etherscan.io/api'
      : ETHERSCAN_V2_API;

  const url = new URL(base);
  if (base === ETHERSCAN_V2_API) {
    url.searchParams.set('chainid', id);
  }
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  if (ETHERSCAN_API_KEY) {
    url.searchParams.set('apikey', ETHERSCAN_API_KEY);
  }

  // Bazı ağlarda veya tarayıcı eklentilerinde fetch isteği hiç dönmeyip
  // "Loading..." ekranında takılı kalmaması için, burada sert bir timeout
  // ve anlaşılır bir hata fırlatıyoruz. Üst katmandaki try/catch zaten
  // RPC fallback'ine ve/veya kullanıcı mesajına düşecek.
  const controller = new AbortController();
  const timeoutMs = 10000;
  const timeoutId = setTimeout(() => {
    controller.abort('etherscan-timeout');
  }, timeoutMs);

  let res;
  try {
    res = await fetch(url.toString(), { signal: controller.signal });
  } catch (err) {
    const reason = (err && err.message) || String(err || '');
    throw new Error(`network error while calling explorer api: ${reason}`);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!res.ok) throw new Error(`API error: ${res.status}`);

  const data = await res.json();
  if (data.status === '0' || data.message === 'NOTOK') {
    const msg = typeof data.result === 'string' ? data.result : (data.message || 'API error');
    const msgLower = msg.toLowerCase();

    if (msgLower.includes('deprecated') || msgLower.includes('api key')) {
      // If API key is missing/invalid, higher-level fallback will kick in
      throw new Error('etherscan api key required');
    }
    if (msgLower.includes('no transactions found') || msgLower.includes('no token transfers found')) {
      return { status: '1', result: [] };
    }
    throw new Error(msg);
  }
  return data;
}

/**
 * Read native balance over JSON-RPC (Etherscan fallback)
 * @param {string} address
 * @param {string|number} chainId
 * @returns {Promise<string>} wei cinsinden string
 */
async function getNativeBalanceRpc(address, chainId = '1') {
  const idNum = parseInt(chainId, 10) || 1;
  const url = RPC_URLS[idNum];
  if (!url) return '0';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getBalance',
        params: [address, 'latest'],
      }),
    });
    if (!res.ok) return '0';
    const data = await res.json();
    const hex = data.result;
    if (typeof hex !== 'string' || !hex.startsWith('0x')) return '0';
    return BigInt(hex).toString();
  } catch {
    return '0';
  }
}

/**
 * Convert wei to human readable amount
 * @param {string} wei
 * @param {number} decimals
 * @returns {string}
 */
function formatAmount(wei, decimals = 18) {
  const str = String(wei || '0').trim();
  if (!/^\d+$/.test(str)) return '0';
  const value = BigInt(str);
  const divisor = BigInt(10 ** decimals);
  const whole = value / divisor;
  const frac = value % divisor;
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, 6);
  if (fracStr === '000000') return whole.toString();
  return `${whole}.${fracStr}`.replace(/\.?0+$/, '');
}

/**
 * Convert unix timestamp to short date string
 * @param {string | number} ts
 * @returns {string}
 */
function formatTime(ts) {
  const date = new Date(parseInt(ts, 10) * 1000);
  const now = new Date();
  const diff = now - date;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} h ago`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)} days ago`;
  return date.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
}

/**
 * Build recent native transfer history by scanning recent blocks via RPC.
 * Used as fallback when explorer APIs are unavailable/rate-limited.
 * @param {string} address
 * @param {string|number} chainId
 * @param {number} limit
 * @returns {Promise<Array>}
 */
async function getTransactionsRpc(address, chainId = '1', limit = TX_LIMIT) {
  const idNum = parseInt(chainId, 10) || 1;
  const rpcUrl = RPC_URLS[idNum];
  if (!rpcUrl) return [];

  const addr = String(address || '').toLowerCase();
  if (!addr) return [];

  const rpcCall = async (method, params) => {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params,
      }),
    });
    if (!res.ok) throw new Error(`RPC ${method} error: ${res.status}`);
    const data = await res.json();
    if (data?.error) throw new Error(data.error.message || `RPC ${method} error`);
    return data?.result;
  };

  const symbol = NATIVE_SYMBOLS[idNum] || 'ETH';
  const list = [];
  const maxBlocksToScan = 220;

  let latestHex;
  try {
    latestHex = await rpcCall('eth_blockNumber', []);
  } catch {
    return [];
  }

  let blockNum = parseInt(latestHex || '0x0', 16);
  if (!Number.isFinite(blockNum) || blockNum <= 0) return [];

  for (let scanned = 0; scanned < maxBlocksToScan && list.length < limit && blockNum >= 0; scanned += 1) {
    let block;
    try {
      const hex = `0x${blockNum.toString(16)}`;
      block = await rpcCall('eth_getBlockByNumber', [hex, true]);
    } catch {
      blockNum -= 1;
      continue;
    }

    const ts = parseInt(block?.timestamp || '0x0', 16) || Math.floor(Date.now() / 1000);
    const txs = Array.isArray(block?.transactions) ? block.transactions : [];

    for (const tx of txs) {
      const from = String(tx?.from || '').toLowerCase();
      const to = String(tx?.to || '').toLowerCase();
      if (from !== addr && to !== addr) continue;

      let valueWei = '0';
      try {
        valueWei = tx?.value?.startsWith?.('0x') ? BigInt(tx.value).toString() : '0';
      } catch {
        valueWei = '0';
      }

      list.push({
        hash: tx.hash || '',
        time: String(ts),
        timeFormatted: formatTime(ts),
        type: from === addr ? 'out' : 'in',
        value: formatAmount(valueWei, 18),
        symbol,
        to: tx.to || '',
        from: tx.from || '',
        isToken: false,
      });

      if (list.length >= limit) break;
    }

    blockNum -= 1;
  }

  return list.slice(0, limit);
}

/**
 * Get user assets (native + derived from token transfers)
 * @param {string} address
 * @param {string} chainId
 * @returns {Promise<{ balance: string, symbol: string, tokens: Array }>}
 */
export async function getAssets(address, chainId = '1') {
  const symbol = NATIVE_SYMBOLS[parseInt(chainId, 10)] || 'ETH';

  try {
    const [balanceRes, tokenRes] = await Promise.all([
      fetchApi(chainId, {
        module: 'account',
        action: 'balance',
        address,
        tag: 'latest',
      }),
      fetchApi(chainId, {
        module: 'account',
        action: 'tokentx',
        address,
        page: '1',
        offset: '50',
        sort: 'desc',
      }).catch(() => ({ result: [] })),
    ]);

    const balance = formatAmount(balanceRes.result || '0', 18);

    const tokenList = Array.isArray(tokenRes.result) ? tokenRes.result : [];
    const tokenMap = new Map();
    for (const tx of tokenList) {
      const key = tx.contractAddress?.toLowerCase();
      if (!key) continue;
      const dec = parseInt(tx.tokenDecimal || '18', 10);
      const amt = BigInt(tx.value || '0');
      const isIn = tx.to?.toLowerCase() === address.toLowerCase();
      const cur = tokenMap.get(key) || { symbol: tx.tokenSymbol || '?', amount: 0n };
      cur.amount += isIn ? amt : -amt;
      tokenMap.set(key, cur);
    }

    const tokens = [];
    tokenMap.forEach((v, addr) => {
      if (v.amount > 0n) {
        tokens.push({
          address: addr,
          symbol: v.symbol,
          balance: formatAmount(v.amount.toString(), 18),
        });
      }
    });

    return { balance, symbol, tokens };
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
    if (msg.includes('free api access is not supported') || msg.includes('etherscan api key')) {
      const wei = await getNativeBalanceRpc(address, chainId);
      const balance = formatAmount(wei, 18);
      return { balance, symbol, tokens: [] };
    }
    throw err;
  }
}

/**
 * Simple NFT list (only received NFTs)
 * @param {string} address
 * @param {string} chainId
 * @returns {Promise<Array<{contract: string, name: string, symbol: string, count: number}>>}
 */
export async function getNfts(address, chainId = '1') {
  const addr = address.toLowerCase();
  const res = await fetchApi(chainId, {
    module: 'account',
    action: 'tokennfttx',
    address,
    page: '1',
    offset: '100',
    sort: 'desc',
  }).catch(() => ({ result: [] }));

  const list = Array.isArray(res.result) ? res.result : [];
  const map = new Map();

  for (const tx of list) {
    if (tx.to?.toLowerCase() !== addr) continue;
    const key = tx.contractAddress?.toLowerCase();
    if (!key) continue;
    const cur = map.get(key) || {
      contract: key,
      name: tx.tokenName || 'NFT',
      symbol: tx.tokenSymbol || 'NFT',
      count: 0,
    };
    cur.count += 1;
    map.set(key, cur);
  }

  return Array.from(map.values());
}

/**
 * Get recent transactions (native + token)
 * @param {string} address
 * @param {string} chainId
 * @returns {Promise<Array>}
 */
export async function getTransactions(address, chainId = '1') {
  const symbol = NATIVE_SYMBOLS[parseInt(chainId, 10)] || 'ETH';
  const addr = address.toLowerCase();

  try {
    const [txRes, tokenRes] = await Promise.all([
      fetchApi(chainId, {
        module: 'account',
        action: 'txlist',
        address,
        startblock: '0',
        endblock: '99999999',
        page: '1',
        offset: String(TX_LIMIT),
        sort: 'desc',
      }),
      fetchApi(chainId, {
        module: 'account',
        action: 'tokentx',
        address,
        page: '1',
        offset: String(TOKEN_TX_LIMIT),
        sort: 'desc',
      }).catch(() => ({ result: [] })),
    ]);

    const txList = Array.isArray(txRes.result) ? txRes.result : [];
    const tokenTxList = Array.isArray(tokenRes.result) ? tokenRes.result : [];

    const normals = txList.map((tx) => ({
      hash: tx.hash,
      time: tx.timeStamp,
      timeFormatted: formatTime(tx.timeStamp),
      type: tx.from?.toLowerCase() === addr ? 'out' : 'in',
      value: formatAmount(tx.value || '0', 18),
      symbol,
      to: tx.to,
      from: tx.from,
      isToken: false,
    }));

    const tokens = tokenTxList.map((tx) => ({
      hash: tx.hash,
      time: tx.timeStamp,
      timeFormatted: formatTime(tx.timeStamp),
      type: tx.to?.toLowerCase() === addr ? 'in' : 'out',
      value: formatAmount(tx.value || '0', parseInt(tx.tokenDecimal || '18', 10)),
      symbol: tx.tokenSymbol || '?',
      to: tx.to,
      from: tx.from,
      isToken: true,
    }));

    let merged = [...normals, ...tokens]
      .sort((a, b) => parseInt(b.time, 10) - parseInt(a.time, 10))
      .slice(0, TX_LIMIT);

    if (!merged.length) {
      const rpcFallback = await getTransactionsRpc(address, chainId, TX_LIMIT).catch(() => []);
      merged = rpcFallback.length ? rpcFallback : merged;
    }

    return merged;
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
    if (
      msg.includes('free api access is not supported') ||
      msg.includes('etherscan api key') ||
      msg.includes('rate limit') ||
      msg.includes('max rate limit')
    ) {
      const rpcFallback = await getTransactionsRpc(address, chainId, TX_LIMIT).catch(() => []);
      return rpcFallback;
    }
    const rpcFallback = await getTransactionsRpc(address, chainId, TX_LIMIT).catch(() => []);
    if (rpcFallback.length) return rpcFallback;
    throw err;
  }
}
