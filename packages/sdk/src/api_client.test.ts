import { describe, expect, it } from "vitest";
import { createDirectSpaceClients, type DirectSpaceClients } from "./api_client.js";

type Examples = {
  [Group in keyof Required<DirectSpaceClients>]: {
    [Method in keyof Required<DirectSpaceClients>[Group]]: Required<DirectSpaceClients>[Group][Method] extends (
      ...args: infer Args
    ) => unknown
      ? [args: Args, ...routes: string[]]
      : never;
  };
};

const bytes = new Uint8Array([1]);
const examples: Examples = {
  artifacts: {
    list: [[], "GET /v1/spaces/team/artifacts"],
    get: [["doc"], "GET /v1/spaces/team/artifacts/doc"],
    content: [["doc", 1], "GET /v1/spaces/team/artifacts/doc/content?version=1"],
    create: [[{ name: "file", bytes }], "POST /v1/spaces/team/artifacts"],
    saveVersion: [["doc", bytes], "POST /v1/spaces/team/artifacts/doc/versions"],
    rename: [["doc", "new"], "PATCH /v1/spaces/team/artifacts/doc"],
    remove: [["doc"], "DELETE /v1/spaces/team/artifacts/doc"],
    listVersions: [["doc"], "GET /v1/spaces/team/artifacts/doc/versions"],
    restoreVersion: [["doc", 1], "POST /v1/spaces/team/artifacts/doc/versions/1/restore"],
    deleteVersion: [["doc", 1], "DELETE /v1/spaces/team/artifacts/doc/versions/1"],
    setVisibility: [["doc", "space"], "PUT /v1/spaces/team/items/artifact/doc/visibility"],
    usage: [[], "GET /v1/spaces/team/library/usage"],
  },
  projects: {
    list: [[], "GET /v1/spaces/team/projects"],
    get: [["p"], "GET /v1/spaces/team/projects"],
    create: [[{ name: "project" }], "POST /v1/spaces/team/projects"],
    update: [["p", {}], "PATCH /v1/spaces/team/projects/p"],
    remove: [["p"], "DELETE /v1/spaces/team/projects/p"],
    listMembers: [["p"], "GET /v1/spaces/team/projects/p/members"],
    addMember: [["p", "u"], "POST /v1/spaces/team/projects/p/members"],
    updateMember: [["p", "u", "member"], "PATCH /v1/spaces/team/projects/p/members/u"],
    removeMember: [["p", "u"], "DELETE /v1/spaces/team/projects/p/members/u"],
    updateSetup: [["p", {}], "PATCH /v1/spaces/team/projects/p/setup"],
    listTasks: [["p"], "GET /v1/spaces/team/tasks?project_id=p"],
    searchTasks: [["query"], "GET /v1/spaces/team/tasks/search?q=query"],
    getTask: [["t"], "GET /v1/spaces/team/tasks/t"],
    createTask: [[{ title: "task" }], "POST /v1/spaces/team/tasks"],
    updateTask: [["t", {}], "PATCH /v1/spaces/team/tasks/t"],
    deleteTask: [["t"], "DELETE /v1/spaces/team/tasks/t"],
    moveTask: [["t", "p"], "POST /v1/spaces/team/tasks/t/move"],
    duplicateTask: [["t"], "POST /v1/spaces/team/tasks/t/duplicate"],
    taskFeed: [[], "GET /v1/spaces/team/task-feed"],
    addComment: [["t", "text"], "POST /v1/spaces/team/tasks/t/comments"],
    updateComment: [["c", "text"], "PATCH /v1/spaces/team/task-comments/c"],
    deleteComment: [["c"], "DELETE /v1/spaces/team/task-comments/c"],
    listLabels: [[], "GET /v1/spaces/team/task-labels"],
    createLabel: [[{ name: "label" }], "POST /v1/spaces/team/task-labels"],
    updateLabel: [["l", {}], "PATCH /v1/spaces/team/task-labels/l"],
    deleteLabel: [["l"], "DELETE /v1/spaces/team/task-labels/l"],
    addLink: [["t", { url: "https://example.com" }], "POST /v1/spaces/team/tasks/t/links"],
    deleteLink: [["t", "l"], "DELETE /v1/spaces/team/tasks/t/links/l"],
    addRelation: [["t", { targetTaskId: "t2", kind: "blocks" }], "POST /v1/spaces/team/tasks/t/relations"],
    deleteRelation: [["t", "r"], "DELETE /v1/spaces/team/tasks/t/relations/r"],
  },
  spaces: {
    listSpaces: [[], "GET /v1/spaces"],
    info: [[], "GET /v1/spaces/team"],
    createSpace: [[{ name: "space" }], "POST /v1/spaces"],
    updateSpace: [[{}], "PATCH /v1/spaces/team"],
    deleteSpace: [[], "DELETE /v1/spaces/team"],
    searchAll: [["query"], "GET /v1/search?q=query&space_id=team"],
    channels: [[], "GET /v1/spaces/team/conversations"],
    createChannel: [[{ name: "channel" }], "POST /v1/spaces/team/conversations"],
    updateChannel: [["c", {}], "PATCH /v1/spaces/team/conversations/c"],
    deleteChannel: [["c"], "DELETE /v1/spaces/team/conversations/c"],
    createCategory: [["category"], "POST /v1/spaces/team/categories"],
    updateCategory: [["cat", "name"], "PATCH /v1/spaces/team/categories/cat"],
    deleteCategory: [["cat"], "DELETE /v1/spaces/team/categories/cat"],
    members: [[], "GET /v1/spaces/team/members"],
    readMessages: [["c"], "GET /v1/spaces/team/conversations/c/messages?limit=50"],
    searchMessages: [["query"], "GET /v1/spaces/team/messages/search?q=query"],
    sendMessage: [["c", "text"], "POST /v1/spaces/team/conversations/c/messages"],
    editMessage: [["c", "m", "text"], "PUT /v1/spaces/team/conversations/c/messages/m"],
    deleteMessage: [["c", "m"], "DELETE /v1/spaces/team/conversations/c/messages/m"],
    reactMessage: [["c", "m", "star"], "PUT /v1/spaces/team/conversations/c/messages/m/reactions/star"],
    unreactMessage: [["c", "m", "star"], "DELETE /v1/spaces/team/conversations/c/messages/m/reactions/star"],
    pinMessage: [["c", "m"], "PUT /v1/spaces/team/conversations/c/messages/m/pin"],
    unpinMessage: [["c", "m"], "DELETE /v1/spaces/team/conversations/c/messages/m/pin"],
    markRead: [["c"], "POST /v1/spaces/team/conversations/c/read"],
    listThreads: [[], "GET /v1/spaces/team/threads"],
    listInvitations: [[], "GET /v1/spaces/team/invitations"],
    createInvitation: [[{}], "POST /v1/spaces/team/invitations"],
    revokeInvitation: [["i"], "DELETE /v1/spaces/team/invitations/i"],
    listJoinRequests: [[], "GET /v1/spaces/team/join-requests"],
    decideJoinRequest: [["u", false], "POST /v1/spaces/team/join-requests/u"],
    listRoles: [[], "GET /v1/spaces/team/roles"],
    createRole: [[{ name: "role" }], "POST /v1/spaces/team/roles"],
    updateRole: [["r", {}], "PATCH /v1/spaces/team/roles/r"],
    deleteRole: [["r"], "DELETE /v1/spaces/team/roles/r"],
    setMemberRoles: [["u", ["r"]], "PUT /v1/spaces/team/members/u/roles"],
    removeMember: [["u"], "DELETE /v1/spaces/team/members/u"],
  },
  agents: {
    list: [[], "GET /v1/spaces/team/agents"],
    save: [["a", {}], "PUT /v1/spaces/team/agents/a"],
    remove: [["a"], "DELETE /v1/spaces/team/agents/a"],
    setWake: [["a", false], "PUT /v1/spaces/team/agents/a/wake"],
    activity: [[], "GET /v1/spaces/team/agent-activity"],
    runPage: [
      ["c", "th"],
      "GET /v1/spaces/team/conversations/c/agent-threads/th/messages?limit=20",
      "GET /v1/spaces/team/conversations/c/agent-threads/th/queue",
    ],
  },
  memory: {
    list: [["c"], "GET /v1/spaces/team/conversations/c/memory"],
    put: [["c", { name: "note", content: "text" }], "PUT /v1/spaces/team/conversations/c/memory"],
    remove: [["c", "owner", "note"], "DELETE /v1/spaces/team/conversations/c/memory?owner=owner&name=note"],
  },
};

