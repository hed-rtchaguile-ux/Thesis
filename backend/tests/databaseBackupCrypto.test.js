const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  decryptDatabaseBackup,
  encryptDatabaseBackup,
  isValidDatabaseBackupEncryptionKey,
} = require('../databaseBackupCrypto');

const encryptionKey = crypto.randomBytes(32).toString('base64');

test('encrypts and decrypts a backup using the configured 32-byte key', () => {
  const backup = JSON.stringify({ applicants: [{ name: 'Test Applicant' }] });
  const encrypted = encryptDatabaseBackup(backup, encryptionKey);

  assert.notEqual(encrypted.toString('utf8'), backup);
  assert.equal(decryptDatabaseBackup(encrypted, encryptionKey), backup);
});

test('rejects invalid keys and modified encrypted backup data', () => {
  const encrypted = encryptDatabaseBackup('database backup', encryptionKey);
  const envelope = JSON.parse(encrypted.toString('utf8'));
  envelope.ciphertext = `${envelope.ciphertext.slice(0, -4)}AAAA`;

  assert.equal(isValidDatabaseBackupEncryptionKey('not-a-key'), false);
  assert.throws(() => encryptDatabaseBackup('data', 'not-a-key'), /32-byte key/);
  assert.throws(
    () => decryptDatabaseBackup(Buffer.from(JSON.stringify(envelope)), encryptionKey),
    /could not be decrypted/,
  );
  assert.throws(
    () => decryptDatabaseBackup(encrypted, crypto.randomBytes(32).toString('base64')),
    /could not be decrypted/,
  );
});
