import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpServer } from './server'
import { MCP_TOOLS } from './tools'

const API_KEY = `gm_${'a'.repeat(48)}`
const NOW = '2026-01-01T00:00:00.000Z'

const email = {
  id: 'msg_1',
  from: 'noreply@example.com',
  to: ['ada@example.com'],
  cc: [],
  bcc: [],
  reply_to: [],
  subject: 'Hi',
  status: 'delivered',
  last_event: 'email.delivered',
  bounce_reason: null,
  delivery: {
    receiving_server: 'mx.example.com',
    response: '250 2.0.0 Ok: queued as 4F2B1C',
    tls: true,
    deferred_response: null,
    deferred_at: null,
  },
  held_back: [],
  tags: [],
  scheduled_at: null,
  cancelled_at: null,
  created_at: NOW,
  sent_at: NOW,
  delivered_at: NOW,
  bounced_at: null,
  opened_at: null,
  clicked_at: null,
}
const domain = {
  id: 'dom_1',
  name: 'example.com',
  status: 'verified',
  created_at: NOW,
  verified_at: NOW,
  open_tracking: false,
  click_tracking: false,
  tracking_status: 'disabled',
  tracking_error: null,
  tls_mode: 'opportunistic',
  inbound_enabled: false,
  inbound_status: 'disabled',
  inbound_error: null,
}
const records = [{ type: 'TXT', host: 'example.com', value: 'v=spf1 ~all', purpose: 'SPF' }]
const webhook = {
  id: 'wh_1',
  url: 'https://example.com/hooks',
  events: ['email.bounced'],
  enabled: true,
  created_at: NOW,
  updated_at: NOW,
}
const suppression = {
  id: 'sup_1',
  email: 'a@example.com',
  reason: null,
  source: 'api',
  created_at: NOW,
  updated_at: NOW,
}
const sender = {
  id: '4f0c7e2a-6b1d-4c55-9a3e-2d8f6a1b9c10',
  name: 'Acme Billing',
  address: 'billing@mail.acme.com',
  from: 'Acme Billing <billing@mail.acme.com>',
  reply_to: 'billing@acme.com',
  handle: 'billing',
  is_default: true,
  used_by: { automations: 1, templates: 2 },
  created_at: NOW,
  updated_at: NOW,
}

const brand = {
  is_set: true,
  settings: { linkColor: '#2f6feb' },
  logo: { url: 'https://cdn.acme.com/logo.png', width: 120, align: 'left' },
  accent_color: '#2f6feb',
  company_name: 'Acme Inc',
  address: '548 Market St',
  website: 'https://acme.com',
  updated_at: NOW,
}

const template = {
  id: 'tpl_1',
  name: 'Welcome',
  alias: 'welcome',
  status: 'published',
  format: 'html',
  subject: 'Hi {{name}}',
  preheader: null,
  html: '<p>Hi</p>',
  text: null,
  design: null,
  variables: ['name'],
  unsubscribe_enabled: false,
  category: 'transactional',
  published_version_id: 'ver_1',
  published_at: NOW,
  created_at: NOW,
  updated_at: NOW,
}
const tenant = {
  id: 'ten_1',
  object: 'tenant',
  external_id: 'acme',
  name: 'Acme',
  status: 'active',
  paused_reason: null,
  paused_at: null,
  pause_source: null,
  default_from_domain: null,
  stream_policy: 'all',
  daily_limit: 500,
  automation_frequency_cap: null,
  metadata: { plan: 'pro' },
  created_at: NOW,
  updated_at: NOW,
}
const page = { has_more: false, next_cursor: null }
const bucket = {
  total_emails: 1,
  attempted: 1,
  sent: 1,
  delivered: 1,
  bounced: 0,
  complained: 0,
  failed: 0,
  suppressed: 0,
  scheduled: 0,
  opened: 0,
  clicked: 0,
  bounce_rate: 0,
  complaint_rate: 0,
  delivery_rate: 1,
  open_rate: 0,
  click_rate: 0,
}

/** What the API returns for each tool's request, as the routes build it. */
const CONTACT = { id: 'c1', email: 'ada@example.com', external_id: null, first_name: 'Ada', last_name: null, attributes: { plan: 'pro' }, status: 'subscribed', consent: { source: 'signup_form', at: NOW }, source: 'api', created_at: NOW, updated_at: NOW }
const LIST = { id: 'l1', name: 'Beta users', key: 'beta-users', description: null, contact_count: 1, created_at: NOW, updated_at: NOW }
const CONTACT_IMPORT = { id: 'imp1', status: 'queued', filename: 'users.csv', rows: { processed: 0, created: 0, updated: 0, invalid: 0 }, row_errors: [], failure_message: null, completed_at: null }
const BROADCAST = { id: 'b1', name: 'December', status: 'draft', lists: ['l1'], from: 'News <news@example.com>', subject: 'Hi', template: null, scheduled_at: null, started_at: null, completed_at: null, pause: null, hold: null, approval: { required: false, approved_at: null, recipient_limit: null }, failure_message: null, recipients: { total: 0, sent: 0, skipped: 0, failed: 0, remaining: 0 } }

