import { readAgentRunPage, type AgentRunPage } from "./agent_runs.js";
import { MistyError } from "./errors.js";
import type { TokenSource } from "./transport.js";

export type ServerApiOptions = {
  /** Server root or versioned API base, including any reverse proxy prefix. */
  server: string;
  spaceId: string;
  headers?: (request: { method: string; url: string }) => Promise<Record<string, string>> | Record<string, string>;
} & (
  | { token: TokenSource; fetch?: typeof globalThis.fetch }
  // The desktop app signs requests with its existing account session.
  | { token?: never; fetch: typeof globalThis.fetch }
);

export interface SpaceArtifact {
  id: string;
  space_id: string;
  name: string;
  mime: string;
  size: number;
  version_count: number;
  project_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SpaceArtifactVersion {
  version: number;
  size?: number;
  mime?: string;
  created_at?: string;
  author_id?: string;
}

export interface SpaceProject {
  id: string;
  space_id: string;
  name: string;
  description?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SpaceTask {
  id: string;
  space_id: string;
  project_id?: string | null;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
  assignee_id?: string | null;
  due_date?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SpaceTaskLabel {
  id: string;
  name: string;
  color?: string;
}

export interface SpaceChannel {
  id: string;
  space_id: string;
  name: string;
  kind?: string;
  category_id?: string | null;
}

export interface SpaceMessage {
  id: string;
  conversation_id: string;
  author_id?: string;
  author_name?: string;
  body: string;
  created_at?: string;
}

export interface SpaceMember {
  user_id: string;
  name: string;
  role?: string;
  roles?: string[];
}

export interface SpaceRole {
  id: string;
  name: string;
  color?: string;
  permissions?: string[];
}

export interface SpaceAgentRecord {
  agent_id: string;
  space_id?: string;
  name?: string;
  agent_name?: string;
  role?: string;
  description?: string;
  instructions?: string;
  engine_id?: string;
  engine_model?: string;
  reasoning_effort?: string;
  visibility?: string;
  allow_wake?: boolean;
  skills?: string[];
  plugins?: string[];
  mcp_servers?: string[];
  connectors?: string[];
}

export interface ArtifactsClient {
  list(filter?: { projectId?: string }): Promise<SpaceArtifact[]>;
  get(artifactId: string): Promise<SpaceArtifact>;
  content(artifactId: string, version?: number): Promise<Uint8Array>;
  create(input: { name: string; mime?: string; bytes: Uint8Array; projectId?: string }): Promise<SpaceArtifact>;
  saveVersion(artifactId: string, bytes: Uint8Array, input?: { mime?: string }): Promise<SpaceArtifact>;
  rename(artifactId: string, name: string): Promise<SpaceArtifact>;
  remove(artifactId: string): Promise<void>;
  listVersions(artifactId: string): Promise<SpaceArtifactVersion[]>;
  restoreVersion(artifactId: string, version: number): Promise<SpaceArtifact>;
  deleteVersion(artifactId: string, version: number): Promise<void>;
  setVisibility(artifactId: string, visibility: string): Promise<unknown>;
  usage(): Promise<Record<string, unknown>>;
}

export interface ProjectsClient {
  list(): Promise<SpaceProject[]>;
  get(projectId: string): Promise<SpaceProject>;
  create(input: { name: string; description?: string }): Promise<SpaceProject>;
  update(projectId: string, input: { name?: string; description?: string; status?: string }): Promise<SpaceProject>;
  remove(projectId: string): Promise<void>;
  listMembers(projectId: string): Promise<unknown[]>;
  addMember(projectId: string, userId: string, role?: string): Promise<unknown>;
  updateMember(projectId: string, userId: string, role: string): Promise<unknown>;
  removeMember(projectId: string, userId: string): Promise<void>;
  updateSetup(projectId: string, setup: Record<string, unknown>): Promise<unknown>;
  listTasks(projectId?: string): Promise<SpaceTask[]>;
  searchTasks(query: string): Promise<SpaceTask[]>;
  getTask(taskId: string): Promise<Record<string, unknown>>;
  createTask(input: {
    title: string;
    description?: string;
    projectId?: string;
    status?: string;
    priority?: string;
    assigneeId?: string;
    dueDate?: string;
  }): Promise<SpaceTask>;
  updateTask(
    taskId: string,
    input: {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      assigneeId?: string | null;
      dueDate?: string | null;
    },
  ): Promise<SpaceTask>;
  deleteTask(taskId: string): Promise<void>;
  moveTask(taskId: string, projectId: string): Promise<SpaceTask>;
  duplicateTask(taskId: string): Promise<SpaceTask>;
  taskFeed(): Promise<unknown[]>;
  addComment(taskId: string, body: string): Promise<unknown>;
  updateComment(commentId: string, body: string): Promise<unknown>;
  deleteComment(commentId: string): Promise<void>;
  listLabels(): Promise<SpaceTaskLabel[]>;
  createLabel(input: { name: string; color?: string }): Promise<SpaceTaskLabel>;
  updateLabel(labelId: string, input: { name?: string; color?: string }): Promise<SpaceTaskLabel>;
  deleteLabel(labelId: string): Promise<void>;
  addLink(taskId: string, input: { url: string; title?: string }): Promise<unknown>;
  deleteLink(taskId: string, linkId: string): Promise<void>;
  addRelation(taskId: string, input: { targetTaskId: string; kind: string }): Promise<unknown>;
  deleteRelation(taskId: string, relationId: string): Promise<void>;
}

export interface SpacesClient {
  listSpaces(): Promise<Record<string, unknown>[]>;
  info(): Promise<Record<string, unknown>>;
  createSpace(input: { name: string; description?: string }): Promise<Record<string, unknown>>;
  updateSpace(input: { name?: string; description?: string }): Promise<Record<string, unknown>>;
  deleteSpace(): Promise<void>;
  searchAll(query: string): Promise<Record<string, unknown>>;
  channels(): Promise<SpaceChannel[]>;
  createChannel(input: { name: string; kind?: string; agentId?: string; categoryId?: string }): Promise<SpaceChannel>;
  updateChannel(conversationId: string, input: { name?: string; title?: string; topic?: string; archived?: boolean }): Promise<SpaceChannel>;
  deleteChannel(conversationId: string): Promise<void>;
  createCategory(name: string): Promise<unknown>;
  updateCategory(categoryId: string, name: string): Promise<unknown>;
  deleteCategory(categoryId: string): Promise<void>;
  members(): Promise<SpaceMember[]>;
  readMessages(conversationId: string, limit?: number): Promise<SpaceMessage[]>;
  searchMessages(query: string): Promise<SpaceMessage[]>;
  sendMessage(conversationId: string, body: string): Promise<SpaceMessage>;
  editMessage(conversationId: string, messageId: string, body: string): Promise<SpaceMessage>;
  deleteMessage(conversationId: string, messageId: string): Promise<void>;
  reactMessage(conversationId: string, messageId: string, emoji: string): Promise<unknown>;
  unreactMessage(conversationId: string, messageId: string, emoji: string): Promise<void>;
  pinMessage(conversationId: string, messageId: string): Promise<unknown>;
  unpinMessage(conversationId: string, messageId: string): Promise<void>;
  markRead(conversationId: string, seq?: number): Promise<unknown>;
  listThreads(): Promise<unknown[]>;
  listInvitations(): Promise<unknown[]>;
  createInvitation(input: { email?: string; roleId?: string }): Promise<unknown>;
  revokeInvitation(inviteId: string): Promise<void>;
  listJoinRequests(): Promise<unknown[]>;
  decideJoinRequest(userId: string, approve: boolean): Promise<unknown>;
  listRoles(): Promise<SpaceRole[]>;
  createRole(input: { name: string; color?: string; permissions?: string[] }): Promise<SpaceRole>;
  updateRole(roleId: string, input: { name?: string; color?: string; permissions?: string[] }): Promise<SpaceRole>;
  deleteRole(roleId: string): Promise<void>;
  setMemberRoles(userId: string, roleIds: string[]): Promise<unknown>;
  removeMember(userId: string): Promise<void>;
}

export interface AgentsClient {
  list(): Promise<SpaceAgentRecord[]>;
  save(agentId: string, definition: Record<string, unknown>): Promise<SpaceAgentRecord>;
  remove(agentId: string): Promise<void>;
  setWake(agentId: string, allowWake: boolean): Promise<unknown>;
  activity(): Promise<unknown[]>;
  runPage(conversationId: string, threadId: string, options?: { before?: number; limit?: number }): Promise<AgentRunPage>;
}

export interface MemoryFile {
  id: string;
  space_id: string;
  channel_id: string;
  owner_handle: string;
  name: string;
  path: string;
  content: string;
  updated_by: string;
  updated_by_name: string;
  updated_by_agent: string;
  version: number;
  updated_at: string;
}

export interface MemoryClient {
  list(channelId: string): Promise<MemoryFile[]>;
  put(
    channelId: string,
    input: {
      ownerHandle?: string;
      name: string;
      content: string;
      agentName?: string;
      expectedVersion?: number;
    },
  ): Promise<MemoryFile>;
  remove(channelId: string, ownerHandle: string, name: string): Promise<void>;
}

export interface DirectSpaceClients {
  artifacts: ArtifactsClient;
  projects: ProjectsClient;
  spaces: SpacesClient;
  agents?: AgentsClient;
  memory?: MemoryClient;
}

function baseUrl(server: string): string {
  // All direct routes already start with /v1, including the URL signed by the device.
  return server.replace(/\/+$/, "").replace(/\/v1$/i, "");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function unwrapArray<T>(res: unknown, ...keys: string[]): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === "object") {
    const rec = res as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(rec[k])) return rec[k] as T[];
    }
  }
  return [];
}

