import { ShieldX } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { ROLE_LABELS, normalizeRoleKey } from "../../config/permissions";

const Forbidden = () => {
  const { state } = useLocation();
  const deniedPath = state?.from;
  const roleKey = normalizeRoleKey(state?.role);
  const roleLabel = ROLE_LABELS[roleKey] || state?.role;

  return (
    <div className="flex min-h-[80vh] items-center justify-center px-4">
      <div className="max-w-md text-center">
        <div className="mb-6 flex justify-center">
          <ShieldX size={80} className="text-red-500" />
        </div>

        <h1 className="text-4xl font-bold text-slate-900 dark:text-slate-100">
          403
        </h1>

        <p className="mt-3 text-base font-medium text-slate-700 dark:text-slate-300">
          You don't have permission to access this page.
        </p>

        {deniedPath ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {roleLabel
              ? `Your current role (${roleLabel}) is not authorized to open ${deniedPath}.`
              : `Your account does not have the required permission to open ${deniedPath}.`}
          </p>
        ) : null}

        <Link
          to="/dashboard"
          className="mt-8 inline-block rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-blue-700"
        >
          Back to Dashboard
        </Link>
      </div>
    </div>
  );
};

export default Forbidden;
