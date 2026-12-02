const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const dns = require('dns2');
const systemDns = require('node:dns');
const crypto = require('node:crypto');
const path = require('node:path');
const { promisify } = require('node:util');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { buildPrintFormDocument } = require('./printForm');
const { getPdfDataFromDataUrl } = require('./documentFormats');
const { getAllowedCivilStatuses } = require('./civilStatus');
const { PRIVACY_NOTICE_VERSION, hasAcceptedPrivacyNotice } = require('./privacyConsent');
const {
  getDatabaseBackupStorage,
  isDatabaseBackupStorageConfigured,
} = require('./databaseBackupStorage');
const {
  decryptDatabaseBackup,
  encryptDatabaseBackup,
  isValidDatabaseBackupEncryptionKey,
} = require('./databaseBackupCrypto');
const {
  APPOINTMENT_CAPACITY_PER_SLOT,
  APPOINTMENT_TIME_OPTIONS,
  MINIMUM_APPOINTMENT_NOTICE_DAYS,
  addDateDays,
  formatAppointmentReference,
  getAppointmentDateAvailability,
  getAppointmentSlotAvailability,
  getAppointmentSlotKey,
  getMinimumAppointmentDateKey,
  getMonthDateKeys,
  isValidDateKey,
} = require('./appointmentPolicy');

const { sendApplicantNotification } = require('./applicantNotifications');
const { validateFinalApplicationStatus, validateInitialReview } = require('./initialReviewPolicy');
const { getAdminAuditAction } = require('./adminAudit');

if (!process.env.VERCEL) {
  dotenv.config({ path: path.join(__dirname, '.env') });
}

const app = express();

const BACKEND_PORT = process.env.PORT || 5000;
const DNS_PORT = Number(process.env.DNS_PORT || 5353);
const DNS_HOST = process.env.DNS_HOST || '127.0.0.1';
const configuredFrontendOrigins = String(process.env.FRONTEND_URL || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const allowedFrontendOrigins = new Set(configuredFrontendOrigins.length
  ? configuredFrontendOrigins
  : ['http://localhost:5173']);
const APPLICATION_REQUEST_BODY_LIMIT = '75mb';
const DATABASE_RESTORE_BODY_LIMIT = '100mb';
const DATABASE_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const DATABASE_BACKUP_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DATABASE_BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const MAX_APPLICATION_DOCUMENT_BYTES = 20 * 1024 * 1024;
const APPLICATION_DOCUMENT_BUCKET_NAME = 'applicationDocuments';
const APPLICATION_DOCUMENT_REFERENCE_PREFIX = 'gridfs:';
const DISSOLUTION_METHOD_BY_CIVIL_STATUS = {
  Widowed: 'Death of spouse',
  Annulled: 'Annulment',
  Divorced: 'Divorce',
};
const DATABASE_CONNECTION_STRING = process.env.MONGODB_URI;
const APP_AUTH_TOKEN_SECRET = process.env.APP_AUTH_TOKEN_SECRET || process.env.AUTH_TOKEN_SECRET || (process.env.NODE_ENV === 'production' ? '' : crypto.randomBytes(32).toString('hex'));
const AUTH_TOKEN_LIFETIME_SECONDS = 8 * 60 * 60;
const APPLICATION_CLAIM_TIMEOUT_MS = 10 * 60 * 1000;
const FIXED_PAYMENT_METHOD = 'Over the counter (Cash)';
const FIXED_PAYMENT_AMOUNT = '₱ 250.00';
const scrypt = promisify(crypto.scrypt);
const passwordResetRequestWindows = new Map();
const registrationRequestWindows = new Map();
let databaseConnectionPromise;
let applicationIndexesReady = false;
let scheduledDatabaseBackupPromise;

function getApplicationDocumentBucket() {
  if (!mongoose.connection.db) throw new Error('The database is not connected.');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: APPLICATION_DOCUMENT_BUCKET_NAME,
  });
}

function isApplicationDocumentReference(value) {
  return typeof value === 'string' && value.startsWith(APPLICATION_DOCUMENT_REFERENCE_PREFIX);
}

function getApplicationDocumentObjectId(reference) {
  const objectId = reference.slice(APPLICATION_DOCUMENT_REFERENCE_PREFIX.length);
  if (!/^[a-f\d]{24}$/i.test(objectId)) {
    throw new Error('The stored application document reference is invalid.');
  }
  return new mongoose.Types.ObjectId(objectId);
}

async function storeApplicationDocument(documentBuffer, applicationId, documentKey) {
  const bucket = getApplicationDocumentBucket();
  const uploadStream = bucket.openUploadStream(`${documentKey}.pdf`, {
    metadata: {
      applicationId: String(applicationId),
      documentKey,
    },
  });
  await pipeline(Readable.from([documentBuffer]), uploadStream);
  return `${APPLICATION_DOCUMENT_REFERENCE_PREFIX}${uploadStream.id.toString()}`;
}

async function readApplicationDocument(reference) {
  const bucket = getApplicationDocumentBucket();
  const chunks = [];
  for await (const chunk of bucket.openDownloadStream(getApplicationDocumentObjectId(reference))) {
    chunks.push(Buffer.from(chunk));
  }
  return `data:application/pdf;base64,${Buffer.concat(chunks).toString('base64')}`;
}

async function deleteApplicationDocument(reference) {
  if (!isApplicationDocumentReference(reference)) return;
  await getApplicationDocumentBucket().delete(getApplicationDocumentObjectId(reference));
}

async function hydrateApplicationDocumentReferences(application) {
  const hydrated = application?.toObject
    ? application.toObject({ flattenMaps: true })
    : { ...application };
  const documents = hydrated.documents instanceof Map
    ? Object.fromEntries(hydrated.documents)
    : hydrated.documents;
  if (!documents || typeof documents !== 'object' || Array.isArray(documents)) return hydrated;

  hydrated.documents = documents;
  await Promise.all(Object.entries(documents).map(async ([key, value]) => {
    if (isApplicationDocumentReference(value)) {
      documents[key] = await readApplicationDocument(value);
    }
  }));
  return hydrated;
}

const applicationSchema = new mongoose.Schema({
  applicantEmail: { type: String, required: true, index: true },
  clientSubmissionId: { type: String, sparse: true },
  groomFullName: String,
  groomDob: String,
  groomGender: String,
  groomCivilStatus: String,
  groomMobile: String,
  groomEmail: String,
  brideFullName: String,
  brideDob: String,
  brideGender: String,
  brideCivilStatus: String,
  brideMobile: String,
  brideEmail: String,
  preferredAppointmentDate: String,
  preferredAppointmentTime: String,
  appointmentSlotKey: String,
  appointmentReference: String,
  appointmentDate: String,
  appointmentTime: String,
  appointmentLocation: String,
  firstAppointmentAttendanceStatus: String,
  firstAppointmentAttendanceAt: Date,
  firstCounselingDate: String,
  firstCounselingTime: String,
  firstCounselingCompletedAt: Date,
  postingStartDate: String,
  secondAppointmentDate: String,
  secondAppointmentTime: String,
  firstCounselingApprovedAt: Date,
  secondAppointmentReminderClaimedAt: Date,
  secondAppointmentReminderSentAt: Date,
  paymentMethod: String,
  paymentAmount: String,
  paymentReceipt: String,
  applicationData: mongoose.Schema.Types.Mixed,
  documents: { type: Map, of: String },
  documentReviews: { type: Map, of: String },
  documentReviewNotes: { type: Map, of: String },
  initialReviewStatus: { type: String, enum: ['Pending', 'Approved', 'Needs Changes'], default: 'Pending' },
  initialReviewNote: String,
  initialReviewBy: String,
  initialReviewAt: Date,
  notificationReads: { type: Map, of: Date },
  status: { type: String, default: 'For Review' },
  statusNotificationAt: Date,
  licenseReleaseDate: String,
}, { timestamps: true });
applicationSchema.index(
  { appointmentSlotKey: 1 },
  { unique: true, sparse: true, name: 'unique_appointment_booking_lane' },
);
applicationSchema.index(
  { appointmentReference: 1 },
  { unique: true, sparse: true, name: 'unique_appointment_reference' },
);
applicationSchema.index(
  { applicantEmail: 1, clientSubmissionId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientSubmissionId: { $type: 'string' } },
    name: 'unique_client_submission',
  },
);

const Application = mongoose.model('Application', applicationSchema, 'applications');
const appointmentCounterSchema = new mongoose.Schema({
  _id: String,
  sequence: { type: Number, default: 0 },
}, { versionKey: false });
const AppointmentCounter = mongoose.model('AppointmentCounter', appointmentCounterSchema, 'appointmentcounters');
const officeHolidaySchema = new mongoose.Schema({
  date: { type: String, required: true, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
}, { timestamps: true });
const OfficeHoliday = mongoose.model('OfficeHoliday', officeHolidaySchema, 'officeholidays');
const accountSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  clientRegistrationId: String,
  privacyNoticeVersion: String,
  privacyConsentAt: Date,
  passwordResetTokenHash: String,
  passwordResetExpiresAt: Date,
  passwordResetCodeHash: String,
  passwordResetCodeAttempts: { type: Number, default: 0 },
  activeApplicationId: mongoose.Schema.Types.ObjectId,
  activeApplicationClaimedAt: Date,
  role: { type: String, required: true, enum: ['applicant', 'admin', 'superadmin'] },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
accountSchema.index({ email: 1 }, { unique: true });
accountSchema.index(
  { clientRegistrationId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientRegistrationId: { $type: 'string' } },
    name: 'unique_client_registration',
  },
);

const ApplicantAccount = mongoose.model('ApplicantAccount', accountSchema, 'applicant_accounts');
const AdminAccount = mongoose.model('AdminAccount', accountSchema, 'admin_accounts');
const SuperAdminAccount = mongoose.model('SuperAdminAccount', accountSchema, 'superadmin_accounts');
const accountModels = { applicant: ApplicantAccount, admin: AdminAccount, superadmin: SuperAdminAccount };
const auditLogSchema = new mongoose.Schema({
  actorId: { type: String, required: true },
  actorName: { type: String, required: true },
  actorEmail: { type: String, required: true },
  actorRole: { type: String, required: true, enum: ['admin', 'superadmin'] },
  action: { type: String, required: true },
  targetType: { type: String, required: true },
  targetId: String,
  targetLabel: String,
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });
auditLogSchema.index({ createdAt: -1 });
const AuditLog = mongoose.model('AuditLog', auditLogSchema, 'audit_logs');
// Applying the CORS options const
const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedFrontendOrigins.has(origin)) return callback(null, true);
    return callback(new Error('The request origin is not allowed.'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
const defaultJsonParser = express.json({ limit: '15mb' });
const applicationSubmissionJsonParser = express.json({ limit: APPLICATION_REQUEST_BODY_LIMIT });
const databaseRestoreTextParser = express.text({ type: 'application/json', limit: DATABASE_RESTORE_BODY_LIMIT });
app.use((req, res, next) => {
  const isDatabaseRestore = req.method === 'POST' && req.path === '/api/admin/database-restore';
  const isApplicationSubmission = req.method === 'POST' && req.path === '/api/applications';
  const isAdminDocumentReplacement = req.method === 'PUT'
    && /^\/api\/applications\/[^/]+\/documents\/[^/]+$/.test(req.path);
  const parser = isDatabaseRestore
    ? databaseRestoreTextParser
    : isApplicationSubmission || isAdminDocumentReplacement
      ? applicationSubmissionJsonParser
      : defaultJsonParser;
  parser(req, res, (error) => {
    if (error?.type === 'entity.too.large') {
      const message = isDatabaseRestore
        ? 'Database backup files must be 100 MB or smaller.'
        : isAdminDocumentReplacement
          ? 'Replacement documents must be 20 MB or smaller.'
          : 'Application documents together must be 50 MB or smaller.';
      return res.status(413).json({ message });
    }
    if (error) return next(error);
    next();
  });
});

async function migrateAppointmentSlotIndex() {
  const collection = mongoose.connection.db.collection('applications');
  const indexes = await collection.indexes();
  for (const index of indexes) {
    if (index.name !== 'unique_appointment_booking_lane'
      && index.name !== '_id_'
      && index.unique
      && index.key?.appointmentSlotKey) {
      await collection.dropIndex(index.name);
    }
  }

  const applications = await Application.find({
    appointmentSlotKey: { $type: 'string' },
  }).select('_id appointmentSlotKey createdAt').sort({ createdAt: 1, _id: 1 }).lean();
  const usedLanes = new Map();
  const legacyApplications = [];
  for (const application of applications) {
    const parts = application.appointmentSlotKey.split('|');
    if (!isValidDateKey(parts[0]) || !/^\d{2}:\d{2}$/.test(parts[1] || '')) continue;
    const slotKey = `${parts[0]}|${parts[1]}`;
    if (parts.length === 3 && /^\d{2}$/.test(parts[2])) {
      if (!usedLanes.has(slotKey)) usedLanes.set(slotKey, new Set());
      usedLanes.get(slotKey).add(Number(parts[2]));
    } else if (parts.length === 2) legacyApplications.push({ ...application, slotKey });
  }
  for (const application of legacyApplications) {
    const occupiedLanes = usedLanes.get(application.slotKey) || new Set();
    const lane = Array.from({ length: APPOINTMENT_CAPACITY_PER_SLOT }, (_, index) => index + 1)
      .find((candidate) => !occupiedLanes.has(candidate));
    if (!lane) throw new Error(`More than ${APPOINTMENT_CAPACITY_PER_SLOT} legacy bookings exist for ${application.slotKey}.`);
    occupiedLanes.add(lane);
    usedLanes.set(application.slotKey, occupiedLanes);
    const [date, time] = application.slotKey.split('|');
    await Application.updateOne(
      { _id: application._id, appointmentSlotKey: application.appointmentSlotKey },
      { $set: { appointmentSlotKey: getAppointmentSlotKey(date, time, lane) } },
    );
  }
}

async function allocateAppointmentReference(dateKey) {
  const counter = await AppointmentCounter.findOneAndUpdate(
    { _id: dateKey },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  return formatAppointmentReference(dateKey, counter.sequence);
}

async function initializeAppointmentReferences() {
  const existingReferences = await Application.find({
    appointmentReference: /^\d{6}-\d+$/,
  }).select('appointmentReference preferredAppointmentDate appointmentDate applicationData').lean();
  const highestSequences = new Map();
  for (const application of existingReferences) {
    const [datePart, sequencePart] = application.appointmentReference.split('-');
    const referenceDate = /^(\d{2})(\d{2})(\d{2})$/.exec(datePart);
    const dateKey = referenceDate
      ? `20${referenceDate[3]}-${referenceDate[1]}-${referenceDate[2]}`
      : '';
    const sequence = Number(sequencePart);
    if (!dateKey || !Number.isInteger(sequence)) continue;
    highestSequences.set(dateKey, Math.max(highestSequences.get(dateKey) || 0, sequence));
  }
  for (const [dateKey, sequence] of highestSequences) {
    await AppointmentCounter.updateOne(
      { _id: dateKey },
      { $max: { sequence } },
      { upsert: true },
    );
  }

  const applicationsWithoutReferences = await Application.find({
    appointmentReference: { $exists: false },
  }).select('_id preferredAppointmentDate appointmentDate applicationData').sort({ createdAt: 1, _id: 1 }).lean();
  for (const application of applicationsWithoutReferences) {
    const dateKey = toAppointmentDateKey(
      application.appointmentDate && application.appointmentDate !== 'To be assigned by office'
        ? application.appointmentDate
        : application.preferredAppointmentDate || application.applicationData?.preferredAppointmentDate,
    );
    if (!dateKey) continue;
    const appointmentReference = await allocateAppointmentReference(dateKey);
    await Application.updateOne(
      { _id: application._id, appointmentReference: { $exists: false } },
      { $set: { appointmentReference } },
    );
  }
}

async function connectToDatabase() {
  if (!DATABASE_CONNECTION_STRING) {
    throw new Error('MONGODB_URI is not configured.');
  }
  if (mongoose.connection.readyState === 1 && applicationIndexesReady) return;
  if (!databaseConnectionPromise) {
    const connection = mongoose.connection.readyState === 1
      ? Promise.resolve()
      : mongoose.connect(DATABASE_CONNECTION_STRING, {
        serverSelectionTimeoutMS: 10000,
        retryWrites: true,
      });
    databaseConnectionPromise = connection.then(async () => {
      await initializeDemoAccounts();
      console.log('Successfully connected to MongoDB database: wedrings');

      try {
        const collections = await mongoose.connection.db.listCollections().toArray();
        const collectionNames = new Set(collections.map((collection) => collection.name));

        if (!collectionNames.has('applications')) {
          await mongoose.connection.db.createCollection('applications');
          console.log('Created MongoDB collection: applications');
        }

        if (collectionNames.has('info_wedrings')) {
          const legacyApplications = mongoose.connection.db.collection('info_wedrings');
          const targetApplications = mongoose.connection.db.collection('applications');
          let migrationBatch = [];
          let copiedCount = 0;

          for await (const legacyApplication of legacyApplications.find()) {
            const { _id, ...legacyFields } = legacyApplication;
            migrationBatch.push({
              updateOne: {
                filter: { _id },
                update: { $setOnInsert: legacyFields },
                upsert: true,
              },
            });

            if (migrationBatch.length === 500) {
              const result = await targetApplications.bulkWrite(migrationBatch, { ordered: false });
              copiedCount += result.upsertedCount;
              migrationBatch = [];
            }
          }

          if (migrationBatch.length > 0) {
            const result = await targetApplications.bulkWrite(migrationBatch, { ordered: false });
            copiedCount += result.upsertedCount;
          }

          if (copiedCount > 0) {
            console.log(`Copied ${copiedCount} legacy application(s) into applications.`);
          }
        }

        const legacyVerifyUpdate = await Application.updateMany(
          { status: 'Verify' },
          { $set: { status: 'For Review' } },
        );
        const legacyRejectUpdate = await Application.updateMany(
          { status: 'Reject' },
          { $set: { status: 'Rejected' } },
        );
        const normalizedStatusCount = legacyVerifyUpdate.modifiedCount + legacyRejectUpdate.modifiedCount;
        const initialReviewMigration = await Application.updateMany(
          { status: 'For Review', initialReviewStatus: { $exists: false } },
          { $set: { initialReviewStatus: 'Pending' } },
        );

        if (normalizedStatusCount > 0) {
          console.log(`Normalized ${normalizedStatusCount} legacy application status(es).`);
        }
        if (initialReviewMigration.modifiedCount > 0) {
          console.log(`Marked ${initialReviewMigration.modifiedCount} existing application(s) for initial staff review.`);
        }
      } catch (collectionError) {
        console.error('MongoDB collection setup error:', collectionError);
      }
      await migrateAppointmentSlotIndex();
      await Application.createIndexes();
      await initializeAppointmentReferences();
      await Promise.all([
        ApplicantAccount.createIndexes(),
        AdminAccount.createIndexes(),
        SuperAdminAccount.createIndexes(),
        AppointmentCounter.createIndexes(),
        OfficeHoliday.createIndexes(),
        AuditLog.createIndexes(),
      ]);
      applicationIndexesReady = true;
    }).catch((error) => {
      databaseConnectionPromise = undefined;
      console.error('MongoDB connection error:', error.message);
      const serverErrors = [...(error.reason?.servers?.values() || [])]
        .map((server) => server.error?.message)
        .filter(Boolean);
      if (serverErrors.length > 0) {
        console.error('MongoDB connection details:', [...new Set(serverErrors)].join('; '));
      }
      throw error;
    });
  }
  const connectionPromise = databaseConnectionPromise;
  try {
    await connectionPromise;
  } finally {
    if (databaseConnectionPromise === connectionPromise) {
      databaseConnectionPromise = undefined;
    }
  }
}

app.use(async (req, res, next) => {
  if (req.path === '/api/status') return next();
  try {
    await connectToDatabase();
    next();
  } catch {
    res.status(503).json({
      message: 'The service is temporarily unavailable because the database is disconnected. Please try again later.',
    });
  }
});

app.get('/api/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    atlasConnected: mongoose.connection.readyState === 1,
  });
});

