import { getAssets, getNfts } from '../../../blockchain/api.js';
import { CHAIN_NAMES, NATIVE_SYMBOLS } from '../../../blockchain/config.js';

// Etherscan V2 + RPC ile güvenle okuyabildiğimiz zincirler
export const SUPPORTED_ASSET_CHAIN_IDS = [1, 11155111, 137, 42161, 8453, 56];

// Zincir bazlı native market eşlemesi (grafik için)
export const NATIVE_MARKETS = {
  1: 'BTCTRY',      // Ethereum mainnet
  11155111: 'ETHTRY',
  137: 'MATICTRY',
  42161: 'ETHUSDT',
  8453: 'ETHUSDT',
  56: 'BNBTRY',
};

// Token sembolünü Binance marketine çevir
export function mapTokenToMarket(symbol, chainId) {
  const s = (symbol || '').toUpperCase();
  if (s === 'ETH' || s === 'WETH') return 'ETHTRY';
  if (s === 'BTC' || s === 'WBTC') return 'BTCTRY';
  if (s === 'MATIC') return 'MATICTRY';
  if (s === 'BNB') return 'BNBTRY';
  if (s === 'USDT') return 'USDTTRY';
  return NATIVE_MARKETS[chainId] || 'BTCTRY';
}

// Tek zincir için varlıkları UI dostu formata çevir
export async function fetchChainAssetsForUi(address, chainId) {
  const idNum = Number(chainId);
  const [assets, nfts] = await Promise.all([
    getAssets(address, String(idNum)),
    getNfts(address, String(idNum)).catch(() => []),
  ]);
  const chainName = CHAIN_NAMES[idNum] || `Chain ${idNum}`;

  const rows = [];

  const nativeBal = parseFloat(assets.balance || '0');
  if (nativeBal > 0) {
    rows.push({
      chainId: idNum,
      chainName,
      symbol: assets.symbol || NATIVE_SYMBOLS[idNum] || 'NATIVE',
      balance: assets.balance,
      isNative: true,
    });
  }

  for (const t of assets.tokens || []) {
    const bal = parseFloat(t.balance || '0');
    if (bal <= 0) continue;
    rows.push({
      chainId: idNum,
      chainName,
      symbol: t.symbol,
      balance: t.balance,
      isNative: false,
      isNft: false,
    });
  }

  for (const nft of nfts || []) {
    if (!nft.count) continue;
    rows.push({
      chainId: idNum,
      chainName,
      symbol: nft.symbol || nft.name || 'NFT',
      balance: String(nft.count),
      isNative: false,
      isNft: true,
    });
  }

  return { chainId: idNum, chainName, rows, raw: assets };
}

// Grafik için default sembol seçimi
export function pickDefaultSymbolForChart(chainId, rows) {
  const idNum = Number(chainId);
  if (rows && rows.length) return rows[0].symbol;
  return NATIVE_SYMBOLS[idNum] || 'ETH';
}
