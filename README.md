# Blockchain Account Manager

Modern web3 wallet dashboard for viewing assets, recent transactions, chart data, and AI-assisted market commentary.

## Features

- Wallet connect (EVM-compatible providers)
- Multi-chain asset and transaction fetching
- Safe order flow with EIP-712 signatures
- AI commentary proxy endpoint

## Tech Stack

- Frontend: Vanilla JS, HTML, CSS, Lightweight Charts
- Backend proxy: Node.js, Express
- Smart contracts: Solidity, Hardhat

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Create `.env` from sample:

```bash
cp .env.example .env
```

3. Fill required env values in `.env`:

- `PRIVATE_KEY`
- `RPC_URL`
- `GROQ_API_KEY`
- `GROQ_MODEL` (optional)
- `GROQ_PORT` (optional)

4. Run frontend static server:

```bash
npm run dev
```

5. Run AI proxy server in another terminal:

```bash
npm run groq-server
```

## Scripts

- `npm run dev` - local static frontend server
- `npm run compile` - compile smart contracts
- `npm run deploy` - deploy contracts with Hardhat
- `npm run groq-server` - start AI proxy server

## Security Notes

- Never commit secrets (`.env`, private keys, API keys).
- Rotate leaked keys immediately.
- Keep `frontend/js/groqConfig.local.js` local-only (ignored by git).

## Project Structure

- `frontend/` - UI code
- `blockchain/` - wallet and chain integration helpers
- `contracts/` - Solidity contracts
- `scripts/` - deployment scripts
- `server-groq.js` - AI proxy API server