const API_RESPONSES: Record<string, unknown> = {
  list_contacts: { data: [CONTACT], has_more: false, next_cursor: null },
  add_contact: { contact: CONTACT },
  add_contacts: { created: 1, updated: 0, errors: [{ index: 1, message: '`email` must be a valid email address' }] },
  update_contact: { contact: CONTACT },
  delete_contact: { ok: true },
  list_lists: { data: [LIST], has_more: false, next_cursor: null },
  create_list: { list: LIST },
  delete_list: { ok: true },
  add_contacts_to_list: { added: 1, not_found: { contact_ids: [], emails: ['nobody@example.com'] } },
  remove_contact_from_list: { ok: true },
  import_contacts_csv: { import: CONTACT_IMPORT },
  get_contact_import: { import: CONTACT_IMPORT },
  list_broadcasts: { data: [BROADCAST], has_more: false, next_cursor: null },
  get_broadcast: { broadcast: BROADCAST },
  create_broadcast: { broadcast: BROADCAST },
  update_broadcast: { broadcast: BROADCAST },
  delete_broadcast: { ok: true },
  get_broadcast_audience: { recipients: 3, left_out: 1, first_broadcast: true, recent_volume: 0, over_first_limit: false, needs_approval: false },
  get_broadcast_preview: { preview: { from: 'News <news@example.com>', subject: 'Hi Ada', html: '<p>Hi Ada</p>', text: null, as: 'ada@example.com' } },
  send_test_broadcast: { data: [{ to: 'me@example.com', email_id: 'msg_t1', error: null }] },
  send_broadcast: { broadcast: { ...BROADCAST, status: 'sending' } },
  pause_broadcast: { broadcast: { ...BROADCAST, status: 'paused' } },
  resume_broadcast: { broadcast: { ...BROADCAST, status: 'sending' } },
  cancel_broadcast: { broadcast: { ...BROADCAST, status: 'cancelled' } },
  list_broadcast_recipients: { data: [{ id: 'r1', contact_id: 'c1', email: 'ada@example.com', status: 'sent', reason: null, email_id: 'msg_1', updated_at: NOW }], has_more: false, next_cursor: null },
  get_import_report: undefined,
  import_from_provider: {
    migration: {
      id: 'mig_1',
      provider: 'sendgrid',
      dry_run: true,
      status: 'completed',
      started_at: NOW,
      resources: ['templates', 'suppressions'],
      has_more: false,
      next_cursor: null,
      retry_after_seconds: null,
      templates: { totals: { found: 1, imported: 1 }, items: [] },
      suppressions: { totals: { found: 3 }, skipped_reasons: {}, estimated: true },
      errors: [],
      notes: [],
      attention: [],
      template_map: [{ source_id: 'd-1', alias: 'welcome' }],
      code_changes: [{ stack: 'node', label: 'Node.js', diff: '-a\n+b' }],
      agent_prompt: 'Switch to Groundmail.',
    },
  },
  send_email: { id: 'msg_1', status: 'queued' },
  // `delivery` is null until a delivery attempt reports one.
  list_emails: { emails: [email, { ...email, id: 'msg_2', status: 'sent', delivered_at: null, delivery: null }], ...page },
  get_email: { email },
  get_batch: { batch_id: 'batch_1', created_at: NOW, total: 3, counts: { scheduled: 2, sent: 1 } },
  cancel_batch: { batch_id: 'batch_1', cancelled: 2, already_cancelled: 0, not_cancellable: 1 },
  list_domains: { domains: [domain], ...page },
  create_domain: {
    domain,
    records,
    inbound_records: [],
    inbound_note: 'Add these MX records to receive mail.',
    mail_server_dns_synced: true,
  },
  apply_domain_dns: {
    provider: 'cloudflare',
    domain: 'example.com',
    results: [{ purpose: 'SPF', host: 'example.com', action: 'created' }],
    records,
  },
  verify_domain: {
    domain,
    records,
    verified: true,
    checks: { ownership: true, spf: true, dkim: true, dmarc: true },
    signing_ready: true,
    inbound_configured: false,
    inbound_pending: false,
    inbound_error: null,
  },
  list_webhooks: { webhooks: [webhook], ...page },
  list_webhook_deliveries: { deliveries: [{ id: 'd1', webhook_id: 'w1', event: 'email.delivered', status: 'delivered' }], ...page },
  get_webhook_delivery: { delivery: { id: 'd1', webhook_id: 'w1', event: 'email.delivered', status: 'delivered', attempts: [], payload: {} } },
  resend_webhook_delivery: { delivery: { id: 'd2', webhook_id: 'w1', event: 'email.delivered', status: 'pending', attempts: [], payload: {} } },
  create_webhook: { webhook, secret: 'whsec_x' },
  delete_webhook: { ok: true },
  rotate_webhook_secret: { webhook, secret: 'whsec_new' },
  list_suppressions: { data: [suppression], ...page },
  add_suppression: { suppression },
  remove_suppression: { ok: true },
  list_category_opt_outs: {
    data: [
      {
        id: 'opt_1',
        type: 'category_opt_out',
        email: 'a@example.com',
        category: 'newsletter',
        tenant: 'acme',
        created_at: '2026-10-19T00:00:00.000Z',
        updated_at: '2026-10-19T00:00:00.000Z',
      },
    ],
    ...page,
  },
  remove_category_opt_out: { ok: true, deleted: 1 },
  list_burrowguard_sites: {
    data: [{ id: 's1', name: 'Sign-up', site_key: 'gm_site_0123', allowed_hostnames: ['localhost'] }],
  },
  create_burrowguard_site: {
    id: 's1',
    name: 'Sign-up',
    site_key: 'gm_site_0123',
    allowed_hostnames: ['localhost'],
    secret: 'gm_bg_0123',
  },
  update_burrowguard_site: {
    id: 's1',
    name: 'Sign-up',
    site_key: 'gm_site_0123',
    allowed_hostnames: ['localhost'],
    watch_only: false,
  },
  list_burrowguard_checks: {
    data: [{ id: 'c1', site_id: 's1', created_at: '2026-11-03T00:00:00Z', result: 'blocked', watch_only: true }],
  },
  validate_email: {
    email: 'ada@gmial.com',
    domain: 'gmial.com',
    verdict: 'risky',
    reasons: ['possible_typo'],
    suggestion: 'ada@gmail.com',
    disposable: false,
    role: false,
  },
  verify_email: {
    email: 'ada@acme.com',
    domain: 'acme.com',
    verdict: 'valid',
    reasons: [],
    suggestion: null,
    disposable: false,
    role: false,
    mailbox: 'exists',
    billed: true,
  },
  list_templates: { data: [template], ...page },
  get_template: { template },
  create_template: { template },
  publish_template: { template },
  send_test_webhook_event: {
    ok: true,
    payload: { type: 'email.bounced' },
    delivered: true,
    deliveries: [{ endpoint_id: 'wh_1', url: 'https://example.com/hooks', success: true, status: 200 }],
  },
  get_brand: { brand },
  update_brand: { brand },
  list_senders: { data: [sender] },
  create_sender: { sender },
  list_tenants: { data: [tenant], ...page },
  create_tenant: { tenant },
  get_tenant: { tenant },
  update_tenant: { tenant },
  pause_tenant: { tenant: { ...tenant, status: 'paused', paused_reason: 'unpaid', paused_at: NOW, pause_source: 'api' } },
  resume_tenant: { tenant },
  get_tenant_stats: {
    tenant: 'acme',
    stats: {
      object: 'tenant_stats',
      days: 7,
      from: NOW,
      total: 10,
      queued: 0,
      scheduled: 0,
      sent: 10,
      delivered: 9,
      bounced: 1,
      complained: 0,
      failed: 0,
      suppressed: 0,
      opened: 2,
      clicked: 1,
      bounce_rate: 0.1,
      complaint_rate: 0,
    },
    ramp: {
      object: 'tenant_ramp',
      active: true,
      stage: 1,
      daily_limit: { transactional: 300, product: 100 },
      used_today: { transactional: 4, product: 0 },
      completed: false,
      resets_at: NOW,
    },
  },
  get_deliverability: {
    window: '30d',
    window_start: NOW,
    generated_at: NOW,
    summary: bucket,
    by_domain: [{ domain: 'example.com', ...bucket }],
    top_bounce_reasons: [{ reason: 'mailbox full', count: 1 }],
    notes: ['Best-effort metrics.'],
  },
}

