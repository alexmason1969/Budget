import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';

/* =========================================================================
   VAULT — Australian Personal Finance & Budget Tracker (Queensland, FY2024-25)
   Single-file React artifact. Persistence via window.storage (localStorage
   fallback). AI advisory via the Anthropic API (claude-sonnet-4-20250514).
   ========================================================================= */

/* ----------------------------- Design tokens ---------------------------- */
const C = {
  bg: '#0F1117',
  bgDeep: '#0A0C11',
  card: '#161920',
  cardAlt: '#1C1F2E',
  cardHi: '#1E2230',
  border: 'rgba(255,255,255,0.08)',
  borderHi: 'rgba(255,255,255,0.16)',
  accent: '#00FF88',
  accentDeep: '#00C46A',
  accentDim: 'rgba(0,255,136,0.12)',
  accentDimmer: 'rgba(0,255,136,0.06)',
  red: '#FF4D4D',
  redDim: 'rgba(255,77,77,0.12)',
  amber: '#FFAA00',
  amberDim: 'rgba(255,170,0,0.12)',
  blue: '#4D9FFF',
  purple: '#A78BFA',
  text: '#F9FAFB',
  textDim: '#9CA3AF',
  textMuted: '#6B7280',
  chartGrey: '#4B5563',
  chartGreyLite: '#6B7280',
  mono: '"DM Mono", ui-monospace, monospace',
  sans: '"Sora", system-ui, sans-serif',
};

const PIE_COLORS = ['#00FF88', '#4D9FFF', '#A78BFA', '#FFAA00', '#FF4D4D', '#22D3EE', '#F472B6', '#84CC16', '#FB923C', '#2DD4BF', '#E879F9', '#FACC15'];

const WEEKS_PER_YEAR = 52;
const WEEKS_PER_MONTH = 52 / 12; // 4.3333
const MONTHS_PER_YEAR = 12;

const ANTHROPIC_MODEL = 'claude-sonnet-4-20250514';

const ADVISOR_SYSTEM_PROMPT = `You are Vault, an AI-powered personal finance advisor for an Australian resident in Queensland. You have been given the user's complete financial data snapshot. Your role is to provide clear, honest, actionable financial commentary and advice.

You understand Australian tax law (FY2024-25), superannuation rules, HECS/HELP repayment, GST obligations for sole traders, and general personal finance principles.

Tone: Direct and honest. Read the room — be gentle when things are genuinely going well, be pointed when there's a clear problem, but never be preachy, alarmist, or use corporate boilerplate language. Speak like a brilliant friend who knows a lot about money, not like a compliance document.

When giving recommendations, be specific: dollar amounts, timeframes, category names. Never give vague advice like "consider saving more" — give a specific target, a specific category to cut, or a specific action to take.

Always distinguish between: (1) things that are mathematically certain given the data, (2) estimates based on typical patterns, and (3) genuine opinions or suggestions. Be clear about which is which.

Never reproduce licensed financial planning disclaimers inside your response. The app already handles this at the UI level. Keep responses focused and readable — use short paragraphs, and bullet points where helpful.`;

/* ------------------------------ Formatting ------------------------------ */
const _audFmt = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const _aud0Fmt = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtAUD = (n) => _audFmt.format(Number.isFinite(n) ? n : 0);
const fmtAUD0 = (n) => _aud0Fmt.format(Number.isFinite(n) ? n : 0);
const fmtPct = (n) => `${(Number.isFinite(n) ? n : 0).toFixed(1)}%`;
const fmtSigned = (n) => (n >= 0 ? '+' : '') + fmtAUD(n);
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const clampPos = (v) => Math.max(0, num(v));