app.get('/api/admin/audit-logs', requireRoles(['superadmin']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Audit history')) return;
    const auditLogs = await AuditLog.find()
      .select('actorName actorEmail actorRole action targetType targetId targetLabel details createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.set('Cache-Control', 'no-store');
    res.json(auditLogs);
  } catch (error) {
    console.error('Unable to load admin audit history:', error.message);
    res.status(500).json({ message: 'Unable to load audit history.' });
  }
});

function toPublicStaffAccount(account) {
  return {
    _id: account._id,
    name: account.name,
    email: account.email,
    isActive: account.isActive !== false,
    createdAt: account.createdAt,
  };
}

app.get('/api/admin/staff-accounts', requireRoles(['superadmin']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Staff accounts')) return;
    const accounts = await AdminAccount.find()
      .select('_id name email isActive createdAt')
      .sort({ createdAt: 1 })
      .lean();
    res.set('Cache-Control', 'no-store');
    res.json(accounts.map(toPublicStaffAccount));
  } catch (error) {
    console.error('Unable to load staff accounts:', error.message);
    res.status(500).json({ message: 'Unable to load staff accounts.' });
  }
});

app.post('/api/admin/staff-accounts', requireRoles(['superadmin']), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ message: 'Enter a staff name between 2 and 100 characters.' });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Enter a valid staff email address.' });
    }
    if (password.length < 12 || password.length > 128) {
      return res.status(400).json({ message: 'Set a temporary password between 12 and 128 characters.' });
    }
    if (!APP_AUTH_TOKEN_SECRET) {
      return res.status(503).json({ message: 'Staff account creation is not configured.' });
    }
    if (isDatabaseUnavailable(res, 'Staff account creation')) return;

    const existingAccount = await Promise.all(Object.values(accountModels).map((Account) => (
      Account.exists({ email })
    )));
    if (existingAccount.some(Boolean)) {
      return res.status(409).json({ message: 'An account already uses this email address.' });
    }

    const account = await AdminAccount.create({
      name,
      email,
      passwordHash: await hashPassword(password),
      role: 'admin',
      isActive: true,
    });
    await recordAdminAction(req, {
      action: 'staff.account.created',
      targetType: 'staff-account',
      targetId: account._id.toString(),
      targetLabel: account.name,
      details: { email: account.email, role: 'admin' },
    });
    res.status(201).json(toPublicStaffAccount(account));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account already uses this email address.' });
    respondToAdminMutationError(res, error, 'Unable to create the staff account.');
  }
});

app.put('/api/admin/staff-accounts/:id/access', requireRoles(['superadmin']), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'The staff account identifier is invalid.' });
  }
  if (typeof req.body.isActive !== 'boolean') {
    return res.status(400).json({ message: 'Choose whether the staff account should be active.' });
  }
  try {
    if (isDatabaseUnavailable(res, 'Staff account access')) return;
    const account = await AdminAccount.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive: req.body.isActive } },
      { new: true, runValidators: true },
    );
    if (!account) return res.status(404).json({ message: 'Staff account not found.' });
    await recordAdminAction(req, {
      action: 'staff.account.access-updated',
      targetType: 'staff-account',
      targetId: account._id.toString(),
      targetLabel: account.name,
      details: { isActive: account.isActive },
    });
    res.json(toPublicStaffAccount(account));
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update staff account access.');
  }
});

function getDatabaseBackupEncryptionKey() {
  const encryptionKey = String(process.env.BACKUP_ENCRYPTION_KEY || '');
  if (!isValidDatabaseBackupEncryptionKey(encryptionKey)) {
    const error = new Error('Configure BACKUP_ENCRYPTION_KEY as a base64-encoded 32-byte key before creating or restoring backups.');
    error.code = 'BACKUP_ENCRYPTION_NOT_CONFIGURED';
    throw error;
  }
  return encryptionKey;
}

async function listDatabaseBackupObjects() {
  return getDatabaseBackupStorage().listObjects();
}

async function pruneExpiredDatabaseBackups(objects = null) {
  const storage = getDatabaseBackupStorage();
  const listedObjects = objects || await storage.listObjects();
  const cutoff = Date.now() - DATABASE_BACKUP_RETENTION_MS;
  const expiredKeys = listedObjects
    .filter((object) => object.id && object.createdAt && new Date(object.createdAt).getTime() < cutoff);
  await storage.deleteObjects(expiredKeys);
}

async function createStoredDatabaseBackup({ request, automatic = false } = {}) {
  if (isDatabaseUnavailableForBackup()) throw new Error('Database backup is temporarily unavailable because the database is disconnected.');
  const storage = getDatabaseBackupStorage();
  const encryptionKey = getDatabaseBackupEncryptionKey();
  const database = mongoose.connection.db;
  const collections = await database.listCollections({}, { nameOnly: true }).toArray();
  const backupCollections = {};
  const excludedAccountFields = [
    'passwordResetTokenHash',
    'passwordResetExpiresAt',
    'passwordResetCodeHash',
    'passwordResetCodeAttempts',
  ];
  const accountProjection = Object.fromEntries(excludedAccountFields.map((field) => [field, 0]));

  for (const { name } of collections.filter(({ name }) => !name.startsWith('system.'))) {
    const projection = name.endsWith('_accounts') ? accountProjection : undefined;
    backupCollections[name] = await database.collection(name).find({}, { projection }).toArray();
  }

  const exportedAt = new Date();
  const backup = {
    format: 'wedrings-mongodb-extended-json-backup',
    version: 2,
    database: database.databaseName,
    exportedAt: exportedAt.toISOString(),
    excludedAccountFields,
    collections: backupCollections,
  };
  const serializedBackup = mongoose.mongo.BSON.EJSON.stringify(backup, null, 2, { relaxed: false });
  const encryptedBackup = encryptDatabaseBackup(serializedBackup, encryptionKey);
  const timestamp = exportedAt.toISOString().replace(/[:.]/g, '-');
  const fileName = `wedrings-database-backup-${timestamp}-${crypto.randomBytes(4).toString('hex')}.wrbackup`;
  const storedBackup = await storage.putObject(fileName, encryptedBackup);
  const listedObjects = await listDatabaseBackupObjects();
  try {
    await pruneExpiredDatabaseBackups(listedObjects);
  } catch (error) {
    const cleanupError = new Error(`Backup ${storedBackup.name} was uploaded, but expired cloud backups could not be removed.`);
    cleanupError.code = 'BACKUP_RETENTION_FAILED';
    cleanupError.cause = error;
    throw cleanupError;
  }

  if (!automatic) {
    await recordAdminAction(request, {
      action: 'database.backup.created',
      targetType: 'database',
      targetLabel: database.databaseName,
      details: { collectionCount: Object.keys(backupCollections).length },
    });
  }
  return {
    backupId: storedBackup.id,
    fileName: storedBackup.name,
    createdAt: storedBackup.createdAt || exportedAt.toISOString(),
    size: encryptedBackup.length,
    collectionCount: Object.keys(backupCollections).length,
  };
}

function isDatabaseUnavailableForBackup() {
  return mongoose.connection.readyState !== 1;
}

async function checkScheduledDatabaseBackup() {
  if (!isDatabaseBackupStorageConfigured() || !isValidDatabaseBackupEncryptionKey(process.env.BACKUP_ENCRYPTION_KEY)
    || isDatabaseUnavailableForBackup()) return;

  const backups = await listDatabaseBackupObjects();
  const latest = backups[0];
  const latestCreatedAt = latest?.createdAt ? new Date(latest.createdAt).getTime() : 0;
  if (!latest || Date.now() - latestCreatedAt >= DATABASE_BACKUP_INTERVAL_MS) {
    await createStoredDatabaseBackup({ automatic: true });
    return;
  }
  await pruneExpiredDatabaseBackups(backups);
}

function runScheduledDatabaseBackupCheck() {
  if (scheduledDatabaseBackupPromise) return scheduledDatabaseBackupPromise;
  scheduledDatabaseBackupPromise = checkScheduledDatabaseBackup()
    .catch((error) => {
      console.error('Automatic database backup check failed:', error.message);
    })
    .finally(() => {
      scheduledDatabaseBackupPromise = undefined;
    });
  return scheduledDatabaseBackupPromise;
}

app.get('/api/admin/database-backups', requireRoles(['superadmin']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Database backup')) return;
    const backups = await listDatabaseBackupObjects();
    const latest = backups[0];
    const latestCreatedAt = latest?.createdAt ? new Date(latest.createdAt).getTime() : 0;
    res.set('Cache-Control', 'no-store');
    res.json({
      automaticEnabled: isDatabaseBackupStorageConfigured()
        && isValidDatabaseBackupEncryptionKey(process.env.BACKUP_ENCRYPTION_KEY),
      storageProvider: getDatabaseBackupStorage().provider,
      schedule: 'weekly',
      retentionDays: 7,
      nextBackupAt: latest
        ? new Date(latestCreatedAt + DATABASE_BACKUP_INTERVAL_MS).toISOString()
        : new Date().toISOString(),
      backups: backups.map((backup) => ({
        backupId: backup.id,
        fileName: backup.name,
        createdAt: backup.createdAt,
        size: backup.size,
      })),
    });
  } catch (error) {
    if (error.code === 'BACKUP_STORAGE_NOT_CONFIGURED') {
      return res.status(503).json({ message: error.message });
    }
    console.error('Unable to list cloud database backups:', error.message);
    res.status(500).json({ message: 'Unable to list cloud database backups.' });
  }
});

app.post('/api/admin/database-backups', requireRoles(['superadmin']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Database backup')) return;
    const backup = await createStoredDatabaseBackup({ request: req });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ message: 'Encrypted backup saved to cloud storage.', backup });
  } catch (error) {
    if (error.code === 'BACKUP_STORAGE_NOT_CONFIGURED' || error.code === 'BACKUP_ENCRYPTION_NOT_CONFIGURED') {
      return res.status(503).json({ message: error.message });
    }
    if (error.code === 'AUDIT_LOG_FAILED') {
      return res.status(500).json({ message: 'The encrypted backup was saved, but its audit record could not be recorded. Refresh the backup list before retrying.' });
    }
    if (error.code === 'BACKUP_RETENTION_FAILED') return res.status(500).json({ message: error.message });
    console.error('Unable to create cloud database backup:', error.message);
    res.status(500).json({ message: 'Unable to create cloud database backup.' });
  }
});

