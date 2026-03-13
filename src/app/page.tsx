export default function Home() {
  return (
    <main style={{ padding: 32, fontFamily: 'monospace' }}>
      <h1>Kommo Conversations Webhook</h1>
      <p>Status: <strong>online</strong></p>
      <p>Endpoint: <code>POST /api/webhook/evolution</code></p>
    </main>
  )
}
