import { describe, expect, it, vi } from 'vitest'
import { BILLING_IN_DASHBOARD_NOTE, MCP_TOOLS, callMcpTool, formatToolError } from './tools'

function mockClient() {
  return {
    emails: {
      send: vi.fn().mockResolvedValue({ id: 'msg_1', status: 'sent' }),
      list: vi.fn().mockResolvedValue({ data: [], has_more: false, next_cursor: null }),
      get: vi.fn().mockResolvedValue({ email: { id: 'msg_1', status: 'sent' } }),
      insights: vi.fn().mockResolvedValue({ window: '7d', totals: { sent: 1 } }),
      testWebhook: vi.fn().mockResolvedValue({ ok: true, payload: {}, delivered: false }),
    },
    batches: {
      get: vi.fn().mockResolvedValue({ batch_id: 'batch_1', created_at: '2026-11-03T00:00:00.000Z', total: 1, counts: { scheduled: 1 } }),
      cancel: vi.fn().mockResolvedValue({ batch_id: 'batch_1', cancelled: 1, already_cancelled: 0, not_cancellable: 0 }),
    },
    domains: {
      list: vi.fn().mockResolvedValue({ data: [], has_more: false, next_cursor: null }),
      create: vi.fn().mockResolvedValue({ domain: { id: 'dom_1', name: 'example.com' } }),
      apply: vi.fn().mockResolvedValue({ ok: true, applied: 4 }),
      verify: vi.fn().mockResolvedValue({ status: 'verified' }),
    },
    webhooks: {
      list: vi.fn().mockResolvedValue({ webhooks: [], has_more: false, next_cursor: null }),
      create: vi.fn().mockResolvedValue({ webhook: { id: 'wh_1' }, secret: 'whsec_x' }),
      delete: vi.fn().mockResolvedValue({ ok: true }),
      rotateSecret: vi.fn().mockResolvedValue({ webhook: { id: 'wh_1' }, secret: 'whsec_new' }),
    },
    suppressions: {
      list: vi.fn().mockResolvedValue({ data: [], has_more: false, next_cursor: null }),
      create: vi.fn().mockResolvedValue({ suppression: { id: 'sup_1', email: 'a@b.com' } }),
      remove: vi.fn().mockResolvedValue({ ok: true }),
      listCategoryOptOuts: vi.fn().mockResolvedValue({ data: [], has_more: false, next_cursor: null }),
      removeCategoryOptOut: vi.fn().mockResolvedValue({ ok: true, deleted: 1 }),
    },
    templates: {
      list: vi.fn().mockResolvedValue({ data: [], has_more: false, next_cursor: null }),
      get: vi.fn().mockResolvedValue({ template: { id: 'tpl_1', alias: 'welcome' } }),
    },
    receivedEmails: {
      list: vi.fn().mockResolvedValue({ received_emails: [], has_more: false, next_cursor: null }),
    },
  }
}

