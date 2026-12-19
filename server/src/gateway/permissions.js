// Single source of truth for authorisation (deny by default). Roles: OWNER MANAGER ACCOUNTANT STAFF VIEWER.
const O = 'OWNER', M = 'MANAGER', A = 'ACCOUNTANT', S = 'STAFF', V = 'VIEWER';
const ALL = [O, M, A, S, V];

export const ROLES = ALL;
export const PERMISSIONS = Object.freeze({
  // financial
  'sale.create': [O, M, S], 'expense.create': [O, M, A], 'credit.create': [O, M, S], 'repayment.create': [O, M, A, S],
  'transaction.undo': [O, M],
  // inventory
  'stock.in': [O, M, S], 'stock.out': [O, M], 'stock.adjust': [O, M],
  'product.create': [O, M], 'product.update': [O, M], 'product.delete': [O, M],
  // customers
  'customer.create': [O, M, S], 'customer.update': [O, M], 'customer.creditlimit.update': [O, M], 'customer.delete': [O, M],
  // reads
  'dashboard.read': ALL, 'ledger.read': ALL, 'expense.read': [O, M, A], 'customer.read': ALL, 'inventory.read': ALL,
  'report.read': [O, M, A], 'export.csv': [O, M, A], 'export.pdf': [O, M, A], 'export.backup': [O],
  'audit.read': [O, M, A], 'audit.verify': [O], 'voice.use': [O, M, A, S],
  // settings & admin
  'settings.read': ALL, 'settings.update.general': [O, M], 'settings.update.threshold': [O],
  'business.profile.update': [O, M], 'category.manage': [O, M, A], 'demo.load': [O], 'demo.clear': [O],
  'member.list': [O, M], 'member.manage': [O], 'killswitch.business.toggle': [O], 'account.delete.request': [O],
  'self.account': ALL,
  // AI + notifications + integrations (SARATHI 2.0 phase 2)
  'advisor.ask': ALL, 'notification.read': ALL, 'notification.manage': [O, M], 'integration.read': [O, M], 'integration.manage': [O],
});

export const can = (role, code) => Boolean(PERMISSIONS[code]?.includes(role));

// Voice/pending intents -> permission codes (an intent may need several, e.g. creating a customer/product on the fly).
export const INTENT_PERMISSIONS = Object.freeze({
  ADD_SALE: ['sale.create'], ADD_EXPENSE: ['expense.create'], ADD_CREDIT: ['credit.create'], RECORD_REPAYMENT: ['repayment.create'],
  ADD_STOCK: ['stock.in'], REMOVE_STOCK: ['stock.out'], UPDATE_STOCK: ['stock.adjust'], UNDO: ['transaction.undo'],
});
export function permissionsForIntent(intent, params = {}) {
  const base = [...(INTENT_PERMISSIONS[intent] || [])];
  if (params.createCustomer) base.push('customer.create');
  if (params.createProduct) base.push('product.create');
  return base;
}

// Sensitive settings keys need the stricter permission.
export const THRESHOLD_SETTING_KEYS = Object.freeze(['confirmThreshold', 'staffTxnLimit', 'voiceApprovalMax', 'stepUpThreshold', 'creditLimitMode']);
export const settingsPermissionFor = (patch) => (Object.keys(patch || {}).some((k) => THRESHOLD_SETTING_KEYS.includes(k)) ? 'settings.update.threshold' : 'settings.update.general');
