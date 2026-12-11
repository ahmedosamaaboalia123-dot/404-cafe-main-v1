import mongoose from 'mongoose';
import { hashPassword, isPasswordHash } from '../../shared/utils/password-hash.js';

// OCC configuration adhering strictly to ADR-04 and Constitution
const options = { timestamps: true, versionKey: '__v', optimisticConcurrency: true };

const employeeSchema = new mongoose.Schema(
  {
    employeeCode: { type: String, trim: true, uppercase: true, index: true }, // EMP-F13: Unique employee business code
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true, index: true }, // EMP-F13: Non-unique to allow identical Arabic names
    passwordHash: { type: String, required: true, select: false, validate: { validator: isPasswordHash, message: 'INVALID_PASSWORD_HASH' } },
    position: { type: String, required: true, trim: true },
    phone: { type: String, trim: true, default: null }, // EMP-F18
    wage: { type: Number, min: 0, default: 0 }, // EMP-F18 & EMP-D17
    roleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Role', required: true },
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true }, // EMP-D11
    status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
    workStart: { type: String, required: true },
    workEnd: { type: String, required: true },
    crossesMidnight: { type: Boolean, default: false },
    timezone: { type: String, default: 'Africa/Cairo' },
    graceMinutes: { type: Number, min: 0, max: 180, default: 0 },
    permissionsVersion: { type: Number, default: 1 },
    devicePolicyRevision: { type: Number, default: 0, min: 0, select: false },
    eventSequence: { type: Number, default: 0, min: 0 },
    // EMP-F11: Failed login attempts counter and lockout timestamp
    failedLoginAttempts: { type: Number, default: 0, min: 0 },
    lockoutUntil: { type: Date, default: null },
    // EMP-D17: HMAC cryptographic signature for wage and work hours integrity
    financialIntegrityHash: { type: String, select: false },
    // EMP-D03: Strict Soft Delete & Archival Fields
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: mongoose.Schema.Types.ObjectId,
    // EMP-F15 & EMP-U09: Root Admin Sovereign Immunity
    isRootAdmin: { type: Boolean, default: false },
    lastLoginAt: Date,
    createdBy: mongoose.Schema.Types.ObjectId,
    updatedBy: mongoose.Schema.Types.ObjectId,
    deactivatedAt: Date,
    deactivatedBy: mongoose.Schema.Types.ObjectId,
    deactivationReason: String
  },
  options
);
// Compatibility for internal document creation: plaintext is write-only,
// held in memory only and never a MongoDB schema path.
employeeSchema.virtual('passwordPlainText').set(function (value) {
  this.$locals.initialPassword = value;
});
employeeSchema.pre('validate', async function () {
  if (this.$locals.initialPassword !== undefined) {
    const value = this.$locals.initialPassword;
    delete this.$locals.initialPassword;
    this.passwordHash = await hashPassword(value);
  }
});
employeeSchema.set('toJSON', { transform: (_doc, result) => {
  delete result.passwordHash;
  delete result.passwordPlainText;
  return result;
} });
employeeSchema.index({ isDeleted: 1, status: 1, name: 1, _id: 1 });
employeeSchema.index({ normalizedName: 1, isDeleted: 1 });
employeeSchema.index({ roleId: 1, status: 1 }); // EMP-D04: Foreign key compound index
employeeSchema.index({ status: 1, normalizedName: 1 }); // EMP-D04: High speed active employee search
employeeSchema.index({ branchId: 1, employeeCode: 1 }, { unique: true, sparse: true }); // EMP-F13: Unique employeeCode per branch

// EMP-F02: Ban physical deletion of Employee records across all Mongoose query interfaces
employeeSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], function () {
  throw new Error('HARD_DELETE_BANNED: Physical deletion of employee records is forbidden by accounting constitution. Use soft delete (isDeleted: true).');
});

const roleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    level: { type: Number, required: true, min: 0 },
    description: String,
    isSystem: { type: Boolean, default: false },
    eventSequence: { type: Number, default: 0, min: 0 }
  },
  options
);

const permissionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    pageKey: { type: String, required: true },
    action: { type: String, required: true },
    label: { type: String, required: true }
  },
  { timestamps: true, versionKey: false }
);

const rolePermissionSchema = new mongoose.Schema(
  {
    roleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Role', required: true },
    permissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Permission', required: true }
  },
  { timestamps: true, versionKey: false }
);
rolePermissionSchema.index({ roleId: 1, permissionId: 1 }, { unique: true });

const employeePermissionSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    permissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Permission', required: true },
    effect: { type: String, enum: ['ALLOW', 'DENY'], required: true },
    grantedAt: { type: Date, default: Date.now },
    grantedBy: mongoose.Schema.Types.ObjectId,
    reason: String
  },
  { timestamps: true, versionKey: false }
);
employeePermissionSchema.index({ employeeId: 1, permissionId: 1 }, { unique: true });

const pageAccessSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    pageKey: { type: String, required: true },
    visible: { type: Boolean, required: true },
    updatedBy: mongoose.Schema.Types.ObjectId
  },
  { timestamps: true, versionKey: false }
);
pageAccessSchema.index({ employeeId: 1, pageKey: 1 }, { unique: true });

const deviceSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true }, // EMP-D11
    fingerprint: { type: String, required: true, select: false },
    fingerprintHash: { type: String, required: true },
    name: String,
    browser: String,
    os: String,
    userAgentSummary: String,
    status: { type: String, enum: ['PENDING', 'APPROVED', 'BLOCKED'], default: 'PENDING' },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    lastLoginAt: Date,
    attemptCount: { type: Number, default: 1 },
    approvedAt: Date,
    approvedBy: mongoose.Schema.Types.ObjectId,
    blockedAt: Date,
    blockedBy: mongoose.Schema.Types.ObjectId,
    decisionReason: String
  },
  options
);
deviceSchema.index({ employeeId: 1, fingerprintHash: 1 }, { unique: true });
deviceSchema.index({ status: 1, createdAt: -1, _id: -1 });

const sessionSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeDevice', required: true },
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true }, // EMP-D11
    refreshTokenHash: { type: String, required: true, unique: true, select: false },
    familyId: { type: String, immutable: true },
    permissionsVersion: { type: Number, required: true },
    issuedAt: { type: Date, default: Date.now },
    lastUsedAt: Date,
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedBy: mongoose.Schema.Types.ObjectId,
    revokeReason: String,
    ip: String,
    userAgent: String
  },
  { timestamps: true, versionKey: false }
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// EMP-D01: Single active session per employee PER approved device via partial unique index
sessionSchema.index(
  { employeeId: 1, deviceId: 1 },
  { unique: true, partialFilterExpression: { revokedAt: null } }
);
// EMP-D09 & EMP-C16: Partial TTL index to purge revoked zombie sessions 7 days after revocation (RFC 6819 audit window)
sessionSchema.index(
  { revokedAt: 1 },
  {
    expireAfterSeconds: 7 * 86400,
    partialFilterExpression: { revokedAt: { $type: 'date' } }
  }
);
sessionSchema.index({ deviceId: 1, revokedAt: 1 });

const loginAttemptSchema = new mongoose.Schema(
  {
    employeeId: mongoose.Schema.Types.ObjectId,
    normalizedLoginName: { type: String, required: true },
    deviceId: mongoose.Schema.Types.ObjectId,
    fingerprintHash: String,
    result: { type: String, required: true },
    ip: String,
    occurredAt: { type: Date, default: Date.now },
    requestId: String
  },
  { timestamps: false, versionKey: false }
);
loginAttemptSchema.index({ occurredAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });
loginAttemptSchema.index({ normalizedLoginName: 1, occurredAt: -1 });

// EMP-D19: Cold forensic archival for login attempts > 7 days (12 months retention)
const loginAttemptArchiveSchema = new mongoose.Schema(
  {
    employeeId: mongoose.Schema.Types.ObjectId,
    normalizedLoginName: { type: String, required: true },
    deviceId: mongoose.Schema.Types.ObjectId,
    fingerprintHash: String,
    result: { type: String, required: true },
    ip: String,
    occurredAt: { type: Date, required: true },
    archivedAt: { type: Date, default: Date.now },
    requestId: String
  },
  { timestamps: false, versionKey: false }
);
loginAttemptArchiveSchema.index({ occurredAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });
loginAttemptArchiveSchema.index({ normalizedLoginName: 1, occurredAt: -1 });

export const Employee = mongoose.models.Employee ?? mongoose.model('Employee', employeeSchema);
export const Role = mongoose.models.Role ?? mongoose.model('Role', roleSchema);
export const Permission =
  mongoose.models.Permission ?? mongoose.model('Permission', permissionSchema);
export const RolePermission =
  mongoose.models.RolePermission ?? mongoose.model('RolePermission', rolePermissionSchema);
export const EmployeePermission =
  mongoose.models.EmployeePermission ??
  mongoose.model('EmployeePermission', employeePermissionSchema);
export const EmployeePageAccess =
  mongoose.models.EmployeePageAccess ?? mongoose.model('EmployeePageAccess', pageAccessSchema);
export const EmployeeDevice =
  mongoose.models.EmployeeDevice ?? mongoose.model('EmployeeDevice', deviceSchema);
export const AuthSession =
  mongoose.models.AuthSession ?? mongoose.model('AuthSession', sessionSchema);
export const LoginAttempt =
  mongoose.models.LoginAttempt ?? mongoose.model('LoginAttempt', loginAttemptSchema);
export const LoginAttemptArchive =
  mongoose.models.LoginAttemptArchive ?? mongoose.model('LoginAttemptArchive', loginAttemptArchiveSchema);
