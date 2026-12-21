import {
  DynamoDBClient,
  DescribeTableCommand,
  CreateTableCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';

/**
 * Adaptador Single-Table particionado para Amazon DynamoDB (Capa Always Free: 25 GB + 25 RCU/WCU)
 *
 * Diseño de Claves en una sola tabla (por defecto: FacturaVE_SaaS):
 *   - Partition Key: pk (String) -> 'META' | 'COL#tenants' | 'COL#documents' | 'COL#products' ...
 *   - Sort Key:      sk (String) -> 'saasConfig' | '<item.id>'
 *
 * Ventajas:
 *   1. Evita el límite de 400 KB por ítem de DynamoDB (cada factura/producto/cliente es su propio ítem de ~1-3 KB).
 *   2. Smart Diff Sync: en cada escritura solo envía por BatchWrite los ítems que realmente cambiaron o se eliminaron.
 *   3. Usa modo PROVISIONED (5 RCU / 5 WCU) al auto-crear la tabla para entrar 100% gratis en AWS Always Free Tier.
 */

export function getDynamoConfig() {
  const tableName = String(process.env.DYNAMODB_TABLE || '').trim();
  const region = String(
    process.env.DYNAMODB_REGION || process.env.AWS_REGION || 'us-east-1'
  ).trim();
  const accessKeyId = String(process.env.DYNAMODB_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.DYNAMODB_SECRET_ACCESS_KEY || '').trim();
  const endpoint = String(process.env.DYNAMODB_ENDPOINT || '').trim();
  const autoCreate =
    String(process.env.DYNAMODB_AUTO_CREATE || 'true').toLowerCase() !== 'false';

  return {
    enabled: Boolean(tableName),
    tableName,
    region,
    accessKeyId,
    secretAccessKey,
    endpoint,
    autoCreate,
  };
}

let rawClient = null;
let docClient = null;
let tableVerified = false;

// Mapa en memoria de hashes JSON por "pk|sk" para escribir únicamente diferencias (Dirty-Diff)
const syncedSnapshot = new Map();

function getClients() {
  if (docClient) return { rawClient, docClient };
  const cfg = getDynamoConfig();

  const clientOpts = {
    region: cfg.region,
  };
  if (cfg.endpoint) {
    clientOpts.endpoint = cfg.endpoint;
  }
  if (cfg.accessKeyId && cfg.secretAccessKey) {
    clientOpts.credentials = {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    };
  }

  rawClient = new DynamoDBClient(clientOpts);
  docClient = DynamoDBDocumentClient.from(rawClient, {
    marshallOptions: {
      removeUndefinedValues: true,
    },
  });
  return { rawClient, docClient };
}

export async function ensureDynamoTableExists() {
  if (tableVerified) return;
  const cfg = getDynamoConfig();
  if (!cfg.enabled) return;

  const { rawClient: client } = getClients();
  try {
    await client.send(new DescribeTableCommand({ TableName: cfg.tableName }));
    tableVerified = true;
    return;
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') {
      throw err;
    }
    if (!cfg.autoCreate) {
      throw new Error(
        `La tabla DynamoDB "${cfg.tableName}" no existe en la región ${cfg.region}. Créala con Partition Key "pk" (String) y Sort Key "sk" (String).`
      );
    }
  }

  console.log(
    `[DynamoDB] Creando tabla "${cfg.tableName}" (${cfg.region}) en modo PROVISIONED Always-Free (5 RCU / 5 WCU)...`
  );
  await client.send(
    new CreateTableCommand({
      TableName: cfg.tableName,
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'sk', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      BillingMode: 'PROVISIONED',
      ProvisionedThroughput: {
        ReadCapacityUnits: 5,
        WriteCapacityUnits: 5,
      },
    })
  );

  await waitUntilTableExists(
    { client, maxWaitTime: 60 },
    { TableName: cfg.tableName }
  );
  tableVerified = true;
  console.log(`[DynamoDB] Tabla "${cfg.tableName}" activa y lista.`);
}

async function queryAllByPartitionKey(tableName, pk) {
  const { docClient: ddb } = getClients();
  const items = [];
  let ExclusiveStartKey = undefined;

  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ExclusiveStartKey,
      })
    );
    if (Array.isArray(res.Items)) {
      items.push(...res.Items);
    }
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  return items;
}

