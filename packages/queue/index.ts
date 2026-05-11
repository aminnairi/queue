export interface QueueStorage<Task> {
  push: (task: Task) => void;
  pop: () => Task | undefined;
}

export type Handler<Task> = (task: Task) => Promise<void>;

export type HandleRetry<Task> = (
  task: Task,
  error: unknown,
  attempts: number,
) => Promise<void>;

export type HandleFail<Task> = (
  task: Task,
  error: unknown,
  attempts: number,
) => Promise<void>;

export interface DefineQueueOptions<Task> {
  storage?: QueueStorage<Task>;
  onTask: Handler<Task>;
  onRetry?: HandleRetry<Task>;
  onFail?: HandleFail<Task>;
}

export type Worker<Task> = (task: Task) => Promise<void>;

export class MemoryQueueStorage<Task> implements QueueStorage<Task> {
  public constructor(private readonly tasks: Set<Task> = new Set()) {}

  public push(task: Task) {
    this.tasks.add(task);
  }

  public pop(): Task | undefined {
    return Array.from(this.tasks.values()).at(0);
  }
}

export const defineQueue = <Task>(options?: DefineQueueOptions<Task>) => {
  let intervalIdentifier: number | undefined;

  const storage = options?.storage ?? new MemoryQueueStorage();

  const queue = (task: Task) => {
    storage.push(task);
  };

  const start = async () => {
    if (typeof intervalIdentifier === "number") {
      return;
    }

    const run = async (task: Task, attempt: number = 0) => {
      try {
        await options?.onTask(task);
      } catch (error) {
        if (attempt > 3) {
          await options?.onFail?.(task, error, attempt);
          return;
        }

        await options?.onRetry?.(task, error, attempt);
        await run(task, attempt + 1);
      }
    };

    intervalIdentifier = setInterval(() => {
      const task = storage.pop();

      if (!task) {
        return;
      }

      run(task);
    }, 1000);
  };

  const stop = () => {
    clearInterval(intervalIdentifier);
  };

  return {
    queue,
    start,
    stop,
  };
};