app.get('/api/admin/database-backups/:backupId/download', requireRoles(['superadmin']), async (req, res) => {
  const { backupId } = req.params;
  try {
    const storage = getDatabaseBackupStorage();
    if (!storage.isValidBackupId(backupId)) {
      return res.status(400).json({ message: 'The selected backup identifier is invalid.' });
    }
    const object = await storage.getObject(backupId);
    await recordAdminAction(req, {
      action: 'database.backup.downloaded',
      targetType: 'database',
      targetLabel: mongoose.connection.db.databaseName,
      details: { backupId, fileName: object.name },
    });
    const safeFileName = String(object.name || 'database-backup.wrbackup').replace(/["\\\r\n]/g, '_');
    res.set({
      'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeFileName}"`,
    });
    await pipeline(object.body, res);
  } catch (error) {
    if (error.code === 'BACKUP_STORAGE_NOT_CONFIGURED') {
      return res.status(503).json({ message: error.message });
    }
    if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404
      || error.code === 404 || error.response?.status === 404) {
      return res.status(404).json({ message: 'The requested cloud backup was not found.' });
    }
    console.error('Unable to download cloud database backup:', error.message);
    if (!res.headersSent) res.status(500).json({ message: 'Unable to download cloud database backup.' });
    else res.destroy(error);
  }
});

app.post('/api/admin/database-restore', requireRoles(['superadmin']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Database restore')) return;

    const database = mongoose.connection.db;
    const ejson = mongoose.mongo.BSON.EJSON;
    let backup;
    let isEncryptedBackup = false;
    try {
      backup = ejson.parse(req.body);
      if (backup?.format === 'wedrings-encrypted-database-backup') {
        isEncryptedBackup = true;
        const plaintext = decryptDatabaseBackup(Buffer.from(req.body), getDatabaseBackupEncryptionKey());
        backup = ejson.parse(plaintext);
      }
    } catch (error) {
      if (error.code === 'BACKUP_ENCRYPTION_NOT_CONFIGURED') {
        return res.status(503).json({ message: error.message });
      }
      return res.status(400).json({ message: error.message || 'The selected file is not a valid WedRings backup.' });
    }
    if (
      backup?.format !== 'wedrings-mongodb-extended-json-backup'
      || (isEncryptedBackup ? backup.version !== 2 : backup.version !== 1)
      || !backup.collections
      || typeof backup.collections !== 'object'
      || Array.isArray(backup.collections)
    ) {
      return res.status(400).json({ message: 'The selected file is not a supported WedRings database backup.' });
    }
    if (backup.database !== database.databaseName) {
      return res.status(400).json({ message: 'This backup belongs to a different database.' });
    }

    const entries = Object.entries(backup.collections);
    if (entries.length === 0) {
      return res.status(400).json({ message: 'The selected backup does not contain any collections.' });
    }

    const existingNames = new Set(
      (await database.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name),
    );
    const applicationDocumentCollectionNames = new Set([
      `${APPLICATION_DOCUMENT_BUCKET_NAME}.files`,
      `${APPLICATION_DOCUMENT_BUCKET_NAME}.chunks`,
    ]);
    for (const [name] of entries) {
      if (applicationDocumentCollectionNames.has(name) && !existingNames.has(name)) {
        await database.createCollection(name);
        existingNames.add(name);
      }
    }
    const allowedAccountRoles = {
      applicant_accounts: 'applicant',
      admin_accounts: 'admin',
      superadmin_accounts: 'superadmin',
    };
    const restoredCollections = {};

    for (const [name, sourceDocuments] of entries) {
      const isSupportedCollectionName = /^[a-zA-Z0-9_-]+$/.test(name)
        || applicationDocumentCollectionNames.has(name);
      if (!isSupportedCollectionName || name.startsWith('system.') || !existingNames.has(name)) {
        return res.status(400).json({ message: `The backup contains an unsupported collection: ${name}.` });
      }
      if (!Array.isArray(sourceDocuments)) {
        return res.status(400).json({ message: `The backup data for ${name} is invalid.` });
      }

      const documents = sourceDocuments;
      const seenIds = new Set();
      const seenAppointmentSlots = new Set();
      const appointmentCounts = new Map();
      const seenAppointmentReferences = new Set();
      for (const document of documents) {
        if (!document || typeof document !== 'object' || Array.isArray(document) || document._id == null) {
          return res.status(400).json({ message: `The backup contains an invalid document in ${name}.` });
        }
        const id = String(document._id);
        if (seenIds.has(id)) {
          return res.status(400).json({ message: `The backup contains duplicate document IDs in ${name}.` });
        }
        seenIds.add(id);

        if (name === 'applications' && document.appointmentSlotKey) {
          if (seenAppointmentSlots.has(document.appointmentSlotKey)) {
            return res.status(400).json({ message: 'The backup contains duplicate appointment slots.' });
          }
          seenAppointmentSlots.add(document.appointmentSlotKey);
          const [date, time] = String(document.appointmentSlotKey).split('|');
          const slotKey = `${date}|${time}`;
          const count = (appointmentCounts.get(slotKey) || 0) + 1;
          if (count > APPOINTMENT_CAPACITY_PER_SLOT) {
            return res.status(400).json({ message: 'The backup contains more bookings than an appointment slot allows.' });
          }
          appointmentCounts.set(slotKey, count);
        }
        if (name === 'applications' && document.appointmentReference) {
          if (seenAppointmentReferences.has(document.appointmentReference)) {
            return res.status(400).json({ message: 'The backup contains duplicate appointment reference numbers.' });
          }
          seenAppointmentReferences.add(document.appointmentReference);
        }

        const expectedRole = allowedAccountRoles[name];
        if (expectedRole && document.role !== expectedRole) {
          return res.status(400).json({ message: `The backup contains an invalid role in ${name}.` });
        }
        if (expectedRole && !isEncryptedBackup && document.passwordHash != null) {
          return res.status(400).json({ message: 'Account password hashes are only accepted from encrypted backups.' });
        }
      }
      restoredCollections[name] = documents;
    }

    const actorCollectionName = `${req.user.role}_accounts`;
    const actorAccountIsInBackup = restoredCollections[actorCollectionName]?.some(
      (account) => String(account._id) === String(req.user.id),
    );
    if (restoredCollections[actorCollectionName] && !actorAccountIsInBackup) {
      return res.status(400).json({ message: 'The backup does not contain your administrator account, so it cannot be restored while you are signed in.' });
    }

    const session = await mongoose.connection.startSession();
    let restoredRecordCount = 0;
    try {
      await session.withTransaction(async () => {
        restoredRecordCount = 0;
        for (const [name, documents] of Object.entries(restoredCollections)) {
          let safeDocuments = documents;
          if (allowedAccountRoles[name]) {
            const collection = database.collection(name);
            const currentAccounts = await collection.find(
              { _id: { $in: documents.map(({ _id }) => _id) } },
              { session },
            ).toArray();
            const currentById = new Map(currentAccounts.map((account) => [String(account._id), account]));
            safeDocuments = documents.map((document) => {
              const currentAccount = currentById.get(String(document._id));
              const passwordHash = currentAccount?.passwordHash || document.passwordHash;
              if (!/^[0-9a-f]{32}:[0-9a-f]{128}$/i.test(String(passwordHash || ''))) {
                const error = new Error('This backup lacks a recoverable account credential. Only encrypted version 2 backups can restore accounts that no longer exist.');
                error.code = 'ACCOUNT_RESTORE_UNAVAILABLE';
                throw error;
              }
              const restoredAccount = { ...document, passwordHash };
              delete restoredAccount.passwordResetTokenHash;
              delete restoredAccount.passwordResetExpiresAt;
              delete restoredAccount.passwordResetCodeHash;
              delete restoredAccount.passwordResetCodeAttempts;
              return restoredAccount;
            });
          }

          const collection = database.collection(name);
          await collection.deleteMany({}, { session });
          if (safeDocuments.length > 0) {
            await collection.insertMany(safeDocuments, { session, ordered: true });
          }
          restoredRecordCount += safeDocuments.length;
        }

        await database.collection('audit_logs').insertOne({
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'database.backup.restored',
          targetType: 'database',
          targetLabel: database.databaseName,
          details: {
            collectionCount: entries.length,
            recordCount: restoredRecordCount,
          },
          createdAt: new Date(),
        }, { session });
      });
    } finally {
      await session.endSession();
    }

    await migrateAppointmentSlotIndex();
    await Application.createIndexes();
    await initializeAppointmentReferences();

    req.adminAuditActionRecorded = true;
    res.set('Cache-Control', 'no-store');
    res.json({
      message: 'Database restored successfully.',
      collectionCount: entries.length,
      recordCount: restoredRecordCount,
    });
  } catch (error) {
    if (error.code === 'ACCOUNT_RESTORE_UNAVAILABLE') {
      return res.status(400).json({ message: error.message });
    }
    console.error('Unable to restore database backup:', error.message);
    res.status(500).json({ message: 'Unable to restore the database backup.' });
  }
});

function isRateLimited(requestWindows, key, limit, windowMilliseconds) {
  const now = Date.now();
  for (const [requestKey, window] of requestWindows) {
    if (window.expiresAt <= now) requestWindows.delete(requestKey);
  }

  const currentWindow = requestWindows.get(key);
  if (!currentWindow) {
    requestWindows.set(key, { count: 1, expiresAt: now + windowMilliseconds });
    return false;
  }
  if (currentWindow.count >= limit) return true;
  currentWindow.count += 1;
  return false;
}

function isPasswordResetRateLimited(ipAddress) {
  return isRateLimited(passwordResetRequestWindows, ipAddress, 5, 15 * 60 * 1000);
}

function isDatabaseUnavailable(res, action) {
  if (mongoose.connection.readyState === 1) return false;
  res.status(503).json({
    message: `${action} is temporarily unavailable because the database is disconnected. Please try again later.`,
  });
  return true;
}

function getCoupleNames(application) {
  return [application.groomFullName, application.brideFullName].filter(Boolean).join(' & ') || 'your application';
}

async function recordAdminAction(req, action) {
  try {
    await AuditLog.create({
      actorId: req.user.id,
      actorName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      ...action,
    });
    req.adminAuditActionRecorded = true;
  } catch (error) {
    console.error('Unable to record admin audit action:', error.message);
    const auditError = new Error('The change was saved, but its audit record could not be recorded.');
    auditError.code = 'AUDIT_LOG_FAILED';
    throw auditError;
  }
}

function respondToAdminMutationError(res, error, message) {
  if (error.code === 'AUDIT_LOG_FAILED') {
    return res.status(500).json({ message: error.message });
  }
  console.error(`${message}:`, error.message);
  return res.status(400).json({ message });
}

function formatApplicantNotificationDate(value, time = '') {
  if (!value || value === 'To be assigned by office') return 'None';

  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  const formattedDate = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!timeMatch) return formattedDate;

  const hour = Number(timeMatch[1]);
  return `${formattedDate} at ${hour % 12 || 12}:${timeMatch[2]} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function getManilaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
}

function getApplicantAgeFromForm(applicationData, person) {
  let day = Number(applicationData[`${person}DobDay`] || 0);
  let month = Number(applicationData[`${person}DobMonth`] || 0);
  let year = Number(applicationData[`${person}DobYear`] || 0);

  if (!day || !month || !year) {
    const dateOfBirth = String(applicationData[`${person}Dob`] || '').trim();
    const monthDayYear = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dateOfBirth);
    const yearMonthDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
    if (monthDayYear) {
      month = Number(monthDayYear[1]);
      day = Number(monthDayYear[2]);
      year = Number(monthDayYear[3]);
    } else if (yearMonthDay) {
      year = Number(yearMonthDay[1]);
      month = Number(yearMonthDay[2]);
      day = Number(yearMonthDay[3]);
    }
  }

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)
    || year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const birthDate = new Date(Date.UTC(year, month - 1, day));
  if (birthDate.getUTCFullYear() !== year
    || birthDate.getUTCMonth() !== month - 1
    || birthDate.getUTCDate() !== day) return null;

  const [todayYear, todayMonth, todayDay] = getManilaDateKey().split('-').map(Number);
  let age = todayYear - year;
  if (todayMonth < month || (todayMonth === month && todayDay < day)) age -= 1;
  return age >= 0 ? age : null;
}

function getManilaDateTimeKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}T${dateParts.hour}:${dateParts.minute}:${dateParts.second}`;
}

function toAppointmentTimeKey(value) {
  const normalized = String(value || '').trim();
  const twentyFourHourTime = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(normalized);
  if (twentyFourHourTime) return `${twentyFourHourTime[1]}:${twentyFourHourTime[2]}:${twentyFourHourTime[3] || '00'}`;

  const twelveHourTime = /^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/i.exec(normalized);
  if (!twelveHourTime) return '';
  const hour = Number(twelveHourTime[1]);
  if (hour < 1 || hour > 12) return '';
  const convertedHour = hour % 12 + (twelveHourTime[3].toUpperCase() === 'PM' ? 12 : 0);
  return `${String(convertedHour).padStart(2, '0')}:${twelveHourTime[2]}:00`;
}

function hasAppointmentPassed(dateKey, time, now = new Date()) {
  if (!dateKey) return false;
  const appointmentTimeKey = toAppointmentTimeKey(time) || '23:59:59';
  return `${dateKey}T${appointmentTimeKey}` < getManilaDateTimeKey(now);
}

function toAppointmentDateKey(value) {
  const normalized = String(value || '').trim();
  let dateKey = normalized;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(normalized);
    if (!slashMatch) return '';
    const [, first, second, year] = slashMatch;
    const month = Number(first) > 12 ? Number(second) : Number(first);
    const day = Number(first) > 12 ? Number(first) : Number(second);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const parsedDate = new Date(`${dateKey}T00:00:00Z`);
  return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === dateKey
    ? dateKey
    : '';
}

function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getNextLastWednesday(firstAppointmentDate, today) {
  const earliestDate = [
    addDaysToDateKey(firstAppointmentDate, 1),
    addDaysToDateKey(today, 1),
  ].sort().at(-1);
  let month = new Date(`${earliestDate.slice(0, 7)}-01T00:00:00Z`);

  for (let monthOffset = 0; monthOffset < 24; monthOffset += 1) {
    const lastWednesday = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));
    const daysSinceWednesday = (lastWednesday.getUTCDay() - 3 + 7) % 7;
    lastWednesday.setUTCDate(lastWednesday.getUTCDate() - daysSinceWednesday);
    if (lastWednesday.toISOString().slice(0, 10) >= earliestDate) {
      return lastWednesday.toISOString().slice(0, 10);
    }
    month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  }

  throw new Error('Unable to find the next last Wednesday for counseling.');
}

async function sendDueSecondAppointmentReminders() {
  const today = getManilaDateKey();
  const reminderThroughDate = addDaysToDateKey(today, 3);
  const applications = await Application.find({
    $and: [
      {
        $or: [
          {
            firstAppointmentAttendanceStatus: 'attended',
            firstCounselingDate: { $gt: today, $lte: reminderThroughDate },
            firstCounselingTime: { $exists: true, $ne: '' },
          },
          {
            firstAppointmentAttendanceStatus: { $exists: false },
            firstCounselingApprovedAt: { $exists: true },
            secondAppointmentDate: { $gt: today, $lte: reminderThroughDate },
            secondAppointmentTime: { $exists: true, $ne: '' },
          },
        ],
      },
      { secondAppointmentReminderSentAt: { $exists: false } },
    ],
  }).lean();
  const staleClaimBefore = new Date(Date.now() - 10 * 60 * 1000);

  for (const application of applications) {
    const claimTime = new Date();
    const claim = await Application.updateOne(
      {
        _id: application._id,
        secondAppointmentReminderSentAt: { $exists: false },
        $or: [
          { secondAppointmentReminderClaimedAt: { $exists: false } },
          { secondAppointmentReminderClaimedAt: { $lt: staleClaimBefore } },
        ],
      },
      { $set: { secondAppointmentReminderClaimedAt: claimTime } },
    );
    if (claim.modifiedCount !== 1) continue;

    const notification = await sendApplicantNotification(
      application,
      'First counseling appointment reminder',
      `This is a reminder that your first counseling appointment is scheduled for ${formatApplicantNotificationDate(application.firstCounselingDate || application.secondAppointmentDate, application.firstCounselingTime || application.secondAppointmentTime)}.`,
      'firstCounselingReminder',
    );
    if (notification.email.status === 'accepted') {
      await Application.updateOne(
        { _id: application._id, secondAppointmentReminderClaimedAt: claimTime },
        {
          $set: { secondAppointmentReminderSentAt: new Date() },
          $unset: { secondAppointmentReminderClaimedAt: 1 },
        },
      );
    } else {
      await Application.updateOne(
        { _id: application._id, secondAppointmentReminderClaimedAt: claimTime },
        { $unset: { secondAppointmentReminderClaimedAt: 1 } },
      );
    }
  }
}

