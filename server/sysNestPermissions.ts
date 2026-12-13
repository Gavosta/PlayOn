export function isAllowedSysNestRequest(method: string, requestPath: string): boolean {
  if (method === 'GET') {
    return requestPath === '/api/admin/file-directories' ||
      requestPath === '/api/admin/directories/list' ||
      requestPath === '/api/integrations/sysnest/monitoring';
  }
  if (
    (method === 'POST' || method === 'PATCH' || method === 'DELETE') &&
    requestPath === '/api/admin/directories'
  ) {
    return true;
  }
  if (method === 'POST' && requestPath === '/api/media/upload') return true;
  return (
    (method === 'PATCH' || method === 'DELETE') &&
    /^\/api\/media\/[a-zA-Z0-9_-]{1,64}$/.test(requestPath)
  );
}
