// Agent engine: Azure OpenAI with tool calling for partner/meeting data
import { getInteractionsFromCosmos, saveInteractionToCosmos, getPartnersFromCosmos, cosmosAvailable } from './cosmos.js';

// Cached token for Azure AD auth
let cachedToken = null;
let tokenExpiry = 0;

async function getAzureToken() {
  if (cachedToken && Date.now() < tokenExpiry - 60000) return cachedToken;
  try {
    const { DefaultAzureCredential } = await import('@azure/identity');
    const credential = new DefaultAzureCredential();
    const token = await credential.getToken('https://cognitiveservices.azure.com/.default');
    cachedToken = token.token;
    tokenExpiry = token.expiresOnTimestamp;
    return cachedToken;
  } catch (err) {
    console.error('Azure token error:', err.message);
    return null;
  }
}

// Read env lazily so .env file has time to load
function getConfig() {
  return {
    endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    deployment: process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-4o',
    apiKey: process.env.AZURE_OPENAI_KEY,
    apiVersion: process.env.AZURE_OPENAI_API_VERSION || '2025-01-01-preview',
    pmxBase: process.env.PMX_BASE_URL || 'https://amp-tracker-ad-apim.azure-api.net/pmx',
    pmxKey: process.env.PMX_SUBSCRIPTION_KEY || '',
  };
}

export function agentConfigured() {
  const { endpoint } = getConfig();
  return !!endpoint;
}

