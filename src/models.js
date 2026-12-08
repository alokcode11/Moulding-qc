import mongoose from 'mongoose';

const { Schema } = mongoose;
const embedded = fields => new Schema(fields, { _id: false });
const base = { timestamps: true, versionKey: 'version', optimisticConcurrency: true };
const required = type => ({ type, required: true });

const location = new Schema({ _id: String, name: required(String) }, base);
const shift = embedded({ code: required(String), start: required(String), durationMinutes: required(Number) });
const plant = new Schema({ _id: String, locationId: required(String), name: required(String), shifts: [shift] }, base);
plant.index({ locationId: 1, _id: 1 });
const machine = new Schema({ _id: String, plantId: required(String), code: required(String), name: required(String) }, base);
machine.index({ plantId: 1, code: 1 }, { unique: true });

const product = new Schema({ _id: String, name: required(String), customer: required(String) }, base);
const event = embedded({ at: required(Date), actor: required(String), action: required(String), detail: Schema.Types.Mixed });
const credentials = embedded({ passwordHash: String, tokenDigest: String, tokenExpiresAt: Date, tokenIssuedAt: Date });
const member = new Schema({
  _id: String, email: required(String), name: String, role: required(String), plants: [String], verifiedAt: Date, authVersion: { type: Number, default: 0 },
  status: { type: String, enum: ['unverified', 'invited', 'pending', 'active', 'rejected', 'revoked'], required: true },
  credentials: { type: credentials, select: false },
  history: [event],
}, base);
member.index({ email: 1 }, { unique: true });
member.index({ 'credentials.tokenDigest': 1 }, { unique: true, sparse: true });
member.index({ status: 1, createdAt: 1 });

const session = new Schema({ _id: String, memberId: required(String), expiresAt: required(Date), authVersion: required(Number) });
session.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
session.index({ memberId: 1 });
const revision = new Schema({
  sapCode: required(String), plantId: required(String), machineId: required(String),
  revision: required(String), sourceReference: required(String), standardReference: required(String),
  parameterReference: required(String), parameterSummary: required(String),
  lowerLimit: required(Number), upperLimit: required(Number), effectiveAt: required(Date),
  status: { type: String, enum: ['draft', 'published'], default: 'draft' }, author: required(String),
  history: [event],
}, base);
revision.index({ sapCode: 1, machineId: 1, revision: 1 }, { unique: true });
revision.index({ sapCode: 1, machineId: 1, status: 1, effectiveAt: -1 });
revision.index({ sapCode: 1, machineId: 1, effectiveAt: 1 }, { unique: true, partialFilterExpression: { status: 'published' } });

const reading = embedded({ dimension: required(Number), appearance: required(String), notes: String, result: required(String), actor: required(String), at: required(Date) });
const task = embedded({ kind: required(String), dueAt: required(Date), status: required(String), readings: [reading] });
const decision = embedded({ stage: required(String), actor: required(String), decision: required(String), reason: String, at: required(Date) });
const packet = embedded({ number: required(Number), status: required(String), stage: required(Number), decisions: [decision] });
const run = new Schema({
  _id: String, sapCode: required(String), machineId: required(String), plantId: required(String),
  shift: required(String), productionDate: required(String), lot: required(String),
  startsAt: required(Date), endsAt: required(Date), revisionId: required(String), lowerLimit: required(Number), upperLimit: required(Number),
  status: { type: String, enum: ['open', 'in-review', 'approved'], default: 'open' },
  tasks: [task], packets: [packet], history: [event],
}, base);
run.index({ plantId: 1, productionDate: -1, shift: 1, _id: 1 });
run.index({ plantId: 1, sapCode: 1, productionDate: -1 });

const batchRun = embedded({ runCode: required(String), status: required(String), reason: String });
const batch = new Schema({
  _id: String, plantId: required(String), shift: required(String), productionDate: required(String),
  runs: [batchRun], requestedBy: required(String), scheduledAt: required(Date),
  status: { type: String, enum: ['scheduled', 'queued', 'processing', 'needs-attention', 'routed'], required: true },
  leaseId: String, leaseUntil: Date,
}, base);
batch.index({ status: 1, scheduledAt: 1, leaseUntil: 1 });

export const Location = mongoose.model('Location', location);
export const Plant = mongoose.model('Plant', plant);
export const Machine = mongoose.model('Machine', machine);
export const Product = mongoose.model('Product', product);
export const Member = mongoose.model('Member', member);
export const Session = mongoose.model('Session', session);
export const Revision = mongoose.model('Revision', revision);
export const Run = mongoose.model('Run', run);
export const Batch = mongoose.model('Batch', batch);
export const models = [Location, Plant, Machine, Product, Member, Session, Revision, Run, Batch];
