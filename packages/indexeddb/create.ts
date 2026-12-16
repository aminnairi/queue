import { define, jitter, payload as QueuePayload, QueueStorageParseError, QueueStorageRemoveError, QueueStorageRetryError, type Payload, type QueuedTask, type Task } from "@aminnairi/queue";

interface StoredTask {
  identifier: string;
  data: string;
  created_at: number;
  claimed_at: number | null;
  processed_at: number | null;
  attempts: number;
  retried_at: number | null;
  eligible_at: number | null;
  failed_at?: number | null;
  unprocessable_at?: number | null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

  done.catch(() => undefined);

  return done;
}

async function getByIdentifier(
  store: IDBObjectStore,
  identifier: string,
): Promise<{ key: IDBValidKey; record: StoredTask } | undefined> {
  const index = store.index("identifier");
  const key = await requestToPromise(index.getKey(identifier));

  if (key === undefined) {
    return undefined;
  }

  const record = await requestToPromise(store.get(key));

  return { key, record: record as StoredTask };
}

function parseQueuedTask<T extends Task<string, Payload>>(
  tasksByName: ReadonlyMap<string, T>,
  record: StoredTask,
): QueuedTask<T> | QueueStorageParseError {
  const identifier = record.identifier;

  if (typeof record.data !== "string") {
    return new QueueStorageParseError(identifier, "stored data is not a string");
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(record.data);
  } catch {
    return new QueueStorageParseError(identifier, "stored data is not valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return new QueueStorageParseError(identifier, "stored data is not an object");
  }

  const data = parsed as Record<string, unknown>;
  const name = data["name"];
  const definition = typeof name === "string" ? tasksByName.get(name) : undefined;

  if (definition === undefined) {
    return new QueueStorageParseError(identifier, "stored data does not match any declared task");
  }

  const payload = QueuePayload.parse(definition.payload, data["payload"]);

  if (payload === undefined) {
    return new QueueStorageParseError(identifier, `payload does not match the schema of task "${definition.name}"`);
  }

  return {
    id: identifier,
    attempts: record.attempts,
    retriedAt: record.retried_at,
    failedAt: record.failed_at ?? null,
    eligibleAt: record.eligible_at,
    name: definition.name,
    payload,
  } as QueuedTask<T>;
}

function parseQueuedTasks<T extends Task<string, Payload>>(
  tasksByName: ReadonlyMap<string, T>,
  records: Array<StoredTask>,
): Array<QueuedTask<T>> | QueueStorageParseError {
  const tasks: Array<QueuedTask<T>> = [];

  for (const record of records) {
    const parsed = parseQueuedTask(tasksByName, record);

    if (parsed instanceof QueueStorageParseError) {
      return parsed;
    }

    tasks.push(parsed);
  }

  return tasks;
}

async function openDatabase(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);

  request.onupgradeneeded = () => {
    const database = request.result;

    for (const storeName of ["tasks", "failed_tasks", "unprocessable_tasks"]) {
      const store = database.createObjectStore(storeName, { autoIncrement: true });
      store.createIndex("identifier", "identifier", { unique: true });
    }
  };

  const database = await requestToPromise(request);

  database.onversionchange = () => {
    database.close();
  };

  return database;
}

