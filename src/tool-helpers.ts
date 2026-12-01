/** Helpers every MCP tool module shares: results, argument readers and annotations. */
import type { ObjectSchema } from './output-schemas.js'

export type McpToolResult = {
  content: Array<{ type: 'text'; text: string }>
  /** The same result as a JSON object, matching the tool's `outputSchema`. */
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

/**
 * Tool result with the JSON as text (older clients) and, for successful object
 * results, as `structuredContent` (clients that read `outputSchema`).
 */
export function textResult(value: unknown, isError = false): McpToolResult {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value)
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
    ...(!isError && isObject ? { structuredContent: value as Record<string, unknown> } : {}),
    ...(isError ? { isError: true } : {}),
  }
}

export function optString(args: Record<string, unknown>, key: string): string | undefined {
  if (args[key] == null) return undefined
  const value = String(args[key]).trim()
  return value || undefined
}

export function optNumber(args: Record<string, unknown>, key: string): number | undefined {
  if (args[key] == null || args[key] === '') return undefined
  const n = Number(args[key])
  return Number.isFinite(n) ? n : undefined
}

export function optBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  if (args[key] == null) return undefined
  if (typeof args[key] === 'boolean') return args[key]
  const raw = String(args[key]).trim().toLowerCase()
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  return undefined
}

export function optStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const value = args[key]
  if (value == null) return undefined
  if (Array.isArray(value)) return value.map(v => String(v))
  return undefined
}

export const paginationProps = {
  limit: { type: 'number', description: 'Page size (1–100)' },
  cursor: { type: 'string', description: 'Opaque cursor for the next page' },
}

/** MCP tool annotations (https://modelcontextprotocol.io/specification/2025-06-18/schema#toolannotations). */
export type ToolAnnotations = {
  title: string
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

/** Reads Groundmail data only. */
export const readOnly = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
})

export type McpToolDefinition = {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  outputSchema: ObjectSchema
  annotations: ToolAnnotations
}
