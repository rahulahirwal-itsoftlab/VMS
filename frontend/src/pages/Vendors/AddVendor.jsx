import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Landmark,
  Loader2,
  StickyNote,
  User,
} from "lucide-react";

import { Link, useNavigate, useParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import Button from "../../components/common/Button";
import { RequiredLabel, ValidationSummary } from "../../components/common/FormValidation";
import StatusBadge from "../../components/common/StatusBadge";
import VendorDocumentsPanel from "../../components/vendors/VendorDocumentsPanel";
import { createVendor, getVendorById, updateVendor } from "../../services/vendorService";
import { fieldErrorClass, focusValidationField, validateRequiredFields } from "../../utils/validationMatrix";
import { getErrorMessage, notify } from "../../utils/feedback";

const input =
  "h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950 px-3.5 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all shadow-2xs hover:border-slate-400 dark:hover:border-slate-600 focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60";

const textareaClass =
  "w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950 px-3.5 py-3 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all shadow-2xs hover:border-slate-400 dark:hover:border-slate-600 focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60";

const labelClass = "mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200";

const SectionHeader = ({ icon: Icon, title, subtitle }) => (
  <div className="flex items-center gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
      <Icon className="h-5 w-5" />
    </div>
    <div>
      <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 font-heading">
        {title}
      </h2>
      {subtitle && (
        <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
      )}
    </div>
  </div>
);

const FieldError = ({ message }) =>
  message ? (
    <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  ) : null;

const initialVendorForm = {
  companyName: "",
  vendorCategory: "Manufacturer",
  vendorType: "Domestic",
  taxType: "Regular",
  cin: "",
  msmeNumber: "",
  gst: "",
  pan: "",
  contactPerson: "",
  designation: "",
  email: "",
  phone: "",
  alternatePhone: "",
  website: "",
  department: "",
  country: "India",
  state: "",
  district: "",
  city: "",
  postalCode: "",
  addressLine1: "",
  addressLine2: "",
  address: "",
  bankName: "",
  accountHolder: "",
  accountNumber: "",
  ifscCode: "",
  bankBranch: "",
  paymentTerms: "Net 30",
  currency: "INR",
  status: "pending",
  notes: "",
  additionalNotes: "",
};

const AddVendor = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEditMode = Boolean(id);

  const [formData, setFormData] = useState(initialVendorForm);
  const [generatedVendorCode, setGeneratedVendorCode] = useState("");
  const [createdVendorId, setCreatedVendorId] = useState("");
  const [vendorDocuments, setVendorDocuments] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [loadingVendor, setLoadingVendor] = useState(isEditMode);
  const [validationErrors, setValidationErrors] = useState([]);
  const validationPanelRef = useRef(null);
  const activeVendorId = isEditMode ? id : createdVendorId;
  const isPersistedVendor = Boolean(activeVendorId);
  const errorsByField = validationErrors.reduce((acc, error) => ({ ...acc, [error.field]: error.message }), {});

  useEffect(() => {
    if (!isEditMode) return;
    const loadVendor = async () => {
      try {
        setLoadingVendor(true);
        const vendor = await getVendorById(id);
        setFormData({
          ...initialVendorForm,
          companyName: vendor.companyName || "",
          vendorCategory: vendor.category || "",
          vendorType: vendor.vendorType || "",
          taxType: vendor.taxType || "Regular",
          gst: vendor.gst || "",
          pan: vendor.pan || "",
          cin: vendor.cin || "",
          msmeNumber: vendor.msmeNumber || "",
          contactPerson: vendor.contactPerson || "",
          designation: vendor.contactDesignation || "",
          email: vendor.email || "",
          phone: vendor.phone || "",
          alternatePhone: vendor.alternatePhone || "",
          country: vendor.country || "",
          state: vendor.state || "",
          district: vendor.district || "",
          city: vendor.city || "",
          postalCode: vendor.postalCode || "",
          addressLine1: vendor.addressLine1 || vendor.address || "",
          addressLine2: vendor.addressLine2 || "",
          address: vendor.address || "",
          bankName: vendor.bankName || "",
          accountHolder: vendor.accountHolder || "",
          accountNumber: vendor.bankAccountNo || "",
          ifscCode: vendor.ifscCode || "",
          bankBranch: vendor.bankBranch || "",
          paymentTerms: vendor.paymentTerms || "",
          status: vendor.status || "pending",
        });
        setGeneratedVendorCode(vendor.vendorCode || "");
        setVendorDocuments(vendor.documents || []);
      } catch (error) {
        notify.error(getErrorMessage(error, "Vendor could not be loaded."));
      } finally {
        setLoadingVendor(false);
      }
    };
    loadVendor();
  }, [id, isEditMode]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    let finalValue = value;
    if (name === "phone" || name === "alternatePhone" || name === "postalCode" || name === "accountNumber") {
      finalValue = value.replace(/\D/g, "");
    }
    if (name === "pan" || name === "gst" || name === "ifscCode") {
      finalValue = value.toUpperCase();
    }
    setFormData((prev) => ({
      ...prev,
      [name]: finalValue,
    }));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const errors = validateRequiredFields("vendor", formData);
    setValidationErrors(errors);
    if (errors.length) {
      notify.error("Cannot save Vendor. Please complete the highlighted fields.");
      window.setTimeout(() => focusValidationField(errors[0].field, {}, validationPanelRef), 0);
      return;
    }
    try {
      setSubmitting(true);
      const vendor = isPersistedVendor ? await updateVendor(activeVendorId, formData) : await createVendor(formData);
      const code = vendor?.vendor_code || vendor?.vendorCode || "";
      setGeneratedVendorCode(code);
      setCreatedVendorId(vendor?.id || id || "");
      setVendorDocuments(vendor?.documents || []);
      notify.success(isPersistedVendor ? "Vendor updated successfully." : code ? `Vendor created successfully. Code: ${code}` : "Vendor created successfully.");
    } catch (error) {
      const data = error?.response?.data;
      const status = error?.response?.status;
      if ((status === 409 || status === 400) && data?.errors && typeof data.errors === "object") {
        const fieldErrors = [];
        const labelMap = {
          companyName: "Company Name",
          name: "Company Name",
          email: "Email",
          gst: "GST Number",
          gstNumber: "GST Number",
          taxId: "GST Number",
          pan: "PAN Number",
          panNumber: "PAN Number",
          vendorCode: "Vendor Code",
          addressLine1: "Address Line 1",
          city: "City",
          state: "State",
          country: "Country",
          zipCode: "Postal Code",
          postalCode: "Postal Code",
          contactPerson: "Contact Person",
          contactDesignation: "Designation",
          phone: "Phone Number",
          alternatePhone: "Alternate Phone",
          bankName: "Bank Name",
          accountHolder: "Account Holder",
          bankAccountNo: "Account Number",
          accountNumber: "Account Number",
          ifscCode: "IFSC Code",
          bankBranch: "Bank Branch",
          paymentTerms: "Payment Terms",
          vendorType: "Vendor Type",
          category: "Vendor Category",
          vendorCategory: "Vendor Category",
        };
        const fieldMap = {
          email: "email",
          gstNumber: "gst",
          gst: "gst",
          taxId: "gst",
          panNumber: "pan",
          pan: "pan",
          companyName: "companyName",
          name: "companyName",
          vendorCode: "companyName",
          addressLine1: "addressLine1",
          city: "city",
          state: "state",
          country: "country",
          zipCode: "postalCode",
          postalCode: "postalCode",
          contactPerson: "contactPerson",
          contactDesignation: "designation",
          phone: "phone",
          alternatePhone: "alternatePhone",
          bankName: "bankName",
          accountHolder: "accountHolder",
          bankAccountNo: "accountNumber",
          accountNumber: "accountNumber",
          ifscCode: "ifscCode",
          bankBranch: "bankBranch",
          paymentTerms: "paymentTerms",
          vendorType: "vendorType",
          category: "vendorCategory",
          vendorCategory: "vendorCategory",
        };
        Object.entries(data.errors).forEach(([field, msg]) => {
          const formField = fieldMap[field] || field;
          const labelText = labelMap[field] || formField;
          const messageText = Array.isArray(msg) ? msg[0] : String(msg);
          if (!fieldErrors.some((e) => e.field === formField)) {
            fieldErrors.push({ field: formField, label: labelText, message: messageText });
          }
        });
        setValidationErrors(fieldErrors);
        const mainMsg = data.message || "Please fix the validation errors.";
        notify.error(mainMsg);
        if (fieldErrors.length) {
          window.setTimeout(() => focusValidationField(fieldErrors[0].field, {}, validationPanelRef), 0);
        }
      } else {
        notify.error(getErrorMessage(error, isPersistedVendor ? "Vendor could not be updated." : "Vendor could not be created."));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingVendor) {
    return (
      <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 shadow-sm">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Loading vendor profile...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {validationErrors.length > 0 && (
        <div ref={validationPanelRef}>
          <ValidationSummary
            title={isPersistedVendor ? "Cannot update Vendor." : "Cannot save Vendor."}
            errors={validationErrors}
            onSelect={(field) => focusValidationField(field, {}, validationPanelRef)}
          />
        </div>
      )}

      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <Link
              to="/vendors"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-600 dark:hover:text-blue-400 transition"
            >
              <ArrowLeft size={14} />
              Back to Vendors
            </Link>

            <h1 className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
              {isEditMode ? "Edit Vendor" : "Add New Vendor"}
            </h1>

            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {isEditMode
                ? "Update vendor information, banking details, and compliance documents."
                : "Create and register a new supplier with GST/PAN compliance and banking details."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-center">
            {generatedVendorCode && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/40 px-3 py-1.5 text-xs font-bold font-mono text-blue-700 dark:text-blue-300">
                <CheckCircle2 size={14} />
                {generatedVendorCode}
              </span>
            )}
            <StatusBadge status={formData.status || "pending"} />
          </div>
        </div>
      </div>

      {/* COMPANY INFORMATION */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <SectionHeader
          icon={Building2}
          title="Company Information"
          subtitle="Legal registration, tax classification, and supplier category."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 p-5 sm:p-6">
          <div>
            <RequiredLabel helper="Legal vendor name used across PO, invoice, matching, and payment.">
              Company Name
            </RequiredLabel>
            <input
              name="companyName"
              value={formData.companyName}
              onChange={handleChange}
              className={`${input} ${fieldErrorClass(errorsByField.companyName)}`}
              placeholder="ABC Industries Pvt Ltd"
            />
            <FieldError message={errorsByField.companyName} />
          </div>

          <div>
            <label className={labelClass}>Vendor Code</label>
            <input
              readOnly
              value={generatedVendorCode || "Generated automatically after creation"}
              className={`${input} bg-slate-50 dark:bg-slate-900/60 font-mono text-xs text-slate-500 dark:text-slate-400`}
            />
          </div>

          <div>
            <RequiredLabel>Vendor Category</RequiredLabel>
            <select
              className={`${input} ${fieldErrorClass(errorsByField.vendorCategory)}`}
              name="vendorCategory"
              value={formData.vendorCategory}
              onChange={handleChange}
            >
              <option value="">Select Category</option>
              <option value="Manufacturer">Manufacturer</option>
              <option value="Supplier">Supplier</option>
              <option value="Distributor">Distributor</option>
              <option value="Service Provider">Service Provider</option>
            </select>
            <FieldError message={errorsByField.vendorCategory} />
          </div>

          <div>
            <RequiredLabel>Vendor Type</RequiredLabel>
            <select
              className={`${input} ${fieldErrorClass(errorsByField.vendorType)}`}
              name="vendorType"
              value={formData.vendorType}
              onChange={handleChange}
            >
              <option value="">Select Type</option>
              <option value="Domestic">Domestic</option>
              <option value="International">International</option>
            </select>
            <FieldError message={errorsByField.vendorType} />
          </div>

          <div>
            <RequiredLabel helper="Required for tax calculation in PO, invoice, and matching.">
              GST Number
            </RequiredLabel>
            <input
              type="text"
              name="gst"
              value={formData.gst}
              onChange={handleChange}
              placeholder="27AAAAA1234A1Z5"
              className={`${input} font-mono uppercase ${fieldErrorClass(errorsByField.gst)}`}
            />
            <FieldError message={errorsByField.gst} />
          </div>

          <div>
            <RequiredLabel>PAN Number</RequiredLabel>
            <input
              className={`${input} font-mono uppercase ${fieldErrorClass(errorsByField.pan)}`}
              name="pan"
              value={formData.pan}
              onChange={handleChange}
              placeholder="ABCDE1234F"
            />
            <FieldError message={errorsByField.pan} />
          </div>

          <div>
            <label className={labelClass}>CIN (Optional)</label>
            <input
              className={`${input} font-mono`}
              name="cin"
              value={formData.cin}
              onChange={handleChange}
              placeholder="U12345MP2026PTC000001"
            />
          </div>

          <div>
            <label className={labelClass}>MSME Number (Optional)</label>
            <input
              className={`${input} font-mono`}
              name="msmeNumber"
              value={formData.msmeNumber}
              onChange={handleChange}
              placeholder="UDYAM-MP-00-0000000"
            />
          </div>

          <div>
            <RequiredLabel>Tax Type</RequiredLabel>
            <select
              className={`${input} ${fieldErrorClass(errorsByField.taxType)}`}
              name="taxType"
              value={formData.taxType}
              onChange={handleChange}
            >
              <option value="Regular">Regular</option>
              <option value="Composition">Composition</option>
              <option value="Exempt">Exempt</option>
            </select>
            <FieldError message={errorsByField.taxType} />
          </div>
        </div>
      </section>

      {/* PRIMARY CONTACT */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <SectionHeader
          icon={User}
          title="Primary Contact"
          subtitle="Point of contact for purchase orders, compliance, and notifications."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 p-5 sm:p-6">
          <div>
            <RequiredLabel>Contact Person</RequiredLabel>
            <input
              type="text"
              name="contactPerson"
              value={formData.contactPerson}
              onChange={handleChange}
              placeholder="Enter Contact Person"
              className={`${input} ${fieldErrorClass(errorsByField.contactPerson)}`}
            />
            <FieldError message={errorsByField.contactPerson} />
          </div>

          <div>
            <RequiredLabel>Designation</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.designation)}`}
              placeholder="Sales Manager"
              name="designation"
              value={formData.designation}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.designation} />
          </div>

          <div>
            <RequiredLabel>Email</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.email)}`}
              placeholder="john@company.com"
              name="email"
              value={formData.email}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.email} />
          </div>

          <div>
            <RequiredLabel>Phone Number</RequiredLabel>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              className={`${input} ${fieldErrorClass(errorsByField.phone)}`}
              placeholder="9876543210"
              name="phone"
              value={formData.phone}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.phone} />
          </div>

          <div>
            <label className={labelClass}>Alternate Phone (Optional)</label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              className={input}
              placeholder="9876543211"
              name="alternatePhone"
              value={formData.alternatePhone}
              onChange={handleChange}
            />
          </div>

          <div>
            <label className={labelClass}>Website</label>
            <input
              className={input}
              placeholder="www.company.com"
              name="website"
              value={formData.website}
              onChange={handleChange}
            />
          </div>

          <div>
            <label className={labelClass}>Department</label>
            <input
              className={input}
              placeholder="Procurement"
              name="department"
              value={formData.department}
              onChange={handleChange}
            />
          </div>
        </div>
      </section>

      {/* BUSINESS ADDRESS */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <SectionHeader
          icon={Landmark}
          title="Business Address"
          subtitle="Registered office and billing location used on tax documents."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 p-5 sm:p-6">
          <div>
            <RequiredLabel>Country</RequiredLabel>
            <select
              className={`${input} ${fieldErrorClass(errorsByField.country)}`}
              name="country"
              value={formData.country}
              onChange={handleChange}
            >
              <option value="">Select Country</option>
              <option value="India">India</option>
              <option value="United States">United States</option>
              <option value="United Kingdom">United Kingdom</option>
            </select>
            <FieldError message={errorsByField.country} />
          </div>

          <div>
            <RequiredLabel>State</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.state)}`}
              placeholder="Madhya Pradesh"
              name="state"
              value={formData.state}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.state} />
          </div>

          <div>
            <label className={labelClass}>District</label>
            <input
              className={input}
              placeholder="Indore"
              name="district"
              value={formData.district}
              onChange={handleChange}
            />
          </div>

          <div>
            <RequiredLabel>City</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.city)}`}
              placeholder="Indore"
              name="city"
              value={formData.city}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.city} />
          </div>

          <div>
            <RequiredLabel>Postal Code</RequiredLabel>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              className={`${input} font-mono ${fieldErrorClass(errorsByField.postalCode)}`}
              placeholder="452001"
              name="postalCode"
              value={formData.postalCode}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.postalCode} />
          </div>

          <div>
            <RequiredLabel>Address Line 1</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.addressLine1)}`}
              placeholder="Plot 42, Industrial Area"
              name="addressLine1"
              value={formData.addressLine1}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.addressLine1} />
          </div>

          <div>
            <label className={labelClass}>Address Line 2 (Optional)</label>
            <input
              className={input}
              placeholder="Near Logistics Park"
              name="addressLine2"
              value={formData.addressLine2}
              onChange={handleChange}
            />
          </div>

          <div className="col-span-1 sm:col-span-2">
            <label className={labelClass}>Full Address</label>
            <textarea
              rows={3}
              className={textareaClass}
              placeholder="Enter complete business address"
              name="address"
              value={
                formData.address ||
                [
                  formData.addressLine1,
                  formData.addressLine2,
                  formData.city,
                  formData.state,
                  formData.postalCode,
                  formData.country,
                ]
                  .filter(Boolean)
                  .join(", ")
              }
              onChange={handleChange}
            />
          </div>
        </div>
      </section>

      {/* FINANCIAL & BANKING INFORMATION */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <SectionHeader
          icon={CreditCard}
          title="Financial Information"
          subtitle="Verified beneficiary bank account and commercial payment terms."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 p-5 sm:p-6">
          <div>
            <RequiredLabel>Bank Name</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.bankName)}`}
              placeholder="HDFC Bank"
              name="bankName"
              value={formData.bankName}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.bankName} />
          </div>

          <div>
            <RequiredLabel>Account Holder</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.accountHolder)}`}
              placeholder="ABC Industries Pvt Ltd"
              name="accountHolder"
              value={formData.accountHolder}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.accountHolder} />
          </div>

          <div>
            <RequiredLabel>Account Number</RequiredLabel>
            <input
              type="text"
              inputMode="numeric"
              maxLength={18}
              className={`${input} font-mono ${fieldErrorClass(errorsByField.accountNumber)}`}
              placeholder="9 to 18 digit account number"
              name="accountNumber"
              value={formData.accountNumber}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.accountNumber} />
          </div>

          <div>
            <RequiredLabel>IFSC Code</RequiredLabel>
            <input
              className={`${input} font-mono uppercase ${fieldErrorClass(errorsByField.ifscCode)}`}
              placeholder="HDFC0001234"
              name="ifscCode"
              value={formData.ifscCode}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.ifscCode} />
          </div>

          <div>
            <RequiredLabel>Bank Branch</RequiredLabel>
            <input
              className={`${input} ${fieldErrorClass(errorsByField.bankBranch)}`}
              placeholder="Vijay Nagar Branch"
              name="bankBranch"
              value={formData.bankBranch}
              onChange={handleChange}
            />
            <FieldError message={errorsByField.bankBranch} />
          </div>

          <div>
            <label className={labelClass}>Payment Terms</label>
            <select
              className={input}
              name="paymentTerms"
              value={formData.paymentTerms}
              onChange={handleChange}
            >
              <option>Net 15</option>
              <option>Net 30</option>
              <option>Net 45</option>
              <option>Net 60</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Currency</label>
            <select
              className={input}
              name="currency"
              value={formData.currency}
              onChange={handleChange}
            >
              <option>INR</option>
              <option>USD</option>
              <option>EUR</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Approval Status</label>
            <select
              className={input}
              name="status"
              value={formData.status}
              onChange={handleChange}
              disabled
            >
              <option value="pending">Pending</option>
              <option value="active">Approved</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="blocked">On Hold / Blocked</option>
            </select>
          </div>
        </div>
      </section>

      <VendorDocumentsPanel vendorId={activeVendorId} initialDocuments={vendorDocuments} />

      {/* ADDITIONAL NOTES */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <SectionHeader
          icon={StickyNote}
          title="Additional Notes"
          subtitle="Internal onboarding notes or special commercial remarks."
        />

        <div className="p-5 sm:p-6">
          <textarea
            rows={4}
            className={textareaClass}
            placeholder="Enter additional notes..."
            name="additionalNotes"
            value={formData.additionalNotes ?? ""}
            onChange={handleChange}
          />
        </div>
      </section>

      {/* Action Footer */}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Fields marked with <span className="font-bold text-red-600">*</span> are required for procurement and Finance verification.
        </p>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate("/vendors")}
          >
            Cancel
          </Button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="inline-flex h-10 items-center justify-center rounded-xl bg-slate-800 dark:bg-slate-700 px-5 text-sm font-medium text-white hover:bg-slate-900 dark:hover:bg-slate-600 disabled:opacity-50 transition cursor-pointer shadow-sm"
          >
            Save Draft
          </button>

          <Button
            type="button"
            variant="primary"
            isLoading={submitting}
            onClick={handleSubmit}
          >
            {submitting ? (isPersistedVendor ? "Saving..." : "Creating...") : isPersistedVendor ? "Save Changes" : "Create Vendor"}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default AddVendor;
