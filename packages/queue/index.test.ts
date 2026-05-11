import { test, expect } from "vitest";
import { defineQueue } from ".";

interface Task {
  kind: "user-registered";
  payload: {
    email: string;
  };
}

test("It should queue a task", async () => {
  const { queue, start } = defineQueue<Task>({
    onTask: async (task) => {
      expect(task.kind).toEqual("user-registered");
    },
  });

  queue({
    kind: "user-registered",
    payload: {
      email: "user@domain.com",
    },
  });

  start();
});
