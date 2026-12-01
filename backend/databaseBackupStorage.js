const {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const { google } = require('googleapis');
const { Readable } = require('node:stream');

const GOOGLE_DRIVE_BACKUP_FOLDER_NAME = 'WedRings Database Backups';
const GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY = 'wedringsBackupFolder';
const GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY_VALUE = 'v1';
let cachedS3Client;
let cachedGoogleDriveClient;
const googleDriveBackupFolderPromises = new WeakMap();

function configurationError(message) {
  const error = new Error(message);
  error.code = 'BACKUP_STORAGE_NOT_CONFIGURED';
  return error;
}

function getProvider(env) {
  return String(env.BACKUP_STORAGE_PROVIDER || 's3').trim().toLowerCase();
}

function getGoogleDriveOAuthCredentials(env) {
  const clientId = String(env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = String(env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw configurationError(
      'Configure GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN for Google Drive backups.',
    );
  }
  return { clientId, clientSecret, refreshToken };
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
      String(env.GOOGLE_DRIVE_CLIENT_ID || '').trim()
      && String(env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim()
      && String(env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim(),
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
  const { clientId, clientSecret, refreshToken } = getGoogleDriveOAuthCredentials(env);
  if (!driveClient && !cachedGoogleDriveClient) {
    const auth = new google.auth.OAuth2(clientId, clientSecret);
    auth.setCredentials({ refresh_token: refreshToken });
    cachedGoogleDriveClient = google.drive({ version: 'v3', auth });
  }
  const drive = driveClient || cachedGoogleDriveClient;
  let folderIdPromise = googleDriveBackupFolderPromises.get(drive);

  async function getBackupFolderId() {
    if (!folderIdPromise) {
      const folderQuery = [
        `appProperties has { key='${GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY}' and value='${GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY_VALUE}' }`,
        "mimeType = 'application/vnd.google-apps.folder'",
        'trashed = false',
      ].join(' and ');
      const pendingFolderId = (async () => {
        const result = await drive.files.list({
          q: folderQuery,
          spaces: 'drive',
          pageSize: 100,
          fields: 'files(id,createdTime)',
        });
        const folders = (result.data.files || [])
          .filter((file) => file.id)
          .sort((left, right) => new Date(left.createdTime || 0) - new Date(right.createdTime || 0));
        if (folders.length) return folders[0].id;

        const created = await drive.files.create({
          requestBody: {
            name: GOOGLE_DRIVE_BACKUP_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
            appProperties: {
              [GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY]: GOOGLE_DRIVE_BACKUP_FOLDER_PROPERTY_VALUE,
            },
          },
          fields: 'id',
        });
        if (!created.data.id) throw new Error('Google Drive did not return an ID for the backup folder.');
        return created.data.id;
      })();
      folderIdPromise = pendingFolderId.catch((error) => {
        googleDriveBackupFolderPromises.delete(drive);
        folderIdPromise = undefined;
        throw error;
      });
      googleDriveBackupFolderPromises.set(drive, folderIdPromise);
    }
    return folderIdPromise;
  }

  return {
    provider: 'google-drive',
    isValidBackupId: (id) => /^[A-Za-z0-9_-]{1,256}$/.test(id),
    async listObjects() {
      const folderId = await getBackupFolderId();
      const objects = [];
      let pageToken;
      do {
        const result = await drive.files.list({
          q: `'${folderId}' in parents and trashed = false`,
          spaces: 'drive',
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
      const folderId = await getBackupFolderId();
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
        drive.files.get({ fileId: id, fields: 'id,name' }),
        drive.files.get({ fileId: id, alt: 'media' }, { responseType: 'stream' }),
      ]);
      return { body: content.data, name: metadata.data.name };
    },
    async deleteObjects(objects) {
      for (const { id } of objects) {
        await drive.files.delete({ fileId: id });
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
