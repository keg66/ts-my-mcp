import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import { exec } from "child_process";
import { promisify } from "util";
import { readFile, access } from "fs/promises";
import { constants } from "fs";

const execAsync = promisify(exec);

// Tool handler functions
async function handleHelloTool(args: any) {
  const input = (args ?? {}) as { name?: string };
  const who = input.name?.trim() || "world";
  return {
    content: [
      { type: "text", text: `Hello, ${who}!` }
    ]
  };
}

async function handleGetCurrentTimeTool(args: any) {
  const input = (args ?? {}) as { timezone?: string };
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
}

async function handleFindFilesTool(args: any) {
  const input = (args ?? {}) as { 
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
}

async function handleReadFileContentTool(args: any) {
  const input = (args ?? {}) as { 
    file_path: string; 
    max_lines?: number; 
    encoding?: string 
  };
  
  try {
    // セキュリティのため、危険な文字をエスケープ
    let filePath = input.file_path.replace(/[;&|`$()]/g, '');
    
    // 相対パスの場合は絶対パスに変換
    if (!filePath.startsWith('/')) {
      filePath = process.cwd() + '/' + filePath;
    }
    
    // ファイルの存在確認
    await access(filePath, constants.F_OK);
    
    // ファイルサイズの制限チェック（10MBまで）
    const { stdout: sizeOutput } = await execAsync(`wc -c "${filePath}"`);
    const fileSize = parseInt(sizeOutput.split(' ')[0]);
    if (fileSize > 10 * 1024 * 1024) {
      return {
        content: [
          { type: "text", text: `Error: File is too large (${Math.round(fileSize / 1024 / 1024)}MB). Maximum size is 10MB.` }
        ]
      };
    }
    
    const encoding = (input.encoding as BufferEncoding) || 'utf8';
    const maxLines = input.max_lines || 1000;
    
    // ファイル内容を読み取り
    const content = await readFile(filePath, encoding);
    const lines = content.split('\n');
    
    let result = "";
    if (lines.length > maxLines) {
      result = `File content (first ${maxLines} lines of ${lines.length} total):\n\n`;
      result += lines.slice(0, maxLines).join('\n');
      result += `\n\n... (${lines.length - maxLines} more lines truncated)`;
    } else {
      result = `File content (${lines.length} lines):\n\n`;
      result += content;
    }
    
    return {
      content: [
        { type: "text", text: result }
      ]
    };
  } catch (error: any) {
    let errorMessage = "Unknown error occurred";
    if (error.code === 'ENOENT') {
      errorMessage = "File not found";
    } else if (error.code === 'EACCES') {
      errorMessage = "Permission denied";
    } else if (error.code === 'EISDIR') {
      errorMessage = "Path is a directory, not a file";
    } else {
      errorMessage = error.message || "Unknown error occurred";
    }
    
    return {
      content: [
        { type: "text", text: `Error reading file: ${errorMessage}` }
      ]
    };
  }
}

async function handleGrepSearchTool(args: any) {
  const input = (args ?? {}) as { 
    pattern: string;
    path?: string; 
    file_pattern?: string;
    case_sensitive?: boolean;
    recursive?: boolean;
    max_results?: number;
    show_line_numbers?: boolean;
  };
  
  try {
    // セキュリティのため、危険な文字をエスケープ
    const pattern = input.pattern.replace(/[;&|`$()]/g, '');
    let searchPath = (input.path || "/").replace(/[;&|`$()]/g, '');
    
    // 相対パスの場合は絶対パスに変換
    if (!searchPath.startsWith('/')) {
      searchPath = process.cwd() + '/' + searchPath;
    }
    
    let command = 'grep';
    
    // オプションの設定
    let options = '';
    if (!input.case_sensitive) {
      options += 'i'; // case insensitive
    }
    if (input.show_line_numbers) {
      options += 'n'; // show line numbers
    }
    if (input.recursive !== false) {
      options += 'r'; // recursive by default
    }
    options += 'H'; // show filename
    
    if (options) {
      command += ` -${options}`;
    }
    
    // パターンとパスを追加
    command += ` "${pattern}" "${searchPath}"`;
    
    // ファイルパターンの指定
    if (input.file_pattern) {
      const filePattern = input.file_pattern.replace(/[;&|`$()]/g, '');
      command += ` --include="${filePattern}"`;
    }
    
    // 結果数を制限
    const maxResults = input.max_results || 100;
    command += ` | head -${maxResults}`;
    
    const { stdout, stderr } = await execAsync(command, { 
      timeout: 15000, // 15秒タイムアウト
    });
    
    let result = "";
    if (stdout) {
      const lines = stdout.trim().split('\n').filter(line => line);
      if (lines.length === 0) {
        result = `No matches found for pattern "${input.pattern}"`;
      } else {
        result = `Found ${lines.length} match(es) for pattern "${input.pattern}":\n\n`;
        result += lines.join('\n');
        if (lines.length >= maxResults) {
          result += `\n\n(Results limited to ${maxResults} matches)`;
        }
      }
    } else {
      result = `No matches found for pattern "${input.pattern}"`;
    }
    
    if (stderr && !stderr.includes('Permission denied')) {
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
        { type: "text", text: `Error searching with grep: ${errorMessage}` }
      ]
    };
  }
}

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
        },
        {
          name: "read_file_content",
          description: "Read the contents of a file from the filesystem.",
          inputSchema: {
            type: "object",
            properties: {
              file_path: { type: "string", description: "Absolute or relative path to the file to read" },
              max_lines: { type: "number", description: "Maximum number of lines to read (optional, defaults to 1000)" },
              encoding: { 
                type: "string", 
                enum: ["utf8", "ascii", "latin1"],
                description: "File encoding (optional, defaults to utf8)" 
              }
            },
            required: ["file_path"],
            additionalProperties: false
          }
        },
        {
          name: "grep_search",
          description: "Search for text patterns in files using grep command.",
          inputSchema: {
            type: "object",
            properties: {
              pattern: { type: "string", description: "Text pattern to search for" },
              path: { type: "string", description: "Directory or file path to search in (defaults to root '/')" },
              file_pattern: { type: "string", description: "File pattern to limit search (e.g., '*.txt', '*.py')" },
              case_sensitive: { type: "boolean", description: "Whether search should be case sensitive (defaults to false)" },
              recursive: { type: "boolean", description: "Whether to search recursively in subdirectories (defaults to true)" },
              max_results: { type: "number", description: "Maximum number of results to return (defaults to 100)" },
              show_line_numbers: { type: "boolean", description: "Whether to show line numbers in results (defaults to false)" }
            },
            required: ["pattern"],
            additionalProperties: false
          }
        }
      ]
    };
  });

  // callTool handler
  server.setRequestHandler(CallToolRequestSchema, async (req: CallToolRequest) => {
    const toolName = req.params.name;
    const args = req.params.arguments;

    switch (toolName) {
      case "hello":
        return await handleHelloTool(args);
      case "get_current_time":
        return await handleGetCurrentTimeTool(args);
      case "find_files":
        return await handleFindFilesTool(args);
      case "read_file_content":
        return await handleReadFileContentTool(args);
      case "grep_search":
        return await handleGrepSearchTool(args);
      default:
        throw new Error("Unknown tool: " + toolName);
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
