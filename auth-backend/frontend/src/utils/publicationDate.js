// A date of a legal text (its publication, or when an account accepted it),
// in the reader's language: `long` gives "16 de diciembre de 2026".
export function formatPublicationDate(isoDate, locale, dateStyle = 'long') {
  const date = new Date(isoDate);
  if (!isoDate || Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(String(locale).replace('_', '-'), { dateStyle }).format(date);
}
