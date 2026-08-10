# Pebbles College International School — ERP

Built by **Purple Worth Studios** for Pebbles College International School.

## Stack
- **Backend** — Node.js, Express, PostgreSQL
- **Frontend** — React 18, Vite, React Router
- **Auth** — JWT tokens, bcryptjs
- **Zambia-specific** — NAPSA 5%, PAYE bands, ZMW currency, MTN MoMo

---

## Quick Setup

### 1. Database (PostgreSQL required)
```bash
psql -U postgres -c "CREATE DATABASE school_erp;"
psql -U postgres school_erp < backend/schema.sql
```

### 2. Backend
```bash
cd backend
cp .env.example .env
# Edit .env — set DATABASE_URL and JWT_SECRET
npm install
npm run dev
# Runs on http://localhost:5000
```

### 3. Frontend
```bash
cd frontend
npm install
npm run dev
# Opens on http://localhost:5173
```

---

## Login Credentials
| Email | Password | Role |
|-------|----------|------|
| `admin@pebblescollege.edu.zm` | `Admin@1234` | Admin |

---

## Portals
| Portal | URL | Description |
|--------|-----|-------------|
| Admin | `/admin` | Full school management |
| Teacher | `/teacher` | Attendance + grades |
| Parent | `/parent` | Child monitoring + fees |
| Student | `/student` | Results + homework |

---

## .env Template
```
PORT=5000
DATABASE_URL=postgresql://postgres:yourpassword@localhost:5432/school_erp
JWT_SECRET=change_this_to_a_long_random_string
JWT_EXPIRES_IN=7d
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
```

---

## API Routes

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/login` | Login |
| GET | `/api/dashboard/admin` | Admin stats |
| GET | `/api/students` | List students |
| POST | `/api/students` | Enrol student |
| GET | `/api/attendance/daily-report` | Daily report |
| POST | `/api/attendance/bulk` | Mark attendance |
| GET | `/api/fees/summary` | Fee summary |
| POST | `/api/fees/payment` | Record payment |
| POST | `/api/payroll/generate` | Generate payroll |
| GET | `/api/grades/student/:id` | Student report card |

---

## Zambia Payroll Logic
- **NAPSA**: 5% employee + 5% employer, capped at K 1,221.80/month
- **PAYE bands**:
  - Up to K 4,800 → 0%
  - K 4,801–9,200 → 20%
  - K 9,201–13,700 → 30%
  - Above K 13,700 → 37.5%
