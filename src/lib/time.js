import { ApiError } from './http.js';

export function instant(input, field) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(input)) {
    throw new ApiError(400, `${field} must be an ISO timestamp with an offset.`);
  }
  productionDay(input.slice(0, 10));
  const value = new Date(input);
  if (!Number.isFinite(value.getTime()) || input.slice(11, 13) === '24') throw new ApiError(400, `${field} is invalid.`);
  return value;
}

export function productionDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ApiError(400, 'Use YYYY-MM-DD for productionDate.');
  const value = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== day) throw new ApiError(400, 'Invalid production date.');
  return day;
}

export function shiftWindow(plant, shiftCode, day) {
  const shift = plant.shifts.find(item => item.code === shiftCode);
  if (!shift) throw new ApiError(400, 'Shift is unavailable at the selected plant.');
  const start = new Date(`${day}T${shift.start}:00+05:30`);
  return { start, end: new Date(start.getTime() + shift.durationMinutes * 60_000) };
}

export function makeSchedule(start, end) {
  const tasks = [{ kind: 'fpa', dueAt: start, status: 'pending' }];
  for (let due = start.getTime() + 7_200_000; due < end.getTime(); due += 7_200_000) {
    tasks.push({ kind: 'time-check', dueAt: new Date(due), status: 'pending' });
  }
  tasks.push({ kind: 'last-part', dueAt: end, status: 'pending' });
  return tasks;
}
