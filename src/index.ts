import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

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
        },
        {
          name: "find_files",
          description: "Search for files and directories using bash find command. Can search the entire host filesystem.",
          inputSchema: {
            type: "object",
            properties: {
              path: { type: "string", description: "Starting directory path (defaults to root directory '/' for host-wide search)" },
              name_pattern: { type: "string", description: "File name pattern to search for (e.g., '*.txt', 'README*')" },
              type: { 
                type: "string", 
                enum: ["f", "d", "l"],
                description: "File type: 'f' for files, 'd' for directories, 'l' for symbolic links (optional)" 
              },
              max_depth: { type: "number", description: "Maximum depth to search (optional)" }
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
    } else if (req.params.name === "find_files") {
      const input = (req.params.arguments ?? {}) as { 
        path?: string; 
        name_pattern?: string; 
        type?: string; 
        max_depth?: number 
      };
      
      try {
        // セキュリティのため、危険な文字をエスケープ
        let basePath = input.path || "/";
        basePath = basePath.replace(/[;&|`$()]/g, '');
        
        // 相対パスの場合は絶対パスに変換
        if (!basePath.startsWith('/')) {
          basePath = process.cwd() + '/' + basePath;
        }
        
        let command = `find "${basePath}"`;
        
        // 最大深度の設定
        if (input.max_depth !== undefined && input.max_depth > 0) {
          command += ` -maxdepth ${input.max_depth}`;
        }
        
        // ファイルタイプの設定
        if (input.type && ['f', 'd', 'l'].includes(input.type)) {
          command += ` -type ${input.type}`;
        }
        
        // ファイル名パターンの設定
        if (input.name_pattern) {
          const pattern = input.name_pattern.replace(/[;&|`$()]/g, '');
          command += ` -name "${pattern}"`;
        }
        
        // 結果を制限（大量の結果を防ぐため）
        command += " | head -100";
        
        const { stdout, stderr } = await execAsync(command, { 
          timeout: 10000, // 10秒タイムアウト
        });
        
        let result = "";
        if (stdout) {
          const lines = stdout.trim().split('\n').filter(line => line);
          if (lines.length === 0) {
            result = "No files found matching the criteria.";
          } else {
            result = `Found ${lines.length} file(s):\n${lines.join('\n')}`;
            if (lines.length >= 100) {
              result += "\n\n(Results limited to 100 items)";
            }
          }
        } else {
          result = "No files found matching the criteria.";
        }
        
        if (stderr) {
          result += `\n\nWarnings/Errors:\n${stderr}`;
        }
        
        return {
          content: [
            { type: "text", text: result }
          ]
        };
      } catch (error: any) {
        const errorMessage = error.message || "Unknown error occurred";
        return {
          content: [
            { type: "text", text: `Error searching files: ${errorMessage}` }
          ]
        };
      }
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