let counselingReminderCheck;
async function checkCounselingReminders() {
  if (counselingReminderCheck) return counselingReminderCheck;
  counselingReminderCheck = sendDueSecondAppointmentReminders()
    .catch((error) => {
      console.error('Unable to send due counseling appointment reminders:', error.message);
    })
    .finally(() => {
      counselingReminderCheck = undefined;
    });
  return counselingReminderCheck;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await scrypt(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return expected.length > 0 && crypto.timingSafeEqual(actual, expected);
}

function createAccessToken(account) {
  const payload = Buffer.from(JSON.stringify({
    sub: account._id.toString(),
    email: account.email,
    name: account.name,
    role: account.role,
    exp: Math.floor(Date.now() / 1000) + AUTH_TOKEN_LIFETIME_SECONDS,
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function requireRoles(allowedRoles) {
  return async (req, res, next) => {
    const [scheme, token] = String(req.get('Authorization') || '').split(' ');
    const [payload, signature] = token ? token.split('.') : [];
    if (scheme !== 'Bearer' || !payload || !signature) {
      return res.status(401).json({ message: 'Authentication is required.' });
    }

    const expectedSignature = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(payload).digest();
    const receivedSignature = Buffer.from(signature, 'base64url');
    if (expectedSignature.length !== receivedSignature.length || !crypto.timingSafeEqual(expectedSignature, receivedSignature)) {
      return res.status(401).json({ message: 'Authentication token is invalid.' });
    }

    let claims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return res.status(401).json({ message: 'Authentication token is invalid.' });
    }
    if (!claims.sub || !claims.role || claims.exp <= Math.floor(Date.now() / 1000)) {
      return res.status(401).json({ message: 'Authentication token has expired.' });
    }

    const Account = accountModels[claims.role];
    if (!Account) return res.status(401).json({ message: 'Authentication token is invalid.' });
    try {
      const account = await Account.findOne({ _id: claims.sub, isActive: { $ne: false } }).lean();
      if (!account) return res.status(401).json({ message: 'Account is unavailable.' });
      const role = account.role || claims.role;
      if (!allowedRoles.includes(role)) return res.status(403).json({ message: 'You are not allowed to perform this action.' });
      req.user = { id: account._id.toString(), email: account.email, name: account.name, role };
      if (['admin', 'superadmin'].includes(role)) {
        res.once('finish', () => {
          if (req.adminAuditActionRecorded) return;
          const auditAction = getAdminAuditAction(req, res.statusCode);
          if (!auditAction) return;
          recordAdminAction(req, auditAction).catch((error) => {
            console.error('Unable to record admin request audit action:', error.message);
          });
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

async function initializeDemoAccounts() {
  if (!APP_AUTH_TOKEN_SECRET) {
    throw new Error('APP_AUTH_TOKEN_SECRET or AUTH_TOKEN_SECRET must be configured before account login is enabled.');
  }
  if (process.env.NODE_ENV === 'production') return;
  const demoAccounts = [
    { name: 'Jamie Applicant', email: 'applicant@wedrings.test', password: 'Applicant123!', role: 'applicant' },
    { name: 'Portal Administrator', email: 'admin@wedrings.test', password: 'Admin123!', role: 'admin' },
    { name: 'Super Administrator', email: 'superadmin@wedrings.test', password: 'SuperAdmin123!', role: 'superadmin' },
  ];
  for (const demoAccount of demoAccounts) {
    const Account = accountModels[demoAccount.role];
    await Account.findOneAndUpdate(
      { email: demoAccount.email },
      {
        $set: {
          name: demoAccount.name,
          email: demoAccount.email,
          passwordHash: await hashPassword(demoAccount.password),
          role: demoAccount.role,
          isActive: true,
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }
}

app.post('/api/auth/register', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const clientRegistrationId = String(req.body.clientRegistrationId || '').trim();
    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ message: 'Enter a name between 2 and 100 characters.' });
    }
    if (!/^[^\s@]+@gmail\.com$/.test(email)) {
      return res.status(400).json({ message: 'Use a Gmail address ending in @gmail.com.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ message: 'Password must be between 8 and 128 characters.' });
    }
    if (!hasAcceptedPrivacyNotice(req.body)) {
      return res.status(400).json({ message: 'Review and accept the current Data Privacy Notice before creating an account.' });
    }
    if (clientRegistrationId
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRegistrationId)) {
      return res.status(400).json({ message: 'The registration identifier is invalid.' });
    }
    if (!APP_AUTH_TOKEN_SECRET) {
      return res.status(503).json({ message: 'Account registration is not configured.' });
    }
    if (isDatabaseUnavailable(res, 'Account registration')) return;

    if (clientRegistrationId) {
      const previousAttempt = await ApplicantAccount.findOne({ clientRegistrationId, email }).lean();
      if (previousAttempt && await verifyPassword(password, previousAttempt.passwordHash)) {
        if (previousAttempt.privacyNoticeVersion !== PRIVACY_NOTICE_VERSION || !previousAttempt.privacyConsentAt) {
          await ApplicantAccount.updateOne(
            { _id: previousAttempt._id },
            { $set: { privacyNoticeVersion: PRIVACY_NOTICE_VERSION, privacyConsentAt: new Date() } },
          );
        }
        res.set('Cache-Control', 'no-store');
        return res.status(200).json({
          token: createAccessToken(previousAttempt),
          user: {
            id: previousAttempt._id.toString(),
            name: previousAttempt.name,
            email: previousAttempt.email,
            role: 'applicant',
          },
        });
      }
    }

    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(registrationRequestWindows, `ip:${ipAddress}`, 5, 15 * 60 * 1000)
      || isRateLimited(registrationRequestWindows, `email:${email}`, 3, 15 * 60 * 1000)) {
      return res.status(429).json({ message: 'Too many account registration attempts. Please try again later.' });
    }

    const accountExists = await Promise.all([
      ApplicantAccount.exists({ email }),
      AdminAccount.exists({ email }),
      SuperAdminAccount.exists({ email }),
    ]);
    if (accountExists.some(Boolean)) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const applicant = await ApplicantAccount.create({
      name,
      email,
      passwordHash: await hashPassword(password),
      ...(clientRegistrationId ? { clientRegistrationId } : {}),
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      privacyConsentAt: new Date(),
      role: 'applicant',
      isActive: true,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({
      token: createAccessToken(applicant),
      user: { id: applicant._id.toString(), name: applicant.name, email: applicant.email, role: 'applicant' },
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account with this email already exists.' });
    console.error('Applicant account registration failed:', error.message);
    res.status(500).json({ message: 'Unable to create the applicant account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (isDatabaseUnavailable(res, 'Sign-in')) return;
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    let account;
    for (const role of ['applicant', 'admin', 'superadmin']) {
      account = await accountModels[role].findOne({ email, isActive: { $ne: false } }).lean();
      if (account) {
        account.role = role;
        break;
      }
    }
    if (!account || !await verifyPassword(password, account.passwordHash)) {
      return res.status(401).json({ message: 'The email or password is incorrect.' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({
      token: createAccessToken(account),
      user: { id: account._id.toString(), name: account.name, email: account.email, role: account.role },
    });
  } catch (error) {
    console.error('Sign-in failed:', error.message);
    res.status(500).json({ message: 'Unable to sign in.' });
  }
});

app.put('/api/auth/change-password', requireRoles(['applicant', 'admin', 'superadmin']), async (req, res) => {
  const currentPassword = String(req.body.currentPassword || '');
  const newPassword = String(req.body.newPassword || '');

  if (!currentPassword) {
    return res.status(400).json({ message: 'Enter your current password.' });
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    return res.status(400).json({ message: 'New password must be between 8 and 128 characters.' });
  }
  if (currentPassword === newPassword) {
    return res.status(400).json({ message: 'Your new password must be different from your current password.' });
  }
  if (isDatabaseUnavailable(res, 'Password change')) return;

  try {
    const Account = accountModels[req.user.role];
    const account = await Account.findOne({ _id: req.user.id, isActive: { $ne: false } });
    if (!account || !await verifyPassword(currentPassword, account.passwordHash)) {
      return res.status(400).json({ message: 'Your current password is incorrect.' });
    }

    account.passwordHash = await hashPassword(newPassword);
    account.passwordResetTokenHash = undefined;
    account.passwordResetExpiresAt = undefined;
    account.passwordResetCodeHash = undefined;
    account.passwordResetCodeAttempts = 0;
    await account.save();

    res.set('Cache-Control', 'no-store');
    res.json({ message: 'Your password has been changed successfully.' });
  } catch (error) {
    console.error('Account password change failed:', error.message);
    res.status(500).json({ message: 'Unable to change your password.' });
  }
});

async function sendPasswordResetEmail(email, code) {
  const brevoApiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.SENDER_EMAIL;
  const organizationName = process.env.SENDER_NAME || 'WedRings';
  const subject = `Your ${organizationName} verification code`;
  const text = [
    `Your ${organizationName} verification code is:`,
    '',
    code,
    '',
    'This code expires in 10 minutes. If you did not request this, you can ignore this email.',
    `${organizationName} staff will never ask you for this code by phone, email, or message.`,
  ].join('\n');
  const html = `<p>Your ${organizationName} verification code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:6px">${code}</p><p>This code expires in 10 minutes. If you did not request this, you can ignore this email.</p><p>${organizationName} staff will never ask you for this code by phone, email, or message.</p>`;
  if (brevoApiKey && senderEmail) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoApiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: organizationName,
          email: senderEmail,
        },
        to: [{ email }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('Brevo rejected the password reset email:', JSON.stringify({
        status: response.status,
        code: result.code || '',
        message: result.message || '',
      }));
      throw new Error(result.message || `Brevo email request failed with status ${response.status}.`);
    }
    return;
  }

  if (process.env.VERCEL) {
    throw new Error('BREVO_API_KEY and SENDER_EMAIL must be configured on Vercel.');
  }

  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  if (!smtpConfigured) return;

  const nodemailer = require('nodemailer');
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: email,
    subject,
    text,
    html,
  });
}

app.post('/api/auth/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@gmail\.com$/.test(email)) {
    return res.status(400).json({ message: 'Enter the Gmail address associated with your account.' });
  }
  if (isDatabaseUnavailable(res, 'Password recovery')) return;
  if (isPasswordResetRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) {
    return res.status(429).json({ message: 'Too many reset requests. Please try again later.' });
  }

  const emailConfigured = Boolean(
    (process.env.BREVO_API_KEY && process.env.SENDER_EMAIL)
    || (!process.env.VERCEL && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  );
  if (!emailConfigured && process.env.NODE_ENV === 'production') {
    return res.status(503).json({ message: 'Password reset is temporarily unavailable. Please contact support.' });
  }
  if (!APP_AUTH_TOKEN_SECRET) {
    return res.status(503).json({ message: 'Password recovery is not configured.' });
  }

  try {
    let account;
    let accountRole;
    for (const role of ['applicant', 'admin', 'superadmin']) {
      account = await accountModels[role].findOne({ email });
      if (account) {
        accountRole = role;
        break;
      }
    }
    const responseBody = {
      message: 'If an account exists for that email, a verification code will be sent shortly.',
      developmentVerificationCodeLogged: !emailConfigured,
    };
    if (!account) {
      res.set('Cache-Control', 'no-store');
      return res.json(responseBody);
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const resetCodeHash = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(`${email}:${code}`).digest('hex');
    const Account = accountModels[accountRole];
    await Account.updateOne({ _id: account._id }, {
      $set: {
        passwordResetCodeHash: resetCodeHash,
        passwordResetCodeAttempts: 0,
        passwordResetExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
      $unset: { passwordResetTokenHash: 1 },
    });

    if (emailConfigured) {
      await sendPasswordResetEmail(account.email, code);
    } else {
      console.info(`Development password reset code for ${email}: ${code}`);
    }

    res.set('Cache-Control', 'no-store');
    res.json(responseBody);
  } catch (error) {
    const errorCode = error.code || error.name || 'RESET_REQUEST_ERROR';
    console.error('Password reset request failed:', JSON.stringify({
      code: errorCode,
      command: error.command || '',
      responseCode: error.responseCode || '',
    }));
    const message = errorCode === 'EAUTH'
      ? 'Google rejected the app sender login. Check SMTP_USER and use a Google App Password in SMTP_PASS.'
      : ['EENVELOPE', 'EMESSAGE'].includes(errorCode)
        ? 'Gmail rejected the sender or recipient address. Check SMTP_FROM and the account email.'
        : ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(errorCode)
          ? `The app could not connect to Gmail (${errorCode}). Check network access and the SMTP host/port settings.`
          : `Unable to send or save the verification code (${errorCode}). Please try again later.`;
    res.status(500).json({ message });
  }
});

app.post('/api/auth/verify-reset-code', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const code = String(req.body.code || '').trim();
  if (!/^[^\s@]+@gmail\.com$/.test(email) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ message: 'Enter the Gmail address and six-digit verification code.' });
  }
  if (!APP_AUTH_TOKEN_SECRET) return res.status(503).json({ message: 'Password recovery is not configured.' });
  if (isDatabaseUnavailable(res, 'Password reset')) return;

  try {
    let account;
    let accountRole;
    for (const role of ['applicant', 'admin', 'superadmin']) {
      account = await accountModels[role].findOne({ email });
      if (account) {
        accountRole = role;
        break;
      }
    }
    if (!account || !account.passwordResetCodeHash || !account.passwordResetExpiresAt
      || account.passwordResetExpiresAt <= new Date() || account.passwordResetCodeAttempts >= 5) {
      return res.status(400).json({ message: 'The verification code is invalid or expired. Request a new code and try again.' });
    }

    const suppliedCodeHash = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(`${email}:${code}`).digest();
    const expectedCodeHash = Buffer.from(account.passwordResetCodeHash, 'hex');
    const Account = accountModels[accountRole];
    if (expectedCodeHash.length !== suppliedCodeHash.length || !crypto.timingSafeEqual(expectedCodeHash, suppliedCodeHash)) {
      const attempts = (account.passwordResetCodeAttempts || 0) + 1;
      if (attempts >= 5) {
        await Account.updateOne({ _id: account._id, passwordResetCodeHash: account.passwordResetCodeHash }, {
          $set: { passwordResetCodeAttempts: attempts },
          $unset: { passwordResetCodeHash: 1, passwordResetExpiresAt: 1 },
        });
      } else {
        await Account.updateOne({ _id: account._id, passwordResetCodeHash: account.passwordResetCodeHash }, {
          $set: { passwordResetCodeAttempts: attempts },
        });
      }
      return res.status(400).json({ message: 'The verification code is invalid or expired. Request a new code and try again.' });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(resetToken).digest('hex');
    const updated = await Account.updateOne({
      _id: account._id,
      passwordResetCodeHash: account.passwordResetCodeHash,
      passwordResetCodeAttempts: { $lt: 5 },
      passwordResetExpiresAt: { $gt: new Date() },
    }, {
      $set: {
        passwordResetTokenHash: resetTokenHash,
        passwordResetCodeAttempts: 0,
        passwordResetExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
      $unset: { passwordResetCodeHash: 1 },
    });
    if (!updated.matchedCount) {
      return res.status(400).json({ message: 'The verification code is invalid or expired. Request a new code and try again.' });
    }

    res.set('Cache-Control', 'no-store');
    res.json({ resetToken, message: 'Verification successful. Choose a new password.' });
  } catch (error) {
    console.error('Password reset code verification failed:', error.message);
    res.status(500).json({ message: 'Unable to verify the code. Please try again later.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ message: 'This password reset link is invalid or has expired.' });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ message: 'Password must be between 8 and 128 characters.' });
  }
  if (!APP_AUTH_TOKEN_SECRET) return res.status(503).json({ message: 'Password recovery is not configured.' });
  if (isDatabaseUnavailable(res, 'Password reset')) return;

  try {
    const tokenHash = crypto.createHmac('sha256', APP_AUTH_TOKEN_SECRET).update(token).digest('hex');
    const passwordHash = await hashPassword(password);
    let updated = false;
    for (const role of ['applicant', 'admin', 'superadmin']) {
      const result = await accountModels[role].updateOne({
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
      }, {
        $set: { passwordHash, passwordResetCodeAttempts: 0 },
        $unset: {
          passwordResetTokenHash: 1,
          passwordResetExpiresAt: 1,
          passwordResetCodeHash: 1,
        },
      });
      if (result.matchedCount) {
        updated = true;
        break;
      }
    }
    if (!updated) return res.status(400).json({ message: 'This password reset link is invalid or has expired.' });
    res.set('Cache-Control', 'no-store');
    res.json({ message: 'Your password has been reset. You can now log in.' });
  } catch (error) {
    console.error('Password reset failed:', error.message);
    res.status(500).json({ message: 'Unable to reset the password.' });
  }
});

// Base route
app.get('/', (req, res) => {
  res.send('The WedRings API is fully active.');
});

function isValidAppointmentDate(value) {
  return isValidDateKey(value);
}

function isValidMarriageDissolutionDate(form, person) {
  const day = Number(form[`${person}DissolutionDay`]);
  const month = Number(form[`${person}DissolutionMonth`]);
  const year = Number(form[`${person}DissolutionYear`]);
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)
    || day < 1 || day > 31 || month < 1 || month > 12 || year < 1 || year > 9999) return false;

  const inputDateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(`${inputDateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  const dateKey = date.toISOString().slice(0, 10);
  return dateKey === inputDateKey && dateKey <= getManilaDateKey();
}

async function getOccupiedAppointmentCounts(startDate, endDate, excludeApplicationId) {
  const dateRange = { $gte: startDate, $lt: endDate };
  const filter = {
    $or: [
      { preferredAppointmentDate: dateRange },
      { 'applicationData.preferredAppointmentDate': dateRange },
      { appointmentDate: dateRange },
    ],
  };
  if (excludeApplicationId) filter._id = { $ne: excludeApplicationId };

  const applications = await Application.find(filter)
    .select('_id preferredAppointmentDate preferredAppointmentTime appointmentDate appointmentTime applicationData')
    .lean();
  const validTimes = new Set(APPOINTMENT_TIME_OPTIONS.map(({ value }) => value));
  const bookingsBySlot = new Map();

  applications.forEach((application) => {
    const applicationData = application.applicationData || {};
    const hasAssignedAppointment = application.appointmentDate
      && application.appointmentDate !== 'To be assigned by office';
    const records = hasAssignedAppointment
      ? [[application.appointmentDate, application.appointmentTime]]
      : [[
        application.preferredAppointmentDate || applicationData.preferredAppointmentDate,
        application.preferredAppointmentTime || applicationData.preferredAppointmentTime,
      ]];
    records.forEach(([dateValue, time]) => {
      const date = toAppointmentDateKey(dateValue);
      if (!date || date < startDate || date >= endDate || !validTimes.has(time)) return;
      const slotKey = `${date}|${time}`;
      if (!bookingsBySlot.has(slotKey)) bookingsBySlot.set(slotKey, new Set());
      bookingsBySlot.get(slotKey).add(String(application._id));
    });
  });

  return new Map([...bookingsBySlot.entries()].map(([slot, applicationIds]) => [slot, applicationIds.size]));
}

function getAppointmentDateBlockMessage(dateAvailability) {
  if (dateAvailability.reason === 'minimum-notice') {
    return `Appointments must be booked at least ${MINIMUM_APPOINTMENT_NOTICE_DAYS} days in advance.`;
  }
  if (dateAvailability.reason === 'weekend') return 'Appointments are unavailable on weekends.';
  if (dateAvailability.reason === 'holiday') {
    return `Appointments are unavailable on ${dateAvailability.holidayName || 'this holiday'}.`;
  }
  return 'Choose a valid appointment date.';
}

function createAppointmentSlots(date, bookingCounts, dateAvailability) {
  return APPOINTMENT_TIME_OPTIONS.map((slot) => ({
    ...slot,
    ...getAppointmentSlotAvailability(
      bookingCounts.get(`${date}|${slot.value}`) || 0,
      dateAvailability.available,
    ),
  }));
}

app.get('/api/appointment-slots', requireRoles(['applicant']), async (req, res) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (!isValidAppointmentDate(date)) {
      return res.status(400).json({ message: 'Choose a valid appointment date.' });
    }

    const excludeApplicationId = typeof req.query.excludeApplicationId === 'string'
      ? req.query.excludeApplicationId.trim()
      : '';
    if (excludeApplicationId) {
      if (!mongoose.isValidObjectId(excludeApplicationId)) {
        return res.status(400).json({ message: 'The application identifier is invalid.' });
      }
      const ownApplication = await Application.exists({
        _id: excludeApplicationId,
        applicantEmail: req.user.email,
      });
      if (!ownApplication) return res.status(404).json({ message: 'Application not found.' });
    }

    const holidays = await OfficeHoliday.find({ date }).select('date name').lean();
    const dateAvailability = getAppointmentDateAvailability(date, {
      todayKey: getManilaDateKey(),
      holidays,
    });
    const bookingCounts = await getOccupiedAppointmentCounts(
      date,
      addDateDays(date, 1),
      excludeApplicationId || undefined,
    );
    res.set('Cache-Control', 'no-store');
    res.json({
      date,
      dateAvailability,
      slots: createAppointmentSlots(date, bookingCounts, dateAvailability),
    });
  } catch (error) {
    console.error('Unable to load appointment availability:', error.message);
    res.status(500).json({ message: 'Unable to load appointment availability.' });
  }
});

app.get('/api/appointment-calendar', requireRoles(['applicant', 'admin', 'superadmin']), async (req, res) => {
  try {
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const dates = getMonthDateKeys(month);
    if (dates.length === 0) return res.status(400).json({ message: 'Choose a valid calendar month.' });

    const startDate = dates[0];
    const endDate = new Date(`${month}-01T00:00:00Z`);
    endDate.setUTCMonth(endDate.getUTCMonth() + 1);
    const endDateKey = endDate.toISOString().slice(0, 10);
    const [holidays, bookingCounts] = await Promise.all([
      OfficeHoliday.find({ date: { $gte: startDate, $lt: endDateKey } }).select('date name').lean(),
      getOccupiedAppointmentCounts(startDate, endDateKey),
    ]);
    const todayKey = getManilaDateKey();
    const days = dates.map((date) => {
      const dateAvailability = getAppointmentDateAvailability(date, { todayKey, holidays });
      const slots = createAppointmentSlots(date, bookingCounts, dateAvailability);
      const full = slots.every((slot) => slot.remaining === 0);
      return {
        date,
        ...dateAvailability,
        available: dateAvailability.available && !full,
        disabledReason: dateAvailability.reason || (full ? 'fully-booked' : ''),
        slots,
      };
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      month,
      minimumDate: getMinimumAppointmentDateKey(todayKey),
      capacityPerSlot: APPOINTMENT_CAPACITY_PER_SLOT,
      days,
      holidays,
    });
  } catch (error) {
    console.error('Unable to load appointment calendar:', error.message);
    res.status(500).json({ message: 'Unable to load appointment calendar.' });
  }
});

app.get('/api/office-holidays', requireRoles(['admin', 'superadmin']), async (req, res) => {
  const year = String(req.query.year || '').trim();
  if (!/^\d{4}$/.test(year)) return res.status(400).json({ message: 'Choose a valid holiday year.' });
  try {
    const holidays = await OfficeHoliday.find({
      date: { $gte: `${year}-01-01`, $lt: `${Number(year) + 1}-01-01` },
    }).sort({ date: 1 }).lean();
    res.set('Cache-Control', 'no-store');
    res.json(holidays);
  } catch (error) {
    console.error('Unable to load office holidays:', error.message);
    res.status(500).json({ message: 'Unable to load office holidays.' });
  }
});

app.post('/api/office-holidays', requireRoles(['admin', 'superadmin']), async (req, res) => {
  const date = String(req.body.date || '').trim();
  const name = String(req.body.name || '').trim();
  if (!isValidAppointmentDate(date) || !name || name.length > 120) {
    return res.status(400).json({ message: 'Enter a valid holiday date and name (120 characters or fewer).' });
  }
  try {
    const holiday = await OfficeHoliday.create({ date, name });
    res.status(201).json(holiday);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'A holiday is already listed for that date.' });
    console.error('Unable to save office holiday:', error.message);
    res.status(500).json({ message: 'Unable to save the office holiday.' });
  }
});

app.delete('/api/office-holidays/:id', requireRoles(['admin', 'superadmin']), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'The holiday identifier is invalid.' });
  try {
    const holiday = await OfficeHoliday.findByIdAndDelete(req.params.id).lean();
    if (!holiday) return res.status(404).json({ message: 'Office holiday not found.' });
    res.json({ message: 'Office holiday removed.' });
  } catch (error) {
    console.error('Unable to remove office holiday:', error.message);
    res.status(500).json({ message: 'Unable to remove the office holiday.' });
  }
});

app.post('/api/applications', requireRoles(['applicant']), async (req, res) => {
  let claimedApplicationId;
  let applicationCreated = false;
  const uploadedDocumentReferences = [];
  try {
    const clientSubmissionId = String(req.body.clientSubmissionId || '').trim();
    if (clientSubmissionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientSubmissionId)) {
      return res.status(400).json({ message: 'The application submission identifier is invalid.' });
    }
    if (clientSubmissionId) {
      const existingSubmission = await Application.findOne({
        applicantEmail: req.user.email,
        clientSubmissionId,
      }).lean();
      if (existingSubmission) return res.json(await hydrateApplicationDocumentReferences(existingSubmission));
    }

    const submittedApplicationData = req.body.applicationData && typeof req.body.applicationData === 'object'
      && !Array.isArray(req.body.applicationData)
      ? req.body.applicationData
      : req.body;
    if (req.body.documents !== undefined
      && (!req.body.documents || typeof req.body.documents !== 'object' || Array.isArray(req.body.documents))) {
      return res.status(400).json({ message: 'Application documents must be uploaded as PDF files only.' });
    }
    if (!req.body.documents?.couplePhotoBanns) {
      return res.status(400).json({ message: 'Upload a PDF containing the couple photo for the Marriage Banns.' });
    }
    let totalDocumentBytes = 0;
    const documentBuffers = new Map();
    for (const [documentKey, document] of Object.entries(req.body.documents || {})) {
      const documentData = getPdfDataFromDataUrl(document);
      if (!documentData) {
        return res.status(400).json({ message: 'Application documents must be valid PDF files only.' });
      }
      if (documentData.length > MAX_APPLICATION_DOCUMENT_BYTES) {
        return res.status(413).json({ message: 'Each application document must be 20 MB or smaller.' });
      }
      totalDocumentBytes += documentData.length;
      if (totalDocumentBytes > 50 * 1024 * 1024) {
        return res.status(413).json({ message: 'Application documents together must be 50 MB or smaller.' });
      }
      documentBuffers.set(documentKey, documentData);
    }
    for (const person of ['groom', 'bride']) {
      const age = getApplicantAgeFromForm(submittedApplicationData, person);
      if (age === null) {
        return res.status(400).json({ message: `Enter a valid birth date for the ${person}.` });
      }
      if (age < 18) {
        return res.status(400).json({ message: `The ${person} must be at least 18 years old to marry.` });
      }
      if (!getAllowedCivilStatuses(submittedApplicationData[`${person}Citizenship`])
        .includes(submittedApplicationData[`${person}CivilStatus`])) {
        return res.status(400).json({
          message: `Select a valid civil status for the ${person}. Divorced is only allowed for foreign citizens.`,
        });
      }
      const citizenship = String(submittedApplicationData[`${person}Citizenship`] || '').trim().toLowerCase();
      if (['naturalized filipino', 'dual citizen'].includes(citizenship)) {
        const applicantLabel = person === 'groom' ? 'Groom' : 'Bride';
        if (!req.body.documents?.[`philippineCitizenshipProof${applicantLabel}`]) {
          return res.status(400).json({ message: `Upload proof of Philippine citizenship for the ${person}.` });
        }
      }
      const dissolutionMethod = DISSOLUTION_METHOD_BY_CIVIL_STATUS[
        submittedApplicationData[`${person}CivilStatus`]
      ];
      if (dissolutionMethod) {
        submittedApplicationData[`${person}PreviouslyMarried`] = 'Yes';
        submittedApplicationData[`${person}DissolutionMethod`] = dissolutionMethod;
        submittedApplicationData[`${person}DissolutionMethodOther`] = '';
        const applicantLabel = person === 'groom' ? 'Groom' : 'Bride';
        if (!isValidMarriageDissolutionDate(submittedApplicationData, person)) {
          return res.status(400).json({
            message: `Enter a valid marriage dissolution date for the ${person}.`,
          });
        }
        const requiredDissolutionLocationFields = [
          `${person}DissolutionCountry`,
          `${person}DissolutionProvince`,
          `${person}DissolutionCity`,
        ];
        if (requiredDissolutionLocationFields.some((field) => !String(submittedApplicationData[field] || '').trim())) {
          return res.status(400).json({
            message: `Enter the place of ${dissolutionMethod.toLowerCase()} for the ${person}.`,
          });
        }
        if (dissolutionMethod === 'Death of spouse' && !req.body.documents?.[`deathCertificate${applicantLabel}`]) {
          return res.status(400).json({ message: `Upload the death certificate for the ${person}.` });
        }
        if (['Annulment', 'Divorce'].includes(dissolutionMethod)
          && !req.body.documents?.[`divorceDecree${applicantLabel}`]) {
          return res.status(400).json({
            message: `Upload the court order or judicial decree for the ${person}.`,
          });
        }
      } else {
        submittedApplicationData[`${person}PreviouslyMarried`] = 'No';
        submittedApplicationData[`${person}DissolutionMethod`] = '';
        submittedApplicationData[`${person}DissolutionMethodOther`] = '';
      }
      const fatherStatus = submittedApplicationData[`${person}FatherStatus`];
      const motherStatus = submittedApplicationData[`${person}MotherStatus`];
      if (!['Alive', 'Deceased'].includes(fatherStatus) || !['Alive', 'Deceased'].includes(motherStatus)) {
        return res.status(400).json({ message: `Select whether both parents of the ${person} are alive or deceased.` });
      }
      const bothParentsDeceased = fatherStatus === 'Deceased' && motherStatus === 'Deceased';
      if (bothParentsDeceased && age <= 24) {
        const guardianDocumentKey = age <= 20 ? `guardianConsent${person === 'groom' ? 'Groom' : 'Bride'}` : `guardianAdvice${person === 'groom' ? 'Groom' : 'Bride'}`;
        const affidavitDocumentKey = `guardianAffidavit${person === 'groom' ? 'Groom' : 'Bride'}`;
        const documents = req.body.documents && typeof req.body.documents === 'object'
          ? req.body.documents
          : {};
        const guardianName = String(submittedApplicationData[`${person}AdvisorName`] || '').trim();
        const guardianRelationship = String(submittedApplicationData[`${person}AdvisorRelationship`] || '').trim();
        if (!guardianName || !guardianRelationship || !documents[guardianDocumentKey] || !documents[affidavitDocumentKey]) {
          return res.status(400).json({
            message: `Provide the nearest of kin / guardian's consent or advice and affidavit for the ${person}.`,
          });
        }
      }
    }

    // Applicants submit a preferred date/time, while the office assigns the
    // actual appointment later. Validate the preference instead of the
    // "To be assigned by office" placeholder stored in appointmentDate.
    const preferredAppointmentDate = String(req.body.preferredAppointmentDate || req.body.appointmentDate || '').trim();
    const preferredAppointmentTime = String(req.body.preferredAppointmentTime || req.body.appointmentTime || '').trim();
    if (!isValidAppointmentDate(preferredAppointmentDate)) {
      return res.status(400).json({ message: 'Enter a valid appointment date.' });
    }
    if (!APPOINTMENT_TIME_OPTIONS.some(({ value }) => value === preferredAppointmentTime)) {
      return res.status(400).json({ message: 'Enter a valid appointment time.' });
    }

    const holidays = await OfficeHoliday.find({ date: preferredAppointmentDate }).select('date name').lean();
    const dateAvailability = getAppointmentDateAvailability(preferredAppointmentDate, {
      todayKey: getManilaDateKey(),
      holidays,
    });
    if (!dateAvailability.available) {
      return res.status(400).json({ message: getAppointmentDateBlockMessage(dateAvailability) });
    }

    const occupiedCounts = await getOccupiedAppointmentCounts(
      preferredAppointmentDate,
      addDateDays(preferredAppointmentDate, 1),
    );
    if ((occupiedCounts.get(`${preferredAppointmentDate}|${preferredAppointmentTime}`) || 0) >= APPOINTMENT_CAPACITY_PER_SLOT) {
      return res.status(409).json({ message: 'That appointment time is fully booked. Choose another time.' });
    }

    claimedApplicationId = new mongoose.Types.ObjectId();
    let accountClaim = await ApplicantAccount.findOneAndUpdate(
      { _id: req.user.id, activeApplicationId: { $exists: false } },
      { $set: { activeApplicationId: claimedApplicationId, activeApplicationClaimedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();

    if (!accountClaim) {
      const currentAccount = await ApplicantAccount.findById(req.user.id)
        .select('activeApplicationId activeApplicationClaimedAt updatedAt')
        .lean();
      const claimCreatedAt = currentAccount?.activeApplicationClaimedAt || currentAccount?.updatedAt;
      const claimIsStale = currentAccount?.activeApplicationId
        && claimCreatedAt
        && Date.now() - new Date(claimCreatedAt).getTime() >= APPLICATION_CLAIM_TIMEOUT_MS;

      if (claimIsStale) {
        const staleClaimFilter = {
          _id: req.user.id,
          activeApplicationId: currentAccount.activeApplicationId,
          updatedAt: currentAccount.updatedAt,
        };
        if (currentAccount.activeApplicationClaimedAt) {
          staleClaimFilter.activeApplicationClaimedAt = currentAccount.activeApplicationClaimedAt;
        } else {
          staleClaimFilter.activeApplicationClaimedAt = { $exists: false };
        }

        await ApplicantAccount.updateOne(staleClaimFilter, {
          $unset: { activeApplicationId: 1, activeApplicationClaimedAt: 1 },
        });
        accountClaim = await ApplicantAccount.findOneAndUpdate(
          { _id: req.user.id, activeApplicationId: { $exists: false } },
          { $set: { activeApplicationId: claimedApplicationId, activeApplicationClaimedAt: new Date() } },
          { returnDocument: 'after' },
        ).lean();
      }
    }

    if (!accountClaim) {
      claimedApplicationId = null;
      return res.status(409).json({
        message: 'An application submission is already in progress for this account. Wait a moment and try again.',
      });
    }

    const applicationData = req.body.applicationData && typeof req.body.applicationData === 'object' && !Array.isArray(req.body.applicationData)
      ? { ...req.body.applicationData, paymentMethod: FIXED_PAYMENT_METHOD, paymentAmount: FIXED_PAYMENT_AMOUNT }
      : req.body.applicationData;
    const applicantFields = { ...req.body };
    delete applicantFields.secondAppointmentDate;
    delete applicantFields.secondAppointmentTime;
    delete applicantFields.firstCounselingApprovedAt;
    delete applicantFields.firstAppointmentAttendanceStatus;
    delete applicantFields.firstAppointmentAttendanceAt;
    delete applicantFields.firstCounselingDate;
    delete applicantFields.firstCounselingTime;
    delete applicantFields.firstCounselingCompletedAt;
    delete applicantFields.postingStartDate;
    delete applicantFields.secondAppointmentReminderClaimedAt;
    delete applicantFields.secondAppointmentReminderSentAt;
    delete applicantFields.appointmentSlotKey;
    delete applicantFields.appointmentReference;
    applicantFields.documents = {};
    for (const [documentKey, documentBuffer] of documentBuffers) {
      const reference = await storeApplicationDocument(
        documentBuffer,
        claimedApplicationId,
        documentKey,
      );
      uploadedDocumentReferences.push(reference);
      applicantFields.documents[documentKey] = reference;
    }
    const appointmentReference = await allocateAppointmentReference(preferredAppointmentDate);
    let application;
    for (let lane = 1; lane <= APPOINTMENT_CAPACITY_PER_SLOT; lane += 1) {
      try {
        application = await Application.create({
          ...applicantFields,
          _id: claimedApplicationId,
          applicantEmail: req.user.email,
          ...(clientSubmissionId ? { clientSubmissionId } : {}),
          preferredAppointmentDate,
          preferredAppointmentTime,
          appointmentSlotKey: getAppointmentSlotKey(preferredAppointmentDate, preferredAppointmentTime, lane),
          appointmentReference,
          status: 'For Review',
          paymentMethod: FIXED_PAYMENT_METHOD,
          paymentAmount: FIXED_PAYMENT_AMOUNT,
          applicationData,
        });
        applicationCreated = true;
        break;
      } catch (error) {
        if (error.code === 11000 && error.keyPattern?.appointmentSlotKey) continue;
        throw error;
      }
    }
    if (!application) {
      await ApplicantAccount.updateOne(
        { _id: req.user.id, activeApplicationId: claimedApplicationId },
        { $unset: { activeApplicationId: 1, activeApplicationClaimedAt: 1 } },
      );
      claimedApplicationId = null;
      await Promise.all(uploadedDocumentReferences.map(async (reference) => {
        try {
          await deleteApplicationDocument(reference);
        } catch (cleanupError) {
          console.error('Unable to remove an unclaimed application document:', cleanupError.message);
        }
      }));
      return res.status(409).json({ message: 'That appointment time was just fully booked. Choose another time.' });
    }
    await ApplicantAccount.updateOne(
      { _id: req.user.id, activeApplicationId: claimedApplicationId },
      { $unset: { activeApplicationId: 1, activeApplicationClaimedAt: 1 } },
    );
    claimedApplicationId = null;
    const notificationDelivery = await sendApplicantNotification(
      application,
      'Application received',
      `We received the marriage license application for ${getCoupleNames(application)}. You can follow updates in your WedRings account.`,
      'submitted',
    );
    const applicationResponse = application.toObject({ flattenMaps: true });
    applicationResponse.documents = req.body.documents || {};
    res.status(201).json({ ...applicationResponse, notificationDelivery });
  } catch (error) {
    if (!applicationCreated) {
      await Promise.all(uploadedDocumentReferences.map(async (reference) => {
        try {
          await deleteApplicationDocument(reference);
        } catch (cleanupError) {
          console.error('Unable to remove an unclaimed application document:', cleanupError.message);
        }
      }));
    }
    if (claimedApplicationId) {
      await ApplicantAccount.updateOne(
        { _id: req.user.id, activeApplicationId: claimedApplicationId },
        { $unset: { activeApplicationId: 1, activeApplicationClaimedAt: 1 } },
      );
    }
    if (error.code === 11000 && error.keyPattern?.clientSubmissionId) {
      const existingSubmission = await Application.findOne({
        applicantEmail: req.user.email,
        clientSubmissionId: String(req.body.clientSubmissionId || '').trim(),
      }).lean();
      if (existingSubmission) return res.json(await hydrateApplicationDocumentReferences(existingSubmission));
    }
    res.status(400).json({ message: 'Unable to save application.', error: error.message });
  }
});

app.get('/api/applications', requireRoles(['applicant', 'admin', 'superadmin']), async (req, res) => {
  try {
    const filter = req.user.role === 'applicant' ? { applicantEmail: req.user.email } : {};
    const applicationQuery = Application.find(filter).sort({ createdAt: -1 });
    if (req.user.role !== 'applicant') {
      applicationQuery.select('-documents -paymentReceipt');
    }
    const applications = await applicationQuery.lean();
    const responseApplications = req.user.role === 'applicant'
      ? await Promise.all(applications.map(hydrateApplicationDocumentReferences))
      : applications;
    res.set('Cache-Control', 'no-store');
    res.json(responseApplications);
  } catch (error) {
    console.error('Unable to load applications:', error.message);
    res.status(500).json({ message: 'Unable to load applications.', error: error.message });
  }
});

app.get('/api/applications/returning-applicant', requireRoles(['applicant']), async (req, res) => {
  const searchName = String(req.query.name || '').trim();
  if (searchName.length < 3 || searchName.length > 200) {
    return res.status(400).json({ message: 'Enter the applicant’s full name to search.' });
  }

  const normalizeName = (value) => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const requestedName = normalizeName(searchName);
  const returningFields = [
    'FirstName',
    'MiddleName',
    'LastName',
    'Suffix',
    'Dob',
    'DobDay',
    'DobMonth',
    'DobYear',
    'BirthPlaceCity',
    'BirthPlaceProvince',
    'BirthPlaceCountry',
    'BirthPlaceZipCode',
    'Gender',
    'Citizenship',
    'CivilStatus',
    'Religion',
    'ResidenceHouseNo',
    'ResidenceStreet',
    'ResidenceBarangay',
    'ResidenceCity',
    'ResidenceProvince',
    'ResidenceCountry',
    'ResidenceZipCode',
    'Mobile',
    'Email',
    'FatherFirstName',
    'FatherMiddleName',
    'FatherLastName',
    'MotherMaidenFirstName',
    'MotherMaidenMiddleName',
    'MotherMaidenLastName',
  ];
  const projection = ['groom', 'bride'].flatMap((prefix) => [
    ...['FullName', ...returningFields].map((field) => `${prefix}${field}`),
    ...['FullName', ...returningFields].map((field) => `applicationData.${prefix}${field}`),
  ]).join(' ');

  try {
    const previousApplications = await Application.find({ applicantEmail: req.user.email })
      .sort({ createdAt: -1 })
      .select(projection)
      .lean();

    for (const application of previousApplications) {
      const applicationData = application.applicationData || {};
      for (const prefix of ['groom', 'bride']) {
        const applicantName = (field) => {
          const nestedValue = applicationData[`${prefix}${field}`];
          return nestedValue !== undefined && nestedValue !== null && nestedValue !== ''
            ? nestedValue
            : application[`${prefix}${field}`];
        };
        const nameParts = ['FirstName', 'MiddleName', 'LastName', 'Suffix']
          .map((field) => applicantName(field))
          .filter(Boolean);
        const storedName = applicantName('FullName') || nameParts.join(' ');
        const nameVariants = [
          storedName,
          [applicantName('FirstName'), applicantName('LastName')].filter(Boolean).join(' '),
        ];
        if (!nameVariants.some((candidate) => normalizeName(candidate) === requestedName)) continue;

        const fields = Object.fromEntries(returningFields
          .map((field) => [field, applicantName(field)])
          .filter(([, value]) => value !== undefined && value !== null && value !== ''));
        res.set('Cache-Control', 'no-store');
        return res.json({ found: true, matchedName: storedName, fields });
      }
    }

    res.set('Cache-Control', 'no-store');
    return res.json({ found: false });
  } catch (error) {
    console.error('Unable to search returning applicant records:', error.message);
    return res.status(500).json({ message: 'Unable to search previous applications.' });
  }
});

app.get('/api/applications/:id', requireRoles(['applicant', 'admin', 'superadmin']), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'The application identifier is invalid.' });
  }
  try {
    const filter = req.user.role === 'applicant'
      ? { _id: req.params.id, applicantEmail: req.user.email }
      : { _id: req.params.id };
    const application = await Application.findOne(filter).lean();

    if (!application) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    res.set('Cache-Control', 'no-store');
    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    console.error('Unable to load application details:', error.message);
    res.status(500).json({ message: 'Unable to load application details.', error: error.message });
  }
});

app.get('/api/applications/:id/print', requireRoles(['applicant', 'admin', 'superadmin']), async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).lean();
    if (!application || (req.user.role === 'applicant'
      && String(application.applicantEmail || '').trim().toLowerCase() !== req.user.email.toLowerCase())) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    const printForm = await buildPrintFormDocument(application);
    res.set('Cache-Control', 'no-store');
    res.type('html').send(printForm);
  } catch (error) {
    console.error('Application print form error:', error.message);
    res.status(500).json({
      message: 'Unable to prepare the application print form.',
      ...(process.env.NODE_ENV !== 'production' ? { error: error.message } : {}),
    });
  }
});

app.put('/api/applications/:id/payment-receipt', requireRoles(['applicant']), async (req, res) => {
  try {
    if (isDatabaseUnavailable(res, 'Payment receipt upload')) return;

    const receipt = req.body.receipt;
    const receiptData = getPdfDataFromDataUrl(receipt);
    if (!receiptData) {
      return res.status(400).json({ message: 'Upload a valid PDF receipt only.' });
    }
    if (receiptData.length > 5 * 1024 * 1024) {
      return res.status(400).json({ message: 'The receipt must be no larger than 5 MB.' });
    }

    const application = await Application.findOneAndUpdate(
      { _id: req.params.id, applicantEmail: req.user.email },
      {
        $set: { paymentReceipt: receipt },
        $unset: { 'notificationReads.paymentReceipt': 1 },
      },
      { new: true, runValidators: true },
    ).lean();

    if (!application) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    const notificationDelivery = await sendApplicantNotification(
      application,
      'Payment receipt received',
      `We received the payment receipt for ${getCoupleNames(application)}. Please wait while the office verifies it. We will share the result in your WedRings account and by email.`,
      'paymentReceipt',
    );
    res.set('Cache-Control', 'no-store');
    res.json({
      ...(await hydrateApplicationDocumentReferences(application)),
      notificationDelivery,
    });
  } catch (error) {
    res.status(400).json({ message: 'Unable to save the payment receipt.', error: error.message });
  }
});

app.put('/api/applications/:id/admin-information', requireRoles(['admin', 'superadmin']), async (req, res) => {
  try {
    const applicationData = req.body.applicationData;
    if (!applicationData || typeof applicationData !== 'object' || Array.isArray(applicationData)) {
      return res.status(400).json({ message: 'Provide applicant information to update.' });
    }

    const entries = Object.entries(applicationData);
    if (!entries.length || entries.some(([key, value]) => (
      !/^(groom|bride)[A-Za-z0-9]*$/.test(key)
      || !['string', 'number', 'boolean'].includes(typeof value)
      || String(value).length > 5000
    ))) {
      return res.status(400).json({ message: 'Applicant information contains an invalid field or value.' });
    }

    const existingApplication = await Application.findById(req.params.id).lean();
    if (!existingApplication) return res.status(404).json({ message: 'Application not found.' });

    const currentData = existingApplication.applicationData && typeof existingApplication.applicationData === 'object'
      && !Array.isArray(existingApplication.applicationData)
      ? existingApplication.applicationData
      : {};
    const updatedData = {
      ...currentData,
      ...Object.fromEntries(entries.map(([key, value]) => [key, String(value)])),
    };
    for (const person of ['groom', 'bride']) {
      const civilStatus = String(updatedData[`${person}CivilStatus`] || '').trim();
      if (civilStatus && !getAllowedCivilStatuses(updatedData[`${person}Citizenship`]).includes(civilStatus)) {
        return res.status(400).json({
          message: `Select a valid civil status for the ${person}. Divorced is only allowed for foreign citizens.`,
        });
      }
      if (updatedData[`${person}PreviouslyMarried`] === 'Yes'
        && !isValidMarriageDissolutionDate(updatedData, person)) {
        return res.status(400).json({
          message: `Enter a valid marriage dissolution date for the ${person}.`,
        });
      }
      if (updatedData[`${person}PreviouslyMarried`] === 'Yes'
        && updatedData[`${person}DissolutionMethod`] === 'Other'
        && (typeof updatedData[`${person}DissolutionMethodOther`] !== 'string'
          || !updatedData[`${person}DissolutionMethodOther`].trim()
          || updatedData[`${person}DissolutionMethodOther`].length > 200)) {
        return res.status(400).json({
          message: `Describe how the marriage was dissolved for the ${person} (200 characters or fewer).`,
        });
      }
      const dateKeys = ['DobMonth', 'DobDay', 'DobYear'].map((part) => `${person}${part}`);
      const dateParts = dateKeys.map((key) => String(updatedData[key] || '').trim());
      const hasDateFields = dateKeys.some((key) => key in updatedData);
      if (hasDateFields && dateParts.some(Boolean) && !dateParts.every(Boolean)) {
        return res.status(400).json({ message: `Enter a complete date of birth for the ${person}.` });
      }
    }

    const updatedFields = { applicationData: updatedData };

    for (const person of ['groom', 'bride']) {
      const nameParts = ['FirstName', 'MiddleName', 'LastName', 'Suffix']
        .map((part) => String(updatedData[`${person}${part}`] || '').trim())
        .filter(Boolean);
      const hasNameParts = ['FirstName', 'LastName'].some((part) => `${person}${part}` in updatedData);
      const dateParts = ['DobMonth', 'DobDay', 'DobYear']
        .map((part) => String(updatedData[`${person}${part}`] || '').trim());
      const hasDateParts = ['DobMonth', 'DobDay', 'DobYear']
        .some((part) => `${person}${part}` in updatedData);
      const fullName = hasNameParts ? nameParts.join(' ') : String(updatedData[`${person}FullName`] || existingApplication[`${person}FullName`] || '');
      const dateOfBirth = hasDateParts && dateParts.every(Boolean)
        ? `${dateParts[0]}/${dateParts[1]}/${dateParts[2]}`
        : hasDateParts
          ? ''
          : String(updatedData[`${person}Dob`] || existingApplication[`${person}Dob`] || '');

      updatedData[`${person}FullName`] = fullName;
      updatedData[`${person}Dob`] = dateOfBirth;
      updatedFields[`${person}FullName`] = fullName;
      updatedFields[`${person}Dob`] = dateOfBirth;
      for (const suffix of ['Gender', 'CivilStatus', 'Mobile', 'Email']) {
        updatedFields[`${person}${suffix}`] = String(
          updatedData[`${person}${suffix}`] ?? existingApplication[`${person}${suffix}`] ?? '',
        );
      }
    }

    const update = { $set: updatedFields };
    if (existingApplication.status === 'For Review') {
      update.$set.initialReviewStatus = 'Pending';
      update.$unset = {
        initialReviewNote: 1,
        initialReviewBy: 1,
        initialReviewAt: 1,
      };
    }

    const application = await Application.findByIdAndUpdate(
      {
        _id: req.params.id,
        [`documents.${documentKey}`]: previousReference,
      },
      update,
      { new: true, runValidators: true },
    ).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });

    await recordAdminAction(req, {
      action: 'application.information.updated',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(application),
      details: { fields: entries.map(([key]) => key) },
    });
    res.set('Cache-Control', 'no-store');
    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update applicant information.');
  }
});

app.put('/api/applications/:id/initial-review', requireRoles(['admin']), async (req, res) => {
  try {
    const { reviewStatus, reviewNote = '' } = req.body;
    const existingApplication = await Application.findById(req.params.id).lean();
    if (!existingApplication) return res.status(404).json({ message: 'Application not found.' });

    const validationError = validateInitialReview(existingApplication, reviewStatus, reviewNote);
    if (validationError) return res.status(validationError.status).json({ message: validationError.message });

    const update = {
      $set: {
        initialReviewStatus: reviewStatus,
        initialReviewBy: req.user.id,
        initialReviewAt: new Date(),
      },
      $unset: { 'notificationReads.initialReview': 1 },
    };
    if (reviewStatus === 'Needs Changes') {
      update.$set.initialReviewNote = String(reviewNote).trim();
    } else {
      update.$unset.initialReviewNote = 1;
    }

    const application = await Application.findByIdAndUpdate(
      req.params.id,
      update,
      { new: true, runValidators: true },
    ).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });

    await recordAdminAction(req, {
      action: 'application.initial-review.updated',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(application),
      details: { reviewStatus },
    });

    const coupleNames = getCoupleNames(application);
    const notification = reviewStatus === 'Approved'
      ? {
        title: 'Initial application review complete',
        message: `The initial review of the marriage license application for ${coupleNames} is complete. It has been sent to the Super Admin for a final decision.`,
      }
      : {
        title: 'Application corrections needed',
        message: `Please update the marriage license application for ${coupleNames}. Staff instructions: ${application.initialReviewNote}`,
      };
    const notificationDelivery = await sendApplicantNotification(
      application,
      notification.title,
      notification.message,
      'initialApplicationReview',
    );
    res.json({
      ...(await hydrateApplicationDocumentReferences(application)),
      notificationDelivery,
    });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update the initial application review.');
  }
});

