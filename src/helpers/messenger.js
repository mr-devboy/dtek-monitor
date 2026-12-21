import { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } from "../constants.js"

export async function requestMessenger(method, params) {
  const response = await fetch(
    `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        ...params,
      }),
    }
  )

  return response.json()
}
