import { randomUUID } from 'node:crypto';
import { Batch, Run } from '../models.js';
import { ApiError } from '../lib/http.js';
import { missingReviewers, submitPacket } from './runs.js';

const LEASE_MS = 60_000;

export async function processNextBatch(now = new Date()) {
  const leaseId = randomUUID();
  const batch = await Batch.findOneAndUpdate({
    scheduledAt: { $lte: now },
    $or: [{ status: { $in: ['scheduled', 'queued'] } }, { status: 'processing', leaseUntil: { $lte: now } }],
  }, {
    $set: { status: 'processing', leaseId, leaseUntil: new Date(now.getTime() + LEASE_MS) },
  }, { returnDocument: 'after', sort: { scheduledAt: 1, _id: 1 } });
  if (!batch) return false;

  const ownership = { _id: batch._id, leaseId };
  const runs = await Run.find({ plantId: batch.plantId, productionDate: batch.productionDate, shift: batch.shift })
    .select('_id').sort({ _id: 1 }).lean();
  const outcomes = new Map(batch.runs.map(run => [run.runCode, run.toObject()]));
  for (const run of runs) {
    if (!outcomes.has(run._id)) outcomes.set(run._id, { runCode: run._id, status: 'pending' });
  }
  const snapshot = await Batch.updateOne(ownership, { $set: { runs: [...outcomes.values()] } });
  if (snapshot.matchedCount === 0) return true;
  const missing = await missingReviewers(batch.plantId);

  for (const row of outcomes.values()) {
    if (row.status === 'routed') continue;
    const lease = await Batch.updateOne(ownership, { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } });
    if (lease.matchedCount === 0) return true;
    const result = missing.length
      ? { runCode: row.runCode, status: 'held', reason: `Missing plant reviewer: ${missing.join(', ')}` }
      : await routeRun(row.runCode, batch.requestedBy);
    const saved = await Batch.updateOne({ ...ownership, 'runs.runCode': row.runCode }, { $set: { 'runs.$': result } });
    if (saved.matchedCount === 0) return true;
    outcomes.set(row.runCode, result);
  }

  const routed = outcomes.size > 0 && [...outcomes.values()].every(row => row.status === 'routed');
  await Batch.updateOne(ownership, {
    $set: { status: routed ? 'routed' : 'needs-attention' }, $unset: { leaseId: '', leaseUntil: '' },
  });
  return true;
}

async function routeRun(runCode, actor) {
  const run = await Run.findById(runCode);
  if (!run) return { runCode, status: 'held', reason: 'Production run was not found.' };
  try {
    await submitPacket(run, actor);
    return { runCode, status: 'routed' };
  } catch (error) {
    if (error instanceof ApiError || error.name === 'VersionError') {
      const reason = error instanceof ApiError ? error.message : 'Record changed while routing. Retry the batch.';
      return { runCode, status: 'held', reason };
    }
    throw error;
  }
}
