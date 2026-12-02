import type { Groundmail } from 'groundmail'
import { describe, expect, it, vi } from 'vitest'
import { CONTACT_TOOLS, MAX_MCP_CSV_BYTES, callContactTool } from './contact-tools'

function fakeClient() {
  const fn = () => vi.fn().mockResolvedValue({ ok: true })
  return {
    contacts: { list: fn(), create: fn(), batch: fn(), update: fn(), remove: fn(), imports: { create: fn(), get: fn() } },
    lists: { list: fn(), create: fn(), remove: fn(), addContacts: fn(), removeContact: fn() },
    broadcasts: {
      list: fn(),
      get: fn(),
      create: fn(),
      update: fn(),
      remove: fn(),
      audience: fn(),
      preview: fn(),
      test: fn(),
      send: fn(),
      pause: fn(),
      resume: fn(),
      cancel: fn(),
      recipients: fn(),
    },
  }
}

const call = (client: ReturnType<typeof fakeClient>, name: string, args: Record<string, unknown>) =>
  callContactTool(client as unknown as Groundmail, name, args)

describe('contact and broadcast tools', () => {
  it('leaves other tools to the caller', async () => {
    expect(await call(fakeClient(), 'send_email', {})).toBeNull()
  })

  it('refuses a call missing what it needs, before reaching the API', async () => {
    const client = fakeClient()
    for (const [name, args] of [
      ['add_contact', { email: 'ada@example.com' }],
      ['add_contacts', { contacts: [] }],
      ['add_contacts_to_list', { list: 'beta' }],
      ['import_contacts_csv', { csv: '   ', consent_source: 'x' }],
      ['send_broadcast', {}],
      ['send_test_broadcast', { id: 'b1' }],
    ] as const) {
      expect((await call(client, name, args))?.isError, name).toBe(true)
    }
    expect(client.contacts.create).not.toHaveBeenCalled()
    expect(client.broadcasts.send).not.toHaveBeenCalled()
  })

  it('takes CSV text up to 1 MB, measured in bytes, and points larger files elsewhere', async () => {
    expect(MAX_MCP_CSV_BYTES).toBe(1024 * 1024)
    const tool = CONTACT_TOOLS.find((entry) => entry.name === 'import_contacts_csv')
    expect(tool?.description).toContain('up to 1 MB')
    const client = fakeClient()
    // 600,000 characters, but over 1 MB as UTF-8.
    const accented = `email\n${'é'.repeat(600_000)}`
    const refused = await call(client, 'import_contacts_csv', { csv: accented, consent_source: 'x' })
    expect(refused?.isError).toBe(true)
    expect(JSON.stringify(refused)).toContain('20 MB')
    expect(client.contacts.imports.create).not.toHaveBeenCalled()

    const fits = `email\n${'a'.repeat(MAX_MCP_CSV_BYTES - 6)}`
    expect((await call(client, 'import_contacts_csv', { csv: fits, consent_source: 'x' }))?.isError).toBeFalsy()
    expect(client.contacts.imports.create).toHaveBeenCalledTimes(1)
  })

  it('caps a test at 5 addresses and a batch at 1,000 contacts', async () => {
    const client = fakeClient()
    const tooMany = Array.from({ length: 6 }, (_, i) => `t${i}@example.com`)
    expect((await call(client, 'send_test_broadcast', { id: 'b1', to: tooMany }))?.isError).toBe(true)
    const contacts = Array.from({ length: 1001 }, (_, i) => ({ email: `c${i}@example.com` }))
    expect((await call(client, 'add_contacts', { contacts, consent_source: 'x' }))?.isError).toBe(true)
    expect(client.broadcasts.test).not.toHaveBeenCalled()
    expect(client.contacts.batch).not.toHaveBeenCalled()
  })

  it('takes a single test address as a string too', async () => {
    const client = fakeClient()
    await call(client, 'send_test_broadcast', { id: 'b1', to: 'me@example.com' })
    expect(client.broadcasts.test).toHaveBeenCalledWith('b1', ['me@example.com'])
  })

  it('passes null through to clear a draft field, and leaves out what was not passed', async () => {
    const client = fakeClient()
    await call(client, 'update_broadcast', { id: 'b1', template: null, subject: 'Hi' })
    expect(client.broadcasts.update).toHaveBeenCalledWith('b1', { template: null, subject: 'Hi' })
  })

  it('schedules with scheduled_at and sends now without it', async () => {
    const client = fakeClient()
    await call(client, 'send_broadcast', { id: 'b1', scheduled_at: '2026-12-02T09:00:00Z' })
    await call(client, 'send_broadcast', { id: 'b1' })
    expect(client.broadcasts.send.mock.calls).toEqual([
      ['b1', { scheduled_at: '2026-12-02T09:00:00Z' }],
      ['b1', {}],
    ])
  })

  it('refuses an unknown recipient status', async () => {
    const client = fakeClient()
    expect((await call(client, 'list_broadcast_recipients', { id: 'b1', status: 'bounced' }))?.isError).toBe(true)
    expect(client.broadcasts.recipients).not.toHaveBeenCalled()
  })

  it('marks sending and deleting as needing care', () => {
    const byName = new Map(CONTACT_TOOLS.map((tool) => [tool.name, tool.annotations]))
    expect(byName.get('send_broadcast')).toMatchObject({ destructiveHint: true, openWorldHint: true, idempotentHint: false })
    expect(byName.get('get_broadcast_preview')).toMatchObject({ readOnlyHint: true })
    expect(byName.get('delete_contact')).toMatchObject({ destructiveHint: true })
  })
})
