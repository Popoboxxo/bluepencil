/**
 * Tool response envelope shared by the MCP tool layer, the backend contract and the federation
 * error mapping. Leaf module without imports — neither side pulls the other in.
 */
export interface ToolContent {
  type: "text";
  text: string;
}

export interface ToolResponse {
  content: ToolContent[];
  isError?: boolean;
}
