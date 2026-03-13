import { NextRequest, NextResponse } from 'next/server'
import { supabase, Contact, Message } from '@/lib/supabase'
import { findKommoContactByPhone, normalizePhone } from '@/lib/kommo'

// EvolutionAPI webhook event types we handle
const HANDLED_EVENTS = ['messages.upsert', 'MESSAGES_UPSERT']

interface EvolutionMessage {
  key: {
    remoteJid: string
    fromMe: boolean
    id: string
    participant?: string
  }
  message?: {
    conversation?: string
    extendedTextMessage?: { text: string }
    imageMessage?: { caption?: string; url?: string; mimetype?: string }
    audioMessage?: { url?: string; mimetype?: string }
    videoMessage?: { caption?: string; url?: string; mimetype?: string }
    documentMessage?: { caption?: string; url?: string; mimetype?: string; fileName?: string }
    stickerMessage?: { url?: string }
    reactionMessage?: { text?: string }
    locationMessage?: { degreesLatitude?: number; degreesLongitude?: number }
    contactMessage?: { displayName?: string }
    buttonsResponseMessage?: { selectedDisplayText?: string }
    listResponseMessage?: { title?: string }
    templateButtonReplyMessage?: { selectedDisplayText?: string }
  }
  messageTimestamp?: number | string
  pushName?: string
  messageType?: string
}

interface EvolutionWebhookPayload {
  event: string
  instance: string
  data: EvolutionMessage | EvolutionMessage[]
  date_time?: string
  sender?: string
  server_url?: string
  apikey?: string
}

function extractMessageContent(msg: EvolutionMessage): {
  type: string
  content: string | null
  media_url: string | null
  media_mime_type: string | null
} {
  const m = msg.message

  if (!m) return { type: 'unknown', content: null, media_url: null, media_mime_type: null }

  if (m.conversation) return { type: 'text', content: m.conversation, media_url: null, media_mime_type: null }
  if (m.extendedTextMessage) return { type: 'text', content: m.extendedTextMessage.text, media_url: null, media_mime_type: null }
  if (m.imageMessage) return { type: 'image', content: m.imageMessage.caption ?? null, media_url: m.imageMessage.url ?? null, media_mime_type: m.imageMessage.mimetype ?? null }
  if (m.audioMessage) return { type: 'audio', content: null, media_url: m.audioMessage.url ?? null, media_mime_type: m.audioMessage.mimetype ?? null }
  if (m.videoMessage) return { type: 'video', content: m.videoMessage.caption ?? null, media_url: m.videoMessage.url ?? null, media_mime_type: m.videoMessage.mimetype ?? null }
  if (m.documentMessage) return { type: 'document', content: m.documentMessage.caption ?? m.documentMessage.fileName ?? null, media_url: m.documentMessage.url ?? null, media_mime_type: m.documentMessage.mimetype ?? null }
  if (m.stickerMessage) return { type: 'sticker', content: null, media_url: m.stickerMessage.url ?? null, media_mime_type: null }
  if (m.reactionMessage) return { type: 'reaction', content: m.reactionMessage.text ?? null, media_url: null, media_mime_type: null }
  if (m.locationMessage) return { type: 'location', content: `${m.locationMessage.degreesLatitude},${m.locationMessage.degreesLongitude}`, media_url: null, media_mime_type: null }
  if (m.contactMessage) return { type: 'contact', content: m.contactMessage.displayName ?? null, media_url: null, media_mime_type: null }
  if (m.buttonsResponseMessage) return { type: 'button_response', content: m.buttonsResponseMessage.selectedDisplayText ?? null, media_url: null, media_mime_type: null }
  if (m.listResponseMessage) return { type: 'list_response', content: m.listResponseMessage.title ?? null, media_url: null, media_mime_type: null }

  const firstKey = Object.keys(m)[0]
  return { type: firstKey ?? 'unknown', content: null, media_url: null, media_mime_type: null }
}

function extractPhone(jid: string): string {
  // Format: "5551920027613@s.whatsapp.net" or "5551920027613@c.us"
  return jid.split('@')[0]
}

async function processMessage(msg: EvolutionMessage, raw: object): Promise<void> {
  const jid = msg.key.remoteJid
  // Skip group messages and status broadcasts
  if (jid.includes('@g.us') || jid === 'status@broadcast') return

  const phone = extractPhone(jid)
  const normalizedPhone = normalizePhone(phone)
  const direction = msg.key.fromMe ? 'outbound' : 'inbound'
  const ts = msg.messageTimestamp
    ? new Date(Number(msg.messageTimestamp) * 1000).toISOString()
    : new Date().toISOString()
  const { type, content, media_url, media_mime_type } = extractMessageContent(msg)

  // 1. Upsert contact
  let contact: Contact | null = null
  const { data: existingContact } = await supabase
    .from('contacts')
    .select('*')
    .eq('phone', normalizedPhone)
    .maybeSingle()

  if (existingContact) {
    contact = existingContact as Contact
    // Update name if we now have it and didn't before
    if (msg.pushName && !contact.name) {
      await supabase
        .from('contacts')
        .update({ name: msg.pushName, updated_at: new Date().toISOString() })
        .eq('id', contact.id)
      contact.name = msg.pushName
    }
  } else {
    // New contact — try to find in Kommo
    const kommoData = await findKommoContactByPhone(normalizedPhone)
    const { data: newContact, error } = await supabase
      .from('contacts')
      .insert({
        phone: normalizedPhone,
        name: msg.pushName ?? null,
        kommo_lead_id: kommoData?.kommo_lead_id ?? null,
        kommo_contact_id: kommoData?.kommo_contact_id ?? null,
      })
      .select()
      .single()

    if (error) {
      console.error('[DB] Error creating contact:', error)
      return
    }
    contact = newContact as Contact
  }

  // 2. Insert message
  const messageRecord: Message = {
    contact_id: contact?.id ?? null,
    kommo_lead_id: contact?.kommo_lead_id ?? null,
    evolution_message_id: msg.key.id,
    direction,
    message_type: type,
    content,
    media_url,
    media_mime_type,
    sender_name: msg.pushName ?? null,
    timestamp: ts,
    raw_payload: raw,
  }

  const { error: msgError } = await supabase
    .from('messages')
    .upsert(messageRecord, { onConflict: 'evolution_message_id' })

  if (msgError) {
    console.error('[DB] Error inserting message:', msgError)
  } else {
    console.log(`[OK] ${direction} ${type} from ${normalizedPhone} — lead: ${contact?.kommo_lead_id ?? 'unknown'}`)
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload: EvolutionWebhookPayload = await req.json()
    const { event, data } = payload

    // Only handle message events
    const isMessageEvent = HANDLED_EVENTS.some(e =>
      event?.toLowerCase() === e.toLowerCase()
    )

    if (!isMessageEvent) {
      return NextResponse.json({ ok: true, skipped: true, event })
    }

    // data can be a single message or array
    const messages = Array.isArray(data) ? data : [data]

    await Promise.all(
      messages.map((msg) => processMessage(msg as EvolutionMessage, payload))
    )

    return NextResponse.json({ ok: true, processed: messages.length })
  } catch (err) {
    console.error('[Webhook] Error:', err)
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}

// Health check
export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'kommo-conversations webhook' })
}
