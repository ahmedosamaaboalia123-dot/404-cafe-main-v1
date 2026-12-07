import mongoose from 'mongoose';

const money = { type: mongoose.Schema.Types.Decimal128, required: true };

const customerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    normalizedName: { type: String, required: true, index: true },
    phone: { type: String, required: true },
    phoneNormalized: { type: String, required: true, unique: true },
    email: { type: String, trim: true, lowercase: true },
    address: String,
    notes: { type: String, trim: true, maxlength: 1000 },
    socialLinks: [String],
    status: {
      type: String,
      enum: ['ACTIVE', 'ARCHIVED', 'BLOCKED', 'MERGED'],
      required: true,
      default: 'ACTIVE'
    },
    blockReason: String,
    mergedInto: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    mergedAt: Date,
    orderCount: { type: Number, required: true, default: 0, min: 0 },
    completedOrderCount: { type: Number, required: true, default: 0, min: 0 },
    lifetimeValue: { ...money, default: () => mongoose.Types.Decimal128.fromString('0') },
    lastOrderAt: Date,
    lastProfileOrderAt: Date,
    acquisitionSource: {
      type: String,
      enum: ['WALK_IN', 'ONLINE', 'DINE_IN', 'SOCIAL', 'REFERRAL', 'OTHER'],
      default: 'WALK_IN'
    },
    operationRequestId: mongoose.Schema.Types.ObjectId
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
customerSchema.index({ status: 1, createdAt: -1, _id: -1 });
customerSchema.index({ status: 1, normalizedName: 1 });
customerSchema.index({ status: 1, lifetimeValue: -1 });
customerSchema.index({ status: 1, lastOrderAt: -1 });
customerSchema.index({ email: 1 }, { unique: true, sparse: true });
customerSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });
customerSchema.index({ acquisitionSource: 1, createdAt: -1 });

export const Customer = mongoose.models.Customer ?? mongoose.model('Customer', customerSchema);

const marketingTemplateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    greeting: { type: String, required: true, trim: true, maxlength: 500 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);

const marketingMessageSchema = new mongoose.Schema(
  {
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomerMarketingTemplate', required: true },
    templateName: { type: String, required: true },
    phone: { type: String, required: true },
    message: { type: String, required: true, maxlength: 5000 },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true }
  },
  { timestamps: true, versionKey: false }
);
marketingMessageSchema.index({ customerId: 1, createdAt: -1, _id: -1 });
marketingMessageSchema.index({ phone: 1, createdAt: -1 });
marketingMessageSchema.index({ sentBy: 1, createdAt: -1 });
marketingMessageSchema.index({ createdAt: -1 });

marketingTemplateSchema.index(
  { name: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
export const CustomerMarketingTemplate =
  mongoose.models.CustomerMarketingTemplate ??
  mongoose.model('CustomerMarketingTemplate', marketingTemplateSchema);
export const CustomerMarketingMessage =
  mongoose.models.CustomerMarketingMessage ??
  mongoose.model('CustomerMarketingMessage', marketingMessageSchema);
