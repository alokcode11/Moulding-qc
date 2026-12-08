import { Machine, Member, Plant, Product, Revision, Run } from '../models.js';
import { checkPlant, plantScope, stages } from '../middleware/access.js';
import { ApiError, code, event, number, object, text, version } from '../lib/http.js';
import { instant, makeSchedule, productionDay, shiftWindow } from '../lib/time.js';

export async function createRun(input, member, actor) {
  const body = object(input);
  const _id = code(body.runCode, 'runCode');
  const machineId = code(body.machineId, 'machineId');
  const sapCode = code(body.sapCode, 'sapCode');
  const shift = code(body.shift, 'shift');
  const productionDate = productionDay(body.productionDate);
  const startsAt = instant(body.startsAt, 'startsAt');
  const endsAt = instant(body.endsAt, 'endsAt');
  const lot = text(body.lot, 'lot');
  const machine = await Machine.findById(machineId).lean();
  if (!machine) throw new ApiError(404, 'Machine was not found.');
  checkPlant(member, machine.plantId);
  const plant = await Plant.findById(machine.plantId).lean();
  const window = shiftWindow(plant, shift, productionDate);
  if (startsAt >= endsAt || startsAt < window.start || endsAt > window.end) {
    throw new ApiError(400, 'Run times must be in order and within the selected plant shift.');
  }
  const record = { _id, machineId, sapCode, plantId: plant._id, shift, productionDate, lot, startsAt, endsAt };
  const existing = await Run.findById(_id);
  if (existing) return repeatedRun(existing, record);
  if (!await Product.exists({ _id: sapCode })) throw new ApiError(404, 'SAP product was not found.');
  const revision = await Revision.findOne({ sapCode, machineId, status: 'published', effectiveAt: { $lte: startsAt } })
    .sort({ effectiveAt: -1, _id: -1 }).lean();
  if (!revision) throw new ApiError(409, 'Publish a matching quality standard and machine parameter revision before starting the run.');
  try {
    const run = await Run.create({
      ...record, revisionId: revision._id.toString(), lowerLimit: revision.lowerLimit, upperLimit: revision.upperLimit,
      tasks: makeSchedule(startsAt, endsAt), history: [event(actor, 'run-created', { revisionId: revision._id.toString() })],
    });
    return { run, created: true };
  } catch (error) {
    if (error.code !== 11000) throw error;
    return repeatedRun(await Run.findById(_id), record);
  }
}

function repeatedRun(run, record) {
  const same = run && Object.entries(record).every(([key, value]) => (
    value instanceof Date ? value.getTime() === run[key].getTime() : value === run[key]
  ));
  if (!same) throw new ApiError(409, 'Run code is already in use.');
  return { run, created: false };
}

export async function findRun(runCode, member) {
  const run = await Run.findOne({ _id: code(runCode, 'runCode'), ...plantScope(member) });
  if (!run) throw new ApiError(404, 'Production run was not found.');
  return run;
}

export function checkVersion(run, body) {
  if (run.version !== version(body)) throw new ApiError(409, 'The run has changed. Reload and retry.');
}

function editingTask(run, input, index) {
  checkVersion(run, input);
  const task = run.tasks[index];
  if (!task) throw new ApiError(404, 'Inspection task was not found.');
  if (run.status !== 'open') throw new ApiError(409, 'The inspection is locked for review.');
  return task;
}

export async function recordReading(run, index, input, actor) {
  const body = object(input);
  const task = editingTask(run, body, index);
  if (task.kind !== 'fpa' && run.tasks[0].status !== 'complete') throw new ApiError(409, 'QA must approve the first part.');
  if (task.dueAt > new Date()) throw new ApiError(409, 'The inspection is scheduled for a later time.');
  if (task.kind === 'fpa' && task.status === 'complete' && run.packets.length === 0) {
    throw new ApiError(409, 'QA has already verified the first part.');
  }
  const dimension = number(body.dimension, 'dimension');
  if (!['pass', 'fail'].includes(body.appearance)) throw new ApiError(400, 'Appearance must be pass or fail.');
  const pass = dimension >= run.lowerLimit && dimension <= run.upperLimit && body.appearance === 'pass';
  const notes = body.notes === undefined || body.notes === '' ? '' : text(body.notes, 'notes', 1000);
  const needsQa = task.kind === 'fpa' || ['hold', 'awaiting-qa'].includes(task.status);
  task.status = !pass ? 'hold' : needsQa ? 'awaiting-qa' : 'complete';
  task.readings.push({ dimension, appearance: body.appearance, notes, actor, result: pass ? 'pass' : 'fail', at: new Date() });
  run.history.push(event(actor, 'reading-recorded', { task: index, status: task.status, attempt: task.readings.length }));
  return run.save();
}

export async function verifyReading(run, index, input, actor) {
  const body = object(input);
  const task = editingTask(run, body, index);
  if (task.status !== 'awaiting-qa') throw new ApiError(409, 'No passing reading is awaiting QA.');
  if (!['approve', 'return'].includes(body.decision)) throw new ApiError(400, 'Select approve or return.');
  const reason = body.decision === 'return' ? text(body.reason, 'reason', 1000) : undefined;
  task.status = body.decision === 'approve' ? 'complete' : 'hold';
  run.history.push(event(actor, `inspection-qa-${body.decision}`, { task: index, reason }));
  return run.save();
}

export async function submitPacket(run, actor) {
  if (run.status !== 'open') return run;
  if (run.endsAt > new Date()) throw new ApiError(409, 'The run has not ended.');
  if (run.tasks.some(task => task.status !== 'complete')) throw new ApiError(409, 'Resolve all incomplete checks and QA holds before submission.');
  const number = run.packets.length + 1;
  run.packets.push({ number, status: 'in-review', stage: 0, decisions: [] });
  run.status = 'in-review';
  run.history.push(event(actor, 'packet-submitted', { number, readingAttempts: run.tasks.map(task => task.readings.length) }));
  return run.save();
}

export async function missingReviewers(plantId) {
  const available = await Member.distinct('role', {
    status: 'active', verifiedAt: { $exists: true }, role: { $in: stages }, plants: { $in: [plantId, '*'] },
  });
  return stages.filter(stage => !available.includes(stage));
}

export async function decidePacket(run, input, member, actor) {
  const body = object(input);
  checkVersion(run, body);
  const packet = run.packets.at(-1);
  if (run.status !== 'in-review' || !packet || packet.number !== body.packetNumber) throw new ApiError(409, 'This packet is no longer in review.');
  const stage = stages[packet.stage];
  if (member.role !== stage) throw new ApiError(403, 'This approval belongs to a different authority.');
  if (!['approve', 'return'].includes(body.decision)) throw new ApiError(400, 'Select approve or return.');
  const reason = body.decision === 'return' ? text(body.reason, 'reason', 1000) : undefined;
  packet.decisions.push({ stage, actor, decision: body.decision, reason, at: new Date() });
  if (body.decision === 'return') {
    packet.status = 'returned';
    run.status = 'open';
  } else {
    packet.stage += 1;
    if (packet.stage === stages.length) {
      packet.status = 'approved';
      run.status = 'approved';
    }
  }
  run.history.push(event(actor, `packet-${body.decision}`, { number: packet.number, stage, reason }));
  return run.save();
}
