// Cosmos DB integration for Meeting Insights
// Falls back to in-memory storage if no connection string is configured

const COSMOS_ENDPOINT = process.env.COSMOS_ENDPOINT || '';
const COSMOS_KEY = process.env.COSMOS_KEY || '';
const COSMOS_DATABASE = process.env.COSMOS_DATABASE || 'core';
const COSMOS_CONTAINER = process.env.COSMOS_CONTAINER || 'partners';

let cosmosClient = null;
let cosmosContainer = null;
let cosmosAvailable = false;

async function initCosmos() {
  if (!COSMOS_ENDPOINT || !COSMOS_KEY) {
    console.log('Cosmos DB: No credentials configured, using in-memory storage');
    return false;
  }
  try {
    const { CosmosClient } = await import('@azure/cosmos');
    cosmosClient = new CosmosClient({ endpoint: COSMOS_ENDPOINT, key: COSMOS_KEY });
    const { database } = await cosmosClient.databases.createIfNotExists({ id: COSMOS_DATABASE });
    const { container } = await database.containers.createIfNotExists({
      id: COSMOS_CONTAINER,
      partitionKey: { paths: ['/pk'] },
    });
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
      query: 'SELECT * FROM c WHERE c.label = "interaction" AND c.PartnerId = @partnerId ORDER BY c.Date DESC',
      parameters: [{ name: '@partnerId', value: partnerId }],
    };
    const { resources } = await cosmosContainer.items.query(query).fetchAll();
    return resources.map(r => ({
      id: r.id,
      partnerId: r.PartnerId,
      partnerName: r.PartnerName || '',
      type: r.Type || 'meeting',
      date: r.Date || r.CreatedAt,
      notes: r.Notes || '',
      actionItems: r.ActionItems ? JSON.parse(r.ActionItems) : [],
      images: r.Images || [],
      createdAt: r.CreatedAt,
      updatedAt: r.UpdatedAt,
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
      pk: interaction.engagementId || interaction.partnerId,
      label: 'interaction',
      PartnerId: interaction.partnerId,
      PartnerName: interaction.partnerName,
      Type: interaction.type,
      Date: interaction.date,
      Notes: interaction.notes,
      ActionItems: JSON.stringify(interaction.actionItems || []),
      Images: interaction.images || [],
      CreatedAt: interaction.createdAt,
      UpdatedAt: interaction.updatedAt,
      CreatedBy: 'meeting-insights-dashboard',
      UpdatedBy: 'meeting-insights-dashboard',
    };
    const { resource } = await cosmosContainer.items.upsert(cosmosDoc);
    return resource;
  } catch (err) {
    console.error('Cosmos save error:', err.message);
    return null;
  }
}

// Get partners list from Cosmos
async function getPartnersFromCosmos() {
  if (!cosmosAvailable) return null;
  try {
    const query = {
      query: 'SELECT * FROM c WHERE c.label = "partner" ORDER BY c.LastInteraction DESC',
    };
    const { resources } = await cosmosContainer.items.query(query).fetchAll();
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
