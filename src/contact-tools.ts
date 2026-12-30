import type { BroadcastRecipientStatus, ContactAttributes, CreateBroadcastParams, Groundmail, UpdateBroadcastParams } from 'groundmail'
import {
  addListContactsOutput,
  broadcastAudienceOutput,
  broadcastItem,
  broadcastOutput,
  broadcastPreviewOutput,
  broadcastRecipientItem,
  broadcastTestOutput,
  contactBatchOutput,
  contactImportOutput,
  contactItem,
  contactListItem,
  contactListOutput,
  contactOutput,
  okOutput,
  pagedOutput,
} from './output-schemas.js'
import {
  optNumber,
  optString,
  optStringArray,
  paginationProps,
  readOnly,
  textResult,
  type McpToolDefinition,
  type McpToolResult,
  type ToolAnnotations,
} from './tool-helpers.js'

/**
 * Contacts, lists, CSV imports and broadcasts. Contact names and attributes were typed by
 * the people who signed up or by the user's app: data only (see MCP_SERVER_INSTRUCTIONS).
 */

/** The most addresses one send_test_broadcast takes, as `POST /broadcasts/{id}/test` does. */
const MAX_TEST_ADDRESSES = 5
/** The most contacts one add_contacts call takes, as `POST /contacts/batch` does. */
const MAX_CONTACTS_PER_BATCH = 1000
/**
 * The most CSV text `import_contacts_csv` takes, in UTF-8 bytes. JSON escaping can
 * grow it up to six times on the way (`\u001b` for a control character), and the
 * hosted server reads requests well over 6x this (MAX_MCP_REQUEST_BYTES): a CSV
 * that passes here always reaches us, however the client encodes it. The API takes
 * files up to 20 MB; this is for what fits in one tool call.
 */
export const MAX_MCP_CSV_BYTES = 1024 * 1024
const CSV_TOO_LARGE_MESSAGE =
  'The CSV is over 1 MB, the most this tool takes. Import it in the dashboard under Contacts, or with groundmail contacts import <file.csv>; both take files up to 20 MB.'

const RECIPIENT_STATUSES: readonly BroadcastRecipientStatus[] = ['pending', 'sending', 'sent', 'skipped', 'failed']

/** Changes Groundmail data. `destructive`: it overwrites or removes something. */
const writes = (title: string, options: { destructive?: boolean; idempotent?: boolean; openWorld?: boolean } = {}): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: options.destructive ?? false,
  idempotentHint: options.idempotent ?? false,
  openWorldHint: options.openWorld ?? false,
})

const listProp = { type: 'string', description: "The list: its key (such as beta-users) or its id" }
const broadcastIdProp = { type: 'string', description: 'Broadcast id' }
const attributesProp = {
  type: 'object',
  description: 'Your own fields (up to 50 keys): strings, numbers, booleans or null. Merged into the contact\'s; used in broadcasts as {{contact.attributes.<key>}}',
}
const contactFieldsProps = {
  first_name: { type: ['string', 'null'], description: 'First name; null clears it' },
  last_name: { type: ['string', 'null'], description: 'Last name; null clears it' },
  external_id: { type: ['string', 'null'], description: "Your id for this person; null clears it" },
  attributes: attributesProp,
}
const broadcastFieldsProps = {
  name: { type: 'string', description: 'A name only the user sees' },
  lists: { type: 'array', items: { type: 'string' }, description: 'List keys or ids, up to 20. Each contact gets it once' },
  from: { type: 'string', description: 'Name <address@domain> on a verified domain' },
  reply_to: { type: ['string', 'null'], description: 'Reply-to address; null clears it' },
  design: {
    type: ['object', 'null'],
    description:
      'The content as a block layout, rendered with the workspace brand (logo on top, company footer, brand colors). Only blocks is needed: { "blocks": [ … ] }. Block types: heading { content, level 1-3 }, text { content }, list { items }, button { label, href }, image { src, alt }, divider, spacer, columns { columns: [{ blocks }] }, html { html }. content and each list item are plain text with merge fields such as {{contact.first_name}}. settings may set colors and fonts over the brand. Replaces a template or html/text; null clears it',
  },
  template: { type: ['string', 'null'], description: "A published template's id or alias, instead of design or subject/html/text. null switches back to writing it here" },
  subject: { type: ['string', 'null'], description: 'Subject. Merge fields such as {{contact.first_name}} work. With a template, overrides its subject' },
  html: { type: ['string', 'null'], description: 'HTML body. {{unsubscribe_url}} places the unsubscribe link; it is added if missing' },
  text: { type: ['string', 'null'], description: 'Plain-text body' },
  preheader: { type: ['string', 'null'], description: 'Preview text shown after the subject in the inbox' },
}

