const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { ethers } = require('ethers');

const app = express();
const PORT = process.env.GROQ_PORT || 4000;
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';

app.use(cors());
app.use(express.json({ limit: '1mb' }));

function summarizeSeries(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return null;
  }
  const vals = points.map((p) => Number(p.value) || 0);
  const first = vals[0];
  const last = vals[vals.length - 1];
  const high = Math.max(...vals);
  const low = Math.min(...vals);
  const changeAbs = last - first;
  const changePct = first !== 0 ? (changeAbs / first) * 100 : 0;

  return { first, last, high, low, changeAbs, changePct };
}

function isAddress(value) {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{40}$/.test(value);
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/safeExecutionNonce', async (req, res) => {
  try {
    const contract = String(req.query.contract || '').trim();
    const user = String(req.query.user || '').trim();
    const rpcUrl = String(req.query.rpcUrl || process.env.RPC_URL || '').trim();

    if (!isAddress(contract) || !isAddress(user)) {
      return res.status(400).json({ error: 'Invalid contract or user address' });
    }
    if (!rpcUrl) {
      return res.status(400).json({ error: 'RPC_URL is not defined' });
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const abi = ['function getNonce(address user) view returns (uint256)'];
    const safeExecution = new ethers.Contract(contract, abi, provider);
    const nonce = await safeExecution.getNonce(user);

    return res.json({ nonce: nonce.toString() });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Nonce could not be read' });
  }
});

app.post('/api/groq-comment', async (req, res) => {
  try {
    if (!GROQ_API_KEY) {
      return res.status(500).json({ error: 'GROQ_API_KEY is not defined in .env' });
    }

    const { points, label } = req.body || {};
    const summary = summarizeSeries(points || []);
    if (!summary) {
      return res.status(400).json({ error: 'No valid chart data' });
    }

    const { first, last, high, low, changeAbs, changePct } = summary;
    const direction = changeAbs > 0 ? 'up' : changeAbs < 0 ? 'down' : 'sideways';

    const prompt = `
You are a crypto/trading assistant. Reply ONLY in English.

Asset: ${label || 'unknown'}
First price: ${first.toFixed(2)}
Last price: ${last.toFixed(2)}
High: ${high.toFixed(2)}
Low: ${low.toFixed(2)}
Total change: ${changeAbs.toFixed(2)} (${changePct.toFixed(2)}%)
Overall direction: ${direction}

RULES:
- You MUST write your entire response in English only. No Turkish or other languages.
- Do not return just a percentage, single word or single number.
- Write only 1 or 2 sentences. Sentences must be complete and meaningful.
- In the first sentence, describe the trend and recent move (rally/pullback/sideways, volatile or calm).
- In the second sentence, always warn about risk management, stop-loss and position sizing.
- Add a phrase similar to "this is not investment advice".
`;

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: 'system', content: 'You produce short, risk-aware market comments. You must always respond in English only. Never use Turkish.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 120,
        temperature: 0.7,
      }),
    });

    if (!groqRes.ok) {
      const text = await groqRes.text().catch(() => '');
      return res.status(groqRes.status).json({ error: text || 'Groq API error' });
    }

    const data = await groqRes.json();
    const comment = data?.choices?.[0]?.message?.content?.trim() || '';
    return res.json({ comment });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Unexpected error' });
  }
});

app.post('/api/groq-sentiment', async (req, res) => {
  try {
    if (!GROQ_API_KEY) {
      return res.status(500).json({ error: 'GROQ_API_KEY is not defined in .env' });
    }
    const { points, label } = req.body || {};
    const summary = summarizeSeries(points || []);
    if (!summary) {
      return res.status(400).json({ error: 'No valid chart data' });
    }

    const { first, last, high, low, changeAbs, changePct } = summary;
    const direction = changeAbs > 0 ? 'up' : changeAbs < 0 ? 'down' : 'sideways';

    const prompt = `
Using only price action, infer the overall market sentiment for ${label || 'this asset'}. Reply ONLY in English.

First price: ${first.toFixed(2)}
Last price: ${last.toFixed(2)}
High: ${high.toFixed(2)}
Low: ${low.toFixed(2)}
Total change: ${changeAbs.toFixed(2)} (${changePct.toFixed(2)}%)
Overall direction: ${direction}

RULES:
- You MUST write your entire response in English only. No Turkish or other languages.
- Write 1 or 2 sentences.
- Include a sentiment label like "the market looks cautious / optimistic / indecisive right now".
- State that this is an approximate sentiment based only on price; you do not have access to real-time news.
- Refer to on-chain activity and social media only in general terms. Add a phrase like "this is not investment advice".
`;

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: 'system', content: 'You produce short market sentiment summaries. You must always respond in English only. Never use Turkish.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 120,
        temperature: 0.7,
      }),
    });

    if (!groqRes.ok) {
      const text = await groqRes.text().catch(() => '');
      return res.status(groqRes.status).json({ error: text || 'Groq API error' });
    }

    const data = await groqRes.json();
    const comment = data?.choices?.[0]?.message?.content?.trim() || '';
    return res.json({ comment });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Unexpected error' });
  }
});

app.listen(PORT, () => {
  console.log(`Groq proxy server listening on http://localhost:${PORT}`);
});