export const create = <Name extends string, T extends Task<Name, Payload>>(name: string, tasks: Array<T>) => {
  const tasksByName = new Map<string, T>(tasks.map((task): [string, T] => [task.name, task]));
  const databasePromise = openDatabase(name);

  async function withDatabase<R>(run: (database: IDBDatabase) => Promise<R>): Promise<R> {
    return run(await databasePromise);
  }

  return define(tasks, {
    find: async () => {
      return withDatabase(async (database) => {
        const transaction = database.transaction(["tasks", "unprocessable_tasks"], "readwrite");
        const store = transaction.objectStore("tasks");
        const unprocessableStore = transaction.objectStore("unprocessable_tasks");
        const done = transactionDone(transaction);
        const now = Date.now();
        const keys = await requestToPromise(store.getAllKeys());
        const records = (await requestToPromise(store.getAll())) as Array<StoredTask>;
        const candidates = records
          .map((record, index) => ({ key: keys[index] as IDBValidKey, record, order: index }))
          .filter(
            ({ record }) =>
              record.claimed_at === null &&
              record.processed_at === null &&
              (record.eligible_at === null || record.eligible_at <= now),
          )
          .sort(
            (a, b) =>
              (a.record.eligible_at ?? a.record.created_at) - (b.record.eligible_at ?? b.record.created_at) ||
              a.record.attempts - b.record.attempts ||
              a.order - b.order,
          );
        const candidate = candidates[0];

        if (candidate === undefined) {
          await done;
          return undefined;
        }

        await requestToPromise(store.put({ ...candidate.record, claimed_at: now }, candidate.key));

        const parsed = parseQueuedTask(tasksByName, candidate.record);

        if (parsed instanceof QueueStorageParseError) {
          await requestToPromise(unprocessableStore.add({ ...candidate.record, claimed_at: now, unprocessable_at: now }));
          await requestToPromise(store.delete(candidate.key));
          await done;
          return parsed;
        }

        await done;

        return parsed;
      });
    },
    send: async (task) => {
      await withDatabase(async (database) => {
        const transaction = database.transaction("tasks", "readwrite");
        const store = transaction.objectStore("tasks");
        const done = transactionDone(transaction);

        await requestToPromise(
          store.add({
            identifier: task.id,
            data: JSON.stringify(task),
            created_at: Date.now(),
            claimed_at: null,
            processed_at: null,
            attempts: task.attempts,
            retried_at: task.retriedAt,
            eligible_at: task.eligibleAt,
          }),
        );
        await done;
      });
    },
    processed: async (task) => {
      await withDatabase(async (database) => {
        const transaction = database.transaction("tasks", "readwrite");
        const store = transaction.objectStore("tasks");
        const done = transactionDone(transaction);
        const found = await getByIdentifier(store, task.id);

        if (found !== undefined && found.record.processed_at === null) {
          await requestToPromise(store.put({ ...found.record, processed_at: Date.now() }, found.key));
        }

        await done;
      });
    },
    retried: async (task, attempts, backoffMilliseconds, jitterMilliseconds) => {
      await withDatabase(async (database) => {
        const transaction = database.transaction(["tasks", "failed_tasks"], "readwrite");
        const store = transaction.objectStore("tasks");
        const failedStore = transaction.objectStore("failed_tasks");
        const done = transactionDone(transaction);
        const found = await getByIdentifier(store, task.id);

        if (found === undefined) {
          await done;
          return;
        }

        const now = Date.now();
        const newAttempts = task.attempts + 1;

        if (newAttempts >= attempts) {
          await requestToPromise(
            failedStore.add({
              identifier: found.record.identifier,
              data: found.record.data,
              created_at: found.record.created_at,
              claimed_at: found.record.claimed_at,
              processed_at: found.record.processed_at,
              attempts: newAttempts,
              retried_at: found.record.retried_at,
              eligible_at: null,
              failed_at: now,
            }),
          );
          await requestToPromise(store.delete(found.key));
        } else {
          await requestToPromise(
            store.put(
              {
                ...found.record,
                attempts: newAttempts,
                retried_at: now,
                eligible_at: now + backoffMilliseconds * newAttempts ** 2 + jitter(jitterMilliseconds),
                claimed_at: null,
              },
              found.key,
            ),
          );
        }

        await done;
      });
    },
    list: async () => {
      return withDatabase(async (database) => {
        const transaction = database.transaction("tasks", "readonly");
        const store = transaction.objectStore("tasks");
        const records = (await requestToPromise(store.getAll())) as Array<StoredTask>;

        await transactionDone(transaction);

        const sorted = records
          .map((record, order) => ({ record, order, effectiveAt: record.eligible_at ?? record.created_at }))
          .filter(({ record }) => record.claimed_at === null && record.processed_at === null)
          .sort(
            (a, b) =>
              a.effectiveAt - b.effectiveAt ||
              a.record.attempts - b.record.attempts ||
              a.order - b.order,
          )
          .map(({ record }) => record);

        return parseQueuedTasks(tasksByName, sorted);
      });
    },
    failed: async () => {
      return withDatabase(async (database) => {
        const transaction = database.transaction("failed_tasks", "readonly");
        const store = transaction.objectStore("failed_tasks");
        const records = (await requestToPromise(store.getAll())) as Array<StoredTask>;

        await transactionDone(transaction);

        const sorted = records
          .map((record, order) => ({ record, order, failedAt: record.failed_at ?? 0 }))
          .sort((a, b) => a.failedAt - b.failedAt || a.order - b.order)
          .map(({ record }) => record);

        return parseQueuedTasks(tasksByName, sorted);
      });
    },
    retry: async (task) => {
      try {
        await withDatabase(async (database) => {
          const transaction = database.transaction(["tasks", "failed_tasks"], "readwrite");
          const store = transaction.objectStore("tasks");
          const failedStore = transaction.objectStore("failed_tasks");
          const done = transactionDone(transaction);
          const found = await getByIdentifier(failedStore, task.id);

          if (found === undefined) {
            await done;
            return;
          }

          await requestToPromise(
            store.add({
              identifier: found.record.identifier,
              data: found.record.data,
              created_at: found.record.created_at,
              claimed_at: null,
              processed_at: null,
              attempts: 0,
              retried_at: null,
              eligible_at: null,
            }),
          );
          await requestToPromise(failedStore.delete(found.key));
          await done;
        });
      } catch (error) {
        return new QueueStorageRetryError(String(error));
      }
    },
    remove: async (task) => {
      try {
        await withDatabase(async (database) => {
          const transaction = database.transaction("failed_tasks", "readwrite");
          const store = transaction.objectStore("failed_tasks");
          const done = transactionDone(transaction);
          const found = await getByIdentifier(store, task.id);

          if (found !== undefined) {
            await requestToPromise(store.delete(found.key));
          }

          await done;
        });
      } catch (error) {
        return new QueueStorageRemoveError(String(error));
      }
    },
  });
};
