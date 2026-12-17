import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { computeGPA } from './grade'
import { renderBengaliLineRotated } from './bengaliText'
import { THEME, drawDoubleBorder } from './pdf'

export function ordinal(n) {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`
}

// Merit order, best first: fewest failed subjects, then highest total, then highest GPA.
// Students equal on every criterion share a position.
function compareMerit(a, b) {
  return a.failedCount - b.failedCount || b.total - a.total || b.gpaPoints - a.gpaPoints
}

// One row per student in the class. Students are ranked by fewest failed subjects, then by total marks
// (equal on all of these share a merit position). Students without results for the exam go last, unranked.
export function buildClassResultRows({ students, results, examName }) {
  const rows = students.map((student) => {
    const entries = results.filter((result) => result.studentId === student.id && result.examName === examName)
    const marksBySubject = Object.fromEntries(entries.map((entry) => [entry.subject, entry.marks]))
    const total = entries.reduce((sum, entry) => sum + Number(entry.marks), 0)
    const failedSubjects = new Set(entries.filter((entry) => entry.grade === 'F').map((entry) => entry.subject))
    const failedCount = entries.filter((entry) => entry.grade === 'F').length
    // Failing any subject means no GPA: it is shown as 'F'.
    // Numeric GPA used only as a tie-breaker (a failed student still shows 'F' as their GPA).
    const gpaPoints = entries.length ? computeGPA(entries.map((entry) => entry.grade)) : 0
    const gpa = !entries.length ? null : failedCount > 0 ? 'F' : computeGPA(entries.map((entry) => entry.grade))
    return { student, marksBySubject, total, gpa, gpaPoints, failedCount, failedSubjects, hasResult: entries.length > 0, position: null }
  })

  const ranked = rows.filter((row) => row.hasResult).sort((a, b) => compareMerit(a, b) || Number(a.student.roll) - Number(b.student.roll))
  ranked.forEach((row, index) => {
    row.position = index > 0 && compareMerit(row, ranked[index - 1]) === 0 ? ranked[index - 1].position : index + 1
  })

  const unranked = rows.filter((row) => !row.hasResult).sort((a, b) => Number(a.student.roll) - Number(b.student.roll))
  return [...ranked, ...unranked]
}

export const FAIL_COLOR = [254, 202, 202]
export const FAIL_COLOR_CSS = '#fecaca'

export function formatRoll(roll) {
  const text = String(roll ?? '').trim()
  return /^\d$/.test(text) ? `0${text}` : text
}

export function formatGpa(gpa) {
  if (gpa === null) return '-'
  return typeof gpa === 'number' ? gpa.toFixed(2) : gpa
}

const SUBJECT_COLUMN_START = 3
const SUBJECT_COLUMN_WIDTH = 10
const HEAD_PADDING = 4

export function subjectHeading(subject) {
  return subject.name
}

export function buildClassResultPdf({ madrasaName, className, examName, subjects, rows }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' })
  const pageWidth = doc.internal.pageSize.getWidth()

  drawDoubleBorder(doc, 10, 8, pageWidth - 20, 26)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(...THEME.green)
  doc.setFontSize(16)
  doc.text(madrasaName, pageWidth / 2, 18, { align: 'center' })
  doc.setFontSize(11)
  doc.text(`Class Result Sheet — ${className} — ${examName}`, pageWidth / 2, 27, { align: 'center' })

  // Subject names are drawn rotated (jspdf-autotable can't rotate text), so size the header row to the longest one.
  doc.setFontSize(8)
  const headHeight = Math.max(
    12,
    ...subjects.map((subject) => renderBengaliLineRotated(subjectHeading(subject), [255, 255, 255]).heightMm + HEAD_PADDING),
  )

  const totalFullMarks = subjects.reduce((sum, subject) => sum + Number(subject.fullMarks || 0), 0)

  autoTable(doc, {
    startY: 38,
    theme: 'grid',
    margin: { left: 10, right: 10 },
    head: [
      [
        'Merit',
        'Roll',
        'Name',
        ...subjects.map(() => ''),
        `Total\n(${totalFullMarks})`,
        'GPA',
      ],
    ],
    body: rows.map((row) => [
      row.position ? ordinal(row.position) : '-',
      formatRoll(row.student.roll),
      row.student.name,
      ...subjects.map((subject) => row.marksBySubject[subject.name] ?? '-'),
      row.hasResult ? row.total : '-',
      formatGpa(row.gpa),
    ]),
    headStyles: { fillColor: THEME.green, textColor: 255, halign: 'left', valign: 'bottom', fontSize: 8, minCellHeight: headHeight },
    alternateRowStyles: { fillColor: THEME.paperTint },
    styles: { textColor: THEME.ink, lineColor: THEME.gold, lineWidth: 0.2, fontSize: 8, halign: 'left' },
    columnStyles: {
      ...Object.fromEntries(subjects.map((_, index) => [SUBJECT_COLUMN_START + index, { cellWidth: SUBJECT_COLUMN_WIDTH }])),
    },
    didParseCell(data) {
      if (data.section !== 'body') return
      const row = rows[data.row.index]
      const index = data.column.index - SUBJECT_COLUMN_START
      const isFailedSubject = index >= 0 && index < subjects.length && row.failedSubjects.has(subjects[index].name)
      const isFailedGpa = data.column.index === SUBJECT_COLUMN_START + subjects.length + 1 && row.gpa === 'F'
      if (isFailedSubject || isFailedGpa) data.cell.styles.fillColor = FAIL_COLOR
    },
    didDrawCell(data) {
      const index = data.column.index - SUBJECT_COLUMN_START
      if (data.section !== 'head' || index < 0 || index >= subjects.length) return

      const image = renderBengaliLineRotated(subjectHeading(subjects[index]), [255, 255, 255])
      doc.addImage(
        image.dataUrl,
        'PNG',
        data.cell.x + (data.cell.width - image.widthMm) / 2,
        data.cell.y + data.cell.height - image.heightMm - 1,
        image.widthMm,
        image.heightMm,
        image.key,
        'FAST',
      )
    },
  })

  return doc
}
