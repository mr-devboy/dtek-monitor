import fs from "node:fs"
import path from "node:path"

export function capitalize(str) {
  if (typeof str !== "string") return ""
  return str[0].toUpperCase() + str.slice(1).toLowerCase()
}

export function loadJson(file) {
  if (!fs.existsSync(file)) return null

  return JSON.parse(fs.readFileSync(file, "utf8").trim())
}

export function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value))
}
