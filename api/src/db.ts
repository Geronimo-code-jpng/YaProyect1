import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  DeleteCommand,
  UpdateCommand,
  ScanCommand,
  QueryCommand,
  type QueryCommandInput,
  type ScanCommandInput,
} from "@aws-sdk/lib-dynamodb";

// Una tabla de DynamoDB por cada tabla que había en Postgres. Los nombres de
// los atributos son los mismos que las columnas ("Id", "Categoria", …) para que
// el JSON que recibe el frontend sea idéntico al de antes.
//
// Los datos son pocos (cientos de productos, miles de pedidos): leer una tabla
// entera y filtrar en código es más simple que diseñar un índice por consulta,
// y entra holgado en la capa gratis.
export const T = {
  productos: process.env.T_PRODUCTOS!,
  idsAnteriores: process.env.T_IDS_ANTERIORES!,
  categorias: process.env.T_CATEGORIAS!,
  configuracion: process.env.T_CONFIGURACION!,
  perfiles: process.env.T_PERFILES!,
  pedidos: process.env.T_PEDIDOS!,
  carritos: process.env.T_CARRITOS!,
  recuperacion: process.env.T_RECUPERACION!,
  contadores: process.env.T_CONTADORES!,
};

export const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

type Item = Record<string, any>;

export async function obtener(tabla: string, clave: Item): Promise<Item | null> {
  const r = await doc.send(new GetCommand({ TableName: tabla, Key: clave }));
  return r.Item ?? null;
}

export async function guardar(tabla: string, item: Item) {
  await doc.send(new PutCommand({ TableName: tabla, Item: item }));
}

export async function borrar(tabla: string, clave: Item) {
  await doc.send(new DeleteCommand({ TableName: tabla, Key: clave }));
}

export async function todos(tabla: string, extra: Partial<ScanCommandInput> = {}): Promise<Item[]> {
  const items: Item[] = [];
  let ExclusiveStartKey: Item | undefined;
  do {
    const r = await doc.send(new ScanCommand({ TableName: tabla, ExclusiveStartKey, ...extra }));
    items.push(...(r.Items ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

export async function consultar(input: QueryCommandInput): Promise<Item[]> {
  const items: Item[] = [];
  let ExclusiveStartKey: Item | undefined;
  do {
    const r = await doc.send(new QueryCommand({ ...input, ExclusiveStartKey }));
    items.push(...(r.Items ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/**
 * SET de los campos dados (los undefined no se tocan). Con `existente`, si la
 * fila no está no se crea y devuelve null (como un UPDATE … WHERE que no toca
 * ninguna fila). `quitar` borra atributos.
 */
export async function actualizar(
  tabla: string,
  clave: Item,
  campos: Item,
  { existente = true, quitar = [] as string[], siNoHay = {} as Item } = {},
): Promise<Item | null> {
  const nombres: Record<string, string> = {};
  const valores: Record<string, unknown> = {};
  const sets: string[] = [];
  let i = 0;
  for (const [k, v] of Object.entries(campos)) {
    if (v === undefined) continue;
    nombres[`#c${i}`] = k;
    valores[`:v${i}`] = v;
    sets.push(`#c${i} = :v${i}`);
    i++;
  }
  // Campos que solo se ponen si todavía no tienen valor (el COALESCE de antes)
  for (const [k, v] of Object.entries(siNoHay)) {
    nombres[`#c${i}`] = k;
    valores[`:v${i}`] = v;
    sets.push(`#c${i} = if_not_exists(#c${i}, :v${i})`);
    i++;
  }
  const removes = quitar.map((k) => {
    nombres[`#c${i}`] = k;
    return `#c${i++}`;
  });
  if (existente) nombres["#clave"] = Object.keys(clave)[0];

  let expr = sets.length ? `SET ${sets.join(", ")}` : "";
  if (removes.length) expr += ` REMOVE ${removes.join(", ")}`;
  if (!expr) return obtener(tabla, clave);

  try {
    const r = await doc.send(new UpdateCommand({
      TableName: tabla,
      Key: clave,
      UpdateExpression: expr,
      ExpressionAttributeNames: nombres,
      ExpressionAttributeValues: Object.keys(valores).length ? valores : undefined,
      ConditionExpression: existente ? "attribute_exists(#clave)" : undefined,
      ReturnValues: "ALL_NEW",
    }));
    return r.Attributes ?? null;
  } catch (e) {
    if ((e as Error).name === "ConditionalCheckFailedException") return null;
    throw e;
  }
}

/** El próximo número de una secuencia (el id de los pedidos). */
export async function siguiente(nombre: string): Promise<number> {
  const r = await doc.send(new UpdateCommand({
    TableName: T.contadores,
    Key: { nombre },
    UpdateExpression: "ADD valor :uno",
    ExpressionAttributeValues: { ":uno": 1 },
    ReturnValues: "UPDATED_NEW",
  }));
  return Number(r.Attributes!.valor);
}

export const ahoraIso = () => new Date().toISOString();
