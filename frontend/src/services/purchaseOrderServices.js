import api from "../api/axios";

const mapPO = (po) => {
  if (!po) return null;
  const v = po.vendor;
  const gstVal = v ? (v.gst_number || v.tax_id || null) : null;
  const fullAddr = v ? ([v.address_line1 || v.address, v.address_line2, v.city, v.district, v.state, v.zip_code, v.country].filter(Boolean).join(", ") || v.address || null) : null;

  return {
    id: po.id,
    poNumber: po.po_number || po.poNumber,
    vendor: v?.name || po.vendor || null,
    vendorName: v?.name || po.vendorName || po.vendor || null,
    vendorCode: v?.vendor_code || po.vendorCode || null,
    vendorId: v?.id || po.vendor_id || po.vendorId || null,
    vendorGst: gstVal || po.vendorGst || po.gstNumber || null,
    gstNumber: gstVal || po.gstNumber || po.vendorGst || null,
    vendorCategory: v?.category || po.vendorCategory || null,
    vendorContactPerson: v?.contact_person || po.vendorContactPerson || null,
    vendorContact: v?.contact_person || v?.phone || po.vendorContact || null,
    vendorEmail: v?.email || po.vendorEmail || null,
    vendorPhone: v?.phone || po.vendorPhone || null,
    vendorState: v?.state || po.vendorState || null,
    vendorPan: v?.pan_number || po.vendorPan || null,
    vendorTaxType: v?.tax_type || po.vendorTaxType || null,
    vendorBankName: v?.bank_name || po.vendorBankName || null,
    vendorAccountHolder: v?.account_holder || po.vendorAccountHolder || null,
    vendorBankAccountNo: v?.bank_account_no || po.vendorBankAccountNo || null,
    vendorIfscCode: v?.ifsc_code || po.vendorIfscCode || null,
    vendorBankBranch: v?.bank_branch || po.vendorBankBranch || null,
    vendorAddress: fullAddr || po.vendorAddress || null,
    vendorBillingAddress: v?.billing_address || fullAddr || po.vendorAddress || null,
    vendorRegisteredAddress: fullAddr || v?.address || po.vendorAddress || null,
    amount: Number(po.amount || 0),
    currency: po.currency || "INR",
    status:
      po.status === "created"
        ? "Created"
        : po.status === "cancelled"
          ? "Cancelled"
          : po.status === "closed"
            ? "Closed"
            : po.status,
    description: po.description,
    billingAddress: po.billing_address || po.billingAddress || null,
    deliveryAddress: po.delivery_address || po.deliveryAddress || null,
    orderDate: po.order_date || po.orderDate,
    expectedDelivery: po.expected_delivery_date || po.expectedDeliveryDate || po.expectedDelivery,
    createdAt: po.created_at || po.createdAt,
    updatedAt: po.updated_at || po.updatedAt,
    paymentTerms: po.payment_terms || po.paymentTerms || null,
    items: (po.line_items || po.items || []).map((item) => ({
      lineNumber: item.lineNumber || item.line_number,
      itemCode: item.itemCode || item.item_code || null,
      itemName: item.itemName || item.item_name || "Item",
      description: item.description || null,
      unit: item.unit || null,
      quantity: Number(item.quantity || 0),
      unitPrice: Number(item.unitPrice ?? item.unit_price ?? item.rate ?? 0),
      taxableAmount: Number(item.taxableAmount ?? item.taxable_amount ?? 0),
      gstRate: Number(item.gstRate ?? item.gst_rate ?? 0),
      cgstAmount: Number(item.cgstAmount ?? item.cgst_amount ?? 0),
      sgstAmount: Number(item.sgstAmount ?? item.sgst_amount ?? 0),
      igstAmount: Number(item.igstAmount ?? item.igst_amount ?? 0),
      gstAmount: Number(item.gstAmount ?? item.gst_amount ?? 0),
      lineTotal: Number(item.lineTotal ?? item.line_total ?? 0),
      specifications: item.specifications || null,
      requestedQuantity: item.requestedQuantity !== undefined ? Number(item.requestedQuantity) : null,
      quotedQuantity: item.quotedQuantity !== undefined ? Number(item.quotedQuantity) : null,
      quotationRebate: Number(item.quotationRebate || 0),
      deliveryCharges: Number(item.deliveryCharges || 0),
      otherCharges: Number(item.otherCharges || 0),
    })),
    deliveryTerms: po.delivery_terms || po.deliveryTerms || null,
    warranty: po.selected_quotation?.warranty || po.tax_summary?.warranty || null,
    warrantyMonths: po.selected_quotation?.warranty_months ?? po.tax_summary?.warrantyMonths ?? null,
    deliveryTimeline: po.selected_quotation?.delivery_timeline || po.tax_summary?.deliveryTimeline || null,
    deliveryDays: po.selected_quotation?.delivery_days ?? po.tax_summary?.deliveryDays ?? null,
    quotationNumber: po.selected_quotation?.quotation_number || po.tax_summary?.quotationNumber || null,
    quotationValidUntil: po.selected_quotation?.valid_until || po.tax_summary?.quotationValidUntil || null,
    quotationPdfName: po.selected_quotation?.pdf_original_name || null,
    deliveryCharges: Number(po.selected_quotation?.delivery_charges ?? po.tax_summary?.deliveryCharges ?? 0),
    quotationRebateTotal: Number(po.tax_summary?.quotationRebateTotal ?? (po.selected_quotation ? Math.max(0, Number(po.selected_quotation.subtotal || 0) - Number(po.selected_quotation.taxable_total || 0)) : 0)),
    otherCharges: Number(po.other_charges ?? po.otherCharges ?? po.tax_summary?.otherCharges ?? 0),
    taxSummary: po.tax_summary || po.taxSummary || null,
    itemCount: (po.line_items || po.items)?.length || 0,
    poType: po.po_type || po.poType || "STANDARD",
    purchaseRequisitionNumber: po.purchase_requisition_number || po.purchaseRequisitionNumber || null,
    productRequestId: po.product_request_id || po.productRequestId || null,
    productRequest: po.product_request
      ? {
          id: po.product_request.id,
          requestNumber: po.product_request.request_number || po.product_request.requestNumber,
          productName: po.product_request.product_name || po.product_request.productName,
          productCode: po.product_request.product_code || null,
          productDescription: po.product_request.product_description || null,
          unit: po.product_request.unit || null,
          quantity: Number(po.product_request.quantity || 0),
          orderedQuantity: Number(po.product_request.ordered_quantity || 0),
          department: po.product_request.department || null,
          requesterName: po.product_request.requester_name || null,
          requiredDate: po.product_request.required_date || null,
          businessJustification: po.product_request.business_justification || null,
          status: po.product_request.status,
        }
      : po.productRequest || null,
    quotationComparisonId: po.quotation_comparison_id || po.quotationComparisonId || null,
    quotationComparison: po.quotation_comparison
      ? {
          id: po.quotation_comparison.id,
          comparisonNumber: po.quotation_comparison.comparison_number || po.quotation_comparison.comparisonNumber,
          status: po.quotation_comparison.status,
          recommendedAmount: Number(po.quotation_comparison.recommended_amount || 0),
        }
      : po.quotationComparison || null,
    selectedQuotationId: po.selected_quotation_id || po.selectedQuotationId || null,
    selectedQuotation: po.selected_quotation
      ? {
          id: po.selected_quotation.id,
          quotationNumber: po.selected_quotation.quotation_number || po.selected_quotation.quotationNumber,
          quotationDate: po.selected_quotation.quotation_date,
          validUntil: po.selected_quotation.valid_until,
          grandTotal: Number(po.selected_quotation.grand_total || 0),
        }
      : po.selectedQuotation || null,
    department: po.department || null,
    costCenter: po.cost_center || po.costCenter || null,
    requester: po.requester || null,
    buyer: po.buyer || null,
    quotationDate: po.quotation_date || po.quotationDate || null,
    // ── Payment Type & Installment Schedule ─────────────────────────────────
    paymentType: po.payment_type || po.paymentType || "ONE_TIME",
    installments: (po.installments || []).map((inst) => ({
      id: inst.id,
      installmentNumber: inst.installment_number || inst.installmentNumber,
      amount: Number(inst.amount || 0),
      dueDate: inst.due_date || inst.dueDate || null,
      status: inst.status || "PENDING",
      paidAmount: Number(inst.paid_amount || inst.paidAmount || 0),
      remainingAmount: Number(inst.remaining_amount ?? inst.remainingAmount ?? inst.amount ?? 0),
      paidDate: inst.paid_date || inst.paidDate || null,
      remarks: inst.remarks || null,
    })),
    createdBy:
      typeof po.createdBy === "string"
        ? po.createdBy
        : po.created_by
          ? `${po.created_by.first_name ?? ""} ${po.created_by.last_name ?? ""}`.trim()
          : "-",
    createdById: po.created_by_id || po.created_by?.id || po.createdById,
    createdByRole: po.created_by?.role || po.createdByRole,
    grns: (po.grns || []).map((grn) => ({
      id: grn.id,
      grnNumber: grn.grn_number || grn.grnNumber,
      receivedDate: grn.received_date || grn.receivedDate,
      status: grn.status,
      itemsCount: grn.items?.length || 0,
    })),
    deliveryChallans: (po.delivery_challans || po.deliveryChallans || []).map((dc) => ({
      id: dc.id,
      deliveryChallanNumber: dc.delivery_challan_number || dc.deliveryChallanNumber,
      deliveryDate: dc.delivery_date || dc.deliveryDate,
      status: dc.status,
      itemsCount: dc.items?.length || 0,
    })),
  };
};