function fixture(server: string, desktop = false) {
  const signed: string[] = [];
  const requests: string[] = [];
  const clients = createDirectSpaceClients({
    server,
    spaceId: "team",
    ...(desktop ? {} : { token: async () => "test" }),
    headers: ({ method, url }) => {
      signed.push(method + " " + url);
      return {};
    },
    fetch: async (url, init) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(desktop ? null : "Bearer test");
      requests.push((init?.method ?? "GET") + " " + url);
      return Response.json({ projects: [{ id: "p" }], messages: [], entries: [], artifacts: [] });
    },
  });
  return { clients, signed, requests };
}

describe("direct Space routes", () => {
  for (const group of Object.keys(examples) as (keyof Examples)[]) {
    const cases: Record<string, [unknown[], ...string[]]> = examples[group];
    for (const [method, [args, ...routes]] of Object.entries(cases)) {
      it(group + "." + method + " signs and sends exactly one API version", async () => {
        const root = "https://example.org/proxy";
        const expected = routes.map((route) => route.replace(" /", " " + root + "/"));
        for (const desktop of [false, true]) {
          const { clients, signed, requests } = fixture(desktop ? root + "/v1/" : root + "/", desktop);
          const client = clients[group]!;
          await Reflect.apply(Reflect.get(client, method), client, args);
          expect(requests).toEqual(expected);
          expect(signed).toEqual(expected);
        }
      });
    }
  }
});

it("reads a project from the server's collection and reports a missing project", async () => {
  const { clients, requests } = fixture("https://example.org/v1");
  await expect(clients.projects.get("p")).resolves.toEqual({ id: "p" });
  await expect(clients.projects.get("missing")).rejects.toMatchObject({ code: "not_found" });
  expect(requests).toEqual(Array(2).fill("GET https://example.org/v1/spaces/team/projects"));
});