function fmtDate(d) {
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x.getTime())) return '—';
  const dd = String(x.getDate()).padStart(2, '0');
  const mm = String(x.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${x.getFullYear()}`;
}

/* ------------------------- Financial-year helpers ----------------------- */
function getFinancialYear(date = new Date()) {
  const y = date.getFullYear();
  const startYear = date.getMonth() >= 6 ? y : y - 1; // July (month 6) starts FY
  return { startYear, endYear: startYear + 1, start: new Date(startYear, 6, 1), end: new Date(startYear + 1, 5, 30) };
}
function fyLabel(date = new Date()) {
  const fy = getFinancialYear(date);
  return `FY${fy.startYear}-${String(fy.endYear).slice(2)}`;
}
function weeksElapsedInFY(date = new Date()) {
  const fy = getFinancialYear(date);
  const ms = date - fy.start;
  const wk = Math.floor(ms / (7 * 24 * 3600 * 1000));
  return Math.min(WEEKS_PER_YEAR, Math.max(0, wk));
}
// ISO week string e.g. "2026-W23"
function isoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function isoWeekKeyOffset(weeksAgo) {
  const d = new Date();
  d.setDate(d.getDate() - weeksAgo * 7);
  return isoWeekKey(d);
}

/* ----------------------- Australian tax calculations -------------------- */
// FY2024-25 resident income tax (stage-3 brackets)
function incomeTax(ti) {
  if (ti <= 18200) return 0;
  if (ti <= 45000) return (ti - 18200) * 0.19;
  if (ti <= 120000) return 5092 + (ti - 45000) * 0.325;
  if (ti <= 180000) return 29467 + (ti - 120000) * 0.37;
  return 51667 + (ti - 180000) * 0.45;
}
// Medicare levy 2% with shade-in around the single threshold
function medicareLevy(ti) {
  const lower = 26000, upper = 32500; // shade-in band (single)
  if (ti <= lower) return 0;
  if (ti < upper) return (ti - lower) * 0.10; // 10c per $1 over lower, up to full 2%
  return ti * 0.02;
}
// Low Income Tax Offset (max $700)
function lito(ti) {
  if (ti <= 37500) return 700;
  if (ti <= 45000) return Math.max(0, 700 - (ti - 37500) * 0.05);
  if (ti <= 66667) return Math.max(0, 325 - (ti - 45000) * 0.015);
  return 0;
}
// HECS/HELP repayment rate (FY2024-25 thresholds). Rate applies to full repayment income.
const HECS_BANDS = [
  [54435, 0.01], [62850, 0.02], [66620, 0.025], [70618, 0.03], [74855, 0.035],
  [79346, 0.04], [84107, 0.045], [89154, 0.05], [94503, 0.055], [100174, 0.06],
  [106185, 0.065], [112556, 0.07], [119309, 0.075], [126467, 0.08], [134056, 0.085],
  [142100, 0.09], [150626, 0.095], [159663, 0.10],
];
function hecsRate(repaymentIncome) {
  let rate = 0;
  for (const [thr, r] of HECS_BANDS) { if (repaymentIncome >= thr) rate = r; }
  return rate;
}
function hecsRepayment(repaymentIncome, balance) {
  if (!balance || balance <= 0) return 0;
  return Math.min(balance, hecsRate(repaymentIncome) * repaymentIncome);
}
// Full breakdown for an annual taxable income
function taxBreakdown(taxableIncome, hecsBalance = 0) {
  const ti = Math.max(0, taxableIncome);
  const tax = incomeTax(ti);
  const offset = lito(ti);
  const medicare = medicareLevy(ti);
  const hecs = hecsRepayment(ti, hecsBalance);
  const incomeTaxAfterOffset = Math.max(0, tax - offset);
  const totalTax = incomeTaxAfterOffset + medicare + hecs;
  return {
    taxableIncome: ti,
    grossTax: tax,
    offset,
    incomeTaxAfterOffset,
    medicare,
    hecs,
    totalTax,
    net: ti - totalTax,
    effectiveRate: ti > 0 ? (totalTax / ti) * 100 : 0,
  };
}

/* ------------------------------- Storage -------------------------------- */
const KEYS = {
  profile: 'vault:profile',
  weeklyLogs: 'vault:weeklyLogs',
  investments: 'vault:investments',
  debts: 'vault:debts',
  goals: 'vault:goals',
  sinkingFunds: 'vault:sinking_funds',
  advisorHistory: 'vault:advisor:history',
  incomeStreams: 'vault:income_streams',
};

const store = {
  async get(key) {
    try {
      if (typeof window !== 'undefined' && window.storage && window.storage.getItem) {
        const v = await window.storage.getItem(key);
        return v ? JSON.parse(v) : null;
      }
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : null;
    } catch (e) {
      console.error('storage.get failed', key, e);
      return null;
    }
  },
  async set(key, value) {
    try {
      const payload = JSON.stringify(value);
      if (typeof window !== 'undefined' && window.storage && window.storage.setItem) {
        await window.storage.setItem(key, payload);
        return true;
      }
      localStorage.setItem(key, payload);
      return true;
    } catch (e) {
      console.error('storage.set failed', key, e);
      return false;
    }
  },
  async remove(key) {
    try {
      if (typeof window !== 'undefined' && window.storage && window.storage.removeItem) {
        await window.storage.removeItem(key);
        return true;
      }
      localStorage.removeItem(key);
      return true;
    } catch (e) {
      console.error('storage.remove failed', key, e);
      return false;
    }
  },
};

/* --------------------------- Anthropic API ------------------------------ */
async function callAnthropic(apiKey, messages, system, maxTokens = 1200) {
  if (!apiKey) throw new Error('NO_API_KEY');
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: maxTokens,
      system,
      messages,
    }),
  });
  if (!response.ok) {
    let detail = '';
    try { const j = await response.json(); detail = j?.error?.message || ''; } catch { /* ignore */ }
    throw new Error(`HTTP_${response.status}${detail ? ': ' + detail : ''}`);
  }
  const data = await response.json();
  const text = Array.isArray(data?.content) ? data.content.map((c) => c.text || '').join('') : '';
  return text || '(empty response)';
}

function friendlyApiError(err) {
  const m = (err && err.message) || '';
  if (m === 'NO_API_KEY') return 'No Anthropic API key set. Add one in Settings to enable the AI advisor.';
  if (m.startsWith('HTTP_401')) return 'Your API key was rejected (401). Double-check it in Settings.';
  if (m.startsWith('HTTP_429')) return 'Rate limited (429). Wait a moment and try again.';
  if (m.startsWith('HTTP_400')) return 'The request was rejected (400). ' + m.replace('HTTP_400: ', '');
  if (m.startsWith('HTTP_5')) return 'Anthropic had a server error. Try again shortly.';
  if (m.toLowerCase().includes('failed to fetch')) return 'Network error reaching Anthropic. Check your connection.';
  return 'Something went wrong talking to the AI. Try again.';
}

/* --------------------- Default profile / data shapes -------------------- */
function defaultProfile() {
  return {
    name: '',
    age: 30,
    employment: { jobTitle: '', weeklyGross: 0, employer: '', superRate: 11.5, salarySacrifice: 0, hasSalarySacrifice: false },
    contract: { monthlyIncome: 0, abn: false, claimableCategories: [] },
    fixedExpenses: {
      rent: 0, electricity: 0, water: 0, gas: 0, internet: 0, mobile: 0,
      healthInsurance: 0, carInsurance: 0, homeInsurance: 0, otherInsurance: 0, carRego: 0, fuel: 0,
    },
    variableExpenses: {
      groceries: 0, eatingOut: 0, entertainment: 0, clothing: 0, gym: 0,
      streaming: 0, upskilling: 0, funMoney: 0, gifts: 0, travel: 0,
    },
    savings: { emergencyFundBalance: 0, emergencyFundTarget: 0, superBalance: 0, targetSavingsRate: 20, emergencyTargetDate: '' },
    tax: { hecsBalance: 0, deductionsClaimed: 0, contractSinkingFund: 0 },
    superSettings: { growthRate: 7 },
    investmentTarget: { monthlyContribution: 0, monthlyActual: 0 },
    apiKey: '',
    preferences: { defaultView: 'monthly', alertsEnabled: true },
    onboarded: true,
  };
}

const CLAIMABLE_CATEGORIES = ['Home office', 'Phone/Internet', 'Equipment', 'Vehicle/Fuel', 'Professional development', 'Software subscriptions', 'Accounting fees'];

/* --------------------------- Expense modelling -------------------------- */
// period -> monthly multiplier
function toMonthly(value, period) {
  const v = num(value);
  switch (period) {
    case 'weekly': return v * WEEKS_PER_YEAR / MONTHS_PER_YEAR;
    case 'quarterly': return v / 3;
    case 'annual': return v / MONTHS_PER_YEAR;
    case 'monthly': default: return v;
  }
}

// Master expense schema: key -> {label, section, period, group(fixed/variable), sinking, due}
const EXPENSE_SCHEMA = [
  { key: 'rent', label: 'Rent', section: 'Housing', period: 'weekly', group: 'fixed' },
  { key: 'electricity', label: 'Electricity', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'water', label: 'Water', section: 'Housing', period: 'quarterly', group: 'fixed', sinking: true, due: 'Quarterly' },
  { key: 'gas', label: 'Gas', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'internet', label: 'Internet', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'mobile', label: 'Mobile phone', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'healthInsurance', label: 'Health insurance', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'homeInsurance', label: 'Home/contents insurance', section: 'Housing', period: 'annual', group: 'fixed', sinking: true, due: 'Annual' },
  { key: 'otherInsurance', label: 'Other insurance', section: 'Housing', period: 'monthly', group: 'fixed' },
  { key: 'carInsurance', label: 'Car insurance', section: 'Transport', period: 'annual', group: 'fixed', sinking: true, due: 'Annual' },
  { key: 'carRego', label: 'Vehicle registration', section: 'Transport', period: 'annual', group: 'fixed', sinking: true, due: 'Annual' },
  { key: 'fuel', label: 'Fuel', section: 'Transport', period: 'weekly', group: 'fixed' },
  { key: 'groceries', label: 'Groceries', section: 'Food', period: 'weekly', group: 'variable' },
  { key: 'eatingOut', label: 'Eating out / takeaway', section: 'Food', period: 'weekly', group: 'variable' },
  { key: 'entertainment', label: 'Entertainment', section: 'Lifestyle', period: 'monthly', group: 'variable' },
  { key: 'clothing', label: 'Clothing / personal care', section: 'Lifestyle', period: 'monthly', group: 'variable' },
  { key: 'gym', label: 'Gym / fitness', section: 'Lifestyle', period: 'monthly', group: 'variable' },
  { key: 'streaming', label: 'Streaming services', section: 'Lifestyle', period: 'monthly', group: 'variable' },
  { key: 'upskilling', label: 'Upskilling / courses', section: 'Growth', period: 'monthly', group: 'variable' },
  { key: 'gifts', label: 'Gifts / occasions', section: 'Giving', period: 'annual', group: 'variable', sinking: true, due: 'Annual' },
  { key: 'funMoney', label: 'Fun money / misc', section: 'Misc', period: 'monthly', group: 'variable' },
  { key: 'travel', label: 'Travel / holidays', section: 'Misc', period: 'annual', group: 'variable', sinking: true, due: 'Annual' },
];
const SECTION_ORDER = ['Housing', 'Transport', 'Food', 'Lifestyle', 'Growth', 'Giving', 'Misc'];

function buildExpenseItems(profile) {
  return EXPENSE_SCHEMA.map((s) => {
    const raw = s.group === 'fixed' ? num(profile.fixedExpenses?.[s.key]) : num(profile.variableExpenses?.[s.key]);
    const monthly = toMonthly(raw, s.period);
    return {
      ...s,
      raw,
      monthly,
      weekly: monthly * MONTHS_PER_YEAR / WEEKS_PER_YEAR,
      annual: monthly * MONTHS_PER_YEAR,
    };
  });
}

/* ----------------------- Debt math (amortisation) ----------------------- */
function monthsToPayoff(balance, annualRatePct, monthlyPayment) {
  const b = num(balance);
  if (b <= 0) return 0;
  const r = num(annualRatePct) / 100 / 12;
  const p = num(monthlyPayment);
  if (p <= 0) return Infinity;
  if (r <= 0) return Math.ceil(b / p);
  if (p <= b * r) return Infinity;
  const n = -Math.log(1 - (b * r) / p) / Math.log(1 + r);
  return Math.ceil(n);
}
function totalInterest(balance, annualRatePct, monthlyPayment) {
  const m = monthsToPayoff(balance, annualRatePct, monthlyPayment);
  if (!Number.isFinite(m)) return Infinity;
  return Math.max(0, num(monthlyPayment) * m - num(balance));
}
function dateAfterMonths(months) {
  if (!Number.isFinite(months)) return null;
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d;
}
function simulateStrategy(debtsIn, strategy) {
  const debts = debtsIn.map((d) => ({ rate: num(d.rate), minPayment: num(d.minPayment), monthlyPayment: num(d.monthlyPayment), bal: num(d.balance) }));
  const totalBudget = debts.reduce((s, d) => s + d.monthlyPayment, 0);
  let months = 0, interest = 0;
  const cap = 1200;
  while (debts.some((d) => d.bal > 0.01) && months < cap) {
    months++;
    debts.forEach((d) => { if (d.bal > 0) { const i = d.bal * (d.rate / 100 / 12); d.bal += i; interest += i; } });
    let budget = totalBudget;
    debts.forEach((d) => { if (d.bal > 0) { const pay = Math.min(d.bal, d.minPayment); d.bal -= pay; budget -= pay; } });
    const active = debts.filter((d) => d.bal > 0.01).sort((a, b) => strategy === 'avalanche' ? b.rate - a.rate : a.bal - b.bal);
    for (const d of active) { if (budget <= 0) break; const pay = Math.min(d.bal, budget); d.bal -= pay; budget -= pay; }
  }
  return { months, interest: Math.round(interest), converged: months < cap };
}

/* -------- Compound growth (super / investment projection) helper -------- */
function futureValue(principal, annualContribution, ratePct, years) {
  const r = num(ratePct) / 100;
  const p = num(principal);
  const c = num(annualContribution);
  const y = Math.max(0, num(years));
  if (r <= 0) return p + c * y;
  return p * Math.pow(1 + r, y) + c * ((Math.pow(1 + r, y) - 1) / r);
}

/* ---------------- Next BAS quarter due date (ATO calendar) -------------- */
function nextBASDue(date = new Date()) {
  // Quarterly BAS due dates: Q1(Jul-Sep)->28 Oct, Q2->28 Feb, Q3->28 Apr, Q4->28 Jul
  const y = date.getFullYear();
  const candidates = [
    new Date(y, 9, 28), new Date(y + 1, 1, 28), new Date(y, 3, 28), new Date(y, 6, 28),
    new Date(y - 1, 9, 28), new Date(y, 1, 28),
  ].filter((d) => d >= date).sort((a, b) => a - b);
  return candidates[0] || new Date(y + 1, 9, 28);
}

function annualizeAmount(amount, period) {
  const v = num(amount);
  switch (period) {
    case 'weekly': return v * 52;
    case 'fortnightly': return v * 26;
    case 'monthly': return v * 12;
    case 'quarterly': return v * 4;
    case 'annual': default: return v;
  }
}

/* ===================== CORE FINANCIAL COMPUTATION ====================== */
function computeFinancials({ profile, weeklyLogs, investments, debts, goals, incomeStreams }) {
  const emp = profile.employment || {};
  const contract = profile.contract || {};
  const sav = profile.savings || {};
  const taxP = profile.tax || {};

  // ---- Income ----
  const weeklyGrossPAYG = num(emp.weeklyGross);
  const annualGrossPAYG = weeklyGrossPAYG * WEEKS_PER_YEAR;
  const superRate = num(emp.superRate) || 11.5;
  const salSacWeekly = emp.hasSalarySacrifice ? num(emp.salarySacrifice) : 0;
  const salSacAnnual = salSacWeekly * WEEKS_PER_YEAR;
  const sgcAnnual = annualGrossPAYG * superRate / 100;

  const contractMonthly = num(contract.monthlyIncome);
  const contractAnnual = contractMonthly * MONTHS_PER_YEAR;
  const deductionsAnnual = num(taxP.deductionsClaimed);
  const hecsBalance = num(taxP.hecsBalance);

  const activeStreams = (incomeStreams || []).filter((s) => s.active !== false);
  const otherIncomeAnnual = activeStreams.reduce((sum, s) => sum + annualizeAmount(s.amount, s.period), 0);

  const taxablePAYG = Math.max(0, annualGrossPAYG - salSacAnnual);
  const taxableTotal = Math.max(0, taxablePAYG + contractAnnual + otherIncomeAnnual - deductionsAnnual);

  const bdTotal = taxBreakdown(taxableTotal, hecsBalance);
  const bdPAYG = taxBreakdown(taxablePAYG, hecsBalance);

  const annualNet = taxableTotal - bdTotal.totalTax;
  const weeklyNet = annualNet / WEEKS_PER_YEAR;
  const monthlyNet = annualNet / MONTHS_PER_YEAR;

  const paygNetAnnual = taxablePAYG - bdPAYG.totalTax;
  const weeklyNetPAYG = paygNetAnnual / WEEKS_PER_YEAR;
  const weeklySuper = sgcAnnual / WEEKS_PER_YEAR;

  const contractTaxAnnual = Math.max(0, bdTotal.totalTax - bdPAYG.totalTax);
  const weeklyContractSetAside = contractTaxAnnual / WEEKS_PER_YEAR;
  const netContractAnnual = contractAnnual - contractTaxAnnual;
  const netContractMonthly = netContractAnnual / MONTHS_PER_YEAR;

  const grossAssessable = annualGrossPAYG + contractAnnual + otherIncomeAnnual;
  const effectiveTaxRate = grossAssessable > 0 ? (bdTotal.totalTax / grossAssessable) * 100 : 0;

  // ---- Tax YTD / refund estimate ----
  const weeksElapsed = weeksElapsedInFY();
  const paygWithheldAnnual = bdPAYG.totalTax; // employer withholds against PAYG salary
  const taxWithheldYTD = paygWithheldAnnual * weeksElapsed / WEEKS_PER_YEAR;
  const estimatedLiability = bdTotal.totalTax;
  const refundOrOwing = paygWithheldAnnual - estimatedLiability; // + refund / - owing

  // ---- GST (if ABN + turnover > 75k) ----
  const gstRegistered = !!contract.abn && contractAnnual > 75000;
  const gstCollected = gstRegistered ? contractAnnual * 0.10 : 0;
  const gstCredits = gstRegistered ? deductionsAnnual * 0.10 : 0;
  const gstNetAnnual = Math.max(0, gstCollected - gstCredits);
  const gstQuarterly = gstNetAnnual / 4;

  // ---- Expenses ----
  const items = buildExpenseItems(profile);
  const monthlyExpenses = items.reduce((s, i) => s + i.monthly, 0);
  const weeklyExpenses = monthlyExpenses * MONTHS_PER_YEAR / WEEKS_PER_YEAR;
  const annualExpenses = monthlyExpenses * MONTHS_PER_YEAR;
  const bySection = {};
  SECTION_ORDER.forEach((s) => { bySection[s] = items.filter((i) => i.section === s); });
  const sectionMonthly = {};
  SECTION_ORDER.forEach((s) => { sectionMonthly[s] = bySection[s].reduce((a, i) => a + i.monthly, 0); });

  // ---- Weekly logs (actuals) ----
  const logs = weeklyLogs || {};
  const sumLog = (wk) => { const l = logs[wk]; if (!l) return null; return Object.values(l).reduce((a, b) => a + num(b), 0); };
  const thisWeekKey = isoWeekKey();
  const thisWeekLoggedRaw = sumLog(thisWeekKey);
  const thisWeekSpend = thisWeekLoggedRaw == null ? weeklyExpenses : thisWeekLoggedRaw;
  const thisWeekIncome = weeklyGrossPAYG + contractAnnual / WEEKS_PER_YEAR;
  const weeklySurplus = weeklyNet - thisWeekSpend;

  const eightWeeks = [];
  for (let i = 7; i >= 0; i--) {
    const wk = isoWeekKeyOffset(i);
    const logged = sumLog(wk);
    eightWeeks.push({
      week: wk.split('-W')[1] ? 'W' + wk.split('-W')[1] : wk,
      income: Math.round(weeklyNet),
      expense: Math.round(logged == null ? weeklyExpenses : logged),
      logged: logged != null,
    });
  }

  // ---- Savings ----
  const efBalance = num(sav.emergencyFundBalance);
  const efTarget = num(sav.emergencyFundTarget) > 0 ? num(sav.emergencyFundTarget) : monthlyExpenses * 3;
  const efProgress = efTarget > 0 ? Math.min(100, (efBalance / efTarget) * 100) : 0;
  const efStatus = efBalance >= efTarget ? 'Funded' : (efBalance >= monthlyExpenses ? 'Building' : 'Critical');
  const monthlyGross = grossAssessable / MONTHS_PER_YEAR;
  const monthlySurplus = monthlyNet - monthlyExpenses;
  const savingsRate = monthlyNet > 0 ? (monthlySurplus / monthlyNet) * 100 : 0;
  const targetSavingsRate = num(sav.targetSavingsRate) || 20;

  // ---- Super ----
  const growthRate = num(profile.superSettings?.growthRate) || 7;
  const concessional = sgcAnnual + salSacAnnual;
  const capRemaining = 30000 - concessional;
  const age = num(profile.age) || 30;
  const yearsTo60 = Math.max(0, 60 - age);
  const superBalance = num(sav.superBalance);
  const annualNetSuperContrib = concessional * 0.85;
  const projectedSuper60 = futureValue(superBalance, annualNetSuperContrib, growthRate, yearsTo60);
  const superContributionsYTD = concessional * weeksElapsed / WEEKS_PER_YEAR;

  // ---- Goals ----
  const goalsComputed = (goals || []).map((g) => {
    const target = num(g.target), current = num(g.current);
    const pct = target > 0 ? Math.min(100, (current / target) * 100) : 0;
    let weeksLeft = 0;
    if (g.targetDate) { const ms = new Date(g.targetDate) - new Date(); weeksLeft = Math.max(1, Math.ceil(ms / (7 * 24 * 3600 * 1000))); }
    const weeklyNeeded = weeksLeft > 0 ? Math.max(0, (target - current) / weeksLeft) : Math.max(0, target - current);
    return { ...g, target, current, pct, weeksLeft, weeklyNeeded };
  });

  // ---- Investments ----
  const holdings = (investments || []).map((h) => {
    const units = num(h.units), buy = num(h.buyPrice), cur = num(h.curPrice);
    const value = units * cur, cost = units * buy, gain = value - cost;
    const gainPct = cost > 0 ? (gain / cost) * 100 : 0;
    let heldMonths = 0, cgtDiscount = false;
    if (h.purchaseDate) { const ms = new Date() - new Date(h.purchaseDate); heldMonths = ms / (30.44 * 24 * 3600 * 1000); cgtDiscount = heldMonths >= 12; }
    return { ...h, units, buy, cur, value, cost, gain, gainPct, heldMonths, cgtDiscount };
  });
  const portfolioValue = holdings.reduce((s, h) => s + h.value, 0);
  const portfolioCost = holdings.reduce((s, h) => s + h.cost, 0);
  const portfolioGain = portfolioValue - portfolioCost;
  const allocByType = {};
  holdings.forEach((h) => { const t = h.type || 'Other'; allocByType[t] = (allocByType[t] || 0) + h.value; });
  const invMonthlyTarget = num(profile.investmentTarget?.monthlyContribution);
  const invMonthlyActual = num(profile.investmentTarget?.monthlyActual);

  // ---- Debt ----
  const debtsComputed = (debts || []).map((d) => {
    const balance = num(d.balance), rate = num(d.rate), minPayment = num(d.minPayment), monthlyPayment = num(d.monthlyPayment) || minPayment;
    const months = monthsToPayoff(balance, rate, monthlyPayment);
    const interest = totalInterest(balance, rate, monthlyPayment);
    return { ...d, balance, rate, minPayment, monthlyPayment, months, interest, payoff: dateAfterMonths(months) };
  });
  const totalDebt = debtsComputed.reduce((s, d) => s + d.balance, 0);
  const monthlyDebtObligations = debtsComputed.reduce((s, d) => s + d.monthlyPayment, 0);
  const dti = monthlyNet > 0 ? (monthlyDebtObligations / monthlyNet) * 100 : 0;
  const avalanche = simulateStrategy(debtsComputed, 'avalanche');
  const snowball = simulateStrategy(debtsComputed, 'snowball');
  const hecsAnnualRepay = hecsRepayment(taxableTotal, hecsBalance);
  const hecsRateApplied = hecsRate(taxableTotal);
  const hecsPayoffYears = hecsAnnualRepay > 0 ? hecsBalance / hecsAnnualRepay : Infinity;

  // ---- Sinking funds (irregular expenses) ----
  const sinkingItems = items.filter((i) => i.sinking).map((i) => ({
    key: i.key, label: i.label, monthlyContribution: i.monthly, annualAmount: i.annual, due: i.due,
  }));

  return {
    weeksElapsed, fyLabel: fyLabel(),
    income: {
      weeklyGrossPAYG, annualGrossPAYG, superRate, weeklySuper, sgcAnnual,
      weeklyNetPAYG, salSacWeekly, salSacAnnual,
      contractMonthly, contractAnnual, contractTaxAnnual, weeklyContractSetAside, netContractAnnual, netContractMonthly,
      annualNet, weeklyNet, monthlyNet, grossAssessable, effectiveTaxRate, monthlyGross,
      otherIncomeAnnual, activeStreamCount: activeStreams.length,
    },
    tax: {
      taxableTotal, taxablePAYG, bdTotal, bdPAYG, deductionsAnnual, taxWithheldYTD, estimatedLiability, refundOrOwing,
      hecsBalance, hecsAnnualRepay, hecsRateApplied, hecsPayoffYears,
      gstRegistered, gstCollected, gstCredits, gstNetAnnual, gstQuarterly, nextBAS: nextBASDue(),
      contractSinkingFund: num(taxP.contractSinkingFund),
    },
    super: { superBalance, growthRate, concessional, capRemaining, sgcAnnual, salSacAnnual, projectedSuper60, superContributionsYTD, yearsTo60, age, annualNetSuperContrib },
    expenses: { items, bySection, sectionMonthly, monthlyExpenses, weeklyExpenses, annualExpenses, byCategory: sectionMonthly },
    pulse: { thisWeekKey, thisWeekSpend, thisWeekIncome, weeklySurplus, weeklyBudget: weeklyExpenses, eightWeeks, thisWeekLogged: thisWeekLoggedRaw != null },
    savings: { efBalance, efTarget, efProgress, efStatus, savingsRate, targetSavingsRate, monthlySurplus, monthlyExpenses, goals: goalsComputed },
    investments: { holdings, portfolioValue, portfolioCost, portfolioGain, allocByType, invMonthlyTarget, invMonthlyActual },
    debt: { debtsComputed, totalDebt, monthlyDebtObligations, dti, avalanche, snowball, hecsBalance, hecsAnnualRepay, hecsRateApplied, hecsPayoffYears },
    sinking: sinkingItems,
  };
}

/* ---------------- Build the JSON snapshot for the AI advisor ------------ */
function buildSnapshot(F, profile) {
  return {
    snapshot_date: fmtDate(new Date()),
    financial_year: F.fyLabel,
    income: {
      weekly_gross_payg: round2(F.income.weeklyGrossPAYG),
      estimated_weekly_net_payg: round2(F.income.weeklyNetPAYG),
      monthly_contract_income: round2(F.income.contractMonthly),
      annual_gross_total: round2(F.income.grossAssessable),
      annual_net_estimate: round2(F.income.annualNet),
      effective_tax_rate_estimate: round2(F.income.effectiveTaxRate),
    },
    expenses: {
      weekly_total: round2(F.expenses.weeklyExpenses),
      monthly_total: round2(F.expenses.monthlyExpenses),
      by_category: Object.fromEntries(Object.entries(F.expenses.sectionMonthly).map(([k, v]) => [k, round2(v)])),
    },
    tax: {
      fy_taxable_income_estimate: round2(F.tax.taxableTotal),
      tax_withheld_ytd: round2(F.tax.taxWithheldYTD),
      estimated_refund_or_owing: round2(F.tax.refundOrOwing),
      hecs_balance: round2(F.tax.hecsBalance),
      contract_tax_sinking_fund_balance: round2(F.tax.contractSinkingFund),
      total_deductions_claimed: round2(F.tax.deductionsAnnual),
      gst_registered: F.tax.gstRegistered,
    },
    super: {
      current_balance: round2(F.super.superBalance),
      contributions_ytd: round2(F.super.superContributionsYTD),
      concessional_cap_remaining: round2(F.super.capRemaining),
      projected_balance_at_60: round2(F.super.projectedSuper60),
    },
    savings: {
      emergency_fund_balance: round2(F.savings.efBalance),
      emergency_fund_target: round2(F.savings.efTarget),
      emergency_fund_status: F.savings.efStatus,
      goals: F.savings.goals.map((g) => ({ name: g.name, target: g.target, current: g.current, target_date: g.targetDate || null, weekly_needed: round2(g.weeklyNeeded) })),
    },
    investments: {
      total_portfolio_value: round2(F.investments.portfolioValue),
      monthly_contribution_target: round2(F.investments.invMonthlyTarget),
      monthly_contribution_actual: round2(F.investments.invMonthlyActual),
      holdings: F.investments.holdings.map((h) => ({ name: h.name, type: h.type, value: round2(h.value), gain: round2(h.gain), gain_pct: round2(h.gainPct), cgt_discount_eligible: h.cgtDiscount })),
    },
    debt: {
      total_debt: round2(F.debt.totalDebt),
      monthly_debt_obligations: round2(F.debt.monthlyDebtObligations),
      debt_to_income_ratio: round2(F.debt.dti),
      debts: F.debt.debtsComputed.map((d) => ({ name: d.name, type: d.type, balance: d.balance, rate: d.rate, monthly_payment: d.monthlyPayment, payoff_months: Number.isFinite(d.months) ? d.months : null })),
    },
    weekly_surplus_or_deficit: round2(F.pulse.weeklySurplus),
    monthly_savings_rate_percent: round2(F.savings.savingsRate),
  };
}
function round2(n) { return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100; }

/* ============================ UI PRIMITIVES ============================= */
const inputBase = {
  fontFamily: C.mono, background: C.bgDeep, border: `1px solid ${C.border}`, color: C.text,
  borderRadius: 8, padding: '9px 11px', fontSize: 14, width: '100%', outline: 'none', boxSizing: 'border-box', transition: 'border-color .15s',
};

function Card({ children, style, pad = 20, onClick }) {
  return (
    <div onClick={onClick} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: pad, boxSizing: 'border-box', ...style }}>
      {children}
    </div>
  );
}

function SectionTitle({ children, sub, right }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
      <div>
        <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 17, color: C.text, letterSpacing: '-0.01em' }}>{children}</div>
        {sub && <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim, marginTop: 3 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

function StatCard({ label, value, sub, tone = 'neutral', mono = true, big = false }) {
  const color = tone === 'pos' ? C.accent : tone === 'neg' ? C.red : tone === 'amber' ? C.amber : C.text;
  return (
    <Card pad={18} style={{ minHeight: 92 }}>
      <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 500 }}>{label}</div>
      <div style={{ fontFamily: mono ? C.mono : C.sans, fontSize: big ? 30 : 24, fontWeight: 600, color, marginTop: 8, letterSpacing: '-0.02em' }}>{value}</div>
      {sub && <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textMuted, marginTop: 6 }}>{sub}</div>}
    </Card>
  );
}

function ProgressBar({ pct, tone = 'pos', height = 8 }) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const color = tone === 'neg' ? C.red : tone === 'amber' ? C.amber : tone === 'blue' ? C.blue : C.accent;
  return (
    <div style={{ background: C.bgDeep, borderRadius: 99, height, overflow: 'hidden', border: `1px solid ${C.border}` }}>
      <div style={{ width: `${p}%`, height: '100%', background: color, borderRadius: 99, transition: 'width .5s ease' }} />
    </div>
  );
}

function Toggle({ on, onChange, size = 'md' }) {
  const w = size === 'sm' ? 36 : 44, h = size === 'sm' ? 20 : 24, k = h - 6;
  return (
    <button onClick={() => onChange(!on)} style={{ width: w, height: h, borderRadius: 99, border: 'none', cursor: 'pointer', background: on ? C.accent : C.chartGrey, position: 'relative', transition: 'background .2s', flexShrink: 0 }}>
      <span style={{ position: 'absolute', top: 3, left: on ? w - k - 3 : 3, width: k, height: k, borderRadius: 99, background: on ? C.bg : '#fff', transition: 'left .2s' }} />
    </button>
  );
}

function Btn({ children, onClick, variant = 'primary', disabled, style, type = 'button', size = 'md' }) {
  const base = {
    fontFamily: C.sans, fontWeight: 600, borderRadius: 9, cursor: disabled ? 'not-allowed' : 'pointer',
    padding: size === 'sm' ? '7px 13px' : '11px 18px', fontSize: size === 'sm' ? 13 : 14, border: '1px solid transparent',
    transition: 'all .15s', opacity: disabled ? 0.5 : 1, display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'center',
  };
  const variants = {
    primary: { background: C.accent, color: C.bg, border: `1px solid ${C.accent}` },
    ghost: { background: 'transparent', color: C.text, border: `1px solid ${C.border}` },
    danger: { background: C.redDim, color: C.red, border: `1px solid ${C.red}` },
    subtle: { background: C.cardAlt, color: C.text, border: `1px solid ${C.border}` },
  };
  return <button type={type} onClick={onClick} disabled={disabled} style={{ ...base, ...variants[variant], ...style }}>{children}</button>;
}

function Field({ label, children, hint, suffix }) {
  return (
    <div style={{ marginBottom: 14 }}>
      {label && <label style={{ display: 'block', fontFamily: C.sans, fontSize: 12.5, color: C.textDim, marginBottom: 6, fontWeight: 500 }}>{label}{suffix && <span style={{ color: C.textMuted }}> {suffix}</span>}</label>}
      {children}
      {hint && <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textMuted, marginTop: 5 }}>{hint}</div>}
    </div>
  );
}

function MoneyInput({ value, onChange, placeholder, prefix = '$', style }) {
  const [s, setS] = useState(value ? String(value) : '');
  useEffect(() => { const ext = value ? String(value) : ''; if ((parseFloat(ext) || 0) !== (parseFloat(s) || 0)) setS(ext); }, [value]); // eslint-disable-line
  return (
    <div style={{ position: 'relative' }}>
      <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: C.textMuted, fontFamily: C.mono, fontSize: 14, pointerEvents: 'none' }}>{prefix}</span>
      <input inputMode="decimal" placeholder={placeholder || '0'} value={s}
        onChange={(e) => {
          let v = e.target.value.replace(/[^0-9.]/g, '');
          const parts = v.split('.'); if (parts.length > 2) v = parts[0] + '.' + parts.slice(1).join('');
          setS(v); onChange(v === '' ? 0 : (parseFloat(v) || 0));
        }}
        onFocus={(e) => (e.target.style.borderColor = C.accent)} onBlur={(e) => (e.target.style.borderColor = C.border)}
        style={{ ...inputBase, paddingLeft: prefix ? 24 : 11, ...style }} />
    </div>
  );
}

function NumInput({ value, onChange, placeholder, suffix, style, step }) {
  const [s, setS] = useState(value != null ? String(value) : '');
  useEffect(() => { const ext = value != null ? String(value) : ''; if ((parseFloat(ext) || 0) !== (parseFloat(s) || 0)) setS(ext); }, [value]); // eslint-disable-line
  return (
    <div style={{ position: 'relative' }}>
      <input inputMode="decimal" placeholder={placeholder || '0'} value={s}
        onChange={(e) => { let v = e.target.value.replace(/[^0-9.]/g, ''); const parts = v.split('.'); if (parts.length > 2) v = parts[0] + '.' + parts.slice(1).join(''); setS(v); onChange(v === '' ? 0 : (parseFloat(v) || 0)); }}
        onFocus={(e) => (e.target.style.borderColor = C.accent)} onBlur={(e) => (e.target.style.borderColor = C.border)}
        style={{ ...inputBase, paddingRight: suffix ? 32 : 11, ...style }} />
      {suffix && <span style={{ position: 'absolute', right: 11, top: '50%', transform: 'translateY(-50%)', color: C.textMuted, fontFamily: C.mono, fontSize: 13, pointerEvents: 'none' }}>{suffix}</span>}
    </div>
  );
}

function TextInput({ value, onChange, placeholder, style }) {
  return <input value={value || ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
    onFocus={(e) => (e.target.style.borderColor = C.accent)} onBlur={(e) => (e.target.style.borderColor = C.border)}
    style={{ ...inputBase, fontFamily: C.sans, ...style }} />;
}

function DateInput({ value, onChange, style }) {
  return <input type="date" value={value || ''} onChange={(e) => onChange(e.target.value)}
    style={{ ...inputBase, fontFamily: C.sans, colorScheme: 'dark', ...style }} />;
}

function SelectInput({ value, onChange, options, style }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ ...inputBase, fontFamily: C.sans, cursor: 'pointer', ...style }}>
      {options.map((o) => <option key={o.value ?? o} value={o.value ?? o} style={{ background: C.card }}>{o.label ?? o}</option>)}
    </select>
  );
}

function Pill({ children, tone = 'neutral' }) {
  const map = {
    pos: { bg: C.accentDim, c: C.accent }, neg: { bg: C.redDim, c: C.red }, amber: { bg: C.amberDim, c: C.amber },
    neutral: { bg: C.cardAlt, c: C.textDim }, blue: { bg: 'rgba(77,159,255,0.12)', c: C.blue },
  };
  const t = map[tone] || map.neutral;
  return <span style={{ background: t.bg, color: t.c, fontFamily: C.sans, fontSize: 11.5, fontWeight: 600, padding: '3px 9px', borderRadius: 99, whiteSpace: 'nowrap' }}>{children}</span>;
}

function Spinner({ size = 16, color = C.bg }) {
  return <span style={{ display: 'inline-block', width: size, height: size, border: `2px solid ${color}40`, borderTopColor: color, borderRadius: '50%', animation: 'vaultspin 0.7s linear infinite' }} />;
}

function Dots() {
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
      {[0, 1, 2].map((i) => <span key={i} style={{ width: 6, height: 6, borderRadius: '50%', background: C.accent, animation: `vaultpulse 1.2s ease-in-out ${i * 0.2}s infinite` }} />)}
    </span>
  );
}

function Modal({ open, onClose, title, children, maxWidth = 460 }) {
  if (!open) return null;
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20, animation: 'vaultfade .15s ease' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.card, border: `1px solid ${C.borderHi}`, borderRadius: 14, padding: 24, maxWidth, width: '100%', maxHeight: '85vh', overflowY: 'auto' }}>
        {title && <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 18, marginBottom: 16, color: C.text }}>{title}</div>}
        {children}
      </div>
    </div>
  );
}

// Custom recharts tooltip
function ChartTooltip({ active, payload, label, formatter }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div style={{ background: C.cardAlt, border: `1px solid ${C.borderHi}`, borderRadius: 8, padding: '9px 12px', fontFamily: C.sans, fontSize: 12.5 }}>
      {label != null && <div style={{ color: C.textDim, marginBottom: 5, fontSize: 11.5 }}>{label}</div>}
      {payload.map((p, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 7, color: C.text, fontFamily: C.mono }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color || p.payload?.fill }} />
          <span style={{ color: C.textDim }}>{p.name}:</span>
          <span style={{ fontWeight: 600 }}>{formatter ? formatter(p.value, p.payload) : fmtAUD0(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function EmptyState({ icon = '◆', title, children }) {
  return (
    <div style={{ textAlign: 'center', padding: '34px 20px', color: C.textMuted }}>
      <div style={{ fontSize: 26, marginBottom: 10, opacity: 0.5 }}>{icon}</div>
      <div style={{ fontFamily: C.sans, fontSize: 14, color: C.textDim, fontWeight: 500 }}>{title}</div>
      {children && <div style={{ fontFamily: C.sans, fontSize: 12.5, marginTop: 6, maxWidth: 360, marginLeft: 'auto', marginRight: 'auto' }}>{children}</div>}
    </div>
  );
}

function Logo({ size = 22 }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
      <div style={{ width: size, height: size, borderRadius: 6, background: C.accent, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.bg, fontFamily: C.sans, fontWeight: 800, fontSize: size * 0.6 }}>V</div>
      <span style={{ fontFamily: C.sans, fontWeight: 700, fontSize: size * 0.82, color: C.text, letterSpacing: '-0.02em' }}>Vault</span>
    </div>
  );
}

/* ============================= ONBOARDING ============================== */
function Onboarding({ onComplete }) {
  const [step, setStep] = useState(1);
  const [p, setP] = useState(defaultProfile());
  const [goalsList, setGoalsList] = useState([]);
  const [debtsList, setDebtsList] = useState([]);
  const [holdingsList, setHoldingsList] = useState([]);
  const TOTAL = 7;

  const upEmp = (k, v) => setP((s) => ({ ...s, employment: { ...s.employment, [k]: v } }));
  const upContract = (k, v) => setP((s) => ({ ...s, contract: { ...s.contract, [k]: v } }));
  const upFixed = (k, v) => setP((s) => ({ ...s, fixedExpenses: { ...s.fixedExpenses, [k]: v } }));
  const upVar = (k, v) => setP((s) => ({ ...s, variableExpenses: { ...s.variableExpenses, [k]: v } }));
  const upSav = (k, v) => setP((s) => ({ ...s, savings: { ...s.savings, [k]: v } }));
  const upTax = (k, v) => setP((s) => ({ ...s, tax: { ...s.tax, [k]: v } }));
  const upInv = (k, v) => setP((s) => ({ ...s, investmentTarget: { ...s.investmentTarget, [k]: v } }));

  const liveMonthlyExpenses = useMemo(() => buildExpenseItems(p).reduce((s, i) => s + i.monthly, 0), [p]);
  const suggestedEF = Math.round(liveMonthlyExpenses * 3);

  const finish = () => {
    const finalProfile = { ...p, onboarded: true };
    if (!num(finalProfile.savings.emergencyFundTarget)) finalProfile.savings.emergencyFundTarget = suggestedEF;
    onComplete({ profile: finalProfile, goals: goalsList, debts: debtsList, investments: holdingsList });
  };

  const next = () => setStep((s) => Math.min(TOTAL, s + 1));
  const back = () => setStep((s) => Math.max(1, s - 1));

  const stepTitles = ['Employment Income', 'Contract / Freelance', 'Fixed Expenses', 'Variable & Lifestyle', 'Savings & Super', 'Debt', 'Investments'];

  const grid2 = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' };

  return (
    <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '48px 20px' }}>
      <div style={{ width: '100%', maxWidth: 660 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
          <Logo size={26} />
          <span style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textMuted }}>Step {step} of {TOTAL}</span>
        </div>

        {/* progress dots */}
        <div style={{ display: 'flex', gap: 7, marginBottom: 30 }}>
          {Array.from({ length: TOTAL }).map((_, i) => (
            <div key={i} style={{ flex: 1, height: 4, borderRadius: 99, background: i < step ? C.accent : C.cardAlt, transition: 'background .3s' }} />
          ))}
        </div>

        <Card pad={28} style={{ marginBottom: 18 }}>
          <div style={{ fontFamily: C.sans, fontWeight: 700, fontSize: 22, color: C.text, marginBottom: 4, letterSpacing: '-0.02em' }}>{stepTitles[step - 1]}</div>
          <div style={{ fontFamily: C.sans, fontSize: 13, color: C.textDim, marginBottom: 24 }}>Everything here is editable later in Settings.</div>

          {step === 1 && (
            <div>
              <div style={grid2}>
                <Field label="Job title"><TextInput value={p.employment.jobTitle} onChange={(v) => upEmp('jobTitle', v)} placeholder="e.g. Software Engineer" /></Field>
                <Field label="Employer name"><TextInput value={p.employment.employer} onChange={(v) => upEmp('employer', v)} placeholder="e.g. Acme Pty Ltd" /></Field>
              </div>
              <div style={grid2}>
                <Field label="Weekly gross salary" hint="Before tax"><MoneyInput value={p.employment.weeklyGross} onChange={(v) => upEmp('weeklyGross', v)} /></Field>
                <Field label="Pay cycle"><div style={{ ...inputBase, fontFamily: C.sans, color: C.textDim, display: 'flex', alignItems: 'center' }}>Weekly ✓</div></Field>
              </div>
              <Field label="Employer super contribution rate" hint="Super Guarantee is 11.5% for FY2024-25"><NumInput value={p.employment.superRate} onChange={(v) => upEmp('superRate', v)} suffix="%" /></Field>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderTop: `1px solid ${C.border}`, marginTop: 8 }}>
                <span style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text }}>Do you salary sacrifice extra super?</span>
                <Toggle on={p.employment.hasSalarySacrifice} onChange={(v) => upEmp('hasSalarySacrifice', v)} />
              </div>
              {p.employment.hasSalarySacrifice && <Field label="Salary sacrifice amount" suffix="(per week)"><MoneyInput value={p.employment.salarySacrifice} onChange={(v) => upEmp('salarySacrifice', v)} /></Field>}
            </div>
          )}

          {step === 2 && (
            <div>
              <Field label="Expected monthly contract income" hint="Can be $0 or variable — estimate your average"><MoneyInput value={p.contract.monthlyIncome} onChange={(v) => upContract('monthlyIncome', v)} /></Field>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}`, marginBottom: 16 }}>
                <div>
                  <div style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text }}>ABN registered?</div>
                  <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textMuted, marginTop: 2 }}>Affects GST & deduction logic</div>
                </div>
                <Toggle on={p.contract.abn} onChange={(v) => upContract('abn', v)} />
              </div>
              <Field label="Claimable expense categories" hint="Select all that apply to your contract work">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {CLAIMABLE_CATEGORIES.map((cat) => {
                    const on = p.contract.claimableCategories.includes(cat);
                    return (
                      <button key={cat} onClick={() => upContract('claimableCategories', on ? p.contract.claimableCategories.filter((c) => c !== cat) : [...p.contract.claimableCategories, cat])}
                        style={{ fontFamily: C.sans, fontSize: 12.5, padding: '7px 13px', borderRadius: 99, cursor: 'pointer', border: `1px solid ${on ? C.accent : C.border}`, background: on ? C.accentDim : 'transparent', color: on ? C.accent : C.textDim, fontWeight: 500, transition: 'all .15s' }}>
                        {on ? '✓ ' : ''}{cat}
                      </button>
                    );
                  })}
                </div>
              </Field>
            </div>
          )}

          {step === 3 && (
            <div style={grid2}>
              <Field label="Rent" suffix="(weekly)"><MoneyInput value={p.fixedExpenses.rent} onChange={(v) => upFixed('rent', v)} /></Field>
              <Field label="Electricity" suffix="(monthly)"><MoneyInput value={p.fixedExpenses.electricity} onChange={(v) => upFixed('electricity', v)} /></Field>
              <Field label="Water" suffix="(quarterly)"><MoneyInput value={p.fixedExpenses.water} onChange={(v) => upFixed('water', v)} /></Field>
              <Field label="Gas" suffix="(monthly, 0 if N/A)"><MoneyInput value={p.fixedExpenses.gas} onChange={(v) => upFixed('gas', v)} /></Field>
              <Field label="Internet" suffix="(monthly)"><MoneyInput value={p.fixedExpenses.internet} onChange={(v) => upFixed('internet', v)} /></Field>
              <Field label="Mobile phone" suffix="(monthly)"><MoneyInput value={p.fixedExpenses.mobile} onChange={(v) => upFixed('mobile', v)} /></Field>
              <Field label="Health insurance" suffix="(monthly, 0 if N/A)"><MoneyInput value={p.fixedExpenses.healthInsurance} onChange={(v) => upFixed('healthInsurance', v)} /></Field>
              <Field label="Car insurance" suffix="(annual)"><MoneyInput value={p.fixedExpenses.carInsurance} onChange={(v) => upFixed('carInsurance', v)} /></Field>
              <Field label="Home/contents insurance" suffix="(annual)"><MoneyInput value={p.fixedExpenses.homeInsurance} onChange={(v) => upFixed('homeInsurance', v)} /></Field>
              <Field label="Other insurance" suffix="(monthly)"><MoneyInput value={p.fixedExpenses.otherInsurance} onChange={(v) => upFixed('otherInsurance', v)} /></Field>
              <Field label="Vehicle registration" suffix="(annual)"><MoneyInput value={p.fixedExpenses.carRego} onChange={(v) => upFixed('carRego', v)} /></Field>
              <Field label="Fuel" suffix="(weekly)"><MoneyInput value={p.fixedExpenses.fuel} onChange={(v) => upFixed('fuel', v)} /></Field>
            </div>
          )}

          {step === 4 && (
            <div style={grid2}>
              <Field label="Groceries" suffix="(weekly)"><MoneyInput value={p.variableExpenses.groceries} onChange={(v) => upVar('groceries', v)} /></Field>
              <Field label="Eating out / takeaway" suffix="(weekly)"><MoneyInput value={p.variableExpenses.eatingOut} onChange={(v) => upVar('eatingOut', v)} /></Field>
              <Field label="Entertainment" suffix="(monthly)"><MoneyInput value={p.variableExpenses.entertainment} onChange={(v) => upVar('entertainment', v)} /></Field>
              <Field label="Clothing / personal care" suffix="(monthly)"><MoneyInput value={p.variableExpenses.clothing} onChange={(v) => upVar('clothing', v)} /></Field>
              <Field label="Gym / fitness" suffix="(monthly)"><MoneyInput value={p.variableExpenses.gym} onChange={(v) => upVar('gym', v)} /></Field>
              <Field label="Streaming services" suffix="(monthly)"><MoneyInput value={p.variableExpenses.streaming} onChange={(v) => upVar('streaming', v)} /></Field>
              <Field label="Upskilling / courses" suffix="(monthly)"><MoneyInput value={p.variableExpenses.upskilling} onChange={(v) => upVar('upskilling', v)} /></Field>
              <Field label="Fun money / misc" suffix="(monthly)"><MoneyInput value={p.variableExpenses.funMoney} onChange={(v) => upVar('funMoney', v)} /></Field>
              <Field label="Gifts / occasions" suffix="(annual)"><MoneyInput value={p.variableExpenses.gifts} onChange={(v) => upVar('gifts', v)} /></Field>
              <Field label="Travel / holidays" suffix="(annual target)"><MoneyInput value={p.variableExpenses.travel} onChange={(v) => upVar('travel', v)} /></Field>
            </div>
          )}

          {step === 5 && (
            <div>
              <div style={grid2}>
                <Field label="Current emergency fund balance"><MoneyInput value={p.savings.emergencyFundBalance} onChange={(v) => upSav('emergencyFundBalance', v)} /></Field>
                <Field label="Emergency fund target" hint={`Suggested: ${fmtAUD0(suggestedEF)} (3 months of expenses)`}><MoneyInput value={p.savings.emergencyFundTarget} onChange={(v) => upSav('emergencyFundTarget', v)} placeholder={String(suggestedEF)} /></Field>
              </div>
              <Field label="Current super balance"><MoneyInput value={p.savings.superBalance} onChange={(v) => upSav('superBalance', v)} /></Field>
              <Field label="Your age" hint="Used for super projection to age 60"><NumInput value={p.age} onChange={(v) => setP((s) => ({ ...s, age: v }))} suffix="yrs" /></Field>
              <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, marginTop: 6 }}>
                <div style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text, fontWeight: 600, marginBottom: 10 }}>Savings goals <span style={{ color: C.textMuted, fontWeight: 400 }}>(up to 5)</span></div>
                <GoalEditor goals={goalsList} setGoals={setGoalsList} max={5} />
              </div>
            </div>
          )}

          {step === 6 && (
            <div>
              <Field label="HECS/HELP debt balance" hint="0 if none — ATO income-contingent repayment is applied automatically"><MoneyInput value={p.tax.hecsBalance} onChange={(v) => upTax('hecsBalance', v)} /></Field>
              <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, marginTop: 6 }}>
                <div style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text, fontWeight: 600, marginBottom: 10 }}>Other debts <span style={{ color: C.textMuted, fontWeight: 400 }}>(credit card, car loan, etc.)</span></div>
                <DebtEditor debts={debtsList} setDebts={setDebtsList} />
              </div>
            </div>
          )}

          {step === 7 && (
            <div>
              <Field label="Monthly investment contribution target"><MoneyInput value={p.investmentTarget.monthlyContribution} onChange={(v) => upInv('monthlyContribution', v)} /></Field>
              <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, marginTop: 6 }}>
                <div style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text, fontWeight: 600, marginBottom: 10 }}>Holdings <span style={{ color: C.textMuted, fontWeight: 400 }}>(ETFs, shares, crypto — optional)</span></div>
                <HoldingEditor holdings={holdingsList} setHoldings={setHoldingsList} />
              </div>
            </div>
          )}
        </Card>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>{step > 1 && <Btn variant="ghost" onClick={back}>← Back</Btn>}</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {step >= 1 && step < TOTAL && <button onClick={finish} style={{ fontFamily: C.sans, fontSize: 13, color: C.textDim, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>Skip — fill in later</button>}
            {step < TOTAL ? <Btn onClick={next}>Continue →</Btn> : <Btn onClick={finish}>Finish setup ✓</Btn>}
          </div>
        </div>
        <div style={{ textAlign: 'center', marginTop: 22, fontFamily: C.sans, fontSize: 11.5, color: C.textMuted }}>
          This app provides general information only, not licensed financial advice.
        </div>
      </div>
    </div>
  );
}

