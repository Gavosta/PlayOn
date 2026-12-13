import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedSysNestRequest } from './sysNestPermissions.ts';

test('allows only the read-only monitoring route for monitoring access', () => {
  assert.equal(isAllowedSysNestRequest('GET', '/api/integrations/sysnest/monitoring'), true);
  assert.equal(isAllowedSysNestRequest('POST', '/api/integrations/sysnest/monitoring'), false);
  assert.equal(isAllowedSysNestRequest('GET', '/api/admin/dashboard'), false);
});

test('preserves existing SysNest library permissions', () => {
  assert.equal(isAllowedSysNestRequest('GET', '/api/admin/file-directories'), true);
  assert.equal(isAllowedSysNestRequest('GET', '/api/admin/directories/list'), true);
  assert.equal(isAllowedSysNestRequest('POST', '/api/admin/directories'), true);
  assert.equal(isAllowedSysNestRequest('POST', '/api/media/upload'), true);
});

test('rejects unrelated admin and media operations', () => {
  assert.equal(isAllowedSysNestRequest('GET', '/api/admin/users-overview'), false);
  assert.equal(isAllowedSysNestRequest('DELETE', '/api/admin/users'), false);
  assert.equal(isAllowedSysNestRequest('POST', '/api/media/item-1'), false);
});
