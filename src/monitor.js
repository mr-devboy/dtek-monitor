import { chromium } from "playwright"

import {
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  TELEGRAM_UPDATE_CHAT_TITLE,
  OUTAGE_ICON,
  TITLE_TEXT_START,
  REGION,
  CITY,
  STREET,
  HOUSE,
  TARGET,
  ADDRESS,
  SHUTDOWNS_PAGE,
  SHUTDOWNS_PROXY,
  RETRIES_MAX_COUNT,
  RETRIES_TIMEOUT,
  SERVICE_MESSAGES_LOOKUP_COUNT,
} from "./constants.js"

import {
  checkIsNight,
  deleteLastMessage,
  getCurrentTime,
  loadLastMessage,
  requestMessenger,
  saveLastMessage,
} from "./helpers/index.js"
import { capitalize } from "./utils.js"

let getInfoRetries = 0
let sendNotificationRetries = 0

async function getInfo() {
  console.log("🌀 Getting info...")

  const isProxyNeeded = getInfoRetries > 0 && Boolean(SHUTDOWNS_PROXY)
  const browser = await chromium.launch({
    headless: false,
    proxy: isProxyNeeded ? { server: SHUTDOWNS_PROXY } : undefined,
  })

  try {
    const browserPage = await browser.newPage()
    const response = await browserPage.goto(SHUTDOWNS_PAGE, {
      waitUntil: "load",
    })

    if (!response.ok()) throw Error(`status ${response.status()}`)

    const csrfTokenTag = await browserPage.waitForSelector(
      'meta[name="csrf-token"]',
      { state: "attached" }
    )
    const csrfToken = await csrfTokenTag.getAttribute("content")

    const info = await browserPage.evaluate(
      async ({ REGION, CITY, STREET, csrfToken }) => {
        const formData = new URLSearchParams()
        formData.append("method", "getHomeNum")

        if (REGION !== "k") {
          formData.append("data[0][name]", "city")
          formData.append("data[0][value]", CITY)
        }

        formData.append("data[1][name]", "street")
        formData.append("data[1][value]", STREET)
        formData.append("data[2][name]", "updateFact")
        formData.append("data[2][value]", new Date().toLocaleString("uk-UA"))

        const response = await fetch("/ua/ajax", {
          method: "POST",
          headers: {
            "x-requested-with": "XMLHttpRequest",
            "x-csrf-token": csrfToken,
          },
          body: formData,
        })
        return await response.json()
      },
      { REGION, CITY, STREET, csrfToken }
    )

    if (!info?.data) throw Error("power outage info missed")

    console.log("✅ Getting info finished.")
    return info
  } catch (error) {
    console.error(`❌ Getting info failed: ${error.message}.`)
  } finally {
    await browser.close()
  }

  if (getInfoRetries < RETRIES_MAX_COUNT) {
    console.log("🌀 Try getting info again...")
    await new Promise((resolve) => setTimeout(resolve, RETRIES_TIMEOUT))
    getInfoRetries++
    return await getInfo()
  }

  throw Error(`❌ Getting info failed after ${RETRIES_MAX_COUNT} retries.`)
}

function checkIsOutage(info) {
  console.log("🌀 Checking power outage...")

  const house = info.data[HOUSE]
  if (!house) throw Error(`❌ House ${HOUSE} not found.`)

  const { sub_type, start_date, end_date, type } = house
  const isOutageDetected =
    sub_type !== "" || start_date !== "" || end_date !== "" || type !== ""

  isOutageDetected
    ? console.log("🚨 Power outage detected!")
    : console.log("⚡️ No power outage!")

  return isOutageDetected
}

function checkIsScheduled(info) {
  console.log("🌀 Checking whether power outage scheduled...")

  const { sub_type } = info?.data?.[HOUSE] || {}
  const isScheduled =
    !sub_type.toLowerCase().includes("авар") &&
    !sub_type.toLowerCase().includes("екст")

  isScheduled
    ? console.log("🗓️ Power outage scheduled!")
    : console.log("⚠️ Power outage not scheduled!")

  return isScheduled
}