/* Reusable editors used in onboarding + settings */
function GoalEditor({ goals, setGoals, max = 8 }) {
  const add = () => { if (goals.length >= max) return; setGoals([...goals, { id: 'g' + Date.now(), name: '', target: 0, current: 0, targetDate: '' }]); };
  const upd = (i, k, v) => setGoals(goals.map((g, idx) => idx === i ? { ...g, [k]: v } : g));
  const del = (i) => setGoals(goals.filter((_, idx) => idx !== i));
  return (
    <div>
      {goals.map((g, i) => (
        <div key={g.id || i} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1.1fr auto', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <TextInput value={g.name} onChange={(v) => upd(i, 'name', v)} placeholder="Goal name" />
          <MoneyInput value={g.target} onChange={(v) => upd(i, 'target', v)} placeholder="Target" />
          <MoneyInput value={g.current} onChange={(v) => upd(i, 'current', v)} placeholder="Saved" />
          <DateInput value={g.targetDate} onChange={(v) => upd(i, 'targetDate', v)} />
          <button onClick={() => del(i)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 18, padding: 4 }}>×</button>
        </div>
      ))}
      {goals.length < max && <Btn variant="ghost" size="sm" onClick={add}>+ Add goal</Btn>}
    </div>
  );
}

function DebtEditor({ debts, setDebts }) {
  const add = (preset) => setDebts([...debts, { id: 'd' + Date.now(), name: preset?.name || '', type: preset?.type || 'Other', balance: 0, rate: preset?.rate || 0, minPayment: 0, monthlyPayment: 0 }]);
  const upd = (i, k, v) => setDebts(debts.map((d, idx) => idx === i ? { ...d, [k]: v } : d));
  const del = (i) => setDebts(debts.filter((_, idx) => idx !== i));
  return (
    <div>
      {debts.map((d, i) => (
        <Card key={d.id || i} pad={14} style={{ marginBottom: 10, background: C.cardAlt }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 8, marginBottom: 8, alignItems: 'center' }}>
            <TextInput value={d.name} onChange={(v) => upd(i, 'name', v)} placeholder="Debt name" />
            <SelectInput value={d.type} onChange={(v) => upd(i, 'type', v)} options={['Credit card', 'Car loan', 'Personal loan', 'Other']} />
            <button onClick={() => del(i)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 18, padding: 4 }}>×</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8 }}>
            <Field label="Balance"><MoneyInput value={d.balance} onChange={(v) => upd(i, 'balance', v)} /></Field>
            <Field label="Rate"><NumInput value={d.rate} onChange={(v) => upd(i, 'rate', v)} suffix="%" /></Field>
            <Field label="Min pmt/mo"><MoneyInput value={d.minPayment} onChange={(v) => upd(i, 'minPayment', v)} /></Field>
            <Field label="Actual pmt/mo"><MoneyInput value={d.monthlyPayment} onChange={(v) => upd(i, 'monthlyPayment', v)} /></Field>
          </div>
        </Card>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Btn variant="ghost" size="sm" onClick={() => add({ name: 'Credit card', type: 'Credit card', rate: 19.99 })}>+ Credit card</Btn>
        <Btn variant="ghost" size="sm" onClick={() => add({ name: 'Car loan', type: 'Car loan', rate: 7.5 })}>+ Car loan</Btn>
        <Btn variant="ghost" size="sm" onClick={() => add({})}>+ Other debt</Btn>
      </div>
    </div>
  );
}

