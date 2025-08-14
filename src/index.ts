import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, CallToolRequest } from "@modelcontextprotocol/sdk/types.js";

async function main() {
  const server = new Server(
    { name: "ts-my-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } }
  );

  // listTools handler (minimal)
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "hello",
          description: "Return a friendly greeting. Optional name argument.",
          inputSchema: {
            type: "object",
            properties: {
              name: { type: "string", description: "Name to greet" }
            },
            required: [],
            additionalProperties: false
          }
        },
        {
          name: "get_current_time",
          description: "Get the current date and time.",
          inputSchema: {
            type: "object",
            properties: {
              timezone: { type: "string", description: "Timezone (optional, defaults to local)" }
            },
            required: [],
            additionalProperties: false
          }
        }
      ]
    };
  });

  // callTool handler
  server.setRequestHandler(CallToolRequestSchema, async (req: CallToolRequest) => {
    if (req.params.name === "hello") {
      const input = (req.params.arguments ?? {}) as { name?: string };
      const who = input.name?.trim() || "world";
      return {
        content: [
          { type: "text", text: `Hello, ${who}!` }
        ]
      };
    } else if (req.params.name === "get_current_time") {
      const input = (req.params.arguments ?? {}) as { timezone?: string };
      const now = new Date();
      
      let timeString: string;
      if (input.timezone) {
        try {
          timeString = now.toLocaleString("ja-JP", { timeZone: input.timezone });
        } catch (error) {
          timeString = now.toISOString();
        }
      } else {
        timeString = now.toLocaleString("ja-JP");
      }
      
      return {
        content: [
          { type: "text", text: `Current time: ${timeString}` }
        ]
      };
    } else {
      throw new Error("Unknown tool: " + req.params.name);
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