function generateOutageText(info) {
  const { sub_type, start_date, end_date } = info?.data?.[HOUSE] || {}

  const reason = capitalize(sub_type)
  const begin = start_date.split(" ")[0]
  const end = end_date.split(" ")[0]

  const outageText = [
    `🪫 <code>${begin} — ${end}</code>`,
    "",
    `⚠️ <i>${reason}.</i>`,
  ].join("\n")

  return outageText
}

function generateMessage(info, isOutage) {
  console.log("🌀 Generating message...")

  const { updateTimestamp } = info || {}
  const update = updateTimestamp?.split(" ").reverse().join(" ")

  const title = isOutage
    ? "⚡️ <b>Зафіксовано позапланове відключення:</b>"
    : "⚡️ <b>Позапланове відключення завершено</b>"
  const outageText = isOutage ? generateOutageText(info) : undefined

  const text = [
    title,
    TARGET ? `📍 ${ADDRESS}` : undefined,
    outageText,
    "",
    `📢 <i>${update}</i>`,
    `🤖 <i>${getCurrentTime()}</i>`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")

  return { text, outageText }
}

async function updateChatTitle(isOutage) {
  if (!TELEGRAM_UPDATE_CHAT_TITLE || TARGET) return

  try {
    const { result } = await requestMessenger("getChat")
    if (!result?.title) return

    const title = result.title.replace(`${OUTAGE_ICON} `, "")
    const newTitle = isOutage
      ? title.replace(TITLE_TEXT_START, `${OUTAGE_ICON} `)
      : title

    if (newTitle === result.title) return

    await requestMessenger("setChatTitle", { title: newTitle })

    await deleteServiceMessages()
  } catch (error) {
    console.error(`❌ Updating chat title failed: ${error.message}.`)
  }
}

async function deleteServiceMessages() {
  const { result = [] } = await requestMessenger("getUpdates", {
    offset: -SERVICE_MESSAGES_LOOKUP_COUNT,
    allowed_updates: ["channel_post"],
  })
  for (const { channel_post: post } of result) {
    if (!post?.pinned_message && !post?.new_chat_title) continue
    await requestMessenger("deleteMessage", {
      chat_id: post.chat.id,
      message_id: post.message_id,
    })
  }
}

async function sendNotification({ text, outageText }) {
  if (!TELEGRAM_BOT_TOKEN) throw Error("❌ Missing telegram bot token.")
  if (!TELEGRAM_CHAT_ID) throw Error("❌ Missing telegram chat id.")

  console.log("🌀 Sending notification...")

  const lastMessage = loadLastMessage() || {}
  const isOutageChanged = lastMessage.outageText !== outageText
  const isEdit = Boolean(lastMessage.message_id) && !isOutageChanged
  const isReply = Boolean(lastMessage.message_id) && isOutageChanged

  try {
    const data = await requestMessenger(
      isEdit ? "editMessageText" : "sendMessage",
      {
        text,
        parse_mode: "HTML",
        disable_notification: checkIsNight(),
        message_id: isEdit ? lastMessage.message_id : undefined,
        reply_parameters: isReply
          ? {
              message_id: lastMessage.message_id,
              allow_sending_without_reply: true,
            }
          : undefined,
      }
    )

    if (data.description?.includes("not modified")) {
      console.log("🟡 Notification not changed.")
      return
    }
    if (!data.ok) throw Error(data.description)

    saveLastMessage({ ...data.result, outageText })

    console.log("🟢 Notification sent.")
    return
  } catch (error) {
    console.error(`❌ Sending notification failed: ${error.message}.`)

    const isMessageLost =
      /message to edit not found|message can't be edited/i.test(error.message)
    if (isMessageLost) deleteLastMessage()
  }

  if (sendNotificationRetries < RETRIES_MAX_COUNT) {
    console.log("🌀 Try sending notification again...")
    await new Promise((resolve) => setTimeout(resolve, RETRIES_TIMEOUT))
    sendNotificationRetries++
    return await sendNotification({ text, outageText })
  }

  throw Error(
    `❌ Sending notification failed after ${RETRIES_MAX_COUNT} retries.`
  )
}

async function run() {
  const info = await getInfo()
  const isOutage = checkIsOutage(info) && !checkIsScheduled(info)

  await updateChatTitle(isOutage)

  if (isOutage || loadLastMessage()?.outageText) {
    const message = generateMessage(info, isOutage)
    await sendNotification(message)
  }
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
