import autoTable from 'jspdf-autotable'
import { renderBengaliLine } from './bengaliText'
import { buildClassResultRows, FAIL_COLOR } from './classResultSheet'
import { computeGPA, GRADE_POINTS, GRADE_SCALE } from './grade'
import { getMadrasaName } from './institution'
import { drawDoubleBorder, fitContain, imageUrlToCoverDataUrl, imageUrlToInkDataUrl, THEME } from './pdf'

// Signature images (background removed) from Settings; load once and reuse for every sheet.
export async function loadResultSheetAssets(settings) {
  const loadSign = (url) => (url ? imageUrlToInkDataUrl(url).catch(() => null) : Promise.resolve(null))
  const [examControllerSign, principalSign] = await Promise.all([
    loadSign(settings?.examControllerSignUrl),
    loadSign(settings?.principalSignUrl),
  ])
  return { examControllerSign, principalSign }
}

export async function loadResultSheetPhoto(student) {
  try {
    return await imageUrlToCoverDataUrl(student.photoUrl, 300, 300)
  } catch {
    return null // proceed without photo if it can't be fetched
  }
}

// "Merit Position: 3 of 25", using the same ranking as the class result sheet.
export function getMeritText({ student, students, results, examName }) {
  const classmates = students.filter((item) => item.className === student.className)
  const ranked = buildClassResultRows({ students: classmates, results, examName }).filter((row) => row.hasResult)
  const row = ranked.find((item) => item.student.id === student.id)
  return row ? `Merit Position: ${row.position} of ${ranked.length}` : 'Merit Position: -'
}

