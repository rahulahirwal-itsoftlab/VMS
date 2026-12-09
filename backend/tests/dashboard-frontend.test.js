import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import prisma from '../src/config/prisma.js';
import dashboardRepository from '../src/modules/dashboard/dashboard.repository.js';
import dashboardService from '../src/modules/dashboard/dashboard.service.js';

const frontendSource = (...segments) =>
  fs.readFileSync(path.resolve('..', 'frontend', 'src', ...segments), 'utf8');

const backendSource = (...segments) =>
  fs.readFileSync(path.resolve('src', ...segments), 'utf8');

const originalRepository = {
  getUserAnalytics: dashboardRepository.getUserAnalytics,
  getVendorAnalytics: dashboardRepository.getVendorAnalytics,
  getPurchaseOrderAnalytics: dashboardRepository.getPurchaseOrderAnalytics,
  getInvoiceAnalytics: dashboardRepository.getInvoiceAnalytics,
  getPaymentAnalytics: dashboardRepository.getPaymentAnalytics,
  getThreeWayMatchStats: dashboardRepository.getThreeWayMatchStats,
  getRevenueTrend: dashboardRepository.getRevenueTrend,
  getVendorGrowthTrend: dashboardRepository.getVendorGrowthTrend,
  getPurchaseOrderTrend: dashboardRepository.getPurchaseOrderTrend,
  getTopVendorsByRevenue: dashboardRepository.getTopVendorsByRevenue,
  getRecentActivityInRange: dashboardRepository.getRecentActivityInRange,
};

const originalPrismaPayment = {
  count: prisma.payment.count,
  aggregate: prisma.payment.aggregate,
};

test.afterEach(() => {
  Object.assign(dashboardRepository, originalRepository);
  Object.assign(prisma.payment, originalPrismaPayment);
});

function matchesPrismaWhere(row, where) {
  if (!where || typeof where !== 'object') return true;

  if (
    Array.isArray(where.AND) &&
    !where.AND.every((clause) => matchesPrismaWhere(row, clause))
  ) {
    return false;
  }
  if (
    Array.isArray(where.OR) &&
    !where.OR.some((clause) => matchesPrismaWhere(row, clause))
  ) {
    return false;
  }

  for (const [key, condition] of Object.entries(where)) {
    if (key === 'AND' || key === 'OR') continue;

    if (key === 'invoice') {
      if (condition?.deleted_at === null && row.invoiceDeletedAt !== null) {
        return false;
      }
      continue;
    }

    const value = row[key];
    if (condition === null) {
      if (value !== null && value !== undefined) return false;
      continue;
    }

    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      if (Array.isArray(condition.in)) {
        if (!condition.in.includes(value)) return false;
      }
      if (Array.isArray(condition.notIn)) {
        if (value === null || value === undefined || condition.notIn.includes(value)) {
          return false;
        }
      }
      if (condition.gte instanceof Date) {
        if (!(value instanceof Date) || value < condition.gte) return false;
      }
      if (condition.lte instanceof Date) {
        if (!(value instanceof Date) || value > condition.lte) return false;
      }
      continue;
    }

    if (value !== condition) return false;
  }

  return true;
}

test('dashboard removes quick actions and pending tasks fake sections', () => {
  const dashboard = frontendSource('components', 'dashboard', 'roleDashboards', 'DashboardOverview.jsx');

  assert.doesNotMatch(dashboard, /Quick Actions|Create, review and manage key workflow items/i);
  assert.doesNotMatch(dashboard, /Create Vendor|Create PO|Create Invoice|View Reports|Manage Users/);
  assert.doesNotMatch(dashboard, /Pending Tasks|Approval required items for your work queue/i);
  assert.doesNotMatch(dashboard, /Approval Required|Pending Invoice|Vendor Verification|Payment Pending/);
  assert.doesNotMatch(dashboard, /quickActions|pendingTaskRows|PendingTaskRow/);
});

