import { Router } from 'express';
import { ApiError, code, object } from '../lib/http.js';
import { productionDay } from '../lib/time.js';
import { allow, businessRoles, checkPlant, plantScope, stages } from '../middleware/access.js';
import { Run } from '../models.js';
import { checkVersion, createRun, decidePacket, findRun, missingReviewers, recordReading, submitPacket, verifyReading } from '../services/runs.js';

export const runRoutes = Router();
runRoutes.use(allow(...businessRoles));

runRoutes.get('/', async (request, response) => {
  const filter = plantScope(request.member);
  if (request.query.plantId !== undefined) {
    filter.plantId = code(request.query.plantId, 'plantId');
    checkPlant(request.member, filter.plantId);
  }
  if (request.query.productionDate !== undefined) filter.productionDate = productionDay(request.query.productionDate);
  if (request.query.shift !== undefined) filter.shift = code(request.query.shift, 'shift');
  if (request.query.sapCode !== undefined) filter.sapCode = code(request.query.sapCode, 'sapCode');
  if (request.query.after !== undefined) filter._id = { $gt: code(request.query.after, 'after') };
  const rows = await Run.find(filter).select('-history -tasks.readings -packets.decisions').sort({ _id: 1 }).limit(101).lean();
  response.json({ runs: rows.slice(0, 100), next: rows.length > 100 ? rows[99]._id : null });
});

runRoutes.post('/', allow('supervisor', 'qc-head'), async (request, response) => {
  const result = await createRun(request.body, request.member, request.identity.id);
  response.status(result.created ? 201 : 200).json(result.run);
});

runRoutes.get('/:id', async (request, response) => {
  response.json(await findRun(request.params.id, request.member));
});

function taskIndex(value) {
  const index = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(index)) throw new ApiError(400, 'Invalid task index.');
  return index;
}

runRoutes.post('/:id/tasks/:index/readings', allow('operator', 'supervisor'), async (request, response) => {
  const index = taskIndex(request.params.index);
  const run = await findRun(request.params.id, request.member);
  response.json(await recordReading(run, index, request.body, request.identity.id));
});

runRoutes.post('/:id/tasks/:index/qa-decision', allow('qa'), async (request, response) => {
  const index = taskIndex(request.params.index);
  const run = await findRun(request.params.id, request.member);
  response.json(await verifyReading(run, index, request.body, request.identity.id));
});

runRoutes.post('/:id/submit', allow('supervisor', 'qc-head'), async (request, response) => {
  const run = await findRun(request.params.id, request.member);
  checkVersion(run, object(request.body));
  if (run.status === 'open' && (await missingReviewers(run.plantId)).length) {
    throw new ApiError(409, 'Resolve missing plant reviewers before submission.');
  }
  response.json(await submitPacket(run, request.identity.id));
});

runRoutes.post('/:id/decision', allow(...stages), async (request, response) => {
  const run = await findRun(request.params.id, request.member);
  response.json(await decidePacket(run, request.body, request.member, request.identity.id));
});
