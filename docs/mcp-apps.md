---
title: MCP Apps
order: 13
---

# MCP Apps

[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) is MCP's official extension for interfaces: an MCP
server links a tool to a `ui://` resource, an HTML page, and the host shows that page beside the tool's result.
The page talks to the host in MCP's own JSON-RPC over `postMessage`, so it can call the server's tools again,
read its resources and size itself.

`@misty/sdk/mcp-apps` is the host side, the part Misty uses to show such a page. Any host can use it.

## Showing a view

Give it the server, the resource and an element to draw in. The server is anything with `callTool` and
`readResource` in MCP's shape, such as a client from the MCP TypeScript SDK.

```ts
import { mcpAppsCapability, mountMcpApp, readMcpAppResource, toolUiResource } from "@misty/sdk/mcp-apps";

const client = new Client(
  { name: "my-host", version: "1.0.0" },
  { capabilities: mcpAppsCapability() },
);
await client.connect(transport);

const { tools } = await client.listTools();
const tool = tools.find((item) => item.name === "get_weather")!;
const uri = toolUiResource(tool);
if (uri) {
  const server = {
    callTool: (params) => client.callTool(params),
    readResource: (params) => client.readResource(params),
  };
  const view = mountMcpApp({
    container: document.querySelector("#weather")!,
    server,
    resource: await readMcpAppResource(server, uri),
    tool,
    toolInput: { location: "Lisbon" },
    toolResult: await client.callTool({ name: tool.name, arguments: { location: "Lisbon" } }),
    hostContext: { theme: "dark", containerDimensions: { width: 640, maxHeight: 540 } },
  });
  await view.ready;
}
```

`mountMcpApp` draws a sandboxed iframe in the container and answers the page:

- `ui/initialize` with the host's capabilities and `hostContext`, then waits for `ui/notifications/initialized`
  before it sends anything else, as the spec asks.
- `tools/call` and `resources/read` go to your server. `allowTool(name)` decides which tools a page may call; a
  host should refuse tools whose `_meta.ui.visibility` leaves out `"app"` (`callableByApp`).
- `ui/notifications/size-changed` sets the frame's height, up to `containerDimensions.maxHeight`.
- `ui/open-link`, `ui/message`, `ui/update-model-context` and `ui/request-display-mode` go to `onOpenLink`,
  `onMessage`, `onModelContext` and `onDisplayMode`. Leave one out and the page is told the host doesn't offer it.
- `notifications/message` goes to `onLog`.

The view it returns sends the rest: `toolInput`, `toolInputPartial`, `toolResult`, `toolCancelled` and
`setHostContext`. `close()` asks the page to tear down (`ui/resource-teardown`), waits a moment for its answer,
then removes the frame.

## The sandbox

The page always runs in an iframe with an opaque origin (`allow-scripts allow-forms`, never `allow-same-origin`),
so it can't reach the host or another view.

- Without `sandbox`, the page goes in by `srcdoc` with the resource's Content Security Policy (`mcpAppCsp`) set
  at the top of its head. A `srcdoc` frame also inherits the host page's own policy, so this only works on a
  host whose policy lets inline scripts run.
- With `sandbox: { url }`, it follows the spec's proxy for web hosts: the frame loads your sandbox page from
  another origin, which says `ui/notifications/sandbox-proxy-ready`, gets the HTML in
  `ui/notifications/sandbox-resource-ready`, puts it in an inner frame of its own and passes every other message
  through. Serve that page with the CSP header from `mcpAppCsp(resource.meta.csp)` plus your own
  `frame-ancestors`, so the policy is the server's and nothing in the page can loosen it.

Camera, microphone, location and clipboard are given only where the resource asks for them and the host passes
them in `grant`.

## As a Space app

A UI made for MCP Apps becomes a Space app with `mcp: "mcp-apps"` in its `misty-app.json`. Its page runs its MCP
server in the browser, the same server it would run anywhere (the MCP TypeScript SDK's `McpServer`, with its
tools linked to `ui://` resources), and hands it the transport `hostMcpAppPage` gives it instead of
`misty.mcpTransport()`:

```ts
import { connect } from "@misty/sdk";
import { hostMcpAppPage } from "@misty/sdk/mcp-apps";

const misty = await connect();
const page = hostMcpAppPage(misty);
await server.connect(page.transport);
```

That is all the page does. `hostMcpAppPage` is the MCP Apps host inside the app's page:

- It shares the page's one MCP server between Misty and the view. Misty reaches it as it reaches every app's
  frame MCP, so its tools go to agents through Misty's app tools (`apps_list`, `app_tools`, `app_call`), all
  but those whose `visibility` leaves out `"model"`. Misty's `initialize` is told the host shows MCP Apps, so a
  server that checks the client's capabilities registers its UI tools.
- Once the server has answered, it lists the tools, reads the first `ui://` resource a tool links (or the one
  you name in `resource`, else the first in `resources/list`) and draws it filling the page, or the `container`
  you pass, sized to it as it changes.
- The view runs in the sandbox proxy Misty serves on the app's own origin (`MCP_APP_VIEW_PATH`,
  `/__misty/mcp-view`), with the resource's own Content Security Policy as its header. Misty lets an
  `mcp-apps` page frame only its own origin, so nothing else can be framed.
- The view's `tools/call` and `resources/read` go to the same server, inside the page; only tools whose
  `visibility` includes `"app"` may be called.
- When an agent calls a tool linked to the view, the view gets the call's `tool-input` and then its
  `tool-result` (or `tool-cancelled`), so it shows what the agent did as it happens.
- Links (`ui/open-link`) leave the app the way any link does: Misty offers to open them in its browser. The
  theme follows Misty's (`themeContext`), and changes as Misty's does.

`page.view` resolves to the shown view, or null when the server links no UI; `page.close()` tears it down.

### A server outside the page

When the app's MCP server doesn't run in a browser, it runs as the app's local server (`server_program` in the
registry: one program from the maker's pinned release, on `127.0.0.1`, reachable only from that app's page), and
the page joins the two over MCP's Streamable HTTP transport:

```ts
import { connect } from "@misty/sdk";
import { connectMcpAppServer, hostMcpAppPage, httpMcpServer } from "@misty/sdk/mcp-apps";

const misty = await connect();
const page = hostMcpAppPage(misty);
connectMcpAppServer(page, httpMcpServer(window.__MISTY_APP_SERVER__ + "/mcp"));
```

`httpMcpServer(url)` speaks Streamable HTTP to the server (JSON and event-stream answers, its session id), and
`connectMcpAppServer(page, server)` passes every message between them (Misty gives the page its server's address
as `window.__MISTY_APP_SERVER__`), so Misty, agents and the view reach the
server as they would one in the page. The registry entry then carries this page as its build, and the server as
its `server_program`. The server has to be a program of its own: a server that needs Node installed ships as a
single executable (Node's single executable applications, or `bun build --compile`), since Misty runs no runtime
of its own for apps.

## Helpers

| Export | What it does |
| --- | --- |
| `toolUiResource(tool)` | The tool's `ui://` resource, from `_meta.ui.resourceUri` or the older `_meta["ui/resourceUri"]` |
| `toolVisibility`, `visibleToModel`, `callableByApp` | Who may see and call a tool; with no `visibility` it is both |
| `mcpAppsCapability()` | The client capability that tells a server this host shows MCP Apps |
| `readMcpAppResource(server, uri)`, `mcpAppResourceOf(uri, read)` | The page's HTML and its `_meta.ui`, checked to be `text/html;profile=mcp-app` |
| `mcpAppCsp(csp)` | The page's Content Security Policy: only the origins the resource declares, the spec's strict default otherwise |
| `mcpAppAllow(permissions)`, `grantedPermissions(declared, grant)` | The frame's `allow` attribute |
| `hostMcpAppPage(misty, options)` | The host inside an `mcp-apps` Space app's page, above |
| `httpMcpServer(url)`, `connectMcpAppServer(page, server)` | An MCP server the page reaches over Streamable HTTP, such as the app's local server, joined to the page's host |
| `themeContext(theme)` | Misty's theme as MCP Apps' `theme` and `styles` |

## Connectors in Misty

A connector (an app's own MCP server the person signed in to) whose tool links a UI shows it in the agent's
chat: open the step that ran the tool and its view is there, under the step, fed the tool's input and result.
Misty asks every connector for MCP Apps when it connects and keeps tools meant only for the app's view
(`visibility: ["app"]`) away from agents. The view's own tool calls go through Misty to the same connector,
signed in as the person; anything Misty would ask about first (sending, sharing, deleting, paying) is refused
from the view and left to the agent, where the person approves it.
