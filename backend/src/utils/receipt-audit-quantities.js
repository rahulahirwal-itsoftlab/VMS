export const roundQty = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 1000) / 1000;

export const toQty = (val, fallback = 0) => {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? roundQty(num) : fallback;
};

/**
 * Single source of truth for per-item Goods Receiving & Quality Inspection quantities.
 *
 * Rules:
 * - Short Quantity = max(0, Ordered Quantity - Total Received Quantity)
 * - Damaged / Defective quantities are classified from item inspection data and
 *   NEVER double-counted as additional to rejected_quantity.
 */
export const computeReceiptItemQuantities = (
  item = {},
  { jsonMatch = null, isPosted = false, stockChange = null } = {},
) => {
  const orderedQuantity = toQty(item.ordered_quantity ?? item.orderedQuantity, 0);
  const previouslyReceivedQuantity = toQty(
    item.previously_received_quantity ??
      item.previouslyReceivedQuantity ??
      item.previouslyAcceptedQuantity,
    0,
  );
  const currentReceivedQuantity = toQty(
    item.currentReceivedQuantity ?? item.received_quantity ?? item.receivedQuantity,
    0,
  );
  const totalReceivedQuantity = roundQty(previouslyReceivedQuantity + currentReceivedQuantity);
  const acceptedQuantity = toQty(item.accepted_quantity ?? item.acceptedQuantity, 0);
  const rawRejected = toQty(item.rejected_quantity ?? item.rejectedQuantity, 0);

  const condition = String(
    item.item_condition ??
      item.itemCondition ??
      item.goodsCondition ??
      jsonMatch?.item_condition ??
      'GOOD_CONDITION',
  ).toUpperCase();

  const explicitDamaged = toQty(
    item.damaged_quantity ?? item.damagedQuantity ?? jsonMatch?.damaged_quantity,
    0,
  );
  const explicitDefective = toQty(
    item.defective_quantity ?? item.defectiveQuantity ?? jsonMatch?.defective_quantity,
    0,
  );

  const rejectedQuantity =
    rawRejected > 0 ? rawRejected : roundQty(explicitDamaged + explicitDefective);

  const defectiveQuantity =
    explicitDefective > 0
      ? roundQty(Math.min(rejectedQuantity || explicitDefective, explicitDefective))
      : condition === 'DEFECTIVE' && explicitDamaged === 0
        ? rejectedQuantity
        : 0;

  let damagedQuantity = 0;
  if (explicitDamaged > 0) {
    const remainingCap = Math.max(0, roundQty(rejectedQuantity - defectiveQuantity));
    damagedQuantity = roundQty(Math.min(remainingCap || explicitDamaged, explicitDamaged));
  } else if (condition === 'DAMAGED' && defectiveQuantity === 0) {
    damagedQuantity = rejectedQuantity;
  }

  const shortQuantity = Math.max(0, roundQty(orderedQuantity - totalReceivedQuantity));
  const pendingDeliveryQuantity = shortQuantity;
  const remainingPoQuantity = shortQuantity;
  const remainingAfterAcceptedQuantity = Math.max(
    0,
    roundQty(orderedQuantity - (previouslyReceivedQuantity + acceptedQuantity)),
  );
  const uninspectedPendingQuantity = toQty(
    item.pending_quantity ?? item.uninspectedPendingQuantity,
    Math.max(0, roundQty(currentReceivedQuantity - acceptedQuantity - rejectedQuantity)),
  );

  const inventoryPostedQuantity =
    stockChange && stockChange.changeQuantity !== undefined && stockChange.changeQuantity !== null
      ? toQty(stockChange.changeQuantity, acceptedQuantity)
      : item.inventoryPostedQuantity !== undefined && item.inventoryPostedQuantity !== null
        ? toQty(item.inventoryPostedQuantity, 0)
        : isPosted
          ? acceptedQuantity
          : 0;

  return {
    itemId: item.inventory_item_id || item.item_id || item.itemId || stockChange?.itemId || null,
    sku: item.item_code || item.sku || item.itemCode || stockChange?.sku || null,
    itemCode: item.item_code || item.itemCode || item.sku || stockChange?.itemCode || null,
    itemName: item.item_name || item.itemName || item.name || stockChange?.itemName || 'Item',
    orderedQuantity,
    previouslyReceivedQuantity,
    previouslyAcceptedQuantity: previouslyReceivedQuantity,
    currentReceivedQuantity,
    receivedQuantity: currentReceivedQuantity,
    totalReceivedQuantity,
    acceptedQuantity,
    rejectedQuantity,
    damagedQuantity,
    defectiveQuantity,
    shortQuantity,
    pendingDeliveryQuantity,
    remainingPoQuantity,
    remainingAfterAcceptedQuantity,
    uninspectedPendingQuantity,
    pendingQuantity: uninspectedPendingQuantity,
    inventoryPostedQuantity,
    previousStock: stockChange?.previousStock ?? item.previousStock ?? null,
    changeQuantity: stockChange?.changeQuantity ?? item.changeQuantity ?? (isPosted ? acceptedQuantity : null),
    updatedStock: stockChange?.updatedStock ?? item.updatedStock ?? null,
    movementNumber: stockChange?.movementNumber ?? item.movementNumber ?? null,
    itemCondition: condition,
    goodsCondition: condition,
    inspectionRemarks: item.inspection_remarks || item.inspectionRemarks || null,
  };
};

export const computeReceiptTotals = (normalizedItems = []) => {
  const sum = (key) => roundQty(normalizedItems.reduce((acc, it) => acc + toQty(it[key], 0), 0));
  return {
    totalOrderedQuantity: sum('orderedQuantity'),
    totalPreviouslyReceivedQuantity: sum('previouslyReceivedQuantity'),
    totalCurrentReceivedQuantity: sum('currentReceivedQuantity'),
    totalReceivedQuantity: sum('totalReceivedQuantity'),
    totalAcceptedQuantity: sum('acceptedQuantity'),
    totalRejectedQuantity: sum('rejectedQuantity'),
    totalDamagedQuantity: sum('damagedQuantity'),
    totalDefectiveQuantity: sum('defectiveQuantity'),
    totalShortQuantity: sum('shortQuantity'),
    totalPendingDeliveryQuantity: sum('pendingDeliveryQuantity'),
    totalRemainingPoQuantity: sum('remainingPoQuantity'),
    totalInventoryPostedQuantity: sum('inventoryPostedQuantity'),
  };
};
