const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const directions = ['anchorId', 'olderId', 'newerId'] as const;

export function parseHistoryWindow(input: Record<string, unknown>) {
  const keys = directions.filter(key => input[key] !== undefined);
  if (!keys.length) return undefined;
  const direction = keys[0];
  const id = input[direction];
  return keys.length === 1 && typeof id === 'string' && uuid.test(id)
    ? { direction, id }
    : null;
}

type HistoryBoundary = NonNullable<ReturnType<typeof parseHistoryWindow>>;

export async function readHistoryWindow<Row extends { id: string }>({
  boundary,
  limit,
  table,
  columns,
  filter,
  order,
  read,
}: {
  boundary: HistoryBoundary;
  limit: number;
  table: 'messages' | 'app_executions';
  columns: string;
  filter: string;
  order: string[];
  read: (
    sql: string,
    id: string,
    limit: number
  ) => Promise<(Row & { has_older: boolean })[]>;
}) {
  const goingOlder = boundary.direction === 'olderId';
  const comparison = goingOlder
    ? '<'
    : boundary.direction === 'anchorId'
      ? '>='
      : '>';
  const tuple = `(${order.join(', ')})`;
  const anchor = '(SELECT * FROM boundary)';
  const rows = await read(
    `WITH boundary AS (
       SELECT ${order.join(', ')} FROM ${table}
       WHERE ${filter} AND id = $2::uuid
     )
     SELECT ${columns},
       EXISTS (SELECT 1 FROM ${table} WHERE ${filter} AND ${tuple} < ${anchor}) AS has_older
     FROM ${table}
     WHERE ${filter} AND ${tuple} ${comparison} ${anchor}
     ORDER BY ${order.map(column => `${column} ${goingOlder ? 'DESC' : 'ASC'}`).join(', ')}
     LIMIT $3`,
    boundary.id,
    limit + 1
  );
  const page = rows.slice(0, limit);
  if (goingOlder) page.reverse();
  const older = goingOlder
    ? rows.length > limit
    : boundary.direction === 'newerId' || Boolean(rows[0]?.has_older);
  const newer = goingOlder || rows.length > limit;
  return {
    rows: page.map(row => {
      const result: Row & { has_older?: boolean } = { ...row };
      delete result.has_older;
      return result;
    }),
    cursors: {
      older: older ? (page[0]?.id ?? null) : null,
      newer: newer ? (page.at(-1)?.id ?? null) : null,
    },
  };
}