export function createDirectSpaceClients(options: ServerApiOptions): DirectSpaceClients {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const origin = baseUrl(options.server);
  const spacePath = `/v1/spaces/${encodeURIComponent(options.spaceId)}`;

  const authHeaders = async (path: string, method: string, extra?: Record<string, string>): Promise<Headers> => {
    const headers = new Headers(extra);
    if (options.token) headers.set("Authorization", `Bearer ${await options.token()}`);
    if (options.headers) {
      const custom = await options.headers({ method, url: origin + path });
      for (const [k, v] of Object.entries(custom)) headers.set(k, v);
    }
    return headers;
  };

  const requestJson = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = await authHeaders(path, init.method ?? "GET", init.headers as Record<string, string> | undefined);
    const response = await fetchImpl(`${origin}${path}`, { ...init, headers });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const code =
        response.status === 404
          ? "not_found"
          : response.status === 403 || response.status === 401
            ? "permission_denied"
            : "internal";
      throw new MistyError(code, text || `Server responded ${response.status} for ${path}`);
    }
    if (response.status === 204) return undefined as T;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      const txt = await response.text().catch(() => "");
      if (!txt.trim()) return undefined as T;
      try {
        return JSON.parse(txt) as T;
      } catch {
        return txt as unknown as T;
      }
    }
    return (await response.json()) as T;
  };

  const sendJson = <T>(path: string, method: string, body?: unknown): Promise<T> =>
    requestJson<T>(path, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const requestBytes = async (path: string): Promise<Uint8Array> => {
    const headers = await authHeaders(path, "GET");
    const response = await fetchImpl(`${origin}${path}`, { headers });
    if (!response.ok) {
      const code =
        response.status === 404
          ? "not_found"
          : response.status === 403 || response.status === 401
            ? "permission_denied"
            : "internal";
      throw new MistyError(code, `Server responded ${response.status} for ${path}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  };

  const artifacts: ArtifactsClient = {
    async list(filter) {
      const query = filter?.projectId ? `?project_id=${encodeURIComponent(filter.projectId)}` : "";
      return unwrapArray<SpaceArtifact>(await requestJson(`${spacePath}/artifacts${query}`), "artifacts");
    },
    get: (artifactId) => requestJson<SpaceArtifact>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}`),
    content: (artifactId, version) => {
      const query = version === undefined ? "" : `?version=${encodeURIComponent(String(version))}`;
      return requestBytes(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}/content${query}`);
    },
    async create(input) {
      const form = new FormData();
      form.append("name", input.name);
      if (input.mime) form.append("mime", input.mime);
      if (input.projectId) form.append("project_id", input.projectId);
      form.append("file", new Blob([toArrayBuffer(input.bytes)], { type: input.mime || "application/octet-stream" }), input.name);
      return requestJson<SpaceArtifact>(`${spacePath}/artifacts`, { method: "POST", body: form });
    },
    async saveVersion(artifactId, bytes, input) {
      const form = new FormData();
      form.append("file", new Blob([toArrayBuffer(bytes)], { type: input?.mime || "application/octet-stream" }), "content");
      return requestJson<SpaceArtifact>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}/versions`, {
        method: "POST",
        body: form,
      });
    },
    rename: (artifactId, name) => sendJson<SpaceArtifact>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}`, "PATCH", { name }),
    remove: (artifactId) => requestJson<void>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}`, { method: "DELETE" }),
    async listVersions(artifactId) {
      return unwrapArray<SpaceArtifactVersion>(
        await requestJson(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}/versions`),
        "versions",
      );
    },
    restoreVersion: (artifactId, version) =>
      sendJson<SpaceArtifact>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/restore`, "POST"),
    deleteVersion: (artifactId, version) =>
      requestJson<void>(`${spacePath}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}`, { method: "DELETE" }),
    setVisibility: (artifactId, visibility) =>
      sendJson(`${spacePath}/items/artifact/${encodeURIComponent(artifactId)}/visibility`, "PUT", { visibility }),
    usage: () => requestJson<Record<string, unknown>>(`${spacePath}/library/usage`),
  };

  const projects: ProjectsClient = {
    async list() {
      return unwrapArray<SpaceProject>(await requestJson(`${spacePath}/projects`), "projects");
    },
    async get(projectId) {
      // The server exposes project reads through the Space collection.
      const project = (await projects.list()).find((item) => item.id === projectId);
      if (!project) throw new MistyError("not_found", "Project not found.");
      return project;
    },
    create: (input) => sendJson<SpaceProject>(`${spacePath}/projects`, "POST", input),
    update: (projectId, input) => sendJson<SpaceProject>(`${spacePath}/projects/${encodeURIComponent(projectId)}`, "PATCH", input),
    remove: (projectId) => requestJson<void>(`${spacePath}/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" }),
    async listMembers(projectId) {
      return unwrapArray(await requestJson(`${spacePath}/projects/${encodeURIComponent(projectId)}/members`), "members");
    },
    addMember: (projectId, userId, role) =>
      sendJson(`${spacePath}/projects/${encodeURIComponent(projectId)}/members`, "POST", {
        user_id: userId,
        ...(role ? { role } : {}),
      }),
    updateMember: (projectId, userId, role) =>
      sendJson(`${spacePath}/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, "PATCH", { role }),
    removeMember: (projectId, userId) =>
      requestJson<void>(`${spacePath}/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, {
        method: "DELETE",
      }),
    updateSetup: (projectId, setup) =>
      sendJson(`${spacePath}/projects/${encodeURIComponent(projectId)}/setup`, "PATCH", setup),
    async listTasks(projectId) {
      const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
      return unwrapArray<SpaceTask>(await requestJson(`${spacePath}/tasks${query}`), "tasks");
    },
    async searchTasks(query) {
      return unwrapArray<SpaceTask>(await requestJson(`${spacePath}/tasks/search?q=${encodeURIComponent(query)}`), "tasks");
    },
    getTask: (taskId) => requestJson<Record<string, unknown>>(`${spacePath}/tasks/${encodeURIComponent(taskId)}`),
    createTask: (input) =>
      sendJson<SpaceTask>(`${spacePath}/tasks`, "POST", {
        title: input.title,
        description: input.description ?? "",
        project_id: input.projectId ?? null,
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.priority === undefined ? {} : { priority: input.priority }),
        assignee_id: input.assigneeId ?? null,
        ...(input.dueDate === undefined ? {} : { due_date: input.dueDate }),
      }),
    updateTask: (taskId, input) =>
      sendJson<SpaceTask>(`${spacePath}/tasks/${encodeURIComponent(taskId)}`, "PATCH", {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.priority === undefined ? {} : { priority: input.priority }),
        ...(input.assigneeId === undefined ? {} : { assignee_id: input.assigneeId }),
        ...(input.dueDate === undefined ? {} : { due_date: input.dueDate }),
      }),
    deleteTask: (taskId) => requestJson<void>(`${spacePath}/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" }),
    moveTask: (taskId, projectId) =>
      sendJson<SpaceTask>(`${spacePath}/tasks/${encodeURIComponent(taskId)}/move`, "POST", { project_id: projectId }),
    duplicateTask: (taskId) => sendJson<SpaceTask>(`${spacePath}/tasks/${encodeURIComponent(taskId)}/duplicate`, "POST"),
    async taskFeed() {
      return unwrapArray(await requestJson(`${spacePath}/task-feed`), "items", "events", "feed");
    },
    addComment: (taskId, body) =>
      sendJson(`${spacePath}/tasks/${encodeURIComponent(taskId)}/comments`, "POST", { body }),
    updateComment: (commentId, body) =>
      sendJson(`${spacePath}/task-comments/${encodeURIComponent(commentId)}`, "PATCH", { body }),
    deleteComment: (commentId) =>
      requestJson<void>(`${spacePath}/task-comments/${encodeURIComponent(commentId)}`, { method: "DELETE" }),
    async listLabels() {
      return unwrapArray<SpaceTaskLabel>(await requestJson(`${spacePath}/task-labels`), "labels");
    },
    createLabel: (input) => sendJson<SpaceTaskLabel>(`${spacePath}/task-labels`, "POST", input),
    updateLabel: (labelId, input) =>
      sendJson<SpaceTaskLabel>(`${spacePath}/task-labels/${encodeURIComponent(labelId)}`, "PATCH", input),
    deleteLabel: (labelId) =>
      requestJson<void>(`${spacePath}/task-labels/${encodeURIComponent(labelId)}`, { method: "DELETE" }),
    addLink: (taskId, input) => sendJson(`${spacePath}/tasks/${encodeURIComponent(taskId)}/links`, "POST", input),
    deleteLink: (taskId, linkId) =>
      requestJson<void>(`${spacePath}/tasks/${encodeURIComponent(taskId)}/links/${encodeURIComponent(linkId)}`, {
        method: "DELETE",
      }),
    addRelation: (taskId, input) =>
      sendJson(`${spacePath}/tasks/${encodeURIComponent(taskId)}/relations`, "POST", {
        target_task_id: input.targetTaskId,
        kind: input.kind,
      }),
    deleteRelation: (taskId, relationId) =>
      requestJson<void>(`${spacePath}/tasks/${encodeURIComponent(taskId)}/relations/${encodeURIComponent(relationId)}`, {
        method: "DELETE",
      }),
  };

  const spaces: SpacesClient = {
    async listSpaces() {
      return unwrapArray<Record<string, unknown>>(await requestJson("/v1/spaces"), "spaces");
    },
    info: () => requestJson<Record<string, unknown>>(spacePath),
    createSpace: (input) => sendJson<Record<string, unknown>>("/v1/spaces", "POST", input),
    updateSpace: (input) => sendJson<Record<string, unknown>>(spacePath, "PATCH", input),
    deleteSpace: () => requestJson<void>(spacePath, { method: "DELETE" }),
    searchAll: (query) => requestJson<Record<string, unknown>>(`/v1/search?q=${encodeURIComponent(query)}&space_id=${encodeURIComponent(options.spaceId)}`),
    async channels() {
      return unwrapArray<SpaceChannel>(await requestJson(`${spacePath}/conversations`), "conversations", "channels");
    },
    createChannel: (input) =>
      sendJson<SpaceChannel>(`${spacePath}/conversations`, "POST", {
        name: input.name,
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.agentId ? { agent_id: input.agentId } : {}),
        ...(input.categoryId ? { category_id: input.categoryId } : {}),
      }),
    updateChannel: (conversationId, input) =>
      sendJson<SpaceChannel>(`${spacePath}/conversations/${encodeURIComponent(conversationId)}`, "PATCH", input),
    deleteChannel: (conversationId) =>
      requestJson<void>(`${spacePath}/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" }),
    createCategory: (name) => sendJson(`${spacePath}/categories`, "POST", { name }),
    updateCategory: (categoryId, name) =>
      sendJson(`${spacePath}/categories/${encodeURIComponent(categoryId)}`, "PATCH", { name }),
    deleteCategory: (categoryId) =>
      requestJson<void>(`${spacePath}/categories/${encodeURIComponent(categoryId)}`, { method: "DELETE" }),
    async members() {
      return unwrapArray<SpaceMember>(await requestJson(`${spacePath}/members`), "members");
    },
    async readMessages(conversationId, limit = 50) {
      return unwrapArray<SpaceMessage>(
        await requestJson(`${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages?limit=${limit}`),
        "messages",
      );
    },
    async searchMessages(query) {
      return unwrapArray<SpaceMessage>(
        await requestJson(`${spacePath}/messages/search?q=${encodeURIComponent(query)}`),
        "messages",
      );
    },
    sendMessage: (conversationId, body) =>
      sendJson<SpaceMessage>(`${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages`, "POST", { body }),
    editMessage: (conversationId, messageId, body) =>
      sendJson<SpaceMessage>(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
        "PUT",
        { body },
      ),
    deleteMessage: (conversationId, messageId) =>
      requestJson<void>(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      ),
    reactMessage: (conversationId, messageId, emoji) =>
      requestJson(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`,
        { method: "PUT" },
      ),
    unreactMessage: (conversationId, messageId, emoji) =>
      requestJson<void>(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`,
        { method: "DELETE" },
      ),
    pinMessage: (conversationId, messageId) =>
      requestJson(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/pin`,
        { method: "PUT" },
      ),
    unpinMessage: (conversationId, messageId) =>
      requestJson<void>(
        `${spacePath}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/pin`,
        { method: "DELETE" },
      ),
    markRead: (conversationId, seq) =>
      sendJson(`${spacePath}/conversations/${encodeURIComponent(conversationId)}/read`, "POST", seq === undefined ? {} : { seq }),
    async listThreads() {
      return unwrapArray(await requestJson(`${spacePath}/threads`), "threads");
    },
    async listInvitations() {
      return unwrapArray(await requestJson(`${spacePath}/invitations`), "invitations");
    },
    createInvitation: (input) =>
      sendJson(`${spacePath}/invitations`, "POST", {
        ...(input.email ? { email: input.email } : {}),
        ...(input.roleId ? { role_id: input.roleId } : {}),
      }),
    revokeInvitation: (inviteId) =>
      requestJson<void>(`${spacePath}/invitations/${encodeURIComponent(inviteId)}`, { method: "DELETE" }),
    async listJoinRequests() {
      return unwrapArray(await requestJson(`${spacePath}/join-requests`), "requests", "join_requests");
    },
    decideJoinRequest: (userId, approve) =>
      sendJson(`${spacePath}/join-requests/${encodeURIComponent(userId)}`, "POST", { approve }),
    async listRoles() {
      return unwrapArray<SpaceRole>(await requestJson(`${spacePath}/roles`), "roles");
    },
    createRole: (input) => sendJson<SpaceRole>(`${spacePath}/roles`, "POST", input),
    updateRole: (roleId, input) => sendJson<SpaceRole>(`${spacePath}/roles/${encodeURIComponent(roleId)}`, "PATCH", input),
    deleteRole: (roleId) => requestJson<void>(`${spacePath}/roles/${encodeURIComponent(roleId)}`, { method: "DELETE" }),
    setMemberRoles: (userId, roleIds) =>
      sendJson(`${spacePath}/members/${encodeURIComponent(userId)}/roles`, "PUT", { role_ids: roleIds }),
    removeMember: (userId) =>
      requestJson<void>(`${spacePath}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  };

  const agents: AgentsClient = {
    runPage: (conversationId, threadId, options) =>
      readAgentRunPage(requestJson, spacePath, conversationId, threadId, options),
    async list() {
      return unwrapArray<SpaceAgentRecord>(await requestJson(`${spacePath}/agents`), "agents");
    },
    save: (agentId, definition) =>
      sendJson<SpaceAgentRecord>(`${spacePath}/agents/${encodeURIComponent(agentId)}`, "PUT", definition),
    remove: (agentId) => requestJson<void>(`${spacePath}/agents/${encodeURIComponent(agentId)}`, { method: "DELETE" }),
    setWake: (agentId, allowWake) =>
      sendJson(`${spacePath}/agents/${encodeURIComponent(agentId)}/wake`, "PUT", { allow_wake: allowWake }),
    async activity() {
      return unwrapArray(await requestJson(`${spacePath}/agent-activity`), "activity", "items");
    },
  };

  const memory: MemoryClient = {
    async list(channelId) {
      const res = await requestJson<{ files?: MemoryFile[] }>(
        `${spacePath}/conversations/${encodeURIComponent(channelId)}/memory`,
      );
      return res.files ?? [];
    },
    async put(channelId, input) {
      const res = await sendJson<{ file: MemoryFile }>(
        `${spacePath}/conversations/${encodeURIComponent(channelId)}/memory`,
        "PUT",
        {
          owner_handle: input.ownerHandle ?? "",
          name: input.name,
          content: input.content,
          agent_name: input.agentName ?? "",
          ...(input.expectedVersion === undefined ? {} : { expected_version: input.expectedVersion }),
        },
      );
      return res.file;
    },
    remove: (channelId, ownerHandle, name) =>
      requestJson<void>(
        `${spacePath}/conversations/${encodeURIComponent(channelId)}/memory?owner=${encodeURIComponent(ownerHandle)}&name=${encodeURIComponent(name)}`,
        { method: "DELETE" },
      ),
  };

  return { artifacts, projects, spaces, agents, memory };
}