test('dashboard frontend displays Total Expenditure card, removes System Users on Admin Dashboard, and removes Recognized Revenue & Verified DB', () => {
  const adminDashboard = frontendSource('components', 'dashboard', 'roleDashboards', 'AdminDashboard.jsx');
  const dashboard = frontendSource('components', 'dashboard', 'roleDashboards', 'DashboardOverview.jsx');
  const statCard = frontendSource('components', 'dashboard', 'StatCard.jsx');
  const service = frontendSource('services', 'dashboardService.js');

  assert.match(adminDashboard, /<DashboardOverview showSystemUsers=\{false\} showTrendCharts=\{false\} \/>/);
  assert.match(dashboard, /showSystemUsers\s\?\s*"lg:grid-cols-3"\s*:\s*"lg:grid-cols-2"/);
  assert.match(dashboard, /\{showTrendCharts \? \(/);

  assert.match(service, /\/v1\/dashboard\/analytics/);
  assert.match(service, /DATE_PRESETS/);
  assert.match(service, /GROUP_OPTIONS/);
  assert.match(dashboard, /getDashboardAnalytics\(filters\)/);
  assert.match(dashboard, /Refresh/);
  assert.match(dashboard, /No data available yet/);
  assert.match(dashboard, /Dashboard data could not be loaded\. Please try again\./);
  assert.match(dashboard, /title="Total Expenditure"/);
  assert.match(
    dashboard,
    /Total approved and processed procurement expenditure across purchase orders and vendor payments\./,
  );
  assert.match(dashboard, /infoTooltip=/);
  assert.match(statCard, /infoTooltip/);
  assert.doesNotMatch(dashboard, /Recognized Revenue|Verified DB/);
  assert.doesNotMatch(dashboard, /dummy|fake|sample|placeholder|fallbackData|hardcoded|Math\.random/i);
  assert.doesNotMatch(dashboard, /window\.location|location\.href/);
});

test('dashboard charts render only API-provided series and distributions', () => {
  const dashboard = frontendSource('components', 'dashboard', 'roleDashboards', 'DashboardOverview.jsx');

  assert.match(dashboard, /normalizeSeries\([\s\S]*data\?\.trends\?\.expenditure/);
  assert.match(dashboard, /normalizeSeries\(data\?\.trends\?\.purchaseOrders\)/);
  assert.match(dashboard, /title="Total Expenditure Trend"/);
  assert.match(dashboard, /hasData=\{expenditureTrend\.length > 0\}/);
  assert.match(dashboard, /hasData=\{purchaseOrderTrend\.length > 0\}/);
  assert.doesNotMatch(dashboard, /40 \+|idx % 3|deterministic/);
});

test('dashboard backend exposes secured analytics route and safe expenditure queries', () => {
  const routes = backendSource('modules', 'dashboard', 'dashboard.routes.js');
  const service = backendSource('modules', 'dashboard', 'dashboard.service.js');
  const repository = backendSource('modules', 'dashboard', 'dashboard.repository.js');

  assert.match(routes, /'\/analytics'/);
  assert.match(routes, /PERMISSION_KEYS\.VIEW_DASHBOARD/);
  assert.match(service, /Unsupported dashboard date preset/);
  assert.match(service, /Custom dashboard range requires startDate and endDate/);
  assert.match(service, /Dates must use YYYY-MM-DD format/);
  assert.match(
    repository,
    /p\.status IN \('COMPLETED', 'completed', 'SUCCESS', 'success'\)/,
  );
  assert.match(repository, /inv\.deleted_at IS NULL/);
  assert.match(repository, /COUNT\(DISTINCT p\.id\)::int/);
  assert.match(repository, /date_trunc/);
  assert.match(repository, /GROUP BY/);
  assert.doesNotMatch(repository, /SELECT \*/);
});

test('repository getPaymentAnalytics sums only processed payments, counts partial paid amounts accurately, and excludes pending/rejected/on-hold/cancelled/failed/deleted', async () => {
  const startDate = new Date('2026-12-01T00:00:00.000Z');
  const endDate = new Date('2026-12-31T23:59:59.999Z');

  const samplePayments = [
    // 1. Successful full payment -> counts ₹1200
    {
      id: 'pay_1',
      amount: 1200,
      status: 'SUCCESS',
      approval_status: 'APPROVED',
      payment_date: new Date('2026-12-05T10:00:00.000Z'),
      created_at: new Date('2026-12-05T10:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    // 2. Partial payment (₹400 paid out of ₹1000 invoice, ₹600 pending) -> counts only ₹400
    {
      id: 'pay_2a',
      amount: 400,
      status: 'COMPLETED',
      approval_status: 'PENDING',
      payment_date: new Date('2026-12-06T12:00:00.000Z'),
      created_at: new Date('2026-12-06T12:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    {
      id: 'pay_2b',
      amount: 600,
      status: 'PENDING',
      approval_status: null,
      payment_date: null,
      created_at: new Date('2026-12-06T12:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    // 3. Pending approval / initiated / processing -> excluded
    {
      id: 'pay_3',
      amount: 500,
      status: 'PENDING_APPROVAL',
      approval_status: 'PENDING',
      payment_date: null,
      created_at: new Date('2026-12-07T09:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    {
      id: 'pay_4',
      amount: 300,
      status: 'PROCESSING',
      approval_status: null,
      payment_date: null,
      created_at: new Date('2026-12-07T09:30:00.000Z'),
      invoiceDeletedAt: null,
    },
    // 4. Failed / Rejected / On Hold / Cancelled -> excluded
    {
      id: 'pay_5',
      amount: 900,
      status: 'FAILED',
      approval_status: null,
      payment_date: new Date('2026-12-07T10:00:00.000Z'),
      created_at: new Date('2026-12-07T10:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    {
      id: 'pay_6',
      amount: 800,
      status: 'SUCCESS',
      approval_status: 'REJECTED',
      payment_date: new Date('2026-12-07T11:00:00.000Z'),
      created_at: new Date('2026-12-07T11:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    {
      id: 'pay_7',
      amount: 700,
      status: 'SUCCESS',
      approval_status: 'ON_HOLD',
      payment_date: new Date('2026-12-07T12:00:00.000Z'),
      created_at: new Date('2026-12-07T12:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    {
      id: 'pay_8',
      amount: 250,
      status: 'CANCELLED',
      approval_status: 'CANCELLED',
      payment_date: new Date('2026-12-07T13:00:00.000Z'),
      created_at: new Date('2026-12-07T13:00:00.000Z'),
      invoiceDeletedAt: null,
    },
    // 5. Soft-deleted invoice payment -> excluded
    {
      id: 'pay_9',
      amount: 999,
      status: 'SUCCESS',
      approval_status: 'APPROVED',
      payment_date: new Date('2026-12-07T14:00:00.000Z'),
      created_at: new Date('2026-12-07T14:00:00.000Z'),
      invoiceDeletedAt: new Date('2026-12-08T00:00:00.000Z'),
    },
    // 6. Previous period payment (for period-over-period comparison) -> ₹800
    {
      id: 'pay_prev',
      amount: 800,
      status: 'SUCCESS',
      approval_status: 'APPROVED',
      payment_date: new Date('2026-11-15T10:00:00.000Z'),
      created_at: new Date('2026-11-15T10:00:00.000Z'),
      invoiceDeletedAt: null,
    },
  ];

  prisma.payment.count = async ({ where }) =>
    samplePayments.filter((row) => matchesPrismaWhere(row, where)).length;

  prisma.payment.aggregate = async ({ where }) => {
    const sum = samplePayments
      .filter((row) => matchesPrismaWhere(row, where))
      .reduce((acc, row) => acc + row.amount, 0);
    return { _sum: { amount: sum } };
  };

  const result = await dashboardRepository.getPaymentAnalytics({ startDate, endDate });

  assert.equal(result.totalExpenditure, 1600);
  assert.equal(result.successfulAmount, 1600);
  assert.equal(result.recognizedRevenue, 1600);
  assert.equal(result.previousPeriodExpenditure, 800);
  assert.equal(result.success, 2);
  assert.equal(result.pendingAmount, 1400);
  assert.equal(result.failedAmount, 1150);
});

test('dashboard analytics service computes Total Expenditure and omits comparison badge when previous period has zero expenditure', async () => {
  dashboardRepository.getUserAnalytics = async () => ({ total: 2, active: 1, deactivated: 1, deleted: 0, newInPeriod: 1 });
  dashboardRepository.getVendorAnalytics = async () => ({ total: 1, approved: 1, active: 1, pending: 0, rejected: 0, blocked: 0, newInPeriod: 1 });
  dashboardRepository.getPurchaseOrderAnalytics = async () => ({ total: 1, totalValue: 200, pending: 0, open: 1, closed: 0, completed: 0, cancelled: 0, newInPeriod: 1 });
  dashboardRepository.getInvoiceAnalytics = async () => ({ total: 1, totalValue: 200, approved: 1, rejected: 0, cancelled: 0, pending: 0, paid: 1, outstandingAmount: 0, overdueAmount: 0, statusDistribution: [{ name: 'Approved', value: 1 }] });
  dashboardRepository.getPaymentAnalytics = async () => ({
    total: 3,
    success: 1,
    pending: 1,
    failed: 1,
    successfulAmount: 100,
    totalExpenditure: 100,
    previousPeriodExpenditure: 0,
    pendingAmount: 50,
    failedAmount: 75,
    recognizedRevenue: 100,
    statusDistribution: [{ name: 'Successful', value: 1 }],
  });
  dashboardRepository.getThreeWayMatchStats = async () => ({ total: 1, matched: 1, unmatched: 0, pending: 0, adminPending: 0 });
  dashboardRepository.getRevenueTrend = async () => [{ label: '2026-12-08', value: 100, count: 1 }];
  dashboardRepository.getVendorGrowthTrend = async () => [];
  dashboardRepository.getPurchaseOrderTrend = async () => [];
  dashboardRepository.getTopVendorsByRevenue = async () => [{ id: 'vendor_1', name: 'Vendor', vendorCode: 'V001', revenue: 100, paymentCount: 1 }];
  dashboardRepository.getRecentActivityInRange = async () => [];

  const noPrevResult = await dashboardService.getAnalyticsDashboard({ preset: 'today', groupBy: 'day' });

  assert.equal(noPrevResult.summary.expenditure.total, 100);
  assert.equal(noPrevResult.summary.expenditure.hasComparison, false);
  assert.equal(noPrevResult.summary.expenditure.percentChange, null);
  assert.equal(noPrevResult.summary.revenue.recognized, 100);
  assert.equal(noPrevResult.trends.expenditure[0].value, 100);

  dashboardRepository.getPaymentAnalytics = async () => ({
    total: 4,
    success: 2,
    pending: 0,
    failed: 0,
    successfulAmount: 150,
    totalExpenditure: 150,
    previousPeriodExpenditure: 100,
    pendingAmount: 0,
    failedAmount: 0,
    recognizedRevenue: 150,
    statusDistribution: [{ name: 'Successful', value: 2 }],
  });

  const withPrevResult = await dashboardService.getAnalyticsDashboard({ preset: 'last30', groupBy: 'day' });

  assert.equal(withPrevResult.summary.expenditure.total, 150);
  assert.equal(withPrevResult.summary.expenditure.previousPeriodTotal, 100);
  assert.equal(withPrevResult.summary.expenditure.hasComparison, true);
  assert.equal(withPrevResult.summary.expenditure.percentChange, 50);
});
