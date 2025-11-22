// server.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const CoinbasePro = require('coinbase-pro'); // npm package 'coinbase-pro'
const app = express();

// TradingView posts text payload by default; accept text and json
app.use(bodyParser.text({ type: '*/*' }));
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const TOKEN = process.env.WEBHOOK_TOKEN || '';
const SANDBOX = (process.env.COINBASE_SANDBOX === 'true');

// Configure Coinbase Pro client
const apiURI = SANDBOX ? 'https://api-public.sandbox.pro.coinbase.com' : 'https://api.pro.coinbase.com';
const client = new CoinbasePro.AuthenticatedClient(
  process.env.COINBASE_KEY,
  process.env.COINBASE_SECRET,
  process.env.COINBASE_PASSPHRASE,
  apiURI
);

// Helper: parse TradingView message like "symbol: BTC-USD; action: buy; amount: 10.0"
function parseMessage(text) {
  const obj = {};
  // split by semicolon, then key:value
  text.split(';').forEach(part => {
    const kv = part.split(':');
    if (kv.length >= 2) {
      const key = kv[0].trim().toLowerCase();
      const val = kv.slice(1).join(':').trim();
      obj[key] = val;
    }
  });
  return obj;
}

// Convert amount (USD) to size (base currency units) using current market price (market order)
async function amountUsdToSize(symbol, amountUsd) {
  // symbol like "BTC-USD" or "BTC-USD"
  const book = await client.getProductTicker(symbol);
  // price as string
  const price = parseFloat(book.price || book.price_24h || 0);
  if (!price || isNaN(price)) throw new Error('Invalid price');
  return parseFloat((amountUsd / price).toFixed(8)); // keep precision; adjust for your product
}

app.post('/webhook', async (req, res) => {
  try {
    // Verify token (we use a token in query string)
    const token = req.query.token || '';
    if (!TOKEN || token !== TOKEN) {
      console.warn('Webhook token missing/invalid');
      return res.status(401).send('Unauthorized');
    }

    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    // Some users send JSON: { "message": "symbol: ..."}; handle both
    let text = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.message) text = parsed.message;
      else if (parsed && parsed.text) text = parsed.text;
    } catch (_) {
      // raw is not JSON — keep it
    }

    const msg = parseMessage(text);
    const symbol = (msg.symbol || msg.pair || msg.product || '').toUpperCase();
    const action = (msg.action || '').toLowerCase(); // buy or sell
    const amount = parseFloat(msg.amount || msg.size || msg.usd || 0);

    if (!symbol || !['buy','sell'].includes(action) || !amount || isNaN(amount)) {
      console.warn('Bad message', msg);
      return res.status(400).send('Bad request - check message format');
    }

    // Convert USD amount to base size
    const size = await amountUsdToSize(symbol, amount);

    // Build order body (market order)
    const order = {
      side: action,
      product_id: symbol,
      type: 'market',
      size: size.toString()
      // you can instead use 'funds' = amount (USD) for market buy to spend USD
    };

    // Place order
    const placed = await client.placeOrder(order);
    console.log('Order placed:', placed);

    return res.status(200).json({ ok: true, order: placed });
  } catch (err) {
    console.error('Webhook error:', err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, error: (err && err.message) || String(err) });
  }
});

app.get('/', (req, res) => res.send('TradingView -> Coinbase webhook running'));

app.listen(PORT, () => console.log(`Listening on ${PORT}`));
