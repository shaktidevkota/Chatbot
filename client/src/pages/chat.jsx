import { useState } from "react"

export default function Chat() {
  const [message, setMessage] = useState("")
  const [response, setResponse] = useState("")

  const sendMessage = async () => {
    const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "")
    const res = await fetch(`${apiBaseUrl}/api`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: message }),
    })
    const data = await res.json()

    if (!res.ok) {
      throw new Error(data.error || data.reply || "The request could not be completed.")
    }

    setResponse(data.reply)
  }

  return (
    <div className="p-10">
      <input
        className="border p-2 w-full"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Ask legal question..."
      />

      <button
        onClick={sendMessage}
        className="bg-black text-white px-4 py-2 mt-3"
      >
        Send
      </button>

      <p className="mt-5">{response}</p>
    </div>
  )
}