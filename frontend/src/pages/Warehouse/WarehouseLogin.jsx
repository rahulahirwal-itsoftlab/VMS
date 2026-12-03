import { useEffect, useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Eye,
  EyeOff,
  ArrowRight,
  Mail,
  Lock,
  Sun,
  Moon,
  Warehouse,
  CheckCircle2,
} from "lucide-react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { useTheme } from "../../context/ThemeContext";
import { toast } from "sonner";
import authBgLight from "../../assets/auth-bg-light.png";
import { isWarehouseAuthenticated, loginWarehouse } from "./warehouseAuth";

// Generate static positions for background floating stars/particles
const generateStars = (count = 28) => {
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      id: i,
      top: `${Math.random() * 100}%`,
      left: `${Math.random() * 100}%`,
      size: Math.random() * 4 + 2,
      duration: Math.random() * 3 + 2,
      delay: Math.random() * 3,
      driftX: (Math.random() - 0.5) * 40,
      driftY: (Math.random() - 0.5) * 40,
    });
  }
  return stars;
};

const WarehouseLogin = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();

  const queryRedirect = new URLSearchParams(location.search).get("redirect");
  const queryFrom = location.state?.from?.pathname || queryRedirect || "/warehouse";

  useEffect(() => {
    if (isWarehouseAuthenticated()) {
      navigate(queryFrom, { replace: true });
    }
  }, [navigate, queryFrom]);

  const [showPassword, setShowPassword] = useState(false);
  const [formData, setFormData] = useState({
    email: "warehouse@vms.com",
    password: "",
  });
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [videoError, setVideoError] = useState(false);

  const stars = useMemo(() => generateStars(32), []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    if (error) setError("");
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    setError("");
    setIsSubmitting(true);

    // Frontend-only validation
    const result = loginWarehouse(formData.email, formData.password);

    if (result.success) {
      toast.success("Welcome to Warehouse Management!");
      navigate(queryFrom, { replace: true });
    } else {
      setError(result.error || "Invalid username or password.");
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center p-4 sm:p-6 lg:p-8 overflow-hidden bg-gradient-to-br from-sky-50 via-slate-50 to-blue-50 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-300">
      {/* Theme Toggle Button */}
      <button
        onClick={toggleTheme}
        type="button"
        className="absolute top-4 right-4 z-50 rounded-full border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-2.5 text-slate-600 dark:text-slate-300 shadow-md backdrop-blur-md transition hover:scale-105 cursor-pointer"
        title="Toggle Theme"
        aria-label="Toggle Theme"
      >
        {theme === "dark" ? <Sun size={18} className="text-amber-400" /> : <Moon size={18} className="text-slate-700" />}
      </button>

      {/* Dynamic Animated Background Floating Objects & Stars */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <motion.div
          animate={{
            x: [0, 40, 0],
            y: [0, -30, 0],
            scale: [1, 1.25, 1],
          }}
          transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
          className="absolute -top-20 -left-20 w-[500px] h-[500px] rounded-full bg-gradient-to-tr from-sky-300/40 to-blue-400/30 dark:from-blue-900/20 dark:to-cyan-900/20 blur-[120px]"
        />
        <motion.div
          animate={{
            x: [0, -50, 0],
            y: [0, 40, 0],
            scale: [1, 1.2, 1],
          }}
          transition={{ duration: 12, repeat: Infinity, ease: "easeInOut", delay: 1 }}
          className="absolute -bottom-20 -right-20 w-[550px] h-[550px] rounded-full bg-gradient-to-br from-blue-300/35 to-indigo-300/30 dark:from-slate-700/20 dark:to-blue-900/20 blur-[130px]"
        />

        {/* Floating Twinkling Stars */}
        {stars.map((star) => (
          <motion.div
            key={star.id}
            initial={{ opacity: 0.2 }}
            animate={{
              opacity: [0.2, 0.9, 0.2],
              scale: [0.8, 1.4, 0.8],
              x: [0, star.driftX, 0],
              y: [0, star.driftY, 0],
            }}
            transition={{
              duration: star.duration,
              repeat: Infinity,
              ease: "easeInOut",
              delay: star.delay,
            }}
            style={{
              position: "absolute",
              top: star.top,
              left: star.left,
              width: `${star.size}px`,
              height: `${star.size}px`,
            }}
            className="rounded-full bg-sky-400/80 dark:bg-cyan-300/50 shadow-[0_0_10px_#38bdf8]"
          />
        ))}
      </div>

      {/* Main Card Modal */}
      <motion.div
        initial={{ opacity: 0, y: 35, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-4xl overflow-hidden rounded-2xl sm:rounded-[28px] border border-white/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/95 shadow-2xl shadow-blue-900/10 dark:shadow-slate-950/60 backdrop-blur-xl grid grid-cols-1 lg:grid-cols-12 min-h-0 sm:min-h-[520px]"
      >
        {/* Left Side Presentation with Architectural Background & Video */}
        <div
          className="lg:col-span-6 relative p-6 sm:p-8 lg:p-10 flex flex-col justify-between overflow-hidden bg-cover bg-center border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-slate-800 min-h-[220px] sm:min-h-0"
          style={{ backgroundImage: `url(${authBgLight})` }}
        >
          {!videoError && (
            <video
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              onError={() => setVideoError(true)}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none z-0"
            >
              <source src="/MicrosoftTeams-video.mp4" type="video/mp4" />
            </video>
          )}

          {/* Gradient Overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900/85 via-slate-900/40 to-slate-900/65 z-[1]" />

          {/* Top Brand Header */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="relative z-10 flex items-center gap-3"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white dark:bg-slate-950 text-white shadow-md overflow-hidden">
              <img src="/logo.png" className="h-7 w-7 object-contain" alt="Logo" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-sky-200 block">
                Warehouse Suite
              </span>
              <h2 className="text-lg font-bold tracking-tight text-white font-heading leading-none">
                VMS Portal
              </h2>
            </div>
          </motion.div>

          {/* Bottom Hero Text */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.3 }}
            className="relative z-10 mt-8 sm:mt-12 space-y-2 sm:space-y-3"
          >
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/20 border border-sky-400/40 px-3 py-1 text-[11px] font-bold text-sky-200 backdrop-blur-md">
              <Warehouse size={13} />
              <span>Multi-Facility Inventory Engine</span>
            </div>

            <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight leading-snug drop-shadow-md text-white">
              Manage Inventory. <br />
              Track Transfers. <br />
              Control Stock.
            </h1>
            <p className="text-xs text-slate-100 leading-relaxed max-w-sm drop-shadow-sm font-medium hidden sm:block">
              Centralize storage facilities, inward receipts, dispatches, inter-warehouse transfers, and immutable movement audit logs.
            </p>

            <div className="flex items-center gap-2 pt-2">
              <motion.span
                animate={{ width: ["24px", "32px", "24px"] }}
                transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
                className="h-1 bg-white rounded-full shadow-sm"
              />
              <span className="w-1.5 h-1.5 bg-white/60 rounded-full" />
              <span className="w-1.5 h-1.5 bg-white/60 rounded-full" />
            </div>
          </motion.div>
        </div>

        {/* Right Side - Login Form Panel */}
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, delay: 0.25 }}
          className="lg:col-span-6 p-5 sm:p-8 lg:p-10 flex flex-col justify-center bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 relative"
        >
          <div className="relative z-10">
            {/* Header */}
            <div className="mb-6">
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-2.5 py-1 text-[10px] font-extrabold uppercase text-[#0090B8] mb-2">
                Static Authentication
              </div>
              <h3 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
                Sign in to Warehouse
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-medium">
                Enter your warehouse module credentials to continue
              </p>
            </div>

            {/* Error Banner */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="mb-5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs font-semibold text-red-600 dark:text-red-300 flex items-center gap-2 shadow-sm"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  {error}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Form Fields */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Email Field */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Warehouse Email
                </label>
                <div className="relative">
                  <Mail
                    size={18}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                  />
                  <input
                    type="email"
                    name="email"
                    value={formData.email}
                    onChange={handleChange}
                    required
                    placeholder="warehouse@vms.com"
                    className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950 pl-10 pr-4 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-[#0090B8] focus:ring-2 focus:ring-[#0090B8]/15 transition-all shadow-sm"
                  />
                </div>
              </div>

              {/* Password Field */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                </div>
                <div className="relative">
                  <Lock
                    size={18}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                  />
                  <input
                    type={showPassword ? "text" : "password"}
                    name="password"
                    value={formData.password}
                    onChange={handleChange}
                    required
                    placeholder="••••••••••••"
                    className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950 pl-10 pr-12 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-[#0090B8] focus:ring-2 focus:ring-[#0090B8]/15 transition-all shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer transition-colors"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* Credentials Hint Card */}
              <div className="rounded-xl border border-sky-100 dark:border-slate-800 bg-sky-50/60 dark:bg-slate-800/40 p-3 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="font-bold text-[#0090B8] block mb-0.5">Demo Credentials</span>
                <span>Username: <strong>warehouse@vms.com</strong></span>
                <span className="mx-2">•</span>
                <span>Password: <strong>Admin@123</strong></span>
              </div>

              {/* Submit Button */}
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                type="submit"
                disabled={isSubmitting}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0090B8] hover:bg-[#007799] active:bg-[#006080] font-bold text-sm text-white shadow-lg shadow-[#0090B8]/25 transition-all disabled:opacity-60 cursor-pointer mt-2"
              >
                <span>{isSubmitting ? "Authenticating..." : "Sign in to Dashboard"}</span>
                <ArrowRight size={16} />
              </motion.button>
            </form>

            <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <Link to="/login" className="hover:text-[#0090B8] transition-colors">
                ← Back to Main VMS Login
              </Link>
              <span>VMS Enterprise v2.0</span>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
};

export default WarehouseLogin;
