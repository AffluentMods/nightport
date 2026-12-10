// Re-exports the verified MCP plugin catalog from electron/shared/mcp-catalog.ts so Settings
// components and existing imports share one single source of truth with Ask Nightport.
export {
  MCP_CATALOG_CHECKED as EXAMPLES_CHECKED,
  MCP_PLUGIN_CATALOG as TOOL_SERVER_EXAMPLES,
  MCP_PLUGIN_CATEGORIES,
  MCP_PLUGIN_CATEGORY_LABELS,
  authLabel,
  findCatalogPlugin,
  searchMcpCatalog,
  type McpPluginAuth,
  type McpPluginCategory,
  type McpPluginEntry as ToolServerExample,
  type McpPluginMaintainer,
  type McpRegistryEntry,
} from '../../electron/shared/mcp-catalog';
