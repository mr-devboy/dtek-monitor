import fs from "node:fs"

import { LAST_MESSAGE_FILE } from "../constants.js"
import { loadJson, saveJson } from "../utils.js"

export function loadLastMessage() {
  const lastMessage = loadJson(LAST_MESSAGE_FILE)

  if (lastMessage?.date) {
    const messageDay = new Date(lastMessage.date * 1000).toLocaleDateString(
      "en-CA",
      { timeZone: "Europe/Kyiv" }
    )
    const today = new Date().toLocaleDateString("en-CA", {
      timeZone: "Europe/Kyiv",
    })

    if (messageDay < today) return { outageText: lastMessage.outageText }
  }

  return lastMessage
}

export function saveLastMessage({ date, message_id, outageText } = {}) {
  saveJson(LAST_MESSAGE_FILE, {
    message_id,
    date,
    outageText,
  })
}

export function deleteLastMessage() {
  fs.rmSync(LAST_MESSAGE_FILE, { force: true })
}
