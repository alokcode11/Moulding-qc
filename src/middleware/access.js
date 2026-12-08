import { ApiError } from '../lib/http.js';

export const stages = ['qa', 'process-engineer', 'production-engineer', 'tool-room'];
export const businessRoles = ['superadmin', 'qc-head', 'supervisor', 'operator', ...stages];
export const requestableRoles = businessRoles.filter(role => role !== 'superadmin');

export function allow(...roles) {
  return (request, response, next) => {
    if (request.member?.status !== 'active' || !roles.includes(request.member.role)) {
      throw new ApiError(403, 'You do not have access to this operation.');
    }
    next();
  };
}

export function plantScope(member) {
  return member.plants.includes('*') ? {} : { plantId: { $in: member.plants } };
}

export function checkPlant(member, plantId) {
  if (!member.plants.includes('*') && !member.plants.includes(plantId)) {
    throw new ApiError(403, 'This plant is outside your assigned scope.');
  }
}