export async function readAllFromDynamoDb(collectionTables) {
  const cfg = getDynamoConfig();
  await ensureDynamoTableExists();
  const { docClient: ddb } = getClients();

  const metaRes = await ddb.send(
    new GetCommand({
      TableName: cfg.tableName,
      Key: { pk: 'META', sk: 'saasConfig' },
    })
  );

  if (!metaRes.Item || !metaRes.Item.data) {
    return null;
  }

  const nextSynced = new Map();
  const saasConfig = metaRes.Item.data;
  nextSynced.set('META|saasConfig', JSON.stringify(saasConfig));

  const state = { saasConfig };

  // Consultar todas las colecciones en paralelo por Partition Key
  const results = await Promise.all(
    collectionTables.map(async (col) => {
      const pk = `COL#${col.key}`;
      const rows = await queryAllByPartitionKey(cfg.tableName, pk);
      rows.sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
      const parsed = [];
      for (const row of rows) {
        if (row.data) {
          parsed.push(row.data);
          nextSynced.set(`${pk}|${row.sk}`, JSON.stringify({ sortOrder: row.sortOrder ?? 0, data: row.data }));
        }
      }
      return { key: col.key, items: parsed };
    })
  );

  for (const r of results) {
    state[r.key] = r.items;
  }

  syncedSnapshot.clear();
  for (const [k, v] of nextSynced.entries()) {
    syncedSnapshot.set(k, v);
  }

  return state;
}

async function executeBatchWriteWithRetry(tableName, writeRequests) {
  const { docClient: ddb } = getClients();
  const CHUNK_SIZE = 25;

  for (let i = 0; i < writeRequests.length; i += CHUNK_SIZE) {
    let pending = writeRequests.slice(i, i + CHUNK_SIZE);
    let attempt = 0;
    while (pending.length > 0 && attempt < 5) {
      const res = await ddb.send(
        new BatchWriteCommand({
          RequestItems: {
            [tableName]: pending,
          },
        })
      );
      const unprocessed = res.UnprocessedItems?.[tableName] || [];
      if (unprocessed.length === 0) break;
      pending = unprocessed;
      attempt += 1;
      await new Promise((r) => setTimeout(r, 80 * attempt));
    }
  }
}

export async function persistDiffToDynamoDb(state, collectionTables, { fullOverwrite = false } = {}) {
  const cfg = getDynamoConfig();
  await ensureDynamoTableExists();
  const { docClient: ddb } = getClients();
  const now = new Date().toISOString();

  const desiredKeys = new Set();
  const writeRequests = [];
  const pendingUpdates = new Map();

  // 1. saasConfig (META)
  const metaJson = JSON.stringify(state.saasConfig || {});
  desiredKeys.add('META|saasConfig');
  if (fullOverwrite || syncedSnapshot.get('META|saasConfig') !== metaJson) {
    await ddb.send(
      new PutCommand({
        TableName: cfg.tableName,
        Item: {
          pk: 'META',
          sk: 'saasConfig',
          data: state.saasConfig || {},
          updatedAt: now,
        },
      })
    );
    syncedSnapshot.set('META|saasConfig', metaJson);
  }

  // 2. Colecciones particionadas
  for (const col of collectionTables) {
    const pk = `COL#${col.key}`;
    const list = Array.isArray(state[col.key]) ? state[col.key] : [];

    for (let idx = 0; idx < list.length; idx++) {
      const item = list[idx];
      const sk = String(item.id || `${col.table}_${idx}`);
      const compositeKey = `${pk}|${sk}`;
      desiredKeys.add(compositeKey);

      const comparePayload = JSON.stringify({ sortOrder: idx, data: item });
      if (fullOverwrite || syncedSnapshot.get(compositeKey) !== comparePayload) {
        writeRequests.push({
          PutRequest: {
            Item: {
              pk,
              sk,
              sortOrder: idx,
              tenantId: col.hasTenant ? item.tenantId || null : null,
              data: item,
              updatedAt: now,
            },
          },
        });
        pendingUpdates.set(compositeKey, comparePayload);
      }
    }
  }

  // 3. Eliminar ítems que fueron borrados de la memoria
  const deletedKeys = [];
  if (!fullOverwrite) {
    for (const existingKey of syncedSnapshot.keys()) {
      if (existingKey === 'META|saasConfig') continue;
      if (!desiredKeys.has(existingKey)) {
        const sepIdx = existingKey.indexOf('|');
        const pk = existingKey.slice(0, sepIdx);
        const sk = existingKey.slice(sepIdx + 1);
        writeRequests.push({
          DeleteRequest: {
            Key: { pk, sk },
          },
        });
        deletedKeys.push(existingKey);
      }
    }
  }

  if (writeRequests.length > 0) {
    await executeBatchWriteWithRetry(cfg.tableName, writeRequests);
    for (const [k, v] of pendingUpdates.entries()) {
      syncedSnapshot.set(k, v);
    }
    for (const dk of deletedKeys) {
      syncedSnapshot.delete(dk);
    }
  }

  return { writtenCount: writeRequests.length };
}

export function getDynamoEngineMetrics() {
  const cfg = getDynamoConfig();
  let approxBytes = 0;
  for (const val of syncedSnapshot.values()) {
    approxBytes += val.length;
  }
  return {
    engine: `Amazon DynamoDB (${cfg.tableName} · ${cfg.region})`,
    journalMode: 'DYNAMODB_CLOUD',
    acidTransactions: true,
    filePath: `arn:aws:dynamodb:${cfg.region}:table/${cfg.tableName}`,
    sizeKb: Math.round((approxBytes / 1024) * 10) / 10,
    itemsTracked: syncedSnapshot.size,
  };
}