API_RESPONSES.get_dmarc_report = {
  dmarc: { domain: 'example.com', enabled: false, status: 'disabled', dns: { host: '_dmarc.example.com', record: null, policy: null } },
}
API_RESPONSES.enable_dmarc_monitoring = {
  dmarc: {
    domain: 'example.com',
    enabled: true,
    status: 'waiting',
    report_address: 'abcdefghijkmnpqr@dmarc.groundmail.dev',
    rua: 'mailto:abcdefghijkmnpqr@dmarc.groundmail.dev',
    dns: { host: '_dmarc.example.com', record: null, rua_present: false, policy: null, suggested_record: 'v=DMARC1; p=none; rua=mailto:abcdefghijkmnpqr@dmarc.groundmail.dev' },
    digest_enabled: true,
    last_report_at: null,
    window_days: 30,
    summary: { messages: 0, dmarc_pass: 0, dmarc_fail: 0, pass_rate: 0, reports: 0, reporters: [] },
    sources: [],
    daily: [],
    readiness: { verdict: 'no_data', label: 'Waiting for reports', detail: 'Soon.', days_of_data: 0, blocking_sources: [] },
  },
  applied: null,
}

API_RESPONSES.get_import_report = API_RESPONSES.import_from_provider
API_RESPONSES.get_test_inbox_address = {
  test_inbox: {
    object: 'test_inbox',
    domain: 'acme.test.groundmail.dev',
    address: 'run-k3m9x2pq@acme.test.groundmail.dev',
    addon: { active: false, status: null },
    usage: { month: '2026-10', received: 3, rejected: 0, included: 100, overage: false, resets_at: NOW },
    retention_days: 14,
  },
}
const testEmail = {
  object: 'test_inbox_email',
  id: 'tie_1',
  source: 'inbound',
  email_id: null,
  from: 'no-reply@acme.com',
  to: ['signup-x@acme.test.groundmail.dev'],
  cc: [],
  subject: 'Your code',
  code: '482913',
  links: ['https://acme.com/verify'],
  received_at: NOW,
  expires_at: NOW,
}
API_RESPONSES.list_test_emails = { emails: [testEmail], ...page }
API_RESPONSES.get_test_email = {
  email: { ...testEmail, text_body: 'Your code is 482913', html_body: null, headers: [{ name: 'Subject', value: 'Your code' }], raw_source: null },
}
API_RESPONSES.wait_for_test_email = API_RESPONSES.get_test_email
API_RESPONSES.list_received_emails = {
  received_emails: [
    {
      id: 'inb_1',
      domain_id: 'dom_1',
      domain_name: 'reply.example.com',
      status: 'received',
      rcpt_to: 'billing@reply.example.com',
      mail_from: 'maya@example.org',
      from: 'maya@example.org',
      to: ['billing@reply.example.com'],
      cc: [],
      subject: 'Re: Your receipt',
      spam_status: 'clean',
      spam_score: 0.4,
      bounced: false,
      received_with_ssl: true,
      message_id: '<r1@example.org>',
      in_reply_to: '<m1@example.com>',
      references: ['<m1@example.com>'],
      in_reply_to_email: {
        id: 'msg_1',
        subject: 'Your receipt',
        from: 'billing@example.com',
        to: ['maya@example.org'],
        sent_at: NOW,
        tags: [{ name: 'type', value: 'receipt' }],
        tenant: null,
      },
      attachment_count: 0,
      attachments: [],
      text_body: null,
      html_body: null,
      auto_submitted: null,
      received_at: NOW,
      created_at: NOW,
    },
  ],
  ...page,
}

