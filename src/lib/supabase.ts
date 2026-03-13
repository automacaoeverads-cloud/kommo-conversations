import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const supabase = createClient(supabaseUrl, supabaseKey)

export interface Contact {
  id?: string
  phone: string
  name?: string
  kommo_lead_id?: number | null
  kommo_contact_id?: number | null
  created_at?: string
  updated_at?: string
}

export interface Message {
  id?: string
  contact_id?: string | null
  kommo_lead_id?: number | null
  evolution_message_id: string
  direction: 'inbound' | 'outbound'
  message_type: string
  content?: string | null
  media_url?: string | null
  media_mime_type?: string | null
  sender_name?: string | null
  timestamp: string
  raw_payload?: object
}