app.put('/api/applications/:id/status', requireRoles(['superadmin']), async (req, res) => {
  try {
    const { status } = req.body;
    const allowedStatuses = ['For Review', 'Verified', 'Rejected'];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: 'Invalid application status.' });
    }

    const existingApplication = await Application.findById(req.params.id)
      .select('status initialReviewStatus')
      .lean();
    if (!existingApplication) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    const finalStatusError = validateFinalApplicationStatus(existingApplication, status);
    if (finalStatusError) {
      return res.status(finalStatusError.status).json({ message: finalStatusError.message });
    }

    const statusChanged = existingApplication.status !== status;
    const statusUpdate = { $set: { status } };
    const unsetFields = {};
    if (statusChanged) {
      statusUpdate.$set.statusNotificationAt = new Date();
      unsetFields['notificationReads.statusUpdate'] = 1;
    }
    if (statusChanged && status === 'For Review') {
      statusUpdate.$set.initialReviewStatus = 'Pending';
      unsetFields.initialReviewNote = 1;
      unsetFields.initialReviewBy = 1;
      unsetFields.initialReviewAt = 1;
    }
    if (Object.keys(unsetFields).length > 0) statusUpdate.$unset = unsetFields;

    const application = await Application.findByIdAndUpdate(
      req.params.id,
      statusUpdate,
      { new: true, runValidators: true },
    ).lean();

    if (!application) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    await recordAdminAction(req, {
      action: 'application.status.updated',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(application),
      details: { previousStatus: existingApplication.status, status },
    });

    if (statusChanged) {
      const coupleNames = getCoupleNames(application);
      const statusNotifications = {
        'For Review': {
          title: 'Application under review',
          message: `The marriage license application for ${coupleNames} is now under review. We will notify you if more information is needed.`,
        },
        Verified: {
          title: 'Application verified',
          message: `The marriage license application for ${coupleNames} has been verified. Please check your WedRings account for updates.`,
        },
        Rejected: {
          title: 'Application needs updating',
          message: `Your application for ${coupleNames} was rejected. Please contact the office for assistance.`,
        },
      };
      const statusNotification = statusNotifications[status];
      const notificationDelivery = await sendApplicantNotification(
        application,
        statusNotification.title,
        statusNotification.message,
        'applicationStatus',
      );
      return res.json({
        ...(await hydrateApplicationDocumentReferences(application)),
        notificationDelivery,
      });
    }

    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update application status.');
  }
});