const frequencyCap = {
  enabled: true,
  max_emails: 1,
  window_hours: 24,
  quiet_hours: { start: '21:00', end: '08:00', timezone: 'UTC' },
}
API_RESPONSES.get_automation_settings = { frequency_cap: frequencyCap }
API_RESPONSES.update_automation_settings = { frequency_cap: frequencyCap }
API_RESPONSES.list_automation_runs = {
  runs: [
    {
      id: 'run_1',
      automation_id: 'aut_1',
      status: 'waiting',
      current_step: 1,
      waiting_for_event: null,
      wait_timeout_at: NOW,
      deferred: { reason: 'frequency_cap', until: NOW },
      deferral_count: 1,
      last_error: null,
      created_at: NOW,
      completed_at: null,
    },
  ],
  has_more: false,
  next_cursor: null,
}

const TOOL_ARGS: Record<string, Record<string, unknown>> = {
  update_automation_settings: { frequency_cap: { enabled: true, max_emails: 1 } },
  list_automation_runs: { held: true },
  add_contact: { email: 'ada@example.com', consent_source: 'signup_form', attributes: { plan: 'pro' } },
  add_contacts: { contacts: [{ email: 'ada@example.com' }, { email: 'nope' }], consent_source: 'import' },
  update_contact: { id: 'c1', first_name: 'Ada' },
  delete_contact: { id: 'c1' },
  create_list: { name: 'Beta users' },
  delete_list: { list: 'beta-users' },
  add_contacts_to_list: { list: 'beta-users', emails: ['ada@example.com', 'nobody@example.com'] },
  remove_contact_from_list: { list: 'beta-users', contact_id: 'c1' },
  import_contacts_csv: { csv: 'email\nada@example.com\n', consent_source: 'signup_form' },
  get_contact_import: { id: 'imp1' },
  get_broadcast: { id: 'b1' },
  create_broadcast: { name: 'December', lists: ['beta-users'], subject: 'Hi', html: '<p>Hi</p>' },
  update_broadcast: { id: 'b1', template: null },
  delete_broadcast: { id: 'b1' },
  get_broadcast_audience: { id: 'b1' },
  get_broadcast_preview: { id: 'b1', email: 'ada@example.com' },
  send_test_broadcast: { id: 'b1', to: ['me@example.com'] },
  send_broadcast: { id: 'b1' },
  pause_broadcast: { id: 'b1' },
  resume_broadcast: { id: 'b1' },
  cancel_broadcast: { id: 'b1' },
  list_broadcast_recipients: { id: 'b1', status: 'sent' },
  list_webhook_deliveries: { webhook_id: 'w1' },
  get_webhook_delivery: { webhook_id: 'w1', id: 'd1' },
  resend_webhook_delivery: { webhook_id: 'w1', id: 'd1' },
  send_email: { from: 'noreply@example.com', to: 'ada@example.com', subject: 'Hi', text: 'Hi' },
  get_email: { id: 'msg_1' },
  get_batch: { batch_id: 'batch_1' },
  cancel_batch: { batch_id: 'batch_1' },
  create_domain: { name: 'example.com' },
  apply_domain_dns: { domain: 'example.com', provider: 'cloudflare' },
  verify_domain: { domain: 'example.com' },
  create_webhook: { url: 'https://example.com/hooks' },
  delete_webhook: { id: 'wh_1' },
  rotate_webhook_secret: { id: 'wh_1' },
  add_suppression: { email: 'a@example.com' },
  remove_suppression: { email: 'a@example.com' },
  remove_category_opt_out: { email: 'a@example.com', category: 'newsletter', tenant: 'acme' },
  validate_email: { email: 'ada@gmial.com' },
  verify_email: { email: 'ada@acme.com' },
  create_burrowguard_site: { name: 'Sign-up', allowed_hostnames: ['localhost'] },
  update_burrowguard_site: { id: 's1', watch_only: false },
  get_template: { alias: 'welcome' },
  create_template: { name: 'Welcome', subject: 'Hi' },
  publish_template: { alias: 'welcome' },
  create_sender: { name: 'Acme Billing', address: 'billing@mail.acme.com' },
  update_brand: { company_name: 'Acme Inc' },
  send_test_webhook_event: { event: 'email.bounced' },
  import_from_provider: { provider: 'sendgrid', api_key: 'SG.test_key_value', dry_run: true },
  get_import_report: { id: 'mig_1' },
  create_tenant: { external_id: 'acme', name: 'Acme', daily_limit: 500 },
  get_tenant: { tenant: 'acme' },
  update_tenant: { tenant: 'acme', daily_limit: 500 },
  pause_tenant: { tenant: 'acme', reason: 'unpaid' },
  resume_tenant: { tenant: 'acme' },
  get_tenant_stats: { tenant: 'acme', days: 7 },
  get_dmarc_report: { domain: 'example.com' },
  enable_dmarc_monitoring: { domain: 'example.com' },
  get_test_email: { id: 'tie_1' },
  wait_for_test_email: { to: 'signup-x@acme.test.groundmail.dev', timeout: 5 },
  list_mailbox_threads: { mailbox: 'mbx_1' },
  get_mailbox_thread: { mailbox: 'mbx_1', thread_id: 'thd_1' },
  label_mailbox_thread: { mailbox: 'mbx_1', thread_id: 'thd_1', labels: ['done'] },
  search_mailbox_messages: { mailbox: 'mbx_1', q: 'code' },
  get_mailbox_message: { mailbox: 'mbx_1', message_id: 'mbm_1' },
  wait_for_mailbox_message: { mailbox: 'mbx_1', timeout: 5 },
  get_mailbox_attachment: { mailbox: 'mbx_1', message_id: 'mbm_1', attachment_id: 'att_1' },
  delete_mailbox: { mailbox: 'mbx_1' },
  delete_mailboxes: { mailboxes: ['mbx_1', 'mbx_2'] },
  forward_mailbox: { mailbox: 'mbx_1', to: 'bot@agents.acme.dev' },
  send_mailbox_message: { mailbox: 'mbx_1', to: 'ada@example.com', subject: 'Hello', text: 'Hi' },
  reply_to_mailbox_message: { mailbox: 'mbx_1', message_id: 'mbm_1', text: 'Thanks' },
}

