import { useEffect, useMemo, useState } from 'react'
import jsPDF from 'jspdf'
import { useAuth } from '../../context/AuthContext'
import { useData } from '../../context/DataContext'
import { getAllResults } from '../../services/backendApi'
import { loadBengaliFont } from '../../utils/bengaliText'
import {
  drawStudentResultSheet,
  getMeritText,
  loadResultSheetAssets,
  loadResultSheetPhoto,
} from '../../utils/studentResultSheet'

function AdminBulkResultSheetsPage() {
  const { token } = useAuth()
  const { students, classes, settings, backendError } = useData()

  const [className, setClassName] = useState('')
  const [examName, setExamName] = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(null)

  useEffect(() => {
    getAllResults(token)
      .then(setResults)
      .catch((loadError) => setError(loadError.message))
      .finally(() => setLoading(false))
  }, [token])

  const classStudents = useMemo(
    () =>
      students
        .filter((student) => student.className === className)
        .sort((a, b) => Number(a.roll) - Number(b.roll) || String(a.roll).localeCompare(String(b.roll))),
    [students, className],
  )
  const subjects = useMemo(() => classes.find((item) => item.className === className)?.subjects ?? [], [classes, className])

  const examNames = useMemo(() => {
    const ids = new Set(classStudents.map((student) => student.id))
    return [...new Set(results.filter((result) => ids.has(result.studentId)).map((result) => result.examName))]
  }, [classStudents, results])

  // Only students who have results for the chosen exam get a sheet.
  const studentsWithResults = useMemo(() => {
    if (!examName) return []
    return classStudents.filter((student) =>
      results.some((result) => result.studentId === student.id && result.examName === examName),
    )
  }, [classStudents, results, examName])

  function handleClassChange(value) {
    setClassName(value)
    setExamName('')
  }

  async function handleGenerate() {
    setError(null)
    setGenerating(true)
    try {
      await loadBengaliFont()
      const doc = new jsPDF({ unit: 'mm', format: 'a4' })
      const assets = await loadResultSheetAssets(settings)

      for (let index = 0; index < studentsWithResults.length; index += 1) {
        const student = studentsWithResults[index]
        setProgress(`Rendering ${index + 1} of ${studentsWithResults.length}...`)
        if (index > 0) doc.addPage()

        drawStudentResultSheet(doc, {
          student,
          entries: results.filter((result) => result.studentId === student.id && result.examName === examName),
          examName,
          subjects,
          settings,
          assets,
          photoDataUrl: await loadResultSheetPhoto(student),
          meritText: getMeritText({ student, students, results, examName }),
        })
      }

      doc.save(`result-sheets-${className}-${examName}`.replace(/\s+/g, '-').toLowerCase() + '.pdf')
    } catch (generateError) {
      setError(generateError.message)
    } finally {
      setGenerating(false)
      setProgress(null)
    }
  }

  return (
    <section className="panel">
      <p className="section-eyebrow">Result Management</p>
      <h2>Bulk Result Sheets</h2>
      <p className="helper-text">
        Download every student's individual result sheet for a class in one PDF — one page per student. For a single
        student, use the Download Result Sheet option on that student's profile page.
      </p>

      {backendError && <p className="error-text">Could not reach the data server: {backendError}</p>}
      {error && <p className="error-text">{error}</p>}

      <div className="finance-filter-row">
        <label htmlFor="bulk-result-class">Class:</label>
        <select id="bulk-result-class" value={className} onChange={(event) => handleClassChange(event.target.value)}>
          <option value="">Choose a class...</option>
          {classes.map((classItem) => (
            <option key={classItem.className} value={classItem.className}>
              {classItem.className}
            </option>
          ))}
        </select>

        <label htmlFor="bulk-result-exam">Exam:</label>
        <select
          id="bulk-result-exam"
          value={examName}
          onChange={(event) => setExamName(event.target.value)}
          disabled={!className}
        >
          <option value="">Choose an exam...</option>
          {examNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {loading && <p className="helper-text">Loading results...</p>}
      {className && !loading && examNames.length === 0 && (
        <div className="empty-state">No results have been entered for {className} yet.</div>
      )}

      {examName && (
        <>
          <p className="helper-text">
            {studentsWithResults.length} of {classStudents.length} student(s) in {className} have results for {examName}.
          </p>
          {progress && <p className="helper-text">{progress}</p>}
          <div className="card-actions">
            <button
              type="button"
              className="cta-btn"
              disabled={generating || studentsWithResults.length === 0}
              onClick={handleGenerate}
            >
              {generating ? 'Generating...' : `Download Result Sheets for ${className} (PDF)`}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export default AdminBulkResultSheetsPage
