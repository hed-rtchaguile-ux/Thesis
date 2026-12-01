const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} = require('@aws-sdk/client-s3');
const {
  getDatabaseBackupStorage,
  isDatabaseBackupStorageConfigured,
} = require('../databaseBackupStorage');

function googleDriveEnvironment() {
  return {
    BACKUP_STORAGE_PROVIDER: 'google-drive',
    GOOGLE_DRIVE_CLIENT_ID: 'test-client-id',
    GOOGLE_DRIVE_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_DRIVE_REFRESH_TOKEN: 'test-refresh-token',
  };
}

test('lists encrypted backup files from every app-owned Drive folder page', async () => {
  const listRequests = [];
  const pages = [
    { files: [{ id: 'backup-folder-id', createdTime: '2026-01-01T00:00:00.000Z' }] },
    {
      files: [
        { id: 'backup-file_1', name: 'first.wrbackup', size: '12', createdTime: '2026-01-01T00:00:00.000Z' },
        { id: 'notes-file_1', name: 'readme.txt', size: '3', createdTime: '2026-01-01T00:00:00.000Z' },
      ],
      nextPageToken: 'next-page',
    },
    {
      files: [
        { id: 'backup-file_2', name: 'second.wrbackup', size: '24', createdTime: '2026-01-02T00:00:00.000Z' },
      ],
    },
  ];
  const drive = {
    files: {
      async list(request) {
        listRequests.push(request);
        return { data: pages.shift() };
      },
    },
  };
  const storage = getDatabaseBackupStorage(googleDriveEnvironment(), { googleDriveClient: drive });

  const backups = await storage.listObjects();

  assert.deepEqual(backups.map(({ id, name, size }) => ({ id, name, size })), [
    { id: 'backup-file_2', name: 'second.wrbackup', size: 24 },
    { id: 'backup-file_1', name: 'first.wrbackup', size: 12 },
  ]);
  assert.match(listRequests[0].q, /appProperties has/);
  assert.equal(listRequests[1].q, "'backup-folder-id' in parents and trashed = false");
  assert.equal(listRequests[2].pageToken, 'next-page');
});

test('creates an app-owned folder, then uploads, downloads, and deletes backups', async () => {
  const calls = [];
  const drive = {
    files: {
      async list(request) {
        calls.push({ type: 'list', request });
        return { data: { files: [] } };
      },
      async create(request) {
        if (request.requestBody.mimeType === 'application/vnd.google-apps.folder') {
          calls.push({ type: 'create-folder', request });
          return { data: { id: 'backup-folder-id' } };
        }
        const chunks = [];
        for await (const chunk of request.media.body) chunks.push(chunk);
        calls.push({ type: 'create', request, body: Buffer.concat(chunks).toString() });
        return {
          data: {
            id: 'backup-file_1',
            name: request.requestBody.name,
            size: '9',
            createdTime: '2026-01-01T00:00:00.000Z',
          },
        };
      },
      async get(request, options) {
        calls.push({ type: 'get', request, options });
        if (request.alt === 'media') return { data: Readable.from([Buffer.from('encrypted')]) };
        return { data: { id: request.fileId, name: 'backup.wrbackup' } };
      },
      async delete(request) {
        calls.push({ type: 'delete', request });
      },
    },
  };
  const storage = getDatabaseBackupStorage(googleDriveEnvironment(), { googleDriveClient: drive });
  const uploaded = await storage.putObject('backup.wrbackup', Buffer.from('encrypted'));
  const downloaded = await storage.getObject(uploaded.id);
  const downloadedChunks = [];
  for await (const chunk of downloaded.body) downloadedChunks.push(chunk);
  await storage.deleteObjects([{ id: uploaded.id }]);

  assert.equal(uploaded.id, 'backup-file_1');
  assert.equal(uploaded.size, 9);
  assert.equal(calls[1].request.requestBody.name, 'WedRings Database Backups');
  assert.equal(calls[1].request.requestBody.appProperties.wedringsBackupFolder, 'v1');
  assert.equal(calls[2].body, 'encrypted');
  assert.deepEqual(calls[2].request.requestBody.parents, ['backup-folder-id']);
  assert.equal(Buffer.concat(downloadedChunks).toString(), 'encrypted');
  assert.equal(downloaded.name, 'backup.wrbackup');
  assert.equal(calls[4].request.fileId, 'backup-file_1');
});

test('requires OAuth credentials and accepts only safe Google Drive file IDs', () => {
  assert.equal(isDatabaseBackupStorageConfigured(googleDriveEnvironment()), true);
  assert.equal(isDatabaseBackupStorageConfigured({
    BACKUP_STORAGE_PROVIDER: 'google-drive',
    GOOGLE_DRIVE_CLIENT_ID: 'test-client-id',
  }), false);
  assert.throws(
    () => getDatabaseBackupStorage({ BACKUP_STORAGE_PROVIDER: 'google-drive' }),
    /GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN/,
  );
  const storage = getDatabaseBackupStorage(googleDriveEnvironment(), {
    googleDriveClient: { files: {} },
  });

  assert.equal(storage.isValidBackupId('abc_123-xyz'), true);
  assert.equal(storage.isValidBackupId('../backup.wrbackup'), false);
});

test('preserves S3 backup listing, upload, download, and retention behavior', async () => {
  const commands = [];
  const s3Client = {
    async send(command) {
      commands.push(command);
      if (command instanceof ListObjectsV2Command) {
        return {
          Contents: [{
            Key: 'wedrings/staging/database-backups/backup.wrbackup',
            LastModified: new Date('2026-01-01T00:00:00.000Z'),
            Size: 9,
          }],
        };
      }
      if (command instanceof GetObjectCommand) {
        return { Body: Readable.from([Buffer.from('encrypted')]) };
      }
      if (command instanceof DeleteObjectsCommand) return { Errors: [] };
      return {};
    },
  };
  const storage = getDatabaseBackupStorage({
    BACKUP_STORAGE_PROVIDER: 's3',
    BACKUP_S3_BUCKET: 'staging-backups',
    BACKUP_S3_REGION: 'ap-southeast-1',
    BACKUP_S3_PREFIX: 'wedrings/staging/database-backups',
  }, { s3Client });

  const listed = await storage.listObjects();
  await storage.putObject('backup.wrbackup', Buffer.from('encrypted'));
  const downloaded = await storage.getObject('backup.wrbackup');
  await storage.deleteObjects([{ id: 'backup.wrbackup' }]);

  assert.deepEqual(listed.map(({ id, name, size }) => ({ id, name, size })), [
    { id: 'backup.wrbackup', name: 'backup.wrbackup', size: 9 },
  ]);
  assert.equal(commands[1].input.ServerSideEncryption, 'AES256');
  assert.equal(commands[1].input.Key, 'wedrings/staging/database-backups/backup.wrbackup');
  assert.equal(downloaded.name, 'backup.wrbackup');
  assert.equal(commands[3].input.Delete.Objects[0].Key, 'wedrings/staging/database-backups/backup.wrbackup');
});
