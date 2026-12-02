import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js'
import { describe, expect, it } from 'vitest'
import { MAX_MCP_CSV_BYTES } from './contact-tools'
import { MAX_MCP_REQUEST_BYTES } from './http'

/**
 * A CSV the import tool accepts always reaches it over the hosted server, however
 * the MCP client encodes it: JSON escaping can grow text up to six times (a control
 * character such as U+001B becomes `\u001b`), and some clients escape every
 * non-ASCII character too. Uses the SDK's own body reader, which answers 413 first.
 */

/** A tools/call request for import_contacts_csv, with the other arguments at a generous size. */
function importCall(csv: string, encode: (value: unknown) => string = JSON.stringify): string {
  return encode({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'import_contacts_csv',
      arguments: { csv, consent_source: 'x'.repeat(200), list: 'newsletter-subscribers', filename: 'f'.repeat(255) },
    },
  })
}

/** Like Python's json.dumps with its default ensure_ascii: every non-ASCII character escaped. */
function asciiOnly(value: unknown): string {
  return JSON.stringify(value).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

async function fits(body: string): Promise<boolean> {
  const request = new Request('http://localhost/mcp', { method: 'POST', body })
  const read = await readRequestBody(request, MAX_MCP_REQUEST_BYTES)
  return !read.tooLarge
}

/** A tools/call request for create_broadcast with html and text at the API's limit. */
function broadcastCall(body: string, encode: (value: unknown) => string): string {
  return encode({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'create_broadcast', arguments: { name: 'December', subject: 'News', html: body, text: body } },
  })
}

/** html and text may each be this many characters (MAX_BODY_LENGTH in the app). */
const MAX_BROADCAST_BODY_LENGTH = 1_000_000

describe('MCP request size', () => {
  it('reads a broadcast with html and text at their limits, however the client escapes them', async () => {
    expect(await fits(broadcastCall('あ'.repeat(MAX_BROADCAST_BODY_LENGTH), asciiOnly))).toBe(true)
    expect(await fits(broadcastCall('\u0001'.repeat(MAX_BROADCAST_BODY_LENGTH), JSON.stringify))).toBe(true)
  })

  it('reads a CSV at the limit made of characters JSON escapes the most', async () => {
    const csv = '\u001b'.repeat(MAX_MCP_CSV_BYTES)
    expect(Buffer.byteLength(csv)).toBe(MAX_MCP_CSV_BYTES)
    expect(await fits(importCall(csv))).toBe(true)
  })

  it('reads a CSV at the limit from a client that escapes every non-ASCII character', async () => {
    // 4 bytes in UTF-8, 12 escaped as a surrogate pair.
    const csv = '\u{1F600}'.repeat(MAX_MCP_CSV_BYTES / 4)
    expect(Buffer.byteLength(csv)).toBe(MAX_MCP_CSV_BYTES)
    expect(await fits(importCall(csv, asciiOnly))).toBe(true)
  })
})