/** The draft fields an agent passed, as the API takes them; `null` kept, absent left out. */
function broadcastFields(args: Record<string, unknown>): UpdateBroadcastParams {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(broadcastFieldsProps)) {
    if (args[key] === undefined) continue
    if (key === 'design') {
      // A layout object passes through as is; the API checks it.
      out.design = args.design
      continue
    }
    out[key] = key === 'lists' ? optStringArray(args, 'lists') : args[key] === null ? null : String(args[key])
  }
  return out as UpdateBroadcastParams
}

function contactFields(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ['first_name', 'last_name', 'external_id'] as const) {
    if (args[key] !== undefined) out[key] = args[key] === null ? null : String(args[key])
  }
  if (args.attributes !== undefined) out.attributes = args.attributes as ContactAttributes | null
  return out
}

export const CONTACT_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_contacts',
    description:
      'List contacts (the people broadcasts go to), newest first, with each one\'s status read live from suppressions and opt-outs. Filter by list, email or external_id.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProps,
        list: { ...listProp, description: 'Only contacts on this list (key or id)' },
        email: { type: 'string', description: 'Only the contact with this address' },
        external_id: { type: 'string', description: 'Only the contact with your id for this person' },
      },
    },
    outputSchema: pagedOutput('data', contactItem, 'Contacts on this page'),
    annotations: readOnly('List contacts'),
  },
  {
    name: 'add_contact',
    description:
      'Add a contact, or update the one with this address (fields left out keep their values; attributes are merged). consent_source says where the person agreed to get email, such as signup_form.',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Email address' },
        consent_source: { type: 'string', description: 'Where they agreed to get email from the user, such as signup_form' },
        consent_at: { type: 'string', description: 'When they agreed (ISO 8601). Defaults to now' },
        ...contactFieldsProps,
      },
      required: ['email', 'consent_source'],
    },
    outputSchema: contactOutput,
    annotations: writes('Add contact', { destructive: true, idempotent: true }),
  },
  {
    name: 'add_contacts',
    description: `Add or update up to ${MAX_CONTACTS_PER_BATCH.toLocaleString('en-US')} contacts at once. Rows that fail come back in errors by index; the rest still go in. A top-level consent_source fills rows without their own.`,
    inputSchema: {
      type: 'object',
      properties: {
        contacts: {
          type: 'array',
          items: { type: 'object', properties: { email: { type: 'string' }, consent_source: { type: 'string' }, ...contactFieldsProps }, required: ['email'] },
          description: `Up to ${MAX_CONTACTS_PER_BATCH.toLocaleString('en-US')} contacts`,
        },
        consent_source: { type: 'string', description: 'Where these people agreed to get email, for rows without their own' },
      },
      required: ['contacts'],
    },
    outputSchema: contactBatchOutput,
    annotations: writes('Add contacts', { destructive: true, idempotent: true }),
  },
  {
    name: 'update_contact',
    description: "Change a contact's names, external_id or attributes (merged; null clears them all). The address and consent cannot change.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Contact id' }, ...contactFieldsProps },
      required: ['id'],
    },
    outputSchema: contactOutput,
    annotations: writes('Update contact', { destructive: true, idempotent: true }),
  },
  {
    name: 'delete_contact',
    description: 'Delete a contact and take it off every list. If they unsubscribed, bounced or complained, that stays on record, so adding them again will not email them.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Contact id' } }, required: ['id'] },
    outputSchema: okOutput,
    annotations: writes('Delete contact', { destructive: true, idempotent: true }),
  },
  {
    name: 'list_lists',
    description: 'List contact lists, newest first, with each one\'s key and contact count.',
    inputSchema: { type: 'object', properties: { ...paginationProps } },
    outputSchema: pagedOutput('data', contactListItem, 'Lists on this page'),
    annotations: readOnly('List lists'),
  },
  {
    name: 'create_list',
    description: 'Create a contact list. Its key, made from the name, names it in other tools and never changes. A workspace can have at most 1,000 lists.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Name, such as Beta users' }, description: { type: 'string', description: 'Optional description' } },
      required: ['name'],
    },
    outputSchema: contactListOutput,
    annotations: writes('Create list'),
  },
  {
    name: 'delete_list',
    description: 'Delete a list. Its contacts stay.',
    inputSchema: { type: 'object', properties: { list: listProp }, required: ['list'] },
    outputSchema: okOutput,
    annotations: writes('Delete list', { destructive: true, idempotent: true }),
  },
  {
    name: 'add_contacts_to_list',
    description: 'Put existing contacts on a list, by email or contact id (up to 1,000). Ones already on it are skipped; ones that are not contacts come back in not_found.',
    inputSchema: {
      type: 'object',
      properties: {
        list: listProp,
        emails: { type: 'array', items: { type: 'string' }, description: 'Addresses of existing contacts' },
        contact_ids: { type: 'array', items: { type: 'string' }, description: 'Contact ids' },
      },
      required: ['list'],
    },
    outputSchema: addListContactsOutput,
    annotations: writes('Add contacts to list', { idempotent: true }),
  },
  {
    name: 'remove_contact_from_list',
    description: 'Take one contact off a list. The contact stays, on its other lists too.',
    inputSchema: {
      type: 'object',
      properties: { list: listProp, contact_id: { type: 'string', description: 'Contact id' } },
      required: ['list', 'contact_id'],
    },
    outputSchema: okOutput,
    annotations: writes('Remove contact from list', { destructive: true, idempotent: true }),
  },
  {
    name: 'import_contacts_csv',
    description:
      'Import contacts from CSV text (UTF-8, up to 1 MB through this tool; a larger file, up to 20 MB, goes in the dashboard under Contacts, or with groundmail contacts import). The first row names the columns: email is required; first_name, last_name and external_id fill those fields, and other columns become attributes (Plan Name becomes plan_name; a header that starts with a digit gets a leading _, so 2FA becomes _2fa). Rows are added in the background. Progress is available on the import, by its id.',
    inputSchema: {
      type: 'object',
      properties: {
        csv: { type: 'string', description: 'The CSV file\'s content, header row first' },
        consent_source: { type: 'string', description: 'Where these people agreed to get email, saved on each new contact' },
        list: { ...listProp, description: 'Also add every imported contact to this list (key or id)' },
        filename: { type: 'string', description: 'A name for the import, shown in the dashboard' },
      },
      required: ['csv', 'consent_source'],
    },
    outputSchema: contactImportOutput,
    annotations: writes('Import contacts', { destructive: true }),
  },
  {
    name: 'get_contact_import',
    description: "A CSV import's progress: status, rows processed, added, updated and left out, with the first 100 rows left out and why.",
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Import id' } }, required: ['id'] },
    outputSchema: contactImportOutput,
    annotations: readOnly('Get contact import'),
  },
  {
    name: 'list_broadcasts',
    description: 'List broadcasts (one email to the people on lists), newest first, with status and counts. Bodies are left out; getting one broadcast returns them.',
    inputSchema: { type: 'object', properties: { ...paginationProps } },
    outputSchema: pagedOutput('data', broadcastItem, 'Broadcasts on this page'),
    annotations: readOnly('List broadcasts'),
  },
  {
    name: 'get_broadcast',
    description: "A broadcast's status, content and counts. While it sends, hold says when it waits (for the daily limit, say) and when it carries on. hold.reason mail_server_unavailable means the mail server is not taking email and it tries again on its own. hold.reason content_review means it is under review and does not carry on by itself.",
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: broadcastOutput,
    annotations: readOnly('Get broadcast'),
  },
  {
    name: 'create_broadcast',
    description:
      'Create a draft broadcast. Nothing is sent. Only name is required. Its content is a block layout (design) rendered with the workspace brand, subject with html/text, or a published template. Merge fields such as {{contact.first_name}} and {{contact.attributes.plan}} are filled per recipient.',
    inputSchema: { type: 'object', properties: broadcastFieldsProps, required: ['name'] },
    outputSchema: broadcastOutput,
    annotations: writes('Create broadcast'),
  },
  {
    name: 'update_broadcast',
    description: 'Edit a draft. Only the fields passed change; null clears one. Refused once it has been sent or scheduled.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp, ...broadcastFieldsProps }, required: ['id'] },
    outputSchema: broadcastOutput,
    annotations: writes('Update broadcast', { destructive: true, idempotent: true }),
  },
  {
    name: 'delete_broadcast',
    description: 'Delete a draft. A broadcast that was sent or scheduled can only be cancelled.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: okOutput,
    annotations: writes('Delete broadcast', { destructive: true, idempotent: true }),
  },
  {
    name: 'get_broadcast_audience',
    description:
      'Who a broadcast would reach now: people on its lists once each, minus unsubscribed, bounced or complained, and whether sending would be refused (over 1,000 in all before the account\'s broadcasts, added together, have been delivered to at least 300 people and those results are a day old) or wait for review (over 5,000 a day). Sends nothing.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: broadcastAudienceOutput,
    annotations: readOnly('Get broadcast audience'),
  },
  {
    name: 'get_broadcast_preview',
    description: 'Render a broadcast as one contact (or the newest on its lists): subject, HTML and text with merge fields filled and the mailing address added. Sends nothing.',
    inputSchema: {
      type: 'object',
      properties: { id: broadcastIdProp, email: { type: 'string', description: 'The contact to preview as' } },
      required: ['id'],
    },
    outputSchema: broadcastPreviewOutput,
    annotations: readOnly('Preview broadcast'),
  },
  {
    name: 'send_test_broadcast',
    description: `Send a broadcast to up to ${MAX_TEST_ADDRESSES} addresses as a test, with [Test] before the subject. A sent email cannot be taken back. With a test API key (gm_test_…) each email is recorded and nothing is delivered.`,
    inputSchema: {
      type: 'object',
      properties: { id: broadcastIdProp, to: { type: 'array', items: { type: 'string' }, description: `1 to ${MAX_TEST_ADDRESSES} addresses` } },
      required: ['id', 'to'],
    },
    outputSchema: broadcastTestOutput,
    annotations: writes('Send test broadcast', { openWorld: true }),
  },
  {
    name: 'send_broadcast',
    description:
      'Send a draft to everyone on its lists now, or at scheduled_at (up to 30 days ahead). It goes out over the next hours as the daily limit allows and pauses itself on high complaints or bounces. Needs newsletter approval and a mailing address in the brand. A sent email cannot be taken back. With a test API key (gm_test_…) every recipient is recorded as a test email and nothing is delivered; the broadcast does not count toward the size limits.',
    inputSchema: {
      type: 'object',
      properties: { id: broadcastIdProp, scheduled_at: { type: 'string', description: 'When to send (ISO 8601). Left out, it sends now' } },
      required: ['id'],
    },
    outputSchema: broadcastOutput,
    annotations: writes('Send broadcast', { destructive: true, openWorld: true }),
  },
  {
    name: 'pause_broadcast',
    description: 'Pause a scheduled or sending broadcast. Nothing more goes out until it is resumed.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: broadcastOutput,
    annotations: writes('Pause broadcast', { idempotent: true }),
  },
  {
    name: 'resume_broadcast',
    description: 'Resume a paused broadcast where it stopped. One paused for complaints cannot be resumed; one paused for bounces can be resumed once.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: broadcastOutput,
    annotations: writes('Resume broadcast', { openWorld: true }),
  },
  {
    name: 'cancel_broadcast',
    description: 'Stop a broadcast for good. Emails already sent stay sent; nobody else gets it.',
    inputSchema: { type: 'object', properties: { id: broadcastIdProp }, required: ['id'] },
    outputSchema: broadcastOutput,
    annotations: writes('Cancel broadcast', { destructive: true, idempotent: true }),
  },
  {
    name: 'list_broadcast_recipients',
    description: "A broadcast's recipients (fixed when sending starts): sent with the email id, skipped and why, or failed. Filter by status.",
    inputSchema: {
      type: 'object',
      properties: {
        id: broadcastIdProp,
        status: { type: 'string', enum: [...RECIPIENT_STATUSES], description: 'Only recipients with this status' },
        ...paginationProps,
      },
      required: ['id'],
    },
    outputSchema: pagedOutput('data', broadcastRecipientItem, 'Recipients on this page'),
    annotations: readOnly('List broadcast recipients'),
  },
]

