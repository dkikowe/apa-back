import mongoose, { Schema } from "mongoose";
import {
  DEFAULT_REGISTRATION_GROUP,
  REGISTRATION_GROUPS,
} from "../shared/domain.js";
import {
  initializeRegistrationNumbers,
  reserveRegistrationNumbers,
} from "./services/registration-numbers.js";
const options = { timestamps: true };
const admin = new Schema(
  {
    username: { type: String, unique: true, required: true },
    passwordHash: { type: String, required: true },
  },
  options,
);
const participant = new Schema(
  {
    registrationNumber: {
      type: Number,
      min: 1,
      validate: Number.isSafeInteger,
      immutable: true,
    },
    registrationGroup: {
      type: String,
      enum: Object.keys(REGISTRATION_GROUPS),
      default: DEFAULT_REGISTRATION_GROUP,
    },
    lastName: String,
    firstName: String,
    middleName: String,
    fullNameKk: String,
    fullNameRu: String,
    notes: String,
    lastNameLatin: String,
    firstNameLatin: String,
    birthDate: String,
    sex: String,
    citizenship: String,
    birthplace: String,
    region: String,
    village: String,
    phone: String,
    phoneNormalized: String,
    iin: String,
    iinKey: String,
    documentNumber: String,
    issuedBy: String,
    issueDate: String,
    expiryDate: String,
    importKey: String,
    searchTokens: [String],
    identityDocumentId: { type: Schema.Types.ObjectId, ref: "Document" },
    archivedAt: { type: Date, default: null },
    deletedAt: Date,
    siteHiddenAt: Date,
  },
  options,
);
participant.index(
  { registrationNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { registrationNumber: { $type: "number" } },
  },
);
participant.index(
  { registrationNumber: 1, createdAt: 1, _id: 1 },
  {
    partialFilterExpression: { deletedAt: null, siteHiddenAt: null },
  },
);
participant.pre("save", async function () {
  if (this.isNew)
    this.registrationNumber = await reserveRegistrationNumbers(
      1,
      this.$session(),
    );
});
participant.pre("insertMany", async function (_next, input, options) {
  const rows = Array.isArray(input) ? input : [input];
  if (!rows.length) return;
  const start = await reserveRegistrationNumbers(rows.length, options?.session);
  rows.forEach((row, i) => {
    row.registrationNumber = start + i;
  });
});
participant.index({ iinKey: 1 }, { unique: true, sparse: true });
participant.index({ archivedAt: 1, region: 1, birthDate: 1 });
participant.index({ searchTokens: 1 });
participant.index({ importKey: 1 }, { unique: true, sparse: true });
participant.index({ phoneNormalized: 1 });
participant.index({ lastName: 1, firstName: 1 });
const paymentCategory = new Schema(
  {
    name: { type: String, required: true },
    nameKey: { type: String, required: true, unique: true },
    amount: { type: Number, required: true },
  },
  options,
);
const payment = new Schema(
  {
    participantId: {
      type: Schema.Types.ObjectId,
      ref: "Participant",
      required: true,
    },
    year: Number,
    paymentKind: {
      type: String,
      enum: ["membership", "additional"],
      default: "membership",
    },
    paymentCategoryId: { type: Schema.Types.ObjectId, ref: "PaymentCategory" },
    paymentCategoryName: String,
    amount: Number,
    paymentDate: String,
    paymentTime: { type: String, default: "" },
    receiptType: {
      type: String,
      enum: ["", "personal", "urshyk"],
      default: "",
    },
    receiptText: { type: String, default: "" },
    recipientName: String,
    payerName: { type: String, default: "" },
    receiptNumber: String,
    receiptCode: String,
    receiptNumberKey: String,
    method: String,
    receiptDocumentId: { type: Schema.Types.ObjectId, ref: "Document" },
    // A link for viewing one receipt from a different payment in the split.
    sharedReceiptDocumentId: { type: Schema.Types.ObjectId, ref: "Document" },
    fileHash: String,
    fingerprint: String,
    duplicateConfirmed: Boolean,
    dedupeKeys: { type: [String], default: undefined },
    notes: String,
    voidedAt: { type: Date, default: null },
  },
  options,
);
payment.index({ receiptNumberKey: 1 }, { unique: true, sparse: true });
payment.index({ receiptCode: 1 }, { sparse: true });
payment.index({ participantId: 1, year: 1, voidedAt: 1 });
payment.index({ paymentDate: 1, voidedAt: 1 });
payment.index({ year: 1, voidedAt: 1 });
payment.index({ dedupeKeys: 1 }, { unique: true, sparse: true });
payment.index({ fileHash: 1 });
payment.index({ fingerprint: 1 });
const finance = new Schema(
  {
    type: { type: String, enum: ["income", "expense"] },
    amount: Number,
    date: String,
    category: String,
    description: String,
    voidedAt: { type: Date, default: null },
  },
  options,
);
finance.index({ date: 1, voidedAt: 1 });
const document = new Schema(
  {
    kind: { type: String, enum: ["identity", "receipt"] },
    key: String,
    mime: String,
    size: Number,
    hash: String,
    uploadHash: String,
    recognitionKey: String,
    recognitionVersion: Number,
    wrongDocumentKind: Boolean,
    recoveryStage: Number,
    recoveryFailures: Number,
    recoveryStalls: Number,
    recoveryHasCheckpoint: Boolean,
    permanentReadFailure: Boolean,
    recoveryConflicts: [String],
    nextReadAt: Date,
    readLease: String,
    leaseUntil: Date,
    duplicate: Schema.Types.Mixed,
    ownerId: Schema.Types.ObjectId,
    participantId: Schema.Types.ObjectId,
    originalName: String,
    status: {
      type: String,
      enum: ["queued", "processing", "done", "failed", "duplicate"],
      default: "queued",
    },
    fields: Schema.Types.Mixed,
    error: String,
    startedAt: Date,
    completedAt: Date,
    attempts: { type: Number, default: 0 },
  },
  options,
);
document.index({ uploadHash: 1 }, { unique: true, sparse: true });
document.index({ recognitionKey: 1 }, { unique: true, sparse: true });
document.index({ status: 1, createdAt: 1 });
document.index({ status: 1, updatedAt: 1 });
document.index({ status: 1, nextReadAt: 1, updatedAt: 1, _id: 1 });
document.index({ hash: 1 });
const audit = new Schema(
  {
    adminId: Schema.Types.ObjectId,
    action: String,
    entity: String,
    entityId: Schema.Types.ObjectId,
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
  },
  options,
);
audit.index({ createdAt: -1 });
export const Admin = mongoose.model("Admin", admin);
export const Participant = mongoose.model("Participant", participant);
export const PaymentCategory = mongoose.model(
  "PaymentCategory",
  paymentCategory,
);
export const Payment = mongoose.model("MembershipPayment", payment);
export const ReceiptNumberLock = mongoose.model(
  "ReceiptNumberLock",
  new Schema({ _id: String, version: Number }),
);
export const Finance = mongoose.model("FinancialTransaction", finance);
export const Document = mongoose.model("Document", document);
export const Audit = mongoose.model("AuditLog", audit);
const importDraft = new Schema(
  {
    adminId: { type: Schema.Types.ObjectId, required: true },
    rows: [Schema.Types.Mixed],
    status: { type: String, default: "preview" },
    result: Schema.Types.Mixed,
    expiresAt: { type: Date, required: true },
  },
  options,
);
importDraft.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const ImportDraft = mongoose.model("ImportDraft", importDraft);
export async function connect() {
  await mongoose.connect((await import("./config.js")).config.mongo);
  await Promise.all(
    [
      Admin,
      Participant,
      Payment,
      ReceiptNumberLock,
      PaymentCategory,
      Finance,
      Document,
      Audit,
      ImportDraft,
    ].map((m) => m.init()),
  );
  await initializeRegistrationNumbers();
}