app.put('/api/applications/:id/first-appointment/attendance', requireRoles(['admin']), async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });
    if (application.status === 'Rejected') {
      return res.status(409).json({ message: 'A rejected application cannot be advanced through appointments.' });
    }

    const hasAssignedFirstAppointment = application.appointmentDate && application.appointmentDate !== 'To be assigned by office';
    const firstDateValue = hasAssignedFirstAppointment
      ? application.appointmentDate
      : application.preferredAppointmentDate;
    const firstTimeValue = hasAssignedFirstAppointment
      ? application.appointmentTime
      : application.preferredAppointmentTime || application.appointmentTime;
    const firstDateKey = toAppointmentDateKey(firstDateValue);
    const todayKey = getManilaDateKey();
    if (!firstDateKey || !hasAppointmentPassed(firstDateKey, firstTimeValue)) {
      return res.status(409).json({ message: 'Attendance can be recorded after the scheduled first appointment date and time have passed.' });
    }

    const attendanceStatus = String(req.body.attendanceStatus || '').trim();
    if (!['attended', 'no-show'].includes(attendanceStatus)) {
      return res.status(400).json({ message: 'Choose whether the applicant attended the first appointment.' });
    }
    if (application.firstAppointmentAttendanceStatus
      || (application.firstCounselingApprovedAt && application.secondAppointmentDate)) {
      return res.status(409).json({ message: 'Attendance for the first appointment has already been recorded.' });
    }

    const update = {
      $set: {
        firstAppointmentAttendanceStatus: attendanceStatus,
        firstAppointmentAttendanceAt: new Date(),
      },
      $unset: {
        'notificationReads.firstAppointmentNoShow': 1,
        'notificationReads.firstAppointmentApproved': 1,
        'notificationReads.firstCounselingScheduled': 1,
      },
    };
    let counselingDate;
    if (attendanceStatus === 'attended') {
      counselingDate = getNextLastWednesday(firstDateKey, todayKey);
      update.$set.firstCounselingDate = counselingDate;
    }

    const updatedApplication = await Application.findOneAndUpdate(
      {
        _id: req.params.id,
        status: { $ne: 'Rejected' },
        firstAppointmentAttendanceStatus: { $exists: false },
        firstCounselingApprovedAt: { $exists: false },
      },
      update,
      { new: true, runValidators: true },
    ).lean();
    if (!updatedApplication) return res.status(409).json({ message: 'Attendance for the first appointment has already been recorded.' });

    const coupleNames = getCoupleNames(updatedApplication);
    const title = attendanceStatus === 'attended'
      ? 'First appointment approved'
      : 'First appointment marked not attended';
    const message = attendanceStatus === 'attended'
      ? `Your first appointment for ${coupleNames} is complete. Your first counseling is planned for ${formatApplicantNotificationDate(updatedApplication.firstCounselingDate)}; the office will confirm the time.`
      : `The first appointment for ${coupleNames} was marked as not attended. Your application remains active. Please contact the office to reschedule.`;
    const notificationDelivery = await sendApplicantNotification(
      updatedApplication,
      title,
      message,
      attendanceStatus === 'attended' ? 'firstAppointmentApproved' : 'firstAppointmentNoShow',
    );
    await recordAdminAction(req, {
      action: attendanceStatus === 'attended' ? 'appointment.first.attendance-approved' : 'appointment.first.no-show',
      targetType: 'application',
      targetId: updatedApplication._id.toString(),
      targetLabel: getCoupleNames(updatedApplication),
      details: attendanceStatus === 'attended'
        ? { attendanceStatus, firstCounselingDate: updatedApplication.firstCounselingDate }
        : { attendanceStatus },
    });
    res.set('Cache-Control', 'no-store');
    res.json({ ...updatedApplication, notificationDelivery });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to record first appointment attendance.');
  }
});

