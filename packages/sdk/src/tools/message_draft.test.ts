import { expect, it, vi } from "vitest";
import { createMistyToolRouter, type MistyToolContext } from "./domains.js";

const invoke = (
  context: Partial<MistyToolContext>,
  body = "  Keep formatting\n",
) =>
  createMistyToolRouter().call(
    "spaces",
    { action: "message_send", channelId: "team", body },
    {
      spaceId: "s",
      agent: { id: "a", name: "Agent" },
      ...context,
    },
  );

it("can only prepare a private draft through the host and never calls the human API", async () => {
  const sendMessage = vi.fn();
  const clients = {
    spaces: { sendMessage },
  } as unknown as MistyToolContext["clients"];
  const draftMessage = vi.fn(async () => {});
  expect((await invoke({ clients })).isError).toBe(true);
  const result = await invoke({ clients, draftMessage });
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]!.text)).toEqual({
    status: "draft",
    sent: false,
    reviewRequired: true,
  });
  expect(draftMessage).toHaveBeenCalledTimes(1);
  expect(draftMessage).toHaveBeenCalledWith("team", "  Keep formatting\n");
  expect(sendMessage).not.toHaveBeenCalled();
});

it("rejects unavailable destinations and invalid bodies without falling back to a send", async () => {
  const draftMessage = vi.fn(async () => {
    throw Error("Unavailable channel.");
  });
  for (const body of ["", " ", "x".repeat(3001), "ok"]) {
    expect((await invoke({ draftMessage }, body)).isError).toBe(true);
  }
  expect(draftMessage).toHaveBeenCalledOnce();
});
