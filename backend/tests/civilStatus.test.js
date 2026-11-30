const assert = require('node:assert/strict');
const test = require('node:test');
const { getAllowedCivilStatuses } = require('../civilStatus');

test('naturalized Filipino and dual citizen applicants use Filipino civil-status rules', () => {
  const expectedStatuses = ['Single', 'Widowed', 'Annulled'];
  assert.deepEqual(getAllowedCivilStatuses('Naturalized Filipino'), expectedStatuses);
  assert.deepEqual(getAllowedCivilStatuses('Dual Citizen'), expectedStatuses);
});

test('foreign citizens may select Divorced', () => {
  assert.deepEqual(
    getAllowedCivilStatuses('American'),
    ['Single', 'Widowed', 'Annulled', 'Divorced'],
  );
});
