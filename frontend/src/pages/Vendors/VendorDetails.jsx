import {
  Building2,
  Calendar,
  CreditCard,
  MapPin,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import StatusBadge from "../../components/common/StatusBadge";
import VendorDocumentsPanel from "../../components/vendors/VendorDocumentsPanel";
import { getVendorBadgeStatus } from "../../services/vendorService";

const Row = ({ label, value, mono = false }) => (
  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
      {label}
    </p>
    <p
      className={`mt-1 text-sm font-semibold break-words ${
        value
          ? "text-slate-900 dark:text-slate-100"
          : "text-amber-700 dark:text-amber-400"
      } ${mono && value ? "font-mono text-xs sm:text-sm" : ""}`}
    >
      {value || (
        <span className="inline-flex items-center rounded-full bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
          Not Available
        </span>
      )}
    </p>
  </div>
);

const DetailSection = ({ icon: Icon, title, children }) => (
  <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
    <div className="flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 py-3.5">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
        <Icon size={16} />
      </div>
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
        {title}
      </h3>
    </div>
    <div className="p-5">{children}</div>
  </section>
);

const VendorDetails = ({ vendor, onClose }) => {
  if (!vendor) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 sm:p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Vendor details for ${vendor.companyName}`}
    >
      <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shadow-2xl custom-scrollbar">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-5 sm:px-8">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
                {vendor.companyName}
              </h2>
              <StatusBadge status={getVendorBadgeStatus(vendor)} />
            </div>
            <p className="mt-1 text-xs sm:text-sm font-mono text-slate-500 dark:text-slate-400">
              Vendor Code: {vendor.vendorCode}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close vendor details"
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-6 p-5 sm:p-8">
          {/* General */}
          <DetailSection icon={Building2} title="General Information">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Row label="Company Name" value={vendor.companyName} />
              <Row label="Vendor Code" value={vendor.vendorCode} mono />
              <Row label="Vendor Category" value={vendor.category} />
              <Row label="Vendor Type" value={vendor.vendorType} />
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Status
                </p>
                <div className="mt-1.5">
                  <StatusBadge status={getVendorBadgeStatus(vendor)} />
                </div>
              </div>
              <Row label="Approval Status" value={vendor.approvalStatus} />
            </div>
          </DetailSection>

          {/* Business / Tax */}
          <DetailSection icon={ShieldCheck} title="Business Information">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Row label="GST Number" value={vendor.gst} mono />
              <Row label="PAN Number" value={vendor.pan} mono />
              <Row label="CIN" value={vendor.cin} mono />
              <Row label="MSME Number" value={vendor.msmeNumber} mono />
              <Row label="Tax Type" value={vendor.taxType} />
            </div>
          </DetailSection>

          {/* Contact */}
          <DetailSection icon={User} title="Contact Information">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Row label="Contact Person" value={vendor.contactPerson} />
              <Row label="Designation" value={vendor.contactDesignation} />
              <Row label="Email" value={vendor.email} />
              <Row label="Phone Number" value={vendor.phone} mono />
              <Row label="Alternate Phone" value={vendor.alternatePhone} mono />
            </div>
          </DetailSection>

          {/* Address */}
          <DetailSection icon={MapPin} title="Business Address">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Row label="Address Line 1" value={vendor.addressLine1 || vendor.address} />
              <Row label="Address Line 2" value={vendor.addressLine2} />
              <Row label="City" value={vendor.city} />
              <Row label="District" value={vendor.district} />
              <Row label="State" value={vendor.state} />
              <Row label="Country" value={vendor.country} />
              <Row label="Postal Code" value={vendor.postalCode} mono />
            </div>
          </DetailSection>

          {/* Banking */}
          <DetailSection icon={CreditCard} title="Banking Details">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Row label="Bank Name" value={vendor.bankName} />
              <Row label="Account Holder" value={vendor.accountHolder} />
              <Row label="Account Number" value={vendor.maskedBankAccountNo} mono />
              <Row label="IFSC Code" value={vendor.ifscCode} mono />
              <Row label="Branch" value={vendor.bankBranch} />
              <Row label="Payment Terms" value={vendor.paymentTerms} />
            </div>
          </DetailSection>

          <VendorDocumentsPanel vendorId={vendor.id} initialDocuments={vendor.documents || []} />

          {/* Audit */}
          <DetailSection icon={Calendar} title="Audit Information">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Row label="Created By" value={vendor.createdBy} />
              <Row label="Created At" value={vendor.createdAt ? new Date(vendor.createdAt).toLocaleString("en-IN") : null} />
              <Row label="Approved By" value={vendor.approvedBy} />
              <Row label="Approved At" value={vendor.approvedAt ? new Date(vendor.approvedAt).toLocaleString("en-IN") : null} />
            </div>
          </DetailSection>
        </div>
      </div>
    </div>
  );
};

export default VendorDetails;
