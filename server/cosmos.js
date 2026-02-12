// Cosmos DB integration for Meeting Insights
// Falls back to in-memory storage if no connection string is configured

let cosmosClient = null;
let cosmosContainer = null;
let cosmosAvailable = false;

// Read config lazily so .env file has time to load
function getCosmosConfig() {
  return {
    endpoint: process.env.COSMOS_ENDPOINT || 'https://amp-tracker-ad-cosmos.documents.azure.com:443/',
    database: process.env.COSMOS_DATABASE || 'core',
    container: process.env.COSMOS_CONTAINER || 'meeting-insights',
  };
}

async function initCosmos() {
  const { endpoint, database, container } = getCosmosConfig();
  if (!endpoint) {
    console.log('Cosmos DB: No endpoint configured, using in-memory storage');
    return false;
  }
  try {
    const { CosmosClient } = await import('@azure/cosmos');
    const { DefaultAzureCredential } = await import('@azure/identity');
    const credential = new DefaultAzureCredential();
    cosmosClient = new CosmosClient({ endpoint, aadCredentials: credential });

    const db = cosmosClient.database(database);
    const cont = db.container(container);
    await cont.read();
    cosmosContainer = cont;
    cosmosAvailable = true;
    console.log(`Cosmos DB: Connected to ${database}/${container}`);
    return true;
  } catch (err) {
    console.error('Cosmos DB: Connection failed, using in-memory storage.', err.message);
    return false;
  }
}

// Query interactions for a partner from Cosmos
async function getInteractionsFromCosmos(partnerId) {
  if (!cosmosAvailable) return null;
  try {
    const query = {
      query: 'SELECT * FROM c WHERE c.label = "PartnerInteraction" AND c.partnerId = @partnerId ORDER BY c.Date DESC',
      parameters: [{ name: '@partnerId', value: partnerId }],
    };
    const { resources } = await cosmosContainer.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();
    return resources.map(r => ({
      id: r.id,
      partnerId: r.partnerId,
      partnerName: r.Name || '',
      type: r.Type || 'meeting',
      date: r.Date,
      notes: r.Notes || '',
      actionItems: Array.isArray(r.FollowUps) ? r.FollowUps : (r.FollowUps ? [{ id: r.id, text: String(r.FollowUps), status: 'open' }] : []),
      topic: r.Topic || '',
      user: r.User || '',
      images: r.Images || [],
    }));
  } catch (err) {
    console.error('Cosmos query error:', err.message);
    return null;
  }
}

// Save interaction to Cosmos
async function saveInteractionToCosmos(interaction) {
  if (!cosmosAvailable) return null;
  try {
    const cosmosDoc = {
      id: interaction.id,
      partnerId: interaction.partnerId,
      label: 'PartnerInteraction',
      Name: interaction.partnerName || null,
      Type: interaction.type || 'Meeting',
      Date: interaction.date,
      Topic: interaction.topic || '',
      User: interaction.user || 'meeting-insights-dashboard',
      Notes: interaction.notes,
      FollowUps: interaction.actionItems || null,
      Images: interaction.images || [],
    };
    const { resource } = await cosmosContainer.items.upsert(cosmosDoc);
    return resource;
  } catch (err) {
    console.error('Cosmos save error:', err.message);
    return null;
  }
}

// Get partners list from Cosmos (optional name filter)
async function getPartnersFromCosmos(nameFilter) {
  if (!cosmosAvailable) return null;
  try {
    let query;
    if (nameFilter) {
      query = {
        query: 'SELECT * FROM c WHERE c.label = "Partner" AND CONTAINS(LOWER(c.Name), LOWER(@name)) ORDER BY c.LastInteraction DESC',
        parameters: [{ name: '@name', value: nameFilter }],
      };
    } else {
      query = {
        query: 'SELECT * FROM c WHERE c.label = "Partner" ORDER BY c.LastInteraction DESC',
      };
    }
    const { resources } = await cosmosContainer.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();
    return resources;
  } catch (err) {
    console.error('Cosmos partners query error:', err.message);
    return null;
  }
}

