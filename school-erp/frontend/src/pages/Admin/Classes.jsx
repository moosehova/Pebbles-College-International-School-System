import { useState, useEffect } from 'react'
import { X, CheckCircle, Circle, Plus, Pencil, Check } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useConfirm } from '../../context/ConfirmContext'

export default function Classes() {
  const confirm = useConfirm()
  const [academicYears, setAcademicYears] = useState([])
  const [terms, setTerms] = useState([])
  const [gradeLevels, setGradeLevels] = useState([])
  const [subjects, setSubjects] = useState([])
  const [classes, setClasses] = useState([])
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)

  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState('')
  const [yearForm, setYearForm] = useState({
    name: '', start_date: '', end_date: '',
    terms: [1,2,3].map(term_number => ({ term_number, start_date: '', end_date: '' })),
  })
  const [showYearForm, setShowYearForm] = useState(false)
  const [termForm, setTermForm] = useState({ term_number: '', start_date: '', end_date: '', academic_year_id: '' })
  const [editingTermId, setEditingTermId] = useState(null)
  const [showTermForm, setShowTermForm] = useState(false)
  const [gradeForm, setGradeForm] = useState({ name: '', sort_order: '' })
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '', department: '' })
  const [classForm, setClassForm] = useState({ name: '', grade_level_id: '', capacity: 40 })
  const [editingClass, setEditingClass] = useState(null)
  const [editForm, setEditForm] = useState({ name: '', grade_level_id: '', capacity: 40 })

  const currentYear = academicYears.find(y => y.status === 'active' || y.is_current)
  const selectedYear = academicYears.find(y => y.id === selectedAcademicYearId) || currentYear || null
  const selectedYearTerms = terms.filter(t => t.academic_year_id === selectedYear?.id)
    .sort((a,b) => Number(a.term_number)-Number(b.term_number))
  const missingTermNumbers = [1,2,3].filter(n => !selectedYearTerms.some(t => Number(t.term_number)===n))
  const selectedYearCalendarComplete = selectedYearTerms.length===3 && missingTermNumbers.length===0

  const load = async (preferredYearId='') => {
    setLoading(true)
    try {
      const [yearRes,termRes,gradeRes,subjectRes,staffRes] = await Promise.all([
        api.get('/classes/academic-years'),
        api.get('/classes/terms'),
        api.get('/classes/grade-levels'),
        api.get('/classes/subjects'),
        api.get('/staff'),
      ])
      const years=yearRes.data||[]
      setAcademicYears(years)
      setTerms(termRes.data||[])
      setGradeLevels(gradeRes.data||[])
      setSubjects(subjectRes.data||[])
      setStaff(staffRes.data||[])
      const yearId=preferredYearId||selectedAcademicYearId||years.find(y=>y.status==='active'||y.is_current)?.id||years[0]?.id||''
      if(yearId) setSelectedAcademicYearId(yearId)
      const classRes=await api.get('/classes',{params:yearId?{academic_year_id:yearId}:{}})
      setClasses(classRes.data||[])
    } catch(err) {
      toast.error(err.response?.data?.error||'Could not load school calendar')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const handleCreateYear = async (e) => {
    e.preventDefault()
    try {
      const payload={name:yearForm.name,start_date:yearForm.start_date,end_date:yearForm.end_date,terms:yearForm.terms}
      const response=await api.post('/classes/academic-years',payload)
      toast.success('Academic year saved as Planned. The current year remains active.')
      setYearForm({name:'',start_date:'',end_date:'',terms:[1,2,3].map(term_number=>({term_number,start_date:'',end_date:''}))})
      setShowYearForm(false)
      await load(response.data.id)
    } catch(err) { toast.error(err.response?.data?.error||'Failed to create planned academic year') }
  }

  const handleCreateTerm = async (e) => {
    e.preventDefault()
    if(!selectedYear) return toast.error('Select an academic year first')
    try {
      await api.post('/classes/terms',{...termForm,academic_year_id:selectedYear.id})
      toast.success('Term added. Confirm the calendar after all three terms are configured.')
      setTermForm({term_number:'',start_date:'',end_date:'',academic_year_id:''})
      setShowTermForm(false)
      await load(selectedYear.id)
    } catch(err) { toast.error(err.response?.data?.error||'Failed to add term') }
  }

  const handleEditTerm = (term) => {
    setEditingTermId(term.id)
    setTermForm({
      term_number:String(term.term_number),
      start_date:String(term.start_date).slice(0,10),
      end_date:String(term.end_date).slice(0,10),
      academic_year_id:term.academic_year_id,
    })
    setShowTermForm(true)
  }

  const handleSaveTerm = async (e) => {
    e.preventDefault()
    try {
      await api.put(\`/classes/terms/\${editingTermId}\`,termForm)
      toast.success('Term dates updated. Calendar confirmation has been reset.')
      setEditingTermId(null)
      setTermForm({term_number:'',start_date:'',end_date:'',academic_year_id:''})
      setShowTermForm(false)
      await load(selectedYear?.id)
    } catch(err) { toast.error(err.response?.data?.error||'Failed to update term') }
  }

  const handleSetCurrentTerm = async (termId) => {
    try {
      await api.put(\`/classes/terms/\${termId}/set-current\`)
      toast.success('Current term updated')
      await load(selectedYear?.id)
    } catch(err) { toast.error(err.response?.data?.error||'Could not set current term') }
  }

  const handleConfirmCalendar = async () => {
    if(!selectedYear) return
    try {
      await api.put(\`/classes/academic-years/\${selectedYear.id}/confirm-calendar\`)
      toast.success('Three-term calendar confirmed')
      await load(selectedYear.id)
    } catch(err) { toast.error(err.response?.data?.error||'Calendar needs attention') }
  }

  const handleActivateYear = async () => {
    if(!selectedYear) return
    const ok=await confirm({
      title:'Activate academic year?',
      message:\`This activates \${selectedYear.name} and completes the previous academic year. Continue only when the new school year has officially started.\`,
      confirmLabel:'Activate year',
    })
    if(!ok) return
    try {
      await api.put(\`/classes/academic-years/\${selectedYear.id}/activate\`)
      toast.success(\`\${selectedYear.name} is now the active academic year\`)
      await load(selectedYear.id)
    } catch(err) { toast.error(err.response?.data?.error||'Could not activate academic year') }
  }

  const handleAssignFormTeacher = async (classId, formTeacherId) => {
    try {
      await api.put(`/classes/${classId}`, { form_teacher_id: formTeacherId || null })
      toast.success('Form teacher updated')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update form teacher') }
  }

  const handleAddGrade = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/grade-levels', gradeForm)
      toast.success('Grade level added')
      setGradeForm({ name: '', sort_order: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add grade level') }
  }

  const handleAddSubject = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/subjects', subjectForm)
      toast.success('Subject added')
      setSubjectForm({ name: '', code: '', department: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add subject') }
  }

  const handleDeleteSubject = async (id) => {
    try {
      await api.delete(`/classes/subjects/${id}`)
      toast.success('Subject removed')
      load()
    } catch { toast.error('Failed to remove subject') }
  }

  const handleAddClass = async (e) => {
    e.preventDefault()
    if (!selectedYear || selectedYear.status === 'completed') return toast.error('Select a planned or active academic year before adding classes')
    try {
      await api.post('/classes', { ...classForm, academic_year_id: selectedYear.id })
      toast.success('Class created')
      setClassForm({ name: '', grade_level_id: '', capacity: 40 })
      await load(selectedYear.id)
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to create class') }
  }

  const handleDeleteClass = async (id, force = false) => {
    if (!force) {
      const ok = await confirm({ title: 'Delete class?', message: 'This will permanently remove the class. This cannot be undone.', confirmLabel: 'Delete', danger: true })
      if (!ok) return
    }
    try {
      await api.delete(`/classes/${id}${force ? '?force=true' : ''}`)
      toast.success('Class removed')
      load()
    } catch (err) {
      const data = err.response?.data
      if (data?.canForce) {
        const ok = await confirm({
          title: 'Force delete?',
          message: 'This class has no students but still has orphaned records (timetable slots, assessments, etc.). Force delete will remove all those records permanently.',
          confirmLabel: 'Force delete',
          danger: true,
        })
        if (ok) return handleDeleteClass(id, true)
      } else {
        toast.error(data?.error || 'Failed to remove class')
      }
    }
  }

  const startEdit = (c) => {
    setEditingClass(c.id)
    setEditForm({ name: c.name, grade_level_id: c.grade_level_id, capacity: c.capacity })
  }

  const handleEditClass = async (id) => {
    try {
      await api.put(`/classes/${id}`, editForm)
      toast.success('Class updated')
      setEditingClass(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update class') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Classes & Subjects</h1>
        <p className="page-subtitle">Set up your academic year, grade levels, class sections, and subjects</p>
      </div>

      {/* Setup status banner */}
      {(!currentYear || !currentYear.calendar_confirmed || !gradeLevels.length) && (
        <div className="alert alert-info mb-4" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <strong style={{ fontSize: 14 }}>Academic calendar setup</strong>
          <div style={{ fontSize: 13, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <span style={{ color: currentYear ? 'var(--green)' : 'var(--amber)' }}>{currentYear ? \`Active year: \${currentYear.name}\` : 'No active academic year'}</span>
            <span style={{ color: currentYear?.calendar_confirmed ? 'var(--green)' : 'var(--amber)' }}>{currentYear?.calendar_confirmed ? 'Calendar confirmed' : 'Active-year calendar needs completion/confirmation'}</span>
            <span style={{ color: gradeLevels.length ? 'var(--green)' : 'var(--amber)' }}>{gradeLevels.length ? \`\${gradeLevels.length} grade level(s)\` : 'No grade levels'}</span>
          </div>
        </div>
      )}

      {/* Academic Years */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Academic Years</span>
          <button className="btn btn-primary btn-sm" onClick={() => setShowYearForm(v => !v)}>
            <Plus size={14} strokeWidth={2.5} /> New Year
          </button>
        </div>
        <div className="card-body">
          {showYearForm && (
            <form onSubmit={handleCreateYear} style={{ background:'var(--bg)',borderRadius:8,padding:16,marginBottom:16,border:'1px solid var(--border)' }}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Year Name *</label>
                  <input className="form-control" placeholder="e.g. 2028" required value={yearForm.name} onChange={e=>setYearForm({...yearForm,name:e.target.value})}/>
                </div>
                <div className="form-group">
                  <label className="form-label">Academic Year Opens *</label>
                  <input className="form-control" type="date" required value={yearForm.start_date} onChange={e=>setYearForm({...yearForm,start_date:e.target.value})}/>
                </div>
                <div className="form-group">
                  <label className="form-label">Academic Year Closes *</label>
                  <input className="form-control" type="date" required value={yearForm.end_date} onChange={e=>setYearForm({...yearForm,end_date:e.target.value})}/>
                </div>
              </div>
              <div style={{fontWeight:600,fontSize:13,margin:'12px 0 8px'}}>Three-term calendar</div>
              {yearForm.terms.map(term=>(
                <div key={term.term_number} className="form-row" style={{alignItems:'end'}}>
                  <div className="form-group" style={{maxWidth:100}}>
                    <label className="form-label">Term</label>
                    <input className="form-control" readOnly value={term.term_number}/>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Opening date *</label>
                    <input className="form-control" type="date" required value={term.start_date} onChange={e=>setYearForm({...yearForm,terms:yearForm.terms.map(t=>t.term_number===term.term_number?{...t,start_date:e.target.value}:t)})}/>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Closing date *</label>
                    <input className="form-control" type="date" required value={term.end_date} onChange={e=>setYearForm({...yearForm,terms:yearForm.terms.map(t=>t.term_number===term.term_number?{...t,end_date:e.target.value}:t)})}/>
                  </div>
                </div>
              ))}
              <p style={{fontSize:12,color:'var(--muted)',marginBottom:12}}>A new academic year is saved as Planned. Confirm dates only after school management approves them. Creating a year never deactivates the current year.</p>
              <div style={{display:'flex',gap:8}}>
                <button type="submit" className="btn btn-primary btn-sm">Create Planned Academic Year</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={()=>setShowYearForm(false)}>Cancel</button>
              </div>
            </form>
          )}
          {academicYears.length===0 ? <p className="text-muted text-sm">No academic years yet.</p> : (
            <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
              {academicYears.map(y=>(
                <button key={y.id} type="button" onClick={()=>{
                  setSelectedAcademicYearId(y.id)
                  api.get('/classes',{params:{academic_year_id:y.id}}).then(r=>setClasses(r.data)).catch(()=>setClasses([]))
                }} style={{display:'inline-flex',alignItems:'center',gap:6,padding:'7px 12px',borderRadius:20,background:y.id===selectedYear?.id?'var(--blue)':'var(--bg)',border:'1px solid var(--border)',fontSize:13,fontWeight:600,color:y.id===selectedYear?.id?'#fff':'var(--ink)',cursor:'pointer'}}>
                  {y.status==='active'?<CheckCircle size={14}/>:<Circle size={14}/>}
                  {y.name}
                  <span style={{fontSize:10,opacity:.8,fontWeight:400}}>{y.status|| (y.is_current?'active':'planned')}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

            {/* Terms */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Term Management</span>
          {selectedYear && selectedYear.status!=='completed' && (
            <button className="btn btn-primary btn-sm" onClick={()=>{
              setEditingTermId(null)
              setTermForm({term_number:String(missingTermNumbers[0]||''),start_date:'',end_date:'',academic_year_id:selectedYear.id})
              setShowTermForm(v=>!v)
            }}>
              <Plus size={14} strokeWidth={2.5}/> Add Missing Term
            </button>
          )}
        </div>
        <div className="card-body">
          <div className="flex gap-2" style={{alignItems:'center',flexWrap:'wrap',marginBottom:14}}>
            <label className="form-label" style={{margin:0}}>Academic year</label>
            <select className="form-control" style={{maxWidth:220}} value={selectedYear?.id||''} onChange={e=>{
              setSelectedAcademicYearId(e.target.value)
              api.get('/classes',{params:{academic_year_id:e.target.value}}).then(r=>setClasses(r.data)).catch(()=>setClasses([]))
            }}>
              {academicYears.map(y=><option key={y.id} value={y.id}>{y.name} · {y.status|| (y.is_current?'Active':'Planned')}</option>)}
            </select>
            <span className={selectedYear?.calendar_confirmed?'badge badge-green':'badge badge-amber'}>{selectedYear?.calendar_confirmed?'Dates confirmed':'Draft / needs confirmation'}</span>
            <span className="text-muted text-sm">{selectedYearTerms.length}/3 terms configured</span>
          </div>

          {showTermForm && (
            <form onSubmit={editingTermId?handleSaveTerm:handleCreateTerm} style={{background:'var(--bg)',borderRadius:8,padding:16,marginBottom:16,border:'1px solid var(--border)'}}>
              <div className="form-row">
                <div className="form-group" style={{maxWidth:140}}>
                  <label className="form-label">Term Number *</label>
                  <select className="form-control" required value={termForm.term_number} onChange={e=>setTermForm({...termForm,term_number:e.target.value})}>
                    <option value="">Select term</option>
                    {[1,2,3].filter(n=>editingTermId||missingTermNumbers.includes(n)).map(n=><option key={n} value={n}>Term {n}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Opening Date *</label>
                  <input className="form-control" type="date" required value={termForm.start_date} onChange={e=>setTermForm({...termForm,start_date:e.target.value})}/>
                </div>
                <div className="form-group">
                  <label className="form-label">Closing Date *</label>
                  <input className="form-control" type="date" required value={termForm.end_date} onChange={e=>setTermForm({...termForm,end_date:e.target.value})}/>
                </div>
              </div>
              <div style={{display:'flex',gap:8}}>
                <button type="submit" className="btn btn-primary btn-sm">{editingTermId?'Save Term Dates':'Add Term'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={()=>{setShowTermForm(false);setEditingTermId(null)}}>Cancel</button>
              </div>
            </form>
          )}

          {!selectedYear ? <p className="text-muted text-sm">Create an academic year to configure its terms.</p> : [1,2,3].map(number=>{
            const term=selectedYearTerms.find(t=>Number(t.term_number)===number)
            return <div key={number} style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',padding:'12px 0',borderBottom:number<3?'1px solid var(--border)':'none',flexWrap:'wrap'}}>
              <div>
                <div style={{fontWeight:600,fontSize:13}}>Term {number}</div>
                {term?<div style={{fontSize:12,color:'var(--muted)',marginTop:4}}>
                  {String(term.start_date).slice(0,10)} to {String(term.end_date).slice(0,10)}
                  {term.is_current&&<span className="badge badge-green" style={{marginLeft:8}}>Current</span>}
                </div>:<div style={{fontSize:12,color:'var(--amber)',marginTop:4}}>Not configured</div>}
              </div>
              {term&&selectedYear.status!=='completed'&&<button className="btn btn-ghost btn-sm" onClick={()=>handleEditTerm(term)}><Pencil size={12}/> Edit dates</button>}
              {term&&selectedYear.status==='active'&&!term.is_current&&<button className="btn btn-ghost btn-sm" onClick={()=>handleSetCurrentTerm(term.id)}>Set current</button>}
            </div>
          })}

          {selectedYear&&<div style={{marginTop:16,paddingTop:14,borderTop:'1px solid var(--border)',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
            {!selectedYear.calendar_confirmed&&<button className="btn btn-primary btn-sm" disabled={!selectedYearCalendarComplete} onClick={handleConfirmCalendar}>Confirm all three dates</button>}
            {selectedYear.calendar_confirmed&&selectedYear.status==='planned'&&<span className="text-muted text-sm">Dates confirmed. Year remains Planned until its opening date.</span>}
            {selectedYear.status==='planned'&&<button className="btn btn-primary btn-sm" disabled={!selectedYear.calendar_confirmed} onClick={handleActivateYear}>Activate academic year</button>}
            {selectedYear.status==='active'&&<span className="badge badge-green">Active academic year</span>}
            {selectedYear.status==='completed'&&<span className="badge badge-gray">Completed · read-only</span>}
          </div>}
        </div>
      </div>

            <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Grade Levels</span></div>
          <div className="card-body">
            <form onSubmit={handleAddGrade} className="flex gap-2 mb-4">
              <input className="form-control" style={{ flex: 1, minWidth: 0 }} placeholder="e.g. Year 1" required value={gradeForm.name} onChange={e => setGradeForm({ ...gradeForm, name: e.target.value })} />
              <input className="form-control" type="number" placeholder="Order" style={{ maxWidth: 90 }} value={gradeForm.sort_order} onChange={e => setGradeForm({ ...gradeForm, sort_order: e.target.value })} />
              <button className="btn btn-primary btn-sm" type="submit">Add</button>
            </form>
            {gradeLevels.length === 0 ? (
              <p className="text-muted text-sm">No grade levels yet</p>
            ) : (
              <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                {gradeLevels.map(g => <span key={g.id} className="badge badge-blue">{g.name}</span>)}
              </div>
            )}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Subjects</span></div>
          <div className="card-body">
            <form onSubmit={handleAddSubject} className="flex gap-2 mb-4">
              <input className="form-control" style={{ flex: 1, minWidth: 0 }} placeholder="Subject name" required value={subjectForm.name} onChange={e => setSubjectForm({ ...subjectForm, name: e.target.value })} />
              <input className="form-control" placeholder="Code" style={{ maxWidth: 90 }} value={subjectForm.code} onChange={e => setSubjectForm({ ...subjectForm, code: e.target.value })} />
              <button className="btn btn-primary btn-sm" type="submit">Add</button>
            </form>
            {subjects.length === 0 ? (
              <p className="text-muted text-sm">No subjects yet</p>
            ) : (
              <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                {subjects.map(s => (
                  <span key={s.id} className="badge badge-purple" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {s.name}{s.code ? ` (${s.code})` : ''}
                    <button onClick={() => handleDeleteSubject(s.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, display: 'flex' }}><X size={12} strokeWidth={2.5} /></button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">New Class Section</span><span className="badge badge-blue">{selectedYear?.name || "No year selected"}</span></div>
        <div className="card-body">
          {!selectedYear && (
            <p className="text-muted text-sm mb-4" style={{ color: 'var(--amber)' }}>⚠️ Create an academic year above before adding classes.</p>
          )}
          <form onSubmit={handleAddClass}>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Grade Level *</label>
                <select className="form-control" required value={classForm.grade_level_id} onChange={e => setClassForm({ ...classForm, grade_level_id: e.target.value })}>
                  <option value="">Select grade level</option>
                  {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
              <div className="form-group"><label className="form-label">Section Name *</label><input className="form-control" placeholder="e.g. Year 1A" required value={classForm.name} onChange={e => setClassForm({ ...classForm, name: e.target.value })} /></div>
              <div className="form-group" style={{ maxWidth: 120 }}>
                <label className="form-label">Capacity</label>
                <input className="form-control" type="number" min={1} value={classForm.capacity} onChange={e => setClassForm({ ...classForm, capacity: e.target.value })} />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={!selectedYear || selectedYear.status === 'completed'}>Create class</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Classes</span>
          {selectedYear && <span className="badge badge-blue" style={{ fontSize: 11 }}>{selectedYear.name}</span>}
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 500 }}>
            <thead><tr><th>Section</th><th>Grade</th><th>Enrolled</th><th>Capacity</th><th>Form Teacher</th><th></th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : classes.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No class sections created for this academic year yet</td></tr>
              ) : classes.map(c => {
                const isEditing = editingClass === c.id
                return (
                  <tr key={c.id} style={{ background: isEditing ? 'var(--blue-l)' : undefined }}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                      {isEditing
                        ? <input className="form-control" style={{ fontSize: 13 }} value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} />
                        : c.name}
                    </td>
                    <td>
                      {isEditing
                        ? <select className="form-control" style={{ fontSize: 13 }} value={editForm.grade_level_id} onChange={e => setEditForm({ ...editForm, grade_level_id: e.target.value })}>
                            {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        : c.grade_name}
                    </td>
                    <td>{c.enrolled}</td>
                    <td>
                      {isEditing
                        ? <input className="form-control" type="number" min={1} style={{ maxWidth: 90, fontSize: 13 }} value={editForm.capacity} onChange={e => setEditForm({ ...editForm, capacity: e.target.value })} />
                        : c.capacity}
                    </td>
                    <td>
                      <select className="form-control" style={{ minWidth: 160, fontSize: 12 }} value={c.form_teacher_id || ''} onChange={e => handleAssignFormTeacher(c.id, e.target.value)}>
                        <option value="">— Unassigned —</option>
                        {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>)}
                      </select>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {isEditing ? (
                          <>
                            <button className="btn btn-primary btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => handleEditClass(c.id)}>
                              <Check size={13} strokeWidth={2.5} /> Save
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setEditingClass(null)}>Cancel</button>
                          </>
                        ) : (
                          <>
                            <button className="btn btn-ghost btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => startEdit(c)}>
                              <Pencil size={12} strokeWidth={2} /> Edit
                            </button>
                            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => handleDeleteClass(c.id)}>Delete</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