app.put('/api/applications/:id/first-counseling/schedule', requireRoles(['admin', 'superadmin']), async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });
    if (application.status === 'Rejected') {
      return res.status(409).json({ message: 'A rejected application cannot schedule counseling.' });
    }

    const legacyAttendanceApproved = !application.firstAppointmentAttendanceStatus
      && application.firstCounselingApprovedAt
      && application.secondAppointmentDate;
    if (application.firstAppointmentAttendanceStatus !== 'attended' && !legacyAttendanceApproved) {
      return res.status(409).json({ message: 'Approve the first appointment before scheduling the first counseling.' });
    }
    if (application.firstCounselingCompletedAt || application.postingStartDate) {
      return res.status(409).json({ message: 'The first counseling is already complete.' });
    }

    const date = application.firstCounselingDate || application.secondAppointmentDate;
    const time = String(req.body.time || '').trim();
    if (!date) return res.status(409).json({ message: 'Approve the first appointment before scheduling counseling.' });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      return res.status(400).json({ message: 'Choose a valid first counseling appointment time.' });
    }
    if (hasAppointmentPassed(date, time)) {
      return res.status(409).json({ message: 'Choose a counseling time that has not passed yet.' });
    }

    const updatedApplication = await Application.findOneAndUpdate(
      {
        _id: req.params.id,
        status: { $ne: 'Rejected' },
        firstCounselingCompletedAt: { $exists: false },
        postingStartDate: { $exists: false },
        $or: [
          { firstAppointmentAttendanceStatus: 'attended' },
          {
            firstAppointmentAttendanceStatus: { $exists: false },
            firstCounselingApprovedAt: { $exists: true },
            secondAppointmentDate: { $exists: true },
          },
        ],
      },
      {
        $set: { firstCounselingTime: time },
        $unset: {
          'notificationReads.firstAppointmentApproved': 1,
          'notificationReads.firstCounselingScheduled': 1,
          secondAppointmentReminderClaimedAt: 1,
          secondAppointmentReminderSentAt: 1,
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updatedApplication) return res.status(409).json({ message: 'The first counseling could not be scheduled. Refresh the application and try again.' });

    const coupleNames = getCoupleNames(updatedApplication);
    const notificationDelivery = await sendApplicantNotification(
      updatedApplication,
      'First counseling scheduled',
      `Your first counseling for ${coupleNames} is scheduled for ${formatApplicantNotificationDate(updatedApplication.firstCounselingDate || updatedApplication.secondAppointmentDate, updatedApplication.firstCounselingTime)}.`,
      'firstCounselingScheduled',
    );
    await recordAdminAction(req, {
      action: 'appointment.first-counseling.scheduled',
      targetType: 'application',
      targetId: updatedApplication._id.toString(),
      targetLabel: coupleNames,
      details: {
        firstCounselingDate: updatedApplication.firstCounselingDate || updatedApplication.secondAppointmentDate,
        firstCounselingTime: updatedApplication.firstCounselingTime,
      },
    });
    res.set('Cache-Control', 'no-store');
    res.json({ ...updatedApplication, notificationDelivery });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to schedule the first counseling.');
  }
});

