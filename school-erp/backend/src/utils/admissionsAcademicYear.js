function extractAcademicYearToken(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/(?:19|20|21)\d{2}/);
  return match ? match[0] : null;
}

function findAcademicYearForTarget(years, target) {
  const targetToken = extractAcademicYearToken(target);
  if (!targetToken || !Array.isArray(years)) return null;

  const matches = years
    .filter((year) => extractAcademicYearToken(year.name) === targetToken)
    .sort((a, b) => {
      const currentDifference = Number(Boolean(b.is_current)) - Number(Boolean(a.is_current));
      if (currentDifference !== 0) return currentDifference;
      return new Date(b.start_date || 0).getTime() - new Date(a.start_date || 0).getTime();
    });

  return matches[0] || null;
}

module.exports = { extractAcademicYearToken, findAcademicYearForTarget };
