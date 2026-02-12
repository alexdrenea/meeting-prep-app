// Cosmos DB integration for Meeting Insights
// Falls back to in-memory storage if no connection string is configured

const COSMOS_ENDPOINT = process.env.COSMOS_ENDPOINT || 'https://amp-tracker-ad-cosmos.documents.azure.com:443/';
const COSMOS_KEY = process.env.COSMOS_KEY || '';
const COSMOS_DATABASE = process.env.COSMOS_DATABASE || 'core';
const COSMOS_CONTAINER = process.env.COSMOS_CONTAINER || 'meeting-insights';

let cosmosClient = null;
let cosmosContainer = null;
let cosmosAvailable = false;

async function initCosmos() {
  if (!COSMOS_ENDPOINT) {
    console.log('Cosmos DB: No endpoint configured, using in-memory storage');
    return false;
  }
  try {
    const { CosmosClient } = await import('@azure/cosmos');

    if (COSMOS_KEY) {
      cosmosClient = new CosmosClient({ endpoint: COSMOS_ENDPOINT, key: COSMOS_KEY });
    } else {
      // DefaultAzureCredential (managed identity / az cli)
      const { DefaultAzureCredential } = await import('@azure/identity');
      const credential = new DefaultAzureCredential();
      cosmosClient = new CosmosClient({ endpoint: COSMOS_ENDPOINT, aadCredentials: credential });
    }

    const database = cosmosClient.database(COSMOS_DATABASE);
    const container = database.container(COSMOS_CONTAINER);
    // Verify connectivity
    await container.read();
    cosmosContainer = container;
    cosmosAvailable = true;
    console.log(`Cosmos DB: Connected to ${COSMOS_DATABASE}/${COSMOS_CONTAINER}`);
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

export {
  initCosmos,
  cosmosAvailable,
  getInteractionsFromCosmos,
  saveInteractionToCosmos,
  getPartnersFromCosmos,
};
