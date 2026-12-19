import { prisma } from '../config/prisma.js';
import { guardedTx } from '../gateway/core.js';
import { D } from '../utils/money.js';
import { conflict } from '../middleware/errorHandler.js';
import { normalizeName } from '../ai/matching.js';
import { audit } from './audit.js';
import { getProduct } from './ops.js';

export const isLow = (p) => D(p.quantity).lte(D(p.lowStockThreshold)) && D(p.lowStockThreshold).gt(0);

export const serializeProduct = (p) => ({ ...p, low: isLow(p) });

export async function listProducts(businessId, { search, filter, category, sort = 'name', archived = false }) {
  let rows = (await prisma.product.findMany({ where: { businessId, archived, ...(category ? { category } : {}) } })).map(serializeProduct);
  if (search) {
    const q = normalizeName(search);
    rows = rows.filter((r) => r.normalizedName.includes(q) || r.aliases.some((a) => normalizeName(a).includes(q)));
  }
  if (filter === 'low') rows = rows.filter((r) => r.low);
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    quantity: (a, b) => D(a.quantity).cmp(D(b.quantity)),
    recent: (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt),
  };
  return rows.sort(sorters[sort] || sorters.name);
}

export async function lowStock(businessId) {
  return (await listProducts(businessId, { filter: 'low' }));
}

export async function updateProduct(ctx, id, d) {
  return guardedTx(ctx, {}, async (tx) => {
    const before = await getProduct(tx, ctx.businessId, id, { allowArchived: true });
    const data = {};
    if (d.name !== undefined) {
      const normalizedName = normalizeName(d.name);
      const dup = await tx.product.findFirst({ where: { businessId: ctx.businessId, normalizedName, NOT: { id } } });
      if (dup) throw conflict(`"${dup.name}" naam ka product pehle se hai.`, 'PRODUCT_EXISTS');
      data.name = d.name.trim();
      data.normalizedName = normalizedName;
    }
    for (const k of ['unit', 'category', 'barcode', 'archived']) if (d[k] !== undefined) data[k] = d[k];
    if (d.aliases !== undefined) data.aliases = [...new Set(d.aliases.map((a) => a.trim()).filter(Boolean))];
    for (const k of ['purchasePrice', 'sellingPrice']) if (d[k] !== undefined) data[k] = d[k] === null ? null : D(d[k]).toString();
    if (d.lowStockThreshold !== undefined) data.lowStockThreshold = D(d.lowStockThreshold).toString();
    const after = await tx.product.update({ where: { id }, data });
    await audit(tx, ctx, { entity: 'Product', entityId: id, action: 'UPDATE', before, after });
    return after;
  });
}

export async function deleteProduct(ctx, id) {
  return guardedTx(ctx, {}, async (tx) => {
    const p = await getProduct(tx, ctx.businessId, id, { allowArchived: true });
    const [mv, sales] = await Promise.all([
      tx.stockMovement.count({ where: { businessId: ctx.businessId, productId: id } }),
      tx.sale.count({ where: { businessId: ctx.businessId, productId: id } }),
    ]);
    if (mv || sales) throw conflict('Is product ki history (stock/sale) maujood hai, isliye delete nahi ho sakta. Archive kar dein.', 'HAS_HISTORY', { archiveInstead: true });
    await tx.product.delete({ where: { id } });
    await audit(tx, ctx, { entity: 'Product', entityId: id, action: 'DELETE', before: p });
    return { deleted: true };
  });
}
