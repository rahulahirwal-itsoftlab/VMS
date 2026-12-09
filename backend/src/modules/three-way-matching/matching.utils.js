import { THREE_WAY_MATCH_STATUS } from '../../utils/approval-helper.js';

const isMissing = (value) => value === undefined || value === null || value === '';

const toNumber = (value) => {
  if (isMissing(value)) return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};

const toNullableNumber = (value) => {
  if (isMissing(value)) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

/**
 * Convert currency value into exact integer paise/cents to eliminate IEEE-754 float drift.
 */
export const toPaise = (value) => {
  if (isMissing(value)) return 0;
  const raw = String(value).trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(raw);
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    const whole = Number(match[2]);
    const fracRaw = match[3] || '';
    const cents = Number(fracRaw.slice(0, 2).padEnd(2, '0'));
    const roundDigit = Number(fracRaw[2] || '0');
    const carry = roundDigit >= 5 ? 1 : 0;
    return sign * (whole * 100 + cents + carry);
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : 0;
};

export const fromPaise = (paise) => Math.round(Number(paise || 0)) / 100;

const samePaise = (a, b, tolerancePaise = 1) =>
  !isMissing(a) && !isMissing(b) && Math.abs(toPaise(a) - toPaise(b)) <= tolerancePaise;

const sameQty = (a, b) =>
  !isMissing(a) && !isMissing(b) && Math.abs(toNumber(a) - toNumber(b)) <= 0.001;

const addNullable = (current, value) => {
  const numeric = toNullableNumber(value);
  if (numeric === null) return current;
  return Math.round(((current ?? 0) + numeric) * 1000) / 1000;
};

const norm = (value) => String(value || '').trim().toLowerCase();

const matchingDebugEnabled = () =>
  process.env.NODE_ENV !== 'production' || process.env.DEBUG_INVOICE_FLOW === 'true';

const matchingLogLabel = {
  purchase_order: '[3WAY MATCH] PO comparison',
  goods_receipt_note: '[3WAY MATCH] GRN comparison',
  delivery_challan: '[3WAY MATCH] Delivery Challan comparison',
  item: '[3WAY MATCH] Item comparison',
  quantity: '[3WAY MATCH] Quantity comparison',
  unit_price: '[3WAY MATCH] Price comparison',
  taxable_amount: '[3WAY MATCH] Taxable amount comparison',
  subtotal: '[3WAY MATCH] Subtotal comparison',
  gst: '[3WAY MATCH] Tax comparison',
  cgst: '[3WAY MATCH] CGST comparison',
  sgst: '[3WAY MATCH] SGST comparison',
  igst: '[3WAY MATCH] IGST comparison',
  header_gst: '[3WAY MATCH] Header Tax comparison',
  amount: '[3WAY MATCH] Total comparison',
  line_total: '[3WAY MATCH] Total comparison',
  grn_amount: '[3WAY MATCH] Total comparison',
  delivery_challan_amount: '[3WAY MATCH] Total comparison',
};

const logMatchingDetail = (detail) => {
  if (!matchingDebugEnabled()) return;
  console.info(matchingLogLabel[detail.field] || `[3WAY MATCH] ${detail.label} comparison`, {
    field: detail.field,
    status: detail.status,
    poValue: detail.poValue ?? null,
    grnValue: detail.grnValue ?? null,
    deliveryChallanValue: detail.deliveryChallanValue ?? null,
    invoiceValue: detail.invoiceValue ?? null,
    difference: detail.difference ?? null,
    reason: detail.reason,
  });
};

const asArray = (value) => {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const parseObject = (value) => {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

const stableItemKey = (item = {}) =>
  norm(
    item.poItemId ||
      item.po_item_id ||
      item.itemId ||
      item.item_id ||
      item.productId ||
      item.product_id ||
      item.itemCode ||
      item.item_code ||
      item.sku ||
      item.productCode ||
      item.product_code,
  );

const fallbackItemKey = (item = {}) =>
  norm(item.itemName || item.item_name || item.name || item.description);

const itemIdentity = (item = {}) => {
  const stable = stableItemKey(item);
  if (stable) return { key: stable, type: 'stable' };
  const fallback = fallbackItemKey(item);
  return fallback ? { key: fallback, type: 'name' } : { key: '', type: 'missing' };
};

const getItemFromIndex = (index, invoiceItem) => {
  const identity = itemIdentity(invoiceItem);
  if (!identity.key) return null;
  return identity.type === 'stable'
    ? index.stable.get(identity.key) || null
    : index.name.get(identity.key) || null;
};

const mapItems = (items) => {
  const stable = new Map();
  const name = new Map();
  for (const item of asArray(items)) {
    const stableKey = stableItemKey(item);
    const nameKey = fallbackItemKey(item);
    const key = stableKey || nameKey;
    if (!key) continue;
    const targetMap = stableKey ? stable : name;
    const unitPricePaise = toPaise(item.unitPrice ?? item.unit_price ?? item.rate);
    const existing = targetMap.get(key) || {
      itemName: item.itemName || item.item_name || item.name || '',
      itemCode: item.itemCode || item.item_code || item.sku || '',
      description: item.description || '',
      hsnCode: item.hsnCode || item.hsn_code || '',
      unit: item.unit || item.uom || '',
      quantity: null,
      orderedQuantity: null,
      receivedQuantity: null,
      acceptedQuantity: null,
      rejectedQuantity: null,
      deliveredQuantity: null,
      unitPrice: fromPaise(unitPricePaise),
      unitPricePaise,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      hasTaxSplit: false,
      gstPaise: 0,
      taxablePaise: 0,
      lineTotalPaise: 0,
    };

    const rawQty = toNumber(item.quantity ?? item.qty);
    existing.quantity = addNullable(existing.quantity, item.quantity ?? item.qty);
    existing.orderedQuantity = addNullable(
      existing.orderedQuantity,
      item.orderedQuantity ?? item.ordered_quantity ?? item.quantity ?? item.qty,
    );
    existing.receivedQuantity = addNullable(
      existing.receivedQuantity,
      item.receivedQuantity ?? item.received_quantity ?? item.quantity ?? item.qty,
    );
    existing.acceptedQuantity = addNullable(
      existing.acceptedQuantity,
      item.acceptedQuantity ?? item.accepted_quantity,
    );
    existing.rejectedQuantity = addNullable(
      existing.rejectedQuantity,
      item.rejectedQuantity ?? item.rejected_quantity,
    );
    existing.deliveredQuantity = addNullable(
      existing.deliveredQuantity,
      item.deliveredQuantity ?? item.delivered_quantity ?? item.quantity ?? item.qty,
    );

    const cgstRaw = item.cgst ?? item.cgstAmount ?? item.cgst_amount;
    const sgstRaw = item.sgst ?? item.sgstAmount ?? item.sgst_amount;
    const igstRaw = item.igst ?? item.igstAmount ?? item.igst_amount;
    if (!isMissing(cgstRaw) || !isMissing(sgstRaw) || !isMissing(igstRaw)) {
      existing.hasTaxSplit = true;
    }
    existing.cgstPaise += toPaise(cgstRaw);
    existing.sgstPaise += toPaise(sgstRaw);
    existing.igstPaise += toPaise(igstRaw);

    const explicitGst = item.gstAmount ?? item.gst_amount ?? item.taxAmount ?? item.tax_amount;
    existing.gstPaise += !isMissing(explicitGst)
      ? toPaise(explicitGst)
      : existing.hasTaxSplit
        ? toPaise(cgstRaw) + toPaise(sgstRaw) + toPaise(igstRaw)
        : 0;

    const explicitTaxable =
      item.taxableAmount ??
      item.taxable_amount ??
      item.amountBeforeTax ??
      item.amount_before_tax;
    existing.taxablePaise += !isMissing(explicitTaxable)
      ? toPaise(explicitTaxable)
      : Math.round(rawQty * unitPricePaise);

    const explicitLineTotal =
      item.lineTotal ?? item.line_total ?? item.total ?? item.amount;
    existing.lineTotalPaise += toPaise(explicitLineTotal);

    // Maintain backwards-compatible rupee properties
    existing.cgst = fromPaise(existing.cgstPaise);
    existing.sgst = fromPaise(existing.sgstPaise);
    existing.igst = fromPaise(existing.igstPaise);
    existing.gstAmount = fromPaise(existing.gstPaise);
    existing.taxableAmount = fromPaise(existing.taxablePaise);
    existing.lineTotal = fromPaise(existing.lineTotalPaise);

    targetMap.set(key, existing);
    if (stableKey && nameKey && !name.has(nameKey)) {
      name.set(nameKey, existing);
    }
  }
  return { stable, name };
};

const documentSnapshot = ({ invoice, po, grns, deliveryChallan }) => {
  const primaryGrn = grns[0] || null;
  const combinedGrnTotalPaise = grns.reduce((acc, g) => acc + toPaise(g.total_amount), 0);
  const combinedGrnGstPaise = grns.reduce((acc, g) => acc + toPaise(g.gst_amount), 0);
  const combinedGrnItems = grns.flatMap((g) => asArray(g.line_items || g.items));

  return {
    purchaseOrder: {
      id: po.id,
      poNumber: po.po_number,
      vendorName: po.vendor?.name || '',
      vendorCode: po.vendor?.vendor_code || '',
      poDate: po.order_date,
      grandTotal: fromPaise(toPaise(po.amount)),
      gstAmount: fromPaise(toPaise(po.gst_amount || po.tax_summary?.gstAmount)),
      items: asArray(po.line_items),
    },
    goodsReceiptNote: primaryGrn
      ? {
          id: primaryGrn.id,
          grnIds: grns.map((g) => g.id),
          grnNumber: grns.map((g) => g.grn_number).filter(Boolean).join(', '),
          receivedDate: primaryGrn.receipt_date || primaryGrn.delivery_date,
          warehouseId: primaryGrn.warehouse_id || null,
          warehouseName: primaryGrn.warehouse?.name || primaryGrn.warehouse_name || null,
          inventoryPostingStatus:
            primaryGrn.inventory_posting_status || (primaryGrn.inventory_posted_at ? 'POSTED' : 'PENDING'),
          totalReceivedQuantity: combinedGrnItems.reduce(
            (sum, it) => sum + toNumber(it.receivedQuantity ?? it.received_quantity ?? it.quantity),
            0,
          ),
          totalAcceptedQuantity: combinedGrnItems.reduce(
            (sum, it) => sum + toNumber(it.acceptedQuantity ?? it.accepted_quantity),
            0,
          ),
          totalRejectedQuantity: combinedGrnItems.reduce(
            (sum, it) => sum + toNumber(it.rejectedQuantity ?? it.rejected_quantity),
            0,
          ),
          totalDamagedQuantity: combinedGrnItems.reduce(
            (sum, it) => sum + toNumber(it.damagedQuantity ?? it.damaged_quantity ?? it.defectiveQuantity ?? it.defective_quantity),
            0,
          ),
          remarks: primaryGrn.remarks,
          grandTotal: fromPaise(combinedGrnTotalPaise),
          gstAmount: fromPaise(combinedGrnGstPaise),
          items: combinedGrnItems,
        }
      : null,
    deliveryChallan: deliveryChallan
      ? {
          id: deliveryChallan.id,
          deliveryChallanNumber: deliveryChallan.delivery_challan_number,
          deliveryDate: deliveryChallan.delivery_date,
          vehicleDetails: deliveryChallan.vehicle_details,
          remarks: deliveryChallan.remarks,
          vendorName: deliveryChallan.vendor_name || '',
          vendorCode: deliveryChallan.vendor_code || '',
          grandTotal: fromPaise(toPaise(deliveryChallan.total_amount)),
          gstAmount: fromPaise(toPaise(deliveryChallan.gst_amount)),
          items: asArray(deliveryChallan.line_items),
        }
      : null,
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      invoiceDate: invoice.invoice_date,
      vendorName: invoice.vendor?.name || '',
      vendorCode: invoice.vendor?.vendor_code || '',
      grandTotal: fromPaise(toPaise(invoice.invoice_total ?? invoice.amount)),
      gstAmount: fromPaise(toPaise(parseObject(invoice.tax_summary).gstAmount)),
      items: asArray(invoice.line_items),
    },
  };
};

const diff = (invoiceValue, comparisonValue) => {
  if (isMissing(invoiceValue) || isMissing(comparisonValue)) return null;
  const invPaise = toPaise(invoiceValue);
  const cmpPaise = toPaise(comparisonValue);
  return fromPaise(cmpPaise - invPaise);
};

const comparisonDetail = ({
  field,
  ok,
  reason,
  poValue,
  grnValue,
  invoiceValue,
  deliveryChallanValue = undefined,
  notFound = false,
  pending = false,
  unavailable = false,
}) => ({
  field,
  label: field.replace(/_/g, ' '),
  status: unavailable ? 'UNAVAILABLE' : pending || notFound ? 'PENDING' : ok ? 'MATCHED' : 'MISMATCH',
  reason: unavailable ? reason : ok ? 'Matched against live database records.' : reason,
  po_value: poValue,
  grn_value: grnValue,
  delivery_challan_value: deliveryChallanValue,
  invoice_value: invoiceValue,
  poValue,
  grnValue,
  deliveryChallanValue,
  invoiceValue,
  difference: diff(invoiceValue, grnValue ?? deliveryChallanValue ?? poValue),
});

const aggregateStatus = (details) => {
  if (!details.length) return 'PENDING';
  const statuses = details.map((detail) => detail.status);
  if (statuses.every((status) => status === 'UNAVAILABLE')) return 'UNAVAILABLE';
  if (statuses.every((status) => status === 'MATCHED' || status === 'UNAVAILABLE')) return 'MATCHED';
  if (statuses.some((status) => status === 'MISMATCH')) return 'MISMATCH';
  if (statuses.some((status) => status === 'PENDING')) return 'PENDING';
  return 'MISMATCH';
};

const aggregateDetails = (results, fields, label) => {
  const grouped = results.filter((item) => fields.includes(item.field));
  if (!grouped.length) {
    return {
      field: fields[0],
      label,
      status: 'PENDING',
      reason: 'Matching check was not completed.',
    };
  }

  const status = aggregateStatus(grouped);
  const failures = grouped.filter((item) => item.status !== 'MATCHED' && item.status !== 'UNAVAILABLE');
  const first = failures[0] || grouped[0];
  return {
    ...first,
    field: fields[0],
    label,
    status,
    reason:
      status === 'UNAVAILABLE'
        ? first.reason
        : status === 'MATCHED'
          ? 'Matched against live database records.'
          : failures.map((item) => item.reason).filter(Boolean).join(' ') || first.reason,
    matchedCount: grouped.filter((item) => item.status === 'MATCHED').length,
    totalCount: grouped.filter((item) => item.status !== 'UNAVAILABLE').length,
    details: grouped,
  };
};

export const compareThreeWayDocuments = ({
  invoice,
  purchaseOrder,
  grn = null,
  grns = null,
  deliveryChallan = null,
  options = {},
}) => {
  const po = purchaseOrder;
  const effectiveGrns =
    Array.isArray(grns) && grns.length > 0 ? grns : grn ? [grn] : [];
  const primaryGrn = effectiveGrns[0] || null;
  const combinedGrnRawItems = effectiveGrns.flatMap((g) =>
    asArray(g.line_items || g.items),
  );

  const poItems = mapItems(po?.line_items || po?.items);
  const grnItems = mapItems(combinedGrnRawItems);
  const challanItems = mapItems(deliveryChallan?.line_items || deliveryChallan?.items);
  const invoiceItems = mapItems(invoice.line_items || invoice.items);

  const unmatched = [];
  const matched = [];
  const results = [];
  const warnings = [];

  const check = (
    field,
    ok,
    reason,
    poValue,
    grnValue,
    invoiceValue,
    deliveryChallanValue = undefined,
    opts = {},
  ) => {
    const detail = comparisonDetail({
      field,
      ok,
      reason,
      poValue,
      grnValue,
      invoiceValue,
      deliveryChallanValue,
      notFound: opts.notFound,
      pending: opts.pending,
      unavailable: opts.unavailable,
    });
    results.push(detail);
    logMatchingDetail(detail);
    if (detail.status === 'MATCHED') matched.push(field);
    else if (detail.status !== 'UNAVAILABLE') unmatched.push(detail);
    return detail;
  };

  const poActive =
    Boolean(po?.id) &&
    !po.deleted_at &&
    !['cancelled', 'rejected'].includes(norm(po.status));

  check(
    'purchase_order',
    poActive && invoice.purchase_order_id === po.id,
    !poActive && po?.id
      ? `Purchase Order ${po.po_number || ''} is ${po.status || 'deleted'} and cannot be matched.`
      : 'Purchase Order record not found or invoice is linked to a different Purchase Order.',
    po?.po_number,
    primaryGrn?.purchase_order?.po_number,
    invoice.purchase_order_id,
    deliveryChallan?.purchase_order?.po_number,
    { pending: !po?.id },
  );

  const allGrnsVendorMatch = effectiveGrns.every(
    (g) => !g.vendor_id || g.vendor_id === po?.vendor_id,
  );
  check(
    'vendor',
    Boolean(po?.vendor_id) &&
      invoice.vendor_id === po.vendor_id &&
      allGrnsVendorMatch &&
      (!deliveryChallan || deliveryChallan.vendor_id === po.vendor_id),
    'Vendor does not match across Purchase Order, Delivery Challan, GRN, and Invoice.',
    po?.vendor?.vendor_code,
    primaryGrn?.vendor_code,
    invoice.vendor?.vendor_code,
    deliveryChallan?.vendor_code,
  );

  const anyGrnRejected = effectiveGrns.some((g) => norm(g.status) === 'rejected');
  const anyGrnFailedPosting = effectiveGrns.some((g) => norm(g.inventory_posting_status) === 'failed');
  check(
    'goods_receipt_note',
    effectiveGrns.length > 0 && !anyGrnRejected && !anyGrnFailedPosting,
    anyGrnRejected
      ? 'Selected GRN is REJECTED.'
      : anyGrnFailedPosting
        ? 'GRN inventory posting has FAILED; goods cannot be verified as matched.'
        : 'GRN record not found.',
    po?.po_number,
    effectiveGrns.map((g) => g.grn_number).filter(Boolean).join(', ') || null,
    invoice.invoice_number,
    deliveryChallan?.delivery_challan_number,
    { pending: effectiveGrns.length === 0 },
  );

  if (!String(invoice.invoice_number || '').trim()) {
    check(
      'invoice_number',
      false,
      'Vendor invoice number is missing and required for three-way matching.',
      po?.po_number,
      primaryGrn?.grn_number,
      invoice.invoice_number || null,
      deliveryChallan?.delivery_challan_number,
    );
  }

  const rawInvoiceItems = asArray(invoice.line_items || invoice.items);
  if (rawInvoiceItems.length === 0) {
    check(
      'item',
      false,
      'Vendor invoice contains no line items to compare against Purchase Order and GRN.',
      asArray(po?.line_items || po?.items).length,
      combinedGrnRawItems.length,
      0,
      deliveryChallan ? asArray(deliveryChallan.line_items || deliveryChallan.items).length : 'UNAVAILABLE',
    );
  }

  const dcCancelled = norm(deliveryChallan?.status) === 'cancelled';
  if (!deliveryChallan && options.allowWithoutDeliveryChallan) {
    check(
      'delivery_challan',
      false,
      'Delivery Challan unavailable (optional under current workflow; verified via PO and GRN).',
      po?.po_number,
      primaryGrn?.grn_number,
      invoice.invoice_number,
      'UNAVAILABLE',
      { unavailable: true },
    );
  } else {
    check(
      'delivery_challan',
      Boolean(deliveryChallan?.id) && !dcCancelled,
      dcCancelled
        ? 'Selected Delivery Challan is cancelled.'
        : 'Delivery Challan is required and no Delivery Challan record was found.',
      po?.po_number,
      primaryGrn?.grn_number,
      invoice.invoice_number,
      deliveryChallan?.delivery_challan_number,
      { pending: !deliveryChallan?.id },
    );
  }

  const poTotalPaise = toPaise(po?.amount);
  const invoiceTotalPaise = toPaise(invoice.invoice_total ?? invoice.amount);
  const grnTotalPaise = effectiveGrns.reduce((acc, g) => acc + toPaise(g.total_amount), 0);
  const challanTotalPaise = deliveryChallan ? toPaise(deliveryChallan.total_amount) : 0;

  let isPartialInvoicing = false;
  let matchedLinesPaise = 0;

  for (const rawInvoiceItem of asArray(invoice.line_items || invoice.items)) {
    const invoiceItem = getItemFromIndex(invoiceItems, rawInvoiceItem);
    if (!invoiceItem) {
      check(
        'item',
        false,
        'Invoice item is missing a stable identifier or normalized name.',
        null,
        null,
        rawInvoiceItem?.itemCode || rawInvoiceItem?.itemName || rawInvoiceItem?.description,
        null,
      );
      continue;
    }

    const identity = itemIdentity(rawInvoiceItem);
    const poItem = getItemFromIndex(poItems, rawInvoiceItem);
    const grnItem = getItemFromIndex(grnItems, rawInvoiceItem);
    const challanItem = getItemFromIndex(challanItems, rawInvoiceItem);
    const itemLabel = invoiceItem.itemCode || invoiceItem.itemName || identity.key;

    check(
      'item',
      Boolean(poItem),
      `Invoice item "${itemLabel}" is not present on the Purchase Order by ${
        identity.type === 'stable' ? 'stable item identifier' : 'normalized item name'
      }.`,
      poItem?.itemCode || poItem?.itemName,
      grnItem?.itemCode || grnItem?.itemName,
      invoiceItem.itemCode || invoiceItem.itemName,
      challanItem?.itemCode || challanItem?.itemName,
      { pending: !poItem },
    );
    if (!poItem) continue;

    const invQty = toNumber(invoiceItem.quantity);
    const poQty = toNumber(poItem.quantity);
    const hasAcceptedOrRejectedData =
      grnItem &&
      ((grnItem.acceptedQuantity !== null && grnItem.acceptedQuantity !== undefined) ||
        (grnItem.rejectedQuantity !== null && grnItem.rejectedQuantity !== undefined && grnItem.rejectedQuantity > 0));
    const grnAcceptedQty = grnItem
      ? hasAcceptedOrRejectedData
        ? toNumber(grnItem.acceptedQuantity)
        : toNumber(grnItem.receivedQuantity)
      : null;

    if (grnItem && toNumber(grnItem.rejectedQuantity) > 0) {
      warnings.push(
        `Receipt for "${itemLabel}" recorded ${grnItem.rejectedQuantity} rejected/damaged unit(s).`,
      );
    }

    const invoiceExceedsAccepted =
      grnItem !== null &&
      hasAcceptedOrRejectedData &&
      invQty > grnAcceptedQty + 0.001;
    if (invoiceExceedsAccepted) {
      warnings.push(
        `Invoiced quantity (${invQty}) for "${itemLabel}" exceeds Receipt accepted quantity (${grnAcceptedQty}).`,
      );
    }

    const expectedLineTaxablePaise = Math.round(invQty * invoiceItem.unitPricePaise);
    const lineTaxableConsistent = samePaise(invoiceItem.taxablePaise, expectedLineTaxablePaise);
    const grnIsPartial = effectiveGrns.some(
      (g) => String(g.status || '').toUpperCase() === 'PARTIALLY_ACCEPTED',
    );
    const invoiceTotalStrictlyLessThanPo =
      poTotalPaise > 0 && invoiceTotalPaise > 0 && invoiceTotalPaise < poTotalPaise - 1;

    const validPartialQty =
      invQty > 0 &&
      invQty < poQty - 0.001 &&
      lineTaxableConsistent &&
      (options.allowPartialInvoice || grnIsPartial || invoiceTotalStrictlyLessThanPo) &&
      (effectiveGrns.length === 0 || (grnItem && invQty <= grnAcceptedQty + 0.001)) &&
      (!deliveryChallan || (challanItem && invQty <= toNumber(challanItem.deliveredQuantity) + 0.001));

    if (validPartialQty) {
      isPartialInvoicing = true;
      warnings.push(
        `Partial invoice for "${itemLabel}": billing ${invQty} of ${poQty} ordered unit(s).`,
      );
    }

    const qtyMatchesExact =
      sameQty(invQty, poQty) &&
      (!deliveryChallan || sameQty(invQty, challanItem?.deliveredQuantity)) &&
      (effectiveGrns.length === 0 || (!invoiceExceedsAccepted && sameQty(invQty, grnAcceptedQty)));

    const qtyOk = qtyMatchesExact || validPartialQty;
    check(
      'quantity',
      qtyOk,
      invoiceExceedsAccepted
        ? 'Invoice quantity exceeds accepted Receipt quantity.'
        : 'Invoice quantity does not match Purchase Order, Delivery Challan, or GRN quantity.',
      poQty,
      grnAcceptedQty,
      invQty,
      challanItem?.deliveredQuantity,
    );

    const priceOk = samePaise(invoiceItem.unitPricePaise, poItem.unitPricePaise);
    check(
      'unit_price',
      priceOk,
      'Invoice unit price differs from Purchase Order.',
      poItem.unitPrice,
      grnItem?.unitPrice,
      invoiceItem.unitPrice,
      challanItem?.unitPrice,
    );

    const expectedPoTaxableForInvoicedQty = validPartialQty
      ? Math.round(invQty * poItem.unitPricePaise)
      : poItem.taxablePaise;
    const taxableOk = samePaise(invoiceItem.taxablePaise, expectedPoTaxableForInvoicedQty);
    check(
      'taxable_amount',
      taxableOk,
      'Invoice taxable amount differs from Purchase Order.',
      fromPaise(expectedPoTaxableForInvoicedQty),
      grnItem?.taxableAmount,
      invoiceItem.taxableAmount,
      challanItem?.taxableAmount,
    );

    const ratio = validPartialQty && poQty > 0 ? invQty / poQty : 1;
    const expectedPoGstPaise = Math.round(poItem.gstPaise * ratio);
    const gstOk = samePaise(invoiceItem.gstPaise, expectedPoGstPaise);
    check(
      'gst',
      gstOk,
      'GST differs from Purchase Order.',
      fromPaise(expectedPoGstPaise),
      grnItem?.gstAmount,
      invoiceItem.gstAmount,
      challanItem?.gstAmount,
    );

    // CGST / SGST / IGST line-level breakdown validation when split data exists on either doc
    if (poItem.hasTaxSplit || invoiceItem.hasTaxSplit) {
      const expCgst = Math.round(poItem.cgstPaise * ratio);
      const expSgst = Math.round(poItem.sgstPaise * ratio);
      const expIgst = Math.round(poItem.igstPaise * ratio);
      if (expCgst !== invoiceItem.cgstPaise) {
        check(
          'cgst',
          samePaise(invoiceItem.cgstPaise, expCgst),
          'Invoice CGST differs from Purchase Order CGST.',
          fromPaise(expCgst),
          null,
          invoiceItem.cgst,
        );
      }
      if (expSgst !== invoiceItem.sgstPaise) {
        check(
          'sgst',
          samePaise(invoiceItem.sgstPaise, expSgst),
          'Invoice SGST differs from Purchase Order SGST.',
          fromPaise(expSgst),
          null,
          invoiceItem.sgst,
        );
      }
      if (expIgst !== invoiceItem.igstPaise) {
        check(
          'igst',
          samePaise(invoiceItem.igstPaise, expIgst),
          'Invoice IGST differs from Purchase Order IGST.',
          fromPaise(expIgst),
          null,
          invoiceItem.igst,
        );
      }
    }

    const expectedPoLineTotal = validPartialQty
      ? expectedPoTaxableForInvoicedQty + expectedPoGstPaise
      : poItem.lineTotalPaise;
    const lineTotalOk = samePaise(invoiceItem.lineTotalPaise, expectedPoLineTotal);
    check(
      'line_total',
      lineTotalOk,
      'Invoice line amount differs from Purchase Order line amount.',
      fromPaise(expectedPoLineTotal),
      grnItem?.lineTotal,
      invoiceItem.lineTotal,
      challanItem?.lineTotal,
    );

    if (qtyOk && priceOk && taxableOk && gstOk && lineTotalOk) {
      matchedLinesPaise += invoiceItem.lineTotalPaise || invoiceItem.taxablePaise + invoiceItem.gstPaise;
    }
  }

  for (const [key, poItem] of poItems.stable.entries()) {
    if (!invoiceItems.stable.has(key)) {
      warnings.push(`Purchase Order item "${poItem.itemName || key}" is not present on the Invoice.`);
    }
  }
  for (const [key, poItem] of poItems.name.entries()) {
    if (!invoiceItems.name.has(key) && !poItem.itemCode) {
      warnings.push(`Purchase Order item "${poItem.itemName || key}" is not present on the Invoice.`);
    }
  }

  // Document-level Subtotal, Header tax_summary (GST, CGST, SGST, IGST) & Final Totals
  const poTaxSummary = parseObject(po?.tax_summary);
  const invTaxSummary = parseObject(invoice.tax_summary);
  const headerRatio = isPartialInvoicing && poTotalPaise > 0 ? invoiceTotalPaise / poTotalPaise : 1;

  if (!isMissing(poTaxSummary.subtotal) && !isMissing(invTaxSummary.subtotal)) {
    const expSubPaise = Math.round(toPaise(poTaxSummary.subtotal) * headerRatio);
    check(
      'subtotal',
      samePaise(toPaise(invTaxSummary.subtotal), expSubPaise),
      'Invoice subtotal differs from Purchase Order subtotal.',
      fromPaise(expSubPaise),
      primaryGrn?.subtotal ? fromPaise(toPaise(primaryGrn.subtotal)) : null,
      fromPaise(toPaise(invTaxSummary.subtotal)),
    );
  }

  const poHeaderGstRaw = po?.gst_amount ?? poTaxSummary.gstAmount ?? poTaxSummary.totalGst;
  const invHeaderGstRaw = invTaxSummary.gstAmount ?? invTaxSummary.totalGst ?? invoice.gst_amount;
  if (!isMissing(poHeaderGstRaw) || !isMissing(invHeaderGstRaw)) {
    const expHeaderGstPaise = Math.round(toPaise(poHeaderGstRaw) * headerRatio);
    const actualHeaderGstPaise = toPaise(invHeaderGstRaw);
    if (!samePaise(actualHeaderGstPaise, expHeaderGstPaise)) {
      check(
        'header_gst',
        false,
        'Invoice header tax_summary GST amount differs from Purchase Order.',
        fromPaise(expHeaderGstPaise),
        fromPaise(effectiveGrns.reduce((acc, g) => acc + toPaise(g.gst_amount), 0)),
        fromPaise(actualHeaderGstPaise),
      );
    }
  }

  // Header CGST/SGST/IGST comparison if defined on either header
  const readSummaryTaxValue = (summary, keys) => {
    for (const key of keys) {
      if (!isMissing(summary[key])) return summary[key];
    }
    return undefined;
  };
  for (const [taxKeys, fieldName, labelText] of [
    [['cgst', 'cgstTotal', 'cgstAmount'], 'cgst', 'CGST'],
    [['sgst', 'sgstTotal', 'sgstAmount'], 'sgst', 'SGST'],
    [['igst', 'igstTotal', 'igstAmount'], 'igst', 'IGST'],
  ]) {
    const poTaxVal = readSummaryTaxValue(poTaxSummary, taxKeys);
    const invTaxVal = readSummaryTaxValue(invTaxSummary, taxKeys);
    if (
      (!isMissing(poTaxVal) || !isMissing(invTaxVal)) &&
      !results.some((r) => r.field === fieldName)
    ) {
      const expPaise = Math.round(toPaise(poTaxVal) * headerRatio);
      const actPaise = toPaise(invTaxVal);
      if (!samePaise(actPaise, expPaise)) {
        check(
          fieldName,
          false,
          `Invoice header ${labelText} differs from Purchase Order ${labelText}.`,
          fromPaise(expPaise),
          null,
          fromPaise(actPaise),
        );
      }
    }
  }

  // Additional charges & header discount checks when present
  const poOtherChargesVal = poTaxSummary.otherCharges ?? poTaxSummary.additionalCharges ?? poTaxSummary.other_charges ?? 0;
  const invOtherChargesVal = invTaxSummary.otherCharges ?? invTaxSummary.additionalCharges ?? invTaxSummary.other_charges ?? 0;
  if (toPaise(poOtherChargesVal) !== 0 || toPaise(invOtherChargesVal) !== 0) {
    const expChargesPaise = Math.round(toPaise(poOtherChargesVal) * headerRatio);
    const actChargesPaise = toPaise(invOtherChargesVal);
    check(
      'additional_charges',
      samePaise(actChargesPaise, expChargesPaise),
      'Invoice additional charges differ from Purchase Order charges.',
      fromPaise(expChargesPaise),
      null,
      fromPaise(actChargesPaise),
    );
  }

  const poDiscountVal = poTaxSummary.discount ?? poTaxSummary.totalDiscount ?? poTaxSummary.total_discount ?? 0;
  const invDiscountVal = invTaxSummary.discount ?? invTaxSummary.totalDiscount ?? invTaxSummary.total_discount ?? 0;
  if (toPaise(poDiscountVal) !== 0 || toPaise(invDiscountVal) !== 0) {
    const expDiscPaise = Math.round(toPaise(poDiscountVal) * headerRatio);
    const actDiscPaise = toPaise(invDiscountVal);
    check(
      'discount',
      samePaise(actDiscPaise, expDiscPaise),
      'Invoice discount differs from Purchase Order discount.',
      fromPaise(expDiscPaise),
      null,
      fromPaise(actDiscPaise),
    );
  }

  const amountOk = isPartialInvoicing
    ? invoiceTotalPaise > 0 && invoiceTotalPaise <= poTotalPaise + 1
    : invoiceTotalPaise <= poTotalPaise + 1 && samePaise(invoiceTotalPaise, poTotalPaise);

  check(
    'amount',
    amountOk,
    'Invoice amount exceeds or differs from Purchase Order.',
    fromPaise(poTotalPaise),
    fromPaise(grnTotalPaise),
    fromPaise(invoiceTotalPaise),
  );

  // Never skip zero-value GRN or Delivery Challan totals when those documents exist!
  if (effectiveGrns.length > 0) {
    const grnGstPaise = effectiveGrns.reduce((acc, g) => {
    const headerGst = toPaise(g.gst_amount);
    if (headerGst > 0) return acc + headerGst;
    const itemsGst = asArray(g.line_items || g.items).reduce(
      (sum, it) =>
        sum +
        toPaise(
          it.gstAmount ??
            it.gst_amount ??
            it.taxAmount ??
            it.tax_amount ??
            (Number(it.cgst || 0) + Number(it.sgst || 0) + Number(it.igst || 0)),
        ),
      0,
    );
    return acc + itemsGst;
  }, 0);
    const invoiceSubtotalPaise = !isMissing(invTaxSummary.subtotal)
      ? toPaise(invTaxSummary.subtotal)
      : asArray(invoice.line_items || invoice.items).reduce(
          (acc, it) =>
            acc +
            toPaise(
              it.taxableAmount ??
                it.taxable_amount ??
                Number(it.quantity || 0) * Number(it.unitPrice ?? it.unit_price ?? 0),
            ),
          0,
        );
    const grnComparesPreTax = grnGstPaise === 0 && grnTotalPaise > 0 && invoiceSubtotalPaise > 0;
    const comparedInvoicePaise = grnComparesPreTax ? invoiceSubtotalPaise : invoiceTotalPaise;
    const grnTotalOk = isPartialInvoicing
      ? grnTotalPaise > 0 && comparedInvoicePaise <= grnTotalPaise + 1
      : grnTotalPaise > 0 && samePaise(comparedInvoicePaise, grnTotalPaise);
    check(
      'grn_amount',
      grnTotalOk,
      grnTotalPaise === 0 && invoiceTotalPaise > 0
        ? 'GRN total amount is zero while Invoice total is positive.'
        : 'Invoice amount differs from GRN amount.',
      fromPaise(poTotalPaise),
      fromPaise(grnTotalPaise),
      fromPaise(comparedInvoicePaise),
    );
  }

  if (deliveryChallan) {
    const dcTotalOk = isPartialInvoicing
      ? challanTotalPaise > 0 && invoiceTotalPaise <= challanTotalPaise + 1
      : samePaise(invoiceTotalPaise, challanTotalPaise);
    check(
      'delivery_challan_amount',
      dcTotalOk,
      challanTotalPaise === 0 && invoiceTotalPaise > 0
        ? 'Delivery Challan total amount is zero while Invoice total is positive.'
        : 'Invoice amount differs from Delivery Challan amount.',
      fromPaise(poTotalPaise),
      fromPaise(grnTotalPaise),
      fromPaise(invoiceTotalPaise),
      fromPaise(challanTotalPaise),
    );
  }

  const receiptStatuses = effectiveGrns.map((g) => String(g.status || '').trim().toUpperCase());
  const unverifiedReceiptStatuses = [
    'DRAFT',
    'SUBMITTED',
    'PENDING_VERIFICATION',
    'UNDER_REVIEW',
    'ON_HOLD',
    'HOLD',
    'RETURNED_FOR_CORRECTION',
    'REJECTED',
    'CANCELLED',
  ];
  const isRejectedReceipt = receiptStatuses.includes('REJECTED');
  const isUnverifiedReceipt = effectiveGrns.some(
    (g, idx) =>
      unverifiedReceiptStatuses.includes(receiptStatuses[idx]) && g.status !== 'draft',
  );

  if (isRejectedReceipt) {
    warnings.push(
      `Receipt Document ${effectiveGrns.map((g) => g.grn_number).join(', ')} is REJECTED; invoice cannot be approved against rejected goods.`,
    );
  } else if (isUnverifiedReceipt) {
    warnings.push(
      `Receipt Document ${effectiveGrns.map((g) => g.grn_number).join(', ')} has not been verified yet.`,
    );
  } else if (receiptStatuses.includes('PARTIALLY_ACCEPTED')) {
    warnings.push(
      `Receipt Document ${effectiveGrns.map((g) => g.grn_number).join(', ')} is PARTIALLY_ACCEPTED; confirm invoice quantities against accepted goods.`,
    );
  }

  const totalFields = Math.max(matched.length + unmatched.length, 1);
  const matchedCount = matched.length;
  const matchPercentage = Math.round((matchedCount / totalFields) * 10000) / 100;

  const refTotals = [poTotalPaise];
  if (effectiveGrns.length > 0 && grnTotalPaise > 0) refTotals.push(grnTotalPaise);
  if (deliveryChallan && challanTotalPaise > 0) refTotals.push(challanTotalPaise);
  const baselinePaise = Math.min(...refTotals);
  const variancePaise = isPartialInvoicing
    ? 0
    : invoiceTotalPaise - baselinePaise;

  let status =
    unmatched.length === 0
      ? THREE_WAY_MATCH_STATUS.MATCHED
      : matched.length > 0
        ? THREE_WAY_MATCH_STATUS.PARTIAL_MATCH
        : THREE_WAY_MATCH_STATUS.MISMATCH;

  if (isRejectedReceipt && status === THREE_WAY_MATCH_STATUS.MATCHED) {
    status = THREE_WAY_MATCH_STATUS.MISMATCH;
  } else if (isUnverifiedReceipt && status === THREE_WAY_MATCH_STATUS.MATCHED) {
    status = THREE_WAY_MATCH_STATUS.PARTIAL_MATCH;
  }

  const approvalRecommendation = isRejectedReceipt
    ? 'REJECT'
    : isUnverifiedReceipt || isPartialInvoicing || warnings.some((w) => /exceeds/i.test(w))
      ? status === THREE_WAY_MATCH_STATUS.MISMATCH
        ? 'REJECT'
        : 'REVIEW'
      : status === THREE_WAY_MATCH_STATUS.MATCHED
        ? 'APPROVE'
        : status === THREE_WAY_MATCH_STATUS.PARTIAL_MATCH
          ? 'REVIEW'
          : 'REJECT';

  const taxFields = ['gst', 'cgst', 'sgst', 'igst', 'header_gst'].filter((f) =>
    results.some((r) => r.field === f),
  );

  return {
    status,
    matched_fields: matched,
    unmatched_fields: unmatched,
    comparison_results: results,
    warnings,
    matched_fields_count: matchedCount,
    total_fields_count: totalFields,
    match_percentage: matchPercentage,
    approval_recommendation: approvalRecommendation,
    is_partial_invoice: isPartialInvoicing,
    summary: {
      poAmount: fromPaise(poTotalPaise),
      grnAmount: fromPaise(grnTotalPaise),
      deliveryChallanAmount: fromPaise(challanTotalPaise),
      invoiceAmount: fromPaise(invoiceTotalPaise),
      matchedAmount:
        status === THREE_WAY_MATCH_STATUS.MATCHED
          ? fromPaise(invoiceTotalPaise)
          : fromPaise(matchedLinesPaise),
      varianceAmount: fromPaise(variancePaise),
      variancePercentage:
        poTotalPaise > 0
          ? Math.round((Math.abs(variancePaise) / poTotalPaise) * 10000) / 100
          : 0,
    },
    matching: {
      vendorMatch: aggregateDetails(results, ['vendor'], 'Vendor Match'),
      poMatch: aggregateDetails(results, ['purchase_order'], 'PO Match'),
      grnMatch: aggregateDetails(results, ['goods_receipt_note'], 'GRN Match'),
      deliveryChallanMatch: aggregateDetails(
        results,
        ['delivery_challan'],
        'Delivery Challan Match',
      ),
      itemMatch: aggregateDetails(results, ['item'], 'Item Match'),
      quantityMatch: aggregateDetails(results, ['quantity'], 'Quantity Match'),
      unitPriceMatch: aggregateDetails(results, ['unit_price'], 'Price Match'),
      taxMatch: aggregateDetails(results, taxFields.length ? taxFields : ['gst'], 'Tax Match'),
      totalMatch: aggregateDetails(
        results,
        ['amount', 'subtotal', 'taxable_amount', 'line_total', 'grn_amount', 'delivery_challan_amount'],
        'Total Match',
      ),
      overallStatus: status,
      matchingScore: matchPercentage,
    },
    snapshots: documentSnapshot({
      invoice,
      po,
      grns: effectiveGrns,
      deliveryChallan,
    }),
  };
};