const mailbox = {
  object: 'mailbox',
  id: 'mbx_1',
  address: 'signup-bot@agents.groundmailbox.com',
  local_part: 'signup-bot',
  domain: 'agents.groundmailbox.com',
  hosted: true,
  display_name: null,
  external_id: null,
  status: 'active',
  send_policy: 'reply_only',
  daily_send_limit: null,
  paused_reason: null,
  forwarding: null,
  spam_threshold: null,
  retention_days: null,
  metadata: null,
  created_at: NOW,
  updated_at: NOW,
}
const mailboxThread = {
  object: 'mailbox_thread',
  id: 'thd_1',
  mailbox_id: 'mbx_1',
  subject: 'Your code',
  participants: ['no-reply@acme.com'],
  labels: [],
  message_count: 1,
  unread_count: 1,
  snippet: 'Your code is 482913',
  archived: false,
  held: false,
  last_message_at: NOW,
  last_inbound_at: NOW,
  last_outbound_at: null,
  created_at: NOW,
  untrusted: true,
}
const mailboxMessage = {
  object: 'mailbox_message',
  id: 'mbm_1',
  mailbox_id: 'mbx_1',
  thread_id: 'thd_1',
  direction: 'inbound',
  from: 'no-reply@acme.com',
  from_name: 'Acme',
  to: ['signup-bot@agents.groundmailbox.com'],
  cc: [],
  reply_to: null,
  plus_tag: null,
  subject: 'Your code',
  snippet: 'Your code is 482913',
  code: '482913',
  links: ['https://acme.com/verify'],
  labels: [],
  read: false,
  spam_status: 'clean',
  spam_score: 0.4,
  held: false,
  sender_verified: true,
  authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
  hidden_text_removed: false,
  prompt_injection: { flagged: false, signals: [] },
  auto_submitted: false,
  size: 2048,
  attachments: [],
  received_at: NOW,
  expires_at: null,
  untrusted: true,
  visible_text: 'Your code is 482913',
  reply_text: 'Your code is 482913',
  text: 'Your code is 482913',
  html: null,
}
API_RESPONSES.create_mailbox = { mailbox }
API_RESPONSES.list_mailboxes = { data: [mailbox], has_more: false, next_cursor: null }
API_RESPONSES.delete_mailbox = { deleted: true, id: 'mbx_1' }
API_RESPONSES.delete_mailboxes = { deleted: ['mbx_1'], not_found: ['mbx_2'] }
API_RESPONSES.forward_mailbox = {
  mailbox: { ...mailbox, status: 'forwarding', forwarding: { to: 'bot@agents.acme.dev', until: NOW, active: true } },
}
API_RESPONSES.list_mailbox_threads = { data: [mailboxThread], has_more: false, next_cursor: null }
API_RESPONSES.get_mailbox_thread = { thread: { ...mailboxThread, messages: [mailboxMessage] } }
API_RESPONSES.label_mailbox_thread = { thread: mailboxThread }
API_RESPONSES.search_mailbox_messages = { data: [mailboxMessage], has_more: false, next_cursor: null }
API_RESPONSES.get_mailbox_message = { message: mailboxMessage }
API_RESPONSES.wait_for_mailbox_message = { message: mailboxMessage }
const mailboxSend = { object: 'mailbox_send', message_id: 'mbm_2', thread_id: 'thd_1', email_id: 'msg_1', status: 'queued' }
API_RESPONSES.send_mailbox_message = mailboxSend
API_RESPONSES.reply_to_mailbox_message = mailboxSend

