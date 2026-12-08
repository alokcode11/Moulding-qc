import { Router } from 'express';
import { Location, Machine, Plant, Product, Revision } from '../models.js';
import { allow, businessRoles, checkPlant, plantScope } from '../middleware/access.js';
import { ApiError, code, event, number, object, text, version } from '../lib/http.js';
import { instant } from '../lib/time.js';

export const catalogRoutes = Router();
catalogRoutes.use(allow(...businessRoles));

catalogRoutes.get('/organization', async (request, response) => {
  const scope = plantScope(request.member);
  const plants = await Plant.find(scope.plantId ? { _id: scope.plantId } : {}).sort({ _id: 1 }).lean();
  const machines = await Machine.find(scope).sort({ _id: 1 }).lean();
  const locations = await Location.find({ _id: { $in: plants.map(plant => plant.locationId) } }).sort({ _id: 1 }).lean();
  response.json({ company: 'PG', locations, plants, machines });
});

catalogRoutes.get('/products', async (request, response) => {
  const q = request.query.q === undefined ? '' : text(request.query.q, 'q', 60);
  const search = q.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
  const filter = q ? { $or: [{ _id: new RegExp(search, 'i') }, { name: new RegExp(search, 'i') }] } : {};
  if (request.query.after !== undefined) filter._id = { $gt: code(request.query.after, 'after') };
  const products = await Product.find(filter).sort({ _id: 1 }).limit(101).lean();
  response.json({ products: products.slice(0, 100), next: products.length > 100 ? products[99]._id : null });
});

function productFields(input) {
  const body = object(input);
  return { _id: code(body.sapCode, 'sapCode'), name: text(body.name, 'name'), customer: text(body.customer, 'customer') };
}

catalogRoutes.post('/products', allow('qc-head', 'superadmin'), async (request, response) => {
  response.status(201).json(await Product.create(productFields(request.body)));
});

catalogRoutes.post('/products/import', allow('qc-head', 'superadmin'), async (request, response) => {
  const { products } = object(request.body);
  if (!Array.isArray(products) || products.length === 0 || products.length > 100) {
    throw new ApiError(400, 'Supply between 1 and 100 product rows.');
  }
  const results = [];
  for (const [index, input] of products.entries()) {
    try {
      const fields = productFields(input);
      const result = await Product.updateOne({ _id: fields._id }, { $setOnInsert: fields }, { upsert: true });
      const existing = result.upsertedCount ? fields : await Product.findById(fields._id).lean();
      const same = existing.name === fields.name && existing.customer === fields.customer;
      results.push({ row: index + 1, sapCode: fields._id, status: result.upsertedCount ? 'created' : same ? 'unchanged' : 'conflict' });
    } catch (error) {
      if (!(error instanceof ApiError) && error.code !== 11000) throw error;
      results.push({ row: index + 1, status: 'error', message: error.code === 11000 ? 'Concurrent import. Retry this row.' : error.message });
    }
  }
  response.json({ results });
});

catalogRoutes.get('/revisions', async (request, response) => {
  const filter = plantScope(request.member);
  if (request.query.sapCode !== undefined) filter.sapCode = code(request.query.sapCode, 'sapCode');
  if (!['qc-head', 'qa', 'superadmin'].includes(request.member.role)) filter.status = 'published';
  response.json(await Revision.find(filter).sort({ effectiveAt: -1, _id: -1 }).limit(100).lean());
});

catalogRoutes.get('/revisions/:id', async (request, response) => {
  const filter = { _id: request.params.id, ...plantScope(request.member) };
  if (!['qc-head', 'qa', 'superadmin'].includes(request.member.role)) filter.status = 'published';
  const revision = await Revision.findOne(filter).lean();
  if (!revision) throw new ApiError(404, 'Revision was not found.');
  response.json(revision);
});

catalogRoutes.post('/revisions', allow('qc-head', 'superadmin'), async (request, response) => {
  const body = object(request.body);
  const sapCode = code(body.sapCode, 'sapCode');
  const machineId = code(body.machineId, 'machineId');
  const machine = await Machine.findById(machineId).lean();
  if (!machine || !await Product.exists({ _id: sapCode })) throw new ApiError(404, 'Machine or SAP product was not found.');
  checkPlant(request.member, machine.plantId);
  const lowerLimit = number(body.lowerLimit, 'lowerLimit');
  const upperLimit = number(body.upperLimit, 'upperLimit');
  if (lowerLimit > upperLimit) throw new ApiError(400, 'Upper limit must be at least the lower limit.');
  const draft = await Revision.create({
    sapCode, machineId, plantId: machine.plantId, author: request.identity.id, lowerLimit, upperLimit,
    revision: code(body.revision, 'revision'), effectiveAt: instant(body.effectiveAt, 'effectiveAt'),
    sourceReference: text(body.sourceReference, 'sourceReference'), standardReference: text(body.standardReference, 'standardReference'),
    parameterReference: text(body.parameterReference, 'parameterReference'), parameterSummary: text(body.parameterSummary, 'parameterSummary', 2000),
    history: [event(request.identity.id, 'revision-created')],
  });
  response.status(201).json(draft);
});

catalogRoutes.post('/revisions/:id/publish', allow('qa'), async (request, response) => {
  const expectedVersion = version(object(request.body));
  const draft = await Revision.findOne({ _id: request.params.id, ...plantScope(request.member) });
  if (!draft) throw new ApiError(404, 'Revision was not found.');
  if (draft.status !== 'draft' || draft.version !== expectedVersion || draft.author === request.identity.id) {
    throw new ApiError(409, 'Only a current draft from another author can be published.');
  }
  draft.status = 'published';
  draft.history.push(event(request.identity.id, 'revision-published'));
  response.json(await draft.save());
});
