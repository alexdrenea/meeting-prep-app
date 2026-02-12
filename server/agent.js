// Agent engine: Azure OpenAI with tool calling for partner/meeting data
import { getInteractionsFromCosmos, saveInteractionToCosmos, getPartnersFromCosmos, cosmosAvailable, saveMeetingsToCosmos, getMeetingsFromCosmos, getMeetingsByPartner } from './cosmos.js';
import { askWorkIQ, workiqAvailable } from './workiq.js';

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
  {
    type: 'function',
    function: {
      name: 'get_m365_context',
      description: 'Query Microsoft 365 via WorkIQ for meetings, emails, Teams messages, documents, and people information. Use this to find calendar events, meeting transcripts, email threads, shared documents, and Teams conversations about a partner or topic. Great for meeting prep and getting recent context.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Natural language question about M365 data. Examples: "List my meetings with OpenText in the last 2 months", "What emails about Avanade were sent this week?", "Get transcript summary from my Jan 8 meeting with OpenText"' },
        },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_meetings_to_cache',
      description: 'Save a list of meetings to the local cache (Cosmos DB) so they appear on the calendar. Call this after retrieving meetings from M365 to cache them for future use. Each meeting needs at minimum: title, date, and partnerName.',
      parameters: {
        type: 'object',
        properties: {
          meetings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Meeting title' },
                date: { type: 'string', description: 'Meeting date in YYYY-MM-DD format' },
                time: { type: 'string', description: 'Start time (e.g. 10:00 AM)' },
                endTime: { type: 'string', description: 'End time' },
                organizer: { type: 'string', description: 'Meeting organizer' },
                attendees: { type: 'array', items: { type: 'string' }, description: 'List of attendee names' },
                partnerName: { type: 'string', description: 'Partner/company name' },
                partnerId: { type: 'string', description: 'Partner ID if known' },
                hasTranscript: { type: 'boolean', description: 'Whether transcript is available' },
              },
              required: ['title', 'date'],
            },
            description: 'Array of meetings to save',
          },
        },
        required: ['meetings'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_notes_from_transcript',
      description: 'Create structured meeting notes from a transcript summary. Extracts key discussion points, decisions, and action items and saves as a PartnerInteraction in Cosmos DB. Use after getting a transcript from M365.',
      parameters: {
        type: 'object',
        properties: {
          partnerId: { type: 'string', description: 'Partner ID' },
          partnerName: { type: 'string', description: 'Partner name' },
          meetingTitle: { type: 'string', description: 'Original meeting title' },
          meetingDate: { type: 'string', description: 'Meeting date (YYYY-MM-DD)' },
          summary: { type: 'string', description: 'Structured summary of the meeting (key topics, decisions, outcomes)' },
          actionItems: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                assignee: { type: 'string' },
                dueDate: { type: 'string' },
              },
            },
            description: 'Action items extracted from transcript',
          },
          attendees: { type: 'array', items: { type: 'string' }, description: 'Meeting attendees' },
        },
        required: ['partnerId', 'partnerName', 'meetingTitle', 'meetingDate', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_cached_meetings',
      description: 'Get previously cached meetings from the local database. Use this first before querying M365 to check if meetings are already saved. Can filter by month or partner name.',
      parameters: {
        type: 'object',
        properties: {
          year: { type: 'number', description: 'Year (e.g. 2026)' },
          month: { type: 'number', description: 'Month (1-12)' },
          partnerName: { type: 'string', description: 'Filter by partner name (optional, alternative to year/month)' },
        },
      },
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
    case 'get_m365_context': {
      if (!workiqAvailable()) {
        // Try lazy reconnect
        const { initWorkIQ } = await import('./workiq.js');
        await initWorkIQ();
        if (!workiqAvailable()) {
          return JSON.stringify({ 
            error: 'WorkIQ (M365) not connected. This usually means the WorkIQ MCP server failed to start. Ensure @microsoft/workiq is installed (npm i -g @microsoft/workiq), EULA is accepted (workiq accept-eula), and you are signed into M365. Restart the server after fixing.',
            hint: 'Run: npx -y @microsoft/workiq mcp — in a terminal to test the connection separately.'
          });
        }
      }
      try {
        const result = await askWorkIQ(args.question);
        return result;
      } catch (err) {
        return JSON.stringify({ error: `WorkIQ error: ${err.message}` });
      }
    }
    case 'save_meetings_to_cache': {
      const meetings = args.meetings || [];
      if (meetings.length === 0) return JSON.stringify({ error: 'No meetings provided' });
      const toSave = meetings.map(m => ({
        id: `mtg-${m.date}-${m.title.replace(/[^a-zA-Z0-9]/g, '').substring(0, 30).toLowerCase()}`,
        title: m.title,
        date: m.date,
        time: m.time || '',
        endTime: m.endTime || '',
        organizer: m.organizer || '',
        attendees: m.attendees || [],
        partnerName: m.partnerName || '',
        partnerId: m.partnerId || 'unknown',
        hasTranscript: m.hasTranscript || false,
      }));
      const saved = await saveMeetingsToCosmos(toSave);
      return JSON.stringify({ success: true, saved: saved.length, total: meetings.length });
    }
    case 'create_notes_from_transcript': {
      const interaction = {
        id: crypto.randomUUID(),
        partnerId: args.partnerId || 'unknown',
        label: 'PartnerInteraction',
        Name: args.partnerName,
        Date: args.meetingDate,
        Type: 'Meeting',
        Topic: args.meetingTitle,
        Notes: args.summary,
        FollowUps: (args.actionItems || []).map(a => ({
          text: a.text,
          assignee: a.assignee || '',
          dueDate: a.dueDate || '',
          status: 'open',
        })),
        Attendees: args.attendees || [],
        User: 'agent-transcript',
        Source: 'workiq-transcript',
      };
      const saved = await saveInteractionToCosmos(interaction);
      return saved ? JSON.stringify({ success: true, id: interaction.id, message: `Meeting notes created for "${args.meetingTitle}"` }) : JSON.stringify({ error: 'Failed to save notes' });
    }
    case 'get_cached_meetings': {
      if (args.partnerName) {
        const results = await getMeetingsByPartner(args.partnerName);
        return results !== null ? JSON.stringify(results, null, 2) : JSON.stringify({ error: 'Cosmos DB not connected' });
      }
      if (args.year && args.month) {
        const results = await getMeetingsFromCosmos(args.year, args.month);
        return results !== null ? JSON.stringify(results, null, 2) : JSON.stringify({ error: 'Cosmos DB not connected' });
      }
      return JSON.stringify({ error: 'Provide year+month or partnerName' });
    }
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

const SYSTEM_PROMPT = `You are a Meeting Insights Assistant helping a Microsoft partner-facing employee prepare for and track partner meetings.

You have access to the following data sources:
- **PMX CRM** (via search_partner, get_partner_projects): Search for partners and their active projects/engagements
- **Cosmos DB** (via search_partners_cosmos, get_partner_interactions, list_all_partners): Your local partner database with interaction history, meeting notes, follow-ups
- **Microsoft 365** (via get_m365_context): Query Outlook calendar, meeting transcripts, emails, Teams messages, and shared documents. This is your most powerful tool for meeting data.
- **Meeting Cache** (via get_cached_meetings, save_meetings_to_cache): Local cache of meetings from M365. Check cache first before querying M365.
- **Save Notes** (via save_meeting_note, create_notes_from_transcript): Save meeting notes and action items to Cosmos DB

Key workflows:
1. **Loading meetings for calendar**: Query M365 for meetings in a time range, then save them to cache with save_meetings_to_cache. Always include structured data (date in YYYY-MM-DD, time, attendees, partner name).
2. **Meeting prep**: Search partner in PMX + get Cosmos interactions + query M365 for recent meetings/emails/docs about the partner.
3. **Transcript to notes**: Get transcript from M365, extract key points and action items, save with create_notes_from_transcript.
4. **Check cache first**: Before querying M365, check get_cached_meetings to avoid redundant queries.

When returning meeting data, always format dates as YYYY-MM-DD so the calendar can parse them.
When saving meetings to cache, always call save_meetings_to_cache with structured data after retrieving from M365.
Be concise and actionable. Focus on what matters for the meeting.`;

// Main agent function: runs the tool-calling loop
export async function runAgent(messages, onChunk) {
  if (!agentConfigured()) {
    throw new Error('Azure OpenAI not configured');
  }

  const { endpoint, deployment, apiVersion } = getConfig();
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

    // Always use Azure AD token via DefaultAzureCredential
    const token = await getAzureToken();
    if (!token) throw new Error('Failed to get Azure AD token');
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    };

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
