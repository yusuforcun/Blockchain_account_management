/**
 * blockchain/wallet.js
 * Wallet connection module - MetaMask and EVM compatible wallets
 *
 * Security notes:
 * - Private keys are never read or stored
 * - No transaction is signed without user consent
 * - Address is only shown in truncated format
 */

const CHARS_SHORT = 6;

/**
 * Shorten an Ethereum address
 * @param {string} address - Full address
 * @returns {string} 0x1234...5678 format
 */
function truncateAddress(address) {
  if (!address || typeof address !== 'string') return '';
  const len = address.length;
  if (len < CHARS_SHORT * 2 + 2) return address;
  return `${address.slice(0, CHARS_SHORT + 2)}...${address.slice(-CHARS_SHORT)}`;
}

/**
 * Check if MetaMask/EVM provider exists
 * @returns {boolean}
 */
function hasProvider() {
  return typeof window !== 'undefined' && Boolean(window.ethereum);
}

/**
 * Connect to wallet
 * @returns {Promise<{ address: string } | { error: string }>}
 */
async function connect() {
  if (!hasProvider()) {
    return {
      error: 'Wallet not found. Please install MetaMask or a compatible wallet.',
    };
  }

  try {
    const accounts = await window.ethereum.request({
      method: 'eth_requestAccounts',
    });

    if (!accounts || accounts.length === 0) {
      return { error: 'Connection was rejected.' };
    }

    const address = accounts[0];
    if (!isValidAddress(address)) {
      return { error: 'An invalid address was returned.' };
    }

    return { address };
  } catch (err) {
    if (err.code === 4001) {
      return { error: 'Connection was rejected by the user.' };
    }
    if (err.code === -32002) {
      return { error: 'Connection request pending. Please check your wallet.' };
    }
    return {
      error: err.message || 'An error occurred while connecting.',
    };
  }
}

/**
 * Validate Ethereum address format
 * @param {string} address
 * @returns {boolean}
 */
function isValidAddress(address) {
  if (!address || typeof address !== 'string') return false;
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

/**
 * Get current chain ID
 * @returns {Promise<string | null>}
 */
async function getChainId() {
  if (!hasProvider()) return null;
  try {
    const chainId = await window.ethereum.request({ method: 'eth_chainId' });
    return chainId ? String(parseInt(chainId, 16)) : null;
  } catch {
    return null;
  }
}

/**
 * Get current connected address (if provider exists)
 * @returns {Promise<string | null>}
 */
async function getAddress() {
  if (!hasProvider()) return null;

  try {
    const accounts = await window.ethereum.request({
      method: 'eth_accounts',
    });
    return accounts?.[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Account change listener
 * @param {(address: string | null) => void} callback
 * @returns {() => void} Cleanup fonksiyonu
 */
function onAccountsChanged(callback) {
  if (!hasProvider()) return () => {};

  const handler = (accounts) => {
    const address = accounts?.[0] ?? null;
    callback(address);
  };

  window.ethereum.on('accountsChanged', handler);

  return () => {
    window.ethereum.removeListener?.('accountsChanged', handler);
  };
}

/**
 * Network (chain) change listener
 * @param {(chainId: string) => void} callback
 * @returns {() => void} Cleanup fonksiyonu
 */
function onChainChanged(callback) {
  if (!hasProvider()) return () => {};

  const handler = (chainId) => {
    callback(chainId);
  };

  window.ethereum.on('chainChanged', handler);

  return () => {
    window.ethereum.removeListener?.('chainChanged', handler);
  };
}

export {
  connect,
  getAddress,
  getChainId,
  truncateAddress,
  hasProvider,
  isValidAddress,
  onAccountsChanged,
  onChainChanged,
};
