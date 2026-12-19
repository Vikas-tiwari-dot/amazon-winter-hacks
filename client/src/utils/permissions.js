// UI-ONLY mirror of the server permission table, used to hide controls a role cannot use.
// It is NOT security: the server re-checks every request against its own table (server/src/gateway/permissions.js).
const A = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER'];
const TABLE = {
  'sale.create': ['OWNER', 'MANAGER', 'STAFF'], 'expense.create': ['OWNER', 'MANAGER', 'ACCOUNTANT'], 'credit.create': ['OWNER', 'MANAGER', 'STAFF'],
  'expense.read': ['OWNER', 'MANAGER', 'ACCOUNTANT'], 'report.read': ['OWNER', 'MANAGER', 'ACCOUNTANT'], 'voice.use': ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF'],
  'member.list': ['OWNER', 'MANAGER'], 'member.manage': ['OWNER'], 'killswitch.business.toggle': ['OWNER'], 'audit.verify': ['OWNER'], 'audit.read': ['OWNER', 'MANAGER', 'ACCOUNTANT'],
  'settings.update.threshold': ['OWNER'], 'account.delete.request': ['OWNER'], 'settings.read': A, 'advisor.ask': A, 'notification.read': A, 'notification.manage': ['OWNER', 'MANAGER'], 'integration.read': ['OWNER', 'MANAGER'], 'integration.manage': ['OWNER'],
};
export const can = (role, code) => Boolean(TABLE[code]?.includes(role));
export const ROLE_LABEL = { OWNER: 'Owner', MANAGER: 'Manager', ACCOUNTANT: 'Accountant', STAFF: 'Staff', VIEWER: 'Viewer (sirf dekhna)' };
