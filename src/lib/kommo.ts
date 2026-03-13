const KOMMO_BASE = 'https://acqua.kommo.com/api/v4'
const KOMMO_TOKEN = process.env.KOMMO_TOKEN!

interface KommoContact {
  id: number
  name: string
  custom_fields_values?: Array<{
    field_code: string
    values: Array<{ value: string }>
  }>
  _embedded?: {
    leads?: Array<{ id: number }>
  }
}

interface KommoSearchResult {
  _embedded?: {
    contacts?: KommoContact[]
  }
}

/**
 * Normaliza telefone para formato numérico puro (sem +, espaços, hífens, etc.)
 * Ex: "+55 51 99208-2789" -> "5551992082789"
 */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '')
}

/**
 * Verifica se dois números de telefone são equivalentes.
 * Compara pelo sufixo (últimos N dígitos) para lidar com variações de código de país.
 */
function phonesMatch(a: string, b: string): boolean {
  if (a === b) return true
  // Compare by last 9 digits (local number)
  const aSuffix = a.slice(-9)
  const bSuffix = b.slice(-9)
  return aSuffix === bSuffix
}

/**
 * Busca contato no Kommo pelo telefone.
 * Prioriza contatos que têm leads associados.
 * Retorna { kommo_contact_id, kommo_lead_id } ou null se não encontrado.
 */
export async function findKommoContactByPhone(phone: string): Promise<{
  kommo_contact_id: number
  kommo_lead_id: number | null
} | null> {
  const normalized = normalizePhone(phone)

  try {
    // Search by last 8 digits to broaden match
    const query = normalized.length > 8 ? normalized.slice(-8) : normalized

    const res = await fetch(
      `${KOMMO_BASE}/contacts?query=${query}&with=leads&limit=20`,
      {
        headers: { Authorization: `Bearer ${KOMMO_TOKEN}` },
      }
    )

    if (!res.ok) return null

    const data: KommoSearchResult = await res.json()
    const contacts = data._embedded?.contacts ?? []

    if (contacts.length === 0) return null

    // Collect all contacts that match by phone
    const matched: Array<{ contact_id: number; lead_id: number | null; lead_count: number }> = []

    for (const contact of contacts) {
      const phoneFields = contact.custom_fields_values?.filter(
        (f) => f.field_code === 'PHONE'
      ) ?? []

      let contactMatches = false
      for (const field of phoneFields) {
        for (const val of field.values) {
          const fieldPhone = normalizePhone(val.value)
          if (phonesMatch(fieldPhone, normalized)) {
            contactMatches = true
            break
          }
        }
        if (contactMatches) break
      }

      if (contactMatches) {
        const leads = contact._embedded?.leads ?? []
        // Pick the lead with the highest ID (most recent)
        const latestLead = leads.length > 0
          ? leads.reduce((max, l) => l.id > max.id ? l : max)
          : null

        matched.push({
          contact_id: contact.id,
          lead_id: latestLead?.id ?? null,
          lead_count: leads.length,
        })
      }
    }

    if (matched.length === 0) return null

    // Prefer contacts with leads; among those, pick the one with most leads
    const withLeads = matched.filter(m => m.lead_id !== null)
    const best = withLeads.length > 0
      ? withLeads.reduce((best, m) => m.lead_count > best.lead_count ? m : best)
      : matched[0]

    return {
      kommo_contact_id: best.contact_id,
      kommo_lead_id: best.lead_id,
    }
  } catch (err) {
    console.error('[Kommo] Error searching contact:', err)
    return null
  }
}
