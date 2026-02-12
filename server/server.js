import express from 'express';
import cors from 'cors';
import { readFileSync } from 'fs';
import { initCosmos, cosmosAvailable, getInteractionsFromCosmos, saveInteractionToCosmos, getPartnersFromCosmos, getCalendarInteractions, getMeetingsFromCosmos } from './cosmos.js';
import { runAgent, agentConfigured } from './agent.js';
import { initWorkIQ, workiqAvailable } from './workiq.js';

// Load .env
try {
  const envContent = readFileSync(new URL('.env', import.meta.url), 'utf-8');
  envContent.split('\n').forEach(line => {
    const [key, ...vals] = line.split('=');
    if (key && vals.length) process.env[key.trim()] = vals.join('=').trim();
  });
} catch {}

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Config
const PMX_BASE = process.env.PMX_BASE_URL || 'https://amp-tracker-ad-apim.azure-api.net/pmx';
const PMX_KEY = process.env.PMX_SUBSCRIPTION_KEY || '';

// PMX API helper
async function pmxFetch(path, params = {}) {
  const url = new URL(`${PMX_BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url, {
    headers: { 'Ocp-Apim-Subscription-Key': PMX_KEY },
  });
  if (!res.ok) throw new Error(`PMX ${res.status}: ${await res.text()}`);
  return res.json();
}

// ── Partner Routes ──

app.get('/api/partners/search', async (req, res) => {
  try {
    const { name } = req.query;
    if (!name) return res.status(400).json({ error: 'name parameter required' });
    const results = await pmxFetch('/account/search', { partnerName: name });
    // Sort by score descending
    const sorted = results.sort((a, b) => (b.score || 0) - (a.score || 0));
    res.json(sorted);
  } catch (err) {
    console.error('Partner search error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/partners/:partnerId/projects', async (req, res) => {
  try {
    const results = await pmxFetch(`/account/${req.params.partnerId}/projects`);
    res.json(Array.isArray(results) ? results : []);
  } catch (err) {
    console.error('Projects error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Interaction Routes (Cosmos DB with in-memory fallback) ──

const interactions = new Map();

app.get('/api/partners/:partnerId/interactions', async (req, res) => {
  // Try Cosmos first
  const cosmosResults = await getInteractionsFromCosmos(req.params.partnerId);
  if (cosmosResults !== null) {
    return res.json(cosmosResults);
  }
  // Fallback to in-memory
  const partnerInteractions = [];
  for (const [, interaction] of interactions) {
    if (interaction.partnerId === req.params.partnerId) {
      partnerInteractions.push(interaction);
    }
  }
  partnerInteractions.sort((a, b) => new Date(b.date) - new Date(a.date));
  res.json(partnerInteractions);
});

app.post('/api/interactions', async (req, res) => {
  const interaction = {
    id: crypto.randomUUID(),
    ...req.body,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  // Try Cosmos first
  const cosmosSaved = await saveInteractionToCosmos(interaction);
  // Always save to in-memory as well
  interactions.set(interaction.id, interaction);
  res.status(201).json(interaction);
});

app.put('/api/interactions/:id', (req, res) => {
  const existing = interactions.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const updated = { ...existing, ...req.body, updatedAt: new Date().toISOString() };
  interactions.set(req.params.id, updated);
  res.json(updated);
});

app.put('/api/interactions/:interactionId/actions/:actionId', (req, res) => {
  const interaction = interactions.get(req.params.interactionId);
  if (!interaction) return res.status(404).json({ error: 'Interaction not found' });
  const actionIdx = (interaction.actionItems || []).findIndex(a => a.id === req.params.actionId);
  if (actionIdx === -1) return res.status(404).json({ error: 'Action item not found' });
  interaction.actionItems[actionIdx] = { ...interaction.actionItems[actionIdx], ...req.body };
  interaction.updatedAt = new Date().toISOString();
  interactions.set(interaction.id, interaction);
  res.json(interaction.actionItems[actionIdx]);
});

// ── Chat Agent ──

app.post('/api/chat', async (req, res) => {
  if (!agentConfigured()) {
    return res.status(503).json({ error: 'Azure OpenAI not configured' });
  }

  const { messages } = req.body;
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages array required' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    await runAgent(messages, (chunk) => {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    });
    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
  } catch (err) {
    console.error('Chat error:', err.message);
    res.write(`data: ${JSON.stringify({ type: 'error', text: err.message })}\n\n`);
  }
  res.end();
});

// ── Health ──

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', sources: { pmx: !!PMX_KEY, cosmos: cosmosAvailable, smp: false, agent: agentConfigured(), workiq: workiqAvailable() } });
});

// ── All interactions (for dashboard) ──

app.get('/api/interactions/recent', (req, res) => {
  const all = [];
  for (const [, interaction] of interactions) {
    all.push(interaction);
  }
  all.sort((a, b) => new Date(b.date) - new Date(a.date));
  res.json(all.slice(0, 20));
});

// ── Calendar interactions (by month) ──

app.get('/api/interactions/calendar', async (req, res) => {
  const { year, month } = req.query;
  if (!year || !month) return res.status(400).json({ error: 'year and month required' });

  const y = parseInt(year), m = parseInt(month);
  const results = { interactions: [], meetings: [] };

  // Get interactions from Cosmos
  const cosmosResults = await getCalendarInteractions(y, m);
  if (cosmosResults !== null) {
    results.interactions = cosmosResults;
  } else {
    // Fallback to in-memory
    const monthStr = `${year}-${String(month).padStart(2, '0')}`;
    for (const [, interaction] of interactions) {
      if (interaction.date && interaction.date.startsWith(monthStr)) {
        results.interactions.push(interaction);
      }
    }
  }

  // Get cached meetings
  const meetingResults = await getMeetingsFromCosmos(y, m);
  if (meetingResults !== null) {
    results.meetings = meetingResults;
  }

  res.json(results);
});

// ── Start ──

async function start() {
  await initCosmos();
  await initWorkIQ();
  app.listen(PORT, () => {
    console.log(`Meeting Insights API running on http://localhost:${PORT}`);
    console.log(`PMX configured: ${!!PMX_KEY} | Cosmos: ${cosmosAvailable} | WorkIQ: ${workiqAvailable()}`);
  });
}

start();