/** These tools don't echo the API: what the sender wrote moves into a delimited block. */
const WRAPPED_TOOLS = new Set([
  'list_mailbox_threads',
  'get_mailbox_thread',
  'label_mailbox_thread',
  'search_mailbox_messages',
  'get_mailbox_message',
  'wait_for_mailbox_message',
  'get_mailbox_attachment',
])

/** Which tool a request belongs to, by method and path. */
function toolForRequest(method: string, path: string, body: string | undefined): string {
  // The CSV import sends text/csv, not JSON.
  const json = body && body.trimStart().startsWith('{') ? (JSON.parse(body) as { action?: string }) : undefined
  const action = json?.action
  if (path === '/mailboxes/delete') return 'delete_mailboxes'
  if (path === '/automations/settings') return method === 'PATCH' ? 'update_automation_settings' : 'get_automation_settings'
  if (path.startsWith('/automations/runs')) return 'list_automation_runs'
  if (path.startsWith('/contacts/imports')) return method === 'POST' ? 'import_contacts_csv' : 'get_contact_import'
  if (path === '/contacts/batch') return 'add_contacts'
  if (path.startsWith('/contacts/')) return method === 'DELETE' ? 'delete_contact' : 'update_contact'
  if (path.startsWith('/contacts')) return method === 'POST' ? 'add_contact' : 'list_contacts'
  if (path.includes('/contacts/') && path.startsWith('/lists/')) return 'remove_contact_from_list'
  if (path.endsWith('/contacts') && path.startsWith('/lists/')) return 'add_contacts_to_list'
  if (path.startsWith('/lists/')) return 'delete_list'
  if (path.startsWith('/lists')) return method === 'POST' ? 'create_list' : 'list_lists'
  if (path.startsWith('/broadcasts/')) {
    const action = path.split('?')[0]?.split('/')[3]
    const byAction: Record<string, string> = {
      send: 'send_broadcast',
      pause: 'pause_broadcast',
      resume: 'resume_broadcast',
      cancel: 'cancel_broadcast',
      test: 'send_test_broadcast',
      recipients: 'list_broadcast_recipients',
      audience: 'get_broadcast_audience',
      preview: 'get_broadcast_preview',
    }
    if (action) return byAction[action] ?? 'get_broadcast'
    return method === 'PATCH' ? 'update_broadcast' : method === 'DELETE' ? 'delete_broadcast' : 'get_broadcast'
  }
  if (path.startsWith('/broadcasts')) return method === 'POST' ? 'create_broadcast' : 'list_broadcasts'
  if (path.startsWith('/mailboxes/')) {
    if (path.includes('/attachments/')) return 'get_mailbox_attachment'
    if (path.endsWith('/forward')) return 'forward_mailbox'
    if (path.endsWith('/reply')) return 'reply_to_mailbox_message'
    if (method === 'POST' && path.endsWith('/messages')) return 'send_mailbox_message'
    if (path.includes('/wait')) return 'wait_for_mailbox_message'
    if (path.includes('/threads/')) return method === 'PATCH' ? 'label_mailbox_thread' : 'get_mailbox_thread'
    if (path.includes('/threads')) return 'list_mailbox_threads'
    if (path.includes('/messages/')) return 'get_mailbox_message'
    if (path.includes('/messages')) return 'search_mailbox_messages'
    return 'delete_mailbox'
  }
  if (path.startsWith('/mailboxes')) return method === 'POST' ? 'create_mailbox' : 'list_mailboxes'
  if (path.startsWith('/tenants/')) {
    if (path.includes('/stats')) return 'get_tenant_stats'
    if (method === 'GET') return 'get_tenant'
    const status = body ? (JSON.parse(body) as { status?: string }).status : undefined
    if (status === 'paused') return 'pause_tenant'
    if (status === 'active') return 'resume_tenant'
    return 'update_tenant'
  }
  if (path.startsWith('/tenants')) return method === 'POST' ? 'create_tenant' : 'list_tenants'
  if (path.startsWith('/batches/')) return path.endsWith('/cancel') ? 'cancel_batch' : 'get_batch'
  if (path.startsWith('/brand')) return method === 'PUT' ? 'update_brand' : 'get_brand'
  if (path.startsWith('/senders')) return method === 'POST' ? 'create_sender' : 'list_senders'
  if (path.startsWith('/migrations')) return method === 'POST' ? 'import_from_provider' : 'get_import_report'
  if (path.startsWith('/test-inbox/wait')) return 'wait_for_test_email'
  if (path.startsWith('/test-inbox/emails/')) return 'get_test_email'
  if (path.startsWith('/test-inbox/emails')) return 'list_test_emails'
  if (path.startsWith('/test-inbox')) return 'get_test_inbox_address'
  if (path.startsWith('/received-emails')) return 'list_received_emails'
  if (path.startsWith('/emails/test')) return 'send_test_webhook_event'
  if (path.startsWith('/emails/')) return 'get_email'
  if (path.startsWith('/emails')) return method === 'POST' ? 'send_email' : 'list_emails'
  if (path.startsWith('/deliverability')) return 'get_deliverability'
  if (path.startsWith('/validate')) return body && (JSON.parse(body) as { mailbox_check?: boolean }).mailbox_check ? 'verify_email' : 'validate_email'
  if (path.startsWith('/burrowguard/checks')) return 'list_burrowguard_checks'
  if (path.startsWith('/burrowguard/sites')) {
    if (method === 'PATCH') return 'update_burrowguard_site'
    return method === 'POST' ? 'create_burrowguard_site' : 'list_burrowguard_sites'
  }
  if (path.endsWith('/dmarc')) return method === 'POST' ? 'enable_dmarc_monitoring' : 'get_dmarc_report'
  if (path.startsWith('/domains/')) return action === 'apply' ? 'apply_domain_dns' : 'verify_domain'
  if (path.startsWith('/domains')) return method === 'POST' ? 'create_domain' : 'list_domains'
  if (path.endsWith('/resend') && path.startsWith('/webhooks/')) return 'resend_webhook_delivery'
  if (/^\/webhooks\/[^/]+\/deliveries\/[^/?]+$/.test(path)) return 'get_webhook_delivery'
  if (path.includes('/deliveries')) return 'list_webhook_deliveries'
  if (/^\/webhooks\/[^/]+\/secret$/.test(path)) return 'rotate_webhook_secret'
  if (path.startsWith('/webhooks/')) return 'delete_webhook'
  if (path.startsWith('/webhooks')) return method === 'POST' ? 'create_webhook' : 'list_webhooks'
  if (path.startsWith('/suppressions') && path.includes('type=category_opt_out')) {
    return method === 'DELETE' ? 'remove_category_opt_out' : 'list_category_opt_outs'
  }
  if (path.startsWith('/suppressions')) {
    if (method === 'DELETE') return 'remove_suppression'
    return method === 'POST' ? 'add_suppression' : 'list_suppressions'
  }
  if (path.startsWith('/templates/')) return action === 'publish' ? 'publish_template' : 'get_template'
  if (path.startsWith('/templates')) return method === 'POST' ? 'create_template' : 'list_templates'
  throw new Error(`Unexpected request: ${method} ${path}`)
}