describe('callMcpTool', () => {
  it('list_received_emails passes the domain and in_reply_to_email filters to the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_received_emails', {
      domain: 'reply.example.com',
      in_reply_to_email: 'msg_1',
      limit: 10,
    })
    expect(client.receivedEmails.list).toHaveBeenCalledWith({
      limit: 10,
      cursor: undefined,
      domain: 'reply.example.com',
      inReplyToEmail: 'msg_1',
    })

    await callMcpTool(client as never, 'list_received_emails', {})
    expect(client.receivedEmails.list).toHaveBeenLastCalledWith({ limit: undefined, cursor: undefined, domain: undefined })
  })

  it('list_received_emails passes to, from and the received window to the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_received_emails', {
      to: 'support@acme.com',
      from: 'billing@vendor.com',
      received_after: '2026-12-15T09:00:00Z',
      received_before: '2026-12-16',
    })
    expect(client.receivedEmails.list).toHaveBeenCalledWith({
      limit: undefined,
      cursor: undefined,
      domain: undefined,
      to: 'support@acme.com',
      from: 'billing@vendor.com',
      receivedAfter: '2026-12-15T09:00:00Z',
      receivedBefore: '2026-12-16',
    })

    const tool = MCP_TOOLS.find((t) => t.name === 'list_received_emails')!
    expect(Object.keys(tool.inputSchema.properties)).toEqual(
      expect.arrayContaining(['to', 'from', 'received_after', 'received_before']),
    )
  })

  it('list_received_emails builds the exact query string through the SDK', async () => {
    const { Groundmail } = await import('groundmail')
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ received_emails: [], has_more: false, next_cursor: null }), { status: 200 }),
    )
    const client = new Groundmail('gm_test_key', { baseUrl: 'http://localhost:3003/api', fetch: fetchMock })
    await callMcpTool(client, 'list_received_emails', {
      to: 'support+billing@acme.com',
      from: 'billing@vendor.com',
      received_after: '2026-12-01',
      received_before: '2026-12-02',
    })
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'http://localhost:3003/api/received-emails?to=support%2Bbilling%40acme.com&from=billing%40vendor.com&received_after=2026-12-01&received_before=2026-12-02',
    )
  })

  it('import_from_provider passes a Resend key, and Amazon SES credentials and region', async () => {
    const run = vi.fn().mockResolvedValue({ id: 'mig_1', status: 'completed' })
    const client = { migrations: { run } }

    await callMcpTool(client as never, 'import_from_provider', { provider: 'resend', api_key: 're_full', dry_run: true })
    expect(run).toHaveBeenLastCalledWith({ provider: 'resend', api_key: 're_full', dry_run: true })

    await callMcpTool(client as never, 'import_from_provider', {
      provider: 'ses',
      aws_access_key_id: 'AKIAIOSFODNN7EXAMPLE',
      aws_secret_access_key: 'secret',
      aws_region: 'eu-west-1',
      resources: ['suppressions'],
    })
    expect(run).toHaveBeenLastCalledWith({
      provider: 'ses',
      aws_access_key_id: 'AKIAIOSFODNN7EXAMPLE',
      aws_secret_access_key: 'secret',
      aws_region: 'eu-west-1',
      resources: ['suppressions'],
    })

    const missing = await callMcpTool(client as never, 'import_from_provider', { provider: 'ses', aws_access_key_id: 'AKIA1' })
    expect(missing.isError).toBe(true)
    expect(JSON.stringify(missing.content)).toContain('aws_region')
    expect(run).toHaveBeenCalledTimes(2)

    await callMcpTool(client as never, 'import_from_provider', {
      provider: 'azure',
      azure_subscription_id: 'f4adabe6-ac2c-4f75-8133-7ee0dab92c28',
      api_key: 'ignored',
      dry_run: true,
    })
    expect(run).toHaveBeenLastCalledWith({ provider: 'azure', azure_subscription_id: 'f4adabe6-ac2c-4f75-8133-7ee0dab92c28', dry_run: true })
    const noSubscription = await callMcpTool(client as never, 'import_from_provider', { provider: 'azure' })
    expect(noSubscription.isError).toBe(true)
    expect(JSON.stringify(noSubscription.content)).toContain('azure_subscription_id')
    expect(JSON.stringify(noSubscription.content)).toContain('Connect Azure')
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('send_email calls the SDK', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'send_email', {
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
    })

    expect(client.emails.send).toHaveBeenCalledWith({
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
      reply_to: undefined,
    })
    expect(result.content[0]?.text).toContain('msg_1')
  })

  it('send_email passes markdown to the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', {
      from: 'reports@example.com',
      to: 'owner@example.com',
      subject: 'Weekly metrics',
      markdown: '| Metric | Value |\n|---|---:|\n| Signups | 50 |',
    })
    expect(client.emails.send).toHaveBeenCalledWith(
      expect.objectContaining({ markdown: '| Metric | Value |\n|---|---:|\n| Signups | 50 |', html: undefined }),
    )
  })

  it('send_email forwards category newsletter and list_emails the stream filter', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', {
      from: 'news@example.com',
      to: 'reader@example.org',
      subject: 'Issue 1',
      html: '<p>Hi</p>',
      category: 'newsletter',
    })
    expect(client.emails.send).toHaveBeenCalledWith(expect.objectContaining({ category: 'newsletter' }))

    const bad = await callMcpTool(client as never, 'send_email', {
      from: 'news@example.com',
      to: 'reader@example.org',
      subject: 'Issue 1',
      category: 'marketing',
    })
    expect(bad.isError).toBe(true)

    await callMcpTool(client as never, 'list_emails', { stream: 'newsletter' })
    expect(client.emails.list).toHaveBeenCalledWith(expect.objectContaining({ stream: 'newsletter' }))
  })

  it('send_email sends as a saved sender without from', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', {
      sender: 'billing',
      to: 'owner@example.com',
      template_alias: 'receipt',
    })
    const params = client.emails.send.mock.calls[0][0]
    expect(params).toMatchObject({ sender: 'billing', to: 'owner@example.com', template: { id: 'receipt' } })
    expect(params).not.toHaveProperty('from')
  })

  it('get_brand and update_brand call the SDK', async () => {
    const brand = {
      get: vi.fn().mockResolvedValue({ brand: { is_set: false, settings: {} } }),
      update: vi.fn().mockResolvedValue({ brand: { is_set: true, settings: {} } }),
    }
    const client = { brand }
    await callMcpTool(client as never, 'get_brand', {})
    expect(brand.get).toHaveBeenCalled()

    const empty = await callMcpTool(client as never, 'update_brand', {})
    expect(empty.isError).toBe(true)
    expect(brand.update).not.toHaveBeenCalled()

    await callMcpTool(client as never, 'update_brand', {
      company_name: 'Acme Inc',
      address: null,
      logo: { url: 'https://cdn.acme.com/logo.png', align: 'left' },
      settings: { linkColor: '#2f6feb' },
    })
    expect(brand.update).toHaveBeenCalledWith({
      company_name: 'Acme Inc',
      address: null,
      logo: { url: 'https://cdn.acme.com/logo.png', align: 'left' },
      settings: { linkColor: '#2f6feb' },
    })
  })

  it('list_senders and create_sender call the SDK', async () => {
    const senders = {
      list: vi.fn().mockResolvedValue({ data: [] }),
      create: vi.fn().mockResolvedValue({ sender: { id: 's_1', handle: 'billing' } }),
    }
    const client = { senders }
    await callMcpTool(client as never, 'list_senders', {})
    expect(senders.list).toHaveBeenCalled()

    const missing = await callMcpTool(client as never, 'create_sender', { name: 'Acme Billing' })
    expect(missing.isError).toBe(true)
    expect(senders.create).not.toHaveBeenCalled()

    await callMcpTool(client as never, 'create_sender', {
      name: 'Acme Billing',
      address: 'billing@mail.acme.com',
      reply_to: 'billing@acme.com',
      handle: 'billing',
      is_default: true,
    })
    expect(senders.create).toHaveBeenCalledWith({
      name: 'Acme Billing',
      address: 'billing@mail.acme.com',
      reply_to: 'billing@acme.com',
      handle: 'billing',
      is_default: true,
    })
  })

  it('send_email omits subject when using a template', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', {
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
      template_alias: 'welcome',
      variables: { name: 'Ada' },
    })

    expect(client.emails.send).toHaveBeenCalledWith({
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
      html: undefined,
      text: undefined,
      reply_to: undefined,
      template: { id: 'welcome', variables: { name: 'Ada' } },
    })
    expect(client.emails.send.mock.calls[0]?.[0]).not.toHaveProperty('subject')
  })

  it('send_email requires to and subject; from is left to the API (default sender)', async () => {
    const client = mockClient()
    // No from or sender: the team's default sender may apply, so the API decides.
    const noFrom = await callMcpTool(client as never, 'send_email', {
      to: 'owner@example.com',
      subject: 'Hi',
    })
    expect(noFrom.isError).toBeFalsy()
    expect(client.emails.send.mock.calls[0]?.[0]).not.toHaveProperty('from')
    client.emails.send.mockClear()

    const missingTo = await callMcpTool(client as never, 'send_email', {
      from: 'noreply@mail.groundmail.dev',
      subject: 'Hi',
    })
    expect(missingTo.isError).toBe(true)
    expect(missingTo.content[0]?.text).toMatch(/to/i)

    const missingSubject = await callMcpTool(client as never, 'send_email', {
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
    })
    expect(missingSubject.isError).toBe(true)
    expect(missingSubject.content[0]?.text).toMatch(/subject/i)
  })

  it('list_emails forwards status, recipient, every tag and the date window', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_emails', {
      status: 'Held',
      to: 'jane@acme.com',
      tag: ['order_id:ord_123', 'vip', ' '],
      created_after: '2026-12-01',
      created_before: '2026-12-08T00:00:00Z',
    })
    expect(client.emails.list).toHaveBeenCalledWith({
      limit: undefined,
      cursor: undefined,
      status: 'held',
      to: 'jane@acme.com',
      tag: ['order_id:ord_123', 'vip'],
      created_after: '2026-12-01',
      created_before: '2026-12-08T00:00:00Z',
    })

    await callMcpTool(client as never, 'list_emails', { tag: 'order_id:ord_123' })
    expect(client.emails.list).toHaveBeenLastCalledWith({ limit: undefined, cursor: undefined, tag: ['order_id:ord_123'] })

    vi.mocked(client.emails.list).mockClear()
    const bad = await callMcpTool(client as never, 'list_emails', { status: 'lost' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]?.text).toContain('held')
    expect(client.emails.list).not.toHaveBeenCalled()
  })

  it('list_emails builds the exact query string through the SDK', async () => {
    const { Groundmail } = await import('groundmail')
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ emails: [], has_more: false, next_cursor: null }), { status: 200 }),
    )
    const client = new Groundmail('gm_test_key', { baseUrl: 'http://localhost:3003/api', fetch: fetchMock })
    await callMcpTool(client, 'list_emails', {
      status: 'bounced',
      to: 'jane+billing@acme.com',
      tag: ['order_id:ord_1', 'vip'],
      created_after: '2026-12-01',
      created_before: '2026-12-02',
    })
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'http://localhost:3003/api/emails?status=bounced&to=jane%2Bbilling%40acme.com&tag=order_id%3Aord_1&tag=vip&created_after=2026-12-01&created_before=2026-12-02',
    )
  })

  it('list_automation_runs sends held, status, limit and cursor to the API and returns the page fields', async () => {
    const { Groundmail } = await import('groundmail')
    const run = {
      id: 'run_1',
      automation_id: 'aut_1',
      status: 'waiting',
      current_step: 1,
      waiting_for_event: null,
      wait_timeout_at: '2026-12-15T10:00:00.000Z',
      deferred: { reason: 'frequency_cap', until: '2026-12-15T10:00:00.000Z' },
      deferral_count: 1,
      last_error: null,
      created_at: '2026-12-01T00:00:00.000Z',
      completed_at: null,
    }
    const notHeld = { ...run, id: 'run_2', status: 'completed', deferred: null }
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        // The API decides what is held; the tool passes on whatever it returns.
        new Response(JSON.stringify({ runs: [run, notHeld], has_more: true, next_cursor: 'cur_2' }), { status: 200 }),
    )
    const client = new Groundmail('gm_test_key', { baseUrl: 'http://localhost:3003/api', fetch: fetchMock })

    const result = await callMcpTool(client, 'list_automation_runs', { held: true })
    expect(fetchMock.mock.calls[0]![0]).toBe('http://localhost:3003/api/automations/runs?held=true')
    const body = JSON.parse(result.content[0]!.text)
    expect(body.runs.map((r: { id: string }) => r.id)).toEqual(['run_1', 'run_2'])
    expect(body.has_more).toBe(true)
    expect(body.next_cursor).toBe('cur_2')

    await callMcpTool(client, 'list_automation_runs', {
      automation_id: 'aut_1',
      status: 'failed',
      held: false,
      limit: 20,
      cursor: 'cur_2',
    })
    expect(fetchMock.mock.calls[1]![0]).toBe(
      'http://localhost:3003/api/automations/runs?automation_id=aut_1&status=failed&held=false&limit=20&cursor=cur_2',
    )

    const bad = await callMcpTool(client, 'list_automation_runs', { status: 'stuck' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]?.text).toContain('waiting')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('list_automation_runs lists its filters and page fields in its schemas', () => {
    const tool = MCP_TOOLS.find((t) => t.name === 'list_automation_runs')!
    expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['automation_id', 'status', 'held', 'limit', 'cursor']),
    )
    expect(Object.keys(tool.outputSchema?.properties ?? {})).toEqual(
      expect.arrayContaining(['runs', 'has_more', 'next_cursor']),
    )
  })

  it('list_emails and get_email call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_emails', { limit: 10 })
    expect(client.emails.list).toHaveBeenCalledWith({ limit: 10, cursor: undefined })

    await callMcpTool(client as never, 'get_email', { id: 'msg_1' })
    expect(client.emails.get).toHaveBeenCalledWith('msg_1')
  })

  it('get_batch and cancel_batch call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'get_batch', { batch_id: 'batch_1' })
    expect(client.batches.get).toHaveBeenCalledWith('batch_1')

    const result = await callMcpTool(client as never, 'cancel_batch', { batch_id: 'batch_1' })
    expect(client.batches.cancel).toHaveBeenCalledWith('batch_1')
    expect(result.isError).toBeFalsy()

    expect((await callMcpTool(client as never, 'cancel_batch', {})).isError).toBe(true)
    expect(client.batches.cancel).toHaveBeenCalledTimes(1)
  })

  it('verify_domain calls the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'verify_domain', { domain: 'example.com' })
    expect(client.domains.verify).toHaveBeenCalledWith('example.com')
  })

  it('list_domains and create_domain call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_domains', {})
    expect(client.domains.list).toHaveBeenCalled()

    await callMcpTool(client as never, 'create_domain', {
      name: 'example.com',
      inbound_enabled: true,
    })
    expect(client.domains.create).toHaveBeenCalledWith({
      name: 'example.com',
      inbound_enabled: true,
    })
  })

  it('apply_domain_dns requires provider', async () => {
    const client = mockClient()
    const missing = await callMcpTool(client as never, 'apply_domain_dns', {
      domain: 'example.com',
    })
    expect(missing.isError).toBe(true)
    expect(missing.content[0]?.text).toMatch(/provider/i)
    expect(client.domains.apply).not.toHaveBeenCalled()

    const invalid = await callMcpTool(client as never, 'apply_domain_dns', {
      domain: 'example.com',
      provider: 'route53',
    })
    expect(invalid.isError).toBe(true)
    expect(client.domains.apply).not.toHaveBeenCalled()
  })

  it('apply_domain_dns calls the SDK when provider is set', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'apply_domain_dns', {
      domain: 'example.com',
      provider: 'cloudflare',
    })

    expect(client.domains.apply).toHaveBeenCalledWith('example.com', { provider: 'cloudflare' })
    expect(result.isError).toBeUndefined()
  })

  it('test inbox tools call the SDK', async () => {
    const client = {
      testInbox: {
        info: vi.fn().mockResolvedValue({ domain: 'acme.test.groundmail.dev', address: 'run-x@acme.test.groundmail.dev' }),
        list: vi.fn().mockResolvedValue({ emails: [], has_more: false, next_cursor: null }),
        get: vi.fn().mockResolvedValue({ id: 'tie_1', code: '123456' }),
        waitFor: vi.fn().mockResolvedValue({ id: 'tie_1', code: '123456' }),
      },
    }
    const address = await callMcpTool(client as never, 'get_test_inbox_address', {})
    expect(address.structuredContent).toEqual({
      test_inbox: { domain: 'acme.test.groundmail.dev', address: 'run-x@acme.test.groundmail.dev' },
    })

    await callMcpTool(client as never, 'list_test_emails', { to: 'a@acme.test.groundmail.dev' })
    expect(client.testInbox.list).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@acme.test.groundmail.dev' }))

    const got = await callMcpTool(client as never, 'get_test_email', { id: 'tie_1' })
    expect(got.structuredContent).toEqual({ email: { id: 'tie_1', code: '123456' } })

    await callMcpTool(client as never, 'wait_for_test_email', { to: 'a@acme.test.groundmail.dev', timeout: 120 })
    expect(client.testInbox.waitFor).toHaveBeenCalledWith({ to: 'a@acme.test.groundmail.dev', timeout: 60_000, since: undefined })

    expect((await callMcpTool(client as never, 'wait_for_test_email', {})).isError).toBe(true)
  })

  it('create_webhook passes the mailbox filter', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'create_webhook', {
      url: 'https://example.com/hook',
      events: ['mailbox.message.received'],
      mailboxes: ['mbx_1'],
    })
    expect(client.webhooks.create).toHaveBeenCalledWith({
      url: 'https://example.com/hook',
      events: ['mailbox.message.received'],
      mailboxes: ['mbx_1'],
    })
  })

  it('webhook tools call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_webhooks', {})
    expect(client.webhooks.list).toHaveBeenCalled()

    await callMcpTool(client as never, 'create_webhook', {
      url: 'https://example.com/hooks',
      events: ['email.bounced'],
    })
    expect(client.webhooks.create).toHaveBeenCalledWith({
      url: 'https://example.com/hooks',
      events: ['email.bounced'],
    })

    await callMcpTool(client as never, 'delete_webhook', { id: 'wh_1' })
    expect(client.webhooks.delete).toHaveBeenCalledWith('wh_1')

    const rotated = await callMcpTool(client as never, 'rotate_webhook_secret', { id: 'wh_1' })
    expect(client.webhooks.rotateSecret).toHaveBeenCalledWith('wh_1')
    expect(JSON.stringify(rotated)).toContain('whsec_new')
    const missing = await callMcpTool(client as never, 'rotate_webhook_secret', {})
    expect(missing.isError).toBe(true)
    expect(client.webhooks.rotateSecret).toHaveBeenCalledTimes(1)
  })

  it('suppression tools call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_suppressions', { email: 'a@b.com' })
    expect(client.suppressions.list).toHaveBeenCalledWith({
      limit: undefined,
      cursor: undefined,
      email: 'a@b.com',
    })

    await callMcpTool(client as never, 'add_suppression', {
      email: 'a@b.com',
      reason: 'bounced',
    })
    expect(client.suppressions.create).toHaveBeenCalledWith({
      email: 'a@b.com',
      reason: 'bounced',
    })

    await callMcpTool(client as never, 'remove_suppression', { email: 'a@b.com' })
    expect(client.suppressions.remove).toHaveBeenCalledWith('a@b.com')
  })

  it('category opt-out tools call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_category_opt_outs', { tenant: 'writer_1', category: 'newsletter' })
    expect(client.suppressions.listCategoryOptOuts).toHaveBeenCalledWith({
      limit: undefined,
      cursor: undefined,
      email: undefined,
      category: 'newsletter',
      tenant: 'writer_1',
    })

    await callMcpTool(client as never, 'remove_category_opt_out', {
      email: 'reader@example.com',
      category: 'newsletter',
      tenant: 'writer_1',
    })
    expect(client.suppressions.removeCategoryOptOut).toHaveBeenCalledWith('reader@example.com', {
      category: 'newsletter',
      tenant: 'writer_1',
    })

    const bad = await callMcpTool(client as never, 'remove_category_opt_out', { email: 'a@b.com', category: 'x' })
    expect(bad.isError).toBe(true)
  })

  it('template tools call the SDK', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'list_templates', { status: 'published' })
    expect(client.templates.list).toHaveBeenCalledWith({
      limit: undefined,
      cursor: undefined,
      status: 'published',
    })

    await callMcpTool(client as never, 'get_template', { alias: 'welcome' })
    expect(client.templates.get).toHaveBeenCalledWith('welcome')
  })

  it('send_test_webhook_event calls emails.testWebhook', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_test_webhook_event', {
      event: 'email.bounced',
      email_id: 'msg_1',
      deliver: false,
    })
    expect(client.emails.testWebhook).toHaveBeenCalledWith({
      event: 'email.bounced',
      email_id: 'msg_1',
      deliver: false,
    })
  })

  it('send_test_webhook_event rejects invalid event', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'send_test_webhook_event', {
      event: 'not.real',
    })
    expect(result.isError).toBe(true)
    expect(client.emails.testWebhook).not.toHaveBeenCalled()
  })

  it('formats API errors with code, status and docs link', () => {
    const text = formatToolError({
      message: 'Sandbox sends are limited to owner@example.com.',
      code: 'forbidden',
      status: 403,
      upgradeUrl: '/settings/billing',
    })
    expect(text).toContain('Sandbox sends are limited')
    expect(text).toContain('code: forbidden (HTTP 403)')
    expect(text).toContain('upgrade: https://app.groundmail.dev/settings/billing')
    expect(text).toContain('how to fix: https://docs.groundmail.dev/errors#forbidden')
    expect(text).toContain(BILLING_IN_DASHBOARD_NOTE)
    expect(formatToolError(new Error('boom'))).toBe('boom')
    expect(formatToolError({ message: 'Not found', code: 'not_found', status: 404 })).not.toContain('billing')
  })

  it('formats the hint, docs link and required scope the SDK error carries', () => {
    const text = formatToolError({
      message: 'This credential cannot add domains.',
      code: 'insufficient_scope',
      status: 403,
      hint: 'Reconnect with the domains:write scope.',
      docsUrl: 'https://docs.groundmail.dev/errors#insufficient_scope',
      requiredScope: 'domains:write',
    })
    expect(text).toContain('code: insufficient_scope (HTTP 403)')
    expect(text).toContain('required scope: domains:write')
    expect(text).toContain('hint: Reconnect with the domains:write scope.')
    expect(text).toContain('how to fix: https://docs.groundmail.dev/errors#insufficient_scope')
  })

  it('returns object results as structuredContent beside the text', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'send_email', {
      from: 'noreply@mail.groundmail.dev',
      to: 'owner@example.com',
      subject: 'Hi',
    })
    expect(result.structuredContent).toEqual({ id: 'msg_1', status: 'sent' })
    expect(JSON.parse(result.content[0]?.text ?? '')).toEqual(result.structuredContent)
  })

  it('does not attach structuredContent to errors', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'get_email', {})
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toBeUndefined()
  })

  it('tenant tools call the SDK', async () => {
    const tenant = { id: 'ten_1', external_id: 'acme', status: 'active' }
    const tenants = {
      list: vi.fn().mockResolvedValue({ data: [tenant], has_more: false, next_cursor: null }),
      create: vi.fn().mockResolvedValue({ tenant }),
      get: vi.fn().mockResolvedValue({ tenant }),
      update: vi.fn().mockResolvedValue({ tenant }),
      pause: vi.fn().mockResolvedValue({ tenant: { ...tenant, status: 'paused' } }),
      resume: vi.fn().mockResolvedValue({ tenant }),
      stats: vi.fn().mockResolvedValue({ tenant: 'acme', stats: { days: 30 } }),
    }
    const client = { ...mockClient(), tenants }

    await callMcpTool(client as never, 'list_tenants', { status: 'paused', limit: 5 })
    expect(tenants.list).toHaveBeenCalledWith({ limit: 5, cursor: undefined, status: 'paused' })

    await callMcpTool(client as never, 'create_tenant', {
      external_id: 'acme',
      name: 'Acme',
      daily_limit: 500,
      stream_policy: 'transactional_only',
      metadata: { plan: 'pro' },
    })
    expect(tenants.create).toHaveBeenCalledWith({
      external_id: 'acme',
      name: 'Acme',
      daily_limit: 500,
      stream_policy: 'transactional_only',
      metadata: { plan: 'pro' },
    })

    await callMcpTool(client as never, 'get_tenant', { tenant: 'acme' })
    expect(tenants.get).toHaveBeenCalledWith('acme')

    await callMcpTool(client as never, 'update_tenant', { tenant: 'acme', daily_limit: null })
    expect(tenants.update).toHaveBeenCalledWith('acme', { daily_limit: null })

    await callMcpTool(client as never, 'pause_tenant', { tenant: 'acme', reason: 'unpaid' })
    expect(tenants.pause).toHaveBeenCalledWith('acme', 'unpaid')

    await callMcpTool(client as never, 'resume_tenant', { tenant: 'acme' })
    expect(tenants.resume).toHaveBeenCalledWith('acme')

    await callMcpTool(client as never, 'get_tenant_stats', { tenant: 'acme', days: 30 })
    expect(tenants.stats).toHaveBeenCalledWith('acme', { days: 30 })
  })

  it('tenant tools validate arguments before calling the API', async () => {
    const tenants = { create: vi.fn(), update: vi.fn(), get: vi.fn() }
    const client = { ...mockClient(), tenants }
    expect((await callMcpTool(client as never, 'create_tenant', {})).isError).toBe(true)
    expect((await callMcpTool(client as never, 'create_tenant', { external_id: 'a', stream_policy: 'x' })).isError).toBe(true)
    expect((await callMcpTool(client as never, 'update_tenant', { tenant: 'a' })).isError).toBe(true)
    expect((await callMcpTool(client as never, 'update_tenant', { tenant: 'a', daily_limit: -1 })).isError).toBe(true)
    expect((await callMcpTool(client as never, 'get_tenant', {})).isError).toBe(true)
    expect(tenants.create).not.toHaveBeenCalled()
    expect(tenants.update).not.toHaveBeenCalled()
    expect(tenants.get).not.toHaveBeenCalled()
  })

  it('passes tenant to sends, lists, domains, suppressions, webhooks and test events', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', {
      from: 'a@acme.com',
      to: 'b@example.com',
      subject: 'Hi',
      text: 'x',
      tenant: 'acme',
    })
    expect(client.emails.send.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
    await callMcpTool(client as never, 'list_emails', { tenant: 'acme' })
    expect(client.emails.list.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
    await callMcpTool(client as never, 'list_domains', { tenant: 'acme' })
    expect(client.domains.list.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
    await callMcpTool(client as never, 'create_domain', { name: 'mail.acme.com', tenant: 'acme' })
    expect(client.domains.create).toHaveBeenCalledWith({ name: 'mail.acme.com', tenant: 'acme' })
    await callMcpTool(client as never, 'list_suppressions', { tenant: 'acme' })
    expect(client.suppressions.list.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
    await callMcpTool(client as never, 'add_suppression', { email: 'x@y.com', tenant: 'acme' })
    expect(client.suppressions.create.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
    await callMcpTool(client as never, 'remove_suppression', { email: 'x@y.com', tenant: 'acme' })
    expect(client.suppressions.remove).toHaveBeenCalledWith('x@y.com', { tenant: 'acme' })
    await callMcpTool(client as never, 'create_webhook', { url: 'https://x.test/h', tenants: ['acme'] })
    expect(client.webhooks.create).toHaveBeenCalledWith({ url: 'https://x.test/h', tenants: ['acme'] })
    await callMcpTool(client as never, 'send_test_webhook_event', { event: 'email.delivered', tenant: 'acme' })
    expect(client.emails.testWebhook.mock.calls[0]?.[0]).toMatchObject({ tenant: 'acme' })
  })

  it('send_email leaves tenant out when not given', async () => {
    const client = mockClient()
    await callMcpTool(client as never, 'send_email', { from: 'a@acme.com', to: 'b@example.com', subject: 'Hi', text: 'x' })
    expect(client.emails.send.mock.calls[0]?.[0]).not.toHaveProperty('tenant')
  })

  it('returns error text for unknown tools', async () => {
    const client = mockClient()
    const result = await callMcpTool(client as never, 'nope', {})
    expect(result.isError).toBe(true)
  })
})

describe('resolveApiKey', () => {
  it('requires GROUNDMAIL_API_KEY', async () => {
    const prev = process.env.GROUNDMAIL_API_KEY
    delete process.env.GROUNDMAIL_API_KEY
    const { resolveApiKey } = await import('./tools')
    expect(() => resolveApiKey()).toThrow(/GROUNDMAIL_API_KEY/)
    process.env.GROUNDMAIL_API_KEY = prev
  })
})
