import { Router } from 'express';
import { Batch, Plant, Run } from '../models.js';
import { allow, checkPlant, plantScope, stages } from '../middleware/access.js';
import { ApiError, code, object, text } from '../lib/http.js';
import { productionDay, shiftWindow } from '../lib/time.js';

export const batchRoutes = Router();

batchRoutes.get('/approvals/mine', allow(...stages), async (request, response) => {
  const filter = { ...plantScope(request.member), status: 'in-review' };
  filter.packets = { $elemMatch: { status: 'in-review', stage: stages.indexOf(request.member.role) } };
  if (request.query.after !== undefined) filter._id = { $gt: code(request.query.after, 'after') };
  const runs = await Run.find(filter).select('-history -tasks.readings').sort({ _id: 1 }).limit(101).lean();
  response.json({ runs: runs.slice(0, 100), next: runs.length > 100 ? runs[99]._id : null });
});

batchRoutes.get('/batches', allow('superadmin', 'qc-head', 'supervisor', 'qa'), async (request, response) => {
  const filter = plantScope(request.member);
  if (request.query.after !== undefined) filter._id = { $gt: text(request.query.after, 'after', 96) };
  const batches = await Batch.find(filter).select('-leaseId').sort({ _id: 1 }).limit(101).lean();
  response.json({ batches: batches.slice(0, 100), next: batches.length > 100 ? batches[99]._id : null });
});

batchRoutes.get('/batches/:id', allow('superadmin', 'qc-head', 'supervisor', 'qa'), async (request, response) => {
  const batch = await Batch.findOne({ _id: request.params.id, ...plantScope(request.member) }).select('-leaseId').lean();
  if (!batch) throw new ApiError(404, 'Shift batch was not found.');
  response.json(batch);
});

batchRoutes.post('/batches', allow('qc-head', 'supervisor'), async (request, response) => {
  const body = object(request.body);
  const plantId = code(body.plantId, 'plantId');
  checkPlant(request.member, plantId);
  const plant = await Plant.findById(plantId).lean();
  if (!plant) throw new ApiError(404, 'Plant was not found.');
  const shift = code(body.shift, 'shift');
  const date = productionDay(body.productionDate);
  const window = shiftWindow(plant, shift, date);
  const _id = `${plantId}_${date}_${shift}`;
  let batch;
  try {
    batch = await Batch.findOneAndUpdate({ _id }, { $setOnInsert: {
      plantId, shift, productionDate: date, requestedBy: request.identity.id,
      scheduledAt: window.end, status: 'scheduled', runs: [],
    } }, { upsert: true, returnDocument: 'after', timestamps: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
    batch = await Batch.findById(_id);
  }
  response.status(202).json(batch);
});

batchRoutes.post('/batches/:id/retry', allow('qc-head', 'supervisor'), async (request, response) => {
  const filter = { _id: text(request.params.id, 'batchId', 96), ...plantScope(request.member) };
  const batch = await Batch.findOneAndUpdate({ ...filter, status: { $in: ['needs-attention', 'routed'] } }, {
    $set: { status: 'queued' },
  }, { returnDocument: 'after' });
  if (!batch) throw new ApiError(409, 'Batch cannot be retried from its current state or is outside your scope.');
  response.status(202).json(batch);
});