async function connect(options: { http?: boolean; agent?: string | null } = {}) {
  const server = createMcpServer(API_KEY, undefined, options)
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return { client, server }
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search
      const tool = toolForRequest(init.method ?? 'GET', path, init.body as string | undefined)
      if (tool === 'get_mailbox_attachment') {
        return new Response('Hello', {
          headers: { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="notes.txt"' },
        })
      }
      return new Response(JSON.stringify(API_RESPONSES[tool]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function propertiesMissingDescription(schema: unknown, path = ''): string[] {
  if (!schema || typeof schema !== 'object') return []
  const properties = (schema as { properties?: Record<string, unknown> }).properties
  if (!properties) return []
  return Object.entries(properties).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key
    const described = typeof (value as { description?: unknown })?.description === 'string'
    return [...(described ? [] : [here]), ...propertiesMissingDescription(value, here)]
  })
}

describe('client identity', () => {
  it('tells the API it is the MCP server, which agent called it and which tool', async () => {
    const { client } = await connect()
    await client.callTool({ name: 'list_domains', arguments: {} })
    const init = vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit
    const headers = new Headers(init.headers)
    expect(headers.get('user-agent')).toMatch(/^groundmail-mcp\/\S+ \(agent test-client\) node\//)
    expect(headers.get('x-groundmail-mcp-tool')).toBe('list_domains')
    expect(headers.get('authorization')).toBe(`Bearer ${API_KEY}`)
  })

  it('takes the agent from the HTTP caller when given', async () => {
    const { client } = await connect({ http: true, agent: 'Claude-User/1.0' })
    await client.callTool({ name: 'list_domains', arguments: {} })
    const init = vi.mocked(fetch).mock.calls.at(-1)?.[1] as RequestInit
    expect(new Headers(init.headers).get('user-agent')).toContain('(agent Claude-User)')
  })
})

describe('over HTTP', () => {
  it('leaves out tools that take another provider\'s API key', async () => {
    const { client } = await connect({ http: true })
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).not.toContain('import_from_provider')
    expect(tools).toHaveLength(MCP_TOOLS.length - 1)
  })

  it('refuses a call to a left-out tool and points to the dashboard', async () => {
    const { client } = await connect({ http: true })
    const result = await client.callTool({ name: 'import_from_provider', arguments: { provider: 'sendgrid', api_key: 'SG.x' } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('https://app.groundmail.dev/import')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks for no secrets in any tool input', async () => {
    const { client } = await connect({ http: true })
    const { tools } = await client.listTools()
    const secretLike = /(^|_)(api_?key|token|secret|password|credentials?)$/i
    for (const tool of tools) {
      const names = Object.keys((tool.inputSchema as { properties?: object }).properties ?? {})
      expect(names.filter((name) => secretLike.test(name)), tool.name).toEqual([])
    }
  })
})

describe('tool definitions', () => {
  it('lists the tools the server exposes', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual(MCP_TOOLS.map((tool) => tool.name).sort())
    expect(tools).toHaveLength(95)
  })

  it('gives every tool a description, a title and complete annotations', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    for (const tool of tools) {
      expect(tool.description?.trim(), `${tool.name} description`).toBeTruthy()
      expect(tool.title?.trim(), `${tool.name} title`).toBeTruthy()
      expect(tool.annotations, `${tool.name} annotations`).toEqual({
        title: tool.title,
        readOnlyHint: expect.any(Boolean),
        destructiveHint: expect.any(Boolean),
        idempotentHint: expect.any(Boolean),
        openWorldHint: expect.any(Boolean),
      })
    }
  })

  // Directory review (Claude, ChatGPT) bars instructions about model behavior or other tools in
  // tool descriptions. Guidance for the agent goes in MCP_SERVER_INSTRUCTIONS instead.
  it('keeps tool and parameter descriptions free of agent instructions and other tool names', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    const names = MCP_TOOLS.map((tool) => tool.name)
    const instruction = /\b(confirm with the user|ask the user|do not|don't|never ask|call again|then call|use it to|use this to|use only)\b/i
    const texts: Array<[string, string]> = []
    const walk = (where: string, schema: unknown) => {
      if (!schema || typeof schema !== 'object') return
      const node = schema as { description?: unknown; properties?: Record<string, unknown>; items?: unknown }
      if (typeof node.description === 'string') texts.push([where, node.description])
      for (const [key, value] of Object.entries(node.properties ?? {})) walk(`${where}.${key}`, value)
      if (node.items) walk(`${where}[]`, node.items)
    }
    for (const tool of tools) {
      texts.push([tool.name, tool.description ?? ''])
      walk(tool.name, tool.inputSchema)
    }
    for (const [where, text] of texts) {
      expect(text, `${where} gives an instruction`).not.toMatch(instruction)
      const own = where.split(/[.[]/)[0]
      for (const name of names) {
        if (name === own) continue
        expect(text, `${where} names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`))
      }
    }
  })

  it('gives every tool an object outputSchema', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    for (const tool of tools) {
      expect(tool.outputSchema?.type, `${tool.name} outputSchema`).toBe('object')
      expect(Object.keys(tool.outputSchema?.properties ?? {}).length, `${tool.name} outputSchema`).toBeGreaterThan(0)
    }
  })

  it('describes every input property', () => {
    for (const tool of MCP_TOOLS) {
      expect(propertiesMissingDescription(tool.inputSchema), `${tool.name} inputSchema`).toEqual([])
    }
  })

  it('describes every output property', () => {
    for (const tool of MCP_TOOLS) {
      const missing = propertiesMissingDescription(tool.outputSchema).filter((path) => !path.endsWith('.payload'))
      expect(missing, `${tool.name} outputSchema`).toEqual([])
    }
  })

  it('marks read tools read-only and destructive tools destructive', () => {
    const byName = new Map(MCP_TOOLS.map((tool) => [tool.name, tool.annotations]))
    for (const [name, hints] of byName) {
      if (/^(list|get|search|validate|wait_for)_/.test(name)) {
        expect(hints, name).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true })
      } else {
        expect(hints.readOnlyHint, name).toBe(false)
      }
    }
    const destructive = [...byName].filter(([, hints]) => hints.destructiveHint).map(([name]) => name)
    expect(destructive.sort()).toEqual([
      'add_contact',
      'add_contacts',
      'add_suppression',
      'apply_domain_dns',
      'cancel_batch',
      'cancel_broadcast',
      'create_mailbox',
      'delete_broadcast',
      'delete_contact',
      'delete_list',
      'delete_mailbox',
      'delete_mailboxes',
      'delete_webhook',
      'enable_dmarc_monitoring',
      'forward_mailbox',
      'import_contacts_csv',
      'label_mailbox_thread',
      'pause_tenant',
      'publish_template',
      'remove_category_opt_out',
      'remove_contact_from_list',
      'remove_suppression',
      'rotate_webhook_secret',
      'send_broadcast',
      'update_brand',
      'update_broadcast',
      'update_contact',
      'update_tenant',
    ])
    for (const name of ['send_email', 'send_test_webhook_event', 'send_mailbox_message', 'reply_to_mailbox_message', 'send_test_broadcast', 'send_broadcast']) {
      expect(byName.get(name), name).toMatchObject({
        readOnlyHint: false,
        idempotentHint: false,
        openWorldHint: true,
      })
    }
  })
})

describe('structured results', () => {
  it('returns structuredContent that matches each tool outputSchema', async () => {
    const { client } = await connect()
    // Listing the tools lets the client validate each result against its outputSchema.
    const { tools } = await client.listTools()
    for (const tool of tools) {
      const result = await client.callTool({ name: tool.name, arguments: TOOL_ARGS[tool.name] ?? {} })
      expect(result.isError, `${tool.name}: ${JSON.stringify(result.content)}`).toBeFalsy()
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? ''
      if (WRAPPED_TOOLS.has(tool.name)) {
        expect(JSON.parse(text), tool.name).toEqual(result.structuredContent)
        continue
      }
      expect(result.structuredContent, tool.name).toEqual(API_RESPONSES[tool.name])
      expect(JSON.parse(text), tool.name).toEqual(API_RESPONSES[tool.name])
    }
  })

  it('leaves structuredContent off error results', async () => {
    const { client } = await connect()
    await client.listTools()
    const result = await client.callTool({ name: 'get_email', arguments: {} })
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toBeUndefined()
  })
})
