/**
 * invoicePricing.ts — what a private-pay (or contract) invoice for these visits comes to.
 *
 * Used to make the invoice and to show its amount beforehand in Billing, so the number on the
 * button and the number on the invoice are the same. Reads only: the caller records discount use.
 */

export interface PricedLine {
  note_id: number;
  description: string;
  cpt_code: string;
  service_date: string;
  units: number;
  unit_price: number;
  amount: number;
}

export interface PricedVisits {
  items: PricedLine[];
  total: number;
  discountAmount: number;
  /** discount id → sessions of it these visits use up */
  discountUsage: Map<number, number>;
  activeDiscounts: any[];
  discountNote: string;
}

export interface PricingContext {
  fees: Map<string, any>;
  entityFees: Map<string, any>;
  discounts: any[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function loadPricingContext(db: any, clientId: number | null, entityId: number | null | undefined, today: string): PricingContext {
  const fees = new Map<string, any>((db.prepare('SELECT * FROM fee_schedule WHERE deleted_at IS NULL').all() as any[]).map((f) => [f.cpt_code, f]));
  const entityFees = new Map<string, any>(entityId
    ? (db.prepare('SELECT * FROM entity_fee_schedules WHERE entity_id = ? AND deleted_at IS NULL').all(entityId) as any[])
      .filter((f) => f.cpt_code).map((f) => [f.cpt_code, f])
    : []);
  const discounts = clientId && !entityId
    ? db.prepare(`
        SELECT * FROM client_discounts
        WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL AND (end_date IS NULL OR end_date >= ?)
        ORDER BY created_at DESC
      `).all(clientId, today) as any[]
    : [];
  return { fees, entityFees, discounts };
}

export function priceVisits(notes: any[], ctx: PricingContext): PricedVisits {
  let subtotal = 0;
  let discountAmount = 0;
  const items: PricedLine[] = [];
  const discountUsage = new Map<number, number>();

  for (const note of notes) {
    let cptLines: { code: string; units: number }[] = [];
    try {
      const parsed = JSON.parse(note.cpt_codes || '[]');
      if (Array.isArray(parsed)) cptLines = parsed.filter((l: any) => l?.code && l.code.trim());
    } catch { /* fall back to the single code */ }
    if (cptLines.length === 0) cptLines = [{ code: note.cpt_code || '', units: note.units || 1 }];

    for (const line of cptLines) {
      const units = line.units || 1;
      const entityFee = ctx.entityFees.get(line.code);
      const fee = ctx.fees.get(line.code);
      const basePrice = entityFee?.default_rate || note.rate_override || fee?.amount || note.charge_amount || 0;
      let unitPrice = basePrice;

      if (ctx.discounts.length > 0) {
        let applied = false;
        for (const disc of ctx.discounts) {
          if (applied) break;
          const used = discountUsage.get(disc.id) || 0;
          if (disc.discount_type === 'package' && disc.total_sessions - (disc.sessions_used + used) > 0) {
            unitPrice = (disc.paid_sessions * disc.session_rate) / disc.total_sessions;
            discountUsage.set(disc.id, used + 1);
            applied = true;
          } else if (disc.discount_type === 'flat_rate'
            && (disc.flat_rate_sessions ? disc.flat_rate_sessions - (disc.flat_rate_sessions_used + used) : Infinity) > 0) {
            unitPrice = disc.flat_rate;
            discountUsage.set(disc.id, used + 1);
            applied = true;
          }
        }
        if (!applied) {
          for (const disc of ctx.discounts) {
            if (disc.discount_type !== 'persistent') continue;
            if (disc.discount_percent) unitPrice = unitPrice * (1 - disc.discount_percent / 100);
            else if (disc.discount_fixed) unitPrice = Math.max(0, unitPrice - disc.discount_fixed);
          }
        }
        discountAmount += (basePrice - unitPrice) * units;
      }

      const amount = unitPrice * units;
      subtotal += amount;
      items.push({
        note_id: note.id,
        description: entityFee?.description || fee?.description || `Service on ${note.date_of_service}`,
        cpt_code: line.code,
        service_date: note.date_of_service,
        units,
        unit_price: cents(unitPrice),
        amount: cents(amount),
      });
    }
  }

  const labels = ctx.discounts
    .filter((d) => d.discount_type === 'persistent' || (discountUsage.get(d.id) || 0) > 0)
    .map((d) => d.label || d.discount_type);
  return {
    items,
    total: cents(subtotal),
    discountAmount: cents(discountAmount),
    discountUsage,
    activeDiscounts: ctx.discounts,
    discountNote: labels.length > 0 ? `Discounts applied: ${labels.join(', ')}` : '',
  };
}

/** Gives back the package or flat-rate sessions an invoice used, when that invoice is deleted. */
export function restoreDiscountUse(db: any, usageJson: string | null | undefined): void {
  let usage: Array<[number, number]> = [];
  try { usage = JSON.parse(usageJson || '[]'); } catch { return; }
  for (const [id, sessions] of usage) {
    db.prepare(`
      UPDATE client_discounts SET
        sessions_used = CASE WHEN discount_type = 'package' THEN MAX(0, sessions_used - ?) ELSE sessions_used END,
        flat_rate_sessions_used = CASE WHEN discount_type = 'flat_rate' THEN MAX(0, flat_rate_sessions_used - ?) ELSE flat_rate_sessions_used END,
        status = CASE WHEN status = 'exhausted' THEN 'active' ELSE status END, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(sessions, sessions, id);
  }
}
