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
 * Normaliza telefone para formato numérico puro (sem +, espaços, etc.)
 * Ex: "+55 51 99208 2789" -> "5551992082789"
 */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '')
}

/**
 * Busca contato no Kommo pelo telefone.
 * Retorna { kommo_contact_id, kommo_lead_id } ou null se não encontrado.
 */
export async function findKommoContactByPhone(phone: string): Promise<{
  kommo_contact_id: number
  kommo_lead_id: number | null
} | null> {
  const normalized = normalizePhone(phone)

  try {
    // EvolutionAPI sends phone with country code (e.g. 5551...) - search by last 8 digits too
    const query = normalized.length > 8 ? normalized.slice(-8) : normalized

    const res = await fetch(
      `${KOMMO_BASE}/contacts?query=${query}&with=leads&limit=10`,
      {
        headers: { Authorization: `Bearer ${KOMMO_TOKEN}` },
      }
    )

    if (!res.ok) return null

    const data: KommoSearchResult = await res.json()
    const contacts = data._embedded?.contacts ?? []

    if (contacts.length === 0) return null

    // Find contact with matching phone
    for (const contact of contacts) {
      const phoneFields = contact.custom_fields_values?.filter(
        (f) => f.field_code === 'PHONE'
      ) ?? []

      for (const field of phoneFields) {
        for (const val of field.values) {
          const fieldPhone = normalizePhone(val.value)
          if (fieldPhone.endsWith(normalized) || normalized.endsWith(fieldPhone) ||
              fieldPhone === normalized) {
            // Get the most recent lead
            const leads = contact._embedded?.leads ?? []
            const latestLead = leads.length > 0 ? leads[leads.length - 1] : null

            return {
              kommo_contact_id: contact.id,
              kommo_lead_id: latestLead?.id ?? null,
            }
          }
        }
      }
    }

    return null
  } catch (err) {
    console.error('[Kommo] Error searching contact:', err)
    return null
  }
}
