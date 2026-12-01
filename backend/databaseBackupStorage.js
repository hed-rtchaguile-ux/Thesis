const {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const { google } = require('googleapis');
const { Readable } = require('node:stream');

const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let cachedS3Client;
let cachedGoogleDriveClient;

function configurationError(message) {
  const error = new Error(message);
  error.code = 'BACKUP_STORAGE_NOT_CONFIGURED';
  return error;
}

function getProvider(env) {
  return String(env.BACKUP_STORAGE_PROVIDER || 's3').trim().toLowerCase();
}

function parseGoogleDriveServiceAccount(env) {
  const serializedAccount = String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!serializedAccount) {
    throw configurationError('Configure GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON for Google Drive backups.');
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(serializedAccount);
  } catch {
    throw configurationError('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');
  }
  if (!serviceAccount
    || typeof serviceAccount !== 'object'
    || Array.isArray(serviceAccount)
    || typeof serviceAccount.client_email !== 'string'
    || typeof serviceAccount.private_key !== 'string') {
    throw configurationError('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON must include client_email and private_key.');
  }
  return serviceAccount;
}

function isDatabaseBackupStorageConfigured(env = process.env) {
  const provider = getProvider(env);
  if (provider === 's3') {
    const bucket = String(env.BACKUP_S3_BUCKET || '').trim();
    const region = String(env.BACKUP_S3_REGION || env.AWS_REGION || env.AWS_DEFAULT_REGION || '').trim();
    const accessKeyId = String(env.BACKUP_S3_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = String(env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim();
    return Boolean(bucket && region && (Boolean(accessKeyId) === Boolean(secretAccessKey)));
  }
  if (provider === 'google-drive') {
    return Boolean(
      String(env.GOOGLE_DRIVE_FOLDER_ID || '').trim()
      && String(env.GOOGLE_DRIVE_SHARED_DRIVE_ID || '').trim()
      && String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim(),
    );
  }
  return false;
}

function createS3BackupStorage(env, s3Client) {
  const bucket = String(env.BACKUP_S3_BUCKET || '').trim();
  const region = String(env.BACKUP_S3_REGION || env.AWS_REGION || env.AWS_DEFAULT_REGION || '').trim();
  const endpoint = String(env.BACKUP_S3_ENDPOINT || '').trim();
  const accessKeyId = String(env.BACKUP_S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim();
  const rawPrefix = String(env.BACKUP_S3_PREFIX || 'wedrings/database-backups').replace(/^\/+|\/+$/g, '');

  if (!bucket || !region) {
    throw configurationError('Configure BACKUP_S3_BUCKET and BACKUP_S3_REGION before using cloud backups.');
  }
  if (!/^[A-Za-z0-9/_=-]+$/.test(rawPrefix) || rawPrefix.includes('..')) {
    throw configurationError('BACKUP_S3_PREFIX contains unsupported characters.');
  }
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw configurationError('Set both BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY, or use the host IAM role.');
  }

  if (!s3Client && !cachedS3Client) {
    cachedS3Client = new S3Client({
      region,
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      ...(accessKeyId ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });
  }
  const client = s3Client || cachedS3Client;
  const prefix = `${rawPrefix}/`;

  return {
    provider: 's3',
    isValidBackupId: (id) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.wrbackup$/.test(id) && !id.includes('..'),
    async listObjects() {
      const objects = [];
      let continuationToken;
      do {
        const result = await client.send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }));
        for (const object of result.Contents || []) {
          if (!object.Key?.startsWith(prefix) || !object.Key.endsWith('.wrbackup')) continue;
          objects.push({
            id: object.Key.slice(prefix.length),
            name: object.Key.slice(prefix.length),
            createdAt: object.LastModified,
            size: object.Size,
          });
        }
        continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
        if (result.IsTruncated && !continuationToken) {
          throw new Error('Cloud backup listing returned an invalid continuation token.');
        }
      } while (continuationToken);
      return objects.sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0));
    },
    async putObject(name, body) {
      const createdAt = new Date();
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: `${prefix}${name}`,
        Body: body,
        ContentLength: body.length,
        ContentType: 'application/octet-stream',
        ServerSideEncryption: 'AES256',
      }));
      return { id: name, name, createdAt, size: body.length };
    },
    async getObject(id) {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: `${prefix}${id}` }));
      return { body: result.Body, name: id };
    },
    async deleteObjects(objects) {
      for (let index = 0; index < objects.length; index += 1000) {
        const result = await client.send(new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objects.slice(index, index + 1000).map(({ id }) => ({ Key: `${prefix}${id}` })), Quiet: true },
        }));
        if (result.Errors?.length) throw new Error(`Unable to remove ${result.Errors.length} expired cloud backups.`);
      }
    },
  };
}