app.put('/api/applications/:id/first-counseling/approve', requireRoles(['admin', 'superadmin']), async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });
    if (application.status === 'Rejected') {
      return res.status(409).json({ message: 'A rejected application cannot be advanced through counseling.' });
    }

    const legacyAttendanceApproved = !application.firstAppointmentAttendanceStatus
      && application.firstCounselingApprovedAt
      && application.secondAppointmentDate;
    if (application.firstAppointmentAttendanceStatus !== 'attended' && !legacyAttendanceApproved) {
      return res.status(409).json({ message: 'Confirm attendance at the first appointment before approving counseling.' });
    }
    if (application.firstCounselingCompletedAt || application.postingStartDate) {
      return res.status(409).json({ message: 'The 10-day posting has already been started.' });
    }

    const counselingDate = application.firstCounselingDate || application.secondAppointmentDate;
    const counselingTime = application.firstCounselingTime || application.secondAppointmentTime;
    if (!counselingDate || !hasAppointmentPassed(counselingDate, counselingTime)) {
      return res.status(409).json({ message: 'The first counseling can be approved after its scheduled date and time have passed.' });
    }

    const postingStartDate = getManilaDateKey();
    const releaseDate = addDaysToDateKey(postingStartDate, 10);
    const updatedApplication = await Application.findOneAndUpdate(
      {
        _id: req.params.id,
        status: { $ne: 'Rejected' },
        firstCounselingCompletedAt: { $exists: false },
        postingStartDate: { $exists: false },
        $or: [
          { firstAppointmentAttendanceStatus: 'attended' },
          {
            firstAppointmentAttendanceStatus: { $exists: false },
            firstCounselingApprovedAt: { $exists: true },
            secondAppointmentDate: { $exists: true },
          },
        ],
      },
      {
        $set: {
          firstCounselingCompletedAt: new Date(),
          postingStartDate,
          licenseReleaseDate: releaseDate,
        },
        $unset: {
          'notificationReads.postingStarted': 1,
          'notificationReads.licenseRelease': 1,
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updatedApplication) return res.status(409).json({ message: 'The 10-day posting has already been started.' });

    const coupleNames = getCoupleNames(updatedApplication);
    const notificationDelivery = await sendApplicantNotification(
      updatedApplication,
      '10-day posting started',
      `The 10-day posting for ${coupleNames} begins on ${formatApplicantNotificationDate(postingStartDate)}. Your marriage license is scheduled for release on ${formatApplicantNotificationDate(releaseDate)}.`,
      'postingStarted',
    );
    await recordAdminAction(req, {
      action: 'application.posting.started',
      targetType: 'application',
      targetId: updatedApplication._id.toString(),
      targetLabel: coupleNames,
      details: { postingStartDate, releaseDate },
    });
    res.set('Cache-Control', 'no-store');
    res.json({ ...updatedApplication, notificationDelivery });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to start the 10-day posting.');
  }
});

app.put('/api/applications/:id/second-appointment', requireRoles(['superadmin']), async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).lean();
    if (!application) return res.status(404).json({ message: 'Application not found.' });
    if (!application.firstCounselingApprovedAt || !application.secondAppointmentDate) {
      return res.status(409).json({ message: 'Approve the first counseling before updating the second counseling time.' });
    }

    const date = toAppointmentDateKey(req.body.date);
    if (date !== application.secondAppointmentDate) {
      return res.status(400).json({ message: 'The second counseling date is automatically scheduled on the last Wednesday of the month.' });
    }
    const { time } = req.body;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time || ''))) {
      return res.status(400).json({ message: 'Choose a valid counseling appointment time.' });
    }

    const updatedApplication = await Application.findByIdAndUpdate(
      req.params.id,
      {
        $set: { secondAppointmentTime: time },
        $unset: {
          'notificationReads.secondAppointment': 1,
          secondAppointmentReminderClaimedAt: 1,
          secondAppointmentReminderSentAt: 1,
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updatedApplication) return res.status(404).json({ message: 'Application not found.' });
    await recordAdminAction(req, {
      action: 'appointment.second.updated',
      targetType: 'application',
      targetId: updatedApplication._id.toString(),
      targetLabel: getCoupleNames(updatedApplication),
      details: {
        secondAppointmentDate: updatedApplication.secondAppointmentDate,
        secondAppointmentTime: updatedApplication.secondAppointmentTime,
      },
    });
    const notificationDelivery = await sendApplicantNotification(
      updatedApplication,
      'Second counseling appointment updated',
      `Your second counseling appointment is set for ${formatApplicantNotificationDate(updatedApplication.secondAppointmentDate, updatedApplication.secondAppointmentTime)}. We will send you an email reminder three days before the appointment.`,
      'secondAppointment',
    );
    res.json({ ...updatedApplication, notificationDelivery });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update the second counseling time.');
  }
});

app.put('/api/applications/:id/license-release-date', requireRoles(['admin', 'superadmin']), async (req, res) => {
  try {
    const releaseDate = String(req.body.releaseDate || '').trim();
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)
      ? new Date(`${releaseDate}T00:00:00Z`)
      : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== releaseDate) {
      return res.status(400).json({ message: 'Enter a valid license release date.' });
    }

    const application = await Application.findById(req.params.id);
    if (!application) return res.status(404).json({ message: 'Application not found.' });
    if (application.status !== 'Verified') {
      return res.status(409).json({ message: 'Only verified applicants can be given a license release date.' });
    }

    application.licenseReleaseDate = releaseDate;
    application.set('notificationReads.licenseRelease', undefined);
    await application.save();
    const updatedApplication = application.toObject();
    await recordAdminAction(req, {
      action: 'license.release-date.updated',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(updatedApplication),
      details: { releaseDate },
    });
    const notificationDelivery = await sendApplicantNotification(
      updatedApplication,
      'Marriage license release',
      `Your marriage license is scheduled for release on ${formatApplicantNotificationDate(updatedApplication.licenseReleaseDate)}.`,
      'licenseRelease',
    );
    res.json({ ...updatedApplication, notificationDelivery });
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to set the license release date.');
  }
});

app.put('/api/applications/:id/documents/:documentKey/review', requireRoles(['admin', 'superadmin']), async (req, res) => {
  try {
    const { reviewStatus, reviewNote } = req.body;
    const allowedStatuses = ['Accepted', 'Needs Redo'];

    if (!allowedStatuses.includes(reviewStatus)) {
      return res.status(400).json({ message: 'Invalid document review status.' });
    }

    if (reviewStatus === 'Needs Redo' && !String(reviewNote || '').trim()) {
      return res.status(400).json({ message: 'A redo instruction is required.' });
    }

    const existingApplication = await Application.findById(req.params.id)
      .select('initialReviewStatus documentReviews documentReviewNotes')
      .lean();
    if (!existingApplication) return res.status(404).json({ message: 'Application not found.' });
    if (existingApplication.initialReviewStatus === 'Approved') {
      return res.status(409).json({ message: 'This application has been forwarded for final approval; document review is locked.' });
    }

    const documentKey = req.params.documentKey;
    const previousReviewStatus = existingApplication.documentReviews?.[documentKey];
    const previousReviewNote = existingApplication.documentReviewNotes?.[documentKey];
    const normalizedReviewNote = String(reviewNote || '').trim();
    const reviewChanged = previousReviewStatus !== reviewStatus
      || (reviewStatus === 'Needs Redo' && previousReviewNote !== normalizedReviewNote);
    const update = {
      $set: { [`documentReviews.${req.params.documentKey}`]: reviewStatus },
    };

    if (reviewStatus === 'Needs Redo') {
      update.$set[`documentReviewNotes.${documentKey}`] = normalizedReviewNote;
      update.$unset = {
        [`notificationReads.redo-${documentKey}`]: 1,
        [`notificationReads.accepted-${documentKey}`]: 1,
      };
    } else {
      update.$unset = {
        [`documentReviewNotes.${documentKey}`]: 1,
        [`notificationReads.redo-${documentKey}`]: 1,
        [`notificationReads.accepted-${documentKey}`]: 1,
      };
    }

    const application = await Application.findByIdAndUpdate(
      req.params.id,
      update,
      { new: true, runValidators: true },
    ).lean();

    if (!application) {
      return res.status(404).json({ message: 'Application not found.' });
    }

    await recordAdminAction(req, {
      action: 'document.review.updated',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(application),
      details: { documentKey: req.params.documentKey, reviewStatus },
    });

    if (reviewChanged) {
      const documentName = documentKey.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
      const coupleNames = getCoupleNames(application);
      const reviewInstruction = application.documentReviewNotes?.[documentKey];
      const needsRedo = reviewStatus === 'Needs Redo';
      const notificationDelivery = await sendApplicantNotification(
        application,
        needsRedo ? 'Document needs replacement' : 'Document verified',
        needsRedo
          ? reviewInstruction
            ? `${documentName} needs to be replaced for ${coupleNames}. Reviewer note: ${reviewInstruction}`
            : `${documentName} needs to be replaced for ${coupleNames}.`
          : `${documentName} for ${coupleNames} has been verified by the office. Please check your WedRings account for the remaining application updates.`,
        needsRedo ? `redo-${documentKey}` : `accepted-${documentKey}`,
      );
      return res.json({
        ...(await hydrateApplicationDocumentReferences(application)),
        notificationDelivery,
      });
    }

    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    respondToAdminMutationError(res, error, 'Unable to update document review.');
  }
});

app.put('/api/applications/:id/documents/:documentKey', requireRoles(['admin', 'superadmin']), async (req, res) => {
  let replacementReference;
  let replacementSaved = false;
  try {
    const { documentKey } = req.params;
    const { document } = req.body;
    if (!/^[A-Za-z0-9_-]+$/.test(documentKey)) {
      return res.status(400).json({ message: 'Invalid document key.' });
    }

    const documentBytes = getPdfDataFromDataUrl(document);
    if (!documentBytes) {
      return res.status(400).json({ message: 'Upload a valid PDF document only.' });
    }
    if (documentBytes.length > MAX_APPLICATION_DOCUMENT_BYTES) {
      return res.status(413).json({ message: 'Replacement documents must be 20 MB or smaller.' });
    }

    const existingApplication = await Application.findById(req.params.id);
    if (!existingApplication) return res.status(404).json({ message: 'Application not found.' });
    if (existingApplication.initialReviewStatus === 'Approved') {
      return res.status(409).json({ message: 'This application has been forwarded for final approval; document replacement is locked.' });
    }
    if (!existingApplication.documents?.has(documentKey)) {
      return res.status(404).json({ message: 'Document not found in this application.' });
    }

    const previousReference = existingApplication.documents.get(documentKey);
    replacementReference = await storeApplicationDocument(
      documentBytes,
      req.params.id,
      documentKey,
    );

    const application = await Application.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          [`documents.${documentKey}`]: replacementReference,
          [`documentReviews.${documentKey}`]: 'Accepted',
        },
        $unset: {
          [`documentReviewNotes.${documentKey}`]: 1,
          [`notificationReads.redo-${documentKey}`]: 1,
        },
      },
      { new: true, runValidators: true },
    ).lean();

    if (!application) {
      try {
        await deleteApplicationDocument(replacementReference);
      } catch (cleanupError) {
        console.error('Unable to remove an unused replacement document:', cleanupError.message);
      }
      replacementReference = undefined;
      return res.status(409).json({
        message: 'This document changed while it was being replaced. Reload the application and try again.',
      });
    }
    replacementSaved = true;
    if (isApplicationDocumentReference(previousReference)) {
      try {
        await deleteApplicationDocument(previousReference);
      } catch (cleanupError) {
        console.error('Unable to remove the replaced application document:', cleanupError.message);
      }
    }

    await recordAdminAction(req, {
      action: 'document.replaced',
      targetType: 'application',
      targetId: application._id.toString(),
      targetLabel: getCoupleNames(application),
      details: { documentKey, reviewStatus: 'Accepted', replacementBytes: documentBytes.length },
    });

    res.set('Cache-Control', 'no-store');
    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    if (replacementReference && !replacementSaved) {
      try {
        await deleteApplicationDocument(replacementReference);
      } catch (cleanupError) {
        console.error('Unable to remove an unclaimed replacement document:', cleanupError.message);
      }
    }
    respondToAdminMutationError(res, error, 'Unable to replace the application document.');
  }
});

app.put('/api/applications/:id/notifications/:notificationKey/read', requireRoles(['applicant']), async (req, res) => {
  try {
    const { notificationKey } = req.params;
    if (!/^(submitted|appointment|paymentReceipt|firstAppointmentApproved|firstAppointmentNoShow|firstCounselingScheduled|postingStarted|firstCounselingApproved|secondAppointment|rejected|statusUpdate|initialReview|licenseRelease|redo-[A-Za-z0-9_-]+|accepted-[A-Za-z0-9_-]+)$/.test(notificationKey)) {
      return res.status(400).json({ message: 'Invalid notification.' });
    }

    const application = await Application.findOneAndUpdate(
      { _id: req.params.id, applicantEmail: req.user.email },
      { $set: { [`notificationReads.${notificationKey}`]: new Date() } },
      { new: true, runValidators: true },
    ).lean();

    if (!application) return res.status(404).json({ message: 'Application not found.' });
    res.json(await hydrateApplicationDocumentReferences(application));
  } catch (error) {
    res.status(400).json({ message: 'Unable to mark notification as read.', error: error.message });
  }
});

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'The requested API endpoint was not found on this backend.' });
});

app.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({
      message: 'The application documents are too large to submit. Reduce the file sizes and try again.',
    });
  }
  next(error);
});

if (require.main === module) {
  const databaseDnsServers = (process.env.MONGODB_DNS_SERVERS || '8.8.8.8,1.1.1.1')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);
  systemDns.setServers(databaseDnsServers);

  try {
    const dnsRecords = JSON.parse(process.env.DNS_RECORDS || '{"localhost":"127.0.0.1"}');
    if (!dnsRecords || Array.isArray(dnsRecords) || typeof dnsRecords !== 'object') {
      throw new Error('DNS_RECORDS must be a JSON object mapping hostnames to IPv4 addresses.');
    }

    const normalizedDnsRecords = Object.fromEntries(
      Object.entries(dnsRecords).map(([hostname, address]) => [hostname.toLowerCase().replace(/\.$/, ''), address]),
    );
    const dnsServer = dns.createUDPServer((request, send) => {
      const response = dns.Packet.createResponseFromRequest(request);
      const [question] = request.questions;

      if (!question || question.type !== dns.Packet.TYPE.A) {
        response.header.rcode = dns.Packet.RCODE.NXDOMAIN;
        return send(response);
      }

      const hostname = question.name.toLowerCase().replace(/\.$/, '');
      const address = normalizedDnsRecords[hostname];
      if (!address) {
        response.header.rcode = dns.Packet.RCODE.NXDOMAIN;
        return send(response);
      }

      response.answers.push({
        name: question.name,
        type: dns.Packet.TYPE.A,
        class: dns.Packet.CLASS.IN,
        ttl: 300,
        address,
      });
      send(response);
    });

    dnsServer.on('requestError', (error) => {
      console.error('DNS request error:', error.message);
    });
    dnsServer.listen(DNS_PORT, DNS_HOST, () => {
      console.log(`DNS server is running on ${DNS_HOST}:${DNS_PORT}`);
    });
  } catch (error) {
    console.error('Unable to start the local DNS server:', error.message);
    process.exitCode = 1;
  }

  if (process.exitCode !== 1) {
    app.listen(BACKEND_PORT, () => {
      console.log(`Backend server is running on port ${BACKEND_PORT}`);
    });
    const counselingReminderInterval = setInterval(() => {
      if (mongoose.connection.readyState === 1) void checkCounselingReminders();
    }, 15 * 60 * 1000);
    counselingReminderInterval.unref();
    const databaseBackupInterval = setInterval(() => {
      void runScheduledDatabaseBackupCheck();
    }, DATABASE_BACKUP_CHECK_INTERVAL_MS);
    databaseBackupInterval.unref();
    connectToDatabase()
      .then(async () => {
        await checkCounselingReminders();
        await runScheduledDatabaseBackupCheck();
      })
      .catch(() => {
        console.error('Please verify the Atlas cluster is running and your IP is whitelisted.');
      });
  }
}

module.exports = app;
