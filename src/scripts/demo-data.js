import { Location, Machine, Member, Plant, Product, Revision } from '../models.js';
import { createRun } from '../services/runs.js';

async function insertIfMissing(model, filter, fields) {
  await model.updateOne(filter, { $setOnInsert: fields }, { upsert: true, timestamps: false });
}

export async function seedDemo() {
  for (const [id, name] of [['PUNE', 'Pune'], ['SUPA', 'Supa'], ['NOIDA', 'Noida']]) {
    await insertIfMissing(Location, { _id: id }, { name });
  }
  for (const [id, locationId, name] of [
    ['PGTL', 'PUNE', 'PGTL Pune'], ['PG', 'PUNE', 'PG Pune'], ['NGM', 'PUNE', 'NGM Pune'],
    ['SUPA-01', 'SUPA', 'Supa Plant 01'], ['NOIDA-01', 'NOIDA', 'Noida Plant 01'],
  ]) {
    const shifts = id === 'PGTL'
      ? [['A', '06:00', 480], ['B', '14:00', 480], ['C', '22:00', 480]]
      : [['A', '06:00', 720], ['B', '18:00', 720]];
    await insertIfMissing(Plant, { _id: id }, { locationId, name, shifts: shifts.map(([code, start, durationMinutes]) => ({ code, start, durationMinutes })) });
  }
  for (const [plantId, code] of [['PGTL', 'M1'], ['PGTL', 'M2'], ['PGTL', 'M85'], ['SUPA-01', 'M1'], ['NOIDA-01', 'M1']]) {
    await insertIfMissing(Machine, { _id: `${plantId}-${code}` }, { plantId, code, name: `Moulding machine ${code}` });
  }
  for (const [id, role, plant] of [
    ['admin', 'superadmin', '*'], ['qc', 'qc-head', 'PGTL'], ['supervisor', 'supervisor', 'PGTL'],
    ['operator', 'operator', 'PGTL'], ['qa', 'qa', 'PGTL'], ['process', 'process-engineer', 'PGTL'],
    ['production', 'production-engineer', 'PGTL'], ['tooling', 'tool-room', 'PGTL'], ['owner', 'technical-owner', '*'],
    ['supa-operator', 'operator', 'SUPA-01'],
  ]) {
    await insertIfMissing(Member, { _id: id }, { email: `${id}@pg.example`, role, plants: [plant], status: 'active' });
  }
  const parts = ['Panel cover', 'Screw cap', 'Fan housing', 'Control bezel', 'Door trim', 'Bracket', 'Handle',
    'Gasket frame', 'Air duct', 'Mounting clip', 'Cable guide', 'Spacer'];
  for (const [index, name] of parts.entries()) {
    const sapCode = String(index + 1).padStart(3, '0');
    await insertIfMissing(Product, { _id: sapCode }, { name, customer: 'Demo Customer' });
    await insertIfMissing(Revision, { sapCode, machineId: 'PGTL-M2', revision: '03' }, {
      plantId: 'PGTL', author: 'qc', sourceReference: `CUSTOMER-${sapCode}`, standardReference: `PQC-${sapCode}`,
      parameterReference: `PPS-${sapCode}-M2`, parameterSummary: 'Nozzle 245 C. Cycle time 40 s.', lowerLimit: 61.7,
      upperLimit: 62.2, effectiveAt: new Date('2025-01-01T00:00:00Z'), status: 'published',
    });
  }
  await createRun({
    runCode: 'RUN-1042', sapCode: '001', machineId: 'PGTL-M2', lot: 'LOT-031', shift: 'A',
    productionDate: '2026-12-07', startsAt: '2026-12-07T06:00:00+05:30', endsAt: '2026-12-07T14:00:00+05:30',
  }, { plants: ['PGTL'] }, 'supervisor');
}