// Draws one student's result sheet on the current page of `doc` (the caller adds pages between students).
// Call loadBengaliFont() first.
export function drawStudentResultSheet(doc, { student, entries, examName, subjects, settings, assets, photoDataUrl, meritText }) {
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const madrasaName = getMadrasaName(settings)

  drawDoubleBorder(doc, 14, 14, pageWidth - 28, 38)

  // Header text is kept left of the student photo (which starts at pageWidth - 40) so the two never overlap.
  const headerLeft = 20
  const headerRight = pageWidth - 44
  const headerCenter = (headerLeft + headerRight) / 2
  const headerWidth = headerRight - headerLeft

  doc.setFont('helvetica', 'bold')
  doc.setTextColor(...THEME.green)
  let nameFontSize = 14
  doc.setFontSize(nameFontSize)
  while (nameFontSize > 10 && doc.getTextWidth(madrasaName) > headerWidth) {
    nameFontSize -= 0.5
    doc.setFontSize(nameFontSize)
  }
  const nameLines = doc.splitTextToSize(madrasaName, headerWidth)
  doc.text(nameLines, headerCenter, nameLines.length > 1 ? 23 : 26, { align: 'center' })
  doc.setFontSize(12)
  doc.text(`Result Sheet — ${examName}`, headerCenter, 34, { align: 'center' })

  if (photoDataUrl) doc.addImage(photoDataUrl, 'JPEG', pageWidth - 40, 18, 22, 22)

  doc.setFont('helvetica', 'normal')
  doc.setTextColor(...THEME.ink)
  doc.setFontSize(10)
  doc.text(`Name: ${student.name}`, 20, 42)
  doc.text(`Class: ${student.className}    Roll: ${student.roll}`, 20, 47)

  // Follow the class's subject order; subjects no longer in the class go last.
  const orderOf = (entry) => {
    const index = subjects.findIndex((subject) => subject.name === entry.subject)
    return index === -1 ? Infinity : index
  }
  const sorted = entries.slice().sort((a, b) => orderOf(a) - orderOf(b))
  const fullMarksOf = (entry) => subjects.find((subject) => subject.name === entry.subject)?.fullMarks

  const totalObtained = sorted.reduce((sum, entry) => sum + Number(entry.marks), 0)
  const totalFullMarks = sorted.reduce((sum, entry) => sum + (fullMarksOf(entry) || 0), 0)
  const failed = sorted.some((entry) => entry.grade === 'F')
  const gpaText = failed ? 'F' : computeGPA(sorted.map((entry) => entry.grade)).toFixed(2)

  autoTable(doc, {
    startY: 58,
    head: [['Subject', 'Marks Obtained', 'Full Marks', 'Grade']],
    body: sorted.map((entry) => [
      '', // subject name is drawn as a Bengali image in didDrawCell (jsPDF cannot shape Bengali)
      entry.marks,
      fullMarksOf(entry) ?? '-',
      entry.grade,
    ]),
    headStyles: { fillColor: THEME.green, textColor: 255 },
    alternateRowStyles: { fillColor: THEME.paperTint },
    styles: { textColor: THEME.ink, lineColor: THEME.gold, lineWidth: 0.2 },
    didParseCell(data) {
      if (data.section === 'body' && sorted[data.row.index].grade === 'F') data.cell.styles.fillColor = FAIL_COLOR
    },
    didDrawCell(data) {
      if (data.section !== 'body' || data.column.index !== 0) return
      const image = renderBengaliLine(sorted[data.row.index].subject, THEME.ink)
      doc.addImage(
        image.dataUrl,
        'PNG',
        data.cell.x + data.cell.padding('left'),
        data.cell.y + data.cell.height / 2 + 1.3 - image.baselineMm,
        image.widthMm,
        image.heightMm,
        image.key,
        'FAST',
      )
    },
  })

  const summaryTop = doc.lastAutoTable.finalY + 10
  let y = summaryTop
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(...THEME.ink)
  doc.text(`Total Marks Obtained: ${totalObtained} / ${totalFullMarks}`, 20, y)
  y += 7
  doc.text(`GPA Obtained: ${gpaText}`, 20, y)
  y += 7
  doc.text(meritText, 20, y)

  // Grading system table: derived from GRADE_SCALE so it always matches how grades are computed.
  const gradeRows = GRADE_SCALE.map((entry, index) => {
    const upper = index === 0 ? 100 : GRADE_SCALE[index - 1].min - 1
    return [`${entry.min} - ${upper}`, entry.grade, GRADE_POINTS[entry.grade].toFixed(2)]
  })
  const lowest = GRADE_SCALE[GRADE_SCALE.length - 1].min
  gradeRows.push([`0 - ${lowest - 1}`, 'F', GRADE_POINTS.F.toFixed(2)])
  autoTable(doc, {
    startY: summaryTop - 4,
    head: [['Marks (%)', 'Grade', 'Grade Point']],
    body: gradeRows,
    margin: { left: pageWidth - 20 - 62, right: 20 },
    theme: 'grid',
    headStyles: { fillColor: THEME.green, textColor: 255, fontSize: 7 },
    alternateRowStyles: { fillColor: THEME.paperTint },
    styles: { textColor: THEME.ink, lineColor: THEME.gold, lineWidth: 0.2, fontSize: 7, cellPadding: 1 },
  })

  // Signatures at the bottom of the page: guardian (blank) left, exam controller middle, principal right.
  if (doc.lastAutoTable.finalY > pageHeight - 45) doc.addPage()
  const signLineY = pageHeight - 22
  const signWidth = 50
  const slots = [
    { label: "Guardian's Signature", x: 20, sign: null },
    { label: 'Exam Controller', x: (pageWidth - signWidth) / 2, sign: assets.examControllerSign },
    { label: 'Principal', x: pageWidth - 20 - signWidth, sign: assets.principalSign },
  ]
  doc.setDrawColor(...THEME.ink)
  doc.setLineWidth(0.3)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(...THEME.ink)
  slots.forEach(({ label, x, sign }) => {
    if (sign) {
      const size = fitContain(sign.aspectRatio, signWidth * 0.6, 10)
      doc.addImage(sign.dataUrl, 'PNG', x + (signWidth - size.width) / 2, signLineY - 1 - size.height, size.width, size.height)
    }
    doc.line(x, signLineY, x + signWidth, signLineY)
    doc.text(label, x + signWidth / 2, signLineY + 5, { align: 'center' })
  })
}