function HoldingEditor({ holdings, setHoldings }) {
  const add = () => setHoldings([...holdings, { id: 'h' + Date.now(), name: '', type: 'ETF', units: 0, buyPrice: 0, curPrice: 0, purchaseDate: '', notes: '' }]);
  const upd = (i, k, v) => setHoldings(holdings.map((h, idx) => idx === i ? { ...h, [k]: v } : h));
  const del = (i) => setHoldings(holdings.filter((_, idx) => idx !== i));
  return (
    <div>
      {holdings.map((h, i) => (
        <Card key={h.id || i} pad={14} style={{ marginBottom: 10, background: C.cardAlt }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 8, marginBottom: 8, alignItems: 'center' }}>
            <TextInput value={h.name} onChange={(v) => upd(i, 'name', v)} placeholder="e.g. VAS, BTC" />
            <SelectInput value={h.type} onChange={(v) => upd(i, 'type', v)} options={['ETF', 'Share', 'Crypto', 'Other']} />
            <button onClick={() => del(i)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 18, padding: 4 }}>×</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1.1fr', gap: 8 }}>
            <Field label="Units"><NumInput value={h.units} onChange={(v) => upd(i, 'units', v)} /></Field>
            <Field label="Buy price"><MoneyInput value={h.buyPrice} onChange={(v) => upd(i, 'buyPrice', v)} /></Field>
            <Field label="Current price"><MoneyInput value={h.curPrice} onChange={(v) => upd(i, 'curPrice', v)} /></Field>
            <Field label="Purchased"><DateInput value={h.purchaseDate} onChange={(v) => upd(i, 'purchaseDate', v)} /></Field>
          </div>
        </Card>
      ))}
      <Btn variant="ghost" size="sm" onClick={add}>+ Add holding</Btn>
    </div>
  );
}

/* Weekly/Monthly/Annual cadence toggle */
function ViewToggle({ view, setView }) {
  const opts = [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['annual', 'Annual']];
  return (
    <div style={{ display: 'inline-flex', background: C.bgDeep, border: `1px solid ${C.border}`, borderRadius: 8, padding: 3 }}>
      {opts.map(([k, label]) => (
        <button key={k} onClick={() => setView(k)} style={{ fontFamily: C.sans, fontSize: 12.5, fontWeight: 500, padding: '6px 13px', borderRadius: 6, border: 'none', cursor: 'pointer', background: view === k ? C.accent : 'transparent', color: view === k ? C.bg : C.textDim, transition: 'all .15s' }}>{label}</button>
      ))}
    </div>
  );
}
const cadenceMult = (view) => view === 'weekly' ? 1 : view === 'monthly' ? WEEKS_PER_YEAR / MONTHS_PER_YEAR : WEEKS_PER_YEAR;
const cadenceLabel = (view) => view === 'weekly' ? '/wk' : view === 'monthly' ? '/mo' : '/yr';

function aiUserMessage(snapshot, instruction) {
  return `Here is my current financial snapshot:\n\n\`\`\`json\n${JSON.stringify(snapshot, null, 2)}\n\`\`\`\n\n${instruction}`;
}

