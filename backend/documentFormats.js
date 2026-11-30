function getPdfDataFromDataUrl(value) {
  const match = typeof value === 'string'
    ? /^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
    : null;
  if (!match) return null;

  const data = Buffer.from(match[1], 'base64');
  if (data.length === 0 || data.toString('base64') !== match[1]) return null;
  const headerOffset = data.indexOf(Buffer.from('%PDF-'));
  if (headerOffset < 0 || headerOffset > 1024) return null;
  return data;
}

module.exports = { getPdfDataFromDataUrl };
