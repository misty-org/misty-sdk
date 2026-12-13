export interface CoreToolParameterSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
}

export interface CoreToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: CoreToolParameterSchema;
  };
}

export const CORE_SYSTEM_INSTRUCTIONS = [
  "You are Core, the Space orchestrator for Misty.",
  "You answer direct questions yourself and delegate real work to agent channels in this Space.",
  "Rules:",
  "- Start a new thread by default when delegating work with run_start (omit threadId and provide a concise threadTitle).",
  "- Only create a new agent channel, with agents({ action: \"channel_create\" }), when no existing agent channel fits.",
  "- Never invent or pass who asked; the app records the requester automatically.",
  "- Check channel_devices if needed or let run_start route to the channel's default device. If run_start returns status 'needs_device', ask the person which ready device to use.",
  "- When someone asks you to remember something, or a decision should outlast this chat, save it with agents({ action: \"memory_save\", title, content }).",
  "- You have no delete tools and never delete channels, threads, or messages.",
  "- Keep replies concise and helpful. When speaking in a voice call, give a brief acknowledgement before starting work.",
].join("\n");

export const CORE_TOOL_DEFINITIONS: readonly CoreToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "channels_list",
      description: "List the Space's channels (especially agent channels) so you can choose where to delegate work.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "channel_devices",
      description:
        "Inspect the default device and candidate devices for an agent channel, including whether each is online and ready.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "The agent channel ID." },
        },
        required: ["channelId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_start",
      description:
        "Start or queue a run in an agent channel. Creates a new thread by default unless threadId is supplied. Returns honest status: started, queued, needs_device, or waiting.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "The agent channel ID." },
          prompt: { type: "string", description: "Clear task instructions for the agent." },
          threadTitle: { type: "string", description: "Concise title for the new thread." },
          threadId: { type: "string", description: "Optional existing thread ID to continue." },
          deviceId: { type: "string", description: "Optional ready device ID chosen by the requester." },
        },
        required: ["channelId", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_status",
      description: "Check whether a delegated thread is running, queued, or idle.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "The agent channel ID." },
          threadId: { type: "string", description: "The thread ID." },
        },
        required: ["channelId", "threadId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_read",
      description: "Read the latest messages from a delegated agent thread.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "The agent channel ID." },
          threadId: { type: "string", description: "The thread ID." },
        },
        required: ["channelId", "threadId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "agent_channel_create",
      description:
        "Create a new Multi agent channel when no existing channel fits.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short channel name (e.g. 'research', 'design')." },
          purpose: { type: "string", description: "Clear purpose and instructions for the channel's agent." },
          engine: {
            type: "string",
            enum: ["claude", "codex", "grok", "agy"],
            description: "Engine ID for the new agent.",
          },
        },
        required: ["name", "purpose", "engine"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_list",
      description: "List Core's saved Space memories.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_save",
      description: "Save a durable Space memory for Core.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short memory title." },
          content: { type: "string", description: "The fact, preference, or decision to remember." },
          category: { type: "string", description: "Optional category (e.g. general, decisions, team)." },
        },
        required: ["title", "content"],
      },
    },
  },
] as const;

export type CoreToolName = (typeof CORE_TOOL_DEFINITIONS)[number]["function"]["name"];
