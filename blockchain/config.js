/**
 * blockchain/config.js
 * API and network configuration
 *
 * Etherscan API V2 - Single API key for 60+ chains
 * Free key: https://etherscan.io/apidashboard
 * API key is required for V2.
 */

// NOTE: This key is for development/hackathon purposes only.
// In production, use a backend proxy + env.
export const ETHERSCAN_API_KEY = 'TT915PU3K5FEIPCHHMXUJUFFNMZWRDD3D9';

/** Etherscan API V2 - single endpoint, chain selected via chainid */
export const ETHERSCAN_V2_API = 'https://api.etherscan.io/v2/api';

// JSON-RPC endpoints for major EVM networks (read-only)
export const RPC_URLS = {
  1: 'https://eth.llamarpc.com',
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
  137: 'https://polygon-rpc.com',
  42161: 'https://arbitrum.llamarpc.com',
  8453: 'https://base.llamarpc.com',
  56: 'https://bsc-dataseed.binance.org',
};

export const CHAIN_NAMES = {
  1: 'Ethereum',
  5: 'Goerli',
  11155111: 'Sepolia',
  97: 'BSC Testnet',
  80002: 'Polygon Amoy',
  84532: 'Base Sepolia',
  421614: 'Arbitrum Sepolia',
  11155420: 'OP Sepolia',
  137: 'Polygon',
  56: 'BSC',
  42161: 'Arbitrum',
  10: 'Optimism',
  8453: 'Base',
};

export const NATIVE_SYMBOLS = {
  1: 'ETH',
  5: 'ETH',
  11155111: 'ETH',
  97: 'tBNB',
  80002: 'MATIC',
  84532: 'ETH',
  421614: 'ETH',
  11155420: 'ETH',
  137: 'MATIC',
  56: 'BNB',
  42161: 'ETH',
  10: 'ETH',
  8453: 'ETH',
};

// SafeExecution contract addresses
export const SAFE_EXECUTION_ADDRESSES = {
  11155111: '0x480FD1E31CFdE52f68122C564142A3620c61Eab0', // Sepolia
};
