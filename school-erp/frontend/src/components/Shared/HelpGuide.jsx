import { useState } from 'react'
import {
  HelpCircle, X, Users, CheckSquare, Award, CreditCard,
  BarChart3, UserCog, Bus, BookOpen, Bell, Calendar,
  CalendarClock, BookMarked, Wallet, Receipt,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'

const GUIDES = {
  admin: {
    welcome: 'Your complete school management hub — students, staff, finance, and more.',
    sections: [
      { icon: Users,        color: '#1C4ED8', title: 'Students',        tip: 'Enrol students, view profiles, manage records and track academic progress.' },
      { icon: CheckSquare,  color: '#059669', title: 'Attendance',       tip: 'Take daily class attendance or review historical attendance reports.' },
      { icon: Award,        color: '#D97706', title: 'Grades',           tip: 'Enter assessment scores and term results. Use Promotions to advance year groups.' },
      { icon: CreditCard,   color: '#DC2626', title: 'Fee Management',   tip: 'Record payments, issue statements, and track outstanding balances.' },
      { icon: UserCog,      color: '#7C3AED', title: 'Staff & HR',       tip: 'Manage staff, payroll, leave requests, and conduct records all in one place.' },
      { icon: BarChart3,    color: '#0891B2', title: 'Reports',          tip: 'Generate detailed reports on attendance, academics, fees, admissions, and more.' },
      { icon: Calendar,     color: '#059669', title: 'Calendar',         tip: 'Add school events, holidays, exams, and meetings visible to all portals.' },
      { icon: Bell,         color: '#D97706', title: 'Notices',          tip: 'Publish school-wide announcements visible to parents, students, and staff.' },
    ],
    nav: 'Use the sidebar to jump between modules. On mobile, tap the bottom tabs or More to reach all sections.',
  },
  teacher: {
    welcome: 'Your teaching portal — everything you need to manage your classroom.',
    sections: [
      { icon: Users,        color: '#1C4ED8', title: 'My Students',      tip: 'View all students in your classes, with attendance history and grades.' },
      { icon: CheckSquare,  color: '#059669', title: 'Mark Attendance',  tip: 'Take a daily roll call. Select the class and date, then mark Present / Absent / Late.' },
      { icon: Award,        color: '#D97706', title: 'Enter Grades',     tip: 'Submit assessment scores for your students by subject and term.' },
      { icon: BookMarked,   color: '#7C3AED', title: 'Homework',         tip: 'Set homework tasks with due dates and track which students have submitted.' },
      { icon: CalendarClock,color: '#DC2626', title: 'My Leave',         tip: 'Apply for leave and view the status of your leave requests.' },
    ],
    nav: 'Use the sidebar on desktop or the bottom tab bar on mobile to switch between features.',
  },
  parent: {
    welcome: 'Stay connected with your child\'s school journey — all in one place.',
    sections: [
      { icon: CheckSquare,  color: '#059669', title: 'Attendance',       tip: 'See your child\'s daily attendance record and get an overview of presence this term.' },
      { icon: Award,        color: '#D97706', title: 'Grades',           tip: 'View assessment results, term scores, and academic performance summaries.' },
      { icon: CreditCard,   color: '#DC2626', title: 'Fees',             tip: 'Check current fee balance and payment history. Pay fees securely online.' },
      { icon: Bell,         color: '#7C3AED', title: 'Notices',          tip: 'Read the latest school announcements and important communications.' },
      { icon: Bus,          color: '#0891B2', title: 'Transport',        tip: 'View your child\'s assigned transport route and estimated pick-up times.' },
    ],
    nav: 'Tap the icons at the bottom of the screen to navigate between sections.',
  },
  student: {
    welcome: 'Everything you need for school, all in one place.',
    sections: [
      { icon: Award,        color: '#D97706', title: 'My Grades',        tip: 'See your assessment scores and term results by subject.' },
      { icon: CheckSquare,  color: '#059669', title: 'Attendance',       tip: 'View your attendance record and see how many sessions you\'ve attended.' },
      { icon: Calendar,     color: '#1C4ED8', title: 'Timetable',        tip: 'Check your daily class schedule and know which lesson is next.' },
      { icon: BookOpen,     color: '#7C3AED', title: 'Homework',         tip: 'See tasks set by your teachers and check due dates.' },
      { icon: Bell,         color: '#DC2626', title: 'Notices',          tip: 'Read school announcements and messages from the office.' },
    ],
    nav: 'Use the bottom tabs to move between sections on your phone.',
  },
  finance: {
    welcome: 'The finance portal — manage school accounts and reporting.',
    sections: [
      { icon: CreditCard,   color: '#DC2626', title: 'Fee Management',   tip: 'Record fee payments, generate statements, and track outstanding balances.' },
      { icon: Wallet,       color: '#7C3AED', title: 'Payroll',          tip: 'Process monthly payroll, record deductions, and generate payslips.' },
      { icon: Receipt,      color: '#D97706', title: 'Expenses',         tip: 'Record and categorise school expenditure for reporting.' },
      { icon: BarChart3,    color: '#0891B2', title: 'Reports',          tip: 'Generate financial summaries, income and expenditure, and fee collection reports.' },
    ],
    nav: 'Use the sidebar to navigate between finance modules.',
  },
  driver: {
    welcome: 'Your transport dashboard — manage your route and passengers.',
    sections: [
      { icon: Bus,          color: '#0891B2', title: 'Dashboard',        tip: 'View your assigned route, today\'s passenger list, and stop schedule.' },
      { icon: CheckSquare,  color: '#059669', title: 'Check-in',         tip: 'Mark students as boarded when they get on the bus.' },
    ],
    nav: 'Everything you need is on the main dashboard screen.',
  },
}

const TIP_CARD = ({ icon: Icon, color, title, tip }) => (
  <div style={{
    border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px',
    display: 'flex', gap: 12, alignItems: 'flex-start',
    transition: 'border-color .15s, box-shadow .15s',
  }}
    onMouseEnter={e => { e.currentTarget.style.borderColor = color; e.currentTarget.style.boxShadow = `0 3px 12px ${color}18`; }}
    onMouseLeave={e => { e.currentTarget.style.borderColor = '#E2E8F0'; e.currentTarget.style.boxShadow = 'none'; }}
  >
    <div style={{ width: 34, height: 34, borderRadius: 9, background: color + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <Icon size={16} strokeWidth={2} style={{ color }} />
    </div>
    <div>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#0F172A', marginBottom: 3 }}>{title}</div>
      <div style={{ fontSize: 12, color: '#64748B', lineHeight: 1.55 }}>{tip}</div>
    </div>
  </div>
)

export default function HelpGuide() {
  const [open, setOpen] = useState(false)
  const { user } = useAuth()

  const portal = user?.base_portal || user?.role || 'admin'
  const guide = GUIDES[portal] || GUIDES.admin

  return (
    <>
      <button
        className="help-fab"
        onClick={() => setOpen(true)}
        aria-label="Open help guide"
        style={{
          width: 40, height: 40, borderRadius: '50%',
          background: '#1C4ED8', color: '#fff', border: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', boxShadow: '0 4px 16px rgba(28,78,216,.4)',
          transition: 'transform .15s, box-shadow .15s',
        }}
        onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.1)'; e.currentTarget.style.boxShadow = '0 6px 22px rgba(28,78,216,.5)'; }}
        onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.boxShadow = '0 4px 16px rgba(28,78,216,.4)'; }}
      >
        <HelpCircle size={18} strokeWidth={2} />
      </button>

      {open && (
        <div
          className="help-guide-overlay"
          style={{
            position: 'fixed', inset: 0, zIndex: 200,
            background: 'rgba(15,23,42,.5)', backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 20, animation: 'fadeUp .2s ease both',
          }}
          onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}
        >
          <div className="help-guide-modal" style={{
            background: '#fff', borderRadius: 16, width: '100%', maxWidth: 580,
            maxHeight: '88vh', overflowY: 'auto',
            boxShadow: '0 24px 64px rgba(15,23,42,.22)',
            animation: 'popIn .22s ease both',
          }}>
            {/* Header */}
            <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <HelpCircle size={14} strokeWidth={2} style={{ color: '#1C4ED8' }} />
                  </div>
                  <span style={{ fontSize: 16, fontWeight: 700, color: '#0F172A' }}>Getting Started</span>
                </div>
                <div style={{ fontSize: 13, color: '#64748B', marginLeft: 36 }}>{guide.welcome}</div>
              </div>
              <button
                onClick={() => setOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: 6, flexShrink: 0, borderRadius: 8, transition: 'background .15s' }}
                onMouseEnter={e => { e.currentTarget.style.background = '#F1F5F9'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'none'; }}
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>

            {/* Feature cards */}
            <div style={{ padding: '18px 24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: '#94A3B8' }}>Key Features</span>
                <div style={{ flex: 1, height: 1, background: '#E2E8F0' }} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
                {guide.sections.map(s => <TIP_CARD key={s.title} {...s} />)}
              </div>

              {/* Navigation tip */}
              <div style={{ marginTop: 18, background: '#EFF6FF', borderRadius: 10, padding: '12px 16px', border: '1px solid #BFDBFE' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#1e40af', marginBottom: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>💡</span> Navigation tip
                </div>
                <div style={{ fontSize: 12, color: '#1e40af', lineHeight: 1.6 }}>{guide.nav}</div>
              </div>

              <button
                onClick={() => setOpen(false)}
                style={{
                  marginTop: 18, width: '100%', padding: '9px 0',
                  background: '#1C4ED8', color: '#fff', border: 'none',
                  borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
                  transition: 'opacity .15s',
                }}
                onMouseEnter={e => { e.currentTarget.style.opacity = '.88'; }}
                onMouseLeave={e => { e.currentTarget.style.opacity = '1'; }}
              >
                Got it, let's go!
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
