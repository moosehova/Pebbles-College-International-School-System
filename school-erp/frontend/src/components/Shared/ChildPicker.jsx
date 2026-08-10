export default function ChildPicker({ children, selectedId, onChange }) {
  if (children.length <= 1) return null
  return (
    <select className="form-control" style={{ maxWidth: 240 }} value={selectedId} onChange={e => onChange(e.target.value)}>
      {children.map(c => (
        <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>
      ))}
    </select>
  )
}
