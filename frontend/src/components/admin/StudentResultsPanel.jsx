import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { useAuth } from '../../context/AuthContext'
import { useConfirm } from '../../context/ConfirmContext'
import { useData } from '../../context/DataContext'
import { createResult, deleteResult, getAllResults, getResults, updateResult } from '../../services/backendApi'
import { computeGPA, computeGrade, GRADE_POINTS, GRADE_SCALE } from '../../utils/grade'
import { loadBengaliFont, renderBengaliLine } from '../../utils/bengaliText'
import { FAIL_COLOR } from '../../utils/classResultSheet'
import { getMadrasaName } from '../../utils/institution'
import { drawDoubleBorder, fitContain, imageUrlToCoverDataUrl, imageUrlToInkDataUrl, THEME } from '../../utils/pdf'

function StudentResultsPanel({ student }) {
  const { classes, exams, students, settings } = useData()
  const { token } = useAuth()
  const confirm = useConfirm()

  const studentSubjects = useMemo(
    () => classes.find((item) => item.className === student.className)?.subjects ?? [],
    [classes, student.className],
  )
  const classExams = useMemo(
    () =>
      exams
        .filter((exam) => exam.className === student.className)
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
    [exams, student.className],
  )

  const [results, setResults] = useState([])
  const [resultsLoading, setResultsLoading] = useState(true)
  const [resultsError, setResultsError] = useState(null)

  const [examName, setExamName] = useState('')
  const [marksBySubject, setMarksBySubject] = useState({})
  const [editingResultIds, setEditingResultIds] = useState(null)
  const [resultFormError, setResultFormError] = useState(null)
  const [resultSubmitting, setResultSubmitting] = useState(false)

  const [examBusy, setExamBusy] = useState({})
  const [examActionError, setExamActionError] = useState({})

  const [pdfError, setPdfError] = useState(null)
  const [generatingExam, setGeneratingExam] = useState(null)

  const formRef = useRef(null)

  const groupedResults = useMemo(() => {
    const map = new Map()
    results.forEach((result) => {
      if (!map.has(result.examName)) map.set(result.examName, [])
      map.get(result.examName).push(result)
    })
    return Array.from(map.entries()).map(([name, entries]) => {
      const publishedAt = entries.reduce(
        (min, entry) => (entry.createdAt && (!min || entry.createdAt < min) ? entry.createdAt : min),
        null,
      )
      const updatedAt = entries.reduce(
        (max, entry) => (entry.updatedAt && (!max || entry.updatedAt > max) ? entry.updatedAt : max),
        null,
      )
      // Follow the class's subject order; subjects no longer in the class go last.
      const orderOf = (entry) => {
        const index = studentSubjects.findIndex((subject) => subject.name === entry.subject)
        return index === -1 ? Infinity : index
      }
      const ordered = entries.slice().sort((a, b) => orderOf(a) - orderOf(b))
      return { examName: name, entries: ordered, publishedAt, updatedAt }
    })
  }, [results, studentSubjects])

  const examNameOptions = useMemo(() => {
    const names = classExams.map((exam) => exam.name)
    return examName && !names.includes(examName) ? [examName, ...names] : names
  }, [classExams, examName])

  useEffect(() => {
    setResultsLoading(true)
    getResults(student.id, token)
      .then(setResults)
      .catch((error) => setResultsError(error.message))
      .finally(() => setResultsLoading(false))
  }, [student.id, token])

  function handleMarksChange(subjectName, value) {
    setMarksBySubject((prev) => ({ ...prev, [subjectName]: value }))
  }

  function startEditExam(group) {
    const idsBySubject = {}
    const marks = {}
    group.entries.forEach((entry) => {
      idsBySubject[entry.subject] = entry.id
      marks[entry.subject] = entry.marks
    })
    setExamName(group.examName)
    setMarksBySubject(marks)
    setEditingResultIds(idsBySubject)
    setResultFormError(null)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function cancelEdit() {
    setExamName('')
    setMarksBySubject({})
    setEditingResultIds(null)
    setResultFormError(null)
  }

  async function handleSaveResults(event) {
    event.preventDefault()

    if (!examName.trim()) {
      setResultFormError('Select an exam.')
      return
    }

    for (const subject of studentSubjects) {
      const value = marksBySubject[subject.name]
      if (value === undefined || value === '') continue

      const numeric = Number(value)
      if (Number.isNaN(numeric) || numeric < 0) {
        setResultFormError(`Marks for "${subject.name}" cannot be negative.`)
        return
      }
      if (numeric > subject.fullMarks) {
        setResultFormError(`Marks for "${subject.name}" cannot exceed ${subject.fullMarks}.`)
        return
      }
    }

    const idsBySubject = editingResultIds || {}
    const ops = studentSubjects.map((subject) => {
      const rawValue = marksBySubject[subject.name]
      const value = rawValue === undefined || rawValue === '' ? '0' : rawValue
      const grade = computeGrade(value, subject.fullMarks)
      const payload = { examName: examName.trim(), subject: subject.name, marks: value, grade }
      const existingId = idsBySubject[subject.name]
      return existingId
        ? updateResult(existingId, payload, token)
        : createResult({ studentId: student.id, ...payload }, token)
    })

    setResultSubmitting(true)
    setResultFormError(null)
    try {
      await Promise.all(ops)
      const fresh = await getResults(student.id, token)
      setResults(fresh)
      cancelEdit()
    } catch (error) {
      setResultFormError(error.message)
    } finally {
      setResultSubmitting(false)
    }
  }

  async function handleDeleteExam(group) {
    if (!(await confirm(`Delete all results for "${group.examName}"? This cannot be undone.`, { danger: true }))) return

    setExamBusy((prev) => ({ ...prev, [group.examName]: true }))
    setExamActionError((prev) => ({ ...prev, [group.examName]: null }))
    try {
      await Promise.all(group.entries.map((entry) => deleteResult(entry.id, token)))
      setResults((prev) => prev.filter((result) => result.examName !== group.examName))
      if (editingResultIds && examName === group.examName) cancelEdit()
    } catch (error) {
      setExamActionError((prev) => ({ ...prev, [group.examName]: error.message }))
    } finally {
      setExamBusy((prev) => ({ ...prev, [group.examName]: false }))
    }
  }

  async function handleDownloadExamResult(group) {
    setPdfError(null)
    setGeneratingExam(group.examName)
    try {
      const doc = new jsPDF({ unit: 'mm', format: 'a4' })
      const pageWidth = doc.internal.pageSize.getWidth()

      drawDoubleBorder(doc, 14, 14, pageWidth - 28, 38)

      await loadBengaliFont()

      // Header text is kept left of the student photo (which starts at pageWidth - 40) so the two never overlap.
      const headerLeft = 20
      const headerRight = pageWidth - 44
      const headerCenter = (headerLeft + headerRight) / 2
      const headerWidth = headerRight - headerLeft

      doc.setFont('helvetica', 'bold')
      doc.setTextColor(...THEME.green)
      let nameFontSize = 14
      doc.setFontSize(nameFontSize)
      while (nameFontSize > 10 && doc.getTextWidth(getMadrasaName(settings)) > headerWidth) {
        nameFontSize -= 0.5
        doc.setFontSize(nameFontSize)
      }
      const nameLines = doc.splitTextToSize(getMadrasaName(settings), headerWidth)
      doc.text(nameLines, headerCenter, nameLines.length > 1 ? 23 : 26, { align: 'center' })
      doc.setFontSize(12)
      doc.text(`Result Sheet — ${group.examName}`, headerCenter, 34, { align: 'center' })

      try {
        const photoDataUrl = await imageUrlToCoverDataUrl(student.photoUrl, 300, 300)
        doc.addImage(photoDataUrl, 'JPEG', pageWidth - 40, 18, 22, 22)
      } catch {
        // proceed without photo if it can't be fetched
      }

      doc.setFont('helvetica', 'normal')
      doc.setTextColor(...THEME.ink)
      doc.setFontSize(10)
      doc.text(`Name: ${student.name}`, 20, 42)
      doc.text(`Class: ${student.className}    Roll: ${student.roll}`, 20, 47)

      const totalObtained = group.entries.reduce((sum, entry) => sum + Number(entry.marks), 0)
      const totalFullMarks = group.entries.reduce((sum, entry) => {
        const fullMarks = studentSubjects.find((subject) => subject.name === entry.subject)?.fullMarks || 0
        return sum + fullMarks
      }, 0)
      const failed = group.entries.some((entry) => entry.grade === 'F')
      const gpaText = failed ? 'F' : computeGPA(group.entries.map((entry) => entry.grade)).toFixed(2)

      autoTable(doc, {
        startY: 58,
        head: [['Subject', 'Marks Obtained', 'Full Marks', 'Grade']],
        body: group.entries.map((entry) => [
          '', // subject name is drawn as a Bengali image in didDrawCell (jsPDF cannot shape Bengali)
          entry.marks,
          studentSubjects.find((subject) => subject.name === entry.subject)?.fullMarks ?? '-',
          entry.grade,
        ]),
        headStyles: { fillColor: THEME.green, textColor: 255 },
        alternateRowStyles: { fillColor: THEME.paperTint },
        styles: { textColor: THEME.ink, lineColor: THEME.gold, lineWidth: 0.2 },
        didParseCell(data) {
          if (data.section === 'body' && group.entries[data.row.index].grade === 'F') {
            data.cell.styles.fillColor = FAIL_COLOR
          }
        },
        didDrawCell(data) {
          if (data.section !== 'body' || data.column.index !== 0) return
          const image = renderBengaliLine(group.entries[data.row.index].subject, THEME.ink)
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

      let meritText = 'Merit Position: -'
      try {
        const allResults = await getAllResults(token)
        const classmateIds = new Set(
          students.filter((item) => item.className === student.className).map((item) => item.id),
        )
        const totalsByStudent = new Map()
        allResults.forEach((result) => {
          if (result.examName !== group.examName) return
          if (!classmateIds.has(result.studentId)) return
          totalsByStudent.set(result.studentId, (totalsByStudent.get(result.studentId) || 0) + Number(result.marks))
        })
        const ranked = [...totalsByStudent.entries()].sort((a, b) => b[1] - a[1])
        const position = ranked.findIndex(([id]) => id === student.id) + 1
        if (position > 0) meritText = `Merit Position: ${position} of ${ranked.length}`
      } catch {
        // if the class-wide ranking can't be computed, still deliver the rest of the result sheet
      }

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
      // The two from settings have their paper background removed so only the ink is drawn.
      const pageHeight = doc.internal.pageSize.getHeight()
      if (doc.lastAutoTable.finalY > pageHeight - 45) doc.addPage()
      const signLineY = pageHeight - 22
      const signWidth = 50
      const loadSign = (url) => (url ? imageUrlToInkDataUrl(url).catch(() => null) : Promise.resolve(null))
      const [examControllerSign, principalSign] = await Promise.all([
        loadSign(settings?.examControllerSignUrl),
        loadSign(settings?.principalSignUrl),
      ])

      const slots = [
        { label: "Guardian's Signature", x: 20, sign: null },
        { label: 'Exam Controller', x: (pageWidth - signWidth) / 2, sign: examControllerSign },
        { label: 'Principal', x: pageWidth - 20 - signWidth, sign: principalSign },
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

      doc.save(
        `result-${student.name.replace(/\s+/g, '-').toLowerCase()}-${group.examName.replace(/\s+/g, '-').toLowerCase()}.pdf`,
      )
    } catch (error) {
      setPdfError(error.message)
    } finally {
      setGeneratingExam(null)
    }
  }

  return (
    <section className="panel">
      <p className="section-eyebrow">Results</p>
      <h2>Exam Results — {student.name}</h2>

      {studentSubjects.length === 0 && (
        <p className="helper-text">
          No subjects configured for {student.className}. Add them under Manage Classes before entering results.
        </p>
      )}

      {studentSubjects.length > 0 && classExams.length === 0 && (
        <>
          <p className="helper-text">No exams created yet for {student.className}.</p>
          <div className="card-actions">
            <Link className="cta-btn" to="/admin/dashboard/exams">
              Create Exam
            </Link>
          </div>
        </>
      )}

      {studentSubjects.length > 0 && classExams.length > 0 && (
        <form className="admin-form" onSubmit={handleSaveResults} ref={formRef}>
          {editingResultIds && <p className="helper-text">Editing exam: {examName || '(unnamed)'}</p>}

          <select value={examName} onChange={(event) => setExamName(event.target.value)} required>
            <option value="">Select exam...</option>
            {examNameOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <div className="subject-marks-grid">
            {studentSubjects.map((subject) => (
              <label
                className={`subject-marks-field ${editingResultIds?.[subject.name] ? 'is-editing' : ''}`}
                key={subject.name}
              >
                <span>
                  {subject.name} (out of {subject.fullMarks})
                </span>
                <input
                  type="number"
                  min="0"
                  max={subject.fullMarks}
                  placeholder="Marks (blank = 0)"
                  value={marksBySubject[subject.name] ?? ''}
                  onChange={(event) => handleMarksChange(subject.name, event.target.value)}
                />
              </label>
            ))}
          </div>

          {resultFormError && <p className="error-text">{resultFormError}</p>}
          <div className="card-actions">
            <button type="submit" disabled={resultSubmitting}>
              {resultSubmitting ? 'Saving...' : editingResultIds ? 'Save Changes' : 'Save Results'}
            </button>
            {editingResultIds && (
              <button type="button" className="danger-btn" onClick={cancelEdit}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {resultsLoading && <div className="empty-state">Loading results...</div>}
      {resultsError && <p className="error-text">{resultsError}</p>}
      {!resultsLoading && groupedResults.length === 0 && <div className="empty-state">No results recorded yet.</div>}

      {groupedResults.map((group) => (
        <div key={group.examName} className="result-exam-group">
          <h3>{group.examName}</h3>
          <p className="result-exam-meta">
            {group.publishedAt && <span>Published: {new Date(group.publishedAt).toLocaleString()}</span>}
            {group.updatedAt && group.updatedAt !== group.publishedAt && (
              <span>Updated: {new Date(group.updatedAt).toLocaleString()}</span>
            )}
          </p>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Marks</th>
                  <th>Grade</th>
                </tr>
              </thead>
              <tbody>
                {group.entries.map((entry) => {
                  const fullMarks = studentSubjects.find((subject) => subject.name === entry.subject)?.fullMarks
                  return (
                    <tr key={entry.id}>
                      <td>{entry.subject}</td>
                      <td>
                        {entry.marks}
                        {fullMarks ? ` / ${fullMarks}` : ''}
                      </td>
                      <td>{entry.grade}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {examActionError[group.examName] && <p className="error-text">{examActionError[group.examName]}</p>}
          <div className="gallery-manage-actions">
            <button type="button" onClick={() => startEditExam(group)}>
              Edit
            </button>
            <button
              type="button"
              className="danger-btn"
              disabled={Boolean(examBusy[group.examName])}
              onClick={() => handleDeleteExam(group)}
            >
              {examBusy[group.examName] ? 'Deleting...' : 'Delete'}
            </button>
            <button
              type="button"
              disabled={generatingExam === group.examName}
              onClick={() => handleDownloadExamResult(group)}
            >
              {generatingExam === group.examName ? 'Preparing...' : 'Download Result Sheet (PDF)'}
            </button>
          </div>
        </div>
      ))}
      {pdfError && <p className="error-text">{pdfError}</p>}
    </section>
  )
}

export default StudentResultsPanel
