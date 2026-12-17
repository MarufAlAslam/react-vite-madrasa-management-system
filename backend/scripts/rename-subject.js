// Replaces a subject name everywhere it appears in the spreadsheet (Results.subject, Exams.schedule,
// Teachers.assignedClasses / subject, Classes.subjects, ...). Dry run by default; pass --apply to write.
// ActivityLog is skipped (it is a history of what happened) unless --include-log is passed.
// With --classes "Class 6,Class 7", only Results (by the student's class), Exams (by class) and the Classes
// rows for those classes are touched; other tabs are left alone.
//   node scripts/rename-subject.js "<old>" "<new>" [--apply] [--include-log] [--classes "Class 6,Class 7"]
import 'dotenv/config'
import { google } from 'googleapis'

const rawArgs = process.argv.slice(2)
const classesIndex = rawArgs.indexOf('--classes')
const onlyClasses = classesIndex === -1 ? null : new Set(rawArgs[classesIndex + 1].split(',').map((name) => name.trim()))
const args = rawArgs.filter((_, index) => classesIndex === -1 || (index !== classesIndex && index !== classesIndex + 1))
const flags = new Set(args.filter((arg) => arg.startsWith('--')))
const [oldName, newName] = args.filter((arg) => !arg.startsWith('--'))
const apply = flags.has('--apply')

if (!oldName || !newName) {
  console.error('Usage: node scripts/rename-subject.js "<old>" "<new>" [--apply] [--include-log]')
  process.exit(1)
}

const auth = new google.auth.JWT({
  email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
})
const sheets = google.sheets({ version: 'v4', auth })
const spreadsheetId = process.env.GOOGLE_SHEET_ID

const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' })
const titles = meta.data.sheets.map((sheet) => sheet.properties.title).filter((title) => flags.has('--include-log') || title !== 'ActivityLog')

const columnName = (index) => {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

const readTab = async (title) =>
  (await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${title}'`, valueRenderOption: 'UNFORMATTED_VALUE' })).data.values ?? []

// When limited to some classes: decide per row whether it belongs to one of them.
let rowAllowed = () => true
if (onlyClasses) {
  const studentClass = new Map((await readTab('Students')).slice(1).map((row) => [row[0], row[1]]))
  rowAllowed = (title, row) => {
    if (title === 'Results') return onlyClasses.has(studentClass.get(row[1]))
    if (title === 'Exams') return onlyClasses.has(row[2])
    if (title === 'Classes') return onlyClasses.has(row[0])
    return false
  }
}

const updates = []
for (const title of titles) {
  const response = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${title}'`, valueRenderOption: 'UNFORMATTED_VALUE' })
  const rows = response.data.values ?? []
  const header = rows[0] ?? []
  let count = 0
  rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (typeof cell !== 'string' || !cell.includes(oldName) || r === 0 || !rowAllowed(title, row)) return
      count += 1
      updates.push({ range: `'${title}'!${columnName(c)}${r + 1}`, values: [[cell.split(oldName).join(newName)]] })
      if (!apply) console.log(`${title}!${columnName(c)}${r + 1} (${header[c] ?? '?'}): ${cell.slice(0, 80)}`)
    })
  })
  console.log(`${title}: ${count} cell(s) match`)
}

if (!apply) {
  console.log(`\nDry run: ${updates.length} cell(s) would change. Re-run with --apply to write.`)
} else if (updates.length > 0) {
  await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: 'RAW', data: updates } })
  console.log(`\nUpdated ${updates.length} cell(s).`)
}