// PMX helper (reused from server.js context)
async function pmxFetch(path, params = {}) {
  const { pmxBase, pmxKey } = getConfig();
  const url = new URL(`${pmxBase}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url, {
    headers: { 'Ocp-Apim-Subscription-Key': pmxKey },
  });
  if (!res.ok) throw new Error(`PMX ${res.status}: ${await res.text()}`);
  return res.json();
}

// Tool definitions for Azure OpenAI
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_partner',
      description: 'Search for a partner/customer account in PMX CRM by name. Returns matching accounts with MPN ID, OCP ID, and assigned PDMs/PTSs.',
      parameters: {
        type: 'object',
        properties: {
          partnerName: { type: 'string', description: 'Name of the partner to search for' },
        },
        required: ['partnerName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_partner_projects',
      description: 'Get all projects/engagements for a partner from PMX CRM. Requires the OCP ID.',
      parameters: {
        type: 'object',
        properties: {
          partnerId: { type: 'string', description: 'The OCP ID of the partner' },
        },
        required: ['partnerId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_partner_interactions',
      description: 'Get past meeting notes and interaction history for a partner from Cosmos DB. Use this to look up what was discussed in previous meetings.',
      parameters: {
        type: 'object',
        properties: {
          partnerId: { type: 'string', description: 'The partner ID (OcpCrmId) to look up interactions for' },
        },
        required: ['partnerId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_partners_cosmos',
      description: 'Search for partners stored in Cosmos DB by name. Returns partner records with IDs, MPN, country, PDM, PTS, and offer/publisher info. Use this to find a partner ID for further queries.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Partial name to search for (case-insensitive)' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_meeting_note',
      description: 'Save a new meeting note/interaction for a partner. Stores in Cosmos DB.',
      parameters: {
        type: 'object',
        properties: {
          partnerId: { type: 'string', description: 'Partner ID' },
          partnerName: { type: 'string', description: 'Partner display name' },
          type: { type: 'string', enum: ['meeting', 'email', 'chat', 'in-person', 'other'], description: 'Type of interaction' },
          topic: { type: 'string', description: 'Meeting topic/subject' },
          notes: { type: 'string', description: 'Meeting notes content' },
          followUps: {
            type: 'array',
            items: { type: 'object', properties: { text: { type: 'string' }, assignee: { type: 'string' }, dueDate: { type: 'string' } } },
            description: 'Follow-up action items',
          },
        },
        required: ['partnerId', 'partnerName', 'type', 'notes'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_all_partners',
      description: 'List all partners tracked in Cosmos DB. Returns a summary of all partner records. Use when user asks about their portfolio or all partners.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

// Tool execution
async function executeTool(name, args) {
  switch (name) {
    case 'search_partner': {
      const results = await pmxFetch('/account/search', { partnerName: args.partnerName });
      const sorted = results.sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 10);
      return JSON.stringify(sorted, null, 2);
    }
    case 'get_partner_projects': {
      const results = await pmxFetch(`/account/${args.partnerId}/projects`);
      return JSON.stringify(Array.isArray(results) ? results : [], null, 2);
    }
    case 'get_partner_interactions': {
      const results = await getInteractionsFromCosmos(args.partnerId);
      if (results === null) return JSON.stringify({ error: 'Cosmos DB not connected', data: [] });
      return JSON.stringify(results, null, 2);
    }
    case 'search_partners_cosmos': {
      const results = await getPartnersFromCosmos(args.name);
      if (results === null) return JSON.stringify({ error: 'Cosmos DB not connected', data: [] });
      return JSON.stringify(results, null, 2);
    }
    case 'save_meeting_note': {
      const interaction = {
        id: crypto.randomUUID(),
        partnerId: args.partnerId,
        label: 'PartnerInteraction',
        Name: args.partnerName,
        Date: new Date().toISOString(),
        Type: args.type,
        Topic: args.topic || '',
        Notes: args.notes,
        FollowUps: args.followUps || [],
        User: 'agent',
      };
      const saved = await saveInteractionToCosmos(interaction);
      return saved ? JSON.stringify({ success: true, id: interaction.id }) : JSON.stringify({ error: 'Failed to save' });
    }
    case 'list_all_partners': {
      const results = await getPartnersFromCosmos('');
      if (results === null) return JSON.stringify({ error: 'Cosmos DB not connected' });
      const summary = results.map(p => ({
        name: p.Name,
        partnerId: p.partnerId,
        mpnId: p.MpnId,
        country: p.Country,
        pdm: p.PdmName,
        lastInteraction: p.LastInteraction,
      }));
      return JSON.stringify(summary, null, 2);
    }
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

const SYSTEM_PROMPT = `You are a Meeting Insights Assistant helping a Microsoft partner-facing employee prepare for and track partner meetings.

You have access to the following data sources:
- **PMX CRM** (via search_partner, get_partner_projects): Search for partners and their active projects/engagements
- **Cosmos DB** (via search_partners_cosmos, get_partner_interactions, list_all_partners): Your local partner database with interaction history, meeting notes, follow-ups
- **Save Notes** (via save_meeting_note): Save new meeting notes and action items

When answering questions:
1. Use tools proactively to look up data — don't guess
2. When a user mentions a partner, search for them first to get their IDs
3. For meeting prep, gather projects AND past interactions
4. Present data in a clear, structured format with key highlights
5. Track action items and follow-ups
6. If Cosmos DB has richer partner data (offers, publishers), include that context

Always be concise and actionable. Focus on what matters for the meeting.`;

// Main agent function: runs the tool-calling loop
export async function runAgent(messages, onChunk) {
  if (!agentConfigured()) {
    throw new Error('Azure OpenAI not configured');
  }

  const { endpoint, deployment, apiKey, apiVersion } = getConfig();
  const url = `${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`;

  // Build full message history with system prompt
  const fullMessages = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...messages,
  ];

  let iteration = 0;
  const MAX_ITERATIONS = 10;

  while (iteration < MAX_ITERATIONS) {
    iteration++;

    const body = {
      messages: fullMessages,
      tools: TOOLS,
      tool_choice: 'auto',
      stream: true,
    };

    // Use Azure AD token if key auth is unavailable
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers['api-key'] = apiKey;
    } else {
      const token = await getAzureToken();
      if (!token) throw new Error('Failed to get Azure AD token');
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Azure OpenAI ${response.status}: ${errText}`);
    }

    // Parse SSE stream
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let assistantContent = '';
    let toolCalls = [];
    let finishReason = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
        try {
          const data = JSON.parse(line.slice(6));
          const delta = data.choices?.[0]?.delta;
          finishReason = data.choices?.[0]?.finish_reason || finishReason;

          if (delta?.content) {
            assistantContent += delta.content;
            onChunk({ type: 'content', text: delta.content });
          }

          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              if (tc.index !== undefined) {
                while (toolCalls.length <= tc.index) {
                  toolCalls.push({ id: '', function: { name: '', arguments: '' } });
                }
                if (tc.id) toolCalls[tc.index].id = tc.id;
                if (tc.function?.name) toolCalls[tc.index].function.name = tc.function.name;
                if (tc.function?.arguments) toolCalls[tc.index].function.arguments += tc.function.arguments;
              }
            }
          }
        } catch {}
      }
    }

    // If no tool calls, we're done
    if (finishReason !== 'tool_calls' || toolCalls.length === 0) {
      return assistantContent;
    }

    // Execute tool calls
    fullMessages.push({
      role: 'assistant',
      content: assistantContent || null,
      tool_calls: toolCalls.map(tc => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.function.name, arguments: tc.function.arguments },
      })),
    });

    for (const tc of toolCalls) {
      const toolName = tc.function.name;
      let args;
      try {
        args = JSON.parse(tc.function.arguments);
      } catch {
        args = {};
      }

      onChunk({ type: 'tool_start', tool: toolName, args });

      let result;
      try {
        result = await executeTool(toolName, args);
      } catch (err) {
        result = JSON.stringify({ error: err.message });
      }

      onChunk({ type: 'tool_end', tool: toolName });

      fullMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }

    // Reset for next iteration (model will process tool results)
    assistantContent = '';
    toolCalls = [];
    finishReason = null;
  }

  return 'Reached maximum tool iterations.';
}