/* =============================== DASHBOARD ============================== */
function DashboardTab({ F, profile, aiSummary, setAiSummary }) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const generate = async () => {
    setErr(''); setLoading(true);
    try {
      const snapshot = buildSnapshot(F, profile);
      const instruction = 'Write my weekly money summary. Start with ONE punchy status line under 18 words. Then a blank line. Then 3-4 sentences covering: how this week tracked vs budget, the biggest overspend category if any, progress toward my savings goals, and exactly ONE specific action to take this week. Be direct and specific with dollar figures.';
      const text = await callAnthropic(profile.apiKey, [{ role: 'user', content: aiUserMessage(snapshot, instruction) }], ADVISOR_SYSTEM_PROMPT, 600);
      setAiSummary({ text, at: new Date().toISOString() });
    } catch (e) { setErr(friendlyApiError(e)); }
    finally { setLoading(false); }
  };

  const donutData = Object.entries(F.expenses.sectionMonthly).filter(([, v]) => v > 0).map(([name, value]) => ({ name, value: Math.round(value) }));
  const donutTotal = donutData.reduce((s, d) => s + d.value, 0);

  const surplus = F.pulse.weeklySurplus;
  const pulseLine = aiSummary?.text ? aiSummary.text.split('\n').find((l) => l.trim()) : null;

  const monthlyIncome = F.income.grossAssessable / MONTHS_PER_YEAR;
  const monthlyExp = F.expenses.monthlyExpenses;
  const netPosition = F.income.monthlyNet - monthlyExp;

  return (
    <div>
      {/* Weekly Pulse */}
      <Card style={{ marginBottom: 18, background: `linear-gradient(135deg, ${C.card} 0%, ${C.cardAlt} 100%)`, borderColor: surplus >= 0 ? 'rgba(0,255,136,0.2)' : 'rgba(255,77,77,0.2)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 20 }}>
          <div>
            <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600 }}>Weekly Pulse · {F.fyLabel}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 8 }}>
              <span style={{ fontFamily: C.mono, fontSize: 40, fontWeight: 600, color: surplus >= 0 ? C.accent : C.red, letterSpacing: '-0.02em' }}>{fmtSigned(surplus)}</span>
              <span style={{ fontFamily: C.sans, fontSize: 14, color: C.textDim }}>{surplus >= 0 ? 'surplus' : 'deficit'} this week</span>
            </div>
            <div style={{ marginTop: 12, minHeight: 20 }}>
              {pulseLine ? <div style={{ fontFamily: C.sans, fontSize: 14, color: C.text, maxWidth: 560 }}>{pulseLine}</div>
                : <div style={{ fontFamily: C.sans, fontSize: 13, color: C.textMuted }}>Generate this week's summary below for an AI status line.</div>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 28 }}>
            <div>
              <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 4 }}>Income</div>
              <div style={{ fontFamily: C.mono, fontSize: 20, fontWeight: 600, color: C.text }}>{fmtAUD0(F.pulse.thisWeekIncome)}</div>
            </div>
            <div>
              <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 4 }}>Spending</div>
              <div style={{ fontFamily: C.mono, fontSize: 20, fontWeight: 600, color: F.pulse.thisWeekSpend > F.pulse.weeklyBudget ? C.red : C.text }}>{fmtAUD0(F.pulse.thisWeekSpend)}</div>
              <div style={{ fontFamily: C.sans, fontSize: 11, color: C.textMuted, marginTop: 2 }}>budget {fmtAUD0(F.pulse.weeklyBudget)}</div>
            </div>
          </div>
        </div>
      </Card>

      {/* Monthly overview cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 18 }}>
        <StatCard label="Income (month)" value={fmtAUD0(monthlyIncome)} sub="gross, assessable" tone="pos" />
        <StatCard label="Expenses (month)" value={fmtAUD0(monthlyExp)} sub="all categories" />
        <StatCard label="Net position" value={fmtSigned(netPosition)} sub="after tax & expenses" tone={netPosition >= 0 ? 'pos' : 'neg'} />
        <StatCard label="Savings rate" value={fmtPct(F.savings.savingsRate)} sub={`target ${fmtPct(F.savings.targetSavingsRate)}`} tone={F.savings.savingsRate >= F.savings.targetSavingsRate ? 'pos' : 'amber'} />
      </div>

      {/* Charts */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 14, marginBottom: 18 }}>
        <Card>
          <SectionTitle sub="Current month by category">Spending Breakdown</SectionTitle>
          {donutData.length === 0 ? <EmptyState title="No expenses yet" /> : (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={donutData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={62} outerRadius={98} paddingAngle={2} stroke="none">
                  {donutData.map((e, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<ChartTooltip formatter={(v) => `${fmtAUD0(v)} · ${((v / donutTotal) * 100).toFixed(1)}%`} />} />
                <Legend wrapperStyle={{ fontFamily: C.sans, fontSize: 11.5 }} formatter={(v) => <span style={{ color: C.textDim }}>{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </Card>
        <Card>
          <SectionTitle sub="Net income vs spending, last 8 weeks">Income vs Expense</SectionTitle>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={F.pulse.eightWeeks} barGap={4}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
              <XAxis dataKey="week" tick={{ fill: C.textMuted, fontFamily: C.mono, fontSize: 11 }} axisLine={{ stroke: C.border }} tickLine={false} />
              <YAxis tick={{ fill: C.textMuted, fontFamily: C.mono, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v}`} />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
              <Legend wrapperStyle={{ fontFamily: C.sans, fontSize: 11.5 }} formatter={(v) => <span style={{ color: C.textDim, textTransform: 'capitalize' }}>{v}</span>} />
              <Bar dataKey="income" fill={C.accent} radius={[3, 3, 0, 0]} maxBarSize={22} />
              <Bar dataKey="expense" fill={C.chartGrey} radius={[3, 3, 0, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* AI Weekly Commentary */}
      <Card>
        <SectionTitle sub={aiSummary?.at ? `Generated ${fmtDate(aiSummary.at)}` : 'AI-powered weekly review'} right={<Btn onClick={generate} disabled={loading}>{loading ? <><Spinner /> Generating…</> : '✦ Generate This Week\'s Summary'}</Btn>}>
          AI Weekly Commentary
        </SectionTitle>
        {err && <div style={{ background: C.redDim, color: C.red, fontFamily: C.sans, fontSize: 13, padding: '10px 14px', borderRadius: 8, marginBottom: 12 }}>{err}</div>}
        {aiSummary?.text ? (
          <div style={{ fontFamily: C.sans, fontSize: 14, lineHeight: 1.6, color: C.text, whiteSpace: 'pre-wrap' }}>{aiSummary.text}</div>
        ) : !err && (
          <EmptyState icon="✦" title="No summary yet" >Click generate for an honest read on how your week is tracking and one specific action to take.</EmptyState>
        )}
      </Card>
    </div>
  );
}

/* ================================ INCOME =============================== */
function IncomeTab({ F, profile, incomeStreams, setIncomeStreams, saveProfile }) {
  const [view, setView] = useState(profile.preferences?.defaultView || 'monthly');
  const m = cadenceMult(view);
  const lbl = cadenceLabel(view);

  const grossPAYG = F.income.weeklyGrossPAYG * m;
  const netPAYG = F.income.weeklyNetPAYG * m;
  const superC = F.income.weeklySuper * m;
  const contractInc = (F.income.contractAnnual / WEEKS_PER_YEAR) * m;
  const contractSetAside = F.income.weeklyContractSetAside * m;
  const contractNet = (F.income.netContractAnnual / WEEKS_PER_YEAR) * m;

  const addStream = () => setIncomeStreams([...incomeStreams, { id: 's' + Date.now(), name: '', amount: 0, period: 'monthly', active: true }]);
  const updStream = (i, k, v) => setIncomeStreams(incomeStreams.map((s, idx) => idx === i ? { ...s, [k]: v } : s));
  const delStream = (i) => setIncomeStreams(incomeStreams.filter((_, idx) => idx !== i));

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 18, color: C.text }}>Income Streams</div>
        <ViewToggle view={view} setView={setView} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
        {/* PAYG */}
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div>
              <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 15, color: C.text }}>{profile.employment.jobTitle || 'Employment (PAYG)'}</div>
              {profile.employment.employer && <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textMuted, marginTop: 2 }}>{profile.employment.employer}</div>}
            </div>
            <Pill tone="pos">Active</Pill>
          </div>
          <Row label={`Gross ${lbl}`} value={fmtAUD(grossPAYG)} />
          <Row label={`Est. net ${lbl}`} value={fmtAUD(netPAYG)} tone="pos" />
          <Row label={`Super contribution ${lbl}`} value={fmtAUD(superC)} sub={`${F.income.superRate}% SG`} />
          {F.income.salSacAnnual > 0 && <Row label={`Salary sacrifice ${lbl}`} value={fmtAUD(F.income.salSacWeekly * m)} />}
        </Card>

        {/* Contract */}
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 15, color: C.text }}>Contract / Freelance</div>
            <Pill tone={F.income.contractAnnual > 0 ? 'blue' : 'neutral'}>{profile.contract.abn ? 'ABN' : 'No ABN'}</Pill>
          </div>
          {F.income.contractAnnual > 0 ? (
            <>
              <Row label={`Gross ${lbl}`} value={fmtAUD(contractInc)} />
              <Row label={`Tax to set aside ${lbl}`} value={fmtAUD(contractSetAside)} tone="amber" sub="sinking fund" />
              <Row label={`Net ${lbl}`} value={fmtAUD(contractNet)} tone="pos" />
            </>
          ) : <EmptyState title="No contract income" >Add it in Settings if your situation changes.</EmptyState>}
        </Card>
      </div>

      {/* Annual summary */}
      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Annual Summary</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14 }}>
          <MiniStat label="Annual gross" value={fmtAUD0(F.income.grossAssessable)} />
          <MiniStat label="Annual net (est.)" value={fmtAUD0(F.income.annualNet)} tone="pos" />
          <MiniStat label="Effective tax rate" value={fmtPct(F.income.effectiveTaxRate)} tone="amber" />
          <MiniStat label="Super (year)" value={fmtAUD0(F.income.sgcAnnual)} />
        </div>
      </Card>

      {/* Additional income streams */}
      <Card>
        <SectionTitle sub="Interest, dividends, side income, etc." right={<Btn variant="ghost" size="sm" onClick={addStream}>+ Add income stream</Btn>}>Other Income Streams</SectionTitle>
        {incomeStreams.length === 0 ? <EmptyState title="No additional streams" /> : (
          <div>
            {incomeStreams.map((s, i) => (
              <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1.1fr auto auto', gap: 10, alignItems: 'center', padding: '10px 0', borderBottom: i < incomeStreams.length - 1 ? `1px solid ${C.border}` : 'none' }}>
                <TextInput value={s.name} onChange={(v) => updStream(i, 'name', v)} placeholder="e.g. Savings interest" />
                <MoneyInput value={s.amount} onChange={(v) => updStream(i, 'amount', v)} />
                <SelectInput value={s.period} onChange={(v) => updStream(i, 'period', v)} options={[{ value: 'weekly', label: 'Weekly' }, { value: 'fortnightly', label: 'Fortnightly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'annual', label: 'Annual' }]} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Toggle size="sm" on={s.active !== false} onChange={(v) => updStream(i, 'active', v)} /></div>
                <button onClick={() => delStream(i)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 18 }}>×</button>
              </div>
            ))}
            <div style={{ marginTop: 12, fontFamily: C.sans, fontSize: 12.5, color: C.textDim }}>Active streams add <span style={{ fontFamily: C.mono, color: C.accent }}>{fmtAUD0(F.income.otherIncomeAnnual)}</span>/yr to assessable income.</div>
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({ label, value, sub, tone = 'neutral' }) {
  const color = tone === 'pos' ? C.accent : tone === 'neg' ? C.red : tone === 'amber' ? C.amber : C.text;
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderBottom: `1px solid ${C.border}` }}>
      <span style={{ fontFamily: C.sans, fontSize: 13, color: C.textDim }}>{label}{sub && <span style={{ color: C.textMuted, fontSize: 11.5 }}> · {sub}</span>}</span>
      <span style={{ fontFamily: C.mono, fontSize: 14.5, fontWeight: 600, color }}>{value}</span>
    </div>
  );
}
function MiniStat({ label, value, tone = 'neutral' }) {
  const color = tone === 'pos' ? C.accent : tone === 'neg' ? C.red : tone === 'amber' ? C.amber : C.text;
  return (
    <div>
      <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 5 }}>{label}</div>
      <div style={{ fontFamily: C.mono, fontSize: 19, fontWeight: 600, color }}>{value}</div>
    </div>
  );
}

function budgetTone(actual, budget) {
  if (actual == null) return null;
  if (actual > budget) return 'neg';
  if (actual >= budget * 0.9) return 'amber';
  return 'pos';
}

/* =============================== EXPENSES ============================== */
function ExpensesTab({ F, profile, weeklyLogs, setWeeklyLogs, sinkingFunds, setSinkingFunds, toast }) {
  const thisWeek = F.pulse.thisWeekKey;
  const [draft, setDraft] = useState(() => ({ ...(weeklyLogs[thisWeek] || {}) }));
  const [open, setOpen] = useState({ Housing: true, Transport: false, Food: false, Lifestyle: false, Growth: false, Giving: false, Misc: false });

  const items = F.expenses.items;
  const saveLog = () => {
    const cleaned = {};
    Object.entries(draft).forEach(([k, v]) => { if (num(v) > 0) cleaned[k] = num(v); });
    setWeeklyLogs({ ...weeklyLogs, [thisWeek]: cleaned });
    toast('Week logged ✓', 'pos');
  };
  const draftTotal = items.reduce((s, i) => s + num(draft[i.key]), 0);
  const loggedThisWeek = weeklyLogs[thisWeek] || null;

  return (
    <div>
      {/* Quick log panel */}
      <Card style={{ marginBottom: 16, borderColor: 'rgba(0,255,136,0.18)' }}>
        <SectionTitle sub={`Week ${thisWeek} · enter what you actually spent`} right={<div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span style={{ fontFamily: C.mono, fontSize: 14, color: draftTotal > F.expenses.weeklyExpenses ? C.red : C.accent }}>{fmtAUD(draftTotal)}</span><Btn size="sm" onClick={saveLog}>Save week</Btn></div>}>Log This Week's Spending</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '10px 14px' }}>
          {items.map((it) => (
            <div key={it.key}>
              <div style={{ fontFamily: C.sans, fontSize: 11, color: C.textMuted, marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label} <span style={{ color: C.textDim }}>· {fmtAUD0(it.weekly)}</span></div>
              <MoneyInput value={draft[it.key] || 0} onChange={(v) => setDraft((d) => ({ ...d, [it.key]: v }))} placeholder={String(Math.round(it.weekly))} style={{ padding: '7px 9px', paddingLeft: 22, fontSize: 13 }} />
            </div>
          ))}
        </div>
      </Card>

      {/* Collapsible sections */}
      {SECTION_ORDER.map((section) => {
        const secItems = F.expenses.bySection[section] || [];
        if (secItems.length === 0) return null;
        const secMonthly = F.expenses.sectionMonthly[section];
        const isOpen = open[section];
        return (
          <Card key={section} style={{ marginBottom: 12 }} pad={0}>
            <div onClick={() => setOpen((o) => ({ ...o, [section]: !o[section] }))} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ color: C.textDim, fontSize: 12, transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .2s' }}>▶</span>
                <span style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 15, color: C.text }}>{section}</span>
                <Pill>{secItems.length}</Pill>
              </div>
              <span style={{ fontFamily: C.mono, fontSize: 15, fontWeight: 600, color: C.text }}>{fmtAUD0(secMonthly)}<span style={{ fontSize: 11, color: C.textMuted }}>/mo</span></span>
            </div>
            {isOpen && (
              <div style={{ padding: '0 20px 16px', overflow: 'hidden' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1.1fr', gap: 8, padding: '8px 0', borderBottom: `1px solid ${C.border}`, fontFamily: C.sans, fontSize: 11, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <span>Category</span><span style={{ textAlign: 'right' }}>Weekly</span><span style={{ textAlign: 'right' }}>Monthly</span><span style={{ textAlign: 'right' }}>Annual</span><span style={{ textAlign: 'right' }}>This week</span>
                </div>
                {secItems.map((it) => {
                  const actual = loggedThisWeek ? (loggedThisWeek[it.key] != null ? num(loggedThisWeek[it.key]) : null) : null;
                  const tone = budgetTone(actual, it.weekly);
                  return (
                    <div key={it.key} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1.1fr', gap: 8, padding: '10px 0', borderBottom: `1px solid ${C.border}`, alignItems: 'center' }}>
                      <span style={{ fontFamily: C.sans, fontSize: 13, color: C.text, display: 'flex', alignItems: 'center', gap: 7 }}>{it.label}{it.sinking && <Pill tone="blue">sinking</Pill>}</span>
                      <span style={{ fontFamily: C.mono, fontSize: 13, color: C.textDim, textAlign: 'right' }}>{fmtAUD(it.weekly)}</span>
                      <span style={{ fontFamily: C.mono, fontSize: 13, color: C.text, textAlign: 'right' }}>{fmtAUD(it.monthly)}</span>
                      <span style={{ fontFamily: C.mono, fontSize: 13, color: C.textDim, textAlign: 'right' }}>{fmtAUD0(it.annual)}</span>
                      <span style={{ textAlign: 'right' }}>{actual == null ? <span style={{ fontFamily: C.mono, fontSize: 13, color: C.textMuted }}>—</span> : <span style={{ fontFamily: C.mono, fontSize: 13, fontWeight: 600, color: tone === 'neg' ? C.red : tone === 'amber' ? C.amber : C.accent }}>{fmtAUD(actual)}</span>}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        );
      })}

      {/* Sinking funds */}
      <Card style={{ marginTop: 16 }}>
        <SectionTitle sub="Irregular annual expenses, smoothed into monthly contributions">Sinking Funds</SectionTitle>
        {F.sinking.length === 0 ? <EmptyState title="No irregular expenses configured" /> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
            {F.sinking.map((sf) => {
              const balance = num(sinkingFunds[sf.key]);
              const progress = sf.annualAmount > 0 ? Math.min(100, (balance / sf.annualAmount) * 100) : 0;
              const short = balance < sf.annualAmount;
              return (
                <Card key={sf.key} pad={16} style={{ background: C.cardAlt }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontFamily: C.sans, fontSize: 13.5, fontWeight: 600, color: C.text }}>{sf.label}</span>
                    <Pill tone={short ? 'amber' : 'pos'}>{sf.due}</Pill>
                  </div>
                  <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 6 }}>Contribute {fmtAUD(sf.monthlyContribution)}/mo · target {fmtAUD0(sf.annualAmount)}</div>
                  <div style={{ marginBottom: 8 }}><ProgressBar pct={progress} tone={short ? 'amber' : 'pos'} /></div>
                  <Field label="Current balance"><MoneyInput value={balance} onChange={(v) => setSinkingFunds({ ...sinkingFunds, [sf.key]: v })} style={{ padding: '7px 9px', paddingLeft: 22, fontSize: 13 }} /></Field>
                  {short && balance < sf.annualAmount * 0.5 && <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.amber, marginTop: 2 }}>⚠ Below 50% — top up before it's due.</div>}
                </Card>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

function marginalRate(ti) {
  if (ti <= 18200) return 0;
  if (ti <= 45000) return 0.19;
  if (ti <= 120000) return 0.325;
  if (ti <= 180000) return 0.37;
  return 0.45;
}

/* ============================== TAX & SUPER ============================ */
function TaxSuperTab({ F, profile, saveProfile }) {
  const T = F.tax, S = F.super;
  const [extraSS, setExtraSS] = useState(0);

  const margRate = marginalRate(T.taxableTotal) + 0.02; // include Medicare
  const deductionSaving = T.deductionsAnnual * marginalRate(T.taxableTotal + T.deductionsAnnual);
  const concessionalPct = Math.min(100, (S.concessional / 30000) * 100);
  const capWarn = S.concessional > 27000;

  const extraSSAnnual = num(extraSS) * 52;
  const ssTaxSaving = extraSSAnnual * (margRate - 0.15);
  const ssSuperImpact = futureValue(0, extraSSAnnual * 0.85, S.growthRate, S.yearsTo60);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, alignItems: 'start' }}>
      {/* TAX PANEL */}
      <div>
        <Card style={{ marginBottom: 14 }}>
          <SectionTitle sub={`${F.fyLabel} estimate · not financial advice`}>Tax</SectionTitle>
          <Row label="FY taxable income (est.)" value={fmtAUD(T.taxableTotal)} />
          <Row label="Income tax" value={fmtAUD(T.bdTotal.incomeTaxAfterOffset)} sub={`incl. LITO −${fmtAUD0(T.bdTotal.offset)}`} />
          <Row label="Medicare levy (2%)" value={fmtAUD(T.bdTotal.medicare)} />
          {T.bdTotal.hecs > 0 && <Row label={`HECS repayment (${fmtPct(T.hecsRateApplied * 100)})`} value={fmtAUD(T.bdTotal.hecs)} tone="amber" />}
          <Row label="Estimated total tax" value={fmtAUD(T.estimatedLiability)} tone="neg" />
          <Row label="Tax withheld YTD (PAYG)" value={fmtAUD(T.taxWithheldYTD)} sub={`${F.weeksElapsed} wks elapsed`} />
          <div style={{ marginTop: 14, padding: 16, background: T.refundOrOwing >= 0 ? C.accentDim : C.redDim, borderRadius: 10, textAlign: 'center' }}>
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginBottom: 4 }}>Projected {T.refundOrOwing >= 0 ? 'refund' : 'amount owing'}</div>
            <div style={{ fontFamily: C.mono, fontSize: 28, fontWeight: 600, color: T.refundOrOwing >= 0 ? C.accent : C.red }}>{fmtSigned(T.refundOrOwing)}</div>
          </div>
        </Card>

        {/* Deductions tracker */}
        <Card style={{ marginBottom: 14 }}>
          <SectionTitle sub="Claimable contract expenses">Deductions Tracker</SectionTitle>
          {profile.contract.claimableCategories.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 14 }}>
              {profile.contract.claimableCategories.map((c) => <Pill key={c} tone="blue">{c}</Pill>)}
            </div>
          ) : <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textMuted, marginBottom: 12 }}>No claimable categories selected (set in Settings).</div>}
          <Field label="Total deductions claimed this FY"><MoneyInput value={profile.tax.deductionsClaimed} onChange={(v) => saveProfile({ ...profile, tax: { ...profile.tax, deductionsClaimed: v } })} /></Field>
          <Row label="Estimated tax saved" value={fmtAUD(deductionSaving)} tone="pos" sub={`@ ${fmtPct(marginalRate(T.taxableTotal + T.deductionsAnnual) * 100)} marginal`} />
        </Card>

        {/* Contract tax sinking fund */}
        {F.income.contractAnnual > 0 && (
          <Card style={{ marginBottom: 14 }}>
            <SectionTitle sub="Set aside tax on untaxed contract income">Contract Tax Fund</SectionTitle>
            <Row label="Recommended weekly set-aside" value={fmtAUD(F.income.weeklyContractSetAside)} tone="amber" />
            <Row label="Annual contract tax (est.)" value={fmtAUD(F.income.contractTaxAnnual)} />
            <Field label="Current sinking fund balance" hint="Top this up each week"><MoneyInput value={profile.tax.contractSinkingFund} onChange={(v) => saveProfile({ ...profile, tax: { ...profile.tax, contractSinkingFund: v } })} /></Field>
            <ProgressBar pct={F.income.contractTaxAnnual > 0 ? (num(profile.tax.contractSinkingFund) / F.income.contractTaxAnnual) * 100 : 0} tone="amber" />
          </Card>
        )}

        {/* HECS */}
        {T.hecsBalance > 0 && (
          <Card style={{ marginBottom: 14 }}>
            <SectionTitle sub="ATO income-contingent repayment">HECS / HELP</SectionTitle>
            <Row label="Current balance" value={fmtAUD(T.hecsBalance)} />
            <Row label="Repayment income" value={fmtAUD(T.taxableTotal)} />
            <Row label={`Repayment rate`} value={fmtPct(T.hecsRateApplied * 100)} />
            <Row label="Annual repayment (est.)" value={fmtAUD(T.hecsAnnualRepay)} tone="amber" />
            <Row label="Projected payoff" value={Number.isFinite(T.hecsPayoffYears) ? `${T.hecsPayoffYears.toFixed(1)} yrs` : '—'} sub={Number.isFinite(T.hecsPayoffYears) ? fmtDate(dateAfterMonths(T.hecsPayoffYears * 12)) : 'increase income'} />
          </Card>
        )}

        {/* GST */}
        {T.gstRegistered && (
          <Card>
            <SectionTitle sub="ABN registered · turnover > $75k">GST / BAS</SectionTitle>
            <Row label="GST collected (annual est.)" value={fmtAUD(T.gstCollected)} />
            <Row label="GST credits (annual est.)" value={fmtAUD(T.gstCredits)} tone="pos" />
            <Row label="Net annual GST" value={fmtAUD(T.gstNetAnnual)} tone="neg" />
            <Row label="Estimated quarterly BAS" value={fmtAUD(T.gstQuarterly)} tone="amber" />
            <Row label="Next BAS due" value={fmtDate(T.nextBAS)} />
          </Card>
        )}
      </div>

      {/* SUPER PANEL */}
      <div>
        <Card style={{ marginBottom: 14 }}>
          <SectionTitle sub="Superannuation tracking">Super</SectionTitle>
          <Row label="Current balance" value={fmtAUD(S.superBalance)} />
          <Row label="Employer contributions YTD" value={fmtAUD(S.sgcAnnual * F.weeksElapsed / 52)} sub={`${F.income.superRate}% SG`} />
          <Row label="Salary sacrifice YTD" value={fmtAUD(S.salSacAnnual * F.weeksElapsed / 52)} />
          <div style={{ marginTop: 16, marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim }}>Concessional contributions</span>
            <span style={{ fontFamily: C.mono, fontSize: 13, color: capWarn ? C.amber : C.text }}>{fmtAUD0(S.concessional)} / {fmtAUD0(30000)}</span>
          </div>
          <ProgressBar pct={concessionalPct} tone={capWarn ? 'amber' : 'pos'} />
          {capWarn && <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.amber, marginTop: 6 }}>⚠ Approaching the $30,000 concessional cap — {fmtAUD0(S.capRemaining)} remaining.</div>}
        </Card>

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle sub="Compound growth to age 60">Projection</SectionTitle>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <span style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim }}>Growth rate</span>
            <div style={{ width: 120 }}><NumInput value={S.growthRate} onChange={(v) => saveProfile({ ...profile, superSettings: { ...profile.superSettings, growthRate: v } })} suffix="% p.a." /></div>
          </div>
          <div style={{ padding: 18, background: C.accentDim, borderRadius: 10, textAlign: 'center', marginBottom: 12 }}>
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginBottom: 4 }}>Projected balance at 60 ({S.yearsTo60} yrs)</div>
            <div style={{ fontFamily: C.mono, fontSize: 30, fontWeight: 600, color: C.accent }}>{fmtAUD0(S.projectedSuper60)}</div>
          </div>
          <Row label="Weekly contribution" value={fmtAUD(S.concessional / 52)} />
          <Row label="Monthly contribution" value={fmtAUD(S.concessional / 12)} />
          <Row label="Annual contribution" value={fmtAUD(S.concessional)} />
        </Card>

        <Card>
          <SectionTitle sub="Model extra salary sacrifice">What-If: Salary Sacrifice</SectionTitle>
          <Field label="Extra salary sacrifice per week"><MoneyInput value={extraSS} onChange={setExtraSS} /></Field>
          {extraSSAnnual > 0 ? (
            <>
              <Row label="Annual extra into super" value={fmtAUD(extraSSAnnual)} />
              <Row label="Estimated annual tax saving" value={fmtAUD(ssTaxSaving)} tone="pos" sub={`@ ${fmtPct(margRate * 100)} vs 15%`} />
              <Row label="Added to super by 60" value={fmtAUD0(ssSuperImpact)} tone="pos" />
              {S.concessional + extraSSAnnual > 30000 && <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.amber, marginTop: 8 }}>⚠ This would exceed the $30k concessional cap by {fmtAUD0(S.concessional + extraSSAnnual - 30000)}.</div>}
            </>
          ) : <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textMuted }}>Enter an amount to see the tax saving and super impact.</div>}
        </Card>
      </div>
    </div>
  );
}

/* ============================ SAVINGS & GOALS ========================= */
function SavingsTab({ F, profile, goals, setGoals, weeklyLogs, saveProfile }) {
  const sv = F.savings;
  const statusTone = sv.efStatus === 'Funded' ? 'pos' : sv.efStatus === 'Building' ? 'amber' : 'neg';
  const efShortfall = Math.max(0, sv.efTarget - sv.efBalance);
  let efWeekly = 0;
  if (profile.savings.emergencyTargetDate) {
    const wks = Math.max(1, Math.ceil((new Date(profile.savings.emergencyTargetDate) - new Date()) / (7 * 864e5)));
    efWeekly = efShortfall / wks;
  }

  // 6-month savings-rate history from logged weeks
  const history = useMemo(() => {
    const buckets = {};
    for (let w = 0; w < 26; w++) {
      const d = new Date(); d.setDate(d.getDate() - w * 7);
      const mk = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
      const wk = isoWeekKey(d);
      const log = weeklyLogs[wk];
      const spend = log ? Object.values(log).reduce((a, b) => a + num(b), 0) : F.expenses.weeklyExpenses;
      if (!buckets[mk]) buckets[mk] = { label: d.toLocaleString('en-AU', { month: 'short' }), spend: 0, order: d.getFullYear() * 12 + d.getMonth() };
      buckets[mk].spend += spend;
    }
    return Object.values(buckets).sort((a, b) => a.order - b.order).slice(-6).map((b) => ({
      label: b.label,
      rate: F.income.monthlyNet > 0 ? Math.max(-50, Math.round(((F.income.monthlyNet - b.spend) / F.income.monthlyNet) * 1000) / 10) : 0,
    }));
  }, [weeklyLogs, F.income.monthlyNet, F.expenses.weeklyExpenses]);

  return (
    <div>
      {/* Emergency fund */}
      <Card style={{ marginBottom: 16 }}>
        <SectionTitle right={<Pill tone={statusTone}>{sv.efStatus}</Pill>}>Emergency Fund</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 24, alignItems: 'center' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
              <span style={{ fontFamily: C.mono, fontSize: 30, fontWeight: 600, color: C.text }}>{fmtAUD0(sv.efBalance)}</span>
              <span style={{ fontFamily: C.sans, fontSize: 13, color: C.textDim }}>of {fmtAUD0(sv.efTarget)} target</span>
            </div>
            <ProgressBar pct={sv.efProgress} tone={statusTone} height={10} />
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginTop: 8 }}>{fmtPct(sv.efProgress)} funded · target is 3 months of expenses ({fmtAUD0(sv.monthlyExpenses)}/mo)</div>
          </div>
          <div>
            <Field label="Current balance"><MoneyInput value={profile.savings.emergencyFundBalance} onChange={(v) => saveProfile({ ...profile, savings: { ...profile.savings, emergencyFundBalance: v } })} /></Field>
            <Field label="Target date" hint={efWeekly > 0 ? `Save ${fmtAUD(efWeekly)}/wk to hit target` : 'Set a date for a weekly target'}><DateInput value={profile.savings.emergencyTargetDate} onChange={(v) => saveProfile({ ...profile, savings: { ...profile.savings, emergencyTargetDate: v } })} /></Field>
          </div>
        </div>
      </Card>

      {/* Goals */}
      <Card style={{ marginBottom: 16 }}>
        <SectionTitle sub="Up to 8 named goals">Savings Goals</SectionTitle>
        {sv.goals.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12, marginBottom: 18 }}>
            {sv.goals.map((g) => (
              <Card key={g.id} pad={16} style={{ background: C.cardAlt }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                  <span style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 14, color: C.text }}>{g.name || 'Unnamed goal'}</span>
                  <span style={{ fontFamily: C.mono, fontSize: 13, color: C.textDim }}>{fmtAUD0(g.current)} / {fmtAUD0(g.target)}</span>
                </div>
                <ProgressBar pct={g.pct} tone="blue" />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontFamily: C.sans, fontSize: 11.5, color: C.textDim }}>
                  <span>{fmtPct(g.pct)} · {g.targetDate ? fmtDate(g.targetDate) : 'no date'}</span>
                  <span style={{ color: C.accent, fontFamily: C.mono }}>{fmtAUD(g.weeklyNeeded)}/wk</span>
                </div>
              </Card>
            ))}
          </div>
        )}
        <div style={{ borderTop: sv.goals.length ? `1px solid ${C.border}` : 'none', paddingTop: sv.goals.length ? 16 : 0 }}>
          <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim, marginBottom: 10, fontWeight: 500 }}>Manage goals</div>
          <GoalEditor goals={goals} setGoals={setGoals} max={8} />
        </div>
      </Card>

      {/* Savings rate dashboard */}
      <Card>
        <SectionTitle sub="Net surplus as % of net income" right={<div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim }}>Target</span><div style={{ width: 90 }}><NumInput value={profile.savings.targetSavingsRate} onChange={(v) => saveProfile({ ...profile, savings: { ...profile.savings, targetSavingsRate: v } })} suffix="%" /></div></div>}>Savings Rate</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.6fr', gap: 24, alignItems: 'center' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontFamily: C.mono, fontSize: 44, fontWeight: 600, color: sv.savingsRate >= sv.targetSavingsRate ? C.accent : C.amber }}>{fmtPct(sv.savingsRate)}</div>
            <Pill tone={sv.savingsRate >= sv.targetSavingsRate ? 'pos' : 'amber'}>{sv.savingsRate >= sv.targetSavingsRate ? 'Beating target' : 'Below target'}</Pill>
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginTop: 10 }}>{fmtAUD(sv.monthlySurplus)}/mo surplus</div>
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={history}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
              <XAxis dataKey="label" tick={{ fill: C.textMuted, fontFamily: C.mono, fontSize: 11 }} axisLine={{ stroke: C.border }} tickLine={false} />
              <YAxis tick={{ fill: C.textMuted, fontFamily: C.mono, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
              <Tooltip content={<ChartTooltip formatter={(v) => `${v}%`} />} />
              <Line type="monotone" dataKey="rate" stroke={C.accent} strokeWidth={2.5} dot={{ fill: C.accent, r: 3 }} name="Savings rate" />
              <Line type="monotone" dataKey={() => sv.targetSavingsRate} stroke={C.chartGrey} strokeWidth={1.5} strokeDasharray="5 5" dot={false} name="Target" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

/* ============================= INVESTMENTS ============================= */
function InvestmentsTab({ F, profile, investments, setInvestments, saveProfile }) {
  const inv = F.investments;
  const [projYears, setProjYears] = useState(10);
  const [projRate, setProjRate] = useState(7);

  const add = () => setInvestments([...investments, { id: 'h' + Date.now(), name: '', type: 'ETF', units: 0, buyPrice: 0, curPrice: 0, purchaseDate: '', notes: '' }]);
  const upd = (id, k, v) => setInvestments(investments.map((h) => h.id === id ? { ...h, [k]: v } : h));
  const del = (id) => setInvestments(investments.filter((h) => h.id !== id));

  const allocData = Object.entries(inv.allocByType).filter(([, v]) => v > 0).map(([name, value]) => ({ name, value: Math.round(value) }));
  const projection = futureValue(inv.portfolioValue, inv.invMonthlyTarget * 12, projRate, projYears);
  const contributedThisMonth = inv.invMonthlyActual;
  const contribPct = inv.invMonthlyTarget > 0 ? Math.min(100, (contributedThisMonth / inv.invMonthlyTarget) * 100) : 0;

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14, marginBottom: 16 }}>
        <StatCard label="Portfolio value" value={fmtAUD0(inv.portfolioValue)} tone="pos" />
        <StatCard label="Total gain/loss" value={fmtSigned(inv.portfolioGain)} tone={inv.portfolioGain >= 0 ? 'pos' : 'neg'} sub={inv.portfolioCost > 0 ? fmtPct((inv.portfolioGain / inv.portfolioCost) * 100) : '—'} />
        <StatCard label="Cost basis" value={fmtAUD0(inv.portfolioCost)} />
      </div>

      {/* Holdings */}
      <Card style={{ marginBottom: 16 }}>
        <SectionTitle sub="Update current prices to refresh values" right={<Btn variant="ghost" size="sm" onClick={add}>+ Add holding</Btn>}>Holdings</SectionTitle>
        {inv.holdings.length === 0 ? <EmptyState title="No holdings yet" >Add ETFs, shares or crypto to track your portfolio.</EmptyState> : (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.9fr 0.9fr 1fr 1fr 1.1fr auto', gap: 8, padding: '6px 0', borderBottom: `1px solid ${C.border}`, fontFamily: C.sans, fontSize: 10.5, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              <span>Asset</span><span>Units</span><span>Buy</span><span>Current</span><span style={{ textAlign: 'right' }}>Value</span><span style={{ textAlign: 'right' }}>Gain</span><span>CGT</span><span></span>
            </div>
            {inv.holdings.map((h) => (
              <div key={h.id} style={{ padding: '10px 0', borderBottom: `1px solid ${C.border}` }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.9fr 0.9fr 1fr 1fr 1.1fr auto', gap: 8, alignItems: 'center' }}>
                  <div>
                    <TextInput value={h.name} onChange={(v) => upd(h.id, 'name', v)} placeholder="Ticker" style={{ padding: '6px 9px', fontSize: 13 }} />
                    <SelectInput value={h.type} onChange={(v) => upd(h.id, 'type', v)} options={['ETF', 'Share', 'Crypto', 'Other']} style={{ padding: '4px 8px', fontSize: 11, marginTop: 4 }} />
                  </div>
                  <NumInput value={h.units} onChange={(v) => upd(h.id, 'units', v)} style={{ padding: '6px 9px', fontSize: 13 }} />
                  <MoneyInput value={h.buy} onChange={(v) => upd(h.id, 'buyPrice', v)} style={{ padding: '6px 9px', paddingLeft: 20, fontSize: 13 }} />
                  <MoneyInput value={h.cur} onChange={(v) => upd(h.id, 'curPrice', v)} style={{ padding: '6px 9px', paddingLeft: 20, fontSize: 13 }} />
                  <span style={{ fontFamily: C.mono, fontSize: 13.5, fontWeight: 600, color: C.text, textAlign: 'right' }}>{fmtAUD0(h.value)}</span>
                  <span style={{ fontFamily: C.mono, fontSize: 13, fontWeight: 600, color: h.gain >= 0 ? C.accent : C.red, textAlign: 'right' }}>{fmtSigned(h.gain)}<div style={{ fontSize: 10.5, fontWeight: 400 }}>{fmtPct(h.gainPct)}</div></span>
                  <span>{h.purchaseDate ? <Pill tone={h.cgtDiscount ? 'pos' : 'amber'}>{h.cgtDiscount ? '50% disc.' : `${Math.floor(h.heldMonths)}mo`}</Pill> : <span style={{ fontFamily: C.sans, fontSize: 11, color: C.textMuted }}>set date</span>}</span>
                  <button onClick={() => del(h.id)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 17 }}>×</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '0.9fr 3fr', gap: 8, marginTop: 6 }}>
                  <DateInput value={h.purchaseDate} onChange={(v) => upd(h.id, 'purchaseDate', v)} style={{ padding: '5px 8px', fontSize: 11.5 }} />
                  <TextInput value={h.notes} onChange={(v) => upd(h.id, 'notes', v)} placeholder="Notes — e.g. review at tax time, waiting for DRP" style={{ padding: '5px 9px', fontSize: 11.5 }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
        {/* Allocation */}
        <Card>
          <SectionTitle sub="By asset type">Allocation</SectionTitle>
          {allocData.length === 0 ? <EmptyState title="No holdings" /> : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={allocData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={55} outerRadius={88} paddingAngle={2} stroke="none">
                  {allocData.map((e, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<ChartTooltip formatter={(v) => `${fmtAUD0(v)} · ${((v / inv.portfolioValue) * 100).toFixed(1)}%`} />} />
                <Legend wrapperStyle={{ fontFamily: C.sans, fontSize: 11.5 }} formatter={(v) => <span style={{ color: C.textDim }}>{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* Contribution tracker */}
        <Card>
          <SectionTitle sub="This month">Contributions</SectionTitle>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
            <span style={{ fontFamily: C.mono, fontSize: 24, fontWeight: 600, color: C.text }}>{fmtAUD0(contributedThisMonth)}</span>
            <span style={{ fontFamily: C.sans, fontSize: 13, color: C.textDim }}>of {fmtAUD0(inv.invMonthlyTarget)} target</span>
          </div>
          <ProgressBar pct={contribPct} tone={contribPct >= 100 ? 'pos' : 'blue'} height={10} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 16 }}>
            <Field label="Monthly target"><MoneyInput value={profile.investmentTarget.monthlyContribution} onChange={(v) => saveProfile({ ...profile, investmentTarget: { ...profile.investmentTarget, monthlyContribution: v } })} /></Field>
            <Field label="Invested this month"><MoneyInput value={profile.investmentTarget.monthlyActual} onChange={(v) => saveProfile({ ...profile, investmentTarget: { ...profile.investmentTarget, monthlyActual: v } })} /></Field>
          </div>
        </Card>
      </div>

      {/* Projection */}
      <Card>
        <SectionTitle sub="Current value + monthly contributions, compounded">Growth Projection</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr', gap: 16, alignItems: 'center' }}>
          <Field label="Return rate"><NumInput value={projRate} onChange={setProjRate} suffix="% p.a." /></Field>
          <Field label="Years"><NumInput value={projYears} onChange={setProjYears} suffix="yrs" /></Field>
          <div style={{ padding: 18, background: C.accentDim, borderRadius: 10, textAlign: 'center' }}>
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginBottom: 4 }}>Projected value in {projYears} years</div>
            <div style={{ fontFamily: C.mono, fontSize: 28, fontWeight: 600, color: C.accent }}>{fmtAUD0(projection)}</div>
            <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginTop: 4 }}>{fmtAUD0(inv.invMonthlyTarget * 12)}/yr contributions</div>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ================================ DEBT ================================ */
function DebtTab({ F, debts, setDebts, profile }) {
  const D = F.debt;
  const avalancheBetter = D.avalanche.interest <= D.snowball.interest;
  const snowballFaster = D.snowball.months <= D.avalanche.months;

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14, marginBottom: 16 }}>
        <StatCard label="Total debt" value={fmtAUD0(D.totalDebt)} tone={D.totalDebt > 0 ? 'neg' : 'pos'} sub={D.hecsBalance > 0 ? `+ ${fmtAUD0(D.hecsBalance)} HECS` : 'excl. HECS'} />
        <StatCard label="Monthly obligations" value={fmtAUD0(D.monthlyDebtObligations)} />
        <StatCard label="Debt-to-income" value={fmtPct(D.dti)} tone={D.dti > 36 ? 'neg' : D.dti > 20 ? 'amber' : 'pos'} sub="of net income" />
      </div>

      {/* Debt cards */}
      {D.debtsComputed.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14, marginBottom: 16 }}>
          {D.debtsComputed.map((d) => (
            <Card key={d.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div><span style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 15, color: C.text }}>{d.name || 'Debt'}</span><Pill tone="neutral">{d.type}</Pill></div>
                <span style={{ fontFamily: C.mono, fontSize: 18, fontWeight: 600, color: C.red }}>{fmtAUD0(d.balance)}</span>
              </div>
              <Row label="Interest rate" value={fmtPct(d.rate)} />
              <Row label="Monthly payment" value={fmtAUD(d.monthlyPayment)} sub={`min ${fmtAUD0(d.minPayment)}`} />
              <Row label="Payoff date" value={Number.isFinite(d.months) ? fmtDate(d.payoff) : 'never at this rate'} tone={Number.isFinite(d.months) ? 'neutral' : 'neg'} sub={Number.isFinite(d.months) ? `${d.months} months` : 'raise payment'} />
              <Row label="Total interest cost" value={Number.isFinite(d.interest) ? fmtAUD(d.interest) : '∞'} tone="amber" />
            </Card>
          ))}
        </div>
      )}

      {/* Avalanche vs Snowball */}
      {D.debtsComputed.length > 1 && (
        <Card style={{ marginBottom: 16 }}>
          <SectionTitle sub="Same total monthly budget, different payoff order">Avalanche vs Snowball</SectionTitle>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div style={{ padding: 16, borderRadius: 10, border: `1px solid ${avalancheBetter ? C.accent : C.border}`, background: avalancheBetter ? C.accentDim : C.cardAlt }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 14, color: C.text }}>Avalanche</span>
                {avalancheBetter && <Pill tone="pos">Saves most interest</Pill>}
              </div>
              <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 10 }}>Highest interest rate first</div>
              <Row label="Total interest" value={D.avalanche.converged ? fmtAUD0(D.avalanche.interest) : 'never clears'} tone="amber" />
              <Row label="Time to clear" value={D.avalanche.converged ? `${D.avalanche.months} months` : '—'} />
            </div>
            <div style={{ padding: 16, borderRadius: 10, border: `1px solid ${snowballFaster && !avalancheBetter ? C.accent : C.border}`, background: C.cardAlt }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 14, color: C.text }}>Snowball</span>
                <Pill tone="blue">Smallest balance first</Pill>
              </div>
              <div style={{ fontFamily: C.sans, fontSize: 11.5, color: C.textDim, marginBottom: 10 }}>Best for motivation</div>
              <Row label="Total interest" value={D.snowball.converged ? fmtAUD0(D.snowball.interest) : 'never clears'} tone="amber" />
              <Row label="Time to clear" value={D.snowball.converged ? `${D.snowball.months} months` : '—'} />
            </div>
          </div>
          {D.avalanche.converged && D.snowball.converged && (
            <div style={{ marginTop: 14, padding: '10px 14px', background: C.accentDim, borderRadius: 8, fontFamily: C.sans, fontSize: 12.5, color: C.text }}>
              {avalancheBetter ? `Avalanche saves you ${fmtAUD0(D.snowball.interest - D.avalanche.interest)} in interest` : 'Both cost similar interest'} · clears in {Math.min(D.avalanche.months, D.snowball.months)} months.
            </div>
          )}
        </Card>
      )}

      {/* HECS separate */}
      {D.hecsBalance > 0 && (
        <Card style={{ marginBottom: 16 }}>
          <SectionTitle sub="Income-contingent — not a standard debt">HECS / HELP</SectionTitle>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14 }}>
            <MiniStat label="Balance" value={fmtAUD0(D.hecsBalance)} />
            <MiniStat label="Repayment rate" value={fmtPct(D.hecsRateApplied * 100)} tone="amber" />
            <MiniStat label="Annual repayment" value={fmtAUD0(D.hecsAnnualRepay)} />
            <MiniStat label="Est. payoff" value={Number.isFinite(D.hecsPayoffYears) ? `${D.hecsPayoffYears.toFixed(1)} yrs` : '—'} tone={Number.isFinite(D.hecsPayoffYears) ? 'neutral' : 'amber'} />
          </div>
          <div style={{ marginTop: 12, fontFamily: C.sans, fontSize: 11.5, color: C.textMuted }}>HECS is indexed to inflation, not charged interest. Repayments are compulsory once income exceeds {fmtAUD0(54435)}.</div>
        </Card>
      )}

      {/* Manage debts */}
      <Card>
        <SectionTitle sub="Add, edit or remove debts">Manage Debts</SectionTitle>
        <DebtEditor debts={debts} setDebts={setDebts} />
      </Card>
    </div>
  );
}

/* =============================== ADVISOR ============================== */
const QUICK_PROMPTS = [
  'Should I pay down debt or invest this month?',
  "What's my biggest financial risk right now?",
  'Am I on track to retire comfortably?',
  'Give me a plan to save $10,000 in 12 months',
  'Am I paying too much tax? What can I claim?',
];

function AdvisorTab({ F, profile, advisorMsgs, setAdvisorMsgs }) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState('');
  const [scenarioOut, setScenarioOut] = useState('');
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const scrollRef = useRef(null);
  const hasKey = !!profile.apiKey;

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [advisorMsgs, busy]);

  const pushAndPersist = (msgs) => setAdvisorMsgs(msgs.slice(-20));

  const send = async (text) => {
    const t = (text || '').trim();
    if (!t || busy) return;
    setInput('');
    const display = [...advisorMsgs, { role: 'user', content: t }];
    pushAndPersist(display);
    setBusy(true);
    try {
      const snapshot = buildSnapshot(F, profile);
      const apiMessages = [...advisorMsgs.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: aiUserMessage(snapshot, t) }];
      const reply = await callAnthropic(profile.apiKey, apiMessages, ADVISOR_SYSTEM_PROMPT, 1024);
      pushAndPersist([...display, { role: 'assistant', content: reply }]);
    } catch (e) {
      pushAndPersist([...display, { role: 'assistant', content: '⚠ ' + friendlyApiError(e) }]);
    } finally { setBusy(false); }
  };

  const generateReport = async (kind) => {
    if (busy) return;
    const label = kind === 'weekly' ? 'Generate my weekly report' : 'Generate my monthly deep dive';
    const instruction = kind === 'weekly'
      ? 'Generate my WEEKLY report. Cover: (1) how last week tracked vs budget, (2) biggest overspend and biggest underspend categories, (3) progress toward goals this week, (4) ONE specific action this week, (5) ONE medium-term observation. Use clear headers and be specific with dollar figures.'
      : 'Generate my MONTHLY DEEP DIVE. Cover: (1) full month review of income, expenses, savings rate and investing, (2) red flags with specifics, (3) green flags worth celebrating, (4) prioritised recommendations for next month, (5) a tax & super check-in. Use clear headers and be specific.';
    const display = [...advisorMsgs, { role: 'user', content: label }];
    pushAndPersist(display);
    setBusy(true);
    try {
      const snapshot = buildSnapshot(F, profile);
      const reply = await callAnthropic(profile.apiKey, [{ role: 'user', content: aiUserMessage(snapshot, instruction) }], ADVISOR_SYSTEM_PROMPT, 1400);
      pushAndPersist([...display, { role: 'assistant', content: reply }]);
    } catch (e) {
      pushAndPersist([...display, { role: 'assistant', content: '⚠ ' + friendlyApiError(e) }]);
    } finally { setBusy(false); }
  };

  const runScenario = async () => {
    const t = scenario.trim();
    if (!t || scenarioBusy) return;
    setScenarioBusy(true); setScenarioOut('');
    try {
      const snapshot = buildSnapshot(F, profile);
      const instruction = `Model this hypothetical scenario and explain the impact in plain language: "${t}". Cover the effect on tax, take-home pay, savings rate, and any goal timelines. Be specific with dollar figures and end with a one-line verdict.`;
      const reply = await callAnthropic(profile.apiKey, [{ role: 'user', content: aiUserMessage(snapshot, instruction) }], ADVISOR_SYSTEM_PROMPT, 900);
      setScenarioOut(reply);
    } catch (e) { setScenarioOut('⚠ ' + friendlyApiError(e)); }
    finally { setScenarioBusy(false); }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.7fr 1fr', gap: 16, alignItems: 'start' }}>
      {/* Chat */}
      <Card pad={0} style={{ display: 'flex', flexDirection: 'column', height: 640 }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontFamily: C.sans, fontWeight: 600, fontSize: 16, color: C.text }}>AI Advisor</div>
            <div style={{ fontFamily: C.sans, fontSize: 12, color: C.textDim, marginTop: 2 }}>Knows your full financial picture</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn variant="ghost" size="sm" onClick={() => generateReport('weekly')} disabled={busy || !hasKey}>Weekly report</Btn>
            <Btn variant="ghost" size="sm" onClick={() => generateReport('monthly')} disabled={busy || !hasKey}>Monthly deep dive</Btn>
          </div>
        </div>

        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {!hasKey && <div style={{ background: C.amberDim, color: C.amber, fontFamily: C.sans, fontSize: 13, padding: '12px 16px', borderRadius: 10, marginBottom: 16 }}>Add your Anthropic API key in Settings to enable the AI advisor.</div>}
          {advisorMsgs.length === 0 && (
            <div>
              <EmptyState icon="✦" title="Ask me anything about your money" >I have your income, expenses, tax, super, savings, investments and debts. Try one of these:</EmptyState>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 460, margin: '14px auto 0' }}>
                {QUICK_PROMPTS.map((q) => (
                  <button key={q} onClick={() => send(q)} disabled={!hasKey} style={{ textAlign: 'left', fontFamily: C.sans, fontSize: 13, padding: '11px 14px', borderRadius: 9, border: `1px solid ${C.border}`, background: C.cardAlt, color: C.text, cursor: hasKey ? 'pointer' : 'not-allowed', opacity: hasKey ? 1 : 0.5 }}>{q}</button>
                ))}
              </div>
            </div>
          )}
          {advisorMsgs.map((m, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: 12 }}>
              <div style={{ maxWidth: '82%', padding: '11px 15px', borderRadius: 12, fontFamily: C.sans, fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', background: m.role === 'user' ? C.accentDim : C.cardAlt, color: C.text, border: `1px solid ${m.role === 'user' ? 'rgba(0,255,136,0.2)' : C.border}` }}>{m.content}</div>
            </div>
          ))}
          {busy && <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 12 }}><div style={{ padding: '12px 16px', borderRadius: 12, background: C.cardAlt, border: `1px solid ${C.border}` }}><Dots /></div></div>}
        </div>

        <div style={{ padding: 16, borderTop: `1px solid ${C.border}`, display: 'flex', gap: 10 }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(input); }} placeholder={hasKey ? 'Ask about your finances…' : 'Add API key in Settings first'} disabled={!hasKey || busy}
            style={{ ...inputBase, fontFamily: C.sans }} onFocus={(e) => (e.target.style.borderColor = C.accent)} onBlur={(e) => (e.target.style.borderColor = C.border)} />
          <Btn onClick={() => send(input)} disabled={!hasKey || busy || !input.trim()}>Send</Btn>
        </div>
      </Card>

      {/* Scenario planner */}
      <Card style={{ position: 'sticky', top: 20 }}>
        <SectionTitle sub="Model a hypothetical">Scenario Planner</SectionTitle>
        <textarea value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="e.g. What if I got a $10k pay rise? What if rent went up $80/wk?" rows={3}
          style={{ ...inputBase, fontFamily: C.sans, resize: 'vertical', marginBottom: 10 }} onFocus={(e) => (e.target.style.borderColor = C.accent)} onBlur={(e) => (e.target.style.borderColor = C.border)} />
        <Btn onClick={runScenario} disabled={!hasKey || scenarioBusy || !scenario.trim()} style={{ width: '100%' }}>{scenarioBusy ? <><Spinner /> Modelling…</> : 'Model this scenario'}</Btn>
        {scenarioOut && <div style={{ marginTop: 14, padding: 14, background: C.cardAlt, borderRadius: 10, fontFamily: C.sans, fontSize: 13, lineHeight: 1.55, color: C.text, whiteSpace: 'pre-wrap', border: `1px solid ${C.border}` }}>{scenarioOut}</div>}
        {!scenarioOut && !scenarioBusy && <div style={{ marginTop: 14, fontFamily: C.sans, fontSize: 12, color: C.textMuted }}>The AI will estimate the impact on your tax, take-home pay, savings rate and goal timelines.</div>}
      </Card>
    </div>
  );
}

/* =============================== SETTINGS ============================= */
function SettingsTab({ profile, saveProfile, goals, setGoals, debts, setDebts, investments, setInvestments, incomeStreams, allData, onReset, toast }) {
  const [resetOpen, setResetOpen] = useState(false);
  const upEmp = (k, v) => saveProfile({ ...profile, employment: { ...profile.employment, [k]: v } });
  const upContract = (k, v) => saveProfile({ ...profile, contract: { ...profile.contract, [k]: v } });
  const upFixed = (k, v) => saveProfile({ ...profile, fixedExpenses: { ...profile.fixedExpenses, [k]: v } });
  const upVar = (k, v) => saveProfile({ ...profile, variableExpenses: { ...profile.variableExpenses, [k]: v } });
  const upSav = (k, v) => saveProfile({ ...profile, savings: { ...profile.savings, [k]: v } });
  const upTax = (k, v) => saveProfile({ ...profile, tax: { ...profile.tax, [k]: v } });
  const upPref = (k, v) => saveProfile({ ...profile, preferences: { ...profile.preferences, [k]: v } });

  const exportData = () => {
    try {
      const blob = new Blob([JSON.stringify(allData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `vault-export-${fmtDate(new Date()).replace(/\//g, '-')}.json`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast('Data exported ✓', 'pos');
    } catch { toast('Export failed', 'neg'); }
  };

  const grid2 = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' };
  const grid3 = { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0 16px' };

  return (
    <div style={{ maxWidth: 920 }}>
      <Card style={{ marginBottom: 14 }}>
        <SectionTitle sub="Used for super projections">Personal</SectionTitle>
        <div style={grid2}>
          <Field label="Name"><TextInput value={profile.name} onChange={(v) => saveProfile({ ...profile, name: v })} placeholder="Your name" /></Field>
          <Field label="Age"><NumInput value={profile.age} onChange={(v) => saveProfile({ ...profile, age: v })} suffix="yrs" /></Field>
        </div>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle sub="PAYG employment">Income</SectionTitle>
        <div style={grid2}>
          <Field label="Job title"><TextInput value={profile.employment.jobTitle} onChange={(v) => upEmp('jobTitle', v)} /></Field>
          <Field label="Employer"><TextInput value={profile.employment.employer} onChange={(v) => upEmp('employer', v)} /></Field>
          <Field label="Weekly gross"><MoneyInput value={profile.employment.weeklyGross} onChange={(v) => upEmp('weeklyGross', v)} /></Field>
          <Field label="Super rate"><NumInput value={profile.employment.superRate} onChange={(v) => upEmp('superRate', v)} suffix="%" /></Field>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: `1px solid ${C.border}` }}>
          <span style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text }}>Salary sacrifice extra super</span>
          <Toggle on={profile.employment.hasSalarySacrifice} onChange={(v) => upEmp('hasSalarySacrifice', v)} />
        </div>
        {profile.employment.hasSalarySacrifice && <Field label="Salary sacrifice (per week)"><MoneyInput value={profile.employment.salarySacrifice} onChange={(v) => upEmp('salarySacrifice', v)} /></Field>}
        <div style={{ ...grid2, borderTop: `1px solid ${C.border}`, paddingTop: 14, marginTop: 6 }}>
          <Field label="Monthly contract income"><MoneyInput value={profile.contract.monthlyIncome} onChange={(v) => upContract('monthlyIncome', v)} /></Field>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 22 }}><span style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text }}>ABN registered</span><Toggle on={profile.contract.abn} onChange={(v) => upContract('abn', v)} /></div>
        </div>
        <Field label="Claimable categories">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {CLAIMABLE_CATEGORIES.map((cat) => {
              const on = profile.contract.claimableCategories.includes(cat);
              return <button key={cat} onClick={() => upContract('claimableCategories', on ? profile.contract.claimableCategories.filter((c) => c !== cat) : [...profile.contract.claimableCategories, cat])} style={{ fontFamily: C.sans, fontSize: 12, padding: '6px 11px', borderRadius: 99, cursor: 'pointer', border: `1px solid ${on ? C.accent : C.border}`, background: on ? C.accentDim : 'transparent', color: on ? C.accent : C.textDim }}>{on ? '✓ ' : ''}{cat}</button>;
            })}
          </div>
        </Field>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle sub="All amounts in their stated period">Fixed Expenses</SectionTitle>
        <div style={grid3}>
          <Field label="Rent (wk)"><MoneyInput value={profile.fixedExpenses.rent} onChange={(v) => upFixed('rent', v)} /></Field>
          <Field label="Electricity (mo)"><MoneyInput value={profile.fixedExpenses.electricity} onChange={(v) => upFixed('electricity', v)} /></Field>
          <Field label="Water (qtr)"><MoneyInput value={profile.fixedExpenses.water} onChange={(v) => upFixed('water', v)} /></Field>
          <Field label="Gas (mo)"><MoneyInput value={profile.fixedExpenses.gas} onChange={(v) => upFixed('gas', v)} /></Field>
          <Field label="Internet (mo)"><MoneyInput value={profile.fixedExpenses.internet} onChange={(v) => upFixed('internet', v)} /></Field>
          <Field label="Mobile (mo)"><MoneyInput value={profile.fixedExpenses.mobile} onChange={(v) => upFixed('mobile', v)} /></Field>
          <Field label="Health ins. (mo)"><MoneyInput value={profile.fixedExpenses.healthInsurance} onChange={(v) => upFixed('healthInsurance', v)} /></Field>
          <Field label="Car ins. (yr)"><MoneyInput value={profile.fixedExpenses.carInsurance} onChange={(v) => upFixed('carInsurance', v)} /></Field>
          <Field label="Home ins. (yr)"><MoneyInput value={profile.fixedExpenses.homeInsurance} onChange={(v) => upFixed('homeInsurance', v)} /></Field>
          <Field label="Other ins. (mo)"><MoneyInput value={profile.fixedExpenses.otherInsurance} onChange={(v) => upFixed('otherInsurance', v)} /></Field>
          <Field label="Rego (yr)"><MoneyInput value={profile.fixedExpenses.carRego} onChange={(v) => upFixed('carRego', v)} /></Field>
          <Field label="Fuel (wk)"><MoneyInput value={profile.fixedExpenses.fuel} onChange={(v) => upFixed('fuel', v)} /></Field>
        </div>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Variable Expenses</SectionTitle>
        <div style={grid3}>
          <Field label="Groceries (wk)"><MoneyInput value={profile.variableExpenses.groceries} onChange={(v) => upVar('groceries', v)} /></Field>
          <Field label="Eating out (wk)"><MoneyInput value={profile.variableExpenses.eatingOut} onChange={(v) => upVar('eatingOut', v)} /></Field>
          <Field label="Entertainment (mo)"><MoneyInput value={profile.variableExpenses.entertainment} onChange={(v) => upVar('entertainment', v)} /></Field>
          <Field label="Clothing (mo)"><MoneyInput value={profile.variableExpenses.clothing} onChange={(v) => upVar('clothing', v)} /></Field>
          <Field label="Gym (mo)"><MoneyInput value={profile.variableExpenses.gym} onChange={(v) => upVar('gym', v)} /></Field>
          <Field label="Streaming (mo)"><MoneyInput value={profile.variableExpenses.streaming} onChange={(v) => upVar('streaming', v)} /></Field>
          <Field label="Upskilling (mo)"><MoneyInput value={profile.variableExpenses.upskilling} onChange={(v) => upVar('upskilling', v)} /></Field>
          <Field label="Fun money (mo)"><MoneyInput value={profile.variableExpenses.funMoney} onChange={(v) => upVar('funMoney', v)} /></Field>
          <Field label="Gifts (yr)"><MoneyInput value={profile.variableExpenses.gifts} onChange={(v) => upVar('gifts', v)} /></Field>
          <Field label="Travel (yr)"><MoneyInput value={profile.variableExpenses.travel} onChange={(v) => upVar('travel', v)} /></Field>
        </div>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Super & Savings</SectionTitle>
        <div style={grid3}>
          <Field label="Super balance"><MoneyInput value={profile.savings.superBalance} onChange={(v) => upSav('superBalance', v)} /></Field>
          <Field label="Super growth rate"><NumInput value={profile.superSettings.growthRate} onChange={(v) => saveProfile({ ...profile, superSettings: { ...profile.superSettings, growthRate: v } })} suffix="%" /></Field>
          <Field label="Target savings rate"><NumInput value={profile.savings.targetSavingsRate} onChange={(v) => upSav('targetSavingsRate', v)} suffix="%" /></Field>
          <Field label="Emergency balance"><MoneyInput value={profile.savings.emergencyFundBalance} onChange={(v) => upSav('emergencyFundBalance', v)} /></Field>
          <Field label="Emergency target"><MoneyInput value={profile.savings.emergencyFundTarget} onChange={(v) => upSav('emergencyFundTarget', v)} /></Field>
          <Field label="Monthly invest target"><MoneyInput value={profile.investmentTarget.monthlyContribution} onChange={(v) => saveProfile({ ...profile, investmentTarget: { ...profile.investmentTarget, monthlyContribution: v } })} /></Field>
        </div>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle sub={`Tax year: ${fyLabel()} (auto)`}>Tax</SectionTitle>
        <div style={grid2}>
          <Field label="HECS/HELP balance"><MoneyInput value={profile.tax.hecsBalance} onChange={(v) => upTax('hecsBalance', v)} /></Field>
          <Field label="Deductions claimed (FY)"><MoneyInput value={profile.tax.deductionsClaimed} onChange={(v) => upTax('deductionsClaimed', v)} /></Field>
        </div>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Goals</SectionTitle>
        <GoalEditor goals={goals} setGoals={setGoals} max={8} />
      </Card>
      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Debts</SectionTitle>
        <DebtEditor debts={debts} setDebts={setDebts} />
      </Card>
      <Card style={{ marginBottom: 14 }}>
        <SectionTitle>Holdings</SectionTitle>
        <HoldingEditor holdings={investments} setHoldings={setInvestments} />
      </Card>

      <Card style={{ marginBottom: 14 }}>
        <SectionTitle sub="AI advisor & app behaviour">Preferences</SectionTitle>
        <Field label="Anthropic API key" hint="Stored locally. Used to call claude for AI features."><TextInput value={profile.apiKey} onChange={(v) => saveProfile({ ...profile, apiKey: v })} placeholder="sk-ant-…" /></Field>
        <div style={grid2}>
          <Field label="Default view"><SelectInput value={profile.preferences.defaultView} onChange={(v) => upPref('defaultView', v)} options={[{ value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'annual', label: 'Annual' }]} /></Field>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 22 }}><span style={{ fontFamily: C.sans, fontSize: 13.5, color: C.text }}>Alert-style warnings</span><Toggle on={profile.preferences.alertsEnabled} onChange={(v) => upPref('alertsEnabled', v)} /></div>
        </div>
      </Card>

      <Card>
        <SectionTitle sub="Backup & danger zone">Data</SectionTitle>
        <div style={{ display: 'flex', gap: 12 }}>
          <Btn variant="subtle" onClick={exportData}>⬇ Export data as JSON</Btn>
          <Btn variant="danger" onClick={() => setResetOpen(true)}>Reset all app data</Btn>
        </div>
      </Card>

      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Reset all data?">
        <p style={{ fontFamily: C.sans, fontSize: 13.5, color: C.textDim, lineHeight: 1.6 }}>This permanently deletes everything — profile, expenses, investments, debts, goals and advisor history. You'll restart onboarding. This cannot be undone.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
          <Btn variant="ghost" onClick={() => setResetOpen(false)}>Cancel</Btn>
          <Btn variant="danger" onClick={() => { setResetOpen(false); onReset(); }}>Delete everything</Btn>
        </div>
      </Modal>
    </div>
  );
}