// Get interactions for a calendar month
async function getCalendarInteractions(year, month) {
  if (!cosmosAvailable) return null;
  try {
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const endMonth = month === 12 ? 1 : month + 1;
    const endYear = month === 12 ? year + 1 : year;
    const endDate = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;
    const query = {
      query: 'SELECT * FROM c WHERE c.label = "PartnerInteraction" AND c.Date >= @start AND c.Date < @end ORDER BY c.Date ASC',
      parameters: [
        { name: '@start', value: startDate },
        { name: '@end', value: endDate },
      ],
    };
    const { resources } = await cosmosContainer.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();
    return resources.map(r => ({
      id: r.id,
      partnerId: r.partnerId,
      partnerName: r.Name || '',
      type: r.Type || 'meeting',
      date: r.Date,
      notes: r.Notes || '',
      actionItems: Array.isArray(r.FollowUps) ? r.FollowUps : (r.FollowUps ? [{ id: r.id, text: String(r.FollowUps), status: 'open' }] : []),
      topic: r.Topic || '',
      user: r.User || '',
    }));
  } catch (err) {
    console.error('Cosmos calendar query error:', err.message);
    return null;
  }
}

// Save a cached meeting from WorkIQ/M365
async function saveMeetingToCosmos(meeting) {
  if (!cosmosAvailable) return null;
  try {
    const doc = {
      id: meeting.id || crypto.randomUUID(),
      partnerId: meeting.partnerId || 'unknown',
      label: 'Meeting',
      Title: meeting.title,
      Date: meeting.date,
      Time: meeting.time || '',
      EndTime: meeting.endTime || '',
      Organizer: meeting.organizer || '',
      Attendees: meeting.attendees || [],
      Source: 'workiq',
      EventId: meeting.eventId || '',
      HasTranscript: meeting.hasTranscript || false,
      TranscriptSummary: meeting.transcriptSummary || '',
      PartnerName: meeting.partnerName || '',
    };
    const { resource } = await cosmosContainer.items.upsert(doc);
    return resource;
  } catch (err) {
    console.error('Cosmos save meeting error:', err.message);
    return null;
  }
}

// Save multiple meetings at once
async function saveMeetingsToCosmos(meetings) {
  if (!cosmosAvailable) return [];
  const saved = [];
  for (const m of meetings) {
    const result = await saveMeetingToCosmos(m);
    if (result) saved.push(result);
  }
  return saved;
}

// Get cached meetings for a calendar month
async function getMeetingsFromCosmos(year, month) {
  if (!cosmosAvailable) return null;
  try {
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const endMonth = month === 12 ? 1 : month + 1;
    const endYear = month === 12 ? year + 1 : year;
    const endDate = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;
    const query = {
      query: 'SELECT * FROM c WHERE c.label = "Meeting" AND c.Date >= @start AND c.Date < @end ORDER BY c.Date ASC',
      parameters: [
        { name: '@start', value: startDate },
        { name: '@end', value: endDate },
      ],
    };
    const { resources } = await cosmosContainer.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();
    return resources;
  } catch (err) {
    console.error('Cosmos meetings query error:', err.message);
    return null;
  }
}

// Get cached meetings by partner
async function getMeetingsByPartner(partnerName) {
  if (!cosmosAvailable) return null;
  try {
    const query = {
      query: 'SELECT * FROM c WHERE c.label = "Meeting" AND CONTAINS(LOWER(c.Title), LOWER(@name)) ORDER BY c.Date DESC',
      parameters: [{ name: '@name', value: partnerName }],
    };
    const { resources } = await cosmosContainer.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();
    return resources;
  } catch (err) {
    console.error('Cosmos partner meetings query error:', err.message);
    return null;
  }
}

export {
  initCosmos,
  cosmosAvailable,
  getInteractionsFromCosmos,
  saveInteractionToCosmos,
  getPartnersFromCosmos,
  getCalendarInteractions,
  saveMeetingToCosmos,
  saveMeetingsToCosmos,
  getMeetingsFromCosmos,
  getMeetingsByPartner,
};