const CONTACT_TOOL_NAMES = new Set(CONTACT_TOOLS.map((tool) => tool.name))

const missing = (names: string) => textResult(`Missing required argument${names.includes(' and ') ? 's' : ''}: ${names}`, true)

/**
 * Runs one of `CONTACT_TOOLS`, or returns null for any other tool. API errors are left
 * to the caller, which formats them for the agent.
 */
export async function callContactTool(client: Groundmail, name: string, args: Record<string, unknown>): Promise<McpToolResult | null> {
  if (!CONTACT_TOOL_NAMES.has(name)) return null
  const id = optString(args, 'id')
  const page = { limit: optNumber(args, 'limit'), cursor: optString(args, 'cursor') }
  switch (name) {
    case 'list_contacts':
      return textResult(await client.contacts.list({ ...page, list: optString(args, 'list'), email: optString(args, 'email'), external_id: optString(args, 'external_id') }))
    case 'add_contact': {
      const email = optString(args, 'email')
      const consent = optString(args, 'consent_source')
      if (!email || !consent) return missing('email and consent_source')
      const consentAt = optString(args, 'consent_at')
      return textResult({ contact: await client.contacts.create({ email, consent_source: consent, ...(consentAt ? { consent_at: consentAt } : {}), ...contactFields(args) }) })
    }
    case 'add_contacts': {
      if (!Array.isArray(args.contacts) || !args.contacts.length) return missing('contacts')
      if (args.contacts.length > MAX_CONTACTS_PER_BATCH) return textResult(`At most ${MAX_CONTACTS_PER_BATCH} contacts per call; split the list`, true)
      const consent = optString(args, 'consent_source')
      return textResult(
        await client.contacts.batch({
          contacts: args.contacts as Parameters<Groundmail['contacts']['batch']>[0]['contacts'],
          ...(consent ? { consent_source: consent } : {}),
        }),
      )
    }
    case 'update_contact':
      if (!id) return missing('id')
      return textResult({ contact: await client.contacts.update(id, contactFields(args)) })
    case 'delete_contact':
      if (!id) return missing('id')
      return textResult(await client.contacts.remove(id))
    case 'list_lists':
      return textResult(await client.lists.list(page))
    case 'create_list': {
      const listName = optString(args, 'name')
      if (!listName) return missing('name')
      const description = optString(args, 'description')
      return textResult({ list: await client.lists.create({ name: listName, ...(description ? { description } : {}) }) })
    }
    case 'delete_list': {
      const list = optString(args, 'list')
      if (!list) return missing('list')
      return textResult(await client.lists.remove(list))
    }
    case 'add_contacts_to_list': {
      const list = optString(args, 'list')
      const emails = optStringArray(args, 'emails') ?? []
      const contactIds = optStringArray(args, 'contact_ids') ?? []
      if (!list || (!emails.length && !contactIds.length)) return missing('list and emails or contact_ids')
      return textResult(await client.lists.addContacts(list, { ...(emails.length ? { emails } : {}), ...(contactIds.length ? { contact_ids: contactIds } : {}) }))
    }
    case 'remove_contact_from_list': {
      const list = optString(args, 'list')
      const contactId = optString(args, 'contact_id')
      if (!list || !contactId) return missing('list and contact_id')
      return textResult(await client.lists.removeContact(list, contactId))
    }
    case 'import_contacts_csv': {
      const csv = typeof args.csv === 'string' ? args.csv : ''
      const consent = optString(args, 'consent_source')
      if (!csv.trim() || !consent) return missing('csv and consent_source')
      if (Buffer.byteLength(csv, 'utf8') > MAX_MCP_CSV_BYTES) return textResult(CSV_TOO_LARGE_MESSAGE, true)
      return textResult({
        import: await client.contacts.imports.create(csv, { consent_source: consent, list: optString(args, 'list'), filename: optString(args, 'filename') }),
      })
    }
    case 'get_contact_import':
      if (!id) return missing('id')
      return textResult({ import: await client.contacts.imports.get(id) })
    case 'list_broadcasts':
      return textResult(await client.broadcasts.list(page))
    case 'get_broadcast':
      if (!id) return missing('id')
      return textResult({ broadcast: await client.broadcasts.get(id) })
    case 'create_broadcast': {
      const fields = broadcastFields(args)
      if (!fields.name) return missing('name')
      return textResult({ broadcast: await client.broadcasts.create(fields as CreateBroadcastParams) })
    }
    case 'update_broadcast':
      if (!id) return missing('id')
      return textResult({ broadcast: await client.broadcasts.update(id, broadcastFields(args)) })
    case 'delete_broadcast':
      if (!id) return missing('id')
      return textResult(await client.broadcasts.remove(id))
    case 'get_broadcast_audience':
      if (!id) return missing('id')
      return textResult(await client.broadcasts.audience(id))
    case 'get_broadcast_preview': {
      if (!id) return missing('id')
      const email = optString(args, 'email')
      return textResult({ preview: await client.broadcasts.preview(id, email ? { email } : {}) })
    }
    case 'send_test_broadcast': {
      const to = optStringArray(args, 'to') ?? (optString(args, 'to') ? [optString(args, 'to') as string] : [])
      if (!id || !to.length) return missing('id and to')
      if (to.length > MAX_TEST_ADDRESSES) return textResult(`A test goes to at most ${MAX_TEST_ADDRESSES} addresses`, true)
      return textResult({ data: await client.broadcasts.test(id, to) })
    }
    case 'send_broadcast': {
      if (!id) return missing('id')
      const scheduledAt = optString(args, 'scheduled_at')
      return textResult({ broadcast: await client.broadcasts.send(id, scheduledAt ? { scheduled_at: scheduledAt } : {}) })
    }
    case 'pause_broadcast':
      if (!id) return missing('id')
      return textResult({ broadcast: await client.broadcasts.pause(id) })
    case 'resume_broadcast':
      if (!id) return missing('id')
      return textResult({ broadcast: await client.broadcasts.resume(id) })
    case 'cancel_broadcast':
      if (!id) return missing('id')
      return textResult({ broadcast: await client.broadcasts.cancel(id) })
    case 'list_broadcast_recipients': {
      if (!id) return missing('id')
      const status = optString(args, 'status')
      if (status && !(RECIPIENT_STATUSES as readonly string[]).includes(status)) return textResult(`status must be one of ${RECIPIENT_STATUSES.join(', ')}`, true)
      return textResult(await client.broadcasts.recipients(id, { ...page, ...(status ? { status: status as BroadcastRecipientStatus } : {}) }))
    }
    default:
      return null
  }
}
