const assert = require('node:assert/strict');
const test = require('node:test');
const { getPdfDataFromDataUrl } = require('../documentFormats');

test('accepts a base64 PDF data URL', () => {
  const bytes = Buffer.from('%PDF-1.7\nsample');
  const dataUrl = `data:application/pdf;base64,${bytes.toString('base64')}`;
  assert.deepEqual(getPdfDataFromDataUrl(dataUrl), bytes);
});

test('rejects image data URLs and non-PDF content labeled as PDF', () => {
  const imageDataUrl = `data:image/png;base64,${Buffer.from('%PDF-1.7').toString('base64')}`;
  const fakePdfDataUrl = `data:application/pdf;base64,${Buffer.from('not a PDF').toString('base64')}`;
  assert.equal(getPdfDataFromDataUrl(imageDataUrl), null);
  assert.equal(getPdfDataFromDataUrl(fakePdfDataUrl), null);
});

test('rejects invalid base64 and PDF headers beyond the allowed prefix', () => {
  const invalidBase64DataUrl = 'data:application/pdf;base64,%%%bad';
  const lateHeaderDataUrl = `data:application/pdf;base64,${Buffer.concat([
    Buffer.alloc(1025, 0),
    Buffer.from('%PDF-1.7'),
  ]).toString('base64')}`;
  assert.equal(getPdfDataFromDataUrl(invalidBase64DataUrl), null);
  assert.equal(getPdfDataFromDataUrl(lateHeaderDataUrl), null);
});
