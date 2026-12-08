import mongoose from 'mongoose';
import { models } from './models.js';

export async function connectDatabase(uri) {
  mongoose.set('bufferCommands', false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all(models.map(model => model.init()));
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