function createGoogleDriveBackupStorage(env, driveClient) {
  const sharedDriveId = String(env.GOOGLE_DRIVE_SHARED_DRIVE_ID || '').trim();
  const folderId = String(env.GOOGLE_DRIVE_FOLDER_ID || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(sharedDriveId) || !/^[A-Za-z0-9_-]+$/.test(folderId)) {
    throw configurationError('Configure GOOGLE_DRIVE_SHARED_DRIVE_ID and GOOGLE_DRIVE_FOLDER_ID for Google Drive backups.');
  }
  const serviceAccount = parseGoogleDriveServiceAccount(env);
  if (!driveClient && !cachedGoogleDriveClient) {
    const auth = new google.auth.GoogleAuth({
      credentials: serviceAccount,
      scopes: [GOOGLE_DRIVE_SCOPE],
    });
    cachedGoogleDriveClient = google.drive({ version: 'v3', auth });
  }
  const drive = driveClient || cachedGoogleDriveClient;

  return {
    provider: 'google-drive',
    isValidBackupId: (id) => /^[A-Za-z0-9_-]{1,256}$/.test(id),
    async listObjects() {
      const objects = [];
      let pageToken;
      do {
        const result = await drive.files.list({
          q: `'${folderId}' in parents and trashed = false`,
          corpora: 'drive',
          driveId: sharedDriveId,
          includeItemsFromAllDrives: true,
          supportsAllDrives: true,
          pageSize: 1000,
          pageToken,
          fields: 'nextPageToken,files(id,name,size,createdTime)',
        });
        for (const file of result.data.files || []) {
          if (!file.id || !file.name?.endsWith('.wrbackup')) continue;
          objects.push({
            id: file.id,
            name: file.name,
            createdAt: file.createdTime,
            size: Number(file.size || 0),
          });
        }
        pageToken = result.data.nextPageToken || undefined;
      } while (pageToken);
      return objects.sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0));
    },
    async putObject(name, body) {
      const result = await drive.files.create({
        requestBody: {
          name,
          mimeType: 'application/octet-stream',
          parents: [folderId],
        },
        media: {
          mimeType: 'application/octet-stream',
          body: Readable.from([body]),
        },
        supportsAllDrives: true,
        fields: 'id,name,size,createdTime',
      });
      return {
        id: result.data.id,
        name: result.data.name,
        createdAt: result.data.createdTime,
        size: Number(result.data.size || body.length),
      };
    },
    async getObject(id) {
      const [metadata, content] = await Promise.all([
        drive.files.get({ fileId: id, supportsAllDrives: true, fields: 'id,name' }),
        drive.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' }),
      ]);
      return { body: content.data, name: metadata.data.name };
    },
    async deleteObjects(objects) {
      for (const { id } of objects) {
        await drive.files.delete({ fileId: id, supportsAllDrives: true });
      }
    },
  };
}

function getDatabaseBackupStorage(env = process.env, clients = {}) {
  const provider = getProvider(env);
  if (provider === 's3') return createS3BackupStorage(env, clients.s3Client);
  if (provider === 'google-drive') return createGoogleDriveBackupStorage(env, clients.googleDriveClient);
  throw configurationError('Set BACKUP_STORAGE_PROVIDER to "s3" or "google-drive".');
}

module.exports = {
  getDatabaseBackupStorage,
  isDatabaseBackupStorageConfigured,
};
