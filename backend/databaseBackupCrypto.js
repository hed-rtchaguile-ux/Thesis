const crypto = require('node:crypto');

const ENCRYPTED_BACKUP_FORMAT = 'wedrings-encrypted-database-backup';

function decodeEncryptionKey(value) {
  if (!isValidDatabaseBackupEncryptionKey(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return Buffer.from(value, 'base64');
}

function isValidDatabaseBackupEncryptionKey(value) {
  return /^[A-Za-z0-9+/]{43}=$/.test(String(value || ''))
    && Buffer.from(value, 'base64').length === 32;
}

function encryptDatabaseBackup(backupText, encryptionKey) {
  const key = decodeEncryptionKey(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(backupText, 'utf8'), cipher.final()]);
  return Buffer.from(JSON.stringify({
    format: ENCRYPTED_BACKUP_FORMAT,
    version: 1,
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }));
}

function decryptDatabaseBackup(encryptedBackup, encryptionKey) {
  const key = decodeEncryptionKey(encryptionKey);
  let envelope;
  try {
    envelope = JSON.parse(encryptedBackup.toString('utf8'));
  } catch {
    throw new Error('The selected file is not a valid encrypted WedRings backup.');
  }

  if (envelope?.format !== ENCRYPTED_BACKUP_FORMAT
    || envelope.version !== 1
    || envelope.algorithm !== 'aes-256-gcm'
    || typeof envelope.iv !== 'string'
    || typeof envelope.authTag !== 'string'
    || typeof envelope.ciphertext !== 'string') {
    throw new Error('The selected file is not a supported encrypted WedRings backup.');
  }

  try {
    const iv = Buffer.from(envelope.iv, 'base64');
    const authTag = Buffer.from(envelope.authTag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      throw new Error('Invalid encrypted backup data.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('The backup could not be decrypted. Check that the correct encryption key is configured and the file is unchanged.');
  }
}

module.exports = {
  ENCRYPTED_BACKUP_FORMAT,
  decryptDatabaseBackup,
  encryptDatabaseBackup,
  isValidDatabaseBackupEncryptionKey,
};