export const getPurchaseOrders = async (params = {}) => {
  const res = await api.get("/v1/purchase-orders", { params });
  const rawList = res.data.purchaseOrders || [];
  const items = rawList.map(mapPO);

  items.total = Number(res.data.total ?? items.length);
  items.totalValue = Number(res.data.totalValue ?? items.reduce((sum, item) => sum + Number(item.amount || 0), 0));
  items.availableCount = Number(res.data.availableCount ?? items.filter((item) => item.status !== "Cancelled").length);
  items.page = Number(res.data.page || 1);
  items.limit = Number(res.data.limit || 10);
  items.totalPages = Number(res.data.totalPages || 1);

  return items;
};

export const getPurchaseOrderById = async (id) => {
  const res = await api.get(`/v1/purchase-orders/${id}`);

  return mapPO(res.data.data);
};

const toFiniteNumber = (value, fallback = undefined) => {
  if (value === "" || value === null || value === undefined) return fallback;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const buildPurchaseOrderTaxPayload = (data) => ({
    vendorId: data.vendorId,
    otherCharges: toFiniteNumber(data.otherCharges, 0),
    items: data.items.map((item) => {
      const price = toFiniteNumber(item.rate !== undefined ? item.rate : item.unitPrice, 0);
      return {
        itemName: item.itemName || "",
        description: item.description || "",
        quantity: toFiniteNumber(item.quantity, 0),
        unitPrice: price,
        rate: price,
        ...(item.unit ? { unit: item.unit } : {}),
        ...(item.itemCode ? { itemCode: item.itemCode } : {}),
        ...(item.specifications ? { specifications: item.specifications } : {}),
        ...(item.requestedQuantity !== undefined && item.requestedQuantity !== "" ? { requestedQuantity: toFiniteNumber(item.requestedQuantity) } : {}),
        ...(item.quotedQuantity !== undefined && item.quotedQuantity !== "" ? { quotedQuantity: toFiniteNumber(item.quotedQuantity) } : {}),
        ...(item.quotationRebate !== undefined && item.quotationRebate !== "" ? { quotationRebate: toFiniteNumber(item.quotationRebate, 0) } : {}),
        ...(item.deliveryCharges !== undefined && item.deliveryCharges !== "" ? { deliveryCharges: toFiniteNumber(item.deliveryCharges, 0) } : {}),
        ...(item.otherCharges !== undefined && item.otherCharges !== "" ? { otherCharges: toFiniteNumber(item.otherCharges, 0) } : {}),
        gstRate: toFiniteNumber(item.gstRate, 0),
      };
    }),
});

export const calculatePurchaseOrderTax = async (data) => {
  const res = await api.post("/v1/purchase-orders/calculate-tax", buildPurchaseOrderTaxPayload(data));
  return res.data.data;
};

export const createPurchaseOrder = async (data) => {
  const payload = {
    ...buildPurchaseOrderTaxPayload(data),
    description: data.notes,
    billingAddress: data.billingAddress,
    deliveryAddress: data.deliveryAddress,
    orderDate: data.orderDate,
    expectedDeliveryDate: data.expectedDelivery,
    paymentTerms: data.terms,
    poType: data.poType || 'STANDARD',
    // ── Payment Type & Installment Schedule ─────────────────────────────────
    paymentType: data.paymentType || 'ONE_TIME',
    installmentDurationMonths: data.paymentType === 'INSTALLMENT'
      ? Number(data.installmentDurationMonths || data.installments?.length || 1)
      : undefined,
    installments: data.paymentType === 'INSTALLMENT' && Array.isArray(data.installments)
      ? data.installments.map((inst, idx) => ({
          installmentNumber: inst.installmentNumber || idx + 1,
          amount: Number(inst.amount),
          dueDate: inst.dueDate,
          ...(inst.remarks ? { remarks: inst.remarks } : {}),
        }))
      : undefined,
    ...(data.productRequestId ? { productRequestId: data.productRequestId } : {}),
    ...(data.quotationComparisonId ? { quotationComparisonId: data.quotationComparisonId } : {}),
    ...(data.selectedQuotationId ? { selectedQuotationId: data.selectedQuotationId } : {}),
    ...(data.purchaseRequisitionNumber ? { purchaseRequisitionNumber: data.purchaseRequisitionNumber } : {}),
    ...(data.department ? { department: data.department } : {}),
    ...(data.costCenter ? { costCenter: data.costCenter } : {}),
    ...(data.requester ? { requester: data.requester } : {}),
    ...(data.buyer ? { buyer: data.buyer } : {}),
    ...(data.quotationDate ? { quotationDate: data.quotationDate } : {}),
    ...(data.deliveryTerms ? { deliveryTerms: data.deliveryTerms } : {}),
    ...(data.warranty ? { warranty: data.warranty } : {}),
    ...(data.warrantyMonths !== undefined && data.warrantyMonths !== null ? { warrantyMonths: Number(data.warrantyMonths) } : {}),
    ...(data.deliveryTimeline ? { deliveryTimeline: data.deliveryTimeline } : {}),
    ...(data.deliveryDays !== undefined && data.deliveryDays !== null ? { deliveryDays: Number(data.deliveryDays) } : {}),
    ...(data.quotationNumber ? { quotationNumber: data.quotationNumber } : {}),
    ...(data.quotationValidUntil ? { quotationValidUntil: data.quotationValidUntil } : {}),
    ...(data.comparisonNumber ? { comparisonNumber: data.comparisonNumber } : {}),
    ...(data.deliveryCharges !== undefined ? { deliveryCharges: Number(data.deliveryCharges) } : {}),
    ...(data.quotationRebateTotal !== undefined ? { quotationRebateTotal: Number(data.quotationRebateTotal) } : {}),
  };

  const res = await api.post("/v1/purchase-orders", payload);

  return mapPO(res.data.data);
};

export const updatePurchaseOrder = async (id, data) => {
  const payload = {
    ...buildPurchaseOrderTaxPayload(data),
    currency: data.currency || "INR",
    description: data.notes ?? data.description,
    billingAddress: data.billingAddress,
    deliveryAddress: data.deliveryAddress,
    orderDate: data.orderDate,
    expectedDeliveryDate: data.expectedDelivery,
    paymentTerms: data.terms ?? data.paymentTerms,
    reason: data.reason,
    // ── Payment Type & Installment Schedule ─────────────────────────────────
    paymentType: data.paymentType || 'ONE_TIME',
    installmentDurationMonths: data.paymentType === 'INSTALLMENT'
      ? Number(data.installmentDurationMonths || data.installments?.length || 1)
      : undefined,
    installments: data.paymentType === 'INSTALLMENT' && Array.isArray(data.installments)
      ? data.installments.map((inst, idx) => ({
          installmentNumber: inst.installmentNumber || idx + 1,
          amount: Number(inst.amount),
          dueDate: inst.dueDate,
          ...(inst.remarks ? { remarks: inst.remarks } : {}),
        }))
      : undefined,
  };

  const res = await api.put(`/v1/purchase-orders/${id}`, payload);
  return mapPO(res.data.data);
};

export const deletePurchaseOrder = async (id, deleteReason) => {
  const res = await api.delete(`/v1/purchase-orders/${id}`, { data: { deleteReason } });
  return res.data;
};

/**
 * Downloads the PO as a real PDF binary from the backend.
 * The backend returns Content-Type: application/pdf — we must use responseType: 'blob'.
 * @param {string} id  PO UUID
 * @param {string} [filename]  Optional override for the saved filename
 * @returns {Promise<void>}
 */
export const downloadPurchaseOrderPdf = async (id, filename) => {
  const res = await api.get(`/v1/purchase-orders/${id}/download`, {
    responseType: 'blob',          // CRITICAL: tells Axios to treat the body as a binary Blob
  });

  // Derive filename from Content-Disposition header if not supplied
  if (!filename) {
    const contentDisp = res.headers?.['content-disposition'] || '';
    const match = contentDisp.match(/filename="?([^";\r\n]+)"?/i);
    filename = match ? match[1].trim() : `PurchaseOrder_${id}.pdf`;
  }

  // Create a temporary object URL and trigger the download
  const blob = new Blob([res.data], { type: 'application/pdf' });
  const url  = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href     = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Revoke the object URL to free memory
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

/**
 * Opens the PO PDF in a new browser tab (useful for "Print" / "Preview" flows).
 * @param {string} id  PO UUID
 * @returns {Promise<void>}
 */
export const openPurchaseOrderPdfInNewTab = async (id) => {
  const res = await api.get(`/v1/purchase-orders/${id}/download`, {
    responseType: 'blob',
  });
  const blob = new Blob([res.data], { type: 'application/pdf' });
  const url  = URL.createObjectURL(blob);
  const win  = window.open(url, '_blank');
  if (win) win.focus();
  // The blob URL stays alive while the tab is open; revoke after a longer delay
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};