/* ================================ APP ================================= */
const TABS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'income', label: 'Income' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'tax', label: 'Tax & Super' },
  { id: 'savings', label: 'Savings & Goals' },
  { id: 'investments', label: 'Investments' },
  { id: 'debt', label: 'Debt' },
  { id: 'advisor', label: 'Advisor' },
  { id: 'settings', label: 'Settings' },
];

function App() {
  const [loading, setLoading] = useState(true);
  const [needsOnboard, setNeedsOnboard] = useState(false);
  const [storageErr, setStorageErr] = useState(false);
  const [tab, setTab] = useState('dashboard');

  const [profile, setProfileState] = useState(null);
  const [weeklyLogs, setWeeklyLogsState] = useState({});
  const [investments, setInvestmentsState] = useState([]);
  const [debts, setDebtsState] = useState([]);
  const [goals, setGoalsState] = useState([]);
  const [sinkingFunds, setSinkingFundsState] = useState({});
  const [incomeStreams, setIncomeStreamsState] = useState([]);
  const [advisorMsgs, setAdvisorMsgsState] = useState([]);
  const [aiSummary, setAiSummary] = useState(null);
  const [toastMsg, setToastMsg] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((msg, tone = 'pos') => {
    setToastMsg({ msg, tone, id: Date.now() });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  // persistence-wrapped setters
  const mkSetter = (setState, key) => useCallback((next) => {
    setState(next);
    store.set(key, next).then((ok) => { if (!ok) showToast('Storage write failed — changes kept in memory', 'neg'); });
  }, []); // eslint-disable-line
  const saveProfile = mkSetter(setProfileState, KEYS.profile);
  const setWeeklyLogs = mkSetter(setWeeklyLogsState, KEYS.weeklyLogs);
  const setInvestments = mkSetter(setInvestmentsState, KEYS.investments);
  const setDebts = mkSetter(setDebtsState, KEYS.debts);
  const setGoals = mkSetter(setGoalsState, KEYS.goals);
  const setSinkingFunds = mkSetter(setSinkingFundsState, KEYS.sinkingFunds);
  const setIncomeStreams = mkSetter(setIncomeStreamsState, KEYS.incomeStreams);
  const setAdvisorMsgs = mkSetter(setAdvisorMsgsState, KEYS.advisorHistory);

  // font + keyframes injection
  useEffect(() => {
    const id = 'vault-styles';
    if (document.getElementById(id)) return;
    const el = document.createElement('style');
    el.id = id;
    el.textContent = `@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Sora:wght@400;500;600;700;800&display=swap');
      @keyframes vaultspin{to{transform:rotate(360deg)}}
      @keyframes vaultpulse{0%,100%{opacity:.3;transform:scale(.85)}50%{opacity:1;transform:scale(1)}}
      @keyframes vaultfade{from{opacity:0}to{opacity:1}}
      *{box-sizing:border-box}
      body{margin:0;background:${C.bg}}
      input,select,textarea,button{font-family:inherit}
      select option{color:${C.text}}
      ::-webkit-scrollbar{width:9px;height:9px}
      ::-webkit-scrollbar-track{background:transparent}
      ::-webkit-scrollbar-thumb{background:${C.chartGrey};border-radius:5px}
      ::-webkit-scrollbar-thumb:hover{background:${C.chartGreyLite}}
      input[type=date]::-webkit-calendar-picker-indicator{filter:invert(.7)}`;
    document.head.appendChild(el);
  }, []);

  // initial load
  useEffect(() => {
    (async () => {
      try {
        const [pf, wl, iv, db, gl, sf, is, ah] = await Promise.all([
          store.get(KEYS.profile), store.get(KEYS.weeklyLogs), store.get(KEYS.investments), store.get(KEYS.debts),
          store.get(KEYS.goals), store.get(KEYS.sinkingFunds), store.get(KEYS.incomeStreams), store.get(KEYS.advisorHistory),
        ]);
        if (pf && pf.onboarded) {
          setProfileState({ ...defaultProfile(), ...pf, employment: { ...defaultProfile().employment, ...pf.employment }, contract: { ...defaultProfile().contract, ...pf.contract }, fixedExpenses: { ...defaultProfile().fixedExpenses, ...pf.fixedExpenses }, variableExpenses: { ...defaultProfile().variableExpenses, ...pf.variableExpenses }, savings: { ...defaultProfile().savings, ...pf.savings }, tax: { ...defaultProfile().tax, ...pf.tax }, superSettings: { ...defaultProfile().superSettings, ...pf.superSettings }, investmentTarget: { ...defaultProfile().investmentTarget, ...pf.investmentTarget }, preferences: { ...defaultProfile().preferences, ...pf.preferences } });
          setWeeklyLogsState(wl || {}); setInvestmentsState(iv || []); setDebtsState(db || []); setGoalsState(gl || []);
          setSinkingFundsState(sf || {}); setIncomeStreamsState(is || []); setAdvisorMsgsState(ah || []);
          setNeedsOnboard(false);
        } else {
          setNeedsOnboard(true);
        }
      } catch (e) {
        console.error(e); setStorageErr(true); setNeedsOnboard(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const completeOnboarding = async ({ profile: p, goals: g, debts: d, investments: i }) => {
    setProfileState(p); setGoalsState(g); setDebtsState(d); setInvestmentsState(i);
    setWeeklyLogsState({}); setSinkingFundsState({}); setIncomeStreamsState([]); setAdvisorMsgsState([]);
    setNeedsOnboard(false); setTab('dashboard');
    const results = await Promise.all([store.set(KEYS.profile, p), store.set(KEYS.goals, g), store.set(KEYS.debts, d), store.set(KEYS.investments, i)]);
    if (results.some((r) => !r)) showToast('Some data could not be saved to storage', 'neg');
  };

  const resetAll = async () => {
    await Promise.all(Object.values(KEYS).map((k) => store.remove(k)));
    setProfileState(null); setWeeklyLogsState({}); setInvestmentsState([]); setDebtsState([]); setGoalsState([]);
    setSinkingFundsState({}); setIncomeStreamsState([]); setAdvisorMsgsState([]); setAiSummary(null);
    setTab('dashboard'); setNeedsOnboard(true);
  };

  const F = useMemo(() => profile ? computeFinancials({ profile, weeklyLogs, investments, debts, goals, incomeStreams }) : null,
    [profile, weeklyLogs, investments, debts, goals, incomeStreams]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <Logo size={34} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.textDim, fontFamily: C.sans, fontSize: 13 }}><Spinner color={C.accent} /> Loading your vault…</div>
      </div>
    );
  }

  if (needsOnboard) return <><Onboarding onComplete={completeOnboarding} />{toastMsg && <ToastView toast={toastMsg} />}</>;

  const allData = { profile, weeklyLogs, investments, debts, goals, sinkingFunds, incomeStreams, advisorMsgs, exportedAt: new Date().toISOString() };

  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text }}>
      {/* Top nav */}
      <div style={{ position: 'sticky', top: 0, zIndex: 100, background: 'rgba(15,17,23,0.85)', backdropFilter: 'blur(12px)', borderBottom: `1px solid ${C.border}` }}>
        <div style={{ maxWidth: 1320, margin: '0 auto', padding: '0 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 60 }}>
            <Logo size={24} />
            <div style={{ fontFamily: C.sans, fontSize: 12.5, color: C.textDim }}>{profile.name ? `${profile.name} · ` : ''}{F.fyLabel} · QLD</div>
          </div>
          <div style={{ display: 'flex', gap: 4, overflowX: 'auto' }}>
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} style={{ fontFamily: C.sans, fontSize: 13.5, fontWeight: tab === t.id ? 600 : 500, padding: '12px 14px', background: 'none', border: 'none', borderBottom: `2px solid ${tab === t.id ? C.accent : 'transparent'}`, color: tab === t.id ? C.text : C.textDim, cursor: 'pointer', whiteSpace: 'nowrap', transition: 'color .15s' }}>{t.label}</button>
            ))}
          </div>
        </div>
      </div>

      {storageErr && <div style={{ maxWidth: 1320, margin: '12px auto 0', padding: '0 24px' }}><div style={{ background: C.amberDim, color: C.amber, fontFamily: C.sans, fontSize: 12.5, padding: '10px 14px', borderRadius: 8 }}>⚠ Persistent storage is unavailable — your data is kept in memory only for this session.</div></div>}

      {/* Content */}
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: '24px', animation: 'vaultfade .2s ease' }}>
        <div key={tab} style={{ animation: 'vaultfade .25s ease' }}>
          {tab === 'dashboard' && <DashboardTab F={F} profile={profile} aiSummary={aiSummary} setAiSummary={setAiSummary} />}
          {tab === 'income' && <IncomeTab F={F} profile={profile} incomeStreams={incomeStreams} setIncomeStreams={setIncomeStreams} saveProfile={saveProfile} />}
          {tab === 'expenses' && <ExpensesTab F={F} profile={profile} weeklyLogs={weeklyLogs} setWeeklyLogs={setWeeklyLogs} sinkingFunds={sinkingFunds} setSinkingFunds={setSinkingFunds} toast={showToast} />}
          {tab === 'tax' && <TaxSuperTab F={F} profile={profile} saveProfile={saveProfile} />}
          {tab === 'savings' && <SavingsTab F={F} profile={profile} goals={goals} setGoals={setGoals} weeklyLogs={weeklyLogs} saveProfile={saveProfile} />}
          {tab === 'investments' && <InvestmentsTab F={F} profile={profile} investments={investments} setInvestments={setInvestments} saveProfile={saveProfile} />}
          {tab === 'debt' && <DebtTab F={F} debts={debts} setDebts={setDebts} profile={profile} />}
          {tab === 'advisor' && <AdvisorTab F={F} profile={profile} advisorMsgs={advisorMsgs} setAdvisorMsgs={setAdvisorMsgs} />}
          {tab === 'settings' && <SettingsTab profile={profile} saveProfile={saveProfile} goals={goals} setGoals={setGoals} debts={debts} setDebts={setDebts} investments={investments} setInvestments={setInvestments} incomeStreams={incomeStreams} allData={allData} onReset={resetAll} toast={showToast} />}
        </div>

        <div style={{ textAlign: 'center', marginTop: 36, paddingTop: 20, borderTop: `1px solid ${C.border}`, fontFamily: C.sans, fontSize: 11.5, color: C.textMuted }}>
          Vault — know your money, own your future. · This app provides general information only, not licensed financial advice.
        </div>
      </div>

      {toastMsg && <ToastView toast={toastMsg} />}
    </div>
  );
}

function ToastView({ toast }) {
  const color = toast.tone === 'neg' ? C.red : toast.tone === 'amber' ? C.amber : C.accent;
  return (
    <div style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 2000, background: C.cardAlt, border: `1px solid ${color}`, borderRadius: 10, padding: '12px 20px', fontFamily: C.sans, fontSize: 13.5, color: C.text, boxShadow: '0 8px 30px rgba(0,0,0,0.4)', animation: 'vaultfade .2s ease' }}>
      <span style={{ color }}>●</span> {toast.msg}
    </div>
  );
}

export default App;
