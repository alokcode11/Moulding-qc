import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, workspaces } from './roles.js';
test('every active role maps to its unique workspace', () => {
  const paths = Object.entries(workspaces).map(([role, workspace]) => {
    assert.equal(destination({ role, status: 'active' }), workspace.path);
    return workspace.path;
  });
  assert.equal(new Set(paths).size, 9);
});
test('anonymous, pending, revoked and unknown roles cannot enter workspaces', () => {
  assert.equal(destination(null), '/login');
  for (const status of ['pending','revoked','invited','rejected','unverified']) {
    assert.equal(destination({ role: 'superadmin', status }), '/access-status');
  }
  assert.equal(destination({ role: 'unknown', status: 'active' }), '/access-status');
  assert.equal(destination({ role: 'constructor', status: 'active' }), '/access-status');
});
